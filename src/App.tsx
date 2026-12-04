/**
 * Apex Digital TV Network - Main Application
 * 
 * Production-ready master broadcast control environment:
 * 1. Dual Viewing Mode: Linear 24/7 TV + VOD Catalog
 * 2. Primary Viewport Mode Switcher:
 *    - Single Broadcast Player (TVPlayer + Contextual Sports/Podcast Sidebar + Ticker)
 *    - MultiView Production Wall (6-Input Synchronized Multi-Monitor Wall with PGM & PVW tallies)
 *    - OBS Studio Scene Switcher (Dual Preview & Program Monitors, T-Bar Fader, Cut/Auto, Scenes 1-5)
 *    - YouTube Live Stream & OBS Output Engine (YouTube Ingest & Relay, Channel Selector, OBS Specs, Stream Preview)
 * 3. Channel Selector Ribbon: Instant tuning between CH 101, 102, 103, 104, and Live Studio
 * 4. Network Channel Guide Modal with 3-second live-motion thumbnail preview for each channel card
 * 5. Full EPG Schedule, VOD Library, In-browser Live Studio, and Media Ingest
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { BroadcastProvider, useBroadcast } from './context/BroadcastContext';
import { BroadcastHeader, StudioViewMode } from './components/BroadcastHeader';
import { TVPlayer } from './components/TVPlayer';
import { InteractiveSidebar } from './components/InteractiveSidebar';
import { EPGGuide } from './components/EPGGuide';
import { VODCatalog } from './components/VODCatalog';
import { BroadcastControlRoom } from './components/BroadcastControlRoom';
import { MediaUploadModal } from './components/MediaUploadModal';
import { LiveStudioModal } from './components/LiveStudioModal';
import { MultiViewMonitorPanel } from './components/MultiViewMonitorPanel';
import { ObsSceneSwitcherPanel } from './components/ObsSceneSwitcherPanel';
import { DestinationControlPanel } from './components/DestinationControlPanel';
import { FlashNewsModal } from './components/FlashNewsModal';
import { ScreenSharePickerModal } from './components/ScreenSharePickerModal';
import { StreamAuditDebugOverlay } from './components/StreamAuditDebugOverlay';
import { PublicTVLinkModal } from './components/PublicTVLinkModal';
import { PublicTVViewer } from './components/PublicTVViewer';
import { LegalAndInfoPages, LegalPageSlug } from './components/LegalAndInfoPages';
import { TvAdAndLogStudio } from './components/TvAdAndLogStudio';
import { ChannelStatusBadge } from './components/ChannelStatusBadge';
import { FloatingQuadMonitor } from './components/FloatingQuadMonitor';
import { FreeChannelsDirectory } from './components/FreeChannelsDirectory';
import { AllChannelsTestWall } from './components/AllChannelsTestWall';
import { ManualChannelImporterModal } from './components/ManualChannelImporterModal';
import { BookKaaroEcosystemSection } from './components/BookKaaroEcosystemSection';
import { SaasOperatorPortal } from './components/SaasOperatorPortal';
import { AppUserGuidePanel } from './components/AppUserGuidePanel';
import { UniversalStreamVideo } from './components/UniversalStreamVideo';
import { ResilientChannelLogo } from './components/ChannelBrandIcon';
import { resolvePlayableHlsUrl } from './utils/streamUrl';

const LEGAL_SLUGS: LegalPageSlug[] = ['about', 'privacy', 'terms', 'dmca'];

function parseLegalSlugFromLocation(): LegalPageSlug | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const queryPage = (params.get('page') || '').toLowerCase() as LegalPageSlug;
  if (LEGAL_SLUGS.includes(queryPage)) return queryPage;
  const normalizedPath = (window.location.pathname || '/').replace(/\/+$/, '').toLowerCase();
  const pathSegment = normalizedPath.replace(/^\//, '') as LegalPageSlug;
  if (LEGAL_SLUGS.includes(pathSegment)) return pathSegment;
  return null;
}
import {
  Tv,
  Radio,
  Activity,
  Layers,
  LayoutGrid,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Film,
  Calendar,
  Sliders,
  Youtube,
  X,
  Play,
  Square,
  Volume2,
  Check,
  Eye,
  Clock,
  Search,
  PictureInPicture2,
  Plus,
  ArrowUpDown,
  Share2,
  Copy,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Menu,
  Globe,
  Building2,
  Upload,
  Zap,
  History,
  Maximize2,
  Minimize2,
  BookOpen,
} from 'lucide-react';

import { OfflineIndicator } from './components/PWAInstallPrompt';
import { OWN_CHANNELS_CATALOG } from './data/mockBroadcastData';
import {
  loadRecentChannelHistory,
  pushRecentChannelHistory,
  saveRecentChannelHistory,
} from './utils/channelRemote';

const CHANNEL_PREVIEW_VIDEOS: Record<string, string> = Object.fromEntries(
  OWN_CHANNELS_CATALOG.map((c) => [c.channelId, `/api/channels/${c.channelId}/live.m3u8`])
);

const HlsGuidePreviewVideo: React.FC<{ src: string; className?: string }> = ({ src, className }) => {
  return (
    <UniversalStreamVideo
      streamUrl={src}
      muted={true}
      autoPlay={true}
      loop={true}
      maxQualityHeight={480}
      lowBandwidthMode={true}
      autoRetryProxyOnError={true}
      title="Channel Guide Preview"
      className={className || 'w-full h-full object-cover'}
    />
  );
};

const MainAppContent: React.FC = () => {
  const {
    viewingMode,
    setViewingMode,
    channels,
    activeChannelId,
    setActiveChannelId,
    activeChannel,
    networkBranding,
    operatorConfig,
    playout,
    setIsControlRoomOpen,
    openControlRoomToTab,
    setIsLiveStudioOpen,
    isLiveStudioBroadcasting,
    setIsFlashNewsModalOpen,
    selectedVodProgram,
    setIsUploadModalOpen,
    getChannelPlayoutHealth,
    isPlayerPip,
    setIsPlayerPip,
    setIsManualImporterOpen,
    customChannels,
  } = useBroadcast();

  const [activeSection, setActiveSection] = useState<string>('player');
  const [adminDropdownOpen, setAdminDropdownOpen] = useState<'channel' | 'menu' | null>(null);
  const [adminChannelSearch, setAdminChannelSearch] = useState<string>('');
  const adminBarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (adminBarRef.current && !adminBarRef.current.contains(e.target as Node)) {
        setAdminDropdownOpen(null);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAdminDropdownOpen(null);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, []);

  // Primary Viewport Mode:
  // 'single' = TV Player + Contextual Sidebar
  // 'all_channels_desk' = Single-Screen All Channels Panels & Category Test Wall
  // 'multiview' = 6-Grid Synchronized MultiView Wall
  // 'obs_switcher' = OBS Studio Mode Dual Monitor (Preview / Program + T-Bar)
  // 'youtube_stream' = YouTube Live & OBS Output Engine
  const [primaryViewMode, setPrimaryViewMode] = useState<StudioViewMode>('single');
  const [isTheaterMode, setIsTheaterMode] = useState<boolean>(false);
  const [recentChannelIds, setRecentChannelIds] = useState<string[]>(() => loadRecentChannelHistory());
  const [previousChannelId, setPreviousChannelId] = useState<string | null>(null);

  useEffect(() => {
    if (!activeChannelId) return;
    setRecentChannelIds((prev) => {
      const next = pushRecentChannelHistory(prev, activeChannelId, 8);
      saveRecentChannelHistory(next.recentIds);
      if (next.previousId) {
        setPreviousChannelId(next.previousId);
      }
      return next.recentIds;
    });
  }, [activeChannelId]);

  const previousChannelObj = useMemo(() => {
    if (!previousChannelId || previousChannelId === activeChannelId) return null;
    return channels.find((c) => c.channelId === previousChannelId) || null;
  }, [channels, previousChannelId, activeChannelId]);

  const recentChannelList = useMemo(() => {
    const channelMap = new Map(channels.map((c) => [c.channelId, c]));
    return recentChannelIds
      .map((id) => channelMap.get(id))
      .filter((ch): ch is NonNullable<typeof ch> => Boolean(ch))
      .slice(0, 6);
  }, [channels, recentChannelIds]);

  // Auto-switch to single player when user enters VOD catalog or plays uploaded video
  useEffect(() => {
    if (viewingMode === 'vod' && primaryViewMode !== 'single') {
      setPrimaryViewMode('single');
    }
  }, [viewingMode, selectedVodProgram?.id]);

  // Channel Guide Modal & 3-Second Live-Motion Preview
  const [isChannelGuideOpen, setIsChannelGuideOpen] = useState<boolean>(false);
  const [channelGuideSearch, setChannelGuideSearch] = useState<string>('');
  const [channelGuideCategory, setChannelGuideCategory] = useState<string>('All');
  const [channelGuideSort, setChannelGuideSort] = useState<'default' | 'ch_asc' | 'ch_desc' | 'az' | 'za' | 'category'>('default');
  const [channelGuidePage, setChannelGuidePage] = useState<number>(0);
  const [isPublicLinkModalOpen, setIsPublicLinkModalOpen] = useState<boolean>(false);

  useEffect(() => {
    const handleStudioHotkeys = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isChannelGuideOpen || isPublicLinkModalOpen) return;

      if (e.key.toLowerCase() === 't' && (primaryViewMode === 'single' || primaryViewMode === 'ad_engine')) {
        e.preventDefault();
        setIsTheaterMode((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleStudioHotkeys);
    return () => window.removeEventListener('keydown', handleStudioHotkeys);
  }, [isChannelGuideOpen, isPublicLinkModalOpen, primaryViewMode]);

  const adminDropdownChannels = useMemo(() => {
    const q = adminChannelSearch.trim().toLowerCase();
    const list = q
      ? channels.filter(
          (ch) =>
            ch.channelName.toLowerCase().includes(q) ||
            String(ch.channelNumber).includes(q) ||
            (ch.category || '').toLowerCase().includes(q) ||
            (ch.callSign || '').toLowerCase().includes(q)
        )
      : channels;
    return list.slice(0, 60);
  }, [channels, adminChannelSearch]);

  const stepActiveChannel = (delta: number) => {
    if (channels.length === 0) return;
    const idx = channels.findIndex((c) => c.channelId === activeChannelId);
    const nextIdx = idx < 0 ? 0 : (idx + delta + channels.length) % channels.length;
    handleSelectChannel(channels[nextIdx].channelId);
  };

  const guideCategories = useMemo(() => {
    const cats = new Set<string>(['All', 'Flagship']);
    channels.forEach((ch) => {
      if (ch.category) cats.add(ch.category);
    });
    return Array.from(cats);
  }, [channels]);

  const filteredGuideChannels = useMemo(() => {
    const q = channelGuideSearch.trim().toLowerCase();
    const list = channels.filter((ch) => {
      const catMatch =
        channelGuideCategory === 'All'
          ? true
          : channelGuideCategory === 'Flagship'
          ? Number(ch.channelNumber) < 200
          : (ch.category || '').toLowerCase() === channelGuideCategory.toLowerCase();
      if (!catMatch) return false;
      if (!q) return true;
      return (
        ch.channelName.toLowerCase().includes(q) ||
        String(ch.channelNumber).includes(q) ||
        (ch.category || '').toLowerCase().includes(q) ||
        (ch.callSign || '').toLowerCase().includes(q)
      );
    });
    if (channelGuideSort === 'default') return list;
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (channelGuideSort === 'ch_asc') return Number(a.channelNumber) - Number(b.channelNumber);
      if (channelGuideSort === 'ch_desc') return Number(b.channelNumber) - Number(a.channelNumber);
      if (channelGuideSort === 'az') return a.channelName.localeCompare(b.channelName);
      if (channelGuideSort === 'za') return b.channelName.localeCompare(a.channelName);
      return (a.category || '').localeCompare(b.category || '') || a.channelName.localeCompare(b.channelName);
    });
    return sorted;
  }, [channels, channelGuideCategory, channelGuideSearch, channelGuideSort]);

  const GUIDE_PAGE_SIZE = 40;
  const guideTotalPages = Math.max(1, Math.ceil(filteredGuideChannels.length / GUIDE_PAGE_SIZE));
  const safeGuidePage = Math.min(channelGuidePage, guideTotalPages - 1);
  const pagedGuideChannels = useMemo(
    () =>
      filteredGuideChannels.slice(
        safeGuidePage * GUIDE_PAGE_SIZE,
        (safeGuidePage + 1) * GUIDE_PAGE_SIZE
      ),
    [filteredGuideChannels, safeGuidePage]
  );
  const [isQuadMonitorOpen, setIsQuadMonitorOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const saved = localStorage.getItem('bookkaaro_quad_float_open_v2');
      if (saved === 'true' || saved === 'false') return saved === 'true';
    } catch {}
    return false;
  });

  useEffect(() => {
    try {
      localStorage.setItem('bookkaaro_quad_float_open_v2', String(isQuadMonitorOpen));
    } catch {}
  }, [isQuadMonitorOpen]);

  const [previewingChannelId, setPreviewingChannelId] = useState<string | null>(null);
  const [previewTimeLeft, setPreviewTimeLeft] = useState<number>(3);
  const [sharedChannelId, setSharedChannelId] = useState<string | null>(null);
  const [sharedChannelUrl, setSharedChannelUrl] = useState<string | null>(null);
  const previewTimerRef = useRef<NodeJS.Timeout | null>(null);

  const buildChannelShareUrl = (channelId: string) => {
    if (typeof window === 'undefined') return `/?channel=${encodeURIComponent(channelId)}`;
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('channel', channelId);
    return url.toString();
  };

  const handleShareChannel = async (channelId: string, channelName: string) => {
    const shareUrl = buildChannelShareUrl(channelId);
    setSharedChannelUrl(shareUrl);
    setSharedChannelId(channelId);
    try {
      await navigator.clipboard?.writeText(shareUrl);
    } catch {}
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${channelName} — Live Digital TV`,
          text: `Watch ${channelName} live now:`,
          url: shareUrl,
        });
      } catch {}
    }
    setTimeout(() => {
      setSharedChannelId((curr) => (curr === channelId ? null : curr));
    }, 2500);
  };

  // 3-Second Countdown Timer for Channel Motion Preview
  useEffect(() => {
    if (previewingChannelId) {
      setPreviewTimeLeft(3);
      if (previewTimerRef.current) clearInterval(previewTimerRef.current);

      previewTimerRef.current = setInterval(() => {
        setPreviewTimeLeft((prev) => {
          if (prev <= 1) {
            return 3; // Loop the 3-second motion preview continuously
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      if (previewTimerRef.current) clearInterval(previewTimerRef.current);
      setPreviewTimeLeft(3);
    }

    return () => {
      if (previewTimerRef.current) clearInterval(previewTimerRef.current);
    };
  }, [previewingChannelId]);

  // Dedicated AdSense-ready Legal & Info Pages (/about, /privacy, /terms, /dmca or ?page=...)
  const [activeLegalPage, setActiveLegalPage] = useState<LegalPageSlug | null>(() =>
    parseLegalSlugFromLocation()
  );

  // Support Standalone Viewer Interface (?view=public_tv, ?mode=public, ?app=1, /watch, /tv, /guide, /app, PWA standalone, or Custom Viewer Domain)
  const checkIsPublicLocation = (customDomain?: string): boolean => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    const pathname = (window.location.pathname || '').toLowerCase();
    if (params.get('mode') === 'admin' || pathname.startsWith('/admin')) {
      return false;
    }
    const hostname = (window.location.hostname || '').toLowerCase();
    const cleanCustom = (customDomain || '').trim().toLowerCase();
    const isCustomDomain =
      Boolean(cleanCustom) &&
      hostname !== 'localhost' &&
      hostname !== '127.0.0.1' &&
      (hostname === cleanCustom || hostname.endsWith(`.${cleanCustom}`));
    const isStandalonePwa =
      typeof window.matchMedia === 'function' &&
      (window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true);

    return (
      isCustomDomain ||
      isStandalonePwa ||
      params.get('view') === 'public_tv' ||
      params.get('mode') === 'public' ||
      params.get('app') === '1' ||
      pathname.startsWith('/watch') ||
      pathname.startsWith('/tv') ||
      pathname.startsWith('/guide') ||
      pathname.startsWith('/app')
    );
  };

  const [isPublicTvMode, setIsPublicTvMode] = useState<boolean>(() =>
    checkIsPublicLocation(operatorConfig?.customViewerDomain)
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncFromLocation = () => {
      const params = new URLSearchParams(window.location.search);
      const ch = params.get('channel');
      if (ch) {
        setActiveChannelId(ch);
      } else if (operatorConfig?.defaultChannelId) {
        setActiveChannelId(operatorConfig.defaultChannelId);
      }
      const nextPublic = checkIsPublicLocation(operatorConfig?.customViewerDomain);
      setIsPublicTvMode(nextPublic);
      if (nextPublic) {
        setViewingMode('linear');
      }
      setActiveLegalPage(parseLegalSlugFromLocation());
    };

    syncFromLocation();
    window.addEventListener('popstate', syncFromLocation);
    return () => window.removeEventListener('popstate', syncFromLocation);
  }, [setActiveChannelId, setViewingMode, operatorConfig?.customViewerDomain, operatorConfig?.defaultChannelId]);

  useEffect(() => {
    if (typeof document !== 'undefined' && networkBranding?.networkName) {
      document.title = isPublicTvMode
        ? `${networkBranding.networkName} · Live TV Viewer`
        : `${networkBranding.networkName} | Admin Studio & Cable Network`;
    }
  }, [networkBranding?.networkName, isPublicTvMode]);

  const navigateToLegalPage = (slug: LegalPageSlug | null) => {
    setActiveLegalPage(slug);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.pathname = '/';
        if (slug) {
          url.searchParams.set('page', slug);
        } else {
          url.searchParams.delete('page');
          if (isPublicTvMode) {
            url.searchParams.set('view', 'public_tv');
          }
        }
        window.history.pushState({}, '', `${url.pathname}${url.search}`);
      } catch {}
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleNavClick = (sectionId: string) => {
    setActiveSection(sectionId);
    const element = document.getElementById(sectionId);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleSelectChannel = (channelId: string) => {
    setActiveChannelId(channelId);
    setViewingMode('linear');
    if (primaryViewMode !== 'single') {
      setPrimaryViewMode('single');
    }
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('channel', channelId);
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      } catch {}
    }
  };

  // Dedicated About / Privacy Policy / Terms / DMCA pages (AdSense compliance)
  if (activeLegalPage) {
    return (
      <LegalAndInfoPages
        activePage={activeLegalPage}
        onSelectPage={(slug) => navigateToLegalPage(slug)}
        onBackToNetwork={() => navigateToLegalPage(null)}
        networkName={networkBranding.networkName}
        tagline={networkBranding.tagline}
      />
    );
  }

  // Dedicated standalone Public 4-Channel TV experience (zero admin UI)
  if (isPublicTvMode) {
    return <PublicTVViewer onNavigateLegal={navigateToLegalPage} />;
  }

  return (
    <div className="min-h-screen bg-[#070a12] text-slate-100 flex flex-col selection:bg-blue-600 selection:text-white">
      {/* Top Bar Navigation (Organized Menu Tabs) */}
      <BroadcastHeader
        onNavClick={handleNavClick}
        activeSection={activeSection}
        isPublicTvMode={isPublicTvMode}
        onOpenPublicLinks={() => setIsPublicLinkModalOpen(true)}
        primaryViewMode={primaryViewMode}
        onSelectPrimaryViewMode={setPrimaryViewMode}
        onOpenChannelGuide={() => setIsChannelGuideOpen(true)}
        isQuadMonitorOpen={isQuadMonitorOpen}
        onToggleQuadMonitor={() => setIsQuadMonitorOpen((v) => !v)}
      />

      {/* Main Broadcast Container */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-5 space-y-8">
        {/* =================================================================== */}
        {/* SECTION 1: PRIMARY VIEWPORT (Player / MultiView / Switcher / Stream) */}
        {/* =================================================================== */}
        <section id="player" className="space-y-4">
          {/* Organized Admin Dashboard Bar (Zero Off-Screen Overflow) */}
          <div
            ref={adminBarRef}
            className="bg-slate-950/95 border border-slate-800 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2.5"
          >
            {/* Left: Compact Active Channel Stepper + Searchable Channel Switcher Menu */}
            <div className="flex items-center gap-1.5 relative min-w-0">
              <button
                type="button"
                onClick={() => stepActiveChannel(-1)}
                title="Previous Channel"
                className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition-colors shrink-0 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {(() => {
                const activeHealth = getChannelPlayoutHealth(activeChannel.channelId);
                return (
                  <button
                    type="button"
                    onClick={() => setAdminDropdownOpen((o) => (o === 'channel' ? null : 'channel'))}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-white flex items-center gap-2 min-w-0 max-w-[260px] sm:max-w-[320px] transition-colors cursor-pointer"
                  >
                    <ResilientChannelLogo
                      logoUrl={activeChannel.logoUrl}
                      alt={activeChannel.channelName}
                      shortCode={activeChannel.callSign}
                      className="w-6 h-4 rounded object-contain bg-black shrink-0"
                      fallbackSize="sm"
                      lazy={false}
                    />
                    <span className="font-mono text-red-400 tabular-nums shrink-0">
                      CH {activeChannel.channelNumber}
                    </span>
                    <span className="truncate">{activeChannel.channelName}</span>
                    <ChannelStatusBadge
                      status={activeHealth.status}
                      rawHealth={activeHealth.rawHealth}
                      reason={activeHealth.reason}
                      compact
                    />
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>
                );
              })()}

              <button
                type="button"
                onClick={() => stepActiveChannel(1)}
                title="Next Channel"
                className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition-colors shrink-0 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {previousChannelObj && (
                <button
                  type="button"
                  onClick={() => handleSelectChannel(previousChannelObj.channelId)}
                  title={`Recall previous channel: CH ${previousChannelObj.channelNumber} ${previousChannelObj.channelName} (Hotkey: L)`}
                  className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5 text-amber-400" />
                  <span className="font-mono tabular-nums text-amber-300">
                    CH {previousChannelObj.channelNumber}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setPrimaryViewMode('all_channels_desk');
                  setAdminDropdownOpen(null);
                }}
                className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  primaryViewMode === 'all_channels_desk'
                    ? 'bg-cyan-600 border-cyan-500 text-white'
                    : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-cyan-300'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>All Channels ({channels.length})</span>
              </button>

              {(primaryViewMode === 'single' || primaryViewMode === 'ad_engine') && (
                <button
                  type="button"
                  onClick={() => setIsTheaterMode((prev) => !prev)}
                  title="Toggle Theater View (Hotkey: T)"
                  className={`hidden lg:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isTheaterMode
                      ? 'bg-indigo-600 border-indigo-500 text-white'
                      : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {isTheaterMode ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                  <span>{isTheaterMode ? 'Standard View' : 'Theater View'}</span>
                </button>
              )}

              {adminDropdownOpen === 'channel' && (
                <div className="absolute left-0 top-full mt-2 w-[min(22rem,calc(100vw-2rem))] max-h-[70vh] overflow-y-auto bg-slate-950 border border-slate-800 rounded-xl shadow-2xl p-2.5 z-50 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400 px-1">
                    <span className="font-semibold text-white">Select Broadcast Channel ({channels.length})</span>
                    {adminChannelSearch && (
                      <button
                        type="button"
                        onClick={() => setAdminChannelSearch('')}
                        className="text-cyan-400 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={adminChannelSearch}
                      onChange={(e) => setAdminChannelSearch(e.target.value)}
                      placeholder="Filter by CH #, name, category..."
                      className="w-full pl-8 pr-3 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div className="max-h-64 overflow-y-auto space-y-1 pr-0.5">
                    {adminDropdownChannels.map((ch) => {
                      const isSel = ch.channelId === activeChannelId;
                      const h = getChannelPlayoutHealth(ch.channelId);
                      return (
                        <button
                          key={ch.channelId}
                          type="button"
                          onClick={() => {
                            handleSelectChannel(ch.channelId);
                            setAdminDropdownOpen(null);
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isSel ? 'bg-red-600/20 text-white border border-red-500/40' : 'hover:bg-slate-900 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-red-400 font-bold tabular-nums shrink-0">
                              CH {ch.channelNumber}
                            </span>
                            <span className="truncate font-medium text-white">{ch.channelName}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <ChannelStatusBadge status={h.status} rawHealth={h.rawHealth} reason={h.reason} compact />
                            {isSel && <Check className="w-3.5 h-3.5 text-red-400" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="pt-1.5 border-t border-slate-800 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPrimaryViewMode('all_channels_desk');
                        setAdminDropdownOpen(null);
                      }}
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-cyan-200 text-xs font-semibold cursor-pointer"
                    >
                      Open All Channels Desk
                    </button>
                    {!isPublicTvMode && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsManualImporterOpen(true);
                          setAdminDropdownOpen(null);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                      >
                        + M3U8{customChannels.length > 0 ? ` (${customChannels.length})` : ''}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Right: Concise Primary Workspace Tabs + Organized Admin Tools Menu */}
            {!isPublicTvMode && (
              <div className="flex flex-wrap items-center gap-1.5 max-w-full">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg max-w-full">
                  <button
                    type="button"
                    onClick={() => setPrimaryViewMode('operator_portal')}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      primaryViewMode === 'operator_portal'
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'text-indigo-300 hover:text-white'
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Operator Hub</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPrimaryViewMode('single')}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      primaryViewMode === 'single'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Tv className="w-3.5 h-3.5" />
                    <span>Broadcast TV</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPrimaryViewMode('all_channels_desk')}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      primaryViewMode === 'all_channels_desk'
                        ? 'bg-cyan-600 text-white shadow-sm'
                        : 'text-cyan-300 hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>All Channels Desk</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPrimaryViewMode('multiview')}
                    className={`hidden md:flex px-2.5 py-1.5 rounded-md text-xs font-semibold items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      primaryViewMode === 'multiview'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>MultiView</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPrimaryViewMode('ad_engine')}
                    className={`hidden sm:flex px-2.5 py-1.5 rounded-md text-xs font-semibold items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      primaryViewMode === 'ad_engine'
                        ? 'bg-amber-600 text-white shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Ads &amp; Logo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPrimaryViewMode('app_guide')}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      primaryViewMode === 'app_guide'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-emerald-300 hover:text-white'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>App Guide</span>
                  </button>
                </div>

                {/* Admin Dashboard Tools Menu Dropdown (Organizes all remaining actions without clipping) */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setAdminDropdownOpen((o) => (o === 'menu' ? null : 'menu'))}
                    className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      adminDropdownOpen === 'menu'
                        ? 'bg-slate-800 border-cyan-500 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                    }`}
                  >
                    <Menu className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Admin Menu</span>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  </button>

                  {adminDropdownOpen === 'menu' && (
                    <div className="absolute right-0 top-full mt-2 w-[min(18rem,calc(100vw-2rem))] max-h-[70vh] overflow-y-auto bg-slate-950 border border-slate-800 rounded-xl shadow-2xl p-2 z-50 space-y-1 text-xs">
                    <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                      Workspace Views
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPrimaryViewMode('operator_portal');
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-indigo-200 hover:bg-slate-900 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Building2 className="w-3.5 h-3.5 text-indigo-400" />
                        <span>SaaS Admin &amp; Easy Operator Hub</span>
                      </span>
                      {primaryViewMode === 'operator_portal' && <Check className="w-3.5 h-3.5 text-indigo-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrimaryViewMode('app_guide');
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-emerald-200 hover:bg-slate-900 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Simple App Guide</span>
                      </span>
                      {primaryViewMode === 'app_guide' && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrimaryViewMode('all_channels_desk');
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-cyan-200 hover:bg-slate-900 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <LayoutGrid className="w-3.5 h-3.5 text-cyan-400" />
                        <span>All Channels Test Desk</span>
                      </span>
                      {primaryViewMode === 'all_channels_desk' && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrimaryViewMode('multiview');
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-slate-900 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Layers className="w-3.5 h-3.5 text-emerald-400" />
                        <span>MultiView Wall (6-Tiles)</span>
                      </span>
                      {primaryViewMode === 'multiview' && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrimaryViewMode('obs_switcher');
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-slate-900 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Sliders className="w-3.5 h-3.5 text-purple-400" />
                        <span>Production Switcher (PVW/PGM)</span>
                      </span>
                      {primaryViewMode === 'obs_switcher' && <Check className="w-3.5 h-3.5 text-purple-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrimaryViewMode('youtube_stream');
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-red-200 hover:bg-slate-900 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Youtube className="w-3.5 h-3.5 text-red-400" />
                        <span>YouTube Live Hub</span>
                      </span>
                      {primaryViewMode === 'youtube_stream' && <Check className="w-3.5 h-3.5 text-red-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrimaryViewMode('ad_engine');
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-amber-200 hover:bg-slate-900 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                        <span>Ads, Logo Bug &amp; Playout Log</span>
                      </span>
                      {primaryViewMode === 'ad_engine' && <Check className="w-3.5 h-3.5 text-amber-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrimaryViewMode('free_tv');
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-cyan-200 hover:bg-slate-900 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Radio className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Free TV &amp; Sports Directory</span>
                      </span>
                      {primaryViewMode === 'free_tv' && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                    </button>

                    <div className="pt-1 mt-1 border-t border-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                      Cable Network &amp; Controls
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        openControlRoomToTab('operator-network');
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-cyan-300 hover:bg-slate-900 flex items-center gap-2 font-semibold cursor-pointer"
                    >
                      <Building2 className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Cable Network Customisation</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsControlRoomOpen(true);
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-slate-900 flex items-center gap-2 cursor-pointer"
                    >
                      <Sliders className="w-3.5 h-3.5 text-slate-400" />
                      <span>Engineer Control Room</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsPublicLinkModalOpen(true);
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-emerald-300 hover:bg-slate-900 flex items-center gap-2 cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5 text-emerald-400" />
                      <span>TV Viewer &amp; App Links</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsManualImporterOpen(true);
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-slate-900 flex items-center gap-2 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Import .M3U8 / M3U Channel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsChannelGuideOpen(true);
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-slate-900 flex items-center gap-2 cursor-pointer"
                    >
                      <Tv className="w-3.5 h-3.5 text-blue-400" />
                      <span>Channel Guide &amp; 3s Previews</span>
                    </button>

                    <div className="pt-1 mt-1 border-t border-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                      Monitors &amp; Tools
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlayerPip((v) => !v);
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-slate-900 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <PictureInPicture2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Picture-in-Picture (PiP)</span>
                      </span>
                      {isPlayerPip && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsQuadMonitorOpen((v) => !v);
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-slate-900 flex items-center justify-between cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <LayoutGrid className="w-3.5 h-3.5 text-cyan-400" />
                        <span>4-CH Floating Monitor</span>
                      </span>
                      {isQuadMonitorOpen && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsUploadModalOpen(true);
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-slate-900 flex items-center gap-2 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-amber-400" />
                      <span>Upload / Drive Media</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsFlashNewsModalOpen(true);
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-amber-300 hover:bg-slate-900 flex items-center gap-2 cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5 text-amber-400" />
                      <span>Flash News Ticker</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleNavClick('epg');
                        setAdminDropdownOpen(null);
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-slate-900 flex items-center gap-2 cursor-pointer"
                    >
                      <Calendar className="w-3.5 h-3.5 text-blue-400" />
                      <span>Jump to EPG Schedule</span>
                    </button>
                  </div>
                )}
                </div>
              </div>
            )}
          </div>

          {!isPublicTvMode && primaryViewMode === 'single' && recentChannelList.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5 text-xs">
              <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1 whitespace-nowrap shrink-0">
                <History className="w-3 h-3 text-slate-400" />
                <span>Recent</span>
              </span>
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {recentChannelList.map((ch) => {
                  const isActiveRecent = ch.channelId === activeChannelId;
                  return (
                    <button
                      key={`studio-recent-${ch.channelId}`}
                      type="button"
                      onClick={() => handleSelectChannel(ch.channelId)}
                      className={`px-2.5 py-1 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        isActiveRecent
                          ? 'bg-blue-600/20 border-blue-500/50 text-white'
                          : 'bg-slate-900/80 hover:bg-slate-800 border-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      <span className="font-mono text-[11px] text-amber-400 tabular-nums">
                        {ch.channelNumber}
                      </span>
                      <span className="truncate max-w-[130px]">{ch.channelName}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* VIEWPORT CANVAS (PERSISTENT PLAYOUT: TVPlayer stays mounted and active so broadcast & PiP never stop!) */}
          <div className="relative">
            {/* MODE 1 & MODE 5 HEADER PLAYER: SINGLE BROADCAST PLAYER + CONTEXTUAL SIDEBAR */}
            <div
              className={
                primaryViewMode === 'single' || primaryViewMode === 'ad_engine'
                  ? 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start animate-fadeIn'
                  : isPlayerPip
                  ? 'block'
                  : 'hidden'
              }
            >
              {/* Player Column (8 cols standard or 12 cols in Theater Mode; keeps PiP portal active across all tabs) */}
              <div
                className={
                  primaryViewMode === 'single' || primaryViewMode === 'ad_engine'
                    ? `${isTheaterMode ? 'lg:col-span-12' : 'lg:col-span-8'} space-y-0 rounded-lg overflow-hidden border border-slate-800 bg-slate-950 shadow-2xl`
                    : ''
                }
              >
                <TVPlayer
                  hideSlotPlaceholder={primaryViewMode !== 'single' && primaryViewMode !== 'ad_engine'}
                  suspended={primaryViewMode !== 'single' && primaryViewMode !== 'ad_engine' && !isPlayerPip}
                  onDockToMainPlayer={() => setPrimaryViewMode('single')}
                />
              </div>

              {/* Adaptive Contextual Sidebar Column */}
              <div
                className={
                  primaryViewMode === 'single' || primaryViewMode === 'ad_engine'
                    ? isTheaterMode
                      ? 'lg:col-span-12'
                      : 'lg:col-span-4'
                    : 'hidden'
                }
              >
                <InteractiveSidebar />
              </div>
            </div>

            {/* MODE 5: AD ENGINE, MANUAL ON-SCREEN GRAPHICS, TV CHANNEL LOGO & CHANNEL LOG */}
            {primaryViewMode === 'ad_engine' && (
              <div className="mt-6 animate-fadeIn">
                <TvAdAndLogStudio />
              </div>
            )}

            {/* MODE 2: MULTIVIEW PRODUCTION WALL (6-INPUT LIVE MONITORING) */}
            {primaryViewMode === 'multiview' && (
              <div className="animate-fadeIn">
                <MultiViewMonitorPanel />
              </div>
            )}

            {/* MODE 3: OBS SCENE SWITCHER & STUDIO (DUAL PVW/PGM + T-BAR) */}
            {primaryViewMode === 'obs_switcher' && (
              <div className="animate-fadeIn">
                <ObsSceneSwitcherPanel />
              </div>
            )}

            {/* MODE 4: YOUTUBE LIVE STREAM & OBS ENGINE */}
            {primaryViewMode === 'youtube_stream' && (
              <div className="animate-fadeIn">
                <DestinationControlPanel />
              </div>
            )}

            {/* MODE 6: FREE DIGITAL TV & SPORTS CHANNELS DIRECTORY */}
            {primaryViewMode === 'free_tv' && (
              <div className="animate-fadeIn">
                <FreeChannelsDirectory
                  onWatchOnMainTv={() => setPrimaryViewMode('single')}
                />
              </div>
            )}

            {/* MODE 7: SINGLE-SCREEN ALL CHANNELS MONITOR & TEST DESK */}
            {primaryViewMode === 'all_channels_desk' && (
              <div className="animate-fadeIn">
                <AllChannelsTestWall
                  onOpenOnMainTv={() => setPrimaryViewMode('single')}
                />
              </div>
            )}

            {/* MODE 8: SAAS SUPER-ADMIN & EASY CABLE OPERATOR HUB */}
            {primaryViewMode === 'operator_portal' && (
              <div className="animate-fadeIn">
                <SaasOperatorPortal
                  onOpenView={(mode) => setPrimaryViewMode(mode)}
                  onOpenControlTab={(tab) => openControlRoomToTab(tab)}
                  onOpenPublicLinks={() => setIsPublicLinkModalOpen(true)}
                />
              </div>
            )}

            {/* MODE 9: SIMPLE INTERACTIVE APP USER GUIDE */}
            {primaryViewMode === 'app_guide' && (
              <div className="animate-fadeIn">
                <AppUserGuidePanel
                  onOpenView={(mode) => setPrimaryViewMode(mode)}
                  onOpenControlTab={(tab) => openControlRoomToTab(tab)}
                  onOpenLiveStudio={() => setIsLiveStudioOpen(true)}
                  onOpenUploadModal={() => setIsUploadModalOpen(true)}
                  onOpenManualImporter={() => setIsManualImporterOpen(true)}
                  onOpenPublicLinks={() => setIsPublicLinkModalOpen(true)}
                />
              </div>
            )}
          </div>
        </section>

        {/* =================================================================== */}
        {/* SECTION 2: ELECTRONIC PROGRAM GUIDE (EPG)                           */}
        {/* =================================================================== */}
        <div id="epg" className="pt-4">
          <EPGGuide isPublicTvMode={isPublicTvMode} />
        </div>

        {/* =================================================================== */}
        {/* SECTION 3: VOD ON-DEMAND CATALOG                                    */}
        {/* =================================================================== */}
        <div id="vod" className="pt-4">
          <VODCatalog isPublicTvMode={isPublicTvMode} />
        </div>

        {/* =================================================================== */}
        {/* SECTION 4: PLAYOUT TELEMETRY & ARCHITECTURAL SPECS                  */}
        {/* =================================================================== */}
        {!isPublicTvMode && (
        <section
          id="analytics"
          className="pt-4 pb-8 border-t border-slate-800/80 space-y-4 text-slate-300"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Activity className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-bold text-white tracking-tight">
                  Playout Infrastructure &amp; Low-Latency Specifications
                </h3>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Technical pipeline specifications for SRT/RTMP ingest, SCTE-35 automation, and edge distribution
              </p>
            </div>

            <button
              type="button"
              onClick={() => setIsControlRoomOpen(true)}
              className="flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 font-semibold"
            >
              <span>Launch Control Room Console</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="bg-slate-950/70 p-4 rounded-lg border border-slate-800 space-y-2">
              <div className="flex items-center gap-2 font-bold text-white">
                <Radio className="w-4 h-4 text-amber-400" />
                <span>Hot-Switching Architecture</span>
              </div>
              <p className="text-slate-400 leading-relaxed">
                Client-side state machine monitors systemic broadcast time and SRT handshake packets. Frame-accurate cuts maintain video decoder continuity with 0 frame drops.
              </p>
            </div>

            <div className="bg-slate-950/70 p-4 rounded-lg border border-slate-800 space-y-2">
              <div className="flex items-center gap-2 font-bold text-white">
                <Sparkles className="w-4 h-4 text-blue-400" />
                <span>SCTE-35 Dynamic Ad Insertion</span>
              </div>
              <p className="text-slate-400 leading-relaxed">
                Dispatches timed cue markers during linear stream playback. Triggers automated advertiser overlays and synchronized reporting without interrupting background audio.
              </p>
            </div>

            <div className="bg-slate-950/70 p-4 rounded-lg border border-slate-800 space-y-2">
              <div className="flex items-center gap-2 font-bold text-white">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Failover &amp; Watchdog Telemetry</span>
              </div>
              <p className="text-slate-400 leading-relaxed">
                Active heartbeat prober watches buffer underrun events. Timeout triggers exponential-backoff failover line within 3.2 seconds with full audit trail logging.
              </p>
            </div>
          </div>
        </section>
        )}

        {/* BookKaaro Marketplace & IKSA Mart Ecosystem Section */}
        <BookKaaroEcosystemSection />
      </main>

      {!isPublicTvMode && (
        <>
          {/* Broadcast Engineer Control Room Modal */}
          <BroadcastControlRoom />

          {/* Manual Video Upload & Ingest Modal */}
          <MediaUploadModal />

          {/* In-Browser Live Studio Playout Console (No External Hardware Needed) */}
          <LiveStudioModal />

          {/* Advanced Screen Share Picker (Tabs, Monitor 4K, Window, PiP, Audio Loopback) */}
          <ScreenSharePickerModal />

          {/* Manual .M3U8 / .M3U Channel Importer Modal */}
          <ManualChannelImporterModal onChannelTuned={() => setPrimaryViewMode('single')} />
        </>
      )}

      {/* ===================================================================== */}
      {/* NETWORK CHANNEL GUIDE MODAL WITH 3-SECOND LIVE-MOTION PREVIEWS        */}
      {/* ===================================================================== */}
      {isChannelGuideOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-3xl w-full p-6 space-y-5 shadow-2xl animate-fadeIn my-auto text-slate-200">
            {/* Modal Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
                  <Tv className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-white truncate">Network Channel Guide &amp; Live Previews</h3>
                  <p className="text-xs text-slate-400 truncate">
                    Selected: <span className="text-cyan-300 font-semibold">CH {activeChannel.channelNumber} · {activeChannel.channelName}</span>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleShareChannel(activeChannel.channelId, activeChannel.channelName)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors border ${
                    sharedChannelId === activeChannel.channelId
                      ? 'bg-emerald-600 border-emerald-500 text-white'
                      : 'bg-cyan-600 hover:bg-cyan-500 border-cyan-500 text-white'
                  }`}
                  title={`Generate & copy direct share link for ${activeChannel.channelName}`}
                >
                  {sharedChannelId === activeChannel.channelId ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Link Copied</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsChannelGuideOpen(false);
                    setPreviewingChannelId(null);
                  }}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
                  aria-label="Close Channel Guide"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {sharedChannelUrl && (
              <div className="p-3 rounded-xl bg-cyan-950/50 border border-cyan-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold text-cyan-300 mb-0.5">
                    Direct Broadcast Share Link Generated:
                  </div>
                  <div className="font-mono text-[11px] text-white truncate bg-black/40 px-2.5 py-1.5 rounded border border-slate-800">
                    {sharedChannelUrl}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(sharedChannelUrl).catch(() => {});
                      setSharedChannelId(activeChannel.channelId);
                      setTimeout(() => setSharedChannelId(null), 2000);
                    }}
                    className="min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white font-semibold flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Copy URL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSharedChannelUrl(null)}
                    className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
                    aria-label="Dismiss share URL"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Channels Directory with 3-Second Motion Previews */}
            <div className="space-y-4 text-xs">
              <div className="bg-slate-950/80 p-4 rounded-xl border border-slate-800 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h4 className="font-bold text-sm text-white flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span>24/7 Linear &amp; Free Digital Channels ({filteredGuideChannels.length}/{channels.length})</span>
                  </h4>
                  <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                    <div className="relative w-full sm:w-56">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={channelGuideSearch}
                        onChange={(e) => {
                          setChannelGuideSearch(e.target.value);
                          setChannelGuidePage(0);
                        }}
                        placeholder="Search CH #, name, sport..."
                        className="w-full min-h-[38px] pl-8 pr-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Mobile-Friendly One-Tap Sort Chips */}
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  <span className="text-[11px] font-mono text-cyan-300 flex items-center gap-1 whitespace-nowrap shrink-0 pr-1">
                    <ArrowUpDown className="w-3.5 h-3.5" />
                    <span>Sort:</span>
                  </span>
                  {(
                    [
                      { id: 'default', label: 'Default' },
                      { id: 'ch_asc', label: 'CH ↑' },
                      { id: 'ch_desc', label: 'CH ↓' },
                      { id: 'az', label: 'A–Z' },
                      { id: 'za', label: 'Z–A' },
                      { id: 'category', label: 'Category' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setChannelGuideSort(opt.id);
                        setChannelGuidePage(0);
                      }}
                      className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors ${
                        channelGuideSort === opt.id
                          ? 'bg-cyan-500 text-slate-950'
                          : 'bg-slate-900 text-slate-300 border border-slate-800 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                  {guideTotalPages > 1 && (
                    <div className="ml-auto flex items-center gap-1 shrink-0 text-[11px] font-mono">
                      <button
                        type="button"
                        disabled={safeGuidePage === 0}
                        onClick={() => setChannelGuidePage((p) => Math.max(0, p - 1))}
                        className="min-h-[34px] px-2 rounded bg-slate-900 border border-slate-700 disabled:opacity-40 text-white"
                      >
                        Prev
                      </button>
                      <span className="px-1.5 text-slate-400">
                        {safeGuidePage + 1}/{guideTotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeGuidePage >= guideTotalPages - 1}
                        onClick={() => setChannelGuidePage((p) => Math.min(guideTotalPages - 1, p + 1))}
                        className="min-h-[34px] px-2 rounded bg-slate-900 border border-slate-700 disabled:opacity-40 text-white"
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>

                {/* Category Filter Tabs */}
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {guideCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setChannelGuideCategory(cat);
                        setChannelGuidePage(0);
                      }}
                      className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        channelGuideCategory === cat
                          ? 'bg-red-600 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1 max-h-[55vh] overflow-y-auto pr-1">
                  {pagedGuideChannels.map((ch) => {
                    const isTunedIn = activeChannelId === ch.channelId;
                    const isPreviewing = previewingChannelId === ch.channelId;
                    const health = getChannelPlayoutHealth(ch.channelId);
                    const liveShow =
                      ch.programs?.find((p) => Date.now() >= p.startTime && Date.now() < p.endTime) ||
                      ch.programs?.[0];
                    const rawPreviewUrl =
                      liveShow?.serverStreamUrl ||
                      liveShow?.streamUrl ||
                      CHANNEL_PREVIEW_VIDEOS[ch.channelId] ||
                      '/master_broadcast_feed.mp4';
                    const previewUrl = rawPreviewUrl.startsWith('/')
                      ? rawPreviewUrl
                      : resolvePlayableHlsUrl(rawPreviewUrl);

                    return (
                      <div
                        key={ch.channelId}
                        className={`p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                          isTunedIn
                            ? 'bg-red-950/30 border-red-500/80 shadow-md ring-1 ring-red-500/40'
                            : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div>
                          {/* Channel Header */}
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <ResilientChannelLogo
                                logoUrl={ch.logoUrl}
                                alt={ch.channelName}
                                shortCode={ch.callSign}
                                className="w-12 h-9 rounded object-contain border border-slate-700 shrink-0 bg-black/80"
                                fallbackSize="sm"
                              />
                              <span className="font-mono text-red-400 font-black text-xs px-2 py-0.5 rounded bg-red-950 border border-red-800 shrink-0">
                                CH {ch.channelNumber}
                              </span>
                              <span className="font-bold text-white text-xs truncate">
                                {ch.channelName}
                              </span>
                            </div>
                            <ChannelStatusBadge
                              status={health.status}
                              rawHealth={health.rawHealth}
                              reason={health.reason}
                              compact
                            />
                          </div>

                          <p className="text-[11px] text-slate-300 line-clamp-1 mb-2">
                            <span className="text-slate-400 font-mono mr-1">{ch.resolution} ·</span>
                            <span className="font-semibold text-white">{liveShow?.title || ch.channelName}</span>
                          </p>

                          {/* 3-Second Live-Motion Video Preview Box */}
                          {isPreviewing ? (
                            <div className="relative aspect-video rounded-lg overflow-hidden border border-red-500/80 shadow-lg bg-black animate-fadeIn">
                              <HlsGuidePreviewVideo
                                key={`guide-vid-${ch.channelId}-${previewUrl}`}
                                src={previewUrl}
                                className="w-full h-full object-cover"
                              />

                              {/* Top-Left Cropped Channel Logo + Live Tally */}
                              <div className="absolute top-2 left-2 flex items-center gap-1.5">
                                <ResilientChannelLogo
                                  logoUrl={ch.logoUrl}
                                  alt={ch.channelName}
                                  shortCode={ch.callSign}
                                  className="h-9 w-auto rounded object-contain border border-white/20 bg-black/80 shadow"
                                  fallbackSize="sm"
                                  lazy={false}
                                />
                                <div className="bg-black/80 backdrop-blur-md px-2 py-0.5 rounded border border-red-500/80 font-mono text-[10px] font-bold text-white flex items-center gap-1.5 shadow">
                                  <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-ping" />
                                  <span>LIVE CHANNEL FEED</span>
                                </div>
                              </div>

                              <div className="absolute bottom-2 right-2 bg-black/80 backdrop-blur-md px-2 py-0.5 rounded border border-slate-700 font-mono text-[10px] font-bold text-cyan-400 shadow flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                <span>{previewTimeLeft}s LOOP</span>
                              </div>
                            </div>
                          ) : (
                            <div className="relative aspect-video rounded-lg overflow-hidden border border-slate-800 bg-slate-950 flex items-center justify-center group">
                              <ResilientChannelLogo
                                logoUrl={ch.logoUrl}
                                alt={ch.channelName}
                                shortCode={ch.callSign}
                                className="w-full h-full object-contain p-2 opacity-90 group-hover:opacity-100 transition-opacity"
                                fallbackSize="lg"
                              />
                              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent flex items-end justify-center p-2 pointer-events-none">
                                <span className="text-[10px] text-slate-200 font-mono bg-black/70 px-2 py-0.5 rounded border border-white/15">
                                  Click Preview to Watch Loop
                                </span>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Card Actions: Preview Button + Share + Assign Video + Tune In Button */}
                        <div className="flex items-center gap-1.5 pt-2 border-t border-slate-800/80">
                          <button
                            type="button"
                            onClick={() => {
                              if (isPreviewing) {
                                setPreviewingChannelId(null);
                              } else {
                                setPreviewingChannelId(ch.channelId);
                              }
                            }}
                            className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-colors ${
                              isPreviewing
                                ? 'bg-amber-600 hover:bg-amber-500 text-white shadow'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white'
                            }`}
                            title="Preview 3-second live-motion thumbnail"
                          >
                            {isPreviewing ? (
                              <>
                                <Square className="w-3 h-3 fill-current" />
                                <span>Stop</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3 h-3 fill-current text-emerald-400" />
                                <span>Preview</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleShareChannel(ch.channelId, ch.channelName)}
                            className={`py-1.5 px-2.5 rounded-lg text-xs font-bold border transition-colors flex items-center gap-1 ${
                              sharedChannelId === ch.channelId
                                ? 'bg-emerald-600 border-emerald-500 text-white'
                                : 'bg-slate-800 hover:bg-slate-700 text-cyan-300 border-cyan-500/30'
                            }`}
                            title={`Copy shareable ?channel=${ch.channelId} link`}
                          >
                            {sharedChannelId === ch.channelId ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Share2 className="w-3 h-3" />
                                <span>Share</span>
                              </>
                            )}
                          </button>

                          {!isPublicTvMode && (
                            <button
                              type="button"
                              onClick={() => {
                                setIsChannelGuideOpen(false);
                                setIsUploadModalOpen(true);
                              }}
                              className="py-1.5 px-2.5 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 transition-colors flex items-center gap-1"
                              title="Assign a video to this channel"
                            >
                              <Radio className="w-3 h-3" />
                              <span>Assign</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              handleSelectChannel(ch.channelId);
                              setIsChannelGuideOpen(false);
                              setPreviewingChannelId(null);
                            }}
                            className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all ${
                              isTunedIn
                                ? 'bg-red-600 text-white shadow-sm'
                                : 'bg-blue-600 hover:bg-blue-500 text-white'
                            }`}
                          >
                            {isTunedIn ? 'Tuned In' : 'Tune In'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {!isPublicTvMode && (
                <>
                  {/* Guide Item 2: Live Studio Broadcast */}
                  <div className="bg-slate-950/80 p-4 rounded-xl border border-slate-800 space-y-2">
                    <h4 className="font-bold text-sm text-white flex items-center gap-2">
                      <Radio className="w-4 h-4 text-red-500" />
                      <span>How to Broadcast Live on Your Channel ("Go Live")</span>
                    </h4>
                    <p className="text-slate-400 leading-relaxed">
                      Click the red <strong>"Go Live"</strong> button in the top navigation bar. You can choose your <strong>Webcam</strong>, <strong>Screen Share</strong>, or <strong>Virtual News Desk</strong>. Clicking <em>"🔴 GO LIVE ON NETWORK"</em> immediately switches the main program feed to your live transmission.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setIsChannelGuideOpen(false);
                        setIsLiveStudioOpen(true);
                      }}
                      className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white font-bold rounded-lg text-xs flex items-center gap-2 mt-1 transition-colors"
                    >
                      <Radio className="w-3.5 h-3.5" />
                      <span>Open In-Browser Live Studio Now</span>
                    </button>
                  </div>

                  {/* Guide Item 3: Streaming to YouTube Live */}
                  <div className="bg-slate-950/80 p-4 rounded-xl border border-slate-800 space-y-2">
                    <h4 className="font-bold text-sm text-white flex items-center gap-2">
                      <Youtube className="w-4 h-4 text-red-500 fill-red-500" />
                      <span>How to Select What Stream to Send to YouTube</span>
                    </h4>
                    <p className="text-slate-400 leading-relaxed">
                      Click <strong>&ldquo;YouTube Hub&rdquo;</strong> in the top ribbon. Under the <strong>&ldquo;Select Broadcast Feed to Transmit to YouTube&rdquo;</strong> card, choose between BIZ KAARO (CH 101), ENT KAARO (CH 102), SPORTS KAARO (CH 103), MOVIES KAARO (CH 104), or Master PGM. Verify quality using the <strong>Stream Preview Monitor</strong> before clicking <em>&ldquo;Start YouTube Live&rdquo;</em>.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setIsChannelGuideOpen(false);
                        setPrimaryViewMode('youtube_stream');
                      }}
                      className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white font-bold rounded-lg text-xs flex items-center gap-2 mt-1 transition-colors shadow-md"
                    >
                      <Youtube className="w-3.5 h-3.5 fill-white text-white" />
                      <span>Open YouTube &amp; OBS Settings Now</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div className="pt-3 border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setIsChannelGuideOpen(false);
                  setPreviewingChannelId(null);
                }}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Flash News & Lower-Third Ticker Editor Modal */}
      {!isPublicTvMode && <FlashNewsModal />}

      {/* Public Web TV & IPTV Links Modal */}
      <PublicTVLinkModal
        isOpen={isPublicLinkModalOpen}
        onClose={() => setIsPublicLinkModalOpen(false)}
      />

      {/* Technical Stream Audit & YouTube IFrame Isolation Debug Overlay (Operators Only) */}
      {!isPublicTvMode && <StreamAuditDebugOverlay />}

      {/* Always-On-Top 4-Channel Floating Live Monitor */}
      {!isPublicTvMode && (
        <FloatingQuadMonitor
          isOpen={isQuadMonitorOpen}
          onClose={() => setIsQuadMonitorOpen(false)}
          onSelectMainChannel={handleSelectChannel}
        />
      )}

      {/* Footer */}
      <footer className="bg-slate-950 border-t border-slate-800/80 py-6 px-6 text-xs text-slate-500">
        <div className="max-w-[1600px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src={networkBranding.networkLogoUrl || '/assets/branding/bookkaaro-network-logo.png'}
              alt={networkBranding.networkName}
              className="h-7 w-auto object-contain rounded"
            />
            <span className="font-bold text-slate-200 uppercase tracking-wide">
              {networkBranding.networkName}
            </span>
            <span aria-hidden="true">·</span>
            <span>{networkBranding.tagline || 'Learn • Entertain • Enjoy'}</span>
          </div>

          <nav className="flex flex-wrap items-center justify-center gap-5 text-slate-400" aria-label="Legal & Network Information">
            <button
              type="button"
              onClick={() => navigateToLegalPage('about')}
              className="hover:text-white transition-colors"
            >
              About
            </button>
            <button
              type="button"
              onClick={() => navigateToLegalPage('privacy')}
              className="hover:text-white transition-colors"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => navigateToLegalPage('terms')}
              className="hover:text-white transition-colors"
            >
              Terms of Service
            </button>
            <button
              type="button"
              onClick={() => navigateToLegalPage('dmca')}
              className="hover:text-white transition-colors"
            >
              DMCA &amp; Copyright
            </button>
          </nav>

          <div className="text-slate-500 font-mono">
            © 2026 {networkBranding.networkName}
          </div>
        </div>
      </footer>
      <OfflineIndicator />
    </div>
  );
};

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('ErrorBoundary caught an unhandled error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#070b14] text-white flex flex-col items-center justify-center p-6 text-center select-none">
          <div className="max-w-md w-full bg-slate-900/90 border border-slate-800 p-8 rounded-3xl shadow-2xl space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-red-950 border border-red-800 flex items-center justify-center text-red-400">
              <Tv className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-bold text-white">Book Kaaro TV Network Playout Restoring</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              A temporary interface exception was caught. The linear broadcast pipeline and scheduled playout continue uninterrupted.
            </p>
            {this.state.error?.message && (
              <div className="p-3 bg-black/60 border border-slate-800 rounded-xl font-mono text-[11px] text-red-300 text-left overflow-x-auto">
                {this.state.error.message}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
              className="w-full py-2.5 px-4 bg-cyan-600 hover:bg-cyan-500 text-black font-bold text-xs uppercase tracking-wider rounded-xl transition-colors shadow-lg shadow-cyan-600/30"
            >
              Reload Playout Console
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <BroadcastProvider>
        <MainAppContent />
      </BroadcastProvider>
    </ErrorBoundary>
  );
}
