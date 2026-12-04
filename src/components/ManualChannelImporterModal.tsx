import React, { useMemo, useRef, useState } from 'react';
import { useBroadcast } from '../context/BroadcastContext';
import { ParsedM3uChannel, isValidStreamInputUrl, parseM3uOrHlsInput } from '../utils/m3uParser';
import { buildHlsProxyUrl, buildMediaProxyUrl, isDirectVideoFileUrl, resolvePlayableHlsUrl } from '../utils/streamUrl';
import { CURATED_M3U_PLAYLISTS, CuratedM3uPlaylistSource } from '../data/m3uPlaylistsCatalog';
import { fetchRemoteM3uText, loadAllCuratedM3uSources } from '../services/m3uFeedLoader';
import { OWN_CHANNELS_CATALOG } from '../data/mockBroadcastData';
import type { OwnChannelSlotId } from '../types/broadcast';
import {
  Activity,
  Check,
  CheckCircle2,
  FileText,
  FolderUp,
  ListPlus,
  Play,
  Plus,
  Radio,
  Search,
  Trash2,
  Tv,
  Upload,
  X,
  AlertCircle,
  Loader2,
  Link2,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Film,
  Globe2,
} from 'lucide-react';

interface StreamProbeResult {
  status: 'testing' | 'ok' | 'error';
  message: string;
}

type BatchSortMode = 'default' | 'az' | 'za' | 'category';

const CHANNEL_CATEGORIES = [
  'Custom HLS',
  'Sports',
  'News',
  'Movies',
  'Entertainment',
  'Kids',
  'Music',
  'Documentary',
  'Pakistan',
  'India',
  'Indonesia',
];

const BATCH_PAGE_SIZE = 60;

