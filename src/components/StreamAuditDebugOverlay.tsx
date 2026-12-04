/**
 * StreamAuditDebugOverlay - Persistent Floating Technical Broadcast & Streaming Audit Window
 *
 * Capabilities:
 * 1. Exposes `registerYouTubeIFrameApiListeners()` and automatically discovers mounted YouTube
 *    <iframe> elements in the DOM to bind YouTube IFrame API `onReady`, `onStateChange`, and `onError`.
 * 2. Detects and reports cross-origin frame access errors (`SecurityError`, CSP violations, CORS blocks).
 * 3. Intercepts `.m3u8` manifest fetch failures and tracks HLS.js manifest load attempts.
 * 4. Persists window open/tab state and audit logs in localStorage across navigation/reloads.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  Globe,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  Terminal,
  Trash2,
  Tv,
  X,
  Youtube,
} from 'lucide-react';
import {
  AuditChannel,
  AuditEventEntry,
  CrossOriginFrameError,
  HlsManifestAttempt,
  ManifestProbeResult,
  StreamAuditService,
  StreamAuditState,
} from '../services/streamAuditService';
import { extractYouTubeVideoId } from '../utils/youtube';

type AuditTab = 'isolation' | 'cors_manifest' | 'events' | 'dom_inspector';
type EventFilter = 'ALL' | AuditChannel | 'ERRORS';

const UI_STORAGE_KEY = 'apex_stream_audit_ui_v1';

interface PersistedUiState {
  isOpen: boolean;
  isExpanded: boolean;
  activeTab: AuditTab;
}

export interface RegisterYouTubeIFrameOptions {
  playerLabel?: string;
  videoId?: string;
  onReady?: (event: unknown) => void;
  onStateChange?: (event: unknown) => void;
  onError?: (event: unknown) => void;
}

/**
 * Registers YouTube IFrame API listeners (`onReady`, `onStateChange`, `onError`)
 * onto a mounted <iframe> element or element ID and immediately probes cross-origin access status.
 */
export function registerYouTubeIFrameApiListeners(
  target: HTMLIFrameElement | string,
  options?: RegisterYouTubeIFrameOptions
): void {
  if (typeof document === 'undefined') return;
  const iframeEl =
    typeof target === 'string'
      ? (document.getElementById(target) as HTMLIFrameElement | null)
      : target;

  if (!iframeEl || iframeEl.tagName !== 'IFRAME') return;

  const src = iframeEl.getAttribute('src') || iframeEl.src || '';
  const detectedId = options?.videoId || extractYouTubeVideoId(src) || 'unknown';
  const label = options?.playerLabel || iframeEl.title || `YouTube IFrame (${detectedId})`;

  StreamAuditService.registerYouTubeIFrame(iframeEl, label, detectedId);
  StreamAuditService.probeCrossOriginFrameAccess(iframeEl, label);
  if (!/^widget\d+$/.test(iframeEl.id || '')) {
    StreamAuditService.attachYouTubeIframeApiToElement(iframeEl, label, detectedId);
  }

  if (options?.onReady || options?.onStateChange || options?.onError) {
    const handlers = StreamAuditService.createYouTubeApiAuditHandlers(label, detectedId);
    const yt = (window as unknown as { YT?: { Player?: new (...args: unknown[]) => unknown } }).YT;
    if (yt?.Player) {
      try {
        new yt.Player(iframeEl, {
          events: {
            onReady: (e: unknown) => {
              handlers.onReady(e);
              options.onReady?.(e);
            },
            onStateChange: (e: unknown) => {
              handlers.onStateChange(e);
              options.onStateChange?.(e);
            },
            onError: (e: unknown) => {
              handlers.onError(e);
              options.onError?.(e);
            },
          },
        });
      } catch {}
    }
  }
}

export function reportCrossOriginFrameError(
  playerLabel: string,
  frameSrc: string,
  err: unknown
): void {
  const e = err as DOMException | Error | undefined;
  StreamAuditService.logEvent({
    source: 'YT_IFRAME',
    channel: 'CROSS_ORIGIN',
    severity: 'error',
    event: `CROSS_ORIGIN_${(e?.name || 'SecurityError').toUpperCase()}`,
    message: `[${playerLabel}] ${e?.message || 'Cross-origin frame access blocked'}`,
    details: { playerLabel, frameSrc, errorName: e?.name || 'SecurityError' },
  });
}

export function reportManifestFetchFailure(
  playerLabel: string,
  url: string,
  httpStatus: number | null,
  errorDetail: string,
  latencyMs: number | null = null
): void {
  StreamAuditService.recordManifestLoadAttempt({
    playerLabel,
    url,
    method: 'FETCH_PROBE',
    status: 'FAILED',
    httpStatus,
    latencyMs,
    errorDetail,
  });
}

