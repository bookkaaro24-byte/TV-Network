import React, { useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Megaphone,
  Palette,
  Radio,
  Save,
  Tv,
  Upload,
  Video,
  Sparkles,
  ShieldCheck,
  Filter,
  Search,
  RotateCcw,
} from 'lucide-react';
import { useBroadcast } from '../context/BroadcastContext';
import { OWN_CHANNELS_CATALOG } from '../data/mockBroadcastData';
import { FREE_DIGITAL_CHANNELS, FREE_CHANNEL_CATEGORIES, getPlayableFreeChannelUrl } from '../data/freeChannelsCatalog';
import type { CableOperatorConfig, OperatorAccentTheme } from '../types/broadcast';

const ACCENT_THEMES: Array<{ id: OperatorAccentTheme; label: string; swatch: string }> = [
  { id: 'cyan', label: 'Broadcast Cyan', swatch: 'bg-cyan-500' },
  { id: 'emerald', label: 'Fiber Emerald', swatch: 'bg-emerald-500' },
  { id: 'amber', label: 'Gold Prime', swatch: 'bg-amber-500' },
  { id: 'rose', label: 'Studio Crimson', swatch: 'bg-rose-500' },
  { id: 'violet', label: 'Ultra Violet', swatch: 'bg-violet-500' },
  { id: 'indigo', label: 'Cobalt Indigo', swatch: 'bg-indigo-500' },
];

const OPERATOR_PRESETS: Array<{
  id: string;
  label: string;
  networkName: string;
  tagline: string;
  operatorConfig: Partial<CableOperatorConfig>;
}> = [
  {
    id: 'bookkaaro',
    label: 'Book Kaaro TV Network',
    networkName: 'Book Kaaro TV Network',
    tagline: 'Learn • Entertain • Enjoy',
    operatorConfig: {
      operatorName: 'Book Kaaro Cable & IPTV',
      appShortName: 'BookKaaroTV',
      accentTheme: 'cyan',
      resellerPackageTier: 'Enterprise MCN',
    },
  },
  {
    id: 'metrofiber',
    label: 'Metro Fiber TV',
    networkName: 'Metro Fiber Television',
    tagline: 'Hyper-Local Gigabit Cable & Streaming',
    operatorConfig: {
      operatorName: 'Metro Fiber Networks',
      appShortName: 'MetroTV',
      accentTheme: 'emerald',
      resellerPackageTier: 'Metro Fiber',
      viewerWatermarkText: 'METRO FIBER HD',
    },
  },
  {
    id: 'skyline',
    label: 'Skyline Cable HD',
    networkName: 'Skyline Digital Cable',
    tagline: 'Live TV Anywhere on Any Screen',
    operatorConfig: {
      operatorName: 'Skyline Broadband & Cable',
      appShortName: 'SkylineTV',
      accentTheme: 'indigo',
      resellerPackageTier: 'Enterprise MCN',
      viewerWatermarkText: 'SKYLINE CABLE',
    },
  },
  {
    id: 'campus',
    label: 'CampusStream Cable',
    networkName: 'CampusStream Live',
    tagline: 'Sports, Docs & Campus Broadcast Network',
    operatorConfig: {
      operatorName: 'CampusStream Media Group',
      appShortName: 'CampusTV',
      accentTheme: 'amber',
      resellerPackageTier: 'Starter Cable',
      viewerWatermarkText: 'CAMPUS LIVE',
    },
  },
];

const REGIONS = ['IN', 'PK', 'ID', 'US', 'GB', 'AU', 'ES', 'CN', 'KR', 'RU', 'INTL'];

