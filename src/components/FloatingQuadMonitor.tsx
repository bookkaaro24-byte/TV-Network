/**
 * FloatingQuadMonitor - Always-On-Top 4-Channel Live TV Floating Screen
 *
 * Displays all 4 primary Book Kaaro TV Network channels simultaneously in a
 * compact floating 2x2 grid that stays above settings, EPG editors, Ad Studio,
 * and control room drawers (`z-[90]`). Supports dragging, resizing (presets +
 * corner drag handle), minimizing to a floating dock bar, per-tile audio solo,
 * and closing/reopening cleanly.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  GripHorizontal,
  Maximize2,
  Minimize2,
  Minus,
  Radio,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useBroadcast } from '../context/BroadcastContext';
import { EPGSchedule } from '../types/broadcast';
import { DEFAULT_AD_VIDEO_URL, isInvalidOrSlateAdUrl } from '../data/adInventory';
import { buildYouTubeEmbedUrl } from '../services/streamAuditService';
import { extractYouTubeVideoId } from '../utils/youtube';
import { isHlsStreamUrl } from '../utils/streamUrl';
import {
  attachSmoothAbrStallGuard,
  createAdaptiveHlsConfig,
  createMediaErrorRecoveryHandler,
  resetVideoElementForHls,
} from '../utils/hlsConfig';
import { ChannelOnAirOverlays } from './ChannelOnAirOverlays';
import { ChannelStatusBadge } from './ChannelStatusBadge';

const QUAD_FLOAT_STORAGE_KEY = 'bookkaaro_quad_float_v1';

interface QuadFloatLayoutState {
  isMinimized: boolean;
  width: number;
  x: number;
  y: number;
}

interface FloatingQuadMonitorProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectMainChannel: (channelId: string) => void;
}

interface FloatingTileProps {
  channel: EPGSchedule;
  streamUrl: string;
  liveTitle: string;
  isMainActive: boolean;
  isAudioActive: boolean;
  directLiveStream: MediaStream | null;
  onToggleAudio: () => void;
  onPromoteMain: () => void;
}

const FloatingQuadTile: React.FC<FloatingTileProps> = ({
  channel,
  streamUrl,
  liveTitle,
  isMainActive,
  isAudioActive,
  directLiveStream,
  onToggleAudio,
  onPromoteMain,
}) => {
  const {
    channelLogo,
    onAirGraphic,
    adEngineCountdownSeconds,
    playout,
    reportChannelHealth,
    getChannelPlayoutHealth,
  } = useBroadcast();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const reportChannelHealthRef = useRef(reportChannelHealth);
  reportChannelHealthRef.current = reportChannelHealth;
  const [tileRecoverTick, setTileRecoverTick] = useState(0);
  const [isFallbackLoopActive, setIsFallbackLoopActive] = useState(false);

  const activeBreakForTile = isMainActive ? playout?.activeAdBreak ?? null : null;
  const activeAdStreamUrl = useMemo(() => {
    if (!activeBreakForTile) return '';
    const candidate = activeBreakForTile.adCreativeUrl || '';
    return isInvalidOrSlateAdUrl(candidate) ? DEFAULT_AD_VIDEO_URL : candidate;
  }, [activeBreakForTile]);

  const ytId = useMemo(() => {
    if (directLiveStream || activeBreakForTile) return null;
    return extractYouTubeVideoId(streamUrl);
  }, [directLiveStream, activeBreakForTile, streamUrl]);

  // Attach direct MediaStream (camera / screen share) or HLS / MP4 video pipeline
  useEffect(() => {
    const video = videoRef.current;
    if (activeBreakForTile) {
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {}
        hlsRef.current = null;
      }
      return;
    }

    if (directLiveStream && video) {
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {}
        hlsRef.current = null;
      }
      video.srcObject = directLiveStream;
      video.muted = !isAudioActive;
      video.play().catch(() => {});
      return () => {
        video.srcObject = null;
      };
    }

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
        reason: `YouTube feed · ${channel.channelName}`,
      });
      return;
    }

    if (!video || !streamUrl) return;

    video.dataset.tileFallback = '';
    setIsFallbackLoopActive(false);

    if (video.srcObject) {
      video.srcObject = null;
    }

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
      const hls = new Hls(createAdaptiveHlsConfig({ mode: 'mosaic', lowBandwidthMode: true }));
      hlsRef.current = hls;
      attachSmoothAbrStallGuard(hls, video);
      const engageFallback = (reason: string) => {
        hlsRef.current = null;
        if (video.dataset.tileFallback !== '1') {
          video.dataset.tileFallback = '1';
          setIsFallbackLoopActive(true);
          video.src = '/master_broadcast_feed.mp4';
          video.load();
          video.play().catch(() => {});
        }
        reportChannelHealthRef.current(channel.channelId, {
          status: 'ERROR',
          rawHealth: 'error',
          reason,
        });
      };
      const handleQuadMediaRecovery = createMediaErrorRecoveryHandler(() => {
        engageFallback(`HLS MSE reset recovery exhausted · ${channel.channelName}`);
      });
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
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
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          const isManifestErr =
            data.details === 'manifestLoadError' || data.details === 'manifestLoadTimeOut';
          if (isManifestErr && manifestRetries < 2) {
            manifestRetries += 1;
            if (retryTimer) clearTimeout(retryTimer);
            retryTimer = setTimeout(() => {
              try {
                if (hlsRef.current === hls) hls.startLoad();
              } catch {}
            }, 900 * manifestRetries);
            return;
          }
          if (!isManifestErr && data.details !== 'manifestParsingError' && fatalNetworkRetries < 3) {
            fatalNetworkRetries += 1;
            if (hls.levels?.length) {
              hls.nextLoadLevel = 0;
              hls.nextLevel = 0;
            }
            if (retryTimer) clearTimeout(retryTimer);
            retryTimer = setTimeout(() => {
              try {
                if (hlsRef.current === hls) hls.startLoad();
              } catch {}
            }, 800 * fatalNetworkRetries);
            return;
          }
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          handleQuadMediaRecovery(hls, video, data.details);
          return;
        }
        try { hls.destroy(); } catch {}
        engageFallback(data.details || 'HLS stream error');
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
    };
  }, [streamUrl, ytId, directLiveStream, activeBreakForTile, channel.channelId, channel.channelName, tileRecoverTick]);

  // Restore primary feed automatically when online after a temporary dip
  useEffect(() => {
    if (ytId || directLiveStream || !isFallbackLoopActive) return;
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
  }, [ytId, directLiveStream, isFallbackLoopActive]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = !isAudioActive;
    }
  }, [isAudioActive]);

  const health = getChannelPlayoutHealth(channel.channelId);
  const isLBarActive = Boolean(isMainActive && onAirGraphic?.isActive && onAirGraphic.mode === 'l_bar');

  return (
    <div
      className={`group relative aspect-video bg-black rounded-lg overflow-hidden border transition-colors ${
        isMainActive
          ? 'border-red-500/90'
          : isAudioActive
          ? 'border-blue-500/80'
          : 'border-slate-800 hover:border-slate-600'
      }`}
    >
      {/* Underlying live program video/iframe */}
      <div
        className={`w-full h-full transition-all duration-500 ease-out ${
          isLBarActive
            ? 'origin-top-right scale-[0.80] translate-x-[9%] -translate-y-[8%] rounded overflow-hidden ring-1 ring-blue-500/60'
            : 'scale-100 translate-x-0 translate-y-0'
        }`}
      >
        {ytId ? (
          <iframe
            key={`float-yt-${channel.channelId}-${ytId}-${isAudioActive ? 'snd' : 'mute'}`}
            src={buildYouTubeEmbedUrl(ytId, {
              autoplay: true,
              mute: !isAudioActive,
              controls: false,
              playsinline: true,
              useNoCookie: false,
            })}
            referrerPolicy="strict-origin-when-cross-origin"
            className="w-full h-full border-0 pointer-events-none"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            title={`Float CH ${channel.channelNumber}`}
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
                setIsFallbackLoopActive(true);
                v.src = '/master_broadcast_feed.mp4';
                v.load();
                v.play().catch(() => {});
                return;
              }
              reportChannelHealth(channel.channelId, {
                status: 'ERROR',
                rawHealth: 'error',
                reason: `Playback error · ${channel.channelName}`,
              });
            }}
          />
        )}
      </div>

      {/* Active Commercial Break Layer on Active Channel */}
      {activeBreakForTile && (
        <div className="absolute inset-0 z-20 bg-black flex flex-col justify-between">
          <video
            key={`float-ad-${channel.channelId}-${activeBreakForTile.id}`}
            src={activeAdStreamUrl}
            poster={activeBreakForTile.thumbnailUrl || '/ads/ad_google_cloud.png'}
            className="absolute inset-0 w-full h-full object-contain bg-black"
            autoPlay
            loop
            muted={!isAudioActive}
            playsInline
            onLoadedData={(e) => {
              const vid = e.currentTarget;
              vid.play().catch(() => {
                vid.muted = true;
                vid.play().catch(() => {});
              });
            }}
            onError={(e) => {
              const vid = e.currentTarget;
              if (vid.dataset.adFallbackApplied !== '1') {
                vid.dataset.adFallbackApplied = '1';
                vid.src = DEFAULT_AD_VIDEO_URL;
                vid.load();
                vid.play().catch(() => {
                  vid.muted = true;
                  vid.play().catch(() => {});
                });
              }
            }}
          />
          <div className="relative z-10 flex items-center justify-end p-1.5 bg-gradient-to-b from-black/80 to-transparent">
            <span className="px-1.5 py-0.5 rounded bg-black/80 border border-white/15 text-amber-300 font-mono text-[9px] font-bold tabular-nums">
              Ad · 0:{playout.adTimeRemainingSeconds < 10 ? '0' : ''}
              {playout.adTimeRemainingSeconds}
            </span>
          </div>
        </div>
      )}

      {/* Channel On-Air Overlays (active channel shows manual overlays/graphics without duplicate top-left logo) */}
      {isMainActive && (
        <ChannelOnAirOverlays
          channelLogo={{ ...channelLogo, enabled: false, showClock: false }}
          channelNumber={channel.channelNumber}
          callSign={channel.callSign}
          onAirGraphic={onAirGraphic}
          adEngineCountdownSeconds={adEngineCountdownSeconds}
          isMiniPreview
        />
      )}

      {/* Top-Left Simple Channel Logo + CH# */}
      <div className="absolute top-1.5 left-1.5 z-30 flex items-center gap-1 pointer-events-none max-w-[72%]">
        {channel.logoUrl && (
          <img
            src={channel.logoUrl}
            alt={channel.channelName}
            className="h-5 w-auto max-w-[50px] rounded object-contain bg-black/75 border border-white/20 shrink-0"
          />
        )}
        <div className="flex items-center gap-1 bg-black/75 backdrop-blur-sm border border-white/15 rounded px-1.5 py-0.5 text-[10px] min-w-0">
          <span className="font-mono font-bold text-red-400 tabular-nums shrink-0">
            {channel.channelNumber}
          </span>
          <ChannelStatusBadge
            status={health.status}
            rawHealth={health.rawHealth}
            reason={health.reason}
            compact
            dotOnly
          />
          {isMainActive && (
            <span className="font-mono font-bold text-[9px] text-amber-300 uppercase shrink-0">
              MAIN
            </span>
          )}
        </div>
      </div>

      {/* Bottom Bar: Program title + Mute/Watch hover & compact controls */}
      <div className="absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-2 py-1.5 flex items-center justify-between gap-1.5">
        <div className="min-w-0">
          <div className="text-[10px] font-bold text-white truncate leading-tight">
            {channel.channelName}
          </div>
          <div className="text-[9px] text-slate-300 truncate leading-tight">
            {activeBreakForTile ? activeBreakForTile.title : liveTitle}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleAudio}
            title={isAudioActive ? 'Mute tile audio' : 'Listen to this channel'}
            className={`p-1 rounded border transition-colors ${
              isAudioActive
                ? 'bg-red-600 border-red-500 text-white'
                : 'bg-slate-900/90 border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            {isAudioActive ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
          </button>

          <button
            type="button"
            onClick={onPromoteMain}
            title={`Switch main TV screen to CH ${channel.channelNumber}`}
            className={`px-1.5 py-0.5 rounded text-[9px] font-bold transition-colors whitespace-nowrap shrink-0 ${
              isMainActive
                ? 'bg-red-600 text-white'
                : 'bg-white text-slate-950 hover:bg-slate-200'
            }`}
          >
            {isMainActive ? 'ON MAIN' : 'WATCH'}
          </button>
        </div>
      </div>
    </div>
  );
};

export const FloatingQuadMonitor: React.FC<FloatingQuadMonitorProps> = ({
  isOpen,
  onClose,
  onSelectMainChannel,
}) => {
  const {
    channels,
    activeChannelId,
    channelAssignments,
    isLiveStudioBroadcasting,
    liveStudioStream,
    liveStudioChannelId,
    isLiveLoopbackActive,
    isScreenSharing,
    screenShareStream,
    playout,
    getChannelPlayoutHealth,
  } = useBroadcast();

  const tvChannels = useMemo(() => channels.slice(0, 4), [channels]);
  const [audioChannelId, setAudioChannelId] = useState<string>('');

  const [layout, setLayout] = useState<QuadFloatLayoutState>(() => {
    if (typeof window === 'undefined') {
      return { isMinimized: false, width: 560, x: 24, y: 80 };
    }
    const defaultWidth = Math.min(560, Math.max(360, window.innerWidth - 32));
    const estimatedHeight = Math.round(defaultWidth * 0.5625) + 74;
    const defaultX = Math.max(12, window.innerWidth - defaultWidth - 18);
    const defaultY = Math.max(72, window.innerHeight - estimatedHeight - 18);
    try {
      const saved = localStorage.getItem(QUAD_FLOAT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        const w = Math.min(
          Math.max(340, Number(parsed.width) || defaultWidth),
          Math.max(340, window.innerWidth - 24)
        );
        const x = Math.min(Math.max(8, Number(parsed.x) ?? defaultX), Math.max(8, window.innerWidth - w - 8));
        const y = Math.min(Math.max(8, Number(parsed.y) ?? defaultY), Math.max(8, window.innerHeight - 64));
        return {
          isMinimized: Boolean(parsed.isMinimized),
          width: w,
          x,
          y,
        };
      }
    } catch {}
    return {
      isMinimized: false,
      width: defaultWidth,
      x: defaultX,
      y: defaultY,
    };
  });

  // Persist layout state
  useEffect(() => {
    try {
      localStorage.setItem(QUAD_FLOAT_STORAGE_KEY, JSON.stringify(layout));
    } catch {}
  }, [layout]);

  // Clamp window position & size on viewport resize
  useEffect(() => {
    const onWinResize = () => {
      setLayout((prev) => {
        const maxAllowedW = Math.max(320, window.innerWidth - 16);
        const nextW = Math.min(prev.width, maxAllowedW);
        const maxX = Math.max(8, window.innerWidth - (prev.isMinimized ? 300 : nextW) - 8);
        const maxY = Math.max(8, window.innerHeight - 56);
        return {
          ...prev,
          width: nextW,
          x: Math.min(Math.max(8, prev.x), maxX),
          y: Math.min(Math.max(8, prev.y), maxY),
        };
      });
    };
    window.addEventListener('resize', onWinResize);
    return () => window.removeEventListener('resize', onWinResize);
  }, []);

  // Drag-to-move handler
  const dragOriginRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeOriginRef = useRef<{ startX: number; origW: number } | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isResizing, setIsResizing] = useState<boolean>(false);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragOriginRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: layout.x,
      origY: layout.y,
    };
    setIsDragging(true);
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    resizeOriginRef.current = {
      startX: e.clientX,
      origW: layout.width,
    };
    setIsResizing(true);
  };

  useEffect(() => {
    if (!isDragging && !isResizing) return;

    const onPointerMove = (e: PointerEvent) => {
      if (isDragging && dragOriginRef.current) {
        const dx = e.clientX - dragOriginRef.current.startX;
        const dy = e.clientY - dragOriginRef.current.startY;
        setLayout((prev) => {
          const boxWidth = prev.isMinimized ? 340 : prev.width;
          const maxX = Math.max(8, window.innerWidth - Math.min(boxWidth, window.innerWidth - 16) - 8);
          const maxY = Math.max(8, window.innerHeight - 52);
          return {
            ...prev,
            x: Math.min(Math.max(8, dragOriginRef.current!.origX + dx), maxX),
            y: Math.min(Math.max(8, dragOriginRef.current!.origY + dy), maxY),
          };
        });
      } else if (isResizing && resizeOriginRef.current) {
        const dx = e.clientX - resizeOriginRef.current.startX;
        setLayout((prev) => {
          const maxAllowedW = Math.min(1080, Math.max(340, window.innerWidth - prev.x - 8));
          const nextW = Math.min(Math.max(340, resizeOriginRef.current!.origW + dx), maxAllowedW);
          return { ...prev, width: nextW };
        });
      }
    };

    const onPointerUp = () => {
      dragOriginRef.current = null;
      resizeOriginRef.current = null;
      setIsDragging(false);
      setIsResizing(false);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [isDragging, isResizing]);

  const applyPresetSize = useCallback((targetWidth: number) => {
    setLayout((prev) => {
      const clampedW = Math.min(Math.max(340, targetWidth), Math.max(340, window.innerWidth - 16));
      const maxX = Math.max(8, window.innerWidth - clampedW - 8);
      return {
        ...prev,
        isMinimized: false,
        width: clampedW,
        x: Math.min(Math.max(8, prev.x), maxX),
      };
    });
  }, []);

  const resolveTileChannel = useCallback(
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

      const rawUrl = currentSlot?.streamUrl || '/master_broadcast_feed.mp4';
      const isLivePipe =
        rawUrl === 'stream://screen_live_stream' ||
        rawUrl === 'live-pipe' ||
        rawUrl.includes('screen_live_stream');

      return {
        streamUrl: isLivePipe
          ? isLiveLoopbackActive
            ? '/api/stream/youtube/loopback/live.m3u8'
            : '/master_broadcast_feed.mp4'
          : rawUrl,
        isLivePipe,
        liveTitle: currentSlot?.title || ch.channelName,
      };
    },
    [channelAssignments, isLiveLoopbackActive]
  );

  if (!isOpen || tvChannels.length === 0) return null;

  // =========================================================================
  // MINIMIZED FLOATING DOCK BAR (Always on Top z-[90], keeps all 4 channels visible)
  // =========================================================================
  if (layout.isMinimized) {
    return (
      <div
        role="region"
        aria-label="Minimized 4-Channel Live Dock"
        style={{ left: `${layout.x}px`, top: `${layout.y}px` }}
        className="fixed z-[90] max-w-[calc(100vw-16px)] bg-slate-950/95 backdrop-blur-md border border-slate-700/90 rounded-xl shadow-2xl select-none"
      >
        <div
          onPointerDown={handleHeaderPointerDown}
          className="px-2.5 py-2 flex items-center gap-2 cursor-grab active:cursor-grabbing flex-wrap sm:flex-nowrap"
        >
          <div className="flex items-center gap-1.5 text-xs font-bold text-white whitespace-nowrap shrink-0">
            <GripHorizontal className="w-3.5 h-3.5 text-slate-500" />
            <Tv className="w-3.5 h-3.5 text-red-400" />
            <span>4-CH Live</span>
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            {tvChannels.map((ch) => {
              const health = getChannelPlayoutHealth(ch.channelId);
              const isMain = ch.channelId === activeChannelId;
              return (
                <button
                  key={ch.channelId}
                  type="button"
                  onClick={() => onSelectMainChannel(ch.channelId)}
                  title={`${ch.channelName} (${health.status}) — Click to switch main player`}
                  className={`px-2 py-1 rounded-md text-[10px] font-mono font-bold flex items-center gap-1 border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    isMain
                      ? 'bg-red-600 border-red-500 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <ChannelStatusBadge
                    status={health.status}
                    rawHealth={health.rawHealth}
                    reason={health.reason}
                    isOnRedSurface={isMain}
                    dotOnly
                  />
                  <span>{ch.channelNumber}</span>
                </button>
              );
            })}
          </div>

          {playout?.activeAdBreak && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-mono font-black text-[10px] whitespace-nowrap shrink-0 tabular-nums">
              AD 0:{playout.adTimeRemainingSeconds < 10 ? '0' : ''}
              {playout.adTimeRemainingSeconds}
            </span>
          )}

          <div className="flex items-center gap-1 pl-1 border-l border-slate-800 shrink-0">
            <button
              type="button"
              onClick={() => setLayout((prev) => ({ ...prev, isMinimized: false }))}
              className="p-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 hover:text-white transition-colors"
              title="Restore 4-View Live Screen"
              aria-label="Restore 4-View Live Screen"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-md bg-slate-900 hover:bg-red-900/60 border border-slate-700 text-slate-400 hover:text-red-300 transition-colors"
              title="Close 4-View Floating Screen"
              aria-label="Close 4-View Floating Screen"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // EXPANDED FLOATING 4-CHANNEL MONITOR (Always on Front z-[90])
  // =========================================================================
  return (
    <div
      role="region"
      aria-label="4-Channel Floating Live Monitor"
      style={{
        left: `${layout.x}px`,
        top: `${layout.y}px`,
        width: `${layout.width}px`,
      }}
      className="fixed z-[90] bg-slate-950/95 backdrop-blur-md border border-slate-700/90 rounded-xl shadow-2xl overflow-hidden flex flex-col select-none"
    >
      {/* Draggable Title & Control Bar */}
      <div
        onPointerDown={handleHeaderPointerDown}
        className="px-3 py-2 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-4 h-4 text-slate-500 shrink-0" />
          <Radio className="w-3.5 h-3.5 text-red-500 shrink-0" />
          <span className="text-xs font-bold text-white truncate">
            4-Channel Live Monitor
          </span>
          <span className="hidden sm:inline text-[10px] font-mono text-slate-400 whitespace-nowrap tabular-nums">
            · {tvChannels.length} Feeds
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Size Presets */}
          <div className="flex items-center bg-slate-900 border border-slate-800 rounded-md p-0.5 text-[10px] font-mono">
            {[
              { label: 'S', w: 420 },
              { label: 'M', w: 600 },
              { label: 'L', w: 820 },
            ].map((preset) => {
              const isSelected = Math.abs(layout.width - preset.w) <= 35;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyPresetSize(preset.w)}
                  className={`px-1.5 py-0.5 rounded transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-blue-600 text-white font-bold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                  title={`Resize to ${preset.w}px wide`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Mute active tile if any */}
          {audioChannelId && (
            <button
              type="button"
              onClick={() => setAudioChannelId('')}
              className="px-2 py-1 rounded-md bg-red-600/20 border border-red-500/50 text-red-300 hover:text-white text-[10px] font-bold flex items-center gap-1 whitespace-nowrap"
              title="Mute floating monitor audio"
            >
              <VolumeX className="w-3 h-3" />
              <span>Mute</span>
            </button>
          )}

          {/* Minimize */}
          <button
            type="button"
            onClick={() => setLayout((prev) => ({ ...prev, isMinimized: true }))}
            className="p-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white transition-colors"
            title="Minimize 4-View Screen"
            aria-label="Minimize 4-View Screen"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          {/* Close */}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md bg-slate-900 hover:bg-red-900/60 border border-slate-700 text-slate-300 hover:text-red-300 transition-colors"
            title="Close 4-View Floating Screen"
            aria-label="Close 4-View Floating Screen"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 2x2 Quad Live Grid */}
      <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-[#050810]">
        {tvChannels.map((ch) => {
          const info = resolveTileChannel(ch);
          const isMain = ch.channelId === activeChannelId;
          const matchesLiveTile = Boolean(
            (liveStudioChannelId && liveStudioChannelId === ch.channelId) || info.isLivePipe
          );
          const tileDirectLive =
            matchesLiveTile &&
            ((isScreenSharing && screenShareStream) || (isLiveStudioBroadcasting && liveStudioStream))
              ? isScreenSharing && screenShareStream
                ? screenShareStream
                : liveStudioStream
              : null;

          return (
            <FloatingQuadTile
              key={ch.channelId}
              channel={ch}
              streamUrl={info.streamUrl}
              liveTitle={info.liveTitle}
              isMainActive={isMain}
              isAudioActive={audioChannelId === ch.channelId}
              directLiveStream={tileDirectLive}
              onToggleAudio={() =>
                setAudioChannelId((prev) => (prev === ch.channelId ? '' : ch.channelId))
              }
              onPromoteMain={() => onSelectMainChannel(ch.channelId)}
            />
          );
        })}
      </div>

      {/* Footer Status & Corner Drag-to-Resize Handle */}
      <div className="px-2.5 py-1 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-[10px] font-mono text-slate-400">
        <span className="truncate">
          Always On Front · Drag title to move · {Math.round(layout.width)}px
        </span>
        <div
          onPointerDown={handleResizePointerDown}
          title="Drag corner to resize 4-view screen"
          className="flex items-center gap-1 text-slate-300 hover:text-white cursor-nwse-resize pl-3 py-0.5 shrink-0"
        >
          <Minimize2 className="w-3 h-3 rotate-90 text-slate-400" />
          <span>Resize</span>
        </div>
      </div>
    </div>
  );
};

export default FloatingQuadMonitor;
