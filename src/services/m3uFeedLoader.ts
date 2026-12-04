import type { ChannelIconKey } from '../components/ChannelBrandIcon';
import { CuratedM3uPlaylistSource } from '../data/m3uPlaylistsCatalog';
import { FreeChannelCategory, FreeDigitalChannel } from '../data/freeChannelsCatalog';
import { ParsedM3uChannel, parseM3uOrHlsInput } from '../utils/m3uParser';
import { shouldProxyStreamUrl } from '../utils/streamUrl';

const IDB_NAME = 'bookkaaro_m3u_cache_v2';
const LEGACY_IDB_NAME = 'bookkaaro_m3u_cache_v1';
const IDB_STORE = 'playlists';

export interface CachedM3uPlaylistRecord {
  sourceId: string;
  url: string;
  fetchedAt: number;
  channels: FreeDigitalChannel[];
}

let legacyCacheCleaned = false;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (!legacyCacheCleaned) {
    legacyCacheCleaned = true;
    try {
      indexedDB.deleteDatabase(LEGACY_IDB_NAME);
    } catch {
      // ignore legacy DB deletion failures
    }
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'sourceId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readAllCachedM3uPlaylists(): Promise<CachedM3uPlaylistRecord[]> {
  const db = await openCacheDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result : [];
        const normalized = list.map((rec: CachedM3uPlaylistRecord) => ({
          ...rec,
          channels: Array.isArray(rec.channels)
            ? rec.channels.map((ch) => ({
                ...ch,
                requiresProxy: shouldProxyStreamUrl(ch.streamUrl, true),
              }))
            : [],
        }));
        resolve(normalized);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function writeCachedM3uPlaylist(record: CachedM3uPlaylistRecord): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function fetchRemoteM3uText(url: string): Promise<string> {
  const cleanUrl = url.trim();
  if (!cleanUrl) throw new Error('Playlist URL is required.');

  const tryFetch = async (target: string, timeoutMs: number): Promise<string | null> => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(target, { signal: ctrl.signal });
      if (!res.ok) return null;
      const text = await res.text();
      if (text && (text.includes('#EXTM3U') || text.includes('#EXTINF') || text.includes('http'))) {
        return text;
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  };

  // Try direct fetch first (fast for Supabase Storage / GitHub / iptv-org with CORS)
  const directText = await tryFetch(cleanUrl, 12000);
  if (directText) return directText;

  // Fallback via server proxy (avoids third-party CORS restrictions)
  const proxyUrl = `/api/proxy/m3u?url=${encodeURIComponent(cleanUrl)}`;
  const proxyText = await tryFetch(proxyUrl, 24000);
  if (proxyText) return proxyText;

  throw new Error(`Could not load M3U playlist from ${cleanUrl}`);
}

function mapM3uCategory(
  rawCategory: string | undefined,
  source: CuratedM3uPlaylistSource
): FreeChannelCategory {
  if (source.countryCode === 'ID') return 'Indonesia';
  if (source.countryCode === 'PK') return 'Pakistan';
  if (source.countryCode === 'IN') return 'India';

  const s = `${rawCategory || ''} ${source.category} ${source.name}`.toLowerCase();
  if (s.includes('sport') || s.includes('cricket') || s.includes('football') || s.includes('soccer')) {
    return 'Sports';
  }
  if (s.includes('kid') || s.includes('anim') || s.includes('cartoon') || s.includes('family')) {
    return 'Kids';
  }
  if (s.includes('news')) return 'News';
  if (s.includes('relig') || s.includes('islam') || s.includes('christian') || s.includes('faith')) return 'Religious';
  if (s.includes('edu') || s.includes('school') || s.includes('university')) return 'Educational';
  if (s.includes('life') || s.includes('cook') || s.includes('food') || s.includes('travel') || s.includes('fashion')) return 'Lifestyle';
  if (s.includes('doc') || s.includes('history') || s.includes('culture') || s.includes('science')) {
    return 'Documentary';
  }
  if (s.includes('music')) return 'Music';
  if (
    s.includes('movie') ||
    s.includes('film') ||
    s.includes('cinema') ||
    s.includes('horror') ||
    s.includes('action') ||
    s.includes('thriller') ||
    s.includes('western') ||
    s.includes('war') ||
    s.includes('romance') ||
    s.includes('sci-fi') ||
    s.includes('mystery') ||
    s.includes('crime') ||
    s.includes('fantasy') ||
    s.includes('adventure') ||
    s.includes('drama')
  ) {
    return 'Movies';
  }
  if (s.includes('pakistan')) return 'Pakistan';
  if (s.includes('india')) return 'India';
  if (s.includes('indonesia')) return 'Indonesia';
  return source.category || 'Entertainment';
}

function mapCategoryToIcon(cat: FreeChannelCategory, source: CuratedM3uPlaylistSource): ChannelIconKey {
  if (source.id === 'iptv-org-science') return 'science';
  switch (cat) {
    case 'Sports':
      return 'football';
    case 'Movies':
      return 'movies';
    case 'Kids':
      return 'kids';
    case 'Documentary':
      return 'documentary';
    case 'Music':
      return 'music';
    case 'News':
      return 'news';
    case 'Religious':
      return 'religious';
    case 'Educational':
      return 'educational';
    case 'Lifestyle':
      return 'lifestyle';
    default:
      return 'entertainment';
  }
}

function mapCategoryToColor(cat: FreeChannelCategory): string {
  switch (cat) {
    case 'Sports':
      return '#16a34a';
    case 'Movies':
      return '#dc2626';
    case 'Kids':
      return '#f59e0b';
    case 'Documentary':
      return '#0ea5e9';
    case 'Music':
      return '#a855f7';
    case 'News':
      return '#2563eb';
    case 'Religious':
      return '#0d9488';
    case 'Educational':
      return '#4f46e5';
    case 'Lifestyle':
      return '#db2777';
    case 'Indonesia':
      return '#ef4444';
    case 'India':
      return '#f97316';
    case 'Pakistan':
      return '#10b981';
    default:
      return '#0891b2';
  }
}

export function parsedM3uToFreeChannels(
  parsed: ParsedM3uChannel[],
  source: CuratedM3uPlaylistSource,
  baseChannelNumber: number
): FreeDigitalChannel[] {
  return parsed.map((item, idx) => {
    const mappedCat = mapM3uCategory(item.category, source);
    const shortRaw = item.name.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 5);
    return {
      id: `${source.id}-${idx}`,
      channelNumber: item.channelNumber || baseChannelNumber + idx,
      name: item.name,
      shortCode: shortRaw || 'TV',
      category: mappedCat,
      country: source.countryCode || 'INTL',
      iconKey: mapCategoryToIcon(mappedCat, source),
      brandColor: mapCategoryToColor(mappedCat),
      resolution: item.resolution || 'Auto HD',
      language: source.language || 'INTL',
      streamUrl: item.streamUrl,
      requiresProxy: shouldProxyStreamUrl(item.streamUrl, true),
      description: `${source.name}${item.category && item.category !== 'Custom HLS' ? ` · ${item.category}` : ''}`,
      logoUrl: item.logoUrl,
      sourcePlaylistId: source.id,
      sourcePlaylistName: source.name,
      sourceGroup: source.group,
    };
  });
}

