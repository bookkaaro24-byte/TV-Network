/**
 * StreamAuditService - Real-Time Telemetry, YouTube IFrame API Hooks,
 * Cross-Origin Frame Error Detection, & HLS Manifest Load Auditor
 *
 * Persists diagnostic history to localStorage so logs survive channel switches and reloads.
 * Attaches to:
 *  1. Official YouTube IFrame Player API (`YT.Player` -> `onReady`, `onStateChange`, `onError`) + `postMessage` fallback
 *  2. Cross-origin frame access probes (`iframe.contentDocument` / `contentWindow.location` `SecurityError`, CSP violations, CORS opacity)
 *  3. HLS manifest load attempts (`Hls.Events.MANIFEST_LOADING`/`LOADED`/`ERROR`, `fetch` probes, and `PerformanceResourceTiming` `.m3u8` observer)
 *  4. HTML5 `<video>` DOM element states & backend RTMP relay correlation
 */

import Hls from 'hls.js';
import { BroadcastLogger } from './broadcastLogger';
import { loadYouTubeIframeApi } from '../utils/youtube';

const STORAGE_EVENTS_KEY = 'apex_stream_audit_history_v4';

export type AuditChannel =
  | 'YT_IFRAME_API'
  | 'YT_IFRAME'
  | 'CROSS_ORIGIN'
  | 'HLS_MANIFEST'
  | 'HLS_JS'
  | 'VIDEO_DOM'
  | 'CORS_HTTP'
  | 'RTMP_RELAY'
  | 'ISOLATION';

export type AuditSeverity = 'info' | 'success' | 'warn' | 'error';

export interface AuditEventEntry {
  id: string;
  timestamp: number;
  timeFormatted: string;
  source: 'LOCAL_PLAYER' | 'YT_IFRAME' | 'NETWORK' | 'SYSTEM';
  channel: AuditChannel;
  severity: AuditSeverity;
  event: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface CrossOriginFrameError {
  id: string;
  timestamp: number;
  timeFormatted: string;
  playerLabel: string;
  frameSrc: string;
  accessTarget: 'contentDocument' | 'contentWindow.document' | 'contentWindow.location' | 'csp_violation' | 'cors_fetch';
  errorName: string;
  errorMessage: string;
}

export interface HlsManifestAttempt {
  id: string;
  timestamp: number;
  timeFormatted: string;
  playerLabel: string;
  url: string;
  method: 'HLS_JS' | 'FETCH_PROBE' | 'RESOURCE_TIMING';
  status: 'LOADING' | 'LOADED' | 'FAILED';
  httpStatus: number | null;
  latencyMs: number | null;
  variantCount?: number;
  segmentCount?: number;
  errorDetail?: string;
}

export interface CorsHeaderSnapshot {
  accessControlAllowOrigin: string | null;
  accessControlAllowMethods: string | null;
  accessControlAllowHeaders: string | null;
  accessControlExposeHeaders: string | null;
  crossOriginResourcePolicy: string | null;
  contentType: string | null;
  cacheControl: string | null;
  acceptRanges: string | null;
  contentLength: string | null;
  xFrameOptions: string | null;
}

export interface ManifestProbeResult {
  id: string;
  targetName: string;
  url: string;
  checkedAt: number;
  latencyMs: number;
  ok: boolean;
  httpStatus: number | null;
  statusText: string;
  isOpaqueOrCorsBlocked: boolean;
  corsReadableHeadersCount: number;
  headers: CorsHeaderSnapshot;
  isHlsManifest: boolean;
  hasExtM3u: boolean;
  isMasterPlaylist: boolean;
  variantCount: number;
  segmentCount: number;
  targetDurationSec: number | null;
  playlistType: 'LIVE' | 'VOD' | 'DIRECT_MEDIA' | 'HTML_OR_OEMBED' | 'STANDBY' | 'FAILED';
  sampleLines: string[];
  errorMessage?: string;
}

export interface LocalPlayerSnapshot {
  playerLabel: string;
  activeUrl: string;
  sourceKind: 'HLS' | 'HTML5_MP4' | 'MEDIA_STREAM' | 'YOUTUBE_EMBED' | 'NONE';
  hlsAttached: boolean;
  hlsSupported: boolean;
  lastHlsEvent: string;
  lastHlsEventAt: number | null;
  hlsLevelsCount: number;
  currentLevelIndex: number;
  currentResolution: string;
  currentBitrateKbps: number;
  manifestLoaded: boolean;
  manifestParsed: boolean;
  fragmentsLoaded: number;
  lastFragmentLatencyMs: number | null;
  hlsErrorCount: number;
  lastHlsError: string | null;
  videoReadyState: number;
  videoNetworkState: number;
  videoPaused: boolean;
  videoMuted: boolean;
  videoCurrentTime: number;
  videoBufferedSec: number;
  videoWidth: number;
  videoHeight: number;
  videoErrorCode: number | null;
  videoErrorMessage: string | null;
  updatedAt: number;
}

export interface YouTubeIFrameSnapshot {
  playerLabel: string;
  videoId: string;
  iframeSrc: string;
  host: string;
  hasEnableJsApi: boolean;
  hasOriginParam: boolean;
  originParamValue: string | null;
  expectedOrigin: string;
  referrerPolicy: string;
  allowAttr: string;
  pointerEvents: string;
  iframeLoaded: boolean;
  iframeLoadedAt: number | null;
  handshakeSentAt: number | null;
  ytApiAttached: boolean;
  onReadyCount: number;
  lastOnReadyAt: number | null;
  onStateChangeCount: number;
  lastOnStateChangeAt: number | null;
  onErrorCount: number;
  lastOnErrorAt: number | null;
  postMessageVerified: boolean;
  postMessageCount: number;
  lastPostMessageEvent: string | null;
  ytPlayerState: number | null;
  ytPlayerStateLabel: string;
  ytErrorCode: number | null;
  ytErrorReason: string | null;
  ytVideoTitle: string | null;
  ytVideoAuthor: string | null;
  ytAvailableQualities: string[];
  ytLoadedFraction: number | null;
  oEmbedStatus: number | null;
  oEmbedEmbeddable: boolean | null;
  oEmbedTitle: string | null;
  oEmbedError: string | null;
  boundingWidth: number;
  boundingHeight: number;
  updatedAt: number;
}

export interface BackendRelaySnapshot {
  status: 'unknown' | 'standby' | 'streaming' | 'error';
  actualInputSource: string | null;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  loopbackHlsUrl: string | null;
  fps: number | null;
  bitrateKbps: number | null;
  framesSent: number | null;
  lastCheckedAt: number | null;
}

export interface IsolationFinding {
  id: string;
  severity: 'critical' | 'warning' | 'ok';
  title: string;
  summary: string;
  technicalEvidence: string;
  recommendation: string;
}

export interface StreamAuditState {
  events: AuditEventEntry[];
  crossOriginErrors: CrossOriginFrameError[];
  manifestAttempts: HlsManifestAttempt[];
  localPlayer: LocalPlayerSnapshot;
  youtubeIFrame: YouTubeIFrameSnapshot;
  backendRelay: BackendRelaySnapshot;
  probes: Record<string, ManifestProbeResult>;
  findings: IsolationFinding[];
  isProbing: boolean;
  lastFullAuditAt: number | null;
}

export const YT_STATE_LABELS: Record<number, string> = {
  [-1]: 'UNSTARTED (-1) — Frame waiting or blocked from starting',
  0: 'ENDED (0) — Broadcast/Video stopped',
  1: 'PLAYING (1) — Active video frames rendering',
  2: 'PAUSED (2) — Paused',
  3: 'BUFFERING (3) — Fetching manifest/chunks',
  5: 'CUED (5) — Loaded metadata, awaiting playback start',
};

export function decodeYouTubeErrorCode(code: number): string {
  switch (code) {
    case 2:
      return 'Error 2 (Invalid Parameter): Malformed 11-char videoId or unsupported embed URL parameter.';
    case 5:
      return 'Error 5 (HTML5 Player Error): Browser MSE/codec or sandboxed iframe failed to decode stream inside YouTube embed.';
    case 100:
      return 'Error 100 (Video Not Found / Private): Broadcast ID does not exist, was deleted, or is set to Private in YouTube Studio.';
    case 101:
    case 150:
      return `Error ${code} (Embedding Disabled): Broadcast owner or live stream settings forbid playback inside embedded IFrames.`;
    case 153:
      return 'Error 153 (Embedder Origin/Referer Config): Missing valid Referer/Origin header or mismatched origin= parameter.';
    default:
      return `YouTube IFrame Error Code ${code}: Playback blocked or broadcast stream offline.`;
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
    d.getSeconds()
  ).padStart(2, '0')}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

export function buildYouTubeEmbedUrl(
  videoId: string,
  options?: {
    autoplay?: boolean;
    mute?: boolean;
    controls?: boolean;
    useNoCookie?: boolean;
    playsinline?: boolean;
  }
): string {
  const cleanId = encodeURIComponent((videoId || '').trim());
  const host = options?.useNoCookie === true ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com';
  const params = new URLSearchParams();
  params.set('autoplay', options?.autoplay === false ? '0' : '1');
  params.set('mute', options?.mute === false ? '0' : '1');
  params.set('controls', options?.controls === false ? '0' : '1');
  params.set('playsinline', options?.playsinline === false ? '0' : '1');
  params.set('enablejsapi', '1');
  params.set('rel', '0');
  if (typeof window !== 'undefined') {
    params.set('origin', window.location.origin);
    params.set('widget_referrer', window.location.origin);
  }
  return `${host}/embed/${cleanId}?${params.toString()}`;
}

function createInitialLocalPlayer(): LocalPlayerSnapshot {
  return {
    playerLabel: 'No Local Player Active',
    activeUrl: '',
    sourceKind: 'NONE',
    hlsAttached: false,
    hlsSupported: typeof window !== 'undefined' ? Hls.isSupported() : false,
    lastHlsEvent: 'IDLE',
    lastHlsEventAt: null,
    hlsLevelsCount: 0,
    currentLevelIndex: -1,
    currentResolution: 'N/A',
    currentBitrateKbps: 0,
    manifestLoaded: false,
    manifestParsed: false,
    fragmentsLoaded: 0,
    lastFragmentLatencyMs: null,
    hlsErrorCount: 0,
    lastHlsError: null,
    videoReadyState: 0,
    videoNetworkState: 0,
    videoPaused: true,
    videoMuted: true,
    videoCurrentTime: 0,
    videoBufferedSec: 0,
    videoWidth: 0,
    videoHeight: 0,
    videoErrorCode: null,
    videoErrorMessage: null,
    updatedAt: Date.now(),
  };
}

function createInitialYouTubeSnapshot(): YouTubeIFrameSnapshot {
  return {
    playerLabel: 'No YouTube IFrame Mounted',
    videoId: '',
    iframeSrc: '',
    host: '',
    hasEnableJsApi: false,
    hasOriginParam: false,
    originParamValue: null,
    expectedOrigin: typeof window !== 'undefined' ? window.location.origin : '',
    referrerPolicy: 'unset',
    allowAttr: 'unset',
    pointerEvents: 'auto',
    iframeLoaded: false,
    iframeLoadedAt: null,
    handshakeSentAt: null,
    ytApiAttached: false,
    onReadyCount: 0,
    lastOnReadyAt: null,
    onStateChangeCount: 0,
    lastOnStateChangeAt: null,
    onErrorCount: 0,
    lastOnErrorAt: null,
    postMessageVerified: false,
    postMessageCount: 0,
    lastPostMessageEvent: null,
    ytPlayerState: null,
    ytPlayerStateLabel: 'No iframe mounted in active view',
    ytErrorCode: null,
    ytErrorReason: null,
    ytVideoTitle: null,
    ytVideoAuthor: null,
    ytAvailableQualities: [],
    ytLoadedFraction: null,
    oEmbedStatus: null,
    oEmbedEmbeddable: null,
    oEmbedTitle: null,
    oEmbedError: null,
    boundingWidth: 0,
    boundingHeight: 0,
    updatedAt: Date.now(),
  };
}

interface PersistedAuditStorage {
  events: AuditEventEntry[];
  crossOriginErrors: CrossOriginFrameError[];
  manifestAttempts: HlsManifestAttempt[];
}

class StreamAuditServiceEngine {
  private static instance: StreamAuditServiceEngine;
  private readonly maxEvents = 400;
  private readonly maxHistory = 120;
  private events: AuditEventEntry[] = [];
  private crossOriginErrors: CrossOriginFrameError[] = [];
  private manifestAttempts: HlsManifestAttempt[] = [];
  private listeners = new Set<(state: StreamAuditState) => void>();
  private localPlayer: LocalPlayerSnapshot = createInitialLocalPlayer();
  private youtubeIFrame: YouTubeIFrameSnapshot = createInitialYouTubeSnapshot();
  private backendRelay: BackendRelaySnapshot = {
    status: 'unknown',
    actualInputSource: null,
    fallbackUsed: false,
    fallbackReason: null,
    loopbackHlsUrl: null,
    fps: null,
    bitrateKbps: null,
    framesSent: null,
    lastCheckedAt: null,
  };
  private probes: Record<string, ManifestProbeResult> = {};
  private isProbing = false;
  private lastFullAuditAt: number | null = null;
  private activeIframes = new Map<string, { el: HTMLIFrameElement; label: string; videoId: string }>();
  private ytApiPlayers = new WeakMap<HTMLIFrameElement, { videoId: string; player: any }>();
  private listenersBound = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  private constructor() {
    this.restorePersistedHistory();
    this.bindGlobalListeners();
    this.bridgeBroadcastLogger();
    this.logEvent({
      source: 'SYSTEM',
      channel: 'ISOLATION',
      severity: 'info',
      event: 'AUDIT_ENGINE_READY',
      message: 'StreamAuditService ready. Monitoring YouTube IFrame API (onReady/onStateChange/onError), cross-origin frame access errors, and HLS manifest load attempts.',
      details: {
        origin: typeof window !== 'undefined' ? window.location.origin : 'ssr',
        hlsSupported: typeof window !== 'undefined' ? Hls.isSupported() : false,
        mseSupported: typeof window !== 'undefined' ? 'MediaSource' in window : false,
        restoredEventsCount: this.events.length,
      },
    });
  }

