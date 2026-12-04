/**
 * Shared Adaptive Low-Bandwidth HLS Configuration & Smooth Recovery Helpers
 * Ensures fast startup, minimal stalling, and steady playback even on slow connections.
 */

import Hls, { HlsConfig } from 'hls.js';

export type NetworkSpeedTier = 'slow' | 'moderate' | 'fast';

export interface AdaptiveHlsOptions {
  /** 'single' for primary TVPlayer, 'mosaic' for 4-CH grid tiles, 'preview' for card previews/ad spots */
  mode?: 'single' | 'mosaic' | 'preview';
  /** Optional max video height cap (e.g. 360, 480, 720, 1080; 0 = adaptive auto) */
  maxHeightCap?: number;
  /** Force low-bitrate startup/ABR bias */
  lowBandwidthMode?: boolean;
}

export function isUltraSlowConnection(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as any;
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
  if (!conn) return false;
  if (conn.saveData) return true;
  const eff = String(conn.effectiveType || '').toLowerCase();
  if (eff === 'slow-2g' || eff === '2g') return true;
  const dl = Number(conn.downlink);
  if (Number.isFinite(dl) && dl > 0 && dl < 1.2) return true;
  const rtt = Number(conn.rtt);
  if (Number.isFinite(rtt) && rtt > 650) return true;
  return false;
}

export function detectNetworkSpeedTier(): NetworkSpeedTier {
  if (typeof navigator === 'undefined') return 'moderate';
  const nav = navigator as any;
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
  if (!conn) return 'moderate';
  if (conn.saveData) return 'slow';
  const eff = String(conn.effectiveType || '').toLowerCase();
  if (eff === 'slow-2g' || eff === '2g' || eff === '3g') return 'slow';
  const rtt = Number(conn.rtt);
  if (Number.isFinite(rtt) && rtt > 450) return 'slow';
  const dl = Number(conn.downlink);
  if (Number.isFinite(dl) && dl > 0) {
    if (dl < 3.5) return 'slow';
    if (dl < 8) return 'moderate';
    return 'fast';
  }
  return 'moderate';
}

export function createAdaptiveHlsConfig(options: AdaptiveHlsOptions = {}): Partial<HlsConfig> {
  const { mode = 'single', maxHeightCap = 0, lowBandwidthMode = false } = options;
  const speedTier = lowBandwidthMode || isUltraSlowConnection() ? 'slow' : detectNetworkSpeedTier();
  const isSlow = speedTier === 'slow';
  const isMosaicOrPreview = mode === 'mosaic' || mode === 'preview';

  // Favor deep live buffer cushion & conservative initial ABR on weak/mobile links
  const maxBufferLength =
    isSlow ? 60 : mode === 'single' ? 36 : 20;
  const maxMaxBufferLength =
    isSlow ? 150 : mode === 'single' ? 90 : 45;

  // Ultra-conservative startup estimate ensures immediate first frame even on 2G/3G links
  const abrEwmaDefaultEstimate = isSlow
    ? 180_000
    : mode === 'mosaic'
    ? 320_000
    : 480_000;

  // Fast downward step-down on congestion, cautious step-up when stable
  const abrBandWidthFactor = isSlow ? 0.55 : 0.7;
  const abrBandWidthUpFactor = isSlow ? 0.42 : 0.55;

  const autoLevelCapping =
    maxHeightCap > 0 ? -1 : undefined; // Height capping is applied on MANIFEST_PARSED when levels are known

  return {
    enableWorker: true,
    lowLatencyMode: false,
    startLevel: isSlow || lowBandwidthMode || isMosaicOrPreview ? 0 : -1,
    capLevelToPlayerSize: isMosaicOrPreview || isSlow,
    abrEwmaDefaultEstimate,
    abrBandWidthFactor,
    abrBandWidthUpFactor,
    abrEwmaFastLive: isSlow ? 2.0 : 2.8,
    abrEwmaSlowLive: isSlow ? 12.0 : 9.0,
    liveSyncDurationCount: isSlow ? 6 : 4,
    liveMaxLatencyDurationCount: isSlow ? 18 : 12,
    maxBufferLength,
    maxMaxBufferLength,
    maxBufferSize: mode === 'single' ? 75 * 1000 * 1000 : 28 * 1000 * 1000,
    backBufferLength: mode === 'single' ? 45 : 12,
    maxBufferHole: 2.0,
    highBufferWatchdogPeriod: 2,
    nudgeOffset: 0.25,
    nudgeMaxRetry: 20,
    fragLoadingMaxRetry: 12,
    fragLoadingRetryDelay: 700,
    fragLoadingMaxRetryTimeout: 45000,
    manifestLoadingMaxRetry: 8,
    manifestLoadingRetryDelay: 900,
    levelLoadingMaxRetry: 10,
    levelLoadingRetryDelay: 800,
    appendErrorMaxRetry: 10,
    ...(autoLevelCapping !== undefined ? { autoLevelCapping } : {}),
    xhrSetup: (xhr) => {
      xhr.withCredentials = false;
    },
  };
}

