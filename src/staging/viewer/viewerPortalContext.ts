/**
 * APEX DIGITAL TV — PHASE 3.3.24
 * Shared Staging Viewer Portal Context & Core Controllers
 *
 * Centralizes isolated staging subsystems for both:
 * - Main Express Server (Port 3000) viewer & operator portal
 * - Isolated Staging HTTP Server (Port 8089)
 *
 * Strictly protects Production Channel 101 from exposure or mutation.
 */

import path from 'node:path';
import fs from 'node:fs';
import { STAGING_CONFIG } from '../config.js';
import { ChannelIsolationManager, ProtectedChannelMutationError } from '../channels/channelIsolationManager.js';
import { StagingChannelRegistry } from '../channels/stagingChannelRegistry.js';
import { StagingChannel } from '../channels/channelTypes.js';
import { ChannelNetworkOpsManager } from '../channels/channelNetworkOpsManager.js';
import { MultiChannelEventLogger } from '../channels/multiChannelEventLogger.js';
import { StagingMediaLibrary } from '../epg/stagingMediaLibrary.js';
import { StagingEpgStorage, SUPPORTED_TIMEZONES } from '../epg/stagingEpgStorage.js';
import { FlashNewsManager } from '../news/flashNewsManager.js';
import { AdvertisingManager } from '../ads/advertisingManager.js';
import { ViewerAccessManager, ChannelVisibility, ViewingLinkType, ProtectedProductionAccessError } from './viewerAccessManager.js';
import { ViewerAnalyticsManager, ViewerAnalyticsEventType } from './viewerAnalyticsManager.js';
import { StagingHlsService } from './stagingHlsService.js';

export interface ViewerChannelSummary {
  slug: string;
  channelNumber: number;
  name: string;
  callSign: string;
  description: string;
  category: string;
  status: string;
  isLive: boolean;
  visibility: ChannelVisibility;
  requiresToken: boolean;
  targetResolution: string;
  timezone: string;
  playbackUrl: string;
  guideUrl: string;
  currentProgramme: {
    id: string;
    title: string;
    shortDescription: string;
    category: string;
    scheduledStartTime: number;
    scheduledEndTime: number;
    hostOrPresenter?: string;
    isLive?: boolean;
  } | null;
  nextProgramme: {
    id: string;
    title: string;
    shortDescription: string;
    category: string;
    scheduledStartTime: number;
    scheduledEndTime: number;
  } | null;
  progressPercent: number;
  hasScheduleData: boolean;
  graphicsMode: 'PLAYER_OVERLAY' | 'STREAM_COMPOSITED';
  graphicsDisclosure: string;
  hasBreakingNews: boolean;
}

export class ViewerPortalContext {
  public readonly rootDir: string;
  public readonly isolationManager: ChannelIsolationManager;
  public readonly channelRegistry: StagingChannelRegistry;
  public readonly mediaLibrary: StagingMediaLibrary;
  public readonly multiChannelLogger: MultiChannelEventLogger;
  public readonly networkOpsManager: ChannelNetworkOpsManager;
  public readonly flashNewsManager: FlashNewsManager;
  public readonly advertisingManager: AdvertisingManager;
  public readonly accessManager: ViewerAccessManager;
  public readonly analyticsManager: ViewerAnalyticsManager;
  public readonly hlsService: StagingHlsService;
  private epgCache: Map<string, StagingEpgStorage> = new Map();

  constructor(rootDir: string = '/tmp/apex_staging_pilot') {
    this.rootDir = rootDir;
    const channelsDir = path.join(rootDir, 'channels');
    this.isolationManager = new ChannelIsolationManager(channelsDir);
    this.channelRegistry = new StagingChannelRegistry(channelsDir, this.isolationManager);
    this.mediaLibrary = new StagingMediaLibrary();
    this.multiChannelLogger = new MultiChannelEventLogger(channelsDir);
    this.networkOpsManager = new ChannelNetworkOpsManager(this.channelRegistry, this.multiChannelLogger, 2);
    this.flashNewsManager = new FlashNewsManager(path.join(rootDir, 'news'));
    this.advertisingManager = new AdvertisingManager(path.join(rootDir, 'ads'));
    this.accessManager = new ViewerAccessManager(rootDir);
    this.analyticsManager = new ViewerAnalyticsManager(rootDir);
    this.hlsService = new StagingHlsService(this.isolationManager);
  }

