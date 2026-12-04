/**
 * PublicTVViewer - Standalone Public 4-Channel Digital Television Experience
 *
 * Completely separate from the Broadcast Admin / Studio Interface:
 * - Zero admin controls, studio buttons, or engineering diagnostics
 * - Real 4-Channel TV viewing via shareable link (/?view=public_tv, /watch, /tv)
 * - Supports Single TV Set mode (with OSD banner + Remote Control + 4-Channel Dock),
 *   4-Channel Live TV Mosaic Wall (?layout=quad), and Now/Next TV Guide
 * - Syncs channel assignments, TV Channel Logo ("Bug"), On-Air Ads/Graphics,
 *   and Flash News Ticker live from Master Control via SSE
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { useBroadcast } from '../context/BroadcastContext';
import { EPGSchedule } from '../types/broadcast';
import { FREE_DIGITAL_CHANNELS, getChannelRegion } from '../data/freeChannelsCatalog';
import { TVPlayer } from './TVPlayer';
import { ChannelOnAirOverlays } from './ChannelOnAirOverlays';
import { ChannelStatusBadge } from './ChannelStatusBadge';
import { doesAdTargetChannel, doesCampaignTargetChannel } from '../utils/adCampaignScheduler';
import { extractYouTubeVideoId } from '../utils/youtube';
import { buildHlsProxyUrl, buildMediaProxyUrl, resolvePlayableHlsUrl, isHlsStreamUrl, unwrapHlsProxyUrl } from '../utils/streamUrl';
import { ResilientChannelLogo } from './ChannelBrandIcon';
import {
  attachSmoothAbrStallGuard,
  createAdaptiveHlsConfig,
  createMediaErrorRecoveryHandler,
  detectNetworkSpeedTier,
  resetVideoElementForHls,
  resolveAutoLevelCapByHeight,
} from '../utils/hlsConfig';
import { buildYouTubeEmbedUrl } from '../services/streamAuditService';
import type { LegalPageSlug } from './LegalAndInfoPages';
import { BookKaaroEcosystemSection } from './BookKaaroEcosystemSection';
import { PWAInstallButton, OfflineIndicator } from './PWAInstallPrompt';
import { OWN_CHANNEL_IDS } from '../data/mockBroadcastData';
import {
  getActiveFullscreenElement,
  requestElementFullscreen,
  exitDocumentFullscreen,
  lockLandscapeOrientation,
  unlockOrientation,
  addFullscreenChangeListener,
} from '../utils/fullscreen';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Heart,
  Info,
  LayoutGrid,
  ListVideo,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Tv,
  Volume2,
  VolumeX,
  X,
  ArrowUpDown,
  History,
  Lock,
  Unlock,
  KeyRound,
  ShieldAlert,
  UserCheck,
  HelpCircle,
} from 'lucide-react';
import { ViewerQuickHelpModal } from './AppUserGuidePanel';
import {
  loadRecentChannelHistory,
  pushRecentChannelHistory,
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

const TileAdBreakMedia: React.FC<{
  rawUrl: string;
  poster?: string;
  title: string;
  muted: boolean;
}> = ({ rawUrl, poster, title, muted }) => {
  const adVideoRef = useRef<HTMLVideoElement | null>(null);
  const resolvedUrl = useMemo(() => {
    const t = (rawUrl || '').trim();
    if (
      !t ||
      t === '/master_broadcast_feed.mp4' ||
      t.endsWith('/master_broadcast_feed.mp4') ||
      t.startsWith('https://commondatastorage.googleapis.com/gtv-videos-bucket/sample')
    ) {
      return '/ads/ad_google_cloud.mp4';
    }
    return resolvePlayableHlsUrl(t, true);
  }, [rawUrl]);

  const isImg = isImageCreativeUrl(resolvedUrl);

  useEffect(() => {
    if (isImg) return;
    const vid = adVideoRef.current;
    if (!vid) return;
    let hls: Hls | null = null;
    if (isHlsStreamUrl(resolvedUrl) && Hls.isSupported()) {
      hls = new Hls(
        createAdaptiveHlsConfig({
          mode: 'preview',
          lowBandwidthMode: detectNetworkSpeedTier() === 'slow',
        })
      );
      attachSmoothAbrStallGuard(hls, vid);
      hls.loadSource(resolvedUrl);
      hls.attachMedia(vid);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        vid.play().catch(() => {
          vid.muted = true;
          vid.play().catch(() => {});
        });
      });
    } else {
      vid.src = resolvedUrl;
      vid.load();
      vid.play().catch(() => {
        vid.muted = true;
        vid.play().catch(() => {});
      });
    }
    return () => {
      if (hls) {
        try {
          hls.destroy();
        } catch {}
      }
    };
  }, [resolvedUrl, isImg]);

  useEffect(() => {
    if (adVideoRef.current) {
      adVideoRef.current.muted = muted;
    }
  }, [muted]);

  if (isImg) {
    return (
      <img
        src={resolvedUrl}
        alt={title || 'Sponsor Advertisement'}
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-contain bg-black"
      />
    );
  }

  return (
    <video
      ref={adVideoRef}
      poster={poster || '/ads/ad_google_cloud.png'}
      className="absolute inset-0 w-full h-full object-contain bg-black"
      autoPlay
      loop
      muted={muted}
      playsInline
      onError={(e) => {
        const vid = e.currentTarget;
        if (vid.dataset.fallbackApplied !== '1') {
          vid.dataset.fallbackApplied = '1';
          vid.src = '/ads/ad_google_cloud.mp4';
          vid.load();
          vid.play().catch(() => {
            vid.muted = true;
            vid.play().catch(() => {});
          });
        }
      }}
    />
  );
};

interface QuadChannelTileProps {
  channel: EPGSchedule;
  streamUrl: string;
  liveTitle: string;
  isAudioActive: boolean;
  isTunedChannel: boolean;
  maxQualityHeight: number;
  onSelectAudio: () => void;
  onWatchFullscreen: () => void;
  onRequestUnlock: () => void;
}

const QuadChannelTile: React.FC<QuadChannelTileProps> = ({
  channel,
  streamUrl,
  liveTitle,
  isAudioActive,
  isTunedChannel,
  maxQualityHeight,
  onSelectAudio,
  onWatchFullscreen,
  onRequestUnlock,
}) => {
  const {
    channelLogo,
    onAirGraphic,
    adEngineCountdownSeconds,
    playout,
    adCampaigns,
    operatorConfig,
    reportChannelHealth,
    getChannelPlayoutHealth,
    checkChannelEntitlement,
    subscriberSession,
  } = useBroadcast();
  const entitlement = checkChannelEntitlement(channel.channelId, channel.category);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const reportChannelHealthRef = useRef(reportChannelHealth);
  reportChannelHealthRef.current = reportChannelHealth;
  const [tileRecoverTick, setTileRecoverTick] = useState(0);
  const [isFallbackLoopActive, setIsFallbackLoopActive] = useState(false);
  const ytId = useMemo(() => extractYouTubeVideoId(streamUrl), [streamUrl]);
  const isBreakForThisTile = useMemo(() => {
    if (!playout?.activeAdBreak) return false;
    if (operatorConfig?.enableAdsOnAllChannels) return true;
    if (doesAdTargetChannel(playout.activeAdBreak.targetChannelIds, channel.channelId)) {
      return true;
    }
    const activeTitle = playout.activeAdBreak.title;
    return adCampaigns.some(
      (c) => c.enabled && c.adTitle === activeTitle && doesCampaignTargetChannel(c, channel.channelId)
    );
  }, [playout?.activeAdBreak, operatorConfig?.enableAdsOnAllChannels, adCampaigns, channel.channelId]);

  const tileOnAirGraphic = useMemo(() => {
    if (!onAirGraphic || !onAirGraphic.isActive) return null;
    if (operatorConfig?.enableAdsOnAllChannels) return onAirGraphic;
    return doesAdTargetChannel(onAirGraphic.targetChannelIds, channel.channelId) ? onAirGraphic : null;
  }, [onAirGraphic, operatorConfig?.enableAdsOnAllChannels, channel.channelId]);

  useEffect(() => {
    if (ytId) {
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {}
        hlsRef.current = null;
      }
      reportChannelHealthRef.current(channel.channelId, {
        status: 'ON AIR',
        rawHealth: 'optimal',
        reason: `YouTube Live feed · ${channel.channelName}`,
      });
      return () => {
        reportChannelHealthRef.current(channel.channelId, {
          status: 'IDLE',
          rawHealth: 'idle',
          reason: 'Standby',
        });
      };
    }

    const video = videoRef.current;
    if (!video) return;

    video.dataset.tileFallback = '';
    video.dataset.mediaModeFallback = '';
    setIsFallbackLoopActive(false);

    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {}
      hlsRef.current = null;
    }

    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const isHls = isHlsStreamUrl(streamUrl);
    if (isHls && Hls.isSupported()) {
      resetVideoElementForHls(video);
      const isSlowConn = detectNetworkSpeedTier() === 'slow';
      const subCap = subscriberSession?.maxHeight || 0;
      const baseCap =
        maxQualityHeight > 0 && subCap > 0
          ? Math.min(maxQualityHeight, subCap)
          : maxQualityHeight || (subCap > 0 && subCap < 2160 ? subCap : 0);
      const effectiveHeightCap =
        baseCap > 0
          ? isSlowConn
            ? Math.min(baseCap, 360)
            : baseCap
          : isSlowConn
          ? 360
          : 0;
      const hls = new Hls(
        createAdaptiveHlsConfig({
          mode: 'mosaic',
          maxHeightCap: effectiveHeightCap,
          lowBandwidthMode: (maxQualityHeight > 0 && maxQualityHeight <= 480) || isSlowConn,
        })
      );
      hlsRef.current = hls;
      attachSmoothAbrStallGuard(hls, video);
      const engageTileFallback = (reason: string) => {
        hlsRef.current = null;
        reportChannelHealthRef.current(channel.channelId, {
          status: 'ERROR',
          rawHealth: 'error',
          reason,
        });
        if (video.dataset.tileFallback !== '1') {
          video.dataset.tileFallback = '1';
          setIsFallbackLoopActive(true);
          video.src = '/master_broadcast_feed.mp4';
          video.load();
          video.play().catch(() => {});
        }
      };
      const handleTileMediaRecovery = createMediaErrorRecoveryHandler(() => {
        engageTileFallback(`HLS MSE reset recovery exhausted · ${channel.channelName}`);
      });
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (effectiveHeightCap > 0 && hls.levels?.length) {
          hls.autoLevelCapping = resolveAutoLevelCapByHeight(hls.levels, effectiveHeightCap);
        }
        video.play().catch(() => {
          video.muted = true;
          video.play().catch(() => {});
        });
        reportChannelHealthRef.current(channel.channelId, {
          status: 'ON AIR',
          rawHealth: 'optimal',
          reason: `HLS active · ${channel.channelName}`,
        });
      });
      let fatalNetworkRetries = 0;
      let manifestRetries = 0;
      let retriedViaProxy = false;
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          !retriedViaProxy &&
          streamUrl.startsWith('http') &&
          !streamUrl.startsWith('/api/proxy/hls')
        ) {
          retriedViaProxy = true;
          try {
            hls.stopLoad();
            hls.loadSource(buildHlsProxyUrl(streamUrl));
            hls.startLoad();
            return;
          } catch {}
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          const isManifestErr =
            data.details === 'manifestLoadError' || data.details === 'manifestLoadTimeOut';
          if (isManifestErr && manifestRetries < 2) {
            manifestRetries += 1;
            const delayMs = 900 * manifestRetries;
            if (retryTimer) clearTimeout(retryTimer);
            retryTimer = setTimeout(() => {
              try {
                if (hlsRef.current === hls) hls.startLoad();
              } catch {}
            }, delayMs);
            return;
          }
          if (!isManifestErr && data.details !== 'manifestParsingError' && fatalNetworkRetries < 3) {
            fatalNetworkRetries += 1;
            if (hls.levels?.length) {
              hls.nextLoadLevel = 0;
              hls.nextLevel = 0;
            }
            const delayMs = 800 * fatalNetworkRetries;
            if (retryTimer) clearTimeout(retryTimer);
            retryTimer = setTimeout(() => {
              try {
                if (hlsRef.current === hls) hls.startLoad();
              } catch {}
            }, delayMs);
            return;
          }
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          handleTileMediaRecovery(hls, video, data.details);
          return;
        }
        if (
          data.details === 'manifestParsingError' &&
          streamUrl.startsWith('/api/proxy/hls') &&
          !streamUrl.includes('mode=media') &&
          video.dataset.mediaModeFallback !== '1'
        ) {
          video.dataset.mediaModeFallback = '1';
          try { hls.destroy(); } catch {}
          hlsRef.current = null;
          video.src = buildMediaProxyUrl(unwrapHlsProxyUrl(streamUrl));
          video.load();
          video.play().catch(() => {});
          return;
        }
        try { hls.destroy(); } catch {}
        engageTileFallback(data.details || 'HLS stream error');
      });
    } else {
      video.src = streamUrl;
      video.load();
      video.play().catch(() => {
        video.muted = true;
        video.play().catch(() => {});
      });
    }

    return () => {
      if (retryTimer) clearTimeout(retryTimer);
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {}
        hlsRef.current = null;
      }
      reportChannelHealthRef.current(channel.channelId, {
        status: 'IDLE',
        rawHealth: 'idle',
        reason: 'Standby',
      });
    };
  }, [streamUrl, ytId, channel.channelId, channel.channelName, tileRecoverTick]);

  // Automatically restore primary stream when internet reconnects or after brief fallback hold
  useEffect(() => {
    if (ytId || !isFallbackLoopActive) return;
    const triggerRestore = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      setTileRecoverTick((n) => n + 1);
    };
    window.addEventListener('online', triggerRestore);
    const timer = setInterval(triggerRestore, 18000);
    return () => {
      window.removeEventListener('online', triggerRestore);
      clearInterval(timer);
    };
  }, [ytId, isFallbackLoopActive]);

  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls || !hls.levels || hls.levels.length === 0) return;
    const isSlowConn = detectNetworkSpeedTier() === 'slow';
    const effectiveHeight =
      maxQualityHeight > 0
        ? isSlowConn
          ? Math.min(maxQualityHeight, 360)
          : maxQualityHeight
        : isSlowConn
        ? 360
        : 0;
    if (effectiveHeight <= 0) {
      hls.currentLevel = -1;
      hls.autoLevelCapping = -1;
      return;
    }
    const capIdx = resolveAutoLevelCapByHeight(hls.levels, effectiveHeight);
    hls.autoLevelCapping = capIdx;
    hls.currentLevel = -1;
    if (hls.nextLevel > capIdx && capIdx >= 0) {
      hls.nextLevel = capIdx;
    }
  }, [maxQualityHeight]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = !isAudioActive;
    }
  }, [isAudioActive]);

  const isLBarActive = Boolean(tileOnAirGraphic?.isActive && tileOnAirGraphic.mode === 'l_bar');

  return (
    <div
      className={`group relative w-full aspect-video min-h-[200px] sm:min-h-[220px] bg-black rounded-xl overflow-hidden border transition-all duration-200 ${
        isAudioActive || isTunedChannel
          ? 'border-red-500 ring-1 ring-red-500/50 shadow-2xl shadow-red-950/30'
          : 'border-slate-800 hover:border-slate-600'
      }`}
      onDoubleClick={onWatchFullscreen}
    >
      <div
        className={`absolute inset-0 w-full h-full transition-all duration-700 ease-out ${
          isLBarActive
            ? 'origin-top-right scale-[0.80] translate-x-[9%] -translate-y-[8%] rounded-lg overflow-hidden ring-2 ring-blue-500/50'
            : 'scale-100 translate-x-0 translate-y-0'
        }`}
      >
        {ytId ? (
          <iframe
            key={`public-quad-yt-${channel.channelId}-${ytId}-${isAudioActive ? 'sound' : 'mute'}`}
            src={buildYouTubeEmbedUrl(ytId, {
              autoplay: true,
              mute: !isAudioActive,
              controls: false,
              playsinline: true,
              useNoCookie: false,
            })}
            referrerPolicy="strict-origin-when-cross-origin"
            className="w-full h-full border-0 pointer-events-none"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
            title={`CH ${channel.channelNumber} ${channel.channelName}`}
          />
        ) : (
          <video
            ref={videoRef}
            className="w-full h-full object-cover"
            autoPlay
            loop
            muted={!isAudioActive}
            playsInline
            onPlaying={() =>
              reportChannelHealth(channel.channelId, {
                status: 'ON AIR',
                rawHealth: 'optimal',
                reason: `Live tile active · ${channel.channelName}`,
              })
            }
            onError={() => {
              const v = videoRef.current;
              if (v && v.dataset.tileFallback !== '1') {
                v.dataset.tileFallback = '1';
                v.src = '/master_broadcast_feed.mp4';
                v.load();
                v.play().catch(() => {});
                return;
              }
              reportChannelHealth(channel.channelId, {
                status: 'ERROR',
                rawHealth: 'error',
                reason: `Stream playback error on ${channel.channelName}`,
              });
            }}
          />
        )}
      </div>

      {/* Active Commercial Break on Tile (scoped to tuned or targeted channel) */}
      {isBreakForThisTile && playout?.activeAdBreak && (
        <div className="absolute inset-0 z-30 bg-black flex flex-col justify-between">
          <TileAdBreakMedia
            key={`quad-ad-${channel.channelId}-${playout.activeAdBreak.id}`}
            rawUrl={playout.activeAdBreak.adCreativeUrl || ''}
            poster={playout.activeAdBreak.thumbnailUrl}
            title={playout.activeAdBreak.title}
            muted={!isAudioActive}
          />
          <div className="relative z-10 flex items-center justify-end gap-1.5 p-2 bg-gradient-to-b from-black/85 to-transparent">
            <span className="px-2 py-0.5 rounded bg-black/75 border border-white/15 text-amber-300 font-mono text-[10px] font-bold tabular-nums">
              Ad · 0:{playout.adTimeRemainingSeconds < 10 ? '0' : ''}
              {playout.adTimeRemainingSeconds}
            </span>
          </div>
          <div className="relative z-10 px-2.5 pb-12 pt-4 bg-gradient-to-t from-black/90 to-transparent">
            <div className="text-[11px] font-semibold text-white truncate">
              {playout.activeAdBreak.advertiser ? `${playout.activeAdBreak.advertiser} — ` : ''}
              {playout.activeAdBreak.title}
            </div>
          </div>
        </div>
      )}

      {/* CAS Paywall / Blackout Lock Scrim */}
      {!entitlement.allowed && (
        <div className="absolute inset-0 z-30 bg-slate-950/90 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center gap-2">
          <div className="w-9 h-9 rounded-full bg-amber-950/80 border border-amber-600/50 flex items-center justify-center">
            {entitlement.reason === 'BLACKOUT' ? (
              <ShieldAlert className="w-4 h-4 text-red-400" />
            ) : (
              <Lock className="w-4 h-4 text-amber-400" />
            )}
          </div>
          <div className="text-xs font-bold text-white">
            {entitlement.reason === 'BLACKOUT'
              ? 'Regional Blackout Active'
              : entitlement.requiredBouquet
              ? `Requires ${entitlement.requiredBouquet.name}`
              : 'Subscriber Pack Required'}
          </div>
          {entitlement.reason !== 'BLACKOUT' && (
            <button
              type="button"
              onClick={onRequestUnlock}
              className="px-3 py-1 rounded-md bg-cyan-600 hover:bg-cyan-500 text-[11px] font-bold text-white transition-colors"
            >
              Unlock from ₹{entitlement.requiredBouquet?.monthlyPriceInr ?? 49}/mo
            </button>
          )}
        </div>
      )}

      {/* Live On-Air Ads/Graphics inside each TV screen (top-left logo handled uniformly below) */}
      <ChannelOnAirOverlays
        channelLogo={{ ...channelLogo, enabled: false, showClock: false }}
        channelNumber={channel.channelNumber}
        callSign={channel.callSign}
        onAirGraphic={tileOnAirGraphic}
        adEngineCountdownSeconds={adEngineCountdownSeconds}
        isMiniPreview
      />

      {/* Top-Left Simple Channel Logo Bug */}
      {(() => {
        const tileHealth = getChannelPlayoutHealth(channel.channelId);
        return (
          <div className="absolute top-2 left-2 z-40 flex items-center gap-1.5 pointer-events-none">
            <ResilientChannelLogo
              logoUrl={channel.logoUrl}
              alt={channel.channelName}
              shortCode={channel.callSign}
              className="h-5 sm:h-6 w-auto max-w-[54px] sm:max-w-[74px] rounded object-contain bg-black/70 border border-white/20 shadow shrink-0"
              fallbackSize="sm"
              lazy={false}
            />
            <div className="flex items-center gap-1 bg-black/75 backdrop-blur-sm border border-white/15 rounded px-1.5 py-0.5 text-[10px] shadow">
              <span className="font-mono font-bold text-red-400 tabular-nums">{channel.channelNumber}</span>
              <ChannelStatusBadge
                status={tileHealth.status}
                rawHealth={tileHealth.rawHealth}
                reason={tileHealth.reason}
                compact
                dotOnly
              />
            </div>
          </div>
        );
      })()}

      {operatorConfig?.viewerWatermarkText?.trim() && (
        <div className="absolute top-2 right-2 z-30 pointer-events-none px-1.5 py-0.5 rounded bg-black/55 border border-white/10 text-[9px] font-mono font-bold tracking-wider uppercase text-white/75">
          {operatorConfig.viewerWatermarkText}
        </div>
      )}

      {/* Bottom Scrim & Program Title + Sound / Watch Full Actions */}
      <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-2.5 py-2 sm:px-3.5 sm:py-3 flex items-end justify-between gap-2 sm:gap-3">
        <div className="min-w-0">
          <div className="text-[10px] sm:text-[11px] font-mono text-slate-300 truncate">
            {channel.channelName}
          </div>
          <div className="text-xs sm:text-sm font-bold text-white truncate leading-snug">
            {liveTitle}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={onSelectAudio}
            className={`px-2 sm:px-2.5 py-1.5 min-h-[34px] rounded-lg text-[11px] sm:text-xs font-semibold flex items-center gap-1 border transition-colors whitespace-nowrap ${
              isAudioActive
                ? 'bg-red-600 border-red-500 text-white'
                : 'bg-slate-950/90 border-slate-700 text-slate-200 hover:bg-slate-800'
            }`}
            title={isAudioActive ? 'Mute this channel' : 'Listen to this channel'}
          >
            {isAudioActive ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{isAudioActive ? 'On' : 'Listen'}</span>
          </button>

          <button
            type="button"
            onClick={onWatchFullscreen}
            className="px-2.5 sm:px-3 py-1.5 min-h-[34px] rounded-lg text-[11px] sm:text-xs font-bold bg-white text-slate-950 hover:bg-slate-200 transition-colors whitespace-nowrap"
          >
            Watch
          </button>
        </div>
      </div>
    </div>
  );
};

