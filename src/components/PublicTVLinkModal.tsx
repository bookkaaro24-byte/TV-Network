/**
 * PublicTVLinkModal - Live Digital TV Stream Links & IPTV M3U Hub
 * 
 * Features:
 * 1. Web TV Channel Link (Browser Viewing for Public Audience):
 *    Direct public link to watch the on-air broadcast network with full TV player & live ticker.
 * 2. IPTV & M3U8 Playlist URL:
 *    Direct link to load the 24/7 channels into external IPTV players (VLC, Kodi, TiviMate, GSE IPTV).
 * 3. 1-Click M3U Download:
 *    Generates and downloads the .m3u playlist file dynamically.
 * 4. HTML Video / IFrame Web Embed:
 *    Copy embed code to broadcast the digital TV network on external websites.
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Tv,
  X,
  Copy,
  Check,
  ExternalLink,
  Download,
  Radio,
  Globe,
  Sliders,
  Code,
  Search,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { useBroadcast } from '../context/BroadcastContext';
import { OWN_CHANNEL_IDS } from '../data/mockBroadcastData';
import { isHlsStreamUrl } from '../utils/streamUrl';

interface PublicTVLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface M3u8ProbeResult {
  status: 'checking' | 'ok' | 'error';
  httpStatus?: number;
  detail?: string;
}

export const PublicTVLinkModal: React.FC<PublicTVLinkModalProps> = ({ isOpen, onClose }) => {
  const { activeChannel, channels, operatorConfig, networkBranding } = useBroadcast();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isLiveLoopbackActive, setIsLiveLoopbackActive] = useState<boolean>(false);
  const [channelSearch, setChannelSearch] = useState<string>('');
  const [visibleChannelLimit, setVisibleChannelLimit] = useState<number>(50);
  const [probeMap, setProbeMap] = useState<Record<string, M3u8ProbeResult>>({});

  const browserOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const isDevSessionOrigin = browserOrigin.includes('://ais-dev-');
  const defaultShareOrigin = isDevSessionOrigin
    ? browserOrigin.replace('://ais-dev-', '://ais-pre-')
    : browserOrigin;

  const configuredCustomDomain = (operatorConfig?.customViewerDomain || '').trim();
  const [useSharedOrigin, setUseSharedOrigin] = useState<boolean>(isDevSessionOrigin);
  const [customOrigin, setCustomOrigin] = useState<string>('');

  const flagshipChannels = useMemo(
    () =>
      channels.filter((ch) => OWN_CHANNEL_IDS.includes(ch.channelId as any)),
    [channels]
  );

  const resolveChannelM3u8Path = useCallback((channelId: string, fallbackStreamUrl?: string) => {
    if (OWN_CHANNEL_IDS.includes(channelId as any)) {
      return `/api/channels/${channelId}/live.m3u8`;
    }
    if (fallbackStreamUrl && isHlsStreamUrl(fallbackStreamUrl)) {
      return fallbackStreamUrl;
    }
    return `/api/channels/${encodeURIComponent(channelId)}/live.m3u8`;
  }, []);

  const verifyAllOwnM3u8Feeds = useCallback(async () => {
    const ids = [...OWN_CHANNEL_IDS];
    const checking: Record<string, M3u8ProbeResult> = {};
    ids.forEach((id) => {
      checking[id] = { status: 'checking' };
    });
    setProbeMap(checking);

    await Promise.all(
      ids.map(async (id) => {
        try {
          const r = await fetch(`/api/channels/${id}/live.m3u8`, { signal: AbortSignal.timeout(9000) });
          const text = r.ok ? await r.text() : '';
          const valid = r.ok && text.trimStart().startsWith('#EXTM3U');
          setProbeMap((prev) => ({
            ...prev,
            [id]: valid
              ? { status: 'ok', httpStatus: r.status, detail: '#EXTM3U LIVE' }
              : { status: 'error', httpStatus: r.status, detail: `HTTP ${r.status}` },
          }));
        } catch (err: any) {
          setProbeMap((prev) => ({
            ...prev,
            [id]: { status: 'error', detail: err?.message || 'Probe failed' },
          }));
        }
      })
    );
  }, []);

  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (ch) =>
        ch.channelName.toLowerCase().includes(q) ||
        String(ch.channelNumber).includes(q) ||
        (ch.category || '').toLowerCase().includes(q)
    );
  }, [channels, channelSearch]);

  useEffect(() => {
    setVisibleChannelLimit(50);
  }, [channelSearch, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    fetch('/api/channels/state')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        setIsLiveLoopbackActive(Boolean(data?.isLiveLoopbackActive));
      })
      .catch(() => {});
    verifyAllOwnM3u8Feeds();
  }, [isOpen, verifyAllOwnM3u8Feeds]);

  if (!isOpen) return null;

  const rawOrigin = customOrigin.trim()
    ? customOrigin.trim().replace(/\/+$/, '')
    : useSharedOrigin
    ? defaultShareOrigin
    : browserOrigin;
  const origin = rawOrigin || browserOrigin;
  const standaloneAppUrl = `${origin}/?view=public_tv&app=1`;
  const publicWebTvUrl = `${origin}/?view=public_tv`;
  const publicSingleTvUrl = `${origin}/?view=public_tv&channel=${activeChannel.channelId}`;
  const publicQuadTvUrl = `${origin}/?view=public_tv&layout=quad`;
  const m3uPlaylistUrl = `${origin}/api/iptv/playlist.m3u`;
  const pgmStreamUrl = isLiveLoopbackActive
    ? `${origin}/api/stream/youtube/loopback/live.m3u8`
    : `${origin}/api/channels/${activeChannel.channelId}/live.m3u8`;
  const iframeEmbedCode = `<iframe src="${publicWebTvUrl}" width="100%" height="600" frameborder="0" allow="autoplay; fullscreen" allowfullscreen></iframe>`;

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(label);
    setTimeout(() => {
      setCopiedKey(null);
    }, 2500);
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-6 bg-black/85 backdrop-blur-md animate-fadeIn">
      <div className="bg-slate-950 border border-slate-800 rounded-3xl w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900/80 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-red-600 to-amber-500 flex items-center justify-center shadow-lg shadow-red-950/40">
              <Tv className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <span>Public TV App, Domain &amp; 10 Own .M3U8 Links</span>
                <span className="text-[10px] font-mono text-emerald-400">
                  {isLiveLoopbackActive ? 'HLS LIVE ON-AIR' : '10× OWN .M3U8 LIVE'}
                </span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Publish a clean standalone TV viewer on your own domain, installable PWA App, or 10 live .m3u8 feeds.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1 text-xs">
          {/* External Browser Host Selector (ais-dev vs ais-pre Shared App URL) */}
          <div className="bg-slate-900/90 border border-amber-500/40 rounded-2xl p-3.5 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-amber-300 text-xs">
                    Public &amp; External Chrome Host Domain
                  </div>
                  <p className="text-[11px] text-slate-300 leading-snug">
                    {isDevSessionOrigin
                      ? 'The ais-dev preview domain requires your private AI Studio session cookie. Use the Shared App domain (ais-pre) or your Published URL when opening links directly in Chrome or VLC.'
                      : 'Select your shareable base domain or paste a published deployment URL.'}
                  </p>
                </div>
              </div>

              {isDevSessionOrigin && (
                <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setUseSharedOrigin(true);
                      setCustomOrigin('');
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold transition-colors ${
                      useSharedOrigin && !customOrigin
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Shared (ais-pre)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUseSharedOrigin(false);
                      setCustomOrigin('');
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold transition-colors ${
                      !useSharedOrigin && !customOrigin
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Dev (ais-dev)
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-slate-400 shrink-0">Base URL:</span>
              <input
                type="text"
                value={customOrigin || origin}
                onChange={(e) => setCustomOrigin(e.target.value)}
                placeholder={defaultShareOrigin}
                className="w-full px-2.5 py-1 bg-slate-950 border border-slate-800 rounded-lg font-mono text-[11px] text-cyan-300 focus:outline-none focus:border-cyan-500"
              />
              {configuredCustomDomain && (
                <button
                  type="button"
                  onClick={() => setCustomOrigin(`https://${configuredCustomDomain}`)}
                  className="px-2 py-1 text-[10px] bg-indigo-900/70 hover:bg-indigo-800 text-indigo-200 rounded whitespace-nowrap"
                >
                  Use {configuredCustomDomain}
                </button>
              )}
              {customOrigin && (
                <button
                  type="button"
                  onClick={() => setCustomOrigin('')}
                  className="px-2 py-1 text-[10px] bg-slate-800 hover:bg-slate-700 text-slate-200 rounded"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Standalone Installable TV App & Custom Domain Card */}
          <div className="bg-indigo-950/35 border border-indigo-500/40 rounded-2xl p-4 space-y-2.5 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Tv className="w-4 h-4 text-indigo-400" />
                <span className="font-bold text-white text-sm">
                  Standalone Domain &amp; Installable TV App ({operatorConfig?.appShortName || networkBranding.networkName})
                </span>
              </div>
              <a
                href={standaloneAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-[11px] flex items-center gap-1 transition-colors"
              >
                <span>Open TV App</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <p className="text-[11px] text-slate-300">
              Publish this standalone URL on a custom domain{configuredCustomDomain ? ` (${configuredCustomDomain})` : ''} or install to Home Screen / Desktop as a dedicated TV App with zero admin controls and ads enabled across all channels:
            </p>
            <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-2 font-mono text-[11px] text-indigo-300">
              <input
                type="text"
                readOnly
                value={standaloneAppUrl}
                aria-label="Standalone TV App URL"
                className="w-full bg-transparent text-indigo-300 focus:outline-none select-all"
              />
              <button
                type="button"
                onClick={() => copyText(standaloneAppUrl, 'app_url')}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg flex items-center gap-1 shrink-0 transition-colors shadow"
              >
                {copiedKey === 'app_url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'app_url' ? 'Copied' : 'Copy App URL'}</span>
              </button>
            </div>
          </div>

          {/* Dedicated Card: All 10 Own Channels' .M3U8 Links */}
          <div className="bg-slate-900/90 border border-cyan-500/40 rounded-2xl p-4 space-y-3 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio className="w-4 h-4 text-cyan-400" />
                <span className="font-bold text-white text-sm">
                  All 10 Own Channel .M3U8 Live HLS Stream Links (CH 101–110)
                </span>
              </div>
              <button
                type="button"
                onClick={verifyAllOwnM3u8Feeds}
                className="px-2.5 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/40 text-cyan-200 font-semibold text-[11px] flex items-center gap-1.5 transition-colors"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Verify 10 .M3U8 Links</span>
              </button>
            </div>
            <p className="text-slate-400 text-[11px]">
              Each of your 10 own digital TV channels exposes a dedicated CORS-enabled HLS <code className="text-cyan-300">.m3u8</code> live feed ready for VLC, Kodi, TiviMate, Safari, or Hls.js:
            </p>

            <div className="space-y-2">
              {flagshipChannels.map((ch) => {
                const m3u8Url = `${origin}/api/channels/${ch.channelId}/live.m3u8`;
                const copyKey = `m3u8_${ch.channelId}`;
                const probe = probeMap[ch.channelId];
                return (
                  <div
                    key={ch.channelId}
                    className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {ch.logoUrl && (
                          <img
                            src={ch.logoUrl}
                            alt={ch.channelName}
                            className="w-7 h-5 rounded object-contain bg-black border border-slate-800 shrink-0"
                          />
                        )}
                        <span className="font-mono text-[11px] font-bold text-red-400 shrink-0">
                          CH {ch.channelNumber}
                        </span>
                        <span className="font-bold text-white text-xs truncate">{ch.channelName}</span>
                      </div>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                          probe?.status === 'ok'
                            ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300'
                            : probe?.status === 'error'
                            ? 'bg-red-950/70 border-red-700 text-red-300'
                            : 'bg-slate-900 border-slate-700 text-slate-300'
                        }`}
                      >
                        {probe?.status === 'ok'
                          ? `HTTP ${probe.httpStatus} · #EXTM3U`
                          : probe?.status === 'error'
                          ? probe.detail || 'OFFLINE'
                          : 'CHECKING...'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 bg-slate-900/90 border border-slate-800 rounded-lg px-2.5 py-1.5 font-mono text-[11px] text-cyan-300">
                      <input
                        type="text"
                        readOnly
                        value={m3u8Url}
                        aria-label={`CH ${ch.channelNumber} ${ch.channelName} M3U8 URL`}
                        className="w-full bg-transparent text-cyan-300 focus:outline-none select-all"
                      />
                      <button
                        type="button"
                        onClick={() => copyText(m3u8Url, copyKey)}
                        className="px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 text-white font-bold rounded-md flex items-center gap-1 shrink-0 transition-colors text-[10px]"
                      >
                        {copiedKey === copyKey ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedKey === copyKey ? 'Copied' : 'Copy .M3U8'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Card 1: Public 4-Channel TV Link (Separate Viewer Interface) */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-3 shadow-lg">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-emerald-400" />
                <span className="font-bold text-white text-sm">
                  All-Channels Public TV Viewer Link ({channels.length} Channels Live)
                </span>
              </div>
              <a
                href={publicWebTvUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold text-[11px] flex items-center gap-1 transition-colors"
              >
                <span>Open All Channels</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <p className="text-slate-400 text-xs">
              Share this URL so viewers see all {channels.length} live TV channels simultaneously with independent audio &amp; full-screen switching (no admin controls):
            </p>

            <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-2 font-mono text-[11px] text-emerald-300">
              <input
                type="text"
                readOnly
                value={publicWebTvUrl}
                className="w-full bg-transparent text-emerald-300 focus:outline-none select-all"
              />
              <button
                type="button"
                onClick={() => copyText(publicWebTvUrl, 'web_tv')}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg flex items-center gap-1 shrink-0 transition-colors shadow"
              >
                {copiedKey === 'web_tv' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'web_tv' ? 'Copied' : 'Copy Link'}</span>
              </button>
              <a
                href={publicWebTvUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg shrink-0 transition-colors"
                title="Open in new tab"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* Active Channel Direct Link (Single Screen + Side Rail) */}
            <div className="pt-2 border-t border-slate-800/80 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">
                  Direct Single-Channel Focus Link (CH {activeChannel.channelNumber} · {activeChannel.channelName})
                </span>
                <a
                  href={publicSingleTvUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-red-400 hover:text-red-300 font-semibold text-[11px] flex items-center gap-1"
                >
                  <span>Preview Single Screen</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-2 font-mono text-[11px] text-amber-300">
                <input
                  type="text"
                  readOnly
                  value={publicSingleTvUrl}
                  className="w-full bg-transparent text-amber-300 focus:outline-none select-all"
                />
                <button
                  type="button"
                  onClick={() => copyText(publicSingleTvUrl, 'quad_tv')}
                  className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white font-bold rounded-lg flex items-center gap-1 shrink-0 transition-colors shadow"
                >
                  {copiedKey === 'quad_tv' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'quad_tv' ? 'Copied' : 'Copy Link'}</span>
                </button>
              </div>
              <span className="hidden">{publicQuadTvUrl}</span>
            </div>

            {/* Individual Channel Links (Searchable & Scrollable All Channels + .M3U8 Links) */}
            <div className="pt-2 border-t border-slate-800/80 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-300">
                  All Channel Direct Links &amp; .M3U8 Feeds ({filteredChannels.length}/{channels.length})
                </span>
                <div className="relative w-48">
                  <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={channelSearch}
                    onChange={(e) => setChannelSearch(e.target.value)}
                    placeholder="Filter CH #, name..."
                    className="w-full pl-7 pr-2.5 py-1 bg-slate-950 border border-slate-800 rounded-lg text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                {filteredChannels.slice(0, visibleChannelLimit).map((ch) => {
                  const chUrl = `${origin}/?view=public_tv&channel=${ch.channelId}`;
                  const chM3u8Path = resolveChannelM3u8Path(ch.channelId, ch.programs?.[0]?.streamUrl);
                  const chM3u8Url = chM3u8Path.startsWith('http') ? chM3u8Path : `${origin}${chM3u8Path}`;
                  const key = `ch_${ch.channelId}`;
                  const m3u8Key = `ch_hls_${ch.channelId}`;
                  return (
                    <div
                      key={ch.channelId}
                      className="flex flex-col gap-1.5 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {ch.logoUrl && (
                            <img
                              src={ch.logoUrl}
                              alt={ch.channelName}
                              loading="lazy"
                              decoding="async"
                              className="w-7 h-5 rounded object-contain bg-black border border-slate-800 shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="font-mono text-[11px] font-bold text-red-400">CH {ch.channelNumber}</div>
                            <div className="text-[11px] text-slate-300 truncate">{ch.channelName}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => copyText(chUrl, key)}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-semibold"
                          >
                            {copiedKey === key ? 'Copied' : 'TV Link'}
                          </button>
                          <button
                            type="button"
                            onClick={() => copyText(chM3u8Url, m3u8Key)}
                            className="px-2 py-1 rounded bg-cyan-950 hover:bg-cyan-900 border border-cyan-700/60 text-cyan-200 text-[10px] font-semibold"
                            title={chM3u8Url}
                          >
                            {copiedKey === m3u8Key ? 'Copied' : '.M3U8'}
                          </button>
                          <a
                            href={chUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                            title={`Open CH ${ch.channelNumber}`}
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      </div>
                      <div className="font-mono text-[10px] text-cyan-300/85 truncate" title={chM3u8Url}>
                        {chM3u8Url}
                      </div>
                    </div>
                  );
                })}
                {filteredChannels.length > visibleChannelLimit && (
                  <button
                    type="button"
                    onClick={() => setVisibleChannelLimit((prev) => prev + 60)}
                    className="col-span-full py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold transition-colors"
                  >
                    Load More Channels ({filteredChannels.length - visibleChannelLimit} remaining)
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Card 2: IPTV M3U Playlist Export (for VLC, Kodi, TiviMate, Smart TVs) */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-3 shadow-lg">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Radio className="w-4 h-4 text-purple-400" />
                <span className="font-bold text-white text-sm">IPTV M3U / M3U8 Playlist Feed</span>
              </div>
              <a
                href="/api/iptv/playlist.m3u"
                download="bookkaaro_tv_network_playlist.m3u"
                className="px-3 py-1 bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 transition-colors shadow"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .M3U File</span>
              </a>
            </div>
            <p className="text-slate-400 text-xs">
              Load this M3U URL directly into external IPTV software (VLC, Kodi, TiviMate, Apple TV, GSE Smart IPTV) to watch all {channels.length} channels:
            </p>

            <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-2 font-mono text-[11px] text-purple-300">
              <input
                type="text"
                readOnly
                value={m3uPlaylistUrl}
                className="w-full bg-transparent text-purple-300 focus:outline-none select-all"
              />
              <button
                type="button"
                onClick={() => copyText(m3uPlaylistUrl, 'm3u_url')}
                className="px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded-lg flex items-center gap-1 shrink-0 transition-colors shadow"
              >
                {copiedKey === 'm3u_url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'm3u_url' ? 'Copied' : 'Copy M3U URL'}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px] text-slate-400 font-mono">
              <div className="p-2 bg-slate-950 rounded-lg border border-slate-800">
                <div className="text-white font-bold">VLC Player</div>
                <div className="text-[10px] text-slate-500">Media &gt; Open Network</div>
              </div>
              <div className="p-2 bg-slate-950 rounded-lg border border-slate-800">
                <div className="text-white font-bold">Kodi</div>
                <div className="text-[10px] text-slate-500">IPTV Simple Client</div>
              </div>
              <div className="p-2 bg-slate-950 rounded-lg border border-slate-800">
                <div className="text-white font-bold">TiviMate</div>
                <div className="text-[10px] text-slate-500">Add M3U Playlist</div>
              </div>
              <div className="p-2 bg-slate-950 rounded-lg border border-slate-800">
                <div className="text-white font-bold">Smart TV / Apple TV</div>
                <div className="text-[10px] text-slate-500">GSE / Smarters Pro</div>
              </div>
            </div>
          </div>

          {/* Card 3: Active Channel Live HLS (.M3U8) Program Stream URL */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-cyan-400" />
                <span className="font-bold text-white text-sm">
                  Live HLS (.M3U8) Active Channel Stream URL
                </span>
              </div>
              <span className="text-[10px] font-mono text-cyan-400">
                HLS .M3U8 LIVE
              </span>
            </div>

            <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-2 font-mono text-[11px] text-cyan-300">
              <input
                type="text"
                readOnly
                value={pgmStreamUrl}
                className="w-full bg-transparent text-cyan-300 focus:outline-none select-all"
              />
              <button
                type="button"
                onClick={() => copyText(pgmStreamUrl, 'pgm_url')}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-lg flex items-center gap-1 shrink-0 transition-colors"
              >
                {copiedKey === 'pgm_url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'pgm_url' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          {/* Card 4: HTML Video / IFrame Embed Code */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Code className="w-4 h-4 text-amber-400" />
                <span className="font-bold text-white text-sm">Embed on Any Website (HTML IFrame)</span>
              </div>
              <button
                type="button"
                onClick={() => copyText(iframeEmbedCode, 'iframe_code')}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-lg flex items-center gap-1 transition-colors text-[11px]"
              >
                {copiedKey === 'iframe_code' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedKey === 'iframe_code' ? 'Copied' : 'Copy Embed Code'}</span>
              </button>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 font-mono text-[10px] text-slate-400 break-all select-all">
              {iframeEmbedCode}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-slate-900/90 border-t border-slate-800 flex items-center justify-between text-xs">
          <div className="text-slate-400 font-mono text-[11px]">
            Active Channel: CH {activeChannel.channelNumber} ({activeChannel.channelName})
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-xl transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
