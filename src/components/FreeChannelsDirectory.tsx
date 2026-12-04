'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Play,
  Radio,
  Search,
  Tv,
  Volume2,
  VolumeX,
  Plus,
  Layers,
  SlidersHorizontal,
  X,
  ArrowUpDown,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  CheckCircle2,
  Download,
  Heart,
  PictureInPicture2,
  Maximize2,
  ExternalLink,
  Trophy,
  Globe,
} from 'lucide-react';
import { useBroadcast } from '../context/BroadcastContext';
import {
  FREE_DIGITAL_CHANNELS,
  OFFICIAL_INDIAN_BROADCASTER_DIRECTORY,
  FREE_CHANNEL_CATEGORIES,
  FREE_CHANNEL_REGIONS,
  SPORTS_SUBCATEGORIES,
  FreeChannelCategory,
  ChannelRegion,
  SportSubCategory,
  FreeDigitalChannel,
  getChannelRegion,
  getPlayableFreeChannelUrl,
  isChannelHavingStaticIssue,
} from '../data/freeChannelsCatalog';
import { CURATED_M3U_PLAYLISTS } from '../data/m3uPlaylistsCatalog';
import {
  loadAllCuratedM3uSources,
  readAllCachedM3uPlaylists,
} from '../services/m3uFeedLoader';
import { detectNetworkSpeedTier } from '../utils/hlsConfig';
import { shouldProxyStreamUrl } from '../utils/streamUrl';
import { OWN_CHANNELS_CATALOG } from '../data/mockBroadcastData';
import type { OwnChannelSlotId } from '../types/broadcast';
import { ChannelBrandIcon, ResilientChannelLogo } from './ChannelBrandIcon';
import { UniversalStreamVideo } from './UniversalStreamVideo';

interface FreeChannelsDirectoryProps {
  onWatchOnMainTv?: () => void;
}

type ChannelSortMode =
  | 'default'
  | 'az'
  | 'za'
  | 'ch_asc'
  | 'ch_desc'
  | 'country'
  | 'category';

type SourceGroupFilter = 'all' | 'built_in' | 'live_tv' | 'movies_series' | 'custom';

const CHANNELS_PER_PAGE = 25;
const ALPHABET_KEYS = [
  'All',
  '#',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
];

const SORT_OPTIONS: Array<{ id: ChannelSortMode; label: string; shortLabel: string }> = [
  { id: 'default', label: 'Sort: Live First', shortLabel: 'Live First' },
  { id: 'az', label: 'Name (A → Z)', shortLabel: 'A–Z' },
  { id: 'za', label: 'Name (Z → A)', shortLabel: 'Z–A' },
  { id: 'ch_asc', label: 'Channel # (Low → High)', shortLabel: 'CH ↑' },
  { id: 'ch_desc', label: 'Channel # (High → Low)', shortLabel: 'CH ↓' },
  { id: 'country', label: 'Country / Region', shortLabel: 'Country' },
  { id: 'category', label: 'Category', shortLabel: 'Category' },
];

