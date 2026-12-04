import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  HelpCircle,
  KeyRound,
  LayoutGrid,
  Lock,
  Megaphone,
  Plus,
  Radio,
  Save,
  Server,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Tv,
  Unlock,
  Upload,
  UserPlus,
  Users,
  Search,
  RotateCcw,
} from 'lucide-react';
import { useBroadcast } from '../context/BroadcastContext';
import {
  FREE_DIGITAL_CHANNELS,
  getChannelRegion,
  getPlayableFreeChannelUrl,
} from '../data/freeChannelsCatalog';
import { OWN_CHANNELS_CATALOG } from '../data/mockBroadcastData';
import type {
  OperatorAccentTheme,
  OwnChannelSlotId,
  SaasOperatorTenant,
  SaasPlanTier,
  SaasTenantStatus,
  SubscriberAccount,
} from '../types/broadcast';
import type { StudioViewMode } from './BroadcastHeader';

interface SaasOperatorPortalProps {
  onOpenView: (mode: StudioViewMode) => void;
  onOpenControlTab: (tab: string) => void;
  onOpenPublicLinks: () => void;
}

interface SaasStats {
  totalTenants: number;
  activeTenants: number;
  totalSubscribersAcrossTenants: number;
  activeLocalSubscribers: number;
  totalChannelsCount: number;
}

const THEME_SWATCHES: Array<{ id: OperatorAccentTheme; label: string; dot: string }> = [
  { id: 'cyan', label: 'Cyan', dot: 'bg-cyan-500' },
  { id: 'emerald', label: 'Emerald', dot: 'bg-emerald-500' },
  { id: 'amber', label: 'Amber', dot: 'bg-amber-500' },
  { id: 'rose', label: 'Crimson', dot: 'bg-rose-500' },
  { id: 'indigo', label: 'Indigo', dot: 'bg-indigo-500' },
  { id: 'violet', label: 'Violet', dot: 'bg-violet-500' },
];

const PLAN_OPTIONS: SaasPlanTier[] = [
  'Starter Cable ₹999/mo',
  'Growth MSO ₹2,499/mo',
  'Enterprise 100-CH ₹4,999/mo',
];