function loadUiState(): PersistedUiState {
  if (typeof window === 'undefined') {
    return { isOpen: true, isExpanded: false, activeTab: 'isolation' };
  }
  try {
    const raw = window.localStorage.getItem(UI_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedUiState>;
      return {
        isOpen: typeof parsed.isOpen === 'boolean' ? parsed.isOpen : true,
        isExpanded: typeof parsed.isExpanded === 'boolean' ? parsed.isExpanded : false,
        activeTab: parsed.activeTab || 'isolation',
      };
    }
  } catch {}
  return { isOpen: true, isExpanded: false, activeTab: 'isolation' };
}

const READY_STATE_TEXT: Record<number, string> = {
  0: '0 HAVE_NOTHING',
  1: '1 HAVE_METADATA',
  2: '2 HAVE_CURRENT_DATA',
  3: '3 HAVE_FUTURE_DATA',
  4: '4 HAVE_ENOUGH_DATA',
};

const NETWORK_STATE_TEXT: Record<number, string> = {
  0: '0 NETWORK_EMPTY',
  1: '1 NETWORK_IDLE',
  2: '2 NETWORK_LOADING',
  3: '3 NETWORK_NO_SOURCE',
};

export const StreamAuditDebugOverlay: React.FC = () => {
  const initialUi = useMemo(() => loadUiState(), []);
  const [isOpen, setIsOpen] = useState<boolean>(initialUi.isOpen);
  const [isExpanded, setIsExpanded] = useState<boolean>(initialUi.isExpanded);
  const [activeTab, setActiveTab] = useState<AuditTab>(initialUi.activeTab);
  const [eventFilter, setEventFilter] = useState<EventFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [pauseScroll, setPauseScroll] = useState<boolean>(false);
  const [expandedEventIds, setExpandedEventIds] = useState<Record<string, boolean>>({});
  const [customProbeUrl, setCustomProbeUrl] = useState<string>('/api/stream/youtube/loopback/live.m3u8');
  const [copiedBanner, setCopiedBanner] = useState<boolean>(false);
  const [discoveredIframesCount, setDiscoveredIframesCount] = useState<number>(0);
  const [auditState, setAuditState] = useState<StreamAuditState>(() => StreamAuditService.getState());

  const eventListEndRef = useRef<HTMLDivElement>(null);
  const scannedIframesRef = useRef<WeakMap<HTMLIFrameElement, string>>(new WeakMap());

  // Persist floating debug window UI preferences
  useEffect(() => {
    try {
      window.localStorage.setItem(
        UI_STORAGE_KEY,
        JSON.stringify({ isOpen, isExpanded, activeTab })
      );
    } catch {}
  }, [isOpen, isExpanded, activeTab]);

  // Subscribe to real-time StreamAuditService telemetry
  useEffect(() => {
    const unsub = StreamAuditService.subscribe((next) => {
      setAuditState(next);
    });
    return unsub;
  }, []);

  // Discover and bind YouTube IFrame API listeners (`onReady`, `onStateChange`, `onError`)
  // and cross-origin checks on all mounted YouTube <iframe> elements in the DOM
  const scanAndBindYouTubeIframes = useCallback((forceReprobe = false) => {
    if (typeof document === 'undefined') return;
    const frames = Array.from(document.querySelectorAll('iframe')).filter((el) => {
      const src = el.getAttribute('src') || el.src || '';
      return src.includes('youtube.com/embed') || src.includes('youtube-nocookie.com/embed');
    });
    setDiscoveredIframesCount(frames.length);

    frames.forEach((iframe, index) => {
      const src = iframe.getAttribute('src') || iframe.src || '';
      const prevSrc = scannedIframesRef.current.get(iframe);
      if (forceReprobe || prevSrc !== src) {
        scannedIframesRef.current.set(iframe, src);
        const videoId = extractYouTubeVideoId(src) || 'unknown';
        const label = iframe.title || `DOM YouTube IFrame #${index + 1}`;
        registerYouTubeIFrameApiListeners(iframe, { playerLabel: label, videoId });
      }
    });
  }, []);

  // MutationObserver for dynamic YouTube iframes (non-mutating; manifest fetch attempts
  // are tracked via Hls.js, PerformanceObserver, and StreamAuditService HTTP probes)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    scanAndBindYouTubeIframes(false);

    const observer = new MutationObserver(() => {
      scanAndBindYouTubeIframes(false);
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src'],
    });

    return () => {
      observer.disconnect();
    };
  }, [scanAndBindYouTubeIframes]);

  // Global hotkeys (Alt+A / Ctrl+Shift+A) & custom audit trigger event
  useEffect(() => {
    const onOpenEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: AuditTab; runProbe?: boolean }>)?.detail;
      setIsOpen(true);
      if (detail?.tab) setActiveTab(detail.tab);
      scanAndBindYouTubeIframes(true);
      if (detail?.runProbe !== false) {
        void StreamAuditService.runFullAudit();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') || (e.altKey && e.key.toLowerCase() === 'a')) {
        e.preventDefault();
        setIsOpen((prev) => {
          const next = !prev;
          if (next) {
            scanAndBindYouTubeIframes(true);
            void StreamAuditService.runFullAudit();
          }
          return next;
        });
      }
    };

    window.addEventListener('apex:open-stream-audit', onOpenEvent);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('apex:open-stream-audit', onOpenEvent);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [scanAndBindYouTubeIframes]);

  useEffect(() => {
    if (!isOpen) return;
    void StreamAuditService.runFullAudit();
    const timer = setInterval(() => {
      void StreamAuditService.pollBackendRelayStatus();
    }, 5000);
    return () => clearInterval(timer);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && activeTab === 'events' && !pauseScroll) {
      eventListEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [auditState.events.length, isOpen, activeTab, pauseScroll]);

  const errorCount = useMemo(
    () => auditState.events.filter((e) => e.severity === 'error').length,
    [auditState.events]
  );

  const criticalFindingsCount = useMemo(
    () => auditState.findings.filter((f) => f.severity === 'critical').length,
    [auditState.findings]
  );

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return auditState.events.filter((ev) => {
      if (eventFilter === 'ERRORS' && ev.severity !== 'error' && ev.severity !== 'warn') return false;
      if (eventFilter !== 'ALL' && eventFilter !== 'ERRORS' && ev.channel !== eventFilter) return false;
      if (q) {
        const hay = `${ev.event} ${ev.message} ${ev.source} ${ev.channel} ${JSON.stringify(ev.details || {})}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditState.events, eventFilter, searchQuery]);

  const handleCopyReport = async () => {
    try {
      await navigator.clipboard.writeText(StreamAuditService.exportDiagnosticReport());
      setCopiedBanner(true);
      setTimeout(() => setCopiedBanner(false), 2200);
    } catch {}
  };

  const handleDownloadReport = () => {
    const json = StreamAuditService.exportDiagnosticReport();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex-stream-audit-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCustomProbe = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = customProbeUrl.trim();
    if (!url) return;
    await StreamAuditService.probeUrl('custom_probe', 'Custom Engineer Probe', url);
  };

  const toggleEventDetails = (id: string) => {
    setExpandedEventIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const {
    localPlayer,
    youtubeIFrame,
    backendRelay,
    probes,
    findings,
    crossOriginErrors,
    manifestAttempts,
  } = auditState;

  const localHealthy = localPlayer.videoReadyState >= 2 || localPlayer.manifestParsed;
  const ytHealthy = youtubeIFrame.ytPlayerState === 1 && youtubeIFrame.ytErrorCode === null;

  // Minimized Persistent HUD Pill
  if (!isOpen) {
    return (
      <div className="fixed bottom-4 right-4 z-[90] flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setIsOpen(true);
            scanAndBindYouTubeIframes(true);
            void StreamAuditService.runFullAudit();
          }}
          className="group flex items-center gap-2.5 bg-slate-950/95 hover:bg-slate-900 text-slate-100 border border-slate-700 hover:border-cyan-500/70 px-3.5 py-2 rounded-xl shadow-2xl backdrop-blur-md transition-all font-mono text-xs"
          title="Restore Persistent Stream Audit Debug Window (Alt+A / Ctrl+Shift+A)"
        >
          <Terminal className="w-4 h-4 text-cyan-400 group-hover:scale-110 transition-transform" />
          <span className="font-bold tracking-wide">STREAM AUDIT</span>

          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px]">
            <span className={`w-2 h-2 rounded-full ${localHealthy ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            <span>M3U8:{manifestAttempts.length}</span>
          </span>

          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px]">
            <span
              className={`w-2 h-2 rounded-full ${
                youtubeIFrame.ytErrorCode !== null
                  ? 'bg-red-500 animate-pulse'
                  : ytHealthy
                  ? 'bg-emerald-400'
                  : youtubeIFrame.iframeSrc
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-slate-500'
              }`}
            />
            <span>YT:{youtubeIFrame.onReadyCount}/{youtubeIFrame.onStateChangeCount}/{youtubeIFrame.onErrorCount}</span>
          </span>

          {(errorCount > 0 || crossOriginErrors.length > 0 || criticalFindingsCount > 0) && (
            <span className="px-1.5 py-0.5 rounded bg-red-950 text-red-300 border border-red-700 text-[10px] font-bold">
              {crossOriginErrors.length > 0 ? `X-ORG:${crossOriginErrors.length}` : `${errorCount} ERR`}
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <div
      className={`fixed z-[95] bg-[#060911]/98 border border-slate-700/90 shadow-2xl backdrop-blur-xl text-slate-100 flex flex-col font-sans transition-all ${
        isExpanded
          ? 'inset-3 rounded-2xl'
          : 'bottom-3 right-3 left-3 lg:left-auto lg:w-[820px] h-[440px] max-h-[75vh] rounded-2xl'
      }`}
    >
      {/* Overlay Header */}
      <div className="px-3.5 py-2 bg-slate-950 border-b border-slate-800 rounded-t-2xl flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-cyan-950 border border-cyan-700/70 flex items-center justify-center text-cyan-400 shrink-0">
            <Terminal className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-white">
                Persistent Stream Audit Window
              </h3>
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-900 border border-slate-700 text-cyan-300">
                LOGS:{auditState.events.length}
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-purple-950/70 border border-purple-700/70 text-purple-200">
                YT API R:{youtubeIFrame.onReadyCount} · S:{youtubeIFrame.onStateChangeCount} · E:{youtubeIFrame.onErrorCount}
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-900 border border-slate-700 text-slate-300">
                IFRAMES:{discoveredIframesCount}
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-amber-950/70 border border-amber-700/70 text-amber-200">
                M3U8:{manifestAttempts.length}
              </span>
              {crossOriginErrors.length > 0 && (
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-red-950 border border-red-700 text-red-300 font-bold">
                  X-ORIGIN:{crossOriginErrors.length}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              scanAndBindYouTubeIframes(true);
              void StreamAuditService.runFullAudit();
            }}
            disabled={auditState.isProbing}
            className="px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-black font-bold text-[10px] flex items-center gap-1 transition-colors"
            title="Scan mounted YouTube iframes, check cross-origin frame access, and probe HLS/CORS"
          >
            <RefreshCw className={`w-3 h-3 ${auditState.isProbing ? 'animate-spin' : ''}`} />
            <span>{auditState.isProbing ? 'Probing...' : 'Scan & Probe'}</span>
          </button>

          <button
            type="button"
            onClick={handleCopyReport}
            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-mono flex items-center gap-1 border border-slate-700"
            title="Copy full diagnostic JSON snapshot"
          >
            <Copy className="w-3 h-3" />
            <span>{copiedBanner ? 'Copied' : 'Copy'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadReport}
            className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            title="Download diagnostic report JSON"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            title={isExpanded ? 'Restore compact dock' : 'Expand overlay'}
          >
            {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700"
            title="Collapse to persistent corner HUD pill"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Console Sub-Nav Tabs */}
      <div className="px-3 py-1 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center gap-1 text-[11px]">
        <button
          type="button"
          onClick={() => setActiveTab('isolation')}
          className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 transition-colors ${
            activeTab === 'isolation' ? 'bg-cyan-600 text-black' : 'text-slate-300 hover:bg-slate-800'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>YT API &amp; Isolation</span>
          {findings.length > 0 && (
            <span className="text-[10px] font-mono px-1 rounded bg-black/25">{findings.length}</span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('cors_manifest')}
          className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 transition-colors ${
            activeTab === 'cors_manifest' ? 'bg-cyan-600 text-black' : 'text-slate-300 hover:bg-slate-800'
          }`}
        >
          <Globe className="w-3.5 h-3.5" />
          <span>Manifest Attempts &amp; X-Origin Errors</span>
          {(manifestAttempts.length > 0 || crossOriginErrors.length > 0) && (
            <span className="text-[10px] font-mono px-1 rounded bg-black/25">
              {manifestAttempts.length}/{crossOriginErrors.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('events')}
          className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 transition-colors ${
            activeTab === 'events' ? 'bg-cyan-600 text-black' : 'text-slate-300 hover:bg-slate-800'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>Persisted Event Console</span>
          {errorCount > 0 && (
            <span className="text-[10px] font-mono px-1.5 rounded bg-red-600 text-white">{errorCount}</span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('dom_inspector')}
          className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 transition-colors ${
            activeTab === 'dom_inspector' ? 'bg-cyan-600 text-black' : 'text-slate-300 hover:bg-slate-800'
          }`}
        >
          <FileCode2 className="w-3.5 h-3.5" />
          <span>DOM &amp; RTMP Telemetry</span>
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
        {/* ================================================================= */}
        {/* TAB 1: YT IFRAME API HOOKS + ISOLATION DIFF                       */}
        {/* ================================================================= */}
        {activeTab === 'isolation' && (
          <div className="space-y-3">
            {/* YouTube IFrame API Events Live Strip */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800 mb-2">
                <div className="flex items-center gap-2 font-bold text-white text-[11px]">
                  <Youtube className="w-4 h-4 text-red-500" />
                  <span>YouTube IFrame API Listeners (onReady / onStateChange / onError)</span>
                </div>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold ${
                    youtubeIFrame.ytApiAttached
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-700'
                      : 'bg-slate-900 text-slate-400 border border-slate-700'
                  }`}
                >
                  {youtubeIFrame.ytApiAttached ? 'YT.Player API ATTACHED' : 'AWAITING YT IFRAME'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-[10px]">
                <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-2">
                  <span className="text-slate-400 block">onReady</span>
                  <span className="text-emerald-400 font-bold text-xs">{youtubeIFrame.onReadyCount} fired</span>
                  <span className="text-slate-500 block mt-0.5">
                    {youtubeIFrame.lastOnReadyAt ? new Date(youtubeIFrame.lastOnReadyAt).toLocaleTimeString() : 'Never'}
                  </span>
                </div>
                <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-2">
                  <span className="text-slate-400 block">onStateChange</span>
                  <span className="text-cyan-300 font-bold text-xs">{youtubeIFrame.onStateChangeCount} transitions</span>
                  <span className="text-slate-300 block truncate mt-0.5" title={youtubeIFrame.ytPlayerStateLabel}>
                    {youtubeIFrame.ytPlayerStateLabel}
                  </span>
                </div>
                <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-2">
                  <span className="text-slate-400 block">onError</span>
                  <span className={youtubeIFrame.onErrorCount > 0 ? 'text-red-400 font-bold text-xs' : 'text-slate-300 font-bold text-xs'}>
                    {youtubeIFrame.onErrorCount} error(s)
                  </span>
                  <span className="text-red-300 block truncate mt-0.5" title={youtubeIFrame.ytErrorReason || 'None'}>
                    {youtubeIFrame.ytErrorReason || 'None'}
                  </span>
                </div>
              </div>
            </div>

            {/* Side-by-Side Comparison Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {/* Local App Player Card */}
              <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-2.5 space-y-2">
                <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                  <div className="flex items-center gap-1.5 font-bold text-white text-[11px]">
                    <Tv className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="truncate">LOCAL ({localPlayer.playerLabel})</span>
                  </div>
                  <span
                    className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                      localHealthy
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-700'
                        : 'bg-amber-950 text-amber-300 border border-amber-700'
                    }`}
                  >
                    {localHealthy ? 'RENDERING' : 'STANDBY'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[10px]">
                  <span className="text-slate-400">Pipeline:</span>
                  <span className="text-white font-bold">{localPlayer.sourceKind}</span>
                  <span className="text-slate-400">Resolution:</span>
                  <span className="text-emerald-400 font-bold">
                    {localPlayer.videoWidth > 0 ? `${localPlayer.videoWidth}x${localPlayer.videoHeight}` : localPlayer.currentResolution}
                  </span>
                  <span className="text-slate-400">Manifests Logged:</span>
                  <span className="text-cyan-300">{manifestAttempts.length} attempt(s)</span>
                </div>
                <div className="text-[10px] font-mono text-slate-400 bg-black/60 border border-slate-800/80 rounded p-1.5 break-all">
                  {localPlayer.activeUrl || '(none)'}
                </div>
              </div>

              {/* YouTube IFrame Card */}
              <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-2.5 space-y-2">
                <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                  <div className="flex items-center gap-1.5 font-bold text-white text-[11px]">
                    <Youtube className="w-3.5 h-3.5 text-red-500" />
                    <span>YOUTUBE IFRAME EMBED</span>
                  </div>
                  <span
                    className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                      youtubeIFrame.ytErrorCode !== null || youtubeIFrame.oEmbedStatus === 401 || youtubeIFrame.oEmbedStatus === 404
                        ? 'bg-red-950 text-red-300 border border-red-700'
                        : ytHealthy
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-700'
                        : 'bg-amber-950 text-amber-300 border border-amber-700'
                    }`}
                  >
                    {youtubeIFrame.ytErrorCode !== null
                      ? `ERR ${youtubeIFrame.ytErrorCode}`
                      : ytHealthy
                      ? 'PLAYING'
                      : youtubeIFrame.iframeSrc
                      ? 'UNSTARTED / BLOCKED'
                      : 'NOT MOUNTED'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[10px]">
                  <span className="text-slate-400">Broadcast ID:</span>
                  <span className="text-white font-bold">{youtubeIFrame.videoId || '(none)'}</span>
                  <span className="text-slate-400">jsapi / origin:</span>
                  <span className={youtubeIFrame.hasEnableJsApi && youtubeIFrame.hasOriginParam ? 'text-emerald-400' : 'text-red-400 font-bold'}>
                    {String(youtubeIFrame.hasEnableJsApi)} / {youtubeIFrame.hasOriginParam ? 'SET' : 'MISSING'}
                  </span>
                  <span className="text-slate-400">oEmbed Check:</span>
                  <span className={youtubeIFrame.oEmbedEmbeddable ? 'text-emerald-400' : youtubeIFrame.oEmbedStatus ? 'text-red-400 font-bold' : 'text-slate-400'}>
                    {youtubeIFrame.oEmbedStatus !== null ? `HTTP ${youtubeIFrame.oEmbedStatus}` : 'Pending'}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-400 bg-black/60 border border-slate-800/80 rounded p-1.5 break-all">
                  {youtubeIFrame.iframeSrc || '(Mount YouTube preview to inspect iframe)'}
                </div>
              </div>
            </div>

            {/* Automated Root-Cause Findings */}
            <div className="space-y-2">
              {findings.map((f) => (
                <div
                  key={f.id}
                  className={`p-2.5 rounded-xl border space-y-1 ${
                    f.severity === 'critical'
                      ? 'bg-red-950/35 border-red-700/80'
                      : f.severity === 'warning'
                      ? 'bg-amber-950/30 border-amber-700/70'
                      : 'bg-emerald-950/30 border-emerald-700/70'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold text-white text-[11px]">
                    {f.severity === 'critical' ? (
                      <AlertOctagon className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    ) : f.severity === 'warning' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                    <span>{f.title}</span>
                  </div>
                  <p className="text-slate-200 text-[11px]">{f.summary}</p>
                  <div className="font-mono text-[10px] text-slate-400 bg-black/50 rounded px-2 py-1 break-all">
                    {f.technicalEvidence}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 2: HLS MANIFEST LOAD ATTEMPTS & CROSS-ORIGIN FRAME ERRORS     */}
        {/* ================================================================= */}
        {activeTab === 'cors_manifest' && (
          <div className="space-y-3">
            {/* Custom Manifest / CORS Probe */}
            <form onSubmit={handleCustomProbe} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={customProbeUrl}
                onChange={(e) => setCustomProbeUrl(e.target.value)}
                placeholder="Enter .m3u8, .mp4, or embed URL to probe manifest & CORS headers..."
                className="flex-1 min-w-[240px] bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 font-mono text-[11px] text-white focus:outline-none focus:border-cyan-500"
              />
              <button
                type="submit"
                className="px-3 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-black font-bold text-[11px]"
              >
                Probe Manifest / CORS
              </button>
            </form>

            {/* Detected Cross-Origin Frame Access Errors */}
            <div className="bg-slate-950 border border-red-900/60 rounded-xl p-2.5 space-y-2">
              <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                <div className="flex items-center gap-1.5 font-bold text-red-300 text-[11px]">
                  <Lock className="w-3.5 h-3.5 text-red-400" />
                  <span>Detected Cross-Origin Frame Access Errors ({crossOriginErrors.length})</span>
                </div>
              </div>
              {crossOriginErrors.length === 0 ? (
                <div className="text-[10px] font-mono text-slate-400">
                  No cross-origin frame access errors logged yet. Mount a YouTube iframe or click Scan &amp; Probe.
                </div>
              ) : (
                <div className="space-y-1 max-h-36 overflow-y-auto font-mono text-[10px]">
                  {crossOriginErrors
                    .slice()
                    .reverse()
                    .map((err: CrossOriginFrameError) => (
                      <div
                        key={err.id}
                        className="p-1.5 rounded bg-red-950/35 border border-red-800/50 text-red-200"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="font-bold text-red-300">
                            [{err.timeFormatted}] {err.errorName} · {err.accessTarget}
                          </span>
                          <span className="text-slate-400">{err.playerLabel}</span>
                        </div>
                        <div className="break-all text-slate-200 mt-0.5">{err.errorMessage}</div>
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* HLS Manifest Load Attempts Ledger */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 space-y-2">
              <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                <span className="font-bold text-cyan-300 text-[11px]">
                  HLS Manifest Load Attempts ({manifestAttempts.length})
                </span>
              </div>
              {manifestAttempts.length === 0 ? (
                <div className="text-[10px] font-mono text-slate-400">
                  No .m3u8 manifest load attempts captured yet.
                </div>
              ) : (
                <div className="space-y-1 max-h-40 overflow-y-auto font-mono text-[10px]">
                  {manifestAttempts
                    .slice()
                    .reverse()
                    .map((att: HlsManifestAttempt) => (
                      <div
                        key={att.id}
                        className={`p-1.5 rounded border flex flex-wrap items-center justify-between gap-2 ${
                          att.status === 'FAILED'
                            ? 'bg-red-950/30 border-red-800/50 text-red-200'
                            : att.status === 'LOADED'
                            ? 'bg-emerald-950/25 border-emerald-800/40 text-emerald-200'
                            : 'bg-slate-900 border-slate-800 text-slate-200'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <span className="text-slate-400 mr-1.5">[{att.timeFormatted}]</span>
                          <span className="font-bold mr-1.5">{att.method}</span>
                          <span className="break-all">{att.url}</span>
                          {att.errorDetail && <div className="text-red-300 mt-0.5">{att.errorDetail}</div>}
                        </div>
                        <div className="shrink-0 flex items-center gap-1.5">
                          <span>{att.httpStatus !== null ? `HTTP ${att.httpStatus}` : att.status}</span>
                          {att.latencyMs !== null && <span className="text-slate-400">{att.latencyMs}ms</span>}
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* HTTP & CORS Header Probe Details */}
            <div className="space-y-2">
              {Object.values(probes).map((probe: ManifestProbeResult) => (
                <div key={probe.id} className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-1">
                    <div>
                      <span className="font-bold text-white text-[11px]">{probe.targetName}</span>
                      <span className="ml-2 text-[10px] font-mono text-slate-400 break-all">{probe.url}</span>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
                        probe.ok
                          ? 'bg-emerald-950 text-emerald-300 border border-emerald-700'
                          : 'bg-red-950 text-red-300 border border-red-700'
                      }`}
                    >
                      {probe.httpStatus !== null ? `HTTP ${probe.httpStatus}` : probe.statusText} ({probe.latencyMs}ms)
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 font-mono text-[10px]">
                    <div className="bg-slate-900/70 p-1.5 rounded border border-slate-800">
                      <span className="text-slate-500 block">ACAO</span>
                      <span className={probe.headers.accessControlAllowOrigin ? 'text-emerald-300' : 'text-amber-300'}>
                        {probe.playlistType === 'STANDBY'
                          ? `${probe.headers.accessControlAllowOrigin || '*'} (Standby Ready)`
                          : probe.headers.accessControlAllowOrigin || '(blocked/none)'}
                      </span>
                    </div>
                    <div className="bg-slate-900/70 p-1.5 rounded border border-slate-800">
                      <span className="text-slate-500 block">Content-Type</span>
                      <span className="text-slate-200">{probe.headers.contentType || 'Standby'}</span>
                    </div>
                    <div className="bg-slate-900/70 p-1.5 rounded border border-slate-800">
                      <span className="text-slate-500 block">Manifest Type</span>
                      <span className={probe.playlistType === 'STANDBY' ? 'text-amber-300' : 'text-cyan-300'}>
                        {probe.playlistType}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 3: PERSISTED EVENT CONSOLE                                    */}
        {/* ================================================================= */}
        {activeTab === 'events' && (
          <div className="space-y-2 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-1.5 bg-slate-950 p-2 rounded-xl border border-slate-800">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    'ALL',
                    'YT_IFRAME_API',
                    'CROSS_ORIGIN',
                    'HLS_MANIFEST',
                    'HLS_JS',
                    'VIDEO_DOM',
                    'CORS_HTTP',
                    'ERRORS',
                  ] as EventFilter[]
                ).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setEventFilter(f)}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold transition-colors ${
                      eventFilter === f ? 'bg-cyan-600 text-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <div className="relative">
                  <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter..."
                    className="bg-slate-900 border border-slate-700 rounded pl-6 pr-2 py-0.5 text-[10px] font-mono text-white w-28 focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setPauseScroll(!pauseScroll)}
                  className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] font-mono flex items-center gap-1 text-slate-300 hover:text-white"
                >
                  {pauseScroll ? <Play className="w-3 h-3 text-emerald-400" /> : <Pause className="w-3 h-3 text-amber-400" />}
                  <span>{pauseScroll ? 'Resume' : 'Auto'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => StreamAuditService.clearEvents()}
                  className="p-1 rounded bg-slate-900 border border-slate-700 text-slate-400 hover:text-red-400"
                  title="Clear persisted audit logs"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="bg-black/80 border border-slate-800 rounded-xl p-2 font-mono text-[10px] space-y-1 max-h-[260px] overflow-y-auto">
              {filteredEvents.length === 0 ? (
                <div className="py-6 text-center text-slate-500">No matching events captured yet.</div>
              ) : (
                filteredEvents.map((ev: AuditEventEntry) => {
                  const expanded = Boolean(expandedEventIds[ev.id]);
                  return (
                    <div
                      key={ev.id}
                      className={`rounded px-2 py-1 border ${
                        ev.severity === 'error'
                          ? 'bg-red-950/35 border-red-800/60 text-red-200'
                          : ev.severity === 'warn'
                          ? 'bg-amber-950/25 border-amber-800/50 text-amber-200'
                          : ev.severity === 'success'
                          ? 'bg-emerald-950/25 border-emerald-800/40 text-emerald-200'
                          : 'bg-slate-950/60 border-slate-800/60 text-slate-200'
                      }`}
                    >
                      <div
                        className="flex items-start gap-1.5 cursor-pointer"
                        onClick={() => ev.details && toggleEventDetails(ev.id)}
                      >
                        <span className="text-slate-500 shrink-0">{ev.timeFormatted}</span>
                        <span className="px-1 rounded bg-slate-900 border border-slate-700 text-[9px] text-cyan-300 shrink-0">
                          {ev.channel}
                        </span>
                        <span className="font-bold text-white shrink-0">{ev.event}</span>
                        <span className="flex-1 break-words">{ev.message}</span>
                        {ev.details && (
                          <span className="text-slate-400 shrink-0">
                            {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                          </span>
                        )}
                      </div>
                      {expanded && ev.details && (
                        <pre className="mt-1 p-1.5 rounded bg-black/80 border border-slate-800 text-[10px] text-cyan-300 overflow-x-auto">
                          {JSON.stringify(ev.details, null, 2)}
                        </pre>
                      )}
                    </div>
                  );
                })
              )}
              <div ref={eventListEndRef} />
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 4: PLAYER DOM & RTMP INSPECTOR                                */}
        {/* ================================================================= */}
        {activeTab === 'dom_inspector' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 font-mono text-[10px]">
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 space-y-1.5">
              <div className="font-bold text-emerald-400 flex items-center gap-1.5 border-b border-slate-800 pb-1">
                <Tv className="w-3.5 h-3.5" />
                <span>LOCAL &lt;video&gt; &amp; HLS.js</span>
              </div>
              <div>Player: {localPlayer.playerLabel}</div>
              <div>Last HLS Event: {localPlayer.lastHlsEvent}</div>
              <div>Levels / Frags: {localPlayer.hlsLevelsCount} / {localPlayer.fragmentsLoaded}</div>
              <div>readyState: {READY_STATE_TEXT[localPlayer.videoReadyState]}</div>
              <div>networkState: {NETWORK_STATE_TEXT[localPlayer.videoNetworkState]}</div>
              <div>Buffered: {localPlayer.videoBufferedSec}s · Time: {localPlayer.videoCurrentTime}s</div>
              <div>Dimensions: {localPlayer.videoWidth}x{localPlayer.videoHeight}</div>
              <div className="text-red-300 break-all">Error: {localPlayer.lastHlsError || localPlayer.videoErrorMessage || 'None'}</div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 space-y-1.5">
              <div className="font-bold text-red-400 flex items-center gap-1.5 border-b border-slate-800 pb-1">
                <Youtube className="w-3.5 h-3.5" />
                <span>YOUTUBE IFRAME &amp; API</span>
              </div>
              <div className="break-all">Label: {youtubeIFrame.playerLabel}</div>
              <div>Video ID: {youtubeIFrame.videoId || '(none)'}</div>
              <div>YT.Player API Attached: {String(youtubeIFrame.ytApiAttached)}</div>
              <div>onReady / onStateChange / onError: {youtubeIFrame.onReadyCount} / {youtubeIFrame.onStateChangeCount} / {youtubeIFrame.onErrorCount}</div>
              <div>PostMessage Rx: {youtubeIFrame.postMessageCount}</div>
              <div>referrerPolicy: {youtubeIFrame.referrerPolicy}</div>
              <div>DOM Box: {youtubeIFrame.boundingWidth}x{youtubeIFrame.boundingHeight}px</div>
              <div className="text-red-300 break-all">Error: {youtubeIFrame.ytErrorReason || youtubeIFrame.oEmbedError || 'None'}</div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 space-y-1.5">
              <div className="font-bold text-cyan-400 flex items-center gap-1.5 border-b border-slate-800 pb-1">
                <Radio className="w-3.5 h-3.5" />
                <span>BACKEND RTMP RELAY</span>
              </div>
              <div>Status: {backendRelay.status.toUpperCase()}</div>
              <div className="break-all">Source: {backendRelay.actualInputSource || '(none)'}</div>
              <div>Fallback Slate: {String(backendRelay.fallbackUsed)}</div>
              <div className="break-all">Reason: {backendRelay.fallbackReason || 'None'}</div>
              <div>FPS / Bitrate: {backendRelay.fps ?? 'N/A'} / {backendRelay.bitrateKbps ?? 'N/A'} kbps</div>
              <div>Frames Sent: {backendRelay.framesSent ?? 'N/A'}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default StreamAuditDebugOverlay;
