/**
 * BroadcastContext - Global State Engine with Firebase Cloud Sync
 * Manages Dual Viewing Mode (Linear vs VOD), Channels, EPG, Firebase Real-Time Chat,
 * Polls, Cloud Reminders, and Playout Hook.
 */

import React, { createContext, useContext, useState, useEffect, useRef, ReactNode, useMemo, useCallback } from 'react';
import {
  EPGSchedule,
  BroadcastProgram,
  ChatMessage,
  PollData,
  TickerItem,
  TickerUrgency,
  SCTE35CueMarker,
  SCTE35CommandType,
  SCTE35SegmentationType,
  InAppLiveStudioSession,
  HlsDiagnosticMetrics,
  HlsFragmentMetric,
  HlsLevelInfo,
  NonLinearAd,
  ChannelLogoConfig,
  NetworkBranding,
  OnAirGraphicOverlay,
  OnAirGraphicPreset,
  AdEngineConfig,
  AdCampaign,
  TvChannelLogEntry,
  TvChannelLogEventType,
  ChannelPlayoutStatus,
  ChannelPlayoutHealth,
  CableOperatorConfig,
  OwnChannelSlotId,
  OwnChannelBrandingOptions,
  OperatorPlatformPublicState,
  SubscriberAccount,
  SubscriptionBouquet,
} from '../types/broadcast';
import { doesAdTargetChannel, pickDueCampaign } from '../utils/adCampaignScheduler';
import { getStoredMediaUrl, getAllStoredMedia, deleteStoredMedia } from '../services/mediaStorageService';
import { extractYouTubeVideoId } from '../utils/youtube';
import { acquireWebcamStream } from '../utils/cameraCapture';
import { BroadcastLogger } from '../services/broadcastLogger';
import { switcherWebSocket } from '../services/switcherWebSocketService';
import {
  FREE_DIGITAL_CHANNELS,
  FreeDigitalChannel,
  getFreeChannelLogoDataUri,
  getPlayableFreeChannelUrl,
} from '../data/freeChannelsCatalog';
import { buildHlsProxyUrl, buildMediaProxyUrl, resolvePlayableHlsUrl } from '../utils/streamUrl';
import {
  generateScheduleForNow,
  MOCK_TICKER_ITEMS,
  INITIAL_CHAT_MESSAGES,
  INITIAL_POLL_DATA,
  MOCK_VOD_CATALOG,
  OWN_CHANNEL_IDS,
  OWN_CHANNELS_CATALOG,
} from '../data/mockBroadcastData';
import { useLinearPlayout, LinearPlayoutResult } from '../hooks/useLinearPlayout';
import {
  AdCreative,
  DEFAULT_AD_VIDEO_URL,
  VERIFIED_AD_INVENTORY,
  clearDeletedAdIds,
  getStoredAdInventory,
  isInvalidOrSlateAdUrl,
  markAdIdDeleted,
  saveAdInventoryToStorage,
} from '../data/adInventory';
import {
  auth,
  db,
  signInWithGoogle,
  logOut,
  testConnection,
} from '../lib/firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  deleteField,
  addDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
} from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';

export type ViewingMode = 'linear' | 'vod';

export interface ChannelPlayoutTimeline {
  channelId: string;
  epochStartTime: number; // Unix epoch ms when continuous playback began
  durationSeconds: number; // Duration of video/program in seconds
  streamUrl: string;
  title?: string;
  isLive?: boolean;
}

export interface ScreenShareOptions {
  surfaceType?: 'monitor' | 'browser' | 'window';
  resolution?: '4k' | '1080p' | '720p';
  includeAudio?: boolean;
  includeMic?: boolean;
  frameRate?: number;
  routeTo?: 'network' | 'switcher' | 'youtube' | 'all';
}

export type SwitcherOrigin =
  | 'obs'
  | 'multiview'
  | 'websocket'
  | 'channel_bar'
  | 'free_tv'
  | 'control_room'
  | 'hot_switch'
  | 'sse';

export interface UnifiedSwitcherSource {
  id: string;
  name: string;
  type: 'srt_ingest' | 'camera' | 'display' | 'vod_clip' | 'graphic_overlay' | 'audio_input' | 'browser';
  enabled: boolean;
  locked?: boolean;
  streamUrl?: string;
  serverStreamUrl?: string;
  volume?: number;
  zIndex: number;
  cropOrPip?: 'fullscreen' | 'pip_bottom_right' | 'pip_top_right' | 'split_left' | 'split_right';
}

export interface UnifiedSwitcherScene {
  id: string;
  name: string;
  sources: UnifiedSwitcherSource[];
  transitionDurationMs: number;
}

export interface MultiviewSlotConfig {
  id: string;
  label: string;
  streamUrl: string;
  serverStreamUrl?: string;
  channelId?: string;
}

export interface UnifiedSwitcherState {
  scenes: UnifiedSwitcherScene[];
  programSceneId: string;
  previewSceneId: string;
  multiviewSlots: Record<string, MultiviewSlotConfig>;
  multiviewProgramSlotId: string;
  multiviewPreviewSlotId: string;
  transitionType: 'Fade' | 'Cut' | 'Slide' | 'Stinger';
  transitionDurationMs: number;
  tbarProgress: number;
  isTransitioning: boolean;
  isStudioMode: boolean;
  isStreaming: boolean;
  isRecording: boolean;
  isVirtualCam: boolean;
  programStreamUrl: string;
  programSceneName: string;
  activeChannelId: string;
  lastOrigin: SwitcherOrigin;
  updatedAt: number;
}

export interface SmartFailoverState {
  enabled: boolean;
  isFailoverActive: boolean;
  activeChannelId: string;
  backupType: 'backup_feed' | 'technical_slate';
  backupStreamUrl: string;
  triggerReason: string | null;
  failoverTriggeredAt: number | null;
  failoverCount: number;
  lastProbeAt: number | null;
  lastProbeStatus: 'healthy' | 'degraded' | 'failed' | 'probing';
  primaryStreamUrl: string | null;
}

interface BroadcastContextType {
  // Viewing Mode
  viewingMode: ViewingMode;
  setViewingMode: (mode: ViewingMode) => void;
  toggleViewingMode: () => void;

  // Channels & EPG Schedules
  channels: EPGSchedule[];
  activeChannelId: string;
  setActiveChannelId: (id: string) => void;
  activeChannel: EPGSchedule;
  channelAssignments: Record<string, BroadcastProgram>;
  channelPlayoutRevision: number;
  assignVideoToChannel: (
    channelId: string,
    video: Partial<BroadcastProgram> & { streamUrl: string; title: string },
    broadcastImmediately?: boolean
  ) => void;
  assignStreamToFlagshipSlot: (
    targetSlotId: OwnChannelSlotId | string,
    source: {
      id?: string;
      title: string;
      streamUrl: string;
      serverStreamUrl?: string;
      category?: string;
      description?: string;
      thumbnail?: string;
      contentType?: 'sports' | 'podcast' | 'business' | 'movie' | 'news';
      hostOrTeams?: string;
      durationMinutes?: number;
    },
    broadcastImmediately?: boolean,
    brandingOptions?: OwnChannelBrandingOptions
  ) => void;
  unassignChannelVideo: (channelId: string) => void;
  createCustomChannel: (
    channelName: string,
    channelNumber?: number,
    initialVideo?: Partial<BroadcastProgram> & { streamUrl: string; title: string },
    broadcastImmediately?: boolean,
    channelMeta?: { category?: string; logoUrl?: string; resolution?: string; callSign?: string }
  ) => string;
  createCustomChannelsBatch: (
    items: Array<{
      channelName: string;
      channelNumber?: number;
      streamUrl: string;
      category?: string;
      logoUrl?: string;
      resolution?: string;
    }>,
    tuneFirst?: boolean
  ) => string[];
  removeCustomChannel: (channelId: string) => void;
  customChannels: EPGSchedule[];
  isManualImporterOpen: boolean;
  setIsManualImporterOpen: (open: boolean) => void;
  isPlayerPip: boolean;
  setIsPlayerPip: React.Dispatch<React.SetStateAction<boolean>>;
  autoPipOnScroll: boolean;
  setAutoPipOnScroll: (enabled: boolean) => void;
  addProgramToChannelSchedule: (channelId: string, program: BroadcastProgram) => void;
  updateChannelProgram: (channelId: string, programId: string, updates: Partial<BroadcastProgram>) => void;
  removeProgramFromChannelSchedule: (channelId: string, programId: string) => void;
  favoriteChannelIds: Set<string>;
  toggleFavoriteChannel: (channelId: string) => void;

  // 24/7 Channel Playout Master Clock (Continuous Playback Across All Channels)
  getChannelPlayoutTime: (channelId?: string, customDurationSec?: number) => number;
  calibrateChannelPlayoutTime: (channelId: string | undefined, currentVideoTimeSec: number, durationSec?: number) => void;

  // Linear Playout Engine & Per-Channel Playout Health
  playout: LinearPlayoutResult;
  channelHealthMap: Record<string, ChannelPlayoutHealth>;
  getChannelPlayoutHealth: (channelId: string) => ChannelPlayoutHealth;
  reportChannelHealth: (
    channelId: string,
    update: {
      status?: ChannelPlayoutStatus;
      rawHealth?: ChannelPlayoutHealth['rawHealth'];
      reason?: string;
    }
  ) => void;
  clearChannelError: (channelId: string) => void;

  // VOD Catalog & Selected VOD
  vodCatalog: BroadcastProgram[];
  selectedVodProgram: BroadcastProgram | null;
  setSelectedVodProgram: (program: BroadcastProgram | null) => void;
  selectVodProgram: (program: BroadcastProgram) => void;
  removeVodProgram: (programId: string) => Promise<void>;
  purgeInvalidUploadedVideos: () => Promise<{ removedCount: number }>;
  deduplicateVodLibrary: () => Promise<{ removedCount: number }>;
  vodSearchQuery: string;
  setVodSearchQuery: (q: string) => void;
  vodCategoryFilter: string;
  setVodCategoryFilter: (cat: string) => void;
  addCustomVodProgram: (program: BroadcastProgram, playImmediately?: boolean) => void;
  isUploadModalOpen: boolean;
  setIsUploadModalOpen: (open: boolean) => void;
  uploadModalTab: 'file' | 'drive' | 'url' | 'youtube';
  setUploadModalTab: (tab: 'file' | 'drive' | 'url' | 'youtube') => void;
  openUploadModal: (tab?: 'file' | 'drive' | 'url' | 'youtube') => void;
  openDrivePicker: () => void;
  screenShareNotice: string | null;
  setScreenShareNotice: (notice: string | null) => void;

  // Lower Third Ticker & Real Live News
  tickerItems: TickerItem[];
  activeTickerItems: TickerItem[];
  customTickerItems: TickerItem[];
  isTickerVisible: boolean;
  setIsTickerVisible: (vis: boolean) => void;
  tickerCategoryFilter: string;
  setTickerCategoryFilter: (cat: string) => void;
  tickerFontSize: 'normal' | 'large' | 'jumbo';
  setTickerFontSize: (size: 'normal' | 'large' | 'jumbo') => void;
  tickerSpeed: 'slow' | 'normal' | 'fast';
  setTickerSpeed: (speed: 'slow' | 'normal' | 'fast') => void;
  isRealNewsLoading: boolean;
  refreshRealNews: () => Promise<void>;
  realNewsLastUpdated: number | null;
  addCustomTickerItem: (item: {
    headline: string;
    category?: string;
    change?: string;
    isBreaking?: boolean;
    source?: string;
    urgency?: TickerUrgency;
    customColor?: string;
    scheduleMode?: 'persistent' | 'one_time';
    scheduledStartAt?: number;
    durationMinutes?: number;
    expiresAt?: number | null;
    enabled?: boolean;
    isPositive?: boolean;
  }) => Promise<void>;
  updateCustomTickerItem: (id: string, patch: Partial<TickerItem>) => void;
  reorderCustomTickerItem: (id: string, direction: 'up' | 'down') => void;
  clearExpiredTickerItems: () => void;
  removeCustomTickerItem: (id: string) => Promise<void>;
  isFlashNewsModalOpen: boolean;
  setIsFlashNewsModalOpen: (open: boolean) => void;

  // Interactive Live Chat
  chatMessages: ChatMessage[];
  sendChatMessage: (text: string) => void;

  // Interactive Poll
  pollData: PollData;
  voteInPoll: (optionId: string) => void;

  // Broadcast Engineer Control Room Modal
  isControlRoomOpen: boolean;
  setIsControlRoomOpen: (open: boolean) => void;
  controlRoomInitialTab: string | null;
  setControlRoomInitialTab: (tab: string | null) => void;
  openControlRoomToTab: (tab: string) => void;

  // Live Sports Simulated Score Updates
  simulatedSportsScore: { home: number; away: number; minute: string };
  triggerSportsGoal: (team: 'home' | 'away') => void;

  // Reminders for Upcoming Broadcasts
  reminders: string[];
  toggleReminder: (programId: string) => void;
  hasReminder: (programId: string) => boolean;

  // SCTE-35 Real-Time Cue Marker System & SSAI Ad Ingest
  scte35Markers: SCTE35CueMarker[];
  activeScte35Marker: SCTE35CueMarker | null;
  injectScte35Cue: (options?: {
    durationSeconds?: number;
    commandType?: SCTE35CommandType;
    segmentationType?: SCTE35SegmentationType;
    segmentationTypeName?: string;
    adCreativeUrl?: string;
    adTitle?: string;
    advertiser?: string;
    callToActionUrl?: string;
    callToActionText?: string;
    thumbnailUrl?: string;
    targetChannelIds?: string[];
  }) => void;
  clearScte35History: () => void;
  isScte35OverlayOpen: boolean;
  setIsScte35OverlayOpen: (open: boolean) => void;

  // Ad Creative Inventory (SSAI / SCTE-35)
  adInventory: AdCreative[];
  selectedAdCreativeId: string;
  setSelectedAdCreativeId: (id: string) => void;
  selectedAdCreative: AdCreative | null;
  addCustomAdCreative: (creative: AdCreative) => void;
  updateAdCreative: (id: string, patch: Partial<AdCreative>) => void;
  deleteAdCreative: (id: string) => void;
  restoreDefaultAds: () => void;

  // Non-Linear Advertising (Squeeze-Back & Corner Bug, Playout Never Stops)
  nonLinearAd: NonLinearAd;
  triggerNonLinearAd: (options?: Partial<NonLinearAd>) => void;
  dismissNonLinearAd: () => void;

  // TV Channel On-Air Graphics, Ad Engine, Channel Logo Bug, Network Branding & Broadcast As-Run Log
  networkBranding: NetworkBranding;
  updateNetworkBranding: (patch: Partial<NetworkBranding>) => void;
  operatorConfig: CableOperatorConfig;
  updateOperatorConfig: (patch: Partial<CableOperatorConfig>) => void;
  applyOperatorPreset: (preset: {
    networkBranding?: Partial<NetworkBranding>;
    operatorConfig: Partial<CableOperatorConfig>;
  }) => Promise<boolean>;
  exportOperatorBundle: () => Promise<any>;
  importOperatorBundle: (bundle: any) => Promise<boolean>;
  updateChannelDetails: (
    channelId: string,
    patch: Partial<Pick<EPGSchedule, 'channelName' | 'callSign' | 'logoUrl' | 'category'>>
  ) => void;
  saveAllNetworkBrandingToCloud: () => Promise<boolean>;
  channelLogo: ChannelLogoConfig;
  updateChannelLogo: (patch: Partial<ChannelLogoConfig>) => void;
  resetChannelLogo: () => void;
  onAirGraphic: OnAirGraphicOverlay | null;
  triggerOnAirGraphic: (
    graphic: Partial<OnAirGraphicOverlay> & { title: string },
    triggeredBy?: 'manual' | 'auto_engine' | 'scheduled'
  ) => void;
  takeGraphicOffAir: () => void;
  onAirPresets: OnAirGraphicPreset[];
  addOnAirPreset: (preset: Omit<OnAirGraphicPreset, 'id'>) => void;
  updateOnAirPreset: (id: string, patch: Partial<Omit<OnAirGraphicPreset, 'id'>>) => void;
  deleteOnAirPreset: (id: string) => void;
  adEngineConfig: AdEngineConfig;
  updateAdEngineConfig: (patch: Partial<AdEngineConfig>) => void;
  adEngineCountdownSeconds: number | null;
  fireAdEngineSpotNow: (triggeredBy?: 'manual' | 'auto_engine') => void;
  adCampaigns: AdCampaign[];
  addAdCampaign: (
    campaign: Omit<AdCampaign, 'id' | 'impressionsServed' | 'lastTriggeredAt' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) => AdCampaign;
  updateAdCampaign: (id: string, patch: Partial<AdCampaign>) => void;
  deleteAdCampaign: (id: string) => void;
  triggerCampaignNow: (campaignId: string, triggeredBy?: 'manual' | 'auto_engine' | 'scheduled') => void;
  tvChannelLogs: TvChannelLogEntry[];
  addTvChannelLog: (
    entry: Omit<TvChannelLogEntry, 'id' | 'timestamp' | 'timecode' | 'channelId' | 'channelNumber' | 'callSign'> &
      Partial<Pick<TvChannelLogEntry, 'channelId' | 'channelNumber' | 'callSign'>>
  ) => void;
  clearTvChannelLogs: () => void;
  replayTvLogEntry: (entry: TvChannelLogEntry) => void;

  // In-Browser Live Studio (OBS-Free Broadcast)
  isLiveStudioOpen: boolean;
  setIsLiveStudioOpen: (open: boolean) => void;
  liveStudioStream: MediaStream | null;
  liveStudioSourceType: 'camera' | 'screen' | 'live_tv' | 'vod' | null;
  liveStudioChannelId: string | null;
  isLiveStudioBroadcasting: boolean;
  isLiveLoopbackActive: boolean;
  liveLoopbackChannelId: string | null;
  liveStudioSession: InAppLiveStudioSession;
  startLiveStudioBroadcast: (
    stream: MediaStream,
    title: string,
    sourceType?: 'camera' | 'screen' | 'live_tv' | 'vod',
    targetChannelId?: string
  ) => void;
  updateLiveStudioStream: (
    stream: MediaStream,
    sourceType?: 'camera' | 'screen' | 'live_tv' | 'vod'
  ) => void;
  stopLiveStudioBroadcast: (recordedBlob?: Blob) => Promise<void>;
  startCameraBroadcast: (preferredDeviceId?: string, targetChannelId?: string) => Promise<MediaStream | null>;

  // Screen Sharing Engine (Display / Window / Tab)
  screenShareStream: MediaStream | null;
  isScreenSharing: boolean;
  isScreenShareModalOpen: boolean;
  setIsScreenShareModalOpen: (open: boolean) => void;
  activeScreenShareOptions: ScreenShareOptions;
  startScreenShare: (options?: ScreenShareOptions) => Promise<MediaStream | null>;
  stopScreenShare: () => void;

  // Unified Studio Switcher Bus (Synchronizes Scene Switcher, MultiView, WebSocket, Main TV, and YouTube)
  switcherBus: UnifiedSwitcherState;
  studioProgramSceneId: string;
  setStudioProgramSceneId: (sceneId: string) => void;
  stagePreviewScene: (sceneId: string, origin?: SwitcherOrigin) => void;
  takeProgramScene: (sceneId: string, origin?: SwitcherOrigin, syncNetwork?: boolean) => void;
  cutSwitcher: (origin?: SwitcherOrigin) => void;
  autoTransitionSwitcher: (durationMs?: number, origin?: SwitcherOrigin) => void;
  setSwitcherTransition: (type: 'Fade' | 'Cut' | 'Slide' | 'Stinger', durationMs?: number) => void;
  setSwitcherStudioMode: (enabled: boolean) => void;
  toggleSwitcherStreaming: (forced?: boolean) => void;
  toggleSwitcherRecording: (forced?: boolean) => void;
  toggleSwitcherVirtualCam: (forced?: boolean) => void;
  updateSwitcherSceneSource: (
    sceneId: string,
    sourceId: string,
    streamUrl: string,
    label: string,
    serverStreamUrl?: string
  ) => void;
  toggleSwitcherSourceEnabled: (sceneId: string, sourceId: string) => void;
  toggleSwitcherSourceLocked: (sceneId: string, sourceId: string) => void;
  addSwitcherScene: () => void;
  removeSwitcherScene: (sceneId?: string) => void;
  moveSwitcherScene: (sceneId: string, direction: 'up' | 'down') => void;
  stagePreviewSlot: (slotId: string, origin?: SwitcherOrigin) => void;
  takeProgramSlot: (slotId: string, origin?: SwitcherOrigin) => void;
  assignMultiviewSlot: (
    slotId: string,
    streamUrl: string,
    label: string,
    serverStreamUrl?: string,
    channelId?: string
  ) => void;
  syncSwitcherProgramToNetwork: (
    streamUrl: string,
    sceneName: string,
    origin?: SwitcherOrigin,
    serverStreamUrl?: string
  ) => void;
  tuneFreeChannel: (ch: FreeDigitalChannel, mode: 'watch' | 'pgm' | 'pvw' | 'add_channel') => string | void;

  // Automated Smart Failover Engine
  smartFailover: SmartFailoverState;
  setSmartFailoverConfig: (patch: Partial<Pick<SmartFailoverState, 'enabled' | 'backupType' | 'backupStreamUrl'>>) => void;
  triggerManualFailover: (reason?: string, mode?: 'backup_feed' | 'technical_slate') => void;
  restoreFromFailover: () => void;

  // Firebase Auth State & Sync
  currentUser: User | null;
  isAuthLoading: boolean;
  googleAccessToken: string | null;
  setGoogleAccessToken: (token: string | null) => void;
  youtubeStreamKey: string;
  setYoutubeStreamKey: (key: string) => void;
  youtubeBroadcastId: string;
  setYoutubeBroadcastId: (id: string) => void;
  signIn: () => Promise<string | null>;
  signOutUser: () => Promise<void>;

  // Real-Time HLS Telemetry & Diagnostic Metrics (Hls.js Events API)
  hlsDiagnostics: HlsDiagnosticMetrics;
  reportHlsDiagnostics: (update: Partial<HlsDiagnosticMetrics>) => void;
  recordHlsFragment: (fragment: HlsFragmentMetric) => void;
  setHlsManualLevel: (levelIndex: number) => void;
  targetHlsManualLevel: number;
  clearHlsDiagnostics: () => void;

  // Commercial Cable Operator Platform: CAS Auth, Bouquets, Multi-Node Cluster, SSAI & DRM
  operatorPlatform: OperatorPlatformPublicState;
  refreshOperatorPlatform: () => Promise<void>;
  subscriberSession: SubscriberSessionState | null;
  subscriberDeviceId: string;
  signInSubscriber: (
    identifier: string,
    pin: string,
    deviceName?: string
  ) => Promise<{
    ok: boolean;
    code?: string;
    message?: string;
    activeDevices?: SubscriberAccount['activeDevices'];
  }>;
  signOutSubscriber: () => void;
  checkChannelEntitlement: (
    channelId: string,
    category?: string
  ) => {
    allowed: boolean;
    reason?: 'CAS_LOGIN_REQUIRED' | 'BOUQUET_REQUIRED' | 'BLACKOUT' | 'SUBSCRIPTION_EXPIRED';
    requiredBouquet?: SubscriptionBouquet;
    broadcasterName?: string;
  };
  appendCasTokenToUrl: (url: string, channelId?: string) => string;
}

export interface SubscriberSessionState {
  subscriber: SubscriberAccount;
  token: string;
  expiresAt: number;
  maxHeight: number;
  deviceId: string;
}

const DEFAULT_OPERATOR_PLATFORM_STATE: OperatorPlatformPublicState = {
  enforceCasTokenAuth: false,
  tokenTtlMinutes: 15,
  currencyPreference: 'INR',
  bouquets: [
    {
      id: 'bouquet-fta-basic',
      name: 'FTA Basic Free',
      tagline: 'Zero-cost essential news, education & local public TV',
      monthlyPriceInr: 0,
      monthlyPriceUsd: 0,
      maxDevices: 1,
      maxResolution: '480p',
      includedCategories: ['News', 'India', 'Tech & AI', 'Knowledge', 'Music'],
      includedChannelIds: ['apex-101', 'apex-102', 'apex-103'],
      isDefaultFree: true,
      isAllAccess: false,
      accentColor: 'slate',
    },
    {
      id: 'bouquet-family-value',
      name: 'Value Family Saver',
      tagline: 'Budget everyday pack: Movies, Entertainment, Kids & News',
      monthlyPriceInr: 49,
      monthlyPriceUsd: 0.99,
      maxDevices: 2,
      maxResolution: '720p',
      includedCategories: ['News', 'India', 'Entertainment', 'Movies', 'Music', 'Kids', 'Knowledge', 'Tech & AI', 'Lifestyle'],
      includedChannelIds: ['apex-101', 'apex-102', 'apex-103', 'apex-104', 'apex-105', 'apex-106', 'apex-107', 'apex-108'],
      isDefaultFree: false,
      isAllAccess: false,
      accentColor: 'cyan',
    },
    {
      id: 'bouquet-sports-cricket',
      name: 'Cricket & Sports Pass',
      tagline: 'Live cricket, football, Star/Ten/Willow relays + HD news',
      monthlyPriceInr: 99,
      monthlyPriceUsd: 1.49,
      maxDevices: 2,
      maxResolution: '1080p',
      includedCategories: ['Sports', 'News', 'India', 'Entertainment'],
      includedChannelIds: ['apex-101', 'apex-102', 'apex-103', 'apex-104', 'apex-109', 'apex-110'],
      isDefaultFree: false,
      isAllAccess: false,
      accentColor: 'emerald',
    },
    {
      id: 'bouquet-all-hd',
      name: 'Super 100+ HD Pack',
      tagline: 'All 100+ international & Indian channels in 1080p/4K',
      monthlyPriceInr: 149,
      monthlyPriceUsd: 2.49,
      maxDevices: 4,
      maxResolution: '4K',
      includedCategories: ['ALL'],
      includedChannelIds: [],
      isDefaultFree: false,
      isAllAccess: true,
      accentColor: 'amber',
    },
  ],
  activeSsaiBreaks: [],
  channelDrmMap: {},
  clusterSummary: {
    totalNodes: 4,
    onlineNodes: 4,
    totalCapacity: 115,
    assignedChannels: 0,
    failoverActiveCount: 0,
  },
  updatedAt: Date.now(),
};

const BroadcastContext = createContext<BroadcastContextType | null>(null);

const SETTINGS_STORAGE_KEY = 'apex_broadcast_user_settings_v1';

interface StoredUserSettings {
  activeChannelId?: string;
  viewingMode?: ViewingMode;
  hotSwitchActive?: boolean;
  selectedVodId?: string;
}

export const BroadcastProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  // 0. Firebase Authentication state (declared first so downstream channel callbacks safely reference currentUser)
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);

  // 1. Dual Viewing Mode initialized from URL/localStorage (Public TV always boots in Linear mode)
  const [viewingMode, setViewingMode] = useState<ViewingMode>(() => {
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const pathname = window.location.pathname || '';
        const isPublicRoute =
          params.get('view') === 'public_tv' ||
          params.get('mode') === 'public' ||
          pathname.startsWith('/watch') ||
          pathname.startsWith('/tv') ||
          pathname.startsWith('/guide');
        if (isPublicRoute) {
          return 'linear';
        }
        const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
        if (raw) {
          const parsed: StoredUserSettings = JSON.parse(raw);
          if (parsed.viewingMode === 'linear' || parsed.viewingMode === 'vod') {
            return parsed.viewingMode;
          }
        }
      } catch (e) {
        console.warn('Could not read stored viewingMode:', e);
      }
    }
    return 'linear';
  });

  // 2. Picture-in-Picture (PiP), Manual M3U8 Importer & Channel Assignments
  const [isPlayerPip, setIsPlayerPip] = useState<boolean>(false);
  const [autoPipOnScroll, setAutoPipOnScroll] = useState<boolean>(true);
  const [isManualImporterOpen, setIsManualImporterOpen] = useState<boolean>(false);
  const customChannelSeqRef = useRef<number>(1);

  const CHANNEL_ASSIGNMENTS_KEY = 'apex_channel_assignments_v2';
  const CUSTOM_CHANNELS_KEY = 'apex_custom_channels_v2';
  const CHANNEL_TIMELINES_KEY = 'apex_channel_timelines_v2';
  const FAVORITES_STORAGE_KEY = 'apex_favorite_channels_v1';
  const DELETED_CUSTOM_CHANNELS_KEY = 'bookkaaro_deleted_custom_channels_v1';
  const EPG_EDITS_STORAGE_KEY = 'bookkaaro_epg_edits_v1';

  const [favoriteChannelIds, setFavoriteChannelIds] = useState<Set<string>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
        if (raw) return new Set(JSON.parse(raw));
      } catch (e) {
        console.warn('Could not read favoriteChannelIds from localStorage:', e);
      }
    }
    return new Set(['apex-101']);
  });

  const toggleFavoriteChannel = useCallback((channelId: string) => {
    setFavoriteChannelIds((prev) => {
      const next = new Set(prev);
      if (next.has(channelId)) {
        next.delete(channelId);
      } else {
        next.add(channelId);
      }
      const nextArr = Array.from(next).slice(0, 50);
      try {
        localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(nextArr));
      } catch {}
      if (currentUser) {
        const userRef = doc(db, 'users', currentUser.uid);
        setDoc(
          userRef,
          {
            favoriteChannels: nextArr,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {});
      }
      return next;
    });
  }, [currentUser]);

  const OPERATOR_CONFIG_KEY = 'bookkaaro_operator_config_v1';
  const DEFAULT_OPERATOR_CONFIG: CableOperatorConfig = useMemo(
    () => ({
      operatorName: 'Book Kaaro Cable & IPTV',
      appShortName: 'BookKaaroTV',
      accentTheme: 'cyan',
      customViewerDomain: '',
      supportPhone: '+1 (800) 555-0199',
      supportEmail: 'support@bookkaaro.tv',
      resellerPackageTier: 'Enterprise MCN',
      hiddenCategories: [],
      allowedRegions: [],
      defaultChannelId: 'apex-101',
      enableAdsOnAllChannels: true,
      viewerWatermarkText: '',
      updatedAt: new Date().toISOString(),
    }),
    []
  );

  const [operatorConfig, setOperatorConfig] = useState<CableOperatorConfig>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(OPERATOR_CONFIG_KEY);
        if (raw) {
          return {
            operatorName: 'Book Kaaro Cable & IPTV',
            appShortName: 'BookKaaroTV',
            accentTheme: 'cyan',
            customViewerDomain: '',
            supportPhone: '+1 (800) 555-0199',
            supportEmail: 'support@bookkaaro.tv',
            resellerPackageTier: 'Enterprise MCN',
            hiddenCategories: [],
            allowedRegions: [],
            defaultChannelId: 'apex-101',
            enableAdsOnAllChannels: true,
            viewerWatermarkText: '',
            ...JSON.parse(raw),
          };
        }
      } catch {}
    }
    return {
      operatorName: 'Book Kaaro Cable & IPTV',
      appShortName: 'BookKaaroTV',
      accentTheme: 'cyan',
      customViewerDomain: '',
      supportPhone: '+1 (800) 555-0199',
      supportEmail: 'support@bookkaaro.tv',
      resellerPackageTier: 'Enterprise MCN',
      hiddenCategories: [],
      allowedRegions: [],
      defaultChannelId: 'apex-101',
      enableAdsOnAllChannels: true,
      viewerWatermarkText: '',
    };
  });
  const operatorConfigRef = useRef<CableOperatorConfig>(operatorConfig);
  operatorConfigRef.current = operatorConfig;

  const [operatorPlatform, setOperatorPlatform] = useState<OperatorPlatformPublicState>(
    DEFAULT_OPERATOR_PLATFORM_STATE
  );
  // Keep CAS subscriber session & signed token strictly in memory (never localStorage/sessionStorage)
  const [subscriberSession, setSubscriberSession] = useState<SubscriberSessionState | null>(null);
  const [subscriberDeviceId] = useState<string>(() => {
    if (typeof window === 'undefined') return `dev-${Date.now()}`;
    try {
      const existing = localStorage.getItem('bookkaaro_tv_device_id_v1');
      if (existing && existing.length >= 6) return existing;
      const generated =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `dev-${crypto.randomUUID().slice(0, 12)}`
          : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem('bookkaaro_tv_device_id_v1', generated);
      return generated;
    } catch {
      return `dev-${Date.now().toString(36)}`;
    }
  });

  const refreshOperatorPlatform = useCallback(async () => {
    try {
      const res = await fetch('/api/operator/platform');
      if (!res.ok) return;
      const data = await res.json();
      if (data && typeof data === 'object' && Array.isArray(data.bouquets)) {
        const { success: _s, ...platformState } = data;
        setOperatorPlatform(platformState as OperatorPlatformPublicState);
      }
    } catch {}
  }, []);

  const signInSubscriber = useCallback(
    async (identifier: string, pin: string, deviceName?: string) => {
      try {
        const res = await fetch('/api/cas/subscriber-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identifier: identifier.trim(),
            pin: pin.trim(),
            deviceId: subscriberDeviceId,
            deviceName:
              deviceName ||
              (typeof navigator !== 'undefined'
                ? navigator.userAgent.includes('Mobile')
                  ? 'Mobile TV Browser'
                  : 'Desktop / Smart TV'
                : 'TV Screen'),
            channelId: '*',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          return {
            ok: false,
            code: data.code || 'AUTH_FAILED',
            message: data.message || 'Subscriber sign-in failed.',
            activeDevices: data.activeDevices,
          };
        }
        setSubscriberSession({
          subscriber: data.subscriber,
          token: data.token,
          expiresAt: data.expiresAt,
          maxHeight: Number(data.maxHeight) || 1080,
          deviceId: subscriberDeviceId,
        });
        return { ok: true };
      } catch {
        return { ok: false, code: 'NETWORK_ERROR', message: 'Unable to reach CAS authentication server.' };
      }
    },
    [subscriberDeviceId]
  );

  const signOutSubscriber = useCallback(() => {
    setSubscriberSession(null);
  }, []);

  const tabClientIdRef = useRef<string>(`tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const operatorSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPublicViewerTab = useCallback(() => {
    if (typeof window === 'undefined') return false;
    const p = new URLSearchParams(window.location.search);
    const pathname = (window.location.pathname || '').toLowerCase();
    if (p.get('mode') === 'admin' || pathname.startsWith('/admin')) {
      return false;
    }
    const hostname = (window.location.hostname || '').toLowerCase();
    const customDomain = (operatorConfigRef.current?.customViewerDomain || '').trim().toLowerCase();
    const isCustomDomain =
      Boolean(customDomain) &&
      hostname !== 'localhost' &&
      hostname !== '127.0.0.1' &&
      (hostname === customDomain || hostname.endsWith(`.${customDomain}`));
    const isStandalonePwa =
      typeof window.matchMedia === 'function' &&
      (window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true);

    return (
      isCustomDomain ||
      isStandalonePwa ||
      p.get('view') === 'public_tv' ||
      p.get('mode') === 'public' ||
      p.get('app') === '1' ||
      pathname.startsWith('/watch') ||
      pathname.startsWith('/tv') ||
      pathname.startsWith('/guide') ||
      pathname.startsWith('/app')
    );
  }, []);

  const sanitizeClientMediaUrl = useCallback((url?: string | null): string => {
    if (!url || typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) {
      return resolvePlayableHlsUrl(trimmed, true);
    }
    return trimmed;
  }, []);

  const [channelAssignments, setChannelAssignments] = useState<Record<string, BroadcastProgram>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const rawCustom = localStorage.getItem(CUSTOM_CHANNELS_KEY);
        const parsedCustom = rawCustom ? JSON.parse(rawCustom) : [];
        const validCustomIds = new Set<string>(
          Array.isArray(parsedCustom) ? parsedCustom.map((c: any) => String(c?.channelId || '')) : []
        );
        const raw = localStorage.getItem(CHANNEL_ASSIGNMENTS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          const cleaned: Record<string, BroadcastProgram> = {};
          let pruned = false;
          for (const [k, v] of Object.entries<any>(parsed || {})) {
            if (!v || !v.streamUrl) continue;
            if (k.startsWith('custom-ch-') && !validCustomIds.has(k)) {
              pruned = true;
              continue;
            }
            const u = String(v.streamUrl).trim();
            cleaned[k] = {
              ...v,
              streamUrl: /^https?:\/\//i.test(u) ? resolvePlayableHlsUrl(u, true) : u,
            };
          }
          if (pruned) {
            try {
              localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(cleaned));
            } catch {}
          }
          return cleaned;
        }
      } catch (e) {
        console.warn('Could not read channelAssignments from localStorage:', e);
      }
    }
    return {};
  });
  const channelAssignmentsRef = useRef<Record<string, BroadcastProgram>>(channelAssignments);
  channelAssignmentsRef.current = channelAssignments;
  const unassignedChannelIdsRef = useRef<Set<string>>(new Set());
  const initialAssignmentsPushedRef = useRef<boolean>(false);
  const initialAdsPushedRef = useRef<boolean>(false);
  const initialPresetsPushedRef = useRef<boolean>(false);
  const ON_AIR_PRESETS_STORAGE_KEY = 'apex_on_air_presets_v1';
  const onAirPresetsRef = useRef<OnAirGraphicPreset[]>([]);

  const [channelTimelineAnchors, setChannelTimelineAnchors] = useState<Record<string, ChannelPlayoutTimeline>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(CHANNEL_TIMELINES_KEY);
        if (raw) return JSON.parse(raw);
      } catch (e) {
        console.warn('Could not read channel timelines from localStorage:', e);
      }
    }
    return {};
  });

  const [customChannels, setCustomChannels] = useState<EPGSchedule[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const rawDeleted = localStorage.getItem(DELETED_CUSTOM_CHANNELS_KEY);
        const deletedSet = new Set<string>(rawDeleted ? JSON.parse(rawDeleted) : []);
        const raw = localStorage.getItem(CUSTOM_CHANNELS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return parsed.filter((c: EPGSchedule) => c?.channelId && !deletedSet.has(c.channelId));
          }
        }
      } catch (e) {
        console.warn('Could not read customChannels from localStorage:', e);
      }
    }
    return [];
  });
  const customChannelsRef = useRef<EPGSchedule[]>(customChannels);
  customChannelsRef.current = customChannels;

  const deletedCustomIdsRef = useRef<Set<string>>((() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(DELETED_CUSTOM_CHANNELS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return new Set<string>(parsed.map(String));
        }
      } catch {}
    }
    return new Set<string>();
  })());

  const epgEditsRef = useRef<Record<string, BroadcastProgram[]>>((() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(EPG_EDITS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return parsed;
        }
      } catch {}
    }
    return {};
  })());

  // Helper to normalize channel ID across formats (e.g. 'apex-101', 'ch-101', '101', 'free-fifa-plus')
  const normalizeChannelId = useCallback((id: string | undefined, channelList: EPGSchedule[]): string => {
    if (!id) return 'apex-101';
    const cleanId = id.trim();
    // Fast-path exact ID match before scanning prefixes/numbers
    for (let i = 0; i < channelList.length; i += 1) {
      if (channelList[i].channelId === cleanId) return cleanId;
    }
    const lower = cleanId.toLowerCase();
    const digits = cleanId.replace(/\D/g, '');
    for (let i = 0; i < channelList.length; i += 1) {
      const c = channelList[i];
      if (
        c.channelId.toLowerCase() === lower ||
        c.channelId.replace('apex-', 'ch-') === cleanId ||
        c.channelId.replace('apex-', '') === cleanId ||
        (digits.length > 0 && String(c.channelNumber) === digits)
      ) {
        return c.channelId;
      }
    }
    return cleanId;
  }, []);

  const NETWORK_BRANDING_KEY = 'bookkaaro_network_branding_v1';
  const CHANNEL_OVERRIDES_KEY = 'bookkaaro_channel_overrides_v1';

  const DEFAULT_NETWORK_BRANDING: NetworkBranding = useMemo(
    () => ({
      networkName: 'Book Kaaro TV Network',
      tagline: 'Learn • Entertain • Enjoy',
      networkLogoUrl: '/assets/branding/bookkaaro-network-logo.png',
      networkIconUrl: '/assets/branding/bookkaaro-icon.png',
      showcaseBannerUrl: '/assets/branding/bookkaaro-network-showcase.webp',
    }),
    []
  );

  const [networkBranding, setNetworkBranding] = useState<NetworkBranding>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(NETWORK_BRANDING_KEY);
        if (raw) {
          return {
            networkName: 'Book Kaaro TV Network',
            tagline: 'Learn • Entertain • Enjoy',
            networkLogoUrl: '/assets/branding/bookkaaro-network-logo.png',
            networkIconUrl: '/assets/branding/bookkaaro-icon.png',
            showcaseBannerUrl: '/assets/branding/bookkaaro-network-showcase.webp',
            ...JSON.parse(raw),
          };
        }
      } catch {}
    }
    return {
      networkName: 'Book Kaaro TV Network',
      tagline: 'Learn • Entertain • Enjoy',
      networkLogoUrl: '/assets/branding/bookkaaro-network-logo.png',
      networkIconUrl: '/assets/branding/bookkaaro-icon.png',
      showcaseBannerUrl: '/assets/branding/bookkaaro-network-showcase.webp',
    };
  });

  type ChannelOverrideMap = Record<
    string,
    Partial<Pick<EPGSchedule, 'channelName' | 'callSign' | 'logoUrl' | 'category'>>
  >;

  const [channelOverrides, setChannelOverrides] = useState<ChannelOverrideMap>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(CHANNEL_OVERRIDES_KEY);
        if (raw) return JSON.parse(raw);
      } catch {}
    }
    return {};
  });

  // Builder: Merge dynamic schedules, all 61 Free Digital TV & Sports channels, assigned programs, overrides & custom channels
  const buildMergedChannels = useCallback(
    (
      baseTime: number,
      assignments: Record<string, BroadcastProgram>,
      customList: EPGSchedule[],
      favIds?: Set<string>,
      overrides?: ChannelOverrideMap
    ): EPGSchedule[] => {
      const defaultSchedules = generateScheduleForNow(baseTime);
      const combined = [...defaultSchedules];
      const activeOverrides = overrides || channelOverrides;
      const seenIds = new Set(combined.map((c) => c.channelId));
      const seenNumbers = new Set(combined.map((c) => c.channelNumber));

      for (const custom of customList) {
        if (!custom?.channelId || deletedCustomIdsRef.current.has(custom.channelId)) continue;
        if (!seenIds.has(custom.channelId)) {
          seenIds.add(custom.channelId);
          seenNumbers.add(custom.channelNumber);
          combined.push({
            ...custom,
            programs: (custom.programs || []).map((p) => {
              const candidate = (p.serverStreamUrl || p.streamUrl || '').trim();
              const safeUrl = sanitizeClientMediaUrl(candidate || p.streamUrl) || p.streamUrl;
              return safeUrl === p.streamUrl ? p : { ...p, streamUrl: safeUrl };
            }),
          });
        }
      }

      const blockStart = baseTime - (baseTime % (60 * 60 * 1000));
      const blockEnd = blockStart + 4 * 60 * 60 * 1000;
      const dayStr = new Date(baseTime).toISOString().split('T')[0];

      for (const fch of FREE_DIGITAL_CHANNELS) {
        if (seenIds.has(fch.id) || seenNumbers.has(fch.channelNumber)) {
          continue;
        }
        seenIds.add(fch.id);
        seenNumbers.add(fch.channelNumber);
        const playableUrl = getPlayableFreeChannelUrl(fch);
        const logoUri = getFreeChannelLogoDataUri(fch);
        const categoryLabel = fch.sportType ? `${fch.category} · ${fch.sportType}` : fch.category;
        combined.push({
          channelId: fch.id,
          channelName: fch.name,
          channelNumber: fch.channelNumber,
          callSign: fch.shortCode,
          resolution: fch.resolution,
          category: categoryLabel,
          logoUrl: logoUri,
          day: dayStr,
          programs: [
            {
              id: `free-prog-${fch.id}`,
              title: `${fch.name} · Live 24/7`,
              category: categoryLabel,
              contentType: fch.category === 'Sports' ? 'sports' : 'podcast',
              streamUrl: playableUrl,
              serverStreamUrl: fch.streamUrl,
              thumbnail: logoUri,
              description: fch.description,
              hostOrTeams: `${fch.name} (${fch.language})`,
              durationMinutes: 240,
              startTime: blockStart,
              endTime: blockEnd,
              isLive: true,
            },
          ],
        });
      }

      return combined.map((channel) => {
        const ov = activeOverrides[channel.channelId];
        const brandedChannel: EPGSchedule = ov
          ? {
              ...channel,
              channelName: ov.channelName || channel.channelName,
              callSign: ov.callSign || channel.callSign,
              logoUrl: ov.logoUrl || channel.logoUrl,
              category: ov.category || channel.category,
            }
          : channel;

        const editedPrograms = epgEditsRef.current[brandedChannel.channelId];
        const effectiveBrandedChannel: EPGSchedule =
          Array.isArray(editedPrograms) && editedPrograms.length > 0
            ? { ...brandedChannel, programs: editedPrograms }
            : brandedChannel;

        const assigned =
          assignments[effectiveBrandedChannel.channelId] ||
          assignments[effectiveBrandedChannel.channelId.replace('apex-', 'ch-')] ||
          assignments[effectiveBrandedChannel.channelId.replace('apex-', '')] ||
          assignments[effectiveBrandedChannel.channelNumber.toString()];
        const isFav = favIds
          ? favIds.has(effectiveBrandedChannel.channelId)
          : favoriteChannelIds.has(effectiveBrandedChannel.channelId);

        if (!assigned) {
          return {
            ...effectiveBrandedChannel,
            isFavorite: isFav,
          };
        }

        const safeAssignedUrl = sanitizeClientMediaUrl(assigned.streamUrl) || '/master_broadcast_feed.mp4';
        const durMs = (assigned.durationMinutes || 60) * 60 * 1000;
        const inferredContentType: BroadcastProgram['contentType'] =
          assigned.contentType ||
          (String(assigned.category || effectiveBrandedChannel.category || '').toLowerCase().includes('sport')
            ? 'sports'
            : String(assigned.category || effectiveBrandedChannel.category || '').toLowerCase().includes('biz') ||
              String(assigned.category || effectiveBrandedChannel.category || '').toLowerCase().includes('business')
            ? 'business'
            : 'podcast');
        const liveShow: BroadcastProgram = {
          ...assigned,
          title: assigned.title || effectiveBrandedChannel.channelName || 'Live Broadcast',
          contentType: inferredContentType,
          durationMinutes: assigned.durationMinutes || 60,
          streamUrl: safeAssignedUrl,
          id: `live-assigned-${brandedChannel.channelId}-${assigned.id || 'now'}`,
          startTime: baseTime - 1000,
          endTime: baseTime + durMs,
          isLive: true,
        };

        const existingPrograms = effectiveBrandedChannel.programs || [];
        const upcomingPrograms = existingPrograms.map((p, idx) => ({
          ...p,
          startTime: baseTime + durMs + idx * 30 * 60 * 1000,
          endTime: baseTime + durMs + (idx + 1) * 30 * 60 * 1000,
          isLive: false,
        }));

        return {
          ...effectiveBrandedChannel,
          isFavorite: isFav,
          programs: [liveShow, ...upcomingPrograms],
        };
      });
    },
    [favoriteChannelIds, channelOverrides, sanitizeClientMediaUrl]
  );

  const [channels, setChannels] = useState<EPGSchedule[]>(() => {
    const rawAssignments = typeof window !== 'undefined' ? localStorage.getItem(CHANNEL_ASSIGNMENTS_KEY) : null;
    const initialAssignments = rawAssignments ? JSON.parse(rawAssignments) : {};
    const rawCustom = typeof window !== 'undefined' ? localStorage.getItem(CUSTOM_CHANNELS_KEY) : null;
    const initialCustom = rawCustom ? JSON.parse(rawCustom) : [];
    const rawFavs = typeof window !== 'undefined' ? localStorage.getItem(FAVORITES_STORAGE_KEY) : null;
    const initialFavs = rawFavs ? new Set<string>(JSON.parse(rawFavs)) : new Set<string>(['apex-101']);
    const rawOverrides = typeof window !== 'undefined' ? localStorage.getItem(CHANNEL_OVERRIDES_KEY) : null;
    const initialOverrides = rawOverrides ? JSON.parse(rawOverrides) : {};
    return buildMergedChannels(Date.now(), initialAssignments, initialCustom, initialFavs, initialOverrides);
  });

  // Keep channels isFavorite flag in sync with favoriteChannelIds without cloning unchanged entries
  useEffect(() => {
    setChannels((prev) => {
      let changed = false;
      const next = prev.map((ch) => {
        const shouldFav = favoriteChannelIds.has(ch.channelId);
        if (Boolean(ch.isFavorite) !== shouldFav) {
          changed = true;
          return { ...ch, isFavorite: shouldFav };
        }
        return ch;
      });
      return changed ? next : prev;
    });
  }, [favoriteChannelIds]);

  const [activeChannelId, setActiveChannelIdState] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      try {
        const urlChannel = new URLSearchParams(window.location.search).get('channel');
        if (urlChannel && urlChannel.trim()) {
          return normalizeChannelId(urlChannel.trim(), channels);
        }
        const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
        if (raw) {
          const parsed: StoredUserSettings = JSON.parse(raw);
          if (parsed.activeChannelId) {
            return normalizeChannelId(parsed.activeChannelId, channels);
          }
        }
      } catch (e) {
        console.warn('Could not read stored activeChannelId:', e);
      }
    }
    return 'apex-101';
  });

  // Playout revision token for atomic player re-render and synchronization
  const [channelPlayoutRevision, setChannelPlayoutRevision] = useState<number>(0);
  const playoutRef = useRef<LinearPlayoutResult | null>(null);
  const activeChannelIdRef = useRef<string>(activeChannelId);
  activeChannelIdRef.current = activeChannelId;
  const syncChannelSwitchToBusRef = useRef<(channelId: string) => void>(() => {});
  const applyServerSwitcherRef = useRef<(remote: any) => void>(() => {});

  const setActiveChannelId = useCallback((id: string) => {
    const canonical = normalizeChannelId(id, channels);
    setActiveChannelIdState(canonical);
    setViewingMode('linear');
    setSelectedVodProgram(null);
    if (playoutRef.current?.hotSwitch?.isActive) {
      playoutRef.current.triggerHotSwitch(false);
    }
    setChannelPlayoutRevision((rev) => rev + 1);
    syncChannelSwitchToBusRef.current(canonical);
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}';
      const parsed = JSON.parse(raw);
      parsed.activeChannelId = canonical;
      parsed.viewingMode = 'linear';
      parsed.hotSwitchActive = false;
      delete parsed.selectedVodId;
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(parsed));
    } catch {}
  }, [channels, normalizeChannelId]);

  // Active Channel lookup with robust canonical fallback
  const activeChannel = useMemo(() => {
    const canonicalId = normalizeChannelId(activeChannelId, channels);
    return (
      channels.find((c) => c.channelId === canonicalId) ||
      channels.find((c) => c.channelId === activeChannelId) ||
      channels[0]
    );
  }, [channels, activeChannelId, normalizeChannelId]);

  // Immediately rebuild merged channels whenever assignments, custom channels, or overrides change (skip redundant initial mount rebuild)
  const skipInitialChannelRebuildRef = useRef<boolean>(true);
  useEffect(() => {
    if (skipInitialChannelRebuildRef.current) {
      skipInitialChannelRebuildRef.current = false;
      return;
    }
    setChannels(
      buildMergedChannels(Date.now(), channelAssignments, customChannels, favoriteChannelIds, channelOverrides)
    );
  }, [buildMergedChannels, channelAssignments, customChannels, channelOverrides]);

  // Periodic schedule refresh - ALWAYS preserves assigned videos & channel branding overrides!
  useEffect(() => {
    const interval = setInterval(() => {
      setChannels(
        buildMergedChannels(Date.now(), channelAssignments, customChannels, favoriteChannelIds, channelOverrides)
      );
    }, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [buildMergedChannels, channelAssignments, customChannels, favoriteChannelIds, channelOverrides]);

  // Master 24/7 Channel Playout Clock Engine
  // Calculates continuous linear broadcast time for any channel without pausing or resetting
  const getChannelPlayoutTime = useCallback(
    (channelId?: string, customDurationSec?: number): number => {
      const canonicalId = normalizeChannelId(channelId, channels);
      const anchor = channelTimelineAnchors[canonicalId] || (channelId ? channelTimelineAnchors[channelId] : undefined);

      let effectiveDuration = customDurationSec && customDurationSec > 0 ? customDurationSec : 0;
      if (!effectiveDuration && anchor?.durationSeconds) {
        effectiveDuration = anchor.durationSeconds;
      }

      // 1. If anchor exists with a valid epochStartTime:
      if (anchor && anchor.epochStartTime > 0) {
        if (anchor.isLive) {
          return 0;
        }
        const elapsed = Math.max(0, (Date.now() - anchor.epochStartTime) / 1000);
        return effectiveDuration > 0 ? (elapsed % effectiveDuration) : elapsed;
      }

      // 2. Check channel's active assigned video in channelAssignments
      const assigned = channelAssignments[canonicalId] || (channelId ? channelAssignments[channelId] : undefined);
      if (assigned && assigned.startTime) {
        const assignedDur = effectiveDuration > 0 ? effectiveDuration : (assigned.durationMinutes * 60 || 1800);
        const elapsed = Math.max(0, (Date.now() - assigned.startTime) / 1000);
        return assignedDur > 0 ? (elapsed % assignedDur) : elapsed;
      }

      // 3. Check channel's current scheduled program in EPG
      const ch = channels.find((c) => c.channelId === canonicalId || c.channelId === channelId);
      if (ch && ch.programs && ch.programs.length > 0) {
        const now = Date.now();
        const prog =
          ch.programs.find((p) => p.isLive) ||
          ch.programs.find((p) => now >= p.startTime && now < p.endTime) ||
          ch.programs[0];

        if (prog) {
          const progDuration = effectiveDuration > 0 ? effectiveDuration : (prog.durationMinutes * 60 || 1800);
          const elapsed = Math.max(0, (now - prog.startTime) / 1000);
          return progDuration > 0 ? (elapsed % progDuration) : elapsed;
        }
      }

      // 4. Default 30-minute linear playout block (modulo aligned)
      const defaultDur = effectiveDuration > 0 ? effectiveDuration : 1800;
      const halfHourSlot = Math.floor(Date.now() / (30 * 60 * 1000)) * (30 * 60 * 1000);
      return Math.max(0, (Date.now() - halfHourSlot) / 1000) % defaultDur;
    },
    [channelTimelineAnchors, channelAssignments, channels, normalizeChannelId]
  );

  // Calibrates playout timeline anchor for continuous real-world wall-clock sync
  const calibrateChannelPlayoutTime = useCallback(
    (channelId: string | undefined, currentVideoTimeSec: number = 0, durationSec?: number) => {
      if (typeof window === 'undefined' || currentVideoTimeSec < 0) return;
      const canonicalId = normalizeChannelId(channelId, channels);
      const now = Date.now();
      const calculatedEpoch = now - Math.round(currentVideoTimeSec * 1000);

      setChannelTimelineAnchors((prev) => {
        const existing = prev[canonicalId] || (channelId ? prev[channelId] : undefined);
        const effectiveDuration = durationSec && durationSec > 0 ? durationSec : existing?.durationSeconds || 1800;

        // Skip writing if drift is less than 3 seconds to avoid unnecessary rerenders
        if (
          existing &&
          Math.abs(existing.epochStartTime - calculatedEpoch) < 3000 &&
          Math.abs((existing.durationSeconds || 0) - effectiveDuration) < 1
        ) {
          return prev;
        }

        const updated = {
          ...prev,
          [canonicalId]: {
            channelId: canonicalId,
            epochStartTime: calculatedEpoch,
            durationSeconds: effectiveDuration,
            streamUrl: existing?.streamUrl || '',
            title: existing?.title,
            isLive: existing?.isLive,
          },
        };

        try {
          localStorage.setItem(CHANNEL_TIMELINES_KEY, JSON.stringify(updated));
        } catch {}

        return updated;
      });
    },
    [channels, normalizeChannelId]
  );

  // Assign ANY video to ANY channel with immediate live broadcast sync
  const assignVideoToChannel = useCallback(
    (
      channelId: string,
      video: Partial<BroadcastProgram> & { streamUrl: string; title: string },
      broadcastImmediately: boolean = true
    ) => {
      const durationMin = video.durationMinutes || 45;
      const durMs = durationMin * 60 * 1000;
      const now = Date.now();

      // Normalize channelId to canonical channel
      const digits = channelId.replace(/\D/g, '');
      const targetCh = channels.find(
        (c) =>
          c.channelId === channelId ||
          c.channelId.toLowerCase() === channelId.toLowerCase() ||
          c.channelId.replace('apex-', 'ch-') === channelId ||
          c.channelId.replace('apex-', '') === channelId ||
          (digits.length > 0 && c.channelNumber.toString() === digits)
      ) || channels[0];
      const canonicalId = targetCh ? targetCh.channelId : channelId;

      // Extract, clean YouTube URL, and proxy external HLS manifests automatically
      const rawInputUrl = video.streamUrl.trim();
      let cleanStreamUrl = rawInputUrl;
      const ytId = extractYouTubeVideoId(cleanStreamUrl);
      if (ytId && !cleanStreamUrl.includes('youtube.com/watch') && !cleanStreamUrl.includes('youtube-nocookie.com/embed')) {
        cleanStreamUrl = `https://www.youtube.com/watch?v=${ytId}`;
      } else if (/^https?:\/\//i.test(cleanStreamUrl)) {
        cleanStreamUrl = resolvePlayableHlsUrl(cleanStreamUrl, true);
      }

      unassignedChannelIdsRef.current.delete(canonicalId);
      unassignedChannelIdsRef.current.delete(canonicalId.replace('apex-', 'ch-'));
      unassignedChannelIdsRef.current.delete(String(targetCh?.channelNumber || 101));

      const programToAssign: BroadcastProgram = {
        id: video.id || `prog-assign-${Date.now()}`,
        title: video.title.trim() || 'Assigned Broadcast Video',
        category: video.category || 'Live Playout Ingest',
        contentType: video.contentType || 'podcast',
        streamUrl: cleanStreamUrl,
        ...(video.serverStreamUrl ? { serverStreamUrl: video.serverStreamUrl } : {}),
        thumbnail:
          video.thumbnail ||
          (ytId ? `https://img.youtube.com/vi/${ytId}/hqdefault.jpg` : 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=800&q=80'),
        description: video.description || `Assigned live broadcast on Channel ${targetCh?.channelNumber || 101}.`,
        hostOrTeams: video.hostOrTeams || 'Book Kaaro Channel Playout',
        durationMinutes: durationMin,
        startTime: now - 1000,
        endTime: now + durMs,
        isLive: true,
      };

      setChannelAssignments((prev) => {
        const updated = {
          ...prev,
          [canonicalId]: programToAssign,
          [canonicalId.replace('apex-', 'ch-')]: programToAssign,
          [String(targetCh?.channelNumber || 101)]: programToAssign,
        };
        try {
          localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(updated));
        } catch (e) {
          console.warn('Could not save channelAssignments to localStorage:', e);
        }
        return updated;
      });

      // Save persistent 24/7 channel timeline anchor so playout continues continuously
      setChannelTimelineAnchors((prev) => {
        const updated = {
          ...prev,
          [canonicalId]: {
            channelId: canonicalId,
            epochStartTime: now,
            durationSeconds: durMs / 1000,
            streamUrl: cleanStreamUrl,
            title: programToAssign.title,
            isLive: false,
          },
        };
        try {
          localStorage.setItem(CHANNEL_TIMELINES_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });

      setChannels((prevChannels) => {
        return prevChannels.map((ch) => {
          if (ch.channelId !== canonicalId && ch.channelId !== channelId) return ch;
          const liveShow: BroadcastProgram = {
            ...programToAssign,
            startTime: now - 1000,
            endTime: now + durMs,
            isLive: true,
          };
          const rest = (ch.programs || [])
            .filter((p) => p.id !== liveShow.id)
            .map((p, i) => ({
              ...p,
              startTime: now + durMs + i * 30 * 60 * 1000,
              endTime: now + durMs + (i + 1) * 30 * 60 * 1000,
              isLive: false,
            }));
          return {
            ...ch,
            programs: [liveShow, ...rest],
          };
        });
      });

      // Remote-safe copy: prefer persistent server URLs over transient browser blob: URLs
      const remoteStreamUrl =
        cleanStreamUrl.startsWith('blob:') && video.serverStreamUrl && !video.serverStreamUrl.startsWith('blob:')
          ? video.serverStreamUrl
          : cleanStreamUrl;
      const remoteProgramToSync: BroadcastProgram = {
        ...programToAssign,
        streamUrl: remoteStreamUrl,
      };

      // Sync to shared backend server channel state so remote public viewers & IPTV M3U receive the feed
      if (!remoteStreamUrl.startsWith('blob:')) {
        fetch('/api/channels/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'assign',
            clientId: tabClientIdRef.current,
            channelId: canonicalId,
            program: remoteProgramToSync,
          }),
        }).catch(() => {});
      }

      if (currentUser) {
        try {
          const chDoc = doc(db, 'broadcast_channels', canonicalId);
          setDoc(chDoc, {
            channelId: canonicalId,
            assignedVideo: remoteProgramToSync,
            updatedAt: new Date().toISOString(),
          }, { merge: true }).catch(() => {});

          const timelineDoc = doc(db, 'channel_timelines', canonicalId);
          setDoc(timelineDoc, {
            channelId: canonicalId,
            epochStartTime: now,
            durationSeconds: durMs / 1000,
            streamUrl: remoteStreamUrl,
            title: remoteProgramToSync.title,
            isLive: false,
            updatedAt: new Date().toISOString(),
          }, { merge: true }).catch(() => {});
        } catch {}
      }

      // Atomically bump playout revision only if modifying/switching the active live channel
      setChannelRuntimeHealth((prev) => {
        if (!prev[canonicalId]) return prev;
        const next = { ...prev };
        delete next[canonicalId];
        return next;
      });
      const currentActiveCanonical = normalizeChannelId(activeChannelIdRef.current, channels);
      if (broadcastImmediately || canonicalId === currentActiveCanonical) {
        setChannelPlayoutRevision((rev) => rev + 1);
      }

      if (broadcastImmediately) {
        setActiveChannelId(canonicalId);
        setViewingMode('linear');
        setSelectedVodProgram(null);
        try {
          const raw = localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}';
          const parsed = JSON.parse(raw);
          parsed.activeChannelId = canonicalId;
          parsed.viewingMode = 'linear';
          delete parsed.selectedVodId;
          localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(parsed));
        } catch {}
      }
    },
    [channels, currentUser, normalizeChannelId]
  );

  const applyOwnSlotBrandingAndAdsRef = useRef<
    ((slotId: string, branding?: OwnChannelBrandingOptions) => void) | null
  >(null);

  // Assign any free digital channel or manual HLS feed onto any of the 10 Own Channels (CH 101-110)
  const assignStreamToFlagshipSlot = useCallback(
    (
      targetSlotId: OwnChannelSlotId | string,
      source: {
        id?: string;
        title: string;
        streamUrl: string;
        serverStreamUrl?: string;
        category?: string;
        description?: string;
        thumbnail?: string;
        contentType?: 'sports' | 'podcast' | 'business' | 'movie' | 'news';
        hostOrTeams?: string;
        durationMinutes?: number;
      },
      broadcastImmediately: boolean = true,
      brandingOptions?: OwnChannelBrandingOptions
    ) => {
      const templateMatch = OWN_CHANNELS_CATALOG.find((c) => c.channelId === targetSlotId);
      const fallbackContentType: 'business' | 'podcast' | 'sports' = templateMatch?.contentType || 'podcast';
      const fallbackCategory = templateMatch?.category || 'Live Broadcast';

      const rawUrl = (source.streamUrl || '').trim();
      const rawServer = (source.serverStreamUrl || rawUrl).trim();
      const mappedContentType: 'business' | 'podcast' | 'sports' =
        source.contentType === 'sports'
          ? 'sports'
          : source.contentType === 'business'
          ? 'business'
          : source.contentType === 'podcast'
          ? 'podcast'
          : (source.category || '').toLowerCase().includes('sport')
          ? 'sports'
          : fallbackContentType;

      assignVideoToChannel(
        targetSlotId,
        {
          id: source.id || `own-assign-${targetSlotId}-${Date.now()}`,
          title: source.title || `Assigned Live Stream`,
          streamUrl: rawUrl,
          serverStreamUrl: rawServer,
          category: source.category || fallbackCategory,
          contentType: mappedContentType,
          description: source.description || `Digital stream assigned to ${targetSlotId.toUpperCase()}`,
          thumbnail: source.thumbnail,
          hostOrTeams: source.hostOrTeams || source.title,
          durationMinutes: source.durationMinutes || 180,
        },
        broadcastImmediately
      );

      if (brandingOptions && applyOwnSlotBrandingAndAdsRef.current) {
        applyOwnSlotBrandingAndAdsRef.current(targetSlotId, brandingOptions);
      }
    },
    [assignVideoToChannel]
  );

  // Unassign channel video (reset back to standard scheduled feed)
  const unassignChannelVideo = useCallback(
    (channelId: string) => {
      const digits = channelId.replace(/\D/g, '');
      const targetCh = channels.find(
        (c) =>
          c.channelId === channelId ||
          c.channelId.toLowerCase() === channelId.toLowerCase() ||
          (digits.length > 0 && c.channelNumber.toString() === digits)
      );
      const canonicalId = targetCh ? targetCh.channelId : channelId;

      unassignedChannelIdsRef.current.add(canonicalId);
      unassignedChannelIdsRef.current.add(canonicalId.replace('apex-', 'ch-'));
      unassignedChannelIdsRef.current.add(canonicalId.replace('apex-', ''));
      if (targetCh) unassignedChannelIdsRef.current.add(targetCh.channelNumber.toString());

      const updatedAssignments = { ...channelAssignmentsRef.current };
      delete updatedAssignments[canonicalId];
      delete updatedAssignments[canonicalId.replace('apex-', 'ch-')];
      delete updatedAssignments[canonicalId.replace('apex-', '')];
      if (targetCh) delete updatedAssignments[targetCh.channelNumber.toString()];
      channelAssignmentsRef.current = updatedAssignments;

      setChannelAssignments(updatedAssignments);
      try {
        localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(updatedAssignments));
      } catch {}

      setChannelTimelineAnchors((prev) => {
        const updated = { ...prev };
        delete updated[canonicalId];
        delete updated[canonicalId.replace('apex-', 'ch-')];
        try {
          localStorage.setItem(CHANNEL_TIMELINES_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });

      fetch('/api/channels/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'unassign',
          clientId: tabClientIdRef.current,
          channelId: canonicalId,
        }),
      }).catch(() => {});

      if (currentUser) {
        try {
          setDoc(
            doc(db, 'broadcast_channels', canonicalId),
            {
              channelId: canonicalId,
              assignedVideo: deleteField(),
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          ).catch(() => {});
        } catch {}
      }

      setChannels(buildMergedChannels(Date.now(), updatedAssignments, customChannelsRef.current));

      setChannelRuntimeHealth((prev) => {
        if (!prev[canonicalId]) return prev;
        const next = { ...prev };
        delete next[canonicalId];
        return next;
      });
      const currentActiveCanonical = normalizeChannelId(activeChannelIdRef.current, channels);
      if (canonicalId === currentActiveCanonical) {
        setChannelPlayoutRevision((rev) => rev + 1);
      }
    },
    [buildMergedChannels, channels, currentUser, normalizeChannelId]
  );

  // Add program directly to a channel's EPG schedule
  const addProgramToChannelSchedule = useCallback((channelId: string, program: BroadcastProgram) => {
    const canonicalId = normalizeChannelId(channelId, channels);

    setChannels((prev) => {
      return prev.map((ch) => {
        if (ch.channelId !== canonicalId) return ch;
        const existing = ch.programs || [];
        const newPrograms = [...existing, program].sort((a, b) => a.startTime - b.startTime);
        epgEditsRef.current = { ...epgEditsRef.current, [canonicalId]: newPrograms };
        try {
          localStorage.setItem(EPG_EDITS_STORAGE_KEY, JSON.stringify(epgEditsRef.current));
        } catch {}
        return { ...ch, programs: newPrograms };
      });
    });

    setCustomChannels((prev) => {
      return prev.map((ch) => {
        if (ch.channelId !== canonicalId) return ch;
        const existing = ch.programs || [];
        const newPrograms = [...existing, program].sort((a, b) => a.startTime - b.startTime);
        return { ...ch, programs: newPrograms };
      });
    });

    fetch('/api/channels/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'sync_epg_edits',
        clientId: tabClientIdRef.current,
        epgEdits: epgEditsRef.current,
      }),
    }).catch(() => {});

    const now = Date.now();
    const isCurrentlyLiveSlot = Boolean(program.isLive || (now >= program.startTime && now <= program.endTime));
    if (isCurrentlyLiveSlot) {
      setChannelAssignments((prev) => {
        const updated = {
          ...prev,
          [canonicalId]: program,
          [canonicalId.replace('apex-', 'ch-')]: program,
          [canonicalId.replace('apex-', '')]: program,
        };
        try {
          localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });
    }

    const currentActiveCanonical = normalizeChannelId(activeChannelIdRef.current, channels);
    if (canonicalId === currentActiveCanonical && isCurrentlyLiveSlot) {
      setChannelPlayoutRevision((rev) => rev + 1);
    }
  }, [channels, normalizeChannelId]);

  // Update an existing scheduled program in a channel
  const updateChannelProgram = useCallback((channelId: string, programId: string, updates: Partial<BroadcastProgram>) => {
    const canonicalId = normalizeChannelId(channelId, channels);

    setChannels((prev) => {
      return prev.map((ch) => {
        if (ch.channelId !== canonicalId) return ch;
        const updatedPrograms = (ch.programs || []).map((p) => {
          if (p.id !== programId) return p;
          return { ...p, ...updates };
        });
        epgEditsRef.current = { ...epgEditsRef.current, [canonicalId]: updatedPrograms };
        try {
          localStorage.setItem(EPG_EDITS_STORAGE_KEY, JSON.stringify(epgEditsRef.current));
        } catch {}
        return { ...ch, programs: updatedPrograms };
      });
    });

    fetch('/api/channels/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'sync_epg_edits',
        clientId: tabClientIdRef.current,
        epgEdits: epgEditsRef.current,
      }),
    }).catch(() => {});

    let updatedLiveAssignment = false;
    setChannelAssignments((prev) => {
      if (prev[canonicalId]?.id === programId) {
        updatedLiveAssignment = true;
        const updated = { ...prev, [canonicalId]: { ...prev[canonicalId], ...updates } };
        try {
          localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      }
      return prev;
    });

    const currentActiveCanonical = normalizeChannelId(activeChannelIdRef.current, channels);
    if (canonicalId === currentActiveCanonical && updatedLiveAssignment) {
      setChannelPlayoutRevision((rev) => rev + 1);
    }
  }, [channels, normalizeChannelId]);

  // Remove a program slot from a channel's EPG
  const removeProgramFromChannelSchedule = useCallback((channelId: string, programId: string) => {
    const canonicalId = normalizeChannelId(channelId, channels);

    setChannels((prev) => {
      return prev.map((ch) => {
        if (ch.channelId !== canonicalId) return ch;
        const filtered = (ch.programs || []).filter((p) => p.id !== programId);
        epgEditsRef.current = { ...epgEditsRef.current, [canonicalId]: filtered };
        try {
          localStorage.setItem(EPG_EDITS_STORAGE_KEY, JSON.stringify(epgEditsRef.current));
        } catch {}
        return { ...ch, programs: filtered };
      });
    });

    fetch('/api/channels/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'sync_epg_edits',
        clientId: tabClientIdRef.current,
        epgEdits: epgEditsRef.current,
      }),
    }).catch(() => {});

    if (channelAssignments[canonicalId]?.id === programId) {
      unassignChannelVideo(canonicalId);
    }
  }, [channels, channelAssignments, unassignChannelVideo, normalizeChannelId]);

  // Create a brand new custom digital TV channel and broadcast to it
  const createCustomChannel = useCallback(
    (
      channelName: string,
      channelNumber?: number,
      initialVideo?: Partial<BroadcastProgram> & { streamUrl: string; title: string },
      broadcastImmediately: boolean = true,
      channelMeta?: { category?: string; logoUrl?: string; resolution?: string; callSign?: string }
    ): string => {
      const seq = customChannelSeqRef.current++;
      const chId = `custom-ch-${Date.now()}-${seq}`;
      const chNum = channelNumber || 700 + customChannelsRef.current.length + 1;
      const now = Date.now();
      const durMin = initialVideo?.durationMinutes || 60;
      const durMs = durMin * 60 * 1000;
      const rawUrl = initialVideo?.streamUrl || '/master_broadcast_feed.mp4';
      const playableUrl = resolvePlayableHlsUrl(rawUrl, true);
      const cleanCategory = channelMeta?.category || initialVideo?.category || 'Custom HLS';
      const cleanLogo = channelMeta?.logoUrl || (initialVideo?.thumbnail?.startsWith('http') || initialVideo?.thumbnail?.startsWith('data:') ? initialVideo.thumbnail : undefined);
      const cleanCallSign =
        channelMeta?.callSign ||
        `${channelName.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6) || `CH${chNum}`}-HD`;

      const liveProg: BroadcastProgram = initialVideo
        ? {
            id: initialVideo.id || `prog-${Date.now()}-${seq}`,
            title: initialVideo.title,
            streamUrl: playableUrl,
            serverStreamUrl: rawUrl,
            thumbnail:
              cleanLogo ||
              initialVideo.thumbnail ||
              'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=800&q=80',
            category: cleanCategory,
            contentType: initialVideo.contentType || (cleanCategory.toLowerCase().includes('sport') ? 'sports' : 'podcast'),
            description: initialVideo.description || `Custom HLS broadcast channel live feed.`,
            hostOrTeams: initialVideo.hostOrTeams || channelName,
            durationMinutes: durMin,
            startTime: now - 1000,
            endTime: now + durMs,
            isLive: true,
          }
        : {
            id: `prog-default-${Date.now()}-${seq}`,
            title: `${channelName} Live Feed`,
            streamUrl: '/master_broadcast_feed.mp4',
            thumbnail:
              cleanLogo ||
              'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=800&q=80',
            category: cleanCategory,
            contentType: 'podcast',
            description: `Live digital TV transmission on ${channelName}.`,
            hostOrTeams: 'Book Kaaro TV Network',
            durationMinutes: 60,
            startTime: now - 1000,
            endTime: now + 60 * 60 * 1000,
            isLive: true,
          };

      const newSchedule: EPGSchedule = {
        channelId: chId,
        channelName,
        channelNumber: chNum,
        callSign: cleanCallSign,
        resolution: channelMeta?.resolution || '1080p HD',
        category: cleanCategory,
        logoUrl: cleanLogo || '/assets/branding/bookkaaro-network-logo.png',
        programs: [liveProg],
        day: new Date().toISOString().split('T')[0],
      };

      setCustomChannels((prev) => {
        const updated = [...prev, newSchedule];
        try {
          localStorage.setItem(CUSTOM_CHANNELS_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });

      if (initialVideo) {
        setChannelAssignments((prev) => {
          const updated = { ...prev, [chId]: liveProg };
          try {
            localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(updated));
          } catch {}
          return updated;
        });
      }

      setChannelTimelineAnchors((prev) => {
        const updated = {
          ...prev,
          [chId]: {
            channelId: chId,
            epochStartTime: now,
            durationSeconds: durMin * 60,
            streamUrl: liveProg.streamUrl,
            title: liveProg.title,
            isLive: true,
          },
        };
        try {
          localStorage.setItem(CHANNEL_TIMELINES_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });

      fetch('/api/channels/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_channel',
          clientId: tabClientIdRef.current,
          customChannel: newSchedule,
        }),
      }).catch(() => {});

      if (currentUser) {
        try {
          const chDoc = doc(db, 'broadcast_channels', chId);
          setDoc(chDoc, {
            channelId: chId,
            channelName,
            channelNumber: chNum,
            callSign: cleanCallSign,
            resolution: channelMeta?.resolution || '1080p HD',
            assignedVideo: liveProg,
            isCustom: true,
            ownerUid: currentUser.uid,
            updatedAt: new Date().toISOString(),
          }, { merge: true }).catch(() => {});
        } catch {}
      }

      setChannels((prev) => [...prev, newSchedule]);

      if (broadcastImmediately) {
        setChannelPlayoutRevision((rev) => rev + 1);
        setActiveChannelId(chId);
        setViewingMode('linear');
        setSelectedVodProgram(null);
      }
      return chId;
    },
    [currentUser]
  );

  // Batch import multiple manual / M3U / M3U8 channels at once
  const createCustomChannelsBatch = useCallback(
    (
      items: Array<{
        channelName: string;
        channelNumber?: number;
        streamUrl: string;
        category?: string;
        logoUrl?: string;
        resolution?: string;
      }>,
      tuneFirst: boolean = true
    ): string[] => {
      if (!items.length) return [];
      const now = Date.now();
      const usedNumbers = new Set<number>(channels.map((c) => Number(c.channelNumber)));
      let nextNum = Math.max(701, ...Array.from(usedNumbers).filter(Number.isFinite).map((n) => n + 1));

      const createdSchedules: EPGSchedule[] = [];
      const newAssignments: Record<string, BroadcastProgram> = {};
      const dayStr = new Date(now).toISOString().split('T')[0];

      for (const item of items) {
        const rawUrl = (item.streamUrl || '').trim();
        if (!rawUrl) continue;
        const seq = customChannelSeqRef.current++;
        const chId = `custom-ch-${now}-${seq}`;
        let chNum = item.channelNumber && !usedNumbers.has(item.channelNumber) ? item.channelNumber : nextNum;
        while (usedNumbers.has(chNum)) {
          chNum += 1;
        }
        usedNumbers.add(chNum);
        nextNum = Math.max(nextNum, chNum + 1);

        const cleanName = (item.channelName || `Channel ${chNum}`).trim();
        const cleanCategory = (item.category || 'Custom HLS').trim();
        const playableUrl = resolvePlayableHlsUrl(rawUrl, true);
        const cleanLogo =
          item.logoUrl && /^https?:\/\//i.test(item.logoUrl)
            ? item.logoUrl
            : '/assets/branding/bookkaaro-network-logo.png';
        const cleanCallSign = `${cleanName.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6) || `CH${chNum}`}-HD`;

        const liveProg: BroadcastProgram = {
          id: `prog-${now}-${seq}`,
          title: `${cleanName} · Live`,
          streamUrl: playableUrl,
          serverStreamUrl: rawUrl,
          thumbnail: cleanLogo,
          category: cleanCategory,
          contentType: cleanCategory.toLowerCase().includes('sport') ? 'sports' : 'podcast',
          description: `Manually imported HLS stream (${cleanCategory}).`,
          hostOrTeams: cleanName,
          durationMinutes: 240,
          startTime: now - 1000,
          endTime: now + 240 * 60 * 1000,
          isLive: true,
        };

        const sched: EPGSchedule = {
          channelId: chId,
          channelName: cleanName,
          channelNumber: chNum,
          callSign: cleanCallSign,
          resolution: item.resolution || 'Auto HD',
          category: cleanCategory,
          logoUrl: cleanLogo,
          programs: [liveProg],
          day: dayStr,
        };

        createdSchedules.push(sched);
        newAssignments[chId] = liveProg;
      }

      if (createdSchedules.length === 0) return [];

      const nextCustomList = [...customChannelsRef.current, ...createdSchedules];
      customChannelsRef.current = nextCustomList;
      for (const s of createdSchedules) {
        deletedCustomIdsRef.current.delete(s.channelId);
      }
      try {
        localStorage.setItem(DELETED_CUSTOM_CHANNELS_KEY, JSON.stringify(Array.from(deletedCustomIdsRef.current)));
        // Keep localStorage within safe quota limits for large M3U imports
        const persistable = nextCustomList.slice(-400);
        localStorage.setItem(CUSTOM_CHANNELS_KEY, JSON.stringify(persistable));
      } catch {}
      setCustomChannels(nextCustomList);

      fetch('/api/channels/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: tabClientIdRef.current,
          customChannels: nextCustomList,
        }),
      }).catch(() => {});

      if (currentUser) {
        for (const s of createdSchedules.slice(0, 40)) {
          try {
            setDoc(
              doc(db, 'broadcast_channels', s.channelId),
              {
                channelId: s.channelId,
                channelName: s.channelName,
                channelNumber: s.channelNumber,
                callSign: s.callSign,
                category: s.category || 'Custom HLS',
                logoUrl: s.logoUrl && !s.logoUrl.startsWith('data:') ? s.logoUrl.slice(0, 500) : '',
                resolution: s.resolution || 'Auto HD',
                assignedVideo: newAssignments[s.channelId],
                isCustom: true,
                ownerUid: currentUser.uid,
                updatedAt: new Date().toISOString(),
              },
              { merge: true }
            ).catch(() => {});
          } catch {}
        }
      }

      setChannels((prev) => [...prev, ...createdSchedules]);

      if (tuneFirst && createdSchedules[0]) {
        setChannelPlayoutRevision((rev) => rev + 1);
        setActiveChannelId(createdSchedules[0].channelId);
        setViewingMode('linear');
        setSelectedVodProgram(null);
      }

      return createdSchedules.map((s) => s.channelId);
    },
    [channels, currentUser]
  );

  // Remove a manually created / imported custom channel
  const removeCustomChannel = useCallback(
    (channelId: string) => {
      deletedCustomIdsRef.current.add(channelId);
      const remainingCustom = customChannelsRef.current.filter((c) => c.channelId !== channelId);
      customChannelsRef.current = remainingCustom;
      try {
        localStorage.setItem(DELETED_CUSTOM_CHANNELS_KEY, JSON.stringify(Array.from(deletedCustomIdsRef.current)));
        localStorage.setItem(CUSTOM_CHANNELS_KEY, JSON.stringify(remainingCustom));
      } catch {}
      setCustomChannels(remainingCustom);

      setChannelAssignments((prev) => {
        if (!(channelId in prev)) return prev;
        const next = { ...prev };
        delete next[channelId];
        channelAssignmentsRef.current = next;
        try {
          localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });

      setChannels((prev) => prev.filter((c) => c.channelId !== channelId));
      if (activeChannelIdRef.current === channelId) {
        setActiveChannelId('apex-101');
      }

      fetch('/api/channels/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete_channel',
          channelId,
          clientId: tabClientIdRef.current,
          customChannels: remainingCustom,
        }),
      }).catch(() => {});

      if (currentUser) {
        try {
          deleteDoc(doc(db, 'broadcast_channels', channelId)).catch(() => {});
        } catch {}
      }
    },
    [currentUser, setActiveChannelId]
  );

  // 3. Linear Playout Hook
  const playout = useLinearPlayout({
    channelSchedule: activeChannel,
    autoPlay: true,
  });
  playoutRef.current = playout;

  // 3b. Per-Channel Runtime Playout Health Map ('ON AIR' | 'IDLE' | 'ERROR')
  const [isLiveStudioBroadcasting, setIsLiveStudioBroadcasting] = useState<boolean>(false);
  const [channelRuntimeHealth, setChannelRuntimeHealth] = useState<
    Record<
      string,
      {
        status?: ChannelPlayoutStatus;
        rawHealth?: ChannelPlayoutHealth['rawHealth'];
        reason?: string;
        lastUpdated: number;
      }
    >
  >({});

  const reportChannelHealth = useCallback(
    (
      channelId: string,
      update: {
        status?: ChannelPlayoutStatus;
        rawHealth?: ChannelPlayoutHealth['rawHealth'];
        reason?: string;
      }
    ) => {
      const canonicalId = normalizeChannelId(channelId, channels);
      setChannelRuntimeHealth((prev) => {
        const existing = prev[canonicalId];
        if (
          existing &&
          existing.status === update.status &&
          existing.rawHealth === update.rawHealth &&
          existing.reason === update.reason
        ) {
          return prev;
        }
        return {
          ...prev,
          [canonicalId]: {
            ...update,
            lastUpdated: Date.now(),
          },
        };
      });
    },
    [channels, normalizeChannelId]
  );

  const clearChannelError = useCallback(
    (channelId: string) => {
      const canonicalId = normalizeChannelId(channelId, channels);
      setChannelRuntimeHealth((prev) => {
        const existing = prev[canonicalId];
        if (!existing || existing.status !== 'ERROR') return prev;
        const next = { ...prev };
        delete next[canonicalId];
        return next;
      });
    },
    [channels, normalizeChannelId]
  );

  const prevStreamHealthRef = useRef(playout.streamHealth);
  useEffect(() => {
    const chId = activeChannel?.channelId;
    if (!chId) return;
    if (playout.streamHealth === 'error') {
      reportChannelHealth(chId, {
        status: 'ERROR',
        rawHealth: playout.streamHealth,
        reason: playout.streamError || 'Upstream signal interrupted — failover active',
      });
    } else if (
      playout.streamHealth === 'optimal' &&
      (prevStreamHealthRef.current === 'error' || prevStreamHealthRef.current === 'recovering')
    ) {
      clearChannelError(chId);
    }
    prevStreamHealthRef.current = playout.streamHealth;
  }, [activeChannel?.channelId, playout.streamHealth, playout.streamError, reportChannelHealth, clearChannelError]);

  const freeStaticIssueMap = useMemo(() => {
    const issueMap = new Map<string, string>();
    for (const fch of FREE_DIGITAL_CHANNELS) {
      if (fch.streamHealth === 'issue') {
        issueMap.set(fch.id, fch.issueReason || 'Slow or unstable upstream stream');
      }
    }
    return issueMap;
  }, []);

  const channelHealthMap = useMemo<Record<string, ChannelPlayoutHealth>>(() => {
    const map: Record<string, ChannelPlayoutHealth> = {};
    const activeCanonical = activeChannel?.channelId || normalizeChannelId(activeChannelId, channels);
    const now = Date.now();

    for (const ch of channels) {
      const runtime = channelRuntimeHealth[ch.channelId];
      const staticIssueReason = freeStaticIssueMap.get(ch.channelId);
      const assigned =
        channelAssignments[ch.channelId] ||
        channelAssignments[ch.channelId.replace('apex-', 'ch-')] ||
        channelAssignments[ch.channelNumber.toString()];
      const currentProg =
        assigned ||
        ch.programs?.find((p) => p.isLive) ||
        ch.programs?.find((p) => now >= p.startTime && now < p.endTime) ||
        ch.programs?.[0];
      const hasStream = Boolean(currentProg?.streamUrl && currentProg.streamUrl.trim().length > 0);

      if (!hasStream) {
        map[ch.channelId] = {
          channelId: ch.channelId,
          status: 'ERROR',
          rawHealth: 'error',
          reason: 'No playable stream URL configured',
          lastUpdated: now,
        };
        continue;
      }

      const isActiveLinear =
        ch.channelId === activeCanonical && viewingMode === 'linear' && !isLiveStudioBroadcasting;

      if (isActiveLinear) {
        if (playout.streamHealth === 'error') {
          map[ch.channelId] = {
            channelId: ch.channelId,
            status: 'ERROR',
            rawHealth: playout.streamHealth,
            reason: playout.streamError || 'Upstream signal interrupted — failover active',
            lastUpdated: now,
          };
        } else if (runtime?.status === 'ERROR' && runtime?.rawHealth !== 'recovering') {
          map[ch.channelId] = {
            channelId: ch.channelId,
            status: 'ERROR',
            rawHealth: runtime.rawHealth || 'error',
            reason: runtime.reason || 'Playback decode or network failure',
            lastUpdated: runtime.lastUpdated,
          };
        } else if (!playout.isPlaying) {
          map[ch.channelId] = {
            channelId: ch.channelId,
            status: 'IDLE',
            rawHealth: 'idle',
            reason: 'Playout paused by operator',
            lastUpdated: now,
          };
        } else {
          map[ch.channelId] = {
            channelId: ch.channelId,
            status: 'ON AIR',
            rawHealth: playout.streamHealth === 'buffering' ? 'buffering' : 'optimal',
            reason:
              playout.streamHealth === 'buffering'
                ? 'Live playout buffering'
                : `On Air · ${currentProg?.title || ch.channelName}`,
            lastUpdated: now,
          };
        }
      } else {
        if (runtime?.status === 'ERROR') {
          map[ch.channelId] = {
            channelId: ch.channelId,
            status: 'ERROR',
            rawHealth: runtime.rawHealth || 'error',
            reason: runtime.reason || 'Channel stream error detected',
            lastUpdated: runtime.lastUpdated,
          };
        } else if (runtime?.status === 'ON AIR') {
          map[ch.channelId] = {
            channelId: ch.channelId,
            status: 'ON AIR',
            rawHealth: runtime.rawHealth || 'optimal',
            reason: runtime.reason || `On Air · ${currentProg?.title || ch.channelName}`,
            lastUpdated: runtime.lastUpdated,
          };
        } else if (staticIssueReason) {
          map[ch.channelId] = {
            channelId: ch.channelId,
            status: 'ERROR',
            rawHealth: 'error',
            reason: staticIssueReason,
            lastUpdated: now,
          };
        } else {
          map[ch.channelId] = {
            channelId: ch.channelId,
            status: 'IDLE',
            rawHealth: 'idle',
            reason:
              ch.channelId === activeCanonical && viewingMode === 'vod'
                ? 'Standby (VOD On-Demand active)'
                : ch.channelId === activeCanonical && isLiveStudioBroadcasting
                ? 'Standby (Live Studio override active)'
                : 'Standby · Ready for instant cutover',
            lastUpdated: now,
          };
        }
      }
    }
    return map;
  }, [
    channels,
    activeChannel?.channelId,
    activeChannelId,
    normalizeChannelId,
    channelRuntimeHealth,
    channelAssignments,
    viewingMode,
    isLiveStudioBroadcasting,
    playout.streamHealth,
    playout.streamError,
    playout.isPlaying,
  ]);

  const getChannelPlayoutHealth = useCallback(
    (channelId: string): ChannelPlayoutHealth => {
      const canonicalId = normalizeChannelId(channelId, channels);
      return (
        channelHealthMap[canonicalId] || {
          channelId: canonicalId,
          status: 'IDLE',
          rawHealth: 'idle',
          reason: 'Standby',
          lastUpdated: Date.now(),
        }
      );
    },
    [channelHealthMap, channels, normalizeChannelId]
  );

  // =========================================================================
  // 3c. Automated Smart Failover Engine (Proactive Health Probe + Auto Backup)
  // =========================================================================
  const SMART_FAILOVER_CONFIG_KEY = 'bookkaaro_smart_failover_config_v1';
  const [smartFailover, setSmartFailover] = useState<SmartFailoverState>(() => {
    let savedEnabled = true;
    let savedBackupType: 'backup_feed' | 'technical_slate' = 'backup_feed';
    let savedBackupUrl = '/master_broadcast_feed.mp4';
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(SMART_FAILOVER_CONFIG_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (typeof parsed.enabled === 'boolean') savedEnabled = parsed.enabled;
          if (parsed.backupType === 'backup_feed' || parsed.backupType === 'technical_slate') {
            savedBackupType = parsed.backupType;
          }
          if (typeof parsed.backupStreamUrl === 'string' && parsed.backupStreamUrl.trim()) {
            savedBackupUrl = parsed.backupStreamUrl.trim();
          }
        }
      } catch {}
    }
    return {
      enabled: savedEnabled,
      isFailoverActive: false,
      activeChannelId: 'apex-101',
      backupType: savedBackupType,
      backupStreamUrl: savedBackupUrl,
      triggerReason: null,
      failoverTriggeredAt: null,
      failoverCount: 0,
      lastProbeAt: null,
      lastProbeStatus: 'healthy',
      primaryStreamUrl: null,
    };
  });
  const smartFailoverRef = useRef<SmartFailoverState>(smartFailover);
  smartFailoverRef.current = smartFailover;
  const sustainedBufferingSinceRef = useRef<number | null>(null);

  const setSmartFailoverConfig = useCallback(
    (patch: Partial<Pick<SmartFailoverState, 'enabled' | 'backupType' | 'backupStreamUrl'>>) => {
      setSmartFailover((prev) => {
        const next: SmartFailoverState = {
          ...prev,
          ...patch,
          ...(patch.enabled === false ? { isFailoverActive: false, triggerReason: null, primaryStreamUrl: null } : {}),
        };
        try {
          localStorage.setItem(
            SMART_FAILOVER_CONFIG_KEY,
            JSON.stringify({
              enabled: next.enabled,
              backupType: next.backupType,
              backupStreamUrl: next.backupStreamUrl,
            })
          );
        } catch {}
        return next;
      });
    },
    []
  );

  const triggerManualFailover = useCallback(
    (reason: string = 'Operator engaged Smart Failover backup', mode?: 'backup_feed' | 'technical_slate') => {
      const chId = activeChannel?.channelId || activeChannelIdRef.current;
      const primaryUrl = playoutRef.current?.activeStreamUrl || null;
      setSmartFailover((prev) => ({
        ...prev,
        isFailoverActive: true,
        activeChannelId: chId,
        backupType: mode || prev.backupType,
        triggerReason: reason,
        failoverTriggeredAt: Date.now(),
        failoverCount: prev.failoverCount + 1,
        lastProbeAt: Date.now(),
        lastProbeStatus: 'failed',
        primaryStreamUrl: prev.primaryStreamUrl || primaryUrl,
      }));
      BroadcastLogger.logRecovery('SMART_FAILOVER_ENGAGED', `[${chId}] ${reason}`, {
        channelId: chId,
        primaryUrl,
        mode: mode || smartFailoverRef.current.backupType,
      });
    },
    [activeChannel?.channelId]
  );

  const restoreFromFailover = useCallback(() => {
    const prevPrimary = smartFailoverRef.current.primaryStreamUrl;
    const chId = smartFailoverRef.current.activeChannelId || activeChannel?.channelId || activeChannelIdRef.current;
    sustainedBufferingSinceRef.current = null;
    setSmartFailover((prev) => ({
      ...prev,
      isFailoverActive: false,
      triggerReason: null,
      failoverTriggeredAt: null,
      lastProbeAt: Date.now(),
      lastProbeStatus: 'healthy',
      primaryStreamUrl: null,
    }));
    clearChannelError(chId);
    playoutRef.current?.recoverStream?.();
    setChannelPlayoutRevision((rev) => rev + 1);
    BroadcastLogger.logRecovery('SMART_FAILOVER_RESTORED', `[${chId}] Primary feed restored to air.`, {
      channelId: chId,
      primaryUrl: prevPrimary,
    });
  }, [activeChannel?.channelId, clearChannelError]);

  // Reset Smart Failover cleanly on manual channel change
  useEffect(() => {
    sustainedBufferingSinceRef.current = null;
    setSmartFailover((prev) => {
      if (!prev.isFailoverActive && prev.activeChannelId === activeChannelId) return prev;
      return {
        ...prev,
        isFailoverActive: false,
        activeChannelId,
        triggerReason: null,
        failoverTriggeredAt: null,
        lastProbeStatus: 'healthy',
        primaryStreamUrl: null,
      };
    });
  }, [activeChannelId]);

  // Reactive Failover Watchdog: triggers when stream errors terminally or stalls > 15s continuously
  useEffect(() => {
    if (!smartFailover.enabled || viewingMode !== 'linear' || isLiveStudioBroadcasting) return;
    if (playout.activeAdBreak) return;

    const chId = activeChannel?.channelId || activeChannelId;
    const runtimeHealth = channelRuntimeHealth[chId];
    const isTerminalError =
      playout.streamHealth === 'error' ||
      (runtimeHealth?.status === 'ERROR' && runtimeHealth?.rawHealth !== 'recovering');

    if (isTerminalError && !smartFailoverRef.current.isFailoverActive) {
      const reason =
        runtimeHealth?.reason ||
        playout.streamError ||
        'Upstream stream failure detected by Smart Failover watchdog';
      triggerManualFailover(reason);
      return;
    }

    if (playout.streamHealth === 'buffering' || playout.streamHealth === 'recovering') {
      if (!sustainedBufferingSinceRef.current) {
        sustainedBufferingSinceRef.current = Date.now();
      } else if (
        Date.now() - sustainedBufferingSinceRef.current > 15000 &&
        !smartFailoverRef.current.isFailoverActive
      ) {
        triggerManualFailover('Sustained stream stall (>15s) — auto-switched to failover backup');
      }
    } else if (playout.streamHealth === 'optimal') {
      sustainedBufferingSinceRef.current = null;
    }
  }, [
    smartFailover.enabled,
    viewingMode,
    isLiveStudioBroadcasting,
    playout.activeAdBreak,
    playout.streamHealth,
    playout.streamError,
    activeChannel?.channelId,
    activeChannelId,
    channelRuntimeHealth,
    triggerManualFailover,
  ]);

  // Proactive Preflight Stream Health Probe & Auto-Recovery Loop (every 25s, after 12s initial tune cushion)
  useEffect(() => {
    if (typeof window === 'undefined' || !smartFailover.enabled || viewingMode !== 'linear') return;
    let cancelled = false;

    const probeUrlHealth = async (targetUrl: string): Promise<{ ok: boolean; reason?: string }> => {
      if (!targetUrl) return { ok: false, reason: 'Empty stream URL' };
      const trimmed = targetUrl.trim();
      if (trimmed.startsWith('blob:') || trimmed === 'live-pipe' || trimmed.startsWith('stream://')) {
        return { ok: true };
      }
      const ytId = extractYouTubeVideoId(trimmed);
      if (ytId) {
        try {
          const r = await fetch(`/api/youtube/oembed?videoId=${encodeURIComponent(ytId)}`, {
            signal: AbortSignal.timeout(6000),
          });
          if (!r.ok) return { ok: false, reason: `YouTube oEmbed check HTTP ${r.status}` };
          const d = await r.json().catch(() => ({}));
          if (d?.embeddable === false) {
            return { ok: false, reason: `YouTube Error 150: Embedding disabled for ${ytId}` };
          }
          return { ok: true };
        } catch {
          return { ok: true };
        }
      }

      if (trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed)) {
        const isProxyUrl = trimmed.startsWith('/api/proxy/hls');
        const isLocalHls =
          trimmed.startsWith('/api/channels/') ||
          trimmed.startsWith('/api/hls-fallback/') ||
          trimmed.startsWith('/api/stream/youtube/loopback/');
        const probeTarget = isProxyUrl
          ? (trimmed.includes('probe=') ? trimmed : `${trimmed}&probe=1`)
          : /^http:\/\//i.test(trimmed)
          ? `${buildMediaProxyUrl(trimmed)}&probe=1`
          : trimmed;

        try {
          const isInternalManifest = isLocalHls || (probeTarget.startsWith('/') && probeTarget.toLowerCase().includes('.m3u8'));
          const probeRes = await fetch(probeTarget, {
            method: probeTarget.startsWith('/') ? 'GET' : 'HEAD',
            signal: AbortSignal.timeout(10000),
          });
          // Many live CDNs return 405 Method Not Allowed or 403 on HEAD while GET/Hls.js streams play fine
          if (!probeTarget.startsWith('/') && (probeRes.status === 405 || probeRes.status === 403)) {
            return { ok: true };
          }
          if (!probeRes.ok && probeRes.status !== 206) {
            return { ok: false, reason: `Upstream HTTP ${probeRes.status} on ${trimmed}` };
          }
          const ct = (probeRes.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('application/json')) {
            const payload = await probeRes.json().catch(() => null);
            if (!payload?.ok) {
              return { ok: false, reason: `Upstream HTTP ${payload?.status || probeRes.status} on ${trimmed}` };
            }
            return { ok: true };
          }
          if (isInternalManifest) {
            const manifestBody = await probeRes.text();
            if (!manifestBody.trimStart().startsWith('#EXTM3U')) {
              return { ok: false, reason: `Invalid HLS manifest response (missing #EXTM3U) on ${trimmed}` };
            }
          }
          return { ok: true };
        } catch (err: any) {
          // Cross-origin direct HTTPS servers commonly deny browser CORS HEAD while <video>/Hls.js plays normally
          if (/^https:\/\//i.test(trimmed) && playoutRef.current?.streamHealth !== 'error') {
            return { ok: true };
          }
          return { ok: false, reason: err?.message || 'Proactive stream probe unreachable' };
        }
      }

      return { ok: true };
    };

    const runProactiveCheck = async () => {
      if (cancelled || isPublicViewerTab() || playoutRef.current?.activeAdBreak) return;
      const state = smartFailoverRef.current;

      // Never hijack an actively playing, non-paused main <video> element that already has decoded frames
      if (!state.isFailoverActive && typeof document !== 'undefined') {
        const mainVideo = document.querySelector('video[data-apex-main-player="true"]') as HTMLVideoElement | null;
        if (mainVideo && !mainVideo.paused && mainVideo.readyState >= 2 && !mainVideo.error) {
          setSmartFailover((prev) =>
            prev.lastProbeStatus === 'healthy' ? prev : { ...prev, lastProbeAt: Date.now(), lastProbeStatus: 'healthy' }
          );
          return;
        }
      }

      const candidateUrl = state.isFailoverActive
        ? state.primaryStreamUrl || ''
        : playoutRef.current?.activeStreamUrl || '';
      if (!candidateUrl) return;
      // Avoid probing fallback MP4 against itself
      if (!state.isFailoverActive && (candidateUrl === '/master_broadcast_feed.mp4' || candidateUrl === '/api/stream/master_broadcast_feed.mp4')) {
        return;
      }

      setSmartFailover((prev) => ({ ...prev, lastProbeStatus: 'probing', lastProbeAt: Date.now() }));
      const result = await probeUrlHealth(candidateUrl);
      if (cancelled) return;

      if (!result.ok && !smartFailoverRef.current.isFailoverActive) {
        // Re-check <video> in case stream finished buffering while probe was in flight
        const mainVideoAfter =
          typeof document !== 'undefined'
            ? (document.querySelector('video[data-apex-main-player="true"]') as HTMLVideoElement | null)
            : null;
        if (mainVideoAfter && !mainVideoAfter.paused && mainVideoAfter.readyState >= 2 && !mainVideoAfter.error) {
          setSmartFailover((prev) => ({ ...prev, lastProbeAt: Date.now(), lastProbeStatus: 'healthy' }));
          return;
        }
        triggerManualFailover(result.reason || 'Proactive health check failed');
      } else if (result.ok && smartFailoverRef.current.isFailoverActive && smartFailoverRef.current.primaryStreamUrl) {
        restoreFromFailover();
      } else {
        setSmartFailover((prev) => ({
          ...prev,
          lastProbeAt: Date.now(),
          lastProbeStatus: result.ok ? 'healthy' : 'failed',
        }));
      }
    };

    const initialTimer = setTimeout(runProactiveCheck, 12000);
    const interval = setInterval(runProactiveCheck, 25000);
    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [
    smartFailover.enabled,
    viewingMode,
    activeChannelId,
    isPublicViewerTab,
    triggerManualFailover,
    restoreFromFailover,
  ]);

  // Restore channel & viewing mode settings from localStorage on boot
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed: StoredUserSettings = JSON.parse(raw);
        // Only engage hot-switch if explicitly turned on during the current session
        if (parsed.hotSwitchActive && !playout.hotSwitch.isActive) {
          playout.triggerHotSwitch(true);
        }
      }
    } catch (e) {
      console.warn('Could not restore user settings from localStorage:', e);
    }
  }, []);

  // 4. Google OAuth & YouTube Stream Broadcast Credentials
  const [googleAccessToken, setGoogleAccessTokenState] = useState<string | null>(() => {
    try {
      return localStorage.getItem('google_access_token') || localStorage.getItem('youtube_token') || null;
    } catch {
      return null;
    }
  });

  const setGoogleAccessToken = useCallback((token: string | null) => {
    setGoogleAccessTokenState(token);
    try {
      if (token) {
        localStorage.setItem('google_access_token', token);
        localStorage.setItem('youtube_token', token);
      } else {
        localStorage.removeItem('google_access_token');
      }
    } catch {}
  }, []);

  const [youtubeStreamKey, setYoutubeStreamKeyState] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('youtube_stream_key');
      return saved && saved.trim() ? saved.trim() : '';
    } catch {
      return '';
    }
  });

  const setYoutubeStreamKey = useCallback((key: string) => {
    setYoutubeStreamKeyState(key);
    try {
      localStorage.setItem('youtube_stream_key', key);
    } catch {}
  }, []);

  const [youtubeBroadcastId, setYoutubeBroadcastIdState] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('youtube_broadcast_id');
      if (saved && saved !== 'dp8PhLsUcFE') return saved;
      return 'RyUoz0-hRLk';
    } catch {
      return 'RyUoz0-hRLk';
    }
  });

  const setYoutubeBroadcastId = useCallback((id: string) => {
    setYoutubeBroadcastIdState(id);
    try {
      localStorage.setItem('youtube_broadcast_id', id);
    } catch {}
  }, []);

  useEffect(() => {
    testConnection().catch(() => {});
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      setIsAuthLoading(false);

      // If user logs in, sync or create user doc
      if (user) {
        try {
          const userRef = doc(db, 'users', user.uid);
          await setDoc(
            userRef,
            {
              uid: user.uid,
              displayName: user.displayName || 'Viewer',
              email: user.email || '',
              photoURL: user.photoURL || '',
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        } catch (err) {
          // Non-fatal profile sync log
          console.warn('Could not sync user profile to Firestore:', err);
        }
      }
    });

    return () => unsubscribe();
  }, []);

  const signIn = async (): Promise<string | null> => {
    try {
      const res = await signInWithGoogle();
      if (res?.accessToken) {
        setGoogleAccessToken(res.accessToken);
        return res.accessToken;
      }
      return null;
    } catch (err) {
      console.error('Sign-in failed:', err);
      return null;
    }
  };

  const signOutUser = async () => {
    try {
      await logOut();
      setGoogleAccessToken(null);
    } catch (err) {
      console.error('Sign-out failed:', err);
    }
  };

  // 5. VOD Catalog & Search/Filter + Permanent LocalStorage/IndexedDB + Firestore Sync
  const VOD_STORAGE_KEY = 'apex_vod_catalog_v2';
  const LOCAL_UPLOADS_STORAGE_KEY = 'apex_user_uploaded_programs_v1';
  const DELETED_VOD_IDS_KEY = 'apex_deleted_vod_ids_v1';

  const getDeletedVodIds = (): Set<string> => {
    if (typeof window === 'undefined') return new Set();
    try {
      const raw = localStorage.getItem(DELETED_VOD_IDS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return new Set(parsed);
      }
    } catch {}
    return new Set();
  };

  // Helper to read locally uploaded programs
  const getStoredLocalUploads = (): BroadcastProgram[] => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(LOCAL_UPLOADS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.warn('Could not read LOCAL_UPLOADS_STORAGE_KEY:', e);
    }
    return [];
  };

  const [vodCatalog, setVodCatalog] = useState<BroadcastProgram[]>(() => {
    try {
      if (typeof window !== 'undefined') {
        const deletedIds = getDeletedVodIds();
        const localUploads = getStoredLocalUploads().filter((p) => !deletedIds.has(p.id));
        const saved = localStorage.getItem(VOD_STORAGE_KEY);
        let parsedSaved: BroadcastProgram[] = [];
        if (saved) {
          try {
            parsedSaved = JSON.parse(saved);
          } catch {}
        }
        
        // Merge localUploads, parsedSaved, and MOCK_VOD_CATALOG with title deduplication and error filtering
        const combined = [...localUploads, ...(Array.isArray(parsedSaved) ? parsedSaved : [])];
        const titleMap = new Map<string, BroadcastProgram>();
        for (const prog of combined) {
          if (!prog?.id || deletedIds.has(prog.id) || !prog.streamUrl || !prog.streamUrl.trim()) continue;
          if (prog.streamUrl.includes('error') || prog.title?.toLowerCase().includes('error')) continue;
          const normKey = prog.title.trim().toLowerCase();
          // Always keep the newest/most complete entry
          titleMap.set(normKey, prog);
        }
        for (const mock of MOCK_VOD_CATALOG) {
          const normKey = mock.title.trim().toLowerCase();
          if (!titleMap.has(normKey) && !deletedIds.has(mock.id)) {
            titleMap.set(normKey, mock);
          }
        }
        return Array.from(titleMap.values());
      }
    } catch (e) {
      console.warn('Could not read cached VOD catalog from localStorage:', e);
    }
    return MOCK_VOD_CATALOG;
  });

  const [selectedVodProgram, setSelectedVodProgram] = useState<BroadcastProgram | null>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
        if (raw) {
          const parsed: StoredUserSettings = JSON.parse(raw);
          if (parsed.selectedVodId) {
            const localUploads = getStoredLocalUploads();
            const allCandidates = [...localUploads, ...MOCK_VOD_CATALOG];
            const found = allCandidates.find((p) => p.id === parsed.selectedVodId);
            if (found) return found;
          }
        }
      } catch (e) {
        console.warn('Could not restore selected VOD from localStorage:', e);
      }
    }
    return null;
  });
  
  // Automatically sync BroadcastProvider state to localStorage across browser refreshes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const payload: StoredUserSettings = {
        activeChannelId,
        viewingMode,
        hotSwitchActive: playout.hotSwitch.isActive,
        selectedVodId: selectedVodProgram?.id,
      };
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {
      console.warn('Failed to sync BroadcastProvider state to localStorage:', err);
    }
  }, [activeChannelId, viewingMode, playout.hotSwitch.isActive, selectedVodProgram?.id]);

  const [vodSearchQuery, setVodSearchQuery] = useState<string>('');
  const [vodCategoryFilter, setVodCategoryFilter] = useState<string>('all');
  const [isUploadModalOpen, setIsUploadModalOpen] = useState<boolean>(false);
  const [uploadModalTab, setUploadModalTab] = useState<'file' | 'drive' | 'url' | 'youtube'>('file');
  const [screenShareNotice, setScreenShareNotice] = useState<string | null>(null);

  const openUploadModal = useCallback((tab: 'file' | 'drive' | 'url' | 'youtube' = 'file') => {
    setUploadModalTab(tab);
    setIsUploadModalOpen(true);
  }, []);

  const openDrivePicker = useCallback(() => {
    setUploadModalTab('drive');
    setIsUploadModalOpen(true);
  }, []);

  // Restore any persisted media items from IndexedDB vault on mount
  useEffect(() => {
    getAllStoredMedia()
      .then(async (storedItems) => {
        if (storedItems && storedItems.length > 0) {
          // Resolve playable URLs for stored items
          const resolvedItems: BroadcastProgram[] = [];
          for (const item of storedItems) {
            let playableUrl = item.serverStreamUrl || '';
            if (!playableUrl && item.blob) {
              try {
                playableUrl = (await getStoredMediaUrl(item.id)) || '';
              } catch {}
            }
            resolvedItems.push({
              id: item.id,
              title: item.name,
              category: 'Vault Media',
              startTime: item.createdAt || Date.now(),
              endTime: (item.createdAt || Date.now()) + (item.durationMinutes || 30) * 60 * 1000,
              streamUrl: playableUrl,
              ...(item.serverStreamUrl ? { serverStreamUrl: item.serverStreamUrl } : {}),
              contentType: 'podcast',
              description: `Locally preserved high-definition video ingest (${item.aspectRatio || '16:9'}).`,
              thumbnail:
                item.thumbnailUrl ||
                'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=800&q=80',
              durationMinutes: item.durationMinutes || 30,
              tags: ['Custom Upload', item.aspectRatio || '16:9'],
            });
          }

          setVodCatalog((prev) => {
            const map = new Map<string, BroadcastProgram>();
            // Add restored items first
            for (const item of resolvedItems) {
              map.set(item.id, item);
            }
            // Add existing items if not present or replace if existing had empty streamUrl
            for (const p of prev) {
              if (!map.has(p.id)) {
                map.set(p.id, p);
              } else if (!map.get(p.id)!.streamUrl && p.streamUrl) {
                map.set(p.id, p);
              }
            }
            const updated = Array.from(map.values());
            try {
              const customOnly = updated.filter((p) => !MOCK_VOD_CATALOG.some((m) => m.id === p.id));
              localStorage.setItem(LOCAL_UPLOADS_STORAGE_KEY, JSON.stringify(customOnly));
            } catch (err) {
              console.warn('LocalStorage sync warning:', err);
            }
            return updated;
          });
        }
      })
      .catch((err) => {
        console.warn('IndexedDB sync error:', err);
      });
  }, []);

  // Sync custom VODs from Firestore WITHOUT wiping local custom uploads
  useEffect(() => {
    const customVodsPath = 'custom_vods';
    const unsub = onSnapshot(
      collection(db, customVodsPath),
      (snapshot) => {
        const cloudVods: BroadcastProgram[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          cloudVods.push({
            id: data.id || docSnap.id,
            title: data.title,
            category: data.category || 'Custom Upload',
            startTime: Date.now(),
            endTime: Date.now() + (data.durationMinutes || 30) * 60 * 1000,
            streamUrl: data.streamUrl,
            contentType: data.contentType || 'podcast',
            description: data.description || '',
            thumbnail: data.thumbnail || 'https://images.unsplash.com/photo-1579546929518-9e396f3cc809?auto=format&fit=crop&w=800&q=80',
            hostOrTeams: data.uploaderEmail ? `Uploaded by ${data.uploaderEmail}` : undefined,
            durationMinutes: data.durationMinutes || 30,
            isLive: false,
          });
        });

        if (cloudVods.length > 0) {
          setVodCatalog((prev) => {
            const cloudIds = new Set(cloudVods.map((c) => c.id));
            const staticIds = new Set(MOCK_VOD_CATALOG.map((m) => m.id));
            // Crucial: preserve local uploads that are not in cloudVods or static catalog
            const localCustomUploads = prev.filter((c) => !cloudIds.has(c.id) && !staticIds.has(c.id));
            const merged = [...localCustomUploads, ...cloudVods, ...MOCK_VOD_CATALOG];
            try {
              const allCustom = [...localCustomUploads, ...cloudVods];
              localStorage.setItem(VOD_STORAGE_KEY, JSON.stringify(allCustom));
            } catch (e) {
              console.warn('Failed to cache Firestore VODs:', e);
            }
            return merged;
          });
        }
      },
      (error) => {
        console.warn('Notice syncing custom VODs from Firestore:', error?.message || error);
      }
    );

    return () => unsub();
  }, []);

  const lastSyncedAdBreakIdRef = useRef<string | null>(null);

  // Sync broadcast channel assignments & custom channels from Server State (GET + SSE) for remote Public TV viewers
  const [isLiveLoopbackActive, setIsLiveLoopbackActive] = useState<boolean>(false);
  const [liveLoopbackChannelId, setLiveLoopbackChannelId] = useState<string | null>(null);
  const initialCampaignsPushedRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let isMounted = true;

    const applyServerState = (payload: any, fromSse: boolean = false) => {
      if (!isMounted || !payload || typeof payload !== 'object') return;
      const isPublic = isPublicViewerTab();

      setIsLiveLoopbackActive(Boolean(payload.isLiveLoopbackActive));
      setLiveLoopbackChannelId(payload.liveLoopbackChannelId || null);

      // Ignore self-echoes on SSE in Admin Studio so active client timers/state aren't clobbered
      if (fromSse && !isPublic && payload.lastClientId && payload.lastClientId === tabClientIdRef.current) {
        return;
      }

      if (Array.isArray(payload.deletedCustomChannelIds)) {
        for (const dId of payload.deletedCustomChannelIds) {
          if (typeof dId === 'string' && dId) deletedCustomIdsRef.current.add(dId);
        }
      }
      if (payload.epgEdits && typeof payload.epgEdits === 'object') {
        epgEditsRef.current = { ...epgEditsRef.current, ...payload.epgEdits };
      }

      const srvCustom: EPGSchedule[] = Array.isArray(payload.customChannels)
        ? payload.customChannels.filter((c: EPGSchedule) => c?.channelId && !deletedCustomIdsRef.current.has(c.channelId))
        : [];
      const srvAssignments: Record<string, BroadcastProgram> =
        payload.assignments && typeof payload.assignments === 'object' ? payload.assignments : {};

      if (srvCustom.length > 0 || isPublic || Array.isArray(payload.deletedCustomChannelIds)) {
        setCustomChannels((prev) => {
          if (isPublic) return srvCustom;
          const map = new Map<string, EPGSchedule>();
          for (const c of prev) {
            if (!deletedCustomIdsRef.current.has(c.channelId)) map.set(c.channelId, c);
          }
          for (const c of srvCustom) {
            if (!deletedCustomIdsRef.current.has(c.channelId)) map.set(c.channelId, c);
          }
          return Array.from(map.values());
        });
      }

      setChannelAssignments((prev) => {
        const next: Record<string, BroadcastProgram> = {};

        // On Admin Studio, keep locally persisted manual assignments unless explicitly unassigned
        if (!isPublic) {
          for (const [k, existing] of Object.entries(prev)) {
            if (existing?.streamUrl && !unassignedChannelIdsRef.current.has(k)) {
              next[k] = existing;
            }
          }
        }

        for (const [k, remoteProg] of Object.entries(srvAssignments)) {
          if (!remoteProg || !remoteProg.streamUrl) continue;
          if (!isPublic && unassignedChannelIdsRef.current.has(k)) continue;
          const existingLocal = next[k];
          if (!existingLocal || remoteProg.id !== existingLocal.id || remoteProg.streamUrl !== existingLocal.streamUrl) {
            next[k] = remoteProg;
          }
        }

        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(next);
        let changed = prevKeys.length !== nextKeys.length;
        if (!changed) {
          for (const k of nextKeys) {
            if (!prev[k] || prev[k].id !== next[k].id || prev[k].streamUrl !== next[k].streamUrl) {
              changed = true;
              break;
            }
          }
        }
        if (changed && !isPublic) {
          try {
            localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(next));
          } catch {}
        }
        return changed ? next : prev;
      });

      // On Admin Studio initial boot: if server restarted with empty assignments, push local persisted non-blob assignments up
      if (!isPublic && !initialAssignmentsPushedRef.current && Object.keys(srvAssignments).length === 0) {
        initialAssignmentsPushedRef.current = true;
        const pushEntries = Object.entries(channelAssignmentsRef.current).filter(
          ([k, prog]) => prog?.streamUrl && !prog.streamUrl.startsWith('blob:') && !unassignedChannelIdsRef.current.has(k)
        );
        if (pushEntries.length > 0) {
          fetch('/api/channels/state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              clientId: tabClientIdRef.current,
              assignments: Object.fromEntries(pushEntries),
            }),
          }).catch(() => {});
        }
      }

      // Apply live TV Channel Logo Bug, Network Branding, Operator Config, Ad Engine Policy, Channel Overrides, On-Air Graphic Overlay, Active Commercial Break, and Ticker updates
      const isSelfOperatorEcho =
        Boolean(payload.sourceClientId && payload.sourceClientId === tabClientIdRef.current) ||
        operatorSyncTimerRef.current !== null;

      if (!isSelfOperatorEcho && payload.operatorConfig && typeof payload.operatorConfig === 'object') {
        setOperatorConfig((prev) => {
          const next = { ...prev, ...payload.operatorConfig };
          try {
            localStorage.setItem(OPERATOR_CONFIG_KEY, JSON.stringify(next));
          } catch {}
          return next;
        });
      }
      if (payload.adEngineConfig && typeof payload.adEngineConfig === 'object') {
        setAdEngineConfig((prev) => {
          const srvCfg = payload.adEngineConfig;
          const nextInterval = srvCfg.intervalSeconds
            ? Math.max(0.25, Math.round((Number(srvCfg.intervalSeconds) / 60) * 100) / 100)
            : prev.intervalMinutes;
          const nextEnabled = typeof srvCfg.enabled === 'boolean' ? srvCfg.enabled : prev.enabled;
          const next: AdEngineConfig = {
            ...prev,
            enabled: nextEnabled,
            intervalMinutes: nextInterval,
            defaultDurationSeconds: Number(srvCfg.durationSeconds) || prev.defaultDurationSeconds,
            defaultDisplayMode: (srvCfg.displayMode || prev.defaultDisplayMode) as AdEngineConfig['defaultDisplayMode'],
            targetChannelIds: Array.isArray(srvCfg.targetChannelIds) && srvCfg.targetChannelIds.length > 0
              ? srvCfg.targetChannelIds
              : prev.targetChannelIds,
            nextBreakAt: nextEnabled ? (prev.nextBreakAt || Date.now() + nextInterval * 60_000) : null,
          };
          return next;
        });
      }
      if (!isSelfOperatorEcho && payload.networkBranding && typeof payload.networkBranding === 'object') {
        setNetworkBranding((prev) => ({ ...prev, ...payload.networkBranding }));
        if (payload.networkBranding.operatorConfig && typeof payload.networkBranding.operatorConfig === 'object') {
          setOperatorConfig((prev) => ({ ...prev, ...payload.networkBranding.operatorConfig }));
        }
      }
      if (payload.channelOverrides && typeof payload.channelOverrides === 'object') {
        setChannelOverrides((prev) => ({ ...prev, ...payload.channelOverrides }));
      }
      if (payload.channelLogo && typeof payload.channelLogo === 'object') {
        setChannelLogo((prev) => ({
          ...prev,
          ...payload.channelLogo,
          showLiveBadge: false,
          showClock: false,
        }));
      }
      if (payload.onAirGraphic !== undefined) {
        const remoteGfx = payload.onAirGraphic;
        if (!remoteGfx || !remoteGfx.isActive) {
          setOnAirGraphic(null);
        } else if (!remoteGfx.holdIndefinitely && remoteGfx.durationSeconds > 0 && remoteGfx.startedAt) {
          const elapsed = Math.max(0, Math.floor((Date.now() - Number(remoteGfx.startedAt)) / 1000));
          const remaining = Number(remoteGfx.durationSeconds) - elapsed;
          if (remaining <= 0) {
            setOnAirGraphic(null);
          } else {
            setOnAirGraphic({ ...remoteGfx, timeRemainingSeconds: remaining });
          }
        } else {
          setOnAirGraphic(remoteGfx);
        }
      }
      if (payload.activeAdBreak !== undefined) {
        const remoteBreak = payload.activeAdBreak;
        if (!remoteBreak) {
          if (
            isPublic ||
            (playoutRef.current?.activeAdBreak &&
              lastSyncedAdBreakIdRef.current === playoutRef.current.activeAdBreak.id &&
              Number(payload.updatedAt || 0) >= Number(playoutRef.current.activeAdBreak.startedAt || 0))
          ) {
            playoutRef.current?.syncExternalAdBreak?.(null);
          }
        } else if (remoteBreak.id !== playoutRef.current?.activeAdBreak?.id) {
          const dur = Number(remoteBreak.durationSeconds) || 15;
          const startedAt = Number(remoteBreak.startedAt) || Date.now();
          const elapsed = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
          const remaining = dur - elapsed;
          if (remaining > 0) {
            playoutRef.current?.syncExternalAdBreak?.(remoteBreak, remaining);
          } else if (isPublic) {
            playoutRef.current?.syncExternalAdBreak?.(null);
          }
        }
      }
      if (Array.isArray(payload.tickerItems) && payload.tickerItems.length > 0) {
        const remoteCustoms = payload.tickerItems.filter(
          (item: any) => item && (item.isCustom || String(item.id || '').startsWith('custom-ticker-'))
        );
        if (isPublic) {
          setCustomTickerItems(remoteCustoms);
          customTickerItemsRef.current = remoteCustoms;
          setTickerItems(payload.tickerItems);
        } else {
          const customIds = new Set(customTickerItemsRef.current.map((c) => c.id));
          const merged = [
            ...customTickerItemsRef.current,
            ...payload.tickerItems.filter((item: any) => item && !customIds.has(item.id)),
          ];
          setTickerItems(merged);
        }
      }
      if (Array.isArray(payload.adCampaigns)) {
        if (!isPublic && payload.adCampaigns.length === 0 && adCampaignsRef.current.length > 0 && !initialCampaignsPushedRef.current) {
          initialCampaignsPushedRef.current = true;
          fetch('/api/channels/state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'sync_campaigns',
              clientId: tabClientIdRef.current,
              adCampaigns: adCampaignsRef.current,
            }),
          }).catch(() => {});
        } else if (isPublic || payload.adCampaigns.length > 0) {
          setAdCampaigns(payload.adCampaigns);
          try {
            localStorage.setItem('bookkaaro_ad_campaigns_v1', JSON.stringify(payload.adCampaigns));
          } catch {}
        }
      }
      if (Array.isArray(payload.adInventory)) {
        if (!isPublic && !initialAdsPushedRef.current && payload.adInventory.length === 0) {
          initialAdsPushedRef.current = true;
          fetch('/api/channels/state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'sync_ads',
              clientId: tabClientIdRef.current,
              adInventory: adInventoryRef.current,
              selectedAdCreativeId: selectedAdCreativeIdRef.current,
            }),
          }).catch(() => {});
        } else if (isPublic || payload.adInventory.length > 0) {
          setAdInventory(payload.adInventory);
          saveAdInventoryToStorage(payload.adInventory);
          if (typeof payload.selectedAdCreativeId === 'string' && payload.selectedAdCreativeId) {
            setSelectedAdCreativeId(payload.selectedAdCreativeId);
          }
        }
      } else if (!isPublic && !initialAdsPushedRef.current) {
        initialAdsPushedRef.current = true;
        fetch('/api/channels/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'sync_ads',
            clientId: tabClientIdRef.current,
            adInventory: adInventoryRef.current,
            selectedAdCreativeId: selectedAdCreativeIdRef.current,
          }),
        }).catch(() => {});
      }
      if (Array.isArray(payload.onAirPresets)) {
        if (isPublic || payload.onAirPresets.length > 0) {
          setOnAirPresets(payload.onAirPresets);
          try {
            localStorage.setItem(ON_AIR_PRESETS_STORAGE_KEY, JSON.stringify(payload.onAirPresets));
          } catch {}
        }
      } else if (!isPublic && !initialPresetsPushedRef.current && onAirPresetsRef.current.length > 0) {
        initialPresetsPushedRef.current = true;
        fetch('/api/channels/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'sync_presets',
            clientId: tabClientIdRef.current,
            onAirPresets: onAirPresetsRef.current,
          }),
        }).catch(() => {});
      }
      if (payload.switcherState && typeof payload.switcherState === 'object') {
        applyServerSwitcherRef.current(payload.switcherState);
      }
      if (payload.operatorPlatform && typeof payload.operatorPlatform === 'object') {
        setOperatorPlatform(payload.operatorPlatform);
      }
    };

    fetch('/api/channels/state')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => applyServerState(data, false))
      .catch(() => {});

    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/channels/state-stream');
      es.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          applyServerState(data, true);
        } catch {}
      };
    } catch {}

    return () => {
      isMounted = false;
      if (es) es.close();
    };
  }, [isPublicViewerTab]);

  // Refresh short-lived CAS stream token every 60 seconds while subscriber is signed in
  useEffect(() => {
    if (!subscriberSession?.subscriber?.id) return;
    const subId = subscriberSession.subscriber.id;
    const timer = setInterval(() => {
      fetch('/api/cas/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscriberId: subId,
          deviceId: subscriberDeviceId,
          channelId: '*',
        }),
      })
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            setSubscriberSession(null);
            return;
          }
          setSubscriberSession((prev) =>
            prev
              ? {
                  ...prev,
                  subscriber: data.subscriber || prev.subscriber,
                  token: data.token || prev.token,
                  expiresAt: data.expiresAt || prev.expiresAt,
                  maxHeight: Number(data.maxHeight) || prev.maxHeight,
                }
              : null
          );
        })
        .catch(() => {});
    }, 60_000);
    return () => clearInterval(timer);
  }, [subscriberSession?.subscriber?.id, subscriberDeviceId]);



  // Sync broadcast channels from Firestore
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'broadcast_channels'),
      (snapshot) => {
        const cloudChannels: EPGSchedule[] = [];
        const cloudAssignments: Record<string, BroadcastProgram> = {};
        const cloudOverrides: ChannelOverrideMap = {};

        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          const normalizedAssignedVideo: BroadcastProgram | undefined = data.assignedVideo
            ? {
                ...data.assignedVideo,
                id: data.assignedVideo.id || `cloud-prog-${data.channelId || docSnap.id}`,
                title: data.assignedVideo.title || data.channelName || 'Live Broadcast',
                contentType:
                  data.assignedVideo.contentType ||
                  (String(data.assignedVideo.category || data.category || '').toLowerCase().includes('sport')
                    ? 'sports'
                    : 'podcast'),
                durationMinutes: data.assignedVideo.durationMinutes || 60,
                startTime: data.assignedVideo.startTime || Date.now() - 1000,
                endTime: data.assignedVideo.endTime || Date.now() + 60 * 60 * 1000,
              }
            : undefined;
          if (data.isCustom && data.channelId && data.channelName && !deletedCustomIdsRef.current.has(data.channelId)) {
            cloudChannels.push({
              channelId: data.channelId,
              channelName: data.channelName,
              channelNumber: data.channelNumber || 104,
              callSign: data.callSign || `BK-CH${data.channelNumber || 104}`,
              resolution: data.resolution || '1080p60 HD',
              category: data.category,
              logoUrl: data.logoUrl,
              programs: normalizedAssignedVideo ? [normalizedAssignedVideo] : [],
              day: new Date().toISOString().split('T')[0],
            });
          } else if (data.channelId && (data.channelName || data.logoUrl || data.callSign || data.category)) {
            cloudOverrides[data.channelId] = {
              ...(data.channelName ? { channelName: data.channelName } : {}),
              ...(data.callSign ? { callSign: data.callSign } : {}),
              ...(data.logoUrl ? { logoUrl: data.logoUrl } : {}),
              ...(data.category ? { category: data.category } : {}),
            };
          }
          if (normalizedAssignedVideo && data.channelId && !deletedCustomIdsRef.current.has(data.channelId)) {
            cloudAssignments[data.channelId] = normalizedAssignedVideo;
          }
        });

        if (Object.keys(cloudOverrides).length > 0) {
          setChannelOverrides((prev) => {
            const next = { ...prev, ...cloudOverrides };
            try {
              localStorage.setItem(CHANNEL_OVERRIDES_KEY, JSON.stringify(next));
            } catch {}
            return next;
          });
        }

        if (cloudChannels.length > 0 || Object.keys(cloudAssignments).length > 0) {
          setCustomChannels((prev) => {
            const map = new Map<string, EPGSchedule>();
            for (const c of prev) {
              if (!deletedCustomIdsRef.current.has(c.channelId)) map.set(c.channelId, c);
            }
            for (const c of cloudChannels) {
              if (!deletedCustomIdsRef.current.has(c.channelId)) map.set(c.channelId, c);
            }
            const combined = Array.from(map.values());
            try {
              localStorage.setItem(CUSTOM_CHANNELS_KEY, JSON.stringify(combined));
            } catch {}
            return combined;
          });

          if (Object.keys(cloudAssignments).length > 0) {
            setChannelAssignments((prev) => {
              const updated = { ...prev, ...cloudAssignments };
              try {
                localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(updated));
              } catch {}
              return updated;
            });
          }
        }
      },
      (err) => {
        console.warn('Notice syncing channels from Firestore:', err);
      }
    );

    const unsubBrand = onSnapshot(
      doc(db, 'network_branding', 'primary'),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        if (data.networkName || data.networkLogoUrl) {
          setNetworkBranding((prev) => {
            const next: NetworkBranding = {
              ...prev,
              ...(data.networkName ? { networkName: String(data.networkName) } : {}),
              ...(data.tagline ? { tagline: String(data.tagline) } : {}),
              ...(data.networkLogoUrl ? { networkLogoUrl: String(data.networkLogoUrl) } : {}),
              ...(data.networkIconUrl ? { networkIconUrl: String(data.networkIconUrl) } : {}),
              ...(data.showcaseBannerUrl ? { showcaseBannerUrl: String(data.showcaseBannerUrl) } : {}),
              ...(data.updatedAt ? { updatedAt: String(data.updatedAt) } : {}),
            };
            try {
              localStorage.setItem(NETWORK_BRANDING_KEY, JSON.stringify(next));
            } catch {}
            return next;
          });
        }
        if (data.operatorConfig && typeof data.operatorConfig === 'object') {
          setOperatorConfig((prev) => {
            const next = { ...prev, ...data.operatorConfig };
            try {
              localStorage.setItem(OPERATOR_CONFIG_KEY, JSON.stringify(next));
            } catch {}
            return next;
          });
        }
        if (data.channelLogoBug && typeof data.channelLogoBug === 'object') {
          setChannelLogo((prev) => {
            const next = { ...prev, ...data.channelLogoBug };
            try {
              localStorage.setItem(CHANNEL_LOGO_STORAGE_KEY, JSON.stringify(next));
            } catch {}
            return next;
          });
        }
      },
      (err) => {
        console.warn('Notice syncing network branding from Firestore:', err);
      }
    );

    return () => {
      unsub();
      unsubBrand();
    };
  }, []);

  // Sync channel timelines from Firestore
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'channel_timelines'),
      (snapshot) => {
        const cloudTimelines: Record<string, ChannelPlayoutTimeline> = {};
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          if (data.channelId && data.epochStartTime) {
            cloudTimelines[data.channelId] = {
              channelId: data.channelId,
              epochStartTime: Number(data.epochStartTime) || Date.now(),
              durationSeconds: Number(data.durationSeconds) || 1800,
              streamUrl: data.streamUrl || '',
              title: data.title,
              isLive: Boolean(data.isLive),
            };
          }
        });

        if (Object.keys(cloudTimelines).length > 0) {
          setChannelTimelineAnchors((prev) => {
            const updated = { ...prev, ...cloudTimelines };
            try {
              localStorage.setItem(CHANNEL_TIMELINES_KEY, JSON.stringify(updated));
            } catch {}
            return updated;
          });
        }
      },
      (err) => {
        console.warn('Notice syncing timelines from Firestore:', err);
      }
    );

    return () => unsub();
  }, []);

  const addCustomVodProgram = async (program: BroadcastProgram, playImmediately: boolean = true) => {
    const normTitle = program.title.trim().toLowerCase();
    setVodCatalog((prev) => {
      // Remove any existing duplicate with matching ID, title, or exact streamUrl
      const filtered = prev.filter(
        (p) =>
          p.id !== program.id &&
          p.title.trim().toLowerCase() !== normTitle &&
          (!program.streamUrl || p.streamUrl !== program.streamUrl)
      );
      const updated = [program, ...filtered];
      try {
        const customOnly = updated.filter((p) => !MOCK_VOD_CATALOG.some((m) => m.id === p.id));
        localStorage.setItem(LOCAL_UPLOADS_STORAGE_KEY, JSON.stringify(customOnly));
        localStorage.setItem(VOD_STORAGE_KEY, JSON.stringify(customOnly));
      } catch (err) {
        console.warn('Failed to persist VOD to localStorage:', err);
      }
      return updated;
    });

    if (playImmediately) {
      setSelectedVodProgram(program);
      setViewingMode('vod');
    }

    // Persist to Firestore if user is authenticated
    if (currentUser) {
      try {
        const customVodDoc = doc(db, 'custom_vods', program.id);
        await setDoc(customVodDoc, {
          id: program.id.slice(0, 128),
          title: (program.title || 'Untitled Broadcast').slice(0, 200),
          description: (program.description || '').slice(0, 1500),
          category: (program.category || 'Broadcast').slice(0, 100),
          contentType: (program.contentType || 'podcast').slice(0, 40),
          streamUrl: (program.streamUrl || '').slice(0, 1000),
          thumbnail:
            program.thumbnail && program.thumbnail.length <= 200000
              ? program.thumbnail
              : '/assets/branding/bookkaaro-network-logo.png',
          durationMinutes: Math.max(1, Math.min(1440, Math.round(Number(program.durationMinutes) || 30))),
          uploaderUid: currentUser.uid,
          createdAt: new Date().toISOString(),
        });
      } catch (err) {
        console.warn('Could not persist VOD to Firestore:', err);
      }
    }
  };

  const removeVodProgram = useCallback(async (programId: string) => {
    // 0. Add to permanent blacklist so item never resurrects on refresh or sync
    try {
      const existing = getDeletedVodIds();
      existing.add(programId);
      localStorage.setItem(DELETED_VOD_IDS_KEY, JSON.stringify(Array.from(existing)));
    } catch (e) {
      console.warn('Failed to save to deleted vod ids:', e);
    }

    // 1. Remove from state
    setVodCatalog((prev) => {
      const filtered = prev.filter((p) => p.id !== programId);
      try {
        const customOnly = filtered.filter((p) => !MOCK_VOD_CATALOG.some((m) => m.id === p.id));
        localStorage.setItem(LOCAL_UPLOADS_STORAGE_KEY, JSON.stringify(customOnly));
        localStorage.setItem(VOD_STORAGE_KEY, JSON.stringify(customOnly));
      } catch (e) {
        console.warn('Failed to update localStorage after remove:', e);
      }
      return filtered;
    });

    // 2. Clear from IndexedDB
    try {
      await deleteStoredMedia(programId);
    } catch (err) {
      console.warn('Could not delete from IndexedDB:', err);
    }

    // 3. Clear from Firestore if logged in
    if (currentUser) {
      try {
        await deleteDoc(doc(db, 'custom_vods', programId));
      } catch (err) {
        console.warn('Could not delete VOD from Firestore:', err);
      }
    }

    // 4. If currently loaded in VOD player, reset
    setSelectedVodProgram((cur) => (cur?.id === programId ? null : cur));

    // 5. If assigned to any channel, unassign (unassignChannelVideo already updates active revision only if needed)
    for (const [chId, assignedProg] of Object.entries(channelAssignments)) {
      if (assignedProg.id === programId) {
        unassignChannelVideo(chId);
      }
    }
  }, [currentUser, channelAssignments, unassignChannelVideo]);

  const purgeInvalidUploadedVideos = useCallback(async (): Promise<{ removedCount: number }> => {
    let count = 0;
    const deletedIds = getDeletedVodIds();

    setVodCatalog((prev) => {
      const validList = prev.filter((item) => {
        // Drop any item in blacklist
        if (deletedIds.has(item.id)) {
          count++;
          return false;
        }
        // Filter out items with empty streamUrl or error keywords or broken test entries
        if (!item.streamUrl || !item.streamUrl.trim()) {
          count++;
          return false;
        }
        if (item.streamUrl.includes('error') || item.streamUrl.includes('undefined') || item.streamUrl.includes('null')) {
          count++;
          return false;
        }
        if (item.title.toLowerCase().includes('error') || item.title.toLowerCase().includes('failed upload')) {
          count++;
          return false;
        }
        return true;
      });

      try {
        const customOnly = validList.filter((p) => !MOCK_VOD_CATALOG.some((m) => m.id === p.id));
        localStorage.setItem(LOCAL_UPLOADS_STORAGE_KEY, JSON.stringify(customOnly));
        localStorage.setItem(VOD_STORAGE_KEY, JSON.stringify(customOnly));
      } catch (e) {}
      return validList;
    });

    return { removedCount: count };
  }, []);

  const deduplicateVodLibrary = useCallback(async (): Promise<{ removedCount: number }> => {
    let count = 0;
    const deletedIds = getDeletedVodIds();

    setVodCatalog((prev) => {
      const seenTitles = new Set<string>();
      const seenUrls = new Set<string>();
      const deduped: BroadcastProgram[] = [];

      for (const item of prev) {
        if (!item || !item.id || deletedIds.has(item.id)) {
          count++;
          continue;
        }
        if (!item.streamUrl || !item.streamUrl.trim() || item.streamUrl.includes('error') || item.title?.toLowerCase().includes('error')) {
          count++;
          continue;
        }
        const normTitle = item.title.trim().toLowerCase();
        const normUrl = item.streamUrl.trim().toLowerCase();
        if (seenTitles.has(normTitle) || (item.tags?.includes('Custom Ingest') && seenUrls.has(normUrl))) {
          count++;
          continue;
        }
        seenTitles.add(normTitle);
        seenUrls.add(normUrl);
        deduped.push(item);
      }

      try {
        const customOnly = deduped.filter((p) => !MOCK_VOD_CATALOG.some((m) => m.id === p.id));
        localStorage.setItem(LOCAL_UPLOADS_STORAGE_KEY, JSON.stringify(customOnly));
        localStorage.setItem(VOD_STORAGE_KEY, JSON.stringify(customOnly));
      } catch (e) {}

      return deduped;
    });

    return { removedCount: count };
  }, []);

  const selectVodProgram = async (program: BroadcastProgram) => {
    let resolvedUrl = program.streamUrl;

    // If streamUrl is missing or an expired blob, check IndexedDB vault fallback
    if (!resolvedUrl || resolvedUrl.startsWith('blob:')) {
      if (program.id) {
        try {
          const storedUrl = await getStoredMediaUrl(program.id);
          if (storedUrl) {
            resolvedUrl = storedUrl;
          }
        } catch (err) {
          console.warn('Error reading stored media blob from IndexedDB:', err);
        }
      }
    }

    setSelectedVodProgram({
      ...program,
      streamUrl: resolvedUrl,
      ...(program.serverStreamUrl
        ? { serverStreamUrl: program.serverStreamUrl }
        : resolvedUrl.startsWith('/api/')
        ? { serverStreamUrl: resolvedUrl }
        : {}),
    });
    setViewingMode('vod');
    setChannelPlayoutRevision((rev) => rev + 1);
  };

  const toggleViewingMode = () => {
    setViewingMode((prev) => (prev === 'linear' ? 'vod' : 'linear'));
  };

  // 6. Lower Third Ticker & Real Live News Feed Ingestion
  const [tickerItems, setTickerItems] = useState<TickerItem[]>(MOCK_TICKER_ITEMS);
  const [isTickerVisible, setIsTickerVisible] = useState<boolean>(true);
  const [tickerCategoryFilter, setTickerCategoryFilter] = useState<string>('ALL');
  const [tickerFontSize, setTickerFontSize] = useState<'normal' | 'large' | 'jumbo'>('large');
  const [tickerSpeed, setTickerSpeedState] = useState<'slow' | 'normal' | 'fast'>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('apex_ticker_speed_v1');
        if (saved === 'slow' || saved === 'normal' || saved === 'fast') return saved;
      } catch {}
    }
    return 'normal';
  });
  const setTickerSpeed = useCallback((speed: 'slow' | 'normal' | 'fast') => {
    setTickerSpeedState(speed);
    try {
      localStorage.setItem('apex_ticker_speed_v1', speed);
    } catch {}
  }, []);
  const [isRealNewsLoading, setIsRealNewsLoading] = useState<boolean>(false);
  const [realNewsLastUpdated, setRealNewsLastUpdated] = useState<number | null>(null);
  const [isFlashNewsModalOpen, setIsFlashNewsModalOpen] = useState<boolean>(false);

  // Custom User-created Ticker Items with localStorage persistence
  const [customTickerItems, setCustomTickerItems] = useState<TickerItem[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('apex_custom_ticker_items_v1');
        if (saved) return JSON.parse(saved);
      } catch {}
    }
    return [];
  });
  const customTickerItemsRef = useRef<TickerItem[]>(customTickerItems);
  customTickerItemsRef.current = customTickerItems;

  const [tickerClockMs, setTickerClockMs] = useState<number>(() => Date.now());
  const hasTimedTickerItems = useMemo(
    () => customTickerItems.some((item) => item.scheduleMode === 'one_time' || typeof item.scheduledStartAt === 'number' || typeof item.expiresAt === 'number'),
    [customTickerItems]
  );

  useEffect(() => {
    if (!hasTimedTickerItems) return;
    setTickerClockMs(Date.now());
    const timer = setInterval(() => setTickerClockMs(Date.now()), 2000);
    return () => clearInterval(timer);
  }, [hasTimedTickerItems]);

  const activeTickerItems = useMemo(() => {
    const now = tickerClockMs;
    return tickerItems.filter((item) => {
      if (item.enabled === false) return false;
      if (typeof item.scheduledStartAt === 'number' && now < item.scheduledStartAt) return false;
      if (item.scheduleMode === 'one_time' && typeof item.expiresAt === 'number' && now > item.expiresAt) {
        return false;
      }
      return true;
    });
  }, [tickerItems, tickerClockMs]);

  const syncTickerOverlayState = useCallback((updatedCustom: TickerItem[]) => {
    const customIds = new Set(updatedCustom.map((c) => c.id));
    setTickerItems((prev) => {
      const nonCustom = prev.filter((p) => !p.isCustom && !String(p.id).startsWith('custom-ticker-') && !customIds.has(p.id));
      const updated = [...updatedCustom, ...nonCustom];
      try {
        if (!isPublicViewerTab()) {
          fetch('/api/channels/state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'broadcast_overlay',
              clientId: tabClientIdRef.current,
              tickerItems: updated,
            }),
          }).catch(() => {});
        }
      } catch {}
      return updated;
    });
  }, [isPublicViewerTab]);

  const addCustomTickerItem = useCallback(
    async (item: {
      headline: string;
      category?: string;
      change?: string;
      isBreaking?: boolean;
      source?: string;
      urgency?: TickerUrgency;
      customColor?: string;
      scheduleMode?: 'persistent' | 'one_time';
      scheduledStartAt?: number;
      durationMinutes?: number;
      expiresAt?: number | null;
      enabled?: boolean;
      isPositive?: boolean;
    }) => {
      const now = Date.now();
      const scheduleMode = item.scheduleMode === 'one_time' ? 'one_time' : 'persistent';
      const startAt = typeof item.scheduledStartAt === 'number' ? item.scheduledStartAt : now;
      const durMins = typeof item.durationMinutes === 'number' && item.durationMinutes > 0 ? item.durationMinutes : 5;
      const computedExpiresAt =
        scheduleMode === 'one_time'
          ? typeof item.expiresAt === 'number'
            ? item.expiresAt
            : startAt + durMins * 60 * 1000
          : null;
      const urgency: TickerUrgency =
        item.urgency ||
        (item.isBreaking || (item.category || '').toUpperCase() === 'BREAKING' ? 'critical' : 'normal');

      const newItem: TickerItem = {
        id: `custom-ticker-${now}-${Math.random().toString(36).substring(2, 6)}`,
        category: (item.category?.toUpperCase() as any) || 'BREAKING',
        headline: item.headline.trim(),
        change: item.change || (urgency === 'critical' ? 'BREAKING ALERT' : urgency === 'urgent' ? 'URGENT' : undefined),
        source: item.source || 'Station Newsroom',
        timestamp: scheduleMode === 'one_time' && startAt > now + 15000
          ? `Sched ${new Date(startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
          : 'Just now',
        isPositive: typeof item.isPositive === 'boolean' ? item.isPositive : true,
        urgency,
        customColor: item.customColor || (urgency === 'critical' ? '#dc2626' : urgency === 'urgent' ? '#d97706' : '#0284c7'),
        scheduleMode,
        scheduledStartAt: startAt,
        durationMinutes: scheduleMode === 'one_time' ? durMins : undefined,
        expiresAt: computedExpiresAt,
        enabled: item.enabled !== false,
        isCustom: true,
        createdAt: now,
      };

      const nextCustom = [newItem, ...customTickerItemsRef.current].slice(0, 30);
      customTickerItemsRef.current = nextCustom;
      setCustomTickerItems(nextCustom);
      try {
        localStorage.setItem('apex_custom_ticker_items_v1', JSON.stringify(nextCustom));
      } catch {}

      syncTickerOverlayState(nextCustom);

      try {
        await fetch('/api/news/custom', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(newItem),
        });
      } catch (err) {
        console.warn('API push custom news notice:', err);
      }
    },
    [syncTickerOverlayState]
  );

  const updateCustomTickerItem = useCallback(
    (id: string, patch: Partial<TickerItem>) => {
      const nextCustom = customTickerItemsRef.current.map((item) => {
        if (item.id !== id) return item;
        return { ...item, ...patch };
      });
      customTickerItemsRef.current = nextCustom;
      setCustomTickerItems(nextCustom);
      try {
        localStorage.setItem('apex_custom_ticker_items_v1', JSON.stringify(nextCustom));
      } catch {}
      syncTickerOverlayState(nextCustom);
    },
    [syncTickerOverlayState]
  );

  const reorderCustomTickerItem = useCallback(
    (id: string, direction: 'up' | 'down') => {
      const list = [...customTickerItemsRef.current];
      const idx = list.findIndex((i) => i.id === id);
      if (idx === -1) return;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= list.length) return;
      const [moved] = list.splice(idx, 1);
      list.splice(targetIdx, 0, moved);
      customTickerItemsRef.current = list;
      setCustomTickerItems(list);
      try {
        localStorage.setItem('apex_custom_ticker_items_v1', JSON.stringify(list));
      } catch {}
      syncTickerOverlayState(list);
    },
    [syncTickerOverlayState]
  );

  const clearExpiredTickerItems = useCallback(() => {
    const now = Date.now();
    const nextCustom = customTickerItemsRef.current.filter(
      (item) => !(item.scheduleMode === 'one_time' && typeof item.expiresAt === 'number' && now > item.expiresAt)
    );
    customTickerItemsRef.current = nextCustom;
    setCustomTickerItems(nextCustom);
    try {
      localStorage.setItem('apex_custom_ticker_items_v1', JSON.stringify(nextCustom));
    } catch {}
    syncTickerOverlayState(nextCustom);
  }, [syncTickerOverlayState]);

  const removeCustomTickerItem = useCallback(
    async (id: string) => {
      const nextCustom = customTickerItemsRef.current.filter((p) => p.id !== id);
      customTickerItemsRef.current = nextCustom;
      setCustomTickerItems(nextCustom);
      try {
        localStorage.setItem('apex_custom_ticker_items_v1', JSON.stringify(nextCustom));
      } catch {}

      setTickerItems((prev) => {
        const updated = prev.filter((p) => p.id !== id);
        try {
          if (!isPublicViewerTab()) {
            fetch('/api/channels/state', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'broadcast_overlay',
                clientId: tabClientIdRef.current,
                tickerItems: updated,
              }),
            }).catch(() => {});
          }
        } catch {}
        return updated;
      });

      try {
        await fetch(`/api/news/custom/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch {}
    },
    [isPublicViewerTab]
  );

  const refreshRealNews = useCallback(async () => {
    try {
      setIsRealNewsLoading(true);
      const res = await fetch('/api/news');
      if (res.ok) {
        const data = await res.json();
        if (data.items && Array.isArray(data.items) && data.items.length > 0) {
          const customIds = new Set(customTickerItemsRef.current.map((c) => c.id));
          const merged = [
            ...customTickerItemsRef.current,
            ...data.items.filter((item: TickerItem) => item && !customIds.has(item.id)),
          ];
          setTickerItems(merged);
          setRealNewsLastUpdated(data.lastUpdated || Date.now());
        }
      }
    } catch (err) {
      console.warn('Could not fetch real live news feeds:', err);
    } finally {
      setIsRealNewsLoading(false);
    }
  }, []);

  // Fetch real news on mount and periodically every 60s, plus SSE live push listener
  useEffect(() => {
    refreshRealNews();
    const interval = setInterval(refreshRealNews, 60000);

    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource('/api/news/stream');
      eventSource.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.items && Array.isArray(payload.items) && payload.items.length > 0) {
            const customIds = new Set(customTickerItemsRef.current.map((c) => c.id));
            const merged = [
              ...customTickerItemsRef.current,
              ...payload.items.filter((item: TickerItem) => item && !customIds.has(item.id)),
            ];
            setTickerItems(merged);
            setRealNewsLastUpdated(Date.now());
          }
        } catch {}
      };
    } catch {}

    return () => {
      clearInterval(interval);
      if (eventSource) eventSource.close();
    };
  }, [refreshRealNews]);

  // 7. Interactive Live Chat with Firestore Real-time synchronization
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(INITIAL_CHAT_MESSAGES);

  useEffect(() => {
    const chatPath = 'chat_messages';
    const q = query(collection(db, chatPath), orderBy('createdAt', 'desc'), limit(40));

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const cloudMessages: ChatMessage[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          cloudMessages.unshift({
            id: docSnap.id,
            sender: d.sender || 'Viewer',
            role: d.role || 'viewer',
            text: d.text,
            timestamp: d.timestamp || 'Live',
          });
        });

        if (cloudMessages.length > 0) {
          setChatMessages((prev) => {
            const existingIds = new Set(prev.map((p) => p.id));
            const newOnes = cloudMessages.filter((c) => !existingIds.has(c.id));
            return [...prev, ...newOnes];
          });
        }
      },
      (error) => {
        console.warn('Notice syncing chat messages from Firestore:', error?.message || error);
      }
    );

    return () => unsub();
  }, []);

  const sendChatMessage = async (text: string) => {
    if (!text.trim()) return;
    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
    const newMsg: ChatMessage = {
      id: `chat-${Date.now()}`,
      sender: currentUser?.displayName || 'You (Broadcast Viewer)',
      role: currentUser ? 'subscriber' : 'viewer',
      text: text.trim(),
      timestamp: timeStr,
    };

    setChatMessages((prev) => [...prev, newMsg]);

    // Save to Firestore if authenticated
    if (currentUser) {
      try {
        await addDoc(collection(db, 'chat_messages'), {
          id: newMsg.id,
          sender: currentUser.displayName || 'Viewer',
          senderUid: currentUser.uid,
          role: 'subscriber',
          text: text.trim(),
          timestamp: timeStr,
          channelId: activeChannelId,
          programId: playout.currentProgram?.id || 'live-feed',
          createdAt: new Date().toISOString(),
        });
      } catch (err) {
        console.warn('Failed to sync chat message to Firestore:', err);
      }
    }

    // Automated contextual response after 2.5s
    setTimeout(() => {
      const responses = [
        'Great question! The engineering team will address this in the live Q&A block.',
        'High bandwidth and low packet drop rate are critical for live ingest.',
        'Download the attached session notes in the sidebar for full architectural diagrams!',
        'Real-time metrics confirm 0 dropped frames during the latest stream cutover.',
      ];
      const randomResponse = responses[Math.floor(Math.random() * responses.length)];
      const botMsg: ChatMessage = {
        id: `chat-bot-${Date.now()}`,
        sender: 'Book Kaaro Host Desk',
        role: 'moderator',
        text: randomResponse,
        timestamp: timeStr,
      };
      setChatMessages((prev) => [...prev, botMsg]);
    }, 2500);
  };

  // 8. Interactive Poll
  const [pollData, setPollData] = useState<PollData>(INITIAL_POLL_DATA);

  const voteInPoll = async (optionId: string) => {
    if (pollData.userVotedId) return; // Prevent double voting
    setPollData((prev) => {
      const updatedOptions = prev.options.map((opt) =>
        opt.id === optionId ? { ...opt, votes: opt.votes + 1 } : opt
      );
      return {
        ...prev,
        options: updatedOptions,
        totalVotes: prev.totalVotes + 1,
        userVotedId: optionId,
      };
    });

    // Save poll vote to Firestore if authenticated
    if (currentUser) {
      try {
        const voteId = `poll_${pollData.id}_${currentUser.uid}`;
        await setDoc(doc(db, 'poll_votes', voteId), {
          pollId: pollData.id,
          optionId,
          userId: currentUser.uid,
          votedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.warn('Failed to record poll vote in Firestore:', err);
      }
    }
  };

  // 9. Control Room Modal
  const [isControlRoomOpen, setIsControlRoomOpen] = useState<boolean>(false);
  const [controlRoomInitialTab, setControlRoomInitialTab] = useState<string | null>(null);

  const openControlRoomToTab = (tab: string) => {
    setControlRoomInitialTab(tab);
    setIsControlRoomOpen(true);
  };

  // 10. Live Sports Score Simulation
  const [simulatedSportsScore, setSimulatedSportsScore] = useState<{
    home: number;
    away: number;
    minute: string;
  }>({
    home: 2,
    away: 1,
    minute: "74'",
  });

  const triggerSportsGoal = (team: 'home' | 'away') => {
    setSimulatedSportsScore((prev) => ({
      ...prev,
      [team]: prev[team] + 1,
    }));
  };

  // 11. Reminders for Upcoming Broadcasts with Cloud Firestore Sync
  const [reminders, setReminders] = useState<string[]>([]);

  // Sync user reminders if logged in
  useEffect(() => {
    if (!currentUser) return;
    const userRef = doc(db, 'users', currentUser.uid);
    const unsub = onSnapshot(
      userRef,
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (Array.isArray(data.reminderProgramIds)) {
            setReminders(data.reminderProgramIds);
          }
          if (Array.isArray(data.favoriteChannels)) {
            setFavoriteChannelIds(new Set(data.favoriteChannels.filter((x: unknown) => typeof x === 'string')));
          }
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `users/${currentUser.uid}`);
      }
    );
    return () => unsub();
  }, [currentUser]);

  const toggleReminder = async (programId: string) => {
    const updated = reminders.includes(programId)
      ? reminders.filter((id) => id !== programId)
      : [...reminders, programId];

    setReminders(updated);

    if (currentUser) {
      try {
        const userRef = doc(db, 'users', currentUser.uid);
        await setDoc(
          userRef,
          {
            reminderProgramIds: updated,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      } catch (err) {
        console.warn('Failed to sync reminders to Firestore:', err);
      }
    }
  };

  const hasReminder = (programId: string) => reminders.includes(programId);

  // 12. SCTE-35 Real-Time Cue Marker System & SSAI Ad Ingest
  const [adInventory, setAdInventory] = useState<AdCreative[]>(() => getStoredAdInventory());
  const adInventoryRef = useRef<AdCreative[]>(adInventory);
  adInventoryRef.current = adInventory;
  const [selectedAdCreativeId, setSelectedAdCreativeId] = useState<string>(() => {
    const list = getStoredAdInventory();
    return list[0]?.id || 'ad-google-cloud';
  });
  const selectedAdCreativeIdRef = useRef<string>(selectedAdCreativeId);
  selectedAdCreativeIdRef.current = selectedAdCreativeId;

  const syncAdsToServer = useCallback((inventory: AdCreative[], selectedId: string) => {
    if (isPublicViewerTab()) return;
    fetch('/api/channels/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'sync_ads',
        clientId: tabClientIdRef.current,
        adInventory: inventory,
        selectedAdCreativeId: selectedId,
      }),
    }).catch(() => {});
  }, [isPublicViewerTab]);

  const selectAndSyncAdCreativeId = useCallback(
    (id: string) => {
      setSelectedAdCreativeId(id);
      syncAdsToServer(adInventoryRef.current, id);
    },
    [syncAdsToServer]
  );

  const selectedAdCreative = useMemo(() => {
    return adInventory.find((a) => a.id === selectedAdCreativeId) || adInventory[0] || null;
  }, [adInventory, selectedAdCreativeId]);

  const addCustomAdCreative = useCallback((creative: AdCreative) => {
    setAdInventory((prev) => {
      const updated = [creative, ...prev];
      saveAdInventoryToStorage(updated);
      syncAdsToServer(updated, creative.id);
      return updated;
    });
    setSelectedAdCreativeId(creative.id);
    setAdEngineConfig((prev) => {
      const next = { ...prev, currentSpotIndex: 0 };
      try {
        localStorage.setItem(AD_ENGINE_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [syncAdsToServer]);

  const updateAdCreative = useCallback((id: string, patch: Partial<AdCreative>) => {
    setAdInventory((prev) => {
      const updated = prev.map((item) => (item.id === id ? { ...item, ...patch, id: item.id } : item));
      saveAdInventoryToStorage(updated);
      syncAdsToServer(updated, selectedAdCreativeIdRef.current);
      return updated;
    });
  }, [syncAdsToServer]);

  const deleteAdCreative = useCallback(
    (id: string) => {
      markAdIdDeleted(id);
      setAdInventory((prev) => {
        const updated = prev.filter((item) => item.id !== id);
        saveAdInventoryToStorage(updated);
        const nextSel = selectedAdCreativeId === id ? updated[0]?.id || '' : selectedAdCreativeId;
        if (selectedAdCreativeId === id) {
          setSelectedAdCreativeId(nextSel);
        }
        syncAdsToServer(updated, nextSel);
        return updated;
      });
    },
    [selectedAdCreativeId, syncAdsToServer]
  );

  const restoreDefaultAds = useCallback(() => {
    clearDeletedAdIds();
    setAdInventory((prev) => {
      const byId = new Map(prev.map((item) => [item.id, item]));
      for (const def of VERIFIED_AD_INVENTORY) {
        if (!byId.has(def.id)) {
          byId.set(def.id, def);
        }
      }
      const restored = Array.from(byId.values());
      saveAdInventoryToStorage(restored);
      const nextSel = !selectedAdCreativeId && restored[0] ? restored[0].id : selectedAdCreativeId;
      if (!selectedAdCreativeId && restored[0]) {
        setSelectedAdCreativeId(nextSel);
      }
      syncAdsToServer(restored, nextSel);
      return restored;
    });
  }, [selectedAdCreativeId, syncAdsToServer]);

  const [scte35Markers, setScte35Markers] = useState<SCTE35CueMarker[]>([
    {
      id: 'scte35-cue-101',
      eventId: 17050,
      commandType: 'splice_insert',
      ptsTime: 812934020,
      ptsTimeFormatted: '01:24:18.520',
      durationSeconds: 30,
      isOutNetwork: true,
      segmentationType: '0x34_provider_ad_start',
      segmentationTypeName: 'Provider Advertisement Start',
      upid: 'ADS-APEX-2026-X992',
      subSegmentNum: 1,
      subSegmentsExpected: 2,
      hexPayload: '0xFC302500000000000000FFF014050000429AFE002E72E0001002000000000000',
      base64Payload: '/DAlAAAAAAAAAP/wFAUAAAAAcf+/87wAAAAAAA==',
      timestamp: Date.now() - 45000,
      status: 'completed',
      prerollSeconds: 4.0,
      adCreativeUrl: '/ads/ad_google_cloud.mp4',
      adTitle: 'Google Cloud AI: Next-Gen Reasoning',
      advertiser: 'Google Cloud',
    },
    {
      id: 'scte35-cue-102',
      eventId: 17051,
      commandType: 'splice_insert',
      ptsTime: 815634020,
      ptsTimeFormatted: '01:29:18.520',
      durationSeconds: 15,
      isOutNetwork: true,
      segmentationType: '0x35_provider_ad_end',
      segmentationTypeName: 'Provider Advertisement End (Return to Network)',
      upid: 'ADS-APEX-2026-X993',
      subSegmentNum: 2,
      subSegmentsExpected: 2,
      hexPayload: '0xFC301B00000000000000FFF00E050000429BFE002E8A600000',
      base64Payload: '/DAbAAAAAAAAAP/wDgUAAAAAcf+/87wAAA==',
      timestamp: Date.now() - 15000,
      status: 'completed',
      prerollSeconds: 2.0,
    },
  ]);
  const [activeScte35Marker, setActiveScte35Marker] = useState<SCTE35CueMarker | null>(null);
  const [isScte35OverlayOpen, setIsScte35OverlayOpen] = useState<boolean>(false);
  const scte35TimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Function to inject or detect SCTE-35 Cue Marker in real-time
  const injectScte35Cue = (options?: {
    durationSeconds?: number;
    commandType?: SCTE35CommandType;
    segmentationType?: SCTE35SegmentationType;
    segmentationTypeName?: string;
    adCreativeUrl?: string;
    adTitle?: string;
    advertiser?: string;
    callToActionUrl?: string;
    callToActionText?: string;
    thumbnailUrl?: string;
    targetChannelIds?: string[];
  }) => {
    const isEndCue =
      options?.durationSeconds === 0 ||
      options?.segmentationType === '0x35_provider_ad_end' ||
      options?.segmentationType === '0x31_provider_placement_end' ||
      options?.segmentationType === '0x23_distributor_ad_end' ||
      options?.segmentationType === '0x11_program_end';

    const cmd = options?.commandType || 'splice_insert';
    const segType = options?.segmentationType || (isEndCue ? '0x35_provider_ad_end' : '0x34_provider_ad_start');
    const segName =
      options?.segmentationTypeName ||
      (isEndCue ? 'Provider Advertisement End (Return to Network)' : 'Provider Advertisement Start');
    const eventId = Math.floor(10000 + Math.random() * 90000);
    const pts = Math.floor(Date.now() * 90);
    const date = new Date();
    const ptsFormatted = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}.${String(date.getMilliseconds()).padStart(3, '0')}`;

    if (scte35TimeoutRef.current) {
      clearTimeout(scte35TimeoutRef.current);
      scte35TimeoutRef.current = null;
    }

    // Return-to-Network / End Cue: terminate active commercial break cleanly without starting a 15s break
    if (isEndCue) {
      const endMarker: SCTE35CueMarker = {
        id: `scte35-${Date.now()}`,
        eventId,
        commandType: cmd,
        ptsTime: pts,
        ptsTimeFormatted: ptsFormatted,
        durationSeconds: 0,
        isOutNetwork: false,
        segmentationType: segType,
        segmentationTypeName: segName,
        upid: `BK-RTN-${Date.now().toString(36).toUpperCase()}`,
        subSegmentNum: 1,
        subSegmentsExpected: 1,
        hexPayload: `0xFC301B00000000000000FFF00E05${eventId.toString(16).toUpperCase()}FE002E8A600000`,
        base64Payload: btoa(`SCTE35:END:${eventId}:${Date.now()}`),
        timestamp: Date.now(),
        status: 'completed',
        prerollSeconds: 0,
      };
      setScte35Markers((prev) => [
        endMarker,
        ...prev.map((m) => (m.status === 'active' ? { ...m, status: 'completed' as const } : m)),
      ]);
      setActiveScte35Marker(null);
      setTvChannelLogs((logs) => {
        const updated = logs.map((l) =>
          l.status === 'ON AIR' && l.eventType === 'AD_BREAK' ? { ...l, status: 'AIRED' as const } : l
        );
        try {
          localStorage.setItem(TV_LOG_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });
      playout.skipAdBreak();
      return;
    }

    const dur = Math.max(1, options?.durationSeconds ?? 15);

    const safeCreativeUrl = (u?: string) =>
      u &&
      u !== '/master_broadcast_feed.mp4' &&
      !u.includes('commondatastorage.googleapis.com/gtv-videos-bucket/sample')
        ? u
        : '/ads/ad_google_cloud.mp4';

    // Resolve the active ad creative to stitch
    const effectiveAd = options?.adCreativeUrl
      ? {
          title: options.adTitle || 'Sponsored Commercial Break',
          advertiser: options.advertiser || 'Book Kaaro Sponsor',
          adCreativeUrl: safeCreativeUrl(options.adCreativeUrl),
          callToActionUrl: options.callToActionUrl || 'https://cloud.google.com/ai',
          callToActionText: options.callToActionText || 'Learn More',
          thumbnailUrl: options.thumbnailUrl || '/ads/ad_google_cloud.png',
        }
      : selectedAdCreative
      ? {
          title: options?.adTitle || selectedAdCreative.title,
          advertiser: options?.advertiser || selectedAdCreative.advertiser,
          adCreativeUrl: safeCreativeUrl(selectedAdCreative.videoUrl),
          callToActionUrl: options?.callToActionUrl || selectedAdCreative.callToActionUrl,
          callToActionText: options?.callToActionText || selectedAdCreative.callToActionText,
          thumbnailUrl: selectedAdCreative.thumbnailUrl || '/ads/ad_google_cloud.png',
        }
      : {
          title: options?.adTitle || 'Google Cloud AI Studio',
          advertiser: options?.advertiser || 'Google Cloud',
          adCreativeUrl: '/ads/ad_google_cloud.mp4',
          callToActionUrl: 'https://cloud.google.com/ai',
          callToActionText: 'Learn More',
          thumbnailUrl: '/ads/ad_google_cloud.png',
        };

    const newMarker: SCTE35CueMarker = {
      id: `scte35-${Date.now()}`,
      eventId,
      commandType: cmd,
      ptsTime: pts,
      ptsTimeFormatted: ptsFormatted,
      durationSeconds: dur,
      isOutNetwork: true,
      segmentationType: segType,
      segmentationTypeName: segName,
      upid: `BK-DPI-${Date.now().toString(36).toUpperCase()}`,
      subSegmentNum: 1,
      subSegmentsExpected: 1,
      hexPayload: `0xFC302500000000000000FFF01405${eventId.toString(16).toUpperCase()}FE002E72E000`,
      base64Payload: btoa(`SCTE35:${eventId}:${dur}:${Date.now()}`),
      timestamp: Date.now(),
      status: 'active',
      prerollSeconds: 3.5,
      adCreativeUrl: effectiveAd.adCreativeUrl,
      adTitle: effectiveAd.title,
      advertiser: effectiveAd.advertiser,
      callToActionUrl: effectiveAd.callToActionUrl,
    };

    setScte35Markers((prev) => [
      newMarker,
      ...prev.map((m) => (m.status === 'active' ? { ...m, status: 'completed' as const } : m)),
    ]);
    setActiveScte35Marker(newMarker);

    // Trigger playout ad break hook with full video creative details & channel targeting
    playout.triggerManualAdBreak(dur, {
      title: effectiveAd.title,
      advertiser: effectiveAd.advertiser,
      adCreativeUrl: effectiveAd.adCreativeUrl,
      callToActionUrl: effectiveAd.callToActionUrl,
      callToActionText: effectiveAd.callToActionText,
      thumbnailUrl: effectiveAd.thumbnailUrl,
      targetChannelIds:
        Array.isArray(options?.targetChannelIds) && options.targetChannelIds.length > 0
          ? options.targetChannelIds
          : ['ALL'],
    });

    // After duration, mark as completed (also cleared automatically if skipped early)
    scte35TimeoutRef.current = setTimeout(() => {
      setScte35Markers((prev) =>
        prev.map((m) => (m.id === newMarker.id ? { ...m, status: 'completed' } : m))
      );
      setActiveScte35Marker((cur) => (cur?.id === newMarker.id ? null : cur));
      scte35TimeoutRef.current = null;
    }, dur * 1000);
  };

  const clearScte35History = () => {
    if (scte35TimeoutRef.current) {
      clearTimeout(scte35TimeoutRef.current);
      scte35TimeoutRef.current = null;
    }
    setScte35Markers([]);
    setActiveScte35Marker(null);
  };

  // 12b. Non-Linear Advertising (Squeeze-Back L-Bar & Corner Sponsor Bug - Playout Never Stops)
  const [nonLinearAd, setNonLinearAd] = useState<NonLinearAd>({
    isActive: false,
    type: 'corner_bug',
    advertiser: 'Book Kaaro Sponsor',
    title: 'Summer Tech Keynote 2026',
    tagline: 'Streamed in 4K HDR without broadcast interruption',
    promoCode: 'BOOKKAARO',
    callToActionText: 'Claim 20% Off',
    callToActionUrl: 'https://cloud.google.com/ai',
    durationSeconds: 15,
    timeRemainingSeconds: 15,
  });

  const addTvChannelLogRef = useRef<((entry: any) => void) | null>(null);
  const triggerOnAirGraphicRef = useRef<((graphic: any, triggeredBy?: 'manual' | 'auto_engine') => void) | null>(null);
  const takeGraphicOffAirRef = useRef<(() => void) | null>(null);

  const triggerNonLinearAd = useCallback((options?: Partial<NonLinearAd>) => {
    const dur = options?.durationSeconds || 15;
    const mode = options?.type || 'corner_bug';
    const advertiser = options?.advertiser || 'Book Kaaro Sponsor';
    const title = options?.title || 'Next-Gen Playout Infrastructure';
    const tagline = options?.tagline || 'Continuous 24/7 transmission with zero buffering';
    const promoCode = options?.promoCode || 'BOOKKAARO';
    const ctaText = options?.callToActionText || 'Learn More';
    const ctaUrl = options?.callToActionUrl || 'https://cloud.google.com/ai';

    // Route through unified On-Air Graphic Engine so it displays on ALL feeds (MP4, HLS, YouTube, Drive) AND syncs to public TV links
    if (triggerOnAirGraphicRef.current) {
      triggerOnAirGraphicRef.current(
        {
          mode: mode === 'l_bar' ? 'l_bar' : 'corner_promo',
          badgeLabel: mode === 'l_bar' ? 'SPONSOR L-BAR' : 'SPONSOR SPOTLIGHT',
          title,
          subtitle: tagline,
          advertiser,
          promoCode,
          ctaText,
          ctaUrl,
          mediaUrl: options?.customLBarGraphicUrl || options?.sponsorLogoUrl,
          mediaType: options?.customLBarGraphicUrl || options?.sponsorLogoUrl ? 'image' : 'none',
          accentColor: mode === 'l_bar' ? 'blue' : 'amber',
          durationSeconds: dur,
          holdIndefinitely: false,
        },
        'manual'
      );
      return;
    }

    setNonLinearAd({
      isActive: true,
      type: mode,
      advertiser,
      title,
      tagline,
      promoCode,
      callToActionText: ctaText,
      callToActionUrl: ctaUrl,
      durationSeconds: dur,
      timeRemainingSeconds: dur,
      sponsorLogoUrl: options?.sponsorLogoUrl,
      customLBarGraphicUrl: options?.customLBarGraphicUrl,
    });
    addTvChannelLogRef.current?.({
      eventType: mode === 'l_bar' ? 'L_BAR' : 'CORNER_AD',
      houseId: `NLA-${String(Math.floor(100 + Math.random() * 899))}`,
      title,
      advertiserOrSource: advertiser,
      durationSeconds: dur,
      triggerSource: 'MANUAL TAKE',
      status: 'ON AIR',
      notes: mode === 'l_bar' ? 'L-BAR SQUEEZE' : 'CORNER BUG',
    });
  }, []);

  const dismissNonLinearAd = useCallback(() => {
    setNonLinearAd((prev) => ({ ...prev, isActive: false, timeRemainingSeconds: 0 }));
    takeGraphicOffAirRef.current?.();
  }, []);

  // Automatic countdown timer for non-linear ad
  useEffect(() => {
    if (!nonLinearAd.isActive) return;
    const interval = setInterval(() => {
      setNonLinearAd((prev) => {
        if (!prev.isActive) return prev;
        if (prev.timeRemainingSeconds <= 1) {
          return { ...prev, isActive: false, timeRemainingSeconds: 0 };
        }
        return { ...prev, timeRemainingSeconds: prev.timeRemainingSeconds - 1 };
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [nonLinearAd.isActive]);

  // 13. In-Browser Live Studio Engine (OBS-Free Broadcast)
  const [isLiveStudioOpen, setIsLiveStudioOpen] = useState<boolean>(false);
  const [liveStudioStream, setLiveStudioStream] = useState<MediaStream | null>(null);
  const [liveStudioSourceType, setLiveStudioSourceType] = useState<'camera' | 'screen' | 'live_tv' | 'vod' | null>(null);
  const [liveStudioChannelId, setLiveStudioChannelId] = useState<string | null>(null);
  const [screenShareStream, setScreenShareStream] = useState<MediaStream | null>(null);
  const [isScreenSharing, setIsScreenSharing] = useState<boolean>(false);
  const [isScreenShareModalOpen, setIsScreenShareModalOpen] = useState<boolean>(false);
  const screenShareStreamRef = useRef<MediaStream | null>(null);
  screenShareStreamRef.current = screenShareStream;
  const liveStudioStreamRef = useRef<MediaStream | null>(null);
  liveStudioStreamRef.current = liveStudioStream;
  const [liveStudioSession, setLiveStudioSession] = useState<InAppLiveStudioSession>({
    isBroadcasting: false,
    streamId: '',
    title: 'Book Kaaro Live Studio Broadcast',
    startedAt: null,
    durationSeconds: 0,
    hasWebcam: true,
    hasMicrophone: true,
    hasScreenShare: false,
    layout: 'camera_only',
    audioLevel: 0,
    recordedBlob: null,
    savedToDrive: false,
  });

  const liveStudioPipeRecorderRef = useRef<MediaRecorder | null>(null);
  const liveStudioPipeAudioCtxRef = useRef<AudioContext | null>(null);
  const liveStudioPipeCleanupRef = useRef<(() => void) | null>(null);
  const liveStudioPipeNonceRef = useRef<number>(0);

  // Inject an ultra-low-level (-96dB) keepalive audio carrier so Opus always produces valid packets for FFmpeg pipe:0
  const createKeepaliveSilentAudioTrack = useCallback((existingAudioCtxRef: React.MutableRefObject<AudioContext | null>): MediaStreamTrack | null => {
    try {
      if (existingAudioCtxRef.current) {
        existingAudioCtxRef.current.close().catch(() => {});
        existingAudioCtxRef.current = null;
      }
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return null;
      const aCtx = new AudioContextClass();
      if (aCtx.state === 'suspended') {
        aCtx.resume().catch(() => {});
      }
      const bufferSize = aCtx.sampleRate;
      const noiseBuffer = aCtx.createBuffer(2, bufferSize, aCtx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const data = noiseBuffer.getChannelData(ch);
        for (let i = 0; i < bufferSize; i++) {
          data[i] = (Math.random() * 2 - 1) * 0.000015; // -96 dB inaudible dither keeps libopus frames flowing
        }
      }
      const source = aCtx.createBufferSource();
      source.buffer = noiseBuffer;
      source.loop = true;
      const dest = aCtx.createMediaStreamDestination();
      source.connect(dest);
      source.start();
      existingAudioCtxRef.current = aCtx;
      return dest.stream.getAudioTracks()[0] || null;
    } catch {
      return null;
    }
  }, []);

  const stopRecorderGracefully = useCallback(async (rec: MediaRecorder | null) => {
    if (!rec) return;
    try {
      rec.ondataavailable = null;
      if (rec.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve();
          };
          const timer = setTimeout(finish, 250);
          const prevOnStop = rec.onstop;
          rec.onstop = (ev) => {
            clearTimeout(timer);
            try {
              if (typeof prevOnStop === 'function') prevOnStop.call(rec, ev);
            } catch {}
            finish();
          };
          try {
            rec.stop();
          } catch {
            clearTimeout(timer);
            finish();
          }
        });
      }
    } catch {}
  }, []);

  const stopPersistentLiveStudioPipe = useCallback(() => {
    liveStudioPipeNonceRef.current += 1;
    if (liveStudioPipeCleanupRef.current) {
      try {
        liveStudioPipeCleanupRef.current();
      } catch {}
      liveStudioPipeCleanupRef.current = null;
    }
    if (liveStudioPipeRecorderRef.current) {
      const rec = liveStudioPipeRecorderRef.current;
      liveStudioPipeRecorderRef.current = null;
      try {
        rec.ondataavailable = null;
        if (rec.state !== 'inactive') rec.stop();
      } catch {}
    }
    if (liveStudioPipeAudioCtxRef.current) {
      try {
        liveStudioPipeAudioCtxRef.current.close().catch(() => {});
      } catch {}
      liveStudioPipeAudioCtxRef.current = null;
    }
  }, []);

  const startPersistentLiveStudioPipe = useCallback(
    async (stream: MediaStream | null) => {
      stopPersistentLiveStudioPipe();
      if (!stream || !stream.active || typeof MediaRecorder === 'undefined') return;
      if (stream.getVideoTracks().filter((t) => t.readyState === 'live').length === 0) return;

      const buildRecordStream = (): MediaStream => {
        const recordStream = new MediaStream();
        stream.getVideoTracks().forEach((t) => {
          if (t.readyState === 'live') recordStream.addTrack(t);
        });
        const liveAudio = stream.getAudioTracks().filter((t) => t.readyState === 'live');
        if (liveAudio.length > 0) {
          liveAudio.forEach((t) => recordStream.addTrack(t));
        } else {
          const silentTrack = createKeepaliveSilentAudioTrack(liveStudioPipeAudioCtxRef);
          if (silentTrack) recordStream.addTrack(silentTrack);
        }
        return recordStream;
      };

      const spawnRecorder = async () => {
        const myNonce = ++liveStudioPipeNonceRef.current;
        if (!stream || !stream.active) return;
        const prevRec = liveStudioPipeRecorderRef.current;
        liveStudioPipeRecorderRef.current = null;
        await stopRecorderGracefully(prevRec);
        if (myNonce !== liveStudioPipeNonceRef.current || !stream.active) return;

        let activeGen = 0;
        try {
          const resetRes = await fetch('/api/stream/screen-relay-reset', { method: 'POST' });
          if (resetRes.ok) {
            const resetData = await resetRes.json();
            activeGen = Number(resetData?.generation) || 0;
          }
        } catch {}
        if (myNonce !== liveStudioPipeNonceRef.current || !stream.active) return;

        const recordStream = buildRecordStream();
        if (recordStream.getVideoTracks().length === 0) return;

        let pipeMime = 'video/webm';
        if (MediaRecorder.isTypeSupported) {
          if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')) {
            pipeMime = 'video/webm;codecs=vp8,opus';
          } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')) {
            pipeMime = 'video/webm;codecs=vp9,opus';
          } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8')) {
            pipeMime = 'video/webm;codecs=vp8';
          }
        }

        let recorder: MediaRecorder;
        try {
          recorder = new MediaRecorder(recordStream, {
            mimeType: pipeMime,
            videoBitsPerSecond: 3500000,
          });
        } catch {
          recorder = new MediaRecorder(recordStream);
        }
        recorder.ondataavailable = (ev) => {
          if (myNonce !== liveStudioPipeNonceRef.current) return;
          if (ev.data && ev.data.size > 0) {
            fetch('/api/stream/youtube/live-chunk', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                ...(activeGen > 0 ? { 'X-Live-Pipe-Gen': String(activeGen) } : {}),
              },
              body: ev.data,
            }).catch(() => {});
          }
        };
        recorder.start(500);
        liveStudioPipeRecorderRef.current = recorder;
      };

      try {
        window.dispatchEvent(new CustomEvent('apex:claim-live-pipe', { detail: { owner: 'live-studio-context' } }));

        const onResetPipe = () => {
          if (stream && stream.active) {
            void spawnRecorder().catch(() => {});
          }
        };
        const onClaimPipe = (ev: Event) => {
          const owner = (ev as CustomEvent)?.detail?.owner;
          if (owner && owner !== 'live-studio-context') {
            stopPersistentLiveStudioPipe();
          }
        };
        window.addEventListener('apex:reset-live-pipe-recorder', onResetPipe);
        window.addEventListener('apex:claim-live-pipe', onClaimPipe);
        liveStudioPipeCleanupRef.current = () => {
          window.removeEventListener('apex:reset-live-pipe-recorder', onResetPipe);
          window.removeEventListener('apex:claim-live-pipe', onClaimPipe);
        };

        await spawnRecorder();
      } catch (err) {
        console.warn('Persistent live studio pipe warning:', err);
      }
    },
    [createKeepaliveSilentAudioTrack, stopPersistentLiveStudioPipe, stopRecorderGracefully]
  );

  const startLiveStudioBroadcast = useCallback(
    (
      stream: MediaStream,
      title: string,
      sourceType: 'camera' | 'screen' | 'live_tv' | 'vod' = 'camera',
      targetChannelId?: string
    ) => {
      if (sourceType !== 'screen' && screenShareStreamRef.current && screenShareStreamRef.current !== stream) {
        if (screenPipeResetCleanupRef.current) {
          try { screenPipeResetCleanupRef.current(); } catch {}
          screenPipeResetCleanupRef.current = null;
        }
        if (screenRecorderRef.current && screenRecorderRef.current.state !== 'inactive') {
          try {
            screenRecorderRef.current.ondataavailable = null;
            screenRecorderRef.current.stop();
          } catch {}
          screenRecorderRef.current = null;
        }
        try {
          screenShareStreamRef.current.getTracks().forEach((t) => {
            t.onended = null;
            t.stop();
          });
        } catch {}
        setScreenShareStream(null);
        setIsScreenSharing(false);
      }
      const effectiveChannel = targetChannelId || activeChannelIdRef.current;
      setLiveStudioChannelId(effectiveChannel);
      setLiveStudioStream(stream);
      setLiveStudioSourceType(sourceType);
      setIsLiveStudioBroadcasting(true);
      setLiveStudioSession((prev) => ({
        ...prev,
        isBroadcasting: true,
        streamId: `live-studio-${Date.now()}`,
        title: title || 'Live Broadcast from In-Browser Studio',
        startedAt: Date.now(),
        durationSeconds: 0,
        hasWebcam: sourceType === 'camera',
        hasScreenShare: sourceType === 'screen',
      }));
      setViewingMode('linear');
      setSelectedVodProgram(null);
      setChannelPlayoutRevision((rev) => rev + 1);
      if (liveStudioPipeRecorderRef.current?.state === 'recording' && liveStudioStreamRef.current === stream) {
        // Already actively piping this exact MediaStream; avoid double-resetting MediaRecorder
        return;
      }
      void startPersistentLiveStudioPipe(stream);
    },
    [startPersistentLiveStudioPipe]
  );

  const updateLiveStudioStream = useCallback(
    (stream: MediaStream, sourceType: 'camera' | 'screen' | 'live_tv' | 'vod' = 'camera') => {
      if (sourceType !== 'screen' && (screenShareStreamRef.current || isScreenSharing) && screenShareStreamRef.current !== stream) {
        if (screenPipeResetCleanupRef.current) {
          try { screenPipeResetCleanupRef.current(); } catch {}
          screenPipeResetCleanupRef.current = null;
        }
        if (screenRecorderRef.current && screenRecorderRef.current.state !== 'inactive') {
          try {
            screenRecorderRef.current.ondataavailable = null;
            screenRecorderRef.current.stop();
          } catch {}
          screenRecorderRef.current = null;
        }
        if (screenShareStreamRef.current) {
          try {
            screenShareStreamRef.current.getTracks().forEach((t) => {
              t.onended = null;
              t.stop();
            });
          } catch {}
        }
        setScreenShareStream(null);
        setIsScreenSharing(false);
      }
      setLiveStudioStream(stream);
      setLiveStudioSourceType(sourceType);
      setChannelPlayoutRevision((rev) => rev + 1);
      void startPersistentLiveStudioPipe(stream);
    },
    [isScreenSharing, startPersistentLiveStudioPipe]
  );

  const stopLiveStudioBroadcast = useCallback(
    async (recordedBlob?: Blob) => {
      stopPersistentLiveStudioPipe();
      setIsLiveStudioBroadcasting(false);
      setLiveStudioSourceType(null);
      setLiveStudioChannelId(null);
      setLiveStudioStream((prev) => {
        if (prev) {
          try {
            prev.getTracks().forEach((track) => {
              track.onended = null;
              track.stop();
            });
          } catch {}
        }
        return null;
      });
      if (recordedBlob) {
        setLiveStudioSession((prev) => ({
          ...prev,
          isBroadcasting: false,
          recordedBlob,
        }));
      } else {
        setLiveStudioSession((prev) => ({ ...prev, isBroadcasting: false }));
      }
    },
    [stopPersistentLiveStudioPipe]
  );

  const startCameraBroadcast = useCallback(async (preferredDeviceId?: string, targetChId?: string): Promise<MediaStream | null> => {
    setScreenShareNotice(null);

    if (
      !preferredDeviceId &&
      !isScreenSharing &&
      liveStudioSourceType === 'camera' &&
      liveStudioStreamRef.current &&
      liveStudioStreamRef.current.active &&
      liveStudioStreamRef.current !== screenShareStreamRef.current &&
      liveStudioStreamRef.current.getVideoTracks().some((t) => t.readyState === 'live')
    ) {
      setIsLiveStudioBroadcasting(true);
      if (targetChId) setLiveStudioChannelId(targetChId);
      if (liveStudioPipeRecorderRef.current?.state !== 'recording') {
        void startPersistentLiveStudioPipe(liveStudioStreamRef.current);
      }
      return liveStudioStreamRef.current;
    }

    const streamToRelease =
      liveStudioStreamRef.current && liveStudioStreamRef.current !== screenShareStreamRef.current && liveStudioSourceType === 'camera'
        ? liveStudioStreamRef.current
        : null;
    if (streamToRelease) {
      streamToRelease.getTracks().forEach((t) => {
        t.onended = null;
      });
      setLiveStudioStream(null);
    }

    const result = await acquireWebcamStream({
      preferredCameraId: preferredDeviceId,
      includeAudio: true,
      existingStreamsToRelease: [streamToRelease],
    });

    if (!result.stream) {
      setScreenShareNotice(
        result.errorMessage || 'Unable to connect webcam. Allow camera permission or click "Open in New Tab".'
      );
      return null;
    }

    const camStream = result.stream;
    const vTrack = camStream.getVideoTracks()[0];
    if (vTrack) {
      vTrack.onended = () => {
        if (liveStudioStreamRef.current === camStream) {
          void stopLiveStudioBroadcast();
        }
      };
    }

    startLiveStudioBroadcast(camStream, 'In-Browser Studio: Host Webcam & Mic', 'camera', targetChId);
    return camStream;
  }, [
    isScreenSharing,
    liveStudioSourceType,
    startLiveStudioBroadcast,
    startPersistentLiveStudioPipe,
    stopLiveStudioBroadcast,
  ]);

  // Screen Sharing Engine
  const [activeScreenShareOptions, setActiveScreenShareOptions] = useState<ScreenShareOptions>({
    surfaceType: 'monitor',
    resolution: '1080p',
    includeAudio: true,
    includeMic: false,
    frameRate: 60,
    routeTo: 'all',
  });
  const screenRecorderRef = useRef<MediaRecorder | null>(null);
  const screenAudioCtxRef = useRef<AudioContext | null>(null);
  const screenPipeResetCleanupRef = useRef<(() => void) | null>(null);
  const screenPipeNonceRef = useRef<number>(0);

  const stopScreenShare = useCallback(() => {
    screenPipeNonceRef.current += 1;
    if (screenPipeResetCleanupRef.current) {
      try {
        screenPipeResetCleanupRef.current();
      } catch {}
      screenPipeResetCleanupRef.current = null;
    }
    if (screenRecorderRef.current) {
      const rec = screenRecorderRef.current;
      screenRecorderRef.current = null;
      try {
        rec.ondataavailable = null;
        if (rec.state !== 'inactive') rec.stop();
      } catch {}
    }
    if (screenAudioCtxRef.current) {
      try {
        screenAudioCtxRef.current.close().catch(() => {});
      } catch {}
      screenAudioCtxRef.current = null;
    }
    const curScreen = screenShareStreamRef.current;
    if (curScreen) {
      try {
        curScreen.getTracks().forEach((track) => {
          track.onended = null;
          track.stop();
        });
      } catch {}
    }
    screenShareStreamRef.current = null;
    setScreenShareStream(null);
    setIsScreenSharing(false);
    setLiveStudioStream(null);
    setLiveStudioSourceType(null);
    setLiveStudioChannelId(null);
    setIsLiveStudioBroadcasting(false);
    stopPersistentLiveStudioPipe();

    // Atomically revert ALL channels that were routed to the screen share stream (no stale closure overwrites)
    const currentAssignments = { ...channelAssignmentsRef.current };
    const clearedCanonicalIds = new Set<string>();
    for (const [key, assignedProg] of Object.entries(currentAssignments)) {
      if (
        assignedProg?.streamUrl === '/uploads/screen_live_stream.webm' ||
        assignedProg?.streamUrl === 'stream://screen_live_stream' ||
        assignedProg?.serverStreamUrl === 'live-pipe' ||
        assignedProg?.title?.startsWith('[Live Screen Share]')
      ) {
        delete currentAssignments[key];
        const normId = normalizeChannelId(key, channels);
        clearedCanonicalIds.add(normId);
      }
    }
    if (clearedCanonicalIds.size > 0) {
      channelAssignmentsRef.current = currentAssignments;
      setChannelAssignments(currentAssignments);
      try {
        localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(currentAssignments));
      } catch {}
      setChannels(buildMergedChannels(Date.now(), currentAssignments, customChannelsRef.current));
      for (const cid of clearedCanonicalIds) {
        fetch('/api/channels/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'unassign',
            clientId: tabClientIdRef.current,
            channelId: cid,
          }),
        }).catch(() => {});
      }
    }

    setChannelPlayoutRevision((rev) => rev + 1);
    BroadcastLogger.logVideo('SCREEN_SHARE_STOPPED', 'Screen share transmission stopped.');
  }, [buildMergedChannels, channels, normalizeChannelId, stopPersistentLiveStudioPipe]);

  const startScreenShare = useCallback(async (options?: ScreenShareOptions): Promise<MediaStream | null> => {
    const opts: ScreenShareOptions = {
      surfaceType: options?.surfaceType || 'monitor',
      resolution: options?.resolution || '1080p',
      includeAudio: options?.includeAudio ?? true,
      includeMic: options?.includeMic ?? false,
      frameRate: options?.frameRate || 60,
      routeTo: options?.routeTo || 'all',
    };
    setActiveScreenShareOptions(opts);
    setScreenShareNotice(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      setScreenShareNotice(
        'Screen capture API (getDisplayMedia) is unavailable in this embedded context. Click "Open in New Tab" to capture your screen, window, or browser tab.'
      );
      setIsScreenShareModalOpen(true);
      return null;
    }

    let stream: MediaStream | null = null;
    const width = opts.resolution === '4k' ? 3840 : opts.resolution === '720p' ? 1280 : 1920;
    const height = opts.resolution === '4k' ? 2160 : opts.resolution === '720p' ? 720 : 1080;

    try {
      const captureConstraints: any = {
        video: {
          displaySurface: opts.surfaceType,
          frameRate: { ideal: opts.frameRate || 60, max: 60 },
          width: { ideal: width },
          height: { ideal: height },
        },
        audio: opts.includeAudio,
      };
      if (opts.surfaceType === 'browser') {
        captureConstraints.preferCurrentTab = false;
      }

      stream = await navigator.mediaDevices.getDisplayMedia(captureConstraints);
    } catch (err: any) {
      const errMsg = (err?.message || '').toLowerCase();
      const errName = err?.name || '';
      const isPermissionsPolicy =
        errMsg.includes('permissions policy') ||
        errMsg.includes('disallowed') ||
        errMsg.includes('feature is not enabled');
      const isCancelled =
        !isPermissionsPolicy &&
        (errName === 'AbortError' ||
          (errName === 'NotAllowedError' && errMsg.includes('permission denied by user')) ||
          errMsg.includes('cancel') ||
          errMsg.includes('dismissed'));

      if (isCancelled) {
        console.info('User cancelled screen share picker.');
        setScreenShareNotice('Screen share selection was cancelled.');
        return null;
      }

      if (isPermissionsPolicy) {
        setScreenShareNotice(
          'Embedded preview iframe blocks native screen capture (Permissions-Policy: display-capture). Click "Open in New Tab" below to share your Screen, Window, or Browser Tab.'
        );
        setIsScreenShareModalOpen(true);
        return null;
      }

      try {
        console.warn('Constrained getDisplayMedia rejected, retrying unconstrained capture...', err);
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
      } catch (retryErr: any) {
        const retryErrMsg = (retryErr?.message || '').toLowerCase();
        if (retryErr?.name === 'AbortError' || retryErrMsg.includes('cancel') || retryErrMsg.includes('dismissed')) {
          setScreenShareNotice('Screen share selection was cancelled.');
          return null;
        }
        const failureReason = retryErr?.message || err?.message || 'Permission denied';
        setScreenShareNotice(
          `Native screen capture failed (${failureReason}). Allow screen recording permissions or click "Open in New Tab".`
        );
        setIsScreenShareModalOpen(true);
        return null;
      }
    }

    if (!stream) {
      return null;
    }

    // Safely stop previous streams AFTER clearing onended handlers so async track.onended never kills the NEW capture
    const prevScreen = screenShareStreamRef.current;
    if (prevScreen && prevScreen !== stream) {
      try {
        prevScreen.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
      } catch {}
    }
    const prevStudio = liveStudioStreamRef.current;
    if (prevStudio && prevStudio !== stream && prevStudio !== prevScreen) {
      try {
        prevStudio.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
      } catch {}
    }

    if (opts.includeMic) {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        micStream.getAudioTracks().forEach((t) => stream!.addTrack(t));
      } catch {}
    }

    // Ensure stream has an active audio track (inject -96dB dither carrier if display capture has video only)
    if (stream.getAudioTracks().filter((t) => t.readyState === 'live').length === 0) {
      const silentTrack = createKeepaliveSilentAudioTrack(screenAudioCtxRef);
      if (silentTrack) stream.addTrack(silentTrack);
    }

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        if (screenShareStreamRef.current === stream) {
          stopScreenShare();
        }
      };
    }

    screenShareStreamRef.current = stream;
    setScreenShareStream(stream);
    setIsScreenSharing(true);

    // Scope Screen Share to active channel unless routeTo === 'youtube' (which pipes solely to YouTube)
    const scopedChannelId = opts.routeTo === 'youtube' ? null : activeChannelIdRef.current;
    setLiveStudioChannelId(scopedChannelId);
    setLiveStudioStream(stream);
    setLiveStudioSourceType('screen');
    setIsLiveStudioBroadcasting(true);
    setViewingMode('linear');
    setChannelPlayoutRevision((rev) => rev + 1);

    if (opts.routeTo === 'switcher' || opts.routeTo === 'all' || opts.routeTo === 'network') {
      assignVideoToChannel(activeChannelIdRef.current, {
        title: `[Live Screen Share] ${opts.surfaceType?.toUpperCase() || 'DESKTOP'} (${opts.resolution || '1080p'})`,
        streamUrl: 'stream://screen_live_stream',
        serverStreamUrl: 'live-pipe',
        durationMinutes: 120,
        category: 'Live Screen',
      });
    }

    // Send WebM chunks to backend via serialized MediaRecorder so YouTube RTMPS relay receives clean EBML headers
    const startWebmRecorder = async (targetStream: MediaStream) => {
      const myNonce = ++screenPipeNonceRef.current;
      if (typeof MediaRecorder === 'undefined') return;

      const prevRec = screenRecorderRef.current;
      screenRecorderRef.current = null;
      await stopRecorderGracefully(prevRec);
      if (myNonce !== screenPipeNonceRef.current || !targetStream.active) return;

      let activeGen = 0;
      try {
        const resetRes = await fetch('/api/stream/screen-relay-reset', { method: 'POST' });
        if (resetRes.ok) {
          const resetData = await resetRes.json();
          activeGen = Number(resetData?.generation) || 0;
        }
      } catch {}
      if (myNonce !== screenPipeNonceRef.current || !targetStream.active) return;

      let mimeType = 'video/webm';
      if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')) {
        mimeType = 'video/webm;codecs=vp8,opus';
      } else if (MediaRecorder.isTypeSupported('video/webm; codecs=vp8,opus')) {
        mimeType = 'video/webm; codecs=vp8,opus';
      } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')) {
        mimeType = 'video/webm;codecs=vp9,opus';
      } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8')) {
        mimeType = 'video/webm;codecs=vp8';
      }

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(targetStream, { mimeType, videoBitsPerSecond: 3500000 });
      } catch {
        recorder = new MediaRecorder(targetStream);
      }
      screenRecorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (myNonce !== screenPipeNonceRef.current) return;
        if (e.data && e.data.size > 0) {
          fetch('/api/stream/screen-relay-chunk', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              ...(activeGen > 0 ? { 'X-Live-Pipe-Gen': String(activeGen) } : {}),
            },
            body: e.data,
          }).catch(() => {});
        }
      };
      recorder.start(500);
    };

    try {
      window.dispatchEvent(new CustomEvent('apex:claim-live-pipe', { detail: { owner: 'context-screen' } }));

      const onResetPipe = () => {
        if (stream && stream.active && screenShareStreamRef.current === stream) {
          void startWebmRecorder(stream).catch(() => {});
        }
      };
      const onClaimPipe = (ev: Event) => {
        const owner = (ev as CustomEvent)?.detail?.owner;
        if (owner && owner !== 'context-screen') {
          screenPipeNonceRef.current += 1;
          if (screenRecorderRef.current) {
            const rec = screenRecorderRef.current;
            screenRecorderRef.current = null;
            try {
              rec.ondataavailable = null;
              if (rec.state !== 'inactive') rec.stop();
            } catch {}
          }
        }
      };
      window.addEventListener('apex:reset-live-pipe-recorder', onResetPipe);
      window.addEventListener('apex:claim-live-pipe', onClaimPipe);
      screenPipeResetCleanupRef.current = () => {
        window.removeEventListener('apex:reset-live-pipe-recorder', onResetPipe);
        window.removeEventListener('apex:claim-live-pipe', onClaimPipe);
      };

      await startWebmRecorder(stream);
    } catch (recErr) {
      console.warn('MediaRecorder screen relay notice:', recErr);
    }

    BroadcastLogger.logVideo(
      'SCREEN_SHARE_STARTED',
      `Live Screen Share engaged successfully (${opts.surfaceType} - ${opts.resolution}).`,
      { tracks: stream.getTracks().map((t) => t.kind), options: opts }
    );

    return stream;
  }, [assignVideoToChannel, createKeepaliveSilentAudioTrack, stopRecorderGracefully, stopScreenShare]);

  // Unified Studio Switcher Bus State (Shared Across Scene Switcher, MultiView, WebSocket, Main TV, YouTube)
  const UNIFIED_SWITCHER_STORAGE_KEY = 'bookkaaro_unified_switcher_v1';

  const DEFAULT_UNIFIED_SCENES: UnifiedSwitcherScene[] = useMemo(
    () => [
      {
        id: 'scene-1',
        name: 'Main PGM Bus (Camera 1)',
        transitionDurationMs: 300,
        sources: [
          {
            id: 'src-1-stream',
            name: 'Master Network Deck',
            type: 'vod_clip',
            enabled: true,
            locked: false,
            streamUrl: '/master_broadcast_feed.mp4',
            zIndex: 1,
            cropOrPip: 'fullscreen',
            volume: 100,
          },
          {
            id: 'src-1-cam',
            name: 'Anchor PiP Camera',
            type: 'camera',
            enabled: false,
            locked: false,
            streamUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
            zIndex: 2,
            cropOrPip: 'pip_bottom_right',
            volume: 90,
          },
          {
            id: 'src-1-lower',
            name: 'Network Graphic Overlay',
            type: 'graphic_overlay',
            enabled: true,
            locked: true,
            zIndex: 3,
            cropOrPip: 'fullscreen',
          },
        ],
      },
      {
        id: 'scene-2',
        name: 'Tactical High-Cam (Camera 2)',
        transitionDurationMs: 300,
        sources: [
          {
            id: 'src-2-screen',
            name: 'DW Global News Live (YT)',
            type: 'display',
            enabled: true,
            locked: true,
            streamUrl: 'https://www.youtube.com/watch?v=LuKwFajn37U',
            zIndex: 1,
            cropOrPip: 'fullscreen',
          },
          {
            id: 'src-2-cam',
            name: 'Facecam PiP (Top Right)',
            type: 'camera',
            enabled: false,
            locked: false,
            streamUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
            zIndex: 2,
            cropOrPip: 'pip_top_right',
            volume: 85,
          },
        ],
      },
      {
        id: 'scene-3',
        name: 'Sports Stadium Live',
        transitionDurationMs: 400,
        sources: [
          {
            id: 'src-3-srt',
            name: 'Red Bull TV Sports Live (HLS)',
            type: 'srt_ingest',
            enabled: true,
            locked: true,
            streamUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
            zIndex: 1,
            cropOrPip: 'fullscreen',
            volume: 100,
          },
          {
            id: 'src-3-lower',
            name: 'Match Scoreboard Overlay',
            type: 'graphic_overlay',
            enabled: true,
            locked: true,
            zIndex: 2,
            cropOrPip: 'fullscreen',
          },
        ],
      },
      {
        id: 'scene-4',
        name: '2-Up Host & Guest Split',
        transitionDurationMs: 300,
        sources: [
          {
            id: 'src-4-cam1',
            name: 'Anchor Desk (Left)',
            type: 'camera',
            enabled: true,
            locked: false,
            streamUrl: '/master_broadcast_feed.mp4',
            zIndex: 1,
            cropOrPip: 'split_left',
            volume: 90,
          },
          {
            id: 'src-4-cam2',
            name: 'DW English Live (Right)',
            type: 'camera',
            enabled: true,
            locked: false,
            streamUrl: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
            zIndex: 2,
            cropOrPip: 'split_right',
            volume: 90,
          },
        ],
      },
    ],
    []
  );

  const DEFAULT_MULTIVIEW_SLOTS: Record<string, MultiviewSlotConfig> = useMemo(
    () => ({
      'src-srt': {
        id: 'src-srt',
        label: 'Red Bull TV Live (Sports)',
        streamUrl: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
      },
      'src-vod': {
        id: 'src-vod',
        label: 'Master Broadcast Deck',
        streamUrl: '/master_broadcast_feed.mp4',
      },
      'src-studio': {
        id: 'src-studio',
        label: 'DW English News (Live HLS)',
        streamUrl: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
      },
      'src-screen': {
        id: 'src-screen',
        label: 'Yahoo Finance Business (Live HLS)',
        streamUrl: 'https://d1ewctnvcwvvvu.cloudfront.net/playlist.m3u8',
      },
    }),
    []
  );

  const SCENE_TO_SLOT_MAP: Record<string, string> = useMemo(
    () => ({
      'scene-1': 'src-vod',
      'scene-2': 'src-screen',
      'scene-3': 'src-srt',
      'scene-4': 'src-studio',
    }),
    []
  );

  const SLOT_TO_SCENE_MAP: Record<string, string> = useMemo(
    () => ({
      'src-vod': 'scene-1',
      'src-screen': 'scene-2',
      'src-srt': 'scene-3',
      'src-studio': 'scene-4',
    }),
    []
  );

  const [switcherBus, setSwitcherBus] = useState<UnifiedSwitcherState>(() => {
    const base: UnifiedSwitcherState = {
      scenes: [
        {
          id: 'scene-1',
          name: 'Main PGM Bus (Camera 1)',
          transitionDurationMs: 300,
          sources: [
            {
              id: 'src-1-stream',
              name: 'Master Network Deck',
              type: 'vod_clip',
              enabled: true,
              locked: false,
              streamUrl: '/master_broadcast_feed.mp4',
              zIndex: 1,
              cropOrPip: 'fullscreen',
              volume: 100,
            },
            {
              id: 'src-1-cam',
              name: 'Anchor PiP Camera',
              type: 'camera',
              enabled: false,
              locked: false,
              streamUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
              zIndex: 2,
              cropOrPip: 'pip_bottom_right',
              volume: 90,
            },
            {
              id: 'src-1-lower',
              name: 'Network Graphic Overlay',
              type: 'graphic_overlay',
              enabled: true,
              locked: true,
              zIndex: 3,
              cropOrPip: 'fullscreen',
            },
          ],
        },
        {
          id: 'scene-2',
          name: 'Tactical High-Cam (Camera 2)',
          transitionDurationMs: 300,
          sources: [
            {
              id: 'src-2-screen',
              name: 'DW Global News Live (YT)',
              type: 'display',
              enabled: true,
              locked: true,
              streamUrl: 'https://www.youtube.com/watch?v=LuKwFajn37U',
              zIndex: 1,
              cropOrPip: 'fullscreen',
            },
            {
              id: 'src-2-cam',
              name: 'Facecam PiP (Top Right)',
              type: 'camera',
              enabled: false,
              locked: false,
              streamUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
              zIndex: 2,
              cropOrPip: 'pip_top_right',
              volume: 85,
            },
          ],
        },
        {
          id: 'scene-3',
          name: 'Sports Stadium Live',
          transitionDurationMs: 400,
          sources: [
            {
              id: 'src-3-srt',
              name: 'Red Bull TV Sports Live (HLS)',
              type: 'srt_ingest',
              enabled: true,
              locked: true,
              streamUrl: buildHlsProxyUrl('https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8'),
              zIndex: 1,
              cropOrPip: 'fullscreen',
              volume: 100,
            },
            {
              id: 'src-3-lower',
              name: 'Match Scoreboard Overlay',
              type: 'graphic_overlay',
              enabled: true,
              locked: true,
              zIndex: 2,
              cropOrPip: 'fullscreen',
            },
          ],
        },
        {
          id: 'scene-4',
          name: '2-Up Host & Guest Split',
          transitionDurationMs: 300,
          sources: [
            {
              id: 'src-4-cam1',
              name: 'Anchor Desk (Left)',
              type: 'camera',
              enabled: true,
              locked: false,
              streamUrl: '/master_broadcast_feed.mp4',
              zIndex: 1,
              cropOrPip: 'split_left',
              volume: 90,
            },
            {
              id: 'src-4-cam2',
              name: 'DW English Live (Right)',
              type: 'camera',
              enabled: true,
              locked: false,
              streamUrl: buildHlsProxyUrl('https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8'),
              zIndex: 2,
              cropOrPip: 'split_right',
              volume: 90,
            },
          ],
        },
      ],
      programSceneId: 'scene-1',
      previewSceneId: 'scene-3',
      multiviewSlots: {
        'src-srt': {
          id: 'src-srt',
          label: 'Red Bull TV Live (Sports)',
          streamUrl: buildHlsProxyUrl('https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8'),
        },
        'src-vod': {
          id: 'src-vod',
          label: 'Master Broadcast Deck',
          streamUrl: '/master_broadcast_feed.mp4',
        },
        'src-studio': {
          id: 'src-studio',
          label: 'DW English News (Live HLS)',
          streamUrl: buildHlsProxyUrl('https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8'),
        },
        'src-screen': {
          id: 'src-screen',
          label: 'Yahoo Finance Business (Live HLS)',
          streamUrl: buildHlsProxyUrl('https://d1ewctnvcwvvvu.cloudfront.net/playlist.m3u8'),
        },
      },
      multiviewProgramSlotId: 'src-vod',
      multiviewPreviewSlotId: 'src-srt',
      transitionType: 'Fade',
      transitionDurationMs: 300,
      tbarProgress: 0,
      isTransitioning: false,
      isStudioMode: true,
      isStreaming: false,
      isRecording: false,
      isVirtualCam: false,
      programStreamUrl: '/master_broadcast_feed.mp4',
      programSceneName: 'Main PGM Bus (Camera 1)',
      activeChannelId: 'apex-101',
      lastOrigin: 'obs',
      updatedAt: 0,
    };

    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(UNIFIED_SWITCHER_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          const sanitizedScenes = (Array.isArray(parsed.scenes) && parsed.scenes.length > 0 ? parsed.scenes : base.scenes).map(
            (sc: UnifiedSwitcherScene) => ({
              ...sc,
              sources: (sc.sources || []).map((src: UnifiedSwitcherSource) => ({
                ...src,
                streamUrl:
                  src.streamUrl && /^https?:\/\//i.test(src.streamUrl)
                    ? resolvePlayableHlsUrl(src.streamUrl, true)
                    : src.streamUrl,
              })),
            })
          );
          const rawSlots =
            parsed.multiviewSlots && typeof parsed.multiviewSlots === 'object'
              ? { ...base.multiviewSlots, ...parsed.multiviewSlots }
              : base.multiviewSlots;
          const sanitizedSlots: Record<string, MultiviewSlotConfig> = {};
          for (const [k, slot] of Object.entries<any>(rawSlots)) {
            sanitizedSlots[k] = {
              ...slot,
              streamUrl:
                slot?.streamUrl && /^https?:\/\//i.test(slot.streamUrl)
                  ? resolvePlayableHlsUrl(slot.streamUrl, true)
                  : slot?.streamUrl || '/master_broadcast_feed.mp4',
            };
          }
          return {
            ...base,
            ...parsed,
            scenes: sanitizedScenes,
            multiviewSlots: sanitizedSlots,
            programStreamUrl:
              parsed.programStreamUrl && /^https?:\/\//i.test(parsed.programStreamUrl)
                ? resolvePlayableHlsUrl(parsed.programStreamUrl, true)
                : parsed.programStreamUrl || base.programStreamUrl,
            isTransitioning: false,
            tbarProgress: 0,
          };
        }
      } catch {}
    }
    return base;
  });

  const switcherBusRef = useRef<UnifiedSwitcherState>(switcherBus);
  switcherBusRef.current = switcherBus;

  const studioProgramSceneId = switcherBus.programSceneId;
  const transitionTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Proactive Media Validation & Stale Upload Healing (eliminates stale 404s like /api/stream/fast-up-*.mp4)
  const validatedMediaUrlsRef = useRef<Map<string, boolean>>(new Map());
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;

    const collectLocalMediaUrls = (): string[] => {
      const urls = new Set<string>();
      const checkAndAdd = (u?: string | null) => {
        if (!u || typeof u !== 'string') return;
        const trimmed = u.trim();
        if (
          (trimmed.startsWith('/api/stream/') || trimmed.startsWith('/uploads/')) &&
          !trimmed.includes('/api/stream/youtube/loopback/') &&
          !trimmed.endsWith('/master_broadcast_feed.mp4') &&
          !validatedMediaUrlsRef.current.has(trimmed)
        ) {
          urls.add(trimmed);
        }
      };

      for (const prog of Object.values(channelAssignments)) {
        checkAndAdd(prog?.streamUrl);
        checkAndAdd(prog?.serverStreamUrl);
      }
      for (const prog of vodCatalog) {
        checkAndAdd(prog?.streamUrl);
        checkAndAdd(prog?.serverStreamUrl);
      }
      for (const ch of customChannels) {
        for (const p of ch.programs || []) {
          checkAndAdd(p?.streamUrl);
          checkAndAdd(p?.serverStreamUrl);
        }
      }
      for (const anchor of Object.values(channelTimelineAnchors)) {
        checkAndAdd(anchor?.streamUrl);
      }
      for (const sc of switcherBus.scenes || []) {
        for (const src of sc.sources || []) {
          checkAndAdd(src?.streamUrl);
          checkAndAdd(src?.serverStreamUrl);
        }
      }
      for (const slot of Object.values(switcherBus.multiviewSlots || {})) {
        checkAndAdd(slot?.streamUrl);
        checkAndAdd(slot?.serverStreamUrl);
      }
      return Array.from(urls);
    };

    const candidates = collectLocalMediaUrls();
    if (candidates.length === 0) return;

    fetch('/api/media/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: candidates }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.results) return;
        const deadUrls = new Set<string>();
        for (const [u, exists] of Object.entries<boolean>(data.results)) {
          validatedMediaUrlsRef.current.set(u, Boolean(exists));
          if (exists === false) {
            deadUrls.add(u);
          }
        }
        if (deadUrls.size === 0) return;

        // 1. Heal channelAssignments pointing to deleted uploads -> '/master_broadcast_feed.mp4'
        setChannelAssignments((prev) => {
          let changed = false;
          const next: Record<string, BroadcastProgram> = {};
          for (const [k, prog] of Object.entries(prev)) {
            if (!prog) continue;
            if (deadUrls.has(prog.streamUrl?.trim() || '')) {
              changed = true;
              const healedProg: BroadcastProgram = {
                ...prog,
                streamUrl: '/master_broadcast_feed.mp4',
                serverStreamUrl: '/master_broadcast_feed.mp4',
              };
              next[k] = healedProg;
              if (!isPublicViewerTab()) {
                fetch('/api/channels/state', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'assign',
                    clientId: tabClientIdRef.current,
                    channelId: k,
                    program: healedProg,
                  }),
                }).catch(() => {});
              }
            } else {
              next[k] = prog;
            }
          }
          if (changed) {
            try {
              localStorage.setItem(CHANNEL_ASSIGNMENTS_KEY, JSON.stringify(next));
            } catch {}
            return next;
          }
          return prev;
        });

        // 2. Remove dead upload entries from vodCatalog & blacklist IDs so Firestore/IndexedDB don't rehydrate them
        setVodCatalog((prev) => {
          let changed = false;
          const deletedIds = getDeletedVodIds();
          const filtered = prev.filter((item) => {
            const urlDead = deadUrls.has(item.streamUrl?.trim() || '') || deadUrls.has(item.serverStreamUrl?.trim() || '');
            if (urlDead && !MOCK_VOD_CATALOG.some((m) => m.id === item.id)) {
              changed = true;
              deletedIds.add(item.id);
              deleteStoredMedia(item.id).catch(() => {});
              return false;
            }
            return true;
          });
          if (changed) {
            try {
              localStorage.setItem(DELETED_VOD_IDS_KEY, JSON.stringify(Array.from(deletedIds)));
              const customOnly = filtered.filter((p) => !MOCK_VOD_CATALOG.some((m) => m.id === p.id));
              localStorage.setItem(LOCAL_UPLOADS_STORAGE_KEY, JSON.stringify(customOnly));
              localStorage.setItem(VOD_STORAGE_KEY, JSON.stringify(customOnly));
            } catch {}
            return filtered;
          }
          return prev;
        });

        // 3. Heal channel timelines
        setChannelTimelineAnchors((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [k, a] of Object.entries(next)) {
            if (a && deadUrls.has(a.streamUrl?.trim() || '')) {
              changed = true;
              next[k] = { ...a, streamUrl: '/master_broadcast_feed.mp4' };
            }
          }
          if (changed) {
            try {
              localStorage.setItem(CHANNEL_TIMELINES_KEY, JSON.stringify(next));
            } catch {}
            return next;
          }
          return prev;
        });

        // 4. Heal switcherBus scenes & multiview slots
        setSwitcherBus((prev) => {
          let changed = false;
          const nextScenes = prev.scenes.map((sc) => ({
            ...sc,
            sources: sc.sources.map((src) => {
              if (deadUrls.has(src.streamUrl?.trim() || '')) {
                changed = true;
                return { ...src, streamUrl: '/master_broadcast_feed.mp4', serverStreamUrl: '/master_broadcast_feed.mp4' };
              }
              return src;
            }),
          }));
          const nextSlots: Record<string, MultiviewSlotConfig> = {};
          for (const [k, slot] of Object.entries(prev.multiviewSlots)) {
            if (deadUrls.has(slot.streamUrl?.trim() || '')) {
              changed = true;
              nextSlots[k] = { ...slot, streamUrl: '/master_broadcast_feed.mp4', serverStreamUrl: '/master_broadcast_feed.mp4' };
            } else {
              nextSlots[k] = slot;
            }
          }
          if (!changed) return prev;
          const updated: UnifiedSwitcherState = {
            ...prev,
            scenes: nextScenes,
            multiviewSlots: nextSlots,
            programStreamUrl: deadUrls.has(prev.programStreamUrl?.trim() || '')
              ? '/master_broadcast_feed.mp4'
              : prev.programStreamUrl,
          };
          try {
            localStorage.setItem(UNIFIED_SWITCHER_STORAGE_KEY, JSON.stringify(updated));
          } catch {}
          return updated;
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [channelAssignments, vodCatalog, customChannels, channelTimelineAnchors, switcherBus.scenes, switcherBus.multiviewSlots, isPublicViewerTab]);

  const persistAndBroadcastSwitcher = useCallback(
    (next: UnifiedSwitcherState) => {
      try {
        localStorage.setItem(UNIFIED_SWITCHER_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      if (!isPublicViewerTab()) {
        fetch('/api/channels/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'sync_switcher',
            clientId: tabClientIdRef.current,
            switcherState: {
              programSceneId: next.programSceneId,
              previewSceneId: next.previewSceneId,
              programSceneName: next.programSceneName,
              programStreamUrl: next.programStreamUrl,
              transitionType: next.transitionType,
              transitionDurationMs: next.transitionDurationMs,
              isStudioMode: next.isStudioMode,
              isStreaming: next.isStreaming,
              activeChannelId: next.activeChannelId,
              multiviewProgramSlotId: next.multiviewProgramSlotId,
              multiviewPreviewSlotId: next.multiviewPreviewSlotId,
              lastOrigin: next.lastOrigin,
              updatedAt: next.updatedAt,
            },
          }),
        }).catch(() => {});
      }
    },
    [isPublicViewerTab]
  );

  // Resolve the playable URL + Server URL for any UnifiedSwitcherScene
  const extractSceneOutput = useCallback(
    (scene: UnifiedSwitcherScene | undefined) => {
      if (!scene) {
        return { streamUrl: '/master_broadcast_feed.mp4', serverStreamUrl: undefined, sceneName: 'Program Bus' };
      }
      const primarySource =
        scene.sources.find(
          (s) =>
            (s.type === 'srt_ingest' || s.type === 'vod_clip' || s.type === 'display' || s.type === 'camera') &&
            s.cropOrPip === 'fullscreen' &&
            s.enabled &&
            s.streamUrl
        ) || scene.sources.find((s) => s.streamUrl && s.enabled) || scene.sources[0];
      const isDisplay = scene.sources.some((s) => s.type === 'display' && s.enabled);
      const rawUrl = primarySource?.streamUrl || '/master_broadcast_feed.mp4';
      const resolvedUrl =
        isDisplay && isScreenSharing
          ? 'live-pipe'
          : rawUrl;
      return {
        streamUrl: resolvedUrl,
        serverStreamUrl: primarySource?.serverStreamUrl,
        sceneName: scene.name,
      };
    },
    [isScreenSharing]
  );

  // Synchronizes the Switcher Program Scene output to Main TV Network, Switcher Bus, & YouTube Live Ingest
  const syncSwitcherProgramToNetwork = useCallback(
    (streamUrl: string, sceneName: string, origin: SwitcherOrigin = 'obs', serverStreamUrl?: string) => {
      const isPipe = streamUrl === 'live-pipe';
      const targetStreamUrl = isPipe ? 'stream://screen_live_stream' : streamUrl || '/master_broadcast_feed.mp4';

      // 1. Update Main TV Network active channel assignment
      assignVideoToChannel(activeChannelIdRef.current, {
        title: `[PGM] ${sceneName}`,
        streamUrl: targetStreamUrl,
        serverStreamUrl: isPipe ? 'live-pipe' : serverStreamUrl,
        durationMinutes: 60,
        category: 'Live Studio Switcher',
      });
      setChannelPlayoutRevision((rev) => rev + 1);

      // 2. Notify YouTube relay engine (if broadcasting live, server hot-switches FFmpeg input seamlessly)
      fetch('/api/stream/youtube/switch-channel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: 'pgm-master',
          channelName: `Program Bus (${sceneName})`,
          sourceStreamUrl: isPipe ? 'live-pipe' : serverStreamUrl || streamUrl || '/master_broadcast_feed.mp4',
        }),
      })
        .then((res) => res.json())
        .then((data) => {
          if (data?.success && isPipe) {
            window.dispatchEvent(new CustomEvent('apex:reset-live-pipe-recorder'));
          }
        })
        .catch(() => {});

      BroadcastLogger.logVideo(
        'SWITCHER_PROGRAM_SYNC',
        `Unified Switcher (${origin}) synced Program (${sceneName}) with Main TV & YouTube feed.`,
        { sceneName, streamUrl, origin }
      );
    },
    [assignVideoToChannel]
  );

  const stagePreviewScene = useCallback(
    (sceneId: string, origin: SwitcherOrigin = 'obs') => {
      setSwitcherBus((prev) => {
        if (!prev.scenes.some((s) => s.id === sceneId)) return prev;
        const nextSlot = SCENE_TO_SLOT_MAP[sceneId] || prev.multiviewPreviewSlotId;
        const next: UnifiedSwitcherState = {
          ...prev,
          previewSceneId: sceneId,
          multiviewPreviewSlotId: nextSlot,
          lastOrigin: origin,
          updatedAt: Date.now(),
        };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [SCENE_TO_SLOT_MAP, persistAndBroadcastSwitcher]
  );

  const takeProgramScene = useCallback(
    (sceneId: string, origin: SwitcherOrigin = 'obs', syncNetwork: boolean = true) => {
      const current = switcherBusRef.current;
      const targetScene = current.scenes.find((s) => s.id === sceneId);
      if (!targetScene) return;
      const out = extractSceneOutput(targetScene);
      const nextPgmSlot = SCENE_TO_SLOT_MAP[sceneId] || current.multiviewProgramSlotId;
      const prevPgmId = current.programSceneId;
      const nextPvwId = prevPgmId === sceneId ? current.previewSceneId : prevPgmId;

      const next: UnifiedSwitcherState = {
        ...current,
        programSceneId: sceneId,
        previewSceneId: nextPvwId,
        multiviewProgramSlotId: nextPgmSlot,
        programStreamUrl: out.streamUrl,
        programSceneName: targetScene.name,
        lastOrigin: origin,
        updatedAt: Date.now(),
      };
      setSwitcherBus(next);
      persistAndBroadcastSwitcher(next);

      if (syncNetwork) {
        syncSwitcherProgramToNetwork(out.streamUrl, targetScene.name, origin, out.serverStreamUrl);
      }
    },
    [SCENE_TO_SLOT_MAP, extractSceneOutput, persistAndBroadcastSwitcher, syncSwitcherProgramToNetwork]
  );

  const setStudioProgramSceneId = useCallback(
    (sceneId: string) => {
      takeProgramScene(sceneId, 'control_room', true);
    },
    [takeProgramScene]
  );

  const cutSwitcher = useCallback(
    (origin: SwitcherOrigin = 'obs') => {
      const current = switcherBusRef.current;
      const nextPgmSceneId = current.previewSceneId;
      const nextPvwSceneId = current.programSceneId;
      const targetScene = current.scenes.find((s) => s.id === nextPgmSceneId) || current.scenes[0];
      const out = extractSceneOutput(targetScene);

      const nextPgmSlot =
        origin === 'multiview'
          ? current.multiviewPreviewSlotId
          : SCENE_TO_SLOT_MAP[nextPgmSceneId] || current.multiviewPreviewSlotId;
      const nextPvwSlot =
        origin === 'multiview'
          ? current.multiviewProgramSlotId
          : SCENE_TO_SLOT_MAP[nextPvwSceneId] || current.multiviewProgramSlotId;

      const slotInfo = origin === 'multiview' ? current.multiviewSlots[nextPgmSlot] : undefined;
      const finalUrl = slotInfo ? slotInfo.streamUrl : out.streamUrl;
      const finalServerUrl = slotInfo ? slotInfo.serverStreamUrl : out.serverStreamUrl;
      const finalName = slotInfo ? slotInfo.label : targetScene.name;

      const next: UnifiedSwitcherState = {
        ...current,
        programSceneId: nextPgmSceneId,
        previewSceneId: nextPvwSceneId,
        multiviewProgramSlotId: nextPgmSlot,
        multiviewPreviewSlotId: nextPvwSlot,
        tbarProgress: 0,
        isTransitioning: false,
        programStreamUrl: finalUrl,
        programSceneName: finalName,
        lastOrigin: origin,
        updatedAt: Date.now(),
      };
      setSwitcherBus(next);
      persistAndBroadcastSwitcher(next);
      syncSwitcherProgramToNetwork(finalUrl, finalName, origin, finalServerUrl);
    },
    [SCENE_TO_SLOT_MAP, extractSceneOutput, persistAndBroadcastSwitcher, syncSwitcherProgramToNetwork]
  );

  const autoTransitionSwitcher = useCallback(
    (durationMs?: number, origin: SwitcherOrigin = 'obs') => {
      if (switcherBusRef.current.isTransitioning) return;
      const effDuration = Math.max(100, durationMs ?? switcherBusRef.current.transitionDurationMs ?? 300);
      if (transitionTimerRef.current) {
        clearInterval(transitionTimerRef.current);
      }
      setSwitcherBus((prev) => ({ ...prev, isTransitioning: true, tbarProgress: 0 }));

      let progress = 0;
      const stepMs = 20;
      const stepDelta = stepMs / effDuration;
      transitionTimerRef.current = setInterval(() => {
        progress += stepDelta;
        if (progress >= 1) {
          if (transitionTimerRef.current) {
            clearInterval(transitionTimerRef.current);
            transitionTimerRef.current = null;
          }
          cutSwitcher(origin);
        } else {
          setSwitcherBus((prev) => ({ ...prev, tbarProgress: Math.min(1, progress) }));
        }
      }, stepMs);
    },
    [cutSwitcher]
  );

  const setSwitcherTransition = useCallback(
    (transitionType: 'Fade' | 'Cut' | 'Slide' | 'Stinger', durationMs?: number) => {
      setSwitcherBus((prev) => {
        const next: UnifiedSwitcherState = {
          ...prev,
          transitionType,
          transitionDurationMs: typeof durationMs === 'number' ? Math.max(0, Math.min(5000, durationMs)) : prev.transitionDurationMs,
          updatedAt: Date.now(),
        };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [persistAndBroadcastSwitcher]
  );

  const setSwitcherStudioMode = useCallback(
    (enabled: boolean) => {
      setSwitcherBus((prev) => {
        const next = { ...prev, isStudioMode: enabled, updatedAt: Date.now() };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [persistAndBroadcastSwitcher]
  );

  const toggleSwitcherStreaming = useCallback(
    (forced?: boolean) => {
      setSwitcherBus((prev) => {
        const nextVal = typeof forced === 'boolean' ? forced : !prev.isStreaming;
        const next = { ...prev, isStreaming: nextVal, updatedAt: Date.now() };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [persistAndBroadcastSwitcher]
  );

  const toggleSwitcherRecording = useCallback(
    (forced?: boolean) => {
      setSwitcherBus((prev) => {
        const nextVal = typeof forced === 'boolean' ? forced : !prev.isRecording;
        const next = { ...prev, isRecording: nextVal, updatedAt: Date.now() };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [persistAndBroadcastSwitcher]
  );

  const toggleSwitcherVirtualCam = useCallback(
    (forced?: boolean) => {
      setSwitcherBus((prev) => {
        const nextVal = typeof forced === 'boolean' ? forced : !prev.isVirtualCam;
        const next = { ...prev, isVirtualCam: nextVal, updatedAt: Date.now() };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [persistAndBroadcastSwitcher]
  );

  const updateSwitcherSceneSource = useCallback(
    (sceneId: string, sourceId: string, streamUrl: string, label: string, serverStreamUrl?: string) => {
      setSwitcherBus((prev) => {
        const updatedScenes = prev.scenes.map((sc) => {
          if (sc.id !== sceneId) return sc;
          return {
            ...sc,
            sources: sc.sources.map((src) =>
              src.id === sourceId ? { ...src, streamUrl, serverStreamUrl, name: label } : src
            ),
          };
        });
        const mappedSlotId = SCENE_TO_SLOT_MAP[sceneId];
        const nextSlots = mappedSlotId
          ? {
              ...prev.multiviewSlots,
              [mappedSlotId]: {
                id: mappedSlotId,
                label,
                streamUrl,
                serverStreamUrl,
              },
            }
          : prev.multiviewSlots;

        const next: UnifiedSwitcherState = {
          ...prev,
          scenes: updatedScenes,
          multiviewSlots: nextSlots,
          ...(prev.programSceneId === sceneId ? { programStreamUrl: streamUrl } : {}),
          updatedAt: Date.now(),
        };
        persistAndBroadcastSwitcher(next);
        return next;
      });

      if (switcherBusRef.current.programSceneId === sceneId) {
        const sc = switcherBusRef.current.scenes.find((s) => s.id === sceneId);
        syncSwitcherProgramToNetwork(streamUrl, sc?.name || label, 'obs', serverStreamUrl);
      }
    },
    [SCENE_TO_SLOT_MAP, persistAndBroadcastSwitcher, syncSwitcherProgramToNetwork]
  );

  const toggleSwitcherSourceEnabled = useCallback(
    (sceneId: string, sourceId: string) => {
      setSwitcherBus((prev) => {
        const updatedScenes = prev.scenes.map((sc) => {
          if (sc.id !== sceneId) return sc;
          return {
            ...sc,
            sources: sc.sources.map((src) => (src.id === sourceId ? { ...src, enabled: !src.enabled } : src)),
          };
        });
        const next = { ...prev, scenes: updatedScenes, updatedAt: Date.now() };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [persistAndBroadcastSwitcher]
  );

  const toggleSwitcherSourceLocked = useCallback(
    (sceneId: string, sourceId: string) => {
      setSwitcherBus((prev) => {
        const updatedScenes = prev.scenes.map((sc) => {
          if (sc.id !== sceneId) return sc;
          return {
            ...sc,
            sources: sc.sources.map((src) => (src.id === sourceId ? { ...src, locked: !src.locked } : src)),
          };
        });
        const next = { ...prev, scenes: updatedScenes, updatedAt: Date.now() };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [persistAndBroadcastSwitcher]
  );

  const addSwitcherScene = useCallback(() => {
    setSwitcherBus((prev) => {
      const idx = prev.scenes.length + 1;
      const newScene: UnifiedSwitcherScene = {
        id: `scene-${Date.now()}`,
        name: `Studio Scene ${idx}`,
        transitionDurationMs: prev.transitionDurationMs || 300,
        sources: [
          {
            id: `src-${Date.now()}-1`,
            name: 'Master Feed',
            type: 'vod_clip',
            enabled: true,
            locked: false,
            streamUrl: '/master_broadcast_feed.mp4',
            zIndex: 1,
            cropOrPip: 'fullscreen',
          },
        ],
      };
      const next = {
        ...prev,
        scenes: [...prev.scenes, newScene],
        previewSceneId: newScene.id,
        updatedAt: Date.now(),
      };
      persistAndBroadcastSwitcher(next);
      return next;
    });
  }, [persistAndBroadcastSwitcher]);

  const removeSwitcherScene = useCallback(
    (sceneId?: string) => {
      setSwitcherBus((prev) => {
        if (prev.scenes.length <= 1) return prev;
        const targetId = sceneId || prev.previewSceneId;
        const filtered = prev.scenes.filter((s) => s.id !== targetId);
        const fallback = filtered[0]?.id || 'scene-1';
        const next = {
          ...prev,
          scenes: filtered,
          previewSceneId: prev.previewSceneId === targetId ? fallback : prev.previewSceneId,
          programSceneId: prev.programSceneId === targetId ? fallback : prev.programSceneId,
          updatedAt: Date.now(),
        };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [persistAndBroadcastSwitcher]
  );

  const moveSwitcherScene = useCallback(
    (sceneId: string, direction: 'up' | 'down') => {
      setSwitcherBus((prev) => {
        const idx = prev.scenes.findIndex((s) => s.id === sceneId);
        if (idx === -1) return prev;
        const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (targetIdx < 0 || targetIdx >= prev.scenes.length) return prev;
        const copy = [...prev.scenes];
        const tmp = copy[idx];
        copy[idx] = copy[targetIdx];
        copy[targetIdx] = tmp;
        const next = { ...prev, scenes: copy, updatedAt: Date.now() };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [persistAndBroadcastSwitcher]
  );

  const stagePreviewSlot = useCallback(
    (slotId: string, origin: SwitcherOrigin = 'multiview') => {
      if (slotId === 'src-pgm' || slotId === 'src-pvw') return;
      setSwitcherBus((prev) => {
        const mappedSceneId = SLOT_TO_SCENE_MAP[slotId] || prev.previewSceneId;
        const next: UnifiedSwitcherState = {
          ...prev,
          multiviewPreviewSlotId: slotId,
          previewSceneId: mappedSceneId,
          lastOrigin: origin,
          updatedAt: Date.now(),
        };
        persistAndBroadcastSwitcher(next);
        return next;
      });
    },
    [SLOT_TO_SCENE_MAP, persistAndBroadcastSwitcher]
  );

  const takeProgramSlot = useCallback(
    (slotId: string, origin: SwitcherOrigin = 'multiview') => {
      if (slotId === 'src-pgm') return;
      const effectiveSlot = slotId === 'src-pvw' ? switcherBusRef.current.multiviewPreviewSlotId : slotId;
      const current = switcherBusRef.current;
      const slot = current.multiviewSlots[effectiveSlot];
      const targetUrl =
        effectiveSlot === 'src-screen' && isScreenSharing
          ? 'live-pipe'
          : slot?.streamUrl || '/master_broadcast_feed.mp4';
      const targetLabel = slot?.label || 'MultiView Direct Cut';
      const mappedSceneId = SLOT_TO_SCENE_MAP[effectiveSlot] || current.programSceneId;

      const next: UnifiedSwitcherState = {
        ...current,
        multiviewProgramSlotId: effectiveSlot,
        programSceneId: mappedSceneId,
        programStreamUrl: targetUrl,
        programSceneName: targetLabel,
        lastOrigin: origin,
        updatedAt: Date.now(),
      };
      setSwitcherBus(next);
      persistAndBroadcastSwitcher(next);
      syncSwitcherProgramToNetwork(targetUrl, targetLabel, origin, slot?.serverStreamUrl);
    },
    [SLOT_TO_SCENE_MAP, isScreenSharing, persistAndBroadcastSwitcher, syncSwitcherProgramToNetwork]
  );

  const assignMultiviewSlot = useCallback(
    (slotId: string, streamUrl: string, label: string, serverStreamUrl?: string, channelId?: string) => {
      setSwitcherBus((prev) => {
        const nextSlots = {
          ...prev.multiviewSlots,
          [slotId]: { id: slotId, label, streamUrl, serverStreamUrl, channelId },
        };
        const mappedSceneId = SLOT_TO_SCENE_MAP[slotId];
        const nextScenes = mappedSceneId
          ? prev.scenes.map((sc) => {
              if (sc.id !== mappedSceneId) return sc;
              const firstSrc = sc.sources[0];
              if (!firstSrc) return sc;
              return {
                ...sc,
                sources: sc.sources.map((s, idx) =>
                  idx === 0 ? { ...s, streamUrl, serverStreamUrl, name: label } : s
                ),
              };
            })
          : prev.scenes;
        const next: UnifiedSwitcherState = {
          ...prev,
          multiviewSlots: nextSlots,
          scenes: nextScenes,
          ...(prev.multiviewProgramSlotId === slotId ? { programStreamUrl: streamUrl, programSceneName: label } : {}),
          updatedAt: Date.now(),
        };
        persistAndBroadcastSwitcher(next);
        return next;
      });

      if (switcherBusRef.current.multiviewProgramSlotId === slotId) {
        syncSwitcherProgramToNetwork(streamUrl, label, 'multiview', serverStreamUrl);
      }
    },
    [SLOT_TO_SCENE_MAP, persistAndBroadcastSwitcher, syncSwitcherProgramToNetwork]
  );

  // Tune or route any verified Free Digital TV / Sports channel across TV, Switcher, MultiView, & YouTube
  const tuneFreeChannel = useCallback(
    (ch: FreeDigitalChannel, mode: 'watch' | 'pgm' | 'pvw' | 'add_channel'): string | void => {
      const playableUrl = getPlayableFreeChannelUrl(ch);
      const rawServerUrl = ch.streamUrl;

      if (mode === 'add_channel') {
        const existing = channels.find(
          (c) => c.channelNumber === ch.channelNumber || c.channelName.toLowerCase() === ch.name.toLowerCase()
        );
        if (existing) {
          assignVideoToChannel(
            existing.channelId,
            {
              title: `${ch.name} · ${ch.sportType || ch.category}`,
              streamUrl: playableUrl,
              serverStreamUrl: rawServerUrl,
              category: ch.category,
              contentType: ch.category === 'Sports' ? 'sports' : 'podcast',
              durationMinutes: 240,
            },
            true
          );
          return existing.channelId;
        }
        return createCustomChannel(
          ch.name,
          ch.channelNumber,
          {
            title: `${ch.name} · ${ch.sportType || ch.category}`,
            streamUrl: playableUrl,
            serverStreamUrl: rawServerUrl,
            category: ch.category,
            contentType: ch.category === 'Sports' ? 'sports' : 'podcast',
            durationMinutes: 240,
            description: ch.description,
          },
          true
        );
      }

      if (mode === 'pvw') {
        const pvwSlotId = switcherBusRef.current.multiviewPreviewSlotId || 'src-srt';
        assignMultiviewSlot(pvwSlotId, playableUrl, `${ch.name} (${ch.shortCode})`, rawServerUrl);
        stagePreviewSlot(pvwSlotId, 'free_tv');
        return;
      }

      if (mode === 'pgm') {
        assignMultiviewSlot('src-srt', playableUrl, `${ch.name} (${ch.shortCode})`, rawServerUrl);
        setSwitcherBus((prev) => {
          const next: UnifiedSwitcherState = {
            ...prev,
            multiviewProgramSlotId: 'src-srt',
            programSceneId: 'scene-3',
            programStreamUrl: playableUrl,
            programSceneName: `${ch.name} Live`,
            lastOrigin: 'free_tv',
            updatedAt: Date.now(),
          };
          persistAndBroadcastSwitcher(next);
          return next;
        });
        syncSwitcherProgramToNetwork(playableUrl, ch.name, 'free_tv', rawServerUrl);
        return;
      }

      // 'watch': tune directly to the free channel in the merged lineup (without overwriting CH 101-104) & sync YouTube relay
      const mergedChannelMatch = channels.find(
        (c) => c.channelId === ch.id || c.channelNumber === ch.channelNumber
      );
      if (mergedChannelMatch) {
        setActiveChannelId(mergedChannelMatch.channelId);
        assignMultiviewSlot('src-srt', playableUrl, `${ch.name} (${ch.shortCode})`, rawServerUrl, mergedChannelMatch.channelId);
      } else {
        assignVideoToChannel(
          activeChannelIdRef.current,
          {
            title: `${ch.name} · ${ch.sportType || ch.category} Live`,
            streamUrl: playableUrl,
            serverStreamUrl: rawServerUrl,
            category: ch.category,
            contentType: ch.category === 'Sports' ? 'sports' : 'podcast',
            durationMinutes: 240,
            description: ch.description,
          },
          true
        );
        assignMultiviewSlot('src-srt', playableUrl, `${ch.name} (${ch.shortCode})`, rawServerUrl);
      }
      fetch('/api/stream/youtube/switch-channel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: ch.id,
          channelName: ch.name,
          sourceStreamUrl: rawServerUrl,
        }),
      }).catch(() => {});
      return mergedChannelMatch?.channelId;
    },
    [
      assignMultiviewSlot,
      assignVideoToChannel,
      channels,
      createCustomChannel,
      persistAndBroadcastSwitcher,
      setActiveChannelId,
      stagePreviewSlot,
      syncSwitcherProgramToNetwork,
    ]
  );

  // Wire refs so setActiveChannelId and SSE applyServerState stay tightly synchronized with Switcher Bus
  syncChannelSwitchToBusRef.current = (channelId: string) => {
    setSwitcherBus((prev) => {
      if (prev.activeChannelId === channelId) return prev;
      const next: UnifiedSwitcherState = {
        ...prev,
        activeChannelId: channelId,
        lastOrigin: 'channel_bar',
        updatedAt: Date.now(),
      };
      persistAndBroadcastSwitcher(next);
      return next;
    });
  };

  applyServerSwitcherRef.current = (remote: any) => {
    if (!remote || typeof remote !== 'object') return;
    const remoteTs = Number(remote.updatedAt) || 0;
    if (remoteTs <= switcherBusRef.current.updatedAt) return;
    setSwitcherBus((prev) => ({
      ...prev,
      programSceneId: remote.programSceneId || prev.programSceneId,
      previewSceneId: remote.previewSceneId || prev.previewSceneId,
      programSceneName: remote.programSceneName || prev.programSceneName,
      programStreamUrl: remote.programStreamUrl || prev.programStreamUrl,
      transitionType: remote.transitionType || prev.transitionType,
      transitionDurationMs:
        typeof remote.transitionDurationMs === 'number'
          ? remote.transitionDurationMs
          : prev.transitionDurationMs,
      isStudioMode: typeof remote.isStudioMode === 'boolean' ? remote.isStudioMode : prev.isStudioMode,
      isStreaming: typeof remote.isStreaming === 'boolean' ? remote.isStreaming : prev.isStreaming,
      multiviewProgramSlotId: remote.multiviewProgramSlotId || prev.multiviewProgramSlotId,
      multiviewPreviewSlotId: remote.multiviewPreviewSlotId || prev.multiviewPreviewSlotId,
      activeChannelId: remote.activeChannelId || prev.activeChannelId,
      lastOrigin: 'sse',
      updatedAt: remoteTs,
    }));
  };

  // Bi-directional WebSocket Switcher Bridge & Tally Synchronization
  useEffect(() => {
    const progScene =
      switcherBus.scenes.find((s) => s.id === switcherBus.programSceneId) || switcherBus.scenes[0];
    const pvwScene =
      switcherBus.scenes.find((s) => s.id === switcherBus.previewSceneId) ||
      switcherBus.scenes[1] ||
      switcherBus.scenes[0];
    switcherWebSocket.syncExternalState({
      scenes: switcherBus.scenes,
      currentProgramScene: progScene?.name,
      currentPreviewScene: pvwScene?.name,
      transitionName: switcherBus.transitionType,
      transitionDurationMs: switcherBus.transitionDurationMs,
      streaming: switcherBus.isStreaming,
      recording: switcherBus.isRecording,
      virtualCam: switcherBus.isVirtualCam,
    });
  }, [
    switcherBus.scenes,
    switcherBus.programSceneId,
    switcherBus.previewSceneId,
    switcherBus.transitionType,
    switcherBus.transitionDurationMs,
    switcherBus.isStreaming,
    switcherBus.isRecording,
    switcherBus.isVirtualCam,
  ]);

  useEffect(() => {
    switcherWebSocket.setSwitcherBridge({
      onSetProgramScene: (sceneName: string) => {
        const match = switcherBusRef.current.scenes.find(
          (s) => s.name.toLowerCase() === sceneName.toLowerCase()
        );
        if (match) {
          takeProgramScene(match.id, 'websocket', true);
        }
      },
      onSetPreviewScene: (sceneName: string) => {
        const match = switcherBusRef.current.scenes.find(
          (s) => s.name.toLowerCase() === sceneName.toLowerCase()
        );
        if (match) {
          stagePreviewScene(match.id, 'websocket');
        }
      },
      onCutTransition: () => {
        cutSwitcher('websocket');
      },
      onAutoTransition: (durMs?: number) => {
        autoTransitionSwitcher(durMs, 'websocket');
      },
      onToggleStreaming: (forced?: boolean) => {
        toggleSwitcherStreaming(forced);
      },
      onSetTransition: (name: string, durMs?: number) => {
        const valid =
          name === 'Cut' || name === 'Slide' || name === 'Stinger' ? name : 'Fade';
        setSwitcherTransition(valid, durMs);
      },
    });
    return () => {
      switcherWebSocket.setSwitcherBridge({});
    };
  }, [
    autoTransitionSwitcher,
    cutSwitcher,
    setSwitcherTransition,
    stagePreviewScene,
    takeProgramScene,
    toggleSwitcherStreaming,
  ]);

  // 12. Real-Time HLS Telemetry & Diagnostics (Hls.js Events API)
  const [hlsDiagnostics, setHlsDiagnostics] = useState<HlsDiagnosticMetrics>({
    isHlsActive: true,
    streamUrl: '',
    bufferLengthSeconds: 0,
    bufferHealth: 'optimal',
    currentBitrateKbps: 0,
    currentResolution: 'Auto ABR',
    currentLevelIndex: -1,
    totalLevels: 0,
    availableLevels: [],
    lastFragmentLatencyMs: 0,
    averageFragmentLatencyMs: 0,
    lastFragmentBandwidthMbps: 0,
    lastFragmentByteSize: 0,
    totalFragmentsLoaded: 0,
    recentFragments: [],
    droppedFrames: 0,
    bufferStallCount: 0,
    autoLevelCapping: -1,
    isLive: true,
    lastUpdated: Date.now(),
    isManualLevelLocked: false,
    manualLevelIndex: -1,
  });

  const [targetHlsManualLevel, setTargetHlsManualLevel] = useState<number>(-1);

  const reportHlsDiagnostics = useCallback((update: Partial<HlsDiagnosticMetrics>) => {
    setHlsDiagnostics((prev) => {
      let changed = false;
      for (const key of Object.keys(update) as Array<keyof HlsDiagnosticMetrics>) {
        if (update[key] !== prev[key]) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      return {
        ...prev,
        ...update,
        lastUpdated: Date.now(),
      };
    });
  }, []);

  const recordHlsFragment = useCallback((frag: HlsFragmentMetric) => {
    setHlsDiagnostics((prev) => {
      const updatedList = [frag, ...prev.recentFragments].slice(0, 30);
      const latencies = updatedList.map((f) => f.latencyMs).filter((l) => l > 0);
      const avgLatency =
        latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : frag.latencyMs;

      return {
        ...prev,
        lastFragmentLatencyMs: frag.latencyMs,
        averageFragmentLatencyMs: avgLatency,
        lastFragmentBandwidthMbps: frag.bandwidthMbps,
        lastFragmentByteSize: frag.byteSize,
        totalFragmentsLoaded: prev.totalFragmentsLoaded + 1,
        recentFragments: updatedList,
        lastUpdated: Date.now(),
      };
    });
  }, []);

  const setHlsManualLevel = useCallback((levelIndex: number) => {
    setTargetHlsManualLevel(levelIndex);
    setHlsDiagnostics((prev) => ({
      ...prev,
      isManualLevelLocked: levelIndex >= 0,
      manualLevelIndex: levelIndex,
    }));
  }, []);

  const clearHlsDiagnostics = useCallback(() => {
    setHlsDiagnostics((prev) => ({
      ...prev,
      recentFragments: [],
      totalFragmentsLoaded: 0,
      bufferStallCount: 0,
      droppedFrames: 0,
    }));
  }, []);

  // =========================================================================
  // 14. TV Channel Logo ("Bug"), On-Air Graphics Engine, Auto Ad Engine & TV Log
  // =========================================================================
  const CHANNEL_LOGO_STORAGE_KEY = 'bookkaaro_channel_logo_v4';
  const LEGACY_CHANNEL_LOGO_STORAGE_KEY = 'bookkaaro_channel_logo_v3';
  const AD_ENGINE_STORAGE_KEY = 'apex_ad_engine_config_v1';
  const AD_CAMPAIGNS_STORAGE_KEY = 'bookkaaro_ad_campaigns_v1';
  const TV_LOG_STORAGE_KEY = 'apex_tv_channel_log_v1';

  const formatSmpteTimecode = useCallback((ts: number = Date.now()) => {
    const d = new Date(ts);
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    const s = String(d.getSeconds()).padStart(2, '0');
    const f = String(Math.floor(d.getMilliseconds() / 33.33)).padStart(2, '0');
    return `${h}:${m}:${s}:${f}`;
  }, []);

  const DEFAULT_CHANNEL_LOGO: ChannelLogoConfig = useMemo(
    () => ({
      enabled: true,
      logoText: 'BOOKKAARO TV',
      subLabel: '',
      logoImageUrl: '',
      position: 'top-left',
      size: 'compact',
      opacity: 0.88,
      style: 'minimal_mono',
      showLiveBadge: false,
      showClock: false,
      showRatingBadge: false,
      ratingText: 'TV-PG',
    }),
    []
  );

  const [channelLogo, setChannelLogo] = useState<ChannelLogoConfig>(() => {
    const cleanDefault: ChannelLogoConfig = {
      enabled: true,
      logoText: 'BOOKKAARO TV',
      subLabel: '',
      logoImageUrl: '',
      position: 'top-left',
      size: 'compact',
      opacity: 0.88,
      style: 'minimal_mono',
      showLiveBadge: false,
      showClock: false,
      showRatingBadge: false,
      ratingText: 'TV-PG',
    };
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(CHANNEL_LOGO_STORAGE_KEY);
        if (raw) {
          return {
            ...cleanDefault,
            ...JSON.parse(raw),
            showLiveBadge: false,
            showClock: false,
          };
        }
        const legacyRaw = localStorage.getItem(LEGACY_CHANNEL_LOGO_STORAGE_KEY);
        if (legacyRaw) {
          const parsedLegacy = JSON.parse(legacyRaw);
          const migrated: ChannelLogoConfig = {
            ...cleanDefault,
            enabled: parsedLegacy?.enabled !== false,
            logoText: parsedLegacy?.logoText || cleanDefault.logoText,
            logoImageUrl: parsedLegacy?.logoImageUrl || '',
            position: parsedLegacy?.position || 'top-left',
            subLabel: '',
            size: 'compact',
            style: 'minimal_mono',
            showLiveBadge: false,
            showClock: false,
          };
          localStorage.setItem(CHANNEL_LOGO_STORAGE_KEY, JSON.stringify(migrated));
          return migrated;
        }
      } catch {}
    }
    return cleanDefault;
  });

  const DEFAULT_ON_AIR_PRESETS: OnAirGraphicPreset[] = [
    {
      id: 'preset-sponsor-spotlight',
      name: 'Network Sponsor Lower-Third',
      mode: 'lower_third',
      badgeLabel: 'BROUGHT TO YOU BY',
      title: 'Book Kaaro TV Network Live',
      subtitle: 'Learn • Entertain • Enjoy across BIZ KAARO, ENT KAARO, SPORTS KAARO & MOVIES KAARO',
      advertiser: 'Book Kaaro TV Network',
      promoCode: 'BOOKKAARO',
      ctaText: 'Learn More',
      ctaUrl: 'https://cloud.google.com/ai',
      accentColor: 'amber',
      durationSeconds: 20,
    },
    {
      id: 'preset-breaking-news',
      name: 'Breaking News Slate',
      mode: 'breaking_slate',
      badgeLabel: 'BREAKING NEWS',
      title: 'Live Network Special Report',
      subtitle: 'Stay tuned to Book Kaaro TV Network for continuous live updates and coverage.',
      advertiser: 'Book Kaaro News Desk',
      accentColor: 'red',
      durationSeconds: 15,
    },
    {
      id: 'preset-up-next',
      name: 'Coming Up Next Banner',
      mode: 'top_banner',
      badgeLabel: 'COMING UP NEXT',
      title: 'BIZ KAARO Founders & Capital Roundtable',
      subtitle: 'Followed by SPORTS KAARO Championship Highlights in HD',
      advertiser: 'Channel Continuity',
      accentColor: 'blue',
      durationSeconds: 15,
    },
    {
      id: 'preset-lbar-promo',
      name: 'Squeeze-Back L-Bar Ad',
      mode: 'l_bar',
      badgeLabel: 'OFFICIAL PARTNER',
      title: 'Chronos Geneve Championship Edition',
      subtitle: 'Precision Broadcast Timekeeping. Save 20% with code CHRONOS26.',
      advertiser: 'Chronos Engineering',
      promoCode: 'CHRONOS26',
      ctaText: 'Visit Store',
      ctaUrl: 'https://cloud.google.com/ai',
      accentColor: 'amber',
      durationSeconds: 20,
    },
    {
      id: 'preset-subscribe-corner',
      name: 'Corner Subscribe / QR Promo',
      mode: 'corner_promo',
      badgeLabel: 'CHANNEL PROMO',
      title: 'Watch Anywhere · Book Kaaro TV Network',
      subtitle: 'Tune in 24/7 to BIZ KAARO, ENT KAARO, SPORTS KAARO & MOVIES KAARO',
      advertiser: 'Book Kaaro TV Network',
      promoCode: 'CH101',
      accentColor: 'emerald',
      durationSeconds: 15,
    },
  ];

  const [onAirPresets, setOnAirPresets] = useState<OnAirGraphicPreset[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(ON_AIR_PRESETS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch {}
    }
    return DEFAULT_ON_AIR_PRESETS;
  });
  onAirPresetsRef.current = onAirPresets;

  const [onAirGraphic, setOnAirGraphic] = useState<OnAirGraphicOverlay | null>(null);
  const onAirGraphicRef = useRef<OnAirGraphicOverlay | null>(null);
  onAirGraphicRef.current = onAirGraphic;

  const [adEngineConfig, setAdEngineConfig] = useState<AdEngineConfig>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(AD_ENGINE_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          return {
            enabled: false,
            intervalMinutes: 2,
            rotationMode: 'sequential',
            defaultDisplayMode: 'full_ad_break',
            defaultDurationSeconds: 15,
            showPreBreakCountdown: true,
            currentSpotIndex: 0,
            totalSpotsAired: 0,
            targetChannelIds: ['ALL'],
            ...parsed,
            nextBreakAt: parsed.enabled ? Date.now() + (parsed.intervalMinutes || 2) * 60_000 : null,
          };
        }
      } catch {}
    }
    return {
      enabled: false,
      intervalMinutes: 2,
      nextBreakAt: null,
      rotationMode: 'sequential',
      defaultDisplayMode: 'full_ad_break',
      defaultDurationSeconds: 15,
      showPreBreakCountdown: true,
      currentSpotIndex: 0,
      totalSpotsAired: 0,
      targetChannelIds: ['ALL'],
    };
  });

  const [adEngineCountdownSeconds, setAdEngineCountdownSeconds] = useState<number | null>(null);

  const [adCampaigns, setAdCampaigns] = useState<AdCampaign[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(AD_CAMPAIGNS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch {}
    }
    return [];
  });

  const adCampaignsRef = useRef<AdCampaign[]>(adCampaigns);
  adCampaignsRef.current = adCampaigns;
  const lastCampaignTriggerLockRef = useRef<Record<string, number>>({});

  // Sync Scheduled Ad Campaigns from Firestore
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'ad_campaigns'),
      (snapshot) => {
        const cloudCampaigns: AdCampaign[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          if (d && d.id && d.name && Number.isFinite(Number(d.startTime)) && Number.isFinite(Number(d.endTime))) {
            cloudCampaigns.push({
              id: String(d.id),
              name: String(d.name),
              adCreativeId: String(d.adCreativeId || ''),
              adTitle: String(d.adTitle || d.name),
              advertiser: String(d.advertiser || 'Sponsor'),
              adCreativeUrl: String(d.adCreativeUrl || DEFAULT_AD_VIDEO_URL),
              thumbnailUrl: d.thumbnailUrl ? String(d.thumbnailUrl) : undefined,
              callToActionUrl: d.callToActionUrl ? String(d.callToActionUrl) : undefined,
              callToActionText: d.callToActionText ? String(d.callToActionText) : undefined,
              startTime: Number(d.startTime),
              endTime: Number(d.endTime),
              targetChannelIds: Array.isArray(d.targetChannelIds) ? d.targetChannelIds.map(String) : ['ALL'],
              displayMode: (d.displayMode || 'full_ad_break') as AdCampaign['displayMode'],
              durationSeconds: Number(d.durationSeconds) || 15,
              repeatIntervalMinutes: Number(d.repeatIntervalMinutes) || 0,
              priority: Number(d.priority) || 5,
              enabled: Boolean(d.enabled),
              lastTriggeredAt: typeof d.lastTriggeredAt === 'number' ? d.lastTriggeredAt : null,
              impressionsServed: Number(d.impressionsServed) || 0,
              ownerUid: d.ownerUid ? String(d.ownerUid) : undefined,
              createdAt: Number(d.createdAt) || Date.now(),
              updatedAt: Number(d.updatedAt) || Date.now(),
            });
          }
        });

        if (cloudCampaigns.length > 0) {
          setAdCampaigns((prev) => {
            const map = new Map<string, AdCampaign>();
            for (const c of prev) map.set(c.id, c);
            for (const c of cloudCampaigns) {
              const local = map.get(c.id);
              if (!local || c.updatedAt >= local.updatedAt) {
                map.set(c.id, c);
              }
            }
            const merged = Array.from(map.values()).sort((a, b) => a.startTime - b.startTime);
            try {
              localStorage.setItem(AD_CAMPAIGNS_STORAGE_KEY, JSON.stringify(merged));
            } catch {}
            return merged;
          });
        }
      },
      (err) => {
        console.warn('Notice syncing ad_campaigns from Firestore:', err);
      }
    );
    return () => unsub();
  }, []);

  const [tvChannelLogs, setTvChannelLogs] = useState<TvChannelLogEntry[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(TV_LOG_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed.slice(0, 250);
        }
      } catch {}
    }
    return [];
  });

  const addTvChannelLog = useCallback(
    (
      entry: Omit<TvChannelLogEntry, 'id' | 'timestamp' | 'timecode' | 'channelId' | 'channelNumber' | 'callSign'> &
        Partial<Pick<TvChannelLogEntry, 'channelId' | 'channelNumber' | 'callSign'>>
    ) => {
      const now = Date.now();
      const newEntry: TvChannelLogEntry = {
        id: `tvlog-${now}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now,
        timecode: formatSmpteTimecode(now),
        channelId: entry.channelId || activeChannel.channelId,
        channelNumber: entry.channelNumber ?? activeChannel.channelNumber,
        callSign: entry.callSign || activeChannel.callSign,
        eventType: entry.eventType,
        houseId: entry.houseId,
        title: entry.title,
        advertiserOrSource: entry.advertiserOrSource,
        durationSeconds: entry.durationSeconds,
        triggerSource: entry.triggerSource,
        status: entry.status,
        notes: entry.notes,
        replayPayload: entry.replayPayload,
      };

      setTvChannelLogs((prev) => {
        // Transition previous ON AIR log of same broad slot category to AIRED
        const updatedPrev = prev.map((item) => {
          if (item.status !== 'ON AIR') return item;
          const sameLane =
            (entry.eventType === 'PROGRAM' && item.eventType === 'PROGRAM') ||
            (entry.eventType !== 'PROGRAM' && item.eventType !== 'PROGRAM' && item.eventType !== 'CHANNEL_LOGO');
          if (!sameLane) return item;
          const elapsed = Math.max(1, Math.round((now - item.timestamp) / 1000));
          return {
            ...item,
            status: 'AIRED' as const,
            durationSeconds: item.durationSeconds > 0 ? item.durationSeconds : elapsed,
          };
        });
        const next = [newEntry, ...updatedPrev].slice(0, 250);
        try {
          localStorage.setItem(TV_LOG_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [activeChannel.channelId, activeChannel.channelNumber, activeChannel.callSign, formatSmpteTimecode]
  );

  useEffect(() => {
    addTvChannelLogRef.current = addTvChannelLog;
  }, [addTvChannelLog]);

  const clearTvChannelLogs = useCallback(() => {
    setTvChannelLogs([]);
    try {
      localStorage.removeItem(TV_LOG_STORAGE_KEY);
    } catch {}
  }, []);

  const updateChannelLogo = useCallback(
    (patch: Partial<ChannelLogoConfig>) => {
      setChannelLogo((prev) => {
        const next = { ...prev, ...patch };
        try {
          localStorage.setItem(CHANNEL_LOGO_STORAGE_KEY, JSON.stringify(next));
          const p = new URLSearchParams(window.location.search);
          const isPublic = p.get('view') === 'public_tv' || p.get('mode') === 'public' || window.location.pathname.startsWith('/watch') || window.location.pathname.startsWith('/tv');
          if (!isPublic) {
            fetch('/api/channels/state', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'broadcast_overlay', clientId: tabClientIdRef.current, channelLogo: next }),
            }).catch(() => {});
          }
        } catch {}
        return next;
      });
      addTvChannelLog({
        eventType: 'CHANNEL_LOGO',
        houseId: `BUG-${activeChannel.channelNumber}`,
        title:
          patch.enabled === false
            ? 'Channel Logo Bug Hidden'
            : `Channel Logo Updated (${patch.logoText || channelLogo.logoText})`,
        advertiserOrSource: 'Station Branding',
        durationSeconds: 0,
        triggerSource: 'MANUAL TAKE',
        status: 'AIRED',
        notes: patch.position ? `Corner: ${patch.position}` : undefined,
      });
    },
    [activeChannel.channelNumber, addTvChannelLog, channelLogo.logoText]
  );

  const resetChannelLogo = useCallback(() => {
    setChannelLogo(DEFAULT_CHANNEL_LOGO);
    try {
      localStorage.setItem(CHANNEL_LOGO_STORAGE_KEY, JSON.stringify(DEFAULT_CHANNEL_LOGO));
      const p = new URLSearchParams(window.location.search);
      const isPublic = p.get('view') === 'public_tv' || p.get('mode') === 'public' || window.location.pathname.startsWith('/watch') || window.location.pathname.startsWith('/tv');
      if (!isPublic) {
        fetch('/api/channels/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'broadcast_overlay', clientId: tabClientIdRef.current, channelLogo: DEFAULT_CHANNEL_LOGO }),
        }).catch(() => {});
      }
    } catch {}
    addTvChannelLog({
      eventType: 'CHANNEL_LOGO',
      houseId: `BUG-${activeChannel.channelNumber}`,
      title: 'Channel Logo Reset to Network Default',
      advertiserOrSource: 'Station Branding',
      durationSeconds: 0,
      triggerSource: 'MANUAL TAKE',
      status: 'AIRED',
    });
  }, [DEFAULT_CHANNEL_LOGO, activeChannel.channelNumber, addTvChannelLog]);

  const triggerOnAirGraphic = useCallback(
    (
      graphic: Partial<OnAirGraphicOverlay> & { title: string },
      triggeredBy: 'manual' | 'auto_engine' | 'scheduled' = 'manual'
    ) => {
      const hold = Boolean(graphic.holdIndefinitely || graphic.durationSeconds === 0);
      const dur = hold ? 0 : graphic.durationSeconds || 15;
      const mode = graphic.mode || 'lower_third';
      const now = Date.now();

      const overlay: OnAirGraphicOverlay = {
        id: graphic.id || `gfx-${now}`,
        isActive: true,
        mode,
        badgeLabel: graphic.badgeLabel || (mode === 'breaking_slate' ? 'BREAKING' : 'ON AIR PROMO'),
        title: graphic.title,
        subtitle: graphic.subtitle || '',
        advertiser: graphic.advertiser || 'Book Kaaro TV Desk',
        promoCode: graphic.promoCode,
        ctaText: graphic.ctaText,
        ctaUrl: graphic.ctaUrl,
        mediaUrl: graphic.mediaUrl,
        mediaType: graphic.mediaType || (graphic.mediaUrl ? 'image' : 'none'),
        accentColor: graphic.accentColor || (mode === 'breaking_slate' ? 'red' : 'amber'),
        durationSeconds: dur,
        timeRemainingSeconds: dur,
        holdIndefinitely: hold,
        triggeredBy: triggeredBy === 'scheduled' ? 'auto_engine' : triggeredBy,
        startedAt: now,
        targetChannelIds:
          Array.isArray(graphic.targetChannelIds) && graphic.targetChannelIds.length > 0
            ? graphic.targetChannelIds
            : ['ALL'],
      };

      setOnAirGraphic(overlay);

      try {
        if (!isPublicViewerTab()) {
          fetch('/api/channels/state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'broadcast_overlay', clientId: tabClientIdRef.current, onAirGraphic: overlay }),
          }).catch(() => {});
        }
      } catch {}

      // Sync nonLinearAd when mode is l_bar so TVPlayer smooth 80% video squeeze activates automatically
      if (mode === 'l_bar') {
        setNonLinearAd({
          isActive: false,
          type: 'l_bar',
          advertiser: overlay.advertiser || 'Book Kaaro Sponsor',
          title: overlay.title,
          tagline: overlay.subtitle || '',
          promoCode: overlay.promoCode,
          callToActionText: overlay.ctaText,
          callToActionUrl: overlay.ctaUrl,
          customLBarGraphicUrl: overlay.mediaUrl,
          durationSeconds: dur || 15,
          timeRemainingSeconds: dur || 15,
        });
      }

      const logType: TvChannelLogEventType =
        mode === 'l_bar'
          ? 'L_BAR'
          : mode === 'corner_promo'
          ? 'CORNER_AD'
          : mode === 'lower_third'
          ? 'LOWER_THIRD'
          : mode === 'breaking_slate'
          ? 'BREAKING'
          : 'CUSTOM_GRAPHIC';

      addTvChannelLog({
        eventType: logType,
        houseId: `GFX-${String(Math.floor(100 + Math.random() * 899))}`,
        title: overlay.title,
        advertiserOrSource: overlay.advertiser || overlay.badgeLabel,
        durationSeconds: dur,
        triggerSource:
          triggeredBy === 'scheduled'
            ? 'SCHEDULED'
            : triggeredBy === 'auto_engine'
            ? 'AUTO ENGINE'
            : 'MANUAL TAKE',
        status: 'ON AIR',
        notes: hold ? 'HOLD ON SCREEN' : `${mode.toUpperCase()} · ${dur}s`,
        replayPayload: {
          kind: 'on_air_graphic',
          durationSeconds: dur,
          graphic: overlay,
        },
      });

      BroadcastLogger.logState('ON_AIR_GRAPHIC_TAKE', `On-Air Graphic taken live (${mode}): ${overlay.title}`, {
        mode,
        durationSeconds: dur,
        holdIndefinitely: hold,
        triggeredBy,
      });
    },
    [addTvChannelLog, isPublicViewerTab]
  );

  const takeGraphicOffAir = useCallback(() => {
    setOnAirGraphic((prev) => {
      if (!prev || !prev.isActive) return null;
      const elapsed = Math.max(1, Math.round((Date.now() - prev.startedAt) / 1000));
      setTvChannelLogs((logs) => {
        const updated = logs.map((l) =>
          l.status === 'ON AIR' && l.eventType !== 'PROGRAM'
            ? { ...l, status: 'AIRED' as const, durationSeconds: l.durationSeconds || elapsed }
            : l
        );
        try {
          localStorage.setItem(TV_LOG_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });
      return null;
    });
    setNonLinearAd((prev) => (prev.isActive ? { ...prev, isActive: false, timeRemainingSeconds: 0 } : prev));
    try {
      if (!isPublicViewerTab()) {
        fetch('/api/channels/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'broadcast_overlay', clientId: tabClientIdRef.current, onAirGraphic: null }),
        }).catch(() => {});
      }
    } catch {}
  }, [isPublicViewerTab]);

  triggerOnAirGraphicRef.current = triggerOnAirGraphic;
  takeGraphicOffAirRef.current = takeGraphicOffAir;

  // Sync full-screen commercial break state (activeAdBreak) from Admin Studio to public TV viewer links
  useEffect(() => {
    if (typeof window === 'undefined' || isPublicViewerTab()) return;

    const currentId = playout.activeAdBreak?.id || null;
    if (currentId !== lastSyncedAdBreakIdRef.current) {
      lastSyncedAdBreakIdRef.current = currentId;
      fetch('/api/channels/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'broadcast_overlay',
          clientId: tabClientIdRef.current,
          activeAdBreak: playout.activeAdBreak
            ? {
                ...playout.activeAdBreak,
                startedAt: playout.activeAdBreak.startedAt || Date.now(),
              }
            : null,
        }),
      }).catch(() => {});
    }
  }, [isPublicViewerTab, playout.activeAdBreak]);

  // Countdown tick for timed OnAirGraphicOverlay
  useEffect(() => {
    if (!onAirGraphic?.isActive || onAirGraphic.holdIndefinitely) return;
    const timer = setInterval(() => {
      setOnAirGraphic((prev) => {
        if (!prev || !prev.isActive || prev.holdIndefinitely) return prev;
        if (prev.timeRemainingSeconds <= 1) {
          setTvChannelLogs((logs) => {
            const updated = logs.map((l) =>
              l.status === 'ON AIR' && l.eventType !== 'PROGRAM' ? { ...l, status: 'AIRED' as const } : l
            );
            try {
              localStorage.setItem(TV_LOG_STORAGE_KEY, JSON.stringify(updated));
            } catch {}
            return updated;
          });
          try {
            if (!isPublicViewerTab()) {
              fetch('/api/channels/state', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'broadcast_overlay',
                  clientId: tabClientIdRef.current,
                  onAirGraphic: null,
                }),
              }).catch(() => {});
            }
          } catch {}
          return null;
        }
        return { ...prev, timeRemainingSeconds: prev.timeRemainingSeconds - 1 };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [onAirGraphic?.isActive, onAirGraphic?.holdIndefinitely]);

  // Keep SCTE-35 cues and TV Channel Logs in sync whenever an ad break completes or is skipped early
  const prevActiveAdBreakIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prevId = prevActiveAdBreakIdRef.current;
    const currentId = playout.activeAdBreak?.id || null;
    prevActiveAdBreakIdRef.current = currentId;

    if (prevId && !currentId) {
      if (scte35TimeoutRef.current) {
        clearTimeout(scte35TimeoutRef.current);
        scte35TimeoutRef.current = null;
      }
      setActiveScte35Marker(null);
      setScte35Markers((prev) =>
        prev.map((m) => (m.status === 'active' ? { ...m, status: 'completed' } : m))
      );
      setTvChannelLogs((logs) => {
        const updated = logs.map((l) =>
          l.status === 'ON AIR' && l.eventType === 'AD_BREAK' ? { ...l, status: 'AIRED' as const } : l
        );
        try {
          localStorage.setItem(TV_LOG_STORAGE_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });
    }
  }, [playout.activeAdBreak]);

  const syncPresetsToServer = useCallback(
    (presets: OnAirGraphicPreset[]) => {
      try {
        if (!isPublicViewerTab()) {
          fetch('/api/channels/state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'sync_presets',
              clientId: tabClientIdRef.current,
              onAirPresets: presets,
            }),
          }).catch(() => {});
        }
      } catch {}
    },
    [isPublicViewerTab]
  );

  const addOnAirPreset = useCallback(
    (preset: Omit<OnAirGraphicPreset, 'id'>) => {
      const newPreset: OnAirGraphicPreset = {
        ...preset,
        id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      };
      setOnAirPresets((prev) => {
        const next = [newPreset, ...prev];
        try {
          localStorage.setItem(ON_AIR_PRESETS_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        syncPresetsToServer(next);
        return next;
      });
    },
    [syncPresetsToServer]
  );

  const updateOnAirPreset = useCallback(
    (id: string, patch: Partial<Omit<OnAirGraphicPreset, 'id'>>) => {
      setOnAirPresets((prev) => {
        const next = prev.map((p) => (p.id === id ? { ...p, ...patch, id: p.id } : p));
        try {
          localStorage.setItem(ON_AIR_PRESETS_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        syncPresetsToServer(next);
        return next;
      });
    },
    [syncPresetsToServer]
  );

  const deleteOnAirPreset = useCallback(
    (id: string) => {
      setOnAirPresets((prev) => {
        const next = prev.filter((p) => p.id !== id);
        try {
          localStorage.setItem(ON_AIR_PRESETS_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        syncPresetsToServer(next);
        return next;
      });
    },
    [syncPresetsToServer]
  );

  const updateAdEngineConfig = useCallback((patch: Partial<AdEngineConfig>) => {
    setAdEngineConfig((prev) => {
      const nextEnabled = patch.enabled !== undefined ? patch.enabled : prev.enabled;
      const nextInterval = patch.intervalMinutes !== undefined ? patch.intervalMinutes : prev.intervalMinutes;
      let nextBreakAt = prev.nextBreakAt;
      if (patch.enabled === true && !prev.enabled) {
        nextBreakAt = Date.now() + nextInterval * 60_000;
      } else if (patch.enabled === false) {
        nextBreakAt = null;
      } else if (patch.intervalMinutes !== undefined && nextEnabled) {
        nextBreakAt = Date.now() + nextInterval * 60_000;
      }
      if (patch.nextBreakAt !== undefined) {
        nextBreakAt = patch.nextBreakAt;
      }
      const next: AdEngineConfig = {
        ...prev,
        ...patch,
        enabled: nextEnabled,
        intervalMinutes: nextInterval,
        nextBreakAt,
      };
      try {
        localStorage.setItem(AD_ENGINE_STORAGE_KEY, JSON.stringify(next));
        if (!isPublicViewerTab()) {
          fetch('/api/channels/state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'sync_ad_engine',
              clientId: tabClientIdRef.current,
              adEngineConfig: {
                enabled: next.enabled,
                intervalSeconds: Math.round(next.intervalMinutes * 60),
                durationSeconds: next.defaultDurationSeconds,
                displayMode: next.defaultDisplayMode,
                targetChannelIds: next.targetChannelIds,
              },
            }),
          }).catch(() => {});
        }
      } catch {}
      return next;
    });
  }, [isPublicViewerTab]);

  applyOwnSlotBrandingAndAdsRef.current = (slotId: string, branding?: OwnChannelBrandingOptions) => {
    if (!branding) return;
    const chPatch: Partial<Pick<EPGSchedule, 'channelName' | 'callSign' | 'logoUrl' | 'category'>> = {};
    if (branding.customChannelName?.trim()) chPatch.channelName = branding.customChannelName.trim().slice(0, 80);
    if (branding.customCallSign?.trim()) chPatch.callSign = branding.customCallSign.trim().slice(0, 20);
    if (branding.customLogoUrl?.trim()) chPatch.logoUrl = branding.customLogoUrl.trim();
    if (branding.customCategory?.trim()) chPatch.category = branding.customCategory.trim().slice(0, 60);

    if (Object.keys(chPatch).length > 0) {
      setChannelOverrides((prev) => {
        const next: ChannelOverrideMap = {
          ...prev,
          [slotId]: {
            ...(prev[slotId] || {}),
            ...chPatch,
          },
        };
        try {
          localStorage.setItem(CHANNEL_OVERRIDES_KEY, JSON.stringify(next));
          if (!isPublicViewerTab()) {
            fetch('/api/channels/state', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'save_branding',
                clientId: tabClientIdRef.current,
                channelOverrides: next,
              }),
            }).catch(() => {});
          }
        } catch {}
        return next;
      });
      setChannels((prev) =>
        prev.map((ch) =>
          ch.channelId === slotId
            ? {
                ...ch,
                ...(chPatch.channelName ? { channelName: chPatch.channelName } : {}),
                ...(chPatch.callSign ? { callSign: chPatch.callSign } : {}),
                ...(chPatch.logoUrl ? { logoUrl: chPatch.logoUrl } : {}),
                ...(chPatch.category ? { category: chPatch.category } : {}),
              }
            : ch
        )
      );
    }

    if (branding.enableOwnLogoBug) {
      updateChannelLogo({
        enabled: true,
        ...(branding.customLogoUrl?.trim() ? { logoImageUrl: branding.customLogoUrl.trim() } : {}),
      });
    }

    if (branding.watermarkText !== undefined || branding.enableAdsOnChannel) {
      setOperatorConfig((prev) => {
        const nextOp: CableOperatorConfig = {
          ...prev,
          ...(branding.watermarkText !== undefined ? { viewerWatermarkText: branding.watermarkText.trim() } : {}),
          ...(branding.enableAdsOnChannel ? { enableAdsOnAllChannels: true } : {}),
          updatedAt: new Date().toISOString(),
        };
        try {
          localStorage.setItem(OPERATOR_CONFIG_KEY, JSON.stringify(nextOp));
          if (!isPublicViewerTab()) {
            fetch('/api/operator/config', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                clientId: tabClientIdRef.current,
                operatorConfig: nextOp,
                networkBranding: { ...networkBranding, operatorConfig: nextOp },
              }),
            }).catch(() => {});
          }
        } catch {}
        return nextOp;
      });
    }

    if (branding.enableAdsOnChannel) {
      const existingTargets = adEngineConfig.targetChannelIds || ['ALL'];
      const nextTargets = existingTargets.includes('ALL')
        ? ['ALL']
        : Array.from(new Set([...existingTargets, slotId]));
      updateAdEngineConfig({
        targetChannelIds: nextTargets,
        ...(branding.autoArmAds ? { enabled: true } : {}),
      });
    }
  };

  const fireAdEngineSpotNow = useCallback(
    (triggeredBy: 'manual' | 'auto_engine' = 'manual') => {
      const list = adInventory.length > 0 ? adInventory : [];
      if (list.length === 0) return;

      let chosenIndex = adEngineConfig.currentSpotIndex % list.length;
      if (adEngineConfig.rotationMode === 'random' && list.length > 1) {
        chosenIndex = Math.floor(Math.random() * list.length);
      } else if (adEngineConfig.rotationMode === 'selected_only' && selectedAdCreative) {
        const foundIdx = list.findIndex((a) => a.id === selectedAdCreative.id);
        if (foundIdx >= 0) chosenIndex = foundIdx;
      }

      const creative = list[chosenIndex] || selectedAdCreative || list[0];
      if (!creative) return;
      const dur = adEngineConfig.defaultDurationSeconds || creative.durationSeconds || 15;
      const targetChannels =
        Array.isArray(adEngineConfig.targetChannelIds) && adEngineConfig.targetChannelIds.length > 0
          ? adEngineConfig.targetChannelIds
          : ['ALL'];
      const rawCreativeUrl = creative.videoUrl || '';
      const resolvedMediaUrl = isInvalidOrSlateAdUrl(rawCreativeUrl) ? DEFAULT_AD_VIDEO_URL : rawCreativeUrl;
      const isImageCreative =
        resolvedMediaUrl.startsWith('data:image/') ||
        resolvedMediaUrl.includes('/api/media/image/') ||
        /\.(png|jpe?g|webp|gif|svg|avif|bmp)(\?.*)?$/i.test(resolvedMediaUrl);
      const isVideoCreative = !isImageCreative && Boolean(resolvedMediaUrl);
      const overlayMediaUrl = isImageCreative
        ? resolvedMediaUrl
        : isVideoCreative && (creative.isCustom || adEngineConfig.defaultDisplayMode === 'custom_image')
        ? resolvedMediaUrl
        : creative.thumbnailUrl || (isVideoCreative ? resolvedMediaUrl : undefined);
      const overlayMediaType: 'image' | 'video' | 'none' = isImageCreative
        ? 'image'
        : isVideoCreative && (creative.isCustom || adEngineConfig.defaultDisplayMode === 'custom_image')
        ? 'video'
        : creative.thumbnailUrl
        ? 'image'
        : isVideoCreative
        ? 'video'
        : 'none';

      if (adEngineConfig.defaultDisplayMode === 'full_ad_break') {
        injectScte35Cue({
          durationSeconds: dur,
          commandType: 'splice_insert',
          segmentationType: '0x34_provider_ad_start',
          segmentationTypeName:
            triggeredBy === 'auto_engine'
              ? `Auto Ad Engine Break (${creative.advertiser})`
              : `Manual Commercial Break (${creative.advertiser})`,
          adCreativeUrl: resolvedMediaUrl,
          adTitle: creative.title,
          advertiser: creative.advertiser,
          callToActionUrl: creative.callToActionUrl,
          callToActionText: creative.callToActionText,
          thumbnailUrl: creative.thumbnailUrl || (isImageCreative ? resolvedMediaUrl : undefined),
          targetChannelIds: targetChannels,
        });
        addTvChannelLog({
          eventType: 'AD_BREAK',
          houseId: `COM-${String(100 + chosenIndex)}`,
          title: creative.title,
          advertiserOrSource: creative.advertiser,
          durationSeconds: dur,
          triggerSource: triggeredBy === 'auto_engine' ? 'AUTO ENGINE' : 'MANUAL TAKE',
          status: 'ON AIR',
          notes: `FULL-SCREEN COMMERCIAL · ${dur}s · ${targetChannels.join(',')}`,
          replayPayload: {
            kind: 'ad_break',
            durationSeconds: dur,
            adCreativeUrl: resolvedMediaUrl,
            adTitle: creative.title,
            advertiser: creative.advertiser,
            callToActionUrl: creative.callToActionUrl,
            callToActionText: creative.callToActionText,
            thumbnailUrl: creative.thumbnailUrl || (isImageCreative ? resolvedMediaUrl : undefined),
          },
        });
      } else {
        const displayMode = adEngineConfig.defaultDisplayMode;
        triggerOnAirGraphic(
          {
            mode: displayMode,
            badgeLabel:
              displayMode === 'breaking_slate'
                ? 'SPONSOR BULLETIN'
                : displayMode === 'top_banner'
                ? 'SPONSOR RIBBON'
                : 'SPONSORED SPOT',
            title: creative.title,
            subtitle: creative.description,
            advertiser: creative.advertiser,
            ctaText: creative.callToActionText,
            ctaUrl: creative.callToActionUrl,
            mediaUrl: overlayMediaUrl,
            mediaType: overlayMediaType,
            accentColor: displayMode === 'breaking_slate' ? 'red' : displayMode === 'l_bar' ? 'blue' : 'amber',
            durationSeconds: dur,
            holdIndefinitely: false,
            targetChannelIds: targetChannels,
          },
          triggeredBy
        );
      }

      setSelectedAdCreativeId(creative.id);
      setAdEngineConfig((prev) => {
        const nextIdx = (chosenIndex + 1) % list.length;
        const next: AdEngineConfig = {
          ...prev,
          currentSpotIndex: nextIdx,
          totalSpotsAired: prev.totalSpotsAired + 1,
          nextBreakAt: prev.enabled ? Date.now() + prev.intervalMinutes * 60_000 : null,
        };
        try {
          localStorage.setItem(AD_ENGINE_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [
      adEngineConfig.currentSpotIndex,
      adEngineConfig.defaultDisplayMode,
      adEngineConfig.defaultDurationSeconds,
      adEngineConfig.enabled,
      adEngineConfig.intervalMinutes,
      adEngineConfig.rotationMode,
      adEngineConfig.targetChannelIds,
      adInventory,
      addTvChannelLog,
      injectScte35Cue,
      selectedAdCreative,
      triggerOnAirGraphic,
    ]
  );

  // Automated Ad Engine Scheduler Tick (Admin Studio + autonomous fallback on standalone Viewer Domain/App)
  useEffect(() => {
    const isViewer = isPublicViewerTab();
    const adsAllowed = operatorConfig.enableAdsOnAllChannels !== false;
    if (!adEngineConfig.enabled || (isViewer && !adsAllowed)) {
      setAdEngineCountdownSeconds(null);
      return;
    }

    const tick = setInterval(() => {
      if (!adEngineConfig.nextBreakAt) return;
      const msLeft = adEngineConfig.nextBreakAt - Date.now();
      const secLeft = Math.max(0, Math.ceil(msLeft / 1000));
      if (!isViewer && adEngineConfig.showPreBreakCountdown && secLeft > 0 && secLeft <= 5) {
        setAdEngineCountdownSeconds(secLeft);
      } else {
        setAdEngineCountdownSeconds(null);
      }

      if (msLeft <= 0) {
        const rawTargets =
          Array.isArray(adEngineConfig.targetChannelIds) && adEngineConfig.targetChannelIds.length > 0
            ? adEngineConfig.targetChannelIds
            : ['ALL'];
        const targets = operatorConfig.enableAdsOnAllChannels ? ['ALL'] : rawTargets;
        const activeBreakConflict = Boolean(
          playoutRef.current?.activeAdBreak &&
            (targets.includes('ALL') ||
              targets.some((t) => doesAdTargetChannel(playoutRef.current?.activeAdBreak?.targetChannelIds, t)))
        );
        const activeGraphicConflict = Boolean(
          onAirGraphicRef.current?.isActive &&
            (targets.includes('ALL') ||
              targets.some((t) => doesAdTargetChannel(onAirGraphicRef.current?.targetChannelIds, t)))
        );
        if (!activeBreakConflict && !activeGraphicConflict) {
          fireAdEngineSpotNow('auto_engine');
        } else {
          updateAdEngineConfig({ nextBreakAt: Date.now() + 10_000 });
        }
      }
    }, 500);

    return () => clearInterval(tick);
  }, [
    adEngineConfig.enabled,
    adEngineConfig.nextBreakAt,
    adEngineConfig.showPreBreakCountdown,
    adEngineConfig.targetChannelIds,
    fireAdEngineSpotNow,
    isPublicViewerTab,
    operatorConfig.enableAdsOnAllChannels,
    updateAdEngineConfig,
  ]);

  // Scheduled Ad Campaign Helpers (Persist localStorage + Firestore + SSE broadcast)
  const buildFirestoreCampaignPayload = useCallback(
    (c: AdCampaign) => ({
      id: c.id.slice(0, 128),
      name: c.name.trim().slice(0, 160),
      adCreativeId: c.adCreativeId.slice(0, 128),
      adTitle: c.adTitle.trim().slice(0, 240),
      advertiser: c.advertiser.trim().slice(0, 160),
      adCreativeUrl: (c.adCreativeUrl || DEFAULT_AD_VIDEO_URL).slice(0, 1000),
      ...(c.thumbnailUrl ? { thumbnailUrl: c.thumbnailUrl.slice(0, 500) } : {}),
      ...(c.callToActionUrl ? { callToActionUrl: c.callToActionUrl.slice(0, 500) } : {}),
      ...(c.callToActionText ? { callToActionText: c.callToActionText.slice(0, 80) } : {}),
      startTime: Number(c.startTime),
      endTime: Number(c.endTime),
      targetChannelIds: (Array.isArray(c.targetChannelIds) && c.targetChannelIds.length > 0
        ? c.targetChannelIds.slice(0, 25)
        : ['ALL']
      ).map(String),
      displayMode: c.displayMode,
      durationSeconds: Math.max(5, Math.min(180, Math.round(Number(c.durationSeconds) || 15))),
      repeatIntervalMinutes: Math.max(0, Math.min(1440, Number(c.repeatIntervalMinutes) || 0)),
      priority: Math.max(1, Math.min(10, Math.round(Number(c.priority) || 5))),
      enabled: Boolean(c.enabled),
      lastTriggeredAt: typeof c.lastTriggeredAt === 'number' ? c.lastTriggeredAt : null,
      impressionsServed: Math.max(0, Math.round(Number(c.impressionsServed) || 0)),
      ...(c.ownerUid || currentUser?.uid ? { ownerUid: String(c.ownerUid || currentUser?.uid).slice(0, 128) } : {}),
      createdAt: Number(c.createdAt),
      updatedAt: Number(c.updatedAt),
    }),
    [currentUser?.uid]
  );

  const syncCampaignsToServer = useCallback((campaigns: AdCampaign[]) => {
    try {
      if (!isPublicViewerTab()) {
        fetch('/api/channels/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'sync_campaigns',
            clientId: tabClientIdRef.current,
            adCampaigns: campaigns,
          }),
        }).catch(() => {});
      }
    } catch {}
  }, [isPublicViewerTab]);

  const addAdCampaign = useCallback(
    (
      input: Omit<AdCampaign, 'id' | 'impressionsServed' | 'lastTriggeredAt' | 'createdAt' | 'updatedAt'> & {
        id?: string;
      }
    ): AdCampaign => {
      const now = Date.now();
      const newCampaign: AdCampaign = {
        ...input,
        id: input.id || `cmp-${now}-${Math.random().toString(36).slice(2, 6)}`,
        impressionsServed: 0,
        lastTriggeredAt: null,
        ownerUid: input.ownerUid || currentUser?.uid,
        createdAt: now,
        updatedAt: now,
      };
      setAdCampaigns((prev) => {
        const next = [...prev, newCampaign].sort((a, b) => a.startTime - b.startTime);
        try {
          localStorage.setItem(AD_CAMPAIGNS_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        syncCampaignsToServer(next);
        return next;
      });
      if (currentUser) {
        setDoc(doc(db, 'ad_campaigns', newCampaign.id), buildFirestoreCampaignPayload(newCampaign)).catch((err) => {
          console.warn('Firestore addAdCampaign notice:', err);
        });
      }
      return newCampaign;
    },
    [buildFirestoreCampaignPayload, currentUser, syncCampaignsToServer]
  );

  const updateAdCampaign = useCallback(
    (id: string, patch: Partial<AdCampaign>) => {
      let updatedRecord: AdCampaign | null = null;
      setAdCampaigns((prev) => {
        const next = prev
          .map((c) => {
            if (c.id !== id) return c;
            const nextStart = patch.startTime !== undefined ? patch.startTime : c.startTime;
            const nextEnd = patch.endTime !== undefined ? patch.endTime : c.endTime;
            const windowChanged = patch.startTime !== undefined || patch.endTime !== undefined;
            const shouldResetTrigger =
              windowChanged &&
              patch.lastTriggeredAt === undefined &&
              typeof c.lastTriggeredAt === 'number' &&
              (c.lastTriggeredAt < nextStart || c.lastTriggeredAt >= nextEnd || nextEnd > Date.now());
            updatedRecord = {
              ...c,
              ...patch,
              id: c.id,
              lastTriggeredAt:
                patch.lastTriggeredAt !== undefined
                  ? patch.lastTriggeredAt
                  : shouldResetTrigger
                  ? null
                  : c.lastTriggeredAt,
              updatedAt: Date.now(),
            };
            return updatedRecord;
          })
          .sort((a, b) => a.startTime - b.startTime);
        try {
          localStorage.setItem(AD_CAMPAIGNS_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        syncCampaignsToServer(next);
        return next;
      });
      if (currentUser && updatedRecord) {
        setDoc(
          doc(db, 'ad_campaigns', id),
          buildFirestoreCampaignPayload(updatedRecord),
          { merge: true }
        ).catch((err) => {
          console.warn('Firestore updateAdCampaign notice:', err);
        });
      }
    },
    [buildFirestoreCampaignPayload, currentUser, syncCampaignsToServer]
  );

  const deleteAdCampaign = useCallback(
    (id: string) => {
      setAdCampaigns((prev) => {
        const next = prev.filter((c) => c.id !== id);
        try {
          localStorage.setItem(AD_CAMPAIGNS_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        syncCampaignsToServer(next);
        return next;
      });
      if (currentUser) {
        deleteDoc(doc(db, 'ad_campaigns', id)).catch((err) => {
          console.warn('Firestore deleteAdCampaign notice:', err);
        });
      }
    },
    [currentUser, syncCampaignsToServer]
  );

  const triggerCampaignNow = useCallback(
    (campaignId: string, triggeredBy: 'manual' | 'auto_engine' | 'scheduled' = 'scheduled') => {
      const campaign = adCampaignsRef.current.find((c) => c.id === campaignId);
      if (!campaign) return;

      const creative = adInventory.find((a) => a.id === campaign.adCreativeId) || null;
      const rawUrl = creative?.videoUrl || campaign.adCreativeUrl || '';
      const resolvedVideoUrl = isInvalidOrSlateAdUrl(rawUrl) ? DEFAULT_AD_VIDEO_URL : rawUrl;
      const isImageCreative =
        resolvedVideoUrl.startsWith('data:image/') ||
        resolvedVideoUrl.includes('/api/media/image/') ||
        /\.(png|jpe?g|webp|gif|svg|avif|bmp)(\?.*)?$/i.test(resolvedVideoUrl);
      const isVideoCreative = !isImageCreative && Boolean(resolvedVideoUrl);
      const adTitle = creative?.title || campaign.adTitle || campaign.name;
      const advertiser = creative?.advertiser || campaign.advertiser;
      const thumbUrl = creative?.thumbnailUrl || campaign.thumbnailUrl || (isImageCreative ? resolvedVideoUrl : undefined);
      const ctaUrl = creative?.callToActionUrl || campaign.callToActionUrl;
      const ctaText = creative?.callToActionText || campaign.callToActionText;
      const dur = Math.max(5, Math.min(180, campaign.durationSeconds || creative?.durationSeconds || 15));

      const targetChannels =
        Array.isArray(campaign.targetChannelIds) && campaign.targetChannelIds.length > 0
          ? campaign.targetChannelIds
          : ['ALL'];

      const overlayMediaUrl = isImageCreative
        ? resolvedVideoUrl
        : isVideoCreative && (creative?.isCustom || campaign.displayMode === 'custom_image')
        ? resolvedVideoUrl
        : thumbUrl || (isVideoCreative ? resolvedVideoUrl : undefined);
      const overlayMediaType: 'image' | 'video' | 'none' = isImageCreative
        ? 'image'
        : isVideoCreative && (creative?.isCustom || campaign.displayMode === 'custom_image')
        ? 'video'
        : thumbUrl
        ? 'image'
        : isVideoCreative
        ? 'video'
        : 'none';

      if (campaign.displayMode === 'full_ad_break') {
        injectScte35Cue({
          durationSeconds: dur,
          commandType: 'splice_insert',
          segmentationType: '0x34_provider_ad_start',
          segmentationTypeName:
            triggeredBy === 'manual'
              ? `Manual Campaign Take (${campaign.name})`
              : `Scheduled Campaign (${campaign.name})`,
          adCreativeUrl: resolvedVideoUrl,
          adTitle,
          advertiser,
          callToActionUrl: ctaUrl,
          callToActionText: ctaText,
          thumbnailUrl: thumbUrl,
          targetChannelIds: targetChannels,
        });
        addTvChannelLog({
          eventType: 'AD_BREAK',
          houseId: `CMP-${campaign.id.slice(-4).toUpperCase()}`,
          title: adTitle,
          advertiserOrSource: advertiser,
          durationSeconds: dur,
          triggerSource: triggeredBy === 'manual' ? 'MANUAL TAKE' : 'SCHEDULED',
          status: 'ON AIR',
          notes: `CAMPAIGN: ${campaign.name} · ${dur}s · ${targetChannels.join(',')}`,
          replayPayload: {
            kind: 'ad_break',
            durationSeconds: dur,
            adCreativeUrl: resolvedVideoUrl,
            adTitle,
            advertiser,
            callToActionUrl: ctaUrl,
            callToActionText: ctaText,
            thumbnailUrl: thumbUrl,
          },
        });
      } else {
        triggerOnAirGraphic(
          {
            mode: campaign.displayMode,
            badgeLabel:
              campaign.displayMode === 'breaking_slate'
                ? 'SPONSOR BULLETIN'
                : campaign.displayMode === 'top_banner'
                ? 'SPONSOR RIBBON'
                : 'SCHEDULED CAMPAIGN',
            title: adTitle,
            subtitle: creative?.description || `Scheduled promo · ${campaign.name}`,
            advertiser,
            ctaText,
            ctaUrl,
            mediaUrl: overlayMediaUrl,
            mediaType: overlayMediaType,
            accentColor:
              campaign.displayMode === 'breaking_slate'
                ? 'red'
                : campaign.displayMode === 'l_bar'
                ? 'blue'
                : 'amber',
            durationSeconds: dur,
            holdIndefinitely: false,
            targetChannelIds: targetChannels,
          },
          triggeredBy === 'manual' ? 'manual' : 'scheduled'
        );
      }

      const now = Date.now();
      lastCampaignTriggerLockRef.current[campaign.id] = now;
      updateAdCampaign(campaign.id, {
        lastTriggeredAt: now,
        impressionsServed: (campaign.impressionsServed || 0) + 1,
      });

      setAdEngineConfig((prev) => {
        const next: AdEngineConfig = {
          ...prev,
          totalSpotsAired: prev.totalSpotsAired + 1,
        };
        try {
          localStorage.setItem(AD_ENGINE_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [
      adInventory,
      addTvChannelLog,
      injectScte35Cue,
      triggerOnAirGraphic,
      updateAdCampaign,
    ]
  );

  // Autonomous Scheduled Ad Campaign Linear Playout Tick (only runs when at least 1 campaign is enabled)
  const hasEnabledCampaigns = useMemo(() => adCampaigns.some((c) => c.enabled), [adCampaigns]);
  useEffect(() => {
    if (viewingMode !== 'linear' || !hasEnabledCampaigns) return;
    if (isPublicViewerTab() && operatorConfig.enableAdsOnAllChannels === false) return;

    const timer = setInterval(() => {
      const now = Date.now();
      const candidateIds = Array.from(
        new Set([activeChannelIdRef.current, ...OWN_CHANNEL_IDS].filter(Boolean))
      );
      const activeBreak = playoutRef.current?.activeAdBreak;
      const activeGfx = onAirGraphicRef.current?.isActive ? onAirGraphicRef.current : null;

      let due = null;
      for (const cid of candidateIds) {
        const channelBusyWithBreak = activeBreak && doesAdTargetChannel(activeBreak.targetChannelIds, cid);
        const channelBusyWithGfx = activeGfx && doesAdTargetChannel(activeGfx.targetChannelIds, cid);
        if (channelBusyWithBreak || channelBusyWithGfx) continue;

        due = pickDueCampaign(adCampaignsRef.current, cid, now);
        if (due) break;
      }
      if (!due) return;

      const lockTs = lastCampaignTriggerLockRef.current[due.id] || 0;
      if (now - lockTs < 3000) return;

      lastCampaignTriggerLockRef.current[due.id] = now;
      triggerCampaignNow(due.id, 'scheduled');
    }, 1000);

    return () => clearInterval(timer);
  }, [hasEnabledCampaigns, isPublicViewerTab, operatorConfig.enableAdsOnAllChannels, viewingMode, triggerCampaignNow]);

  // Automatic TV Channel Log tracking for Program & Channel Switches + Hot Switches
  const lastLoggedProgramKeyRef = useRef<string>('');
  useEffect(() => {
    const progTitle = playout.currentProgram?.title || activeChannel.channelName;
    const progId = playout.currentProgram?.id || activeChannel.channelId;
    const key = `${activeChannel.channelId}:${progId}`;
    if (lastLoggedProgramKeyRef.current !== key) {
      lastLoggedProgramKeyRef.current = key;
      addTvChannelLog({
        eventType: 'PROGRAM',
        houseId: `PGM-${activeChannel.channelNumber}`,
        title: progTitle,
        advertiserOrSource: playout.currentProgram?.category || 'Linear Playout',
        durationSeconds: (playout.currentProgram?.durationMinutes || 30) * 60,
        triggerSource: 'SCHEDULED',
        status: 'ON AIR',
        notes: `Tuned CH ${activeChannel.channelNumber} (${activeChannel.callSign})`,
      });
    }
  }, [
    activeChannel.callSign,
    activeChannel.channelId,
    activeChannel.channelNumber,
    activeChannel.channelName,
    addTvChannelLog,
    playout.currentProgram?.category,
    playout.currentProgram?.durationMinutes,
    playout.currentProgram?.id,
    playout.currentProgram?.title,
  ]);

  const lastHotSwitchLoggedRef = useRef<boolean>(false);
  useEffect(() => {
    if (playout.hotSwitch.isActive !== lastHotSwitchLoggedRef.current) {
      lastHotSwitchLoggedRef.current = playout.hotSwitch.isActive;
      addTvChannelLog({
        eventType: 'HOT_SWITCH',
        houseId: `SRT-${activeChannel.channelNumber}`,
        title: playout.hotSwitch.isActive
          ? 'Live SRT/RTMP Stadium Ingest Cutover'
          : 'Returned to Scheduled Linear Playout',
        advertiserOrSource: playout.hotSwitch.feedProtocol,
        durationSeconds: 0,
        triggerSource: 'MANUAL TAKE',
        status: playout.hotSwitch.isActive ? 'ON AIR' : 'AIRED',
      });
    }
  }, [activeChannel.channelNumber, addTvChannelLog, playout.hotSwitch.feedProtocol, playout.hotSwitch.isActive]);

  const replayTvLogEntry = useCallback(
    (entry: TvChannelLogEntry) => {
      if (entry.replayPayload?.kind === 'ad_break') {
        const dur = entry.replayPayload.durationSeconds || entry.durationSeconds || 15;
        injectScte35Cue({
          durationSeconds: dur,
          commandType: 'splice_insert',
          segmentationType: '0x34_provider_ad_start',
          segmentationTypeName: `Re-Aired Spot: ${entry.title}`,
          adCreativeUrl: entry.replayPayload.adCreativeUrl,
          adTitle: entry.replayPayload.adTitle || entry.title,
          advertiser: entry.replayPayload.advertiser || entry.advertiserOrSource,
          callToActionUrl: entry.replayPayload.callToActionUrl,
          callToActionText: entry.replayPayload.callToActionText,
          thumbnailUrl: entry.replayPayload.thumbnailUrl,
        });
        addTvChannelLog({
          eventType: 'AD_BREAK',
          houseId: entry.houseId,
          title: entry.title,
          advertiserOrSource: entry.advertiserOrSource,
          durationSeconds: dur,
          triggerSource: 'MANUAL TAKE',
          status: 'ON AIR',
          notes: 'RE-AIRED FROM CHANNEL LOG',
          replayPayload: entry.replayPayload,
        });
      } else if (entry.replayPayload?.kind === 'on_air_graphic' && entry.replayPayload.graphic) {
        triggerOnAirGraphic(
          {
            ...entry.replayPayload.graphic,
            title: entry.replayPayload.graphic.title || entry.title,
          },
          'manual'
        );
      } else {
        triggerOnAirGraphic(
          {
            mode: 'lower_third',
            badgeLabel: entry.eventType.replace('_', ' '),
            title: entry.title,
            subtitle: entry.notes || '',
            advertiser: entry.advertiserOrSource,
            accentColor: 'amber',
            durationSeconds: entry.durationSeconds > 0 && entry.durationSeconds <= 120 ? entry.durationSeconds : 15,
          },
          'manual'
        );
      }
    },
    [addTvChannelLog, injectScte35Cue, triggerOnAirGraphic]
  );

  return (
    <BroadcastContext.Provider
      value={{
        viewingMode,
        setViewingMode,
        toggleViewingMode,
        channels,
        activeChannelId,
        setActiveChannelId,
        activeChannel,
        channelAssignments,
        channelPlayoutRevision,
        assignVideoToChannel,
        assignStreamToFlagshipSlot,
        unassignChannelVideo,
        createCustomChannel,
        createCustomChannelsBatch,
        removeCustomChannel,
        customChannels,
        isManualImporterOpen,
        setIsManualImporterOpen,
        isPlayerPip,
        setIsPlayerPip,
        autoPipOnScroll,
        setAutoPipOnScroll,
        addProgramToChannelSchedule,
        updateChannelProgram,
        removeProgramFromChannelSchedule,
        favoriteChannelIds,
        toggleFavoriteChannel,
        getChannelPlayoutTime,
        calibrateChannelPlayoutTime,
        playout,
        channelHealthMap,
        getChannelPlayoutHealth,
        reportChannelHealth,
        clearChannelError,
        vodCatalog,
        selectedVodProgram,
        setSelectedVodProgram,
        selectVodProgram,
        removeVodProgram,
        purgeInvalidUploadedVideos,
        deduplicateVodLibrary,
        vodSearchQuery,
        setVodSearchQuery,
        vodCategoryFilter,
        setVodCategoryFilter,
        addCustomVodProgram,
        isUploadModalOpen,
        setIsUploadModalOpen,
        uploadModalTab,
        setUploadModalTab,
        openUploadModal,
        openDrivePicker,
        screenShareNotice,
        setScreenShareNotice,
        tickerItems,
        activeTickerItems,
        customTickerItems,
        isTickerVisible,
        setIsTickerVisible,
        tickerCategoryFilter,
        setTickerCategoryFilter,
        tickerFontSize,
        setTickerFontSize,
        tickerSpeed,
        setTickerSpeed,
        isRealNewsLoading,
        refreshRealNews,
        realNewsLastUpdated,
        addCustomTickerItem,
        updateCustomTickerItem,
        reorderCustomTickerItem,
        clearExpiredTickerItems,
        removeCustomTickerItem,
        isFlashNewsModalOpen,
        setIsFlashNewsModalOpen,
        chatMessages,
        sendChatMessage,
        pollData,
        voteInPoll,
        isControlRoomOpen,
        setIsControlRoomOpen,
        controlRoomInitialTab,
        setControlRoomInitialTab,
        openControlRoomToTab,
        simulatedSportsScore,
        triggerSportsGoal,
        reminders,
        toggleReminder,
        hasReminder,
        currentUser,
        isAuthLoading,
        googleAccessToken,
        setGoogleAccessToken,
        youtubeStreamKey,
        setYoutubeStreamKey,
        youtubeBroadcastId,
        setYoutubeBroadcastId,
        signIn,
        signOutUser,
        scte35Markers,
        activeScte35Marker,
        injectScte35Cue,
        clearScte35History,
        isScte35OverlayOpen,
        setIsScte35OverlayOpen,
        adInventory,
        selectedAdCreativeId,
        setSelectedAdCreativeId: selectAndSyncAdCreativeId,
        selectedAdCreative,
        addCustomAdCreative,
        updateAdCreative,
        deleteAdCreative,
        restoreDefaultAds,
        nonLinearAd,
        triggerNonLinearAd,
        dismissNonLinearAd,
        isLiveStudioOpen,
        setIsLiveStudioOpen,
        liveStudioStream,
        liveStudioSourceType,
        liveStudioChannelId,
        isLiveStudioBroadcasting,
        isLiveLoopbackActive,
        liveLoopbackChannelId,
        liveStudioSession,
        startLiveStudioBroadcast,
        updateLiveStudioStream,
        stopLiveStudioBroadcast,
        startCameraBroadcast,
        screenShareStream,
        isScreenSharing,
        isScreenShareModalOpen,
        setIsScreenShareModalOpen,
        activeScreenShareOptions,
        startScreenShare,
        stopScreenShare,
        switcherBus,
        studioProgramSceneId,
        setStudioProgramSceneId,
        stagePreviewScene,
        takeProgramScene,
        cutSwitcher,
        autoTransitionSwitcher,
        setSwitcherTransition,
        setSwitcherStudioMode,
        toggleSwitcherStreaming,
        toggleSwitcherRecording,
        toggleSwitcherVirtualCam,
        updateSwitcherSceneSource,
        toggleSwitcherSourceEnabled,
        toggleSwitcherSourceLocked,
        addSwitcherScene,
        removeSwitcherScene,
        moveSwitcherScene,
        stagePreviewSlot,
        takeProgramSlot,
        assignMultiviewSlot,
        syncSwitcherProgramToNetwork,
        tuneFreeChannel,
        smartFailover,
        setSmartFailoverConfig,
        triggerManualFailover,
        restoreFromFailover,
        hlsDiagnostics,
        reportHlsDiagnostics,
        recordHlsFragment,
        setHlsManualLevel,
        targetHlsManualLevel,
        clearHlsDiagnostics,
        channelLogo,
        updateChannelLogo,
        resetChannelLogo,
        networkBranding,
        updateNetworkBranding: (patch: Partial<NetworkBranding>) => {
          setNetworkBranding((prev) => {
            const next: NetworkBranding = {
              ...prev,
              ...patch,
              updatedAt: new Date().toISOString(),
            };
            try {
              localStorage.setItem(NETWORK_BRANDING_KEY, JSON.stringify(next));
              if (!isPublicViewerTab()) {
                fetch('/api/channels/state', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'save_branding',
                    clientId: tabClientIdRef.current,
                    networkBranding: next,
                  }),
                }).catch(() => {});
              }
            } catch {}
            if (currentUser) {
              setDoc(
                doc(db, 'network_branding', 'primary'),
                {
                  brandId: 'primary',
                  networkName: next.networkName,
                  tagline: next.tagline,
                  networkLogoUrl: next.networkLogoUrl,
                  networkIconUrl: next.networkIconUrl,
                  showcaseBannerUrl: next.showcaseBannerUrl,
                  updatedAt: next.updatedAt,
                },
                { merge: true }
              ).catch((err) => {
                console.warn('Firestore network_branding save notice:', err);
              });
            }
            return next;
          });
        },
        updateChannelDetails: (
          channelId: string,
          patch: Partial<Pick<EPGSchedule, 'channelName' | 'callSign' | 'logoUrl' | 'category'>>
        ) => {
          setChannelOverrides((prev) => {
            const next: ChannelOverrideMap = {
              ...prev,
              [channelId]: {
                ...(prev[channelId] || {}),
                ...patch,
              },
            };
            try {
              localStorage.setItem(CHANNEL_OVERRIDES_KEY, JSON.stringify(next));
              if (!isPublicViewerTab()) {
                fetch('/api/channels/state', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'save_branding',
                    clientId: tabClientIdRef.current,
                    channelOverrides: next,
                  }),
                }).catch(() => {});
              }
            } catch {}
            return next;
          });

          setChannels((prev) =>
            prev.map((ch) =>
              ch.channelId === channelId
                ? {
                    ...ch,
                    ...(patch.channelName ? { channelName: patch.channelName } : {}),
                    ...(patch.callSign ? { callSign: patch.callSign } : {}),
                    ...(patch.logoUrl ? { logoUrl: patch.logoUrl } : {}),
                    ...(patch.category ? { category: patch.category } : {}),
                  }
                : ch
            )
          );

          if (currentUser) {
            const target = channels.find((c) => c.channelId === channelId);
            const rawLogo = patch.logoUrl || target?.logoUrl || '';
            const safeCloudLogo = rawLogo.startsWith('data:') ? '' : rawLogo.slice(0, 500);
            setDoc(
              doc(db, 'broadcast_channels', channelId),
              {
                channelId,
                channelNumber: target?.channelNumber || 101,
                channelName: (patch.channelName || target?.channelName || 'BIZ KAARO').slice(0, 120),
                callSign: (patch.callSign || target?.callSign || 'BIZ-KAARO-HD').slice(0, 32),
                category: (patch.category || target?.category || '').slice(0, 100),
                logoUrl: safeCloudLogo,
                updatedAt: new Date().toISOString(),
              },
              { merge: true }
            ).catch((err) => {
              console.warn('Firestore broadcast_channels branding save notice:', err);
            });
          }
        },
        operatorConfig,
        updateOperatorConfig: (patch: Partial<CableOperatorConfig>) => {
          setOperatorConfig((prev) => {
            const next: CableOperatorConfig = {
              ...prev,
              ...patch,
              appShortName: String(patch.appShortName ?? prev.appShortName).slice(0, 12),
              updatedAt: new Date().toISOString(),
            };
            try {
              localStorage.setItem(OPERATOR_CONFIG_KEY, JSON.stringify(next));
              if (!isPublicViewerTab()) {
                if (operatorSyncTimerRef.current) {
                  clearTimeout(operatorSyncTimerRef.current);
                }
                operatorSyncTimerRef.current = setTimeout(() => {
                  operatorSyncTimerRef.current = null;
                  const latestOp = operatorConfigRef.current;
                  fetch('/api/operator/config', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      clientId: tabClientIdRef.current,
                      operatorConfig: latestOp,
                      networkBranding: { ...networkBranding, operatorConfig: latestOp },
                    }),
                  }).catch(() => {});
                }, 450);
              }
            } catch {}
            return next;
          });
        },
        applyOperatorPreset: async (preset: {
          networkBranding?: Partial<NetworkBranding>;
          operatorConfig: Partial<CableOperatorConfig>;
        }) => {
          if (operatorSyncTimerRef.current) {
            clearTimeout(operatorSyncTimerRef.current);
            operatorSyncTimerRef.current = null;
          }
          const updatedAt = new Date().toISOString();
          const nextOp: CableOperatorConfig = {
            ...operatorConfigRef.current,
            ...preset.operatorConfig,
            appShortName: String(preset.operatorConfig.appShortName ?? operatorConfigRef.current.appShortName).slice(0, 12),
            updatedAt,
          };
          const nextBrand: NetworkBranding = {
            ...networkBranding,
            ...(preset.networkBranding || {}),
            operatorConfig: nextOp,
            updatedAt,
          };
          setOperatorConfig(nextOp);
          setNetworkBranding(nextBrand);
          try {
            localStorage.setItem(OPERATOR_CONFIG_KEY, JSON.stringify(nextOp));
            localStorage.setItem(NETWORK_BRANDING_KEY, JSON.stringify(nextBrand));
            const res = await fetch('/api/operator/config', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                clientId: tabClientIdRef.current,
                operatorConfig: nextOp,
                networkBranding: nextBrand,
              }),
            });
            return res.ok;
          } catch {
            return false;
          }
        },
        exportOperatorBundle: async () => {
          try {
            const res = await fetch('/api/operator/export');
            if (res.ok) return await res.json();
          } catch {}
          return {
            bundleVersion: '4.0.0',
            exportedAt: new Date().toISOString(),
            operatorConfig: operatorConfigRef.current,
            networkBranding,
            channelOverrides,
            customChannels,
            assignments: channelAssignmentsRef.current,
            adCampaigns: adCampaignsRef.current,
          };
        },
        importOperatorBundle: async (bundle: any) => {
          try {
            const res = await fetch('/api/operator/import', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...bundle,
                clientId: tabClientIdRef.current,
              }),
            });
            if (!res.ok) return false;
            const data = await res.json();
            if (data.operatorConfig) {
              setOperatorConfig((prev) => ({ ...prev, ...data.operatorConfig }));
              try {
                localStorage.setItem(OPERATOR_CONFIG_KEY, JSON.stringify(data.operatorConfig));
              } catch {}
            }
            if (data.networkBranding) {
              setNetworkBranding((prev) => ({ ...prev, ...data.networkBranding }));
              try {
                localStorage.setItem(NETWORK_BRANDING_KEY, JSON.stringify(data.networkBranding));
              } catch {}
            }
            if (data.channelOverrides) {
              setChannelOverrides(data.channelOverrides);
              try {
                localStorage.setItem(CHANNEL_OVERRIDES_KEY, JSON.stringify(data.channelOverrides));
              } catch {}
            }
            return true;
          } catch {
            return false;
          }
        },
        saveAllNetworkBrandingToCloud: async () => {
          if (operatorSyncTimerRef.current) {
            clearTimeout(operatorSyncTimerRef.current);
            operatorSyncTimerRef.current = null;
          }
          const updatedAt = new Date().toISOString();
          const currentOp: CableOperatorConfig = {
            ...operatorConfigRef.current,
            updatedAt,
          };
          const currentBranding: NetworkBranding = {
            ...networkBranding,
            operatorConfig: currentOp,
            updatedAt,
          };
          try {
            localStorage.setItem(OPERATOR_CONFIG_KEY, JSON.stringify(currentOp));
            localStorage.setItem(NETWORK_BRANDING_KEY, JSON.stringify(currentBranding));
            localStorage.setItem(CHANNEL_OVERRIDES_KEY, JSON.stringify(channelOverrides));
            localStorage.setItem(CHANNEL_LOGO_STORAGE_KEY, JSON.stringify(channelLogo));
          } catch {}

          try {
            if (!isPublicViewerTab()) {
              await fetch('/api/channels/state', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'save_branding',
                  clientId: tabClientIdRef.current,
                  networkBranding: currentBranding,
                  operatorConfig: currentOp,
                  channelOverrides,
                  channelLogo,
                }),
              });
            }
          } catch {}

          if (currentUser) {
            try {
              const safeCloudNetLogo =
                currentBranding.networkLogoUrl &&
                !currentBranding.networkLogoUrl.startsWith('data:') &&
                currentBranding.networkLogoUrl.length <= 500
                  ? currentBranding.networkLogoUrl
                  : '/assets/branding/bookkaaro-network-logo.png';
              const safeCloudIcon =
                currentBranding.networkIconUrl &&
                !currentBranding.networkIconUrl.startsWith('data:') &&
                currentBranding.networkIconUrl.length <= 500
                  ? currentBranding.networkIconUrl
                  : '/assets/branding/bookkaaro-network-logo.png';
              const safeCloudBanner =
                currentBranding.showcaseBannerUrl &&
                !currentBranding.showcaseBannerUrl.startsWith('data:') &&
                currentBranding.showcaseBannerUrl.length <= 500
                  ? currentBranding.showcaseBannerUrl
                  : '';
              await setDoc(
                doc(db, 'network_branding', 'primary'),
                {
                  brandId: 'primary',
                  networkName: (currentBranding.networkName || 'Book Kaaro TV Network').slice(0, 120),
                  tagline: (currentBranding.tagline || '').slice(0, 200),
                  networkLogoUrl: safeCloudNetLogo,
                  networkIconUrl: safeCloudIcon,
                  ...(safeCloudBanner ? { showcaseBannerUrl: safeCloudBanner } : {}),
                  channelLogoBug: channelLogo,
                  operatorConfig: {
                    operatorName: currentOp.operatorName,
                    appShortName: currentOp.appShortName,
                    accentTheme: currentOp.accentTheme,
                    customViewerDomain: currentOp.customViewerDomain,
                    enableAdsOnAllChannels: currentOp.enableAdsOnAllChannels,
                    defaultChannelId: currentOp.defaultChannelId,
                  },
                  updatedAt,
                },
                { merge: true }
              );
              await Promise.all(
                channels.slice(0, 10).map((ch) => {
                  const safeChLogo =
                    ch.logoUrl && !ch.logoUrl.startsWith('data:') ? ch.logoUrl.slice(0, 500) : '';
                  return setDoc(
                    doc(db, 'broadcast_channels', ch.channelId),
                    {
                      channelId: ch.channelId,
                      channelNumber: ch.channelNumber,
                      channelName: (ch.channelName || '').slice(0, 120),
                      callSign: (ch.callSign || '').slice(0, 32),
                      resolution: (ch.resolution || '1080p HD').slice(0, 32),
                      category: (ch.category || '').slice(0, 100),
                      logoUrl: safeChLogo,
                      updatedAt,
                    },
                    { merge: true }
                  );
                })
              );
            } catch (err) {
              console.warn('Firestore save branding notice:', err);
            }
          }
          return true;
        },
        onAirGraphic,
        triggerOnAirGraphic,
        takeGraphicOffAir,
        onAirPresets,
        addOnAirPreset,
        updateOnAirPreset,
        deleteOnAirPreset,
        adEngineConfig,
        updateAdEngineConfig,
        adEngineCountdownSeconds,
        fireAdEngineSpotNow,
        adCampaigns,
        addAdCampaign,
        updateAdCampaign,
        deleteAdCampaign,
        triggerCampaignNow,
        tvChannelLogs,
        addTvChannelLog,
        clearTvChannelLogs,
        replayTvLogEntry,
        operatorPlatform,
        refreshOperatorPlatform,
        subscriberSession,
        subscriberDeviceId,
        signInSubscriber,
        signOutSubscriber,
        checkChannelEntitlement: (channelId: string, category?: string) => {
          const drmInfo = operatorPlatform.channelDrmMap?.[channelId];
          if (drmInfo?.blackoutActive) {
            return {
              allowed: false,
              reason: 'BLACKOUT' as const,
              broadcasterName: drmInfo.broadcasterName,
            };
          }
          if (!operatorPlatform.enforceCasTokenAuth) {
            return { allowed: true };
          }
          const matchesBouquet = (b: SubscriptionBouquet): boolean => {
            if (b.isAllAccess) return true;
            if (b.includedCategories.some((c) => c.toUpperCase() === 'ALL')) return true;
            if (b.includedChannelIds.includes(channelId)) return true;
            if (category) {
              const catLower = category.trim().toLowerCase();
              const baseCat = catLower.split('·')[0].trim();
              if (
                b.includedCategories.some((c) => {
                  const cl = c.trim().toLowerCase();
                  return cl === catLower || cl === baseCat;
                })
              ) {
                return true;
              }
            }
            return false;
          };
          const fta = operatorPlatform.bouquets.find((b) => b.isDefaultFree);
          if (fta && matchesBouquet(fta)) {
            return { allowed: true };
          }
          const matchingPaid = operatorPlatform.bouquets
            .filter((b) => !b.isDefaultFree && matchesBouquet(b))
            .sort((a, b) => a.monthlyPriceInr - b.monthlyPriceInr);
          const requiredBouquet =
            matchingPaid[0] ||
            operatorPlatform.bouquets.find((b) => b.isAllAccess) ||
            operatorPlatform.bouquets[operatorPlatform.bouquets.length - 1];

          if (!subscriberSession) {
            return { allowed: false, reason: 'CAS_LOGIN_REQUIRED' as const, requiredBouquet };
          }
          if (
            subscriberSession.subscriber.status !== 'active' ||
            subscriberSession.subscriber.expiresAt <= Date.now()
          ) {
            return { allowed: false, reason: 'SUBSCRIPTION_EXPIRED' as const, requiredBouquet };
          }
          const userBouquets = operatorPlatform.bouquets.filter((b) =>
            subscriberSession.subscriber.bouquetIds.includes(b.id)
          );
          if (userBouquets.some(matchesBouquet)) {
            return { allowed: true };
          }
          return { allowed: false, reason: 'BOUQUET_REQUIRED' as const, requiredBouquet };
        },
        appendCasTokenToUrl: (rawUrl: string, channelId?: string) => {
          if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
          const isInternalHls =
            rawUrl.startsWith('/api/channels/') ||
            rawUrl.startsWith('/api/proxy/hls') ||
            rawUrl.startsWith('/api/ssai/');
          if (!isInternalHls) return rawUrl;
          try {
            const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
            const parsed = new URL(rawUrl, origin);
            if (channelId && rawUrl.startsWith('/api/proxy/hls') && !parsed.searchParams.has('channelId')) {
              parsed.searchParams.set('channelId', channelId);
            }
            if (subscriberSession?.token) {
              parsed.searchParams.set('token', subscriberSession.token);
            }
            return `${parsed.pathname}${parsed.search}${parsed.hash}`;
          } catch {
            return rawUrl;
          }
        },
      }}
    >
      {children}
    </BroadcastContext.Provider>
  );
};

export function useBroadcast(): BroadcastContextType {
  const context = useContext(BroadcastContext);
  if (!context) {
    throw new Error('useBroadcast must be used within a BroadcastProvider');
  }
  return context;
}

export function useBroadcastOptional(): BroadcastContextType | null {
  return useContext(BroadcastContext);
}