export const SaasOperatorPortal: React.FC<SaasOperatorPortalProps> = ({
  onOpenView,
  onOpenControlTab,
  onOpenPublicLinks,
}) => {
  const {
    channels,
    channelAssignments,
    customChannels,
    vodCatalog,
    networkBranding,
    operatorConfig,
    operatorPlatform,
    applyOperatorPreset,
    updateOperatorConfig,
    saveAllNetworkBrandingToCloud,
    refreshOperatorPlatform,
    addCustomTickerItem,
    triggerOnAirGraphic,
    assignStreamToFlagshipSlot,
    unassignChannelVideo,
    setActiveChannelId,
    setViewingMode,
    openUploadModal,
    setIsManualImporterOpen,
    setIsLiveStudioOpen,
  } = useBroadcast();

  const [portalMode, setPortalMode] = useState<'operator' | 'saas_admin'>('operator');
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // SaaS Super-Admin state
  const [tenants, setTenants] = useState<SaasOperatorTenant[]>([]);
  const [activeTenantId, setActiveTenantId] = useState<string>('');
  const [saasStats, setSaasStats] = useState<SaasStats | null>(null);
  const [isLoadingTenants, setIsLoadingTenants] = useState<boolean>(false);

  // Quick Onboard Operator Form
  const [newOpName, setNewOpName] = useState('');
  const [newNetName, setNewNetName] = useState('');
  const [newCity, setNewCity] = useState('');
  const [newPlan, setNewPlan] = useState<SaasPlanTier>('Growth MSO ₹2,499/mo');
  const [newTheme, setNewTheme] = useState<OperatorAccentTheme>('emerald');
  const [onboardBusy, setOnboardBusy] = useState(false);

  // Easy Operator Brand Form (kept in sync with active operator)
  const [brandOpName, setBrandOpName] = useState(operatorConfig.operatorName || '');
  const [brandNetName, setBrandNetName] = useState(networkBranding.networkName || '');
  const [brandTagline, setBrandTagline] = useState(networkBranding.tagline || '');
  const [brandShort, setBrandShort] = useState(operatorConfig.appShortName || 'LiveTV');
  const [brandTheme, setBrandTheme] = useState<OperatorAccentTheme>(operatorConfig.accentTheme || 'cyan');
  const [brandBusy, setBrandBusy] = useState(false);

  // Quick Add Subscriber Form
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custPin, setCustPin] = useState('1234');
  const [custBouquetId, setCustBouquetId] = useState('bouquet-family-value');
  const [custBusy, setCustBusy] = useState(false);
  const [createdCustomer, setCreatedCustomer] = useState<{
    sub: SubscriberAccount;
    pin: string;
  } | null>(null);

  // Quick Sponsor Ad & Ticker Form
  const [quickAdTitle, setQuickAdTitle] = useState('Local Fiber Broadband Offer — Call 1800-000-TV');
  const [quickTickerText, setQuickTickerText] = useState('');
  const [adBusy, setAdBusy] = useState(false);

  // Own 10 Channels (CH 101-110) Digital Assign + Branding/Ads State
  const [selectedOwnSlotId, setSelectedOwnSlotId] = useState<OwnChannelSlotId>('apex-101');
  const [assignSearchQuery, setAssignSearchQuery] = useState('');
  const [assignCatFilter, setAssignCatFilter] = useState<string>('All');
  const [selectedSourceKey, setSelectedSourceKey] = useState<string>('');
  const [customSlotName, setCustomSlotName] = useState<string>('');
  const [customSlotLogoUrl, setCustomSlotLogoUrl] = useState<string>('');
  const [customWatermarkInput, setCustomWatermarkInput] = useState<string>(operatorConfig.viewerWatermarkText || '');
  const [keepOwnLogoOverlay, setKeepOwnLogoOverlay] = useState<boolean>(true);
  const [enableSlotAds, setEnableSlotAds] = useState<boolean>(true);

  useEffect(() => {
    setBrandOpName(operatorConfig.operatorName || '');
    setBrandNetName(networkBranding.networkName || '');
    setBrandTagline(networkBranding.tagline || '');
    setBrandShort(operatorConfig.appShortName || 'LiveTV');
    setBrandTheme(operatorConfig.accentTheme || 'cyan');
  }, [
    operatorConfig.operatorName,
    operatorConfig.appShortName,
    operatorConfig.accentTheme,
    networkBranding.networkName,
    networkBranding.tagline,
  ]);

  const showToast = (msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, 4500);
  };

  const copyText = (text: string, key: string, label?: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    if (label) showToast(`${label} copied to clipboard`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const loadTenants = useCallback(async () => {
    setIsLoadingTenants(true);
    try {
      const res = await fetch('/api/saas/tenants');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.tenants)) setTenants(data.tenants);
        if (data.activeTenantId) setActiveTenantId(data.activeTenantId);
        if (data.stats) setSaasStats(data.stats);
      }
    } catch {}
    setIsLoadingTenants(false);
  }, []);

  useEffect(() => {
    void loadTenants();
  }, [loadTenants]);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-cable-app.example';
  const shareOrigin = origin.includes('://ais-dev-') ? origin.replace('://ais-dev-', '://ais-pre-') : origin;
  const viewerAppUrl = operatorConfig.customViewerDomain
    ? `https://${operatorConfig.customViewerDomain}/`
    : `${shareOrigin}/?view=public_tv`;
  const quadWallUrl = `${shareOrigin}/?view=public_tv&layout=quad`;
  const m3uPlaylistUrl = `${shareOrigin}/api/iptv/playlist.m3u`;

  const activeTenant = useMemo(
    () => tenants.find((t) => t.id === activeTenantId) || tenants[0],
    [tenants, activeTenantId]
  );

  const ownSlotList = useMemo(() => {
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
        hasAssignedOverride: Boolean(assigned),
      };
    });
  }, [channels, channelAssignments]);

  const activeOwnSlot = useMemo(
    () => ownSlotList.find((s) => s.channelId === selectedOwnSlotId) || ownSlotList[0],
    [ownSlotList, selectedOwnSlotId]
  );

  useEffect(() => {
    setCustomWatermarkInput(operatorConfig.viewerWatermarkText || '');
  }, [operatorConfig.viewerWatermarkText]);

  const assignableCatalogItems = useMemo(() => {
    const freeItems = FREE_DIGITAL_CHANNELS.filter((c) => c.accessType !== 'official_app').map((c) => ({
      key: `free:${c.id}`,
      id: c.id,
      title: c.name,
      channelNumber: c.channelNumber,
      category: c.category,
      region: getChannelRegion(c),
      language: c.language,
      streamUrl: getPlayableFreeChannelUrl(c),
      serverStreamUrl: c.streamUrl,
      logoUrl: c.logoUrl,
      description: c.description,
      contentType: (c.category === 'Sports' ? 'sports' : 'podcast') as 'sports' | 'podcast',
      sourceBadge: 'Free Digital TV',
    }));

    const customItems = customChannels.map((c) => ({
      key: `custom:${c.channelId}`,
      id: c.channelId,
      title: c.channelName,
      channelNumber: c.channelNumber,
      category: c.category || 'Custom Live',
      region: 'Custom',
      language: 'Multi',
      streamUrl: c.programs?.[0]?.streamUrl || '',
      serverStreamUrl: c.programs?.[0]?.serverStreamUrl || c.programs?.[0]?.streamUrl || '',
      logoUrl: c.logoUrl,
      description: c.programs?.[0]?.description || c.channelName,
      contentType: (c.programs?.[0]?.contentType === 'sports' ? 'sports' : 'podcast') as 'sports' | 'podcast',
      sourceBadge: 'Custom M3U8',
    }));

    const vodItems = vodCatalog.slice(0, 20).map((v, idx) => ({
      key: `vod:${v.id}`,
      id: v.id,
      title: v.title,
      channelNumber: 900 + idx,
      category: v.category || 'VOD',
      region: 'Library',
      language: 'EN/HI',
      streamUrl: v.streamUrl,
      serverStreamUrl: v.serverStreamUrl || v.streamUrl,
      logoUrl: v.thumbnail,
      description: v.description,
      contentType: v.contentType === 'sports' ? ('sports' as const) : ('business' as const),
      sourceBadge: 'Own VOD',
    }));

    return [...freeItems, ...customItems, ...vodItems].filter((item) => Boolean(item.streamUrl));
  }, [customChannels, vodCatalog]);

  const filteredAssignSources = useMemo(() => {
    const q = assignSearchQuery.trim().toLowerCase();
    return assignableCatalogItems.filter((item) => {
      if (assignCatFilter !== 'All') {
        if (assignCatFilter === 'Custom / VOD') {
          if (item.sourceBadge === 'Free Digital TV') return false;
        } else if (!item.category.toLowerCase().includes(assignCatFilter.toLowerCase())) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.region.toLowerCase().includes(q) ||
        item.language.toLowerCase().includes(q) ||
        String(item.channelNumber).includes(q)
      );
    });
  }, [assignableCatalogItems, assignSearchQuery, assignCatFilter]);

  const selectedAssignSource = useMemo(() => {
    return (
      assignableCatalogItems.find((i) => i.key === selectedSourceKey) ||
      filteredAssignSources[0] ||
      assignableCatalogItems[0] ||
      null
    );
  }, [assignableCatalogItems, filteredAssignSources, selectedSourceKey]);

  const handleAssignDigitalToOwnSlot = (tunePreviewAfter: boolean) => {
    if (!selectedAssignSource || !activeOwnSlot) return;
    assignStreamToFlagshipSlot(
      activeOwnSlot.channelId,
      {
        id: selectedAssignSource.id,
        title: selectedAssignSource.title,
        streamUrl: selectedAssignSource.streamUrl,
        serverStreamUrl: selectedAssignSource.serverStreamUrl,
        category: selectedAssignSource.category,
        thumbnail: selectedAssignSource.logoUrl,
        description: selectedAssignSource.description,
        contentType: selectedAssignSource.contentType,
        hostOrTeams: selectedAssignSource.title,
        durationMinutes: 240,
      },
      true,
      {
        customChannelName: customSlotName.trim() || undefined,
        customLogoUrl: customSlotLogoUrl.trim() || undefined,
        watermarkText: customWatermarkInput,
        enableOwnLogoBug: keepOwnLogoOverlay,
        enableAdsOnChannel: enableSlotAds,
      }
    );
    showToast(
      `Assigned "${selectedAssignSource.title}" to CH ${activeOwnSlot.channelNumber}${
        customSlotName.trim() ? ` (${customSlotName.trim()})` : ''
      } with ${enableSlotAds ? 'Ads & Branding ON' : 'Custom Branding'}.`
    );
    if (tunePreviewAfter) {
      setActiveChannelId(activeOwnSlot.channelId);
      setViewingMode('linear');
      onOpenView('single');
    }
  };

  // Handlers
  const handleSaveBrandEasy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBrandBusy(true);
    const cleanShort = (brandShort || brandNetName || 'LiveTV').replace(/\s+/g, '').slice(0, 12);
    const ok = await applyOperatorPreset({
      networkBranding: {
        networkName: brandNetName.trim() || 'Book Kaaro TV Network',
        tagline: brandTagline.trim() || 'Live Cable & Digital TV',
      },
      operatorConfig: {
        operatorName: brandOpName.trim() || brandNetName.trim() || 'Book Kaaro Cable & IPTV',
        appShortName: cleanShort || 'LiveTV',
        accentTheme: brandTheme,
        viewerWatermarkText: `${cleanShort.toUpperCase()} LIVE`,
      },
    });
    await saveAllNetworkBrandingToCloud();
    setBrandBusy(false);
    showToast(ok ? 'TV network name, short app label & theme saved live across all screens.' : 'Saved locally.');
  };

  const handleToggleCasProtection = async () => {
    const nextVal = !operatorPlatform.enforceCasTokenAuth;
    try {
      await fetch('/api/cas/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enforceCasTokenAuth: nextVal }),
      });
      await refreshOperatorPlatform();
      showToast(
        nextVal
          ? 'Smartcard & PIN protection enabled. Viewers must sign in to watch paid channels.'
          : 'Open Free Viewing enabled. Customers can watch all channels without logging in.'
      );
    } catch {
      showToast('Could not update access setting.');
    }
  };

  const handleQuickAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!custName.trim()) {
      showToast('Please enter the customer name.');
      return;
    }
    setCustBusy(true);
    try {
      const cleanPin = (custPin.trim() || '1234').slice(0, 10);
      const res = await fetch('/api/cas/subscribers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: custName.trim(),
          phone: custPhone.trim() || '+91-98000-00000',
          pin: cleanPin,
          bouquetIds: [custBouquetId || 'bouquet-family-value'],
          renewDays: 30,
        }),
      });
      const data = await res.json();
      if (res.ok && data.subscriber) {
        setCreatedCustomer({ sub: data.subscriber, pin: cleanPin });
        setCustName('');
        setCustPhone('');
        await loadTenants();
        showToast(`Customer ${data.subscriber.displayName} activated for 30 days.`);
      } else {
        showToast(data.error || 'Could not create subscriber.');
      }
    } catch {
      showToast('Network error adding customer.');
    }
    setCustBusy(false);
  };

  const handleQuickSponsorBreak = async () => {
    setAdBusy(true);
    const title = quickAdTitle.trim() || 'Local Sponsor Spotlight';
    try {
      await fetch('/api/ssai/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: 'ALL',
          adTitle: title,
          advertiser: operatorConfig.operatorName || 'Network Sponsor',
          adCreativeUrl: '/ads/ad_google_cloud.mp4',
          durationSeconds: 15,
        }),
      });
      triggerOnAirGraphic(
        {
          mode: 'lower_third',
          badgeLabel: 'SPONSOR',
          title,
          subtitle: `${networkBranding.networkName} · Live Promotion`,
          advertiser: operatorConfig.operatorName,
          accentColor: 'amber',
          durationSeconds: 15,
          holdIndefinitely: false,
          targetChannelIds: ['ALL'],
        },
        'manual'
      );
      await refreshOperatorPlatform();
      showToast('15s Sponsor Break triggered on Web/Mobile players and Set-Top Box HLS feeds.');
    } catch {
      showToast('Failed to trigger ad break.');
    }
    setAdBusy(false);
  };

  const handlePostQuickTicker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTickerText.trim()) return;
    await addCustomTickerItem({
      headline: quickTickerText.trim(),
      category: 'OPERATOR ALERT',
      isBreaking: true,
      urgency: 'critical',
      source: operatorConfig.operatorName || 'Cable Desk',
    });
    setQuickTickerText('');
    showToast('Message published live to the bottom TV news ticker.');
  };

  const handleOnboardTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOpName.trim()) {
      showToast('Enter an Operator Business Name first.');
      return;
    }
    setOnboardBusy(true);
    try {
      const res = await fetch('/api/saas/tenants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operatorName: newOpName.trim(),
          networkName: newNetName.trim() || `${newOpName.trim()} TV`,
          cityRegion: newCity.trim() || 'India',
          planTier: newPlan,
          accentTheme: newTheme,
          status: 'active',
        }),
      });
      const data = await res.json();
      if (res.ok && data.tenant) {
        setNewOpName('');
        setNewNetName('');
        setNewCity('');
        await loadTenants();
        showToast(`Onboarded "${data.tenant.operatorName}" (${data.tenant.channelLimit} CH quota).`);
      } else {
        showToast(data.error || 'Could not create operator tenant.');
      }
    } catch {
      showToast('Network error onboarding operator.');
    }
    setOnboardBusy(false);
  };

  const handleActivateTenant = async (tenant: SaasOperatorTenant) => {
    try {
      const res = await fetch(`/api/saas/tenants/${encodeURIComponent(tenant.id)}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (res.ok && data.tenant) {
        await applyOperatorPreset({
          networkBranding: {
            networkName: data.tenant.networkName,
            tagline: data.tenant.brandTagline,
          },
          operatorConfig: data.operatorConfig || {
            operatorName: data.tenant.operatorName,
            appShortName: data.tenant.appShortName,
            accentTheme: data.tenant.accentTheme,
          },
        });
        await loadTenants();
        await refreshOperatorPlatform();
        setPortalMode('operator');
        showToast(`Switched active studio to "${data.tenant.operatorName}".`);
      }
    } catch {
      showToast('Could not switch active operator.');
    }
  };

  const handleTenantStatusChange = async (tenantId: string, status: SaasTenantStatus) => {
    try {
      const res = await fetch(`/api/saas/tenants/${encodeURIComponent(tenantId)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        await loadTenants();
        showToast(`Operator status updated to ${status}.`);
      }
    } catch {}
  };

  const handleDeleteTenant = async (tenantId: string) => {
    try {
      const res = await fetch(`/api/saas/tenants/${encodeURIComponent(tenantId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await loadTenants();
        showToast('Operator tenant removed.');
      }
    } catch {}
  };

  const checklistSteps = [
    {
      label: 'TV Name & Brand Configured',
      done: Boolean(networkBranding.networkName && operatorConfig.operatorName),
    },
    {
      label: `${channels.length} Channels Ready (up to 100)`,
      done: channels.length >= 10,
    },
    {
      label: `${operatorPlatform.bouquets.length} Budget Packs Ready (₹0–₹149)`,
      done: operatorPlatform.bouquets.length >= 2,
    },
    {
      label: `${operatorPlatform.clusterSummary.onlineNodes} Streaming Servers Online`,
      done: operatorPlatform.clusterSummary.onlineNodes >= 1,
    },
  ];
  const completedCount = checklistSteps.filter((s) => s.done).length;

  return (
    <section
      aria-label="SaaS Admin and Easy Cable Operator Hub"
      className="bg-[#090d16] border border-slate-800 rounded-xl overflow-hidden text-slate-100"
    >
      {/* Top Role Bar */}
      <div className="px-4 sm:px-6 py-4 bg-slate-950 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <Building2 className="w-5 h-5 text-cyan-400 shrink-0" />
            <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
              {portalMode === 'saas_admin'
                ? 'SaaS Super-Admin Console'
                : 'Cable Operator Easy Console'}
            </h2>
            <span className="text-xs px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-cyan-300 font-medium">
              Active: {activeTenant?.operatorName || operatorConfig.operatorName}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            {portalMode === 'saas_admin'
              ? 'Onboard cable operator businesses, assign 25–100 channel reseller plans, and jump into any operator portal in one click.'
              : 'Everything you need to brand your TV network, manage ₹0–₹149 customer packs, run ads, and share TV links in plain English.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex p-1 bg-slate-900 border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setPortalMode('operator')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                portalMode === 'operator'
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Cable Operator Easy Console
            </button>
            <button
              type="button"
              onClick={() => setPortalMode('saas_admin')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                portalMode === 'saas_admin'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              SaaS Super-Admin ({tenants.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenView('app_guide')}
            className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-emerald-300 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5 text-emerald-400" />
            <span>Open Simple App Guide</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-4 sm:px-6 py-2.5 bg-emerald-950/50 border-b border-emerald-700/60 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-300 hover:text-white text-[11px] font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODE 1: CABLE OPERATOR EASY CONSOLE (PLAIN ENGLISH, NO JARGON)      */}
      {/* =================================================================== */}
      {portalMode === 'operator' && (
        <div className="p-4 sm:p-6 space-y-6">
          {/* Quick Readiness Strip */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-bold text-white flex items-center gap-2">
                <span>Network Launch Status ({completedCount}/{checklistSteps.length} Ready)</span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
                {checklistSteps.map((step) => (
                  <span key={step.label} className="inline-flex items-center gap-1.5">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 ${step.done ? 'text-emerald-400' : 'text-slate-600'}`}
                    />
                    <span>{step.label}</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href={viewerAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Tv className="w-3.5 h-3.5" />
                <span>Preview Customer TV App</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <button
                type="button"
                onClick={() => onOpenView('all_channels_desk')}
                className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Test All {channels.length} Channels</span>
              </button>
            </div>
          </div>

          {/* 4 Plain-Language Operator Task Cards */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* CARD 1: MY TV BRAND & CHANNELS */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-cyan-400 font-bold">STEP 1 · BRAND &amp; CHANNELS</div>
                  <h3 className="text-base font-bold text-white mt-0.5">My TV Network Name &amp; Channel Lineup</h3>
                </div>
                <span className="text-xs font-mono text-slate-400 tabular-nums shrink-0">
                  {channels.length} / 100 CH
                </span>
              </div>

              <form onSubmit={handleSaveBrandEasy} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-400 font-medium">Cable Business Name</span>
                    <input
                      type="text"
                      value={brandOpName}
                      onChange={(e) => setBrandOpName(e.target.value)}
                      placeholder="e.g. Metro Cable Network"
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-cyan-500"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-400 font-medium">TV Network Display Name</span>
                    <input
                      type="text"
                      value={brandNetName}
                      onChange={(e) => setBrandNetName(e.target.value)}
                      placeholder="e.g. Metro Digital TV"
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-cyan-500"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-400 font-medium">Short Phone App Name (max 12)</span>
                    <input
                      type="text"
                      maxLength={12}
                      value={brandShort}
                      onChange={(e) => setBrandShort(e.target.value)}
                      placeholder="MetroTV"
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-cyan-500"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-400 font-medium">Network Tagline</span>
                    <input
                      type="text"
                      value={brandTagline}
                      onChange={(e) => setBrandTagline(e.target.value)}
                      placeholder="Live News, Movies & Sports"
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-cyan-500"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-400 mr-1">Color:</span>
                    {THEME_SWATCHES.map((sw) => (
                      <button
                        key={sw.id}
                        type="button"
                        onClick={() => setBrandTheme(sw.id)}
                        title={sw.label}
                        className={`w-6 h-6 rounded-md flex items-center justify-center border cursor-pointer ${
                          brandTheme === sw.id ? 'border-white scale-105' : 'border-slate-700 opacity-75'
                        }`}
                      >
                        <span className={`w-3.5 h-3.5 rounded-sm ${sw.dot}`} />
                      </button>
                    ))}
                  </div>
                  <button
                    type="submit"
                    disabled={brandBusy}
                    className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{brandBusy ? 'Saving...' : 'Save TV Brand Live'}</span>
                  </button>
                </div>
              </form>

              <div className="pt-3 border-t border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => openUploadModal('file')}
                  className="px-2.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-blue-400" />
                  <span>Upload Video</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsManualImporterOpen(true)}
                  className="px-2.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-cyan-300 font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Add .M3U8 Link</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsLiveStudioOpen(true)}
                  className="px-2.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-red-300 font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Radio className="w-3.5 h-3.5 text-red-400" />
                  <span>Go Live Camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenControlTab('operator-network')}
                  className="px-2.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Tv className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Edit 10 Own CH</span>
                </button>
              </div>
            </div>

            {/* CARD 2: PACKAGES & CUSTOMER SIGN-UPS */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-emerald-400 font-bold">STEP 2 · PLANS &amp; CUSTOMERS</div>
                  <h3 className="text-base font-bold text-white mt-0.5">Budget Packs (₹0–₹149) &amp; Customer Pass</h3>
                </div>
                <button
                  type="button"
                  onClick={handleToggleCasProtection}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                    operatorPlatform.enforceCasTokenAuth
                      ? 'bg-amber-950/70 border-amber-600 text-amber-200'
                      : 'bg-emerald-950/60 border-emerald-700 text-emerald-200'
                  }`}
                >
                  {operatorPlatform.enforceCasTokenAuth ? (
                    <>
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                      <span>Smartcard PIN Lock: ON</span>
                    </>
                  ) : (
                    <>
                      <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Open Free Viewing: ON</span>
                    </>
                  )}
                </button>
              </div>

              {/* Compact Pricing Row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                {operatorPlatform.bouquets.slice(0, 4).map((bq) => (
                  <div key={bq.id} className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5">
                    <div className="font-bold text-white truncate">{bq.name}</div>
                    <div className="text-emerald-400 font-bold tabular-nums mt-0.5">
                      {bq.monthlyPriceInr === 0 ? 'Free' : `₹${bq.monthlyPriceInr}/mo`}
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {bq.maxResolution} · {bq.maxDevices} TV/Phone
                    </div>
                  </div>
                ))}
              </div>

              {/* Quick Add Customer Form */}
              <form onSubmit={handleQuickAddCustomer} className="space-y-2.5 pt-1 border-t border-slate-800">
                <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                  <UserPlus className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Quick Add Customer (Instant 30-Day Smartcard &amp; PIN)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    value={custName}
                    onChange={(e) => setCustName(e.target.value)}
                    placeholder="Customer Name"
                    className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={custPhone}
                    onChange={(e) => setCustPhone(e.target.value)}
                    placeholder="Mobile / Phone"
                    className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                  />
                  <select
                    value={custBouquetId}
                    onChange={(e) => setCustBouquetId(e.target.value)}
                    className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                  >
                    {operatorPlatform.bouquets.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} (₹{b.monthlyPriceInr})
                      </option>
                    ))}
                  </select>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={custPin}
                      onChange={(e) => setCustPin(e.target.value)}
                      placeholder="PIN"
                      maxLength={8}
                      className="w-16 px-2 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white font-mono text-center"
                    />
                    <button
                      type="submit"
                      disabled={custBusy}
                      className="flex-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                    >
                      {custBusy ? '...' : 'Create'}
                    </button>
                  </div>
                </div>
              </form>

              {createdCustomer && (
                <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-emerald-300">
                      Customer Ready: {createdCustomer.sub.displayName}
                    </div>
                    <div className="font-mono text-slate-200 mt-0.5 tabular-nums">
                      Code: <strong>{createdCustomer.sub.subscriberCode}</strong> · Card:{' '}
                      <strong>{createdCustomer.sub.smartcardId}</strong> · PIN:{' '}
                      <strong>{createdCustomer.pin}</strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        `${networkBranding.networkName} TV Login\nWatch App: ${viewerAppUrl}\nSubscriber Code: ${createdCustomer.sub.subscriberCode}\nPIN: ${createdCustomer.pin}`,
                        'cust-login',
                        'Customer login message'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {copiedKey === 'cust-login' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-cyan-400" />
                    )}
                    <span>Copy Login Msg</span>
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-xs">
                <span className="text-slate-400">Need to renew expiry, edit pack prices, or disconnect a device?</span>
                <button
                  type="button"
                  onClick={() => onOpenControlTab('cas-bouquets')}
                  className="text-cyan-300 hover:text-white font-bold whitespace-nowrap cursor-pointer"
                >
                  Open Full Customer Ledger →
                </button>
              </div>
            </div>

            {/* CARD 3: ADS, SPONSOR BREAK & LOCAL TICKER */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-amber-400 font-bold">STEP 3 · ADS &amp; TICKER</div>
                  <h3 className="text-base font-bold text-white mt-0.5">Local Sponsor Ads, Ticker &amp; Simple Logo</h3>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateOperatorConfig({
                      enableAdsOnAllChannels: !operatorConfig.enableAdsOnAllChannels,
                    })
                  }
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                    operatorConfig.enableAdsOnAllChannels
                      ? 'bg-amber-600 border-amber-500 text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  {operatorConfig.enableAdsOnAllChannels ? 'Ads on All 100 CH: ON' : 'Ads on All CH: OFF'}
                </button>
              </div>

              <div className="space-y-2">
                <label className="text-xs text-slate-400 font-medium block">
                  1-Click Sponsor Ad Message (Plays on Web/Mobile + Set-Top Box SSAI)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={quickAdTitle}
                    onChange={(e) => setQuickAdTitle(e.target.value)}
                    placeholder="Enter local sponsor or cable promo..."
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                  />
                  <button
                    type="button"
                    disabled={adBusy}
                    onClick={handleQuickSponsorBreak}
                    className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Megaphone className="w-3.5 h-3.5" />
                    <span>{adBusy ? 'Sending...' : 'Run 15s Sponsor Break'}</span>
                  </button>
                </div>
              </div>

              <form onSubmit={handlePostQuickTicker} className="space-y-2 pt-2 border-t border-slate-800">
                <label className="text-xs text-slate-400 font-medium block">
                  Send Breaking News or Cable Announcement to Bottom Ticker
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={quickTickerText}
                    onChange={(e) => setQuickTickerText(e.target.value)}
                    placeholder="e.g. Live Local Cricket Final Starts at 7 PM on CH 103!"
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    Post to Ticker
                  </button>
                </div>
              </form>

              <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => onOpenView('ad_engine')}
                  className="text-amber-300 hover:text-white font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Customize TV Logo Size &amp; Scheduled Ads →</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenControlTab('ssai-packager')}
                  className="text-slate-300 hover:text-white font-semibold cursor-pointer"
                >
                  SCTE-35 STB Stitcher →
                </button>
              </div>
            </div>

            {/* CARD 4: SHARE TV APP & SET-TOP BOX LINKS */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-indigo-400 font-bold">STEP 4 · SHARE &amp; SCALE</div>
                  <h3 className="text-base font-bold text-white mt-0.5">Customer TV App, Mobile PWA &amp; Set-Top Box Links</h3>
                </div>
                <button
                  type="button"
                  onClick={onOpenPublicLinks}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-emerald-300 flex items-center gap-1 cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>QR &amp; Embed</span>
                </button>
              </div>

              <div className="space-y-2.5 text-xs">
                {[
                  {
                    key: 'viewer',
                    label: 'Customer Web & Mobile TV App (PWA)',
                    url: viewerAppUrl,
                  },
                  {
                    key: 'quad',
                    label: 'Multi-Channel Live Mosaic Wall Link',
                    url: quadWallUrl,
                  },
                  {
                    key: 'm3u',
                    label: 'Set-Top Box / VLC / Smart TV M3U Playlist',
                    url: m3uPlaylistUrl,
                  },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-slate-300">{item.label}</div>
                      <div className="font-mono text-[11px] text-cyan-300 truncate">{item.url}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyText(item.url, item.key, item.label)}
                        className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === item.key ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-slate-300" />
                        )}
                        <span>{copiedKey === item.key ? 'Copied' : 'Copy'}</span>
                      </button>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
                        title={`Open ${item.label}`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => onOpenControlTab('transcode-cluster')}
                  className="text-cyan-300 hover:text-white font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5" />
                  <span>100-CH Transcode Cluster ({operatorPlatform.clusterSummary.onlineNodes} Nodes) →</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenControlTab('broadcaster-drm')}
                  className="text-emerald-300 hover:text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Broadcaster IRD &amp; DRM →</span>
                </button>
              </div>
            </div>
          </div>

          {/* FULL-WIDTH: ASSIGN ANY FREE DIGITAL TV CHANNEL TO 10 OWN CHANNELS + BRANDING & ADS */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <div className="text-xs font-mono text-amber-400 font-bold">
                  10 OWN CHANNELS STUDIO · CH 101–110
                </div>
                <h3 className="text-base font-bold text-white mt-0.5">
                  Assign Any Free Digital TV Channel to Your 10 Own Channels + Add Your Branding &amp; Ads
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Pick any slot (CH 101–110), choose any Free Digital TV, Custom M3U8, or VOD feed ({assignableCatalogItems.length} sources available), keep or rename your channel, and overlay your own logo &amp; sponsor ads.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    unassignChannelVideo(activeOwnSlot.channelId);
                    showToast(`Reset CH ${activeOwnSlot.channelNumber} back to default schedule.`);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset CH {activeOwnSlot.channelNumber}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveChannelId(activeOwnSlot.channelId);
                    setViewingMode('linear');
                    onOpenView('single');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Tv className="w-3.5 h-3.5" />
                  <span>Watch CH {activeOwnSlot.channelNumber} Live</span>
                </button>
              </div>
            </div>

            {/* 10 Own Channels Slot Selector Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {ownSlotList.map((slot) => {
                const isSelected = slot.channelId === selectedOwnSlotId;
                return (
                  <button
                    key={slot.channelId}
                    type="button"
                    onClick={() => setSelectedOwnSlotId(slot.channelId)}
                    className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500/15 border-amber-400 text-white'
                        : 'bg-slate-900/80 border-slate-800 hover:border-slate-600 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-mono font-bold">
                      <span className={isSelected ? 'text-amber-300' : 'text-cyan-400'}>
                        CH {slot.channelNumber}
                      </span>
                      {slot.hasAssignedOverride && (
                        <span className="text-[10px] text-emerald-400 font-semibold">Assigned</span>
                      )}
                    </div>
                    <div className="text-xs font-bold truncate mt-0.5">{slot.channelName}</div>
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">{slot.assignedTitle}</div>
                  </button>
                );
              })}
            </div>

            {/* Source Picker + Branding & Ads Form */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
              {/* Left 7 Cols: Search & Select Any Free Digital Channel */}
              <div className="lg:col-span-7 bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 space-y-3">
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={assignSearchQuery}
                      onChange={(e) => setAssignSearchQuery(e.target.value)}
                      placeholder="Search any Free Digital TV channel (News, Cricket, Music, India, US, M3U8)..."
                      className="w-full pl-8 pr-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <select
                    aria-label="Filter assignable digital channel category"
                    value={assignCatFilter}
                    onChange={(e) => setAssignCatFilter(e.target.value)}
                    className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
                  >
                    {['All', 'News', 'Sports', 'Movies', 'Music', 'Entertainment', 'Kids', 'Custom / VOD'].map(
                      (cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div className="max-h-[230px] overflow-y-auto divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-slate-950">
                  {filteredAssignSources.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400">
                      No digital channels matched "{assignSearchQuery}". Try clearing search.
                    </div>
                  ) : (
                    filteredAssignSources.slice(0, 120).map((item) => {
                      const isPicked = selectedAssignSource?.key === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => setSelectedSourceKey(item.key)}
                          className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                            isPicked
                              ? 'bg-amber-500/15 text-white border-l-2 border-amber-400'
                              : 'hover:bg-slate-900 text-slate-300'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-white truncate">
                              <span className="font-mono text-cyan-400 mr-1.5 tabular-nums">
                                CH {item.channelNumber}
                              </span>
                              {item.title}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {item.category} · {item.region} · {item.language}
                            </div>
                          </div>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300 shrink-0">
                            {item.sourceBadge}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right 5 Cols: Branding + Ads Configuration & Assign Button */}
              <div className="lg:col-span-5 bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 space-y-3 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs">
                    <div className="text-[11px] text-slate-400">Selected Feed → CH {activeOwnSlot.channelNumber}</div>
                    <div className="font-bold text-white truncate mt-0.5">
                      {selectedAssignSource ? selectedAssignSource.title : 'Select a channel on the left'}
                    </div>
                  </div>

                  <label className="block space-y-1 text-xs">
                    <span className="text-slate-400 font-medium">
                      Your Channel Name Override (optional — leave blank to keep "{activeOwnSlot.channelName}")
                    </span>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={customSlotName}
                        onChange={(e) => setCustomSlotName(e.target.value)}
                        placeholder={`Keep "${activeOwnSlot.channelName}" or type custom...`}
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                      {selectedAssignSource && (
                        <button
                          type="button"
                          onClick={() => setCustomSlotName(selectedAssignSource.title)}
                          className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 whitespace-nowrap cursor-pointer"
                          title="Copy source channel name"
                        >
                          Use Name
                        </button>
                      )}
                    </div>
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-400 font-medium">Corner Logo Image URL</span>
                      <input
                        type="text"
                        value={customSlotLogoUrl}
                        onChange={(e) => setCustomSlotLogoUrl(e.target.value)}
                        placeholder="Optional https://.../logo.png"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-400 font-medium">Stream Watermark Text</span>
                      <input
                        type="text"
                        value={customWatermarkInput}
                        onChange={(e) => setCustomWatermarkInput(e.target.value)}
                        placeholder="e.g. METRO CABLE HD"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                    </label>
                  </div>

                  <div className="space-y-1.5 pt-1 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer text-slate-200">
                      <input
                        type="checkbox"
                        checked={keepOwnLogoOverlay}
                        onChange={(e) => setKeepOwnLogoOverlay(e.target.checked)}
                        className="rounded border-slate-600 bg-slate-950 text-amber-500"
                      />
                      <span>Overlay my Operator Corner Logo Bug on stream</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-slate-200">
                      <input
                        type="checkbox"
                        checked={enableSlotAds}
                        onChange={(e) => setEnableSlotAds(e.target.checked)}
                        className="rounded border-slate-600 bg-slate-950 text-amber-500"
                      />
                      <span>Enable my Sponsor Ads &amp; SCTE-35 breaks on this stream</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2 pt-2">
                  <button
                    type="button"
                    disabled={!selectedAssignSource}
                    onClick={() => handleAssignDigitalToOwnSlot(false)}
                    className="flex-1 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold cursor-pointer"
                  >
                    Assign to CH {activeOwnSlot.channelNumber}
                  </button>
                  <button
                    type="button"
                    disabled={!selectedAssignSource}
                    onClick={() => handleAssignDigitalToOwnSlot(true)}
                    className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    Assign &amp; Watch →
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODE 2: SAAS SUPER-ADMIN DESK (MULTI-OPERATOR MANAGEMENT)           */}
      {/* =================================================================== */}
      {portalMode === 'saas_admin' && (
        <div className="p-4 sm:p-6 space-y-6">
          {/* Top KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
              <div className="text-[11px] font-medium text-slate-400">Cable Operator Tenants</div>
              <div className="text-2xl font-bold text-white mt-1 tabular-nums">
                {saasStats?.activeTenants ?? tenants.filter((t) => t.status === 'active').length}{' '}
                <span className="text-xs font-normal text-slate-400">/ {tenants.length} total</span>
              </div>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
              <div className="text-[11px] font-medium text-slate-400">Network Subscribers</div>
              <div className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">
                {(saasStats?.totalSubscribersAcrossTenants ?? 0).toLocaleString()}
              </div>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
              <div className="text-[11px] font-medium text-slate-400">Channels Ready per Headend</div>
              <div className="text-2xl font-bold text-cyan-400 mt-1 tabular-nums">
                {saasStats?.totalChannelsCount ?? Math.min(100, channels.length)} CH
              </div>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4">
              <div className="text-[11px] font-medium text-slate-400">Transcoding Worker Cluster</div>
              <div className="text-2xl font-bold text-white mt-1 tabular-nums">
                {operatorPlatform.clusterSummary.onlineNodes}/{operatorPlatform.clusterSummary.totalNodes}{' '}
                <span className="text-xs font-normal text-slate-400">
                  ({operatorPlatform.clusterSummary.totalCapacity} CH cap)
                </span>
              </div>
            </div>
          </div>

          {/* Quick Onboard New Cable Operator Form */}
          <form
            onSubmit={handleOnboardTenant}
            className="bg-slate-950 border border-slate-800 rounded-xl p-4 sm:p-5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-bold text-white">Onboard New Cable Operator (30-Second Provisioning)</h3>
              </div>
              <span className="text-[11px] text-slate-400">Creates white-label tenant &amp; viewer portal immediately</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <input
                type="text"
                value={newOpName}
                onChange={(e) => setNewOpName(e.target.value)}
                placeholder="Operator Name (e.g. Bharat Cable)"
                className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              />
              <input
                type="text"
                value={newNetName}
                onChange={(e) => setNewNetName(e.target.value)}
                placeholder="TV Brand Name (optional)"
                className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              />
              <input
                type="text"
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
                placeholder="City / Region (e.g. Jaipur)"
                className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              />
              <select
                value={newPlan}
                onChange={(e) => setNewPlan(e.target.value as SaasPlanTier)}
                className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              >
                {PLAN_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <select
                  value={newTheme}
                  onChange={(e) => setNewTheme(e.target.value as OperatorAccentTheme)}
                  className="w-24 px-2 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                >
                  {THEME_SWATCHES.map((sw) => (
                    <option key={sw.id} value={sw.id}>
                      {sw.label}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={onboardBusy}
                  className="flex-1 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                >
                  {onboardBusy ? 'Creating...' : '+ Add Operator'}
                </button>
              </div>
            </div>
          </form>

          {/* Multi-Tenant Cable Operators Directory Table */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-cyan-400" />
                <h3 className="text-sm font-bold text-white">Active Cable Operators on Your SaaS Platform</h3>
              </div>
              <button
                type="button"
                onClick={() => void loadTenants()}
                className="text-xs text-cyan-300 hover:text-white font-semibold cursor-pointer"
              >
                {isLoadingTenants ? 'Refreshing...' : 'Refresh List'}
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900/80 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Cable Operator &amp; TV Brand</th>
                    <th className="py-2.5 px-4 font-semibold">City / Region</th>
                    <th className="py-2.5 px-4 font-semibold">SaaS Reseller Plan</th>
                    <th className="py-2.5 px-4 font-semibold">Quota &amp; Subs</th>
                    <th className="py-2.5 px-4 font-semibold">Status</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Admin Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {tenants.map((t) => {
                    const isActive = t.id === activeTenantId;
                    return (
                      <tr key={t.id} className={isActive ? 'bg-cyan-950/20' : 'hover:bg-slate-900/40'}>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-white">{t.operatorName}</span>
                            {isActive && (
                              <span className="px-1.5 py-0.5 rounded bg-cyan-600/20 border border-cyan-500/50 text-cyan-300 text-[10px] font-bold">
                                ACTIVE IN STUDIO
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            TV Name: {t.networkName} · App: {t.appShortName}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-300">{t.cityRegion}</td>
                        <td className="py-3 px-4 font-medium text-slate-200">{t.planTier}</td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-300">
                          <div>{t.channelLimit} CH max</div>
                          <div className="text-[11px] text-slate-400">
                            {t.activeSubscribers}/{t.subscriberLimit} subs
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <select
                            value={t.status}
                            onChange={(e) =>
                              void handleTenantStatusChange(t.id, e.target.value as SaasTenantStatus)
                            }
                            className={`px-2 py-1 rounded border text-[11px] font-semibold bg-slate-900 cursor-pointer ${
                              t.status === 'active'
                                ? 'border-emerald-700 text-emerald-300'
                                : t.status === 'trial'
                                ? 'border-amber-700 text-amber-300'
                                : 'border-red-700 text-red-300'
                            }`}
                          >
                            <option value="active">Active</option>
                            <option value="trial">Trial</option>
                            <option value="suspended">Suspended</option>
                          </select>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleActivateTenant(t)}
                              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                                isActive
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-cyan-600 hover:bg-cyan-500 text-white'
                              }`}
                            >
                              {isActive ? 'Open Console' : 'Switch & Manage'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                copyText(
                                  `${shareOrigin}/?view=public_tv&operator=${encodeURIComponent(t.portalSlug)}`,
                                  `link-${t.id}`,
                                  `${t.operatorName} TV App Link`
                                )
                              }
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                              title="Copy Operator Public TV App Link"
                            >
                              {copiedKey === `link-${t.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {tenants.length > 1 && t.id !== 'tenant-bookkaaro' && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteTenant(t.id)}
                                className="p-1.5 rounded-lg bg-slate-900 hover:bg-red-950/60 border border-slate-700 hover:border-red-700 text-slate-400 hover:text-red-300 cursor-pointer"
                                title="Remove Operator Tenant"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* SaaS Platform Infrastructure Quick Actions */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-300">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Global SaaS Controls: Manage GPU transcoding nodes, broadcaster DRM/IRD licenses, and shared SCTE-35 ad breaks.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenControlTab('transcode-cluster')}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 font-semibold cursor-pointer"
              >
                Transcode Cluster
              </button>
              <button
                type="button"
                onClick={() => onOpenControlTab('broadcaster-drm')}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-emerald-300 font-semibold cursor-pointer"
              >
                Broadcaster DRM
              </button>
              <button
                type="button"
                onClick={() => onOpenControlTab('cas-bouquets')}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-300 font-semibold cursor-pointer"
              >
                Global Packages &amp; CAS
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
