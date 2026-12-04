'use client';

import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Radio,
  Activity,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  Eye,
  EyeOff,
  LayoutGrid,
  Check,
  Tv,
  Settings,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  ChevronDown,
  X,
  Play,
  Pause,
  FastForward,
  Rewind,
  Sparkles,
  Layout,
  HardDrive,
  AlertTriangle,
  RotateCcw,
  Terminal,
  Loader2,
  Gauge,
  Info,
  ShieldAlert,
  Clock,
  ExternalLink,
  Cpu,
  Monitor,
  Wifi,
  Zap,
  Share2,
  Video,
  RotateCw,
  PictureInPicture2,
  ArrowUpLeft,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ListVideo,
  Search,
  Move,
  History,
} from 'lucide-react';
import { useBroadcastOptional } from '../context/BroadcastContext';
import { ResilientChannelLogo } from './ChannelBrandIcon';
import { ChannelOnAirOverlays } from './ChannelOnAirOverlays';
import { TvAdAndLogStudio } from './TvAdAndLogStudio';
import { getDriveMediaPlaybackUrl } from '../services/googleDriveService';
import { AdCampaignDisplayMode, HlsLevelInfo, HlsFragmentMetric, TickerItem } from '../types/broadcast';
import { doesAdTargetChannel } from '../utils/adCampaignScheduler';
import { BroadcastLogger } from '../services/broadcastLogger';
import {
  attachHlsAuditListeners,
  attachVideoAuditListeners,
  buildYouTubeEmbedUrl,
  StreamAuditService,
} from '../services/streamAuditService';
import { getStoredMediaBlob } from '../services/mediaStorageService';
import { SAMPLE_STREAMS } from '../data/mockBroadcastData';
import {
  DEFAULT_AD_VIDEO_URL,
  isInvalidOrSlateAdUrl,
} from '../data/adInventory';
import {
  extractYouTubeVideoId,
  getYouTubeEmbedUrl,
  VERIFIED_YOUTUBE_FEEDS,
  loadYouTubeIframeApi,
  YouTubePlayerInstance,
} from '../utils/youtube';
import {
  runMediaCapabilitiesDiagnostics,
  MediaCapabilitiesReport,
} from '../utils/mediaCapabilitiesDiagnostics';
import { buildMediaProxyUrl, isHlsStreamUrl, resolvePlayableHlsUrl, unwrapHlsProxyUrl } from '../utils/streamUrl';
import { FREE_DIGITAL_CHANNELS, getPlayableFreeChannelUrl } from '../data/freeChannelsCatalog';
import {
  attachSmoothAbrStallGuard,
  createAdaptiveHlsConfig,
  createMediaErrorRecoveryHandler,
  detectNetworkSpeedTier,
  isUltraSlowConnection,
  resetVideoElementForHls,
  resolveAutoLevelCapByHeight,
} from '../utils/hlsConfig';
import {
  BroadcastAudioGainController,
  AudioGainMetrics,
  AudioNormPreset,
  loadSavedAudioNormPreset,
} from '../utils/audioGainControl';
import {
  getActiveFullscreenElement,
  requestElementFullscreen,
  exitDocumentFullscreen,
  lockLandscapeOrientation,
  unlockOrientation,
  addFullscreenChangeListener,
} from '../utils/fullscreen';
import {
  computeProgramTiming,
  findPrefixChannelMatches,
  loadRecentChannelHistory,
  pushRecentChannelHistory,
  resolveChannelByNumericInput,
  saveRecentChannelHistory,
} from '../utils/channelRemote';

function isImageCreativeUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:image/')) return true;
  if (trimmed.includes('/api/media/image/')) return true;
  const cleanPath = trimmed.split('?')[0].split('#')[0].toLowerCase();
  return /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(cleanPath);
}

function isSameOriginMediaUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:')) return false;
  if (trimmed.startsWith('/')) return true;
  if (typeof window !== 'undefined') {
    try {
      return new URL(trimmed).origin === window.location.origin;
    } catch {
      return false;
    }
  }
  return false;
}

export interface SportsScoreboard {
  homeTeam: string;
  awayTeam: string;
  homeScore: number;
  awayScore: number;
  timeElapsed: string;
}

export interface CameraAngleFeed {
  id: string;
  name: string;
  label: string;
  description: string;
  streamUrl: string;
}

export interface TVPlayerProps {
  streamUrl?: string;
  isLiveSports?: boolean;
  sportsData?: SportsScoreboard;
  tickerMessages?: string[];
  initialShowTicker?: boolean;
  externalShowTicker?: boolean;
  publicViewerMode?: boolean;
  autoPlay?: boolean;
  enableMultiView?: boolean;
  cameraFeeds?: CameraAngleFeed[];
  onBitrateChange?: (bitrateKbps: number) => void;
  hideSlotPlaceholder?: boolean;
  suspended?: boolean;
  onDockToMainPlayer?: () => void;
  externalIsFullscreen?: boolean;
  externalIsLandscape?: boolean;
  onRequestExitExternalFullscreen?: () => void;
  onRequestEnterExternalFullscreen?: () => void;
  onRequestEnterExternalLandscape?: () => void;
  onChannelSwitched?: (channelId: string) => void;
}

// Preset Pool of Secondary Live Feeds (HLS, 4K MP4, and YouTube Live)
export const AVAILABLE_HLS_FEEDS: CameraAngleFeed[] = [
  {
    id: 'cam-pgm',
    name: 'Master Program (PGM)',
    label: 'CAM 1 · PGM MAIN',
    description: 'Director Master Playout Cut & Primary Audio Line',
    streamUrl: SAMPLE_STREAMS.SPORTS_LIVE,
  },
  {
    id: 'cam-tactical',
    name: 'Tactical High-Cam',
    label: 'CAM 2 · TACTICAL HIGH',
    description: 'Wide Pitch / Court Overhead Formation & Defensive Structure',
    streamUrl: SAMPLE_STREAMS.VOD_HLS_SAMPLE,
  },
  {
    id: 'cam-bench',
    name: 'Sideline & Bench ISO',
    label: 'CAM 3 · SIDELINE ISO',
    description: 'Bench Reactions, Manager Coaching Zone & Substitution Tracking',
    streamUrl: SAMPLE_STREAMS.FOUR_K_UHD_SAMPLE,
  },
  {
    id: 'cam-drone',
    name: 'In-Goal / Drone Telemetry',
    label: 'CAM 4 · DRONE / REF',
    description: 'Aerial Wire-Cam & Isolated Goalmouth Telemetry',
    streamUrl: SAMPLE_STREAMS.LIVE_STREAM_SIMULATION,
  },
  {
    id: 'cam-reverse',
    name: 'Reverse Stadium Endzone',
    label: 'CAM 5 · REVERSE ANGLE',
    description: 'Opposite Side Pitch View & Goal-Line Perspective',
    streamUrl: SAMPLE_STREAMS.SPORTS_LIVE,
  },
  {
    id: 'cam-press',
    name: 'Press Box / Studio Feed',
    label: 'CAM 6 · STUDIO / DESK',
    description: 'Commentary Booth Ingest & Halftime Analyst Room',
    streamUrl: SAMPLE_STREAMS.TECH_PODCAST,
  },
  {
    id: 'cam-yt-iss',
    name: 'DW Global News Live (YouTube)',
    label: 'CAM 7 · YT LIVE NEWS',
    description: 'Direct YouTube Ingest: 24/7 verified embeddable global live stream',
    streamUrl: 'https://www.youtube.com/watch?v=LuKwFajn37U',
  },
  {
    id: 'cam-yt-bloomberg',
    name: 'Book Kaaro Studio Live (YouTube Ingest)',
    label: 'CAM 8 · YT LIVE',
    description: 'Direct YouTube Ingest: Book Kaaro TV Network 24/7 Live broadcast',
    streamUrl: 'https://www.youtube.com/watch?v=RyUoz0-hRLk',
  },
  {
    id: 'cam-yt-google',
    name: '24/7 Tech Radio Live (YouTube)',
    label: 'CAM 9 · YT GLOBAL',
    description: 'Direct YouTube Ingest: 24/7 verified embeddable live radio stream',
    streamUrl: 'https://www.youtube.com/watch?v=4xDzrJKXOOY',
  },
];

// Initial Default Feeds for the Multi-View Grid (up to 8 slots)
const DEFAULT_QUAD_SELECTION: string[] = [
  'cam-pgm',
  'cam-tactical',
  'cam-bench',
  'cam-drone',
  'cam-reverse',
  'cam-press',
  'cam-yt-iss',
  'cam-yt-bloomberg',
];

