import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  MonitorPlay,
  Play,
  Radio,
  RefreshCw,
  Search,
  Square,
  Tv,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useBroadcast } from '../context/BroadcastContext';
import { OWN_CHANNEL_IDS, OWN_CHANNELS_CATALOG } from '../data/mockBroadcastData';
import { FREE_DIGITAL_CHANNELS, getChannelRegion, getPlayableFreeChannelUrl } from '../data/freeChannelsCatalog';
import { isHlsStreamUrl, resolvePlayableHlsUrl } from '../utils/streamUrl';
import { extractYouTubeVideoId } from '../utils/youtube';
import { UniversalStreamVideo } from './UniversalStreamVideo';
import { ResilientChannelLogo } from './ChannelBrandIcon';
import type { EPGSchedule, OwnChannelSlotId } from '../types/broadcast';

interface AllChannelsTestWallProps {
  onOpenOnMainTv?: () => void;
}

type ProbeState = {
  status: 'idle' | 'probing' | 'ok' | 'error';
  latencyMs?: number;
  detail?: string;
  checkedAt?: string;
};

type GridDensity = 1 | 2 | 3 | 4;

export const AllChannelsTestWall: React.FC<AllChannelsTestWallProps> = ({ onOpenOnMainTv }) => {
  const {
    channels,
    activeChannelId,
    setActiveChannelId,
    setViewingMode,
    channelAssignments,
    assignStreamToFlagshipSlot,
    operatorConfig,
    reportChannelHealth,
  } = useBroadcast();

  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ok' | 'error' | 'untested'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [gridCols, setGridCols] = useState<GridDensity>(3);
  const [singleChannelId, setSingleChannelId] = useState<string>(activeChannelId || 'apex-101');
  const [assignSlotId, setAssignSlotId] = useState<OwnChannelSlotId>('apex-101');
  const [assignNotice, setAssignNotice] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<number>(9);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [showAllCategories, setShowAllCategories] = useState<boolean>(false);

  const [playingIds, setPlayingIds] = useState<Set<string>>(() => new Set([activeChannelId || 'apex-101']));
  const [unmutedId, setUnmutedId] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<Record<string, ProbeState>>({});
  const [playbackStatusMap, setPlaybackStatusMap] = useState<Record<string, 'playing' | 'error'>>({});
  const [isBatchProbing, setIsBatchProbing] = useState<boolean>(false);
  const batchAbortRef = useRef<boolean>(false);

  const freeMetaMap = useMemo(() => {
    const map = new Map<string, (typeof FREE_DIGITAL_CHANNELS)[number]>();
    for (const fch of FREE_DIGITAL_CHANNELS) {
      map.set(fch.id, fch);
    }
    return map;
  }, []);

  const getChannelCategoryGroup = useCallback((ch: EPGSchedule): string => {
    const raw = (ch.category || 'General').split('·')[0].trim();
    return raw || 'General';
  }, []);

  const categoryEntries = useMemo(() => {
    const counts = new Map<string, number>();
    let ownCount = 0;
    let customCount = 0;

    for (const ch of channels) {
      if (OWN_CHANNEL_IDS.includes(ch.channelId as any)) {
        ownCount += 1;
      } else if (ch.channelId.startsWith('custom-')) {
        customCount += 1;
      }
      const cat = getChannelCategoryGroup(ch);
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }

    const sortedCats = Array.from(counts.entries()).sort((a, b) => {
      if (a[0] === 'Issues / Unstable') return 1;
      if (b[0] === 'Issues / Unstable') return -1;
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    });

    const list: Array<{ id: string; label: string; count: number }> = [
      { id: 'All', label: 'All Channels', count: channels.length },
      { id: '__OWN__', label: 'Own Channels (101–110)', count: ownCount },
    ];
    if (customCount > 0) {
      list.push({ id: '__CUSTOM__', label: 'Custom / M3U8', count: customCount });
    }
    for (const [cat, count] of sortedCats) {
      list.push({ id: cat, label: cat, count });
    }
    return list;
  }, [channels, getChannelCategoryGroup]);

  const resolveChannelTestUrl = useCallback(
    (ch: EPGSchedule): string => {
      const assigned = channelAssignments[ch.channelId];
      if (assigned?.streamUrl) {
        return resolvePlayableHlsUrl(assigned.streamUrl.trim(), true);
      }
      if (OWN_CHANNEL_IDS.includes(ch.channelId as any)) {
        return `/api/channels/${ch.channelId}/live.m3u8`;
      }
      const free = freeMetaMap.get(ch.channelId);
      if (free) {
        return getPlayableFreeChannelUrl(free);
      }
      const progUrl = ch.programs?.[0]?.streamUrl?.trim();
      if (progUrl) {
        return resolvePlayableHlsUrl(progUrl, true);
      }
      return '/master_broadcast_feed.mp4';
    },
    [channelAssignments, freeMetaMap]
  );

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channels.filter((ch) => {
      if (selectedCategory === '__OWN__') {
        if (!OWN_CHANNEL_IDS.includes(ch.channelId as any)) return false;
      } else if (selectedCategory === '__CUSTOM__') {
        if (!ch.channelId.startsWith('custom-')) return false;
      } else if (selectedCategory !== 'All') {
        if (getChannelCategoryGroup(ch).toLowerCase() !== selectedCategory.toLowerCase()) {
          return false;
        }
      }

      if (statusFilter !== 'all') {
        const p = probeResults[ch.channelId];
        const pb = playbackStatusMap[ch.channelId];
        const isOk = p?.status === 'ok' || pb === 'playing';
        const isErr = p?.status === 'error' || pb === 'error';
        if (statusFilter === 'ok' && !isOk) return false;
        if (statusFilter === 'error' && !isErr) return false;
        if (statusFilter === 'untested' && (isOk || isErr)) return false;
      }

      if (!q) return true;
      return (
        ch.channelName.toLowerCase().includes(q) ||
        String(ch.channelNumber).includes(q) ||
        (ch.callSign || '').toLowerCase().includes(q) ||
        (ch.category || '').toLowerCase().includes(q)
      );
    });
  }, [channels, selectedCategory, statusFilter, searchQuery, probeResults, playbackStatusMap, getChannelCategoryGroup]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCategory, statusFilter, searchQuery, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredChannels.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const pagedChannels = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredChannels.slice(start, start + pageSize);
  }, [filteredChannels, safePage, pageSize]);

  const focusedSingleChannel = useMemo(() => {
    if (filteredChannels.length === 0) return null;
    return (
      filteredChannels.find((c) => c.channelId === singleChannelId) ||
      filteredChannels.find((c) => c.channelId === activeChannelId) ||
      filteredChannels[0]
    );
  }, [filteredChannels, singleChannelId, activeChannelId]);

  const selectSingleChannel = useCallback((channelId: string, autoStart = true) => {
    setSingleChannelId(channelId);
    if (autoStart) {
      setPlayingIds((prev) => {
        if (prev.has(channelId)) return prev;
        const next = new Set(prev);
        next.add(channelId);
        return next;
      });
    }
  }, []);

  const stepSingleChannel = useCallback(
    (delta: number) => {
      if (filteredChannels.length === 0) return;
      const idx = focusedSingleChannel
        ? filteredChannels.findIndex((c) => c.channelId === focusedSingleChannel.channelId)
        : 0;
      const base = idx >= 0 ? idx : 0;
      const nextIdx = (base + delta + filteredChannels.length) % filteredChannels.length;
      const nextCh = filteredChannels[nextIdx];
      if (nextCh) {
        selectSingleChannel(nextCh.channelId, true);
      }
    },
    [filteredChannels, focusedSingleChannel, selectSingleChannel]
  );

  const testSummary = useMemo(() => {
    let ok = 0;
    let error = 0;
    for (const ch of filteredChannels) {
      const p = probeResults[ch.channelId];
      const pb = playbackStatusMap[ch.channelId];
      if (p?.status === 'error' || pb === 'error') {
        error += 1;
      } else if (p?.status === 'ok' || pb === 'playing') {
        ok += 1;
      }
    }
    return {
      total: filteredChannels.length,
      ok,
      error,
      untested: Math.max(0, filteredChannels.length - ok - error),
    };
  }, [filteredChannels, probeResults, playbackStatusMap]);

  const probeSingleChannel = useCallback(
    async (ch: EPGSchedule) => {
      const url = resolveChannelTestUrl(ch);
      setProbeResults((prev) => ({
        ...prev,
        [ch.channelId]: { status: 'probing', detail: 'Checking stream...' },
      }));

      const started = performance.now();
      const ytId = extractYouTubeVideoId(url);
      if (ytId) {
        try {
          const checkUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(ytId)}&format=json`;
          const res = await fetch(checkUrl, { signal: AbortSignal.timeout(7000) });
          const latencyMs = Math.round(performance.now() - started);
          if (res.ok) {
            setProbeResults((prev) => ({
              ...prev,
              [ch.channelId]: {
                status: 'ok',
                latencyMs,
                detail: `YouTube Live OK (${latencyMs}ms)`,
                checkedAt: new Date().toLocaleTimeString(),
              },
            }));
            reportChannelHealth(ch.channelId, {
              status: 'ON AIR',
              rawHealth: 'optimal',
              reason: `YouTube embed verified (${latencyMs}ms)`,
            });
          } else {
            throw new Error(`YouTube HTTP ${res.status}`);
          }
        } catch (err: any) {
          const reason = err?.message || 'YouTube check failed';
          setProbeResults((prev) => ({
            ...prev,
            [ch.channelId]: { status: 'error', detail: reason, checkedAt: new Date().toLocaleTimeString() },
          }));
          reportChannelHealth(ch.channelId, { status: 'ERROR', rawHealth: 'error', reason });
        }
        return;
      }

      try {
        const probeTarget = url.startsWith('/api/proxy/hls') && !url.includes('probe=')
          ? `${url}&probe=1`
          : url;
        const res = await fetch(probeTarget, {
          method: 'GET',
          headers: isHlsStreamUrl(url) || url.startsWith('/api/proxy/hls') ? undefined : { Range: 'bytes=0-1024' },
          signal: AbortSignal.timeout(9000),
        });
        const latencyMs = Math.round(performance.now() - started);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          const payload = await res.json().catch(() => null);
          if (!payload?.ok) {
            throw new Error(`HTTP ${payload?.status || res.status}`);
          }
          const detail = payload.isHls
            ? `HLS Stream OK · ${latencyMs}ms`
            : `${payload.contentType || 'Live Media'} OK · ${latencyMs}ms`;
          setProbeResults((prev) => ({
            ...prev,
            [ch.channelId]: {
              status: 'ok',
              latencyMs,
              detail,
              checkedAt: new Date().toLocaleTimeString(),
            },
          }));
          reportChannelHealth(ch.channelId, {
            status: 'ON AIR',
            rawHealth: 'optimal',
            reason: detail,
          });
        } else if (isHlsStreamUrl(url) || ct.includes('mpegurl')) {
          const body = await res.text();
          if (!body.trimStart().startsWith('#EXTM3U') && !body.trimStart().startsWith('#EXT-X-')) {
            throw new Error('Invalid M3U8 manifest');
          }
          const variants = (body.match(/#EXT-X-STREAM-INF/g) || []).length;
          const segs = (body.match(/#EXTINF:/g) || []).length;
          const detail = variants > 0 ? `HLS ${variants} ABR · ${latencyMs}ms` : `HLS ${segs} segs · ${latencyMs}ms`;
          setProbeResults((prev) => ({
            ...prev,
            [ch.channelId]: {
              status: 'ok',
              latencyMs,
              detail,
              checkedAt: new Date().toLocaleTimeString(),
            },
          }));
          reportChannelHealth(ch.channelId, {
            status: 'ON AIR',
            rawHealth: 'optimal',
            reason: detail,
          });
        } else {
          setProbeResults((prev) => ({
            ...prev,
            [ch.channelId]: {
              status: 'ok',
              latencyMs,
              detail: `Stream OK · ${latencyMs}ms`,
              checkedAt: new Date().toLocaleTimeString(),
            },
          }));
          reportChannelHealth(ch.channelId, {
            status: 'ON AIR',
            rawHealth: 'optimal',
            reason: `HTTP ${res.status} (${latencyMs}ms)`,
          });
        }
      } catch (err: any) {
        const reason = err?.name === 'TimeoutError' ? 'Timeout (>9s)' : err?.message || 'Unreachable';
        setProbeResults((prev) => ({
          ...prev,
          [ch.channelId]: {
            status: 'error',
            detail: reason,
            checkedAt: new Date().toLocaleTimeString(),
          },
        }));
        reportChannelHealth(ch.channelId, {
          status: 'ERROR',
          rawHealth: 'error',
          reason,
        });
      }
    },
    [resolveChannelTestUrl, reportChannelHealth]
  );

  const runBatchProbeVisible = useCallback(async () => {
    if (isBatchProbing) {
      batchAbortRef.current = true;
      setIsBatchProbing(false);
      return;
    }
    batchAbortRef.current = false;
    setIsBatchProbing(true);

    const targets = [...pagedChannels];
    const concurrency = 4;
    let cursor = 0;

    const worker = async () => {
      while (cursor < targets.length && !batchAbortRef.current) {
        const item = targets[cursor];
        cursor += 1;
        if (item) {
          await probeSingleChannel(item);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));
    setIsBatchProbing(false);
  }, [isBatchProbing, pagedChannels, probeSingleChannel]);

  const togglePanelPlay = (channelId: string) => {
    setPlayingIds((prev) => {
      const next = new Set(prev);
      if (next.has(channelId)) {
        next.delete(channelId);
        if (unmutedId === channelId) setUnmutedId(null);
      } else {
        next.add(channelId);
      }
      return next;
    });
  };

  const playVisiblePage = () => {
    setPlayingIds(new Set(pagedChannels.map((c) => c.channelId)));
  };

  const stopAllPanels = () => {
    setPlayingIds(new Set());
    setUnmutedId(null);
  };

  const visibleCategoryButtons = showAllCategories ? categoryEntries : categoryEntries.slice(0, 9);

  const gridClassName =
    gridCols === 2
      ? 'grid-cols-1 md:grid-cols-2'
      : gridCols === 4
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
      : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3';

  return (
    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-4 text-slate-200">
      {/* Top Single-Screen Desk Header & Batch Test Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <Tv className="w-4 h-4 text-cyan-400 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-white">
              All Channels Monitor &amp; Test Desk
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 mt-1 tabular-nums">
            <span>
              Showing <strong className="text-white">{gridCols === 1 ? (focusedSingleChannel ? 1 : 0) : pagedChannels.length}</strong> of{' '}
              <strong className="text-white">{testSummary.total}</strong> channels
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-400">Verified OK: {testSummary.ok}</span>
            <span aria-hidden="true">·</span>
            <span className={testSummary.error > 0 ? 'text-red-400' : 'text-slate-400'}>
              Errors: {testSummary.error}
            </span>
            <span aria-hidden="true">·</span>
            <span>Untested: {testSummary.untested}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={runBatchProbeVisible}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isBatchProbing
                ? 'bg-amber-600 hover:bg-amber-500 text-white'
                : 'bg-cyan-600 hover:bg-cyan-500 text-white'
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBatchProbing ? 'animate-spin' : ''}`} />
            <span>
              {isBatchProbing
                ? 'Stop Probe'
                : gridCols === 1
                ? 'Probe Channel'
                : `Probe Page (${pagedChannels.length})`}
            </span>
          </button>

          {gridCols !== 1 && (
            <button
              type="button"
              onClick={playVisiblePage}
              className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Play Page Panels</span>
            </button>
          )}

          <button
            type="button"
            onClick={stopAllPanels}
            className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>Stop All</span>
          </button>

          {unmutedId && (
            <button
              type="button"
              onClick={() => setUnmutedId(null)}
              className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-300 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>Mute All</span>
            </button>
          )}
        </div>
      </div>

      {/* Category Selection + Search + Status + Grid Controls (Clean Wrapping, Zero Off-Screen Overflow) */}
      <div className="space-y-3">
        {/* Category Dropdown + Search + Status + Grid Controls Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          <div className="lg:col-span-2 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search CH # or name..."
              className="w-full pl-8 pr-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div className="lg:col-span-3">
            <select
              aria-label="Filter by Category"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-500"
            >
              {categoryEntries.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  Category: {cat.label} ({cat.count})
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="Filter by Stream Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-500"
            >
              <option value="all">Status: All</option>
              <option value="ok">Verified OK</option>
              <option value="error">Errors / Offline</option>
              <option value="untested">Untested</option>
            </select>
          </div>

          <div className="lg:col-span-3 flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg p-1">
            {(
              [
                { cols: 1 as GridDensity, label: '1 View' },
                { cols: 2 as GridDensity, label: '2 Cols' },
                { cols: 3 as GridDensity, label: '3 Cols' },
                { cols: 4 as GridDensity, label: '4 Cols' },
              ]
            ).map((opt) => (
              <button
                key={opt.cols}
                type="button"
                onClick={() => {
                  setGridCols(opt.cols);
                  if (opt.cols === 1 && focusedSingleChannel) {
                    selectSingleChannel(focusedSingleChannel.channelId, true);
                  }
                }}
                className={`flex-1 py-1 px-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  gridCols === opt.cols
                    ? 'bg-cyan-600 text-white font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="lg:col-span-2">
            <select
              aria-label="Panels per screen"
              value={pageSize}
              disabled={gridCols === 1}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className={`w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-500 ${
                gridCols === 1 ? 'opacity-50 cursor-not-allowed' : ''
              }`}
            >
              <option value={6}>6 Panels / Screen</option>
              <option value={9}>9 Panels / Screen</option>
              <option value={12}>12 Panels / Screen</option>
            </select>
          </div>
        </div>

        {/* Wrapping Interactive Category Selector Bar (Never Overflows Horizontally) */}
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleCategoryButtons.map((cat) => {
            const active = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  active
                    ? 'bg-cyan-600 border-cyan-500 text-white'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                }`}
              >
                {cat.label} ({cat.count})
              </button>
            );
          })}
          {categoryEntries.length > 9 && (
            <button
              type="button"
              onClick={() => setShowAllCategories((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-800 bg-slate-900/70 text-cyan-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showAllCategories ? 'Show Fewer' : `+${categoryEntries.length - 9} More Categories`}
            </button>
          )}
        </div>
      </div>

      {/* All Channels Desk View: Single Channel Focus Monitor OR Multi-Panel Test Grid */}
      {filteredChannels.length === 0 ? (
        <div className="py-12 px-4 text-center border border-slate-800 rounded-lg bg-slate-900/40 space-y-2">
          <p className="text-sm font-semibold text-white">No channels match the current category or status filter.</p>
          <p className="text-xs text-slate-400">Clear your search or switch back to All Categories to test streams.</p>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('All');
              setStatusFilter('all');
              setSearchQuery('');
            }}
            className="mt-2 px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : gridCols === 1 && focusedSingleChannel ? (
        (() => {
          const ch = focusedSingleChannel;
          const isPlaying = playingIds.has(ch.channelId);
          const isUnmuted = unmutedId === ch.channelId;
          const isMainActive = activeChannelId === ch.channelId;
          const probe = probeResults[ch.channelId];
          const playbackState = playbackStatusMap[ch.channelId];
          const streamUrl = resolveChannelTestUrl(ch);
          const freeMeta = freeMetaMap.get(ch.channelId);
          const regionLabel = freeMeta ? getChannelRegion(freeMeta) : OWN_CHANNEL_IDS.includes(ch.channelId as any) ? 'Own Feed' : 'Custom';
          const focusedIdx = filteredChannels.findIndex((c) => c.channelId === ch.channelId);

          let statusLabel = 'Ready';
          let statusColorClass = 'text-slate-400';
          if (probe?.status === 'probing') {
            statusLabel = 'Probing...';
            statusColorClass = 'text-amber-300';
          } else if (probe?.status === 'error' || playbackState === 'error') {
            statusLabel = probe?.detail || 'Stream Error';
            statusColorClass = 'text-red-400';
          } else if (playbackState === 'playing') {
            statusLabel = probe?.latencyMs ? `Playing · ${probe.latencyMs}ms` : 'Playing Live';
            statusColorClass = 'text-emerald-400';
          } else if (probe?.status === 'ok') {
            statusLabel = probe.detail || 'Stream OK';
            statusColorClass = 'text-emerald-400';
          }

          return (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Primary Full HD Single Channel Monitor */}
              <div className="lg:col-span-8 rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden flex flex-col">
                <div className="px-4 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-950/70">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ResilientChannelLogo
                      logoUrl={ch.logoUrl}
                      alt={ch.channelName}
                      shortCode={ch.callSign}
                      className="w-9 h-6 rounded object-contain bg-black border border-slate-800 shrink-0"
                      fallbackSize="sm"
                      lazy={false}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="font-mono font-bold text-cyan-400 tabular-nums shrink-0">
                          CH {ch.channelNumber}
                        </span>
                        <span className="font-bold text-white truncate">{ch.channelName}</span>
                        <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">
                          ({focusedIdx + 1}/{filteredChannels.length})
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <span>{getChannelCategoryGroup(ch)}</span>
                        <span aria-hidden="true">/</span>
                        <span>{regionLabel}</span>
                        <span aria-hidden="true">/</span>
                        <span className={`font-mono tabular-nums flex items-center gap-1 ${statusColorClass}`}>
                          {(probe?.status === 'error' || playbackState === 'error') && (
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                          )}
                          {(probe?.status === 'ok' || playbackState === 'playing') &&
                            probe?.status !== 'error' &&
                            playbackState !== 'error' && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                          <span>{statusLabel}</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => stepSingleChannel(-1)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-white flex items-center gap-1 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev CH</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => stepSingleChannel(1)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-white flex items-center gap-1 cursor-pointer"
                    >
                      <span>Next CH</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="relative aspect-video bg-black overflow-hidden">
                  {isPlaying ? (
                    <UniversalStreamVideo
                      key={`single-desk-${ch.channelId}-${streamUrl}`}
                      streamUrl={streamUrl}
                      muted={!isUnmuted}
                      controls
                      maxQualityHeight={0}
                      lowBandwidthMode={false}
                      title={`${ch.channelName} Single Channel Monitor`}
                      onPlaying={() => {
                        setPlaybackStatusMap((prev) =>
                          prev[ch.channelId] === 'playing' ? prev : { ...prev, [ch.channelId]: 'playing' }
                        );
                        reportChannelHealth(ch.channelId, {
                          status: 'ON AIR',
                          rawHealth: 'optimal',
                          reason: 'Verified on Single Channel Monitor',
                        });
                      }}
                      onStreamError={(reason) => {
                        setPlaybackStatusMap((prev) => ({ ...prev, [ch.channelId]: 'error' }));
                        setProbeResults((prev) => ({
                          ...prev,
                          [ch.channelId]: { status: 'error', detail: reason || 'Playback failed' },
                        }));
                        reportChannelHealth(ch.channelId, {
                          status: 'ERROR',
                          rawHealth: 'error',
                          reason: reason || 'Playback error',
                        });
                      }}
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 bg-slate-950/90">
                      <ResilientChannelLogo
                        logoUrl={ch.logoUrl}
                        alt={ch.channelName}
                        shortCode={ch.callSign}
                        className="h-16 w-auto max-w-[180px] object-contain opacity-90"
                        fallbackSize="lg"
                        lazy={false}
                      />
                      <button
                        type="button"
                        onClick={() => togglePanelPlay(ch.channelId)}
                        className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        <span>Play Channel Stream</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="px-4 py-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-950/80">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => togglePanelPlay(ch.channelId)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                        isPlaying
                          ? 'bg-red-600/20 text-red-300 hover:bg-red-600/30'
                          : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {isPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                      <span>{isPlaying ? 'Stop' : 'Play'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (!isPlaying) togglePanelPlay(ch.channelId);
                        setUnmutedId((curr) => (curr === ch.channelId ? null : ch.channelId));
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                        isUnmuted
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700'
                      }`}
                    >
                      {isUnmuted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                      <span>{isUnmuted ? 'Audio On' : 'Unmute'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void probeSingleChannel(ch)}
                      disabled={probe?.status === 'probing'}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Activity className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Probe Health</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setGridCols(3)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
                    >
                      Back to Multi-Panel
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 bg-slate-900 border border-slate-700 rounded-lg p-1">
                      <select
                        aria-label="Select Own CH 101-110 target"
                        value={assignSlotId}
                        onChange={(e) => setAssignSlotId(e.target.value as OwnChannelSlotId)}
                        className="bg-slate-950 text-xs text-white px-2 py-1 rounded border border-slate-800 focus:outline-none"
                      >
                        {OWN_CHANNELS_CATALOG.map((slot) => {
                          const liveSlot = channels.find((s) => s.channelId === slot.channelId);
                          return (
                            <option key={slot.channelId} value={slot.channelId}>
                              CH {slot.channelNumber} · {liveSlot?.channelName || slot.channelName}
                            </option>
                          );
                        })}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          assignStreamToFlagshipSlot(
                            assignSlotId,
                            {
                              id: ch.channelId,
                              title: ch.channelName,
                              streamUrl,
                              serverStreamUrl: streamUrl,
                              category: ch.category,
                              thumbnail: ch.logoUrl,
                              description: `${ch.channelName} assigned via All Channels Desk`,
                              contentType: (ch.category || '').toLowerCase().includes('sport') ? 'sports' : 'podcast',
                              hostOrTeams: ch.channelName,
                              durationMinutes: 240,
                            },
                            true,
                            {
                              enableOwnLogoBug: true,
                              enableAdsOnChannel: true,
                              watermarkText: operatorConfig.viewerWatermarkText,
                            }
                          );
                          const msg = `Assigned "${ch.channelName}" to CH ${assignSlotId.replace('apex-', '')} with Own Branding & Ads ON.`;
                          setAssignNotice(msg);
                          setTimeout(() => setAssignNotice((cur) => (cur === msg ? null : cur)), 4000);
                        }}
                        className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold whitespace-nowrap cursor-pointer"
                      >
                        Assign Own CH
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setActiveChannelId(ch.channelId);
                        setViewingMode('linear');
                        onOpenOnMainTv?.();
                      }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                        isMainActive ? 'bg-cyan-600 text-white' : 'bg-blue-600 hover:bg-blue-500 text-white'
                      }`}
                    >
                      <MonitorPlay className="w-3.5 h-3.5" />
                      <span>{isMainActive ? 'On Main TV' : 'Send to Main TV'}</span>
                    </button>
                  </div>
                </div>

                {assignNotice && (
                  <div className="px-4 py-2 border-t border-emerald-700/50 bg-emerald-950/40 text-xs text-emerald-200 font-medium">
                    {assignNotice}
                  </div>
                )}

                <div className="px-4 py-2 border-t border-slate-800/70 bg-slate-950 text-[11px] font-mono text-slate-400 flex items-center justify-between gap-2">
                  <span className="truncate" title={streamUrl}>
                    Feed URL: {streamUrl}
                  </span>
                  {probe?.checkedAt && <span className="shrink-0">Checked {probe.checkedAt}</span>}
                </div>
              </div>

              {/* Right Quick-Select Channel List for 1-Click Single Testing */}
              <div className="lg:col-span-4 rounded-xl border border-slate-800 bg-slate-900/60 flex flex-col overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between text-xs">
                  <span className="font-bold text-white">Channel Quick-Select ({filteredChannels.length})</span>
                  <span className="text-[11px] text-slate-400">Click to test</span>
                </div>
                <div className="max-h-[480px] overflow-y-auto divide-y divide-slate-800/70">
                  {filteredChannels.map((item) => {
                    const isFocused = item.channelId === ch.channelId;
                    const itemProbe = probeResults[item.channelId];
                    const itemPb = playbackStatusMap[item.channelId];
                    const isErr = itemProbe?.status === 'error' || itemPb === 'error';
                    const isOk = !isErr && (itemProbe?.status === 'ok' || itemPb === 'playing');
                    return (
                      <button
                        key={item.channelId}
                        type="button"
                        onClick={() => selectSingleChannel(item.channelId, true)}
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isFocused
                            ? 'bg-cyan-600/20 text-white border-l-2 border-cyan-400'
                            : 'hover:bg-slate-800/70 text-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ResilientChannelLogo
                            logoUrl={item.logoUrl}
                            alt={item.channelName}
                            shortCode={item.callSign}
                            className="w-7 h-5 rounded object-contain bg-black border border-slate-800 shrink-0"
                            fallbackSize="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-cyan-400 tabular-nums shrink-0">
                                CH {item.channelNumber}
                              </span>
                              <span className="font-semibold truncate text-white">{item.channelName}</span>
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {getChannelCategoryGroup(item)}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            isErr
                              ? 'bg-red-500/20 text-red-300'
                              : isOk
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {isErr ? 'ERR' : isOk ? 'OK' : 'TEST'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()
      ) : (
        <div className={`grid ${gridClassName} gap-3`}>
          {pagedChannels.map((ch) => {
            const isPlaying = playingIds.has(ch.channelId);
            const isUnmuted = unmutedId === ch.channelId;
            const isMainActive = activeChannelId === ch.channelId;
            const probe = probeResults[ch.channelId];
            const playbackState = playbackStatusMap[ch.channelId];
            const streamUrl = resolveChannelTestUrl(ch);
            const freeMeta = freeMetaMap.get(ch.channelId);
            const regionLabel = freeMeta ? getChannelRegion(freeMeta) : OWN_CHANNEL_IDS.includes(ch.channelId as any) ? 'Own Feed' : 'Custom';

            let statusLabel = 'Ready';
            let statusColorClass = 'text-slate-400';
            if (probe?.status === 'probing') {
              statusLabel = 'Probing...';
              statusColorClass = 'text-amber-300';
            } else if (probe?.status === 'error' || playbackState === 'error') {
              statusLabel = probe?.detail || 'Stream Error';
              statusColorClass = 'text-red-400';
            } else if (playbackState === 'playing') {
              statusLabel = probe?.latencyMs ? `Playing · ${probe.latencyMs}ms` : 'Playing Live';
              statusColorClass = 'text-emerald-400';
            } else if (probe?.status === 'ok') {
              statusLabel = probe.detail || 'Stream OK';
              statusColorClass = 'text-emerald-400';
            }

            return (
              <div
                key={ch.channelId}
                className={`rounded-lg border bg-slate-900/70 overflow-hidden flex flex-col justify-between transition-colors ${
                  isMainActive ? 'border-cyan-500' : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                {/* Panel Header */}
                <div className="px-3 py-2 border-b border-slate-800/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ResilientChannelLogo
                      logoUrl={ch.logoUrl}
                      alt={ch.channelName}
                      shortCode={ch.callSign}
                      className="w-7 h-5 rounded object-contain bg-black border border-slate-800 shrink-0"
                      fallbackSize="sm"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="font-mono font-bold text-cyan-400 tabular-nums shrink-0">
                          CH {ch.channelNumber}
                        </span>
                        <span className="font-semibold text-white truncate">{ch.channelName}</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
                        <span>{getChannelCategoryGroup(ch)}</span>
                        <span aria-hidden="true">/</span>
                        <span>{regionLabel}</span>
                        <span aria-hidden="true">/</span>
                        <span className={`font-mono tabular-nums flex items-center gap-1 ${statusColorClass}`}>
                          {(probe?.status === 'error' || playbackState === 'error') && (
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                          )}
                          {(probe?.status === 'ok' || playbackState === 'playing') &&
                            probe?.status !== 'error' &&
                            playbackState !== 'error' && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                          <span>{statusLabel}</span>
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      selectSingleChannel(ch.channelId, true);
                      setGridCols(1);
                    }}
                    title="Inspect this channel in Single View"
                    className="p-1.5 rounded bg-slate-800/80 hover:bg-cyan-600 text-slate-300 hover:text-white transition-colors shrink-0 cursor-pointer"
                  >
                    <Maximize2 className="w-3 h-3" />
                  </button>
                </div>

                {/* Live Video Test Viewport */}
                <div className="relative aspect-video bg-black overflow-hidden">
                  {isPlaying ? (
                    <UniversalStreamVideo
                      key={`test-wall-${ch.channelId}-${streamUrl}`}
                      streamUrl={streamUrl}
                      muted={!isUnmuted}
                      maxQualityHeight={480}
                      lowBandwidthMode={gridCols >= 3}
                      title={`${ch.channelName} Test Monitor`}
                      onPlaying={() => {
                        setPlaybackStatusMap((prev) =>
                          prev[ch.channelId] === 'playing' ? prev : { ...prev, [ch.channelId]: 'playing' }
                        );
                        reportChannelHealth(ch.channelId, {
                          status: 'ON AIR',
                          rawHealth: 'optimal',
                          reason: 'Verified on All-Channels Desk',
                        });
                      }}
                      onStreamError={(reason) => {
                        setPlaybackStatusMap((prev) => ({ ...prev, [ch.channelId]: 'error' }));
                        setProbeResults((prev) => ({
                          ...prev,
                          [ch.channelId]: { status: 'error', detail: reason || 'Playback failed' },
                        }));
                        reportChannelHealth(ch.channelId, {
                          status: 'ERROR',
                          rawHealth: 'error',
                          reason: reason || 'Playback error',
                        });
                      }}
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 bg-slate-950/90">
                      <ResilientChannelLogo
                        logoUrl={ch.logoUrl}
                        alt={ch.channelName}
                        shortCode={ch.callSign}
                        className="h-10 w-auto max-w-[110px] object-contain opacity-85"
                        fallbackSize="md"
                      />
                      <button
                        type="button"
                        onClick={() => togglePanelPlay(ch.channelId)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-cyan-600 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>Test Live</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Panel Action Bar */}
                <div className="px-2.5 py-2 border-t border-slate-800/80 flex items-center justify-between gap-1.5 bg-slate-950/70">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => togglePanelPlay(ch.channelId)}
                      className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isPlaying
                          ? 'bg-red-600/20 text-red-300 hover:bg-red-600/30'
                          : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {isPlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                      <span>{isPlaying ? 'Stop' : 'Play'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (!isPlaying) togglePanelPlay(ch.channelId);
                        setUnmutedId((curr) => (curr === ch.channelId ? null : ch.channelId));
                      }}
                      title={isUnmuted ? 'Mute channel audio' : 'Solo audio on this panel'}
                      className={`px-2 py-1.5 rounded text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isUnmuted
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700'
                      }`}
                    >
                      {isUnmuted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                      <span>{isUnmuted ? 'Audio On' : 'Audio'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void probeSingleChannel(ch)}
                      disabled={probe?.status === 'probing'}
                      className="px-2 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      title="Verify HLS manifest / stream HTTP health"
                    >
                      <Activity className="w-3 h-3 text-cyan-400" />
                      <span>Probe</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveChannelId(ch.channelId);
                      setViewingMode('linear');
                      onOpenOnMainTv?.();
                    }}
                    className={`px-2.5 py-1.5 rounded text-xs font-semibold flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isMainActive
                        ? 'bg-cyan-600 text-white'
                        : 'bg-blue-600 hover:bg-blue-500 text-white'
                    }`}
                  >
                    <MonitorPlay className="w-3.5 h-3.5" />
                    <span>{isMainActive ? 'On Main' : 'Main TV'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination Footer (Multi-Panel Modes Only) */}
      {gridCols !== 1 && totalPages > 1 && (
        <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-400 tabular-nums">
            Page <strong className="text-white">{safePage}</strong> of <strong className="text-white">{totalPages}</strong> ·{' '}
            {filteredChannels.length} channels in view
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-white disabled:opacity-40 flex items-center gap-1 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-white disabled:opacity-40 flex items-center gap-1 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