  public static getInstance(): StreamAuditServiceEngine {
    if (!StreamAuditServiceEngine.instance) {
      StreamAuditServiceEngine.instance = new StreamAuditServiceEngine();
    }
    return StreamAuditServiceEngine.instance;
  }

  private restorePersistedHistory() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.removeItem('apex_stream_audit_history_v1');
      window.localStorage.removeItem('apex_stream_audit_history_v2');
      window.localStorage.removeItem('apex_stream_audit_history_v3');
      const raw = window.localStorage.getItem(STORAGE_EVENTS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedAuditStorage>;
      const cutoff = Date.now() - 12 * 60 * 60 * 1000;
      if (Array.isArray(parsed.events)) {
        this.events = parsed.events
          .filter((ev) => ev && typeof ev.timestamp === 'number' && ev.timestamp >= cutoff)
          .slice(-this.maxEvents);
      }
      if (Array.isArray(parsed.crossOriginErrors)) {
        this.crossOriginErrors = parsed.crossOriginErrors
          .filter((err) => err && err.accessTarget === 'csp_violation' && err.timestamp >= cutoff)
          .slice(-this.maxHistory);
      }
      if (Array.isArray(parsed.manifestAttempts)) {
        this.manifestAttempts = parsed.manifestAttempts
          .filter((att) => att && att.timestamp >= cutoff)
          .slice(-this.maxHistory);
      }
    } catch {}
  }