interface PublicTVViewerProps {
  onNavigateLegal?: (slug: LegalPageSlug) => void;
}

export const PublicTVViewer: React.FC<PublicTVViewerProps> = ({ onNavigateLegal }) => {
  const {
    channels,
    activeChannelId,
    setActiveChannelId,
    activeChannel,
    channelAssignments,
    networkBranding,
    operatorConfig,
    playout,
    setViewingMode,
    getChannelPlayoutHealth,
    isLiveLoopbackActive,
    favoriteChannelIds,
    toggleFavoriteChannel,
    operatorPlatform,
    subscriberSession,
    signInSubscriber,
    signOutSubscriber,
    checkChannelEntitlement,
    appendCasTokenToUrl,
  } = useBroadcast();

  const [isSubscriberModalOpen, setIsSubscriberModalOpen] = useState(false);
  const [subIdentifierDraft, setSubIdentifierDraft] = useState('DEMO-HD-1001');
  const [subPinDraft, setSubPinDraft] = useState('1234');
  const [subAuthError, setSubAuthError] = useState<string | null>(null);
  const [subDeviceConflictList, setSubDeviceConflictList] = useState<
    Array<{ deviceId: string; deviceName: string; lastSeenAt: number }>
  >([]);
  const [subAuthBusy, setSubAuthBusy] = useState(false);
  const [isHelpModalOpen, setIsHelpModalOpen] = useState(false);

  const tvWrapperRef = useRef<HTMLDivElement>(null);
  const playerFrameRef = useRef<HTMLDivElement>(null);

  const [layoutMode, setLayoutMode] = useState<'single' | 'quad'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const explicitLayout = params.get('layout');
      if (explicitLayout === 'quad') return 'quad';
      if (explicitLayout === 'single') return 'single';
      if (params.get('channel') || params.get('app') === '1' || window.location.pathname.startsWith('/app')) return 'single';
      if (window.innerWidth < 768) return 'single';
      return 'quad';
    }
    return 'quad';
  });

  const [quadAudioChannelId, setQuadAudioChannelId] = useState<string>('');
  const [showTicker, setShowTicker] = useState<boolean>(true);
  const [showOsdBanner, setShowOsdBanner] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isLandscapeViewer, setIsLandscapeViewer] = useState<boolean>(false);
  const [isViewportPortrait, setIsViewportPortrait] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const wasNativeFullscreenRef = useRef<boolean>(false);
  const [mobileChannelsOpen, setMobileChannelsOpen] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [recentChannelIds, setRecentChannelIds] = useState<string[]>(() => loadRecentChannelHistory());
  const [previousChannelId, setPreviousChannelId] = useState<string | null>(null);
  const activeRailRowRef = useRef<HTMLDivElement | null>(null);

  // Filter subscriber lineup by white-label operator hiddenCategories & allowedRegions (always keeping Own CH 101-110 & custom channels unless category explicitly hidden)
  const tvChannels = useMemo(() => {
    const hidden = new Set((operatorConfig?.hiddenCategories || []).map((c) => c.toLowerCase()));
    const allowedRegs = new Set((operatorConfig?.allowedRegions || []).map((r) => r.toLowerCase()));
    if (hidden.size === 0 && allowedRegs.size === 0) return channels;

    const freeMap = new Map(FREE_DIGITAL_CHANNELS.map((f) => [f.id, f]));
    return channels.filter((ch) => {
      const baseCat = (ch.category || '').split('·')[0].trim().toLowerCase();
      if (hidden.has(baseCat)) return false;
      const isOwnOrCustom =
        OWN_CHANNEL_IDS.includes(ch.channelId as any) || ch.channelId.startsWith('custom-');
      if (!isOwnOrCustom && allowedRegs.size > 0) {
        const f = freeMap.get(ch.channelId);
        if (f?.country && !allowedRegs.has(f.country.toLowerCase())) {
          return false;
        }
      }
      return true;
    });
  }, [channels, operatorConfig?.hiddenCategories, operatorConfig?.allowedRegions]);
  const [tvCategory, setTvCategory] = useState<string>('All');
  const [tvRegion, setTvRegion] = useState<string>('All');
  const [tvLanguage, setTvLanguage] = useState<string>('All');
  const [tvSportSub, setTvSportSub] = useState<string>('All Sports');
  const [tvLetter, setTvLetter] = useState<string>('All');
  const [showAlphabetBar, setShowAlphabetBar] = useState<boolean>(false);
  const [workingOnly, setWorkingOnly] = useState<boolean>(false);
  const [favoritesOnly, setFavoritesOnly] = useState<boolean>(false);
  const [tvSearch, setTvSearch] = useState<string>('');
  const [tvSort, setTvSort] = useState<'default' | 'ch_asc' | 'ch_desc' | 'az' | 'za' | 'category' | 'region'>('default');
  const [quadPage, setQuadPage] = useState<number>(0);
  const [dockPage, setDockPage] = useState<number>(0);
  const [railVisibleLimit, setRailVisibleLimit] = useState<number>(80);
  const [guideVisibleLimit, setGuideVisibleLimit] = useState<number>(40);
  const [preferredQualityHeight, setPreferredQualityHeight] = useState<number>(() =>
    detectNetworkSpeedTier() === 'slow' ? 480 : 0
  );
  const QUAD_PAGE_SIZE = 4;
  const DOCK_PAGE_SIZE = 24;

  const { regionByChannelId, freeChannelById } = useMemo(() => {
    const regionMap = new Map<string, string>();
    const chMap = new Map<string, (typeof FREE_DIGITAL_CHANNELS)[number]>();
    for (const fch of FREE_DIGITAL_CHANNELS) {
      regionMap.set(fch.id, getChannelRegion(fch));
      chMap.set(fch.id, fch);
    }
    return { regionByChannelId: regionMap, freeChannelById: chMap };
  }, []);

  const isPublicChannelHavingIssue = useCallback(
    (ch: EPGSchedule): boolean => {
      const health = getChannelPlayoutHealth(ch.channelId);
      if (health.status === 'ON AIR') return false;
      if (health.status === 'ERROR') return true;
      const catalogCh = freeChannelById.get(ch.channelId);
      return Boolean(catalogCh?.streamHealth === 'issue');
    },
    [getChannelPlayoutHealth, freeChannelById]
  );

  const issueChannelCount = useMemo(
    () => tvChannels.filter((ch) => isPublicChannelHavingIssue(ch)).length,
    [tvChannels, isPublicChannelHavingIssue]
  );

  const workingChannelCount = tvChannels.length - issueChannelCount;

  const favoritesCount = useMemo(
    () => tvChannels.filter((ch) => favoriteChannelIds.has(ch.channelId)).length,
    [tvChannels, favoriteChannelIds]
  );

  const tvCategories = useMemo(() => {
    const priorityOrder = ['All', 'Flagship', 'Pakistan', 'India', 'Indonesia', 'News', 'Sports', 'Entertainment', 'Movies', 'Music', 'Kids', 'Religious', 'Educational', 'Documentary', 'Lifestyle', 'Business', 'Comedy'];
    const present = new Set<string>(['All', 'Flagship', 'Pakistan', 'India', 'Indonesia', 'Sports', 'News', 'Kids']);
    tvChannels.forEach((ch) => {
      if (ch.category) {
        const baseCat = ch.category.split('·')[0].trim();
        if (baseCat && baseCat !== 'Issues / Unstable') present.add(baseCat);
      }
    });
    const ordered = priorityOrder.filter((c) => present.has(c));
    present.forEach((c) => {
      if (!ordered.includes(c)) ordered.push(c);
    });
    ordered.push('Issues / Unstable');
    return ordered;
  }, [tvChannels]);

  const tvRegions = useMemo(() => {
    return ['All', 'Pakistan', 'India', 'United States', 'United Kingdom', 'Indonesia', 'Australia', 'International'];
  }, []);

  const ALPHABET_KEYS = useMemo(
    () => ['All', '#', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z'],
    []
  );

  const matchesCategoryFilter = useCallback(
    (ch: EPGSchedule, cat: string): boolean => {
      const region = regionByChannelId.get(ch.channelId) || 'International';
      const catalogCh = freeChannelById.get(ch.channelId);
      const baseCat = (ch.category || '').split('·')[0].trim().toLowerCase();
      const targetCat = cat.toLowerCase();
      if (cat === 'Issues / Unstable') return isPublicChannelHavingIssue(ch);
      if (cat === 'All') return true;
      if (cat === 'Flagship') return Number(ch.channelNumber) < 200;
      if (cat === 'Pakistan') return baseCat === 'pakistan' || region === 'Pakistan';
      if (cat === 'India') return baseCat === 'india' || region === 'India';
      if (cat === 'Indonesia') return baseCat === 'indonesia' || region === 'Indonesia';
      if (cat === 'Kids') return baseCat === 'kids' || catalogCh?.iconKey === 'kids';
      return baseCat === targetCat;
    },
    [regionByChannelId, freeChannelById, isPublicChannelHavingIssue]
  );

  const matchesCommonFilters = useCallback(
    (
      ch: EPGSchedule,
      opts?: { skipRegion?: boolean; skipLanguage?: boolean; skipLetter?: boolean; skipCategory?: boolean }
    ): boolean => {
      const region = regionByChannelId.get(ch.channelId) || 'International';
      const catalogCh = freeChannelById.get(ch.channelId);
      if (workingOnly && tvCategory !== 'Issues / Unstable' && isPublicChannelHavingIssue(ch)) {
        return false;
      }
      if (favoritesOnly && !favoriteChannelIds.has(ch.channelId)) {
        return false;
      }
      if (!opts?.skipRegion && tvRegion !== 'All' && region !== tvRegion) {
        return false;
      }
      if (!opts?.skipLanguage && tvLanguage !== 'All') {
        const chLang = (catalogCh?.language || 'EN').toUpperCase();
        if (chLang !== tvLanguage) return false;
      }
      if (!opts?.skipLetter && tvLetter !== 'All') {
        const firstChar = ch.channelName.trim().charAt(0).toUpperCase();
        if (tvLetter === '#') {
          if (/^[A-Z]$/.test(firstChar)) return false;
        } else if (firstChar !== tvLetter) {
          return false;
        }
      }
      if (!opts?.skipCategory && tvCategory === 'Sports' && tvSportSub !== 'All Sports') {
        if (catalogCh?.sportType !== tvSportSub) return false;
      }
      const q = tvSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        ch.channelName.toLowerCase().includes(q) ||
        String(ch.channelNumber).includes(q) ||
        (ch.category || '').toLowerCase().includes(q) ||
        region.toLowerCase().includes(q) ||
        (catalogCh?.language || '').toLowerCase().includes(q) ||
        (catalogCh?.sportType || '').toLowerCase().includes(q) ||
        (ch.callSign || '').toLowerCase().includes(q)
      );
    },
    [
      regionByChannelId,
      freeChannelById,
      workingOnly,
      favoritesOnly,
      favoriteChannelIds,
      tvCategory,
      tvRegion,
      tvLanguage,
      tvLetter,
      tvSportSub,
      tvSearch,
      isPublicChannelHavingIssue,
    ]
  );

  const { categoryCounts, regionCounts, languageOptions, sportSubOptions } = useMemo(() => {
    const catMap = new Map<string, number>();
    const regMap = new Map<string, number>();
    const langMap = new Map<string, number>();
    const sportMap = new Map<string, number>();

    for (const cat of tvCategories) catMap.set(cat, 0);
    for (const reg of tvRegions) regMap.set(reg, 0);

    for (const ch of tvChannels) {
      const region = regionByChannelId.get(ch.channelId) || 'International';
      const catalogCh = freeChannelById.get(ch.channelId);

      if (matchesCommonFilters(ch, { skipCategory: true })) {
        for (const cat of tvCategories) {
          if (matchesCategoryFilter(ch, cat)) {
            catMap.set(cat, (catMap.get(cat) || 0) + 1);
          }
        }
      }

      if (matchesCategoryFilter(ch, tvCategory) && matchesCommonFilters(ch, { skipRegion: true })) {
        regMap.set('All', (regMap.get('All') || 0) + 1);
        regMap.set(region, (regMap.get(region) || 0) + 1);
      }

      if (matchesCategoryFilter(ch, tvCategory) && matchesCommonFilters(ch, { skipLanguage: true })) {
        const lang = (catalogCh?.language || 'EN').toUpperCase();
        langMap.set(lang, (langMap.get(lang) || 0) + 1);
      }

      if (matchesCategoryFilter(ch, 'Sports') && catalogCh?.sportType) {
        sportMap.set(catalogCh.sportType, (sportMap.get(catalogCh.sportType) || 0) + 1);
      }
    }

    const langOpts = Array.from(langMap.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([lang, count]) => ({ lang, count }));

    const sportOpts = [
      { label: 'All Sports', count: Array.from(sportMap.values()).reduce((acc, n) => acc + n, 0) },
      ...Array.from(sportMap.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([label, count]) => ({ label, count })),
    ];

    return {
      categoryCounts: catMap,
      regionCounts: regMap,
      languageOptions: langOpts,
      sportSubOptions: sportOpts,
    };
  }, [
    tvChannels,
    tvCategories,
    tvRegions,
    tvCategory,
    regionByChannelId,
    freeChannelById,
    matchesCategoryFilter,
    matchesCommonFilters,
  ]);

  const hasActiveFilters = useMemo(
    () =>
      tvCategory !== 'All' ||
      tvRegion !== 'All' ||
      tvLanguage !== 'All' ||
      tvSportSub !== 'All Sports' ||
      tvLetter !== 'All' ||
      tvSearch.trim() !== '' ||
      workingOnly ||
      favoritesOnly ||
      tvSort !== 'default',
    [tvCategory, tvRegion, tvLanguage, tvSportSub, tvLetter, tvSearch, workingOnly, favoritesOnly, tvSort]
  );

  const resetAllFilters = useCallback(() => {
    setTvCategory('All');
    setTvRegion('All');
    setTvLanguage('All');
    setTvSportSub('All Sports');
    setTvLetter('All');
    setWorkingOnly(false);
    setFavoritesOnly(false);
    setTvSearch('');
    setTvSort('default');
    setQuadPage(0);
    setDockPage(0);
  }, []);

  const filteredTvChannels = useMemo(() => {
    const list = tvChannels.filter(
      (ch) => matchesCategoryFilter(ch, tvCategory) && matchesCommonFilters(ch)
    );
    if (tvSort === 'default') {
      if (tvCategory === 'Issues / Unstable') return list;
      const working = list.filter((ch) => !isPublicChannelHavingIssue(ch));
      const issues = list.filter((ch) => isPublicChannelHavingIssue(ch));
      return [...working, ...issues];
    }
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (tvSort === 'ch_asc') return Number(a.channelNumber) - Number(b.channelNumber);
      if (tvSort === 'ch_desc') return Number(b.channelNumber) - Number(a.channelNumber);
      if (tvSort === 'az') return a.channelName.localeCompare(b.channelName);
      if (tvSort === 'za') return b.channelName.localeCompare(a.channelName);
      if (tvSort === 'region') {
        const regA = regionByChannelId.get(a.channelId) || 'International';
        const regB = regionByChannelId.get(b.channelId) || 'International';
        return regA.localeCompare(regB) || a.channelName.localeCompare(b.channelName);
      }
      return (a.category || '').localeCompare(b.category || '') || a.channelName.localeCompare(b.channelName);
    });
    return sorted;
  }, [
    tvChannels,
    tvCategory,
    tvSort,
    matchesCategoryFilter,
    matchesCommonFilters,
    isPublicChannelHavingIssue,
    regionByChannelId,
  ]);

  const quadTotalPages = Math.max(1, Math.ceil(filteredTvChannels.length / QUAD_PAGE_SIZE));
  const safeQuadPage = Math.min(quadPage, quadTotalPages - 1);
  const pagedQuadChannels = useMemo(
    () =>
      filteredTvChannels.slice(
        safeQuadPage * QUAD_PAGE_SIZE,
        (safeQuadPage + 1) * QUAD_PAGE_SIZE
      ),
    [filteredTvChannels, safeQuadPage]
  );

  const dockTotalPages = Math.max(1, Math.ceil(filteredTvChannels.length / DOCK_PAGE_SIZE));
  const safeDockPage = Math.min(dockPage, dockTotalPages - 1);
  const pagedDockChannels = useMemo(
    () =>
      filteredTvChannels.slice(
        safeDockPage * DOCK_PAGE_SIZE,
        (safeDockPage + 1) * DOCK_PAGE_SIZE
      ),
    [filteredTvChannels, safeDockPage]
  );

  useEffect(() => {
    setViewingMode('linear');
  }, [setViewingMode]);

  const appliedDefaultChannelRef = useRef(false);
  useEffect(() => {
    if (appliedDefaultChannelRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('channel')) {
      appliedDefaultChannelRef.current = true;
      return;
    }
    const preferredId = operatorConfig?.defaultChannelId;
    if (preferredId && tvChannels.some((c) => c.channelId === preferredId)) {
      appliedDefaultChannelRef.current = true;
      setActiveChannelId(preferredId);
    }
  }, [operatorConfig?.defaultChannelId, tvChannels, setActiveChannelId]);

  const activeAccentClass = useMemo(() => {
    switch (operatorConfig?.accentTheme) {
      case 'cyan':
        return 'bg-cyan-600 text-white shadow-sm';
      case 'emerald':
        return 'bg-emerald-600 text-white shadow-sm';
      case 'amber':
        return 'bg-amber-600 text-slate-950 shadow-sm font-bold';
      case 'violet':
        return 'bg-violet-600 text-white shadow-sm';
      case 'indigo':
        return 'bg-indigo-600 text-white shadow-sm';
      case 'blue':
        return 'bg-blue-600 text-white shadow-sm';
      case 'rose':
        return 'bg-rose-600 text-white shadow-sm';
      case 'red':
      default:
        return 'bg-red-600 text-white shadow-sm';
    }
  }, [operatorConfig?.accentTheme]);

  useEffect(() => {
    setGuideVisibleLimit(40);
    setRailVisibleLimit(80);
    setQuadPage(0);
    setDockPage(0);
  }, [tvCategory, tvRegion, tvLanguage, tvSportSub, tvLetter, workingOnly, favoritesOnly, tvSearch, tvSort]);

  // Auto-hide TV OSD banner after 4.5 seconds on channel switch
  useEffect(() => {
    setShowOsdBanner(true);
    const t = setTimeout(() => {
      setShowOsdBanner(false);
    }, 4500);
    return () => clearTimeout(t);
  }, [activeChannelId]);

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

  useEffect(() => {
    if (typeof document === 'undefined' || !isLandscapeViewer) return;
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
  }, [isLandscapeViewer]);

  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(getActiveFullscreenElement());
      const wasFs = wasNativeFullscreenRef.current;
      wasNativeFullscreenRef.current = fs;
      setIsFullscreen(fs);
      if (!fs) {
        unlockOrientation();
        if (wasFs) {
          setIsLandscapeViewer(false);
        }
      }
    };
    return addFullscreenChangeListener(onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (isLandscapeViewer || isFullscreen || getActiveFullscreenElement()) {
      setIsLandscapeViewer(false);
      unlockOrientation();
      await exitDocumentFullscreen();
      wasNativeFullscreenRef.current = false;
      setIsFullscreen(false);
      return;
    }

    const target =
      (layoutMode === 'single' ? playerFrameRef.current : null) ||
      tvWrapperRef.current ||
      document.documentElement;

    const entered = await requestElementFullscreen(target);
    if (entered) {
      wasNativeFullscreenRef.current = true;
      setIsFullscreen(true);
      if (typeof window !== 'undefined' && window.innerWidth < 900) {
        await lockLandscapeOrientation();
      }
      return;
    }

    // Fallback for iOS Safari / restricted WebViews where Fullscreen API is unavailable or blocked:
    // switch into single-screen full-viewport TV frame with rotation if needed
    if (layoutMode !== 'single') {
      setLayoutMode('single');
    }
    setIsLandscapeViewer(true);
  }, [isLandscapeViewer, isFullscreen, layoutMode]);

  const toggleLandscapeViewer = useCallback(async () => {
    if (isLandscapeViewer || isFullscreen || getActiveFullscreenElement()) {
      setIsLandscapeViewer(false);
      unlockOrientation();
      await exitDocumentFullscreen();
      wasNativeFullscreenRef.current = false;
      setIsFullscreen(false);
      return;
    }
    if (layoutMode !== 'single') {
      setLayoutMode('single');
    }
    const target = playerFrameRef.current || tvWrapperRef.current || document.documentElement;
    const entered = await requestElementFullscreen(target);
    let lockedNative = false;
    if (entered) {
      wasNativeFullscreenRef.current = true;
      setIsFullscreen(true);
      lockedNative = await lockLandscapeOrientation();
    }
    if (!lockedNative) {
      setIsLandscapeViewer(true);
    }
  }, [isLandscapeViewer, isFullscreen, layoutMode]);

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

  useEffect(() => {
    if (layoutMode === 'single' && activeRailRowRef.current) {
      try {
        activeRailRowRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } catch {}
    }
  }, [activeChannelId, layoutMode]);

  const previousChannelObj = useMemo(() => {
    const candidateId =
      previousChannelId && previousChannelId !== activeChannelId
        ? previousChannelId
        : recentChannelIds.find((id) => id !== activeChannelId) ?? null;
    return candidateId ? tvChannels.find((c) => c.channelId === candidateId) ?? null : null;
  }, [activeChannelId, previousChannelId, recentChannelIds, tvChannels]);

  const recentChannelItems = useMemo(() => {
    const map = new Map(tvChannels.map((ch) => [ch.channelId, ch]));
    return recentChannelIds
      .map((id) => map.get(id))
      .filter((ch): ch is EPGSchedule => Boolean(ch))
      .slice(0, 6);
  }, [recentChannelIds, tvChannels]);

  const tuneChannel = useCallback(
    (channelId: string, switchToSingle?: boolean) => {
      setActiveChannelId(channelId);
      setViewingMode('linear');
      setQuadAudioChannelId(channelId);
      if (switchToSingle) {
        setLayoutMode('single');
      }
      if (typeof window !== 'undefined') {
        try {
          const url = new URL(window.location.href);
          url.searchParams.set('view', 'public_tv');
          url.searchParams.set('channel', channelId);
          if (switchToSingle) {
            url.searchParams.set('layout', 'single');
          }
          window.history.replaceState(null, '', url.toString());
        } catch {}
      }
    },
    [setActiveChannelId, setViewingMode]
  );

  const stepChannel = useCallback(
    (delta: 1 | -1) => {
      if (tvChannels.length === 0) return;
      const idx = tvChannels.findIndex((c) => c.channelId === activeChannelId);
      const safeIdx = idx >= 0 ? idx : 0;
      const nextIdx = (safeIdx + delta + tvChannels.length) % tvChannels.length;
      tuneChannel(tvChannels[nextIdx].channelId);
    },
    [tvChannels, activeChannelId, tuneChannel]
  );

  // TV Remote Keyboard Shortcuts: 1-9 tune channels in Mosaic, Up/Down step in Mosaic, G toggles All-Channels wall, F fullscreen, I info OSD
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (layoutMode !== 'single' && e.key >= '1' && e.key <= '9') {
        const ch = tvChannels[Number(e.key) - 1];
        if (ch) {
          tuneChannel(ch.channelId, true);
        }
      } else if (e.key === 'ArrowUp' && layoutMode !== 'single') {
        e.preventDefault();
        stepChannel(1);
      } else if (e.key === 'ArrowDown' && layoutMode !== 'single') {
        e.preventDefault();
        stepChannel(-1);
      } else if (e.key.toLowerCase() === 'g') {
        setLayoutMode((prev) => (prev === 'single' ? 'quad' : 'single'));
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'i') {
        setShowOsdBanner((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [tvChannels, tuneChannel, stepChannel, toggleFullscreen, layoutMode]);

  const resolveChannelInfo = useCallback(
    (ch: EPGSchedule) => {
      const now = Date.now();
      const numOnly = ch.channelId.replace(/\D/g, '');
      const assigned =
        channelAssignments[ch.channelId] ||
        channelAssignments[ch.channelId.replace('apex-', 'ch-')] ||
        (numOnly ? channelAssignments[`apex-${numOnly}`] : undefined) ||
        channelAssignments[String(ch.channelNumber)];

      const currentSlot =
        assigned ||
        ch.programs.find((p) => p.isLive) ||
        ch.programs.find((p) => now >= p.startTime && now < p.endTime) ||
        ch.programs[0];

      const nextSlot =
        ch.programs.find((p) => p.startTime > (currentSlot?.startTime || now) && p.id !== currentSlot?.id) ||
        ch.programs[1] ||
        ch.programs[0];

      const start = currentSlot?.startTime || now - 600_000;
      const end = currentSlot?.endTime || now + 1_200_000;
      const pct = Math.min(100, Math.max(8, ((now - start) / Math.max(60_000, end - start)) * 100));

      const rawUrl = currentSlot?.streamUrl || '/master_broadcast_feed.mp4';
      const isLivePipe =
        rawUrl === 'stream://screen_live_stream' ||
        rawUrl === 'live-pipe' ||
        rawUrl.includes('screen_live_stream');
      const resolvedStreamUrl = isLivePipe
        ? isLiveLoopbackActive
          ? '/api/stream/youtube/loopback/live.m3u8'
          : '/master_broadcast_feed.mp4'
        : rawUrl.startsWith('blob:')
        ? '/master_broadcast_feed.mp4'
        : rawUrl;

      const tokenizedStreamUrl = appendCasTokenToUrl(resolvedStreamUrl, ch.channelId);

      return {
        streamUrl: tokenizedStreamUrl,
        currentTitle: currentSlot?.title || ch.channelName,
        category: currentSlot?.category || 'Live Broadcast',
        nextTitle: nextSlot?.title || 'Continuous Network Playout',
        startTimeStr: currentSlot
          ? new Date(currentSlot.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : '--:--',
        endTimeStr: currentSlot
          ? new Date(currentSlot.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : '--:--',
        progressPercent: pct,
      };
    },
    [channelAssignments, isLiveLoopbackActive, appendCasTokenToUrl]
  );

  const handleCopyWatchLink = () => {
    if (typeof window === 'undefined') return;
    const rawOrigin = window.location.origin;
    const shareOrigin = rawOrigin.includes('://ais-dev-')
      ? rawOrigin.replace('://ais-dev-', '://ais-pre-')
      : rawOrigin;
    const shareUrl =
      layoutMode === 'quad'
        ? `${shareOrigin}/?view=public_tv&layout=quad`
        : `${shareOrigin}/?view=public_tv&channel=${activeChannel.channelId}`;
    navigator.clipboard.writeText(shareUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const activeInfo = resolveChannelInfo(activeChannel);
  const activeEntitlement = checkChannelEntitlement(activeChannel.channelId, activeChannel.category);
  const handleSubscriberFormLogin = async (ident = subIdentifierDraft, pin = subPinDraft) => {
    setSubAuthBusy(true);
    setSubAuthError(null);
    setSubDeviceConflictList([]);
    const res = await signInSubscriber(ident, pin);
    setSubAuthBusy(false);
    if (!res.ok) {
      setSubAuthError(res.message || 'Sign-in failed.');
      if (res.activeDevices?.length) setSubDeviceConflictList(res.activeDevices);
      return;
    }
    setIsSubscriberModalOpen(false);
  };

  return (
    <div ref={tvWrapperRef} className="min-h-screen bg-[#04060c] text-slate-100 flex flex-col">
      {/* ===================================================================== */}
      {/* TOP TV BEZEL HEADER (3-Zone Clean Contract, Zero Admin Controls)      */}
      {/* ===================================================================== */}
      <header className="sticky top-0 z-40 bg-[#070a12]/95 backdrop-blur-md border-b border-slate-800/80 px-2.5 sm:px-8 py-2 sm:py-3">
        <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-1.5 sm:gap-8">
          {/* Zone 1: Simple Network Logo */}
          <div className="flex items-center gap-2 shrink-0">
            <img
              src={networkBranding.networkLogoUrl || '/assets/branding/bookkaaro-network-logo.png'}
              alt={networkBranding.networkName}
              className="h-5 sm:h-6 w-auto max-w-[72px] sm:max-w-[96px] object-contain rounded"
            />
            <span className="hidden sm:inline text-xs sm:text-sm font-bold tracking-wider text-white whitespace-nowrap uppercase">
              {networkBranding.networkName}
            </span>
          </div>

          {/* Zone 2: Viewer Mode Switcher */}
          <nav className="flex items-center gap-1 p-0.5 sm:p-1 bg-slate-900 border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setLayoutMode('quad')}
              className={`px-2 sm:px-3 min-h-[34px] sm:min-h-0 py-1 sm:py-1.5 rounded-md text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 sm:gap-1.5 ${
                layoutMode === 'quad' ? activeAccentClass : 'text-slate-300 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="sm:hidden">Mosaic</span>
              <span className="hidden sm:inline">All Channels ({tvChannels.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('single')}
              className={`px-2 sm:px-3 min-h-[34px] sm:min-h-0 py-1 sm:py-1.5 rounded-md text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 sm:gap-1.5 ${
                layoutMode === 'single' ? activeAccentClass : 'text-slate-300 hover:text-white'
              }`}
            >
              <Tv className="w-3.5 h-3.5" />
              <span className="sm:hidden">Watch TV</span>
              <span className="hidden sm:inline">Single TV Screen</span>
            </button>
          </nav>

          {/* Zone 3: Subscriber Pass + Install TV App + Copy Public Link + Fullscreen */}
          <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsSubscriberModalOpen(true)}
              className={`px-2 sm:px-3 min-h-[34px] sm:min-h-0 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                subscriberSession
                  ? 'bg-emerald-950/60 hover:bg-emerald-900/70 border-emerald-700/70 text-emerald-200'
                  : operatorPlatform.enforceCasTokenAuth
                  ? 'bg-amber-600 hover:bg-amber-500 border-amber-500 text-white'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
              }`}
              title="Subscriber Smartcard & Affordable Bouquet Plans"
            >
              {subscriberSession ? (
                <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <KeyRound className="w-3.5 h-3.5 text-cyan-400" />
              )}
              <span className="hidden sm:inline">
                {subscriberSession ? subscriberSession.subscriber.subscriberCode : 'Subscriber Pass'}
              </span>
            </button>

            <PWAInstallButton
              compact
              appName={operatorConfig?.appShortName || networkBranding.networkName}
            />

            <button
              type="button"
              onClick={handleCopyWatchLink}
              className="px-2 sm:px-3 min-h-[34px] sm:min-h-0 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 whitespace-nowrap transition-colors"
              title="Copy Share TV Link"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5 text-slate-300" />}
              <span className="hidden sm:inline">{copiedLink ? 'Link Copied' : 'Share TV Link'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsHelpModalOpen(true)}
              className="px-2 sm:px-2.5 min-h-[34px] sm:min-h-0 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 whitespace-nowrap transition-colors"
              title="How to use this TV App"
            >
              <HelpCircle className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden md:inline">Help</span>
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="p-1.5 sm:p-2 min-w-[34px] min-h-[34px] sm:min-w-0 sm:min-h-0 flex items-center justify-center rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 transition-colors"
              title={isFullscreen || isLandscapeViewer ? 'Exit Fullscreen' : 'Fullscreen TV'}
            >
              {isFullscreen || isLandscapeViewer ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* ===================================================================== */}
      {/* MAIN TELEVISION VIEWPORT                                              */}
      {/* ===================================================================== */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-2.5 sm:px-8 py-3 sm:py-6 space-y-4 sm:space-y-6">
        {/* Quick-Browse Strip (Home, Live TV, Cricket, Indian Sports & Hindi Main Channels) */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {[
            {
              id: 'all',
              label: `All Live TV (${tvChannels.length})`,
              active: tvCategory === 'All' && tvRegion === 'All' && tvLanguage === 'All',
              onClick: () => resetAllFilters(),
            },
            {
              id: 'indian-sports',
              label: 'Indian Sports',
              active: tvRegion === 'India' && tvCategory === 'Sports',
              onClick: () => {
                resetAllFilters();
                setTvRegion('India');
                setTvCategory('Sports');
              },
            },
            {
              id: 'cricket',
              label: 'Cricket',
              active: tvCategory === 'Sports' && tvSportSub === 'Cricket',
              onClick: () => {
                resetAllFilters();
                setTvCategory('Sports');
                setTvSportSub('Cricket');
              },
            },
            {
              id: 'india',
              label: 'India TV',
              active: tvRegion === 'India' && tvCategory === 'All' && tvLanguage === 'All',
              onClick: () => {
                resetAllFilters();
                setTvRegion('India');
              },
            },
            {
              id: 'hindi',
              label: 'Hindi Main Channels',
              active: tvRegion === 'India' && tvLanguage === 'HI',
              onClick: () => {
                resetAllFilters();
                setTvRegion('India');
                setTvLanguage('HI');
              },
            },
            {
              id: 'sports',
              label: 'All Sports',
              active: tvCategory === 'Sports' && tvRegion === 'All' && tvSportSub === 'All Sports',
              onClick: () => {
                resetAllFilters();
                setTvCategory('Sports');
              },
            },
          ].map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={preset.onClick}
              className={`min-h-[32px] px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors border ${
                preset.active
                  ? activeAccentClass + ' border-transparent'
                  : 'bg-slate-900/90 hover:bg-slate-800 border-slate-800 text-slate-300'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {layoutMode === 'single' ? (
          <>
            {/* PRIMARY TELEVISION SET FRAME + COLLAPSIBLE MOBILE / DESKTOP CHANNELS RAIL */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-5 items-start">
              <div className="lg:col-span-8 space-y-2.5 min-w-0">
                <div
                  ref={playerFrameRef}
                  className={
                    isLandscapeViewer || isFullscreen
                      ? 'fixed inset-0 z-[95] w-full h-full bg-black flex items-center justify-center overflow-hidden'
                      : 'relative w-full rounded-xl sm:rounded-2xl overflow-hidden border border-slate-800 bg-black shadow-2xl'
                  }
                >
                  <div
                    className={
                      isLandscapeViewer && isViewportPortrait
                        ? 'shrink-0 flex-none rotate-90 relative flex items-center justify-center bg-black'
                        : isLandscapeViewer || isFullscreen
                        ? 'w-full h-full relative flex items-center justify-center bg-black'
                        : 'w-full relative'
                    }
                    style={
                      isLandscapeViewer && isViewportPortrait
                        ? { width: '100dvh', height: '100dvw' }
                        : undefined
                    }
                  >
                    <TVPlayer
                      publicViewerMode
                      enableMultiView={false}
                      initialShowTicker={showTicker}
                      externalShowTicker={showTicker}
                      externalIsFullscreen={isFullscreen}
                      externalIsLandscape={isLandscapeViewer}
                      onRequestEnterExternalFullscreen={toggleFullscreen}
                      onRequestEnterExternalLandscape={toggleLandscapeViewer}
                      onRequestExitExternalFullscreen={() => {
                        setIsLandscapeViewer(false);
                        unlockOrientation();
                        void exitDocumentFullscreen();
                        wasNativeFullscreenRef.current = false;
                        setIsFullscreen(false);
                      }}
                      onChannelSwitched={(id) => tuneChannel(id)}
                    />

                    {/* Single Screen CAS Bouquet / Broadcaster Blackout Overlay */}
                    {!activeEntitlement.allowed && (
                      <div className="absolute inset-0 z-40 bg-slate-950/92 backdrop-blur-md flex flex-col items-center justify-center p-5 text-center gap-3">
                        <div className="w-12 h-12 rounded-xl bg-amber-950/70 border border-amber-600/50 flex items-center justify-center">
                          {activeEntitlement.reason === 'BLACKOUT' ? (
                            <ShieldAlert className="w-6 h-6 text-red-400" />
                          ) : (
                            <Lock className="w-6 h-6 text-amber-400" />
                          )}
                        </div>
                        <div className="max-w-md space-y-1">
                          <h3 className="text-base sm:text-lg font-bold text-white">
                            {activeEntitlement.reason === 'BLACKOUT'
                              ? 'Regional Rights Blackout Slate'
                              : `CH ${activeChannel.channelNumber} (${activeChannel.channelName}) Locked`}
                          </h3>
                          <p className="text-xs sm:text-sm text-slate-300">
                            {activeEntitlement.reason === 'BLACKOUT'
                              ? `Broadcaster (${activeEntitlement.broadcasterName || 'Rights Holder'}) restricted playback in this zone.`
                              : activeEntitlement.requiredBouquet
                              ? `Included in ${activeEntitlement.requiredBouquet.name} starting ₹${activeEntitlement.requiredBouquet.monthlyPriceInr} ($${activeEntitlement.requiredBouquet.monthlyPriceUsd.toFixed(2)})/month.`
                              : 'Sign in with your subscriber ID & PIN to issue a signed stream token.'}
                          </p>
                        </div>
                        {activeEntitlement.reason !== 'BLACKOUT' && (
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            <button
                              type="button"
                              onClick={() => setIsSubscriberModalOpen(true)}
                              className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white"
                            >
                              Sign In / View Plans (From ₹49/mo)
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSubscriberFormLogin('DEMO-HD-1001', '1234')}
                              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-emerald-300"
                            >
                              Quick Demo Unlock (DEMO-HD-1001)
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Subtle White-Label Cable Operator Watermark */}
                    {operatorConfig?.viewerWatermarkText?.trim() && (
                      <div className="absolute bottom-14 sm:bottom-16 right-3 z-20 pointer-events-none px-2.5 py-1 rounded-md bg-black/50 backdrop-blur-sm border border-white/10 text-[10px] font-mono font-bold tracking-wider uppercase text-white/75">
                        {operatorConfig.viewerWatermarkText}
                      </div>
                    )}

                    {/* Classic Cable / Smart TV On-Screen Display (OSD) Channel Banner */}
                    {showOsdBanner && !isFullscreen && !isLandscapeViewer && (
                      <div className="hidden sm:block absolute top-20 left-5 z-30 pointer-events-none max-w-md animate-fadeIn">
                        <div className="bg-slate-950/90 backdrop-blur-md border border-slate-700/80 rounded-xl px-4 py-3 shadow-2xl flex items-center gap-3">
                          <ResilientChannelLogo
                            logoUrl={activeChannel.logoUrl}
                            alt={activeChannel.channelName}
                            shortCode={activeChannel.callSign}
                            className="w-12 h-9 rounded-md object-contain border border-white/15 shrink-0 bg-black/80"
                            fallbackSize="sm"
                            lazy={false}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs font-mono text-red-400 font-bold tabular-nums">
                              <span>CH {activeChannel.channelNumber}</span>
                              <span className="text-slate-500" aria-hidden="true">·</span>
                              <span className="text-slate-200">{activeChannel.channelName}</span>
                              <span className="text-slate-500" aria-hidden="true">·</span>
                              <span className="text-slate-400">{activeChannel.resolution}</span>
                            </div>
                            <div className="text-sm sm:text-base font-bold text-white mt-0.5 truncate">
                              {playout.currentProgram?.title || activeInfo.currentTitle}
                            </div>
                            <div className="text-xs text-slate-400 mt-0.5 truncate">
                              Next: {activeInfo.nextTitle}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* MOBILE / TABLET QUICK ACTION BAR (Zero horizontal cutoff on 360px+ phones, >=42px touch targets) */}
                <div className="lg:hidden bg-[#090d16] border border-slate-800 rounded-xl p-1.5 sm:p-2 grid grid-cols-4 sm:flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => stepChannel(-1)}
                    className="min-h-[42px] px-2 sm:px-3 rounded-lg bg-slate-900 active:bg-slate-800 border border-slate-800 text-xs font-bold text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
                    title="Previous Channel"
                  >
                    <ChevronDown className="w-4 h-4 text-cyan-400 shrink-0" />
                    <span>CH -</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => stepChannel(1)}
                    className="min-h-[42px] px-2 sm:px-3 rounded-lg bg-slate-900 active:bg-slate-800 border border-slate-800 text-xs font-bold text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
                    title="Next Channel"
                  >
                    <span>CH +</span>
                    <ChevronUp className="w-4 h-4 text-cyan-400 shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className="min-h-[42px] px-2 sm:px-3 rounded-lg bg-slate-900 active:bg-slate-800 border border-slate-700 text-xs font-bold text-white flex items-center justify-center gap-1 whitespace-nowrap"
                    title="Fullscreen TV"
                  >
                    {isFullscreen ? (
                      <Minimize2 className="w-4 h-4 text-cyan-400 shrink-0" />
                    ) : (
                      <Maximize2 className="w-4 h-4 text-cyan-400 shrink-0" />
                    )}
                    <span>{isFullscreen ? 'Exit' : 'Full'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleLandscapeViewer}
                    className="min-h-[42px] px-2 sm:px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center justify-center gap-1 whitespace-nowrap"
                    title="Rotate to Landscape Fullscreen"
                  >
                    <RotateCw className="w-3.5 h-3.5 shrink-0" />
                    <span>{isLandscapeViewer ? 'Exit' : 'Wide'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMobileChannelsOpen((o) => !o)}
                    className={`col-span-3 sm:col-span-1 sm:flex-1 min-h-[42px] px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors whitespace-nowrap ${
                      mobileChannelsOpen
                        ? 'bg-red-600 border-red-500 text-white'
                        : 'bg-slate-900 border-slate-700 text-white hover:bg-slate-800'
                    }`}
                  >
                    <ListVideo className="w-4 h-4 shrink-0" />
                    <span>{mobileChannelsOpen ? 'Hide Channels' : `Channels (${filteredTvChannels.length})`}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayoutMode('quad')}
                    className="col-span-1 sm:col-span-1 min-h-[42px] px-2 sm:px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap"
                    title="View 4-Channel Mosaic Wall"
                  >
                    <LayoutGrid className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    <span>Wall</span>
                  </button>
                </div>
              </div>

              {/* ALL-CHANNELS LIVE SWITCHER PANEL (Always visible on lg desktop; collapsible drawer on mobile) */}
              <aside
                aria-label="All Live Channels"
                className={`lg:col-span-4 bg-[#090d16] border border-slate-800 rounded-2xl overflow-hidden flex-col ${
                  mobileChannelsOpen ? 'flex' : 'hidden lg:flex'
                }`}
              >
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-xs font-bold text-white uppercase tracking-wider truncate">
                      Channels ({filteredTvChannels.length} / {tvChannels.length})
                    </h2>
                    <p className="text-[11px] text-slate-400 truncate">
                      {hasActiveFilters ? 'Filtered view · tap Reset to view all' : 'Select any channel to switch feed'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={resetAllFilters}
                        className="px-2 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-cyan-300 flex items-center gap-1 whitespace-nowrap"
                        title="Reset all filters and sorting"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setLayoutMode('quad')}
                      className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-bold flex items-center gap-1 whitespace-nowrap"
                    >
                      <LayoutGrid className="w-3 h-3" />
                      <span>Wall</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileChannelsOpen(false)}
                      className="lg:hidden p-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-700 text-slate-300"
                      aria-label="Close channel list"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="px-3 py-2.5 border-b border-slate-800/80 bg-slate-950/60 space-y-2">
                  {/* Search input with clear button */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={tvSearch}
                      onChange={(e) => setTvSearch(e.target.value)}
                      placeholder="Search CH #, name, country, sport..."
                      className="w-full pl-8 pr-8 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                    {tvSearch && (
                      <button
                        type="button"
                        onClick={() => setTvSearch('')}
                        aria-label="Clear channel search"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Quick Sift Toggles: Working Only, Favorites, A-Z Jump */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setWorkingOnly((v) => !v)}
                      className={`min-h-[32px] px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border transition-colors ${
                        workingOnly
                          ? 'bg-emerald-600 border-emerald-500 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                      }`}
                      title="Hide channels marked unstable or having stream issues"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>Working ({workingChannelCount})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFavoritesOnly((v) => !v)}
                      className={`min-h-[32px] px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border transition-colors ${
                        favoritesOnly
                          ? 'bg-rose-600 border-rose-500 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                      }`}
                      title="Show favorite channels only"
                    >
                      <Heart className={`w-3.5 h-3.5 shrink-0 ${favoritesOnly ? 'fill-white' : ''}`} />
                      <span>Fav ({favoritesCount})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowAlphabetBar((v) => !v)}
                      className={`min-h-[32px] px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                        showAlphabetBar || tvLetter !== 'All'
                          ? 'bg-cyan-600 border-cyan-500 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                      }`}
                      title="Jump to channels by first letter"
                    >
                      {tvLetter !== 'All' ? `A–Z: ${tvLetter}` : 'A–Z'}
                    </button>
                  </div>

                  {/* Unified 2x2 Sift & Sort Dropdown Grid (Works smoothly on BOTH Desktop Rail & Mobile Drawer) */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      aria-label="Filter by Country or Region"
                      value={tvRegion}
                      onChange={(e) => setTvRegion(e.target.value)}
                      className="min-h-[34px] px-2 py-1 rounded-md bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-200 focus:outline-none focus:border-cyan-500 cursor-pointer"
                    >
                      {tvRegions.map((reg) => {
                        const count = regionCounts.get(reg) ?? 0;
                        return (
                          <option key={reg} value={reg} className="bg-slate-950 text-white">
                            {reg === 'All' ? `All Regions (${count})` : `${reg} (${count})`}
                          </option>
                        );
                      })}
                    </select>

                    <select
                      aria-label="Filter by Category"
                      value={tvCategory}
                      onChange={(e) => {
                        const nextCat = e.target.value;
                        setTvCategory(nextCat);
                        if (nextCat !== 'Sports') setTvSportSub('All Sports');
                      }}
                      className="min-h-[34px] px-2 py-1 rounded-md bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-200 focus:outline-none focus:border-cyan-500 cursor-pointer"
                    >
                      {tvCategories.map((cat) => {
                        const count = categoryCounts.get(cat) ?? 0;
                        return (
                          <option key={cat} value={cat} className="bg-slate-950 text-white">
                            {cat === 'All' ? `All Categories (${count})` : `${cat} (${count})`}
                          </option>
                        );
                      })}
                    </select>

                    <select
                      aria-label="Filter by Language"
                      value={tvLanguage}
                      onChange={(e) => setTvLanguage(e.target.value)}
                      className="min-h-[34px] px-2 py-1 rounded-md bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-200 focus:outline-none focus:border-cyan-500 cursor-pointer"
                    >
                      <option value="All" className="bg-slate-950 text-white">
                        All Languages
                      </option>
                      {languageOptions.map((opt) => (
                        <option key={opt.lang} value={opt.lang} className="bg-slate-950 text-white">
                          Lang: {opt.lang} ({opt.count})
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Sort channels"
                      value={tvSort}
                      onChange={(e) => setTvSort(e.target.value as typeof tvSort)}
                      className="min-h-[34px] px-2 py-1 rounded-md bg-slate-900 border border-slate-800 text-[11px] font-semibold text-cyan-300 focus:outline-none focus:border-cyan-500 cursor-pointer"
                    >
                      <option value="default" className="bg-slate-950 text-white">Sort: Working First</option>
                      <option value="az" className="bg-slate-950 text-white">Sort: Name A → Z</option>
                      <option value="za" className="bg-slate-950 text-white">Sort: Name Z → A</option>
                      <option value="ch_asc" className="bg-slate-950 text-white">Sort: CH # Low → High</option>
                      <option value="ch_desc" className="bg-slate-950 text-white">Sort: CH # High → Low</option>
                      <option value="category" className="bg-slate-950 text-white">Sort: Category A → Z</option>
                      <option value="region" className="bg-slate-950 text-white">Sort: Region A → Z</option>
                    </select>
                  </div>

                  {/* Optional Sports Sub-Category Quick Strip */}
                  {tvCategory === 'Sports' && sportSubOptions.length > 1 && (
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                      {sportSubOptions.map((sub) => (
                        <button
                          key={sub.label}
                          type="button"
                          onClick={() => setTvSportSub(sub.label)}
                          className={`min-h-[28px] px-2 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                            tvSportSub === sub.label
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800'
                          }`}
                        >
                          {sub.label} ({sub.count})
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Optional A-Z Quick Jump Strip */}
                  {(showAlphabetBar || tvLetter !== 'All') && (
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                      {ALPHABET_KEYS.map((letter) => (
                        <button
                          key={letter}
                          type="button"
                          onClick={() => setTvLetter(letter)}
                          className={`min-w-[26px] h-[26px] px-1 rounded text-[10px] font-mono font-bold shrink-0 transition-colors ${
                            tvLetter === letter
                              ? 'bg-cyan-500 text-slate-950'
                              : 'bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800'
                          }`}
                        >
                          {letter}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="divide-y divide-slate-800/80 max-h-[46vh] lg:max-h-[470px] overflow-y-auto">
                  {filteredTvChannels.length === 0 ? (
                    <div className="p-6 text-center space-y-3">
                      <p className="text-xs font-semibold text-slate-300">
                        No channels match your current filters.
                      </p>
                      <button
                        type="button"
                        onClick={resetAllFilters}
                        className="px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset All Filters</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      {filteredTvChannels.slice(0, railVisibleLimit).map((ch, index) => {
                        const info = resolveChannelInfo(ch);
                        const isTuned = ch.channelId === activeChannelId;
                        const isFav = favoriteChannelIds.has(ch.channelId);
                        const region = regionByChannelId.get(ch.channelId) || 'International';
                        const health = getChannelPlayoutHealth(ch.channelId);
                        return (
                          <div
                            key={ch.channelId}
                            ref={isTuned ? activeRailRowRef : undefined}
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              tuneChannel(ch.channelId);
                              setMobileChannelsOpen(false);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                tuneChannel(ch.channelId);
                                setMobileChannelsOpen(false);
                              }
                            }}
                            className={`w-full text-left px-3.5 py-2.5 min-h-[56px] flex items-center gap-2.5 cursor-pointer transition-colors ${
                              isTuned ? 'bg-red-950/35' : 'hover:bg-slate-900/70'
                            }`}
                          >
                            <ResilientChannelLogo
                              logoUrl={ch.logoUrl}
                              alt={ch.channelName}
                              shortCode={ch.callSign}
                              className="w-12 h-9 rounded-md object-contain border border-slate-700/80 shrink-0 bg-black/80"
                              fallbackSize="sm"
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono tabular-nums">
                                <span className={`truncate ${isTuned ? 'text-red-400 font-bold' : 'text-slate-400 font-semibold'}`}>
                                  CH {ch.channelNumber} · {region} · #{index + 1}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <ChannelStatusBadge
                                    status={health.status}
                                    rawHealth={health.rawHealth}
                                    reason={health.reason}
                                    compact
                                  />
                                  <button
                                    type="button"
                                    aria-label={isFav ? `Remove ${ch.channelName} from favorites` : `Favorite ${ch.channelName}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleFavoriteChannel(ch.channelId);
                                    }}
                                    className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-rose-400"
                                  >
                                    <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-rose-500 text-rose-500' : ''}`} />
                                  </button>
                                </div>
                              </div>
                              <div className="text-xs font-bold text-white truncate">{ch.channelName}</div>
                              <div className="text-[11px] text-slate-400 truncate">{info.currentTitle}</div>
                              <div className="w-full h-1 bg-slate-800 rounded-full overflow-hidden mt-1">
                                <div
                                  className={`h-full ${isTuned ? 'bg-red-500' : 'bg-slate-500'}`}
                                  style={{ width: `${info.progressPercent}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      {filteredTvChannels.length > railVisibleLimit && (
                        <div className="p-3 text-center">
                          <button
                            type="button"
                            onClick={() => setRailVisibleLimit((prev) => prev + 150)}
                            className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-cyan-300 transition-colors"
                          >
                            Load More Channels ({filteredTvChannels.length - railVisibleLimit} remaining)
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </aside>
            </div>

            {/* TV REMOTE BAR */}
            <section aria-label="TV Remote and All Channels" className="space-y-4">
              {/* Remote Control Strip */}
              <div className="bg-[#090d16] border border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="font-mono text-sm font-bold text-red-400 tabular-nums shrink-0">
                    CH {activeChannel.channelNumber}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">
                      {playout.currentProgram?.title || activeInfo.currentTitle}
                    </div>
                    <div className="text-xs text-slate-400 truncate">
                      {activeChannel.channelName} · {activeInfo.category} · Up Next: {activeInfo.nextTitle}
                    </div>
                  </div>
                </div>

                {/* Physical-Style TV Remote Buttons */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div className="hidden lg:flex items-center bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() => stepChannel(-1)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 flex items-center gap-1 border-r border-slate-800"
                      title="Previous Channel (Arrow Down)"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>CH -</span>
                    </button>
                    {previousChannelObj && (
                      <button
                        type="button"
                        onClick={() => tuneChannel(previousChannelObj.channelId)}
                        className="px-2.5 py-1.5 text-xs font-mono font-semibold text-cyan-300 hover:bg-slate-800 hover:text-white flex items-center gap-1 border-r border-slate-800 tabular-nums"
                        title={`Recall Last Channel: CH ${previousChannelObj.channelNumber} ${previousChannelObj.channelName} (Key: L or Backspace)`}
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Last {previousChannelObj.channelNumber}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => stepChannel(1)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 flex items-center gap-1"
                      title="Next Channel (Arrow Up)"
                    >
                      <span>CH +</span>
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowOsdBanner((v) => !v)}
                    className={`hidden sm:flex px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors items-center gap-1.5 ${
                      showOsdBanner
                        ? 'bg-slate-800 border-slate-600 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    <Info className="w-3.5 h-3.5" />
                    <span>Channel Info</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowTicker((v) => !v)}
                    className={`px-3 py-1.5 min-h-[36px] sm:min-h-0 rounded-lg text-xs font-semibold border transition-colors ${
                      showTicker
                        ? 'bg-slate-800 border-slate-600 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    {showTicker ? 'Ticker: On' : 'Ticker: Off'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayoutMode('quad')}
                    className="hidden lg:flex px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold items-center gap-1.5 transition-colors"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>Watch All {tvChannels.length} Channels</span>
                  </button>
                </div>
              </div>

              {/* Recently Watched Quick-Switch Bar */}
              {recentChannelItems.length > 1 && (
                <div className="bg-[#090d16] border border-slate-800/90 rounded-xl px-3.5 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
                  <span className="text-[11px] font-mono font-semibold text-slate-400 flex items-center gap-1.5 shrink-0">
                    <History className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Recent</span>
                  </span>
                  {recentChannelItems.map((ch) => {
                    const isCurrent = ch.channelId === activeChannelId;
                    return (
                      <button
                        key={`recent-${ch.channelId}`}
                        type="button"
                        onClick={() => tuneChannel(ch.channelId)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors ${
                          isCurrent
                            ? 'bg-red-950/50 border-red-500/70 text-white'
                            : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300 hover:text-white'
                        }`}
                      >
                        <span className="font-mono text-red-400 text-[11px] tabular-nums">CH {ch.channelNumber}</span>
                        <span className="truncate max-w-[130px]">{ch.channelName}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Unified Sifting & Sorting Toolbar for Desktop Selector Cards */}
              <div className="hidden md:flex bg-[#090d16] border border-slate-800 rounded-xl p-3 flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWorkingOnly((v) => !v)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 border transition-colors ${
                        workingOnly
                          ? 'bg-emerald-600 border-emerald-500 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
                      }`}
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Working Only ({workingChannelCount})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFavoritesOnly((v) => !v)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 border transition-colors ${
                        favoritesOnly
                          ? 'bg-rose-600 border-rose-500 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
                      }`}
                    >
                      <Heart className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-white' : ''}`} />
                      <span>Favorites ({favoritesCount})</span>
                    </button>

                    <select
                      aria-label="Filter by Country or Region"
                      value={tvRegion}
                      onChange={(e) => setTvRegion(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-200 focus:outline-none focus:border-cyan-500 cursor-pointer"
                    >
                      {tvRegions.map((reg) => {
                        const count = regionCounts.get(reg) ?? 0;
                        return (
                          <option key={reg} value={reg} className="bg-slate-950 text-white">
                            {reg === 'All' ? `All Regions (${count})` : `${reg} (${count})`}
                          </option>
                        );
                      })}
                    </select>

                    <select
                      aria-label="Filter by Language"
                      value={tvLanguage}
                      onChange={(e) => setTvLanguage(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-200 focus:outline-none focus:border-cyan-500 cursor-pointer"
                    >
                      <option value="All" className="bg-slate-950 text-white">All Languages</option>
                      {languageOptions.map((opt) => (
                        <option key={opt.lang} value={opt.lang} className="bg-slate-950 text-white">
                          {opt.lang} ({opt.count})
                        </option>
                      ))}
                    </select>

                    <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5">
                      <ArrowUpDown className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      <select
                        aria-label="Sort channels"
                        value={tvSort}
                        onChange={(e) => setTvSort(e.target.value as typeof tvSort)}
                        className="bg-transparent text-[11px] font-semibold text-white focus:outline-none cursor-pointer"
                      >
                        <option value="default" className="bg-slate-950">Sort: Working First</option>
                        <option value="az" className="bg-slate-950">Name A → Z</option>
                        <option value="za" className="bg-slate-950">Name Z → A</option>
                        <option value="ch_asc" className="bg-slate-950">CH # Low → High</option>
                        <option value="ch_desc" className="bg-slate-950">CH # High → Low</option>
                        <option value="category" className="bg-slate-950">By Category</option>
                        <option value="region" className="bg-slate-950">By Country / Region</option>
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowAlphabetBar((v) => !v)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                        showAlphabetBar || tvLetter !== 'All'
                          ? 'bg-cyan-600 border-cyan-500 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
                      }`}
                    >
                      {tvLetter !== 'All' ? `A–Z: ${tvLetter}` : 'A–Z'}
                    </button>

                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={resetAllFilters}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-cyan-300 flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="relative w-56 shrink-0">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={tvSearch}
                        onChange={(e) => setTvSearch(e.target.value)}
                        placeholder={`Search ${tvChannels.length} channels...`}
                        className="w-full pl-8 pr-7 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                      />
                      {tvSearch && (
                        <button
                          type="button"
                          onClick={() => setTvSearch('')}
                          aria-label="Clear search"
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-xs font-mono text-slate-200">
                      <button
                        type="button"
                        onClick={() => setDockPage((p) => Math.max(0, p - 1))}
                        disabled={safeDockPage === 0}
                        className="p-0.5 text-slate-300 hover:text-white disabled:opacity-30"
                        title="Previous Page"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <select
                        aria-label="Jump to channel page"
                        value={safeDockPage}
                        onChange={(e) => setDockPage(Number(e.target.value))}
                        className="bg-transparent text-xs font-mono text-slate-100 focus:outline-none cursor-pointer px-1"
                      >
                        {Array.from({ length: dockTotalPages }, (_, pIdx) => (
                          <option key={pIdx} value={pIdx} className="bg-slate-950 text-white">
                            Pg {pIdx + 1}/{dockTotalPages}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setDockPage((p) => Math.min(dockTotalPages - 1, p + 1))}
                        disabled={safeDockPage >= dockTotalPages - 1}
                        className="p-0.5 text-slate-300 hover:text-white disabled:opacity-30"
                        title="Next Page"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Category Filter Tabs with Live Counts */}
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {tvCategories.map((cat) => {
                    const count = categoryCounts.get(cat) ?? 0;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          setTvCategory(cat);
                          if (cat !== 'Sports') setTvSportSub('All Sports');
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          tvCategory === cat
                            ? cat === 'Issues / Unstable'
                              ? 'bg-amber-600 text-white'
                              : 'bg-red-600 text-white'
                            : cat === 'Issues / Unstable'
                            ? 'bg-amber-950/50 hover:bg-amber-900/60 text-amber-300 border border-amber-700/50'
                            : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
                        }`}
                      >
                        {cat} ({count})
                      </button>
                    );
                  })}
                </div>

                {/* Sport Sub-Category Quick Strip */}
                {tvCategory === 'Sports' && sportSubOptions.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
                    {sportSubOptions.map((sub) => (
                      <button
                        key={sub.label}
                        type="button"
                        onClick={() => setTvSportSub(sub.label)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          tvSportSub === sub.label
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
                        }`}
                      >
                        {sub.label} ({sub.count})
                      </button>
                    ))}
                  </div>
                )}

                {/* Optional A-Z Quick Jump Strip */}
                {(showAlphabetBar || tvLetter !== 'All') && (
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pt-0.5">
                    {ALPHABET_KEYS.map((letter) => (
                      <button
                        key={letter}
                        type="button"
                        onClick={() => setTvLetter(letter)}
                        className={`min-w-[28px] h-[26px] px-1.5 rounded text-[11px] font-mono font-bold shrink-0 transition-colors ${
                          tvLetter === letter
                            ? 'bg-cyan-500 text-slate-950'
                            : 'bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800'
                        }`}
                      >
                        {letter}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* ALL-CHANNEL SELECTOR CARDS (Desktop/Tablet quick browse; phone uses collapsible drawer above) */}
              {pagedDockChannels.length === 0 ? (
                <div className="hidden md:flex bg-[#090d16] border border-slate-800 rounded-xl p-8 flex-col items-center justify-center gap-3 text-center">
                  <p className="text-sm font-semibold text-slate-300">
                    No channels match your active filters.
                  </p>
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset All Filters</span>
                  </button>
                </div>
              ) : (
                <div className="hidden md:grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {pagedDockChannels.map((ch, index) => {
                    const info = resolveChannelInfo(ch);
                    const isTuned = ch.channelId === activeChannelId;
                    const isFav = favoriteChannelIds.has(ch.channelId);
                    const region = regionByChannelId.get(ch.channelId) || 'International';
                    const health = getChannelPlayoutHealth(ch.channelId);
                    return (
                      <div
                        key={ch.channelId}
                        role="button"
                        tabIndex={0}
                        onClick={() => tuneChannel(ch.channelId)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            tuneChannel(ch.channelId);
                          }
                        }}
                        className={`text-left p-4 rounded-xl border transition-all flex flex-col justify-between gap-3 cursor-pointer ${
                          isTuned
                            ? 'bg-red-950/35 border-red-500 shadow-lg shadow-red-950/20'
                            : 'bg-[#090d16] border-slate-800 hover:border-slate-600 hover:bg-slate-900/80'
                        }`}
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                            <span className={`truncate ${isTuned ? 'text-red-400 font-bold' : 'text-slate-400 font-semibold'}`}>
                              CH {ch.channelNumber} · {ch.category || ch.callSign}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <ChannelStatusBadge
                                status={health.status}
                                rawHealth={health.rawHealth}
                                reason={health.reason}
                                compact
                              />
                              <button
                                type="button"
                                aria-label={isFav ? `Remove ${ch.channelName} from favorites` : `Favorite ${ch.channelName}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleFavoriteChannel(ch.channelId);
                                }}
                                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-rose-400"
                              >
                                <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-rose-500 text-rose-500' : ''}`} />
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            <ResilientChannelLogo
                              logoUrl={ch.logoUrl}
                              alt={ch.channelName}
                              shortCode={ch.callSign}
                              className="w-20 h-14 rounded-lg object-contain border border-slate-700/80 shrink-0 bg-black/80"
                              fallbackSize="md"
                            />
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-white line-clamp-1">{ch.channelName}</div>
                              <div className="text-xs text-slate-300 line-clamp-1">{info.currentTitle}</div>
                              <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                                {region} · #{safeDockPage * DOCK_PAGE_SIZE + index + 1}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="w-full h-1 bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${isTuned ? 'bg-red-500' : 'bg-slate-500'}`}
                              style={{ width: `${info.progressPercent}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                            <span>{isTuned ? 'WATCHING NOW' : 'TUNE IN'}</span>
                            <span>
                              {info.startTimeStr} – {info.endTimeStr}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        ) : (
          /* ================================================================= */
          /* 4-CHANNEL PAGINATED LIVE TV MOSAIC WALL (MAX 4 CONCURRENT HLS)     */
          /* ================================================================= */
          <section aria-label="Live TV Mosaic Wall" className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h1 className="text-lg font-bold text-white tracking-tight">
                  Live TV 4-Feed Mosaic ({filteredTvChannels.length} of {tvChannels.length} Channels)
                </h1>
                <p className="text-xs text-slate-400">
                  Streams 4 live feeds per bank. Use filters, sort, or bank jump to sift all channels effortlessly.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-200">
                  <Settings className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  <select
                    aria-label="Stream Quality Preference"
                    value={preferredQualityHeight}
                    onChange={(e) => setPreferredQualityHeight(Number(e.target.value))}
                    className="bg-transparent text-xs font-mono text-white focus:outline-none cursor-pointer"
                  >
                    <option value={0} className="bg-slate-950 text-white">Quality: Auto ABR</option>
                    <option value={1080} className="bg-slate-950 text-white">1080p HD (Fast)</option>
                    <option value={720} className="bg-slate-950 text-white">720p HD (Balanced)</option>
                    <option value={480} className="bg-slate-950 text-white">480p SD (Moderate)</option>
                    <option value={360} className="bg-slate-950 text-white">360p (Data Saver)</option>
                  </select>
                </div>

                <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-xs font-mono text-slate-200">
                  <button
                    type="button"
                    disabled={safeQuadPage === 0}
                    onClick={() => setQuadPage(Math.max(0, safeQuadPage - 1))}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-40"
                    title="Previous 4 channels"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <select
                    aria-label="Jump to Mosaic Bank"
                    value={safeQuadPage}
                    onChange={(e) => setQuadPage(Number(e.target.value))}
                    className="bg-transparent text-xs font-mono text-slate-100 focus:outline-none cursor-pointer px-1"
                  >
                    {Array.from({ length: quadTotalPages }, (_, bIdx) => (
                      <option key={bIdx} value={bIdx} className="bg-slate-950 text-white">
                        Bank {bIdx + 1} / {quadTotalPages}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={safeQuadPage >= quadTotalPages - 1}
                    onClick={() => setQuadPage(Math.min(quadTotalPages - 1, safeQuadPage + 1))}
                    className="p-1 rounded hover:bg-slate-800 disabled:opacity-40"
                    title="Next 4 channels"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setLayoutMode('single')}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-white"
                >
                  Open Single TV Screen
                </button>
              </div>
            </div>

            {/* Unified Mosaic Sifting & Sorting Toolbar */}
            <div className="bg-[#090d16] border border-slate-800 rounded-xl p-3 flex flex-col gap-2.5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setWorkingOnly((v) => !v)}
                    className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 border transition-colors ${
                      workingOnly
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Working Only ({workingChannelCount})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFavoritesOnly((v) => !v)}
                    className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 border transition-colors ${
                      favoritesOnly
                        ? 'bg-rose-600 border-rose-500 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-white' : ''}`} />
                    <span>Favorites ({favoritesCount})</span>
                  </button>

                  <select
                    aria-label="Filter Mosaic by Country or Region"
                    value={tvRegion}
                    onChange={(e) => setTvRegion(e.target.value)}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-200 focus:outline-none focus:border-cyan-500 cursor-pointer"
                  >
                    {tvRegions.map((reg) => {
                      const count = regionCounts.get(reg) ?? 0;
                      return (
                        <option key={reg} value={reg} className="bg-slate-950 text-white">
                          {reg === 'All' ? `All Regions (${count})` : `${reg} (${count})`}
                        </option>
                      );
                    })}
                  </select>

                  <select
                    aria-label="Filter Mosaic by Language"
                    value={tvLanguage}
                    onChange={(e) => setTvLanguage(e.target.value)}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-200 focus:outline-none focus:border-cyan-500 cursor-pointer"
                  >
                    <option value="All" className="bg-slate-950 text-white">All Languages</option>
                    {languageOptions.map((opt) => (
                      <option key={opt.lang} value={opt.lang} className="bg-slate-950 text-white">
                        {opt.lang} ({opt.count})
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => setShowAlphabetBar((v) => !v)}
                    className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                      showAlphabetBar || tvLetter !== 'All'
                        ? 'bg-cyan-600 border-cyan-500 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
                    }`}
                  >
                    {tvLetter !== 'All' ? `A–Z: ${tvLetter}` : 'A–Z'}
                  </button>

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-cyan-300 flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
                  <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 min-h-[38px]">
                    <ArrowUpDown className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <select
                      aria-label="Sort Mosaic channels"
                      value={tvSort}
                      onChange={(e) => setTvSort(e.target.value as typeof tvSort)}
                      className="bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
                    >
                      <option value="default" className="bg-slate-950">Sort: Working First</option>
                      <option value="az" className="bg-slate-950">Name A → Z</option>
                      <option value="za" className="bg-slate-950">Name Z → A</option>
                      <option value="ch_asc" className="bg-slate-950">CH # Low → High</option>
                      <option value="ch_desc" className="bg-slate-950">CH # High → Low</option>
                      <option value="category" className="bg-slate-950">By Category</option>
                      <option value="region" className="bg-slate-950">By Country / Region</option>
                    </select>
                  </div>
                  <div className="relative flex-1 lg:w-60">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={tvSearch}
                      onChange={(e) => setTvSearch(e.target.value)}
                      placeholder={`Search ${tvChannels.length} channels...`}
                      className="w-full min-h-[38px] pl-8 pr-8 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                    {tvSearch && (
                      <button
                        type="button"
                        onClick={() => setTvSearch('')}
                        aria-label="Clear channel search"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Category Tabs with Live Counts */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {tvCategories.map((cat) => {
                  const count = categoryCounts.get(cat) ?? 0;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setTvCategory(cat);
                        if (cat !== 'Sports') setTvSportSub('All Sports');
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        tvCategory === cat
                          ? cat === 'Issues / Unstable'
                            ? 'bg-amber-600 text-white'
                            : 'bg-red-600 text-white'
                          : cat === 'Issues / Unstable'
                          ? 'bg-amber-950/50 hover:bg-amber-900/60 text-amber-300 border border-amber-700/50'
                          : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
                      }`}
                    >
                      {cat} ({count})
                    </button>
                  );
                })}
              </div>

              {/* Sport Sub-Category Quick Strip */}
              {tvCategory === 'Sports' && sportSubOptions.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {sportSubOptions.map((sub) => (
                    <button
                      key={sub.label}
                      type="button"
                      onClick={() => setTvSportSub(sub.label)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        tvSportSub === sub.label
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
                      }`}
                    >
                      {sub.label} ({sub.count})
                    </button>
                  ))}
                </div>
              )}

              {/* Optional A-Z Quick Jump Strip */}
              {(showAlphabetBar || tvLetter !== 'All') && (
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {ALPHABET_KEYS.map((letter) => (
                    <button
                      key={letter}
                      type="button"
                      onClick={() => setTvLetter(letter)}
                      className={`min-w-[28px] h-[26px] px-1.5 rounded text-[11px] font-mono font-bold shrink-0 transition-colors ${
                        tvLetter === letter
                          ? 'bg-cyan-500 text-slate-950'
                          : 'bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800'
                      }`}
                    >
                      {letter}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {pagedQuadChannels.length === 0 ? (
              <div className="bg-[#090d16] border border-slate-800 rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-center">
                <p className="text-sm font-semibold text-slate-300">
                  No channels match your current mosaic filters.
                </p>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset All Filters</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {pagedQuadChannels.map((ch) => {
                  const info = resolveChannelInfo(ch);
                  return (
                    <QuadChannelTile
                      key={ch.channelId}
                      channel={ch}
                      streamUrl={info.streamUrl}
                      liveTitle={info.currentTitle}
                      isAudioActive={quadAudioChannelId === ch.channelId}
                      isTunedChannel={activeChannelId === ch.channelId}
                      maxQualityHeight={preferredQualityHeight}
                      onSelectAudio={() =>
                        setQuadAudioChannelId((prev) => (prev === ch.channelId ? '' : ch.channelId))
                      }
                      onWatchFullscreen={() => {
                        tuneChannel(ch.channelId, true);
                      }}
                      onRequestUnlock={() => setIsSubscriberModalOpen(true)}
                    />
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ===================================================================== */}
        {/* NOW & NEXT ALL-CHANNEL TV SCHEDULE STRIP (Viewer Program Guide)       */}
        {/* ===================================================================== */}
        <section aria-label="All-Channel Program Guide" className="bg-[#090d16] border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white">TV Guide · Now Playing &amp; Up Next</h2>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                Showing {filteredTvChannels.length} of {tvChannels.length} Live Channels
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1">
                <ArrowUpDown className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <select
                  aria-label="Sort TV Guide channels"
                  value={tvSort}
                  onChange={(e) => setTvSort(e.target.value as typeof tvSort)}
                  className="bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
                >
                  <option value="default" className="bg-slate-950">Working First</option>
                  <option value="az" className="bg-slate-950">Name A → Z</option>
                  <option value="za" className="bg-slate-950">Name Z → A</option>
                  <option value="ch_asc" className="bg-slate-950">CH # Low → High</option>
                  <option value="ch_desc" className="bg-slate-950">CH # High → Low</option>
                  <option value="category" className="bg-slate-950">By Category</option>
                  <option value="region" className="bg-slate-950">By Country / Region</option>
                </select>
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-cyan-300 flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset Filters</span>
                </button>
              )}
            </div>
          </div>
          <div className="divide-y divide-slate-800/80 max-h-[540px] overflow-y-auto">
            {filteredTvChannels.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-xs font-semibold text-slate-300">
                  No channels match your active filters in the TV Guide.
                </p>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset All Filters</span>
                </button>
              </div>
            ) : (
              <>
                {filteredTvChannels.slice(0, guideVisibleLimit).map((ch) => {
                  const info = resolveChannelInfo(ch);
                  const isTuned = ch.channelId === activeChannelId;
                  const isFav = favoriteChannelIds.has(ch.channelId);
                  const region = regionByChannelId.get(ch.channelId) || 'International';
                  const health = getChannelPlayoutHealth(ch.channelId);
                  return (
                    <div
                      key={ch.channelId}
                      onClick={() => {
                        tuneChannel(ch.channelId);
                        setLayoutMode('single');
                      }}
                      className={`px-4 py-3 grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-4 items-center cursor-pointer transition-colors ${
                        isTuned ? 'bg-red-950/20' : 'hover:bg-slate-900/70'
                      }`}
                    >
                      <div className="md:col-span-3 flex items-center gap-3 min-w-0">
                        <ResilientChannelLogo
                          logoUrl={ch.logoUrl}
                          alt={ch.channelName}
                          shortCode={ch.callSign}
                          className="w-14 h-10 rounded object-contain border border-slate-700/80 shrink-0 bg-black/80"
                          fallbackSize="md"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className={`font-mono text-xs font-bold tabular-nums shrink-0 ${isTuned ? 'text-red-400' : 'text-slate-400'}`}>
                              CH {ch.channelNumber}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500 truncate">{region}</span>
                          </div>
                          <div className="text-sm font-semibold text-white truncate">{ch.channelName}</div>
                        </div>
                      </div>
                      <div className="md:col-span-4 min-w-0">
                        <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                          NOW ({info.startTimeStr} – {info.endTimeStr})
                        </div>
                        <div className="text-xs font-semibold text-white truncate">{info.currentTitle}</div>
                      </div>
                      <div className="md:col-span-3 min-w-0">
                        <div className="text-[11px] font-mono text-slate-500">UP NEXT</div>
                        <div className="text-xs text-slate-300 truncate">{info.nextTitle}</div>
                      </div>
                      <div className="md:col-span-2 flex items-center gap-2 md:justify-end">
                        <ChannelStatusBadge
                          status={health.status}
                          rawHealth={health.rawHealth}
                          reason={health.reason}
                          compact
                        />
                        <button
                          type="button"
                          aria-label={isFav ? `Remove ${ch.channelName} from favorites` : `Favorite ${ch.channelName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavoriteChannel(ch.channelId);
                          }}
                          className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-rose-400"
                        >
                          <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-rose-500 text-rose-500' : ''}`} />
                        </button>
                        <span className={`text-xs font-semibold ${isTuned ? 'text-red-400' : 'text-slate-300'}`}>
                          {isTuned ? 'Watching' : 'Watch'}
                        </span>
                      </div>
                    </div>
                  );
                })}
                {filteredTvChannels.length > guideVisibleLimit && (
                  <div className="p-3 flex justify-center bg-slate-950/80">
                    <button
                      type="button"
                      onClick={() => setGuideVisibleLimit((n) => n + 60)}
                      className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-cyan-300"
                    >
                      Load More Channels ({filteredTvChannels.length - guideVisibleLimit} remaining)
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* BookKaaro Marketplace & IKSA Mart Ecosystem Section */}
        <BookKaaroEcosystemSection />
      </main>

      <footer className="border-t border-slate-800/80 bg-[#070a12] px-4 sm:px-8 py-5 text-xs text-slate-400">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2 text-slate-300 font-semibold">
            <span>© 2026 {operatorConfig?.operatorName || networkBranding.networkName}</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-500 font-normal">{networkBranding.tagline || 'Learn • Entertain • Enjoy'}</span>
            {(operatorConfig?.supportPhone || operatorConfig?.supportEmail) && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-400 font-normal text-[11px]">
                  Support: {operatorConfig.supportPhone || operatorConfig.supportEmail}
                </span>
              </>
            )}
          </div>
          <nav className="flex flex-wrap items-center gap-5" aria-label="Legal and Network Information">
            {([
              ['about', 'About'],
              ['privacy', 'Privacy Policy'],
              ['terms', 'Terms of Service'],
              ['dmca', 'DMCA & Copyright'],
            ] as Array<[LegalPageSlug, string]>).map(([slug, label]) => (
              <button
                key={slug}
                type="button"
                onClick={() => onNavigateLegal?.(slug)}
                className="text-slate-400 hover:text-white hover:underline transition-colors whitespace-nowrap"
              >
                {label}
              </button>
            ))}
          </nav>
        </div>
      </footer>
      <OfflineIndicator />

      {/* ===================================================================== */}
      {/* SUBSCRIBER SMARTCARD CAS LOGIN & AFFORDABLE BOUQUET PLANS MODAL        */}
      {/* ===================================================================== */}
      {isSubscriberModalOpen && (
        <div className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="w-full max-w-2xl bg-[#090d16] border border-slate-700 rounded-xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-cyan-400" />
                <h3 className="text-sm font-bold text-white">
                  Subscriber Smartcard Sign-In &amp; Budget Cable Packs
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsSubscriberModalOpen(false)}
                className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300"
                aria-label="Close subscriber modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              {subscriberSession ? (
                <div className="bg-emerald-950/30 border border-emerald-700/60 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                      <Unlock className="w-3.5 h-3.5" />
                      Active Tokenized Session · {subscriberSession.subscriber.displayName}
                    </div>
                    <div className="text-xs text-slate-300 mt-1 tabular-nums">
                      ID: <span className="font-mono text-white">{subscriberSession.subscriber.subscriberCode}</span> ·
                      Max Quality: <span className="font-mono text-cyan-300">{subscriberSession.maxHeight}p</span> ·
                      Devices: <span className="font-mono">{subscriberSession.subscriber.activeDevices.length}/{subscriberSession.subscriber.maxDevices}</span> ·
                      Expires: {new Date(subscriberSession.subscriber.expiresAt).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={signOutSubscriber}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-red-300 shrink-0"
                  >
                    Sign Out Screen
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSubscriberFormLogin();
                  }}
                  className="bg-slate-950 border border-slate-800 rounded-lg p-4 space-y-3"
                >
                  <div className="text-xs font-bold text-white">
                    Sign In with Subscriber Code, Smartcard ID, or Phone
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      placeholder="Subscriber / Smartcard ID"
                      value={subIdentifierDraft}
                      onChange={(e) => setSubIdentifierDraft(e.target.value)}
                      className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="password"
                      placeholder="4-digit PIN (1234)"
                      value={subPinDraft}
                      onChange={(e) => setSubPinDraft(e.target.value)}
                      className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                    />
                    <button
                      type="submit"
                      disabled={subAuthBusy}
                      className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-xs font-bold text-white"
                    >
                      {subAuthBusy ? 'Verifying...' : 'Unlock Channels'}
                    </button>
                  </div>

                  {subAuthError && (
                    <div className="bg-red-950/50 border border-red-700/60 rounded-lg p-2.5 text-xs text-red-200 space-y-1">
                      <div className="font-semibold">{subAuthError}</div>
                      {subDeviceConflictList.length > 0 && (
                        <div className="text-[11px] text-red-300/90">
                          Active screens: {subDeviceConflictList.map((d) => d.deviceName).join(', ')}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] text-slate-400 mr-1">Instant Demo Test (PIN 1234):</span>
                    {[
                      { code: 'DEMO-FAMILY-3003', label: 'Family ₹49 (720p)' },
                      { code: 'DEMO-SPORTS-2002', label: 'Cricket ₹99 (1080p)' },
                      { code: 'DEMO-HD-1001', label: 'All 100+ HD ₹149 (4K)' },
                    ].map((demo) => (
                      <button
                        key={demo.code}
                        type="button"
                        onClick={() => {
                          setSubIdentifierDraft(demo.code);
                          setSubPinDraft('1234');
                          void handleSubscriberFormLogin(demo.code, '1234');
                        }}
                        className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-cyan-300"
                      >
                        {demo.label}
                      </button>
                    ))}
                  </div>
                </form>
              )}

              {/* Affordable Bouquets Lineup */}
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Affordable Monthly Cable Bouquets
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {operatorPlatform.bouquets.map((bq) => (
                    <div
                      key={bq.id}
                      className="bg-slate-950/90 border border-slate-800 rounded-lg p-3.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white">{bq.name}</span>
                        <span className="text-xs font-bold text-emerald-400 tabular-nums">
                          {bq.monthlyPriceInr === 0
                            ? 'FREE'
                            : operatorPlatform.currencyPreference === 'USD'
                            ? `$${bq.monthlyPriceUsd.toFixed(2)}/mo`
                            : `₹${bq.monthlyPriceInr}/mo ($${bq.monthlyPriceUsd.toFixed(2)})`}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">{bq.tagline}</p>
                      <div className="text-[11px] font-mono text-slate-300 pt-1 tabular-nums">
                        Max Quality: {bq.maxResolution} · Up to {bq.maxDevices} {bq.maxDevices === 1 ? 'Screen' : 'Screens'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <ViewerQuickHelpModal
        isOpen={isHelpModalOpen}
        onClose={() => setIsHelpModalOpen(false)}
        networkName={networkBranding.networkName}
        onOpenSubscriberLogin={() => setIsSubscriberModalOpen(true)}
      />
    </div>
  );
};
