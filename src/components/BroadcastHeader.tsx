/**
 * BroadcastHeader - Organized Menu-Tab Top Navigation Bar
 *
 * Groups all channels, viewing sections, studio switchers, media ingest sources,
 * and streaming/control tools into clean, single-row Menu Tabs with dropdowns
 * so nothing overflows off-screen on desktop or mobile viewports.
 */

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useBroadcast } from '../context/BroadcastContext';
import {
  Activity,
  BookOpen,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  Disc,
  ExternalLink,
  Film,
  Globe,
  HardDrive,
  Info,
  Layers,
  LayoutGrid,
  LogIn,
  LogOut,
  Menu,
  Monitor,
  Plus,
  Radio,
  Search,
  Share2,
  Sliders,
  Sparkles,
  Tv,
  Upload,
  X,
  Youtube,
  Zap,
} from 'lucide-react';
import { GlobalSearchBar } from './GlobalSearchBar';
import { ChannelStatusBadge } from './ChannelStatusBadge';

export type StudioViewMode =
  | 'single'
  | 'operator_portal'
  | 'app_guide'
  | 'all_channels_desk'
  | 'multiview'
  | 'obs_switcher'
  | 'youtube_stream'
  | 'ad_engine'
  | 'free_tv';

type OpenMenuKey = 'channels' | 'watch' | 'studio' | 'media' | 'streaming' | 'search' | null;

interface BroadcastHeaderProps {
  onNavClick: (sectionId: string) => void;
  activeSection: string;
  isPublicTvMode?: boolean;
  onOpenPublicLinks?: () => void;
  primaryViewMode?: StudioViewMode;
  onSelectPrimaryViewMode?: (mode: StudioViewMode) => void;
  onOpenChannelGuide?: () => void;
  isQuadMonitorOpen?: boolean;
  onToggleQuadMonitor?: () => void;
}

