/**
 * TvAdAndLogStudio - Master Control Ad Engine, Manual Screen Graphics, Channel Logo ("Bug") & TV As-Run Log
 *
 * Unifies proper television network operations in a single studio workspace:
 * 1. Ad Engine: Automated scheduled commercial rotation + manual spot break firing
 * 2. Manual On-Screen Designer: Take any Lower-Third, L-Bar, Corner Promo, Image/Video Slate, or Breaking Alert live
 * 3. TV / Channel Logo Studio: Configure station DOG/Bug branding, custom uploaded logo, clock, and corner placement
 * 4. TV Channel As-Run Log: Real-time SMPTE broadcast continuity sheet with Re-Air & CSV/JSON export
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBroadcast } from '../context/BroadcastContext';
import { ChannelOnAirOverlays } from './ChannelOnAirOverlays';
import { AdSessionAnalyticsDashboard } from './AdSessionAnalyticsDashboard';
import {
  AdCampaign,
  AdCampaignDisplayMode,
  AdCampaignRuntimeStatus,
  OnAirGraphicMode,
  OnAirGraphicOverlay,
  TvChannelLogEventType,
} from '../types/broadcast';
import { AdCreative, DEFAULT_AD_VIDEO_URL, VERIFIED_AD_INVENTORY, isInvalidOrSlateAdUrl } from '../data/adInventory';
import {
  formatCampaignCountdown,
  getCampaignRuntimeStatus,
  toLocalDateTimeInputValue,
  validateAdCampaignInput,
} from '../utils/adCampaignScheduler';
import {
  BookmarkPlus,
  Calendar,
  Check,
  Clock,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Image as ImageIcon,
  MonitorPlay,
  Pause,
  PieChart,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Tv,
  Upload,
  X,
  Zap,
} from 'lucide-react';

interface TvAdAndLogStudioProps {
  initialSubTab?: 'engine' | 'manual' | 'logo' | 'log' | 'analytics';
  compactFloating?: boolean;
  onClose?: () => void;
}

const DISPLAY_MODE_OPTIONS: Array<{ value: AdCampaignDisplayMode; label: string }> = [
  { value: 'full_ad_break', label: 'Full-Screen Video / Image Commercial' },
  { value: 'l_bar', label: 'Squeeze-Back L-Bar Frame' },
  { value: 'corner_promo', label: 'Corner Sponsor Card / Bug' },
  { value: 'lower_third', label: 'Lower-Third Sponsor Bar' },
  { value: 'top_banner', label: 'Top Alert / Sponsor Ribbon' },
  { value: 'center_card', label: 'Center Graphic / Promo Card' },
  { value: 'custom_image', label: 'Custom Image / Video Overlay' },
  { value: 'breaking_slate', label: 'Breaking News / Bulletin Slate' },
];

export const TvAdAndLogStudio: React.FC<TvAdAndLogStudioProps> = ({
  initialSubTab = 'engine',
  compactFloating = false,
  onClose,
}) => {
  const {
    channels,
    activeChannel,
    networkBranding,
    updateNetworkBranding,
    updateChannelDetails,
    saveAllNetworkBrandingToCloud,
    playout,
    adInventory,
    selectedAdCreativeId,
    setSelectedAdCreativeId,
    selectedAdCreative,
    addCustomAdCreative,
    updateAdCreative,
    deleteAdCreative,
    restoreDefaultAds,
    injectScte35Cue,
    channelLogo,
    updateChannelLogo,
    resetChannelLogo,
    onAirGraphic,
    triggerOnAirGraphic,
    takeGraphicOffAir,
    onAirPresets,
    addOnAirPreset,
    updateOnAirPreset,
    deleteOnAirPreset,
    adEngineConfig,
    updateAdEngineConfig,
    adEngineCountdownSeconds,
    fireAdEngineSpotNow,
    adCampaigns,
    addAdCampaign,
    updateAdCampaign,
    deleteAdCampaign,
    triggerCampaignNow,
    tvChannelLogs,
    addTvChannelLog,
    clearTvChannelLogs,
    replayTvLogEntry,
  } = useBroadcast();

  const [subTab, setSubTab] = useState<'engine' | 'manual' | 'logo' | 'log' | 'analytics'>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  // Real-time countdown display until next automated ad engine spot
  const [nextBreakSecondsLeft, setNextBreakSecondsLeft] = useState<number>(0);
  useEffect(() => {
    if (!adEngineConfig.enabled || !adEngineConfig.nextBreakAt) {
      setNextBreakSecondsLeft(0);
      return;
    }
    const updateClock = () => {
      const diff = Math.max(0, Math.ceil((adEngineConfig.nextBreakAt! - Date.now()) / 1000));
      setNextBreakSecondsLeft(diff);
    };
    updateClock();
    const t = setInterval(updateClock, 500);
    return () => clearInterval(t);
  }, [adEngineConfig.enabled, adEngineConfig.nextBreakAt]);

  // Add / edit spot creative inside Ad Engine tab
  const [showAddSpotForm, setShowAddSpotForm] = useState(false);
  const [editingAdId, setEditingAdId] = useState<string | null>(null);
  const [pendingDeleteAdId, setPendingDeleteAdId] = useState<string | null>(null);
  const [spotTitle, setSpotTitle] = useState('');
  const [spotAdvertiser, setSpotAdvertiser] = useState('');
  const [spotCategory, setSpotCategory] = useState<AdCreative['category']>('business');
  const [spotUrl, setSpotUrl] = useState('');
  const [spotDuration, setSpotDuration] = useState(15);
  const [spotThumbnailUrl, setSpotThumbnailUrl] = useState('');
  const [spotCtaText, setSpotCtaText] = useState('Visit Sponsor');
  const [spotCtaUrl, setSpotCtaUrl] = useState('https://cloud.google.com/ai');
  const [spotDescription, setSpotDescription] = useState('');
  const [isUploadingSpot, setIsUploadingSpot] = useState(false);
  const [spotUploadError, setSpotUploadError] = useState<string | null>(null);
  const spotFileInputRef = useRef<HTMLInputElement>(null);

  // Scheduled Ad Campaigns UI state
  const [campaignNowMs, setCampaignNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (subTab !== 'engine') return;
    setCampaignNowMs(Date.now());
    const t = setInterval(() => setCampaignNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [subTab]);

  const [campaignFilter, setCampaignFilter] = useState<'all' | AdCampaignRuntimeStatus>('all');
  const [showCampaignForm, setShowCampaignForm] = useState<boolean>(false);
  const [editingCampaignId, setEditingCampaignId] = useState<string | null>(null);
  const [pendingDeleteCampaignId, setPendingDeleteCampaignId] = useState<string | null>(null);
  const [campaignError, setCampaignError] = useState<string | null>(null);
  const [cmpName, setCmpName] = useState<string>('');
  const [cmpCreativeId, setCmpCreativeId] = useState<string>(() => adInventory[0]?.id || 'ad-google-cloud');
  const [cmpStartLocal, setCmpStartLocal] = useState<string>(() => toLocalDateTimeInputValue(Date.now()));
  const [cmpEndLocal, setCmpEndLocal] = useState<string>(() => toLocalDateTimeInputValue(Date.now() + 15 * 60_000));
  const [cmpTargetAll, setCmpTargetAll] = useState<boolean>(true);
  const [cmpTargetChannels, setCmpTargetChannels] = useState<string[]>([]);
  const [cmpChannelSearch, setCmpChannelSearch] = useState<string>('');
  const [cmpDisplayMode, setCmpDisplayMode] = useState<AdCampaignDisplayMode>('full_ad_break');
  const [cmpDurationSec, setCmpDurationSec] = useState<number>(15);
  const [cmpRepeatMin, setCmpRepeatMin] = useState<number>(0);
  const [cmpPriority, setCmpPriority] = useState<number>(5);
  const [cmpEnabled, setCmpEnabled] = useState<boolean>(true);

  const resetCampaignForm = () => {
    const now = Date.now();
    const defaultCreative = adInventory[0];
    setEditingCampaignId(null);
    setCampaignError(null);
    setCmpName('');
    setCmpCreativeId(defaultCreative?.id || '');
    setCmpStartLocal(toLocalDateTimeInputValue(now));
    setCmpEndLocal(toLocalDateTimeInputValue(now + 15 * 60_000));
    setCmpTargetAll(true);
    setCmpTargetChannels([]);
    setCmpDisplayMode('full_ad_break');
    setCmpDurationSec(defaultCreative?.durationSeconds || 15);
    setCmpRepeatMin(0);
    setCmpPriority(5);
    setCmpEnabled(true);
  };

  const applyCampaignPreset = (startOffsetMin: number, durationWindowMin: number) => {
    const start = Date.now() + startOffsetMin * 60_000;
    const end = start + durationWindowMin * 60_000;
    setCmpStartLocal(toLocalDateTimeInputValue(start));
    setCmpEndLocal(toLocalDateTimeInputValue(end));
    setCampaignError(null);
  };

  const handleStartEditCampaign = (c: AdCampaign) => {
    setEditingCampaignId(c.id);
    setCampaignError(null);
    setCmpName(c.name);
    setCmpCreativeId(c.adCreativeId || adInventory[0]?.id || '');
    setCmpStartLocal(toLocalDateTimeInputValue(c.startTime));
    setCmpEndLocal(toLocalDateTimeInputValue(c.endTime));
    const isAll = c.targetChannelIds.length === 0 || c.targetChannelIds.includes('ALL');
    setCmpTargetAll(isAll);
    setCmpTargetChannels(isAll ? [] : c.targetChannelIds);
    setCmpDisplayMode(c.displayMode);
    setCmpDurationSec(c.durationSeconds);
    setCmpRepeatMin(c.repeatIntervalMinutes);
    setCmpPriority(c.priority);
    setCmpEnabled(c.enabled);
    setShowCampaignForm(true);
  };

  const handleToggleTargetChannel = (channelId: string) => {
    setCmpTargetAll(false);
    setCmpTargetChannels((prev) =>
      prev.includes(channelId) ? prev.filter((id) => id !== channelId) : [...prev, channelId]
    );
  };

  const handleSaveCampaign = (e: React.FormEvent) => {
    e.preventDefault();
    const creative = adInventory.find((a) => a.id === cmpCreativeId) || adInventory[0];
    const startMs = new Date(cmpStartLocal).getTime();
    const endMs = new Date(cmpEndLocal).getTime();
    const resolvedUrl = isInvalidOrSlateAdUrl(creative?.videoUrl)
      ? DEFAULT_AD_VIDEO_URL
      : creative?.videoUrl || DEFAULT_AD_VIDEO_URL;

    const validationMsg = validateAdCampaignInput({
      name: cmpName,
      adCreativeId: creative?.id || '',
      adCreativeUrl: resolvedUrl,
      startTime: startMs,
      endTime: endMs,
      durationSeconds: Number(cmpDurationSec),
      repeatIntervalMinutes: Number(cmpRepeatMin),
      priority: Number(cmpPriority),
    });

    if (validationMsg) {
      setCampaignError(validationMsg);
      return;
    }

    const targets = cmpTargetAll || cmpTargetChannels.length === 0 ? ['ALL'] : cmpTargetChannels;
    if (editingCampaignId) {
      updateAdCampaign(editingCampaignId, {
        name: cmpName.trim(),
        adCreativeId: creative.id,
        adTitle: creative.title,
        advertiser: creative.advertiser,
        adCreativeUrl: resolvedUrl,
        thumbnailUrl: creative.thumbnailUrl,
        callToActionUrl: creative.callToActionUrl,
        callToActionText: creative.callToActionText,
        startTime: startMs,
        endTime: endMs,
        targetChannelIds: targets,
        displayMode: cmpDisplayMode,
        durationSeconds: Math.max(5, Math.min(180, Number(cmpDurationSec) || 15)),
        repeatIntervalMinutes: Math.max(0, Math.min(1440, Number(cmpRepeatMin) || 0)),
        priority: Math.max(1, Math.min(10, Number(cmpPriority) || 5)),
        enabled: cmpEnabled,
      });
    } else {
      addAdCampaign({
        name: cmpName.trim(),
        adCreativeId: creative.id,
        adTitle: creative.title,
        advertiser: creative.advertiser,
        adCreativeUrl: resolvedUrl,
        thumbnailUrl: creative.thumbnailUrl,
        callToActionUrl: creative.callToActionUrl,
        callToActionText: creative.callToActionText,
        startTime: startMs,
        endTime: endMs,
        targetChannelIds: targets,
        displayMode: cmpDisplayMode,
        durationSeconds: Math.max(5, Math.min(180, Number(cmpDurationSec) || 15)),
        repeatIntervalMinutes: Math.max(0, Math.min(1440, Number(cmpRepeatMin) || 0)),
        priority: Math.max(1, Math.min(10, Number(cmpPriority) || 5)),
        enabled: cmpEnabled,
      });
    }

    resetCampaignForm();
    setShowCampaignForm(false);
  };

  const handleDeleteCampaign = (id: string) => {
    if (pendingDeleteCampaignId !== id) {
      setPendingDeleteCampaignId(id);
      setTimeout(() => {
        setPendingDeleteCampaignId((cur) => (cur === id ? null : cur));
      }, 3500);
      return;
    }
    setPendingDeleteCampaignId(null);
    if (editingCampaignId === id) {
      resetCampaignForm();
      setShowCampaignForm(false);
    }
    deleteAdCampaign(id);
  };

  const campaignCounts = useMemo(() => {
    const counts = { all: adCampaigns.length, active: 0, scheduled: 0, paused: 0, completed: 0 };
    for (const c of adCampaigns) {
      counts[getCampaignRuntimeStatus(c, campaignNowMs)] += 1;
    }
    return counts;
  }, [adCampaigns, campaignNowMs]);

  const filteredCampaigns = useMemo(() => {
    return adCampaigns.filter((c) => {
      if (campaignFilter === 'all') return true;
      return getCampaignRuntimeStatus(c, campaignNowMs) === campaignFilter;
    });
  }, [adCampaigns, campaignFilter, campaignNowMs]);

  // Manual Screen Designer form state
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [gfxMode, setGfxMode] = useState<OnAirGraphicMode>('lower_third');
  const [gfxBadge, setGfxBadge] = useState('SPONSORED');
  const [gfxTitle, setGfxTitle] = useState('Book Kaaro TV Network Live Special');
  const [gfxSubtitle, setGfxSubtitle] = useState('Learn • Entertain • Enjoy — 24/7 uninterrupted linear broadcast.');
  const [gfxAdvertiser, setGfxAdvertiser] = useState('Book Kaaro Sponsor');
  const [gfxPromoCode, setGfxPromoCode] = useState('');
  const [gfxCtaText, setGfxCtaText] = useState('Learn More');
  const [gfxCtaUrl, setGfxCtaUrl] = useState('');
  const [gfxMediaUrl, setGfxMediaUrl] = useState('');
  const [gfxMediaType, setGfxMediaType] = useState<'image' | 'video' | 'none'>('none');
  const [gfxAccent, setGfxAccent] = useState<OnAirGraphicOverlay['accentColor']>('amber');
  const [gfxDuration, setGfxDuration] = useState<number>(20);
  const [gfxHold, setGfxHold] = useState<boolean>(false);
  const [gfxTargetChannels, setGfxTargetChannels] = useState<string[]>(['ALL']);
  const gfxFileInputRef = useRef<HTMLInputElement>(null);

  const toggleAdEngineTargetChannel = (channelId: string) => {
    const current =
      adEngineConfig.targetChannelIds && adEngineConfig.targetChannelIds.length > 0
        ? adEngineConfig.targetChannelIds
        : ['ALL'];
    if (channelId === 'ALL') {
      updateAdEngineConfig({ targetChannelIds: ['ALL'] });
      return;
    }
    const base = current.filter((id) => id !== 'ALL');
    const next = base.includes(channelId)
      ? base.filter((id) => id !== channelId)
      : [...base, channelId];
    updateAdEngineConfig({ targetChannelIds: next.length > 0 ? next : ['ALL'] });
  };

  const toggleGfxTargetChannel = (channelId: string) => {
    if (channelId === 'ALL') {
      setGfxTargetChannels(['ALL']);
      return;
    }
    setGfxTargetChannels((prev) => {
      const base = prev.filter((id) => id !== 'ALL');
      const next = base.includes(channelId)
        ? base.filter((id) => id !== channelId)
        : [...base, channelId];
      return next.length > 0 ? next : ['ALL'];
    });
  };

  // Channel Logo & Network Branding refs/state
  const logoFileInputRef = useRef<HTMLInputElement>(null);
  const networkLogoFileInputRef = useRef<HTMLInputElement>(null);
  const [brandingSavedNotice, setBrandingSavedNotice] = useState<string | null>(null);
  const [isSavingBranding, setIsSavingBranding] = useState<boolean>(false);

  // Channel Log filters & manual note
  const [logFilter, setLogFilter] = useState<'ALL' | TvChannelLogEventType>('ALL');
  const [logSearch, setLogSearch] = useState('');
  const [copiedLogJson, setCopiedLogJson] = useState(false);
  const [manualNoteText, setManualNoteText] = useState('');

  const filteredLogs = useMemo(() => {
    return tvChannelLogs.filter((entry) => {
      if (logFilter !== 'ALL' && entry.eventType !== logFilter) return false;
      if (logSearch.trim()) {
        const q = logSearch.trim().toLowerCase();
        return (
          entry.title.toLowerCase().includes(q) ||
          entry.advertiserOrSource.toLowerCase().includes(q) ||
          entry.houseId.toLowerCase().includes(q) ||
          entry.callSign.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tvChannelLogs, logFilter, logSearch]);

  const previewOverlayDraft: OnAirGraphicOverlay = useMemo(
    () => ({
      id: 'preview-draft',
      isActive: true,
      mode: gfxMode,
      badgeLabel: gfxBadge || 'ON AIR',
      title: gfxTitle || 'Preview Graphic Title',
      subtitle: gfxSubtitle,
      advertiser: gfxAdvertiser,
      promoCode: gfxPromoCode || undefined,
      ctaText: gfxCtaText || undefined,
      ctaUrl: gfxCtaUrl || undefined,
      mediaUrl: gfxMediaUrl || undefined,
      mediaType: gfxMediaUrl ? gfxMediaType : 'none',
      accentColor: gfxAccent,
      durationSeconds: gfxHold ? 0 : gfxDuration,
      timeRemainingSeconds: gfxHold ? 0 : gfxDuration,
      holdIndefinitely: gfxHold,
      triggeredBy: 'manual',
      startedAt: Date.now(),
      targetChannelIds: gfxTargetChannels,
    }),
    [
      gfxAccent,
      gfxAdvertiser,
      gfxBadge,
      gfxCtaText,
      gfxCtaUrl,
      gfxDuration,
      gfxHold,
      gfxMediaType,
      gfxMediaUrl,
      gfxMode,
      gfxPromoCode,
      gfxSubtitle,
      gfxTargetChannels,
      gfxTitle,
    ]
  );

  const handleUploadSpotFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!spotTitle) setSpotTitle(file.name.replace(/\.[^.]+$/, ''));
    if (!spotAdvertiser) setSpotAdvertiser('Station Sponsor');

    setSpotUploadError(null);
    setIsUploadingSpot(true);
    try {
      const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(file.name);
      const formData = new FormData();
      formData.append(isImage ? 'image' : 'video', file);
      const res = await fetch(isImage ? '/api/upload-image' : '/api/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json().catch(() => null);
      const uploadedUrl = data?.streamUrl || data?.imageUrl;
      if (res.ok && uploadedUrl) {
        setSpotUrl(uploadedUrl);
        if (data?.thumbnailUrl || (isImage && uploadedUrl)) {
          setSpotThumbnailUrl(data.thumbnailUrl || uploadedUrl);
        }
        if (data?.duration && Number.isFinite(Number(data.duration))) {
          setSpotDuration(Math.max(5, Math.min(180, Math.round(Number(data.duration)))));
        }
        return;
      }
      setSpotUploadError(data?.error || `Upload failed (HTTP ${res.status}). Check file format or paste a direct URL.`);
    } catch (err: any) {
      setSpotUploadError(err?.message || 'Upload failed. Check server connection or paste a direct URL.');
    } finally {
      setIsUploadingSpot(false);
    }
  };

  const resetSpotForm = () => {
    setEditingAdId(null);
    setSpotTitle('');
    setSpotAdvertiser('');
    setSpotCategory('business');
    setSpotUrl('');
    setSpotDuration(15);
    setSpotThumbnailUrl('');
    setSpotCtaText('Visit Sponsor');
    setSpotCtaUrl('https://cloud.google.com/ai');
    setSpotDescription('');
    setSpotUploadError(null);
  };

  const handleStartEditSpot = (ad: AdCreative) => {
    setEditingAdId(ad.id);
    setSpotTitle(ad.title);
    setSpotAdvertiser(ad.advertiser);
    setSpotCategory(ad.category);
    setSpotUrl(ad.videoUrl);
    setSpotDuration(ad.durationSeconds || 15);
    setSpotThumbnailUrl(ad.thumbnailUrl || '');
    setSpotCtaText(ad.callToActionText || 'Learn More');
    setSpotCtaUrl(ad.callToActionUrl || '');
    setSpotDescription(ad.description || '');
    setSpotUploadError(null);
    setShowAddSpotForm(true);
  };

  const handleDeleteSpot = (id: string) => {
    if (pendingDeleteAdId !== id) {
      setPendingDeleteAdId(id);
      setTimeout(() => {
        setPendingDeleteAdId((cur) => (cur === id ? null : cur));
      }, 3500);
      return;
    }
    setPendingDeleteAdId(null);
    if (editingAdId === id) {
      resetSpotForm();
      setShowAddSpotForm(false);
    }
    deleteAdCreative(id);
  };

  const handleCreateCustomSpot = (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploadingSpot) return;
    if (!spotTitle.trim() || !spotUrl.trim()) {
      setSpotUploadError('Please enter a Spot Title and Media URL (or upload an MP4/Image file).');
      return;
    }
    const cleanMediaUrl = spotUrl.trim();
    const isImageMedia =
      cleanMediaUrl.startsWith('/api/media/image/') ||
      cleanMediaUrl.startsWith('data:image/') ||
      /\.(png|jpe?g|webp|gif|svg|avif)(\?.*)?$/i.test(cleanMediaUrl);
    const cleanThumbUrl = spotThumbnailUrl.trim() || (isImageMedia ? cleanMediaUrl : '/ads/ad_google_cloud.png');

    if (editingAdId) {
      updateAdCreative(editingAdId, {
        title: spotTitle.trim(),
        advertiser: spotAdvertiser.trim() || 'Station Sponsor',
        category: spotCategory,
        durationSeconds: Math.max(5, Math.min(180, Number(spotDuration) || 15)),
        videoUrl: cleanMediaUrl,
        thumbnailUrl: cleanThumbUrl,
        callToActionUrl: spotCtaUrl.trim() || 'https://cloud.google.com/ai',
        callToActionText: spotCtaText.trim() || 'Learn More',
        description: spotDescription.trim() || 'Commercial spot configured in Master Control Ad Engine.',
      });
    } else {
      addCustomAdCreative({
        id: `custom-spot-${Date.now()}`,
        title: spotTitle.trim(),
        advertiser: spotAdvertiser.trim() || 'Station Sponsor',
        category: spotCategory,
        durationSeconds: Math.max(5, Math.min(180, Number(spotDuration) || 15)),
        videoUrl: cleanMediaUrl,
        thumbnailUrl: cleanThumbUrl,
        callToActionUrl: spotCtaUrl.trim() || 'https://cloud.google.com/ai',
        callToActionText: spotCtaText.trim() || 'Visit Sponsor',
        description: spotDescription.trim() || 'Custom commercial spot ingested in Master Control Ad Engine.',
        isCustom: true,
      });
    }
    resetSpotForm();
    setShowAddSpotForm(false);
  };

  const handleUploadGraphicMedia = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVideo = file.type.startsWith('video/');
    setGfxMediaType(isVideo ? 'video' : 'image');
    try {
      const formData = new FormData();
      formData.append(isVideo ? 'video' : 'image', file);
      const res = await fetch(isVideo ? '/api/upload' : '/api/upload-image', {
        method: 'POST',
        body: formData,
      });
      if (res.ok) {
        const data = await res.json();
        const uploadedUrl = data?.streamUrl || data?.imageUrl;
        if (uploadedUrl) {
          setGfxMediaUrl(uploadedUrl);
          return;
        }
      }
    } catch {}

    if (!isVideo) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setGfxMediaUrl(reader.result);
          setGfxMediaType('image');
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleUploadChannelLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const formData = new FormData();
      formData.append('image', file);
      const res = await fetch('/api/upload-image', { method: 'POST', body: formData });
      if (res.ok) {
        const data = await res.json();
        if (data?.imageUrl) {
          updateChannelLogo({ logoImageUrl: data.imageUrl, enabled: true });
          return;
        }
      }
    } catch {}
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateChannelLogo({ logoImageUrl: reader.result, enabled: true });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleUploadOverallNetworkLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const formData = new FormData();
      formData.append('image', file);
      const res = await fetch('/api/upload-image', { method: 'POST', body: formData });
      if (res.ok) {
        const data = await res.json();
        if (data?.imageUrl) {
          updateNetworkBranding({ networkLogoUrl: data.imageUrl });
          setBrandingSavedNotice('Updated overall TV network logo');
          setTimeout(() => setBrandingSavedNotice(null), 2500);
          return;
        }
      }
    } catch {}
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateNetworkBranding({ networkLogoUrl: reader.result });
        setBrandingSavedNotice('Updated overall TV network logo');
        setTimeout(() => setBrandingSavedNotice(null), 2500);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleUploadSpecificChannelLogo = async (channelId: string, file?: File) => {
    if (!file) return;
    try {
      const formData = new FormData();
      formData.append('image', file);
      const res = await fetch('/api/upload-image', { method: 'POST', body: formData });
      if (res.ok) {
        const data = await res.json();
        if (data?.imageUrl) {
          updateChannelDetails(channelId, { logoUrl: data.imageUrl });
          setBrandingSavedNotice(`Saved updated logo for ${channelId}`);
          setTimeout(() => setBrandingSavedNotice(null), 2500);
          return;
        }
      }
    } catch {}
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateChannelDetails(channelId, { logoUrl: reader.result });
        setBrandingSavedNotice(`Saved updated logo for ${channelId}`);
        setTimeout(() => setBrandingSavedNotice(null), 2500);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveAllNetworkBranding = async () => {
    setIsSavingBranding(true);
    try {
      await saveAllNetworkBrandingToCloud();
      setBrandingSavedNotice('Saved overall TV Network logo & all 4 channels!');
      setTimeout(() => setBrandingSavedNotice(null), 3200);
    } finally {
      setIsSavingBranding(false);
    }
  };

  const handleTakeManualOnAir = () => {
    if (!gfxTitle.trim()) return;
    triggerOnAirGraphic(
      {
        mode: gfxMode,
        badgeLabel: gfxBadge.trim() || 'ON AIR',
        title: gfxTitle.trim(),
        subtitle: gfxSubtitle.trim() || undefined,
        advertiser: gfxAdvertiser.trim() || undefined,
        promoCode: gfxPromoCode.trim() || undefined,
        ctaText: gfxCtaText.trim() || undefined,
        ctaUrl: gfxCtaUrl.trim() || undefined,
        mediaUrl: gfxMediaUrl.trim() || undefined,
        mediaType: gfxMediaUrl.trim() ? (gfxMediaType === 'none' ? 'image' : gfxMediaType) : 'none',
        accentColor: gfxAccent,
        durationSeconds: gfxHold ? 0 : gfxDuration,
        holdIndefinitely: gfxHold,
        targetChannelIds: gfxTargetChannels,
      },
      'manual'
    );
  };

  const handleSavePreset = (asNew: boolean = false) => {
    if (!gfxTitle.trim()) return;
    const payload = {
      name: gfxTitle.trim().slice(0, 34),
      mode: gfxMode,
      badgeLabel: gfxBadge.trim() || 'ON AIR',
      title: gfxTitle.trim(),
      subtitle: gfxSubtitle.trim() || undefined,
      advertiser: gfxAdvertiser.trim() || undefined,
      promoCode: gfxPromoCode.trim() || undefined,
      ctaText: gfxCtaText.trim() || undefined,
      ctaUrl: gfxCtaUrl.trim() || undefined,
      mediaUrl: gfxMediaUrl.trim() || undefined,
      mediaType: gfxMediaUrl.trim() ? (gfxMediaType === 'none' ? 'image' : gfxMediaType) : ('none' as const),
      accentColor: gfxAccent,
      durationSeconds: gfxHold ? 0 : gfxDuration,
      holdIndefinitely: gfxHold,
    };
    if (editingPresetId && !asNew) {
      updateOnAirPreset(editingPresetId, payload);
      setEditingPresetId(null);
    } else {
      addOnAirPreset(payload);
      setEditingPresetId(null);
    }
  };

  const handleStartEditPreset = (preset: (typeof onAirPresets)[number]) => {
    setEditingPresetId(preset.id);
    setGfxMode(preset.mode);
    setGfxBadge(preset.badgeLabel || 'ON AIR');
    setGfxTitle(preset.title || '');
    setGfxSubtitle(preset.subtitle || '');
    setGfxAdvertiser(preset.advertiser || '');
    setGfxPromoCode(preset.promoCode || '');
    setGfxCtaText(preset.ctaText || '');
    setGfxCtaUrl(preset.ctaUrl || '');
    setGfxMediaUrl(preset.mediaUrl || '');
    setGfxMediaType(preset.mediaType || (preset.mediaUrl ? 'image' : 'none'));
    setGfxAccent(preset.accentColor || 'amber');
    setGfxDuration(preset.durationSeconds || 20);
    setGfxHold(Boolean(preset.holdIndefinitely));
  };

  const handleExportLogCsv = () => {
    const headers = ['Timecode', 'Timestamp_ISO', 'Channel', 'CallSign', 'HouseID', 'Type', 'Title', 'Advertiser_Source', 'Duration_Sec', 'Trigger', 'Status', 'Notes'];
    const rows = tvChannelLogs.map((r) => [
      r.timecode,
      new Date(r.timestamp).toISOString(),
      `CH ${r.channelNumber}`,
      r.callSign,
      r.houseId,
      r.eventType,
      `"${(r.title || '').replace(/"/g, '""')}"`,
      `"${(r.advertiserOrSource || '').replace(/"/g, '""')}"`,
      r.durationSeconds,
      r.triggerSource,
      r.status,
      `"${(r.notes || '').replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bookkaaro_tv_channel_log_${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopyLogJson = () => {
    navigator.clipboard.writeText(JSON.stringify(tvChannelLogs, null, 2));
    setCopiedLogJson(true);
    setTimeout(() => setCopiedLogJson(false), 2000);
  };

  const formatMmSs = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div
      className={
        compactFloating
          ? 'bg-slate-950 text-slate-100'
          : 'bg-slate-950 border border-slate-800 rounded-xl overflow-hidden shadow-2xl text-slate-100'
      }
    >
      {/* =================================================================== */}
      {/* MASTER CONTROL HEADER STRIP                                         */}
      {/* =================================================================== */}
      <div
        className={`${
          compactFloating ? 'px-4 py-3' : 'px-4 sm:px-6 py-4'
        } bg-[#090d16] border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3`}
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-red-600/20 border border-red-500/40 flex items-center justify-center shrink-0">
            <Tv className="w-5 h-5 text-red-400" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white tracking-tight">
              Master Control Ad Engine, Screen Graphics &amp; Channel Log
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              <span>CH {activeChannel.channelNumber} · {activeChannel.callSign}</span>
              <span aria-hidden="true">/</span>
              <span className={adEngineConfig.enabled ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
                Ad Engine: {adEngineConfig.enabled ? `Armed (${formatMmSs(nextBreakSecondsLeft)})` : 'Standby'}
              </span>
              <span aria-hidden="true">/</span>
              <span className={channelLogo.enabled ? 'text-blue-300' : 'text-slate-500'}>
                Bug: {channelLogo.enabled ? `${channelLogo.logoText} (${channelLogo.position})` : 'Hidden'}
              </span>
            </div>
          </div>
        </div>

        {/* Live On-Air Tally Actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onAirGraphic?.isActive && (
            <button
              type="button"
              onClick={takeGraphicOffAir}
              className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5 fill-white" />
              <span>
                Take Graphic Off Air (
                {onAirGraphic.holdIndefinitely ? 'HOLD' : `${onAirGraphic.timeRemainingSeconds}s`})
              </span>
            </button>
          )}

          {playout.activeAdBreak && (
            <button
              type="button"
              onClick={() => playout.skipAdBreak()}
              className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>End Commercial ({playout.adTimeRemainingSeconds}s)</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => fireAdEngineSpotNow()}
            className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Air Next Ad Now</span>
          </button>

          <button
            type="button"
            onClick={() => updateAdEngineConfig({ enabled: !adEngineConfig.enabled })}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap flex items-center gap-1.5 ${
              adEngineConfig.enabled
                ? 'bg-emerald-600 border-emerald-500 text-white'
                : 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>{adEngineConfig.enabled ? 'Auto Engine: ON' : 'Start Auto Ad Engine'}</span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white transition-colors"
              title="Close Floating Studio Panel"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* =================================================================== */}
      {/* SUB-NAVIGATION TABS                                                 */}
      {/* =================================================================== */}
      <div className="px-4 sm:px-6 pt-3 bg-slate-950 border-b border-slate-800 flex items-center gap-1 overflow-x-auto">
        {[
          { id: 'engine', label: '01. Ad Rotation Engine', icon: Zap },
          { id: 'manual', label: '02. Manual On-Screen Designer', icon: Sparkles },
          { id: 'logo', label: '03. TV / Channel Logo (Bug)', icon: Tv },
          { id: 'log', label: `04. TV Channel Log (${tvChannelLogs.length})`, icon: FileSpreadsheet },
          { id: 'analytics', label: '05. Session Analytics', icon: PieChart },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as any)}
              className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                active
                  ? 'border-red-500 text-white bg-slate-900/70 rounded-t-lg'
                  : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-900/40 rounded-t-lg'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-red-400' : 'text-slate-400'}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* =================================================================== */}
      {/* TAB BODY                                                            */}
      {/* =================================================================== */}
      <div className="p-4 sm:p-6">
        {/* ----------------------------------------------------------------- */}
        {/* TAB 1: AUTOMATED AD ENGINE & SPOT QUEUE                           */}
        {/* ----------------------------------------------------------------- */}
        {subTab === 'engine' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Scheduler Settings */}
              <div className="lg:col-span-5 bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Automated Break Scheduler</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Automatically inserts commercials or sponsor frames on live channel
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateAdEngineConfig({ enabled: !adEngineConfig.enabled })}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      adEngineConfig.enabled
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {adEngineConfig.enabled ? 'ARMED' : 'OFF'}
                  </button>
                </div>

                {/* Live Engine Status Bar */}
                <div className="grid grid-cols-3 gap-2 bg-slate-950 border border-slate-800 rounded-lg p-3 text-xs font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Next Spot</div>
                    <div className="text-sm font-bold text-white mt-0.5">
                      {adEngineConfig.enabled ? formatMmSs(nextBreakSecondsLeft) : '--:--'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Spots Aired</div>
                    <div className="text-sm font-bold text-amber-300 mt-0.5">{adEngineConfig.totalSpotsAired}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Queue Size</div>
                    <div className="text-sm font-bold text-emerald-400 mt-0.5">{adInventory.length}</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-400 font-medium mb-1">Break Interval</label>
                    <select
                      value={adEngineConfig.intervalMinutes}
                      onChange={(e) => updateAdEngineConfig({ intervalMinutes: parseFloat(e.target.value) })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-blue-500"
                    >
                      <option value={0.5}>Every 30 sec (Demo)</option>
                      <option value={1}>Every 1 minute</option>
                      <option value={2}>Every 2 minutes</option>
                      <option value={5}>Every 5 minutes</option>
                      <option value={10}>Every 10 minutes</option>
                      <option value={15}>Every 15 minutes</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-400 font-medium mb-1">Spot Duration</label>
                    <select
                      value={adEngineConfig.defaultDurationSeconds}
                      onChange={(e) => updateAdEngineConfig({ defaultDurationSeconds: Number(e.target.value) })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-blue-500"
                    >
                      <option value={10}>10 Seconds</option>
                      <option value={15}>15 Seconds</option>
                      <option value={20}>20 Seconds</option>
                      <option value={30}>30 Seconds</option>
                      <option value={60}>60 Seconds</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-400 font-medium mb-1">Broadcast Ad Style</label>
                      <select
                        value={adEngineConfig.defaultDisplayMode}
                        onChange={(e) =>
                          updateAdEngineConfig({
                            defaultDisplayMode: e.target.value as AdCampaignDisplayMode,
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-blue-500"
                      >
                        {DISPLAY_MODE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                  </div>

                  <div>
                    <label className="block text-slate-400 font-medium mb-1">Spot Rotation</label>
                    <select
                      value={adEngineConfig.rotationMode}
                      onChange={(e) => updateAdEngineConfig({ rotationMode: e.target.value as any })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-blue-500"
                    >
                      <option value="sequential">Sequential Playlist</option>
                      <option value="random">Shuffle Rotation</option>
                      <option value="selected_only">Pinned Spot Only</option>
                    </select>
                  </div>
                </div>

                {/* Target Channel Scope for Auto Ad Engine & Quick Spot Air */}
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between text-slate-400 font-medium">
                    <span>Target Channels</span>
                    <span className="font-mono text-[10px] text-amber-300">
                      {!adEngineConfig.targetChannelIds || adEngineConfig.targetChannelIds.includes('ALL')
                        ? 'All Channels'
                        : `${adEngineConfig.targetChannelIds.length} selected`}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleAdEngineTargetChannel('ALL')}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                        !adEngineConfig.targetChannelIds || adEngineConfig.targetChannelIds.includes('ALL')
                          ? 'bg-blue-600 text-white border-blue-500'
                          : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                      }`}
                    >
                      All Channels
                    </button>
                    {channels.slice(0, 10).map((ch) => {
                      const active =
                        !(adEngineConfig.targetChannelIds || ['ALL']).includes('ALL') &&
                        (adEngineConfig.targetChannelIds || []).includes(ch.channelId);
                      return (
                        <button
                          key={ch.channelId}
                          type="button"
                          onClick={() => toggleAdEngineTargetChannel(ch.channelId)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold font-mono border transition-colors ${
                            active
                              ? 'bg-amber-600 text-slate-950 border-amber-500 font-bold'
                              : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          CH {ch.channelNumber}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-lg px-3 py-2.5 text-xs cursor-pointer">
                  <span className="text-slate-300">Show 5-second on-screen Pre-Break countdown cue</span>
                  <input
                    type="checkbox"
                    checked={adEngineConfig.showPreBreakCountdown}
                    onChange={(e) => updateAdEngineConfig({ showPreBreakCountdown: e.target.checked })}
                    className="accent-amber-500 w-4 h-4"
                  />
                </label>

                <button
                  type="button"
                  disabled={adInventory.length === 0}
                  onClick={() => fireAdEngineSpotNow()}
                  className="w-full py-2.5 px-4 bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs rounded-lg flex items-center justify-center gap-2 transition-colors"
                >
                  <Play className="w-3.5 h-3.5 fill-white" />
                  <span>
                    {adInventory.length === 0
                      ? 'Add or Restore an Ad Spot First'
                      : 'Take Next Scheduled Ad On Air Now'}
                  </span>
                </button>
              </div>

              {/* Ad Spot Inventory & Custom Spot Ingest */}
              <div className="lg:col-span-7 bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Commercial Spot Playlist</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Select active ad spot, edit creative details, delete spots, or fire directly on air
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {VERIFIED_AD_INVENTORY.some((def) => !adInventory.some((a) => a.id === def.id)) && (
                      <button
                        type="button"
                        onClick={() => restoreDefaultAds()}
                        className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                        <span>Restore Defaults</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (showAddSpotForm) {
                          resetSpotForm();
                          setShowAddSpotForm(false);
                        } else {
                          resetSpotForm();
                          setShowAddSpotForm(true);
                        }
                      }}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                    >
                      {showAddSpotForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                      <span>{showAddSpotForm ? 'Close Form' : 'Add Ad Spot'}</span>
                    </button>
                  </div>
                </div>

                {showAddSpotForm && (
                  <form
                    onSubmit={handleCreateCustomSpot}
                    className="bg-slate-950 border border-slate-800 rounded-lg p-3.5 space-y-3 text-xs"
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                      <span className="font-bold text-white">
                        {editingAdId ? 'Edit Commercial Ad Spot' : 'Add New Commercial Ad Spot'}
                      </span>
                      {editingAdId && (
                        <button
                          type="button"
                          onClick={() => {
                            resetSpotForm();
                            setShowAddSpotForm(false);
                          }}
                          className="text-slate-400 hover:text-white text-[11px] flex items-center gap-1"
                        >
                          <X className="w-3 h-3" />
                          <span>Cancel Edit</span>
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-slate-400 mb-1">Spot Title</label>
                        <input
                          type="text"
                          required
                          value={spotTitle}
                          onChange={(e) => setSpotTitle(e.target.value)}
                          placeholder="e.g. Summer Mega Sale 15s"
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-400 mb-1">Category</label>
                        <select
                          value={spotCategory}
                          onChange={(e) => setSpotCategory(e.target.value as AdCreative['category'])}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white"
                        >
                          <option value="business">Business</option>
                          <option value="tech">Tech & AI</option>
                          <option value="sports">Sports</option>
                          <option value="automotive">Automotive</option>
                          <option value="luxury">Luxury</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-slate-400 mb-1">Advertiser / Sponsor</label>
                        <input
                          type="text"
                          value={spotAdvertiser}
                          onChange={(e) => setSpotAdvertiser(e.target.value)}
                          placeholder="e.g. Acme Retail"
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-400 mb-1">Thumbnail Image URL (Optional)</label>
                        <input
                          type="text"
                          value={spotThumbnailUrl}
                          onChange={(e) => setSpotThumbnailUrl(e.target.value)}
                          placeholder="/ads/ad_google_cloud.png or https://..."
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono text-[11px]"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                      <div className="sm:col-span-2">
                        <label className="block text-slate-400 mb-1">Ad Media URL (MP4 / HLS / Image) or Upload File</label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            required
                            value={spotUrl}
                            onChange={(e) => setSpotUrl(e.target.value)}
                            placeholder="/ads/ad_google_cloud.mp4, banner.png, or https://..."
                            className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono text-[11px]"
                          />
                          <input
                            ref={spotFileInputRef}
                            type="file"
                            accept="video/*,image/*"
                            onChange={handleUploadSpotFile}
                            className="hidden"
                          />
                          <button
                            type="button"
                            disabled={isUploadingSpot}
                            onClick={() => spotFileInputRef.current?.click()}
                            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-60 border border-slate-700 text-slate-200 rounded-lg flex items-center gap-1 whitespace-nowrap"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>{isUploadingSpot ? 'Uploading...' : 'Video / Image'}</span>
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-slate-400 mb-1">Duration (sec)</label>
                        <input
                          type="number"
                          min={5}
                          max={180}
                          value={spotDuration}
                          onChange={(e) => setSpotDuration(Number(e.target.value))}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono tabular-nums"
                        />
                      </div>
                    </div>
                    {spotUploadError && (
                      <div className="p-2.5 rounded-lg bg-red-950/60 border border-red-700/70 text-xs text-red-200">
                        {spotUploadError}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-slate-400 mb-1">CTA Button Text (Optional)</label>
                        <input
                          type="text"
                          value={spotCtaText}
                          onChange={(e) => setSpotCtaText(e.target.value)}
                          placeholder="e.g. Learn More"
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-400 mb-1">CTA Target URL (Optional)</label>
                        <input
                          type="text"
                          value={spotCtaUrl}
                          onChange={(e) => setSpotCtaUrl(e.target.value)}
                          placeholder="https://..."
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono text-[11px]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Description / Sponsor Note (Optional)</label>
                      <input
                        type="text"
                        value={spotDescription}
                        onChange={(e) => setSpotDescription(e.target.value)}
                        placeholder="Short description of the commercial break creative"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          resetSpotForm();
                          setShowAddSpotForm(false);
                        }}
                        className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold rounded-lg"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isUploadingSpot}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold rounded-lg"
                      >
                        {isUploadingSpot ? 'Uploading Media...' : editingAdId ? 'Save Ad Changes' : 'Save Spot to Queue'}
                      </button>
                    </div>
                  </form>
                )}

                {adInventory.length === 0 ? (
                  <div className="p-6 rounded-lg border border-slate-800 bg-slate-950 text-center space-y-3">
                    <div className="text-xs font-semibold text-white">No commercial spots in playlist</div>
                    <p className="text-xs text-slate-400">
                      Add a custom MP4/HLS commercial spot or restore the verified default network spots.
                    </p>
                    <div className="flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          resetSpotForm();
                          setShowAddSpotForm(true);
                        }}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg"
                      >
                        Add Ad Spot
                      </button>
                      <button
                        type="button"
                        onClick={() => restoreDefaultAds()}
                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-lg border border-slate-700"
                      >
                        Restore Default Spots
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                    {adInventory.map((ad, idx) => {
                      const isSelected = ad.id === selectedAdCreativeId;
                      const isEditing = editingAdId === ad.id;
                      const isConfirmDelete = pendingDeleteAdId === ad.id;
                      return (
                        <div
                          key={ad.id}
                          className={`p-3 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                            isEditing
                              ? 'bg-blue-950/25 border-blue-500/70'
                              : isSelected
                              ? 'bg-amber-950/20 border-amber-500/60'
                              : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                #{String(idx + 1).padStart(2, '0')}
                              </span>
                              <span className="font-bold text-white truncate">{ad.title}</span>
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-1 font-mono tabular-nums">
                              <span className="text-amber-300">{ad.advertiser}</span>
                              <span aria-hidden="true">·</span>
                              <span>{ad.durationSeconds}s</span>
                              <span aria-hidden="true">·</span>
                              <span>{ad.category}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setSelectedAdCreativeId(ad.id)}
                              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap ${
                                isSelected
                                  ? 'bg-amber-500 text-slate-950 border-amber-400'
                                  : 'bg-slate-900 text-slate-300 border-slate-700 hover:text-white'
                              }`}
                            >
                              {isSelected ? 'Selected' : 'Select'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedAdCreativeId(ad.id);
                                injectScte35Cue({
                                  durationSeconds: ad.durationSeconds || 15,
                                  commandType: 'splice_insert',
                                  segmentationType: '0x34_provider_ad_start',
                                  segmentationTypeName: `Manual Spot Break (${ad.advertiser})`,
                                  adCreativeUrl: ad.videoUrl,
                                  adTitle: ad.title,
                                  advertiser: ad.advertiser,
                                  callToActionUrl: ad.callToActionUrl,
                                  callToActionText: ad.callToActionText,
                                  thumbnailUrl: ad.thumbnailUrl,
                                  targetChannelIds:
                                    adEngineConfig.targetChannelIds && adEngineConfig.targetChannelIds.length > 0
                                      ? adEngineConfig.targetChannelIds
                                      : ['ALL'],
                                });
                                addTvChannelLog({
                                  eventType: 'AD_BREAK',
                                  houseId: `COM-${100 + idx}`,
                                  title: ad.title,
                                  advertiserOrSource: ad.advertiser,
                                  durationSeconds: ad.durationSeconds || 15,
                                  triggerSource: 'MANUAL TAKE',
                                  status: 'ON AIR',
                                  notes: 'FULL-SCREEN COMMERCIAL SPOT',
                                  replayPayload: {
                                    kind: 'ad_break',
                                    durationSeconds: ad.durationSeconds || 15,
                                    adCreativeUrl: ad.videoUrl,
                                    adTitle: ad.title,
                                    advertiser: ad.advertiser,
                                    callToActionUrl: ad.callToActionUrl,
                                    callToActionText: ad.callToActionText,
                                    thumbnailUrl: ad.thumbnailUrl,
                                  },
                                });
                              }}
                              className="px-2.5 py-1.5 rounded-md text-xs font-bold bg-red-600 hover:bg-red-500 text-white flex items-center gap-1 whitespace-nowrap"
                            >
                              <Play className="w-3 h-3 fill-white" />
                              <span>Air Ad</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStartEditSpot(ad)}
                              className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white transition-colors"
                              title="Edit commercial spot"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSpot(ad.id)}
                              className={`px-2 py-1.5 rounded-md border text-xs font-semibold flex items-center gap-1 transition-colors whitespace-nowrap ${
                                isConfirmDelete
                                  ? 'bg-red-600 border-red-500 text-white'
                                  : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-red-400 hover:border-red-800/60'
                              }`}
                              title={isConfirmDelete ? 'Click again to confirm deletion' : 'Delete commercial spot'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              {isConfirmDelete && <span>Confirm</span>}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* ============================================================= */}
            {/* SCHEDULED AD CAMPAIGNS (START/END WINDOW AUTOMATION)          */}
            {/* ============================================================= */}
            <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-amber-400" />
                    <h3 className="text-sm font-bold text-white">Scheduled Ad Campaigns</h3>
                    <span className="text-xs font-mono text-emerald-400 tabular-nums">
                      · {campaignCounts.active} Active Now · {campaignCounts.scheduled} Upcoming
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Schedule commercials or sponsor overlays with exact start and end times for automatic linear playout triggering
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Status Filter Tabs */}
                  <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg text-xs">
                    {[
                      { id: 'all', label: `All (${campaignCounts.all})` },
                      { id: 'active', label: `Active (${campaignCounts.active})` },
                      { id: 'scheduled', label: `Upcoming (${campaignCounts.scheduled})` },
                      { id: 'paused', label: `Paused (${campaignCounts.paused})` },
                      { id: 'completed', label: `Ended (${campaignCounts.completed})` },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setCampaignFilter(tab.id as any)}
                        className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          campaignFilter === tab.id
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={adInventory.length === 0}
                    onClick={() => {
                      if (showCampaignForm) {
                        resetCampaignForm();
                        setShowCampaignForm(false);
                      } else {
                        resetCampaignForm();
                        setShowCampaignForm(true);
                      }
                    }}
                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {showCampaignForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{showCampaignForm ? 'Close Form' : 'Schedule Campaign'}</span>
                  </button>
                </div>
              </div>

              {showCampaignForm && (
                <form
                  onSubmit={handleSaveCampaign}
                  className="bg-slate-950 border border-slate-800 rounded-lg p-4 space-y-4 text-xs"
                >
                  <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                    <span className="font-bold text-white">
                      {editingCampaignId ? 'Edit Scheduled Ad Campaign' : 'New Scheduled Ad Campaign'}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-400 mr-1">Quick Window:</span>
                      {[
                        { label: 'Start Now · 10m', startOffset: 0, len: 10 },
                        { label: 'In 1m · 15m', startOffset: 1, len: 15 },
                        { label: 'In 5m · 30m', startOffset: 5, len: 30 },
                        { label: 'Next 1 Hour', startOffset: 0, len: 60 },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => applyCampaignPreset(preset.startOffset, preset.len)}
                          className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 whitespace-nowrap"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {campaignError && (
                    <div className="p-2.5 rounded-lg bg-red-950/60 border border-red-700 text-red-200 font-medium">
                      {campaignError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Campaign Name</label>
                      <input
                        type="text"
                        required
                        maxLength={160}
                        value={cmpName}
                        onChange={(e) => {
                          setCmpName(e.target.value);
                          setCampaignError(null);
                        }}
                        placeholder="e.g. Prime-Time Cloud AI Sponsorship"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-amber-500"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Ad Creative Spot</label>
                      <select
                        value={cmpCreativeId}
                        onChange={(e) => {
                          const id = e.target.value;
                          setCmpCreativeId(id);
                          const found = adInventory.find((a) => a.id === id);
                          if (found) setCmpDurationSec(found.durationSeconds || 15);
                        }}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white focus:outline-none focus:border-amber-500"
                      >
                        {adInventory.map((ad) => (
                          <option key={ad.id} value={ad.id}>
                            {ad.advertiser} — {ad.title} ({ad.durationSeconds}s)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Start Date &amp; Time</label>
                      <input
                        type="datetime-local"
                        required
                        value={cmpStartLocal}
                        onChange={(e) => {
                          setCmpStartLocal(e.target.value);
                          setCampaignError(null);
                        }}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono text-[11px] tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-400 font-medium mb-1">End Date &amp; Time</label>
                      <input
                        type="datetime-local"
                        required
                        value={cmpEndLocal}
                        onChange={(e) => {
                          setCmpEndLocal(e.target.value);
                          setCampaignError(null);
                        }}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono text-[11px] tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Display Format</label>
                      <select
                        value={cmpDisplayMode}
                        onChange={(e) => setCmpDisplayMode(e.target.value as AdCampaignDisplayMode)}
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white"
                      >
                        {DISPLAY_MODE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-slate-400 font-medium mb-1">Dur (s)</label>
                        <input
                          type="number"
                          min={5}
                          max={180}
                          value={cmpDurationSec}
                          onChange={(e) => setCmpDurationSec(Number(e.target.value))}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-2 text-white font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-400 font-medium mb-1">Repeat</label>
                        <select
                          value={cmpRepeatMin}
                          onChange={(e) => setCmpRepeatMin(Number(e.target.value))}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-2 text-white font-mono tabular-nums"
                        >
                          <option value={0}>Once</option>
                          <option value={1}>1m</option>
                          <option value={2}>2m</option>
                          <option value={5}>5m</option>
                          <option value={10}>10m</option>
                          <option value={15}>15m</option>
                          <option value={30}>30m</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-slate-400 font-medium mb-1">Priority</label>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={cmpPriority}
                          onChange={(e) => setCmpPriority(Number(e.target.value))}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-2 text-white font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Target Channels Selector */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-slate-400 font-medium">Target Linear Channels</label>
                      <input
                        type="text"
                        value={cmpChannelSearch}
                        onChange={(e) => setCmpChannelSearch(e.target.value)}
                        placeholder="Filter CH # or name..."
                        className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-amber-500 w-44"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 max-h-36 overflow-y-auto pr-1">
                      <button
                        type="button"
                        onClick={() => {
                          setCmpTargetAll(true);
                          setCmpTargetChannels([]);
                        }}
                        className={`px-3 py-1.5 rounded-lg border font-semibold transition-colors whitespace-nowrap ${
                          cmpTargetAll
                            ? 'bg-emerald-600 border-emerald-500 text-white'
                            : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                        }`}
                      >
                        All Linear Channels
                      </button>

                      {channels
                        .filter((ch) => {
                          const q = cmpChannelSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            ch.channelName.toLowerCase().includes(q) ||
                            String(ch.channelNumber).includes(q)
                          );
                        })
                        .map((ch) => {
                        const checked = !cmpTargetAll && cmpTargetChannels.includes(ch.channelId);
                        return (
                          <button
                            key={ch.channelId}
                            type="button"
                            onClick={() => handleToggleTargetChannel(ch.channelId)}
                            className={`px-3 py-1.5 rounded-lg border font-semibold transition-colors whitespace-nowrap ${
                              checked
                                ? 'bg-blue-600 border-blue-500 text-white'
                                : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                            }`}
                          >
                            CH {ch.channelNumber} · {ch.channelName}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
                    <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cmpEnabled}
                        onChange={(e) => setCmpEnabled(e.target.checked)}
                        className="accent-emerald-500 w-4 h-4"
                      />
                      <span>Enable automatic linear playout trigger during active window</span>
                    </label>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          resetCampaignForm();
                          setShowCampaignForm(false);
                        }}
                        className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold rounded-lg"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg"
                      >
                        {editingCampaignId ? 'Save Campaign Changes' : 'Schedule Campaign'}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {filteredCampaigns.length === 0 ? (
                <div className="p-6 rounded-lg border border-slate-800 bg-slate-950 text-center space-y-2.5">
                  <div className="text-xs font-semibold text-white">
                    {adCampaigns.length === 0
                      ? 'No scheduled ad campaigns yet'
                      : `No ${campaignFilter} ad campaigns`}
                  </div>
                  <p className="text-xs text-slate-400">
                    Create a start-and-end campaign window to trigger ads automatically during linear playout without manual intervention.
                  </p>
                  {adCampaigns.length === 0 && adInventory.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        resetCampaignForm();
                        setShowCampaignForm(true);
                      }}
                      className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Schedule First Campaign</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-slate-950 overflow-hidden">
                  {filteredCampaigns.map((c) => {
                    const status = getCampaignRuntimeStatus(c, campaignNowMs);
                    const isConfirmDelete = pendingDeleteCampaignId === c.id;
                    const targetLabel =
                      c.targetChannelIds.length === 0 || c.targetChannelIds.includes('ALL')
                        ? 'All Channels'
                        : c.targetChannelIds
                            .map((id) => {
                              const found = channels.find((ch) => ch.channelId === id);
                              return found ? `CH ${found.channelNumber}` : id;
                            })
                            .join(', ');

                    const statusLabel =
                      status === 'active'
                        ? `Active · Ends in ${formatCampaignCountdown(c.endTime, campaignNowMs)}`
                        : status === 'scheduled'
                        ? `Upcoming · Starts in ${formatCampaignCountdown(c.startTime, campaignNowMs)}`
                        : status === 'paused'
                        ? 'Paused'
                        : 'Ended';

                    const statusColor =
                      status === 'active'
                        ? 'text-emerald-400'
                        : status === 'scheduled'
                        ? 'text-blue-400'
                        : status === 'paused'
                        ? 'text-amber-400'
                        : 'text-slate-500';

                    return (
                      <div
                        key={c.id}
                        className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-900/50 transition-colors"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-white truncate">{c.name}</span>
                            <span aria-hidden="true" className="text-slate-600">·</span>
                            <span className={`font-mono font-semibold tabular-nums flex items-center gap-1 ${statusColor}`}>
                              <Clock className="w-3 h-3" />
                              <span>{statusLabel}</span>
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                            <span className="text-amber-300">{c.advertiser}</span>
                            <span aria-hidden="true">/</span>
                            <span className="truncate max-w-[260px] text-slate-300">{c.adTitle}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {new Date(c.startTime).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}{' '}
                              –{' '}
                              {new Date(c.endTime).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{targetLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span className="text-cyan-300 uppercase">
                              {c.displayMode.replace(/_/g, ' ')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{c.repeatIntervalMinutes > 0 ? `Every ${c.repeatIntervalMinutes}m` : 'Run Once'}</span>
                            <span aria-hidden="true">·</span>
                            <span>{c.durationSeconds}s</span>
                            <span aria-hidden="true">·</span>
                            <span>P{c.priority}</span>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-200">{c.impressionsServed} aired</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          <button
                            type="button"
                            onClick={() => triggerCampaignNow(c.id, 'manual')}
                            className="px-2.5 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-1 whitespace-nowrap"
                          >
                            <Play className="w-3 h-3 fill-white" />
                            <span>Run Now</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => updateAdCampaign(c.id, { enabled: !c.enabled })}
                            className="px-2.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1 whitespace-nowrap"
                          >
                            {c.enabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                            <span>{c.enabled ? 'Pause' : 'Resume'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEditCampaign(c)}
                            className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white"
                            title="Edit campaign"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCampaign(c.id)}
                            className={`px-2 py-1.5 rounded-md border text-xs font-semibold flex items-center gap-1 whitespace-nowrap ${
                              isConfirmDelete
                                ? 'bg-red-600 border-red-500 text-white'
                                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-red-400'
                            }`}
                            title={isConfirmDelete ? 'Click again to delete campaign' : 'Delete campaign'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {isConfirmDelete && <span>Confirm</span>}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* TAB 2: MANUAL ON-SCREEN DESIGNER ("SHOW ANYTHING ON SCREEN")      */}
        {/* ----------------------------------------------------------------- */}
        {subTab === 'manual' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left Form */}
            <div className="xl:col-span-7 bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-white">Manual On-Screen Graphic / Ad Designer</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Display any sponsor card, lower-third chyron, image, video, or breaking slate live on screen
                  </p>
                </div>
              </div>

              {/* Layout Format Selector */}
              <div>
                <label className="block text-xs text-slate-400 font-medium mb-1.5">On-Screen Placement Mode</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {[
                    { id: 'lower_third', label: 'Lower-Third Bar' },
                    { id: 'corner_promo', label: 'Corner Ad / Promo' },
                    { id: 'l_bar', label: 'L-Bar Squeeze' },
                    { id: 'top_banner', label: 'Top Alert Ribbon' },
                    { id: 'center_card', label: 'Center Graphic Card' },
                    { id: 'custom_image', label: 'Custom Image/Video' },
                    { id: 'breaking_slate', label: 'Breaking Slate' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setGfxMode(item.id as OnAirGraphicMode)}
                      className={`px-3 py-2 rounded-lg font-semibold border text-left transition-colors ${
                        gfxMode === item.id
                          ? 'bg-red-600 text-white border-red-500'
                          : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Badge Label</label>
                  <input
                    type="text"
                    value={gfxBadge}
                    onChange={(e) => setGfxBadge(e.target.value)}
                    placeholder="SPONSORED / BREAKING"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-slate-400 mb-1">Main Headline / Ad Title</label>
                  <input
                    type="text"
                    value={gfxTitle}
                    onChange={(e) => setGfxTitle(e.target.value)}
                    placeholder="Enter headline or ad message to show on screen"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Subtitle / Details</label>
                  <input
                    type="text"
                    value={gfxSubtitle}
                    onChange={(e) => setGfxSubtitle(e.target.value)}
                    placeholder="Supporting text or broadcast announcement"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Advertiser / Desk Source</label>
                  <input
                    type="text"
                    value={gfxAdvertiser}
                    onChange={(e) => setGfxAdvertiser(e.target.value)}
                    placeholder="e.g. Book Kaaro News Desk or Sponsor Name"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Promo Code (Optional)</label>
                  <input
                    type="text"
                    value={gfxPromoCode}
                    onChange={(e) => setGfxPromoCode(e.target.value)}
                    placeholder="e.g. BOOKKAARO20"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Button Label (Optional)</label>
                  <input
                    type="text"
                    value={gfxCtaText}
                    onChange={(e) => setGfxCtaText(e.target.value)}
                    placeholder="Learn More"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Link URL (Optional)</label>
                  <input
                    type="text"
                    value={gfxCtaUrl}
                    onChange={(e) => setGfxCtaUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono"
                  />
                </div>
              </div>

              {/* Optional Image or Video Media Upload/URL */}
              <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-blue-400" />
                    <span>Attach Image, Banner, or Video Clip (Optional)</span>
                  </span>
                  {gfxMediaUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setGfxMediaUrl('');
                        setGfxMediaType('none');
                      }}
                      className="text-red-400 hover:text-red-300 text-[11px] font-semibold"
                    >
                      Remove Media
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={gfxMediaUrl}
                    onChange={(e) => {
                      const v = e.target.value;
                      setGfxMediaUrl(v);
                      setGfxMediaType(v.match(/\.(mp4|webm|mov)(\?|$)/i) ? 'video' : v ? 'image' : 'none');
                    }}
                    placeholder="Paste image/GIF/MP4 URL or upload from computer"
                    className="flex-1 min-w-[200px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono text-[11px]"
                  />
                  <input
                    ref={gfxFileInputRef}
                    type="file"
                    accept="image/*,video/*"
                    onChange={handleUploadGraphicMedia}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => gfxFileInputRef.current?.click()}
                    className="px-3 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white rounded-lg flex items-center gap-1.5 font-semibold"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Image / Video</span>
                  </button>
                </div>
              </div>

              {/* Target Channels for Overlay Graphic */}
              <div className="space-y-1.5 text-xs bg-slate-950/70 border border-slate-800 rounded-lg p-3">
                <div className="flex items-center justify-between text-slate-400 font-medium">
                  <span>Target Channels (Where Graphic Appears)</span>
                  <span className="font-mono text-[11px] text-cyan-300">
                    {gfxTargetChannels.includes('ALL') ? 'All Channels' : gfxTargetChannels.join(', ')}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => toggleGfxTargetChannel('ALL')}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                      gfxTargetChannels.includes('ALL')
                        ? 'bg-blue-600 text-white border-blue-500'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                    }`}
                  >
                    All Channels
                  </button>
                  {channels.slice(0, 10).map((ch) => {
                    const active = !gfxTargetChannels.includes('ALL') && gfxTargetChannels.includes(ch.channelId);
                    return (
                      <button
                        key={ch.channelId}
                        type="button"
                        onClick={() => toggleGfxTargetChannel(ch.channelId)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold font-mono border transition-colors ${
                          active
                            ? 'bg-cyan-600 text-white border-cyan-500 font-bold'
                            : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        CH {ch.channelNumber} · {ch.callSign}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Color, Duration, Hold Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-end">
                <div>
                  <label className="block text-slate-400 mb-1">Theme Accent</label>
                  <select
                    value={gfxAccent}
                    onChange={(e) => setGfxAccent(e.target.value as any)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                  >
                    <option value="amber">Broadcast Gold / Amber</option>
                    <option value="red">Breaking News Red</option>
                    <option value="blue">Network Blue</option>
                    <option value="emerald">Sports Emerald</option>
                    <option value="slate">Clean Studio White</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">On-Screen Timer</label>
                  <select
                    disabled={gfxHold}
                    value={gfxDuration}
                    onChange={(e) => setGfxDuration(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white disabled:opacity-40"
                  >
                    <option value={10}>10 Seconds</option>
                    <option value={15}>15 Seconds</option>
                    <option value={20}>20 Seconds</option>
                    <option value={30}>30 Seconds</option>
                    <option value={60}>60 Seconds</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gfxHold}
                    onChange={(e) => setGfxHold(e.target.checked)}
                    className="accent-red-500 w-4 h-4"
                  />
                  <span className="text-slate-200 font-medium">Hold Until Off-Air</span>
                </label>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleTakeManualOnAir}
                  className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-lg flex items-center gap-2 shadow-lg transition-colors whitespace-nowrap"
                >
                  <MonitorPlay className="w-4 h-4" />
                  <span>TAKE ON AIR (SHOW ON CHANNEL)</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSavePreset(false)}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs rounded-lg border border-slate-700 flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <BookmarkPlus className="w-4 h-4 text-blue-400" />
                  <span>{editingPresetId ? 'Update Preset' : 'Save Preset'}</span>
                </button>

                {editingPresetId && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleSavePreset(true)}
                      className="px-3 py-2.5 bg-slate-900 hover:bg-slate-800 text-slate-300 font-semibold text-xs rounded-lg border border-slate-700 whitespace-nowrap"
                    >
                      Save as New
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingPresetId(null)}
                      className="px-3 py-2.5 bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white font-semibold text-xs rounded-lg border border-slate-800 whitespace-nowrap"
                    >
                      Cancel Edit
                    </button>
                  </>
                )}

                {onAirGraphic?.isActive && (
                  <button
                    type="button"
                    onClick={takeGraphicOffAir}
                    className="px-4 py-2.5 bg-slate-900 hover:bg-red-950 text-red-300 border border-red-800/60 font-bold text-xs rounded-lg flex items-center gap-1.5 ml-auto whitespace-nowrap"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Clear Screen</span>
                  </button>
                )}
              </div>
            </div>

            {/* Right: Live Preview + Quick-Fire Saved Presets */}
            <div className="xl:col-span-5 space-y-4">
              {/* 16:9 Mini Broadcast Preview */}
              <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-white">16:9 On-Screen Safe-Area Preview</span>
                  <span className="font-mono text-[11px] text-slate-400">
                    CH {activeChannel.channelNumber} · {gfxMode.toUpperCase()}
                  </span>
                </div>
                <div className="relative aspect-video w-full bg-gradient-to-br from-slate-900 via-slate-950 to-black rounded-lg overflow-hidden border border-slate-800">
                  <div className="absolute inset-0 flex items-center justify-center text-slate-600 text-xs font-mono">
                    LIVE PROGRAM VIDEO AREA ({activeChannel.callSign})
                  </div>
                  <ChannelOnAirOverlays
                    channelLogo={{
                      ...channelLogo,
                      logoImageUrl:
                        channelLogo.logoImageUrl &&
                        channelLogo.logoImageUrl !== '/assets/branding/bookkaaro-network-logo.png'
                          ? channelLogo.logoImageUrl
                          : activeChannel.logoUrl || '/assets/branding/bookkaaro-network-logo.png',
                      logoText: activeChannel.channelName || channelLogo.logoText,
                    }}
                    channelNumber={activeChannel.channelNumber}
                    callSign={activeChannel.callSign}
                    onAirGraphic={previewOverlayDraft}
                    isMiniPreview
                  />
                </div>
              </div>

              {/* Saved Quick-Fire Presets */}
              <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                    One-Click Quick Air Presets
                  </h4>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">{onAirPresets.length} saved</span>
                </div>
                <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                  {onAirPresets.map((preset) => {
                    const isEditingPreset = editingPresetId === preset.id;
                    return (
                      <div
                        key={preset.id}
                        className={`p-2.5 rounded-lg flex items-center justify-between gap-2 border transition-colors ${
                          isEditingPreset
                            ? 'bg-blue-950/30 border-blue-500/70'
                            : 'bg-slate-950 border-slate-800'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{preset.name}</div>
                          <div className="text-[11px] text-slate-400 font-mono truncate">
                            {preset.mode.replace('_', ' ')} · {preset.holdIndefinitely ? 'HOLD' : `${preset.durationSeconds}s`}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              triggerOnAirGraphic(
                                { ...preset, targetChannelIds: preset.targetChannelIds || gfxTargetChannels },
                                'manual'
                              )
                            }
                            className="px-2.5 py-1 bg-red-600 hover:bg-red-500 text-white text-[11px] font-bold rounded flex items-center gap-1"
                          >
                            <Play className="w-3 h-3 fill-white" />
                            <span>Air</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEditPreset(preset)}
                            className="p-1 text-slate-400 hover:text-white rounded"
                            title="Edit preset"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (editingPresetId === preset.id) setEditingPresetId(null);
                              deleteOnAirPreset(preset.id);
                            }}
                            className="p-1 text-slate-500 hover:text-red-400 rounded"
                            title="Delete preset"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* TAB 3: TV / CHANNEL LOGO ("BUG") STUDIO                           */}
        {/* ----------------------------------------------------------------- */}
        {subTab === 'logo' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-white">TV Channel Logo (&ldquo;Bug&rdquo;) Studio</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Configure persistent network branding, custom uploaded station logo, live clock, and rating bug
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => updateChannelLogo({ enabled: !channelLogo.enabled })}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
                    channelLogo.enabled
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {channelLogo.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  <span>{channelLogo.enabled ? 'Logo On Screen' : 'Logo Hidden'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Station / Channel Logo Text</label>
                  <input
                    type="text"
                    value={channelLogo.logoText}
                    onChange={(e) => updateChannelLogo({ logoText: e.target.value })}
                    placeholder="BOOKKAARO TV"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white font-bold"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Sub-Label (HD / 4K / Network)</label>
                  <input
                    type="text"
                    value={channelLogo.subLabel}
                    onChange={(e) => updateChannelLogo({ subLabel: e.target.value })}
                    placeholder="4K UHD"
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono"
                  />
                </div>
              </div>

              {/* Upload Custom Logo Image */}
              <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-300">Custom PNG / SVG Channel Logo Image</span>
                  {channelLogo.logoImageUrl && (
                    <button
                      type="button"
                      onClick={() => updateChannelLogo({ logoImageUrl: undefined })}
                      className="text-red-400 hover:text-red-300 text-[11px] font-semibold"
                    >
                      Use Default Vector Bug
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={channelLogo.logoImageUrl || ''}
                    onChange={(e) => updateChannelLogo({ logoImageUrl: e.target.value || '' })}
                    placeholder="Auto-shows each channel's cropped logo (or paste custom URL)"
                    className="flex-1 min-w-[200px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono text-[11px]"
                  />
                  <input
                    ref={logoFileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleUploadChannelLogo}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => logoFileInputRef.current?.click()}
                    className="px-3 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-bold flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Logo</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Corner Position</label>
                  <select
                    value={channelLogo.position}
                    onChange={(e) => updateChannelLogo({ position: e.target.value as any })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                  >
                    <option value="top-left">Top Left (Standard Channel Bug)</option>
                    <option value="top-right">Top Right</option>
                    <option value="bottom-right">Bottom Right</option>
                    <option value="bottom-left">Bottom Left</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Bug Style</label>
                  <select
                    value={channelLogo.style}
                    onChange={(e) => updateChannelLogo({ style: e.target.value as any })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                  >
                    <option value="glass_bug">Broadcast Glass Bug</option>
                    <option value="solid_network">Solid Dark Network</option>
                    <option value="broadcast_gold">Gold Premiere</option>
                    <option value="minimal_mono">Minimal Watermark</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Size</label>
                  <select
                    value={channelLogo.size}
                    onChange={(e) => updateChannelLogo({ size: e.target.value as any })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                  >
                    <option value="compact">Compact</option>
                    <option value="standard">Standard</option>
                    <option value="large">Large</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1 text-xs">
                <div className="flex items-center justify-between text-slate-400">
                  <span>Bug Opacity (Watermark Transparency)</span>
                  <span className="font-mono text-white tabular-nums">{Math.round(channelLogo.opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={1}
                  step={0.05}
                  value={channelLogo.opacity}
                  onChange={(e) => updateChannelLogo({ opacity: parseFloat(e.target.value) })}
                  className="w-full accent-red-500 cursor-pointer"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <p className="text-slate-400 text-[11px]">
                  Simple logo mark only — LIVE indicator and clock are omitted from on-air channel bugs.
                </p>
                <div className="flex items-center justify-between gap-2 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 shrink-0">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={channelLogo.showRatingBadge}
                      onChange={(e) => updateChannelLogo({ showRatingBadge: e.target.checked })}
                      className="accent-amber-500 w-4 h-4"
                    />
                    <span>Rating</span>
                  </label>
                  <select
                    value={channelLogo.ratingText}
                    onChange={(e) => updateChannelLogo({ ratingText: e.target.value })}
                    className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] font-mono text-white"
                  >
                    <option value="TV-G">TV-G</option>
                    <option value="TV-PG">TV-PG</option>
                    <option value="TV-14">TV-14</option>
                    <option value="TV-MA">TV-MA</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={resetChannelLogo}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Default Network Bug</span>
                </button>
              </div>
            </div>

            {/* Live Corner Bug Screen Preview */}
            <div className="lg:col-span-5 bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-white">Live Channel Bug Preview</span>
                <span className="font-mono text-slate-400">CH {activeChannel.channelNumber}</span>
              </div>
              <div className="relative aspect-video w-full bg-gradient-to-br from-slate-800 via-slate-900 to-black rounded-lg overflow-hidden border border-slate-700">
                <div className="absolute inset-0 flex items-center justify-center text-slate-500 text-xs font-mono">
                  ACTIVE TV PROGRAM FRAME
                </div>
                <ChannelOnAirOverlays
                  channelLogo={{
                    ...channelLogo,
                    logoImageUrl:
                      channelLogo.logoImageUrl &&
                      channelLogo.logoImageUrl !== '/assets/branding/bookkaaro-network-logo.png'
                        ? channelLogo.logoImageUrl
                        : activeChannel.logoUrl || '/assets/branding/bookkaaro-network-logo.png',
                    logoText: activeChannel.channelName || channelLogo.logoText,
                  }}
                  channelNumber={activeChannel.channelNumber}
                  callSign={activeChannel.callSign}
                  onAirGraphic={null}
                  isMiniPreview
                />
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                This channel bug renders automatically over the live broadcast video in Single Broadcast TV and clean Viewer Link modes.
              </p>
            </div>

            {/* Book Kaaro TV Network Overall Logo & 4-Channel Saved Branding Manager */}
            <div className="lg:col-span-12 bg-slate-900/70 border border-slate-800 rounded-xl p-4 sm:p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Overall TV Network Logo &amp; 4-Channel Saved Branding
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Saved master logo for {networkBranding.networkName} and individual channel names &amp; logos across TV Viewer, EPG, Header, and IPTV M3U.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {brandingSavedNotice && (
                    <span className="px-2.5 py-1 rounded-md bg-emerald-950/90 border border-emerald-600/60 text-emerald-300 text-xs font-semibold flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" />
                      <span>{brandingSavedNotice}</span>
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={isSavingBranding}
                    onClick={handleSaveAllNetworkBranding}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{isSavingBranding ? 'Saving...' : 'Save Overall Network Logo & Branding'}</span>
                  </button>
                </div>
              </div>

              {/* Overall TV Network Logo Card */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 bg-slate-950 border border-slate-800 rounded-xl p-4 items-center">
                <div className="lg:col-span-4 flex flex-col items-center justify-center bg-slate-900/90 border border-slate-800 rounded-xl p-3 gap-2">
                  <img
                    src={networkBranding.networkLogoUrl || '/assets/branding/bookkaaro-network-logo.png'}
                    alt={networkBranding.networkName}
                    className="h-24 w-auto object-contain rounded"
                  />
                  <span className="text-[11px] font-mono text-slate-400">Saved Overall TV Network Logo</span>
                </div>

                <div className="lg:col-span-8 space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-400 mb-1">TV Network Name</label>
                      <input
                        type="text"
                        value={networkBranding.networkName}
                        onChange={(e) => updateNetworkBranding({ networkName: e.target.value })}
                        placeholder="Book Kaaro TV Network"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Network Tagline</label>
                      <input
                        type="text"
                        value={networkBranding.tagline}
                        onChange={(e) => updateNetworkBranding({ tagline: e.target.value })}
                        placeholder="Learn • Entertain • Enjoy"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-400 mb-1">Overall Network Logo Path / URL</label>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={networkBranding.networkLogoUrl}
                        onChange={(e) => updateNetworkBranding({ networkLogoUrl: e.target.value })}
                        className="flex-1 min-w-[200px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono text-[11px]"
                      />
                      <input
                        ref={networkLogoFileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleUploadOverallNetworkLogo}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => networkLogoFileInputRef.current?.click()}
                        className="px-3 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-lg font-semibold flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateChannelLogo({
                            logoImageUrl: networkBranding.networkLogoUrl,
                            logoText: networkBranding.networkName,
                            enabled: true,
                          })
                        }
                        className="px-3 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-bold"
                      >
                        Apply Network Logo to On-Air Bug
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* 10-Channel Saved Logos & Names */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {channels.slice(0, 10).map((ch) => (
                  <div
                    key={ch.channelId}
                    className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-3 text-xs"
                  >
                    <div className="flex items-center gap-3">
                      <img
                        src={ch.logoUrl || '/assets/branding/bookkaaro-network-logo.png'}
                        alt={ch.channelName}
                        className="w-24 h-14 rounded-lg object-cover border border-slate-700 bg-black shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-mono text-[11px] font-bold text-red-400">
                          CH {ch.channelNumber} · {ch.callSign}
                        </div>
                        <div className="text-sm font-bold text-white truncate">{ch.channelName}</div>
                        <div className="text-[11px] text-slate-400 truncate">{ch.category || 'Broadcast Channel'}</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-400 mb-1">Channel Name</label>
                        <input
                          type="text"
                          value={ch.channelName}
                          onChange={(e) => updateChannelDetails(ch.channelId, { channelName: e.target.value })}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-400 mb-1">Category</label>
                        <input
                          type="text"
                          value={ch.category || ''}
                          onChange={(e) => updateChannelDetails(ch.channelId, { category: e.target.value })}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={ch.logoUrl || ''}
                        onChange={(e) => updateChannelDetails(ch.channelId, { logoUrl: e.target.value })}
                        placeholder="/assets/branding/..."
                        className="flex-1 min-w-[140px] bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono text-[11px]"
                      />
                      <label className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-lg font-semibold cursor-pointer flex items-center gap-1">
                        <Upload className="w-3 h-3" />
                        <span>Logo</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => handleUploadSpecificChannelLogo(ch.channelId, e.target.files?.[0])}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          updateChannelLogo({
                            logoImageUrl: ch.logoUrl,
                            logoText: ch.channelName,
                            enabled: true,
                          })
                        }
                        className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-bold"
                      >
                        Apply to On-Air Bug
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* TAB 4: TV CHANNEL LOG (TRAFFIC & AS-RUN CONTINUITY LOG)           */}
        {/* ----------------------------------------------------------------- */}
        {subTab === 'log' && (
          <div className="space-y-5">
            {/* Active On-Air Traffic Strip (Larger, clearer broadcast dashboard cards) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-900/90 border border-slate-700/80 rounded-xl p-4 sm:p-5 text-sm shadow-lg">
              <div className="flex items-center gap-3.5 min-w-0">
                {activeChannel.logoUrl && (
                  <img
                    src={activeChannel.logoUrl}
                    alt={activeChannel.channelName}
                    className="w-16 h-12 rounded-lg object-contain border border-white/20 bg-black/80 shrink-0 shadow"
                  />
                )}
                <div className="min-w-0">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                    Current Program On Air
                  </span>
                  <div className="font-bold text-white text-sm sm:text-base mt-0.5 truncate">
                    {playout.currentProgram?.title || activeChannel.channelName}
                  </div>
                  <div className="text-xs font-mono text-red-400 font-bold mt-0.5 tabular-nums">
                    CH {activeChannel.channelNumber} · {activeChannel.callSign}
                  </div>
                </div>
              </div>
              <div className="border-t md:border-t-0 md:border-l border-slate-800 pt-3 md:pt-0 md:pl-4">
                <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  Active Ad / Graphic Overlay
                </span>
                <div className="font-bold text-amber-300 text-sm sm:text-base mt-0.5 truncate">
                  {playout.activeAdBreak
                    ? `AD BREAK: ${playout.activeAdBreak.title}`
                    : onAirGraphic?.isActive
                    ? `${onAirGraphic.mode.toUpperCase()}: ${onAirGraphic.title}`
                    : 'Clear (Program Video Only)'}
                </div>
                <div className="text-xs font-mono text-slate-300 mt-0.5 tabular-nums">
                  {playout.activeAdBreak
                    ? `${playout.adTimeRemainingSeconds}s remaining`
                    : onAirGraphic?.isActive
                    ? onAirGraphic.holdIndefinitely
                      ? 'Held on screen'
                      : `${onAirGraphic.timeRemainingSeconds}s remaining`
                    : 'Ready for Manual Take or Auto Engine'}
                </div>
              </div>
              <div className="border-t md:border-t-0 md:border-l border-slate-800 pt-3 md:pt-0 md:pl-4">
                <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  Next Scheduled Break
                </span>
                <div className="font-bold text-emerald-400 text-sm sm:text-base mt-0.5 truncate">
                  {adEngineConfig.enabled ? `Auto Spot in ${formatMmSs(nextBreakSecondsLeft)}` : 'Auto Engine on Standby'}
                </div>
                <div className="text-xs font-mono text-slate-300 mt-0.5 truncate">
                  Next in queue: {selectedAdCreative?.advertiser || 'Sponsor Rotation'}
                </div>
              </div>
            </div>

            {/* Toolbar: Filter, Search, Manual Log Entry, Export CSV/JSON */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { id: 'ALL', label: 'All Events' },
                  { id: 'PROGRAM', label: 'Programs' },
                  { id: 'AD_BREAK', label: 'Commercials' },
                  { id: 'LOWER_THIRD', label: 'Lower-Thirds' },
                  { id: 'L_BAR', label: 'L-Bars' },
                  { id: 'CORNER_AD', label: 'Corner Ads' },
                  { id: 'CHANNEL_LOGO', label: 'Logo Bug' },
                  { id: 'HOT_SWITCH', label: 'Hot-Switch' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setLogFilter(f.id as any)}
                    className={`px-3 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                      logFilter === f.id
                        ? 'bg-blue-600 text-white shadow'
                        : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-800'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Search House ID, title, sponsor..."
                    className="bg-slate-900 border border-slate-700 rounded-lg pl-9 pr-3 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-blue-500 w-64"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleExportLogCsv}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>Export CSV</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyLogJson}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  {copiedLogJson ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedLogJson ? 'Copied' : 'Copy JSON'}</span>
                </button>

                <button
                  type="button"
                  onClick={clearTvChannelLogs}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-red-950 border border-slate-700 text-slate-300 hover:text-red-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            {/* Quick Manual Continuity Entry */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!manualNoteText.trim()) return;
                addTvChannelLog({
                  eventType: 'CUSTOM_GRAPHIC',
                  houseId: `OPS-${String(Math.floor(100 + Math.random() * 899))}`,
                  title: manualNoteText.trim(),
                  advertiserOrSource: 'Master Control Operator',
                  durationSeconds: 0,
                  triggerSource: 'MANUAL TAKE',
                  status: 'AIRED',
                  notes: 'Operator Log Note',
                });
                setManualNoteText('');
              }}
              className="flex gap-2.5"
            >
              <input
                type="text"
                value={manualNoteText}
                onChange={(e) => setManualNoteText(e.target.value)}
                placeholder="Add manual continuity log note (e.g. Cue checked, Sponsor spot verified)..."
                className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white text-xs sm:text-sm font-semibold rounded-lg border border-slate-700 whitespace-nowrap"
              >
                Log Entry
              </button>
            </form>

            {/* Proper TV Broadcast As-Run Log Table (Expanded Height & Typography) */}
            <div className="bg-slate-900/60 border border-slate-700/80 rounded-xl overflow-hidden shadow-xl">
              <div className="px-4 py-2.5 bg-[#090d16] border-b border-slate-800 flex items-center justify-between text-xs text-slate-400">
                <span className="font-bold text-slate-200 uppercase tracking-wider">
                  Master As-Run Channel Log ({filteredLogs.length} Events)
                </span>
                <span className="font-mono text-slate-400">SMPTE Continuous Continuity Sheet</span>
              </div>
              <div className="overflow-x-auto max-h-[580px]">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead className="bg-[#090d16] text-xs font-mono uppercase text-slate-300 sticky top-0 border-b border-slate-700 z-10">
                    <tr>
                      <th className="px-3.5 py-3">Timecode</th>
                      <th className="px-3.5 py-3">CH</th>
                      <th className="px-3.5 py-3">House ID</th>
                      <th className="px-3.5 py-3">Type</th>
                      <th className="px-3.5 py-3">Title / Program / Spot</th>
                      <th className="px-3.5 py-3">Advertiser / Source</th>
                      <th className="px-3.5 py-3 text-right">Dur</th>
                      <th className="px-3.5 py-3">Trigger</th>
                      <th className="px-3.5 py-3">Status</th>
                      <th className="px-3.5 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 font-mono tabular-nums">
                    {filteredLogs.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-12 text-center text-slate-400 font-sans text-sm">
                          No channel broadcast events logged yet. Switch channels, fire an ad, or take a graphic on air.
                        </td>
                      </tr>
                    ) : (
                      filteredLogs.map((entry) => (
                        <tr key={entry.id} className="hover:bg-slate-900/80 transition-colors">
                          <td className="px-3.5 py-3 text-slate-200 whitespace-nowrap font-semibold">{entry.timecode}</td>
                          <td className="px-3.5 py-3 text-red-400 font-bold whitespace-nowrap">
                            CH {entry.channelNumber}
                          </td>
                          <td className="px-3.5 py-3 text-slate-400 whitespace-nowrap">{entry.houseId}</td>
                          <td className="px-3.5 py-3 text-cyan-300 font-semibold whitespace-nowrap">
                            {entry.eventType.replace('_', ' ')}
                          </td>
                          <td className="px-3.5 py-3 font-sans font-semibold text-white max-w-[300px] truncate">
                            {entry.title}
                          </td>
                          <td className="px-3.5 py-3 font-sans text-slate-300 max-w-[180px] truncate">
                            {entry.advertiserOrSource}
                          </td>
                          <td className="px-3.5 py-3 text-right text-slate-200 whitespace-nowrap">
                            {entry.durationSeconds > 0 ? `${entry.durationSeconds}s` : '—'}
                          </td>
                          <td className="px-3.5 py-3 text-xs text-slate-400 whitespace-nowrap">
                            {entry.triggerSource}
                          </td>
                          <td className="px-3.5 py-3 whitespace-nowrap">
                            <span
                              className={`text-xs font-bold ${
                                entry.status === 'ON AIR'
                                  ? 'text-red-400'
                                  : entry.status === 'AIRED'
                                  ? 'text-emerald-400'
                                  : 'text-amber-400'
                              }`}
                            >
                              {entry.status}
                            </span>
                          </td>
                          <td className="px-3.5 py-3 text-right whitespace-nowrap">
                            {entry.eventType !== 'PROGRAM' && entry.eventType !== 'CHANNEL_LOGO' ? (
                              <button
                                type="button"
                                onClick={() => replayTvLogEntry(entry)}
                                className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-red-600 text-slate-100 hover:text-white font-sans text-xs font-semibold transition-colors"
                              >
                                Re-Air
                              </button>
                            ) : (
                              <span className="text-slate-600">—</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* TAB 5: SESSION ANALYTICS DASHBOARD (DEDICATED VIEW)               */}
        {/* ----------------------------------------------------------------- */}
        {subTab === 'analytics' && <AdSessionAnalyticsDashboard />}
      </div>

      {/* Persistent Session Ad vs Content Pie Chart Dashboard inside Studio */}
      {subTab !== 'analytics' && (
        <div className="px-4 sm:px-6 pb-6 pt-5 border-t border-slate-800 bg-slate-950/60">
          <AdSessionAnalyticsDashboard compactHeader />
        </div>
      )}
    </div>
  );
};