/**
 * Compute Hls.js autoLevelCapping index for a requested max video height (e.g. 480, 720, 1080)
 * or return -1 for uncapped ABR.
 */
export function resolveAutoLevelCapByHeight(
  levels: Array<{ height?: number; bitrate?: number }>,
  maxHeight: number
): number {
  if (!maxHeight || maxHeight <= 0 || !levels || levels.length === 0) return -1;
  let bestCapIdx = -1;
  let bestHeight = -1;
  levels.forEach((lvl, idx) => {
    const h = Number(lvl?.height || 0);
    if (h > 0 && h <= maxHeight && h >= bestHeight) {
      bestHeight = h;
      bestCapIdx = idx;
    }
  });
  if (bestCapIdx >= 0) return bestCapIdx;
  // If every level is taller than maxHeight, cap to lowest-bitrate/smallest variant
  let lowestIdx = 0;
  let lowestMetric = Number.POSITIVE_INFINITY;
  levels.forEach((lvl, idx) => {
    const metric = Number(lvl?.height || 0) || Number(lvl?.bitrate || 0);
    if (metric > 0 && metric < lowestMetric) {
      lowestMetric = metric;
      lowestIdx = idx;
    }
  });
  return lowestIdx;
}

/**
 * Downgrade ABR tier gracefully during buffer stalls / fragment timeouts and monitor
 * active playhead progress so very low internet connections stay continuous.
 */