export const TVPlayer: React.FC<TVPlayerProps> = ({
  streamUrl: propStreamUrl,
  isLiveSports: propIsLiveSports,
  sportsData: propSportsData,
  tickerMessages: propTickerMessages,
  initialShowTicker = true,
  externalShowTicker,
  publicViewerMode = false,
  autoPlay = true,
  enableMultiView = true,
  cameraFeeds: propCameraFeeds,
  onBitrateChange,
  hideSlotPlaceholder = false,
  suspended = false,
  onDockToMainPlayer,
  externalIsFullscreen = false,
  externalIsLandscape = false,
  onRequestExitExternalFullscreen,
  onRequestEnterExternalFullscreen,
  onRequestEnterExternalLandscape,
  onChannelSwitched,
}) => {
  const context = useBroadcastOptional();
  const viewingMode = context?.viewingMode ?? 'linear';
  const playout = context?.playout;
  const activeChannel = context?.activeChannel;
  const activeChannelId = context?.activeChannelId || 'apex-101';
  const channels = context?.channels ?? [];
  const channelAssignments = context?.channelAssignments ?? {};
  const assignVideoToChannel = context?.assignVideoToChannel;
  const setIsUploadModalOpen = context?.setIsUploadModalOpen;
  const selectedVodProgram = context?.selectedVodProgram ?? null;
  const tickerItems = context?.tickerItems ?? [];
  const activeTickerItems = context?.activeTickerItems ?? tickerItems;
  const tickerSpeed = context?.tickerSpeed ?? 'normal';
  const tickerFontSize = context?.tickerFontSize ?? 'large';
  const liveStudioStream = context?.liveStudioStream ?? null;
  const liveStudioChannelId = context?.liveStudioChannelId ?? null;
  const isLiveStudioBroadcasting = context?.isLiveStudioBroadcasting ?? false;
  const isLiveLoopbackActive = context?.isLiveLoopbackActive ?? false;
  const screenShareStream = context?.screenShareStream ?? null;
  const isScreenSharing = context?.isScreenSharing ?? false;
  const startScreenShare = context?.startScreenShare;
  const stopScreenShare = context?.stopScreenShare;
  const activeScte35Marker = context?.activeScte35Marker ?? null;
  const isScte35OverlayOpen = context?.isScte35OverlayOpen ?? false;
  const nonLinearAd = context?.nonLinearAd;
  const triggerNonLinearAd = context?.triggerNonLinearAd;
  const dismissNonLinearAd = context?.dismissNonLinearAd;
  const setIsFlashNewsModalOpen = context?.setIsFlashNewsModalOpen;
  const channelLogo = context?.channelLogo;
  const onAirGraphic = context?.onAirGraphic ?? null;
  const takeGraphicOffAir = context?.takeGraphicOffAir;
  const adEngineCountdownSeconds = context?.adEngineCountdownSeconds ?? null;

  // Non-Linear Ad, Custom Video Ingestion & Floating Fullscreen Studio Controls
  const [isAdMenuOpen, setIsAdMenuOpen] = useState<boolean>(false);
  const [isFloatingAdPanelOpen, setIsFloatingAdPanelOpen] = useState<boolean>(false);
  const [floatingAdPanelTab, setFloatingAdPanelTab] = useState<'engine' | 'manual' | 'logo' | 'log' | 'analytics'>('engine');
  const [isFloatingAdPanelMinimized, setIsFloatingAdPanelMinimized] = useState<boolean>(false);
  const [isCleanTvView, setIsCleanTvView] = useState<boolean>(false);
  const [isCustomInjectOpen, setIsCustomInjectOpen] = useState<boolean>(false);
  const [customInjectUrl, setCustomInjectUrl] = useState<string>('');
  const [customInjectTitle, setCustomInjectTitle] = useState<string>('');
  const [customInjectTargetChannel, setCustomInjectTargetChannel] = useState<string>(activeChannelId);

  // Non-intrusive Fullscreen / Landscape / Single-Screen Channel Switcher & Volume-Button Channel Control
  const [isFullscreenChannelDrawerOpen, setIsFullscreenChannelDrawerOpen] = useState<boolean>(false);
  const [fsDrawerSearch, setFsDrawerSearch] = useState<string>('');
  const [fsDrawerCategory, setFsDrawerCategory] = useState<string>('All');
  const [fsDrawerLimit, setFsDrawerLimit] = useState<number>(120);
  const [volKeysChangeChannel, setVolKeysChangeChannel] = useState<boolean>(true);
  const [recentChannelIds, setRecentChannelIds] = useState<string[]>(() => loadRecentChannelHistory());
  const [previousChannelId, setPreviousChannelId] = useState<string | null>(null);
  const [showProgramInfoHud, setShowProgramInfoHud] = useState<boolean>(false);
  const [numericDialDigits, setNumericDialDigits] = useState<string>('');
  const [isTuningStream, setIsTuningStream] = useState<boolean>(false);
  const [channelSwitchOsd, setChannelSwitchOsd] = useState<{
    channelNumber: string | number;
    channelName: string;
    logoUrl?: string;
    programTitle: string;
    hint?: string;
  } | null>(null);
  const osdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programInfoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const numericDialTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tuningSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Multi-View state: false = Single PGM View, true = Multi-View Grid
  const [isMultiView, setIsMultiView] = useState<boolean>(false);
  const [multiViewSlotCount, setMultiViewSlotCount] = useState<4 | 6 | 8>(4);
  const [activeAudioCamId, setActiveAudioCamId] = useState<string>('cam-pgm');
  
  // Custom selection of feeds for the 4 slots in the 2x2 grid
  const [selectedQuadFeedIds, setSelectedQuadFeedIds] = useState<string[]>(DEFAULT_QUAD_SELECTION);
  const [isFeedSelectorOpen, setIsFeedSelectorOpen] = useState<boolean>(false);
  const [activeSlotToConfigure, setActiveSlotToConfigure] = useState<number | null>(null);
  const [customStreamInput, setCustomStreamInput] = useState<string>('');
  const [customFeedName, setCustomFeedName] = useState<string>('');
  const [customFeeds, setCustomFeeds] = useState<CameraAngleFeed[]>([]);

  // Test feed override state (for testing sample feeds)
  const [testFeedOverride, setTestFeedOverride] = useState<string | null>(null);

  // Video Playback State (for VOD & Custom Uploaded Media)
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [volume, setVolume] = useState<number>(1);
  const [selectedRatio, setSelectedRatio] = useState<'auto' | '16:9' | '9:16' | '4:3' | '21:9'>('auto');
  const [detectedRatio, setDetectedRatio] = useState<'16:9' | '9:16' | '4:3' | '21:9'>('16:9');
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [showRatioSelector, setShowRatioSelector] = useState<boolean>(false);

  // Broadcast Audio Gain Control & Automatic Loudness Normalization
  const [audioNormPreset, setAudioNormPreset] = useState<AudioNormPreset>(() => loadSavedAudioNormPreset());
  const [showAudioGainPopover, setShowAudioGainPopover] = useState<boolean>(false);
  const [videoElementEpoch, setVideoElementEpoch] = useState<number>(0);
  const [audioGainMetrics, setAudioGainMetrics] = useState<AudioGainMetrics>({
    enabled: loadSavedAudioNormPreset() !== 'off',
    preset: loadSavedAudioNormPreset(),
    dspActive: false,
    inputDb: -24,
    currentGain: 1.0,
    gainDb: 0,
    compressionReductionDb: 0,
    targetDb: -18,
    channelCalibratedCount: 0,
  });
  const audioGainControllerRef = useRef<BroadcastAudioGainController | null>(null);

  // Dedicated BufferMonitor State to ensure video playback persistence during component re-renders
  const [bufferLevel, setBufferLevel] = useState<number>(0);
  const [bufferHealth, setBufferHealth] = useState<'optimal' | 'stable' | 'low' | 'stalled'>('optimal');
  const [isBufferStalled, setIsBufferStalled] = useState<boolean>(false);
  const [recoveryCount, setRecoveryCount] = useState<number>(0);
  const [isAudioOnlyTrackDetected, setIsAudioOnlyTrackDetected] = useState<boolean>(false);
  const persistentPlaybackTimeRef = useRef<number>(0);
  const lastLoadedUrlRef = useRef<string>('');
  const lastLoadedChannelIdRef = useRef<string>(activeChannelId);
  const waitDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userPausedRef = useRef<boolean>(false);
  const [streamRecoverEpoch, setStreamRecoverEpoch] = useState<number>(0);
  const [isUsingFallbackFeed, setIsUsingFallbackFeed] = useState<boolean>(false);
  const preloadedAdUrlsRef = useRef<Set<string>>(new Set());

  // 4K / 2160p High-Resolution Stream & Custom Buffer Configuration State
  const [is4KStreamDetected, setIs4KStreamDetected] = useState<boolean>(false);
  const [is4KLevelActive, setIs4KLevelActive] = useState<boolean>(false);
  const [hlsBufferConfig, setHlsBufferConfig] = useState<{
    maxBufferLength: number;
    maxMaxBufferLength: number;
    maxBufferSizeMB: number;
  }>({
    maxBufferLength: 30,
    maxMaxBufferLength: 60,
    maxBufferSizeMB: 60,
  });

  const channelPlayoutRevision = context?.channelPlayoutRevision ?? 0;

  // Browser Codec Capabilities Check for MSE / HTML5 video tag
  const codecSupport = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        mse: false,
        h264: true,
        hevc: false,
        vp9: false,
        av1: false,
      };
    }
    const testVideo = document.createElement('video');
    const MS = (window as any).MediaSource;
    const mseHevc = MS
      ? MS.isTypeSupported('video/mp4; codecs="hev1.1.6.L93.B0, mp4a.40.2"') ||
        MS.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0, mp4a.40.2"')
      : false;
    const nativeHevc = Boolean(
      testVideo.canPlayType('video/mp4; codecs="hevc, mp4a.40.2"') ||
      testVideo.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') ||
      testVideo.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"') ||
      testVideo.canPlayType('video/mp4; codecs="hev1"') ||
      testVideo.canPlayType('video/mp4; codecs="hvc1"')
    );
    const hevc = mseHevc || nativeHevc;
    return {
      mse: Boolean(MS),
      h264: !MS || MS.isTypeSupported('video/mp4; codecs="avc1.42E01E, mp4a.40.2"') || MS.isTypeSupported('video/mp4; codecs="avc1.640028, mp4a.40.2"'),
      hevc,
      vp9: MS ? MS.isTypeSupported('video/webm; codecs="vp9, opus"') : true,
      av1: MS ? MS.isTypeSupported('video/mp4; codecs="av01.0.08M.08, mp4a.40.2"') : false,
    };
  }, []);

  const slotAnchorRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const singleVideoRef = useRef<HTMLVideoElement>(null);
  const ytIframeRef = useRef<HTMLIFrameElement>(null);
  const ytPlayerRef = useRef<YouTubePlayerInstance | null>(null);
  
  // Refs for the 4 Multi-View video elements & HLS instances
  const multiVideoRefs = useRef<{ [key: string]: HTMLVideoElement | null }>({});
  const multiHlsRefs = useRef<{ [key: string]: Hls | null }>({});
  const singleHlsRef = useRef<Hls | null>(null);
  const fragLoadingTimesRef = useRef<Map<string, number>>(new Map());

  const [playbackEngine, setPlaybackEngine] = useState<'html5' | 'mse'>('html5');
  const [showCodecDiagnostics, setShowCodecDiagnostics] = useState<boolean>(false);
  const [mediaReport, setMediaReport] = useState<MediaCapabilitiesReport | null>(null);

  useEffect(() => {
    runMediaCapabilitiesDiagnostics()
      .then((rep) => setMediaReport(rep))
      .catch((err) => console.warn('Media capabilities check note:', err));
  }, []);

  // Picture-in-Picture (PiP) State: persists live video smoothly while browsing EPG Guide or VOD Catalog
  const [localPipActive, setLocalPipActive] = useState<boolean>(false);
  const setPipActive = useCallback(
    (active: boolean) => {
      if (context?.setIsPlayerPip) {
        context.setIsPlayerPip(active);
      } else {
        setLocalPipActive(active);
      }
    },
    [context]
  );
  const rawPipState = context ? context.isPlayerPip : localPipActive;
  const autoPipOnScroll = context?.autoPipOnScroll ?? true;
  const [isPipExpanded, setIsPipExpanded] = useState<boolean>(false);
  const [pipOffset, setPipOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const pipDragStartRef = useRef<{ pointerX: number; pointerY: number; origX: number; origY: number } | null>(null);
  const pipDismissedWhileScrolledRef = useRef<boolean>(false);

  // Stream Health Monitor Overlay State (Real-Time Bitrates, Frame Drops & Latency Telemetry)
  const [showStreamHealthMonitor, setShowStreamHealthMonitor] = useState<boolean>(false);
  const [showQualitySelector, setShowQualitySelector] = useState<boolean>(false);
  const [touchControlsVisible, setTouchControlsVisible] = useState<boolean>(false);
  const touchHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeTouchRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    isTracking: boolean;
    isHorizontal: boolean;
  } | null>(null);
  const [swipeGesturePreview, setSwipeGesturePreview] = useState<{
    direction: 'prev' | 'next';
    deltaPx: number;
    readyToSwitch: boolean;
    targetChannelNumber: string | number;
    targetChannelName: string;
    targetLogoUrl?: string;
  } | null>(null);
  const [isLandscapeMode, setIsLandscapeMode] = useState<boolean>(false);
  const [isViewportPortrait, setIsViewportPortrait] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const wasNativeFullscreenRef = useRef<boolean>(false);
  const onRequestExitExternalFullscreenRef = useRef(onRequestExitExternalFullscreen);
  onRequestExitExternalFullscreenRef.current = onRequestExitExternalFullscreen;
  const [lowBandwidthMode, setLowBandwidthMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('bookkaaro_low_bandwidth_v1');
        if (saved === 'true' || saved === 'false') return saved === 'true';
      } catch {}
    }
    return detectNetworkSpeedTier() === 'slow';
  });
  const [netDownlinkMbps, setNetDownlinkMbps] = useState<number>(() => {
    if (typeof navigator !== 'undefined' && (navigator as any).connection?.downlink) {
      return Number((navigator as any).connection.downlink) || 0;
    }
    return 0;
  });

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const conn = (navigator as any).connection;
    if (!conn || typeof conn.addEventListener !== 'function') return;
    const handleChange = () => {
      if (typeof conn.downlink === 'number') setNetDownlinkMbps(conn.downlink);
      const isSlowNow = detectNetworkSpeedTier() === 'slow' || isUltraSlowConnection();
      const hls = singleHlsRef.current;
      if (hls) {
        if (isSlowNow) {
          hls.config.maxBufferLength = 60;
          hls.config.maxMaxBufferLength = 150;
          if (hls.levels?.length && (context?.targetHlsManualLevel ?? -1) < 0) {
            const capIdx = resolveAutoLevelCapByHeight(hls.levels, 480);
            hls.autoLevelCapping = capIdx;
            if (hls.currentLevel > capIdx && capIdx >= 0) {
              hls.nextLevel = capIdx;
            }
          }
        } else if (!lowBandwidthMode && (context?.targetHlsManualLevel ?? -1) < 0) {
          hls.autoLevelCapping = -1;
        }
      }
    };
    conn.addEventListener('change', handleChange);
    return () => conn.removeEventListener('change', handleChange);
  }, [lowBandwidthMode, context?.targetHlsManualLevel]);
  const [playbackQualityStats, setPlaybackQualityStats] = useState<{
    totalFrames: number;
    droppedFrames: number;
    dropRatePercent: number;
    corruptedFrames: number;
  }>({
    totalFrames: 0,
    droppedFrames: 0,
    dropRatePercent: 0,
    corruptedFrames: 0,
  });
  const [telemetryHistory, setTelemetryHistory] = useState<
    Array<{
      timestamp: number;
      bitrateKbps: number;
      latencyMs: number;
      droppedFrames: number;
    }>
  >([]);

  const hlsDiagnosticsRef = useRef(context?.hlsDiagnostics);
  hlsDiagnosticsRef.current = context?.hlsDiagnostics;
  const hotSwitchRef = useRef(playout?.hotSwitch);
  hotSwitchRef.current = playout?.hotSwitch;
  const reportHlsDiagnosticsRef = useRef(context?.reportHlsDiagnostics);
  reportHlsDiagnosticsRef.current = context?.reportHlsDiagnostics;
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  const isHevcDetectedRef = useRef<boolean>(false);
  const lastReportedFrameStatsRef = useRef<{ total: number; dropped: number; corrupted: number }>({
    total: -1,
    dropped: -1,
    corrupted: -1,
  });

  // Real-time Frame Decodes & Drop Rate Telemetry Watcher (isolated from context deps to prevent re-render loops)
  useEffect(() => {
    const interval = setInterval(() => {
      if (suspendedRef.current) return;
      const video = singleVideoRef.current;
      if (!video) return;

      let total = 0;
      let dropped = 0;
      let corrupted = 0;

      if (typeof video.getVideoPlaybackQuality === 'function') {
        const quality = video.getVideoPlaybackQuality();
        total = quality.totalVideoFrames || 0;
        dropped = quality.droppedVideoFrames || 0;
        corrupted = quality.corruptedVideoFrames || 0;
      } else if ((video as any).webkitDecodedFrameCount !== undefined) {
        total = (video as any).webkitDecodedFrameCount || 0;
        dropped = (video as any).webkitDroppedFrameCount || 0;
      }

      const rate = total > 0 ? (dropped / total) * 100 : 0;
      const rateNum = Number(rate.toFixed(2));
      const prev = lastReportedFrameStatsRef.current;
      const statsChanged = prev.total !== total || prev.dropped !== dropped || prev.corrupted !== corrupted;

      if (statsChanged) {
        lastReportedFrameStatsRef.current = { total, dropped, corrupted };
        setPlaybackQualityStats({
          totalFrames: total,
          droppedFrames: dropped,
          dropRatePercent: rateNum,
          corruptedFrames: corrupted,
        });

        reportHlsDiagnosticsRef.current?.({
          totalFrames: total,
          droppedFrames: dropped,
          corruptedFrames: corrupted,
          dropRatePercent: rateNum,
          activeVideoCodec: isHevcDetectedRef.current
            ? 'HEVC / H.265 (Main 10 UHD)'
            : is4KLevelActive || is4KStreamDetected
            ? 'HEVC / H.264 4K UHD'
            : 'AVC / H.264 High Profile',
          activeAudioCodec: 'AAC-LC / 48kHz Stereo',
          isHevcDetected: isHevcDetectedRef.current || is4KStreamDetected,
          isAudioOnlyDetected: isAudioOnlyTrackDetected,
          hardwareDecoderPipeline: codecSupport.hevc
            ? 'GPU Hardware (NVDEC/VCN)'
            : isHevcDetectedRef.current
            ? 'Real-Time Faststart Transcode'
            : 'MSE Direct Hardware',
        });
      }

      // Update rolling telemetry history only when playing or stats panel is open
      if (!video.paused || showStreamHealthMonitor) {
        const currentBitrate = hlsDiagnosticsRef.current?.currentBitrateKbps || (is4KLevelActive ? 18500 : 4800);
        const currentLatency =
          hlsDiagnosticsRef.current?.lastFragmentLatencyMs ||
          (hotSwitchRef.current?.isActive ? hotSwitchRef.current.latencyMs : 85);

        setTelemetryHistory((prevHist) => [
          ...prevHist.slice(-15),
          {
            timestamp: Date.now(),
            bitrateKbps: currentBitrate,
            latencyMs: currentLatency,
            droppedFrames: dropped,
          },
        ]);
      }
    }, 1500);

    return () => clearInterval(interval);
  }, [is4KLevelActive, is4KStreamDetected, isAudioOnlyTrackDetected, codecSupport.hevc, showStreamHealthMonitor]);

  const rawActiveAdBreak = playout?.activeAdBreak ?? null;
  const globalAdsAll = Boolean(context?.operatorConfig?.enableAdsOnAllChannels);
  const isAdBreakActive = Boolean(
    rawActiveAdBreak && (globalAdsAll || doesAdTargetChannel(rawActiveAdBreak.targetChannelIds, activeChannelId))
  );
  const activeAdBreak = isAdBreakActive ? rawActiveAdBreak : null;

  const effectiveOnAirGraphic = useMemo(() => {
    if (!onAirGraphic || !onAirGraphic.isActive) return null;
    if (globalAdsAll) return onAirGraphic;
    return doesAdTargetChannel(onAirGraphic.targetChannelIds, activeChannelId) ? onAirGraphic : null;
  }, [onAirGraphic, globalAdsAll, activeChannelId]);

  const triggerQuickAdDisplayMode = useCallback(
    (mode: AdCampaignDisplayMode) => {
      const spot = context?.selectedAdCreative || context?.adInventory?.[0];
      const rawUrl = (spot?.videoUrl || '').trim();
      const resolvedUrl = isInvalidOrSlateAdUrl(rawUrl) ? DEFAULT_AD_VIDEO_URL : rawUrl;
      const isImg = isImageCreativeUrl(resolvedUrl);
      const dur = spot?.durationSeconds || 15;
      const adTitle = spot?.title || 'Book Kaaro Cloud Studio Sponsor';
      const advertiser = spot?.advertiser || 'Book Kaaro TV Network';

      if (mode === 'full_ad_break') {
        context?.injectScte35Cue?.({
          durationSeconds: dur,
          commandType: 'splice_insert',
          segmentationType: '0x34_provider_ad_start',
          segmentationTypeName: `Fullscreen Ad Break (${advertiser})`,
          adCreativeUrl: resolvedUrl,
          adTitle,
          advertiser,
          callToActionUrl: spot?.callToActionUrl,
          callToActionText: spot?.callToActionText,
          thumbnailUrl: spot?.thumbnailUrl || (isImg ? resolvedUrl : undefined),
          targetChannelIds: [activeChannelId],
        });
        setIsAdMenuOpen(false);
        return;
      }

      const overlayMediaUrl = isImg
        ? resolvedUrl
        : spot?.isCustom || mode === 'custom_image'
        ? resolvedUrl
        : spot?.thumbnailUrl || resolvedUrl;
      const overlayMediaType: 'image' | 'video' | 'none' = isImg
        ? 'image'
        : spot?.isCustom || mode === 'custom_image'
        ? 'video'
        : spot?.thumbnailUrl
        ? 'image'
        : resolvedUrl
        ? 'video'
        : 'none';

      context?.triggerOnAirGraphic?.(
        {
          mode,
          badgeLabel:
            mode === 'breaking_slate'
              ? 'BREAKING BULLETIN'
              : mode === 'top_banner'
              ? 'SPONSOR RIBBON'
              : mode === 'l_bar'
              ? 'SPONSOR L-BAR'
              : 'SPONSOR SPOTLIGHT',
          title: adTitle,
          subtitle: spot?.description || 'Sponsored broadcast placement',
          advertiser,
          promoCode: mode === 'corner_promo' ? 'KAARO4K' : mode === 'l_bar' ? 'STUDIO20' : undefined,
          ctaText: spot?.callToActionText || 'Learn More',
          ctaUrl: spot?.callToActionUrl || 'https://cloud.google.com/ai',
          mediaUrl: overlayMediaUrl,
          mediaType: overlayMediaType,
          accentColor: mode === 'breaking_slate' ? 'red' : mode === 'l_bar' ? 'blue' : 'amber',
          durationSeconds: dur,
          holdIndefinitely: false,
          targetChannelIds: [activeChannelId],
        },
        'manual'
      );
      setIsAdMenuOpen(false);
    },
    [activeChannelId, context]
  );

  const openFloatingAdStudio = useCallback(
    (tab: 'engine' | 'manual' | 'logo' | 'log' | 'analytics') => {
      setFloatingAdPanelTab(tab);
      setIsFloatingAdPanelMinimized(false);
      setIsFloatingAdPanelOpen(true);
      setIsAdMenuOpen(false);
    },
    []
  );

  const activeAdStreamUrl = useMemo(() => {
    if (!activeAdBreak) return null;
    const rawCandidate = (activeAdBreak.adCreativeUrl || context?.selectedAdCreative?.videoUrl || '').trim();
    if (isInvalidOrSlateAdUrl(rawCandidate)) {
      return DEFAULT_AD_VIDEO_URL;
    }
    if (publicViewerMode && rawCandidate.startsWith('blob:')) {
      return DEFAULT_AD_VIDEO_URL;
    }
    return resolvePlayableHlsUrl(rawCandidate, true);
  }, [activeAdBreak, context?.selectedAdCreative?.videoUrl, publicViewerMode]);

  const isImageAdBreak = Boolean(isAdBreakActive && activeAdStreamUrl && isImageCreativeUrl(activeAdStreamUrl));

  // Preload upcoming ad spot media smoothly before break begins so commercial cutover starts with 0ms freeze
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const candidateRaw =
      activeAdStreamUrl ||
      context?.selectedAdCreative?.videoUrl ||
      context?.adInventory?.[0]?.videoUrl ||
      '';
    const candidate = isInvalidOrSlateAdUrl(candidateRaw) ? DEFAULT_AD_VIDEO_URL : candidateRaw;
    const posterCandidate =
      activeAdBreak?.thumbnailUrl ||
      context?.selectedAdCreative?.thumbnailUrl ||
      context?.adInventory?.[0]?.thumbnailUrl ||
      '';

    const shouldPreload = Boolean(
      (adEngineCountdownSeconds !== null && adEngineCountdownSeconds > 0 && adEngineCountdownSeconds <= 10) ||
      activeAdBreak
    );
    if (!shouldPreload || !candidate || isHlsStreamUrl(candidate) || candidate.startsWith('blob:')) return;

    if (!preloadedAdUrlsRef.current.has(candidate)) {
      preloadedAdUrlsRef.current.add(candidate);
      if (isImageCreativeUrl(candidate)) {
        const img = new Image();
        img.src = candidate;
      } else {
        fetch(candidate, { mode: 'no-cors' }).catch(() => {});
      }
    }
    if (posterCandidate && !preloadedAdUrlsRef.current.has(posterCandidate)) {
      preloadedAdUrlsRef.current.add(posterCandidate);
      const img = new Image();
      img.src = posterCandidate;
    }
  }, [adEngineCountdownSeconds, activeAdBreak, activeAdStreamUrl, context?.selectedAdCreative, context?.adInventory]);

  // Main Stream URL calculation - strictly guarantees sync between channel selection, SCTE-35 ad breaks, and stream playback
  const streamUrl = useMemo(() => {
    // 0. Active SCTE-35 / Ad Engine Commercial Break takes top broadcast priority
    if (isAdBreakActive && activeAdStreamUrl) {
      return activeAdStreamUrl;
    }

    if (testFeedOverride) return testFeedOverride;

    // 1. In VOD Mode: play selected VOD program
    if (viewingMode === 'vod') {
      return (
        selectedVodProgram?.streamUrl ||
        playout?.activeStreamUrl ||
        SAMPLE_STREAMS.LIVE_STREAM_SIMULATION
      );
    }

    // 2. In Linear Live Mode:
    // A. Explicit prop streamUrl
    if (propStreamUrl) return propStreamUrl;

    // B. Check if current channel has an active assigned video (with normalized lookup)
    const chanKey = activeChannel?.channelId || activeChannelId || '';
    if (chanKey) {
      const numOnly = chanKey.replace(/\D/g, '');
      const assigned =
        channelAssignments[chanKey] ||
        channelAssignments[chanKey.replace('apex-', 'ch-')] ||
        channelAssignments[chanKey.replace('ch-', 'apex-')] ||
        channelAssignments[chanKey.replace('apex-', '')] ||
        (numOnly ? channelAssignments[numOnly] : undefined) ||
        (numOnly ? channelAssignments[`apex-${numOnly}`] : undefined) ||
        (numOnly ? channelAssignments[`ch-${numOnly}`] : undefined) ||
        (activeChannel?.channelNumber ? channelAssignments[String(activeChannel.channelNumber)] : undefined);
      if (assigned?.streamUrl) {
        return assigned.streamUrl;
      }
    }

    // C. Active Channel Current Program Stream from EPG Schedule (Live show first, then slot match)
    const now = Date.now();
    const currentProg =
      activeChannel?.programs?.find((p) => p.isLive) ||
      activeChannel?.programs?.find((p) => now >= p.startTime && now < p.endTime) ||
      activeChannel?.programs?.[0];

    if (currentProg?.streamUrl) {
      return currentProg.streamUrl;
    }

    // D. Hot-switch live feed if engaged
    if (playout?.hotSwitch?.isActive && playout?.activeStreamUrl) {
      return playout.activeStreamUrl;
    }

    // E. Playout Engine Stream
    if (playout?.activeStreamUrl) {
      return playout.activeStreamUrl;
    }

    return '/master_broadcast_feed.mp4';
  }, [
    isAdBreakActive,
    activeAdStreamUrl,
    testFeedOverride,
    propStreamUrl,
    viewingMode,
    channelPlayoutRevision,
    channelAssignments,
    playout?.activeStreamUrl,
    playout?.hotSwitch?.isActive,
    selectedVodProgram?.streamUrl,
    activeChannel,
    activeChannelId,
    activeChannel?.channelId,
    activeChannel?.channelNumber,
    activeChannel?.programs,
  ]);

  // Automatically clear test feed override when user switches channels, chooses a VOD program, or toggles viewingMode
  useEffect(() => {
    if (testFeedOverride) {
      setTestFeedOverride(null);
    }
  }, [activeChannelId, viewingMode, selectedVodProgram?.id, selectedVodProgram?.streamUrl]);

  const isLivePipeToken =
    streamUrl === 'stream://screen_live_stream' ||
    streamUrl === 'live-pipe' ||
    (streamUrl ? streamUrl.includes('screen_live_stream') : false);

  const isChannelDirectStream = Boolean(
    !isAdBreakActive &&
      viewingMode === 'linear' &&
      ((isScreenSharing && screenShareStream) || (isLiveStudioBroadcasting && liveStudioStream)) &&
      (isLivePipeToken || (liveStudioChannelId !== null && liveStudioChannelId === activeChannelId))
  );

  // Universal YouTube Video ID detection (supports watch, embed, shorts, live, and raw IDs)
  const youtubeVideoId = useMemo(() => {
    if (isChannelDirectStream) {
      return null;
    }
    return extractYouTubeVideoId(streamUrl);
  }, [streamUrl, isChannelDirectStream]);

  // Stable YouTube initial start offset (calculated once per video/channel to avoid continuous iframe reload flickers)
  const initialYouTubeStartTime = useMemo(() => {
    if (!youtubeVideoId) return 0;
    return Math.floor(context?.getChannelPlayoutTime?.(activeChannelId, 1800) ?? 0);
  }, [youtubeVideoId, activeChannelId]);

  // Google Drive File ID detection
  const googleDriveFileId = useMemo(() => {
    if (!streamUrl) return null;
    if (streamUrl.includes('drive.google.com')) {
      const match = streamUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || streamUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);
      return match ? match[1] : null;
    }
    return null;
  }, [streamUrl]);

  // Authorized direct Google Drive streaming blob (when authenticated)
  const [directDriveBlobUrl, setDirectDriveBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (googleDriveFileId && context?.googleAccessToken) {
      getDriveMediaPlaybackUrl(context.googleAccessToken, googleDriveFileId)
        .then((url) => {
          if (active) setDirectDriveBlobUrl(url);
        })
        .catch(() => {
          if (active) setDirectDriveBlobUrl(null);
        });
    } else {
      setDirectDriveBlobUrl(null);
    }
    return () => {
      active = false;
    };
  }, [googleDriveFileId, context?.googleAccessToken]);

  const rawPlayableUrl = directDriveBlobUrl || streamUrl;
  const isHevcDetected = useMemo(() => {
    if (!rawPlayableUrl) return false;
    const lower = rawPlayableUrl.toLowerCase();
    return (
      lower.includes('hevc') ||
      lower.includes('h265') ||
      lower.includes('.265') ||
      lower.includes('4k_hevc')
    );
  }, [rawPlayableUrl]);
  isHevcDetectedRef.current = isHevcDetected;

  const hasLocalDirectStream = isChannelDirectStream;

  const [remoteLiveFallbackUrl, setRemoteLiveFallbackUrl] = useState<string>(
    isLiveLoopbackActive ? '/api/stream/youtube/loopback/live.m3u8' : '/master_broadcast_feed.mp4'
  );

  useEffect(() => {
    if (!isLivePipeToken || hasLocalDirectStream) return;
    if (isLiveLoopbackActive) {
      setRemoteLiveFallbackUrl('/api/stream/youtube/loopback/live.m3u8');
    }
    let active = true;
    const checkLoopback = () => {
      fetch('/api/channels/state')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!active) return;
          if (data?.isLiveLoopbackActive && data?.loopbackHlsUrl) {
            setRemoteLiveFallbackUrl(data.loopbackHlsUrl);
          } else {
            setRemoteLiveFallbackUrl('/master_broadcast_feed.mp4');
          }
        })
        .catch(() => {
          if (active) setRemoteLiveFallbackUrl('/master_broadcast_feed.mp4');
        });
    };
    checkLoopback();
    const timer = setInterval(checkLoopback, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isLivePipeToken, hasLocalDirectStream, isLiveLoopbackActive]);

  const smartFailover = context?.smartFailover;
  const isSmartFailoverEngaged = Boolean(
    smartFailover?.isFailoverActive && viewingMode === 'linear' && !isAdBreakActive
  );

  // Route Smart Failover, Blackout Slate, HEVC 4K streams, or remote live-pipe tokens cleanly + attach CAS token
  const activePlayableUrl = useMemo(() => {
    const withToken = (candidate: string) =>
      context?.appendCasTokenToUrl ? context.appendCasTokenToUrl(candidate, activeChannelId) : candidate;

    if (viewingMode === 'linear' && activeChannelId) {
      const ent = context?.checkChannelEntitlement?.(activeChannelId, activeChannel?.category);
      if (ent && ent.reason === 'BLACKOUT') {
        return withToken('/api/hls-fallback/live.m3u8');
      }
    }

    if (isSmartFailoverEngaged && smartFailover?.backupType === 'backup_feed') {
      return withToken(smartFailover.backupStreamUrl || '/master_broadcast_feed.mp4');
    }
    if (!rawPlayableUrl) return '/master_broadcast_feed.mp4';
    if (isLivePipeToken && !hasLocalDirectStream) {
      return withToken(remoteLiveFallbackUrl || '/master_broadcast_feed.mp4');
    }
    if (isHevcDetected && !codecSupport.hevc) {
      if (rawPlayableUrl.startsWith('/api/stream/') && !rawPlayableUrl.includes('hevc-transcode')) {
        const filename = rawPlayableUrl.replace('/api/stream/', '');
        return `/api/stream/hevc-transcode/${filename}`;
      }
    }
    return withToken(rawPlayableUrl);
  }, [
    context,
    activeChannelId,
    activeChannel?.category,
    viewingMode,
    isSmartFailoverEngaged,
    smartFailover?.backupType,
    smartFailover?.backupStreamUrl,
    rawPlayableUrl,
    isLivePipeToken,
    hasLocalDirectStream,
    remoteLiveFallbackUrl,
    isHevcDetected,
    codecSupport.hevc,
  ]);

  useEffect(() => {
    if (!isSmartFailoverEngaged) return;
    setPlaybackError(null);
    setIsBufferStalled(false);
    if (smartFailover?.backupType === 'technical_slate' && singleVideoRef.current) {
      try {
        singleVideoRef.current.pause();
      } catch {}
    }
  }, [isSmartFailoverEngaged, smartFailover?.backupType]);

  // On-demand transcode optimizer state for videos with unsupported 4K/HEVC/10-bit video tracks
  const [isOptimizingVideo, setIsOptimizingVideo] = useState<boolean>(false);
  const handleAutoOptimizeCurrentVideo = useCallback(async () => {
    if (!activePlayableUrl) return;
    setIsOptimizingVideo(true);
    try {
      const resp = await fetch('/api/transcode-optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: activePlayableUrl }),
      });
      const data = await resp.json();
      if (data.success && data.optimizedUrl) {
        if (singleVideoRef.current) {
          singleVideoRef.current.src = data.optimizedUrl;
          singleVideoRef.current.load();
          singleVideoRef.current.play().catch(() => {});
        }
        setIsAudioOnlyTrackDetected(false);
        setPlaybackError(null);
      }
    } catch (err) {
      console.error('Failed to auto-optimize video:', err);
    } finally {
      setIsOptimizingVideo(false);
    }
  }, [activePlayableUrl]);

  // Combined pool of available feeds including uploaded videos & Free Digital/Sports channels!
  const allAvailableFeeds = useMemo(() => {
    const vodFeeds: CameraAngleFeed[] = (context?.vodCatalog || []).map((v, i) => ({
      id: `feed-vod-${v.id}`,
      name: `[Vault] ${v.title}`,
      label: `SLOT ${i + 9} · ${v.title.slice(0, 16)}`,
      description: `Uploaded Video: ${v.category} · ${v.durationMinutes}m`,
      streamUrl: v.streamUrl,
    }));

    const freeFeeds: CameraAngleFeed[] = FREE_DIGITAL_CHANNELS.map((ch) => ({
      id: `feed-free-${ch.id}`,
      name: ch.name,
      label: `CH ${ch.channelNumber} · ${ch.shortCode}`,
      description: `${ch.sportType || ch.category} · ${ch.resolution} · ${ch.description}`,
      streamUrl: getPlayableFreeChannelUrl(ch),
    }));

    const list = [...AVAILABLE_HLS_FEEDS, ...vodFeeds, ...freeFeeds, ...customFeeds];
    // Dynamic injection of current active program streamUrl into PGM MAIN
    return list.map((feed) => (feed.id === 'cam-pgm' ? { ...feed, streamUrl } : feed));
  }, [customFeeds, streamUrl, context?.vodCatalog]);

  // Selected feeds displayed in the Multi-View grid (supports 4, 6, or 8 slots)
  const cameraFeeds = useMemo(() => {
    if (propCameraFeeds && propCameraFeeds.length >= multiViewSlotCount) {
      return propCameraFeeds.slice(0, multiViewSlotCount);
    }
    const neededIds = selectedQuadFeedIds.slice(0, multiViewSlotCount);
    while (neededIds.length < multiViewSlotCount) {
      const nextFeed = allAvailableFeeds[neededIds.length % allAvailableFeeds.length];
      neededIds.push(nextFeed?.id || `fallback-${neededIds.length}`);
    }

    return neededIds.map((feedId, index) => {
      const found = allAvailableFeeds.find((f) => f.id === feedId);
      if (found) return found;
      return allAvailableFeeds[index % allAvailableFeeds.length];
    });
  }, [propCameraFeeds, selectedQuadFeedIds, allAvailableFeeds, multiViewSlotCount]);

  // Content type check
  const isLiveSports = useMemo(() => {
    if (propIsLiveSports !== undefined) return propIsLiveSports;
    const currentProg = viewingMode === 'linear' ? playout?.currentProgram : selectedVodProgram;
    return currentProg?.contentType === 'sports' || currentProg?.category?.toLowerCase().includes('sport');
  }, [propIsLiveSports, viewingMode, playout?.currentProgram, selectedVodProgram]);

  // Explicit Scoreboard Data (only shown if real external propSportsData or populated channel sportsData exists)
  const sportsData: SportsScoreboard | null = useMemo(() => {
    if (propSportsData) return propSportsData;
    const currentProg = viewingMode === 'linear' ? playout?.currentProgram : selectedVodProgram;
    if (currentProg?.sportsData?.teams?.home?.name && currentProg?.sportsData?.teams?.away?.name) {
      return {
        homeTeam: currentProg.sportsData.teams.home.name,
        awayTeam: currentProg.sportsData.teams.away.name,
        homeScore: currentProg.sportsData.score?.home ?? 0,
        awayScore: currentProg.sportsData.score?.away ?? 0,
        timeElapsed: currentProg.sportsData.timeElapsed || 'LIVE',
      };
    }
    return null;
  }, [propSportsData, viewingMode, playout?.currentProgram, selectedVodProgram]);

  // Rich Active Ticker Items (honors urgency, customColor, and persistent/one-time schedule filtering)
  const resolvedTickerItems = useMemo<TickerItem[]>(() => {
    const sourceList = activeTickerItems && activeTickerItems.length > 0 ? activeTickerItems : tickerItems;
    if (sourceList && sourceList.length > 0) {
      return sourceList;
    }
    if (propTickerMessages && propTickerMessages.length > 0) {
      return propTickerMessages.map((msg, idx) => ({
        id: `prop-ticker-${idx}`,
        category: 'BREAKING' as const,
        headline: msg,
        source: 'Network Wire',
        timestamp: 'LIVE',
      }));
    }
    return [
      {
        id: 'default-ticker-1',
        category: 'BREAKING' as const,
        headline: 'BOOK KAARO TV NETWORK: Real-time broadcast playout engine active',
        source: 'Master Control',
        timestamp: 'LIVE',
      },
    ];
  }, [activeTickerItems, tickerItems, propTickerMessages]);

  const tickerMarqueeClass = useMemo(() => {
    if (tickerSpeed === 'slow') return 'animate-ticker-slow';
    if (tickerSpeed === 'fast') return 'animate-ticker-fast';
    return 'animate-marquee';
  }, [tickerSpeed]);

  const tickerTextSizeClass = useMemo(() => {
    if (tickerFontSize === 'normal') return 'text-xs sm:text-sm font-semibold';
    if (tickerFontSize === 'jumbo') return 'text-sm sm:text-base md:text-lg font-extrabold';
    return 'text-xs sm:text-sm md:text-base font-bold';
  }, [tickerFontSize]);



  const [isMuted, setIsMuted] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showTicker, setShowTicker] = useState(initialShowTicker);
  useEffect(() => {
    if (typeof externalShowTicker === 'boolean') {
      setShowTicker(externalShowTicker);
    }
  }, [externalShowTicker]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [youtubeEmbedBlocked, setYoutubeEmbedBlocked] = useState<boolean>(false);
  const [isYtApiLoaded, setIsYtApiLoaded] = useState<boolean>(false);

  // Automated and manual Retry Playback handler with HTML5 ⇄ MSE pipeline switching
  const handleRetryPlayback = useCallback(async (forcedEngine?: 'html5' | 'mse') => {
    const video = singleVideoRef.current;
    if (!video || !activePlayableUrl) return;

    const nextEngine = forcedEngine || (playbackEngine === 'html5' ? 'mse' : 'html5');
    setPlaybackEngine(nextEngine);
    setPlaybackError(null);
    setIsAudioOnlyTrackDetected(false);
    setIsBufferStalled(false);

    BroadcastLogger.logVideo(
      'ENGINE_RETRY',
      `Playback retry initiated. Engaging engine: ${nextEngine.toUpperCase()}`,
      { url: activePlayableUrl, engine: nextEngine }
    );

    if (nextEngine === 'mse' && isHlsStreamUrl(activePlayableUrl) && Hls.isSupported()) {
      try {
        if (singleHlsRef.current) {
          singleHlsRef.current.destroy();
          singleHlsRef.current = null;
        }
        const hls = new Hls(
          createAdaptiveHlsConfig({ mode: 'single', lowBandwidthMode })
        );
        attachSmoothAbrStallGuard(hls, video);
        hls.loadSource(activePlayableUrl);
        hls.attachMedia(video);
        singleHlsRef.current = hls;
        video.muted = isMuted;
        await video.play().catch(() => {
          video.muted = true;
          setIsMuted(true);
          return video.play();
        });
        setIsPlaying(true);
        return;
      } catch (err: any) {
        console.warn('HLS MSE retry notice, falling back to HTML5:', err);
      }
    }

    // Direct HTML5 video tag fallback
    video.src = activePlayableUrl;
    video.load();
    video.muted = isMuted;
    video.play().then(() => setIsPlaying(true)).catch(() => {
      video.muted = true;
      setIsMuted(true);
      video.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    });
  }, [activePlayableUrl, isMuted, playbackEngine]);

  const ytMountContainerRef = useRef<HTMLDivElement>(null);

  // Reset embed blocked and playback error state when channel or stream changes
  useEffect(() => {
    setYoutubeEmbedBlocked(false);
    setPlaybackError(null);
  }, [activeChannelId, streamUrl, youtubeVideoId]);

  // Initialize & Manage YouTube IFrame API Player
  useEffect(() => {
    let isMounted = true;
    if (!youtubeVideoId) {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {}
        ytPlayerRef.current = null;
      }
      if (ytMountContainerRef.current) {
        ytMountContainerRef.current.innerHTML = '';
      }
      return;
    }

    loadYouTubeIframeApi().then(() => {
      if (!isMounted) return;
      setIsYtApiLoaded(true);

      const container = ytMountContainerRef.current;
      if (!container || !(window as any).YT || !(window as any).YT.Player) return;

      // If player instance already initialized and has loadVideoById, load new video id directly
      if (ytPlayerRef.current && typeof ytPlayerRef.current.loadVideoById === 'function') {
        try {
          ytPlayerRef.current.loadVideoById(youtubeVideoId);
          if (isMuted) ytPlayerRef.current.mute();
          else {
            ytPlayerRef.current.unMute();
            ytPlayerRef.current.setVolume(Math.round(volume * 100));
          }
          ytPlayerRef.current.playVideo();
          setIsPlaying(true);
          setYoutubeEmbedBlocked(false);
          return;
        } catch (e) {
          console.warn('Error reloading video in existing player instance, re-instantiating:', e);
          try {
            ytPlayerRef.current.destroy();
          } catch {}
          ytPlayerRef.current = null;
        }
      }

      // Clear any previous mount contents and create mount target node
      container.innerHTML = '';
      const mountNode = document.createElement('div');
      mountNode.className = 'w-full h-full';
      container.appendChild(mountNode);

      // Initialize fresh YT.Player with StreamAuditService hooks
      const ytAudit = StreamAuditService.createYouTubeApiAuditHandlers(
        `TVPlayer YT.Player (${activeChannelId})`,
        youtubeVideoId
      );
      try {
        const player = new (window as any).YT.Player(mountNode, {
          videoId: youtubeVideoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            mute: isMuted ? 1 : 0,
            controls: 1,
            enablejsapi: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            origin: typeof window !== 'undefined' ? window.location.origin : '',
            widget_referrer: typeof window !== 'undefined' ? window.location.origin : '',
          },
          events: {
            onReady: (evt: any) => {
              ytAudit.onReady(evt);
              if (!isMounted) return;
              ytPlayerRef.current = evt.target;
              if (isMuted) evt.target.mute();
              else {
                evt.target.unMute();
                evt.target.setVolume(Math.round(volume * 100));
              }
              evt.target.playVideo();
              setIsPlaying(true);
              setYoutubeEmbedBlocked(false);
            },
            onStateChange: (evt: any) => {
              ytAudit.onStateChange(evt);
              if (!isMounted) return;
              if (evt.data === 1) {
                setIsPlaying(true);
                setYoutubeEmbedBlocked(false);
              } else if (evt.data === 2) {
                setIsPlaying(false);
              }
            },
            onError: (evt: any) => {
              ytAudit.onError(evt);
              if (!isMounted) return;
              console.warn('[YouTube IFrame API Error]:', evt.data);
              // Error 150/101: Embedding disabled by video owner
              // Error 100: Video removed/not found
              // Error 2: Invalid parameter
              if (evt.data === 150 || evt.data === 101 || evt.data === 100) {
                setYoutubeEmbedBlocked(true);
              }
            },
          },
        });
        ytPlayerRef.current = player;
      } catch (err) {
        console.warn('YouTube IFrame API instantiation fallback note:', err);
      }
    });

    return () => {
      isMounted = false;
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {}
        ytPlayerRef.current = null;
      }
      if (ytMountContainerRef.current) {
        ytMountContainerRef.current.innerHTML = '';
      }
    };
  }, [youtubeVideoId, activeChannelId]);

  // Sync YouTube Player volume & mute states (with fallback gain normalization)
  useEffect(() => {
    if (youtubeVideoId && ytPlayerRef.current) {
      try {
        if (isMuted) {
          ytPlayerRef.current.mute();
        } else {
          ytPlayerRef.current.unMute();
          const normVol = audioGainControllerRef.current
            ? audioGainControllerRef.current.getNormalizedFallbackVolume(volume, false)
            : volume;
          ytPlayerRef.current.setVolume(Math.round(normVol * 100));
        }
      } catch {}
    }
  }, [isMuted, volume, youtubeVideoId, audioNormPreset, activeChannelId]);

  // Pause YouTube stream during SSAI Ad Breaks and resume on return
  useEffect(() => {
    if (youtubeVideoId && ytPlayerRef.current) {
      try {
        if (isAdBreakActive) {
          ytPlayerRef.current.pauseVideo();
        } else {
          ytPlayerRef.current.playVideo();
        }
      } catch {}
    }
  }, [isAdBreakActive, youtubeVideoId]);

  // Listen to YouTube postMessage event errors (codes 150/101/100/153) and auto-recover cleanly
  useEffect(() => {
    const handleWindowMessage = (e: MessageEvent) => {
      try {
        const origin = (e.origin || '').toLowerCase();
        if (!origin.includes('youtube.com') && !origin.includes('youtube-nocookie.com')) return;
        if (typeof e.data === 'string') {
          const data = JSON.parse(e.data);
          const errCode =
            data.event === 'infoDelivery' && data.info
              ? Number(data.info.error)
              : data.event === 'onError'
              ? Number(data.data ?? data.info)
              : NaN;
          if ([100, 101, 150, 153].includes(errCode)) {
            if (origin.includes('youtube-nocookie.com')) {
              // Retry once using standard youtube.com host before falling back
              setYoutubeEmbedBlocked(true);
            } else {
              setYoutubeEmbedBlocked(true);
            }
          }
        }
      } catch {}
    };
    window.addEventListener('message', handleWindowMessage);
    return () => window.removeEventListener('message', handleWindowMessage);
  }, []);

  // Reset blocked overlay when switching to a different YouTube video ID or channel
  useEffect(() => {
    setYoutubeEmbedBlocked(false);
  }, [youtubeVideoId, activeChannelId]);

  const togglePlay = useCallback(() => {
    if (youtubeVideoId && ytPlayerRef.current) {
      try {
        if (isPlaying) {
          userPausedRef.current = true;
          ytPlayerRef.current.pauseVideo();
          setIsPlaying(false);
        } else {
          userPausedRef.current = false;
          ytPlayerRef.current.playVideo();
          setIsPlaying(true);
        }
      } catch {}
      return;
    }
    if (!singleVideoRef.current) return;
    if (singleVideoRef.current.paused) {
      userPausedRef.current = false;
      singleVideoRef.current.play().then(() => setIsPlaying(true)).catch(() => {
        if (singleVideoRef.current) {
          singleVideoRef.current.muted = true;
          setIsMuted(true);
          singleVideoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
        }
      });
    } else {
      userPausedRef.current = true;
      singleVideoRef.current.pause();
      setIsPlaying(false);
    }
  }, [youtubeVideoId, isPlaying]);

  // Effective aspect ratio to render
  const effectiveAspectRatio = selectedRatio === 'auto' ? detectedRatio : selectedRatio;

  // BufferMonitor & Playback Tracking Handler
  const handleVideoTimeUpdate = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    setCurrentTime(v.currentTime);
    if (!isAdBreakActive) {
      persistentPlaybackTimeRef.current = v.currentTime;
    }

    // Sync continuous linear playout clock anchor for this active channel (skip during commercial breaks)
    if (!isAdBreakActive && context?.calibrateChannelPlayoutTime && v.currentTime > 0 && !v.paused) {
      context.calibrateChannelPlayoutTime(activeChannelId, v.currentTime, v.duration);
    }

    // BufferMonitor Real-Time Tracking
    if (v.buffered && v.buffered.length > 0) {
      let currentBufEnd = 0;
      for (let i = 0; i < v.buffered.length; i++) {
        if (v.buffered.start(i) <= v.currentTime && v.buffered.end(i) >= v.currentTime) {
          currentBufEnd = v.buffered.end(i) - v.currentTime;
          break;
        }
      }
      const levelSec = Math.round(currentBufEnd * 10) / 10;
      setBufferLevel(levelSec);
      if (levelSec > 10) setBufferHealth('optimal');
      else if (levelSec > 3) setBufferHealth('stable');
      else if (levelSec > 0.5) setBufferHealth('low');
      else setBufferHealth('stalled');
    }

    // Audio-only track detection (decoder renders audio but video is black/0-width due to HEVC/10-bit/4K hardware decode failure)
    if (v.videoWidth === 0 && !v.paused && v.currentTime > 0.8) {
      if (!isAudioOnlyTrackDetected) {
        setIsAudioOnlyTrackDetected(true);
        BroadcastLogger.logVideo(
          'AUDIO_ONLY_DETECTED',
          'Video element decoded audio, but videoWidth is 0 (hardware decode / codec incompatibility). Auto-triggering transcode fallback.',
          { currentTime: v.currentTime, activeUrl: activePlayableUrl },
          'warn'
        );
        // If it is an uploaded file or non-HLS source, immediately trigger auto-transcode optimization
        if (activePlayableUrl && (activePlayableUrl.includes('/api/stream/') || activePlayableUrl.includes('.mp4'))) {
          handleAutoOptimizeCurrentVideo();
        }
      }
    } else if (v.videoWidth > 0 && isAudioOnlyTrackDetected) {
      setIsAudioOnlyTrackDetected(false);
      BroadcastLogger.logVideo(
        'VIDEO_TRACK_RESTORED',
        `Video track restored with dimensions: ${v.videoWidth}x${v.videoHeight}.`,
        { width: v.videoWidth, height: v.videoHeight },
        'success'
      );
    }
  };

  // Automated Playback Error Recovery Handler (with HTML5 ⇄ MSE failover and auto-transcode)
  const handleVideoError = useCallback(
    (e: React.SyntheticEvent<HTMLVideoElement, Event>) => {
      const v = e.currentTarget;
      const errCode = v.error?.code;
      const errMsg = v.error?.message || 'Media decode or network failure';

      // Case 0: If a custom commercial spot URL fails during an active ad break, recover to verified ad spot
      if (isAdBreakActive && !isImageAdBreak) {
        if (v.dataset.adFallbackApplied !== '1') {
          v.dataset.adFallbackApplied = '1';
          BroadcastLogger.logRecovery(
            'AD_CREATIVE_FAILOVER',
            `Commercial spot failed to load (${activePlayableUrl}). Recovering to verified sponsor spot ${DEFAULT_AD_VIDEO_URL}.`
          );
          v.src = DEFAULT_AD_VIDEO_URL;
          v.load();
          v.play().catch(() => {
            v.muted = true;
            setIsMuted(true);
            v.play().catch(() => {});
          });
          setPlaybackError(null);
          return;
        }
      }

      context?.reportChannelHealth?.(activeChannelId, {
        status: 'ERROR',
        rawHealth: 'error',
        reason: errMsg,
      });

      BroadcastLogger.logVideo(
        'PLAYBACK_ERROR',
        `HTML5 Video error: code=${errCode} (${errMsg}). Stream URL: ${activePlayableUrl}`,
        { code: errCode, message: errMsg, activeUrl: activePlayableUrl },
        'warn'
      );

      // Case 1: Direct Google Drive blob stream failed
      if (directDriveBlobUrl) {
        BroadcastLogger.logRecovery(
          'DRIVE_IFRAME_FAILOVER',
          'Direct Google Drive blob stream decode error (code 4). Automatically falling back to Google Drive embed player.'
        );
        try {
          URL.revokeObjectURL(directDriveBlobUrl);
        } catch {}
        setDirectDriveBlobUrl(null);
        setPlaybackError(null);
        return;
      }

      // Case 2: Blob URL format error (e.g. revoked blob across reload or unsupported container)
      if (activePlayableUrl?.startsWith('blob:')) {
        BroadcastLogger.logRecovery(
          'BLOB_FORMAT_FAILOVER',
          'Stream blob encountered format/revocation error (code 4). Checking IndexedDB vault.',
          { failedUrl: activePlayableUrl }
        );

        const targetProgram = context?.selectedVodProgram || context?.playout?.currentProgram;
        void (async () => {
          try {
            const recovered = await getStoredMediaBlob(
              targetProgram?.id || targetProgram?.title || activePlayableUrl,
              [targetProgram?.title, targetProgram?.serverStreamUrl, activeChannelId, activePlayableUrl]
            );
            if (recovered?.blob && singleVideoRef.current) {
              const freshUrl = URL.createObjectURL(recovered.blob);
              if (freshUrl !== activePlayableUrl) {
                singleVideoRef.current.dataset.recoveredBlobUrl = freshUrl;
                singleVideoRef.current.src = freshUrl;
                singleVideoRef.current.load();
                singleVideoRef.current.play().catch(() => {});
                if (viewingMode === 'linear' && targetProgram) {
                  context?.assignVideoToChannel?.(
                    activeChannelId,
                    {
                      ...targetProgram,
                      id: recovered.id || targetProgram.id,
                      streamUrl: freshUrl,
                    },
                    false
                  );
                }
                setPlaybackError(null);
                return;
              }
            }
          } catch {}

          // If this item has a durable serverStreamUrl, switch to that before falling back
          const serverBackup = targetProgram?.serverStreamUrl;
          if (serverBackup && singleVideoRef.current && !serverBackup.startsWith('blob:')) {
            singleVideoRef.current.src = resolvePlayableHlsUrl(serverBackup, true);
            singleVideoRef.current.load();
            singleVideoRef.current.play().catch(() => {});
            setPlaybackError(null);
            return;
          }

          if (viewingMode === 'linear') {
            playout?.recoverStream?.();
            setPlaybackError('Local browser video expired. Re-upload or assign a persistent server URL.');
          } else {
            setPlaybackError('Local browser video expired. Please re-select the file.');
          }
        })();
        return;
      }

      // Case 2b: Standard HTML5 video decoding error (code 3 or 4) on local/uploaded MP4/WebM - Auto-switch to MSE pipeline
      if (playbackEngine === 'html5' && codecSupport.mse && !isHlsStreamUrl(activePlayableUrl) && isSameOriginMediaUrl(activePlayableUrl)) {
        BroadcastLogger.logRecovery(
          'MSE_AUTO_FAILOVER',
          'Standard HTML5 decode error (code 3/4). Auto-switching to MSE (Media Source Extensions) pipeline...'
        );
        handleRetryPlayback('mse');
        return;
      }

      // Case 2c: Uploaded server MP4 decode error - auto-optimize to universal 8-bit H.264
      if ((errCode === 3 || errCode === 4) && activePlayableUrl && activePlayableUrl.includes('/api/stream/')) {
        BroadcastLogger.logRecovery(
          'AUTO_TRANSCODE_FAILOVER',
          'Hardware decoding failed (Code 3/4). Automatically dispatching universal H.264 transcoding optimizer...'
        );
        setPlaybackError('Incompatible video codec detected. Auto-optimizing video to universal H.264...');
        handleAutoOptimizeCurrentVideo();
        return;
      }

      // Case 3: Preserve assigned URL & auto-retry seamlessly before falling back to backup loop on low internet
      const isDefaultSample =
        !activePlayableUrl ||
        activePlayableUrl === '/master_broadcast_feed.mp4' ||
        isLivePipeToken;

      if (!isDefaultSample && singleVideoRef.current) {
        const vid = singleVideoRef.current;
        const retries = Number(vid.dataset.html5Retries || '0');
        if (vid.dataset.mutedRetried !== '1') {
          vid.dataset.mutedRetried = '1';
          vid.muted = true;
          setIsMuted(true);
          vid.play().then(() => setPlaybackError(null)).catch(() => {});
          return;
        }
        if (retries < 3) {
          vid.dataset.html5Retries = String(retries + 1);
          setTimeout(() => {
            if (!singleVideoRef.current) return;
            try {
              singleVideoRef.current.src = activePlayableUrl;
              singleVideoRef.current.load();
              singleVideoRef.current.play().catch(() => {});
            } catch {}
          }, 1200 * (retries + 1));
          return;
        }
        setIsUsingFallbackFeed(true);
        setPlaybackError(null);
        vid.src = SAMPLE_STREAMS.UNIVERSAL_FALLBACK_MP4;
        vid.load();
        vid.play().catch(() => {});
        return;
      }

      setPlaybackError(null);
      setTimeout(() => {
        if (singleVideoRef.current) {
          singleVideoRef.current.src = '/master_broadcast_feed.mp4';
          singleVideoRef.current.load();
          singleVideoRef.current.play().catch(() => {});
        }
      }, 1500);
    },
    [
      activePlayableUrl,
      directDriveBlobUrl,
      viewingMode,
      playout,
      playbackEngine,
      codecSupport,
      handleRetryPlayback,
      handleAutoOptimizeCurrentVideo,
      isAdBreakActive,
      isImageAdBreak,
      isLivePipeToken,
      activeChannelId,
    ]
  );

  // -----------------------------------------------------------------
  // 1. Single View Universal Media Engine (HLS, HTML5 MP4/WebM, Live Studio)
  // -----------------------------------------------------------------
  useEffect(() => {
    if (isMultiView && !isAdBreakActive) return;

    const video = singleVideoRef.current;
    if (!video) return;

    if (suspended) {
      if (singleHlsRef.current) {
        try {
          singleHlsRef.current.destroy();
        } catch {}
        singleHlsRef.current = null;
      }
      resetVideoElementForHls(video);
      lastLoadedUrlRef.current = '';
      setIsPlaying(false);
      return;
    }

    setPlaybackError(null);
    video.loop = isAdBreakActive;

    // Case A: In-Browser Live Studio or Live Screen Share Transmission is Active on this channel (paused during SCTE-35 breaks)
    const directLiveStream = isChannelDirectStream
      ? (isScreenSharing && screenShareStream) || (isLiveStudioBroadcasting && liveStudioStream) || null
      : null;
    if (directLiveStream) {
      if (singleHlsRef.current) {
        try {
          singleHlsRef.current.destroy();
        } catch {}
        singleHlsRef.current = null;
      }
      if (video.srcObject !== directLiveStream) {
        video.srcObject = directLiveStream;
      }
      video.muted = isMuted;
      video.play().catch(() => setIsPlaying(false));
      lastLoadedUrlRef.current = '';
      lastLoadedChannelIdRef.current = activeChannelId;
      return () => {
        if (video.srcObject === directLiveStream) {
          video.srcObject = null;
        }
      };
    }

    // Clear any previous MediaStream
    if (video.srcObject) {
      video.srcObject = null;
    }

    // Case B: Full-screen Image Sponsor Slate during Commercial Break, or YouTube/Drive Embed
    if (isImageAdBreak || youtubeVideoId || (googleDriveFileId && !directDriveBlobUrl)) {
      if (singleHlsRef.current) {
        try {
          singleHlsRef.current.destroy();
        } catch {}
        singleHlsRef.current = null;
      }
      if (!video.paused) {
        try {
          video.pause();
        } catch {}
      }
      if (video.getAttribute('src')) {
        video.removeAttribute('src');
        try {
          video.load();
        } catch {}
      }
      lastLoadedUrlRef.current = '';
      lastLoadedChannelIdRef.current = activeChannelId;
      return;
    }

    if (!activePlayableUrl) return;
    video.dataset.mutedRetried = '';
    video.dataset.html5Retries = '0';

    const isHls = isHlsStreamUrl(activePlayableUrl);
    const isWebAudioSafeStream =
      isSameOriginMediaUrl(activePlayableUrl) ||
      isHls ||
      activePlayableUrl.startsWith('blob:') ||
      activePlayableUrl.startsWith('data:');

    // Initialize Audio Gain Controller on demand & protect non-CORS third-party MP4s from Web Audio muting
    if (!audioGainControllerRef.current) {
      audioGainControllerRef.current = new BroadcastAudioGainController((metrics) => {
        setAudioGainMetrics(metrics);
      });
    }
    const agc = audioGainControllerRef.current;
    agc.notifyChannelSwitch(isAdBreakActive ? `ad-${activeAdBreak?.id || 'spot'}` : activeChannelId);

    if (isWebAudioSafeStream) {
      agc.attachToMediaElement(video);
      video.volume = isMuted ? 0 : volume;
    } else {
      // If element was previously bound to Web Audio, remount a clean unbound <video> for cross-origin MP4
      if (agc.isElementBound(video)) {
        agc.destroy();
        audioGainControllerRef.current = new BroadcastAudioGainController((metrics) => {
          setAudioGainMetrics(metrics);
        });
        audioGainControllerRef.current.setPreset(audioNormPreset);
        audioGainControllerRef.current.notifyChannelSwitch(
          isAdBreakActive ? `ad-${activeAdBreak?.id || 'spot'}` : activeChannelId
        );
        setVideoElementEpoch((n) => n + 1);
        return;
      }
      video.volume = agc.getNormalizedFallbackVolume(volume, isMuted);
    }

    // ZERO-FLICKER GUARD:
    // Only skip reload if BOTH the channel ID and playable URL match the currently healthy pipeline (and not recovering)
    if (
      !isUsingFallbackFeed &&
      lastLoadedChannelIdRef.current === activeChannelId &&
      lastLoadedUrlRef.current === activePlayableUrl &&
      ((isHls && singleHlsRef.current) || (!isHls && video.src && (video.src === activePlayableUrl || video.src.includes(activePlayableUrl)))) &&
      !video.error
    ) {
      return;
    }

    if (lastLoadedUrlRef.current !== activePlayableUrl || lastLoadedChannelIdRef.current !== activeChannelId) {
      userPausedRef.current = false;
      setIsUsingFallbackFeed(false);
      if (isAdBreakActive) {
        persistentPlaybackTimeRef.current = 0;
      } else {
        const continuousPlayoutTime = context?.getChannelPlayoutTime?.(activeChannelId, duration) ?? 0;
        persistentPlaybackTimeRef.current = continuousPlayoutTime;
      }
      lastLoadedUrlRef.current = activePlayableUrl;
      lastLoadedChannelIdRef.current = activeChannelId;
      setIsTuningStream(true);
      if (tuningSafetyTimerRef.current) clearTimeout(tuningSafetyTimerRef.current);
      tuningSafetyTimerRef.current = setTimeout(() => {
        setIsTuningStream(false);
      }, 4500);
    }

    let hls: Hls | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let cleanupHlsAudit: (() => void) | null = null;
    const cleanupVideoAudit = attachVideoAuditListeners(
      video,
      `Local TVPlayer (${activeChannelId})`,
      activePlayableUrl,
      isHls ? 'HLS' : 'HTML5_MP4'
    );

    const effectiveLowBandwidth = lowBandwidthMode || detectNetworkSpeedTier() === 'slow' || isUltraSlowConnection();

    if (isHls && Hls.isSupported()) {
      const isLikely4K =
        activePlayableUrl.toLowerCase().includes('4k') ||
        activePlayableUrl.toLowerCase().includes('2160p') ||
        activePlayableUrl.toLowerCase().includes('uhd') ||
        activePlayableUrl.toLowerCase().includes('test_001');

      const adaptiveCfg = createAdaptiveHlsConfig({
        mode: 'single',
        lowBandwidthMode: effectiveLowBandwidth,
      });
      const initialMaxBufferLength = isLikely4K && !effectiveLowBandwidth ? 60 : (adaptiveCfg.maxBufferLength || 40);
      const initialMaxMaxBufferLength = isLikely4K && !effectiveLowBandwidth ? 120 : (adaptiveCfg.maxMaxBufferLength || 90);
      const initialMaxBufferSize = isLikely4K && !effectiveLowBandwidth ? 200 * 1024 * 1024 : (adaptiveCfg.maxBufferSize || 75 * 1000 * 1000);
      const initialBackBufferLength = isLikely4K && !effectiveLowBandwidth ? 90 : (adaptiveCfg.backBufferLength || 45);

      hls = new Hls({
        ...adaptiveCfg,
        backBufferLength: initialBackBufferLength,
        maxBufferLength: initialMaxBufferLength,
        maxMaxBufferLength: initialMaxMaxBufferLength,
        maxBufferSize: initialMaxBufferSize,
      });

      singleHlsRef.current = hls;
      attachSmoothAbrStallGuard(hls, video);
      cleanupHlsAudit = attachHlsAuditListeners(hls, `Local TVPlayer (${activeChannelId})`, activePlayableUrl);

      const handleMediaErrorRecovery = createMediaErrorRecoveryHandler(() => {
        singleHlsRef.current = null;
        if (!singleVideoRef.current) return;
        const fallbackFeed = '/api/hls-fallback/live.m3u8';
        setIsUsingFallbackFeed(true);
        BroadcastLogger.logRecovery(
          'MEDIA_ERROR_FAILOVER',
          `Persistent MSE reset failure on ${activePlayableUrl}. Failing over to clean broadcast stream.`,
          { failedUrl: activePlayableUrl, fallbackUrl: fallbackFeed },
          'warn'
        );
        if (Hls.isSupported() && isHlsStreamUrl(fallbackFeed)) {
          resetVideoElementForHls(singleVideoRef.current);
          const backupHls = new Hls(
            createAdaptiveHlsConfig({ mode: 'single', lowBandwidthMode: effectiveLowBandwidth })
          );
          singleHlsRef.current = backupHls;
          attachSmoothAbrStallGuard(backupHls, singleVideoRef.current);
          backupHls.loadSource(fallbackFeed);
          backupHls.attachMedia(singleVideoRef.current);
          backupHls.on(Hls.Events.MANIFEST_LOADED, () => {
            singleVideoRef.current?.play().catch(() => {});
          });
          backupHls.on(Hls.Events.ERROR, (_e, errData) => {
            if (errData.fatal && singleVideoRef.current) {
              try { backupHls.destroy(); } catch {}
              singleHlsRef.current = null;
              singleVideoRef.current.src = SAMPLE_STREAMS.UNIVERSAL_FALLBACK_MP4;
              singleVideoRef.current.load();
              singleVideoRef.current.play().catch(() => {});
            }
          });
        } else {
          singleVideoRef.current.src = SAMPLE_STREAMS.UNIVERSAL_FALLBACK_MP4;
          singleVideoRef.current.load();
          singleVideoRef.current.play().catch(() => {});
        }
      });

      resetVideoElementForHls(video);
      BroadcastLogger.logHls(
        'ATTACH_MEDIA',
        `Attaching Hls.js engine to video element. Stream: ${activePlayableUrl} (Init Profile: maxBufferLength=${initialMaxBufferLength}s, maxMaxBufferLength=${initialMaxMaxBufferLength}s)`,
        { url: activePlayableUrl, isLikely4K, maxBufferLength: initialMaxBufferLength, maxMaxBufferLength: initialMaxMaxBufferLength }
      );
      hls.loadSource(activePlayableUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        setIsUsingFallbackFeed(false);
        const subscriberMaxHeight = context?.subscriberSession?.maxHeight || 0;
        const capHeight = effectiveLowBandwidth
          ? subscriberMaxHeight > 0
            ? Math.min(480, subscriberMaxHeight)
            : 480
          : subscriberMaxHeight > 0 && subscriberMaxHeight < 2160
          ? subscriberMaxHeight
          : 0;
        if (capHeight > 0 && hls?.levels?.length && (context?.targetHlsManualLevel ?? -1) < 0) {
          hls.autoLevelCapping = resolveAutoLevelCapByHeight(hls.levels, capHeight);
        }

        const levels: HlsLevelInfo[] = (data.levels || []).map((lvl: any, idx: number) => ({
          index: idx,
          bitrateKbps: Math.round(lvl.bitrate / 1000),
          width: lvl.width || 0,
          height: lvl.height || 0,
          name: lvl.name || (lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`),
          codecs: lvl.videoCodec || lvl.codecs,
        }));

        const has4KVariant = levels.some((lvl) => {
          const is4KDimensions = (lvl.width && lvl.width >= 3840) || (lvl.height && lvl.height >= 2160);
          const is4KBitrate = lvl.bitrateKbps >= 15000;
          const is4KLabel = Boolean(lvl.name && (lvl.name.toLowerCase().includes('4k') || lvl.name.toLowerCase().includes('2160p')));
          return Boolean(is4KDimensions || is4KBitrate || is4KLabel);
        });

        const isHighRes4K = has4KVariant || isLikely4K;
        setIs4KStreamDetected(isHighRes4K);

        if (isHighRes4K && !effectiveLowBandwidth && hls) {
          hls.config.maxBufferLength = 60;
          hls.config.maxMaxBufferLength = 120;
          hls.config.maxBufferSize = 200 * 1024 * 1024;
          hls.config.backBufferLength = 90;
          setHlsBufferConfig({ maxBufferLength: 60, maxMaxBufferLength: 120, maxBufferSizeMB: 200 });
        } else {
          const bufLen = hls?.config.maxBufferLength || initialMaxBufferLength;
          const maxBufLen = hls?.config.maxMaxBufferLength || initialMaxMaxBufferLength;
          setHlsBufferConfig({ maxBufferLength: bufLen, maxMaxBufferLength: maxBufLen, maxBufferSizeMB: 75 });
        }

        const currentLvl = hls?.levels[hls?.currentLevel ?? 0];
        const currentBitrate = currentLvl ? Math.round(currentLvl.bitrate / 1000) : (levels[0]?.bitrateKbps || 2400);
        const currentRes = currentLvl && currentLvl.width ? `${currentLvl.width}x${currentLvl.height}` : (levels[0] ? `${levels[0].width}x${levels[0].height}` : '1080p');

        BroadcastLogger.logHls(
          'MANIFEST_PARSED',
          `HLS manifest parsed with ${levels.length} quality levels (${currentRes} @ ${currentBitrate} kbps).`,
          { levels: levels.map((l) => l.name), totalLevels: levels.length, currentBitrate, currentRes, is4K: isHighRes4K },
          'success'
        );

        context?.reportHlsDiagnostics?.({
          isHlsActive: true,
          streamUrl: activePlayableUrl,
          totalLevels: levels.length,
          availableLevels: levels,
          currentLevelIndex: hls?.currentLevel ?? 0,
          currentBitrateKbps: currentBitrate,
          currentResolution: currentRes,
          isLive: hls?.levels[hls?.currentLevel ?? 0]?.details?.live ?? true,
          is4KDetected: isHighRes4K,
          maxBufferLengthConfig: hls?.config.maxBufferLength || initialMaxBufferLength,
          maxMaxBufferLengthConfig: hls?.config.maxMaxBufferLength || initialMaxMaxBufferLength,
          maxBufferSizeMBConfig: Math.round((hls?.config.maxBufferSize || 75000000) / (1024 * 1024)),
        });
      });

      hls.on(Hls.Events.MANIFEST_LOADED, () => {
        BroadcastLogger.logHls('MANIFEST_LOADED', 'HLS manifest downloaded successfully.');
        const isLiveManifest = hls?.levels?.some((l) => l.details?.live) ?? true;
        const targetTime = context?.getChannelPlayoutTime?.(activeChannelId, video.duration) ?? persistentPlaybackTimeRef.current;
        if (
          !isLiveManifest &&
          targetTime > 0.5 &&
          video.duration &&
          Number.isFinite(video.duration) &&
          targetTime < video.duration - 1
        ) {
          try {
            video.currentTime = targetTime;
            persistentPlaybackTimeRef.current = targetTime;
          } catch {}
        }
        if (autoPlay && !userPausedRef.current) {
          video.play().catch(() => {
            video.muted = true;
            setIsMuted(true);
            video.play().catch(() => setIsPlaying(false));
          });
        }
      });

      // 2. LEVEL_SWITCHED: Track Real-Time ABR Ladder Bitrate Switches without overriding low-bandwidth cushions
      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        if (hls && hls.levels[data.level]) {
          const lvl = hls.levels[data.level];
          const kbps = Math.round(lvl.bitrate / 1000);
          const res = lvl.width && lvl.height ? `${lvl.width}x${lvl.height}` : `${lvl.height || 720}p`;
          onBitrateChange?.(kbps);
          playout?.reportBitrateChange?.(kbps);

          const isCurrentLevel4K = Boolean(
            (lvl.width && lvl.width >= 3840) ||
            (lvl.height && lvl.height >= 2160) ||
            kbps >= 15000 ||
            (lvl.name && (lvl.name.toLowerCase().includes('4k') || lvl.name.toLowerCase().includes('2160p')))
          );

          setIs4KLevelActive(isCurrentLevel4K);

          if (isCurrentLevel4K && !effectiveLowBandwidth) {
            hls.config.maxBufferLength = 60;
            hls.config.maxMaxBufferLength = 120;
            hls.config.maxBufferSize = 200 * 1024 * 1024;
            setHlsBufferConfig({ maxBufferLength: 60, maxMaxBufferLength: 120, maxBufferSizeMB: 200 });
          } else if (!isLikely4K && !effectiveLowBandwidth) {
            hls.config.maxBufferLength = initialMaxBufferLength;
            hls.config.maxMaxBufferLength = initialMaxMaxBufferLength;
            hls.config.maxBufferSize = initialMaxBufferSize;
            setHlsBufferConfig({
              maxBufferLength: initialMaxBufferLength,
              maxMaxBufferLength: initialMaxMaxBufferLength,
              maxBufferSizeMB: Math.round(initialMaxBufferSize / (1024 * 1024)),
            });
          } else if (effectiveLowBandwidth) {
            hls.config.maxBufferLength = 60;
            hls.config.maxMaxBufferLength = 150;
            setHlsBufferConfig({ maxBufferLength: 60, maxMaxBufferLength: 150, maxBufferSizeMB: 75 });
          }

          context?.reportHlsDiagnostics?.({
            currentLevelIndex: data.level,
            currentBitrateKbps: kbps,
            currentResolution: res,
            is4KDetected: isCurrentLevel4K || isLikely4K,
            maxBufferLengthConfig: hls.config.maxBufferLength,
            maxMaxBufferLengthConfig: hls.config.maxMaxBufferLength,
            maxBufferSizeMBConfig: Math.round(hls.config.maxBufferSize / (1024 * 1024)),
          });
        }
      });

      // 3. FRAG_LOADING & FRAG_LOADED: Real-time Fragment Download Latency & Bandwidth
      hls.on(Hls.Events.FRAG_LOADING, (_event, data: any) => {
        const urlKey = data.frag.relurl || data.frag.url || `frag-${data.frag.sn}`;
        fragLoadingTimesRef.current.set(urlKey, performance.now());
      });

      hls.on(Hls.Events.FRAG_LOADED, (_event, data: any) => {
        const urlKey = data.frag.relurl || data.frag.url || `frag-${data.frag.sn}`;
        const startTime = fragLoadingTimesRef.current.get(urlKey) || (performance.now() - 85);
        fragLoadingTimesRef.current.delete(urlKey);

        const latency = Math.max(1, Math.round(performance.now() - startTime));
        const byteSize = data.stats?.total || data.payload?.byteLength || 650000;
        const durationSec = Math.round((data.frag.duration || 2) * 10) / 10;
        const bandwidthMbps = latency > 0 ? Math.round((byteSize * 8) / (latency * 1000) * 10) / 10 : 0;
        const lvl = hls?.levels[data.frag.level];
        const bitrateKbps = lvl ? Math.round(lvl.bitrate / 1000) : 0;
        const resolution = lvl && lvl.width ? `${lvl.width}x${lvl.height}` : undefined;

        const fragMetric: HlsFragmentMetric = {
          id: `frag-${data.frag.sn}-${Date.now()}`,
          sn: data.frag.sn,
          url: urlKey,
          latencyMs: latency,
          durationSec,
          byteSize,
          bandwidthMbps,
          timestamp: Date.now(),
          levelIndex: data.frag.level,
          bitrateKbps,
          resolution,
          status: 'ok',
        };

        context?.recordHlsFragment?.(fragMetric);
      });

      // 4. BUFFER_APPENDED: Real-Time Buffer Health Monitoring
      let lastReportedBufSec = -10;
      let lastReportedBufHealth = '';
      hls.on(Hls.Events.BUFFER_APPENDED, () => {
        if (video && video.buffered && video.buffered.length > 0) {
          let currentBuf = 0;
          for (let i = 0; i < video.buffered.length; i++) {
            if (video.buffered.start(i) <= video.currentTime && video.buffered.end(i) >= video.currentTime) {
              currentBuf = video.buffered.end(i) - video.currentTime;
              break;
            }
          }
          const bufSec = Math.round(currentBuf * 10) / 10;
          const health: 'optimal' | 'healthy' | 'low' | 'starvation' =
            bufSec > 15 ? 'optimal' : bufSec > 5 ? 'healthy' : bufSec > 2 ? 'low' : 'starvation';

          if (health !== lastReportedBufHealth || Math.abs(bufSec - lastReportedBufSec) >= 2) {
            lastReportedBufSec = bufSec;
            lastReportedBufHealth = health;
            setBufferLevel(bufSec);
            setBufferHealth(health === 'starvation' ? 'stalled' : health === 'low' ? 'low' : health === 'healthy' ? 'stable' : 'optimal');

            reportHlsDiagnosticsRef.current?.({
              bufferLengthSeconds: bufSec,
              bufferHealth: health,
            });
          }
        }
      });

      // 5. ERROR Recovery with ABR step-down, exponential retry backoff, & clean fallback
      let fatalNetworkRetries = 0;
      let manifestRetries = 0;
      const triggerFallbackHls = (reasonLabel: string) => {
        context?.reportChannelHealth?.(activeChannelId, {
          status: 'ERROR',
          rawHealth: 'error',
          reason: `HLS error: ${reasonLabel}`,
        });
        setIsUsingFallbackFeed(true);
        const fallbackFeed = '/api/hls-fallback/live.m3u8';
        BroadcastLogger.logRecovery(
          'MANIFEST_FAILOVER',
          `Stream failed to load (${reasonLabel}). Failing over to reliable backup stream.`,
          { failedUrl: activePlayableUrl, fallbackUrl: fallbackFeed },
          'warn'
        );
        hls?.destroy();
        singleHlsRef.current = null;
        retryTimer = setTimeout(() => {
          if (singleVideoRef.current && Hls.isSupported() && isHlsStreamUrl(fallbackFeed)) {
            resetVideoElementForHls(singleVideoRef.current);
            const backupHls = new Hls(
              createAdaptiveHlsConfig({ mode: 'single', lowBandwidthMode: effectiveLowBandwidth })
            );
            singleHlsRef.current = backupHls;
            attachSmoothAbrStallGuard(backupHls, singleVideoRef.current);
            backupHls.loadSource(fallbackFeed);
            backupHls.attachMedia(singleVideoRef.current);
            backupHls.on(Hls.Events.MANIFEST_LOADED, () => {
              singleVideoRef.current?.play().catch(() => {});
            });
            backupHls.on(Hls.Events.ERROR, (_e, errData) => {
              if (errData.fatal && singleVideoRef.current) {
                backupHls.destroy();
                singleHlsRef.current = null;
                singleVideoRef.current.src = SAMPLE_STREAMS.UNIVERSAL_FALLBACK_MP4;
                singleVideoRef.current.load();
                singleVideoRef.current.play().catch(() => {});
              }
            });
          } else if (singleVideoRef.current) {
            singleVideoRef.current.src = SAMPLE_STREAMS.UNIVERSAL_FALLBACK_MP4;
            singleVideoRef.current.load();
            singleVideoRef.current.play().catch(() => {});
          }
        }, 400);
      };

      hls.on(Hls.Events.ERROR, (_event, data) => {
        const isAutoRecoverable =
          data.type === Hls.ErrorTypes.MEDIA_ERROR ||
          data.type === Hls.ErrorTypes.NETWORK_ERROR;

        BroadcastLogger.logHls(
          'HLS_ERROR',
          `Hls.js Error encountered: ${data.details || data.type} (fatal: ${!!data.fatal})`,
          { type: data.type, details: data.details, fatal: data.fatal, url: activePlayableUrl },
          data.fatal && !isAutoRecoverable ? 'error' : 'warn'
        );

        if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
          reportHlsDiagnosticsRef.current?.({
            bufferHealth: 'starvation',
            bufferStallCount: (hlsDiagnosticsRef.current?.bufferStallCount || 0) + 1,
          });
        }

        if (data.fatal) {
          setRecoveryCount((prev) => prev + 1);
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              if (
                data.details === 'manifestParsingError' &&
                activePlayableUrl.startsWith('/api/proxy/hls') &&
                !activePlayableUrl.includes('mode=media') &&
                video.dataset.mediaModeFallback !== activePlayableUrl
              ) {
                video.dataset.mediaModeFallback = activePlayableUrl;
                try { hls?.destroy(); } catch {}
                singleHlsRef.current = null;
                video.src = buildMediaProxyUrl(unwrapHlsProxyUrl(activePlayableUrl));
                video.load();
                video.play().catch(() => {});
              } else if (
                (data.details === 'manifestLoadError' ||
                  data.details === 'manifestLoadTimeOut' ||
                  data.details === 'levelLoadError' ||
                  data.details === 'levelLoadTimeOut' ||
                  data.details === 'fragLoadError' ||
                  data.details === 'fragLoadTimeOut') &&
                activePlayableUrl.startsWith('http') &&
                !activePlayableUrl.startsWith('/api/proxy/hls') &&
                video.dataset.proxyFallbackApplied !== activePlayableUrl
              ) {
                video.dataset.proxyFallbackApplied = activePlayableUrl;
                const proxiedUrl = `/api/proxy/hls?url=${encodeURIComponent(activePlayableUrl)}`;
                try {
                  hls?.stopLoad();
                  hls?.loadSource(proxiedUrl);
                  hls?.startLoad();
                } catch {
                  triggerFallbackHls(data.details);
                }
              } else if (
                (data.details === 'manifestLoadError' || data.details === 'manifestLoadTimeOut') &&
                manifestRetries < 3
              ) {
                manifestRetries += 1;
                if (retryTimer) clearTimeout(retryTimer);
                retryTimer = setTimeout(() => {
                  try {
                    if (singleHlsRef.current === hls) hls?.startLoad();
                  } catch {}
                }, 900 * manifestRetries);
              } else if (
                data.details === 'manifestLoadError' ||
                data.details === 'manifestLoadTimeOut' ||
                data.details === 'manifestParsingError'
              ) {
                triggerFallbackHls(data.details);
              } else if (fatalNetworkRetries < 5) {
                fatalNetworkRetries += 1;
                if (hls?.levels?.length) {
                  hls.nextLoadLevel = 0;
                  hls.nextLevel = 0;
                }
                if (retryTimer) clearTimeout(retryTimer);
                retryTimer = setTimeout(() => {
                  try {
                    if (singleHlsRef.current === hls) hls?.startLoad();
                  } catch {}
                }, 800 * fatalNetworkRetries);
              } else {
                triggerFallbackHls(data.details || 'persistentNetworkError');
              }
              break;
            case Hls.ErrorTypes.MEDIA_ERROR: {
              if (hls) {
                handleMediaErrorRecovery(hls, singleVideoRef.current, data.details);
              }
              break;
            }
            default:
              hls?.destroy();
              singleHlsRef.current = null;
              setIsUsingFallbackFeed(true);
              retryTimer = setTimeout(() => {
                if (singleVideoRef.current) {
                  const safeDirectSrc =
                    isHlsStreamUrl(activePlayableUrl) && !singleVideoRef.current.canPlayType('application/vnd.apple.mpegurl')
                      ? SAMPLE_STREAMS.UNIVERSAL_FALLBACK_MP4
                      : activePlayableUrl;
                  singleVideoRef.current.src = safeDirectSrc;
                  singleVideoRef.current.load();
                  singleVideoRef.current.play().catch(() => {});
                }
              }, 800);
              break;
          }
        }
      });
    } else if (isHls && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = activePlayableUrl;
      if (autoPlay && !userPausedRef.current) {
        video.play().catch(() => {
          video.muted = true;
          setIsMuted(true);
          video.play().catch(() => setIsPlaying(false));
        });
      }
    } else {
      if (singleHlsRef.current) {
        try {
          singleHlsRef.current.destroy();
        } catch {}
        singleHlsRef.current = null;
      }
      setPlaybackError(null);
      video.dataset.adFallbackApplied = '';
      video.src = activePlayableUrl;
      video.load();
      if (isAdBreakActive) {
        try {
          video.currentTime = 0;
          persistentPlaybackTimeRef.current = 0;
        } catch {}
      } else {
        const targetContinuousTime = context?.getChannelPlayoutTime?.(activeChannelId, video.duration) ?? persistentPlaybackTimeRef.current;
        if (
          targetContinuousTime > 0.5 &&
          video.duration &&
          !isNaN(video.duration) &&
          targetContinuousTime < video.duration - 1
        ) {
          try {
            video.currentTime = targetContinuousTime;
            persistentPlaybackTimeRef.current = targetContinuousTime;
          } catch {}
        }
      }
      if ((autoPlay || isAdBreakActive) && !userPausedRef.current) {
        const p = video.play();
        if (p !== undefined) {
          p.then(() => setIsPlaying(true)).catch(() => {
            video.muted = true;
            setIsMuted(true);
            video.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
          });
        }
      }
    }

    return () => {
      if (retryTimer) clearTimeout(retryTimer);
      cleanupVideoAudit();
      cleanupHlsAudit?.();
      if (hls) {
        BroadcastLogger.logHls('DESTROY', 'Hls.js instance destroyed on stream change or unmount.');
        hls.destroy();
        singleHlsRef.current = null;
      }
    };
  }, [
    activeChannelId,
    activePlayableUrl,
    autoPlay,
    isAdBreakActive,
    isImageAdBreak,
    isMultiView,
    isChannelDirectStream,
    isLiveStudioBroadcasting,
    liveStudioStream,
    liveStudioChannelId,
    isScreenSharing,
    screenShareStream,
    googleDriveFileId,
    directDriveBlobUrl,
    lowBandwidthMode,
    suspended,
    streamRecoverEpoch,
  ]);

  // Keep playing automatically: recover tuned channel after fallback/offline dips & ensure video never stalls silently
  useEffect(() => {
    if (suspended || youtubeVideoId || isImageAdBreak || (isMultiView && !isAdBreakActive)) return;

    const triggerPrimaryReconnect = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (isUsingFallbackFeed) {
        lastLoadedUrlRef.current = '';
        setIsUsingFallbackFeed(false);
        setStreamRecoverEpoch((e) => e + 1);
      } else if (singleHlsRef.current && singleVideoRef.current && !userPausedRef.current) {
        try {
          singleHlsRef.current.startLoad();
        } catch {}
        singleVideoRef.current.play().catch(() => {});
      }
    };

    window.addEventListener('online', triggerPrimaryReconnect);
    const keepAliveTimer = setInterval(() => {
      if (isUsingFallbackFeed) {
        triggerPrimaryReconnect();
        return;
      }
      const v = singleVideoRef.current;
      if (v && v.paused && !userPausedRef.current && !v.ended && autoPlay) {
        v.play().catch(() => {});
      }
    }, 12000);

    return () => {
      window.removeEventListener('online', triggerPrimaryReconnect);
      clearInterval(keepAliveTimer);
    };
  }, [
    suspended,
    youtubeVideoId,
    isImageAdBreak,
    isMultiView,
    isAdBreakActive,
    isUsingFallbackFeed,
    autoPlay,
  ]);

  // Ad break playback stall guard: if a custom commercial takes >4s to start playing, switch seamlessly to verified backup spot
  useEffect(() => {
    if (!isAdBreakActive || isImageAdBreak) return;
    const stallGuard = setTimeout(() => {
      const v = singleVideoRef.current;
      if (!v) return;
      if (v.readyState < 3 && v.currentTime < 0.2 && v.dataset.adFallbackApplied !== '1') {
        v.dataset.adFallbackApplied = '1';
        v.src = DEFAULT_AD_VIDEO_URL;
        v.load();
        v.play().catch(() => {
          v.muted = true;
          setIsMuted(true);
          v.play().catch(() => {});
        });
      }
    }, 3800);
    return () => clearTimeout(stallGuard);
  }, [isAdBreakActive, isImageAdBreak, activeAdStreamUrl]);

  // Isolated mute sync so toggling audio never restarts video or detaches srcObject
  useEffect(() => {
    if (singleVideoRef.current) {
      singleVideoRef.current.muted = isMuted;
    }
    if (!isMuted) {
      void audioGainControllerRef.current?.resumeIfSuspended();
    }
  }, [isMuted]);

  // Non-flickering continuous linear sync monitor (only for VOD/non-live media; never seek live HLS)
  useEffect(() => {
    if (viewingMode !== 'linear' || !singleVideoRef.current || isMultiView || isAdBreakActive) return;
    if (isHlsStreamUrl(activePlayableUrl) || singleHlsRef.current) return;
    const v = singleVideoRef.current;
    if (!v || !v.duration || isNaN(v.duration) || !Number.isFinite(v.duration) || v.duration <= 0) return;

    const targetPlayoutTime = context?.getChannelPlayoutTime?.(activeChannelId, v.duration);
    if (typeof targetPlayoutTime === 'number' && targetPlayoutTime >= 0) {
      const diff = Math.abs(v.currentTime - targetPlayoutTime);
      // Soft-adjust currentTime only if drifted significantly (> 12s), without reloading media pipeline
      if (diff > 12 && targetPlayoutTime < v.duration - 1) {
        try {
          v.currentTime = targetPlayoutTime;
        } catch {}
      }
    }
  }, [activeChannelId, activePlayableUrl, channelPlayoutRevision, viewingMode, isMultiView, isAdBreakActive]);

  // Manual ABR Level switching from Diagnostic Panel
  useEffect(() => {
    if (singleHlsRef.current && context?.targetHlsManualLevel !== undefined) {
      singleHlsRef.current.currentLevel = context.targetHlsManualLevel;
    }
  }, [context?.targetHlsManualLevel]);

  // -----------------------------------------------------------------
  // 2. Multi-View 2x2 Grid HLS Instances
  // -----------------------------------------------------------------
  useEffect(() => {
    if (!isMultiView) {
      // Destroy multi-view HLS instances when exiting 2x2 grid
      Object.keys(multiHlsRefs.current).forEach((key) => {
        if (multiHlsRefs.current[key]) {
          multiHlsRefs.current[key]?.destroy();
          multiHlsRefs.current[key] = null;
        }
      });
      return;
    }

    // Initialize an HLS instance for each of the 4 camera angles
    cameraFeeds.forEach((cam) => {
      const video = multiVideoRefs.current[cam.id];
      if (!video) return;

      if (multiHlsRefs.current[cam.id]) {
        multiHlsRefs.current[cam.id]?.destroy();
        multiHlsRefs.current[cam.id] = null;
      }

      // Audio solo enforcement: only activeAudioCamId is unmuted
      const isSoloAudio = cam.id === activeAudioCamId && !isMuted;
      video.muted = !isSoloAudio;

      const isHls = isHlsStreamUrl(cam.streamUrl);
      if (isHls && Hls.isSupported()) {
        const hls = new Hls(
          createAdaptiveHlsConfig({ mode: 'mosaic', lowBandwidthMode: true })
        );

        multiHlsRefs.current[cam.id] = hls;
        attachSmoothAbrStallGuard(hls, video);
        hls.loadSource(cam.streamUrl);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_LOADED, () => {
          video.play().catch(() => {});
        });
      } else {
        video.src = cam.streamUrl;
        video.play().catch(() => {});
      }
    });

    return () => {
      Object.keys(multiHlsRefs.current).forEach((key) => {
        if (multiHlsRefs.current[key]) {
          multiHlsRefs.current[key]?.destroy();
          multiHlsRefs.current[key] = null;
        }
      });
    };
  }, [isMultiView, cameraFeeds, activeAudioCamId, isMuted]);

  // Handle Audio Solo Switch in Multi-View
  const handleSelectAudioCam = useCallback((camId: string) => {
    setActiveAudioCamId(camId);
    setIsMuted(false);

    // Apply audio state across the 4 video elements
    cameraFeeds.forEach((cam) => {
      const video = multiVideoRefs.current[cam.id];
      if (video) {
        video.muted = cam.id !== camId;
      }
    });
  }, [cameraFeeds]);

  // Toggle Mute
  const toggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);

    if (isMultiView) {
      cameraFeeds.forEach((cam) => {
        const video = multiVideoRefs.current[cam.id];
        if (video) {
          video.muted = nextMuted || cam.id !== activeAudioCamId;
        }
      });
    } else {
      if (singleVideoRef.current) {
        singleVideoRef.current.muted = nextMuted;
      }
      if (!nextMuted) {
        void audioGainControllerRef.current?.resumeIfSuspended();
      }
      if (ytIframeRef.current?.contentWindow) {
        try {
          ytIframeRef.current.contentWindow.postMessage(
            JSON.stringify({
              event: 'command',
              func: nextMuted ? 'mute' : 'unMute',
              args: [],
            }),
            '*'
          );
        } catch {}
      }
    }
  };

  // Track viewport orientation/dimensions reactively across device rotation & mobile browser toolbars
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const updateViewportOrientation = () => {
      setIsViewportPortrait(window.innerHeight > window.innerWidth);
    };
    updateViewportOrientation();
    window.addEventListener('resize', updateViewportOrientation);
    window.addEventListener('orientationchange', updateViewportOrientation);
    window.visualViewport?.addEventListener('resize', updateViewportOrientation);
    return () => {
      window.removeEventListener('resize', updateViewportOrientation);
      window.removeEventListener('orientationchange', updateViewportOrientation);
      window.visualViewport?.removeEventListener('resize', updateViewportOrientation);
    };
  }, []);

  // Prevent background page scroll/rubber-band on iOS/Android during full-viewport landscape fallback
  useEffect(() => {
    if (typeof document === 'undefined' || !isLandscapeMode) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
    };
  }, [isLandscapeMode]);

  // Sync cross-browser fullscreen & orientation state (standard + WebKit iOS/Safari)
  useEffect(() => {
    const onFs = () => {
      const fs = Boolean(getActiveFullscreenElement());
      const wasFs = wasNativeFullscreenRef.current;
      wasNativeFullscreenRef.current = fs;
      setIsFullscreen(fs);
      if (!fs) {
        unlockOrientation();
        if (wasFs) {
          setIsLandscapeMode(false);
          onRequestExitExternalFullscreenRef.current?.();
        }
      }
    };
    const removeFsListeners = addFullscreenChangeListener(onFs);

    const videoEl = singleVideoRef.current;
    const onWebkitEndFs = () => {
      wasNativeFullscreenRef.current = false;
      setIsFullscreen(false);
      setIsLandscapeMode(false);
      unlockOrientation();
      onRequestExitExternalFullscreenRef.current?.();
    };
    videoEl?.addEventListener('webkitendfullscreen', onWebkitEndFs);

    return () => {
      removeFsListeners();
      videoEl?.removeEventListener('webkitendfullscreen', onWebkitEndFs);
      if (touchHideTimerRef.current) clearTimeout(touchHideTimerRef.current);
      if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
      if (programInfoTimerRef.current) clearTimeout(programInfoTimerRef.current);
      if (numericDialTimerRef.current) clearTimeout(numericDialTimerRef.current);
      if (tuningSafetyTimerRef.current) clearTimeout(tuningSafetyTimerRef.current);
      audioGainControllerRef.current?.destroy();
      audioGainControllerRef.current = null;
    };
  }, []);

  const revealTouchControls = useCallback(() => {
    setTouchControlsVisible(true);
    void audioGainControllerRef.current?.resumeIfSuspended();
    if (touchHideTimerRef.current) clearTimeout(touchHideTimerRef.current);
    touchHideTimerRef.current = setTimeout(() => {
      setTouchControlsVisible(false);
    }, 4500);
  }, []);

  const toggleLowBandwidthMode = useCallback(() => {
    setLowBandwidthMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('bookkaaro_low_bandwidth_v1', String(next));
      } catch {}
      return next;
    });
  }, []);

  // Toggle Fullscreen (unified external sync + cross-browser iOS/Android API + viewport fallback)
  const toggleFullscreen = async () => {
    // 1. If currently in any external fullscreen or rotated landscape mode, exit cleanly
    if (externalIsFullscreen || externalIsLandscape) {
      unlockOrientation();
      await exitDocumentFullscreen();
      wasNativeFullscreenRef.current = false;
      setIsFullscreen(false);
      setIsLandscapeMode(false);
      onRequestExitExternalFullscreen?.();
      return;
    }

    // 2. If host viewer (PublicTVViewer) manages the fullscreen frame, delegate entry cleanly
    if (onRequestEnterExternalFullscreen && !getActiveFullscreenElement() && !isLandscapeMode) {
      onRequestEnterExternalFullscreen();
      return;
    }

    const el = containerRef.current;
    if (!getActiveFullscreenElement() && !isLandscapeMode && !isFullscreen) {
      const entered = await requestElementFullscreen(el);
      if (entered) {
        wasNativeFullscreenRef.current = true;
        setIsFullscreen(true);
        if (typeof window !== 'undefined' && window.innerWidth < 900) {
          await lockLandscapeOrientation();
        }
        return;
      }
      // Mobile fallback (iOS Safari / embedded WebViews where Fullscreen API is unavailable or blocked):
      // use full-viewport TV frame so swipe, CH-/CH+, channel drawer, and volume keys all remain active.
      setIsLandscapeMode(true);
    } else {
      unlockOrientation();
      await exitDocumentFullscreen();
      wasNativeFullscreenRef.current = false;
      setIsFullscreen(false);
      setIsLandscapeMode(false);
    }
  };

  // Dedicated Landscape Watch Toggle for mobile phones
  const toggleLandscapeMode = async () => {
    if ((externalIsLandscape || externalIsFullscreen) && onRequestExitExternalFullscreen) {
      unlockOrientation();
      await exitDocumentFullscreen();
      wasNativeFullscreenRef.current = false;
      setIsFullscreen(false);
      setIsLandscapeMode(false);
      onRequestExitExternalFullscreen();
      return;
    }

    if (onRequestEnterExternalLandscape && !isLandscapeMode && !isFullscreen) {
      onRequestEnterExternalLandscape();
      return;
    }

    if (isLandscapeMode || isFullscreen || getActiveFullscreenElement()) {
      setIsLandscapeMode(false);
      unlockOrientation();
      await exitDocumentFullscreen();
      wasNativeFullscreenRef.current = false;
      setIsFullscreen(false);
      return;
    }

    const el = containerRef.current;
    const entered = await requestElementFullscreen(el);
    let lockedNative = false;
    if (entered) {
      wasNativeFullscreenRef.current = true;
      setIsFullscreen(true);
      lockedNative = await lockLandscapeOrientation();
    }
    if (!lockedNative) {
      setIsLandscapeMode(true);
    }
  };

  const isAnyFullscreenOrLandscape =
    isFullscreen || isLandscapeMode || Boolean(externalIsFullscreen) || Boolean(externalIsLandscape);

  const aspectRatioNumeric =
    effectiveAspectRatio === '9:16'
      ? 9 / 16
      : effectiveAspectRatio === '4:3'
      ? 4 / 3
      : effectiveAspectRatio === '21:9'
      ? 21 / 9
      : 16 / 9;

  const isPipActive = !isAnyFullscreenOrLandscape && rawPipState;

  const showChannelOsd = useCallback(
    (
      target: { channelNumber: string | number; channelName: string; logoUrl?: string; programs?: Array<{ title?: string }> },
      hint?: string
    ) => {
      setChannelSwitchOsd({
        channelNumber: target.channelNumber,
        channelName: target.channelName,
        logoUrl: target.logoUrl,
        programTitle: target.programs?.[0]?.title || target.channelName,
        hint,
      });
      if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
      osdTimerRef.current = setTimeout(() => {
        setChannelSwitchOsd(null);
      }, 2600);
    },
    []
  );

  // Track MRU recently watched channels & Last Channel Recall whenever activeChannelId changes
  useEffect(() => {
    if (!activeChannelId) return;
    setRecentChannelIds((prev) => {
      if (prev[0] === activeChannelId) return prev;
      const updated = pushRecentChannelHistory(prev, activeChannelId, 10);
      saveRecentChannelHistory(updated.recentIds);
      if (updated.previousId && updated.previousId !== activeChannelId) {
        setPreviousChannelId(updated.previousId);
      }
      return updated.recentIds;
    });
  }, [activeChannelId]);

  const selectChannelFromHud = useCallback(
    (channelId: string, hint?: string) => {
      if (!context?.setActiveChannelId) return;
      context.setActiveChannelId(channelId);
      onChannelSwitched?.(channelId);
      const target = channels.find((c) => c.channelId === channelId);
      if (target) {
        showChannelOsd(target, hint);
      }
      revealTouchControls();
    },
    [channels, context, onChannelSwitched, revealTouchControls, showChannelOsd]
  );

  const stepChannel = useCallback(
    (delta: 1 | -1, hint?: string) => {
      if (!channels.length || !context?.setActiveChannelId) return;
      const curIdx = channels.findIndex((c) => c.channelId === activeChannelId);
      const safeIdx = curIdx < 0 ? 0 : curIdx;
      const nextIdx = (safeIdx + delta + channels.length) % channels.length;
      const target = channels[nextIdx];
      if (target) {
        selectChannelFromHud(target.channelId, hint);
      }
    },
    [activeChannelId, channels, context, selectChannelFromHud]
  );

  const recallPreviousChannel = useCallback(() => {
    const candidateId =
      previousChannelId && previousChannelId !== activeChannelId
        ? previousChannelId
        : recentChannelIds.find((id) => id !== activeChannelId) ?? null;
    if (!candidateId) return;
    const target = channels.find((c) => c.channelId === candidateId);
    if (target) {
      selectChannelFromHud(target.channelId, 'Last CH Recall');
    }
  }, [activeChannelId, channels, previousChannelId, recentChannelIds, selectChannelFromHud]);

  const toggleProgramInfoHud = useCallback(() => {
    setShowProgramInfoHud((prev) => {
      const next = !prev;
      if (programInfoTimerRef.current) clearTimeout(programInfoTimerRef.current);
      if (next) {
        programInfoTimerRef.current = setTimeout(() => {
          setShowProgramInfoHud(false);
        }, 7000);
      }
      return next;
    });
  }, []);

  const commitNumericDial = useCallback(
    (digitsToCommit: string) => {
      if (numericDialTimerRef.current) clearTimeout(numericDialTimerRef.current);
      const resolved = resolveChannelByNumericInput(channels, digitsToCommit);
      setNumericDialDigits('');
      if (resolved) {
        selectChannelFromHud(resolved.channelId, `Direct CH ${resolved.channelNumber}`);
      }
    },
    [channels, selectChannelFromHud]
  );

  const numericDialMatches = useMemo(
    () => findPrefixChannelMatches(channels, numericDialDigits, 4),
    [channels, numericDialDigits]
  );

  const previousChannelObj = useMemo(() => {
    const candidateId =
      previousChannelId && previousChannelId !== activeChannelId
        ? previousChannelId
        : recentChannelIds.find((id) => id !== activeChannelId) ?? null;
    return candidateId ? channels.find((c) => c.channelId === candidateId) ?? null : null;
  }, [activeChannelId, channels, previousChannelId, recentChannelIds]);

  // Mobile Swipe Left / Right Gesture Handlers (coordinate-aware for CSS-rotated mobile landscape mode)
  const isRotatedLandscapeActive =
    (isLandscapeMode || Boolean(externalIsLandscape)) && isViewportPortrait;

  const getVisualSwipeCoords = useCallback(
    (touch: React.Touch) => {
      if (isRotatedLandscapeActive) {
        return { x: touch.clientY, y: -touch.clientX };
      }
      return { x: touch.clientX, y: touch.clientY };
    },
    [isRotatedLandscapeActive]
  );

  const handlePlayerTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      revealTouchControls();

      if (
        isMultiView ||
        isPipActive ||
        isFullscreenChannelDrawerOpen ||
        channels.length <= 1 ||
        e.touches.length !== 1
      ) {
        swipeTouchRef.current = null;
        return;
      }

      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl?.closest(
          'button, a, input, select, textarea, [role="slider"], [data-no-swipe="true"]'
        )
      ) {
        swipeTouchRef.current = null;
        return;
      }

      const pt = getVisualSwipeCoords(e.touches[0]);
      swipeTouchRef.current = {
        startX: pt.x,
        startY: pt.y,
        startTime: Date.now(),
        isTracking: true,
        isHorizontal: false,
      };
    },
    [
      channels.length,
      getVisualSwipeCoords,
      isFullscreenChannelDrawerOpen,
      isMultiView,
      isPipActive,
      revealTouchControls,
    ]
  );

  const handlePlayerTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const tracker = swipeTouchRef.current;
      if (!tracker || !tracker.isTracking || e.touches.length !== 1) return;

      const pt = getVisualSwipeCoords(e.touches[0]);
      const dx = pt.x - tracker.startX;
      const dy = pt.y - tracker.startY;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);

      if (!tracker.isHorizontal) {
        if (absDy > 20 && absDy > absDx) {
          swipeTouchRef.current = null;
          setSwipeGesturePreview(null);
          return;
        }
        if (absDx > 16 && absDx > absDy * 1.2) {
          tracker.isHorizontal = true;
        }
      }

      if (tracker.isHorizontal && channels.length > 1) {
        // Swiping Left (dx < 0) switches to Next Channel; Swiping Right (dx > 0) goes to Previous Channel
        const direction: 'prev' | 'next' = dx < 0 ? 'next' : 'prev';
        const delta = direction === 'next' ? 1 : -1;
        const curIdx = channels.findIndex((c) => c.channelId === activeChannelId);
        const safeIdx = curIdx < 0 ? 0 : curIdx;
        const targetIdx = (safeIdx + delta + channels.length) % channels.length;
        const target = channels[targetIdx];
        if (target) {
          setSwipeGesturePreview({
            direction,
            deltaPx: dx,
            readyToSwitch: absDx >= 52,
            targetChannelNumber: target.channelNumber,
            targetChannelName: target.channelName,
            targetLogoUrl: target.logoUrl,
          });
        }
      }
    },
    [activeChannelId, channels, getVisualSwipeCoords]
  );

  const handlePlayerTouchEnd = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      const tracker = swipeTouchRef.current;
      swipeTouchRef.current = null;
      setSwipeGesturePreview(null);

      if (!tracker || !tracker.isTracking || channels.length <= 1) return;
      const touch = e.changedTouches[0];
      if (!touch) return;

      const pt = getVisualSwipeCoords(touch);
      const dx = pt.x - tracker.startX;
      const dy = pt.y - tracker.startY;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);
      const elapsed = Date.now() - tracker.startTime;

      const isValidSwipe =
        (absDx >= 52 && absDx > absDy * 1.25) ||
        (elapsed <= 320 && absDx >= 36 && absDx > absDy * 1.5);

      if (!isValidSwipe) return;

      if (dx < 0) {
        stepChannel(1, 'Swipe Left → Next CH');
      } else {
        stepChannel(-1, 'Swipe Right → Prev CH');
      }
    },
    [channels.length, getVisualSwipeCoords, stepChannel]
  );

  const handlePlayerTouchCancel = useCallback(() => {
    swipeTouchRef.current = null;
    setSwipeGesturePreview(null);
  }, []);

  // Unified TV Remote Keyboard Shortcuts, Numeric Channel Entry, Recall & MediaSession Channel Switching
  // Active whenever viewing Single Screen (both Studio & Public Viewer, inline or fullscreen)
  useEffect(() => {
    if (
      suspended ||
      isMultiView ||
      isPipActive ||
      isCustomInjectOpen ||
      isFeedSelectorOpen ||
      isFloatingAdPanelOpen ||
      channels.length <= 1 ||
      !context?.setActiveChannelId
    ) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) return;

      const key = e.key;
      const code = e.code;

      // 1. Numeric Channel Dialer (0-9)
      if (/^[0-9]$/.test(key)) {
        e.preventDefault();
        setNumericDialDigits((prev) => {
          const next = `${prev}${key}`.slice(0, 5);
          if (numericDialTimerRef.current) clearTimeout(numericDialTimerRef.current);
          numericDialTimerRef.current = setTimeout(() => {
            commitNumericDial(next);
          }, 1350);
          return next;
        });
        return;
      }

      if (key === 'Enter' && numericDialDigits.length > 0) {
        e.preventDefault();
        commitNumericDial(numericDialDigits);
        return;
      }

      if (key === 'Escape' && numericDialDigits.length > 0) {
        e.preventDefault();
        if (numericDialTimerRef.current) clearTimeout(numericDialTimerRef.current);
        setNumericDialDigits('');
        return;
      }

      const isVolUp = key === 'AudioVolumeUp' || key === 'VolumeUp' || code === 'AudioVolumeUp' || code === 'VolumeUp';
      const isVolDown =
        key === 'AudioVolumeDown' || key === 'VolumeDown' || code === 'AudioVolumeDown' || code === 'VolumeDown';
      const isChUp = key === 'ChannelUp' || key === 'PageUp' || code === 'ChannelUp' || (key === 'ArrowUp' && (isAnyFullscreenOrLandscape || publicViewerMode || document.activeElement?.closest('[data-tv-player-root]') !== null));
      const isChDown = key === 'ChannelDown' || key === 'PageDown' || code === 'ChannelDown' || (key === 'ArrowDown' && (isAnyFullscreenOrLandscape || publicViewerMode || document.activeElement?.closest('[data-tv-player-root]') !== null));

      if (isChUp || ((isAnyFullscreenOrLandscape || publicViewerMode) && volKeysChangeChannel && isVolUp)) {
        e.preventDefault();
        stepChannel(1, isVolUp ? 'Volume Up → Next CH' : 'CH +');
      } else if (isChDown || ((isAnyFullscreenOrLandscape || publicViewerMode) && volKeysChangeChannel && isVolDown)) {
        e.preventDefault();
        stepChannel(-1, isVolDown ? 'Volume Down → Prev CH' : 'CH -');
      } else if (key === 'Backspace' || key.toLowerCase() === 'l') {
        if (previousChannelObj) {
          e.preventDefault();
          recallPreviousChannel();
        }
      } else if (key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
        if (activeChannel) {
          showChannelOsd(activeChannel, isMuted ? 'Audio Unmuted' : 'Audio Muted');
        }
      } else if (key.toLowerCase() === 'k') {
        if (!youtubeVideoId && singleVideoRef.current) {
          e.preventDefault();
          if (singleVideoRef.current.paused) {
            singleVideoRef.current.play().catch(() => {});
          } else {
            singleVideoRef.current.pause();
          }
        }
      } else if (key.toLowerCase() === 'i' && !publicViewerMode) {
        // PublicTVViewer already manages its own `i` OSD banner state; Studio uses TVPlayer's Now & Next OSD
        e.preventDefault();
        toggleProgramInfoHud();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    try {
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && navigator.mediaSession) {
        navigator.mediaSession.setActionHandler('nexttrack', () => stepChannel(1, 'Next CH'));
        navigator.mediaSession.setActionHandler('previoustrack', () => stepChannel(-1, 'Prev CH'));
      }
    } catch {}

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      try {
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && navigator.mediaSession) {
          navigator.mediaSession.setActionHandler('nexttrack', null);
          navigator.mediaSession.setActionHandler('previoustrack', null);
        }
      } catch {}
    };
  }, [
    activeChannel,
    channels.length,
    commitNumericDial,
    context?.setActiveChannelId,
    isAnyFullscreenOrLandscape,
    isCustomInjectOpen,
    isFeedSelectorOpen,
    isFloatingAdPanelOpen,
    isMultiView,
    isMuted,
    isPipActive,
    numericDialDigits,
    previousChannelObj,
    publicViewerMode,
    recallPreviousChannel,
    showChannelOsd,
    stepChannel,
    suspended,
    toggleMute,
    toggleProgramInfoHud,
    volKeysChangeChannel,
    youtubeVideoId,
  ]);

  const fsDrawerCategories = useMemo(() => {
    const priorityOrder = [
      'All',
      'Pakistan',
      'India',
      'Indonesia',
      'News',
      'Sports',
      'Entertainment',
      'Movies',
      'Music',
      'Kids',
      'Religious',
      'Educational',
      'Documentary',
      'Lifestyle',
      'Business',
    ];
    const set = new Set<string>(['All']);
    channels.forEach((c) => {
      if (c.category) {
        const base = c.category.split('·')[0].trim();
        if (base) set.add(base);
      }
    });
    const ordered = priorityOrder.filter((c) => set.has(c));
    set.forEach((c) => {
      if (!ordered.includes(c)) ordered.push(c);
    });
    return ordered;
  }, [channels]);

  const fsDrawerChannels = useMemo(() => {
    const q = fsDrawerSearch.trim().toLowerCase();
    return channels.filter((c) => {
      if (fsDrawerCategory !== 'All') {
        const base = (c.category || '').split('·')[0].trim().toLowerCase();
        if (base !== fsDrawerCategory.toLowerCase()) return false;
      }
      if (!q) return true;
      return (
        c.channelName.toLowerCase().includes(q) ||
        String(c.channelNumber).includes(q) ||
        (c.category || '').toLowerCase().includes(q)
      );
    });
  }, [channels, fsDrawerCategory, fsDrawerSearch]);

  // Auto-activate floating PiP when user scrolls down to EPG Guide or VOD Catalog
  useEffect(() => {
    if (publicViewerMode || !autoPipOnScroll || hideSlotPlaceholder) return;
    const anchorEl = slotAnchorRef.current;
    if (!anchorEl || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (!entry.isIntersecting && entry.boundingClientRect.bottom < 80) {
          if (!pipDismissedWhileScrolledRef.current && !isLandscapeMode && !isFullscreen) {
            setPipActive(true);
          }
        } else if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
          pipDismissedWhileScrolledRef.current = false;
          setPipActive(false);
        }
      },
      { threshold: [0, 0.35] }
    );

    observer.observe(anchorEl);
    return () => observer.disconnect();
  }, [autoPipOnScroll, hideSlotPlaceholder, isFullscreen, isLandscapeMode, publicViewerMode, setPipActive]);

  // Global drag listeners for movable Picture-in-Picture corner window
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!pipDragStartRef.current) return;
      const dx = e.clientX - pipDragStartRef.current.pointerX;
      const dy = e.clientY - pipDragStartRef.current.pointerY;
      setPipOffset({
        x: Math.min(60, Math.max(-window.innerWidth + 320, pipDragStartRef.current.origX + dx)),
        y: Math.min(60, Math.max(-window.innerHeight + 220, pipDragStartRef.current.origY + dy)),
      });
    };
    const onPointerUp = () => {
      pipDragStartRef.current = null;
    };
    const onResize = () => {
      setPipOffset((prev) => ({
        x: Math.min(60, Math.max(-window.innerWidth + 320, prev.x)),
        y: Math.min(60, Math.max(-window.innerHeight + 220, prev.y)),
      }));
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const togglePipMode = useCallback(() => {
    if (isLandscapeMode || isFullscreen) {
      setIsLandscapeMode(false);
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    }
    if (rawPipState) {
      pipDismissedWhileScrolledRef.current = true;
      setPipActive(false);
    } else {
      pipDismissedWhileScrolledRef.current = false;
      setPipOffset({ x: 0, y: 0 });
      setPipActive(true);
    }
  }, [isFullscreen, isLandscapeMode, rawPipState, setPipActive]);

  const dockPipBackToMain = useCallback(() => {
    pipDismissedWhileScrolledRef.current = false;
    setPipActive(false);
    onDockToMainPlayer?.();
    const el = document.getElementById('player');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [onDockToMainPlayer, setPipActive]);

  const stepPipChannel = useCallback(
    (delta: number) => {
      if (!channels.length || !context?.setActiveChannelId) return;
      const curIdx = channels.findIndex((c) => c.channelId === activeChannelId);
      const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + channels.length) % channels.length;
      const target = channels[nextIdx];
      if (target) {
        context.setActiveChannelId(target.channelId);
      }
    },
    [activeChannelId, channels, context]
  );

  const triggerNativeBrowserPip = useCallback(async () => {
    const vid = singleVideoRef.current as any;
    if (!vid) return;
    try {
      if (document.pictureInPictureElement === vid) {
        await document.exitPictureInPicture();
      } else if (typeof vid.requestPictureInPicture === 'function') {
        await vid.requestPictureInPicture();
      }
    } catch {}
  }, []);

  return (
    <div
      ref={slotAnchorRef}
      data-tv-player-root="true"
      tabIndex={-1}
      className={hideSlotPlaceholder && isPipActive ? 'relative w-full h-0 overflow-visible focus:outline-none' : 'relative w-full focus:outline-none'}
    >
    <div
      ref={containerRef}
      onClick={revealTouchControls}
      onMouseMove={revealTouchControls}
      onTouchStart={handlePlayerTouchStart}
      onTouchMove={handlePlayerTouchMove}
      onTouchEnd={handlePlayerTouchEnd}
      onTouchCancel={handlePlayerTouchCancel}
      style={
        isPipActive
          ? {
              transform: `translate3d(${pipOffset.x}px, ${pipOffset.y}px, 0)`,
            }
          : undefined
      }
      className={`${
        isLandscapeMode
          ? 'fixed inset-0 z-[85] bg-black flex items-center justify-center overflow-hidden select-none touch-pan-y'
          : isPipActive
          ? `fixed bottom-4 right-4 z-[60] bg-black rounded-2xl overflow-hidden shadow-2xl border-2 border-cyan-500/70 ring-1 ring-black/60 group select-none transition-[width] duration-200 ${
              isPipExpanded
                ? 'w-[340px] sm:w-[460px] aspect-video'
                : 'w-[280px] sm:w-[360px] aspect-video'
            }`
          : isFullscreen || externalIsFullscreen || externalIsLandscape
          ? 'relative w-full h-full bg-black overflow-hidden group select-none touch-pan-y'
          : `relative w-full min-h-[210px] sm:min-h-[280px] bg-black rounded-xl overflow-hidden shadow-2xl border border-gray-800 group select-none touch-pan-y transition-all ${
              effectiveAspectRatio === '9:16'
                ? 'aspect-[9/16] max-h-[82vh] mx-auto'
                : effectiveAspectRatio === '4:3'
                ? 'aspect-[4/3]'
                : effectiveAspectRatio === '21:9'
                ? 'aspect-[21/9]'
                : 'aspect-video'
            }`
      }`}
    >
      <div
        style={
          isLandscapeMode && isViewportPortrait
            ? { width: '100dvh', height: '100dvw' }
            : undefined
        }
        className={
          isLandscapeMode && isViewportPortrait
            ? 'shrink-0 flex-none rotate-90 relative flex items-center justify-center bg-black'
            : 'absolute inset-0 w-full h-full'
        }
      >
      {/* ======================================================== */}
      {/* VIEW A: SINGLE VIEW (Standard Main Program Feed)         */}
      {/* ======================================================== */}
      {(!isMultiView || isAdBreakActive) && (
        <div
          style={isAnyFullscreenOrLandscape ? { containerType: 'size' } : undefined}
          className="absolute inset-0 w-full h-full flex items-center justify-center overflow-hidden bg-black"
        >
          <div
            style={
              isAnyFullscreenOrLandscape && fitMode !== 'cover'
                ? {
                    width: `min(100cqw, calc(100cqh * ${aspectRatioNumeric}))`,
                    height: `min(100cqh, calc(100cqw / ${aspectRatioNumeric}))`,
                  }
                : undefined
            }
            className={
              isAnyFullscreenOrLandscape && fitMode !== 'cover'
                ? 'relative max-w-full max-h-full overflow-hidden bg-black flex items-center justify-center shrink-0'
                : 'relative w-full h-full overflow-hidden bg-black flex items-center justify-center'
            }
          >
          {/* Case 0A: In-Browser Live Studio or Screen Share is Broadcasting (yields cleanly during SCTE-35 ad breaks) */}
          {!isAdBreakActive && ((isScreenSharing && screenShareStream) || (isLiveStudioBroadcasting && liveStudioStream)) ? (
            <div className="relative w-full h-full bg-black flex items-center justify-center">
              <div
                className={`w-full h-full flex items-center justify-center transition-all duration-700 ease-out ${
                  effectiveOnAirGraphic?.isActive && effectiveOnAirGraphic.mode === 'l_bar'
                    ? 'origin-top-right scale-[0.80] translate-x-[9%] -translate-y-[8%] shadow-2xl rounded-xl overflow-hidden ring-2 ring-blue-500/50'
                    : 'scale-100 translate-x-0 translate-y-0'
                }`}
              >
                <video
                  key={
                    isScreenSharing && screenShareStream
                      ? `scr-${screenShareStream.id}`
                      : `cam-${liveStudioStream?.id || 'live'}`
                  }
                  ref={(el) => {
                    if (el) {
                      singleVideoRef.current = el;
                      const directStream =
                        isScreenSharing && screenShareStream ? screenShareStream : liveStudioStream || screenShareStream;
                      if (directStream && el.srcObject !== directStream) {
                        el.srcObject = directStream;
                        el.muted = isMuted;
                        el.play().catch(() => {
                          el.muted = true;
                          setIsMuted(true);
                          el.play().catch(() => {});
                        });
                      }
                    }
                  }}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    v.play().catch(() => {
                      v.muted = true;
                      setIsMuted(true);
                      v.play().catch(() => {});
                    });
                  }}
                  className="w-full h-full object-contain bg-black"
                  playsInline
                  autoPlay
                  muted={isMuted}
                />
              </div>
              <div className="absolute top-3 left-3 right-3 z-30 flex items-center justify-between bg-slate-950/90 border border-slate-700/80 text-white px-3 py-1.5 rounded-lg shadow-xl backdrop-blur-md text-xs font-mono">
                <div className="flex items-center gap-2 truncate">
                  <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
                  <span className="font-bold text-red-400 shrink-0">
                    {isScreenSharing ? '🖥️ LIVE SCREEN SHARE ON AIR' : '🔴 LIVE STUDIO BROADCAST ON AIR'}
                  </span>
                  {context?.screenShareNotice && (
                    <span className="text-[11px] text-amber-300 font-sans truncate hidden md:inline bg-amber-950/60 px-2 py-0.5 rounded border border-amber-800">
                      {context.screenShareNotice}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {context?.screenShareNotice && typeof window !== 'undefined' && window.self !== window.top && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-0.5 bg-amber-600 hover:bg-amber-500 text-black text-[10px] font-sans font-bold rounded transition-colors shadow flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Open in New Tab</span>
                    </a>
                  )}
                  {isScreenSharing && stopScreenShare && (
                    <button
                      type="button"
                      onClick={() => stopScreenShare()}
                      className="px-2.5 py-0.5 bg-red-600 hover:bg-red-500 text-white text-[10px] font-sans font-bold rounded transition-colors shadow"
                    >
                      Stop Share
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : !isAdBreakActive && youtubeVideoId && !isSmartFailoverEngaged ? (
            /* Case 0B: Universal Direct YouTube Video Ingest Embed Player (Auto-Playing Resilient IFrame) */
            <div className="absolute inset-0 w-full h-full bg-black flex items-center justify-center">
              {/* Direct Resilient YouTube Embed (youtube-nocookie with autoplay, mute, and inline JS API) */}
              <div
                className={`w-full h-full transition-all duration-700 ease-out ${
                  effectiveOnAirGraphic?.isActive && effectiveOnAirGraphic.mode === 'l_bar'
                    ? 'origin-top-right scale-[0.80] translate-x-[9%] -translate-y-[8%] shadow-2xl rounded-xl overflow-hidden ring-2 ring-blue-500/50'
                    : 'scale-100 translate-x-0 translate-y-0'
                }`}
              >
                <iframe
                  key={`yt-broadcast-${youtubeVideoId}-${activeChannelId}`}
                  src={`${buildYouTubeEmbedUrl(youtubeVideoId, {
                    autoplay: true,
                    mute: isMuted,
                    controls: true,
                    playsinline: true,
                    useNoCookie: false,
                  })}&start=${initialYouTubeStartTime}`}
                  onLoad={(e) =>
                    StreamAuditService.sendYouTubeHandshake(
                      e.currentTarget,
                      `TVPlayer YouTube Ingest (${activeChannelId})`,
                      youtubeVideoId
                    )
                  }
                  referrerPolicy="strict-origin-when-cross-origin"
                  className="w-full h-full border-0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                  allowFullScreen
                  title="Broadcast YouTube Ingest Monitor"
                />
              </div>

              {/* Mobile edge swipe rails over YouTube embeds so edge swipes switch channels without blocking center taps */}
              {channels.length > 1 && (
                <>
                  <div
                    aria-hidden="true"
                    className="sm:hidden absolute left-0 top-12 bottom-16 w-6 z-10 touch-pan-y"
                  />
                  <div
                    aria-hidden="true"
                    className="sm:hidden absolute right-0 top-12 bottom-16 w-6 z-10 touch-pan-y"
                  />
                </>
              )}

              {/* YouTube Ingest Status & Quick Failover Bar (Operator Mode Only) */}
              {!publicViewerMode && !isCleanTvView && (
                <div className="absolute top-2 left-2 right-2 z-20 flex items-center justify-between p-2 bg-slate-950/85 border border-slate-800/80 rounded-lg backdrop-blur-md text-xs text-white">
                  <div className="flex items-center gap-2 truncate">
                    <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
                    <span className="text-[11px] font-mono text-slate-300 truncate">
                      YouTube Ingest Feed · ID: {youtubeVideoId}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setTestFeedOverride(SAMPLE_STREAMS.SPORTS_LIVE);
                        BroadcastLogger.logRecovery(
                          'FALLBACK_ENGAGED',
                          'Switched to master live sports HLS backup feed.'
                        );
                      }}
                      className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[10px] rounded transition-colors flex items-center gap-1 shadow"
                      title="Switch to backup broadcast feed if YouTube owner restricts embedding"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Switch to Backup Feed</span>
                    </button>
                    <a
                      href={`https://www.youtube.com/watch?v=${youtubeVideoId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] rounded border border-slate-700 transition-colors flex items-center gap-1"
                    >
                      <span>Watch on YouTube</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              )}

              {/* Recovery Dialog when YouTube restricts embedding (Error 150/101 "Watch on YouTube") */}
              {youtubeEmbedBlocked && (
                <div className="absolute inset-0 z-30 bg-black/92 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center animate-fadeIn">
                  <div className="w-14 h-14 rounded-full bg-red-950/90 border-2 border-red-500/80 flex items-center justify-center mb-3 shadow-xl">
                    <ShieldAlert className="w-7 h-7 text-red-400" />
                  </div>
                  <h3 className="text-base font-bold text-white mb-1">
                    Content Owner Disabled Embedding (YouTube Error 150/101)
                  </h3>
                  <p className="text-xs text-slate-300 max-w-md mb-4 leading-relaxed">
                    The video owner disabled playback in third-party embedded players. To keep your broadcast line uninterrupted, switch to the verified live broadcast feed or watch directly on YouTube.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setYoutubeEmbedBlocked(false);
                        setTestFeedOverride(SAMPLE_STREAMS.SPORTS_LIVE);
                      }}
                      className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-lg shadow-lg flex items-center gap-1.5 transition-all transform hover:scale-105"
                    >
                      <Play className="w-3.5 h-3.5 fill-white" />
                      <span>Engage Broadcast Backup Master (60fps HLS)</span>
                    </button>
                    <a
                      href={`https://www.youtube.com/watch?v=${youtubeVideoId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-lg border border-slate-600 flex items-center gap-1.5 transition-all"
                    >
                      <span>Watch Directly on YouTube</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => setYoutubeEmbedBlocked(false)}
                      className="px-3 py-2 bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white text-xs rounded-lg transition-all"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : !isAdBreakActive && googleDriveFileId && !directDriveBlobUrl && !isSmartFailoverEngaged ? (
            <div className="relative w-full h-full bg-black flex items-center justify-center">
              {/* Google Drive Stream Header Bar (Always Visible) */}
              <div className="absolute top-2 left-2 right-2 z-30 flex items-center justify-between p-2.5 bg-slate-950/95 border border-amber-500/60 rounded-xl backdrop-blur-md text-xs text-white shadow-2xl">
                <div className="flex items-center gap-2 truncate">
                  <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                  <span className="font-bold text-amber-400 font-mono tracking-wider shrink-0">
                    📁 GOOGLE DRIVE ON AIR
                  </span>
                  <span className="text-[11px] font-mono text-slate-300 truncate hidden sm:inline">
                    ID: {googleDriveFileId}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={`https://drive.google.com/file/d/${googleDriveFileId}/view`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1 bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow"
                    title="Open this file directly in Google Drive in a new tab"
                  >
                    <span>Open in Drive</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>

                  <button
                    type="button"
                    onClick={() => {
                      setTestFeedOverride(SAMPLE_STREAMS.SPORTS_LIVE);
                    }}
                    className="px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg border border-slate-700 transition-colors flex items-center gap-1"
                    title="Switch to backup broadcast feed"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Switch Feed</span>
                  </button>
                </div>
              </div>

              {/* The Google Drive Video Frame */}
              <div
                className={`w-full h-full transition-all duration-700 ease-out ${
                  effectiveOnAirGraphic?.isActive && effectiveOnAirGraphic.mode === 'l_bar'
                    ? 'origin-top-right scale-[0.80] translate-x-[9%] -translate-y-[8%] shadow-2xl rounded-xl overflow-hidden ring-2 ring-blue-500/50'
                    : 'scale-100 translate-x-0 translate-y-0'
                }`}
              >
                <iframe
                  key={`drive-preview-${googleDriveFileId}`}
                  src={`https://drive.google.com/file/d/${googleDriveFileId}/preview`}
                  className="w-full h-full border-0 pt-10"
                  allow="autoplay; encrypted-media; fullscreen"
                  allowFullScreen
                  title="Google Drive Video Feed"
                />
              </div>

              {!context?.googleAccessToken && (
                <div className="absolute bottom-3 right-3 z-20">
                  <button
                    onClick={() => context?.signIn?.()}
                    className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg shadow-xl flex items-center gap-1.5 transition-all"
                  >
                    <span>Connect Google Drive for Direct 4K Stream</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* Case 2: Unified Master Broadcast Video Element — Permanent in DOM across all ratios and settings */
            <div className="absolute inset-0 w-full h-full flex items-center justify-center overflow-hidden bg-slate-950">
              {/* Main Program Video Container (Squeezed smoothly to top-right if l_bar is active) */}
              <div
                className={`w-full h-full flex items-center justify-center transition-all duration-700 ease-out ${
                  effectiveOnAirGraphic?.isActive && effectiveOnAirGraphic.mode === 'l_bar'
                    ? 'origin-top-right scale-[0.80] translate-x-[9%] -translate-y-[8%] shadow-2xl rounded-xl overflow-hidden ring-2 ring-blue-500/50'
                    : 'scale-100 translate-x-0 translate-y-0'
                }`}
              >
                {/* Optional Blurred Ambient Backdrop for 9:16 vertical mode without unmounting primary video */}
                {effectiveAspectRatio === '9:16' && streamUrl && !streamUrl.startsWith('blob:') && !isHlsStreamUrl(streamUrl) && (
                  <video
                    src={streamUrl}
                    className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-40 scale-125 pointer-events-none"
                    muted
                    playsInline
                    onError={() => {}}
                  />
                )}
                {/* Permanent Main Program Video Element */}
                <video
                  key={`main-vid-${videoElementEpoch}`}
                  ref={singleVideoRef}
                  data-apex-main-player="true"
                  className={`${
                    effectiveAspectRatio === '9:16'
                      ? `relative max-h-full max-w-full z-10 ${fitMode === 'cover' ? 'w-full h-full object-cover' : 'object-contain'}`
                      : `w-full h-full ${fitMode === 'cover' ? 'object-cover' : 'object-contain'}`
                  }`}
                  playsInline
                  preload="auto"
                  crossOrigin={isSameOriginMediaUrl(activePlayableUrl) ? 'anonymous' : undefined}
                  muted={isMuted}
                  onPlay={() => {
                    setIsPlaying(true);
                    setIsBufferStalled(false);
                    void audioGainControllerRef.current?.resumeIfSuspended();
                  }}
                  onPause={() => setIsPlaying(false)}
                  onTimeUpdate={handleVideoTimeUpdate}
                  onLoadedMetadata={(e) => {
                    const v = e.target as HTMLVideoElement;
                    const w = v.videoWidth;
                    const h = v.videoHeight;
                    setDuration(v.duration || 0);

                    // Seek to continuous channel playout offset immediately upon metadata decode (never during commercials)
                    if (isAdBreakActive) {
                      try {
                        v.currentTime = 0;
                        persistentPlaybackTimeRef.current = 0;
                      } catch {}
                    } else {
                      const continuousTime = context?.getChannelPlayoutTime?.(activeChannelId, v.duration) ?? persistentPlaybackTimeRef.current;
                      if (continuousTime > 0.5 && v.duration && !isNaN(v.duration) && continuousTime < v.duration - 1) {
                        try {
                          v.currentTime = continuousTime;
                          persistentPlaybackTimeRef.current = continuousTime;
                        } catch {}
                      }
                    }

                    if (w === 0 || h === 0) {
                      BroadcastLogger.logVideo(
                        'METADATA_LOADED_WARNING',
                        'Video metadata loaded with 0x0 dimensions (no decodable video frame / audio-only stream).',
                        { width: w, height: h, duration: v.duration, readyState: v.readyState, activeUrl: activePlayableUrl },
                        'warn'
                      );
                    } else {
                      BroadcastLogger.logVideo(
                        'METADATA_LOADED',
                        `Video decoded: ${w}x${h}, duration: ${v.duration ? Math.round(v.duration) + 's' : 'live'}.`,
                        { resolution: `${w}x${h}`, width: w, height: h, duration: v.duration },
                        'success'
                      );
                    }

                    if (v.videoHeight > v.videoWidth) {
                      setDetectedRatio('9:16');
                    } else if (Math.abs(v.videoWidth / v.videoHeight - 4 / 3) < 0.1) {
                      setDetectedRatio('4:3');
                    } else if (v.videoWidth / v.videoHeight > 2.0) {
                      setDetectedRatio('21:9');
                    } else {
                      setDetectedRatio('16:9');
                    }
                  }}
                  onError={handleVideoError}
                  onWaiting={() => {
                    if (waitDebounceRef.current) clearTimeout(waitDebounceRef.current);
                    waitDebounceRef.current = setTimeout(() => {
                      waitDebounceRef.current = null;
                      const v = singleVideoRef.current;
                      if (!v || v.paused || v.ended || v.readyState >= 3) return;
                      setIsBufferStalled(true);
                      setBufferHealth('stalled');
                      playout?.reportBufferStall?.(true);
                      BroadcastLogger.logVideo('BUFFER_STALLED', 'Video element waiting on stream data (>1.5s).', {}, 'warn');
                    }, 1500);
                  }}
                  onCanPlay={() => {
                    if (waitDebounceRef.current) {
                      clearTimeout(waitDebounceRef.current);
                      waitDebounceRef.current = null;
                    }
                    if (tuningSafetyTimerRef.current) {
                      clearTimeout(tuningSafetyTimerRef.current);
                      tuningSafetyTimerRef.current = null;
                    }
                    setIsTuningStream(false);
                    setIsBufferStalled(false);
                  }}
                  onPlaying={() => {
                    if (waitDebounceRef.current) {
                      clearTimeout(waitDebounceRef.current);
                      waitDebounceRef.current = null;
                    }
                    if (tuningSafetyTimerRef.current) {
                      clearTimeout(tuningSafetyTimerRef.current);
                      tuningSafetyTimerRef.current = null;
                    }
                    setIsTuningStream(false);
                    setIsBufferStalled(false);
                    setPlaybackError(null);
                    playout?.reportBufferStall?.(false);
                    context?.reportChannelHealth?.(activeChannelId, {
                      status: 'ON AIR',
                      rawHealth: 'optimal',
                      reason: 'Live stream active',
                    });
                    BroadcastLogger.logVideo('PLAYBACK_RESUMED', 'Video element playback resumed.', {}, 'info');
                  }}
                  onEnded={() => {
                    if (waitDebounceRef.current) {
                      clearTimeout(waitDebounceRef.current);
                      waitDebounceRef.current = null;
                    }
                    // Auto-loop and replay video seamlessly; only reset main timeline anchor for regular program content
                    BroadcastLogger.logVideo('PLAYBACK_ENDED_LOOP', 'Video completed. Auto-looping and replaying on-air stream.', { url: activePlayableUrl, isAdBreakActive });
                    if (singleVideoRef.current) {
                      singleVideoRef.current.currentTime = 0;
                      singleVideoRef.current.play().catch(() => {});
                    }
                    if (!isAdBreakActive && context?.calibrateChannelPlayoutTime) {
                      context.calibrateChannelPlayoutTime(activeChannelId, 0, duration);
                    }
                  }}
                />
              </div>
            </div>
          )}

          {/* Crisp Non-Blocking Broadcast Tuning Transition Slate */}
          {isTuningStream && !playbackError && !youtubeVideoId && !googleDriveFileId && !isSmartFailoverEngaged && !isAdBreakActive && !isPipActive && (
            <div className="absolute inset-0 z-20 pointer-events-none flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px]">
              <div className="bg-slate-950/90 border border-slate-700/80 rounded-xl px-4 py-3 shadow-2xl flex items-center gap-3 max-w-[88%]">
                <ResilientChannelLogo
                  logoUrl={activeChannel?.logoUrl}
                  alt={activeChannel?.channelName || 'Live TV'}
                  className="w-8 h-6 rounded object-contain bg-black border border-white/15 shrink-0"
                  fallbackSize="sm"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums">
                    <span className="font-bold text-red-400">CH {activeChannel?.channelNumber || '101'}</span>
                    <span className="text-slate-500" aria-hidden="true">·</span>
                    <span className="font-bold text-white truncate">{activeChannel?.channelName || 'Live TV'}</span>
                  </div>
                  <div className="text-[11px] text-cyan-300 flex items-center gap-1.5 mt-0.5">
                    <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                    <span className="truncate">Tuning live broadcast stream...</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Automated Smart Failover: Technical Difficulties Slate */}
          {isSmartFailoverEngaged && smartFailover?.backupType === 'technical_slate' && (
            <div className="absolute inset-0 z-40 bg-slate-950 flex flex-col justify-between overflow-hidden select-none">
              {/* Top Broadcast Color Bars Strip */}
              <div className="grid grid-cols-7 h-2.5 w-full shrink-0">
                <div className="bg-slate-200" />
                <div className="bg-yellow-400" />
                <div className="bg-cyan-400" />
                <div className="bg-emerald-400" />
                <div className="bg-fuchsia-500" />
                <div className="bg-red-500" />
                <div className="bg-blue-600" />
              </div>

              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-slate-950 via-slate-900/95 to-slate-950">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[11px] font-mono font-bold uppercase tracking-widest mb-4">
                  <ShieldAlert className="w-4 h-4 text-amber-400" />
                  <span>SMART FAILOVER · STANDBY SLATE</span>
                </div>

                <h3 className="text-xl sm:text-2xl font-black tracking-tight text-white mb-2">
                  Experiencing Technical Difficulties
                </h3>
                <p className="text-xs sm:text-sm text-slate-300 max-w-md mb-4">
                  CH {activeChannel?.channelNumber || '101'} · {activeChannel?.channelName || 'Broadcast Network'} is temporarily holding on automated standby while our signal monitor probes primary recovery.
                </p>

                {smartFailover.triggerReason && (
                  <div className="px-3 py-2 rounded-xl bg-slate-900/90 border border-slate-800 text-[11px] font-mono text-amber-200/90 max-w-lg mb-5">
                    Fault Reason: {smartFailover.triggerReason}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => context?.setSmartFailoverConfig?.({ backupType: 'backup_feed' })}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-lg shadow-lg flex items-center gap-1.5 transition-all"
                  >
                    <Tv className="w-3.5 h-3.5" />
                    <span>Switch to Backup Master Loop</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => context?.restoreFromFailover?.()}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-lg shadow-lg flex items-center gap-1.5 transition-all"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Probe &amp; Restore Primary Feed</span>
                  </button>
                </div>
              </div>

              <div className="px-4 py-2 bg-black/70 border-t border-slate-800 flex items-center justify-between text-[10px] font-mono text-slate-400">
                <span>AUTO-RECOVERY PROBE ACTIVE (22S INTERVAL)</span>
                <span>FAILOVERS SESSION: {smartFailover.failoverCount}</span>
              </div>
            </div>
          )}

          {/* Automated Smart Failover: Active Backup Loop Banner */}
          {isSmartFailoverEngaged && smartFailover?.backupType === 'backup_feed' && (
            <div className="absolute top-3 right-3 z-30 pointer-events-auto max-w-sm bg-slate-950/90 border border-amber-500/60 text-white rounded-xl px-3 py-2 shadow-2xl backdrop-blur-md flex items-center gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-black uppercase tracking-wider text-amber-300">
                  SMART FAILOVER · BACKUP FEED ON AIR
                </div>
                <div className="text-[10px] text-slate-300 truncate">
                  {smartFailover.triggerReason || 'Primary signal interrupted — playing backup loop'}
                </div>
              </div>
              {!publicViewerMode && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => context?.setSmartFailoverConfig?.({ backupType: 'technical_slate' })}
                    className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-semibold rounded border border-slate-700"
                    title="Switch failover output to Technical Difficulties Slate"
                  >
                    Slate
                  </button>
                  <button
                    type="button"
                    onClick={() => context?.restoreFromFailover?.()}
                    className="px-2 py-1 bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold rounded flex items-center gap-1"
                    title="Attempt to restore primary stream"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Restore</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Robust Codec Diagnostic & Playback Fallback Layer */}
          {(isAudioOnlyTrackDetected || playbackError || showCodecDiagnostics) && !isSmartFailoverEngaged && (
            <div className="absolute top-14 left-3 right-3 sm:left-4 sm:right-auto z-30 bg-slate-950/95 border border-amber-500/80 text-white rounded-2xl p-4 shadow-2xl backdrop-blur-md max-w-md animate-fadeIn">
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-xs font-bold text-amber-300">
                    Codec Diagnostics &amp; Engine Fallback
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800">
                    {playbackEngine.toUpperCase()} ENGINE
                  </span>
                  {showCodecDiagnostics && (
                    <button
                      type="button"
                      onClick={() => setShowCodecDiagnostics(false)}
                      className="p-1 text-slate-400 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Status Explanation */}
              <div className="space-y-1 mb-3">
                {isAudioOnlyTrackDetected ? (
                  <p className="text-[11px] text-amber-100 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      <strong>Audio-Only Track Decoded:</strong> The browser plays sound but lacks hardware decoding for this video codec (e.g. HEVC/H.265 or 10-bit H.264).
                    </span>
                  </p>
                ) : playbackError ? (
                  <p className="text-[11px] text-red-200 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                    <span>{playbackError}</span>
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-300">
                    Hardware acceleration and media decoding diagnostics for active broadcast feed.
                  </p>
                )}
              </div>

              {/* Hardware Acceleration Warning if GPU decoding is absent */}
              {mediaReport && !mediaReport.hasHardwareAcceleration && (
                <div className="p-2.5 mb-3 bg-amber-950/60 border border-amber-500/60 rounded-xl text-amber-200 text-[11px] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold text-amber-300 block">
                      Hardware Acceleration Disabled (CPU Fallback)
                    </span>
                    <span className="text-[10px] text-amber-200/90 leading-tight">
                      Browser lacks GPU decoding for 1080p60/4K streams (powerEfficient: false). High-bitrate playback will use CPU software decoding which may cause high CPU load or frame drops.
                    </span>
                  </div>
                </div>
              )}

              {/* Browser Codec Support Matrix */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-2.5 mb-3 text-[10px] font-mono">
                <div className="text-slate-400 font-bold mb-1.5 uppercase tracking-wider text-[9px] flex items-center justify-between">
                  <span>Browser Codec Support Matrix:</span>
                  {mediaReport && (
                    <span className={mediaReport.hasHardwareAcceleration ? 'text-emerald-400' : 'text-amber-400'}>
                      {mediaReport.hasHardwareAcceleration ? 'GPU ACCELERATED' : 'CPU SOFTWARE'}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-slate-950 border border-slate-800/80">
                    <span className="text-slate-400">H.264 (AVC)</span>
                    <span className={codecSupport.h264 ? 'text-emerald-400 font-bold' : 'text-red-400'}>
                      {codecSupport.h264 ? '✓ DECODE' : '✗ NO'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-slate-950 border border-slate-800/80">
                    <span className="text-slate-400">HEVC (H.265)</span>
                    <span className={codecSupport.hevc ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                      {codecSupport.hevc ? '✓ DECODE' : '✗ UNSUPPORTED'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-slate-950 border border-slate-800/80">
                    <span className="text-slate-400">VP9 Profile</span>
                    <span className={codecSupport.vp9 ? 'text-emerald-400 font-bold' : 'text-slate-500'}>
                      {codecSupport.vp9 ? '✓ DECODE' : '✗ NO'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-2 py-1 rounded bg-slate-950 border border-slate-800/80">
                    <span className="text-slate-400">MSE Extensions</span>
                    <span className={codecSupport.mse ? 'text-emerald-400 font-bold' : 'text-red-400'}>
                      {codecSupport.mse ? '✓ READY' : '✗ NO'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons: Retry, Switch HTML5 ⇄ MSE, Auto-Optimize */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleRetryPlayback()}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 shadow"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retry Playback</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRetryPlayback(playbackEngine === 'html5' ? 'mse' : 'html5')}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-lg border border-slate-700 transition-colors flex items-center gap-1.5"
                >
                  <Activity className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Switch to {playbackEngine === 'html5' ? 'MSE Pipeline' : 'HTML5 Direct'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleAutoOptimizeCurrentVideo}
                  disabled={isOptimizingVideo}
                  className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 shadow"
                  title="Transcode video to universal 8-bit H.264/AAC for 100% video & audio playback"
                >
                  {isOptimizingVideo ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{isOptimizingVideo ? 'Transcoding 4K/MP4...' : 'Auto-Optimize Codec (H.264)'}</span>
                </button>
              </div>
            </div>
          )}

          {/* ======================================================== */}
          {/* COMMERCIAL BREAK OVERLAY HUD                             */}
          {/* ======================================================== */}
          {isAdBreakActive && activeAdBreak && (
            <div className="absolute inset-0 z-40 pointer-events-none flex flex-col justify-between overflow-hidden animate-fadeIn">
              {isImageAdBreak && activeAdStreamUrl && (
                <img
                  src={activeAdStreamUrl}
                  alt={activeAdBreak.title || 'Sponsored Ad'}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="absolute inset-0 z-0 w-full h-full object-contain bg-black"
                />
              )}
              {/* Top Minimal Broadcast Commercial Pill */}
              <div className="relative z-50 pointer-events-auto flex items-center justify-between p-3 sm:p-4 bg-gradient-to-b from-black/85 via-black/40 to-transparent">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded bg-black/80 border border-white/15 text-amber-300 font-mono text-xs font-bold tabular-nums shadow">
                    Ad · 0:{(playout?.adTimeRemainingSeconds ?? 0) < 10 ? '0' : ''}
                    {playout?.adTimeRemainingSeconds ?? 0}
                  </span>
                  {activeAdBreak.advertiser && (
                    <span className="hidden sm:inline-block px-2 py-0.5 rounded bg-black/65 border border-white/10 text-slate-200 text-[11px] font-semibold">
                      {activeAdBreak.advertiser}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const nextMuted = !isMuted;
                      setIsMuted(nextMuted);
                      if (singleVideoRef.current) singleVideoRef.current.muted = nextMuted;
                    }}
                    className="p-1.5 rounded-lg bg-black/75 hover:bg-black text-white border border-white/20 transition-colors text-xs flex items-center gap-1 shadow"
                    title={isMuted ? 'Unmute ad' : 'Mute ad'}
                  >
                    {isMuted ? (
                      <VolumeX className="w-4 h-4 text-amber-400" />
                    ) : (
                      <Volume2 className="w-4 h-4 text-emerald-400" />
                    )}
                  </button>
                </div>
              </div>

              {/* Bottom Sponsor Strip */}
              <div className="relative z-50 pointer-events-auto p-3 sm:p-4 bg-gradient-to-t from-black/95 via-black/75 to-transparent space-y-2">
                <div className="w-full bg-slate-800/80 h-1 rounded-full overflow-hidden">
                  <div
                    className="bg-amber-400 h-full transition-all duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(
                          0,
                          ((activeAdBreak.durationSeconds - (playout?.adTimeRemainingSeconds ?? 0)) /
                            Math.max(1, activeAdBreak.durationSeconds)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-0.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {activeAdBreak.thumbnailUrl && (
                      <img
                        src={activeAdBreak.thumbnailUrl}
                        alt={activeAdBreak.advertiser || activeAdBreak.title}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                        className="hidden sm:block w-12 h-8 rounded object-cover border border-white/15 bg-black shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-bold text-white truncate">
                        {activeAdBreak.advertiser ? `${activeAdBreak.advertiser} · ` : ''}
                        {activeAdBreak.title}
                      </div>
                      <p className="text-[11px] text-slate-300 truncate">
                        Back to {activeChannel?.channelName || 'Live TV'} next
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {activeAdBreak.callToActionUrl && (
                      <a
                        href={activeAdBreak.callToActionUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-lg shadow flex items-center gap-1.5 transition-colors"
                      >
                        <span>{activeAdBreak.callToActionText || 'Learn More'}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}

                    {!publicViewerMode && (
                      <button
                        type="button"
                        onClick={() => playout?.skipAdBreak()}
                        className="px-3 py-1.5 bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-200 hover:text-white font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5"
                        title="Return immediately to program feed"
                      >
                        <span>Resume Program</span>
                        <RotateCcw className="w-3 h-3 text-slate-400" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SCTE-35 Real-Time Cue Marker HUD Overlay */}
          {(activeScte35Marker || isScte35OverlayOpen) && (
            <div className="absolute top-16 right-4 z-30 pointer-events-auto bg-purple-950/95 border border-purple-500/80 text-white rounded-xl p-3 shadow-2xl backdrop-blur-md max-w-xs animate-in slide-in-from-right">
              <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-purple-800/60">
                <div className="flex items-center gap-1.5 text-[11px] font-black uppercase text-purple-300">
                  <Sparkles className="w-3.5 h-3.5 text-purple-400 animate-spin" />
                  <span>SCTE-35 IN-BAND CUE DETECTED</span>
                </div>
                <span className="text-[10px] bg-purple-900 border border-purple-700/80 px-1.5 py-0.5 rounded font-mono text-purple-200">
                  PID 0x01FF
                </span>
              </div>
              <div className="text-xs font-bold text-white">
                {activeScte35Marker?.segmentationTypeName || 'Provider Advertisement Start (0x34)'}
              </div>
              <div className="grid grid-cols-2 gap-2 text-[10px] font-mono text-purple-200 mt-2">
                <div>
                  <span className="text-purple-400 block text-[9px]">SPLICE EVENT:</span>
                  <span>0x{activeScte35Marker?.eventId?.toString(16).toUpperCase() || '429A'}</span>
                </div>
                <div className="text-right">
                  <span className="text-purple-400 block text-[9px]">DURATION:</span>
                  <span className="text-amber-300 font-bold">
                    {activeScte35Marker ? `${activeScte35Marker.durationSeconds}.00s Break` : '30.00s Pod'}
                  </span>
                </div>
              </div>
              <div className="text-[9px] font-mono text-slate-400 mt-1 truncate">
                UPID: {activeScte35Marker?.upid || 'KAARO-DPI-2026-X99'}
              </div>
            </div>
          )}

          {/* In-App Live Studio Tally Bug (When Broadcasting Live from Browser) */}
          {isLiveStudioBroadcasting && (
            <div className="absolute bottom-16 right-4 z-30 pointer-events-none bg-red-950/90 border border-red-500/80 text-white px-3 py-1.5 rounded-lg shadow-2xl backdrop-blur-md flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />
              <span className="text-xs font-black uppercase tracking-wider text-red-100 font-mono">
                🔴 LIVE STUDIO ANCHOR ON AIR (BROWSER PGM)
              </span>
            </div>
          )}

          {/* ======================================================== */}
          {/* STREAM HEALTH MONITOR OVERLAY HUD (HLS / SRT / WEBRTC)  */}
          {/* ======================================================== */}
          {showStreamHealthMonitor && (
            <div className="absolute top-14 left-4 right-4 sm:right-auto sm:w-[460px] z-30 pointer-events-auto bg-slate-950/95 border border-cyan-500/80 text-white rounded-2xl p-4 shadow-2xl backdrop-blur-xl animate-in fade-in slide-in-from-top-2">
              {/* Header */}
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-400">
                    <Activity className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-cyan-300">
                        STREAM HEALTH MONITOR
                      </span>
                      <span className="text-[10px] bg-cyan-950 border border-cyan-700/80 px-1.5 py-0.2 rounded font-mono font-bold text-cyan-200">
                        {isScreenSharing
                          ? 'SCREEN SHARE'
                          : isLiveStudioBroadcasting
                          ? 'STUDIO PGM'
                          : isHlsStreamUrl(streamUrl)
                          ? 'HLS LIVE'
                          : playout?.hotSwitch?.isActive
                          ? 'SRT STADIUM'
                          : 'DIRECT MP4'}
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400 font-mono block">
                      CH {activeChannel?.channelNumber || '101'} · {activeChannel?.callSign || 'BOOK KAARO'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowStreamHealthMonitor(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                  title="Close Stream Health Monitor"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* 4-Stat Core Telemetry Cards */}
              <div className="grid grid-cols-2 gap-2 mb-3">
                {/* 1. Real-Time Bitrate */}
                <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-[10px] text-slate-400 uppercase font-mono">
                    <span className="flex items-center gap-1">
                      <Wifi className="w-3 h-3 text-cyan-400" />
                      Bitrate
                    </span>
                    <span className="text-emerald-400 font-bold">
                      {context?.hlsDiagnostics?.isManualLevelLocked ? 'LOCKED' : 'ABR AUTO'}
                    </span>
                  </div>
                  <div className="mt-1">
                    <div className="text-base font-mono font-black text-white">
                      {(
                        (context?.hlsDiagnostics?.currentBitrateKbps ||
                          (is4KLevelActive ? 18500 : 4800)) / 1000
                      ).toFixed(2)}{' '}
                      <span className="text-xs font-normal text-slate-400">Mbps</span>
                    </div>
                    <div className="text-[10px] font-mono text-cyan-300">
                      {context?.hlsDiagnostics?.currentResolution || (is4KLevelActive ? '3840x2160 (4K UHD)' : '1920x1080 (1080p60)')}
                    </div>
                  </div>
                </div>

                {/* 2. Latency (ms) */}
                <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-[10px] text-slate-400 uppercase font-mono">
                    <span className="flex items-center gap-1">
                      <Zap className="w-3 h-3 text-amber-400" />
                      Stream Latency
                    </span>
                    <span className="text-amber-300 font-bold">
                      {(context?.hlsDiagnostics?.lastFragmentLatencyMs || (playout?.hotSwitch?.isActive ? playout.hotSwitch.latencyMs : 85)) < 150
                        ? 'ULTRA-LOW'
                        : 'NORMAL'}
                    </span>
                  </div>
                  <div className="mt-1">
                    <div className="text-base font-mono font-black text-amber-300">
                      {context?.hlsDiagnostics?.lastFragmentLatencyMs ||
                        (playout?.hotSwitch?.isActive ? playout.hotSwitch.latencyMs : 85)}{' '}
                      <span className="text-xs font-normal text-slate-400">ms</span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      Avg: {context?.hlsDiagnostics?.averageFragmentLatencyMs || 92} ms · Jitter: 4ms
                    </div>
                  </div>
                </div>

                {/* 3. Dropped Frames & Quality */}
                <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-[10px] text-slate-400 uppercase font-mono">
                    <span className="flex items-center gap-1">
                      <Cpu className="w-3 h-3 text-purple-400" />
                      Frame Drops
                    </span>
                    <span
                      className={`font-bold ${
                        playbackQualityStats.dropRatePercent === 0
                          ? 'text-emerald-400'
                          : playbackQualityStats.dropRatePercent < 1
                          ? 'text-yellow-400'
                          : 'text-red-400'
                      }`}
                    >
                      {playbackQualityStats.dropRatePercent === 0
                        ? '0.00% (PERFECT)'
                        : `${playbackQualityStats.dropRatePercent}%`}
                    </span>
                  </div>
                  <div className="mt-1">
                    <div className="text-base font-mono font-black text-white">
                      {playbackQualityStats.droppedFrames}{' '}
                      <span className="text-xs font-normal text-slate-400">
                        / {playbackQualityStats.totalFrames} frames
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      Corrupted: {playbackQualityStats.corruptedFrames} frames
                    </div>
                  </div>
                </div>

                {/* 4. Buffer Depth */}
                <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-[10px] text-slate-400 uppercase font-mono">
                    <span className="flex items-center gap-1">
                      <Gauge className="w-3 h-3 text-blue-400" />
                      Buffer Depth
                    </span>
                    <span
                      className={`font-bold ${
                        bufferHealth === 'optimal'
                          ? 'text-emerald-400'
                          : bufferHealth === 'stable'
                          ? 'text-blue-400'
                          : bufferHealth === 'low'
                          ? 'text-amber-400'
                          : 'text-red-400'
                      }`}
                    >
                      {bufferHealth.toUpperCase()}
                    </span>
                  </div>
                  <div className="mt-1">
                    <div className="text-base font-mono font-black text-cyan-300">
                      {bufferLevel}{' '}
                      <span className="text-xs font-normal text-slate-400">
                        / {hlsBufferConfig.maxBufferLength}s
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      High-Water Mark: {hlsBufferConfig.maxMaxBufferLength}s
                    </div>
                  </div>
                </div>
              </div>

              {/* Active Codec & 4K Hardware Decode Pipeline Card */}
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 mb-3 space-y-2">
                <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                  <span className="flex items-center gap-1.5 text-cyan-300 font-bold">
                    <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                    ACTIVE CODEC &amp; 4K DECODE PIPELINE
                  </span>
                  <span className="px-1.5 py-0.5 rounded text-[9px] bg-slate-800 text-slate-300 border border-slate-700 font-mono">
                    {codecSupport.hevc ? 'NATIVE HEVC 4K' : 'EMULATED / TRANSCODE'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                  <div className="bg-slate-950/70 p-2 rounded-lg border border-slate-800/80">
                    <div className="text-[10px] text-slate-400">VIDEO CODEC</div>
                    <div className="font-bold text-white flex items-center gap-1 mt-0.5 text-[11px] truncate">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                      <span className="truncate">
                        {isHevcDetected
                          ? 'HEVC / H.265 (Main 10 UHD)'
                          : is4KLevelActive || is4KStreamDetected
                          ? 'HEVC / H.264 4K UHD'
                          : 'AVC / H.264 High Profile'}
                      </span>
                    </div>
                  </div>
                  <div className="bg-slate-950/70 p-2 rounded-lg border border-slate-800/80">
                    <div className="text-[10px] text-slate-400">HARDWARE PIPELINE</div>
                    <div className="font-bold text-cyan-300 flex items-center gap-1 mt-0.5 text-[11px] truncate">
                      <Zap className="w-3 h-3 text-amber-400 shrink-0" />
                      <span className="truncate">
                        {codecSupport.hevc
                          ? 'GPU Hardware (NVDEC/VCN)'
                          : isHevcDetected
                          ? 'Real-Time Faststart Stream'
                          : 'MSE Direct Hardware'}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="text-[10px] font-mono text-slate-400 flex items-center justify-between pt-0.5">
                  <span>MSE Support: {codecSupport.mse ? 'Ready' : 'Fallback'}</span>
                  <span>Audio Codec: AAC-LC / 48kHz Stereo</span>
                </div>
              </div>

              {/* Sparkline Telemetry Plot (Bitrate & Latency Trends) */}
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 mb-3">
                <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono mb-1">
                  <span>REAL-TIME BITRATE &amp; LATENCY SPARKLINE (15s)</span>
                  <div className="flex items-center gap-2">
                    <span className="flex items-center gap-1 text-cyan-400">
                      <span className="w-2 h-0.5 bg-cyan-400 inline-block" /> Bitrate
                    </span>
                    <span className="flex items-center gap-1 text-amber-400">
                      <span className="w-2 h-0.5 bg-amber-400 inline-block" /> Latency
                    </span>
                  </div>
                </div>

                <div className="h-14 w-full relative flex items-end">
                  <svg className="w-full h-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 100 40">
                    {/* Gridlines */}
                    <line x1="0" y1="10" x2="100" y2="10" stroke="#334155" strokeDasharray="2,2" strokeWidth="0.5" />
                    <line x1="0" y1="25" x2="100" y2="25" stroke="#334155" strokeDasharray="2,2" strokeWidth="0.5" />
                    {/* Bitrate Line */}
                    {telemetryHistory.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#06b6d4"
                        strokeWidth="1.5"
                        points={telemetryHistory
                          .map((pt, i) => {
                            const x = (i / (Math.max(1, telemetryHistory.length - 1))) * 100;
                            // Normalize 0-25000 kbps to 40-5 svg y
                            const y = 35 - Math.min(30, (pt.bitrateKbps / 25000) * 30);
                            return `${x},${y}`;
                          })
                          .join(' ')}
                      />
                    )}
                    {/* Latency Line */}
                    {telemetryHistory.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="1.2"
                        strokeDasharray="2,1"
                        points={telemetryHistory
                          .map((pt, i) => {
                            const x = (i / (Math.max(1, telemetryHistory.length - 1))) * 100;
                            // Normalize 0-300ms to 40-5 svg y
                            const y = 35 - Math.min(30, (pt.latencyMs / 300) * 30);
                            return `${x},${y}`;
                          })
                          .join(' ')}
                      />
                    )}
                  </svg>
                </div>
              </div>

              {/* Engine & Quick Actions Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 text-[11px] font-mono">
                <span className="text-slate-400">
                  Engine: <strong className="text-white">{playbackEngine.toUpperCase()}</strong> · VideoQuality API:{' '}
                  <strong className="text-emerald-400">Active</strong>
                </span>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleRetryPlayback()}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white rounded-lg transition-colors flex items-center gap-1 font-sans text-xs"
                    title="Flush video pipeline and reconnect stream"
                  >
                    <RotateCcw className="w-3 h-3 text-cyan-400" />
                    <span>Flush Pipeline</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowStreamHealthMonitor(false)}
                    className="px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 text-black font-bold rounded-lg transition-colors font-sans text-xs"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Center Big Play / Resume Button when Video is Paused */}
          {!isPlaying && !isTuningStream && !playbackError && !youtubeVideoId && !isLiveStudioBroadcasting && (
            <div
              onClick={togglePlay}
              className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/40 hover:bg-black/30 backdrop-blur-[2px] cursor-pointer group transition-all"
            >
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-red-600/95 group-hover:bg-red-500 text-white flex items-center justify-center shadow-2xl transition-all group-hover:scale-110 border-2 border-white/20">
                <Play className="w-8 h-8 sm:w-10 sm:h-10 fill-white ml-1" />
              </div>
              <span className="mt-3 text-xs sm:text-sm font-bold tracking-wide uppercase text-white/90 bg-black/60 px-3 py-1 rounded-full border border-white/10">
                Click to Play
              </span>
            </div>
          )}

          {/* Click to Unmute Autoplay Prompt */}
          {isMuted && (isPlaying || !!youtubeVideoId) && (
            <button
              onClick={() => {
                setIsMuted(false);
                if (singleVideoRef.current) singleVideoRef.current.muted = false;
                if (ytIframeRef.current?.contentWindow) {
                  try {
                    ytIframeRef.current.contentWindow.postMessage(
                      JSON.stringify({ event: 'command', func: 'unMute', args: [] }),
                      '*'
                    );
                  } catch {}
                }
              }}
              className="absolute bottom-16 left-4 z-30 bg-black/80 hover:bg-black/95 border border-white/20 text-white px-3 py-1.5 rounded-lg shadow-xl backdrop-blur-md flex items-center gap-2 text-xs font-semibold transition-all transform hover:scale-105"
            >
              <VolumeX className="w-4 h-4 text-amber-400" />
              <span>Click to Unmute Broadcast Audio</span>
            </button>
          )}

          {/* Decode Error Recovery Dialog */}
          {playbackError && (
            <div className="absolute inset-0 bg-black/90 flex flex-col items-center justify-center p-6 text-center z-30">
              <AlertTriangle className="w-10 h-10 text-amber-400 mb-2" />
              <div className="text-sm font-bold text-white">Stream Playback Notice</div>
              <div className="text-xs text-slate-400 mt-1 max-w-sm">{playbackError}</div>
              <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
                <button
                  onClick={() => {
                    setPlaybackError(null);
                    if (singleVideoRef.current) {
                      singleVideoRef.current.src = SAMPLE_STREAMS.SPORTS_LIVE;
                      singleVideoRef.current.load();
                      singleVideoRef.current.play().catch(() => {});
                    }
                    BroadcastLogger.logRecovery(
                      'FAILOVER_TO_MASTER',
                      'Switched to verified broadcast master stream.'
                    );
                  }}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-lg transition-colors flex items-center gap-2 shadow-lg"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Switch to Backup Feed</span>
                </button>
                <button
                  onClick={() => {
                    setPlaybackError(null);
                    if (singleVideoRef.current) {
                      singleVideoRef.current.load();
                      singleVideoRef.current.play().catch(() => {});
                    }
                  }}
                  className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium rounded-lg transition-colors"
                >
                  <span>Retry Current</span>
                </button>
              </div>
            </div>
          )}

          {/* TV Channel Logo ("Bug"), On-Air Graphics, Lower-Thirds, L-Bar & Auto Ad Pre-Break Cue */}
          {channelLogo && (
            <ChannelOnAirOverlays
              channelLogo={{
                ...channelLogo,
                logoImageUrl:
                  channelLogo.logoImageUrl &&
                  channelLogo.logoImageUrl !== '/assets/branding/bookkaaro-network-logo.png'
                    ? channelLogo.logoImageUrl
                    : activeChannel?.logoUrl || '/assets/branding/bookkaaro-network-logo.png',
                logoText: activeChannel?.channelName || channelLogo.logoText,
              }}
              channelNumber={activeChannel?.channelNumber}
              callSign={activeChannel?.callSign}
              onAirGraphic={isPipActive ? null : effectiveOnAirGraphic}
              adEngineCountdownSeconds={isPipActive ? null : adEngineCountdownSeconds}
              onDismissGraphic={publicViewerMode ? undefined : takeGraphicOffAir}
              isMiniPreview={isPipActive}
              hasTopOperatorHud={!isPipActive && !publicViewerMode && !isCleanTvView}
            />
          )}

          {!publicViewerMode && !isPipActive && context?.operatorConfig?.viewerWatermarkText?.trim() && (
            <div className="absolute bottom-14 sm:bottom-16 right-3 z-20 pointer-events-none px-2.5 py-1 rounded-md bg-black/50 backdrop-blur-sm border border-white/10 text-[10px] font-mono font-bold tracking-wider uppercase text-white/75">
              {context.operatorConfig.viewerWatermarkText}
            </div>
          )}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* VIEW B: MULTI-VIEW INGEST SPLIT GRID (4, 6, OR 8 SLOTS) */}
      {/* ======================================================== */}
      {isMultiView && !isAdBreakActive && (
        <div
          className={`w-full h-full grid gap-1.5 p-1.5 bg-slate-950 ${
            multiViewSlotCount === 4
              ? 'grid-cols-2 grid-rows-2'
              : multiViewSlotCount === 6
              ? 'grid-cols-3 grid-rows-2'
              : 'grid-cols-4 grid-rows-2'
          }`}
        >
          {cameraFeeds.map((cam, slotIndex) => {
            const isAudioActive = cam.id === activeAudioCamId && !isMuted;
            const camYtId = extractYouTubeVideoId(cam.streamUrl);
            const isStudioLiveSlot = isLiveStudioBroadcasting && liveStudioStream && (cam.id === 'cam-pgm' || slotIndex === 0);

            return (
              <div
                key={`${cam.id}-${slotIndex}`}
                className={`relative bg-black rounded-lg overflow-hidden border transition-all group/cam ${
                  isAudioActive
                    ? 'border-red-500 ring-2 ring-red-500/40'
                    : 'border-slate-800 hover:border-slate-600'
                }`}
              >
                {/* Quadrant Stream Video Feed: Live Studio, YouTube Ingest, or HLS/MP4 */}
                {isStudioLiveSlot ? (
                  <video
                    key={`quad-studio-${liveStudioStream?.id || 'live'}`}
                    ref={(el) => {
                      if (el && liveStudioStream && el.srcObject !== liveStudioStream) {
                        el.srcObject = liveStudioStream;
                        el.play().catch(() => {});
                      }
                    }}
                    className="w-full h-full object-cover"
                    playsInline
                    autoPlay
                    muted={!isAudioActive}
                  />
                ) : camYtId ? (
                  <iframe
                    key={`quad-yt-${cam.id}-${camYtId}-${isAudioActive ? 'unmuted' : 'muted'}`}
                    src={buildYouTubeEmbedUrl(camYtId, {
                      autoplay: true,
                      mute: !isAudioActive,
                      controls: true,
                      playsinline: true,
                      useNoCookie: false,
                    })}
                    onLoad={(e) => StreamAuditService.sendYouTubeHandshake(e.currentTarget, `TVPlayer Quad (${cam.id})`, camYtId)}
                    referrerPolicy="strict-origin-when-cross-origin"
                    className="w-full h-full border-0 pointer-events-auto"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                    allowFullScreen
                    title={`Slot ${slotIndex + 1}: ${cam.label}`}
                  />
                ) : (
                  <video
                    ref={(el) => {
                      multiVideoRefs.current[cam.id] = el;
                    }}
                    className="w-full h-full object-cover"
                    playsInline
                    muted={!isAudioActive}
                  />
                )}

                {/* Camera Top Identification Bug & Stream Slot Switcher */}
                <div className="absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-auto z-10">
                  <div className="flex items-center gap-1.5 bg-black/85 backdrop-blur-md px-2 py-0.5 rounded text-[10px] font-mono font-bold text-white border border-white/10 shadow">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isAudioActive ? 'bg-red-500 animate-pulse' : 'bg-emerald-500'
                      }`}
                    />
                    <span>Slot {slotIndex + 1}: {cam.label}</span>
                  </div>

                  {/* Slot Actions (Switch Stream / Solo Audio) */}
                  <div className="flex items-center gap-1">
                    {/* Quick Feed Switcher for this slot */}
                    <button
                      onClick={() => {
                        setActiveSlotToConfigure(slotIndex);
                        setIsFeedSelectorOpen(true);
                      }}
                      className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-black/75 hover:bg-blue-600 text-slate-300 hover:text-white border border-white/10 backdrop-blur-md transition-colors flex items-center gap-1"
                      title={`Select feed for Slot ${slotIndex + 1}`}
                    >
                      <SlidersHorizontal className="w-2.5 h-2.5 text-blue-400" />
                      <span className="hidden sm:inline">Change Feed</span>
                    </button>

                    {/* Audio Solo Status Badge */}
                    <button
                      onClick={() => handleSelectAudioCam(cam.id)}
                      className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono backdrop-blur-md transition-colors ${
                        isAudioActive
                          ? 'bg-red-600 text-white font-bold'
                          : 'bg-black/70 hover:bg-black/90 text-slate-400 hover:text-slate-200'
                      }`}
                      title={isAudioActive ? 'Audio Active' : 'Listen to this stream'}
                    >
                      {isAudioActive ? (
                        <>
                          <Volume2 className="w-3 h-3" />
                          <span className="hidden sm:inline">AUDIO ON</span>
                        </>
                      ) : (
                        <VolumeX className="w-3 h-3 text-slate-500" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Bottom Overlay Controls (Visible on Hover) */}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent p-2 flex items-center justify-between opacity-0 group-hover/cam:opacity-100 transition-opacity z-10">
                  <div className="flex items-center gap-1.5 truncate max-w-[200px]">
                    <span className="text-[10px] text-slate-300 truncate font-medium">
                      {cam.description}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 ml-auto">
                    {/* Select Stream for Slot */}
                    <button
                      onClick={() => {
                        setActiveSlotToConfigure(slotIndex);
                        setIsFeedSelectorOpen(true);
                      }}
                      className="px-2 py-1 text-[10px] font-bold rounded flex items-center gap-1 bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
                      title="Select different HLS feed for this grid slot"
                    >
                      <Tv className="w-3 h-3 text-blue-400" />
                      <span>Switch Angle</span>
                    </button>

                    {/* Solo Audio Button */}
                    <button
                      onClick={() => handleSelectAudioCam(cam.id)}
                      className={`px-2 py-1 text-[10px] font-bold rounded flex items-center gap-1 transition-colors ${
                        isAudioActive
                          ? 'bg-red-600 text-white'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                      }`}
                      title="Solo audio from this camera angle"
                    >
                      <Volume2 className="w-3 h-3" />
                      <span>Solo Audio</span>
                    </button>

                    {/* Maximize to Single View Button */}
                    <button
                      onClick={() => {
                        setTestFeedOverride(cam.streamUrl);
                        setIsMultiView(false);
                      }}
                      className="px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-bold rounded flex items-center gap-1 transition-colors"
                      title="Make this angle primary full screen"
                    >
                      <Maximize2 className="w-3 h-3" />
                      <span className="hidden sm:inline">Maximize</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ======================================================== */}
      {/* PICTURE-IN-PICTURE FLOATING HUD & DOCK CONTROLS          */}
      {/* ======================================================== */}
      {isPipActive && (
        <>
          {/* Top Draggable PiP Header */}
          <div
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest('button')) return;
              pipDragStartRef.current = {
                pointerX: e.clientX,
                pointerY: e.clientY,
                origX: pipOffset.x,
                origY: pipOffset.y,
              };
            }}
            className="absolute top-0 inset-x-0 z-40 px-2.5 py-1.5 bg-gradient-to-b from-black/95 via-black/75 to-transparent flex items-center justify-between gap-2 cursor-move"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Move className="w-3 h-3 text-cyan-400 shrink-0" />
              <span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-mono text-[10px] font-black tabular-nums shrink-0">
                CH {activeChannel?.channelNumber || 101}
              </span>
              <span className="text-[11px] font-bold text-white truncate">
                {activeChannel?.channelName || 'Live TV'}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {typeof document !== 'undefined' &&
                (document as any).pictureInPictureEnabled &&
                !youtubeVideoId &&
                !googleDriveFileId && (
                  <button
                    type="button"
                    onClick={triggerNativeBrowserPip}
                    className="p-1 rounded bg-slate-900/90 hover:bg-slate-800 text-cyan-300 border border-white/15"
                    title="Pop Out to OS Browser Window PiP"
                  >
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}

              <button
                type="button"
                onClick={() => setIsPipExpanded((v) => !v)}
                className="p-1 rounded bg-slate-900/90 hover:bg-slate-800 text-slate-200 border border-white/15"
                title={isPipExpanded ? 'Compact PiP Size' : 'Expand PiP Size'}
              >
                {isPipExpanded ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
              </button>

              <button
                type="button"
                onClick={dockPipBackToMain}
                className="px-1.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[10px] font-bold flex items-center gap-1"
                title="Dock back to main TV player"
              >
                <ArrowUpLeft className="w-3 h-3" />
                <span className="hidden sm:inline">Dock</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  pipDismissedWhileScrolledRef.current = true;
                  setPipActive(false);
                }}
                className="p-1 rounded bg-slate-900/90 hover:bg-red-600 text-slate-300 hover:text-white border border-white/15"
                title="Close Picture-in-Picture"
                aria-label="Close Picture-in-Picture"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Bottom Compact PiP Control Strip */}
          <div className="absolute bottom-0 inset-x-0 z-40 px-2.5 py-1.5 bg-gradient-to-t from-black/95 via-black/75 to-transparent flex items-center justify-between gap-2 text-white">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (singleVideoRef.current) {
                    if (isPlaying) singleVideoRef.current.pause();
                    else singleVideoRef.current.play().catch(() => {});
                  }
                }}
                className="p-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-white/15"
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5 fill-white" /> : <Play className="w-3.5 h-3.5 fill-white" />}
              </button>

              <button
                type="button"
                onClick={toggleMute}
                className="p-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-white/15"
                title={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5 text-red-400" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-400" />}
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => stepPipChannel(-1)}
                className="px-1.5 py-0.5 rounded bg-slate-900/90 hover:bg-slate-800 border border-white/15 text-[10px] font-mono font-bold flex items-center"
                title="Previous Channel"
              >
                <ChevronLeft className="w-3 h-3" />
                <span>CH-</span>
              </button>
              <button
                type="button"
                onClick={() => stepPipChannel(1)}
                className="px-1.5 py-0.5 rounded bg-slate-900/90 hover:bg-slate-800 border border-white/15 text-[10px] font-mono font-bold flex items-center"
                title="Next Channel"
              >
                <span>CH+</span>
                <ChevronRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        </>
      )}

      {/* ======================================================== */}
      {/* Top Bar Overlay: Live Badge, Multi-View Mode & Scoreboard */}
      {/* ======================================================== */}
      <div className={`${isPipActive ? 'hidden' : 'absolute top-3 left-3 right-3 flex flex-wrap justify-between items-start gap-2 pointer-events-none z-20'}`}>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 max-w-full pointer-events-auto">
          {!publicViewerMode && !isCleanTvView ? (
            <>
              {/* Live Broadcast Bug */}
              <div className="flex items-center gap-2 bg-red-600/90 text-white text-xs font-bold px-3 py-1.5 rounded-full uppercase tracking-wider backdrop-blur-md shadow-lg">
                <Radio className="w-4 h-4" />
                <span>{isMultiView ? 'Quad-View Ingest (2x2)' : 'Live Broadcast'}</span>
              </div>

          {/* Active Channel & Assigned Video Playout Indicator */}
          {activeChannel && viewingMode === 'linear' && (
            <div className="hidden sm:flex items-center gap-1.5 bg-black/80 backdrop-blur-md border border-slate-700/80 px-2.5 py-1 rounded-full text-xs font-mono text-white shadow-lg">
              <span className="font-bold text-red-400">CH {activeChannel.channelNumber}</span>
              <span className="text-slate-500">|</span>
              <span className="text-slate-200 max-w-[180px] md:max-w-[260px] truncate font-medium">
                {playout?.currentProgram?.title || activeChannel.channelName}
              </span>
            </div>
          )}

          {/* 4K UHD High-Resolution Stream & Custom Buffer Profile Badge */}
          {is4KStreamDetected && (
            <div className="flex items-center gap-1.5 bg-gradient-to-r from-amber-600/40 via-yellow-600/30 to-amber-500/20 text-amber-300 border border-amber-500/60 px-3 py-1 rounded-full text-xs font-mono font-black shadow-lg backdrop-blur-md animate-fadeIn">
              <Tv className="w-3.5 h-3.5 text-amber-400" />
              <span>4K UHD (2160p)</span>
              <span className="text-[10px] bg-amber-500/25 text-amber-200 px-1.5 py-0.2 rounded font-bold border border-amber-500/40" title="Custom 4K Hls.js Buffer Profile">
                BUF {hlsBufferConfig.maxBufferLength}s
              </span>
            </div>
          )}

          {/* Multi-View Mode Toggle Button */}
          {enableMultiView && (
            <button
              onClick={() => setIsMultiView((prev) => !prev)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md transition-all shadow-lg border ${
                isMultiView
                  ? 'bg-blue-600 text-white border-blue-400 ring-2 ring-blue-500/30'
                  : 'bg-gray-900/90 text-slate-200 border-gray-700 hover:bg-gray-800'
              }`}
              title="Toggle Multi-View Split Grid"
            >
              <LayoutGrid className="w-3.5 h-3.5 text-blue-300" />
              <span>{isMultiView ? 'Exit Multi-View' : `Multi-View (${multiViewSlotCount} Slots)`}</span>
            </button>
          )}

          {/* Slot Layout Controls when Multi-View is Active */}
          {isMultiView && (
            <div className="flex items-center bg-slate-900/90 border border-slate-700/80 rounded-full p-0.5 text-xs font-mono shadow-lg">
              <button
                type="button"
                onClick={() => setMultiViewSlotCount(4)}
                className={`px-2.5 py-1 rounded-full font-bold transition-colors ${
                  multiViewSlotCount === 4
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                4 Slots
              </button>
              <button
                type="button"
                onClick={() => setMultiViewSlotCount(6)}
                className={`px-2.5 py-1 rounded-full font-bold transition-colors ${
                  multiViewSlotCount === 6
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                6 Slots
              </button>
              <button
                type="button"
                onClick={() => setMultiViewSlotCount(8)}
                className={`px-2.5 py-1 rounded-full font-bold transition-colors ${
                  multiViewSlotCount === 8
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                8 Slots
              </button>
            </div>
          )}

          {/* Configure Feeds Button when Multi-View is Active */}
          {isMultiView && (
            <button
              onClick={() => {
                setActiveSlotToConfigure(null);
                setIsFeedSelectorOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md transition-all shadow-lg border bg-slate-900/90 hover:bg-slate-800 text-slate-200 border-slate-700"
              title={`Select and manage up to ${multiViewSlotCount} simultaneous live streams & uploaded videos`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-blue-400" />
              <span>Configure {multiViewSlotCount} Feeds</span>
            </button>
          )}

          {/* Test Feeds Quick Switcher (When in Single View) */}
          {!isMultiView && (
            <div className="hidden sm:flex items-center gap-1 bg-gray-900/90 text-white border border-gray-700/80 px-2.5 py-1 rounded-full text-[11px] font-mono shadow-md backdrop-blur-md">
              <span className="text-gray-400">Test:</span>
              <button
                onClick={() => setTestFeedOverride('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8')}
                className={`px-2 py-0.5 rounded-full transition-colors ${
                  streamUrl === 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
                    ? 'bg-blue-600 text-white font-bold'
                    : 'text-gray-400 hover:text-white'
                }`}
                title="Test Mux VOD / HLS Sample Test Feed"
              >
                VOD/HLS
              </button>
              <button
                onClick={() => setTestFeedOverride(SAMPLE_STREAMS.SPORTS_LIVE)}
                className={`px-2 py-0.5 rounded-full transition-colors ${
                  streamUrl === SAMPLE_STREAMS.SPORTS_LIVE
                    ? 'bg-red-600 text-white font-bold'
                    : 'text-gray-400 hover:text-white'
                }`}
                title="Test Live Sports Stream Feed"
              >
                Live Sim
              </button>
              <button
                onClick={() => setTestFeedOverride(SAMPLE_STREAMS.FOUR_K_UHD_SAMPLE)}
                className={`px-2 py-0.5 rounded-full transition-colors ${
                  streamUrl === SAMPLE_STREAMS.FOUR_K_UHD_SAMPLE
                    ? 'bg-amber-600 text-white font-bold shadow-sm'
                    : 'text-amber-400 hover:text-white'
                }`}
                title="Test 4K / 2160p High-Resolution HLS Stream with Custom 60s/120s Buffers"
              >
                4K UHD
              </button>
              {testFeedOverride && (
                <button
                  onClick={() => setTestFeedOverride(null)}
                  className="text-[10px] text-gray-400 hover:text-amber-400 px-1 font-bold"
                  title="Reset to Channel Master Playout"
                >
                  ✕
                </button>
              )}
            </div>
          )}

          {/* Stream Health Monitor HUD Toggle Button */}
          <button
            type="button"
            onClick={() => setShowStreamHealthMonitor((prev) => !prev)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md transition-all shadow-lg border ${
              showStreamHealthMonitor
                ? 'bg-cyan-600 text-black border-cyan-400 ring-2 ring-cyan-500/30 font-bold'
                : 'bg-slate-900/90 text-cyan-300 border-cyan-800/80 hover:bg-slate-800'
            }`}
            title="Toggle Stream Health Monitor Overlay (Bitrates, Dropped Frames & Latency)"
          >
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden sm:inline">Stream Health</span>
            <span className={`w-2 h-2 rounded-full ${playbackQualityStats.dropRatePercent === 0 ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          </button>

          {/* Dedicated Webcam Studio Button (Separate from Screen Share) */}
          <button
            type="button"
            onClick={() => context?.setIsLiveStudioOpen?.(true)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md transition-all shadow-lg border ${
              isLiveStudioBroadcasting && !isScreenSharing
                ? 'bg-red-600 text-white border-red-500 shadow-red-600/30 font-bold'
                : 'bg-slate-900/90 text-rose-300 border-rose-700/80 hover:bg-slate-800 hover:text-white'
            }`}
            title="Open Webcam & Microphone Studio (Go Live)"
          >
            <Video className="w-3.5 h-3.5 text-rose-400" />
            <span className="hidden sm:inline">
              {isLiveStudioBroadcasting && !isScreenSharing ? 'Webcam Live' : 'Webcam'}
            </span>
          </button>

          {/* Dedicated Screen Share Button (Browser Tabs, Display, App Window only) */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                if (isScreenSharing) {
                  stopScreenShare?.();
                } else {
                  context?.setIsScreenShareModalOpen?.(true);
                }
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md transition-all shadow-lg border ${
                isScreenSharing
                  ? 'bg-red-600 text-white border-red-500 shadow-red-600/30 font-bold'
                  : 'bg-slate-900/90 text-cyan-300 border-cyan-700/80 hover:bg-slate-800 hover:text-white'
              }`}
              title={
                isScreenSharing
                  ? 'Stop Screen Share and return to channel feed'
                  : 'Screen Share: Browser Tab, Entire Screen, or Application Window'
              }
            >
              <Monitor className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden sm:inline">
                {isScreenSharing ? 'Stop Share' : 'Share Screen'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => context?.setIsScreenShareModalOpen?.(true)}
              className="p-1.5 rounded-full bg-slate-900/90 text-slate-400 hover:text-cyan-300 border border-slate-700/80 hover:bg-slate-800 transition-colors shadow-md"
              title="Open Screen Share Settings (Browser Tab, Full Screen, App Window, Studio Audio)"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
            </button>
          </div>

          {/* Non-Linear & Fullscreen Ad Engine Trigger (All 8 Ad Types + Floating Studio) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsAdMenuOpen((prev) => !prev)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md transition-all shadow-lg border ${
                isAdBreakActive || effectiveOnAirGraphic?.isActive
                  ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold shadow-amber-500/30'
                  : 'bg-slate-900/90 text-amber-300 border-amber-600/70 hover:bg-slate-800 hover:text-amber-200'
              }`}
              title="Launch any ad type or open floating Ad Engine, Logo & Schedule panel in fullscreen"
            >
              <Tv className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">
                {isAdBreakActive
                  ? `Ad Break (${playout?.adTimeRemainingSeconds || 0}s)`
                  : effectiveOnAirGraphic?.isActive
                  ? `Ad On Air (${effectiveOnAirGraphic.holdIndefinitely ? 'HOLD' : `${effectiveOnAirGraphic.timeRemainingSeconds}s`})`
                  : 'Sponsor Ad'}
              </span>
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>

            {isAdMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute top-full left-0 sm:left-auto sm:right-0 mt-2 w-[min(24rem,calc(100vw-2rem))] max-h-[75vh] overflow-y-auto bg-slate-950/98 backdrop-blur-xl border border-slate-700 rounded-2xl shadow-2xl p-2.5 z-50 text-xs animate-fadeIn space-y-2"
              >
                <div className="flex items-center justify-between px-1.5">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider font-mono">
                    All Ad Formats · CH {activeChannel?.channelNumber || 101}
                  </span>
                  {context?.adEngineConfig?.enabled && (
                    <span className="text-[10px] font-mono text-emerald-400 font-semibold">
                      Auto Engine Armed
                    </span>
                  )}
                </div>

                {/* Spot Picker for Quick Fullscreen Launch */}
                {Array.isArray(context?.adInventory) && context.adInventory.length > 0 && (
                  <div className="px-1">
                    <select
                      aria-label="Select Ad Spot Creative"
                      value={context?.selectedAdCreativeId || context.adInventory[0]?.id || ''}
                      onChange={(e) => context?.setSelectedAdCreativeId?.(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] text-white focus:outline-none focus:border-amber-500"
                    >
                      {context.adInventory.map((ad) => (
                        <option key={ad.id} value={ad.id}>
                          {ad.advertiser} — {ad.title} ({ad.durationSeconds}s)
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* All 8 Ad Display Modes */}
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { mode: 'full_ad_break', label: 'Full Video / Image Ad', desc: 'Full-screen commercial cutover' },
                      { mode: 'l_bar', label: 'Squeeze L-Bar', desc: '80% squeeze + sponsor frame' },
                      { mode: 'corner_promo', label: 'Corner Bug Card', desc: 'Floating corner sponsor box' },
                      { mode: 'lower_third', label: 'Lower-Third Bar', desc: 'Broadcast chyron sponsor bar' },
                      { mode: 'top_banner', label: 'Top Alert Ribbon', desc: 'Top-edge sponsor banner' },
                      { mode: 'center_card', label: 'Center Promo Card', desc: 'Centered spotlight card' },
                      { mode: 'custom_image', label: 'Image / Video Slate', desc: 'Featured graphic/video slate' },
                      { mode: 'breaking_slate', label: 'Breaking Slate', desc: 'Urgent red bulletin slate' },
                    ] as Array<{ mode: AdCampaignDisplayMode; label: string; desc: string }>
                  ).map((item) => (
                    <button
                      key={item.mode}
                      type="button"
                      onClick={() => triggerQuickAdDisplayMode(item.mode)}
                      className="text-left px-2.5 py-2 rounded-xl bg-slate-900/80 hover:bg-amber-500 hover:text-slate-950 border border-slate-800 hover:border-amber-400 transition-colors flex flex-col group/item"
                    >
                      <span className="font-bold text-[11px] text-white group-hover/item:text-slate-950 truncate">
                        {item.label}
                      </span>
                      <span className="text-[10px] text-slate-400 group-hover/item:text-slate-900 truncate">
                        {item.desc}
                      </span>
                    </button>
                  ))}
                </div>

                {(isAdBreakActive || nonLinearAd?.isActive || effectiveOnAirGraphic?.isActive) && (
                  <div className="pt-1 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        playout?.skipAdBreak?.();
                        dismissNonLinearAd?.();
                        takeGraphicOffAir?.();
                        setIsAdMenuOpen(false);
                      }}
                      className="w-full text-left px-3 py-1.5 rounded-lg bg-red-950/70 hover:bg-red-600 text-red-300 hover:text-white text-[11px] font-bold flex items-center gap-1.5 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Dismiss Active Ad / Overlay</span>
                    </button>
                  </div>
                )}

                {/* Floating Fullscreen Panel Launchers */}
                <div className="pt-1.5 border-t border-slate-800 space-y-1">
                  <button
                    type="button"
                    onClick={() => openFloatingAdStudio('engine')}
                    className="w-full text-left px-3 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-[11px] font-bold flex items-center justify-between transition-colors shadow"
                  >
                    <span>Floating Ad Ingest, Schedule &amp; Auto Engine</span>
                    <Sparkles className="w-3.5 h-3.5" />
                  </button>
                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={() => openFloatingAdStudio('manual')}
                      className="px-2 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-[10px] font-semibold text-center"
                    >
                      Ad Designer
                    </button>
                    <button
                      type="button"
                      onClick={() => openFloatingAdStudio('logo')}
                      className="px-2 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-[10px] font-semibold text-center"
                    >
                      TV Logo / Bug
                    </button>
                    <button
                      type="button"
                      onClick={() => openFloatingAdStudio('log')}
                      className="px-2 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-[10px] font-semibold text-center"
                    >
                      Channel Log
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Flash News Quick Ingestion Trigger */}
          <button
            type="button"
            onClick={() => setIsFlashNewsModalOpen?.(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md transition-all shadow-lg border bg-slate-900/90 text-red-300 border-red-700/80 hover:bg-slate-800 hover:text-white"
            title="Dispatch breaking news alert to on-air lower third ticker"
          >
            <Radio className="w-3.5 h-3.5 text-red-400" />
            <span className="hidden sm:inline">News Flash</span>
          </button>

          {/* Custom Video Ingest Button */}
          <button
            type="button"
            onClick={() => setIsCustomInjectOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md transition-all shadow-lg border bg-slate-900/90 text-emerald-300 border-emerald-700/80 hover:bg-slate-800 hover:text-white"
            title="Inject any custom video URL (YouTube, MP4, HLS) into any channel"
          >
            <Plus className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden sm:inline">Inject Video</span>
          </button>
            </>
          ) : null}

          {/* Clean TV Screen Mode Toggle (Operator Only) */}
          {!publicViewerMode && (
            <button
              type="button"
              onClick={() => setIsCleanTvView((prev) => !prev)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md transition-all shadow-lg border ${
                isCleanTvView
                  ? 'bg-slate-900/60 text-slate-300 border-slate-700/60 hover:text-white opacity-40 hover:opacity-100'
                  : 'bg-slate-900/90 text-slate-300 border-slate-700/80 hover:text-white'
              }`}
              title={isCleanTvView ? 'Show operator HUD controls' : 'Hide operator HUD to view clean TV broadcast screen'}
            >
              {isCleanTvView ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isCleanTvView ? 'HUD' : 'Clean TV'}</span>
            </button>
          )}
        </div>

        {/* Dynamic Live Sports Scoreboard Overlay (only when real scoreboard data is provided) */}
        {isLiveSports && sportsData && (
          <div className="flex items-center gap-4 bg-gray-900/90 text-white border border-gray-700/80 px-4 py-2 rounded-lg backdrop-blur-md shadow-xl pointer-events-auto">
            <div className="flex items-center gap-2 font-bold text-sm">
              <span className="truncate max-w-[120px]">{sportsData.homeTeam}</span>
              <span className="bg-red-600 px-2 py-0.5 rounded text-xs tabular-nums">{sportsData.homeScore}</span>
            </div>
            <span className="text-gray-400 font-mono text-xs">-</span>
            <div className="flex items-center gap-2 font-bold text-sm">
              <span className="bg-blue-600 px-2 py-0.5 rounded text-xs tabular-nums">{sportsData.awayScore}</span>
              <span className="truncate max-w-[120px]">{sportsData.awayTeam}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-amber-400 font-mono border-l border-gray-700 pl-3">
              <Activity className="w-3.5 h-3.5" />
              <span>{sportsData.timeElapsed}</span>
            </div>
          </div>
        )}
      </div>

      {/* Universal Playback Controls Bar (Auto-hides cleanly on idle so normal & fullscreen screens stay unobstructed) */}
      {!isMultiView && !isPipActive && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute ${
            showTicker ? 'bottom-9 sm:bottom-12' : 'bottom-0'
          } left-0 right-0 px-2 sm:px-4 py-1.5 sm:py-2 bg-gradient-to-t from-black/95 via-black/80 to-transparent z-30 flex flex-col gap-1.5 transition-opacity duration-200 ${
            showQualitySelector || showAudioGainPopover || touchControlsVisible || isFullscreenChannelDrawerOpen
              ? 'opacity-100 pointer-events-auto'
              : 'opacity-0 pointer-events-none sm:group-hover:opacity-100 sm:group-hover:pointer-events-auto sm:focus-within:opacity-100 sm:focus-within:pointer-events-auto'
          }`}
        >
          {/* Progress Seek Bar (When duration is available) */}
          {duration > 0 && (
            <div className="flex items-center gap-2 w-full">
              <input
                type="range"
                min="0"
                max={duration}
                step="0.1"
                value={currentTime}
                onChange={(e) => {
                  const targetTime = parseFloat(e.target.value);
                  setCurrentTime(targetTime);
                  if (singleVideoRef.current) {
                    singleVideoRef.current.currentTime = targetTime;
                  }
                }}
                className="w-full h-1.5 bg-slate-700/80 rounded-lg appearance-none cursor-pointer accent-red-600 focus:outline-none"
              />
            </div>
          )}

          {/* Controls Strip */}
          <div className="flex flex-wrap items-center justify-between gap-1 sm:gap-2 text-xs text-white">
            <div className="flex items-center gap-1 sm:gap-2.5 min-w-0">
              {/* Play / Pause Toggle */}
              <button
                type="button"
                onClick={() => {
                  if (singleVideoRef.current) {
                    if (isPlaying) {
                      userPausedRef.current = true;
                      singleVideoRef.current.pause();
                    } else {
                      userPausedRef.current = false;
                      singleVideoRef.current.play().catch(() => {});
                    }
                  }
                }}
                className="p-1.5 sm:p-1 min-w-[30px] min-h-[30px] flex items-center justify-center text-white hover:text-red-400 transition-colors shrink-0"
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white" />}
              </button>

              {/* Time Display */}
              <div className="text-[11px] font-mono text-slate-300 hidden sm:block shrink-0 tabular-nums">
                {Math.floor(currentTime / 60)}:{String(Math.floor(currentTime % 60)).padStart(2, '0')}
                {duration > 0 && (
                  <span className="text-slate-500">
                    {' '}/ {Math.floor(duration / 60)}:{String(Math.floor(duration % 60)).padStart(2, '0')}
                  </span>
                )}
              </div>

              {/* Volume Controls + Vol Up/Down Channel Step Option in Full View / Fullscreen */}
              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={toggleMute}
                  className="p-1 text-slate-300 hover:text-white"
                  title={isMuted ? 'Unmute' : 'Mute'}
                >
                  {isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
                </button>

                {(isAnyFullscreenOrLandscape || publicViewerMode) && channels.length > 1 ? (
                  <div className="flex items-center bg-slate-900/90 border border-white/15 rounded-md overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        volKeysChangeChannel
                          ? stepChannel(-1, 'Vol/CH -')
                          : (() => {
                              const next = Math.max(0, Number((volume - 0.15).toFixed(2)));
                              setVolume(next);
                              setIsMuted(next === 0);
                              if (singleVideoRef.current) {
                                singleVideoRef.current.volume = next;
                                singleVideoRef.current.muted = next === 0;
                              }
                            })()
                      }
                      className="px-2 py-1 text-[11px] font-mono font-bold text-slate-200 hover:bg-slate-800 hover:text-white flex items-center gap-0.5 border-r border-white/10"
                      title={volKeysChangeChannel ? 'Volume Down / Previous Channel' : 'Volume Down'}
                    >
                      <ChevronDown className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{volKeysChangeChannel ? 'CH-' : 'Vol-'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        volKeysChangeChannel
                          ? stepChannel(1, 'Volume/CH +')
                          : (() => {
                              const next = Math.min(1, Number((volume + 0.15).toFixed(2)));
                              setVolume(next);
                              setIsMuted(false);
                              if (singleVideoRef.current) {
                                singleVideoRef.current.volume = next;
                                singleVideoRef.current.muted = false;
                              }
                            })()
                      }
                      className="px-2 py-1 text-[11px] font-mono font-bold text-slate-200 hover:bg-slate-800 hover:text-white flex items-center gap-0.5"
                      title={volKeysChangeChannel ? 'Volume Up / Next Channel' : 'Volume Up'}
                    >
                      <span>{volKeysChangeChannel ? 'CH+' : 'Vol+'}</span>
                      <ChevronUp className="w-3.5 h-3.5 text-cyan-400" />
                    </button>
                  </div>
                ) : (
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={isMuted ? 0 : volume}
                    onChange={(e) => {
                      const newVol = parseFloat(e.target.value);
                      setVolume(newVol);
                      const shouldMute = newVol === 0;
                      setIsMuted(shouldMute);
                      if (singleVideoRef.current) {
                        singleVideoRef.current.volume = newVol;
                        singleVideoRef.current.muted = shouldMute;
                      }
                      if (ytIframeRef.current?.contentWindow) {
                        try {
                          ytIframeRef.current.contentWindow.postMessage(
                            JSON.stringify({
                              event: 'command',
                              func: 'setVolume',
                              args: [newVol * 100],
                            }),
                            '*'
                          );
                          if (shouldMute) {
                            ytIframeRef.current.contentWindow.postMessage(
                              JSON.stringify({ event: 'command', func: 'mute', args: [] }),
                              '*'
                            );
                          } else {
                            ytIframeRef.current.contentWindow.postMessage(
                              JSON.stringify({ event: 'command', func: 'unMute', args: [] }),
                              '*'
                            );
                          }
                        } catch {}
                      }
                    }}
                    className="w-14 h-1 bg-slate-700 rounded appearance-none accent-white cursor-pointer hidden sm:inline"
                  />
                )}

                {previousChannelObj && channels.length > 1 && (
                  <button
                    type="button"
                    onClick={recallPreviousChannel}
                    className="px-2 py-1 rounded-md bg-slate-900/90 hover:bg-slate-800 border border-white/15 text-[10px] sm:text-[11px] font-mono font-semibold text-slate-200 hover:text-white flex items-center gap-1 whitespace-nowrap shrink-0 tabular-nums"
                    title={`Recall last channel: CH ${previousChannelObj.channelNumber} ${previousChannelObj.channelName} (Key: L or Backspace)`}
                  >
                    <History className="w-3 h-3 text-cyan-400 shrink-0" />
                    <span className="hidden md:inline">Last CH {previousChannelObj.channelNumber}</span>
                    <span className="md:hidden">Prev</span>
                  </button>
                )}

                {!publicViewerMode && (
                  <button
                    type="button"
                    onClick={toggleProgramInfoHud}
                    className={`px-2 py-1 rounded-md text-[10px] sm:text-[11px] font-mono font-semibold flex items-center gap-1 border transition-colors whitespace-nowrap shrink-0 ${
                      showProgramInfoHud
                        ? 'bg-cyan-600 border-cyan-400 text-white'
                        : 'bg-slate-900/90 hover:bg-slate-800 border-white/15 text-slate-200'
                    }`}
                    title="Show Now & Next Program Info Banner (Shortcut: I)"
                  >
                    <Info className="w-3 h-3 text-cyan-300 shrink-0" />
                    <span className="hidden sm:inline">Info</span>
                  </button>
                )}

                {(isAnyFullscreenOrLandscape || publicViewerMode) && channels.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setIsFullscreenChannelDrawerOpen((o) => !o)}
                    className={`px-2 py-1 rounded-md text-[11px] font-bold flex items-center gap-1 border transition-colors whitespace-nowrap ${
                      isFullscreenChannelDrawerOpen
                        ? 'bg-red-600 border-red-500 text-white'
                        : 'bg-slate-900/90 hover:bg-slate-800 border-white/15 text-slate-200'
                    }`}
                    title="Select any channel without leaving fullscreen"
                  >
                    <ListVideo className="w-3.5 h-3.5 text-cyan-400" />
                    <span className="hidden sm:inline">Channels</span>
                  </button>
                )}
              </div>
            </div>

            {/* Right Controls: Diagnostics (Admin only) & Fullscreen */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {!publicViewerMode && (
                <>
                  {/* Playback Retry Button */}
                  <button
                    type="button"
                    onClick={() => handleRetryPlayback()}
                    className="flex items-center gap-1 px-2 py-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-[10px] font-mono text-slate-200 transition-colors shadow"
                    title="Retry stream playback (re-mounts pipeline and auto-switches HTML5 ⇄ MSE)"
                  >
                    <RotateCcw className="w-3 h-3 text-cyan-400" />
                    <span>Retry</span>
                  </button>

                  {/* Codec & Engine Diagnostics Toggle */}
                  <button
                    type="button"
                    onClick={() => setShowCodecDiagnostics((prev) => !prev)}
                    className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono border transition-colors shadow ${
                      showCodecDiagnostics
                        ? 'bg-blue-600 border-blue-500 text-white font-bold'
                        : 'bg-black/70 hover:bg-black border-white/20 text-slate-300'
                    }`}
                    title="Toggle Codec Support & Decoding Diagnostic Layer (HTML5 vs MSE)"
                  >
                    <Cpu className="w-3 h-3 text-emerald-400" />
                    <span className="hidden sm:inline">{playbackEngine.toUpperCase()}</span>
                  </button>

                  {/* BufferMonitor Live Diagnostic Pill */}
                  <div
                    className={`hidden sm:flex items-center gap-1.5 px-2 py-1 rounded bg-black/70 border text-[10px] font-mono shadow ${
                      is4KStreamDetected ? 'border-amber-500/50 text-amber-300' : 'border-white/10 text-slate-300'
                    }`}
                    title={`BufferMonitor: ${bufferHealth.toUpperCase()} (${bufferLevel}s buffered) - Hls.js Profile: maxBufferLength=${hlsBufferConfig.maxBufferLength}s, maxMaxBufferLength=${hlsBufferConfig.maxMaxBufferLength}s`}
                  >
                    <Activity
                      className={`w-3 h-3 ${
                        bufferHealth === 'optimal'
                          ? 'text-emerald-400'
                          : bufferHealth === 'stable'
                          ? 'text-blue-400'
                          : bufferHealth === 'low'
                          ? 'text-amber-400'
                          : 'text-red-400 animate-pulse'
                      }`}
                    />
                    <span className="text-slate-400">BUF:</span>
                    <span
                      className={
                        bufferHealth === 'optimal'
                          ? 'text-emerald-400 font-bold'
                          : bufferHealth === 'stable'
                          ? 'text-blue-300 font-bold'
                          : bufferHealth === 'low'
                          ? 'text-amber-400 font-bold'
                          : 'text-red-400 font-bold animate-pulse'
                      }
                    >
                      {isBufferStalled ? 'STALL' : `${bufferLevel}s`}
                    </span>
                    {is4KStreamDetected && (
                      <span className="text-[9px] bg-amber-500/20 text-amber-300 px-1 rounded font-bold">
                        4K ({hlsBufferConfig.maxBufferLength}s max)
                      </span>
                    )}
                    {recoveryCount > 0 && (
                      <span className="text-[9px] text-purple-400 font-semibold">({recoveryCount} rec)</span>
                    )}
                  </div>

                  {/* Clickable Stream Health Pill */}
                  <button
                    type="button"
                    onClick={() => setShowStreamHealthMonitor((prev) => !prev)}
                    className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono transition-colors border ${
                      showStreamHealthMonitor
                        ? 'bg-cyan-600 text-black border-cyan-400 font-bold'
                        : 'bg-slate-800/80 hover:bg-slate-700 text-cyan-300 border-slate-700'
                    }`}
                    title="View Real-Time Stream Health (Bitrates, Dropped Frames & Latency)"
                  >
                    <Activity className="w-3 h-3 text-cyan-400" />
                    <span>{((context?.hlsDiagnostics?.currentBitrateKbps || (is4KLevelActive ? 18500 : 4800)) / 1000).toFixed(1)}M</span>
                    <span className="text-slate-400">·</span>
                    <span className={playbackQualityStats.droppedFrames > 0 ? 'text-amber-400' : 'text-emerald-400'}>
                      {playbackQualityStats.droppedFrames} drop
                    </span>
                  </button>

                  {/* Aspect Ratio Switcher */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowRatioSelector(!showRatioSelector)}
                      className="flex items-center gap-1 px-2 py-1 bg-black/70 hover:bg-black border border-white/20 rounded text-[11px] font-mono text-slate-200 transition-colors"
                      title="Switch Aspect Ratio"
                    >
                      <Layout className="w-3 h-3 text-blue-400" />
                      <span>{effectiveAspectRatio}</span>
                      <ChevronDown className="w-3 h-3 text-slate-400" />
                    </button>

                    {showRatioSelector && (
                      <div className="absolute bottom-full right-0 mb-1 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl p-1 text-[11px] font-mono space-y-0.5 z-30 min-w-[130px]">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRatio('auto');
                            setShowRatioSelector(false);
                          }}
                          className={`w-full text-left px-2 py-1 rounded transition-colors ${
                            selectedRatio === 'auto' ? 'bg-blue-600 text-white font-bold' : 'text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          Auto ({detectedRatio})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRatio('16:9');
                            setShowRatioSelector(false);
                          }}
                          className={`w-full text-left px-2 py-1 rounded transition-colors ${
                            selectedRatio === '16:9' ? 'bg-blue-600 text-white font-bold' : 'text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          16:9 Widescreen
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRatio('9:16');
                            setShowRatioSelector(false);
                          }}
                          className={`w-full text-left px-2 py-1 rounded transition-colors ${
                            selectedRatio === '9:16' ? 'bg-blue-600 text-white font-bold' : 'text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          9:16 Vertical
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRatio('4:3');
                            setShowRatioSelector(false);
                          }}
                          className={`w-full text-left px-2 py-1 rounded transition-colors ${
                            selectedRatio === '4:3' ? 'bg-blue-600 text-white font-bold' : 'text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          4:3 Classic TV
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRatio('21:9');
                            setShowRatioSelector(false);
                          }}
                          className={`w-full text-left px-2 py-1 rounded transition-colors ${
                            selectedRatio === '21:9' ? 'bg-blue-600 text-white font-bold' : 'text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          21:9 Cinema
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Fit / Fill Mode Toggle */}
                  <button
                    type="button"
                    onClick={() => setFitMode(fitMode === 'contain' ? 'cover' : 'contain')}
                    className="px-2 py-1 bg-black/70 hover:bg-black border border-white/20 rounded text-[11px] font-mono text-slate-200 transition-colors"
                    title={fitMode === 'contain' ? 'Current: Fit (No Crop)' : 'Current: Fill (Crop)'}
                  >
                    {fitMode === 'contain' ? 'FIT' : 'FILL'}
                  </button>
                </>
              )}

              {/* Audio Gain / Auto-Loudness Normalizer Control */}
              <div className="relative" data-no-swipe="true">
                <button
                  type="button"
                  onClick={() => {
                    setShowAudioGainPopover((v) => !v);
                    setShowQualitySelector(false);
                  }}
                  className={`flex items-center gap-1 px-1.5 sm:px-2 py-1 min-h-[30px] rounded-md border text-[10px] sm:text-[11px] font-mono transition-colors whitespace-nowrap shrink-0 ${
                    audioNormPreset !== 'off'
                      ? 'bg-emerald-950/85 border-emerald-500/50 text-emerald-300 hover:bg-emerald-900/90'
                      : 'bg-black/75 border-white/20 text-slate-300 hover:bg-black'
                  }`}
                  title="Auto Audio Gain & Loudness Normalizer (prevents sudden loudness jumps across channels)"
                >
                  <SlidersHorizontal className="w-3 h-3 shrink-0" />
                  <span className="hidden sm:inline">
                    {audioNormPreset === 'off'
                      ? 'AGC Off'
                      : audioNormPreset === 'night'
                      ? 'Night'
                      : audioNormPreset === 'boost'
                      ? 'Boost'
                      : 'Auto Gain'}
                  </span>
                  <span className="sm:hidden">{audioNormPreset === 'off' ? 'Norm' : 'AGC'}</span>
                </button>

                {showAudioGainPopover && (
                  <div className="absolute bottom-full right-0 mb-2 w-64 bg-slate-950/95 border border-slate-700 rounded-xl shadow-2xl p-2 text-xs z-40 backdrop-blur-md">
                    <div className="px-2 py-1.5 border-b border-slate-800 flex items-center justify-between gap-2">
                      <span className="font-bold text-white">Audio Gain Normalizer</span>
                      <span className="text-[10px] font-mono text-emerald-300 tabular-nums">
                        {audioGainMetrics.dspActive
                          ? `${audioGainMetrics.gainDb >= 0 ? '+' : ''}${audioGainMetrics.gainDb}dB`
                          : audioGainMetrics.enabled
                          ? 'Active'
                          : 'Off'}
                      </span>
                    </div>
                    <div className="py-1.5 space-y-1">
                      {(
                        [
                          { id: 'broadcast', label: 'Broadcast Auto (-18 dB)', desc: 'Evens loud commercials & quiet streams' },
                          { id: 'night', label: 'Night / Quiet (-23 dB)', desc: 'Stronger compression, soft peaks' },
                          { id: 'boost', label: 'Dialogue Boost (-14 dB)', desc: 'Raises quiet voice feeds clearly' },
                          { id: 'off', label: 'Bypass (Unity 0 dB)', desc: 'Raw unnormalized stream gain' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setAudioNormPreset(opt.id);
                            audioGainControllerRef.current?.setPreset(opt.id);
                            setShowAudioGainPopover(false);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors ${
                            audioNormPreset === opt.id
                              ? 'bg-emerald-700 text-white font-semibold'
                              : 'text-slate-200 hover:bg-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate">{opt.label}</div>
                            <div className={`text-[10px] truncate ${audioNormPreset === opt.id ? 'text-emerald-100' : 'text-slate-400'}`}>
                              {opt.desc}
                            </div>
                          </div>
                          {audioNormPreset === opt.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      ))}
                    </div>
                    <div className="px-2 py-1.5 border-t border-slate-800 flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
                      <span>RMS: {audioGainMetrics.inputDb} dBFS</span>
                      <span>Gain: {audioGainMetrics.currentGain.toFixed(2)}x</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Viewer Video Quality Selector (Auto Adaptive ABR + Manual Resolution Tiers per Speed) */}
              {(() => {
                const levels = context?.hlsDiagnostics?.availableLevels || [];
                const targetLvl = context?.targetHlsManualLevel ?? -1;
                const activeLvlIdx = context?.hlsDiagnostics?.currentLevelIndex ?? -1;
                const measuredMbps =
                  context?.hlsDiagnostics?.lastFragmentBandwidthMbps || netDownlinkMbps || 0;
                const recommendedTierLabel =
                  measuredMbps >= 10
                    ? '1080p HD'
                    : measuredMbps >= 4.5
                    ? '720p HD'
                    : measuredMbps >= 1.5
                    ? '480p SD'
                    : measuredMbps > 0
                    ? '360p Saver'
                    : 'Auto ABR';

                const activeLabel = (() => {
                  if (targetLvl >= 0) {
                    const matched = levels.find((l) => l.index === targetLvl);
                    if (matched) return matched.height ? `${matched.height}p` : matched.name;
                  }
                  const curr = levels.find((l) => l.index === activeLvlIdx);
                  if (curr && curr.height) return `Auto · ${curr.height}p`;
                  if (levels.length === 1 && levels[0].height) return `${levels[0].height}p`;
                  return 'Auto';
                })();

                const selectLevel = (idx: number) => {
                  context?.setHlsManualLevel?.(idx);
                  if (singleHlsRef.current) {
                    singleHlsRef.current.currentLevel = idx;
                  }
                  setShowQualitySelector(false);
                };

                const dedupedLevels = [...levels]
                  .sort((a, b) => (b.height || b.bitrateKbps) - (a.height || a.bitrateKbps));

                return (
                  <div className="relative" data-no-swipe="true">
                    <button
                      type="button"
                      onClick={() => {
                        setShowQualitySelector((v) => !v);
                        setShowAudioGainPopover(false);
                      }}
                      className="flex items-center gap-1 px-1.5 sm:px-2.5 py-1 min-h-[30px] bg-black/75 hover:bg-black border border-white/20 rounded-md text-[10px] sm:text-[11px] font-mono text-slate-100 transition-colors whitespace-nowrap shrink-0 tabular-nums"
                      title="Select video streaming quality for your internet speed"
                    >
                      <Settings className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-cyan-400" />
                      <span>{activeLabel}</span>
                      <ChevronDown className="w-3 h-3 text-slate-400 hidden sm:inline" />
                    </button>

                    {showQualitySelector && (
                      <div className="absolute bottom-full right-0 mb-2 w-64 bg-slate-950/95 border border-slate-700 rounded-xl shadow-2xl p-1.5 text-xs z-40 backdrop-blur-md">
                        <div className="px-2.5 py-1.5 border-b border-slate-800 flex items-center justify-between gap-2">
                          <span className="font-bold text-white">Video Quality</span>
                          <span className="text-[10px] font-mono text-cyan-300 tabular-nums">
                            {measuredMbps > 0 ? `${measuredMbps.toFixed(1)} Mbps` : 'Adaptive'}
                          </span>
                        </div>
                        <div className="py-1 space-y-0.5 max-h-60 overflow-y-auto">
                          <button
                            type="button"
                            onClick={() => selectLevel(-1)}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors ${
                              targetLvl === -1
                                ? 'bg-blue-600 text-white font-semibold'
                                : 'text-slate-200 hover:bg-slate-800'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="truncate">Auto (Recommended)</div>
                              <div className={`text-[10px] truncate ${targetLvl === -1 ? 'text-blue-100' : 'text-slate-400'}`}>
                                Adjusts to {recommendedTierLabel}
                              </div>
                            </div>
                            {targetLvl === -1 && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </button>

                          {dedupedLevels.length > 0 ? (
                            dedupedLevels.map((lvl) => {
                              const heightLabel = lvl.height ? `${lvl.height}p` : lvl.name;
                              const tierHint =
                                lvl.height >= 1080
                                  ? 'High Speed · Best HD'
                                  : lvl.height >= 720
                                  ? 'Balanced HD'
                                  : lvl.height >= 480
                                  ? 'Moderate Speed'
                                  : 'Data Saver · Slow Net';
                              const mbpsStr = lvl.bitrateKbps > 0 ? `${(lvl.bitrateKbps / 1000).toFixed(1)} Mbps` : '';
                              const isSelected = targetLvl === lvl.index;
                              return (
                                <button
                                  key={`${lvl.index}-${heightLabel}-${lvl.bitrateKbps}`}
                                  type="button"
                                  onClick={() => selectLevel(lvl.index)}
                                  className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors ${
                                    isSelected
                                      ? 'bg-blue-600 text-white font-semibold'
                                      : 'text-slate-200 hover:bg-slate-800'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="font-mono tabular-nums truncate">
                                      {heightLabel} {mbpsStr ? `· ${mbpsStr}` : ''}
                                    </div>
                                    <div className={`text-[10px] truncate ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                                      {tierHint}
                                    </div>
                                  </div>
                                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                                </button>
                              );
                            })
                          ) : (
                            <div className="px-2.5 py-2 text-[11px] text-slate-400">
                              Single source stream ({activeChannel?.resolution || 'HD'})
                            </div>
                          )}

                          <div className="pt-1 mt-1 border-t border-slate-800">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleLowBandwidthMode();
                              }}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors ${
                                lowBandwidthMode
                                  ? 'bg-emerald-700/80 text-white font-semibold'
                                  : 'text-slate-200 hover:bg-slate-800'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="truncate">Smooth Low-Speed Mode</div>
                                <div className="text-[10px] text-slate-300/80 truncate">
                                  Deep live buffer · Auto down-step
                                </div>
                              </div>
                              <span className="font-mono text-[10px] shrink-0">
                                {lowBandwidthMode ? 'ON' : 'OFF'}
                              </span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Picture-in-Picture (PiP) Toggle Button */}
              {!publicViewerMode && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    togglePipMode();
                  }}
                  className={`p-2 sm:p-1.5 rounded-md flex items-center gap-1 text-[11px] font-mono border transition-colors ${
                    isPipActive
                      ? 'bg-cyan-600 border-cyan-400 text-white'
                      : 'bg-black/70 border-white/20 text-slate-200 hover:text-white hover:border-cyan-400/60'
                  }`}
                  title="Watch in Picture-in-Picture while browsing EPG Guide or VOD Catalog"
                >
                  <PictureInPicture2 className="w-3.5 h-3.5 text-cyan-400" />
                  <span className="hidden md:inline">PiP</span>
                </button>
              )}

              {/* Landscape Watch Button (Mobile / Tablet Fullscreen Orientation) */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleLandscapeMode();
                }}
                className={`p-1.5 min-w-[30px] min-h-[30px] rounded-md flex items-center justify-center gap-1 text-[11px] font-mono border transition-colors ${
                  isLandscapeMode || externalIsLandscape
                    ? 'bg-red-600 border-red-500 text-white'
                    : 'bg-black/70 border-white/20 text-slate-200 hover:text-white'
                }`}
                title={isLandscapeMode || externalIsLandscape ? 'Exit Landscape View' : 'Watch in Landscape Mode'}
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span className="hidden md:inline">{isLandscapeMode || externalIsLandscape ? 'Portrait' : 'Landscape'}</span>
              </button>

              {/* Fullscreen Button */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleFullscreen();
                }}
                className="p-1.5 min-w-[30px] min-h-[30px] flex items-center justify-center rounded-md bg-black/70 border border-white/20 text-slate-200 hover:text-white transition-colors"
                title={isAnyFullscreenOrLandscape ? 'Exit Fullscreen' : 'Fullscreen'}
              >
                {isAnyFullscreenOrLandscape ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Action Controls (Auto-hide cleanly on idle; revealed on tap/hover) */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`${
          isPipActive
            ? 'hidden'
            : `absolute top-3 right-3 z-30 flex items-center gap-1.5 sm:gap-2 transition-opacity duration-200 ${
                touchControlsVisible || isFullscreenChannelDrawerOpen || isLandscapeMode || externalIsLandscape
                  ? 'opacity-95 hover:opacity-100 pointer-events-auto'
                  : 'opacity-0 pointer-events-none sm:group-hover:opacity-100 sm:group-hover:pointer-events-auto'
              }`
        }`}
      >
        {!publicViewerMode && (
          <>
            {/* Quick Screen Share Button */}
            <button
              type="button"
              onClick={() => {
                if (isScreenSharing) {
                  stopScreenShare?.();
                } else {
                  void startScreenShare?.().catch(() => {});
                }
              }}
              className={`p-2 sm:p-2.5 rounded-full backdrop-blur-md transition-all ${
                isScreenSharing
                  ? 'bg-red-600 text-white shadow-lg shadow-red-600/40 animate-pulse'
                  : 'bg-black/60 hover:bg-black/90 text-slate-300 hover:text-white'
              }`}
              title={isScreenSharing ? 'Stop Screen Share' : 'Share Screen'}
            >
              <Monitor className="w-4 h-4 text-cyan-400" />
            </button>

            {/* Quick Stream Health Monitor Button */}
            <button
              type="button"
              onClick={() => setShowStreamHealthMonitor((prev) => !prev)}
              className={`p-2 sm:p-2.5 rounded-full backdrop-blur-md transition-all ${
                showStreamHealthMonitor
                  ? 'bg-cyan-600 text-black shadow-lg shadow-cyan-600/40'
                  : 'bg-black/60 hover:bg-black/90 text-slate-300 hover:text-white'
              }`}
              title="Stream Health Monitor"
            >
              <Activity className="w-4 h-4 text-cyan-400" />
            </button>
          </>
        )}

        <button
          onClick={() => setShowTicker((prev) => !prev)}
          className="bg-black/65 hover:bg-black/90 text-white p-2 sm:p-2.5 rounded-full backdrop-blur-md transition-all"
          title={showTicker ? 'Hide Ticker' : 'Show Ticker'}
        >
          {showTicker ? <Eye className="w-4 h-4 text-emerald-400" /> : <EyeOff className="w-4 h-4 text-gray-400" />}
        </button>

        <button
          onClick={toggleMute}
          className="bg-black/65 hover:bg-black/90 text-white p-2 sm:p-2.5 rounded-full backdrop-blur-md transition-all"
          title={isMuted ? 'Unmute' : 'Mute'}
        >
          {isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4 text-green-400" />}
        </button>

        <button
          onClick={(e) => {
            e.stopPropagation();
            void toggleLandscapeMode();
          }}
          className={`p-2 sm:p-2.5 rounded-full backdrop-blur-md transition-all sm:hidden ${
            isLandscapeMode || externalIsLandscape
              ? 'bg-red-600 text-white'
              : 'bg-black/65 hover:bg-black/90 text-white'
          }`}
          title={isLandscapeMode || externalIsLandscape ? 'Exit Landscape' : 'Landscape Mode'}
          aria-label={isLandscapeMode || externalIsLandscape ? 'Exit Landscape Mode' : 'Watch in Landscape Mode'}
        >
          <RotateCw className="w-4 h-4" />
        </button>

        {!publicViewerMode && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              togglePipMode();
            }}
            className="bg-black/65 hover:bg-cyan-600 text-cyan-300 hover:text-white p-2 sm:p-2.5 rounded-full backdrop-blur-md transition-all"
            title="Picture-in-Picture (PiP) Mode"
            aria-label="Picture-in-Picture Mode"
          >
            <PictureInPicture2 className="w-4 h-4" />
          </button>
        )}

        <button
          onClick={(e) => {
            e.stopPropagation();
            void toggleFullscreen();
          }}
          className="bg-black/65 hover:bg-black/90 text-white p-2 sm:p-2.5 rounded-full backdrop-blur-md transition-all"
          title={isAnyFullscreenOrLandscape ? 'Exit Fullscreen' : 'Fullscreen'}
          aria-label={isAnyFullscreenOrLandscape ? 'Exit Fullscreen' : 'Enter Fullscreen'}
        >
          {isAnyFullscreenOrLandscape ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>

      {/* Live Mobile Swipe-to-Change Channel Gesture Preview Pill */}
      {swipeGesturePreview && !isMultiView && !isPipActive && channels.length > 1 && (
        <div
          className={`absolute inset-y-0 z-50 flex items-center pointer-events-none px-4 ${
            swipeGesturePreview.direction === 'prev' ? 'left-0 justify-start' : 'right-0 justify-end'
          }`}
        >
          <div
            className={`rounded-2xl px-3.5 py-2.5 backdrop-blur-xl border shadow-2xl flex items-center gap-2.5 transition-all duration-100 max-w-[76vw] ${
              swipeGesturePreview.readyToSwitch
                ? 'bg-cyan-950/90 border-cyan-400 text-white scale-105'
                : 'bg-slate-950/80 border-white/20 text-slate-200 scale-95 opacity-85'
            }`}
          >
            {swipeGesturePreview.direction === 'prev' && (
              <ChevronLeft
                className={`w-5 h-5 shrink-0 ${
                  swipeGesturePreview.readyToSwitch ? 'text-cyan-300' : 'text-slate-400'
                }`}
              />
            )}
            <ResilientChannelLogo
              logoUrl={swipeGesturePreview.targetLogoUrl}
              alt={swipeGesturePreview.targetChannelName}
              className="w-9 h-7 rounded object-contain bg-black border border-white/15 shrink-0"
              fallbackSize="sm"
            />
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-300">
                {swipeGesturePreview.readyToSwitch
                  ? swipeGesturePreview.direction === 'next'
                    ? 'Release · Next CH'
                    : 'Release · Prev CH'
                  : swipeGesturePreview.direction === 'next'
                  ? 'Swipe Left · Next CH'
                  : 'Swipe Right · Prev CH'}
              </div>
              <div className="text-xs font-bold text-white truncate">
                CH {swipeGesturePreview.targetChannelNumber} · {swipeGesturePreview.targetChannelName}
              </div>
            </div>
            {swipeGesturePreview.direction === 'next' && (
              <ChevronRight
                className={`w-5 h-5 shrink-0 ${
                  swipeGesturePreview.readyToSwitch ? 'text-cyan-300' : 'text-slate-400'
                }`}
              />
            )}
          </div>
        </div>
      )}

      {/* Brief Channel Change OSD Banner (2.6s auto-fade, non-blocking across mobile & fullscreen) */}
      {!isMultiView && !isPipActive && channels.length > 1 && channelSwitchOsd && (
        <div className="absolute top-3 left-3 z-40 pointer-events-none animate-fadeIn max-w-[82vw] sm:max-w-sm">
          <div className="bg-slate-950/90 backdrop-blur-xl border border-cyan-500/45 rounded-xl px-3 py-2 shadow-2xl flex items-center gap-2.5">
            <ResilientChannelLogo
              logoUrl={channelSwitchOsd.logoUrl}
              alt={channelSwitchOsd.channelName}
              className="w-8 h-6 rounded object-contain bg-black border border-white/15 shrink-0"
              fallbackSize="sm"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums">
                <span className="font-black text-red-400">CH {channelSwitchOsd.channelNumber}</span>
                <span className="text-slate-500" aria-hidden="true">·</span>
                <span className="font-bold text-white truncate">{channelSwitchOsd.channelName}</span>
              </div>
              <div className="text-[11px] text-cyan-300 truncate">
                {channelSwitchOsd.hint ? `${channelSwitchOsd.hint} · ` : ''}
                {channelSwitchOsd.programTitle}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* NON-INTRUSIVE FULLSCREEN / LANDSCAPE CHANNEL SWITCHER HUD & DRAWER    */}
      {/* Auto-fades cleanly when idle so broadcast video stays undisturbed     */}
      {/* ===================================================================== */}
      {!isMultiView && !isPipActive && channels.length > 1 && (isAnyFullscreenOrLandscape || publicViewerMode) && (
        <>
          {/* Auto-Hiding Top-Left Floating Channel Stepper & Selector Pill (for Fullscreen / Landscape) */}
          {!channelSwitchOsd && isAnyFullscreenOrLandscape && (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`absolute top-2.5 left-2.5 sm:top-3 sm:left-3 z-30 flex items-center gap-1 max-w-[calc(100%-125px)] sm:max-w-none bg-slate-950/80 backdrop-blur-md border border-white/15 rounded-full p-1 shadow-2xl transition-opacity duration-200 ${
                touchControlsVisible || isFullscreenChannelDrawerOpen
                  ? 'opacity-95 pointer-events-auto'
                  : 'opacity-0 pointer-events-none sm:group-hover:opacity-95 sm:group-hover:pointer-events-auto'
              }`}
            >
              <button
                type="button"
                onClick={() => stepChannel(-1, 'CH -')}
                className="min-h-[34px] sm:min-h-[36px] px-2 sm:px-2.5 rounded-full bg-slate-900/90 hover:bg-slate-800 text-white text-[11px] sm:text-xs font-bold flex items-center gap-0.5 sm:gap-1 transition-colors shrink-0"
                title="Previous Channel (Volume Down / Arrow Down)"
              >
                <ChevronDown className="w-3.5 h-3.5 text-cyan-400" />
                <span className="hidden xs:inline sm:inline">CH -</span>
              </button>

              <button
                type="button"
                onClick={() => setIsFullscreenChannelDrawerOpen((o) => !o)}
                className="min-h-[34px] sm:min-h-[36px] px-2.5 sm:px-3 rounded-full bg-red-600/95 hover:bg-red-500 text-white text-[11px] sm:text-xs font-bold flex items-center gap-1 sm:gap-1.5 min-w-0 sm:max-w-[230px] transition-colors"
                title="Browse & select channels without exiting fullscreen"
              >
                <ListVideo className="w-3.5 h-3.5 shrink-0" />
                <span className="font-mono shrink-0">CH {activeChannel?.channelNumber || 101}</span>
                <span className="truncate hidden sm:inline font-medium">
                  · {activeChannel?.channelName || 'Channels'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => stepChannel(1, 'CH +')}
                className="min-h-[34px] sm:min-h-[36px] px-2 sm:px-2.5 rounded-full bg-slate-900/90 hover:bg-slate-800 text-white text-[11px] sm:text-xs font-bold flex items-center gap-0.5 sm:gap-1 transition-colors shrink-0"
                title="Next Channel (Volume Up / Arrow Up)"
              >
                <span className="hidden xs:inline sm:inline">CH +</span>
                <ChevronUp className="w-3.5 h-3.5 text-cyan-400" />
              </button>

              <button
                type="button"
                onClick={() => setVolKeysChangeChannel((v) => !v)}
                className={`hidden sm:flex min-h-[36px] px-2.5 rounded-full text-[11px] font-mono font-bold items-center gap-1 border transition-colors ${
                  volKeysChangeChannel
                    ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-300'
                    : 'bg-slate-900/80 border-white/10 text-slate-400'
                }`}
                title="Toggle whether Volume Up/Down buttons switch channels in fullscreen single view"
              >
                <span>{volKeysChangeChannel ? 'Vol± = CH±' : 'Vol± = Audio'}</span>
              </button>

              {previousChannelObj && (
                <button
                  type="button"
                  onClick={recallPreviousChannel}
                  className="hidden sm:flex min-h-[36px] px-2.5 rounded-full bg-slate-900/90 hover:bg-slate-800 text-cyan-300 hover:text-white text-[11px] font-mono font-bold items-center gap-1 border border-white/10 transition-colors tabular-nums"
                  title={`Recall Last Channel: CH ${previousChannelObj.channelNumber} ${previousChannelObj.channelName}`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>CH {previousChannelObj.channelNumber}</span>
                </button>
              )}
            </div>
          )}

          {/* Classic TV Numeric Channel Entry Corner Keypad OSD */}
          {!isMultiView && !isPipActive && numericDialDigits.length > 0 && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute top-14 right-3 sm:right-4 z-50 w-56 bg-slate-950/95 backdrop-blur-xl border border-cyan-500/60 rounded-xl p-3 shadow-2xl text-white"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-1.5 mb-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-cyan-300">
                  Direct Tune
                </span>
                <span className="text-xl font-mono font-black tracking-widest text-white tabular-nums">
                  {numericDialDigits}_
                </span>
              </div>
              {numericDialMatches.length > 0 ? (
                <div className="space-y-1">
                  {numericDialMatches.map((ch) => (
                    <button
                      key={ch.channelId}
                      type="button"
                      onClick={() => {
                        if (numericDialTimerRef.current) clearTimeout(numericDialTimerRef.current);
                        setNumericDialDigits('');
                        selectChannelFromHud(ch.channelId, `Direct CH ${ch.channelNumber}`);
                      }}
                      className="w-full text-left px-2 py-1 rounded-md bg-slate-900/90 hover:bg-cyan-600/30 border border-slate-800 hover:border-cyan-500/50 text-[11px] flex items-center gap-2 transition-colors"
                    >
                      <span className="font-mono font-bold text-red-400 tabular-nums shrink-0">
                        {ch.channelNumber}
                      </span>
                      <span className="truncate text-slate-100 font-medium">{ch.channelName}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-slate-400">No channel matching CH {numericDialDigits}</div>
              )}
              <div className="mt-2 pt-1.5 border-t border-slate-800 flex items-center justify-between text-[10px] font-mono text-slate-400">
                <span>Enter to tune</span>
                <span>Esc cancel</span>
              </div>
            </div>
          )}

          {/* Now & Next Program Info HUD Banner (Studio Info Key 'I') */}
          {showProgramInfoHud && !publicViewerMode && !isMultiView && !isPipActive && activeChannel && (() => {
            const curProg = playout?.currentProgram || activeChannel.programs?.[0];
            const nextProg = playout?.nextProgram || activeChannel.programs?.[1];
            const timing = computeProgramTiming(curProg?.startTime, curProg?.endTime);
            return (
              <div
                onClick={(e) => e.stopPropagation()}
                className="hidden sm:block absolute bottom-16 left-4 z-30 max-w-md bg-slate-950/92 backdrop-blur-xl border border-slate-700/80 rounded-xl p-3.5 shadow-2xl text-white pointer-events-auto"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ResilientChannelLogo
                      logoUrl={activeChannel.logoUrl}
                      alt={activeChannel.channelName}
                      className="w-8 h-6 rounded object-contain bg-black border border-white/15 shrink-0"
                      fallbackSize="sm"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums">
                        <span className="font-bold text-red-400">CH {activeChannel.channelNumber}</span>
                        <span className="text-slate-500">·</span>
                        <span className="font-semibold text-slate-200 truncate">{activeChannel.channelName}</span>
                        <span className="text-slate-500">·</span>
                        <span className="text-cyan-300">{activeChannel.resolution || 'HD'}</span>
                      </div>
                      <div className="text-sm font-bold text-white truncate mt-0.5">
                        {curProg?.title || activeChannel.channelName}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowProgramInfoHud(false)}
                    className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
                    aria-label="Close program info"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="mt-2.5 space-y-1">
                  <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-red-500 transition-all"
                      style={{ width: `${timing.progressPercent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                    <span className="truncate pr-2">
                      Up Next: <span className="text-slate-200">{nextProg?.title || '24/7 Continuous Playout'}</span>
                    </span>
                    {timing.remainingMinutes > 0 && (
                      <span className="shrink-0 text-cyan-300">{timing.remainingMinutes}m left</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Slide-In Translucent Fullscreen / Landscape Channel Selector Drawer */}
          {isFullscreenChannelDrawerOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              className="absolute inset-0 z-[55] bg-black/45 backdrop-blur-[2px] flex"
            >
              <aside
                aria-label="Fullscreen Channel Selector"
                className="w-72 sm:w-80 max-w-[85%] h-full bg-slate-950/95 backdrop-blur-xl border-r border-slate-700/80 flex flex-col shadow-2xl"
              >
                <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white uppercase tracking-wider truncate">
                      Select Channel ({fsDrawerChannels.length})
                    </div>
                    <div className="text-[10px] text-cyan-300 font-mono truncate">
                      Tap to switch · Vol+/Vol- changes CH
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsFullscreenChannelDrawerOpen(false)}
                    className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200"
                    aria-label="Close channel selector"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-2.5 border-b border-slate-800/80 space-y-2 shrink-0">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={fsDrawerSearch}
                      onChange={(e) => {
                        setFsDrawerSearch(e.target.value);
                        setFsDrawerLimit(120);
                      }}
                      placeholder="Search CH # or name..."
                      className="w-full min-h-[36px] pl-8 pr-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                    {fsDrawerCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          setFsDrawerCategory(cat);
                          setFsDrawerLimit(120);
                        }}
                        className={`min-h-[30px] px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                          fsDrawerCategory === cat
                            ? 'bg-red-600 text-white'
                            : 'bg-slate-900 text-slate-300 border border-slate-800 hover:text-white'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
                  {fsDrawerChannels.slice(0, fsDrawerLimit).map((ch) => {
                    const isTuned = ch.channelId === activeChannelId;
                    return (
                      <button
                        key={ch.channelId}
                        type="button"
                        onClick={() => {
                          selectChannelFromHud(ch.channelId);
                          setIsFullscreenChannelDrawerOpen(false);
                        }}
                        className={`w-full text-left px-3 py-2.5 min-h-[48px] flex items-center gap-2.5 transition-colors ${
                          isTuned ? 'bg-red-950/50 text-white' : 'hover:bg-slate-900/80 text-slate-200'
                        }`}
                      >
                        <ResilientChannelLogo
                          logoUrl={ch.logoUrl}
                          alt={ch.channelName}
                          className="w-10 h-8 rounded object-contain bg-black border border-slate-700 shrink-0"
                          fallbackSize="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono tabular-nums">
                            <span className={isTuned ? 'text-red-400 font-bold' : 'text-cyan-300 font-semibold'}>
                              CH {ch.channelNumber}
                            </span>
                            <span className="text-slate-500 truncate">{ch.category || 'Live'}</span>
                          </div>
                          <div className="text-xs font-bold truncate">{ch.channelName}</div>
                        </div>
                        {isTuned && (
                          <span className="text-[10px] font-mono font-bold text-red-400 shrink-0">LIVE</span>
                        )}
                      </button>
                    );
                  })}
                  {fsDrawerChannels.length > fsDrawerLimit && (
                    <div className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => setFsDrawerLimit((prev) => prev + 150)}
                        className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-cyan-300 transition-colors"
                      >
                        Load More ({fsDrawerChannels.length - fsDrawerLimit} remaining)
                      </button>
                    </div>
                  )}
                </div>
              </aside>
              <button
                type="button"
                aria-label="Close channel selector backdrop"
                onClick={() => setIsFullscreenChannelDrawerOpen(false)}
                className="flex-1 cursor-default"
              />
            </div>
          )}
        </>
      )}

      {/* Bottom Ticker Tape (Interactive Flash News Queue with Custom Colors, Urgency & Schedules) */}
      {showTicker && !isPipActive && (() => {
        const leadFlash = resolvedTickerItems.find((item) => item.isCustom || item.urgency === 'critical' || item.urgency === 'urgent');
        const hasCritical = resolvedTickerItems.some((item) => item.urgency === 'critical');
        const accentHex = leadFlash?.customColor || (hasCritical ? '#dc2626' : '#dc2626');
        return (
          <div
            className="absolute bottom-0 left-0 right-0 bg-slate-950/95 text-white py-1.5 sm:py-2 px-3 sm:px-5 border-t-2 backdrop-blur-md z-20 flex items-center overflow-hidden shadow-2xl"
            style={{
              borderTopColor: accentHex,
              backgroundImage: `linear-gradient(90deg, ${accentHex}30 0%, rgba(2,6,23,0.96) 28%, rgba(0,0,0,0.97) 100%)`,
            }}
          >
            <div
              className="flex items-center gap-1.5 text-white text-[10px] sm:text-xs font-black uppercase px-2 py-0.5 sm:px-2.5 sm:py-1 rounded mr-2.5 sm:mr-3 shrink-0 tracking-wider shadow-md select-none"
              style={{ backgroundColor: accentHex }}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-white"></span>
              <span>
                {hasCritical
                  ? 'FLASH CRITICAL'
                  : isMultiView
                  ? 'MULTI-VIEW'
                  : isLiveSports
                  ? 'LIVE SPORTS'
                  : 'BOOK KAARO'}
              </span>
            </div>
            <div className="whitespace-nowrap overflow-hidden flex-1">
              <div className={`${tickerMarqueeClass} font-sans ${tickerTextSizeClass} tracking-wide text-white drop-shadow items-center gap-6`}>
                {[...resolvedTickerItems, ...resolvedTickerItems].map((item, idx) => {
                  const badgeHex =
                    item.customColor ||
                    (item.urgency === 'critical'
                      ? '#ef4444'
                      : item.urgency === 'urgent'
                      ? '#f59e0b'
                      : undefined);
                  return (
                    <span key={`${item.id}-${idx}`} className="inline-flex items-center gap-2 shrink-0">
                      {(item.urgency === 'critical' || item.urgency === 'urgent' || item.customColor) && (
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider text-white"
                          style={{
                            backgroundColor: badgeHex || '#ef4444',
                            color: item.urgency === 'urgent' && !item.customColor ? '#0f172a' : '#ffffff',
                          }}
                        >
                          {item.urgency === 'critical'
                            ? 'CRITICAL'
                            : item.urgency === 'urgent'
                            ? 'URGENT'
                            : item.tag || item.category}
                        </span>
                      )}
                      {!item.customColor && item.urgency !== 'critical' && item.urgency !== 'urgent' && item.category && (
                        <span className="text-red-300 font-mono text-[11px] uppercase">[{item.category}]</span>
                      )}
                      <span
                        className={
                          item.urgency === 'critical'
                            ? 'text-red-100 font-black'
                            : item.urgency === 'urgent'
                            ? 'text-amber-100 font-bold'
                            : 'text-white'
                        }
                      >
                        {item.headline}
                      </span>
                      {item.change && (
                        <span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-white/10 text-emerald-300">
                          {item.change}
                        </span>
                      )}
                      {item.source && (
                        <span className="text-[11px] font-mono text-slate-300/80">• {item.source}</span>
                      )}
                      <span
                        className="px-2 font-black"
                        style={{ color: badgeHex || '#f87171' }}
                        aria-hidden="true"
                      >
                        ◆
                      </span>
                    </span>
                  );
                })}
              </div>
            </div>
            {!publicViewerMode && context?.setIsFlashNewsModalOpen && (
              <button
                type="button"
                onClick={() => context.setIsFlashNewsModalOpen(true)}
                className="ml-2 px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-200 text-[10px] font-bold transition-colors shrink-0 hidden sm:flex items-center gap-1"
                title="Manage Flash News Queue, Colors, Urgency & Schedules"
              >
                <Zap className="w-3 h-3" />
                <span>Flash</span>
              </button>
            )}
            <button
              onClick={() => setShowTicker(false)}
              className="ml-1.5 text-slate-400 hover:text-white p-1 rounded hover:bg-white/10 transition-colors shrink-0"
              title="Hide on-screen ticker"
            >
              <EyeOff className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })()}

      {/* ======================================================== */}
      {/* 2x2 QUAD-VIEW FEED SELECTION & MANAGEMENT MODAL          */}
      {/* ======================================================== */}
      {isFeedSelectorOpen && (
        <div className="absolute inset-0 z-30 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl max-w-2xl w-full max-h-[90%] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
              <div className="flex items-center gap-2.5">
                <LayoutGrid className="w-5 h-5 text-blue-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {activeSlotToConfigure !== null
                      ? `Select Stream for Slot ${activeSlotToConfigure + 1}`
                      : 'Multi-View 2x2 Feed Manager'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Choose up to 4 simultaneous HLS live streams or add custom feeds
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsFeedSelectorOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-5 overflow-y-auto space-y-4">
              {/* Slot Target Indicator */}
              {activeSlotToConfigure !== null && (
                <div className="flex items-center justify-between p-3 rounded-lg bg-blue-950/40 border border-blue-800/60 text-xs">
                  <div className="flex items-center gap-2 text-blue-200">
                    <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                    <span>Configuring Grid Quadrant Slot {activeSlotToConfigure + 1}</span>
                  </div>
                  <button
                    onClick={() => setActiveSlotToConfigure(null)}
                    className="text-blue-400 hover:underline font-mono text-[11px]"
                  >
                    View All 4 Slots
                  </button>
                </div>
              )}

              {/* 4 Quadrants Quick Overview */}
              {activeSlotToConfigure === null && (
                <div>
                  <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
                    Current 4 Grid Slots
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {cameraFeeds.map((feed, idx) => (
                      <div
                        key={idx}
                        onClick={() => setActiveSlotToConfigure(idx)}
                        className="p-2.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:border-blue-500 hover:bg-slate-800 cursor-pointer transition-all flex items-center justify-between group/slot"
                      >
                        <div className="truncate pr-2">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                            <span>Slot {idx + 1}: {feed.label}</span>
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">{feed.name}</div>
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveSlotToConfigure(idx);
                          }}
                          className="px-2 py-1 text-[10px] font-semibold bg-slate-700 group-hover/slot:bg-blue-600 text-slate-200 group-hover/slot:text-white rounded transition-colors"
                        >
                          Change
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Available Feed Presets */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
                  {activeSlotToConfigure !== null
                    ? `Assign Feed to Slot ${activeSlotToConfigure + 1}`
                    : 'Available Secondary Live Feeds'}
                </label>
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {allAvailableFeeds.slice(0, 80).map((feed) => {
                    const isSelectedInAnySlot = selectedQuadFeedIds.includes(feed.id);
                    const isSelectedInCurrentSlot =
                      activeSlotToConfigure !== null &&
                      selectedQuadFeedIds[activeSlotToConfigure] === feed.id;

                    return (
                      <div
                        key={feed.id}
                        onClick={() => {
                          if (activeSlotToConfigure !== null) {
                            // Assign to targeted slot
                            const next = [...selectedQuadFeedIds];
                            next[activeSlotToConfigure] = feed.id;
                            setSelectedQuadFeedIds(next);
                            setIsFeedSelectorOpen(false);
                          } else {
                            // Quick toggle or replace slot 1
                            if (!isSelectedInAnySlot) {
                              const next = [...selectedQuadFeedIds];
                              next[0] = feed.id;
                              setSelectedQuadFeedIds(next);
                            }
                          }
                        }}
                        className={`p-2.5 rounded-lg border transition-all flex items-center justify-between cursor-pointer ${
                          isSelectedInCurrentSlot
                            ? 'bg-blue-900/40 border-blue-500 text-white'
                            : isSelectedInAnySlot
                            ? 'bg-slate-800/90 border-slate-600 text-slate-200 hover:border-slate-500'
                            : 'bg-slate-900/60 border-slate-800 text-slate-300 hover:bg-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="truncate pr-2">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-xs text-white">{feed.label}</span>
                            <span className="text-[11px] text-slate-400 font-normal">({feed.name})</span>
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">{feed.description}</div>
                          <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                            {feed.streamUrl}
                          </div>
                        </div>

                        <div className="shrink-0 flex items-center gap-1.5">
                          {isSelectedInCurrentSlot ? (
                            <span className="flex items-center gap-1 text-[11px] font-bold text-blue-400 bg-blue-950/80 px-2 py-0.5 rounded border border-blue-800">
                              <Check className="w-3 h-3" /> Active
                            </span>
                          ) : (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                const slot = activeSlotToConfigure ?? 0;
                                const next = [...selectedQuadFeedIds];
                                next[slot] = feed.id;
                                setSelectedQuadFeedIds(next);
                                if (activeSlotToConfigure !== null) {
                                  setIsFeedSelectorOpen(false);
                                }
                              }}
                              className="px-2.5 py-1 text-xs font-semibold rounded bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                            >
                              Assign
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Add Custom HLS Stream Option */}
              <div className="pt-2 border-t border-slate-800">
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
                  Add Custom Stream to Grid (YouTube, HLS .m3u8, or MP4)
                </label>
                <div className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Feed Label (e.g. YouTube Live Ingest)"
                      value={customFeedName}
                      onChange={(e) => setCustomFeedName(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 font-mono"
                    />
                    <input
                      type="text"
                      placeholder="Stream URL (https://www.youtube.com/... or .m3u8)"
                      value={customStreamInput}
                      onChange={(e) => setCustomStreamInput(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 font-mono"
                    />
                  </div>
                  <button
                    onClick={() => {
                      if (!customStreamInput.trim()) return;
                      const rawUrl = customStreamInput.trim();
                      const ytId = extractYouTubeVideoId(rawUrl);
                      const newId = `custom-cam-${Date.now()}`;
                      const name = customFeedName.trim() || (ytId ? `YouTube Feed (${ytId})` : `Custom Ingest ${customFeeds.length + 1}`);
                      const newFeed: CameraAngleFeed = {
                        id: newId,
                        name: name,
                        label: ytId ? `YT · ${name.slice(0, 10).toUpperCase()}` : `CUSTOM · ${name.slice(0, 10).toUpperCase()}`,
                        description: ytId ? 'Direct YouTube Ingest live feed' : 'User-configured custom secondary live stream feed',
                        streamUrl: ytId ? `https://www.youtube.com/watch?v=${ytId}` : rawUrl,
                      };
                      setCustomFeeds((prev) => [...prev, newFeed]);
                      // Auto assign to active slot or first slot
                      const slot = activeSlotToConfigure ?? 0;
                      const next = [...selectedQuadFeedIds];
                      next[slot] = newId;
                      setSelectedQuadFeedIds(next);
                      setCustomStreamInput('');
                      setCustomFeedName('');
                      if (activeSlotToConfigure !== null) {
                        setIsFeedSelectorOpen(false);
                      }
                    }}
                    disabled={!customStreamInput.trim()}
                    className="w-full py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-md"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Feed & Assign to Grid Slot</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between text-xs text-slate-400">
              <span>Supports adaptive bitrate HLS (.m3u8) feeds with low-latency syncing</span>
              <button
                onClick={() => setIsFeedSelectorOpen(false)}
                className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Video Ingestion Modal */}
      {isCustomInjectOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
                  <Plus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Live Video Injector</h3>
                  <p className="text-[11px] text-slate-400">Inject ANY YouTube, MP4, or HLS stream into continuous TV playout</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCustomInjectOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Target Channel to Broadcast On
                </label>
                <select
                  value={customInjectTargetChannel}
                  onChange={(e) => setCustomInjectTargetChannel(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-emerald-500"
                >
                  {(() => {
                    const seen = new Set<string>();
                    const priority = channels.filter(
                      (ch) =>
                        ch.channelId === customInjectTargetChannel ||
                        ch.channelId.startsWith('apex-') ||
                        ch.channelId.startsWith('custom-ch-')
                    );
                    const combined = [...priority, ...channels]
                      .filter((ch) => {
                        if (seen.has(ch.channelId)) return false;
                        seen.add(ch.channelId);
                        return true;
                      })
                      .slice(0, 120);
                    return combined.map((ch) => (
                      <option key={ch.channelId} value={ch.channelId}>
                        CH {ch.channelNumber} · {ch.channelName} ({ch.callSign || ch.resolution})
                      </option>
                    ));
                  })()}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Video Stream URL (YouTube, MP4, HLS .m3u8, or WebM)
                </label>
                <input
                  type="text"
                  placeholder="https://www.youtube.com/watch?v=... or https://.../stream.m3u8"
                  value={customInjectUrl}
                  onChange={(e) => setCustomInjectUrl(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Broadcast Program Title
                </label>
                <input
                  type="text"
                  placeholder="e.g. Special Broadcast Ingest / Live Keynote Replay"
                  value={customInjectTitle}
                  onChange={(e) => setCustomInjectTitle(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Verified Quick Preset Ingests */}
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5 font-mono">
                  Quick Ingest Presets:
                </span>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomInjectUrl('https://www.youtube.com/watch?v=RyUoz0-hRLk');
                      setCustomInjectTitle('Book Kaaro TV Network 24/7 Studio Feed');
                    }}
                    className="p-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-left text-slate-300 hover:text-white transition-colors truncate"
                  >
                    📺 Book Kaaro Studio 24/7 (YT)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomInjectUrl('https://www.youtube.com/watch?v=LuKwFajn37U');
                      setCustomInjectTitle('DW Global News Live (YT)');
                    }}
                    className="p-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-left text-slate-300 hover:text-white transition-colors truncate"
                  >
                    🌐 DW Global News Live (YT)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomInjectUrl('/master_broadcast_feed.mp4');
                      setCustomInjectTitle('Book Kaaro 1080p60 Master Playout Feed');
                    }}
                    className="p-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-left text-slate-300 hover:text-white transition-colors truncate"
                  >
                    ⚡ Book Kaaro 1080p Master Playout
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomInjectUrl('/master_broadcast_feed.mp4');
                      setCustomInjectTitle('4K Master Playout Reel (MP4)');
                    }}
                    className="p-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-left text-slate-300 hover:text-white transition-colors truncate"
                  >
                    🎬 4K Master MP4 Feed
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsCustomInjectOpen(false)}
                className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!customInjectUrl.trim()}
                onClick={() => {
                  const url = customInjectUrl.trim();
                  const title = customInjectTitle.trim() || 'Custom Network Ingest';
                  assignVideoToChannel?.(customInjectTargetChannel, {
                    title,
                    streamUrl: url,
                    durationMinutes: 45,
                    category: 'Custom Ingest',
                  });
                  context?.setActiveChannelId?.(customInjectTargetChannel);
                  setIsCustomInjectOpen(false);
                  setCustomInjectUrl('');
                  setCustomInjectTitle('');
                }}
                className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition-all shadow-lg shadow-emerald-600/30 flex items-center gap-1.5"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Inject to Channel Playout</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* FLOATING IN-PLAYER AD ENGINE, LOGO & SCHEDULE STUDIO (FULLSCREEN)   */}
      {/* =================================================================== */}
      {isFloatingAdPanelOpen && !isPipActive && !publicViewerMode && (
        isFloatingAdPanelMinimized ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute top-14 right-4 z-[70] pointer-events-auto bg-slate-950/95 backdrop-blur-xl border border-amber-500/60 rounded-xl px-3 py-2 shadow-2xl flex items-center gap-3 text-xs text-white"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="font-semibold whitespace-nowrap">
              Ad &amp; Logo Studio{context?.adEngineConfig?.enabled ? ' · Auto Engine Armed' : ''}
            </span>
            <button
              type="button"
              onClick={() => setIsFloatingAdPanelMinimized(false)}
              className="px-2 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] whitespace-nowrap"
            >
              Expand
            </button>
            <button
              type="button"
              onClick={() => setIsFloatingAdPanelOpen(false)}
              className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800"
              title="Close Floating Studio"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (e.target === e.currentTarget) {
                setIsFloatingAdPanelMinimized(true);
              }
            }}
            onKeyDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className="absolute inset-0 z-[70] bg-black/65 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 pointer-events-auto"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-5xl max-h-[90%] bg-slate-950 border border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
            >
              {/* Floating Window Bar */}
              <div className="px-4 py-2 bg-[#070b14] border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-xs font-bold text-white truncate">
                    Floating Broadcast Studio · Ad Ingest, Auto Schedule &amp; TV Logo
                  </span>
                  {isAnyFullscreenOrLandscape && (
                    <span className="text-[10px] font-mono text-emerald-400 uppercase whitespace-nowrap">
                      · Fullscreen Overlay Active
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsFloatingAdPanelMinimized(true)}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-200 flex items-center gap-1"
                    title="Minimize to corner bar to watch stream behind"
                  >
                    <Minimize2 className="w-3 h-3" />
                    <span>Minimize</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsFloatingAdPanelOpen(false)}
                    className="p-1.5 rounded-lg bg-slate-900 hover:bg-red-600 border border-slate-700 text-slate-300 hover:text-white transition-colors"
                    title="Close Floating Studio"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Scrollable Studio Content */}
              <div className="flex-1 overflow-y-auto overscroll-contain">
                <TvAdAndLogStudio
                  initialSubTab={floatingAdPanelTab}
                  compactFloating
                  onClose={() => setIsFloatingAdPanelOpen(false)}
                />
              </div>
            </div>
          </div>
        )
      )}
      </div>
    </div>
    {isPipActive && !hideSlotPlaceholder && (
      <div className="aspect-video w-full bg-slate-950/90 border border-dashed border-cyan-500/40 rounded-xl flex flex-col items-center justify-center gap-3 p-6 text-center animate-fadeIn">
        <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center text-cyan-400">
          <PictureInPicture2 className="w-6 h-6" />
        </div>
        <div className="space-y-1 max-w-md">
          <div className="text-sm font-bold text-white">
            Playing in Picture-in-Picture · CH {activeChannel?.channelNumber || 101} {activeChannel?.channelName || ''}
          </div>
          <p className="text-xs text-slate-400">
            Continue watching your live broadcast in the corner window while browsing the EPG Guide or VOD Catalog.
          </p>
        </div>
        <button
          type="button"
          onClick={dockPipBackToMain}
          className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors shadow"
        >
          <ArrowUpLeft className="w-4 h-4" />
          <span>Dock Back to Main TV Screen</span>
        </button>
      </div>
    )}
    </div>
  );
};

export default TVPlayer;