  public getEpgStorageForChannel(channelId: string): StagingEpgStorage {
    if (this.accessManager.isProtectedChannel(channelId)) {
      throw new ProtectedProductionAccessError();
    }
    let storage = this.epgCache.get(channelId);
    if (!storage) {
      if (channelId === 'channel-999') {
        storage = new StagingEpgStorage(this.rootDir, this.mediaLibrary, 'channel-999');
      } else {
        const dirs = this.isolationManager.getChannelDirs(channelId);
        storage = new StagingEpgStorage(dirs.rootDir, this.mediaLibrary, channelId);
      }
      this.epgCache.set(channelId, storage);
    }
    return storage;
  }

  public listAuthorizedViewerChannels(options?: {
    token?: string | null;
    category?: string;
    search?: string;
  }): ViewerChannelSummary[] {
    const allStaging = this.channelRegistry.listChannels({
      category: options?.category,
      search: options?.search,
      includeDeactivated: false,
    });

    const summaries: ViewerChannelSummary[] = [];

    for (const ch of allStaging) {
      // Never expose Channel 101 production in the staging viewer portal
      if (ch.isProtectedProduction || this.accessManager.isProtectedChannel(ch.id)) {
        continue;
      }

      const visibility = this.accessManager.getChannelVisibility(ch.id);
      const tokenCheck =
        visibility === 'RESTRICTED'
          ? this.accessManager.authorizeChannelAccess(ch.id, ch.status, options?.token)
          : { authorized: true, statusCode: 200 as const, visibility };

      summaries.push(this.toViewerChannelSummary(ch, visibility, tokenCheck.authorized, options?.token));
    }

    return summaries;
  }