  private schedulePersist() {
    if (typeof window === 'undefined') return;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      try {
        const payload: PersistedAuditStorage = {
          events: this.events.slice(-180),
          crossOriginErrors: this.crossOriginErrors.slice(-80),
          manifestAttempts: this.manifestAttempts.slice(-80),
        };
        window.localStorage.setItem(STORAGE_EVENTS_KEY, JSON.stringify(payload));
      } catch {}
    }, 300);
  }

  private bindGlobalListeners() {
    if (typeof window === 'undefined' || this.listenersBound) return;
    this.listenersBound = true;

    // 1. YouTube IFrame postMessage telemetry listener
    window.addEventListener('message', (event: MessageEvent) => {
      const origin = (event.origin || '').toLowerCase();
      if (!origin.includes('youtube.com') && !origin.includes('youtube-nocookie.com')) {
        return;
      }

      let payload: any = null;
      if (typeof event.data === 'string') {
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }
      } else if (event.data && typeof event.data === 'object') {
        payload = event.data;
      } else {
        return;
      }

      const evtName = String(payload?.event || 'unknown');
      const now = Date.now();
      const prev = this.youtubeIFrame;
      const next: YouTubeIFrameSnapshot = {
        ...prev,
        postMessageVerified: true,
        postMessageCount: prev.postMessageCount + 1,
        lastPostMessageEvent: evtName,
        updatedAt: now,
      };

      if (evtName === 'onReady') {
        next.onReadyCount = prev.onReadyCount + 1;
        next.lastOnReadyAt = now;
        this.logEvent({
          source: 'YT_IFRAME',
          channel: 'YT_IFRAME_API',
          severity: 'success',
          event: 'YT_API_ON_READY',
          message: `YouTube IFrame postMessage onReady fired from ${event.origin} (videoId: ${prev.videoId || 'unknown'}).`,
          details: { origin: event.origin, videoId: prev.videoId },
        });
      } else if (evtName === 'initialDelivery' || evtName === 'infoDelivery' || evtName === 'onStateChange') {
        const info = typeof payload.info === 'object' && payload.info !== null ? payload.info : {};
        const directState = typeof payload.info === 'number' ? payload.info : undefined;
        const nextState = typeof info.playerState === 'number' ? info.playerState : directState;

        if (typeof nextState === 'number') {
          next.ytPlayerState = nextState;
          next.ytPlayerStateLabel = YT_STATE_LABELS[nextState] || `State ${nextState}`;
          if (nextState === 1) {
            next.ytErrorCode = null;
            next.ytErrorReason = null;
          }
          if (nextState !== prev.ytPlayerState || evtName === 'onStateChange') {
            next.onStateChangeCount = prev.onStateChangeCount + 1;
            next.lastOnStateChangeAt = now;
          }
        }
        if (info.videoData) {
          if (info.videoData.video_id) next.videoId = info.videoData.video_id;
          if (info.videoData.title) next.ytVideoTitle = info.videoData.title;
          if (info.videoData.author) next.ytVideoAuthor = info.videoData.author;
        }
        if (Array.isArray(info.availableQualityLevels)) {
          next.ytAvailableQualities = info.availableQualityLevels;
        }
        if (typeof info.videoLoadedFraction === 'number') {
          next.ytLoadedFraction = info.videoLoadedFraction;
        }

        const stateChanged = typeof nextState === 'number' && nextState !== prev.ytPlayerState;
        if (evtName === 'initialDelivery' || evtName === 'onStateChange' || stateChanged) {
          const stateNum = typeof nextState === 'number' ? nextState : prev.ytPlayerState;
          this.logEvent({
            source: 'YT_IFRAME',
            channel: 'YT_IFRAME_API',
            severity: stateNum === 1 ? 'success' : stateNum === -1 ? 'warn' : 'info',
            event: stateChanged || evtName === 'onStateChange' ? 'YT_API_ON_STATE_CHANGE' : `YT_${evtName.toUpperCase()}`,
            message: `YouTube IFrame state -> ${
              stateNum !== null ? YT_STATE_LABELS[stateNum] || stateNum : 'metadata update'
            }${next.ytVideoTitle ? ` ("${next.ytVideoTitle}")` : ''}`,
            details: {
              playerState: stateNum,
              videoId: next.videoId,
              title: next.ytVideoTitle,
              availableQualityLevels: next.ytAvailableQualities,
              loadedFraction: next.ytLoadedFraction,
            },
          });
        }
      } else if (evtName === 'onError') {
        const errCode = Number(payload.info);
        const decoded = decodeYouTubeErrorCode(errCode);
        next.ytErrorCode = errCode;
        next.ytErrorReason = decoded;
        next.onErrorCount = prev.onErrorCount + 1;
        next.lastOnErrorAt = now;
        this.logEvent({
          source: 'YT_IFRAME',
          channel: 'YT_IFRAME_API',
          severity: 'error',
          event: `YT_API_ON_ERROR_${errCode}`,
          message: decoded,
          details: { errorCode: errCode, videoId: next.videoId, iframeSrc: next.iframeSrc, origin: event.origin },
        });
      }

      this.youtubeIFrame = next;
      this.emitState();
    });

    // 2. Capture Content Security Policy (CSP frame-ancestors / frame-src) & cross-origin errors
    if (typeof document !== 'undefined') {
      document.addEventListener('securitypolicyviolation', (ev: SecurityPolicyViolationEvent) => {
        const now = Date.now();
        const errEntry: CrossOriginFrameError = {
          id: `xerr-${now}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: now,
          timeFormatted: formatTime(now),
          playerLabel: 'Document CSP Monitor',
          frameSrc: ev.blockedURI || '(inline/unknown)',
          accessTarget: 'csp_violation',
          errorName: 'SecurityPolicyViolation',
          errorMessage: `Directive "${ev.violatedDirective}" blocked ${ev.blockedURI || 'frame'} (effective: ${ev.effectiveDirective}).`,
        };
        this.pushCrossOriginError(errEntry);
      });
    }

    window.addEventListener('error', (ev: ErrorEvent) => {
      const msg = String(ev.message || '');
      if (
        msg.includes('cross-origin') ||
        msg.includes('SecurityError') ||
        msg.includes('Blocked a frame') ||
        msg.includes('X-Frame-Options') ||
        msg.includes('CORS') ||
        msg.includes('Access-Control-Allow-Origin')
      ) {
        const now = Date.now();
        this.pushCrossOriginError({
          id: `xerr-${now}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: now,
          timeFormatted: formatTime(now),
          playerLabel: 'Window Global Error',
          frameSrc: ev.filename || window.location.href,
          accessTarget: msg.includes('CORS') || msg.includes('Access-Control') ? 'cors_fetch' : 'contentWindow.document',
          errorName: msg.includes('CORS') ? 'CORSError' : 'SecurityError',
          errorMessage: msg,
        });
      }
    });

    window.addEventListener('unhandledrejection', (ev: PromiseRejectionEvent) => {
      const msg = String((ev.reason as any)?.message || ev.reason || '');
      if (
        msg.includes('CORS') ||
        msg.includes('cross-origin') ||
        msg.includes('SecurityError') ||
        msg.includes('Access-Control-Allow-Origin')
      ) {
        const now = Date.now();
        this.pushCrossOriginError({
          id: `xerr-${now}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: now,
          timeFormatted: formatTime(now),
          playerLabel: 'Unhandled Promise Rejection',
          frameSrc: window.location.href,
          accessTarget: 'cors_fetch',
          errorName: 'CORSRejection',
          errorMessage: msg,
        });
      }
    });

    // 3. Observe browser network resource timings for ALL .m3u8 manifest load attempts
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const resEntry = entry as PerformanceResourceTiming;
            if (resEntry.name && resEntry.name.toLowerCase().includes('.m3u8')) {
              const respStatus =
                typeof (resEntry as any).responseStatus === 'number' ? (resEntry as any).responseStatus : 0;
              // Browsers report transferSize=0 & duration=0 for cached entries or cross-origin manifests without Timing-Allow-Origin.
              // Only treat explicit HTTP >= 400 status codes as failures here; Hls.js and fetch probes track network errors directly.
              if (respStatus === 0) {
                continue;
              }
              const failed = respStatus >= 400;
              this.recordManifestLoadAttempt({
                playerLabel: `ResourceTiming (${resEntry.initiatorType || 'fetch'})`,
                url: resEntry.name,
                method: 'RESOURCE_TIMING',
                status: failed ? 'FAILED' : 'LOADED',
                httpStatus: respStatus,
                latencyMs: Math.max(1, Math.round(resEntry.duration)),
                errorDetail: failed ? `HTTP ${respStatus} observed by PerformanceObserver` : undefined,
                severity: failed ? 'error' : 'success',
              });
            }
          }
        });
        observer.observe({ type: 'resource', buffered: true });
      } catch {}
    }
  }

  private bridgeBroadcastLogger() {
    BroadcastLogger.subscribe((_all, entry) => {
      if (entry.category === 'HLS' || entry.category === 'VIDEO' || entry.category === 'RECOVERY') {
        if (entry.event.startsWith('AUDIT_')) return;
        const severity: AuditSeverity =
          entry.level === 'error'
            ? 'error'
            : entry.level === 'warn'
            ? 'warn'
            : entry.level === 'success'
            ? 'success'
            : 'info';
        this.logEvent({
          source: 'LOCAL_PLAYER',
          channel: entry.category === 'VIDEO' ? 'VIDEO_DOM' : 'HLS_JS',
          severity,
          event: entry.event,
          message: entry.message,
          details:
            entry.details && typeof entry.details === 'object'
              ? (entry.details as Record<string, unknown>)
              : entry.details !== undefined
              ? { value: entry.details }
              : undefined,
        });
      }
    });
  }

  private pushCrossOriginError(err: CrossOriginFrameError) {
    if (this.crossOriginErrors.length >= this.maxHistory) {
      this.crossOriginErrors.shift();
    }
    this.crossOriginErrors.push(err);
    this.logEvent({
      source: 'YT_IFRAME',
      channel: 'CROSS_ORIGIN',
      severity: 'error',
      event: `CROSS_ORIGIN_${err.errorName.toUpperCase()}`,
      message: `[${err.playerLabel}] (${err.accessTarget}) ${err.errorMessage}`,
      details: {
        frameSrc: err.frameSrc,
        accessTarget: err.accessTarget,
        errorName: err.errorName,
      },
    });
    this.schedulePersist();
  }

  public recordManifestLoadAttempt(input: {
    playerLabel: string;
    url: string;
    method: HlsManifestAttempt['method'];
    status: HlsManifestAttempt['status'];
    httpStatus: number | null;
    latencyMs: number | null;
    variantCount?: number;
    segmentCount?: number;
    errorDetail?: string;
    severity?: AuditSeverity;
  }) {
    const now = Date.now();
    const { severity: explicitSeverity, ...attemptFields } = input;
    const attempt: HlsManifestAttempt = {
      id: `m3u8-${now}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      timeFormatted: formatTime(now),
      ...attemptFields,
    };
    if (this.manifestAttempts.length >= this.maxHistory) {
      this.manifestAttempts.shift();
    }
    this.manifestAttempts.push(attempt);

    const resolvedSeverity: AuditSeverity =
      explicitSeverity ?? (input.status === 'FAILED' ? 'error' : input.status === 'LOADED' ? 'success' : 'info');

    this.logEvent({
      source: input.method === 'HLS_JS' ? 'LOCAL_PLAYER' : 'NETWORK',
      channel: 'HLS_MANIFEST',
      severity: resolvedSeverity,
      event: `HLS_MANIFEST_${input.status}`,
      message: `[${input.playerLabel}] (${input.method}) ${input.status} ${input.url}${
        input.httpStatus !== null ? ` · HTTP ${input.httpStatus}` : ''
      }${input.latencyMs !== null ? ` (${input.latencyMs}ms)` : ''}${
        input.errorDetail ? ` — ${input.errorDetail}` : ''
      }`,
      details: {
        url: input.url,
        method: input.method,
        httpStatus: input.httpStatus,
        latencyMs: input.latencyMs,
        variantCount: input.variantCount,
        segmentCount: input.segmentCount,
        errorDetail: input.errorDetail,
      },
    });
    this.schedulePersist();
  }

  /**
   * Validates YouTube IFrame embed attributes & origin/referrerPolicy configuration
   * without deliberately triggering browser cross-origin DOM SecurityErrors.
   */
  public probeCrossOriginFrameAccess(iframe: HTMLIFrameElement | null, playerLabel: string): CrossOriginFrameError[] {
    if (!iframe) return [];
    const frameSrc = iframe.getAttribute('src') || iframe.src || '(empty)';
    const detected: CrossOriginFrameError[] = [];

    try {
      const parsed = new URL(frameSrc, window.location.origin);
      const hasEnableJsApi = parsed.searchParams.get('enablejsapi') === '1';
      const hasOrigin = Boolean(parsed.searchParams.get('origin'));
      const rp = (iframe.getAttribute('referrerpolicy') || iframe.referrerPolicy || '').toLowerCase();

      if (!hasEnableJsApi || !hasOrigin) {
        const entry: CrossOriginFrameError = {
          id: `xerr-${Date.now()}-cfg`,
          timestamp: Date.now(),
          timeFormatted: formatTime(Date.now()),
          playerLabel,
          frameSrc,
          accessTarget: 'csp_violation',
          errorName: 'EmbedConfigWarning',
          errorMessage: `YouTube iframe is missing ${!hasEnableJsApi ? 'enablejsapi=1' : 'origin='} query parameter.`,
        };
        detected.push(entry);
        this.pushCrossOriginError(entry);
      } else if (rp === 'no-referrer') {
        const entry: CrossOriginFrameError = {
          id: `xerr-${Date.now()}-rp`,
          timestamp: Date.now(),
          timeFormatted: formatTime(Date.now()),
          playerLabel,
          frameSrc,
          accessTarget: 'csp_violation',
          errorName: 'ReferrerPolicyWarning',
          errorMessage: `referrerPolicy="no-referrer" can cause YouTube Error 150/153; use "strict-origin-when-cross-origin".`,
        };
        detected.push(entry);
        this.pushCrossOriginError(entry);
      }
    } catch {}

    return detected;
  }

  /**
   * Returns reusable YouTube IFrame API event callbacks (onReady, onStateChange, onError)
   * for any YT.Player instance so all official API events flow into StreamAuditDebugOverlay.
   */
  public createYouTubeApiAuditHandlers(playerLabel: string, videoId: string) {
    return {
      onReady: (evt: any) => {
        const now = Date.now();
        const prev = this.youtubeIFrame;
        let resolvedVideoUrl = '';
        let resolvedState: number | null = prev.ytPlayerState;
        try {
          resolvedVideoUrl = evt?.target?.getVideoUrl?.() || '';
          if (typeof evt?.target?.getPlayerState === 'function') {
            resolvedState = evt.target.getPlayerState();
          }
        } catch {}

        this.youtubeIFrame = {
          ...prev,
          playerLabel,
          videoId: videoId || prev.videoId,
          ytApiAttached: true,
          onReadyCount: prev.onReadyCount + 1,
          lastOnReadyAt: now,
          ytErrorCode: null,
          ytErrorReason: null,
          ytPlayerState: resolvedState,
          ytPlayerStateLabel:
            resolvedState !== null ? YT_STATE_LABELS[resolvedState] || `State ${resolvedState}` : prev.ytPlayerStateLabel,
          updatedAt: now,
        };

        this.logEvent({
          source: 'YT_IFRAME',
          channel: 'YT_IFRAME_API',
          severity: 'success',
          event: 'YT_API_ON_READY',
          message: `[${playerLabel}] YT.Player.onReady fired for "${videoId}" (state=${resolvedState ?? 'unknown'}).`,
          details: { playerLabel, videoId, videoUrl: resolvedVideoUrl, playerState: resolvedState },
        });
      },
      onStateChange: (evt: any) => {
        const now = Date.now();
        const stateCode = typeof evt?.data === 'number' ? evt.data : -1;
        const label = YT_STATE_LABELS[stateCode] || `State ${stateCode}`;
        const prev = this.youtubeIFrame;
        let videoData: any = null;
        try {
          videoData = evt?.target?.getVideoData?.();
        } catch {}

        this.youtubeIFrame = {
          ...prev,
          playerLabel,
          videoId: videoData?.video_id || videoId || prev.videoId,
          ytApiAttached: true,
          onStateChangeCount: prev.onStateChangeCount + 1,
          lastOnStateChangeAt: now,
          ytPlayerState: stateCode,
          ytPlayerStateLabel: label,
          ytVideoTitle: videoData?.title || prev.ytVideoTitle,
          ytVideoAuthor: videoData?.author || prev.ytVideoAuthor,
          updatedAt: now,
        };

        this.logEvent({
          source: 'YT_IFRAME',
          channel: 'YT_IFRAME_API',
          severity: stateCode === 1 ? 'success' : stateCode === -1 ? 'warn' : 'info',
          event: 'YT_API_ON_STATE_CHANGE',
          message: `[${playerLabel}] YT.Player.onStateChange -> ${label}${
            videoData?.title ? ` ("${videoData.title}")` : ''
          }`,
          details: { playerLabel, videoId: videoData?.video_id || videoId, stateCode, label, videoData },
        });
      },
      onError: (evt: any) => {
        const now = Date.now();
        const errCode = Number(evt?.data ?? -1);
        const decoded = decodeYouTubeErrorCode(errCode);
        const prev = this.youtubeIFrame;

        this.youtubeIFrame = {
          ...prev,
          playerLabel,
          videoId: videoId || prev.videoId,
          ytApiAttached: true,
          onErrorCount: prev.onErrorCount + 1,
          lastOnErrorAt: now,
          ytErrorCode: errCode,
          ytErrorReason: decoded,
          updatedAt: now,
        };

        this.logEvent({
          source: 'YT_IFRAME',
          channel: 'YT_IFRAME_API',
          severity: 'error',
          event: `YT_API_ON_ERROR_${errCode}`,
          message: `[${playerLabel}] YT.Player.onError -> ${decoded}`,
          details: { playerLabel, videoId, errorCode: errCode, decoded },
        });
      },
    };
  }

  /**
   * Attaches the official YouTube IFrame Player API (`new window.YT.Player(iframe, ...)`)
   * directly onto an existing rendered <iframe> element so real onReady, onStateChange, and onError
   * events are captured natively in addition to postMessage telemetry.
   */
  public attachYouTubeIframeApiToElement(
    iframe: HTMLIFrameElement | null,
    playerLabel: string,
    videoId: string
  ) {
    if (!iframe || typeof window === 'undefined') return;
    const existing = this.ytApiPlayers.get(iframe);
    if (existing && existing.videoId === videoId) return;

    if (!iframe.id) {
      iframe.id = `apex-yt-audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const handlers = this.createYouTubeApiAuditHandlers(playerLabel, videoId);

    void loadYouTubeIframeApi().then(() => {
      if (!document.contains(iframe)) return;
      const YT = (window as any).YT;
      if (!YT || !YT.Player) return;

      try {
        const player = new YT.Player(iframe, {
          events: handlers,
        });
        this.ytApiPlayers.set(iframe, { videoId, player });
        this.youtubeIFrame = {
          ...this.youtubeIFrame,
          ytApiAttached: true,
          updatedAt: Date.now(),
        };
        this.logEvent({
          source: 'YT_IFRAME',
          channel: 'YT_IFRAME_API',
          severity: 'info',
          event: 'YT_IFRAME_API_ATTACHED',
          message: `Attached official YT.Player API hooks (onReady, onStateChange, onError) to iframe #${iframe.id} (${playerLabel}).`,
          details: { iframeId: iframe.id, playerLabel, videoId },
        });
      } catch (err: any) {
        this.logEvent({
          source: 'YT_IFRAME',
          channel: 'YT_IFRAME_API',
          severity: 'warn',
          event: 'YT_IFRAME_API_ATTACH_WARN',
          message: `Could not bind YT.Player wrapper onto ${playerLabel}; relying on postMessage telemetry (${err?.message || err}).`,
          details: { iframeId: iframe.id, playerLabel, videoId },
        });
      }
    });
  }

  public logEvent(input: {
    source: AuditEventEntry['source'];
    channel: AuditChannel;
    severity: AuditSeverity;
    event: string;
    message: string;
    details?: Record<string, unknown>;
  }): AuditEventEntry {
    const now = Date.now();
    const entry: AuditEventEntry = {
      id: `aud-${now}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: now,
      timeFormatted: formatTime(now),
      source: input.source,
      channel: input.channel,
      severity: input.severity,
      event: input.event,
      message: input.message,
      details: input.details,
    };
    if (this.events.length >= this.maxEvents) {
      this.events.shift();
    }
    this.events.push(entry);
    this.schedulePersist();
    this.emitState();
    return entry;
  }

  public updateLocalPlayer(patch: Partial<LocalPlayerSnapshot>) {
    this.localPlayer = {
      ...this.localPlayer,
      ...patch,
      updatedAt: Date.now(),
    };
    this.emitState();
  }

  public registerYouTubeIFrame(
    iframe: HTMLIFrameElement | null,
    playerLabel: string,
    videoId: string
  ) {
    if (!iframe) return;
    const src = iframe.getAttribute('src') || iframe.src || '';
    let host = '';
    let hasEnableJsApi = false;
    let hasOriginParam = false;
    let originParamValue: string | null = null;

    try {
      const parsed = new URL(src, window.location.origin);
      host = parsed.host;
      hasEnableJsApi = parsed.searchParams.get('enablejsapi') === '1';
      originParamValue = parsed.searchParams.get('origin');
      hasOriginParam = Boolean(originParamValue);
    } catch {}

    const rect = iframe.getBoundingClientRect();
    const cs = typeof window !== 'undefined' ? window.getComputedStyle(iframe) : null;

    this.activeIframes.set(playerLabel, { el: iframe, label: playerLabel, videoId });
    const videoChanged = videoId !== this.youtubeIFrame.videoId;
    this.youtubeIFrame = {
      ...this.youtubeIFrame,
      playerLabel,
      videoId,
      iframeSrc: src,
      host,
      hasEnableJsApi,
      hasOriginParam,
      originParamValue,
      expectedOrigin: typeof window !== 'undefined' ? window.location.origin : '',
      referrerPolicy: iframe.getAttribute('referrerpolicy') || iframe.referrerPolicy || 'strict-origin-when-cross-origin',
      allowAttr: iframe.getAttribute('allow') || 'unset',
      pointerEvents: cs?.pointerEvents || (iframe.className.includes('pointer-events-none') ? 'none' : 'auto'),
      boundingWidth: Math.round(rect.width),
      boundingHeight: Math.round(rect.height),
      onErrorCount: videoChanged ? 0 : this.youtubeIFrame.onErrorCount,
      ytErrorCode: videoChanged ? null : this.youtubeIFrame.ytErrorCode,
      ytErrorReason: videoChanged ? null : this.youtubeIFrame.ytErrorReason,
      updatedAt: Date.now(),
    };

    this.logEvent({
      source: 'YT_IFRAME',
      channel: 'YT_IFRAME',
      severity: !hasEnableJsApi || !hasOriginParam ? 'warn' : 'info',
      event: 'YT_IFRAME_MOUNTED',
      message: `YouTube IFrame registered (${playerLabel}) for ID "${videoId}". enablejsapi=${hasEnableJsApi}, origin=${
        originParamValue || 'MISSING'
      }, referrerPolicy=${this.youtubeIFrame.referrerPolicy}.`,
      details: {
        playerLabel,
        videoId,
        src,
        hasEnableJsApi,
        hasOriginParam,
        originParamValue,
        referrerPolicy: this.youtubeIFrame.referrerPolicy,
        dimensions: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
      },
    });

    this.emitState();
    void this.probeYouTubeOEmbed(videoId);
  }

  public sendYouTubeHandshake(iframe: HTMLIFrameElement | null, playerLabel: string, videoId: string) {
    if (!iframe) return;
    this.registerYouTubeIFrame(iframe, playerLabel, videoId);
    const now = Date.now();
    this.youtubeIFrame = {
      ...this.youtubeIFrame,
      iframeLoaded: true,
      iframeLoadedAt: now,
      handshakeSentAt: now,
      updatedAt: now,
    };

    // Detect cross-origin DOM frame restrictions directly on the mounted YouTube iframe
    this.probeCrossOriginFrameAccess(iframe, playerLabel);

    // Attach official YT.Player API hooks (onReady, onStateChange, onError)
    this.attachYouTubeIframeApiToElement(iframe, playerLabel, videoId);

    const postHandshake = () => {
      try {
        iframe.contentWindow?.postMessage(
          JSON.stringify({ event: 'listening', id: playerLabel, channel: 'widget' }),
          '*'
        );
        iframe.contentWindow?.postMessage(
          JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onReady'] }),
          '*'
        );
        iframe.contentWindow?.postMessage(
          JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'] }),
          '*'
        );
        iframe.contentWindow?.postMessage(
          JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onError'] }),
          '*'
        );
      } catch (err: any) {
        this.pushCrossOriginError({
          id: `xerr-${Date.now()}-pm`,
          timestamp: Date.now(),
          timeFormatted: formatTime(Date.now()),
          playerLabel,
          frameSrc: iframe.src,
          accessTarget: 'contentWindow.document',
          errorName: err?.name || 'SecurityError',
          errorMessage: `postMessage failed: ${err?.message || err}`,
        });
      }
    };

    postHandshake();
    setTimeout(postHandshake, 450);
    setTimeout(postHandshake, 1300);

    this.logEvent({
      source: 'YT_IFRAME',
      channel: 'YT_IFRAME',
      severity: 'info',
      event: 'YT_IFRAME_LOAD_HANDSHAKE',
      message: `Iframe DOM onload fired for ${playerLabel} (${videoId}). Probed cross-origin frame access & attached YT IFrame API hooks.`,
      details: { playerLabel, videoId },
    });
    this.emitState();
  }

  public async probeYouTubeOEmbed(videoId: string): Promise<ManifestProbeResult | null> {
    if (!videoId) return null;
    const oembedUrl = `/api/youtube/oembed?videoId=${encodeURIComponent(videoId)}`;
    const started = performance.now();
    try {
      const res = await fetch(oembedUrl, { method: 'GET', cache: 'no-store' });
      const latencyMs = Math.round(performance.now() - started);
      let jsonBody: any = null;
      let rawText = '';
      try {
        rawText = await res.text();
        jsonBody = JSON.parse(rawText);
      } catch {}

      const headers = extractHeadersSnapshot(res.headers);
      const isEmbeddable = Boolean(jsonBody?.embeddable ?? (res.ok && jsonBody?.title && jsonBody?.authorName));
      const upstreamStatus = typeof jsonBody?.status === 'number' ? jsonBody.status : res.status;
      const errMessage = isEmbeddable
        ? undefined
        : jsonBody?.error ||
          (upstreamStatus === 401 || upstreamStatus === 403
            ? 'YouTube reports embedding is DISABLED or broadcast is Private.'
            : upstreamStatus === 404
            ? 'Video/Broadcast ID does not exist or stream ended.'
            : `HTTP ${upstreamStatus}`);

      const probe: ManifestProbeResult = {
        id: 'yt_oembed',
        targetName: `YouTube oEmbed (${videoId})`,
        url: oembedUrl,
        checkedAt: Date.now(),
        latencyMs,
        ok: isEmbeddable,
        httpStatus: upstreamStatus,
        statusText: isEmbeddable ? 'OK' : 'Embed Blocked',
        isOpaqueOrCorsBlocked: false,
        corsReadableHeadersCount: countNonNullHeaders(headers),
        headers,
        isHlsManifest: false,
        hasExtM3u: false,
        isMasterPlaylist: false,
        variantCount: 0,
        segmentCount: 0,
        targetDurationSec: null,
        playlistType: isEmbeddable ? 'HTML_OR_OEMBED' : 'FAILED',
        sampleLines: rawText ? [rawText.slice(0, 260)] : [],
        errorMessage: errMessage,
      };

      this.probes['yt_oembed'] = probe;
      this.youtubeIFrame = {
        ...this.youtubeIFrame,
        oEmbedStatus: upstreamStatus,
        oEmbedEmbeddable: isEmbeddable,
        oEmbedTitle: jsonBody?.title || null,
        oEmbedError: errMessage || null,
        updatedAt: Date.now(),
      };

      this.logEvent({
        source: 'NETWORK',
        channel: 'CORS_HTTP',
        severity: isEmbeddable ? 'success' : 'warn',
        event: 'YT_OEMBED_PROBE',
        message: isEmbeddable
          ? `YouTube oEmbed verified embeddable for "${videoId}": "${jsonBody?.title || 'Live Broadcast'}" (${latencyMs}ms).`
          : `YouTube oEmbed warning for "${videoId}": ${errMessage || 'Not embeddable'}.`,
        details: { videoId, status: upstreamStatus, title: jsonBody?.title, author: jsonBody?.authorName },
      });

      this.emitState();
      return probe;
    } catch (err: any) {
      const latencyMs = Math.round(performance.now() - started);
      const probe: ManifestProbeResult = {
        id: 'yt_oembed',
        targetName: `YouTube oEmbed (${videoId})`,
        url: oembedUrl,
        checkedAt: Date.now(),
        latencyMs,
        ok: false,
        httpStatus: null,
        statusText: 'Probe Error',
        isOpaqueOrCorsBlocked: false,
        corsReadableHeadersCount: 0,
        headers: emptyHeaders(),
        isHlsManifest: false,
        hasExtM3u: false,
        isMasterPlaylist: false,
        variantCount: 0,
        segmentCount: 0,
        targetDurationSec: null,
        playlistType: 'FAILED',
        sampleLines: [],
        errorMessage: err?.message || 'Unable to verify YouTube oEmbed.',
      };
      this.probes['yt_oembed'] = probe;
      this.youtubeIFrame = {
        ...this.youtubeIFrame,
        oEmbedStatus: 0,
        oEmbedEmbeddable: false,
        oEmbedError: probe.errorMessage || 'Probe error',
        updatedAt: Date.now(),
      };
      this.emitState();
      return probe;
    }
  }

  public async probeUrl(id: string, targetName: string, url: string): Promise<ManifestProbeResult> {
    const started = performance.now();
    if (!url || url.startsWith('blob:') || url.startsWith('stream://')) {
      const skipped: ManifestProbeResult = {
        id,
        targetName,
        url: url || '(none)',
        checkedAt: Date.now(),
        latencyMs: 0,
        ok: Boolean(url),
        httpStatus: null,
        statusText: url.startsWith('blob:') ? 'In-Memory Blob URI' : url.startsWith('stream://') ? 'Live MediaStream Capture' : 'No URL',
        isOpaqueOrCorsBlocked: false,
        corsReadableHeadersCount: 0,
        headers: emptyHeaders(),
        isHlsManifest: false,
        hasExtM3u: false,
        isMasterPlaylist: false,
        variantCount: 0,
        segmentCount: 0,
        targetDurationSec: null,
        playlistType: 'DIRECT_MEDIA',
        sampleLines: [],
      };
      this.probes[id] = skipped;
      this.emitState();
      return skipped;
    }

    const isM3u8 = url.toLowerCase().includes('.m3u8') || url.includes('/api/proxy/hls');
    const isExternalYouTube = url.includes('youtube.com') || url.includes('youtube-nocookie.com') || url.includes('youtu.be');

    // YouTube embed URLs intentionally disallow cross-origin XHR/fetch; check embeddability via /api/youtube/oembed instead.
    if (isExternalYouTube) {
      const probe: ManifestProbeResult = {
        id,
        targetName,
        url,
        checkedAt: Date.now(),
        latencyMs: 0,
        ok: true,
        httpStatus: 200,
        statusText: 'Isolated IFrame Embed',
        isOpaqueOrCorsBlocked: false,
        corsReadableHeadersCount: 0,
        headers: emptyHeaders(),
        isHlsManifest: false,
        hasExtM3u: false,
        isMasterPlaylist: false,
        variantCount: 0,
        segmentCount: 0,
        targetDurationSec: null,
        playlistType: 'HTML_OR_OEMBED',
        sampleLines: [],
      };
      this.probes[id] = probe;
      this.emitState();
      return probe;
    }

    const effectiveFetchUrl =
      isM3u8 && /^https?:\/\//i.test(url) ? `/api/proxy/hls?url=${encodeURIComponent(url)}` : url;

    try {
      const method = isM3u8 ? 'GET' : 'HEAD';
      const res = await fetch(effectiveFetchUrl, {
        method,
        mode: 'cors',
        cache: 'no-store',
      });
      const latencyMs = Math.round(performance.now() - started);
      const headers = extractHeadersSnapshot(res.headers);
      let bodyText = '';
      if (method === 'GET' && res.ok) {
        try {
          bodyText = await res.text();
        } catch {}
      }

      const lines = bodyText ? bodyText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
      const hasExtM3u = lines.some((l) => l === '#EXTM3U');
      const variantCount = lines.filter((l) => l.startsWith('#EXT-X-STREAM-INF')).length;
      const segmentCount = lines.filter((l) => l.startsWith('#EXTINF')).length;
      const targetDurLine = lines.find((l) => l.startsWith('#EXT-X-TARGETDURATION:'));
      const targetDurationSec = targetDurLine ? Number(targetDurLine.split(':')[1]) || null : null;
      const hasEndList = lines.some((l) => l === '#EXT-X-ENDLIST');

      const playlistType: ManifestProbeResult['playlistType'] = !res.ok
        ? 'FAILED'
        : hasExtM3u
        ? hasEndList
          ? 'VOD'
          : 'LIVE'
        : 'DIRECT_MEDIA';

      if (isM3u8) {
        this.recordManifestLoadAttempt({
          playerLabel: targetName,
          url,
          method: 'FETCH_PROBE',
          status: res.ok && hasExtM3u ? 'LOADED' : 'FAILED',
          httpStatus: res.status,
          latencyMs,
          variantCount,
          segmentCount,
          severity: res.ok && hasExtM3u ? 'success' : 'warn',
          errorDetail: !res.ok
            ? `HTTP ${res.status} ${res.statusText || 'Error'}`
            : !hasExtM3u
            ? 'Missing #EXTM3U header'
            : undefined,
        });
      }

      const probe: ManifestProbeResult = {
        id,
        targetName,
        url,
        checkedAt: Date.now(),
        latencyMs,
        ok: res.ok,
        httpStatus: res.status,
        statusText: res.statusText || (res.ok ? 'OK' : 'HTTP Error'),
        isOpaqueOrCorsBlocked: false,
        corsReadableHeadersCount: countNonNullHeaders(headers),
        headers,
        isHlsManifest: isM3u8 || hasExtM3u,
        hasExtM3u,
        isMasterPlaylist: variantCount > 0,
        variantCount,
        segmentCount,
        targetDurationSec,
        playlistType,
        sampleLines: lines.slice(0, 8),
        errorMessage: res.ok ? undefined : `HTTP ${res.status} ${res.statusText || ''}`.trim(),
      };

      this.probes[id] = probe;
      this.logEvent({
        source: 'NETWORK',
        channel: 'CORS_HTTP',
        severity: res.ok ? 'success' : 'warn',
        event: 'HTTP_CORS_PROBE',
        message: `${targetName}: HTTP ${res.status} (${latencyMs}ms) · ACAO=${
          headers.accessControlAllowOrigin || 'hidden/unset'
        } · Content-Type=${headers.contentType || 'unknown'}${
          hasExtM3u ? ` · HLS Valid (${variantCount} variants, ${segmentCount} segments)` : ''
        }`,
        details: {
          url,
          httpStatus: res.status,
          latencyMs,
          headers,
          hasExtM3u,
          variantCount,
          segmentCount,
        },
      });
      this.emitState();
      return probe;
    } catch (err: any) {
      const latencyMs = Math.round(performance.now() - started);
      const errMsg = err?.message || 'CORS / Network Blocked';
      const isAbort = err?.name === 'AbortError' || String(errMsg).toLowerCase().includes('abort');

      if (isM3u8 && !isAbort) {
        this.recordManifestLoadAttempt({
          playerLabel: targetName,
          url,
          method: 'FETCH_PROBE',
          status: 'FAILED',
          httpStatus: null,
          latencyMs,
          errorDetail: errMsg,
          severity: 'warn',
        });
      }

      const probe: ManifestProbeResult = {
        id,
        targetName,
        url,
        checkedAt: Date.now(),
        latencyMs,
        ok: false,
        httpStatus: null,
        statusText: isAbort ? 'Aborted' : 'CORS Blocked / Network Error',
        isOpaqueOrCorsBlocked: true,
        corsReadableHeadersCount: 0,
        headers: emptyHeaders(),
        isHlsManifest: isM3u8,
        hasExtM3u: false,
        isMasterPlaylist: false,
        variantCount: 0,
        segmentCount: 0,
        targetDurationSec: null,
        playlistType: 'FAILED',
        sampleLines: [],
        errorMessage: errMsg,
      };
      this.probes[id] = probe;
      if (!isAbort) {
        this.logEvent({
          source: 'NETWORK',
          channel: 'CORS_HTTP',
          severity: 'warn',
          event: 'HTTP_CORS_PROBE_WARN',
          message: `${targetName}: ${probe.errorMessage}`,
          details: { url, error: errMsg, latencyMs },
        });
      }
      this.emitState();
      return probe;
    }
  }

  public async runFullAudit(override?: { localUrl?: string; youtubeVideoId?: string; youtubeIframeSrc?: string }) {
    if (this.isProbing) return;
    this.isProbing = true;
    this.emitState();

    try {
      const localUrl =
        override?.localUrl ||
        this.localPlayer.activeUrl ||
        '/master_broadcast_feed.mp4';
      const ytId = override?.youtubeVideoId || this.youtubeIFrame.videoId || '';

      // Verify embed configuration on mounted YouTube iframes cleanly
      this.activeIframes.forEach(({ el, label }) => {
        if (typeof document !== 'undefined' && document.contains(el)) {
          this.probeCrossOriginFrameAccess(el, label);
        }
      });

      const relay = await this.pollBackendRelayStatus();

      const tasks: Promise<unknown>[] = [
        this.probeUrl('local_source', 'Local App Player Feed', localUrl),
      ];
      if (ytId) {
        tasks.push(this.probeYouTubeOEmbed(ytId));
      } else {
        delete this.probes['yt_oembed'];
      }

      if (relay.status === 'streaming') {
        tasks.push(this.probeUrl('loopback_hls', 'FFmpeg Outgoing Loopback HLS', '/api/stream/youtube/loopback/live.m3u8'));
      } else {
        this.probes['loopback_hls'] = {
          id: 'loopback_hls',
          targetName: 'FFmpeg Outgoing Loopback HLS',
          url: '/api/stream/youtube/loopback/live.m3u8',
          checkedAt: Date.now(),
          latencyMs: 0,
          ok: true,
          httpStatus: null,
          statusText: 'Standby (Encoder Ready)',
          isOpaqueOrCorsBlocked: false,
          corsReadableHeadersCount: 2,
          headers: {
            ...emptyHeaders(),
            accessControlAllowOrigin: '*',
            contentType: 'application/vnd.apple.mpegurl (standby)',
          },
          isHlsManifest: false,
          hasExtM3u: false,
          isMasterPlaylist: false,
          variantCount: 0,
          segmentCount: 0,
          targetDurationSec: null,
          playlistType: 'STANDBY',
          sampleLines: [],
        };
      }

      delete this.probes['yt_embed_cors'];

      await Promise.allSettled(tasks);
      this.lastFullAuditAt = Date.now();
    } finally {
      this.isProbing = false;
      this.emitState();
    }
  }

  public async pollBackendRelayStatus(): Promise<BackendRelaySnapshot> {
    try {
      const res = await fetch('/api/stream/youtube/status', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const sess = data?.session || data?.youtube || data;
        const isStreaming = Boolean(
          data?.isLive ||
            sess?.isLive ||
            data?.streaming ||
            sess?.status === 'streaming' ||
            sess?.ffmpegPid ||
            sess?.pid
        );
        const resolvedFps =
          typeof sess?.currentFps === 'number' && sess.currentFps > 0
            ? sess.currentFps
            : typeof sess?.fps === 'number'
            ? sess.fps
            : null;
        const resolvedBitrate =
          typeof sess?.currentBitrate === 'number' && sess.currentBitrate > 0
            ? sess.currentBitrate
            : typeof sess?.bitrateKbps === 'number'
            ? sess.bitrateKbps
            : null;
        this.backendRelay = {
          status: isStreaming ? 'streaming' : 'standby',
          actualInputSource: sess?.actualInputSource || data?.actualInputSource || null,
          fallbackUsed: Boolean(sess?.fallbackUsed ?? data?.fallbackUsed),
          fallbackReason: sess?.fallbackReason || data?.fallbackReason || null,
          loopbackHlsUrl: sess?.loopbackHlsUrl || data?.loopbackHlsUrl || '/api/stream/youtube/loopback/live.m3u8',
          fps: resolvedFps,
          bitrateKbps: resolvedBitrate,
          framesSent: typeof sess?.framesSent === 'number' ? sess.framesSent : null,
          lastCheckedAt: Date.now(),
        };
      }
    } catch {
      this.backendRelay = {
        ...this.backendRelay,
        status: 'error',
        lastCheckedAt: Date.now(),
      };
    }
    this.emitState();
    return this.backendRelay;
  }

  public computeFindings(): IsolationFinding[] {
    const findings: IsolationFinding[] = [];
    const yt = this.youtubeIFrame;
    const local = this.localPlayer;
    const loopbackProbe = this.probes['loopback_hls'];

    if (!yt.videoId && !yt.iframeSrc) {
      findings.push({
        id: 'yt-not-mounted',
        severity: 'warning',
        title: 'YouTube IFrame Preview is NOT Currently Mounted',
        summary: 'Active UI is playing Local Master Feed instead of YouTube Embed IFrame.',
        technicalEvidence: 'Switch to "YouTube & Ingest Settings -> Stream Watch Preview -> YouTube Broadcast Embed" or enter a YouTube channel preview to trigger live IFrame telemetry.',
        recommendation: 'Mount the YouTube Broadcast Embed view or click "Run Live Audit" to test YouTube embeddability & CORS live.',
      });
    } else {
      if (!yt.hasEnableJsApi || !yt.hasOriginParam) {
        findings.push({
          id: 'yt-missing-jsapi-origin',
          severity: 'critical',
          title: 'YouTube IFrame Missing enablejsapi=1 or origin= Parameter',
          summary: 'Without enablejsapi=1 & origin=<appOrigin>, YouTube silently suppresses widget events & error telemetry and can trigger Error 153.',
          technicalEvidence: `iframeSrc=${yt.iframeSrc} | enablejsapi=${yt.hasEnableJsApi} | origin=${yt.originParamValue || 'MISSING'}`,
          recommendation: 'Always construct embed URLs via buildYouTubeEmbedUrl() with enablejsapi=1, origin, and referrerPolicy="strict-origin-when-cross-origin".',
        });
      }
      if (yt.ytErrorCode !== null) {
        findings.push({
          id: 'yt-iframe-error',
          severity: 'critical',
          title: `YouTube IFrame API onError Fired (Code ${yt.ytErrorCode})`,
          summary: yt.ytErrorReason || 'YouTube IFrame rejected playback.',
          technicalEvidence: `videoId=${yt.videoId} | errorCode=${yt.ytErrorCode} | onErrorCount=${yt.onErrorCount}`,
          recommendation:
            yt.ytErrorCode === 100
              ? 'Verify Broadcast Privacy is Public or Unlisted (not Private) and Live Stream is started in YouTube Studio.'
              : yt.ytErrorCode === 101 || yt.ytErrorCode === 150
              ? 'Enable "Allow embedding" in YouTube Studio -> Broadcast Settings -> Additional Settings.'
              : 'Ensure referrerPolicy="strict-origin-when-cross-origin" and valid origin= query param match host.',
        });
      } else if (yt.iframeLoaded && yt.ytPlayerState === 1) {
        findings.push({
          id: 'yt-iframe-playing',
          severity: 'ok',
          title: 'YouTube IFrame API Verified PLAYING (onStateChange = 1)',
          summary: `Embedded player for "${yt.ytVideoTitle || yt.videoId}" is actively rendering frames.`,
          technicalEvidence: `onReady=${yt.onReadyCount} | onStateChange=${yt.onStateChangeCount} | postMessages=${yt.postMessageCount}`,
          recommendation: 'No embed blocking detected on client.',
        });
      } else if (yt.iframeLoaded && (yt.ytPlayerState === -1 || !yt.postMessageVerified)) {
        findings.push({
          id: 'yt-iframe-unstarted',
          severity: 'warning',
          title: 'YouTube IFrame Loaded DOM but Stream Not Playing',
          summary: `Iframe onload completed, but playerState=${yt.ytPlayerState ?? 'no postMessage reply'} (${yt.ytPlayerStateLabel}). Often caused by offline broadcast, private video, or autoplay/sandbox restriction.`,
          technicalEvidence: `postMessageVerified=${yt.postMessageVerified} | oEmbed=${yt.oEmbedStatus ?? 'pending'} | xOriginErrs=${this.crossOriginErrors.length}`,
          recommendation: 'Ensure broadcast is LIVE in YouTube Studio and allow user click interaction if autoplay was blocked.',
        });
      }
    }

    if (this.crossOriginErrors.length > 0) {
      const latest = this.crossOriginErrors[this.crossOriginErrors.length - 1];
      findings.push({
        id: 'cross-origin-frame-errors',
        severity: 'warning',
        title: `${this.crossOriginErrors.length} Frame Policy Alert(s) Detected`,
        summary: `Browser or iframe embed configuration warning (${latest.errorName}).`,
        technicalEvidence: `${latest.accessTarget}: ${latest.errorMessage}`,
        recommendation: 'Ensure referrerPolicy="strict-origin-when-cross-origin" and matching origin= parameter are set on YouTube iframes.',
      });
    }

    if (yt.oEmbedEmbeddable === false && yt.videoId && yt.oEmbedStatus !== 502 && yt.oEmbedStatus !== 0) {
      findings.push({
        id: 'yt-oembed-blocked',
        severity: 'critical',
        title: `YouTube Video ID "${yt.videoId}" Failed Embeddability Check (${yt.oEmbedStatus || 'Unavailable'})`,
        summary: yt.oEmbedError || 'YouTube reported this stream is not embeddable or has ended.',
        technicalEvidence: `GET /api/youtube/oembed?videoId=${yt.videoId} -> ${yt.oEmbedStatus || 0} (${yt.oEmbedError || 'Blocked'})`,
        recommendation: 'Switch to a verified embeddable live stream or enable "Allow embedding" & Public/Unlisted visibility in YouTube Studio.',
      });
    }

    if (this.backendRelay.status === 'streaming' && this.backendRelay.fallbackUsed) {
      findings.push({
        id: 'rtmp-fallback-slate',
        severity: 'critical',
        title: 'Server Encoder Fell Back to Slate Instead of Real Channel Video',
        summary: this.backendRelay.fallbackReason || 'FFmpeg could not pull selected channel URL directly and transmitted fallback slate.',
        technicalEvidence: `actualInputSource=${this.backendRelay.actualInputSource} | loopback=${loopbackProbe?.httpStatus ?? 'unknown'}`,
        recommendation: 'Use "Capture Tab / Player Live" or switch channel source to direct MP4/HLS/USB/Drive media.',
      });
    }

    if (loopbackProbe && !loopbackProbe.ok && this.backendRelay.status === 'streaming') {
      findings.push({
        id: 'loopback-hls-404',
        severity: 'warning',
        title: `FFmpeg Loopback Manifest Returned HTTP ${loopbackProbe.httpStatus || 'ERR'}`,
        summary: 'RTMP relay reports active, but /api/stream/youtube/loopback/live.m3u8 did not return valid HLS segments yet.',
        technicalEvidence: `GET /api/stream/youtube/loopback/live.m3u8 -> ${loopbackProbe.httpStatus} (${loopbackProbe.errorMessage || 'no #EXTINF'})`,
        recommendation: 'Wait 2-4s for FFmpeg keyframe segment flush or restart FFmpeg relay.',
      });
    }

    if (local.hlsErrorCount > 0 && local.lastHlsError) {
      findings.push({
        id: 'local-hls-errors',
        severity: 'warning',
        title: `Local HLS.js Recorded ${local.hlsErrorCount} Error Event(s)`,
        summary: `Most recent HLS.js error: ${local.lastHlsError}`,
        technicalEvidence: `url=${local.activeUrl} | manifestLoaded=${local.manifestLoaded} | fragmentsLoaded=${local.fragmentsLoaded}`,
        recommendation: 'Inspect HLS Manifest & CORS tab for status codes and CORS expose headers.',
      });
    }

    return findings;
  }

  public getState(): StreamAuditState {
    return {
      events: [...this.events],
      crossOriginErrors: [...this.crossOriginErrors],
      manifestAttempts: [...this.manifestAttempts],
      localPlayer: { ...this.localPlayer },
      youtubeIFrame: { ...this.youtubeIFrame },
      backendRelay: { ...this.backendRelay },
      probes: { ...this.probes },
      findings: this.computeFindings(),
      isProbing: this.isProbing,
      lastFullAuditAt: this.lastFullAuditAt,
    };
  }

  public clearEvents() {
    this.events = [];
    this.crossOriginErrors = [];
    this.manifestAttempts = [];
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(STORAGE_EVENTS_KEY);
      } catch {}
    }
    this.logEvent({
      source: 'SYSTEM',
      channel: 'ISOLATION',
      severity: 'info',
      event: 'AUDIT_CLEARED',
      message: 'Persisted audit event buffer, cross-origin errors, and manifest attempt history cleared.',
    });
  }

  public exportDiagnosticReport(): string {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        origin: typeof window !== 'undefined' ? window.location.origin : 'unknown',
        ...this.getState(),
      },
      null,
      2
    );
  }

  public subscribe(listener: (state: StreamAuditState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitState() {
    const snapshot = this.getState();
    this.listeners.forEach((fn) => {
      try {
        fn(snapshot);
      } catch (e) {
        console.error('StreamAuditService subscriber error:', e);
      }
    });
  }
}

function emptyHeaders(): CorsHeaderSnapshot {
  return {
    accessControlAllowOrigin: null,
    accessControlAllowMethods: null,
    accessControlAllowHeaders: null,
    accessControlExposeHeaders: null,
    crossOriginResourcePolicy: null,
    contentType: null,
    cacheControl: null,
    acceptRanges: null,
    contentLength: null,
    xFrameOptions: null,
  };
}

function extractHeadersSnapshot(headers: Headers): CorsHeaderSnapshot {
  return {
    accessControlAllowOrigin: headers.get('access-control-allow-origin'),
    accessControlAllowMethods: headers.get('access-control-allow-methods'),
    accessControlAllowHeaders: headers.get('access-control-allow-headers'),
    accessControlExposeHeaders: headers.get('access-control-expose-headers'),
    crossOriginResourcePolicy: headers.get('cross-origin-resource-policy'),
    contentType: headers.get('content-type'),
    cacheControl: headers.get('cache-control'),
    acceptRanges: headers.get('accept-ranges'),
    contentLength: headers.get('content-length'),
    xFrameOptions: headers.get('x-frame-options'),
  };
}

function countNonNullHeaders(h: CorsHeaderSnapshot): number {
  return Object.values(h).filter((v) => v !== null && v !== '').length;
}

export const StreamAuditService = StreamAuditServiceEngine.getInstance();

/**
 * Attach complete HLS.js lifecycle telemetry + manifest load attempt logging to any player instance.
 */
export function attachHlsAuditListeners(
  hls: Hls,
  playerLabel: string,
  streamUrl: string
): () => void {
  const fragStart = new Map<string | number, number>();
  let manifestLoadStartedAt = 0;

  StreamAuditService.updateLocalPlayer({
    playerLabel,
    activeUrl: streamUrl,
    sourceKind: 'HLS',
    hlsAttached: true,
    manifestLoaded: false,
    manifestParsed: false,
    fragmentsLoaded: 0,
    lastHlsError: null,
  });

  const onMediaAttached = () => {
    StreamAuditService.updateLocalPlayer({ lastHlsEvent: 'MEDIA_ATTACHED', lastHlsEventAt: Date.now() });
    StreamAuditService.logEvent({
      source: 'LOCAL_PLAYER',
      channel: 'HLS_JS',
      severity: 'info',
      event: 'AUDIT_HLS_MEDIA_ATTACHED',
      message: `[${playerLabel}] Hls.js attached to <video> MediaSource.`,
      details: { playerLabel, streamUrl },
    });
  };

  const onManifestLoading = (_ev: string, data: any) => {
    const manifestUrl = data?.url || streamUrl;
    manifestLoadStartedAt = performance.now();
    StreamAuditService.updateLocalPlayer({ lastHlsEvent: 'MANIFEST_LOADING', lastHlsEventAt: Date.now() });
    StreamAuditService.recordManifestLoadAttempt({
      playerLabel,
      url: manifestUrl,
      method: 'HLS_JS',
      status: 'LOADING',
      httpStatus: null,
      latencyMs: null,
    });
  };

  const onManifestLoaded = (_ev: string, data: any) => {
    const manifestUrl = data?.url || streamUrl;
    const latency = manifestLoadStartedAt > 0 ? Math.max(1, Math.round(performance.now() - manifestLoadStartedAt)) : null;
    const levelsCount = Array.isArray(data?.levels) ? data.levels.length : hls.levels?.length || 0;
    const httpCode = data?.networkDetails?.status || 200;

    StreamAuditService.updateLocalPlayer({
      manifestLoaded: true,
      hlsLevelsCount: levelsCount,
      hlsErrorCount: 0,
      lastHlsError: null,
      lastHlsEvent: 'MANIFEST_LOADED',
      lastHlsEventAt: Date.now(),
    });
    StreamAuditService.recordManifestLoadAttempt({
      playerLabel,
      url: manifestUrl,
      method: 'HLS_JS',
      status: 'LOADED',
      httpStatus: httpCode,
      latencyMs: latency,
      variantCount: levelsCount,
    });
  };

  const onManifestParsed = (_ev: string, data: any) => {
    const first = data?.levels?.[0];
    const res = first?.width && first?.height ? `${first.width}x${first.height}` : 'Auto';
    const kbps = first?.bitrate ? Math.round(first.bitrate / 1000) : 0;
    StreamAuditService.updateLocalPlayer({
      manifestParsed: true,
      hlsLevelsCount: data?.levels?.length || hls.levels.length,
      currentLevelIndex: hls.currentLevel,
      currentResolution: res,
      currentBitrateKbps: kbps,
      lastHlsEvent: 'MANIFEST_PARSED',
      lastHlsEventAt: Date.now(),
    });
    StreamAuditService.logEvent({
      source: 'LOCAL_PLAYER',
      channel: 'HLS_JS',
      severity: 'success',
      event: 'AUDIT_HLS_MANIFEST_PARSED',
      message: `[${playerLabel}] Manifest parsed: ${data?.levels?.length || 0} levels (${res} @ ${kbps} kbps).`,
      details: {
        playerLabel,
        levels: (data?.levels || []).map((l: any) => ({
          bitrate: l.bitrate,
          width: l.width,
          height: l.height,
          codecs: l.codecs || l.videoCodec,
        })),
      },
    });
  };

  const onLevelSwitched = (_ev: string, data: any) => {
    const lvl = hls.levels?.[data?.level];
    const res = lvl?.width && lvl?.height ? `${lvl.width}x${lvl.height}` : 'Auto';
    const kbps = lvl?.bitrate ? Math.round(lvl.bitrate / 1000) : 0;
    StreamAuditService.updateLocalPlayer({
      currentLevelIndex: data?.level ?? -1,
      currentResolution: res,
      currentBitrateKbps: kbps,
      lastHlsEvent: 'LEVEL_SWITCHED',
      lastHlsEventAt: Date.now(),
    });
    StreamAuditService.logEvent({
      source: 'LOCAL_PLAYER',
      channel: 'HLS_JS',
      severity: 'info',
      event: 'AUDIT_HLS_LEVEL_SWITCHED',
      message: `[${playerLabel}] Level switched -> #${data?.level} (${res} @ ${kbps} kbps).`,
      details: { playerLabel, level: data?.level, res, kbps },
    });
  };

  const onFragLoading = (_ev: string, data: any) => {
    const key = data?.frag?.sn ?? data?.frag?.relurl ?? 'frag';
    fragStart.set(key, performance.now());
  };

  const onFragLoaded = (_ev: string, data: any) => {
    const key = data?.frag?.sn ?? data?.frag?.relurl ?? 'frag';
    const started = fragStart.get(key);
    fragStart.delete(key);
    const latency = started ? Math.max(1, Math.round(performance.now() - started)) : null;
    const prev = StreamAuditService.getState().localPlayer;
    StreamAuditService.updateLocalPlayer({
      fragmentsLoaded: prev.fragmentsLoaded + 1,
      lastFragmentLatencyMs: latency,
      hlsErrorCount: 0,
      lastHlsError: null,
      lastHlsEvent: 'FRAG_LOADED',
      lastHlsEventAt: Date.now(),
    });
  };

  const onError = (_ev: string, data: any) => {
    const prev = StreamAuditService.getState().localPlayer;
    const isAutoRecoverable =
      data?.type === Hls.ErrorTypes.MEDIA_ERROR || data?.type === Hls.ErrorTypes.NETWORK_ERROR;
    const msg = `${data?.type || 'HLS_ERROR'} / ${data?.details || 'unknown'} (fatal=${Boolean(data?.fatal)}${
      data?.response?.code ? `, HTTP ${data.response.code}` : ''
    })`;

    if (
      data?.details === 'manifestLoadError' ||
      data?.details === 'manifestLoadTimeOut' ||
      data?.details === 'manifestParsingError' ||
      data?.details === 'levelLoadError'
    ) {
      const latency = manifestLoadStartedAt > 0 ? Math.max(1, Math.round(performance.now() - manifestLoadStartedAt)) : null;
      StreamAuditService.recordManifestLoadAttempt({
        playerLabel,
        url: data?.url || streamUrl,
        method: 'HLS_JS',
        status: 'FAILED',
        httpStatus: data?.response?.code || null,
        latencyMs: latency,
        errorDetail: msg,
        severity: data?.fatal && !isAutoRecoverable ? 'error' : 'warn',
      });
    }

    StreamAuditService.updateLocalPlayer({
      hlsErrorCount: data?.fatal && !isAutoRecoverable ? prev.hlsErrorCount + 1 : prev.hlsErrorCount,
      lastHlsError: data?.fatal ? msg : prev.lastHlsError,
      lastHlsEvent: `ERROR:${data?.details || 'unknown'}`,
      lastHlsEventAt: Date.now(),
    });
    StreamAuditService.logEvent({
      source: 'LOCAL_PLAYER',
      channel: 'HLS_JS',
      severity: data?.fatal && !isAutoRecoverable ? 'error' : 'warn',
      event: 'AUDIT_HLS_ERROR',
      message: `[${playerLabel}] ${msg}`,
      details: {
        playerLabel,
        type: data?.type,
        details: data?.details,
        fatal: data?.fatal,
        url: data?.url || data?.frag?.url || streamUrl,
        responseCode: data?.response?.code,
        reason: data?.reason,
      },
    });
  };

  hls.on(Hls.Events.MEDIA_ATTACHED, onMediaAttached);
  hls.on(Hls.Events.MANIFEST_LOADING, onManifestLoading);
  hls.on(Hls.Events.MANIFEST_LOADED, onManifestLoaded);
  hls.on(Hls.Events.MANIFEST_PARSED, onManifestParsed);
  hls.on(Hls.Events.LEVEL_SWITCHED, onLevelSwitched);
  hls.on(Hls.Events.FRAG_LOADING, onFragLoading);
  hls.on(Hls.Events.FRAG_LOADED, onFragLoaded);
  hls.on(Hls.Events.ERROR, onError);

  return () => {
    hls.off(Hls.Events.MEDIA_ATTACHED, onMediaAttached);
    hls.off(Hls.Events.MANIFEST_LOADING, onManifestLoading);
    hls.off(Hls.Events.MANIFEST_LOADED, onManifestLoaded);
    hls.off(Hls.Events.MANIFEST_PARSED, onManifestParsed);
    hls.off(Hls.Events.LEVEL_SWITCHED, onLevelSwitched);
    hls.off(Hls.Events.FRAG_LOADING, onFragLoading);
    hls.off(Hls.Events.FRAG_LOADED, onFragLoaded);
    hls.off(Hls.Events.ERROR, onError);
  };
}