export async function loadCuratedM3uSource(
  source: CuratedM3uPlaylistSource,
  sourceIndex: number
): Promise<FreeDigitalChannel[]> {
  const rawText = await fetchRemoteM3uText(source.url);
  const parsed = parseM3uOrHlsInput(rawText, `${source.id}.m3u`);
  const baseNum = source.group === 'live_tv' ? 12000 + sourceIndex * 500 : 8000 + sourceIndex * 200;
  const converted = parsedM3uToFreeChannels(parsed.channels, source, baseNum);
  await writeCachedM3uPlaylist({
    sourceId: source.id,
    url: source.url,
    fetchedAt: Date.now(),
    channels: converted,
  });
  return converted;
}

export async function loadAllCuratedM3uSources(
  sources: CuratedM3uPlaylistSource[],
  options?: {
    skipSourceIds?: Set<string>;
    concurrency?: number;
    onSourceLoaded?: (sourceId: string, channels: FreeDigitalChannel[], error?: string) => void;
  }
): Promise<Record<string, FreeDigitalChannel[]>> {
  const skip = options?.skipSourceIds;
  const queue = sources
    .map((src, index) => ({ src, index }))
    .filter(({ src }) => !skip?.has(src.id));

  const results: Record<string, FreeDigitalChannel[]> = {};
  if (queue.length === 0) return results;

  let cursor = 0;
  const workerCount = Math.min(options?.concurrency ?? 4, queue.length);

  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= queue.length) return;
      const { src, index } = queue[idx];
      try {
        const list = await loadCuratedM3uSource(src, index);
        results[src.id] = list;
        options?.onSourceLoaded?.(src.id, list);
      } catch (err: any) {
        options?.onSourceLoaded?.(src.id, [], err?.message || 'Failed to sync feed');
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