export function attachSmoothAbrStallGuard(hls: Hls, video?: HTMLVideoElement | null): () => void {
  let lastDowngradeAt = 0;
  let lastProgressTime = video?.currentTime ?? 0;
  let lastProgressTimestamp = Date.now();
  let lastRecoverKickAt = 0;
  let cleaned = false;

  const nudgeOverHole = (vid: HTMLVideoElement, maxGap = 4.0): boolean => {
    if (!vid.buffered || vid.buffered.length === 0) return false;
    try {
      const cur = vid.currentTime;
      for (let i = 0; i < vid.buffered.length; i++) {
        const start = vid.buffered.start(i);
        const end = vid.buffered.end(i);
        if (start > cur && start - cur <= maxGap && end > start + 0.25) {
          vid.currentTime = start + 0.05;
          return true;
        }
      }
      // If playhead fell far behind the live buffered window, jump cleanly into buffered start
      const firstStart = vid.buffered.start(0);
      const lastEnd = vid.buffered.end(vid.buffered.length - 1);
      if (cur < firstStart - 0.5 && lastEnd > firstStart + 0.5) {
        vid.currentTime = Math.max(firstStart + 0.1, lastEnd - 3);
        return true;
      }
    } catch {}
    return false;
  };

  const stepDownAbr = (forceLowest = false) => {
    const now = Date.now();
    if (now - lastDowngradeAt < 2000) return;
    lastDowngradeAt = now;
    if (!hls.levels || hls.levels.length <= 1) return;
    const current = hls.currentLevel;
    const target = forceLowest ? 0 : current > 0 ? Math.max(0, current - 1) : 0;
    try {
      hls.nextLoadLevel = target;
      if (hls.autoLevelEnabled) {
        hls.nextLevel = target;
      }
    } catch {}
  };

  const onHlsError = (_evt: any, data: any) => {
    const details = String(data?.details || '');
    const isCongestion =
      details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
      details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT ||
      details === Hls.ErrorDetails.FRAG_LOAD_ERROR ||
      details === Hls.ErrorDetails.BUFFER_APPEND_ERROR ||
      details === Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL;

    if (!isCongestion) return;

    stepDownAbr(details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT);

    if (video) {
      nudgeOverHole(video, 4.0);
    }

    if (
      (details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT || details === Hls.ErrorDetails.FRAG_LOAD_ERROR) &&
      typeof navigator !== 'undefined' &&
      navigator.onLine !== false
    ) {
      const now = Date.now();
      if (now - lastRecoverKickAt > 3500) {
        lastRecoverKickAt = now;
        try {
          hls.startLoad();
        } catch {}
      }
    }
  };

  hls.on(Hls.Events.ERROR, onHlsError);

  const onVideoWaitingOrStalled = () => {
    if (!video || video.paused || video.ended) return;
    stepDownAbr(false);
    nudgeOverHole(video, 4.0);
  };

  let stallWatchdog: ReturnType<typeof setInterval> | null = null;
  if (video) {
    video.addEventListener('waiting', onVideoWaitingOrStalled);
    video.addEventListener('stalled', onVideoWaitingOrStalled);

    stallWatchdog = setInterval(() => {
      if (cleaned || !video || video.paused || video.ended) {
        lastProgressTimestamp = Date.now();
        return;
      }

      const now = Date.now();
      const cur = video.currentTime;
      if (Math.abs(cur - lastProgressTime) > 0.05) {
        lastProgressTime = cur;
        lastProgressTimestamp = now;
        return;
      }

      let bufferedAhead = 0;
      try {
        for (let i = 0; i < video.buffered.length; i++) {
          if (video.buffered.start(i) <= cur && video.buffered.end(i) >= cur) {
            bufferedAhead = video.buffered.end(i) - cur;
            break;
          }
        }
      } catch {}

      const frozenMs = now - lastProgressTimestamp;
      if (frozenMs >= 4500 || (video.readyState < 3 && bufferedAhead < 0.4 && frozenMs >= 3000)) {
        lastProgressTimestamp = now;
        stepDownAbr(true);
        const nudged = nudgeOverHole(video, 4.0);
        if (!nudged && typeof navigator !== 'undefined' && navigator.onLine !== false) {
          try {
            hls.startLoad();
          } catch {}
        }
        if (video.paused === false) {
          video.play().catch(() => {});
        }
      }
    }, 2500);
  }

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      hls.off(Hls.Events.ERROR, onHlsError);
    } catch {}
    if (video) {
      video.removeEventListener('waiting', onVideoWaitingOrStalled);
      video.removeEventListener('stalled', onVideoWaitingOrStalled);
    }
    if (stallWatchdog) {
      clearInterval(stallWatchdog);
      stallWatchdog = null;
    }
  };

  hls.once(Hls.Events.DESTROYING, cleanup);
  return cleanup;
}

/**
 * Clears lingering MP4/MSE state from a <video> element before attaching a fresh Hls.js MediaSource.
 * Prevents `MediaSource closed/ended while media attached` -> `mediaSourceRequiresReset`.
 */
export function resetVideoElementForHls(video: HTMLVideoElement | null | undefined): void {
  if (!video) return;
  try {
    if (video.srcObject) {
      video.srcObject = null;
    }
    if (video.getAttribute('src') || video.src) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
  } catch {}
}

/**
 * Bounded 3-step recovery handler for fatal MEDIA_ERROR / mediaSourceRequiresReset:
 *  1. recoverMediaError()
 *  2. swapAudioCodec() + recoverMediaError()
 *  3. Clean teardown + invoke onExhausted() fallback
 */
export function createMediaErrorRecoveryHandler(
  onExhausted: () => void,
  cooldownWindowMs = 15000
): (hls: Hls, video?: HTMLVideoElement | null, details?: string) => 'recovered' | 'swapped_codec' | 'exhausted' {
  let attempts = 0;
  let lastAttemptAt = 0;

  return (hls, video, details) => {
    const now = Date.now();
    if (now - lastAttemptAt > cooldownWindowMs) {
      attempts = 0;
    }
    lastAttemptAt = now;
    attempts += 1;

    if (attempts === 1) {
      try {
        if (details === Hls.ErrorDetails.MEDIA_SOURCE_REQUIRES_RESET) {
          hls.swapAudioCodec();
        }
        hls.recoverMediaError();
        return 'recovered';
      } catch {
        // Fall through to exhaustion if MSE recovery throws
      }
    } else if (attempts === 2) {
      try {
        hls.swapAudioCodec();
        hls.recoverMediaError();
        return 'swapped_codec';
      } catch {
        // Fall through
      }
    }

    try {
      hls.destroy();
    } catch {}
    resetVideoElementForHls(video);
    onExhausted();
    return 'exhausted';
  };
}