  public getViewerChannelDetail(
    channelSlug: string,
    token?: string | null
  ):
    | {
        ok: true;
        channel: ViewerChannelSummary;
        adjacent: { prevSlug: string | null; nextSlug: string | null };
      }
    | {
        ok: false;
        statusCode: 401 | 403 | 404;
        error: string;
        visibility: ChannelVisibility;
        channelMeta?: { slug: string; name: string; channelNumber: number; callSign: string };
      } {
    if (this.accessManager.isProtectedChannel(channelSlug)) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Channel 101 is protected production and is not served on the staging viewer portal.',
        visibility: 'RESTRICTED',
      };
    }

    let cleanId = '';
    try {
      cleanId = this.isolationManager.sanitizeChannelId(channelSlug, true);
    } catch {
      return {
        ok: false,
        statusCode: 404,
        error: 'Channel not found.',
        visibility: 'PUBLIC',
      };
    }

    const ch = this.channelRegistry.getChannel(cleanId);
    if (!ch || ch.status === 'DEACTIVATED') {
      return {
        ok: false,
        statusCode: 404,
        error: 'Channel not found or unavailable.',
        visibility: 'PUBLIC',
      };
    }

    const access = this.accessManager.authorizeChannelAccess(ch.id, ch.status, token);
    if (!access.authorized) {
      return {
        ok: false,
        statusCode: access.statusCode === 404 ? 404 : access.statusCode === 401 ? 401 : 403,
        error: access.reason || 'Access denied.',
        visibility: access.visibility,
        channelMeta: {
          slug: ch.id,
          name: ch.name,
          channelNumber: ch.channelNumber,
          callSign: ch.callSign,
        },
      };
    }

    const summary = this.toViewerChannelSummary(ch, access.visibility, true, token);
    const list = this.listAuthorizedViewerChannels({ token }).filter(
      (c) => c.visibility === 'PUBLIC' || c.slug === ch.id || Boolean(token)
    );
    const idx = list.findIndex((c) => c.slug === ch.id);
    const prevSlug = idx > 0 ? list[idx - 1].slug : list.length > 1 ? list[list.length - 1].slug : null;
    const nextSlug =
      idx >= 0 && idx < list.length - 1 ? list[idx + 1].slug : list.length > 1 ? list[0].slug : null;

    return {
      ok: true,
      channel: summary,
      adjacent: { prevSlug, nextSlug },
    };
  }

  private toViewerChannelSummary(
    ch: StagingChannel,
    visibility: ChannelVisibility,
    isAuthorizedForStream: boolean,
    token?: string | null
  ): ViewerChannelSummary {
    const epg = this.getEpgStorageForChannel(ch.id);
    const nowNext = epg.getNowAndNext();
    const newsState = this.flashNewsManager.getActiveGraphicsState(ch.id);

    const tokenParam = token && String(token).trim() ? `?token=${encodeURIComponent(String(token).trim())}` : '';
    const playbackUrl = isAuthorizedForStream
      ? `/iptv/channel/${encodeURIComponent(ch.id)}.m3u8${tokenParam}`
      : '';

    const graphicsMode = newsState.outputMode || 'PLAYER_OVERLAY';
    const graphicsDisclosure =
      graphicsMode === 'STREAM_COMPOSITED'
        ? 'Mode B · Stream-Composited in HLS Video'
        : 'Mode A · Player-Side Overlay Graphics';

    return {
      slug: ch.id,
      channelNumber: ch.channelNumber,
      name: ch.name,
      callSign: ch.callSign,
      description: ch.description,
      category: ch.category,
      status: ch.status,
      isLive: ch.status === 'ONLINE',
      visibility,
      requiresToken: visibility === 'RESTRICTED',
      targetResolution: ch.targetResolution,
      timezone: ch.timezone || epg.getTimezone() || 'UTC',
      playbackUrl,
      guideUrl: `/guide/${encodeURIComponent(ch.id)}${tokenParam}`,
      currentProgramme: nowNext.currentProgramme
        ? {
            id: nowNext.currentProgramme.id,
            title: nowNext.currentProgramme.title,
            shortDescription: nowNext.currentProgramme.shortDescription,
            category: nowNext.currentProgramme.category,
            scheduledStartTime: nowNext.currentProgramme.scheduledStartTime,
            scheduledEndTime: nowNext.currentProgramme.scheduledEndTime,
            hostOrPresenter: nowNext.currentProgramme.hostOrPresenter,
            isLive: nowNext.currentProgramme.isLive,
          }
        : null,
      nextProgramme: nowNext.nextProgramme
        ? {
            id: nowNext.nextProgramme.id,
            title: nowNext.nextProgramme.title,
            shortDescription: nowNext.nextProgramme.shortDescription,
            category: nowNext.nextProgramme.category,
            scheduledStartTime: nowNext.nextProgramme.scheduledStartTime,
            scheduledEndTime: nowNext.nextProgramme.scheduledEndTime,
          }
        : null,
      progressPercent: nowNext.progressPercent,
      hasScheduleData: nowNext.hasScheduleData,
      graphicsMode,
      graphicsDisclosure,
      hasBreakingNews: Boolean(newsState.activeBanner && newsState.activeBanner.priority === 'BREAKING'),
    };
  }

  /**
   * Generates clean RFC-compliant EXTM3U playlist scoped to authorized staging channels only.
   * Never includes Channel 101, deactivated channels, unauthorized restricted channels,
   * Drive OAuth credentials, stream keys, or internal disk paths.
   */
  public buildAuthorizedM3uPlaylist(baseUrl: string, token?: string | null): {
    content: string;
    includedCount: number;
    rejectedToken: boolean;
  } {
    let rejectedToken = false;
    if (token && String(token).trim()) {
      const check = this.accessManager.validateToken(token);
      if (!check.valid) {
        rejectedToken = true;
      }
    }

    const channels = this.channelRegistry.listChannels({ includeDeactivated: false });
    const lines: string[] = [
      '#EXTM3U',
      '#PLAYLIST:Apex Digital TV Staging Network',
      '',
    ];
    let includedCount = 0;

    for (const ch of channels) {
      if (ch.isProtectedProduction || this.accessManager.isProtectedChannel(ch.id)) {
        continue;
      }
      if (ch.status !== 'ONLINE' && ch.status !== 'EMERGENCY_SLATE') {
        continue;
      }

      const access = this.accessManager.authorizeChannelAccess(ch.id, ch.status, token);
      if (!access.authorized) {
        continue;
      }

      const tokenSuffix =
        token && String(token).trim() ? `?token=${encodeURIComponent(String(token).trim())}` : '';
      const streamUrl = `${baseUrl.replace(/\/+$/, '')}/iptv/channel/${encodeURIComponent(ch.id)}.m3u8${tokenSuffix}`;
      lines.push(
        `#EXTINF:-1 tvg-id="${ch.id}" tvg-chno="${ch.channelNumber}" tvg-name="${ch.callSign}" group-title="${ch.category}",CH ${ch.channelNumber} · ${ch.name}`
      );
      lines.push(streamUrl);
      lines.push('');
      includedCount += 1;
    }

    return {
      content: lines.join('\n'),
      includedCount,
      rejectedToken,
    };
  }

  public getChannelOverlayAndAdState(channelSlug: string, token?: string | null) {
    const detail = this.getViewerChannelDetail(channelSlug, token);
    if (!detail.ok) {
      return detail;
    }

    const newsState = this.flashNewsManager.getActiveGraphicsState(channelSlug);
    const adsState = this.advertisingManager.getEligibleAdsForViewer(
      channelSlug,
      detail.channel.currentProgramme?.id
    );

    const outputMode = newsState.outputMode || 'PLAYER_OVERLAY';
    return {
      ok: true as const,
      channelSlug,
      graphicsMode: outputMode,
      graphicsDisclosure:
        outputMode === 'STREAM_COMPOSITED'
          ? 'Mode B: Composited in HLS output stream'
          : 'Mode A: Delivered as synchronized player-side graphics overlay',
      news: {
        activeBanner: newsState.activeBanner,
        activeTickerItems: newsState.activeTickerItems,
        isTickerPaused: newsState.isTickerPaused,
        lastUpdated: newsState.lastUpdated,
      },
      ads: {
        activeLinearAd: adsState.activeLinearAd
          ? this.sanitizeAdForViewer(adsState.activeLinearAd)
          : null,
        activeNonLinearAd: adsState.activeNonLinearAd
          ? this.sanitizeAdForViewer(adsState.activeNonLinearAd)
          : null,
        scheduledCount: adsState.eligibleScheduledAds.length,
        eligibleAds: adsState.eligibleScheduledAds.slice(0, 5).map((a) => this.sanitizeAdForViewer(a)),
      },
    };
  }

  private sanitizeAdForViewer(ad: any) {
    return {
      id: ad.id,
      name: ad.name,
      campaignName: ad.campaignName,
      advertiser: ad.advertiser,
      description: ad.description,
      mediaUrl: ad.mediaUrl,
      adType: ad.adType,
      durationSec: ad.durationSec,
      callToActionText: ad.callToActionText,
      callToActionUrl: ad.callToActionUrl,
      promoCode: ad.promoCode,
      targetChannelId: ad.targetChannelId,
      targetProgrammeId: ad.targetProgrammeId,
    };
  }

  public recordViewerAnalytics(input: {
    sessionId: string;
    channelId: string;
    type: ViewerAnalyticsEventType;
    watchDeltaSec?: number;
    errorCode?: string;
  }) {
    if (this.accessManager.isProtectedChannel(input.channelId)) {
      throw new ProtectedProductionAccessError();
    }
    return this.analyticsManager.recordEvent(input);
  }

  public generateOperatorViewingLink(options: {
    linkType: ViewingLinkType;
    channelId?: string;
    baseUrl?: string;
    requiresToken?: boolean;
    ttlMinutes?: number | null;
    label?: string;
  }) {
    return this.accessManager.generateViewingLink(options);
  }

  public getViewerEpgForChannel(channelSlug: string, tzOverride?: string, dateStr?: string) {
    const cleanId = this.isolationManager.sanitizeChannelId(channelSlug, true);
    const ch = this.channelRegistry.getChannel(cleanId);
    if (!ch || ch.status === 'DEACTIVATED') {
      return null;
    }
    const epg = this.getEpgStorageForChannel(cleanId);
    const targetTz =
      tzOverride && SUPPORTED_TIMEZONES.includes(tzOverride)
        ? tzOverride
        : ch.timezone || epg.getTimezone() || 'UTC';
    const targetDate = dateStr || new Date().toISOString().split('T')[0];
    const nowNext = epg.getNowAndNext();
    const daily = epg.getDailyGuide(targetDate, targetTz);
    const grid = epg.getTimelineGrid(Math.floor(Date.now() / 3600000) * 3600000, 6, targetTz);

    return {
      channel: {
        slug: ch.id,
        channelNumber: ch.channelNumber,
        name: ch.name,
        callSign: ch.callSign,
        category: ch.category,
        status: ch.status,
      },
      timezone: targetTz,
      supportedTimezones: SUPPORTED_TIMEZONES,
      date: targetDate,
      hasScheduleData: nowNext.hasScheduleData && daily.length > 0,
      nowNext,
      dailyProgrammes: daily,
      timelineGrid: grid,
    };
  }
}

// Shared singleton instance so port 3000 & port 8089 share unified state when running in the same process
let sharedPortalContext: ViewerPortalContext | null = null;

export function getSharedViewerPortalContext(rootDir: string = STAGING_CONFIG.mediaDir.replace(/\/hls\/live$/, '')): ViewerPortalContext {
  if (!sharedPortalContext) {
    sharedPortalContext = new ViewerPortalContext(rootDir);
  }
  return sharedPortalContext;
}