async function probeHlsUrlLive(rawUrl: string): Promise<{ ok: boolean; detail: string }> {
  const clean = rawUrl.trim();
  if (!isValidStreamInputUrl(clean)) {
    return { ok: false, detail: 'Invalid URL format (must start with http:// or https://)' };
  }

  // Handle direct HTTPS video streams (.mp4, .mkv, .webm) quickly; route http:// media through media proxy
  if (isDirectVideoFileUrl(clean) && /^https:\/\//i.test(clean)) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(clean, { method: 'HEAD', signal: ctrl.signal });
      if (res.ok || res.status === 206) {
        return { ok: true, detail: 'LIVE · Direct Video Stream' };
      }
      return { ok: false, detail: `HTTP ${res.status} returned by media server` };
    } catch {
      // Probe via backend media proxy in case upstream blocks browser CORS HEAD
      const proxyProbe = `${buildMediaProxyUrl(clean)}&probe=1`;
      try {
        const pr = await fetch(proxyProbe, { signal: AbortSignal.timeout(8000) });
        if (pr.ok) return { ok: true, detail: 'LIVE · Direct Video Stream' };
        return { ok: false, detail: `HTTP ${pr.status} returned by media server` };
      } catch {
        return { ok: true, detail: 'Direct Video URL (browser playback)' };
      }
    } finally {
      clearTimeout(timer);
    }
  }

  const baseTarget = resolvePlayableHlsUrl(clean, true);
  const target = baseTarget.startsWith('/api/proxy/hls') ? `${baseTarget}&probe=1` : baseTarget;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(target, { signal: ctrl.signal });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok) {
      return { ok: false, detail: `HTTP ${res.status} returned by upstream server` };
    }
    if (ct.includes('application/json')) {
      const payload = await res.json().catch(() => null);
      if (payload?.ok) {
        return {
          ok: true,
          detail: payload.isHls
            ? 'LIVE · Verified HLS Stream'
            : `LIVE · ${payload.contentType || 'Live Media'} Stream`,
        };
      }
      return { ok: false, detail: `HTTP ${payload?.status || res.status} returned by upstream server` };
    }
    if (ct.startsWith('video/') || ct.startsWith('audio/')) {
      return { ok: true, detail: `LIVE · ${ct} Stream` };
    }
    const text = await res.text();
    if (text.includes('#EXTM3U') || text.includes('#EXT-X-')) {
      const variants = (text.match(/#EXT-X-STREAM-INF/g) || []).length;
      const segments = (text.match(/#EXTINF:/g) || []).length;
      const extra =
        variants > 0
          ? `${variants} quality tiers`
          : segments > 0
          ? `${segments} live segments`
          : 'Valid HLS';
      return { ok: true, detail: `LIVE · ${extra}` };
    }
    return { ok: false, detail: 'Responded without valid media or #EXTM3U manifest' };
  } catch (err: any) {
    return {
      ok: false,
      detail: err?.name === 'AbortError' ? 'Connection timed out (9s)' : 'Stream unreachable / network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

export const ManualChannelImporterModal: React.FC<{
  onChannelTuned?: () => void;
}> = ({ onChannelTuned }) => {
  const {
    isManualImporterOpen,
    setIsManualImporterOpen,
    channels,
    customChannels,
    createCustomChannel,
    createCustomChannelsBatch,
    removeCustomChannel,
    assignStreamToFlagshipSlot,
    addCustomVodProgram,
    setActiveChannelId,
    setViewingMode,
  } = useBroadcast();

  const [activeTab, setActiveTab] = useState<'single' | 'batch' | 'manage'>('single');

  const nextAvailableChannelNumber = useMemo(() => {
    const maxNum = channels.reduce((m, c) => Math.max(m, Number(c.channelNumber) || 0), 700);
    return Math.max(701, maxNum + 1);
  }, [channels]);

  // Single channel form state
  const [singleName, setSingleName] = useState<string>('');
  const [singleUrl, setSingleUrl] = useState<string>('');
  const [singleCategory, setSingleCategory] = useState<string>('Custom HLS');
  const [singleNumber, setSingleNumber] = useState<string>('');
  const [singleLogoUrl, setSingleLogoUrl] = useState<string>('');
  const [singleTargetSlot, setSingleTargetSlot] = useState<'new_channel' | OwnChannelSlotId>('new_channel');
  const [singleProbe, setSingleProbe] = useState<StreamProbeResult | null>(null);
  const [singleError, setSingleError] = useState<string | null>(null);
  const singleFileInputRef = useRef<HTMLInputElement | null>(null);

  // Batch M3U/M3U8 state
  const [playlistUrlInput, setPlaylistUrlInput] = useState<string>('');
  const [isFetchingPlaylistUrl, setIsFetchingPlaylistUrl] = useState<boolean>(false);
  const [playlistText, setPlaylistText] = useState<string>('');
  const [playlistFileName, setPlaylistFileName] = useState<string>('');
  const [parsedChannels, setParsedChannels] = useState<ParsedM3uChannel[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchSearch, setBatchSearch] = useState<string>('');
  const [batchSort, setBatchSort] = useState<BatchSortMode>('default');
  const [batchPage, setBatchPage] = useState<number>(1);
  const [batchCategoryOverride, setBatchCategoryOverride] = useState<string>('');
  const [batchWarnings, setBatchWarnings] = useState<string[]>([]);
  const [batchProbeMap, setBatchProbeMap] = useState<Record<string, StreamProbeResult>>({});
  const [isBatchTesting, setIsBatchTesting] = useState<boolean>(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const batchFileInputRef = useRef<HTMLInputElement | null>(null);

  // Manage Custom Channels sort/filter state (mobile-friendly)
  const [manageSearch, setManageSearch] = useState<string>('');
  const [manageSort, setManageSort] = useState<'ch_asc' | 'ch_desc' | 'az' | 'za' | 'category'>('ch_asc');

  const parseAndLoadPlaylist = (raw: string, fileName?: string, categoryFallback?: string) => {
    setPlaylistText(raw.slice(0, 60000));
    if (fileName) setPlaylistFileName(fileName);
    const result = parseM3uOrHlsInput(raw, fileName);
    const normalizedChannels = categoryFallback
      ? result.channels.map((ch) => ({
          ...ch,
          category: ch.category === 'Custom HLS' ? categoryFallback : ch.category,
        }))
      : result.channels;
    setBatchWarnings(result.warnings);
    setParsedChannels(normalizedChannels);
    setSelectedIds(new Set(normalizedChannels.slice(0, 300).map((c) => c.id)));
    setBatchProbeMap({});
    setBatchPage(1);
    setImportNotice(null);
  };

  const handleLoadFromPlaylistUrl = async (urlOverride?: string, sourceMeta?: CuratedM3uPlaylistSource) => {
    const targetUrl = (urlOverride ?? playlistUrlInput).trim();
    if (!isValidStreamInputUrl(targetUrl)) {
      setBatchWarnings(['Enter a valid HTTP/HTTPS .m3u or .m3u8 playlist URL.']);
      return;
    }
    setIsFetchingPlaylistUrl(true);
    setBatchWarnings([]);
    setImportNotice(null);
    try {
      const rawText = await fetchRemoteM3uText(targetUrl);
      const label = sourceMeta?.name || targetUrl.split('/').pop() || 'Remote Playlist';
      parseAndLoadPlaylist(rawText, label, sourceMeta?.category);
      setImportNotice(`Loaded channels from ${label}. Review, sort, or click Import Selected.`);
    } catch (err: any) {
      setBatchWarnings([err?.message || 'Failed to load M3U playlist from that URL.']);
    } finally {
      setIsFetchingPlaylistUrl(false);
    }
  };

  const handleLoadAllCuratedFeeds = async () => {
    setIsFetchingPlaylistUrl(true);
    setBatchWarnings([]);
    setImportNotice('Syncing all 35 Live TV, Country & TMDB Movie playlists...');
    try {
      const resultMap = await loadAllCuratedM3uSources(CURATED_M3U_PLAYLISTS, { concurrency: 4 });
      const combined: ParsedM3uChannel[] = [];
      const seen = new Set<string>();
      for (const src of CURATED_M3U_PLAYLISTS) {
        const list = resultMap[src.id] || [];
        for (const ch of list) {
          if (seen.has(ch.streamUrl)) continue;
          seen.add(ch.streamUrl);
          combined.push({
            id: ch.id,
            name: ch.name,
            streamUrl: ch.streamUrl,
            category: ch.category,
            logoUrl: ch.logoUrl,
            channelNumber: ch.channelNumber,
            resolution: ch.resolution,
          });
        }
      }
      setParsedChannels(combined);
      setPlaylistFileName(`All ${CURATED_M3U_PLAYLISTS.length} Curated M3U Feeds`);
      setSelectedIds(new Set(combined.slice(0, 300).map((c) => c.id)));
      setBatchPage(1);
      setImportNotice(
        `Loaded ${combined.length.toLocaleString()} channels across ${CURATED_M3U_PLAYLISTS.length} M3U feeds. First 300 pre-selected for quick lineup import.`
      );
    } catch (err: any) {
      setBatchWarnings([err?.message || 'Failed syncing curated feeds.']);
    } finally {
      setIsFetchingPlaylistUrl(false);
    }
  };

  const filteredAndSortedBatch = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    const list = q
      ? parsedChannels.filter(
          (ch) =>
            ch.name.toLowerCase().includes(q) ||
            ch.category.toLowerCase().includes(q) ||
            ch.streamUrl.toLowerCase().includes(q)
        )
      : parsedChannels;

    if (batchSort === 'default') return list;
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (batchSort === 'az') return a.name.localeCompare(b.name);
      if (batchSort === 'za') return b.name.localeCompare(a.name);
      return a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
    });
    return sorted;
  }, [parsedChannels, batchSearch, batchSort]);

  const batchTotalPages = Math.max(1, Math.ceil(filteredAndSortedBatch.length / BATCH_PAGE_SIZE));
  const safeBatchPage = Math.min(batchPage, batchTotalPages);
  const paginatedBatchChannels = useMemo(() => {
    const start = (safeBatchPage - 1) * BATCH_PAGE_SIZE;
    return filteredAndSortedBatch.slice(start, start + BATCH_PAGE_SIZE);
  }, [filteredAndSortedBatch, safeBatchPage]);

  const filteredAndSortedManaged = useMemo(() => {
    const q = manageSearch.trim().toLowerCase();
    const list = q
      ? customChannels.filter(
          (c) =>
            c.channelName.toLowerCase().includes(q) ||
            String(c.channelNumber).includes(q) ||
            (c.category || '').toLowerCase().includes(q)
        )
      : customChannels;

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (manageSort === 'ch_asc') return Number(a.channelNumber) - Number(b.channelNumber);
      if (manageSort === 'ch_desc') return Number(b.channelNumber) - Number(a.channelNumber);
      if (manageSort === 'az') return a.channelName.localeCompare(b.channelName);
      if (manageSort === 'za') return b.channelName.localeCompare(a.channelName);
      return (a.category || '').localeCompare(b.category || '') || a.channelName.localeCompare(b.channelName);
    });
    return sorted;
  }, [customChannels, manageSearch, manageSort]);

  if (!isManualImporterOpen) return null;

  const handleSingleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    const parsed = parseM3uOrHlsInput(content, file.name);

    if (parsed.channels.length === 1) {
      const ch = parsed.channels[0];
      setSingleName((prev) => prev || ch.name);
      setSingleUrl(ch.streamUrl);
      if (ch.category) setSingleCategory(ch.category);
      if (ch.logoUrl) setSingleLogoUrl(ch.logoUrl);
      setSingleError(null);
      setSingleProbe(null);
    } else if (parsed.channels.length > 1) {
      parseAndLoadPlaylist(content, file.name);
      setActiveTab('batch');
    } else if (parsed.warnings.length > 0) {
      setSingleError(parsed.warnings[0]);
    } else {
      setSingleError('No valid .m3u8 or HTTP stream URLs were found inside that file.');
    }
    e.target.value = '';
  };

  const handleBatchFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    parseAndLoadPlaylist(content, file.name);
    e.target.value = '';
  };

  const handleTestSingleStream = async () => {
    setSingleError(null);
    setSingleProbe({ status: 'testing', message: 'Probing stream manifest via broadcast proxy...' });
    const result = await probeHlsUrlLive(singleUrl);
    setSingleProbe({
      status: result.ok ? 'ok' : 'error',
      message: result.detail,
    });
  };

  const handleSubmitSingle = (e: React.FormEvent) => {
    e.preventDefault();
    setSingleError(null);
    const cleanUrl = singleUrl.trim();
    if (!isValidStreamInputUrl(cleanUrl)) {
      setSingleError('Enter a valid HLS (.m3u8) or HTTP/HTTPS stream URL.');
      return;
    }
    const cleanName = singleName.trim() || `Manual HLS ${nextAvailableChannelNumber}`;

    if (singleTargetSlot !== 'new_channel') {
      assignStreamToFlagshipSlot(
        singleTargetSlot,
        {
          title: `${cleanName} · Live`,
          streamUrl: resolvePlayableHlsUrl(cleanUrl, true),
          serverStreamUrl: cleanUrl,
          category: singleCategory,
          thumbnail: singleLogoUrl.trim() || undefined,
          contentType: singleCategory.toLowerCase().includes('sport') ? 'sports' : 'podcast',
          hostOrTeams: cleanName,
          durationMinutes: 240,
        },
        true
      );
    } else {
      const numVal = singleNumber.trim() ? Number(singleNumber.trim()) : nextAvailableChannelNumber;
      const safeNum = Number.isFinite(numVal) && numVal > 0 ? Math.floor(numVal) : nextAvailableChannelNumber;

      createCustomChannel(
        cleanName,
        safeNum,
        {
          title: `${cleanName} · Live`,
          streamUrl: cleanUrl,
          category: singleCategory,
          thumbnail: singleLogoUrl.trim() || undefined,
          durationMinutes: 240,
        },
        true,
        {
          category: singleCategory,
          logoUrl: singleLogoUrl.trim() || undefined,
          resolution: 'Auto HD',
        }
      );
    }

    setSingleName('');
    setSingleUrl('');
    setSingleNumber('');
    setSingleLogoUrl('');
    setSingleTargetSlot('new_channel');
    setSingleProbe(null);
    setIsManualImporterOpen(false);
    onChannelTuned?.();
  };

  const handleLiveTestSelectedBatch = async () => {
    const targets = parsedChannels.filter((c) => selectedIds.has(c.id)).slice(0, 40);
    if (targets.length === 0 || isBatchTesting) return;
    setIsBatchTesting(true);

    const initMap: Record<string, StreamProbeResult> = {};
    for (const t of targets) {
      initMap[t.id] = { status: 'testing', message: 'Checking...' };
    }
    setBatchProbeMap((prev) => ({ ...prev, ...initMap }));

    let idx = 0;
    const CONCURRENCY = Math.min(8, targets.length);
    const worker = async () => {
      while (true) {
        const i = idx++;
        if (i >= targets.length) return;
        const ch = targets[i];
        const res = await probeHlsUrlLive(ch.streamUrl);
        setBatchProbeMap((prev) => ({
          ...prev,
          [ch.id]: {
            status: res.ok ? 'ok' : 'error',
            message: res.detail,
          },
        }));
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    setIsBatchTesting(false);
  };

  const handleImportBatch = () => {
    const chosen = parsedChannels.filter((c) => selectedIds.has(c.id));
    if (chosen.length === 0) return;

    const createdIds = createCustomChannelsBatch(
      chosen.map((c) => ({
        channelName: c.name,
        channelNumber: c.channelNumber,
        streamUrl: c.streamUrl,
        category: batchCategoryOverride.trim() || c.category || 'Custom HLS',
        logoUrl: c.logoUrl,
        resolution: c.resolution || 'Auto HD',
      })),
      true
    );

    setImportNotice(
      `Imported ${createdIds.length} channel${createdIds.length === 1 ? '' : 's'} into your live TV lineup and tuned ${chosen[0].name}.`
    );
    setIsManualImporterOpen(false);
    onChannelTuned?.();
  };

  return (
    <div className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5 overflow-y-auto">
      <div className="bg-slate-950 border border-slate-700 rounded-2xl w-full max-w-5xl shadow-2xl overflow-hidden my-auto text-slate-100 animate-fadeIn">
        {/* Header */}
        <div className="px-4 sm:px-5 py-4 border-b border-slate-800 bg-[#090d16] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-cyan-600/20 border border-cyan-500/40 flex items-center justify-center text-cyan-400 shrink-0">
              <ListPlus className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-white truncate">
                Add Manual Channels &amp; M3U Playlists (.M3U / .M3U8 / HLS)
              </h3>
              <p className="text-xs text-slate-400 truncate">
                Import single HLS URLs, remote .m3u/.m3u8 feeds, country playlists, or TMDB movie feeds
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsManualImporterOpen(false)}
            className="p-2 min-w-[40px] min-h-[40px] rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0 flex items-center justify-center"
            aria-label="Close Manual Channel Importer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-4 sm:px-5 pt-3 border-b border-slate-800 bg-slate-900/50 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('single')}
            className={`min-h-[40px] px-3.5 py-2 rounded-t-lg text-xs font-bold flex items-center gap-1.5 border-b-2 transition-colors ${
              activeTab === 'single'
                ? 'border-cyan-400 text-white bg-slate-950'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <Plus className="w-3.5 h-3.5 text-cyan-400" />
            <span>Single HLS (.m3u8)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('batch')}
            className={`min-h-[40px] px-3.5 py-2 rounded-t-lg text-xs font-bold flex items-center gap-1.5 border-b-2 transition-colors ${
              activeTab === 'batch'
                ? 'border-emerald-400 text-white bg-slate-950'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <FolderUp className="w-3.5 h-3.5 text-emerald-400" />
            <span>Import .M3U URL / File ({CURATED_M3U_PLAYLISTS.length} Feeds)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('manage')}
            className={`min-h-[40px] px-3.5 py-2 rounded-t-lg text-xs font-bold flex items-center gap-1.5 border-b-2 transition-colors tabular-nums ${
              activeTab === 'manage'
                ? 'border-amber-400 text-white bg-slate-950'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <Tv className="w-3.5 h-3.5 text-amber-400" />
            <span>Imported ({customChannels.length})</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 max-h-[78vh] overflow-y-auto space-y-5">
          {importNotice && (
            <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-700/70 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{importNotice}</span>
            </div>
          )}

          {/* TAB 1: SINGLE HLS CHANNEL */}
          {activeTab === 'single' && (
            <form onSubmit={handleSubmitSingle} className="space-y-4">
              <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-white">Have a .m3u8 or .m3u file on your device?</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    Upload a single-channel or multi-channel playlist file to auto-fill or batch import.
                  </div>
                </div>
                <input
                  ref={singleFileInputRef}
                  type="file"
                  accept=".m3u,.m3u8,.txt,audio/x-mpegurl,application/vnd.apple.mpegurl"
                  onChange={handleSingleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => singleFileInputRef.current?.click()}
                  className="min-h-[42px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white flex items-center justify-center gap-1.5 shrink-0"
                >
                  <Upload className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Load .M3U / .M3U8 File</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
                <div className="sm:col-span-5">
                  <label className="block text-slate-300 font-semibold mb-1">Channel Name</label>
                  <input
                    type="text"
                    required
                    value={singleName}
                    onChange={(e) => setSingleName(e.target.value)}
                    placeholder="e.g. Geo Super Live / Sports HD"
                    className="w-full min-h-[42px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-slate-300 font-semibold mb-1">Target Lineup Slot</label>
                  <select
                    value={singleTargetSlot}
                    onChange={(e) =>
                      setSingleTargetSlot(e.target.value as 'new_channel' | OwnChannelSlotId)
                    }
                    className="w-full min-h-[42px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="new_channel">Create New Channel (CH {singleNumber || nextAvailableChannelNumber})</option>
                    {OWN_CHANNELS_CATALOG.map((slot) => {
                      const liveSlot = channels.find((c) => c.channelId === slot.channelId);
                      return (
                        <option key={slot.channelId} value={slot.channelId}>
                          Assign to CH {liveSlot?.channelNumber || slot.channelNumber} · {liveSlot?.channelName || slot.channelName}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-slate-300 font-semibold mb-1">Category</label>
                  <select
                    value={singleCategory}
                    onChange={(e) => setSingleCategory(e.target.value)}
                    className="w-full min-h-[42px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-cyan-500"
                  >
                    {CHANNEL_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {singleTargetSlot === 'new_channel' && (
                <div className="text-xs max-w-[200px]">
                  <label className="block text-slate-300 font-semibold mb-1">Channel #</label>
                  <input
                    type="number"
                    min={1}
                    max={99999}
                    value={singleNumber}
                    onChange={(e) => setSingleNumber(e.target.value)}
                    placeholder={String(nextAvailableChannelNumber)}
                    className="w-full min-h-[42px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-cyan-500"
                  />
                </div>
              )}

              <div className="text-xs">
                <label className="block text-slate-300 font-semibold mb-1">
                  HLS / Video Stream URL (.m3u8 / .mp4)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    value={singleUrl}
                    onChange={(e) => {
                      setSingleUrl(e.target.value);
                      setSingleProbe(null);
                      setSingleError(null);
                    }}
                    placeholder="https://example.com/live/playlist.m3u8"
                    className="flex-1 min-h-[42px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    type="button"
                    disabled={!singleUrl.trim() || singleProbe?.status === 'testing'}
                    onClick={handleTestSingleStream}
                    className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-cyan-300 font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {singleProbe?.status === 'testing' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Activity className="w-3.5 h-3.5" />
                    )}
                    <span>Test Stream Live</span>
                  </button>
                </div>

                {singleProbe && (
                  <div
                    className={`mt-2 px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
                      singleProbe.status === 'ok'
                        ? 'bg-emerald-950/60 border-emerald-600/60 text-emerald-300'
                        : singleProbe.status === 'error'
                        ? 'bg-red-950/60 border-red-600/60 text-red-300'
                        : 'bg-slate-900 border-slate-700 text-slate-300'
                    }`}
                  >
                    {singleProbe.status === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : singleProbe.status === 'error' ? (
                      <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                    ) : (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    )}
                    <span>{singleProbe.message}</span>
                  </div>
                )}
              </div>

              <div className="text-xs">
                <label className="block text-slate-300 font-semibold mb-1">
                  Channel Logo Image URL (Optional)
                </label>
                <input
                  type="text"
                  value={singleLogoUrl}
                  onChange={(e) => setSingleLogoUrl(e.target.value)}
                  placeholder="https://example.com/channel-logo.png"
                  className="w-full min-h-[42px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono focus:outline-none focus:border-cyan-500"
                />
              </div>

              {singleError && (
                <div className="p-3 rounded-lg bg-red-950/70 border border-red-700/70 text-xs text-red-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{singleError}</span>
                </div>
              )}

              <div className="pt-2 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsManualImporterOpen(false)}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[42px] px-5 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-2 shadow-lg"
                >
                  <Radio className="w-4 h-4" />
                  <span>Add Channel &amp; Watch Live</span>
                </button>
              </div>
            </form>
          )}

          {/* TAB 2: BATCH .M3U / .M3U8 PLAYLIST & CURATED FEEDS IMPORTER */}
          {activeTab === 'batch' && (
            <div className="space-y-4">
              {/* Remote .M3U URL Loader + All Curated Feeds */}
              <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Globe2 className="w-4 h-4 text-cyan-400" />
                    <span>Load From Remote .M3U / .M3U8 URL or Curated {CURATED_M3U_PLAYLISTS.length} Playlists</span>
                  </div>
                  <button
                    type="button"
                    disabled={isFetchingPlaylistUrl}
                    onClick={handleLoadAllCuratedFeeds}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0"
                  >
                    {isFetchingPlaylistUrl ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ListPlus className="w-3.5 h-3.5" />}
                    <span>Load All {CURATED_M3U_PLAYLISTS.length} Curated Feeds</span>
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={playlistUrlInput}
                      onChange={(e) => setPlaylistUrlInput(e.target.value)}
                      placeholder="https://iptv-org.github.io/iptv/index.m3u or any .m3u / .m3u8 URL"
                      className="w-full min-h-[42px] bg-slate-950 border border-slate-700 rounded-lg pl-8 pr-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={isFetchingPlaylistUrl || !playlistUrlInput.trim()}
                    onClick={() => void handleLoadFromPlaylistUrl()}
                    className="min-h-[42px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0"
                  >
                    {isFetchingPlaylistUrl ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderUp className="w-3.5 h-3.5" />}
                    <span>Fetch Playlist</span>
                  </button>
                </div>

                {/* Quick-Select India, Hindi, Sports & Curated M3U8 Presets */}
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
                  {[
                    ...CURATED_M3U_PLAYLISTS.filter((s) =>
                      ['free-tv-iptv-india', 'iptv-org-country-in', 'iptv-org-lang-hin', 'iptv-org-sports'].includes(s.id)
                    ),
                    ...CURATED_M3U_PLAYLISTS.filter(
                      (s) => !['free-tv-iptv-india', 'iptv-org-country-in', 'iptv-org-lang-hin', 'iptv-org-sports'].includes(s.id)
                    ),
                  ].map((src) => {
                    const isIndiaSportsHighlight = [
                      'free-tv-iptv-india',
                      'iptv-org-country-in',
                      'iptv-org-lang-hin',
                      'iptv-org-sports',
                    ].includes(src.id);
                    return (
                      <button
                        key={src.id}
                        type="button"
                        disabled={isFetchingPlaylistUrl}
                        onClick={() => {
                          setPlaylistUrlInput(src.url);
                          void handleLoadFromPlaylistUrl(src.url, src);
                        }}
                        className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                          isIndiaSportsHighlight
                            ? 'bg-emerald-950/60 hover:bg-emerald-900/70 border-emerald-600/60 text-emerald-200'
                            : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-200'
                        }`}
                      >
                        {src.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* Upload / Paste Area */}
                <div className="lg:col-span-4 space-y-3">
                  <div className="bg-slate-900/70 border border-dashed border-slate-700 rounded-xl p-4 text-center space-y-2.5">
                    <FolderUp className="w-7 h-7 text-emerald-400 mx-auto" />
                    <div className="text-xs font-bold text-white truncate">
                      {playlistFileName ? `Loaded: ${playlistFileName}` : 'Upload .M3U or .M3U8 File'}
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Parses #EXTM3U / #EXTINF channel names, groups, and tvg-logo icons automatically.
                    </p>
                    <input
                      ref={batchFileInputRef}
                      type="file"
                      accept=".m3u,.m3u8,.txt,audio/x-mpegurl,application/vnd.apple.mpegurl"
                      onChange={handleBatchFileUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => batchFileInputRef.current?.click()}
                      className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Choose .M3U / .M3U8 File</span>
                    </button>
                  </div>

                  <div className="text-xs">
                    <label className="block text-slate-300 font-semibold mb-1">
                      Or Paste M3U / M3U8 Playlist Text
                    </label>
                    <textarea
                      rows={5}
                      value={playlistText}
                      onChange={(e) => parseAndLoadPlaylist(e.target.value)}
                      placeholder={`#EXTM3U\n#EXTINF:-1 tvg-logo="https://..." group-title="Sports",My Sports HD\nhttps://example.com/live/sports.m3u8`}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-3 text-white font-mono text-[11px] focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div className="text-xs">
                    <label className="block text-slate-400 mb-1">Override Category (Optional)</label>
                    <select
                      value={batchCategoryOverride}
                      onChange={(e) => setBatchCategoryOverride(e.target.value)}
                      className="w-full min-h-[40px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white text-xs"
                    >
                      <option value="">Keep M3U Group / Auto Category</option>
                      {CHANNEL_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Parsed Channels Preview, Mobile Sort & Batch Tester */}
                <div className="lg:col-span-8 bg-slate-900/60 border border-slate-800 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-white flex items-center gap-2">
                      <FileText className="w-4 h-4 text-emerald-400" />
                      <span>Parsed Channels ({parsedChannels.length.toLocaleString()})</span>
                    </div>
                    {parsedChannels.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedIds(
                              new Set(filteredAndSortedBatch.slice(0, 300).map((c) => c.id))
                            )
                          }
                          className="text-cyan-400 hover:underline font-semibold"
                        >
                          Select Filtered ({Math.min(filteredAndSortedBatch.length, 300)})
                        </button>
                        <span className="text-slate-600">·</span>
                        <button
                          type="button"
                          onClick={() => setSelectedIds(new Set())}
                          className="text-slate-400 hover:text-white"
                        >
                          Clear
                        </button>
                        <button
                          type="button"
                          disabled={selectedIds.size === 0 || isBatchTesting}
                          onClick={handleLiveTestSelectedBatch}
                          className="ml-1 px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 font-semibold flex items-center gap-1 disabled:opacity-50"
                        >
                          {isBatchTesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Activity className="w-3 h-3" />}
                          <span>Test (up to 40)</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {batchWarnings.map((w, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-lg bg-amber-950/60 border border-amber-700/60 text-xs text-amber-200 flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}

                  {parsedChannels.length > 0 && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={batchSearch}
                          onChange={(e) => {
                            setBatchSearch(e.target.value);
                            setBatchPage(1);
                          }}
                          placeholder="Filter parsed playlist channels..."
                          className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg px-2.5 min-h-[40px]">
                        <ArrowUpDown className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                        <select
                          aria-label="Sort parsed channels"
                          value={batchSort}
                          onChange={(e) => {
                            setBatchSort(e.target.value as BatchSortMode);
                            setBatchPage(1);
                          }}
                          className="bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
                        >
                          <option value="default" className="bg-slate-950">Original Order</option>
                          <option value="az" className="bg-slate-950">Name A → Z</option>
                          <option value="za" className="bg-slate-950">Name Z → A</option>
                          <option value="category" className="bg-slate-950">By Category</option>
                        </select>
                      </div>
                    </div>
                  )}

                  <div className="max-h-[300px] overflow-y-auto space-y-1.5 pr-1">
                    {paginatedBatchChannels.length === 0 ? (
                      <div className="py-10 text-center text-xs text-slate-500">
                        Pick one of the 35 curated playlists above, paste a URL, or upload an .m3u/.m3u8 file.
                      </div>
                    ) : (
                      paginatedBatchChannels.map((ch) => {
                        const checked = selectedIds.has(ch.id);
                        const probe = batchProbeMap[ch.id];
                        return (
                          <label
                            key={ch.id}
                            className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                              checked
                                ? 'bg-slate-950 border-emerald-500/50'
                                : 'bg-slate-950/50 border-slate-800 hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  setSelectedIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(ch.id)) next.delete(ch.id);
                                    else next.add(ch.id);
                                    return next;
                                  });
                                }}
                                className="accent-emerald-500 w-4 h-4 shrink-0"
                              />
                              {ch.logoUrl && (
                                <img
                                  src={ch.logoUrl}
                                  alt={ch.name}
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    e.currentTarget.style.display = 'none';
                                  }}
                                  className="w-9 h-7 rounded object-contain bg-black border border-slate-700 shrink-0"
                                />
                              )}
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-white truncate">{ch.name}</div>
                                <div className="text-[10px] font-mono text-slate-400 truncate">
                                  {ch.category} · {ch.streamUrl}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                              {probe && (
                                <span
                                  className={`text-[10px] font-mono font-bold shrink-0 ${
                                    probe.status === 'ok'
                                      ? 'text-emerald-400'
                                      : probe.status === 'error'
                                      ? 'text-red-400'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {probe.status === 'ok' ? 'LIVE' : probe.status === 'error' ? 'OFFLINE' : '...'}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  addCustomVodProgram(
                                    {
                                      id: `vod-m3u-${Date.now()}-${ch.id}`,
                                      title: ch.name,
                                      streamUrl: resolvePlayableHlsUrl(ch.streamUrl, true),
                                      serverStreamUrl: ch.streamUrl,
                                      thumbnail: ch.logoUrl || '/assets/branding/bookkaaro-network-logo.png',
                                      category: batchCategoryOverride.trim() || ch.category || 'Movies',
                                      contentType: (ch.category || '').toLowerCase().includes('sport') ? 'sports' : 'podcast',
                                      description: `Imported from ${playlistFileName || 'M3U Playlist'}`,
                                      hostOrTeams: ch.name,
                                      durationMinutes: 120,
                                      startTime: Date.now(),
                                      endTime: Date.now() + 120 * 60 * 1000,
                                      isLive: false,
                                    },
                                    false
                                  );
                                  setImportNotice(`Added "${ch.name}" to the VOD Library.`);
                                }}
                                className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[10px] font-semibold text-cyan-300 flex items-center gap-1"
                                title="Add item to VOD Library"
                              >
                                <Film className="w-3 h-3" />
                                <span>+ VOD</span>
                              </button>
                              <select
                                aria-label={`Assign ${ch.name} to Own Channel`}
                                defaultValue=""
                                onChange={(e) => {
                                  const slot = e.target.value as OwnChannelSlotId | '';
                                  if (!slot) return;
                                  assignStreamToFlagshipSlot(
                                    slot,
                                    {
                                      title: `${ch.name} · Live`,
                                      streamUrl: resolvePlayableHlsUrl(ch.streamUrl, true),
                                      serverStreamUrl: ch.streamUrl,
                                      category: batchCategoryOverride.trim() || ch.category || 'Custom HLS',
                                      thumbnail: ch.logoUrl,
                                      contentType: (batchCategoryOverride || ch.category || '').toLowerCase().includes('sport') ? 'sports' : 'podcast',
                                      hostOrTeams: ch.name,
                                      durationMinutes: 240,
                                    },
                                    true
                                  );
                                  e.currentTarget.value = '';
                                  setIsManualImporterOpen(false);
                                  onChannelTuned?.();
                                }}
                                className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-[10px] font-semibold text-amber-300 cursor-pointer"
                              >
                                <option value="">Assign CH 101–110</option>
                                {OWN_CHANNELS_CATALOG.map((slot) => {
                                  const liveSlot = channels.find((c) => c.channelId === slot.channelId);
                                  return (
                                    <option key={slot.channelId} value={slot.channelId}>
                                      CH {liveSlot?.channelNumber || slot.channelNumber} · {(liveSlot?.channelName || slot.channelName).slice(0, 14)}
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                          </label>
                        );
                      })
                    )}
                  </div>

                  {batchTotalPages > 1 && (
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-400 pt-1">
                      <span className="font-mono tabular-nums">
                        Page {safeBatchPage} / {batchTotalPages}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeBatchPage <= 1}
                          onClick={() => setBatchPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 disabled:opacity-40 text-white flex items-center gap-1"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          <span>Prev</span>
                        </button>
                        <button
                          type="button"
                          disabled={safeBatchPage >= batchTotalPages}
                          onClick={() => setBatchPage((p) => Math.min(batchTotalPages, p + 1))}
                          className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 disabled:opacity-40 text-white flex items-center gap-1"
                        >
                          <span>Next</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-400 tabular-nums">
                      {selectedIds.size} selected to import
                    </span>
                    <button
                      type="button"
                      disabled={selectedIds.size === 0}
                      onClick={handleImportBatch}
                      className="min-h-[42px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Import Selected ({selectedIds.size})</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: MANAGE IMPORTED CUSTOM CHANNELS */}
          {activeTab === 'manage' && (
            <div className="space-y-3">
              {customChannels.length > 0 && (
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={manageSearch}
                      onChange={(e) => setManageSearch(e.target.value)}
                      placeholder="Filter imported channels by name, CH #, or category..."
                      className="w-full min-h-[42px] bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-3 min-h-[42px]">
                    <ArrowUpDown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <select
                      aria-label="Sort imported channels"
                      value={manageSort}
                      onChange={(e) => setManageSort(e.target.value as any)}
                      className="bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
                    >
                      <option value="ch_asc" className="bg-slate-950">CH # Low → High</option>
                      <option value="ch_desc" className="bg-slate-950">CH # High → Low</option>
                      <option value="az" className="bg-slate-950">Name A → Z</option>
                      <option value="za" className="bg-slate-950">Name Z → A</option>
                      <option value="category" className="bg-slate-950">By Category</option>
                    </select>
                  </div>
                </div>
              )}

              {filteredAndSortedManaged.length === 0 ? (
                <div className="py-12 text-center bg-slate-900/50 border border-slate-800 rounded-xl space-y-2">
                  <Tv className="w-8 h-8 text-slate-600 mx-auto" />
                  <div className="text-sm font-bold text-white">No manually imported channels found</div>
                  <p className="text-xs text-slate-400">
                    Use Single HLS (.m3u8) or Import .M3U/.M3U8 Playlist to add custom channels.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredAndSortedManaged.slice(0, 120).map((ch) => (
                    <div
                      key={ch.channelId}
                      className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {ch.logoUrl && (
                          <img
                            src={ch.logoUrl}
                            alt={ch.channelName}
                            className="w-12 h-9 rounded-lg object-contain bg-black border border-slate-700 shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-cyan-400">CH {ch.channelNumber}</span>
                            <span className="font-bold text-white truncate">{ch.channelName}</span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                            {ch.category || 'Custom HLS'} · {ch.programs?.[0]?.serverStreamUrl || ch.programs?.[0]?.streamUrl || ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        <select
                          aria-label={`Assign ${ch.channelName} to Own Channel`}
                          defaultValue=""
                          onChange={(e) => {
                            const slot = e.target.value as OwnChannelSlotId | '';
                            if (!slot) return;
                            const stream = ch.programs?.[0]?.serverStreamUrl || ch.programs?.[0]?.streamUrl || '';
                            if (stream) {
                              assignStreamToFlagshipSlot(
                                slot,
                                {
                                  title: `${ch.channelName} · Live`,
                                  streamUrl: resolvePlayableHlsUrl(stream, true),
                                  serverStreamUrl: stream,
                                  category: ch.category || 'Custom HLS',
                                  thumbnail: ch.logoUrl,
                                  contentType: (ch.category || '').toLowerCase().includes('sport') ? 'sports' : 'podcast',
                                  hostOrTeams: ch.channelName,
                                  durationMinutes: 240,
                                },
                                true
                              );
                              e.currentTarget.value = '';
                              setIsManualImporterOpen(false);
                              onChannelTuned?.();
                            }
                          }}
                          className="min-h-[36px] px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-[11px] font-semibold text-amber-300 cursor-pointer"
                        >
                          <option value="">Assign CH 101–110</option>
                          {OWN_CHANNELS_CATALOG.map((slot) => {
                            const liveSlot = channels.find((c) => c.channelId === slot.channelId);
                            return (
                              <option key={slot.channelId} value={slot.channelId}>
                                CH {liveSlot?.channelNumber || slot.channelNumber} · {(liveSlot?.channelName || slot.channelName).slice(0, 14)}
                              </option>
                            );
                          })}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveChannelId(ch.channelId);
                            setViewingMode('linear');
                            setIsManualImporterOpen(false);
                            onChannelTuned?.();
                          }}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1"
                        >
                          <Play className="w-3 h-3 fill-white" />
                          <span>Watch</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => removeCustomChannel(ch.channelId)}
                          className="min-h-[36px] p-2 rounded-lg bg-slate-800 hover:bg-red-600 text-slate-400 hover:text-white transition-colors"
                          title="Delete custom channel"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ManualChannelImporterModal;
