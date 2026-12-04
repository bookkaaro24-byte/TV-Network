import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Building2,
  CheckCircle2,
  HelpCircle,
  KeyRound,
  Search,
  Smartphone,
  Sparkles,
  Tv,
  Wifi,
  X,
} from 'lucide-react';
import type { StudioViewMode } from './BroadcastHeader';

export type GuideCategoryTab = 'overview' | 'saas_admin' | 'cable_operator' | 'live_ads' | 'viewer';

interface AppUserGuidePanelProps {
  onOpenView: (mode: StudioViewMode) => void;
  onOpenControlTab: (tab: string) => void;
  onOpenLiveStudio: () => void;
  onOpenUploadModal: () => void;
  onOpenManualImporter: () => void;
  onOpenPublicLinks: () => void;
}

interface GuideRecipe {
  id: string;
  tab: Exclude<GuideCategoryTab, 'overview'>;
  title: string;
  summary: string;
  steps: string[];
  actionLabel?: string;
  onAction?: () => void;
}

export const AppUserGuidePanel: React.FC<AppUserGuidePanelProps> = ({
  onOpenView,
  onOpenControlTab,
  onOpenLiveStudio,
  onOpenUploadModal,
  onOpenManualImporter,
  onOpenPublicLinks,
}) => {
  const [activeTab, setActiveTab] = useState<GuideCategoryTab>('overview');
  const [searchQuery, setSearchQuery] = useState('');

  const recipes: GuideRecipe[] = useMemo(
    () => [
      // SAAS ADMIN
      {
        id: 'saas-onboard',
        tab: 'saas_admin',
        title: '1. Onboard a New Cable Operator in 30 Seconds',
        summary: 'Create separate branded TV portals for local cable operators on your SaaS network.',
        steps: [
          'Open "Operator Hub" from the top menu and click "SaaS Super-Admin".',
          'Fill in the Operator Business Name (e.g., City Fiber Cable), City, and choose a Reseller Plan (₹999 Starter 25 CH, ₹2,499 Growth 60 CH, or ₹4,999 Enterprise 100 CH).',
          'Click "+ Add Operator". Their tenant account and TV portal link are created immediately.',
        ],
        actionLabel: 'Open Operator Hub',
        onAction: () => onOpenView('operator_portal'),
      },
      {
        id: 'saas-switch',
        tab: 'saas_admin',
        title: '2. Switch Into Any Cable Operator Account to Help Them',
        summary: 'Manage any operator’s TV name, channels, or customer packs without logging out.',
        steps: [
          'In "SaaS Super-Admin", locate the operator row in the Active Cable Operators table.',
          'Click "Switch & Manage" to load their TV Network Name, app short name, and accent theme into the live workspace.',
          'Change status anytime between Active, Trial, or Suspended from the table dropdown.',
        ],
        actionLabel: 'Manage Operators',
        onAction: () => onOpenView('operator_portal'),
      },
      {
        id: 'saas-cluster',
        tab: 'saas_admin',
        title: '3. Scale Up to 100 Channels Across Multiple Servers',
        summary: 'Split 100 HD channels across 4 transcoding servers (20–30 channels each) with auto-failover.',
        steps: [
          'Open Control Room → "100-CH Transcode Cluster".',
          'Click "Auto-Balance 100 Channels" to distribute feeds evenly across GPU/MediaMTX nodes.',
          'If one server goes offline, click "Offline" to test instant migration to the backup node—or export ready-to-run Docker Compose files for each worker box.',
        ],
        actionLabel: 'Open Transcode Cluster',
        onAction: () => onOpenControlTab('transcode-cluster'),
      },
      {
        id: 'saas-drm',
        tab: 'saas_admin',
        title: '4. Connect Commercial Broadcaster IRD / SRT Feeds & DRM',
        summary: 'Configure authorized satellite IRD multicast or SRT links and regional blackout rules for paid channels.',
        steps: [
          'Open Control Room → "Broadcaster IRD & DRM".',
          'Select a paid channel (like Sports HD), enter the authorized SRT/IRD endpoint, and pick DRM (CAS Token, Widevine/FairPlay, or DVB SimulCrypt).',
          'Use "Rotate CENC Key" or toggle "Regional Blackout" whenever rights holders require geographic restrictions.',
        ],
        actionLabel: 'Open Broadcaster DRM',
        onAction: () => onOpenControlTab('broadcaster-drm'),
      },

      // CABLE OPERATOR
      {
        id: 'op-brand',
        tab: 'cable_operator',
        title: '1. Set Your Cable Company Name, Logo & Phone App Name',
        summary: 'White-label the web TV portal and installable mobile PWA with your own brand.',
        steps: [
          'Open "Operator Hub" → "Cable Operator Easy Console".',
          'Under Step 1, enter your Cable Business Name, TV Display Name, Short App Name (up to 12 letters for phone home screens), and pick your color theme.',
          'Click "Save TV Brand Live". Every customer browser and installed PWA updates automatically.',
        ],
        actionLabel: 'Edit My TV Brand',
        onAction: () => onOpenView('operator_portal'),
      },
      {
        id: 'op-channels',
        tab: 'cable_operator',
        title: '2. Assign Any Free Digital Channel to Your 10 Own Channels (CH 101–110) + Branding & Ads',
        summary: 'Relay any Free Digital TV, Indian/International, M3U8, or uploaded VOD stream onto CH 101–110 with your own channel name, logo, watermark & sponsor ads.',
        steps: [
          'Open "Operator Hub" → scroll to "10 Own Channels Studio · CH 101–110" (or open "Free Digital TV" and click "→ CH 101" / "Assign Slot").',
          'Pick any target slot (CH 101–110), search across all Free Digital TV channels, and optionally enter your own Channel Name, Corner Logo URL, and Watermark text.',
          'Keep "Overlay my Operator Corner Logo Bug" and "Enable my Sponsor Ads" checked so your own branding and sponsor breaks appear seamlessly over the stream.',
        ],
        actionLabel: 'Open 10 Own Channels Studio',
        onAction: () => onOpenView('operator_portal'),
      },
      {
        id: 'op-cas',
        tab: 'cable_operator',
        title: '3. Manage Affordable Packs (₹0–₹149) & Customer Smartcards',
        summary: 'Control prepaid expiry dates, max screens per home, and anti-piracy ?token= stream locks.',
        steps: [
          'In "Operator Hub" Step 2, switch between "Open Free Viewing" and "Smartcard PIN Lock: ON".',
          'Use the Quick Add Customer form (Name, Phone, Pack, 4-digit PIN) to issue a Subscriber Code (SUB-...) and Smartcard ID in one click.',
          'Open Control Room → "Subscribers & CAS" to edit bouquet prices, extend expiry by +30 days, or kick extra devices.',
        ],
        actionLabel: 'Open Subscribers & CAS',
        onAction: () => onOpenControlTab('cas-bouquets'),
      },
      {
        id: 'op-share',
        tab: 'cable_operator',
        title: '4. Share TV App With Phones, Smart TVs & Set-Top Boxes',
        summary: 'Send one link for mobile/web viewers or copy the M3U playlist for Android TV & IPTV boxes.',
        steps: [
          'Open "Operator Hub" Step 4 (or click "TV Viewer & App Link" in the top right).',
          'Copy the "Customer Web & Mobile TV App" link to send on WhatsApp/SMS—customers can install it like an app.',
          'Copy "/api/iptv/playlist.m3u" and paste it into VLC, TiviMate, Kodi, or Android Set-Top Boxes.',
        ],
        actionLabel: 'Open Share & M3U Links',
        onAction: onOpenPublicLinks,
      },

      // LIVE, ADS & LOW INTERNET
      {
        id: 'ads-overlays',
        tab: 'live_ads',
        title: '1. Show Local Sponsor Ads & Keep Logo Small and Clean',
        summary: 'Run L-bar squeeze ads, lower-third sponsor banners, and set-top box SCTE-35 ad breaks.',
        steps: [
          'Open "Operator Hub" Step 3 to fire an instant 15-second Sponsor Break across Web, Mobile, and STB streams.',
          'Or open "Ads & Logo" from the top workspace bar to schedule recurring ads, upload banner images/videos, and adjust your corner logo size & opacity.',
          'Use Control Room → "SSAI / SCTE-35 Stitcher" to test raw HLS ad stitching markers for cable QAM encoders.',
        ],
        actionLabel: 'Open Ads & Logo Studio',
        onAction: () => onOpenView('ad_engine'),
      },
      {
        id: 'ads-ticker',
        tab: 'live_ads',
        title: '2. Post Instant Breaking News or Cable Messages on Bottom Ticker',
        summary: 'Display scrolling announcements, match updates, or local business promotions across all screens.',
        steps: [
          'In "Operator Hub" Step 3, type any message into "Send Breaking News or Cable Announcement" and click "Post to Ticker".',
          'For full ticker speed, font size, and schedule controls, open Studio → "Flash News Ticker".',
        ],
        actionLabel: 'Open Operator Hub',
        onAction: () => onOpenView('operator_portal'),
      },
      {
        id: 'live-broadcast',
        tab: 'live_ads',
        title: '3. Broadcast Live From Webcam, Screen Share, YouTube or OBS',
        summary: 'Go live for local events, news bulletins, or church/school broadcasts with zero extra software.',
        steps: [
          'Click the red "Go Live" button at the top right to stream directly from your Webcam or Screen Share.',
          'Use "Switcher" (PVW/PGM) to preview scenes before cutting them live on air.',
          'To relay a channel out to YouTube Live or connect OBS Studio via SRT/RTMP, open "YouTube Live Hub" or Control Room → "OBS Quick-Start".',
        ],
        actionLabel: 'Open Live Camera Studio',
        onAction: onOpenLiveStudio,
      },
      {
        id: 'low-internet',
        tab: 'live_ads',
        title: '4. Smooth Playback on Very Slow Internet (2G/3G/Weak Wi-Fi)',
        summary: 'Built-in bitrate capping, fast startup buffering, and automatic failover prevent channel freezes.',
        steps: [
          'Players automatically detect slow connections and lock HLS quality to 360p/480p so video never buffers endlessly.',
          'If an external broadcaster URL stalls or drops, the built-in watchdog seamlessly switches to local fallback/slate segments without stopping.',
          'Viewers can also manually pick 360p Data Saver inside the player settings gear icon.',
        ],
        actionLabel: 'Watch Live TV Player',
        onAction: () => onOpenView('single'),
      },

      // VIEWER / SUBSCRIBER
      {
        id: 'viewer-install',
        tab: 'viewer',
        title: '1. Install as a TV App on Android, iPhone or Smart TV Browser',
        summary: 'Customers do not need the Play Store—install directly from Chrome or Safari in 2 taps.',
        steps: [
          'Open the shared Public TV Viewer link on your phone or computer.',
          'Click "Install TV App" in the top bar (on iPhone Safari: tap Share → Add to Home Screen).',
          'Your cable operator’s branded icon and name appear right on the home screen.',
        ],
        actionLabel: 'Open Public TV Links',
        onAction: onOpenPublicLinks,
      },
      {
        id: 'viewer-remote',
        tab: 'viewer',
        title: '2. Quick TV Remote & Keyboard Controls',
        summary: 'Flip channels effortlessly on desktop, laptop, or TV remotes.',
        steps: [
          'Use CH- / CH+ buttons or Up/Down arrows to surf through channels.',
          'Type any channel number (e.g., 101, 102, 103) to jump straight to that channel.',
          'Press L to jump back to your previous channel, F for Fullscreen, or switch to "All Channels" Mosaic Wall to monitor multiple feeds.',
        ],
        actionLabel: 'Open Broadcast TV',
        onAction: () => onOpenView('single'),
      },
      {
        id: 'viewer-unlock',
        tab: 'viewer',
        title: '3. Sign In With Subscriber Code or Smartcard PIN',
        summary: 'Unlock paid Cricket, Sports & 100+ HD packs on approved home devices.',
        steps: [
          'On the Public TV screen, click "Subscriber Pass" in the top bar (or click "Unlock" on any locked channel).',
          'Enter your Subscriber Code (e.g., DEMO-HD-1001), Smartcard ID, or Phone + 4-digit PIN (demo PIN: 1234).',
          'Your device receives an automatic encrypted token that refreshes seamlessly while you watch.',
        ],
        actionLabel: 'Manage Demo Logins',
        onAction: () => onOpenControlTab('cas-bouquets'),
      },
    ],
    [
      onOpenView,
      onOpenControlTab,
      onOpenLiveStudio,
      onOpenPublicLinks,
    ]
  );

  const filteredRecipes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recipes.filter((r) => {
      const matchesTab = activeTab === 'overview' || r.tab === activeTab;
      if (!matchesTab) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q) ||
        r.steps.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [recipes, activeTab, searchQuery]);

  const tabItems: Array<{ id: GuideCategoryTab; label: string }> = [
    { id: 'overview', label: 'Start Here (All)' },
    { id: 'saas_admin', label: 'SaaS Super-Admin' },
    { id: 'cable_operator', label: 'Cable Operator Daily Guide' },
    { id: 'live_ads', label: 'Ads, Live & Slow Internet' },
    { id: 'viewer', label: 'TV Viewer & Smartcard' },
  ];

  return (
    <section
      aria-label="Simple App User Guide"
      className="bg-[#090d16] border border-slate-800 rounded-xl overflow-hidden text-slate-100"
    >
      {/* Header */}
      <div className="px-4 sm:px-6 py-4 bg-slate-950 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-emerald-400 shrink-0" />
            <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
              Simple Guide: How to Use This Cable &amp; Digital TV Platform
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Plain-language instructions for SaaS Owners, Cable Operators, and Home TV Viewers — with 1-click buttons to jump right in.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search guide (e.g. ads, m3u8, PIN)..."
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <button
            type="button"
            onClick={() => onOpenView('operator_portal')}
            className="px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold whitespace-nowrap cursor-pointer shrink-0"
          >
            Open Operator Hub →
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="px-4 sm:px-6 py-2.5 bg-slate-950/60 border-b border-slate-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {tabItems.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === tab.id
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="p-4 sm:p-6 space-y-6">
        {/* 3-Role Overview Map (Shown on Overview Tab when not filtering heavily) */}
        {activeTab === 'overview' && !searchQuery.trim() && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-indigo-300 font-bold text-sm">
                  <Building2 className="w-4 h-4" />
                  <span>Role 1: SaaS Super-Admin (You)</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  You own the platform. Create separate white-label accounts for local cable operators, assign reseller plans (₹999–₹4,999/mo), and manage the 100-channel server cluster.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('saas_admin');
                  }}
                  className="text-xs font-bold text-indigo-300 hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <span>Read SaaS Admin Steps</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-cyan-300 font-bold text-sm">
                  <Tv className="w-4 h-4" />
                  <span>Role 2: Cable Operator (Your Users)</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Local cable or fiber operators set their TV name &amp; logo, pick 10–100 channels, enroll customers on ₹0–₹149 packs, play local ads, and share their TV App &amp; Set-Top Box M3U link.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('cable_operator');
                  }}
                  className="text-xs font-bold text-cyan-300 hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <span>Read Cable Operator Steps</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
                  <Smartphone className="w-4 h-4" />
                  <span>Role 3: Home TV Subscribers</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Households open the clean TV Viewer link (zero admin buttons), install it as a phone/TV app, sign in with their Smartcard/PIN, and watch smoothly even on slow mobile data.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('viewer');
                  }}
                  className="text-xs font-bold text-emerald-300 hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <span>Read Viewer Guide</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Quick Action Shortcut Strip */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>Common Tasks (1-Click Jump):</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenView('operator_portal')}
                  className="px-3 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-cyan-200 font-semibold cursor-pointer"
                >
                  Brand &amp; Quick Add Customer
                </button>
                <button
                  type="button"
                  onClick={onOpenUploadModal}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold cursor-pointer"
                >
                  Upload MP4 Video
                </button>
                <button
                  type="button"
                  onClick={onOpenManualImporter}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold cursor-pointer"
                >
                  Add .M3U8 Channel
                </button>
                <button
                  type="button"
                  onClick={() => onOpenView('ad_engine')}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-300 font-semibold cursor-pointer"
                >
                  Edit Ads &amp; Logo
                </button>
                <button
                  type="button"
                  onClick={() => onOpenView('youtube_stream')}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-red-300 font-semibold cursor-pointer"
                >
                  YouTube Live / OBS
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Recipe Cards Grid */}
        {filteredRecipes.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400 bg-slate-950 border border-slate-800 rounded-xl">
            No guide steps match "{searchQuery}". Try searching for "ads", "smartcard", "m3u8", or "slow".
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredRecipes.map((rec) => (
              <article
                key={rec.id}
                className="bg-slate-950 border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-white leading-snug">{rec.title}</h3>
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-400 shrink-0">
                      {rec.tab.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">{rec.summary}</p>
                  <ol className="space-y-2 pt-1">
                    {rec.steps.map((step, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-slate-200 leading-relaxed">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>

                {rec.actionLabel && rec.onAction && (
                  <div className="pt-3 border-t border-slate-800 flex justify-end">
                    <button
                      type="button"
                      onClick={rec.onAction}
                      className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-cyan-300 hover:text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{rec.actionLabel}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

interface ViewerQuickHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
  networkName: string;
  onOpenSubscriberLogin: () => void;
}

export const ViewerQuickHelpModal: React.FC<ViewerQuickHelpModalProps> = ({
  isOpen,
  onClose,
  networkName,
  onOpenSubscriberLogin,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[130] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-xl bg-[#090d16] border border-slate-700 rounded-xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-3.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-bold text-white">{networkName} · Viewer Quick Guide</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
            aria-label="Close help modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="bg-slate-950 border border-slate-800 rounded-lg p-3.5 space-y-1.5">
            <div className="font-bold text-white flex items-center gap-2">
              <Tv className="w-3.5 h-3.5 text-cyan-400" />
              <span>Switching Channels &amp; Mosaic View</span>
            </div>
            <p className="text-slate-300 leading-relaxed">
              Use <strong>All Channels</strong> to watch multiple feeds on one screen, or <strong>Single TV Screen</strong> for full viewing. Press <strong>CH- / CH+</strong>, type channel numbers (like 101), or press <strong>L</strong> to return to the previous channel.
            </p>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-lg p-3.5 space-y-2">
            <div className="font-bold text-white flex items-center gap-2">
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              <span>Unlocking Paid Cricket &amp; HD Channels</span>
            </div>
            <p className="text-slate-300 leading-relaxed">
              Tap <strong>Subscriber Pass</strong> in the top bar and enter your Subscriber Code, Smartcard ID, or Phone + 4-digit PIN provided by your cable operator.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSubscriberLogin();
              }}
              className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold cursor-pointer"
            >
              Open Subscriber Sign-In →
            </button>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-lg p-3.5 space-y-1.5">
            <div className="font-bold text-white flex items-center gap-2">
              <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
              <span>Install as a Mobile or Desktop TV App</span>
            </div>
            <p className="text-slate-300 leading-relaxed">
              Click <strong>Install App</strong> at the top of the screen (or on iPhone Safari tap <strong>Share → Add to Home Screen</strong>) to launch directly like a native TV app.
            </p>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-lg p-3.5 space-y-1.5">
            <div className="font-bold text-white flex items-center gap-2">
              <Wifi className="w-3.5 h-3.5 text-indigo-400" />
              <span>Slow Internet / Data Saver Mode</span>
            </div>
            <p className="text-slate-300 leading-relaxed">
              If your Wi-Fi or mobile signal is weak, the player automatically drops to smooth 360p/480p and switches cleanly to backup streams so playback stays continuous.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