/**
 * Attach HTML5 <video> DOM event telemetry for both HLS and direct MP4/MediaStream playback.
 */
export function attachVideoAuditListeners(
  video: HTMLVideoElement,
  playerLabel: string,
  streamUrl: string,
  sourceKind: LocalPlayerSnapshot['sourceKind']
): () => void {
  const syncVideoSnapshot = (extra?: Partial<LocalPlayerSnapshot>) => {
    let bufferedSec = 0;
    try {
      if (video.buffered && video.buffered.length > 0) {
        bufferedSec = Math.round((video.buffered.end(video.buffered.length - 1) - video.currentTime) * 10) / 10;
      }
    } catch {}
    StreamAuditService.updateLocalPlayer({
      playerLabel,
      activeUrl: streamUrl,
      sourceKind,
      videoReadyState: video.readyState,
      videoNetworkState: video.networkState,
      videoPaused: video.paused,
      videoMuted: video.muted,
      videoCurrentTime: Math.round(video.currentTime * 10) / 10,
      videoBufferedSec: Math.max(0, bufferedSec),
      videoWidth: video.videoWidth || 0,
      videoHeight: video.videoHeight || 0,
      videoErrorCode: video.error ? video.error.code : null,
      videoErrorMessage: video.error ? video.error.message || `MediaError ${video.error.code}` : null,
      ...extra,
    });
  };

  syncVideoSnapshot();

  const onLoadedMetadata = () => {
    syncVideoSnapshot();
    StreamAuditService.logEvent({
      source: 'LOCAL_PLAYER',
      channel: 'VIDEO_DOM',
      severity: 'info',
      event: 'VIDEO_LOADED_METADATA',
      message: `[${playerLabel}] <video> metadata ready (${video.videoWidth}x${video.videoHeight}, readyState=${video.readyState}).`,
      details: { playerLabel, streamUrl, width: video.videoWidth, height: video.videoHeight },
    });
  };

  let waitingTimer: ReturnType<typeof setTimeout> | null = null;
  const clearWaitingTimer = () => {
    if (waitingTimer !== null) {
      clearTimeout(waitingTimer);
      waitingTimer = null;
    }
  };

  const onPlaying = () => {
    clearWaitingTimer();
    syncVideoSnapshot();
    StreamAuditService.logEvent({
      source: 'LOCAL_PLAYER',
      channel: 'VIDEO_DOM',
      severity: 'success',
      event: 'VIDEO_PLAYING',
      message: `[${playerLabel}] <video> rendering live frames (${video.videoWidth}x${video.videoHeight}).`,
      details: { playerLabel, streamUrl, muted: video.muted },
    });
  };

  const onWaiting = () => {
    clearWaitingTimer();
    syncVideoSnapshot();
    // Ignore transient loop-boundary or initial startup waiting (<1500ms)
    waitingTimer = setTimeout(() => {
      waitingTimer = null;
      if (video.paused || video.ended || video.readyState >= 3) return;
      StreamAuditService.logEvent({
        source: 'LOCAL_PLAYER',
        channel: 'VIDEO_DOM',
        severity: 'warn',
        event: 'VIDEO_WAITING',
        message: `[${playerLabel}] <video> stalled/buffering >1.5s (readyState=${video.readyState}, networkState=${video.networkState}).`,
        details: { playerLabel, streamUrl },
      });
    }, 1500);
  };

  const onCanPlay = () => {
    clearWaitingTimer();
    syncVideoSnapshot();
  };

    const onError = () => {
      clearWaitingTimer();
      syncVideoSnapshot();
      const currentSrcAttr = video.getAttribute('src');
      if ((!currentSrcAttr && !video.currentSrc && !video.srcObject) || !video.error) {
        return;
      }
      StreamAuditService.logEvent({
        source: 'LOCAL_PLAYER',
        channel: 'VIDEO_DOM',
        severity: sourceKind === 'HLS' && video.error.code === 4 ? 'warn' : 'error',
        event: 'VIDEO_MEDIA_ERROR',
        message: `[${playerLabel}] <video> MediaError code ${video.error.code}: ${
          video.error.message || 'Decode or source fetch failure'
        }`,
        details: { playerLabel, streamUrl, errorCode: video.error.code, networkState: video.networkState },
      });
    };

  video.addEventListener('loadedmetadata', onLoadedMetadata);
  video.addEventListener('playing', onPlaying);
  video.addEventListener('canplay', onCanPlay);
  video.addEventListener('waiting', onWaiting);
  video.addEventListener('error', onError);

  return () => {
    clearWaitingTimer();
    video.removeEventListener('loadedmetadata', onLoadedMetadata);
    video.removeEventListener('playing', onPlaying);
    video.removeEventListener('canplay', onCanPlay);
    video.removeEventListener('waiting', onWaiting);
    video.removeEventListener('error', onError);
  };
}