export const BroadcastHeader: React.FC<BroadcastHeaderProps> = ({
  onNavClick,
  activeSection,
  isPublicTvMode = false,
  onOpenPublicLinks,
  primaryViewMode = 'single',
  onSelectPrimaryViewMode,
  onOpenChannelGuide,
  isQuadMonitorOpen = false,
  onToggleQuadMonitor,
}) => {
  const {
    viewingMode,
    setViewingMode,
    setIsControlRoomOpen,
    openControlRoomToTab,
    setIsUploadModalOpen,
    openUploadModal,
    setIsLiveStudioOpen,
    isLiveStudioBroadcasting,
    setIsFlashNewsModalOpen,
    isScreenSharing,
    stopScreenShare,
    setIsScreenShareModalOpen,
    channels,
    activeChannelId,
    setActiveChannelId,
    activeChannel,
    networkBranding,
    playout,
    currentUser,
    isAuthLoading,
    signIn,
    signOutUser,
    getChannelPlayoutHealth,
    setIsManualImporterOpen,
  } = useBroadcast();

  const [openMenu, setOpenMenu] = useState<OpenMenuKey>(null);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState<boolean>(false);
  const [channelSearch, setChannelSearch] = useState<string>('');
  const [channelListLimit, setChannelListLimit] = useState<number>(60);
  const headerRef = useRef<HTMLDivElement>(null);

  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (ch) =>
        ch.channelName.toLowerCase().includes(q) ||
        String(ch.channelNumber).includes(q) ||
        (ch.category || '').toLowerCase().includes(q) ||
        (ch.callSign || '').toLowerCase().includes(q)
    );
  }, [channels, channelSearch]);

  useEffect(() => {
    setChannelListLimit(60);
  }, [channelSearch, openMenu, isMobileDrawerOpen]);

  const visibleHeaderChannels = useMemo(
    () => filteredChannels.slice(0, channelListLimit),
    [filteredChannels, channelListLimit]
  );

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpenMenu('search');
        setIsMobileDrawerOpen(false);
      } else if (e.key === 'Escape') {
        setOpenMenu(null);
        setIsMobileDrawerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const toggleMenu = (key: OpenMenuKey) => {
    setOpenMenu((prev) => (prev === key ? null : key));
  };

  const closeAll = () => {
    setOpenMenu(null);
    setIsMobileDrawerOpen(false);
  };

  const selectStudioView = (mode: StudioViewMode) => {
    setViewingMode('linear');
    onSelectPrimaryViewMode?.(mode);
    onNavClick('player');
    closeAll();
  };

  const tabButtonClass = (isOpen: boolean, isHighlighted = false) =>
    `px-2 xl:px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
      isOpen
        ? 'bg-slate-800 text-white'
        : isHighlighted
        ? 'text-white bg-slate-900/90 hover:bg-slate-800'
        : 'text-slate-300 hover:text-white hover:bg-slate-900/80'
    }`;

  return (
    <header
      ref={headerRef}
      className="sticky top-0 z-40 bg-[#090d16]/95 backdrop-blur-md border-b border-slate-800/80 px-3 sm:px-5 py-2.5"
    >
      <div className="max-w-[1600px] mx-auto flex items-center justify-between gap-2 xl:gap-4">
        {/* Zone 1: Brand Wordmark + Active Channel Indicator */}
        <div className="flex items-center gap-3 shrink-0">
          <a
            href="#player"
            onClick={(e) => {
              e.preventDefault();
              setViewingMode('linear');
              onSelectPrimaryViewMode?.('single');
              onNavClick('player');
              closeAll();
            }}
            className="flex items-center gap-2.5 text-white hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0"
            title={networkBranding.networkName}
          >
            <img
              src={networkBranding.networkLogoUrl || '/assets/branding/bookkaaro-network-logo.png'}
              alt={networkBranding.networkName}
              className="h-6 sm:h-7 w-auto max-w-[92px] object-contain rounded"
            />
            <span className="hidden xl:inline text-xs font-extrabold tracking-wide uppercase">
              {networkBranding.networkName}
            </span>
          </a>

          <span className="hidden sm:inline text-slate-600 select-none" aria-hidden="true">/</span>

          {(() => {
            const activeHealth = getChannelPlayoutHealth(activeChannel.channelId);
            return (
              <button
                type="button"
                onClick={() => toggleMenu('channels')}
                className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-mono text-slate-200 whitespace-nowrap shrink-0 transition-colors"
                title={`Switch active broadcast channel (${activeHealth.status}${activeHealth.reason ? `: ${activeHealth.reason}` : ''})`}
              >
                <span className="text-red-400 font-bold tabular-nums">CH {activeChannel.channelNumber}</span>
                <span className="hidden xl:inline text-slate-400 truncate max-w-[100px]">{activeChannel.callSign}</span>
                <ChannelStatusBadge
                  status={activeHealth.status}
                  rawHealth={activeHealth.rawHealth}
                  reason={activeHealth.reason}
                  compact
                />
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>
            );
          })()}
        </div>

        {/* Zone 2: Organized Menu Tabs (Desktop) */}
        <nav
          aria-label="Primary Studio Menus"
          className="hidden lg:flex items-center gap-1 relative"
        >
          {/* MENU 1: CHANNELS */}
          <div className="relative">
            <button
              type="button"
              onClick={() => toggleMenu('channels')}
              className={tabButtonClass(openMenu === 'channels')}
            >
              <Tv className="w-3.5 h-3.5 text-red-400" />
              <span>Channels</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {openMenu === 'channels' && (
              <div className="absolute left-0 mt-2 w-[min(20rem,calc(100vw-1.5rem))] max-h-[75vh] overflow-y-auto bg-slate-950 border border-slate-800 rounded-xl shadow-2xl p-2 z-50 space-y-1.5">
                <div className="px-2 pt-1 flex items-center justify-between text-[11px] font-semibold text-slate-400">
                  <span>Network Channels ({filteredChannels.length})</span>
                  {channelSearch && (
                    <button
                      type="button"
                      onClick={() => setChannelSearch('')}
                      className="text-[10px] text-cyan-400 hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="px-1">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={channelSearch}
                      onChange={(e) => setChannelSearch(e.target.value)}
                      placeholder="Filter CH #, name, sport..."
                      className="w-full pl-8 pr-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </div>
                <div className="max-h-[340px] overflow-y-auto space-y-1 pr-0.5">
                  {visibleHeaderChannels.map((ch) => {
                    const isActive = activeChannelId === ch.channelId;
                    const health = getChannelPlayoutHealth(ch.channelId);
                    return (
                      <button
                        key={ch.channelId}
                        type="button"
                        onClick={() => {
                          setActiveChannelId(ch.channelId);
                          setViewingMode('linear');
                          onSelectPrimaryViewMode?.('single');
                          onNavClick('player');
                          closeAll();
                        }}
                        className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                          isActive
                            ? 'bg-red-600/20 text-white border border-red-500/40 font-semibold'
                            : 'hover:bg-slate-900 text-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {ch.logoUrl && (
                            <img
                              src={ch.logoUrl}
                              alt={ch.channelName}
                              loading="lazy"
                              className="w-12 h-9 rounded object-contain border border-slate-700/80 shrink-0 bg-black/80"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-red-400 font-bold tabular-nums shrink-0">CH {ch.channelNumber}</span>
                              <span className="truncate font-semibold text-white">{ch.channelName}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono mt-0.5 truncate">
                              {ch.category || ch.callSign} · {ch.resolution}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <ChannelStatusBadge
                            status={health.status}
                            rawHealth={health.rawHealth}
                            reason={health.reason}
                            compact
                          />
                          {isActive && <Check className="w-3.5 h-3.5 text-red-400 shrink-0" />}
                        </div>
                      </button>
                    );
                  })}
                  {filteredChannels.length > visibleHeaderChannels.length && (
                    <button
                      type="button"
                      onClick={() => setChannelListLimit((n) => n + 60)}
                      className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] font-semibold text-cyan-300"
                    >
                      Show more ({filteredChannels.length - visibleHeaderChannels.length} remaining)
                    </button>
                  )}
                  {filteredChannels.length === 0 && (
                    <div className="px-3 py-4 text-center text-[11px] text-slate-500">
                      No matching channels found.
                    </div>
                  )}
                </div>

                <div className="pt-1 mt-1 border-t border-slate-800 space-y-1">
                  {!isPublicTvMode && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsManualImporterOpen(true);
                        closeAll();
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-xs text-cyan-300 hover:bg-slate-900 flex items-center gap-2 transition-colors font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Add Manual Channel (.M3U8 / .M3U)</span>
                    </button>
                  )}
                  {!isPublicTvMode && (
                    <button
                      type="button"
                      onClick={() => selectStudioView('all_channels_desk')}
                      className="w-full px-3 py-2 rounded-lg text-left text-xs text-cyan-200 hover:bg-slate-900 flex items-center gap-2 transition-colors font-semibold"
                    >
                      <LayoutGrid className="w-3.5 h-3.5 text-cyan-400" />
                      <span>All Channels Test Desk (All Panels)</span>
                    </button>
                  )}
                  {onOpenChannelGuide && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenChannelGuide();
                        closeAll();
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-xs text-slate-200 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                    >
                      <Info className="w-3.5 h-3.5 text-blue-400" />
                      <span>Channel Guide &amp; 3s Previews</span>
                    </button>
                  )}
                  <a
                    href="/?view=public_tv&app=1"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => closeAll()}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-emerald-300 hover:bg-slate-900 flex items-center justify-between transition-colors"
                  >
                    <span className="flex items-center gap-2">
                      <Globe className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Open Standalone TV Viewer App</span>
                    </span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            )}
          </div>

          {/* MENU 2: WATCH & GUIDE */}
          <div className="relative">
            <button
              type="button"
              onClick={() => toggleMenu('watch')}
              className={tabButtonClass(
                openMenu === 'watch',
                viewingMode === 'vod' || activeSection === 'epg'
              )}
            >
              <Calendar className="w-3.5 h-3.5 text-blue-400" />
              <span>Watch &amp; Guide</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {openMenu === 'watch' && (
              <div className="absolute left-0 mt-2 w-[min(15.5rem,calc(100vw-1.5rem))] max-h-[75vh] overflow-y-auto bg-slate-950 border border-slate-800 rounded-xl shadow-2xl p-2 z-50 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setViewingMode('linear');
                    onSelectPrimaryViewMode?.('single');
                    onNavClick('player');
                    closeAll();
                  }}
                  className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                    viewingMode === 'linear' && activeSection === 'player'
                      ? 'bg-slate-800 text-white font-semibold'
                      : 'text-slate-300 hover:bg-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Tv className="w-3.5 h-3.5 text-red-400" />
                    <span>Linear Live TV</span>
                  </span>
                  {viewingMode === 'linear' && <Check className="w-3.5 h-3.5 text-red-400" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onNavClick('epg');
                    closeAll();
                  }}
                  className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                    activeSection === 'epg' ? 'bg-slate-800 text-white font-semibold' : 'text-slate-300 hover:bg-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Calendar className="w-3.5 h-3.5 text-blue-400" />
                    <span>Program Schedule (EPG)</span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setViewingMode('vod');
                    onSelectPrimaryViewMode?.('single');
                    onNavClick('vod');
                    closeAll();
                  }}
                  className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                    viewingMode === 'vod' ? 'bg-slate-800 text-white font-semibold' : 'text-slate-300 hover:bg-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Film className="w-3.5 h-3.5 text-amber-400" />
                    <span>VOD On-Demand Catalog</span>
                  </span>
                  {viewingMode === 'vod' && <Check className="w-3.5 h-3.5 text-amber-400" />}
                </button>

                <button
                  type="button"
                  onClick={() => selectStudioView('free_tv')}
                  className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                    primaryViewMode === 'free_tv' ? 'bg-cyan-600/20 text-white font-semibold' : 'text-cyan-300 hover:bg-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Radio className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Free Digital TV &amp; Sports</span>
                  </span>
                  {primaryViewMode === 'free_tv' && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                </button>

                {!isPublicTvMode && (
                  <button
                    type="button"
                    onClick={() => {
                      onNavClick('analytics');
                      closeAll();
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-slate-300 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                  >
                    <Activity className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Playout Infrastructure</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* MENU 3: STUDIO VIEWS */}
          {!isPublicTvMode && (
            <div className="relative">
              <button
                type="button"
                onClick={() => toggleMenu('studio')}
                className={tabButtonClass(openMenu === 'studio', primaryViewMode !== 'single')}
              >
                <Layers className="w-3.5 h-3.5 text-emerald-400" />
                <span>Studio</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {openMenu === 'studio' && (
                <div className="absolute left-0 mt-2 w-[min(17.5rem,calc(100vw-1.5rem))] max-h-[75vh] overflow-y-auto bg-slate-950 border border-slate-800 rounded-xl shadow-2xl p-2 z-50 space-y-1">
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                    Workspace Mode
                  </div>
                  <button
                    type="button"
                    onClick={() => selectStudioView('operator_portal')}
                    className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                      primaryViewMode === 'operator_portal' ? 'bg-cyan-600/20 text-white font-semibold' : 'text-cyan-300 hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Building2 className="w-3.5 h-3.5 text-cyan-400" />
                      <span>SaaS Admin &amp; Easy Operator</span>
                    </span>
                    {primaryViewMode === 'operator_portal' && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => selectStudioView('app_guide')}
                    className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                      primaryViewMode === 'app_guide' ? 'bg-emerald-600/20 text-white font-semibold' : 'text-emerald-300 hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Simple App User Guide</span>
                    </span>
                    {primaryViewMode === 'app_guide' && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => selectStudioView('single')}
                    className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                      primaryViewMode === 'single' ? 'bg-blue-600/20 text-white font-semibold' : 'text-slate-300 hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Tv className="w-3.5 h-3.5 text-blue-400" />
                      <span>Single Broadcast TV</span>
                    </span>
                    {primaryViewMode === 'single' && <Check className="w-3.5 h-3.5 text-blue-400" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => selectStudioView('all_channels_desk')}
                    className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                      primaryViewMode === 'all_channels_desk' ? 'bg-cyan-600/20 text-white font-semibold' : 'text-cyan-200 hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <LayoutGrid className="w-3.5 h-3.5 text-cyan-400" />
                      <span>All Channels Test Desk</span>
                    </span>
                    {primaryViewMode === 'all_channels_desk' && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => selectStudioView('multiview')}
                    className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                      primaryViewMode === 'multiview' ? 'bg-emerald-600/20 text-white font-semibold' : 'text-slate-300 hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Layers className="w-3.5 h-3.5 text-emerald-400" />
                      <span>MultiView Wall (6-Tiles)</span>
                    </span>
                    {primaryViewMode === 'multiview' && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => selectStudioView('obs_switcher')}
                    className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                      primaryViewMode === 'obs_switcher' ? 'bg-purple-600/20 text-white font-semibold' : 'text-slate-300 hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Sliders className="w-3.5 h-3.5 text-purple-400" />
                      <span>Production Switcher (PVW/PGM)</span>
                    </span>
                    {primaryViewMode === 'obs_switcher' && <Check className="w-3.5 h-3.5 text-purple-400" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => selectStudioView('ad_engine')}
                    className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                      primaryViewMode === 'ad_engine' ? 'bg-amber-600/20 text-white font-semibold' : 'text-slate-300 hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      <span>Ad Engine, TV Logo &amp; Log</span>
                    </span>
                    {primaryViewMode === 'ad_engine' && <Check className="w-3.5 h-3.5 text-amber-400" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => selectStudioView('free_tv')}
                    className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                      primaryViewMode === 'free_tv' ? 'bg-cyan-600/20 text-white font-semibold' : 'text-cyan-300 hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Radio className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Free TV &amp; Sports Directory</span>
                    </span>
                    {primaryViewMode === 'free_tv' && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                  </button>

                  {onToggleQuadMonitor && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleQuadMonitor();
                        closeAll();
                      }}
                      className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors ${
                        isQuadMonitorOpen ? 'bg-cyan-600/20 text-white font-semibold' : 'text-slate-300 hover:bg-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <LayoutGrid className="w-3.5 h-3.5 text-cyan-400" />
                        <span>4-CH Floating Monitor</span>
                      </span>
                      {isQuadMonitorOpen && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                    </button>
                  )}

                  <div className="pt-1 mt-1 border-t border-slate-800 space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setIsFlashNewsModalOpen(true);
                        closeAll();
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-xs text-amber-300 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                    >
                      <Zap className="w-3.5 h-3.5 text-amber-400" />
                      <span>Flash News Ticker</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        playout.triggerHotSwitch(!playout.hotSwitch.isActive);
                        closeAll();
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-xs text-slate-200 hover:bg-slate-900 flex items-center justify-between transition-colors"
                    >
                      <span className="flex items-center gap-2">
                        <Radio className="w-3.5 h-3.5 text-red-400" />
                        <span>{playout.hotSwitch.isActive ? 'Exit Hot-Switch Stadium Feed' : 'Hot-Switch Stadium Feed'}</span>
                      </span>
                      {playout.hotSwitch.isActive && <Check className="w-3.5 h-3.5 text-amber-400" />}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* MENU 4: SOURCES & MEDIA */}
          {!isPublicTvMode && (
            <div className="relative">
              <button
                type="button"
                onClick={() => toggleMenu('media')}
                className={tabButtonClass(openMenu === 'media', isScreenSharing)}
              >
                <HardDrive className="w-3.5 h-3.5 text-amber-400" />
                <span>Media</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {openMenu === 'media' && (
                <div className="absolute left-0 mt-2 w-[min(16.5rem,calc(100vw-1.5rem))] max-h-[75vh] overflow-y-auto bg-slate-950 border border-slate-800 rounded-xl shadow-2xl p-2 z-50 space-y-1">
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                    Video &amp; Capture Inputs
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      openUploadModal ? openUploadModal('file') : setIsUploadModalOpen(true);
                      closeAll();
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-slate-200 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5 text-blue-400" />
                    <span>Upload Local Video</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      openUploadModal ? openUploadModal('drive') : setIsUploadModalOpen(true);
                      closeAll();
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-amber-200 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                  >
                    <HardDrive className="w-3.5 h-3.5 text-amber-400" />
                    <span>Google Drive Cloud</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      openControlRoomToTab('usb-storage');
                      closeAll();
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-cyan-200 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                  >
                    <Disc className="w-3.5 h-3.5 text-cyan-400" />
                    <span>USB / External Disk Play</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsManualImporterOpen(true);
                      closeAll();
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-cyan-300 hover:bg-slate-900 flex items-center gap-2 transition-colors font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Import .M3U8 / HLS Channel</span>
                  </button>

                  <div className="pt-1 mt-1 border-t border-slate-800 space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (isScreenSharing) {
                          stopScreenShare?.();
                        } else {
                          setIsScreenShareModalOpen?.(true);
                        }
                        closeAll();
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-xs text-emerald-300 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                    >
                      <Monitor className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{isScreenSharing ? 'Stop Screen Share' : 'Share Screen (Tabs / 4K)'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsLiveStudioOpen(true);
                        closeAll();
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-xs text-red-300 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                    >
                      <Radio className="w-3.5 h-3.5 text-red-400" />
                      <span>{isLiveStudioBroadcasting ? 'My Live Camera Studio (On Air)' : 'Camera / Webcam Studio'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* MENU 5: STREAMING & LINKS */}
          {!isPublicTvMode && (
            <div className="relative">
              <button
                type="button"
                onClick={() => toggleMenu('streaming')}
                className={tabButtonClass(openMenu === 'streaming', primaryViewMode === 'youtube_stream')}
              >
                <Youtube className="w-3.5 h-3.5 text-red-500" />
                <span>Streaming</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {openMenu === 'streaming' && (
                <div className="absolute right-0 xl:left-0 xl:right-auto mt-2 w-[min(17.5rem,calc(100vw-1.5rem))] max-h-[75vh] overflow-y-auto bg-slate-950 border border-slate-800 rounded-xl shadow-2xl p-2 z-50 space-y-1">
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                    Distribution &amp; Engineering
                  </div>

                  <button
                    type="button"
                    onClick={() => selectStudioView('youtube_stream')}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-red-200 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                  >
                    <Youtube className="w-3.5 h-3.5 text-red-500" />
                    <span>YouTube Live &amp; Streaming Hub</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      openControlRoomToTab('simulcast');
                      closeAll();
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-slate-200 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                  >
                    <Sliders className="w-3.5 h-3.5 text-red-400" />
                    <span>YouTube &amp; Ingest Settings</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      openControlRoomToTab('operator-network');
                      closeAll();
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-cyan-300 hover:bg-slate-900 flex items-center gap-2 transition-colors font-semibold"
                  >
                    <Globe className="w-3.5 h-3.5 text-cyan-400" />
                    <span>White-Label Cable &amp; 10 Channels</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onOpenPublicLinks?.();
                      closeAll();
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-emerald-300 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Standalone Domain &amp; TV App Links</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      openControlRoomToTab('iptv-export');
                      closeAll();
                    }}
                    className="w-full px-3 py-2 rounded-lg text-left text-xs text-purple-200 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                  >
                    <Globe className="w-3.5 h-3.5 text-purple-400" />
                    <span>IPTV M3U &amp; Embed Hub</span>
                  </button>

                  <div className="pt-1 mt-1 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setIsControlRoomOpen(true);
                        closeAll();
                      }}
                      className="w-full px-3 py-2 rounded-lg text-left text-xs text-slate-200 hover:bg-slate-900 flex items-center gap-2 transition-colors"
                    >
                      <Sliders className="w-3.5 h-3.5 text-slate-400" />
                      <span>Engineer Control Room</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </nav>

        {/* Zone 3: Search Popover + Public TV Link + Go Live + Account + Mobile Menu */}
        <div className="flex items-center gap-2 shrink-0 relative">
          {/* Search Trigger Button + Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => toggleMenu('search')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
              title="Search programs, channels, and VOD (Cmd/Ctrl + K)"
            >
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden xl:inline">Search</span>
              <kbd className="hidden xl:inline text-[10px] font-mono text-slate-500">⌘K</kbd>
            </button>

            {openMenu === 'search' && (
              <div className="fixed sm:absolute left-4 right-4 sm:left-auto sm:right-0 top-14 sm:top-full sm:mt-2 sm:w-[440px] bg-slate-950 border border-slate-800 rounded-xl shadow-2xl p-2.5 z-50">
                <GlobalSearchBar
                  autoFocus
                  onNavigateToSection={(sec) => {
                    onNavClick(sec);
                    closeAll();
                  }}
                />
              </div>
            )}
          </div>

          {!isPublicTvMode && (
            <button
              type="button"
              onClick={() => selectStudioView('app_guide')}
              className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                primaryViewMode === 'app_guide'
                  ? 'bg-emerald-600 border-emerald-500 text-white'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-emerald-300'
              }`}
              title="Open Step-by-Step Simple App Guide for Admin, Cable Operators & Viewers"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Guide</span>
            </button>
          )}

          {onOpenPublicLinks && (
            <button
              type="button"
              onClick={() => {
                closeAll();
                onOpenPublicLinks();
              }}
              className="hidden sm:flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 text-xs font-semibold text-emerald-200 bg-emerald-950/70 hover:bg-emerald-900/70 border border-emerald-700/70 rounded-lg transition-colors whitespace-nowrap shrink-0"
              title="Share Standalone TV Viewer Link, Custom Domain, M3U Playlist, or Embed Code"
            >
              <Share2 className="w-3.5 h-3.5 text-emerald-400" />
              {isPublicTvMode ? (
                <span>Share Channel</span>
              ) : (
                <>
                  <span className="hidden 2xl:inline">TV Viewer &amp; App Link</span>
                  <span className="2xl:hidden">TV App Link</span>
                </>
              )}
            </button>
          )}

          {!isPublicTvMode && (
            <button
              type="button"
              onClick={() => {
                closeAll();
                setIsLiveStudioOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-500 rounded-lg transition-colors shadow-md shadow-red-600/30 whitespace-nowrap shrink-0"
              title="Launch In-App Web Playout Studio"
            >
              <Radio className="w-3.5 h-3.5" />
              <span>Go Live</span>
            </button>
          )}

          {/* Account */}
          <div className="border-l border-slate-800 pl-2 shrink-0">
            {currentUser ? (
              <div className="flex items-center gap-1.5">
                <div
                  className="w-7 h-7 rounded-full bg-blue-600 border border-blue-400 flex items-center justify-center text-white text-xs font-bold overflow-hidden"
                  title={currentUser.displayName || currentUser.email || 'Engineer'}
                >
                  {currentUser.photoURL ? (
                    <img
                      src={currentUser.photoURL}
                      alt="Avatar"
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    currentUser.displayName?.[0]?.toUpperCase() || 'E'
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => signOutUser()}
                  className="p-1.5 text-slate-400 hover:text-red-400 transition-colors"
                  title="Sign Out"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => signIn()}
                disabled={isAuthLoading}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:text-white bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                title="Sign In with Google for OAuth & Drive Ingest"
              >
                <LogIn className="w-3.5 h-3.5 text-blue-400" />
                <span className="hidden md:inline">Sign In</span>
              </button>
            )}
          </div>

          {/* Mobile Menu Drawer Toggle */}
          <button
            type="button"
            onClick={() => {
              setIsMobileDrawerOpen((prev) => !prev);
              setOpenMenu(null);
            }}
            className="lg:hidden p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 transition-colors"
            aria-label="Open Studio Menu"
          >
            {isMobileDrawerOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile / Compact Drawer (Zero Horizontal Overflow on Narrow Screens) */}
      {isMobileDrawerOpen && (
        <div className="lg:hidden mt-3 pt-3 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs max-h-[75vh] overflow-y-auto pb-2">
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold text-slate-400">Channels ({filteredChannels.length})</div>
              <input
                type="text"
                value={channelSearch}
                onChange={(e) => setChannelSearch(e.target.value)}
                placeholder="Search..."
                className="w-32 px-2 py-1 bg-slate-950 border border-slate-700 rounded text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5 max-h-56 overflow-y-auto pr-0.5">
              {visibleHeaderChannels.map((ch) => {
                const isActive = activeChannelId === ch.channelId;
                const health = getChannelPlayoutHealth(ch.channelId);
                return (
                  <button
                    key={ch.channelId}
                    type="button"
                    onClick={() => {
                      setActiveChannelId(ch.channelId);
                      setViewingMode('linear');
                      onSelectPrimaryViewMode?.('single');
                      onNavClick('player');
                      closeAll();
                    }}
                    className={`px-2.5 py-2 rounded-lg text-left font-mono flex items-center justify-between gap-1 ${
                      isActive
                        ? 'bg-red-600 text-white font-bold'
                        : 'bg-slate-950 text-slate-300 border border-slate-800'
                    }`}
                  >
                    <span className="truncate">CH {ch.channelNumber}</span>
                    <ChannelStatusBadge
                      status={health.status}
                      rawHealth={health.rawHealth}
                      reason={health.reason}
                      isOnRedSurface={isActive}
                      compact
                    />
                  </button>
                );
              })}
              {filteredChannels.length > visibleHeaderChannels.length && (
                <button
                  type="button"
                  onClick={() => setChannelListLimit((n) => n + 60)}
                  className="col-span-2 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] font-semibold text-cyan-300"
                >
                  Show more ({filteredChannels.length - visibleHeaderChannels.length} remaining)
                </button>
              )}
            </div>
            {onOpenPublicLinks && (
              <button
                type="button"
                onClick={() => {
                  closeAll();
                  onOpenPublicLinks();
                }}
                className="w-full mt-1 px-2.5 py-2 rounded-lg bg-emerald-950/60 border border-emerald-700/60 text-emerald-200 font-semibold text-left flex items-center gap-2"
              >
                <Share2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>Public 4-Channel TV Links</span>
              </button>
            )}
          </div>

          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-400">Watch &amp; Guide</div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setViewingMode('linear');
                  onNavClick('player');
                  closeAll();
                }}
                className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-left"
              >
                Linear Live
              </button>
              <button
                type="button"
                onClick={() => {
                  onNavClick('epg');
                  closeAll();
                }}
                className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-left"
              >
                EPG Schedule
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewingMode('vod');
                  onNavClick('vod');
                  closeAll();
                }}
                className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-left"
              >
                VOD Library
              </button>
              {onOpenChannelGuide && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenChannelGuide();
                    closeAll();
                  }}
                  className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-left"
                >
                  Channel Guide
                </button>
              )}
            </div>
          </div>

          {!isPublicTvMode && (
            <>
              <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-400">Studio Views</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" onClick={() => selectStudioView('operator_portal')} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-cyan-500/40 text-cyan-300 font-semibold text-left">Operator Hub</button>
                  <button type="button" onClick={() => selectStudioView('app_guide')} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-emerald-500/40 text-emerald-300 font-semibold text-left">Simple Guide</button>
                  <button type="button" onClick={() => selectStudioView('single')} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-left">Single TV</button>
                  <button type="button" onClick={() => selectStudioView('all_channels_desk')} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-cyan-500/40 text-cyan-300 font-semibold text-left">All Channels Desk</button>
                  <button type="button" onClick={() => selectStudioView('multiview')} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-left">MultiView</button>
                  <button type="button" onClick={() => selectStudioView('obs_switcher')} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-left">Switcher</button>
                  <button type="button" onClick={() => selectStudioView('ad_engine')} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-left">Ads &amp; Logo</button>
                  <button type="button" onClick={() => selectStudioView('youtube_stream')} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-red-300 text-left">YouTube Hub</button>
                  <button type="button" onClick={() => selectStudioView('free_tv')} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-cyan-300 text-left">Free TV &amp; Sports</button>
                  {onToggleQuadMonitor && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleQuadMonitor();
                        closeAll();
                      }}
                      className={`px-2.5 py-2 rounded-lg border text-left ${
                        isQuadMonitorOpen
                          ? 'bg-cyan-950/60 border-cyan-600 text-cyan-200 font-semibold'
                          : 'bg-slate-950 border-slate-800 text-slate-200'
                      }`}
                    >
                      4-CH Float
                    </button>
                  )}
                  <button type="button" onClick={() => { setIsFlashNewsModalOpen(true); closeAll(); }} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-amber-300 text-left">Flash Ticker</button>
                </div>
              </div>

              <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-400">Media &amp; Engineering</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" onClick={() => { openUploadModal('file'); closeAll(); }} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-left">Upload Video</button>
                  <button type="button" onClick={() => { openUploadModal('drive'); closeAll(); }} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-amber-200 text-left">Google Drive</button>
                  <button type="button" onClick={() => { openControlRoomToTab('usb-storage'); closeAll(); }} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-cyan-200 text-left">USB / Disk Play</button>
                  <button type="button" onClick={() => { setIsScreenShareModalOpen(true); closeAll(); }} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-emerald-300 text-left">Share Screen</button>
                  <button type="button" onClick={() => { openControlRoomToTab('iptv-export'); closeAll(); }} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-purple-200 text-left">IPTV / M3U</button>
                  <button type="button" onClick={() => { setIsManualImporterOpen(true); closeAll(); }} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-cyan-500/40 text-cyan-300 font-semibold text-left">+ Import .M3U8</button>
                  <button type="button" onClick={() => { setIsControlRoomOpen(true); closeAll(); }} className="px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-left">Control Room</button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </header>
  );
};
