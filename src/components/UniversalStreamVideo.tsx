/**
 * UniversalStreamVideo - Unified Live Player for Switchers, MultiView, Previews & Channel Tiles
 * Handles:
 *  - Live MediaStream (`srcObject` for Screen Share / Webcam)
 *  - HLS streams (`.m3u8` and `/api/proxy/hls?url=...`) via Hls.js with automatic CORS proxy fallback
 *  - Direct MP4/WebM media files
 *  - YouTube Live / Video embeds
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { extractYouTubeVideoId } from '../utils/youtube';
import { buildYouTubeEmbedUrl } from '../services/streamAuditService';
import { buildHlsProxyUrl, buildMediaProxyUrl, isHlsStreamUrl, unwrapHlsProxyUrl } from '../utils/streamUrl';
import {
  attachSmoothAbrStallGuard,
  createAdaptiveHlsConfig,
  createMediaErrorRecoveryHandler,
  detectNetworkSpeedTier,
  resetVideoElementForHls,
  resolveAutoLevelCapByHeight,
} from '../utils/hlsConfig';

export interface UniversalStreamVideoProps {
  streamUrl: string;
  mediaStream?: MediaStream | null;
  muted?: boolean;
  controls?: boolean;
  autoPlay?: boolean;
  loop?: boolean;
  objectFit?: 'cover' | 'contain' | 'fill' | 'none' | 'scale-down';
  className?: string;
  title?: string;
  fallbackUrl?: string;
  autoRetryProxyOnError?: boolean;
  maxQualityHeight?: number;
  lowBandwidthMode?: boolean;
  onPlaying?: () => void;
  onStreamError?: (reason: string) => void;
}

export const UniversalStreamVideo: React.FC<UniversalStreamVideoProps> = React.memo(({
  streamUrl,
  mediaStream,
  muted = true,
  controls = false,
  autoPlay = true,
  loop = true,
  objectFit,
  className = 'w-full h-full object-cover',
  title = 'Broadcast Monitor Feed',
  fallbackUrl = '/master_broadcast_feed.mp4',
  autoRetryProxyOnError = true,
  maxQualityHeight = 0,
  lowBandwidthMode = false,
  onPlaying,
  onStreamError,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [resolvedUrl, setResolvedUrl] = useState<string>(streamUrl || fallbackUrl);
  const [recoveryEpoch, setRecoveryEpoch] = useState<number>(0);
  const [detectedSlowNet, setDetectedSlowNet] = useState<boolean>(() => detectNetworkSpeedTier() === 'slow');
  const proxyTriedRef = useRef<boolean>(false);
  const mediaFallbackTriedRef = useRef<boolean>(false);
  const directRetryCountRef = useRef<number>(0);
  const onPlayingRef = useRef(onPlaying);
  const onStreamErrorRef = useRef(onStreamError);
  onPlayingRef.current = onPlaying;
  onStreamErrorRef.current = onStreamError;

  useEffect(() => {
    proxyTriedRef.current = false;
    mediaFallbackTriedRef.current = false;
    directRetryCountRef.current = 0;
    setResolvedUrl(streamUrl || fallbackUrl);
  }, [streamUrl, fallbackUrl]);

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const conn = (navigator as any).connection;
    if (!conn || typeof conn.addEventListener !== 'function') return;
    const onConnChange = () => setDetectedSlowNet(detectNetworkSpeedTier() === 'slow');
    conn.addEventListener('change', onConnChange);
    return () => conn.removeEventListener('change', onConnChange);
  }, []);

  const ytId = useMemo(() => {
    if (mediaStream) return null;
    return extractYouTubeVideoId(resolvedUrl);
  }, [mediaStream, resolvedUrl]);

  const effectiveLowBandwidth = lowBandwidthMode || detectedSlowNet;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || ytId) return;

    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {}
      hlsRef.current = null;
    }

    if (mediaStream) {
      video.removeAttribute('src');
      if (video.srcObject !== mediaStream) {
        video.srcObject = mediaStream;
      }
      video.muted = muted;
      video.play().catch(() => {
        video.muted = true;
        video.play().catch(() => {});
      });
      return () => {
        if (video.srcObject === mediaStream) {
          video.srcObject = null;
        }
      };
    }

    if (video.srcObject) {
      video.srcObject = null;
    }

    const activeSrc =
      !resolvedUrl ||
      resolvedUrl.startsWith('live-pipe') ||
      resolvedUrl.startsWith('stream://') ||
      resolvedUrl.startsWith('webcam://') ||
      resolvedUrl.startsWith('screen://')
        ? fallbackUrl
        : resolvedUrl;

    const isHls = isHlsStreamUrl(activeSrc);
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    if (isHls && Hls.isSupported()) {
      resetVideoElementForHls(video);
      const hls = new Hls(
        createAdaptiveHlsConfig({
          mode: 'preview',
          maxHeightCap: maxQualityHeight,
          lowBandwidthMode: effectiveLowBandwidth,
        })
      );
      hlsRef.current = hls;
      attachSmoothAbrStallGuard(hls, video);
      const handleMediaRecovery = createMediaErrorRecoveryHandler(() => {
        hlsRef.current = null;
        onStreamErrorRef.current?.('HLS MediaSource error after recovery attempts');
        if (activeSrc !== fallbackUrl) {
          setResolvedUrl(fallbackUrl);
        }
      });
      let fatalNetworkRetries = 0;
      let manifestRetries = 0;
      hls.loadSource(activeSrc);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        const effCap = maxQualityHeight > 0 ? maxQualityHeight : effectiveLowBandwidth ? 480 : 0;
        if (effCap > 0 && hls.levels?.length) {
          hls.autoLevelCapping = resolveAutoLevelCapByHeight(hls.levels, effCap);
        }
        video.muted = muted;
        video.play().catch(() => {
          video.muted = true;
          video.play().catch(() => {});
        });
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (!data?.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          handleMediaRecovery(hls, video, data.details);
          return;
        }
        if (
          data.details === 'manifestParsingError' &&
          !mediaFallbackTriedRef.current &&
          activeSrc.startsWith('/api/proxy/hls') &&
          !activeSrc.includes('mode=media')
        ) {
          mediaFallbackTriedRef.current = true;
          try {
            hls.destroy();
          } catch {}
          hlsRef.current = null;
          setResolvedUrl(buildMediaProxyUrl(unwrapHlsProxyUrl(activeSrc)));
          return;
        }
        if (
          autoRetryProxyOnError &&
          !proxyTriedRef.current &&
          activeSrc.startsWith('http') &&
          !activeSrc.startsWith('/api/proxy/hls')
        ) {
          proxyTriedRef.current = true;
          try {
            hls.destroy();
          } catch {}
          hlsRef.current = null;
          setResolvedUrl(buildHlsProxyUrl(activeSrc));
          return;
        }
        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          (data.details === 'manifestLoadError' || data.details === 'manifestLoadTimeOut') &&
          manifestRetries < 3
        ) {
          manifestRetries += 1;
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            try {
              if (hlsRef.current === hls) hls.startLoad();
            } catch {}
          }, 900 * manifestRetries);
          return;
        }
        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          data.details !== 'manifestLoadError' &&
          data.details !== 'manifestLoadTimeOut' &&
          data.details !== 'manifestParsingError' &&
          fatalNetworkRetries < 4
        ) {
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
        onStreamErrorRef.current?.(data.details || 'HLS stream playback error');
        if (activeSrc !== fallbackUrl) {
          try {
            hls.destroy();
          } catch {}
          hlsRef.current = null;
          setResolvedUrl(fallbackUrl);
        }
      });
    } else {
      video.src = activeSrc;
      video.muted = muted;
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
  }, [resolvedUrl, mediaStream, ytId, fallbackUrl, autoRetryProxyOnError, effectiveLowBandwidth, recoveryEpoch]);

  // If temporarily on fallback loop, automatically try restoring streamUrl on online or periodically
  useEffect(() => {
    if (!streamUrl || streamUrl === fallbackUrl || resolvedUrl !== fallbackUrl) return;
    const attemptRestore = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      proxyTriedRef.current = false;
      mediaFallbackTriedRef.current = false;
      directRetryCountRef.current = 0;
      setResolvedUrl(streamUrl);
      setRecoveryEpoch((e) => e + 1);
    };
    window.addEventListener('online', attemptRestore);
    const timer = setInterval(attemptRestore, 18000);
    return () => {
      window.removeEventListener('online', attemptRestore);
      clearInterval(timer);
    };
  }, [streamUrl, fallbackUrl, resolvedUrl]);

  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls || !hls.levels || hls.levels.length === 0) return;
    const effCap = maxQualityHeight > 0 ? maxQualityHeight : effectiveLowBandwidth ? 480 : 0;
    hls.autoLevelCapping = effCap > 0 ? resolveAutoLevelCapByHeight(hls.levels, effCap) : -1;
    if (maxQualityHeight > 0) {
      hls.currentLevel = resolveAutoLevelCapByHeight(hls.levels, maxQualityHeight);
    } else {
      hls.currentLevel = -1;
    }
  }, [maxQualityHeight, effectiveLowBandwidth]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  if (ytId) {
    return (
      <iframe
        key={`usv-yt-${ytId}-${muted ? 'm' : 'u'}`}
        src={buildYouTubeEmbedUrl(ytId, {
          autoplay: true,
          mute: muted,
          controls,
          playsinline: true,
          useNoCookie: false,
        })}
        referrerPolicy="strict-origin-when-cross-origin"
        className="w-full h-full border-0"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        title={title}
      />
    );
  }

  const computedFitClass = objectFit
    ? objectFit === 'contain'
      ? 'object-contain'
      : objectFit === 'fill'
      ? 'object-fill'
      : objectFit === 'none'
      ? 'object-none'
      : objectFit === 'scale-down'
      ? 'object-scale-down'
      : 'object-cover'
    : '';

  return (
    <video
      ref={videoRef}
      className={`${className} ${computedFitClass}`.trim()}
      autoPlay={autoPlay}
      loop={loop}
      muted={muted}
      controls={controls}
      playsInline
      onPlaying={() => onPlayingRef.current?.()}
      onError={() => {
        if (resolvedUrl !== fallbackUrl) {
          onStreamErrorRef.current?.('Media decode fallback engaged');
          setResolvedUrl(fallbackUrl);
        }
      }}
    />
  );
});

export default UniversalStreamVideo;