export const FreeChannelsDirectory: React.FC<FreeChannelsDirectoryProps> = ({
  onWatchOnMainTv,
}) => {
  const {
    activeChannel,
    tuneFreeChannel,
    assignStreamToFlagshipSlot,
    operatorConfig,
    channels,
    setIsManualImporterOpen,
    customChannels,
    createCustomChannelsBatch,
    setActiveChannelId,
    setViewingMode,
    setIsPlayerPip,
    favoriteChannelIds,
    toggleFavoriteChannel,
    channelHealthMap,
    reportChannelHealth,
  } = useBroadcast();

  const [selectedCategory, setSelectedCategory] = useState<'All' | FreeChannelCategory>('All');
  const [selectedRegion, setSelectedRegion] = useState<ChannelRegion>('All');
  const [selectedLanguage, setSelectedLanguage] = useState<string>('All');
  const [selectedSportSub, setSelectedSportSub] = useState<SportSubCategory>('All Sports');
  const [sourceGroup, setSourceGroup] = useState<SourceGroupFilter>('all');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>('all');
  const [sortMode, setSortMode] = useState<ChannelSortMode>('default');
  const [selectedLetter, setSelectedLetter] = useState<string>('All');
  const [favoritesOnly, setFavoritesOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState<boolean>(false);

  const [previewChannel, setPreviewChannel] = useState<FreeDigitalChannel>(FREE_DIGITAL_CHANNELS[0]);
  const [isPreviewMuted, setIsPreviewMuted] = useState<boolean>(true);
  const [previewMaxHeight, setPreviewMaxHeight] = useState<number>(() =>
    detectNetworkSpeedTier() === 'slow' ? 480 : 0
  );
  const [assignTargetSlot, setAssignTargetSlot] = useState<OwnChannelSlotId>('apex-101');
  const [assignCustomName, setAssignCustomName] = useState<string>('');
  const [assignWithOwnBranding, setAssignWithOwnBranding] = useState<boolean>(true);
  const [assignWithAds, setAssignWithAds] = useState<boolean>(true);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  // Synced remote M3U playlist channels map (sourceId -> FreeDigitalChannel[])
  const [m3uChannelsBySource, setM3uChannelsBySource] = useState<Record<string, FreeDigitalChannel[]>>({});
  const [syncedSourceIds, setSyncedSourceIds] = useState<Set<string>>(new Set());
  const [isSyncingFeeds, setIsSyncingFeeds] = useState<boolean>(false);
  const [failedFeedCount, setFailedFeedCount] = useState<number>(0);

  const runSyncMissingFeeds = useCallback(async (forceAll = false) => {
    setIsSyncingFeeds(true);
    setFailedFeedCount(0);

    const cachedMap: Record<string, FreeDigitalChannel[]> = {};
    const cachedSet = new Set<string>();

    if (!forceAll) {
      const cachedRecords = await readAllCachedM3uPlaylists();
      for (const rec of cachedRecords) {
        if (rec.channels && rec.channels.length > 0) {
          cachedMap[rec.sourceId] = rec.channels;
          cachedSet.add(rec.sourceId);
        }
      }
      if (Object.keys(cachedMap).length > 0) {
        setM3uChannelsBySource((prev) => ({ ...prev, ...cachedMap }));
        setSyncedSourceIds((prev) => new Set([...prev, ...cachedSet]));
      }
      if (!forceAll) {
        setIsSyncingFeeds(false);
        return;
      }
    }

    const skipSet = forceAll ? undefined : cachedSet;
    const pendingBatch: Record<string, FreeDigitalChannel[]> = {};
    const pendingIds = new Set<string>();
    let loadedSinceFlush = 0;

    const flushPending = () => {
      if (pendingIds.size === 0) return;
      const batchCopy = { ...pendingBatch };
      const idCopy = Array.from(pendingIds);
      for (const k of Object.keys(pendingBatch)) delete pendingBatch[k];
      pendingIds.clear();
      loadedSinceFlush = 0;
      setM3uChannelsBySource((prev) => ({ ...prev, ...batchCopy }));
      setSyncedSourceIds((prev) => new Set([...prev, ...idCopy]));
    };

    await loadAllCuratedM3uSources(CURATED_M3U_PLAYLISTS, {
      skipSourceIds: skipSet,
      concurrency: 4,
      onSourceLoaded: (sourceId, loadedChannels, err) => {
        if (err) {
          setFailedFeedCount((c) => c + 1);
          return;
        }
        if (loadedChannels.length > 0) {
          pendingBatch[sourceId] = loadedChannels;
        }
        pendingIds.add(sourceId);
        loadedSinceFlush += 1;
        if (loadedSinceFlush >= 6) {
          flushPending();
        }
      },
    });
    flushPending();

    setIsSyncingFeeds(false);
  }, []);

  useEffect(() => {
    void runSyncMissingFeeds(false);
  }, [runSyncMissingFeeds]);

  // Unified channel catalog: Built-in verified + Official Broadcasters + Manual custom + Synced M3U feeds
  const allDirectoryChannels = useMemo(() => {
    const seenUrls = new Set<string>();
    const list: FreeDigitalChannel[] = [];

    const pushIfNew = (ch: FreeDigitalChannel) => {
      const urlKey = (ch.streamUrl || '').trim().toLowerCase();
      if (!urlKey || seenUrls.has(urlKey)) return;
      seenUrls.add(urlKey);
      list.push(ch);
    };

    for (const ch of FREE_DIGITAL_CHANNELS) {
      pushIfNew({
        ...ch,
        sourceGroup: 'built_in',
        sourcePlaylistId: 'built-in',
        sourcePlaylistName: 'Verified Lineup',
      });
    }

    for (const och of OFFICIAL_INDIAN_BROADCASTER_DIRECTORY) {
      pushIfNew({
        ...och,
        sourceGroup: 'built_in',
        sourcePlaylistId: 'official-broadcasters',
        sourcePlaylistName: 'Official Broadcasters',
      });
    }

    for (const cch of customChannels) {
      const firstProg = cch.programs?.[0];
      const rawUrl = firstProg?.serverStreamUrl || firstProg?.streamUrl || '';
      if (!rawUrl) continue;
      const cat = (cch.category || 'Entertainment') as FreeChannelCategory;
      pushIfNew({
        id: cch.channelId,
        channelNumber: Number(cch.channelNumber) || 701,
        name: cch.channelName,
        shortCode: cch.channelName.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 5) || 'CH',
        category: FREE_CHANNEL_CATEGORIES.includes(cat) ? cat : 'Entertainment',
        country: 'INTL',
        iconKey: cat === 'Sports' ? 'football' : cat === 'Movies' ? 'movies' : 'entertainment',
        brandColor: '#06b6d4',
        resolution: cch.resolution || 'Auto HD',
        language: 'INTL',
        streamUrl: rawUrl,
        requiresProxy: shouldProxyStreamUrl(rawUrl, true),
        description: `Custom Imported · ${cch.category || 'HLS Stream'}`,
        logoUrl: cch.logoUrl,
        sourceGroup: 'custom',
        sourcePlaylistId: 'custom-imported',
        sourcePlaylistName: 'Manual Imports',
      });
    }

    for (const src of CURATED_M3U_PLAYLISTS) {
      const loaded = m3uChannelsBySource[src.id];
      if (!loaded) continue;
      for (const ch of loaded) {
        pushIfNew(ch);
      }
    }

    return list;
  }, [customChannels, m3uChannelsBySource]);

  const availableLanguages = useMemo(() => {
    const langs = new Set<string>(['All']);
    for (const ch of allDirectoryChannels) {
      if (ch.language && ch.language.trim()) {
        langs.add(ch.language.trim().toUpperCase());
      }
    }
    return Array.from(langs);
  }, [allDirectoryChannels]);

  const matchesSearch = (ch: FreeDigitalChannel, q: string) => {
    if (!q) return true;
    const region = getChannelRegion(ch).toLowerCase();
    return (
      ch.name.toLowerCase().includes(q) ||
      ch.category.toLowerCase().includes(q) ||
      region.includes(q) ||
      ch.language.toLowerCase().includes(q) ||
      (ch.sportType || '').toLowerCase().includes(q) ||
      (ch.sourcePlaylistName || '').toLowerCase().includes(q) ||
      ch.description.toLowerCase().includes(q) ||
      String(ch.channelNumber).includes(q)
    );
  };

  const isChannelHavingIssue = useCallback(
    (ch: FreeDigitalChannel): boolean => {
      const h = channelHealthMap[ch.id];
      if (h?.status === 'ON AIR') return false;
      if (h?.status === 'ERROR') return true;
      return isChannelHavingStaticIssue(ch);
    },
    [channelHealthMap]
  );

  const matchesCategory = useCallback(
    (ch: FreeDigitalChannel, cat: 'All' | FreeChannelCategory) => {
      if (cat === 'Issues / Unstable') return isChannelHavingIssue(ch);
      if (cat === 'All') return true;
      if (cat === 'Pakistan') return ch.category === 'Pakistan' || ch.country === 'PK';
      if (cat === 'India') return ch.category === 'India' || ch.country === 'IN';
      if (cat === 'Indonesia') return ch.category === 'Indonesia' || ch.country === 'ID';
      if (cat === 'Kids') return ch.category === 'Kids' || ch.iconKey === 'kids';
      return ch.category === cat;
    },
    [isChannelHavingIssue]
  );

  const matchesSourceFilter = (ch: FreeDigitalChannel) => {
    if (sourceGroup !== 'all' && ch.sourceGroup !== sourceGroup) return false;
    if (selectedPlaylistId !== 'all' && ch.sourcePlaylistId !== selectedPlaylistId) return false;
    return true;
  };

  const regionCounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const counts: Record<ChannelRegion, number> = {
      All: 0,
      India: 0,
      Pakistan: 0,
      'United States': 0,
      'United Kingdom': 0,
      Indonesia: 0,
      Australia: 0,
      Spain: 0,
      China: 0,
      'South Korea': 0,
      Russia: 0,
      International: 0,
    };
    for (const ch of allDirectoryChannels) {
      if (!matchesSourceFilter(ch)) continue;
      if (!matchesCategory(ch, selectedCategory)) continue;
      if (selectedLanguage !== 'All' && ch.language.toUpperCase() !== selectedLanguage) continue;
      if (favoritesOnly && !favoriteChannelIds.has(ch.id)) continue;
      if (
        (selectedCategory === 'All' || selectedCategory === 'Sports') &&
        selectedSportSub !== 'All Sports' &&
        ch.sportType !== selectedSportSub
      ) {
        continue;
      }
      if (!matchesSearch(ch, q)) continue;
      counts.All += 1;
      counts[getChannelRegion(ch)] += 1;
    }
    return counts;
  }, [
    allDirectoryChannels,
    sourceGroup,
    selectedPlaylistId,
    selectedCategory,
    selectedLanguage,
    favoritesOnly,
    favoriteChannelIds,
    selectedSportSub,
    searchQuery,
  ]);

  const categoryCounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const counts: Record<string, number> = { All: 0, 'Issues / Unstable': 0 };
    for (const ch of allDirectoryChannels) {
      if (!matchesSourceFilter(ch)) continue;
      if (selectedRegion !== 'All' && getChannelRegion(ch) !== selectedRegion) continue;
      if (selectedLanguage !== 'All' && ch.language.toUpperCase() !== selectedLanguage) continue;
      if (favoritesOnly && !favoriteChannelIds.has(ch.id)) continue;
      if (!matchesSearch(ch, q)) continue;
      counts.All += 1;
      if (isChannelHavingIssue(ch)) {
        counts['Issues / Unstable'] = (counts['Issues / Unstable'] || 0) + 1;
      }
      counts[ch.category] = (counts[ch.category] || 0) + 1;
      if (ch.country === 'PK' && ch.category !== 'Pakistan') {
        counts['Pakistan'] = (counts['Pakistan'] || 0) + 1;
      }
      if (ch.country === 'IN' && ch.category !== 'India') {
        counts['India'] = (counts['India'] || 0) + 1;
      }
      if (ch.country === 'ID' && ch.category !== 'Indonesia') {
        counts['Indonesia'] = (counts['Indonesia'] || 0) + 1;
      }
      if (ch.iconKey === 'kids' && ch.category !== 'Kids') {
        counts['Kids'] = (counts['Kids'] || 0) + 1;
      }
    }
    return counts;
  }, [
    allDirectoryChannels,
    sourceGroup,
    selectedPlaylistId,
    selectedRegion,
    selectedLanguage,
    favoritesOnly,
    favoriteChannelIds,
    searchQuery,
    isChannelHavingIssue,
  ]);

  const sportsSubCounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const counts: Record<string, number> = { 'All Sports': 0 };
    for (const ch of allDirectoryChannels) {
      if (!matchesSourceFilter(ch)) continue;
      if (ch.category !== 'Sports') continue;
      if (selectedRegion !== 'All' && getChannelRegion(ch) !== selectedRegion) continue;
      if (selectedLanguage !== 'All' && ch.language.toUpperCase() !== selectedLanguage) continue;
      if (favoritesOnly && !favoriteChannelIds.has(ch.id)) continue;
      if (!matchesSearch(ch, q)) continue;
      counts['All Sports'] += 1;
      if (ch.sportType) {
        counts[ch.sportType] = (counts[ch.sportType] || 0) + 1;
      }
    }
    return counts;
  }, [
    allDirectoryChannels,
    sourceGroup,
    selectedPlaylistId,
    selectedRegion,
    selectedLanguage,
    favoritesOnly,
    favoriteChannelIds,
    searchQuery,
  ]);

  const filteredAndSortedChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allDirectoryChannels.filter((ch) => {
      if (!matchesSourceFilter(ch)) return false;
      if (!matchesCategory(ch, selectedCategory)) return false;
      if (selectedRegion !== 'All' && getChannelRegion(ch) !== selectedRegion) return false;
      if (selectedLanguage !== 'All' && ch.language.toUpperCase() !== selectedLanguage) return false;
      if (favoritesOnly && !favoriteChannelIds.has(ch.id)) return false;
      if (
        (selectedCategory === 'All' || selectedCategory === 'Sports') &&
        selectedSportSub !== 'All Sports' &&
        ch.sportType !== selectedSportSub
      ) {
        return false;
      }
      if (selectedLetter !== 'All') {
        const firstChar = ch.name.trim().charAt(0).toUpperCase();
        if (selectedLetter === '#') {
          if (/^[A-Z]/.test(firstChar)) return false;
        } else if (firstChar !== selectedLetter) {
          return false;
        }
      }
      return matchesSearch(ch, q);
    });

    if (sortMode === 'default') {
      if (selectedCategory === 'Issues / Unstable') return list;
      const working = list.filter((ch) => !isChannelHavingIssue(ch));
      const issues = list.filter((ch) => isChannelHavingIssue(ch));
      return [...working, ...issues];
    }

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortMode === 'az') return a.name.localeCompare(b.name);
      if (sortMode === 'za') return b.name.localeCompare(a.name);
      if (sortMode === 'ch_asc') return a.channelNumber - b.channelNumber;
      if (sortMode === 'ch_desc') return b.channelNumber - a.channelNumber;
      if (sortMode === 'country') {
        const cmp = getChannelRegion(a).localeCompare(getChannelRegion(b));
        return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
      }
      if (sortMode === 'category') {
        const cmp = a.category.localeCompare(b.category);
        return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
      }
      return 0;
    });
    return sorted;
  }, [
    allDirectoryChannels,
    sourceGroup,
    selectedPlaylistId,
    selectedCategory,
    selectedRegion,
    selectedLanguage,
    favoritesOnly,
    favoriteChannelIds,
    selectedSportSub,
    selectedLetter,
    searchQuery,
    sortMode,
    matchesCategory,
    isChannelHavingIssue,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSortedChannels.length / CHANNELS_PER_PAGE));

  useEffect(() => {
    setCurrentPage(1);
  }, [
    selectedCategory,
    selectedRegion,
    selectedLanguage,
    favoritesOnly,
    selectedSportSub,
    sourceGroup,
    selectedPlaylistId,
    selectedLetter,
    searchQuery,
    sortMode,
  ]);

  const safePage = Math.min(currentPage, totalPages);
  const paginatedChannels = useMemo(() => {
    const start = (safePage - 1) * CHANNELS_PER_PAGE;
    return filteredAndSortedChannels.slice(start, start + CHANNELS_PER_PAGE);
  }, [filteredAndSortedChannels, safePage]);

  const hasActiveFilters =
    selectedCategory !== 'All' ||
    selectedRegion !== 'All' ||
    selectedLanguage !== 'All' ||
    favoritesOnly ||
    selectedSportSub !== 'All Sports' ||
    sourceGroup !== 'all' ||
    selectedPlaylistId !== 'all' ||
    selectedLetter !== 'All' ||
    sortMode !== 'default' ||
    searchQuery.trim().length > 0;

  const resetAllFilters = () => {
    setSelectedCategory('All');
    setSelectedRegion('All');
    setSelectedLanguage('All');
    setFavoritesOnly(false);
    setSelectedSportSub('All Sports');
    setSourceGroup('all');
    setSelectedPlaylistId('all');
    setSelectedLetter('All');
    setSortMode('default');
    setSearchQuery('');
  };

  const showToast = (msg: string) => {
    setFeedbackNotice(msg);
    setTimeout(() => {
      setFeedbackNotice((curr) => (curr === msg ? null : curr));
    }, 4500);
  };

  const handleAssignToFlagship = (
    ch: FreeDigitalChannel,
    slotId: OwnChannelSlotId
  ) => {
    setPreviewChannel(ch);
    if (ch.accessType === 'official_app') {
      showToast(`${ch.name} requires official broadcaster app/subscription — open the portal card above.`);
      return;
    }
    assignStreamToFlagshipSlot(
      slotId,
      {
        id: ch.id,
        title: `${ch.name} · ${ch.sportType || ch.category}`,
        streamUrl: getPlayableFreeChannelUrl(ch),
        serverStreamUrl: ch.streamUrl,
        category: ch.category,
        thumbnail: ch.logoUrl,
        description: ch.description,
        contentType: ch.category === 'Sports' ? 'sports' : 'podcast',
        hostOrTeams: ch.name,
        durationMinutes: 240,
      },
      true,
      {
        customChannelName: assignCustomName.trim() || undefined,
        enableOwnLogoBug: assignWithOwnBranding,
        enableAdsOnChannel: assignWithAds,
        watermarkText: assignWithOwnBranding ? operatorConfig.viewerWatermarkText : undefined,
      }
    );
    const slotNum = slotId.replace('apex-', '');
    showToast(
      `Assigned ${ch.name} to Own CH ${slotNum}${
        assignWithAds ? ' with Own Branding & Ads ON' : ''
      } and tuned Live TV`
    );
    onWatchOnMainTv?.();
  };

  const handleAction = (
    ch: FreeDigitalChannel,
    mode: 'watch' | 'pgm' | 'pvw' | 'add_channel' | 'pip'
  ) => {
    setPreviewChannel(ch);
    if (ch.accessType === 'official_app') {
      showToast(`${ch.name} is a commercial broadcaster — use the Official Portal link in the preview card.`);
      return;
    }
    if (mode === 'pip') {
      tuneFreeChannel(ch, 'watch');
      setIsPlayerPip(true);
      showToast(`Opened ${ch.name} in Floating Mini PiP Player`);
      return;
    }
    tuneFreeChannel(ch, mode);
    if (mode === 'watch') {
      showToast(`Tuned CH ${ch.channelNumber} · ${ch.name} on Main TV`);
      onWatchOnMainTv?.();
    } else if (mode === 'pgm') {
      showToast(`Cut ${ch.name} live to Master PGM Switcher & TV`);
    } else if (mode === 'pvw') {
      showToast(`Cued ${ch.name} onto Preview Bus (PVW)`);
    } else {
      showToast(`Added CH ${ch.channelNumber} · ${ch.name} to Network Channel Lineup`);
    }
  };

  const handleBatchAddFilteredToLineup = () => {
    const playable = filteredAndSortedChannels.filter((ch) => ch.accessType !== 'official_app');
    if (playable.length === 0) return;
    const batch = playable.slice(0, 300);
    const createdIds = createCustomChannelsBatch(
      batch.map((ch) => ({
        channelName: ch.name,
        channelNumber: ch.channelNumber,
        streamUrl: ch.streamUrl,
        category: ch.category,
        logoUrl: ch.logoUrl,
        resolution: ch.resolution || 'Auto HD',
      })),
      false
    );
    showToast(
      `Added ${createdIds.length} channel${createdIds.length === 1 ? '' : 's'} to your permanent Network Lineup${
        playable.length > 300 ? ' (first 300 of filtered set)' : ''
      }.`
    );
  };

  const handleExportFilteredM3u = () => {
    const playable = filteredAndSortedChannels.filter((ch) => ch.accessType !== 'official_app');
    if (playable.length === 0) return;
    const lines = ['#EXTM3U'];
    for (const ch of playable) {
      const safeTitle = ch.name.replace(/[\r\n,]+/g, ' ').trim();
      const safeGroup = (ch.category || 'Entertainment').replace(/"/g, "'");
      const safeLogo = ch.logoUrl ? ` tvg-logo="${ch.logoUrl.replace(/"/g, '')}"` : '';
      lines.push(
        `#EXTINF:-1 tvg-chno="${ch.channelNumber}" group-title="${safeGroup}"${safeLogo},${safeTitle}`
      );
      lines.push(ch.streamUrl);
    }
    const blob = new Blob([lines.join('\n')], { type: 'audio/x-mpegurl;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `channels_export_${playable.length}.m3u`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`Exported ${playable.length.toLocaleString()} live channels to .M3U file.`);
  };

  const existingChannelNumbers = useMemo(
    () => new Set(channels.map((c) => Number(c.channelNumber))),
    [channels]
  );

  const syncedM3uChannelCount = useMemo(
    () => Object.values(m3uChannelsBySource).reduce((sum, list) => sum + list.length, 0),
    [m3uChannelsBySource]
  );

  const liveTvFeedCount = useMemo(
    () => CURATED_M3U_PLAYLISTS.filter((s) => s.group === 'live_tv').length,
    []
  );
  const moviesSeriesFeedCount = useMemo(
    () => CURATED_M3U_PLAYLISTS.filter((s) => s.group === 'movies_series').length,
    []
  );

  return (
    <div className="space-y-4 animate-fadeIn">
      {/* QUICK-BROWSE STRIP: 1-TAP INDIA SPORTS, CRICKET, FREE-TV INDIA & HINDI MAIN CHANNELS */}
      <div className="bg-[#090d16] border border-slate-800 rounded-2xl p-2.5 sm:px-4 flex items-center gap-2 overflow-x-auto no-scrollbar shadow-lg">
        <span className="text-[11px] font-mono uppercase tracking-wider text-amber-400 font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 pr-1">
          <Trophy className="w-3.5 h-3.5" />
          <span>Quick Browse:</span>
        </span>
        {[
          {
            id: 'qb-indian-sports',
            label: 'Indian Sports',
            active: selectedRegion === 'India' && selectedCategory === 'Sports',
            onClick: () => {
              resetAllFilters();
              setSelectedRegion('India');
              setSelectedCategory('Sports');
            },
          },
          {
            id: 'qb-cricket',
            label: 'Cricket & Leagues',
            active: selectedCategory === 'Sports' && selectedSportSub === 'Cricket',
            onClick: () => {
              resetAllFilters();
              setSelectedCategory('Sports');
              setSelectedSportSub('Cricket');
            },
          },
          {
            id: 'qb-free-tv-india',
            label: 'Free-TV India',
            active: selectedPlaylistId === 'free-tv-iptv-india',
            onClick: () => {
              resetAllFilters();
              setSelectedPlaylistId('free-tv-iptv-india');
            },
          },
          {
            id: 'qb-hindi-main',
            label: 'Hindi Main Channels',
            active: selectedRegion === 'India' && selectedLanguage === 'HI',
            onClick: () => {
              resetAllFilters();
              setSelectedRegion('India');
              setSelectedLanguage('HI');
            },
          },
          {
            id: 'qb-india-all',
            label: 'India Catalog',
            active: selectedRegion === 'India' && selectedCategory === 'All' && selectedLanguage === 'All',
            onClick: () => {
              resetAllFilters();
              setSelectedRegion('India');
            },
          },
          {
            id: 'qb-sports-all',
            label: 'Sports Directory',
            active: selectedCategory === 'Sports' && selectedRegion === 'All' && selectedSportSub === 'All Sports',
            onClick: () => {
              resetAllFilters();
              setSelectedCategory('Sports');
            },
          },
          {
            id: 'qb-official-apps',
            label: 'Official Broadcasters',
            active: selectedPlaylistId === 'official-broadcasters',
            onClick: () => {
              resetAllFilters();
              setSelectedPlaylistId('official-broadcasters');
            },
          },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors border ${
              item.active
                ? 'bg-emerald-600 border-emerald-500 text-white shadow-sm'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-700/80 text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TOP SEARCH, DROPDOWNS & REGION PILLS TOOLBAR */}
      <div className="bg-[#090d16] border border-slate-800 rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-xl">
        {/* Top Control Row */}
        <div className="flex flex-col xl:flex-row xl:items-center gap-2.5">
          {/* Search Input */}
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find channel by name, country, category, or language..."
              className="w-full min-h-[42px] bg-slate-900/90 border border-slate-800 rounded-xl pl-10 pr-8 py-2 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-red-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Dropdowns & Action Chips Row */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Filter by Country or Region"
              value={selectedRegion}
              onChange={(e) => setSelectedRegion(e.target.value as ChannelRegion)}
              className="min-h-[42px] bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:border-red-500 cursor-pointer"
            >
              {FREE_CHANNEL_REGIONS.map((region) => (
                <option key={region} value={region} className="bg-slate-950 text-white">
                  {region === 'All' ? 'All Countries' : region} ({regionCounts[region] || 0})
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by Language"
              value={selectedLanguage}
              onChange={(e) => setSelectedLanguage(e.target.value)}
              className="min-h-[42px] bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:border-red-500 cursor-pointer"
            >
              {availableLanguages.map((lang) => (
                <option key={lang} value={lang} className="bg-slate-950 text-white">
                  {lang === 'All' ? 'All Languages' : `Lang: ${lang}`}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by M3U Playlist Source"
              value={selectedPlaylistId}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedPlaylistId(val);
                if (val !== 'all') setSourceGroup('all');
              }}
              className="min-h-[42px] max-w-[200px] bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:border-red-500 cursor-pointer"
            >
              <option value="all" className="bg-slate-950">All M3U Sources ({CURATED_M3U_PLAYLISTS.length})</option>
              <option value="official-broadcasters" className="bg-slate-950">Official Broadcasters ({OFFICIAL_INDIAN_BROADCASTER_DIRECTORY.length})</option>
              <optgroup label={`Live TV & Countries (${liveTvFeedCount})`}>
                {CURATED_M3U_PLAYLISTS.filter((s) => s.group === 'live_tv').map((src) => (
                  <option key={src.id} value={src.id} className="bg-slate-950">
                    {src.name} ({(m3uChannelsBySource[src.id] || []).length})
                  </option>
                ))}
              </optgroup>
              <optgroup label={`Movies & Series (${moviesSeriesFeedCount})`}>
                {CURATED_M3U_PLAYLISTS.filter((s) => s.group === 'movies_series').map((src) => (
                  <option key={src.id} value={src.id} className="bg-slate-950">
                    {src.name} ({(m3uChannelsBySource[src.id] || []).length})
                  </option>
                ))}
              </optgroup>
            </select>

            <select
              aria-label="Sort channels"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as ChannelSortMode)}
              className="min-h-[42px] bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:border-red-500 cursor-pointer"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id} className="bg-slate-950 text-white">
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setFavoritesOnly((v) => !v)}
              className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                favoritesOnly
                  ? 'bg-red-600 border-red-500 text-white'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-white' : ''}`} />
              <span>Favorites</span>
            </button>

            <button
              type="button"
              onClick={() => setIsManualImporterOpen(true)}
              className="min-h-[42px] px-3 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              title="Import channels via .M3U8 URL or .M3U file"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Import .M3U</span>
            </button>
          </div>
        </div>

        {/* Country / Region Quick Pills + Sync Status */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 flex-1 min-w-0">
            {FREE_CHANNEL_REGIONS.map((region) => {
              const count = regionCounts[region] || 0;
              const isActive = selectedRegion === region;
              const label = region === 'All' ? 'All Regions' : region;
              return (
                <button
                  key={region}
                  type="button"
                  onClick={() => setSelectedRegion(region)}
                  className={`min-h-[38px] sm:min-h-[32px] px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                    isActive
                      ? 'bg-red-600 text-white shadow-sm'
                      : 'bg-slate-900 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-800'
                  }`}
                >
                  {label} <span className="opacity-75 text-[11px]">({count})</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void runSyncMissingFeeds(true)}
              disabled={isSyncingFeeds}
              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-mono text-emerald-300 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              title={`Sync all ${CURATED_M3U_PLAYLISTS.length} live M3U & IPTV playlists`}
            >
              <RefreshCw className={`w-3 h-3 ${isSyncingFeeds ? 'animate-spin' : ''}`} />
              <span>
                {isSyncingFeeds
                  ? `Syncing (${syncedSourceIds.size}/${CURATED_M3U_PLAYLISTS.length})`
                  : `${allDirectoryChannels.length.toLocaleString()} Channels${failedFeedCount > 0 ? ` (${syncedM3uChannelCount} synced)` : ''}`}
              </span>
            </button>

            {filteredAndSortedChannels.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleExportFilteredM3u}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-cyan-600/40 text-cyan-300 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap"
                  title="Download filtered channels as portable .M3U file"
                >
                  <Download className="w-3 h-3" />
                  <span className="hidden sm:inline">Export .M3U</span>
                </button>
                <button
                  type="button"
                  onClick={handleBatchAddFilteredToLineup}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 whitespace-nowrap"
                  title="Add filtered channels into your permanent Lineup"
                >
                  <Plus className="w-3 h-3" />
                  <span className="hidden sm:inline">Add All ({Math.min(filteredAndSortedChannels.length, 300)})</span>
                </button>
              </>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white whitespace-nowrap"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Mobile-Only Sticky Quick Sort & Category Drawer Bar */}
        <div className="lg:hidden sticky top-14 z-20 -mx-1 px-2 py-2 rounded-xl bg-slate-950/95 backdrop-blur-md border border-slate-800 space-y-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[11px] font-mono text-red-400 flex items-center gap-1 whitespace-nowrap shrink-0 pr-1">
              <ArrowUpDown className="w-3.5 h-3.5" />
              <span>Sort:</span>
            </span>
            {SORT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortMode(opt.id)}
                className={`min-h-[38px] px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                  sortMode === opt.id
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-900 text-slate-300 border border-slate-800'
                }`}
              >
                {opt.shortLabel}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setIsMobileDrawerOpen((v) => !v)}
              className="min-h-[38px] px-3 py-1 rounded-lg bg-slate-900 border border-amber-500/50 text-amber-300 text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ml-auto"
            >
              <ListFilter className="w-3.5 h-3.5" />
              <span>{isMobileDrawerOpen ? 'Hide A–Z' : 'A–Z / Sources'}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {FREE_CHANNEL_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setSelectedCategory(cat);
                  if (cat !== 'All' && cat !== 'Sports') setSelectedSportSub('All Sports');
                }}
                className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                  selectedCategory === cat
                    ? cat === 'Issues / Unstable'
                      ? 'bg-amber-600 text-white'
                      : 'bg-red-600 text-white'
                    : cat === 'Issues / Unstable'
                    ? 'bg-amber-950/50 text-amber-300 border border-amber-700/50'
                    : 'bg-slate-900 text-slate-300 border border-slate-800'
                }`}
              >
                {cat === 'All' ? 'All Categories' : cat} ({categoryCounts[cat] || 0})
              </button>
            ))}
          </div>

          {isMobileDrawerOpen && (
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <div className="flex flex-wrap gap-1">
                {ALPHABET_KEYS.map((letter) => (
                  <button
                    key={letter}
                    type="button"
                    onClick={() => {
                      setSelectedLetter(letter);
                      if (letter !== 'All' && sortMode === 'default') setSortMode('az');
                    }}
                    className={`min-w-[32px] min-h-[32px] px-1.5 rounded text-xs font-bold ${
                      selectedLetter === letter
                        ? 'bg-red-600 text-white'
                        : 'bg-slate-900 text-slate-300 border border-slate-800'
                    }`}
                  >
                    {letter}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All Sources' },
                    { id: 'built_in', label: `Verified (${FREE_DIGITAL_CHANNELS.length})` },
                    { id: 'live_tv', label: `Live TV & Countries (${liveTvFeedCount})` },
                    { id: 'movies_series', label: `Movies & Series (${moviesSeriesFeedCount})` },
                  ] as Array<{ id: SourceGroupFilter; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setSourceGroup(tab.id);
                      setSelectedPlaylistId('all');
                    }}
                    className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold ${
                      sourceGroup === tab.id
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-900 text-slate-300 border border-slate-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Sports Sub-Category Bar when Sports or All selected */}
        {(selectedCategory === 'All' || selectedCategory === 'Sports') && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1 border-t border-slate-800/80">
            <span className="text-[11px] font-mono text-slate-400 pr-1 whitespace-nowrap shrink-0">
              Sports:
            </span>
            {SPORTS_SUBCATEGORIES.map((sub) => (
              <button
                key={sub}
                type="button"
                onClick={() => {
                  if (sub !== 'All Sports') setSelectedCategory('Sports');
                  setSelectedSportSub(sub);
                }}
                className={`min-h-[32px] px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                  selectedSportSub === sub
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                {sub} ({sportsSubCounts[sub] || 0})
              </button>
            ))}
          </div>
        )}

        {feedbackNotice && (
          <div className="p-2.5 rounded-xl bg-emerald-950/70 border border-emerald-700/70 text-xs text-emerald-200 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{feedbackNotice}</span>
            </span>
            <button
              type="button"
              onClick={() => setFeedbackNotice(null)}
              className="text-emerald-300 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 3-COLUMN LIVE TV EXPLORER: CATEGORIES (2) | LIVE PREVIEW (5) | CHANNELS LIST (5) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN: VERTICAL CATEGORIES SIDEBAR (Desktop) */}
        <aside className="hidden lg:flex lg:col-span-2 flex-col bg-[#090d16] border border-slate-800 rounded-2xl p-3 space-y-1.5 sticky top-20 shadow-xl">
          <div className="px-2.5 py-1.5 text-[11px] font-mono font-bold uppercase tracking-wider text-slate-400 border-b border-slate-800/80 mb-1">
            Categories
          </div>
          {FREE_CHANNEL_CATEGORIES.map((cat) => {
            const count = categoryCounts[cat] || 0;
            const isActive = selectedCategory === cat;
            const isIssuesCat = cat === 'Issues / Unstable';
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setSelectedCategory(cat);
                  if (cat !== 'All' && cat !== 'Sports') {
                    setSelectedSportSub('All Sports');
                  }
                }}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                  isIssuesCat ? 'mt-1.5 border-t border-slate-800/80 pt-2.5 ' : ''
                }${
                  isActive
                    ? isIssuesCat
                      ? 'bg-amber-600 text-white font-bold shadow-md'
                      : 'bg-red-600 text-white font-bold shadow-md'
                    : isIssuesCat
                    ? 'text-amber-300/90 hover:bg-amber-950/50 hover:text-amber-200'
                    : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                }`}
              >
                <span className="truncate">{cat === 'All' ? 'All Categories' : cat}</span>
                <span
                  className={`text-[10px] font-mono tabular-nums ${
                    isActive ? 'text-white/90' : isIssuesCat ? 'text-amber-400/80' : 'text-slate-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}

          <div className="pt-2 mt-1 border-t border-slate-800/80 space-y-1">
            <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-slate-500">
              Feed Groups
            </div>
            {(
              [
                { id: 'all', label: 'All Feeds' },
                { id: 'built_in', label: 'Verified TV' },
                { id: 'live_tv', label: 'World Live M3U' },
                { id: 'movies_series', label: 'Movies & Series' },
              ] as Array<{ id: SourceGroupFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSourceGroup(tab.id);
                  setSelectedPlaylistId('all');
                }}
                className={`w-full text-left px-3 py-2 rounded-lg text-[11px] font-semibold transition-colors ${
                  sourceGroup === tab.id && selectedPlaylistId === 'all'
                    ? 'bg-slate-800 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </aside>

        {/* CENTER COLUMN: LIVE PREVIEW PLAYER & CHANNEL DECK */}
        <div className="lg:col-span-5 lg:sticky lg:top-20 bg-[#090d16] border border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
          {/* Unobstructed Preview Controls Bar Above Screen */}
          <div className="px-3 py-2 bg-slate-950/95 border-b border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-mono font-bold text-white min-w-0">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
              <span className="truncate">PREVIEW · CH {previewChannel.channelNumber}</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <div className="flex items-center gap-1 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-200">
                <SlidersHorizontal className="w-3 h-3 text-cyan-400 shrink-0" />
                <select
                  aria-label="Preview Stream Quality"
                  value={previewMaxHeight}
                  onChange={(e) => setPreviewMaxHeight(Number(e.target.value))}
                  className="bg-transparent font-mono text-[11px] text-white focus:outline-none cursor-pointer"
                >
                  <option value={0} className="bg-slate-950 text-white">Auto ABR</option>
                  <option value={720} className="bg-slate-950 text-white">720p HD</option>
                  <option value={480} className="bg-slate-950 text-white">480p</option>
                  <option value={360} className="bg-slate-950 text-white">360p</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => setIsPreviewMuted((m) => !m)}
                className="p-1.5 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 transition-colors"
                title={isPreviewMuted ? 'Unmute Monitor' : 'Mute Monitor'}
              >
                {isPreviewMuted ? <VolumeX className="w-4 h-4 text-amber-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
              </button>
            </div>
          </div>

          <div className="relative w-full aspect-video min-h-[200px] sm:min-h-[240px] bg-black overflow-hidden">
            {previewChannel.accessType === 'official_app' ? (
              <div className="absolute inset-0 w-full h-full bg-gradient-to-br from-slate-950 via-[#0d1424] to-slate-950 p-5 flex flex-col items-center justify-center text-center gap-3">
                <ChannelBrandIcon
                  iconKey={previewChannel.iconKey}
                  shortCode={previewChannel.shortCode}
                  brandColor={previewChannel.brandColor}
                  size="lg"
                />
                <div className="space-y-1 max-w-md">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-amber-950/80 border border-amber-600/50 text-[11px] font-mono font-bold text-amber-300">
                    OFFICIAL BROADCASTER APP / SUBSCRIPTION REQUIRED
                  </div>
                  <h4 className="text-sm sm:text-base font-bold text-white">
                    {previewChannel.name}
                  </h4>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {previewChannel.description}
                  </p>
                </div>
                <a
                  href={previewChannel.officialPortalUrl || previewChannel.streamUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 shadow-lg transition-colors"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Visit Official Broadcaster Portal</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            ) : (
              <div className="absolute inset-0 w-full h-full">
                <UniversalStreamVideo
                  key={previewChannel.id}
                  streamUrl={getPlayableFreeChannelUrl(previewChannel)}
                  muted={isPreviewMuted}
                  autoPlay={true}
                  loop={false}
                  controls={true}
                  objectFit="contain"
                  maxQualityHeight={previewMaxHeight}
                  lowBandwidthMode={previewMaxHeight > 0 && previewMaxHeight <= 480}
                  title={previewChannel.name}
                  className="w-full h-full"
                  onPlaying={() =>
                    reportChannelHealth(previewChannel.id, {
                      status: 'ON AIR',
                      rawHealth: 'optimal',
                      reason: `Playing cleanly · ${previewChannel.name}`,
                    })
                  }
                  onStreamError={(reason) =>
                    reportChannelHealth(previewChannel.id, {
                      status: 'ERROR',
                      rawHealth: 'error',
                      reason: reason || 'Stream playback failed',
                    })
                  }
                />
              </div>
            )}
          </div>

          {/* Channel Info & Mini PiP / Full Page / Broadcast Actions */}
          <div className="p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <ResilientChannelLogo
                  logoUrl={previewChannel.logoUrl}
                  alt={previewChannel.name}
                  iconKey={previewChannel.iconKey}
                  shortCode={previewChannel.shortCode}
                  brandColor={previewChannel.brandColor}
                  className="w-11 h-11 rounded-xl object-contain bg-black border border-slate-700 shrink-0"
                  fallbackSize="sm"
                  lazy={false}
                />
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-white truncate">
                    {previewChannel.name}
                  </h3>
                  <div className="text-xs text-slate-400 truncate tabular-nums">
                    {getChannelRegion(previewChannel)} · {previewChannel.sportType || previewChannel.category} · {previewChannel.language}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleAction(previewChannel, 'pip')}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 transition-colors"
                  title="Open in Floating Mini Picture-in-Picture Player"
                >
                  <PictureInPicture2 className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Mini PiP</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAction(previewChannel, 'watch')}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors shadow-md"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Full Watch</span>
                </button>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              {previewChannel.description}
            </p>

            {/* Studio Switcher & Flagship 101-104 Assignment Row */}
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800/80">
              <button
                type="button"
                onClick={() => handleAction(previewChannel, 'pgm')}
                className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-red-950/50 hover:bg-red-600 border border-red-700/50 text-red-200 hover:text-white text-xs font-semibold flex items-center justify-center gap-1 transition-colors"
              >
                <Radio className="w-3.5 h-3.5 shrink-0" />
                <span>Cut PGM</span>
              </button>

              <button
                type="button"
                onClick={() => handleAction(previewChannel, 'pvw')}
                className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-emerald-950/60 border border-slate-700 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1 transition-colors"
              >
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span>Cue PVW</span>
              </button>

              <button
                type="button"
                onClick={() => handleAction(previewChannel, 'add_channel')}
                className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1 transition-colors"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{existingChannelNumbers.has(previewChannel.channelNumber) ? 'Synced' : 'Add CH'}</span>
              </button>
            </div>

            {/* Studio Switcher & Own Channels 101-110 Assignment Row */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-2">
                <select
                  aria-label="Own channel target slot"
                  value={assignTargetSlot}
                  onChange={(e) => setAssignTargetSlot(e.target.value as OwnChannelSlotId)}
                  className="flex-1 min-w-0 min-h-[38px] bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500"
                >
                  {OWN_CHANNELS_CATALOG.map((slot) => {
                    const liveSlot = channels.find((c) => c.channelId === slot.channelId);
                    return (
                      <option key={slot.channelId} value={slot.channelId}>
                        Assign to CH {liveSlot?.channelNumber || slot.channelNumber} · {liveSlot?.channelName || slot.channelName}
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={() => handleAssignToFlagship(previewChannel, assignTargetSlot)}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  Assign Slot
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300 bg-slate-900/70 border border-slate-800/80 rounded-lg px-2.5 py-1.5">
                <input
                  type="text"
                  value={assignCustomName}
                  onChange={(e) => setAssignCustomName(e.target.value)}
                  placeholder="Optional: rename Own CH..."
                  className="flex-1 min-w-[130px] px-2 py-1 rounded bg-slate-950 border border-slate-800 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                />
                <label className="inline-flex items-center gap-1 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={assignWithOwnBranding}
                    onChange={(e) => setAssignWithOwnBranding(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-950 text-amber-400"
                  />
                  <span>Own Logo</span>
                </label>
                <label className="inline-flex items-center gap-1 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={assignWithAds}
                    onChange={(e) => setAssignWithAds(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-950 text-amber-400"
                  />
                  <span>Run Ads</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: COMPACT SCROLLABLE & PAGINATED CHANNELS LIST (Matching Screenshot 314) */}
        <div className="lg:col-span-5 bg-[#090d16] border border-slate-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col">
          {/* Panel Header */}
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-950/80">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-bold text-white tabular-nums">
                Channels ({filteredAndSortedChannels.length.toLocaleString()})
              </span>
              {customChannels.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsManualImporterOpen(true)}
                  className="text-[11px] font-mono text-cyan-400 hover:underline truncate"
                >
                  +{customChannels.length} custom
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-xs font-mono text-slate-400 tabular-nums mr-1">
                Page {safePage}/{totalPages}
              </span>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="p-1.5 min-w-[32px] min-h-[32px] rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-800 text-white flex items-center justify-center"
                title="Previous Page"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 min-w-[32px] min-h-[32px] rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-800 text-white flex items-center justify-center"
                title="Next Page"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Channel Rows */}
          <div className="divide-y divide-slate-800/70 max-h-[640px] overflow-y-auto">
            {paginatedChannels.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <Tv className="w-8 h-8 text-slate-600 mx-auto" />
                <div className="text-sm font-semibold text-white">
                  {isSyncingFeeds ? 'Syncing global M3U playlists...' : 'No channels matched your filter'}
                </div>
                <p className="text-xs text-slate-400">
                  Try clearing search or switching back to All Categories &amp; All Regions.
                </p>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-4 py-2 min-h-[40px] rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              paginatedChannels.map((ch) => {
                const isPreviewing = previewChannel.id === ch.id;
                const isFav = favoriteChannelIds.has(ch.id);

                return (
                  <div
                    key={ch.id}
                    onClick={() => setPreviewChannel(ch)}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 cursor-pointer transition-colors ${
                      isPreviewing
                        ? 'bg-red-950/35 border-l-4 border-l-red-500'
                        : 'hover:bg-slate-900/70'
                    }`}
                  >
                    {/* Left: Channel Badge / Logo + Title & Meta */}
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <ResilientChannelLogo
                        logoUrl={ch.logoUrl}
                        alt={ch.name}
                        iconKey={ch.iconKey}
                        shortCode={ch.shortCode}
                        brandColor={ch.brandColor}
                        className="w-10 h-10 rounded-xl object-contain bg-black border border-slate-700 shrink-0"
                        fallbackSize="sm"
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs sm:text-sm font-bold text-white truncate">
                            {ch.name}
                          </span>
                          {ch.accessType === 'official_app' ? (
                            <span
                              title="Official Broadcaster App / Subscription Directory Entry"
                              className="px-1.5 py-0.5 rounded bg-cyan-950/90 border border-cyan-500/50 text-[9px] font-mono font-bold uppercase text-cyan-300 shrink-0"
                            >
                              Official App
                            </span>
                          ) : isChannelHavingIssue(ch) ? (
                            <span
                              title={channelHealthMap[ch.id]?.reason || ch.issueReason || 'Stream unstable / slow'}
                              className="px-1.5 py-0.5 rounded bg-amber-950/90 border border-amber-500/50 text-[9px] font-mono font-bold uppercase text-amber-300 shrink-0"
                            >
                              Issue
                            </span>
                          ) : (
                            <Radio className="w-3 h-3 text-red-500 shrink-0" />
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate tabular-nums">
                          {getChannelRegion(ch)} · {ch.sportType || ch.category} · {ch.language} · CH {ch.channelNumber}
                        </div>
                      </div>
                    </div>

                    {/* Right: Quick Own Slot Assign, Favorite, Mini PiP, Red Play Button */}
                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {ch.accessType !== 'official_app' && (
                        <button
                          type="button"
                          onClick={() => handleAssignToFlagship(ch, assignTargetSlot)}
                          className="px-2 py-1.5 min-h-[34px] rounded-lg bg-amber-500/15 hover:bg-amber-500 hover:text-slate-950 border border-amber-500/40 text-amber-300 text-[10px] font-bold whitespace-nowrap transition-colors cursor-pointer"
                          title={`Assign ${ch.name} to Own CH ${assignTargetSlot.replace('apex-', '')}`}
                        >
                          → CH {assignTargetSlot.replace('apex-', '')}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => toggleFavoriteChannel(ch.id)}
                        className={`p-2 min-w-[34px] min-h-[34px] rounded-lg flex items-center justify-center transition-colors ${
                          isFav
                            ? 'text-red-500 bg-red-950/50'
                            : 'text-slate-400 hover:text-white hover:bg-slate-800'
                        }`}
                        title={isFav ? 'Remove from Favorites' : 'Add to Favorites'}
                        aria-label={`Favorite ${ch.name}`}
                      >
                        <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-red-500' : ''}`} />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleAction(ch, 'pip')}
                        className="p-2 min-w-[34px] min-h-[34px] rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-cyan-300 flex items-center justify-center transition-colors"
                        title="Open in Mini Picture-in-Picture"
                        aria-label={`Mini PiP ${ch.name}`}
                      >
                        <PictureInPicture2 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (isPreviewing) {
                            handleAction(ch, 'watch');
                          } else {
                            setPreviewChannel(ch);
                          }
                        }}
                        className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors shadow-sm ${
                          isPreviewing
                            ? 'bg-red-500 text-white ring-2 ring-red-400/50'
                            : 'bg-red-600 hover:bg-red-500 text-white'
                        }`}
                        title={isPreviewing ? `Watch ${ch.name} on Main TV (${activeChannel.channelNumber})` : `Preview ${ch.name}`}
                        aria-label={`Play ${ch.name}`}
                      >
                        <Play className="w-4 h-4 fill-white" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Bottom Pagination Footer */}
          {totalPages > 1 && (
            <div className="px-4 py-2.5 border-t border-slate-800 bg-slate-950/90 flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {((safePage - 1) * CHANNELS_PER_PAGE + 1).toLocaleString()}–
                {Math.min(safePage * CHANNELS_PER_PAGE, filteredAndSortedChannels.length).toLocaleString()} of{' '}
                {filteredAndSortedChannels.length.toLocaleString()}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="min-h-[34px] px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-xs font-semibold text-white"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[34px] px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-xs font-semibold text-white"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default FreeChannelsDirectory;