export const CableOperatorManager: React.FC<{ onClose?: () => void }> = () => {
  const {
    channels,
    customChannels,
    channelAssignments,
    vodCatalog,
    networkBranding,
    updateNetworkBranding,
    operatorConfig,
    updateOperatorConfig,
    applyOperatorPreset,
    exportOperatorBundle,
    importOperatorBundle,
    saveAllNetworkBrandingToCloud,
    updateChannelDetails,
    assignStreamToFlagshipSlot,
    unassignChannelVideo,
    setActiveChannelId,
    setIsLiveStudioOpen,
    openUploadModal,
    setControlRoomInitialTab,
  } = useBroadcast();

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  const [slotNameDraft, setSlotNameDraft] = useState('');
  const [slotCallSignDraft, setSlotCallSignDraft] = useState('');
  const [slotCatDraft, setSlotCatDraft] = useState('');
  const [slotLogoDraft, setSlotLogoDraft] = useState('');
  const [assignSourceSelect, setAssignSourceSelect] = useState<Record<string, string>>({});
  const [sourceSearchQuery, setSourceSearchQuery] = useState<string>('');
  const [applyBrandingAndAdsOnAssign, setApplyBrandingAndAdsOnAssign] = useState<boolean>(true);
  const bundleInputRef = useRef<HTMLInputElement>(null);

  const ownChannels = useMemo(() => {
    return OWN_CHANNELS_CATALOG.map((tmpl) => {
      const merged = channels.find((c) => c.channelId === tmpl.channelId);
      const assigned = channelAssignments[tmpl.channelId];
      return {
        ...tmpl,
        channelName: merged?.channelName || tmpl.channelName,
        callSign: merged?.callSign || tmpl.callSign,
        category: merged?.category || tmpl.category,
        logoUrl: merged?.logoUrl || tmpl.logoUrl,
        assignedTitle: assigned?.title || merged?.programs?.[0]?.title || tmpl.programTitle,
        assignedUrl: assigned?.streamUrl || tmpl.streamUrl,
      };
    });
  }, [channels, channelAssignments]);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://your-cable-server.example';
  const standaloneViewerUrl = operatorConfig.customViewerDomain
    ? `https://${operatorConfig.customViewerDomain}/`
    : `${currentOrigin}/?view=public_tv`;
  const appLaunchUrl = `${currentOrigin}/?view=public_tv&app=1`;

  const assignableDigitalSources = useMemo(() => {
    const q = sourceSearchQuery.trim().toLowerCase();

    const vodOptions = vodCatalog.slice(0, 20).map((v) => ({
      value: `vod:${v.id}`,
      label: `[Own VOD] ${v.title}`,
      searchMeta: `${v.title} ${v.category} vod`.toLowerCase(),
      payload: {
        id: v.id,
        title: v.title,
        streamUrl: v.streamUrl,
        serverStreamUrl: v.serverStreamUrl || v.streamUrl,
        category: v.category,
        description: v.description,
        thumbnail: v.thumbnail,
        contentType: v.contentType,
        hostOrTeams: v.hostOrTeams,
        durationMinutes: v.durationMinutes,
      },
    }));

    const customOptions = customChannels.map((c) => ({
      value: `custom:${c.channelId}`,
      label: `[Custom CH ${c.channelNumber}] ${c.channelName} (${c.category})`,
      searchMeta: `${c.channelNumber} ${c.channelName} ${c.category} custom m3u8`.toLowerCase(),
      payload: {
        id: c.channelId,
        title: c.channelName,
        streamUrl: c.programs?.[0]?.streamUrl || '',
        serverStreamUrl: c.programs?.[0]?.serverStreamUrl || c.programs?.[0]?.streamUrl || '',
        category: c.category || 'Live Broadcast',
        description: c.programs?.[0]?.description || c.channelName,
        thumbnail: c.logoUrl,
        contentType: (c.programs?.[0]?.contentType === 'sports' ? 'sports' : 'podcast') as 'sports' | 'podcast',
        hostOrTeams: c.channelName,
        durationMinutes: 240,
      },
    }));

    const verifiedFree = FREE_DIGITAL_CHANNELS.filter((c) => c.accessType !== 'official_app').map((f) => ({
      value: `free:${f.id}`,
      label: `[CH ${f.channelNumber}] ${f.name} (${f.category})`,
      searchMeta: `${f.channelNumber} ${f.name} ${f.category} ${f.country} ${f.language}`.toLowerCase(),
      payload: {
        id: f.id,
        title: f.name,
        streamUrl: getPlayableFreeChannelUrl(f),
        serverStreamUrl: f.streamUrl,
        category: f.category,
        thumbnail: f.logoUrl,
        description: f.description,
        contentType: (f.category === 'Sports' ? 'sports' : 'podcast') as 'sports' | 'podcast',
        hostOrTeams: `${f.name} Live`,
        durationMinutes: 240,
      },
    }));

    const combined = [...vodOptions, ...customOptions, ...verifiedFree].filter((s) => Boolean(s.payload.streamUrl));
    if (!q) return combined;
    return combined.filter((s) => s.searchMeta.includes(q));
  }, [vodCatalog, customChannels, sourceSearchQuery]);

  const showNotice = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage((prev) => (prev === msg ? null : prev)), 4000);
  };

  const copyValue = (key: string, val: string) => {
    try {
      navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {}
  };

  const handleSaveAll = async () => {
    await saveAllNetworkBrandingToCloud();
    showNotice('White-label operator config, domain routing & 10-channel branding saved & synced to all viewers.');
  };

  const handleExportBundle = async () => {
    const bundle = await exportOperatorBundle();
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(operatorConfig.appShortName || 'cable-operator').toLowerCase()}-white-label-bundle.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('Exported turnkey Cable Operator white-label bundle JSON.');
  };

  const handleImportBundleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const ok = await importOperatorBundle(parsed);
      showNotice(
        ok
          ? `Imported white-label operator bundle (${parsed.operatorConfig?.operatorName || 'Operator'}).`
          : 'Failed to import bundle — check JSON schema.'
      );
    } catch {
      showNotice('Invalid JSON file selected.');
    } finally {
      e.target.value = '';
    }
  };

  const toggleHiddenCategory = (cat: string) => {
    const current = operatorConfig.hiddenCategories || [];
    const exists = current.includes(cat);
    const next = exists ? current.filter((c) => c !== cat) : [...current, cat];
    updateOperatorConfig({ hiddenCategories: next });
  };

  const toggleAllowedRegion = (reg: string) => {
    const current = operatorConfig.allowedRegions || [];
    const exists = current.includes(reg);
    const next = exists ? current.filter((r) => r !== reg) : [...current, reg];
    updateOperatorConfig({ allowedRegions: next });
  };

  return (
    <div className="space-y-5 text-slate-200">
      {/* Header Banner */}
      <div className="rounded-xl border border-cyan-500/30 bg-gradient-to-r from-cyan-950/60 via-slate-900 to-indigo-950/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-cyan-400" />
              <h3 className="text-base font-extrabold text-white">
                White-Label Cable Network &amp; 10 Own Channels Hub
              </h3>
              <span className="rounded bg-cyan-500/20 border border-cyan-500/40 px-2 py-0.5 text-[10px] font-bold text-cyan-300 uppercase">
                {operatorConfig.resellerPackageTier}
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-1">
              Rebrand and deploy this internet cable network for any cable operator. Configure custom domain viewer app, global ads across all channels, and manage 10 dedicated operator channels (CH 101–110).
            </p>
            <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
              <button
                type="button"
                onClick={() => setControlRoomInitialTab('cas-bouquets')}
                className="px-2.5 py-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-cyan-500/40 text-[11px] font-semibold text-cyan-300"
              >
                Subscriber CAS &amp; ₹49 Bouquets →
              </button>
              <button
                type="button"
                onClick={() => setControlRoomInitialTab('transcode-cluster')}
                className="px-2.5 py-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-200"
              >
                100-CH Transcode Cluster →
              </button>
              <button
                type="button"
                onClick={() => setControlRoomInitialTab('ssai-packager')}
                className="px-2.5 py-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-amber-300"
              >
                SSAI / SCTE-35 Packager →
              </button>
              <button
                type="button"
                onClick={() => setControlRoomInitialTab('broadcaster-drm')}
                className="px-2.5 py-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-emerald-300"
              >
                Broadcaster IRD &amp; DRM →
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportBundle}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-semibold text-white cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              Export Operator Bundle
            </button>
            <button
              type="button"
              onClick={() => bundleInputRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-semibold text-white cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-emerald-400" />
              Import Bundle
            </button>
            <input
              ref={bundleInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportBundleFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={handleSaveAll}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold shadow-lg shadow-cyan-500/20 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Save &amp; Sync Network
            </button>
          </div>
        </div>

        {statusMessage && (
          <div className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200 font-medium">
            {statusMessage}
          </div>
        )}
      </div>

      {/* 1-Click White-Label Reseller Presets */}
      <div className="rounded-xl border border-white/10 bg-slate-900/70 p-4">
        <div className="flex items-center gap-2 mb-3">
          <Sparkles className="w-4 h-4 text-amber-400" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
            1-Click Operator White-Label Presets (Reseller Demo Switcher)
          </h4>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {OPERATOR_PRESETS.map((preset) => {
            const isActive = networkBranding.networkName === preset.networkName;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={async () => {
                  await applyOperatorPreset({
                    networkBranding: { networkName: preset.networkName, tagline: preset.tagline },
                    operatorConfig: preset.operatorConfig,
                  });
                  showNotice(`Applied white-label preset: ${preset.networkName}`);
                }}
                className={`text-left p-3 rounded-xl border transition cursor-pointer ${
                  isActive
                    ? 'border-cyan-400 bg-cyan-500/15 shadow-lg shadow-cyan-500/10'
                    : 'border-white/10 bg-slate-950/60 hover:border-white/25'
                }`}
              >
                <div className="text-xs font-bold text-white flex items-center justify-between">
                  <span>{preset.label}</span>
                  {isActive && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 truncate">{preset.tagline}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Operator Branding + Domain Publishing + Ads Policy */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Branding & Theme */}
        <div className="rounded-xl border border-white/10 bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center gap-2 border-b border-white/10 pb-2">
            <Palette className="w-4 h-4 text-cyan-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">Operator Identity &amp; App Branding</h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">Cable Operator Company</label>
              <input
                type="text"
                value={operatorConfig.operatorName}
                onChange={(e) => updateOperatorConfig({ operatorName: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                Installable App Short Name ({operatorConfig.appShortName.length}/12)
              </label>
              <input
                type="text"
                maxLength={12}
                value={operatorConfig.appShortName}
                onChange={(e) => updateOperatorConfig({ appShortName: e.target.value.slice(0, 12) })}
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">Viewer Network Name</label>
              <input
                type="text"
                value={networkBranding.networkName}
                onChange={(e) => updateNetworkBranding({ networkName: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">Operator Tagline</label>
              <input
                type="text"
                value={networkBranding.tagline}
                onChange={(e) => updateNetworkBranding({ tagline: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">Subscriber Support Phone</label>
              <input
                type="text"
                value={operatorConfig.supportPhone}
                onChange={(e) => updateOperatorConfig({ supportPhone: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">Subscriber Support Email</label>
              <input
                type="email"
                value={operatorConfig.supportEmail}
                onChange={(e) => updateOperatorConfig({ supportEmail: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1.5">Operator Accent Theme</label>
            <div className="flex flex-wrap gap-2">
              {ACCENT_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => updateOperatorConfig({ accentTheme: t.id })}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                    operatorConfig.accentTheme === t.id
                      ? 'border-white bg-white/15 text-white'
                      : 'border-white/10 bg-slate-950 text-slate-400 hover:text-white'
                  }`}
                >
                  <span className={`w-2.5 h-2.5 rounded-full ${t.swatch}`} />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">Startup Default Channel</label>
              <select
                value={operatorConfig.defaultChannelId}
                onChange={(e) => updateOperatorConfig({ defaultChannelId: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
              >
                {ownChannels.map((ch) => (
                  <option key={ch.channelId} value={ch.channelId}>
                    CH {ch.channelNumber} · {ch.channelName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">Optional Viewer Watermark</label>
              <input
                type="text"
                placeholder="e.g. METRO CABLE HD"
                value={operatorConfig.viewerWatermarkText}
                onChange={(e) => updateOperatorConfig({ viewerWatermarkText: e.target.value })}
                className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Standalone Domain + Installable TV App + Global Ads Policy */}
        <div className="rounded-xl border border-white/10 bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center gap-2 border-b border-white/10 pb-2">
            <Globe className="w-4 h-4 text-emerald-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">
              Standalone TV Domain, App Launch &amp; Global Ads
            </h4>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Custom Viewer Domain (automatically launches TV Viewer App, hides Admin)
            </label>
            <input
              type="text"
              placeholder="tv.yourcablenetwork.com"
              value={operatorConfig.customViewerDomain}
              onChange={(e) => updateOperatorConfig({ customViewerDomain: e.target.value })}
              className="w-full rounded-lg bg-slate-950 border border-white/10 px-2.5 py-1.5 text-xs font-mono text-emerald-300 focus:border-emerald-400 focus:outline-none"
            />
            <p className="text-[10px] text-slate-400 mt-1">
              Point a CNAME record from <code className="text-cyan-300">{operatorConfig.customViewerDomain || 'tv.yourdomain.com'}</code> to this server host. Anyone visiting that domain boots directly into the TV App with zero Admin controls; admins access <code className="text-amber-300">/admin</code>.
            </p>
          </div>

          <div className="space-y-1.5 rounded-lg bg-slate-950/80 border border-white/10 p-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400">Standalone TV App URL:</span>
              <div className="flex items-center gap-1.5">
                <code className="text-cyan-300 truncate max-w-[200px]">{appLaunchUrl}</code>
                <button
                  type="button"
                  onClick={() => copyValue('app', appLaunchUrl)}
                  className="p-1 rounded hover:bg-white/10 text-slate-300 cursor-pointer"
                >
                  {copiedKey === 'app' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                </button>
                <a
                  href="/?view=public_tv&app=1"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-1 rounded hover:bg-white/10 text-cyan-400"
                >
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400">Public Domain Entry:</span>
              <div className="flex items-center gap-1.5">
                <code className="text-emerald-300 truncate max-w-[200px]">{standaloneViewerUrl}</code>
                <button
                  type="button"
                  onClick={() => copyValue('viewer', standaloneViewerUrl)}
                  className="p-1 rounded hover:bg-white/10 text-slate-300 cursor-pointer"
                >
                  {copiedKey === 'viewer' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400">Dynamic App Manifest:</span>
              <code className="text-slate-300">/manifest.webmanifest</code>
            </div>
          </div>

          {/* Global Monetization Toggle */}
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Megaphone className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-bold text-white">Enable Ads on ALL Channels</p>
                <p className="text-[11px] text-amber-200/80">
                  Shows full commercial breaks, SCTE-35 ad spots &amp; sponsor overlays across Own Channels (101–110), Free Digital TV, and Custom channels—even on standalone Domain/PWA viewers.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => updateOperatorConfig({ enableAdsOnAllChannels: !operatorConfig.enableAdsOnAllChannels })}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold shrink-0 cursor-pointer transition ${
                operatorConfig.enableAdsOnAllChannels
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 border border-white/10'
              }`}
            >
              {operatorConfig.enableAdsOnAllChannels ? 'ON (All Channels)' : 'Scoped Only'}
            </button>
          </div>

          <div className="rounded-lg border border-white/10 bg-slate-950/60 p-2.5 flex items-center gap-2 text-[11px] text-slate-300">
            <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>
              <strong>Admin vs Viewer Isolation:</strong> Viewers on <code className="text-cyan-300">/?view=public_tv&amp;app=1</code>, <code className="text-cyan-300">/?view=public_tv</code>, PWA, or your custom domain get a dedicated remote-friendly TV interface without studio controls.
            </span>
          </div>
        </div>
      </div>

      {/* Lineup Governance: Category & Region Package Filters */}
      <div className="rounded-xl border border-white/10 bg-slate-900/70 p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-indigo-400" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-white">
            Operator Lineup Governance (Hide Categories / Filter Regions in Viewer &amp; M3U Export)
          </h4>
        </div>
        <div>
          <span className="text-[11px] text-slate-400 block mb-1.5">Click category to hide/show in subscriber TV lineup:</span>
          <div className="flex flex-wrap gap-1.5">
            {FREE_CHANNEL_CATEGORIES.filter((c) => c !== 'All').map((cat) => {
              const hidden = (operatorConfig.hiddenCategories || []).includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => toggleHiddenCategory(cat)}
                  className={`px-2 py-1 rounded text-[11px] font-semibold border cursor-pointer transition ${
                    hidden
                      ? 'bg-rose-500/20 border-rose-500/40 text-rose-300 line-through'
                      : 'bg-slate-800 border-white/10 text-slate-200 hover:border-cyan-400/50'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <span className="text-[11px] text-slate-400 block mb-1.5">
            Allowed Country Feeds (leave all unselected to include all regions):
          </span>
          <div className="flex flex-wrap gap-1.5">
            {REGIONS.map((reg) => {
              const selected = (operatorConfig.allowedRegions || []).includes(reg);
              return (
                <button
                  key={reg}
                  type="button"
                  onClick={() => toggleAllowedRegion(reg)}
                  className={`px-2.5 py-1 rounded text-[11px] font-bold border cursor-pointer transition ${
                    selected
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                      : 'bg-slate-800 border-white/10 text-slate-400 hover:text-white'
                  }`}
                >
                  {reg}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 10 Own Channels Studio Deck (CH 101-110) */}
      <div className="rounded-xl border border-white/10 bg-slate-900/70 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div className="flex items-center gap-2">
            <Tv className="w-4 h-4 text-cyan-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">
              10 Own Operator Channels (CH 101–110) — Own Content or Digital Channel Relay
            </h4>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={sourceSearchQuery}
                onChange={(e) => setSourceSearchQuery(e.target.value)}
                placeholder="Filter digital sources (e.g. News, Sports, India)..."
                className="pl-7 pr-2.5 py-1 rounded-lg bg-slate-950 border border-white/15 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 w-60"
              />
            </div>
            <label className="flex items-center gap-1.5 text-[11px] text-amber-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyBrandingAndAdsOnAssign}
                onChange={(e) => setApplyBrandingAndAdsOnAssign(e.target.checked)}
                className="rounded border-slate-600 bg-slate-950 text-amber-400"
              />
              <span>Overlay Own Logo &amp; Ads on Assign</span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {ownChannels.map((ch) => {
            const isEditing = editingSlotId === ch.channelId;
            return (
              <div
                key={ch.channelId}
                className="rounded-xl border border-white/10 bg-slate-950/75 p-3 space-y-2.5 hover:border-cyan-500/40 transition"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="px-2 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/30 font-mono text-xs font-extrabold text-cyan-300 shrink-0">
                      CH {ch.channelNumber}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{ch.channelName}</div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {ch.callSign} · {ch.category}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveChannelId(ch.channelId);
                        showNotice(`Tuned preview to CH ${ch.channelNumber} · ${ch.channelName}`);
                      }}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-white cursor-pointer"
                    >
                      Tune
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingSlotId(null);
                        } else {
                          setEditingSlotId(ch.channelId);
                          setSlotNameDraft(ch.channelName);
                          setSlotCallSignDraft(ch.callSign);
                          setSlotCatDraft(ch.category);
                          setSlotLogoDraft(ch.logoUrl || '');
                        }
                      }}
                      className="px-2 py-1 rounded bg-white/5 hover:bg-white/15 text-[10px] font-semibold text-cyan-300 cursor-pointer"
                    >
                      {isEditing ? 'Cancel' : 'Edit'}
                    </button>
                  </div>
                </div>

                {isEditing && (
                  <div className="rounded-lg border border-cyan-500/30 bg-slate-900 p-2.5 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        placeholder="Channel Name"
                        value={slotNameDraft}
                        onChange={(e) => setSlotNameDraft(e.target.value)}
                        className="rounded bg-slate-950 border border-white/10 px-2 py-1 text-xs text-white"
                      />
                      <input
                        type="text"
                        placeholder="Call Sign"
                        value={slotCallSignDraft}
                        onChange={(e) => setSlotCallSignDraft(e.target.value)}
                        className="rounded bg-slate-950 border border-white/10 px-2 py-1 text-xs text-white"
                      />
                      <input
                        type="text"
                        placeholder="Category"
                        value={slotCatDraft}
                        onChange={(e) => setSlotCatDraft(e.target.value)}
                        className="rounded bg-slate-950 border border-white/10 px-2 py-1 text-xs text-white"
                      />
                      <input
                        type="text"
                        placeholder="Logo URL"
                        value={slotLogoDraft}
                        onChange={(e) => setSlotLogoDraft(e.target.value)}
                        className="rounded bg-slate-950 border border-white/10 px-2 py-1 text-xs text-white"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        updateChannelDetails(ch.channelId, {
                          channelName: slotNameDraft.trim() || ch.channelName,
                          callSign: slotCallSignDraft.trim() || ch.callSign,
                          category: slotCatDraft.trim() || ch.category,
                          logoUrl: slotLogoDraft.trim() || ch.logoUrl,
                        });
                        setEditingSlotId(null);
                        showNotice(`Updated CH ${ch.channelNumber} branding.`);
                      }}
                      className="w-full py-1 rounded bg-cyan-500 text-slate-950 text-[11px] font-bold cursor-pointer"
                    >
                      Save Channel Branding
                    </button>
                  </div>
                )}

                <div className="text-[11px] text-slate-300 bg-slate-900/90 rounded-lg px-2.5 py-1.5 border border-white/5 truncate">
                  <span className="text-emerald-400 font-semibold mr-1.5">ON AIR:</span>
                  {ch.assignedTitle}
                </div>

                {/* Quick Source Actions */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={assignSourceSelect[ch.channelId] || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAssignSourceSelect((prev) => ({ ...prev, [ch.channelId]: val }));
                      const picked = assignableDigitalSources.find((s) => s.value === val);
                      if (picked) {
                        assignStreamToFlagshipSlot(
                          ch.channelId,
                          picked.payload,
                          true,
                          applyBrandingAndAdsOnAssign
                            ? {
                                enableOwnLogoBug: true,
                                enableAdsOnChannel: true,
                                watermarkText: operatorConfig.viewerWatermarkText,
                              }
                            : undefined
                        );
                        showNotice(
                          `Assigned "${picked.payload.title}" to CH ${ch.channelNumber}${
                            applyBrandingAndAdsOnAssign ? ' with Own Branding & Ads ON' : ''
                          }.`
                        );
                      }
                    }}
                    className="flex-1 min-w-[170px] rounded-lg bg-slate-900 border border-white/10 px-2 py-1 text-[11px] text-slate-200 focus:border-cyan-400 focus:outline-none"
                  >
                    <option value="">
                      Assign Free Digital / Custom ({assignableDigitalSources.length})...
                    </option>
                    {assignableDigitalSources.map((src) => (
                      <option key={src.value} value={src.value}>
                        {src.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveChannelId(ch.channelId);
                      setIsLiveStudioOpen(true);
                    }}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-[10px] font-bold text-rose-200 cursor-pointer"
                  >
                    <Radio className="w-3 h-3" />
                    Go Live
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveChannelId(ch.channelId);
                      openUploadModal('file');
                    }}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-[10px] font-bold text-indigo-200 cursor-pointer"
                  >
                    <Video className="w-3 h-3" />
                    Own Media
                  </button>

                  {channelAssignments[ch.channelId] && (
                    <button
                      type="button"
                      onClick={() => {
                        unassignChannelVideo(ch.channelId);
                        showNotice(`Reset CH ${ch.channelNumber} back to default feed.`);
                      }}
                      title="Reset to default channel schedule"
                      className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-[10px] font-semibold text-slate-300 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
