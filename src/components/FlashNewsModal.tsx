'use client';

/**
 * FlashNewsModal - Interactive Broadcast Flash News Ticker Queue Manager
 *
 * Allows admins to:
 * 1. Queue multiple scrolling flash messages with live priority ordering (Move Up/Down, Pause/Resume, Edit, Delete)
 * 2. Customize per-message broadcast colors (curated swatches + custom hex picker)
 * 3. Assign urgency tiers (Normal, Urgent, Critical Breaking)
 * 4. Choose Persistent continuous loop OR One-Time Scheduled playback with start window & auto-expiration
 * 5. Control on-air ribbon visibility, font scale, and scroll speed across Admin & Public TV Viewer
 */

import React, { useMemo, useState } from 'react';
import { useBroadcast } from '../context/BroadcastContext';
import type { TickerItem, TickerUrgency } from '../types/broadcast';
import {
  X,
  Radio,
  Zap,
  TrendingUp,
  Trophy,
  Flame,
  Trash2,
  CheckCircle2,
  Clock,
  Sparkles,
  Eye,
  EyeOff,
  Send,
  ArrowUp,
  ArrowDown,
  Pause,
  Play,
  Edit3,
  Palette,
  CalendarClock,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';

const TICKER_COLOR_PRESETS = [
  { name: 'Crimson Red', hex: '#dc2626' },
  { name: 'Blaze Orange', hex: '#ea580c' },
  { name: 'Broadcast Amber', hex: '#d97706' },
  { name: 'Emerald Green', hex: '#059669' },
  { name: 'Broadcast Cyan', hex: '#0284c7' },
  { name: 'Studio Violet', hex: '#7c3aed' },
  { name: 'Magenta Alert', hex: '#db2777' },
];

const URGENCY_OPTIONS: Array<{
  id: TickerUrgency;
  label: string;
  desc: string;
  badgeClass: string;
}> = [
  {
    id: 'normal',
    label: 'Normal',
    desc: 'Standard wire rotation',
    badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  },
  {
    id: 'urgent',
    label: 'Urgent',
    desc: 'Highlighted priority flash',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
  },
  {
    id: 'critical',
    label: 'Critical',
    desc: 'Pulsing breaking banner',
    badgeClass: 'bg-red-500/25 text-red-300 border-red-500/60',
  },
];

function toLocalDateTimeInputValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const FlashNewsModal: React.FC = () => {
  const {
    isFlashNewsModalOpen,
    setIsFlashNewsModalOpen,
    tickerItems,
    activeTickerItems,
    customTickerItems,
    addCustomTickerItem,
    updateCustomTickerItem,
    reorderCustomTickerItem,
    clearExpiredTickerItems,
    removeCustomTickerItem,
    isTickerVisible,
    setIsTickerVisible,
    tickerFontSize,
    setTickerFontSize,
    tickerSpeed,
    setTickerSpeed,
    refreshRealNews,
    isRealNewsLoading,
  } = useBroadcast();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [headline, setHeadline] = useState<string>('');
  const [category, setCategory] = useState<'BREAKING' | 'SPORTS' | 'MARKETS' | 'TECH' | 'BUSINESS'>('BREAKING');
  const [customTag, setCustomTag] = useState<string>('BREAKING ALERT');
  const [source, setSource] = useState<string>('BookKaaro Studio Wire');
  const [urgency, setUrgency] = useState<TickerUrgency>('critical');
  const [customColor, setCustomColor] = useState<string>('#dc2626');
  const [scheduleMode, setScheduleMode] = useState<'persistent' | 'one_time'>('persistent');
  const [startTiming, setStartTiming] = useState<'immediate' | 'scheduled'>('immediate');
  const [scheduledAtInput, setScheduledAtInput] = useState<string>(() =>
    toLocalDateTimeInputValue(Date.now() + 5 * 60 * 1000)
  );
  const [durationMinutes, setDurationMinutes] = useState<number>(5);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [successToast, setSuccessToast] = useState<string | null>(null);

  const nowMs = Date.now();
  const expiredCount = useMemo(
    () =>
      customTickerItems.filter(
        (item) => item.scheduleMode === 'one_time' && typeof item.expiresAt === 'number' && nowMs > item.expiresAt
      ).length,
    [customTickerItems, nowMs]
  );

  if (!isFlashNewsModalOpen) return null;

  const PRESET_FLASH_ITEMS = [
    {
      label: 'Champions League Goal',
      cat: 'SPORTS' as const,
      tag: "GOAL 78'",
      headline: 'GOAL! Inter Milan 2 - 1 Real Madrid: Header into the top-right corner!',
      source: 'Sports Kaaro Desk',
      urgency: 'urgent' as TickerUrgency,
      color: '#059669',
    },
    {
      label: 'Market Surge Alert',
      cat: 'MARKETS' as const,
      tag: '+3.4%',
      headline: 'MARKET ALERT: Tech index surges +3.4% led by AI infrastructure leaders.',
      source: 'Markets Wire',
      urgency: 'normal' as TickerUrgency,
      color: '#d97706',
    },
    {
      label: 'AI / Tech Dispatch',
      cat: 'TECH' as const,
      tag: 'AI DISPATCH',
      headline: 'TECH UPDATE: Ultra-low-latency 4K broadcast encoders roll out across cable hubs.',
      source: 'BookKaaro Tech Desk',
      urgency: 'normal' as TickerUrgency,
      color: '#7c3aed',
    },
    {
      label: 'Breaking Bulletin',
      cat: 'BREAKING' as const,
      tag: 'FLASH',
      headline: 'BREAKING NEWS: Live broadcast coverage continues across flagship channels CH 101-110.',
      source: 'Global Newsroom',
      urgency: 'critical' as TickerUrgency,
      color: '#dc2626',
    },
  ];

  const resetComposer = () => {
    setEditingId(null);
    setHeadline('');
    setCategory('BREAKING');
    setCustomTag('BREAKING ALERT');
    setSource('BookKaaro Studio Wire');
    setUrgency('critical');
    setCustomColor('#dc2626');
    setScheduleMode('persistent');
    setStartTiming('immediate');
    setDurationMinutes(5);
  };

  const handleApplyPreset = (preset: typeof PRESET_FLASH_ITEMS[number]) => {
    setCategory(preset.cat);
    setCustomTag(preset.tag);
    setHeadline(preset.headline);
    setSource(preset.source);
    setUrgency(preset.urgency);
    setCustomColor(preset.color);
  };

  const handleLoadForEdit = (item: TickerItem) => {
    setEditingId(item.id);
    setHeadline(item.headline);
    setCategory((['BREAKING', 'SPORTS', 'MARKETS', 'TECH', 'BUSINESS'].includes(item.category) ? item.category : 'BREAKING') as typeof category);
    setCustomTag(item.change || '');
    setSource(item.source || 'Station Newsroom');
    setUrgency(item.urgency || 'normal');
    setCustomColor(item.customColor || '#0284c7');
    const mode = item.scheduleMode === 'one_time' ? 'one_time' : 'persistent';
    setScheduleMode(mode);
    if (item.scheduledStartAt && item.scheduledStartAt > Date.now() + 15000) {
      setStartTiming('scheduled');
      setScheduledAtInput(toLocalDateTimeInputValue(item.scheduledStartAt));
    } else {
      setStartTiming('immediate');
    }
    setDurationMinutes(item.durationMinutes || 5);
  };

  const handlePublishNews = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!headline.trim()) return;

    const now = Date.now();
    const parsedStart =
      scheduleMode === 'one_time' && startTiming === 'scheduled'
        ? new Date(scheduledAtInput).getTime()
        : now;
    const safeStart = Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : now;
    const expiresAt = scheduleMode === 'one_time' ? safeStart + Math.max(1, durationMinutes) * 60 * 1000 : null;

    setIsSubmitting(true);
    try {
      if (editingId) {
        updateCustomTickerItem(editingId, {
          headline: headline.trim(),
          category,
          change: customTag.trim() || undefined,
          source: source.trim() || 'Station Newsroom',
          urgency,
          customColor,
          scheduleMode,
          scheduledStartAt: safeStart,
          durationMinutes: scheduleMode === 'one_time' ? durationMinutes : undefined,
          expiresAt,
          timestamp:
            scheduleMode === 'one_time' && safeStart > now + 15000
              ? `Sched ${new Date(safeStart).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
              : 'Updated',
        });
        setSuccessToast('Queued ticker item updated and synced to broadcast overlay.');
        resetComposer();
      } else {
        await addCustomTickerItem({
          headline: headline.trim(),
          category,
          change: customTag.trim() || undefined,
          source: source.trim() || 'Station Newsroom',
          isBreaking: category === 'BREAKING' || urgency === 'critical',
          urgency,
          customColor,
          scheduleMode,
          scheduledStartAt: safeStart,
          durationMinutes: scheduleMode === 'one_time' ? durationMinutes : undefined,
          expiresAt,
          enabled: true,
        });
        setSuccessToast(
          scheduleMode === 'one_time'
            ? `One-time ticker queued (${durationMinutes}m window) and synced live.`
            : `Persistent flash ticker queued: "${headline.trim().slice(0, 42)}..."`
        );
        setHeadline('');
      }
      setTimeout(() => setSuccessToast(null), 4000);
    } catch (err: any) {
      console.warn('Publish flash news error:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const getItemRuntimeBadge = (item: TickerItem) => {
    if (item.enabled === false) {
      return { label: 'PAUSED', cls: 'bg-slate-800 text-slate-400 border-slate-700' };
    }
    if (item.scheduleMode === 'one_time') {
      if (typeof item.scheduledStartAt === 'number' && nowMs < item.scheduledStartAt) {
        const startStr = new Date(item.scheduledStartAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        return { label: `SCHED ${startStr}`, cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40' };
      }
      if (typeof item.expiresAt === 'number') {
        if (nowMs > item.expiresAt) {
          return { label: 'EXPIRED', cls: 'bg-slate-800/80 text-slate-500 border-slate-700' };
        }
        const minsLeft = Math.max(1, Math.ceil((item.expiresAt - nowMs) / 60000));
        return { label: `1-TIME · ${minsLeft}m left`, cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
      }
      return { label: 'ONE-TIME', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
    }
    return { label: 'PERSISTENT', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' };
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
      <div className="bg-[#0b0f19] border border-slate-800 rounded-2xl w-full max-w-4xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800/80 bg-slate-950/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border"
              style={{
                backgroundColor: `${customColor}25`,
                borderColor: `${customColor}66`,
              }}
            >
              <Radio className="w-5 h-5 animate-pulse" style={{ color: customColor }} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-white tracking-tight truncate">
                  Flash News Ticker Queue Manager
                </h2>
                <span className="text-xs font-mono text-emerald-400">
                  {activeTickerItems.length} Live On-Air
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate">
                Queue multiple scrolling messages with custom colors, urgency levels, and persistent or one-time scheduling.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsFlashNewsModalOpen(false)}
            aria-label="Close Flash News Manager"
            className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800/80 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {successToast && (
            <div className="p-3 bg-emerald-950/80 border border-emerald-500/80 rounded-xl flex items-center gap-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{successToast}</span>
            </div>
          )}

          {/* 1-Click Quick Templates */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>Quick Broadcast Presets</span>
              </span>
              <span className="text-[11px] text-slate-500">Autofills text, urgency &amp; color</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {PRESET_FLASH_ITEMS.map((preset, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleApplyPreset(preset)}
                  className="p-2.5 bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-slate-600 rounded-xl text-left transition-all flex flex-col gap-1 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white truncate">{preset.label}</span>
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: preset.color }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 line-clamp-1">{preset.headline}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Interactive Message Composer */}
          <form
            onSubmit={handlePublishNews}
            className="space-y-4 bg-slate-950/70 border border-slate-800 p-4 rounded-xl"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
              <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                <Send className="w-3.5 h-3.5 text-cyan-400" />
                <span>{editingId ? 'Edit Queued Ticker Message' : 'Queue New Scrolling Message'}</span>
              </h3>
              <div className="flex items-center gap-2">
                {editingId && (
                  <button
                    type="button"
                    onClick={resetComposer}
                    className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsTickerVisible(!isTickerVisible)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                    isTickerVisible
                      ? 'bg-emerald-950/80 text-emerald-300 border-emerald-700'
                      : 'bg-red-950/80 text-red-300 border-red-800'
                  }`}
                >
                  {isTickerVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  <span>{isTickerVisible ? 'Overlay On Air' : 'Overlay Hidden'}</span>
                </button>
              </div>
            </div>

            {/* Category Selector */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">Category</label>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {[
                  { id: 'BREAKING', label: 'Breaking', icon: Flame, color: 'text-red-400' },
                  { id: 'SPORTS', label: 'Sports', icon: Trophy, color: 'text-emerald-400' },
                  { id: 'MARKETS', label: 'Markets', icon: TrendingUp, color: 'text-amber-400' },
                  { id: 'TECH', label: 'Tech / AI', icon: Zap, color: 'text-purple-400' },
                  { id: 'BUSINESS', label: 'Business', icon: Sparkles, color: 'text-blue-400' },
                ].map((c) => {
                  const Icon = c.icon;
                  const isSel = category === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCategory(c.id as typeof category)}
                      className={`px-2.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 justify-center border transition-colors cursor-pointer ${
                        isSel
                          ? 'bg-slate-800 border-cyan-500 text-white'
                          : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 ${c.color}`} />
                      <span>{c.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Headline */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Scrolling Headline <span className="text-red-400">*</span>
              </label>
              <textarea
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                rows={2}
                placeholder="Type scrolling broadcast alert, live sports score, or scheduled announcement..."
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 resize-none"
                required
              />
            </div>

            {/* Tag & Source */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Badge Tag / Metric</label>
                <input
                  type="text"
                  value={customTag}
                  onChange={(e) => setCustomTag(e.target.value)}
                  placeholder="e.g. FLASH, +4.2%, GOAL 88'"
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Source Wire Credit</label>
                <input
                  type="text"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  placeholder="e.g. BookKaaro Studio, Reuters"
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>

            {/* Urgency Tier & Custom Color Picker */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
              {/* Urgency */}
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  <span>Urgency Level</span>
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {URGENCY_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setUrgency(opt.id)}
                      className={`p-2 rounded-lg border text-left transition-all cursor-pointer ${
                        urgency === opt.id
                          ? 'bg-slate-800 border-cyan-500 text-white'
                          : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <div className="text-xs font-bold">{opt.label}</div>
                      <div className="text-[10px] text-slate-400 truncate">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom Color */}
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <Palette className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Custom Ticker Color</span>
                </label>
                <div className="flex flex-wrap items-center gap-2 bg-slate-900 border border-slate-800 rounded-lg p-2">
                  {TICKER_COLOR_PRESETS.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      title={swatch.name}
                      onClick={() => setCustomColor(swatch.hex)}
                      className={`w-6 h-6 rounded-md border-2 transition-transform cursor-pointer ${
                        customColor.toLowerCase() === swatch.hex.toLowerCase()
                          ? 'border-white scale-110'
                          : 'border-transparent hover:scale-105'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    />
                  ))}
                  <label className="flex items-center gap-1.5 ml-auto text-[11px] font-mono text-slate-300 cursor-pointer">
                    <input
                      type="color"
                      value={customColor}
                      onChange={(e) => setCustomColor(e.target.value)}
                      className="w-6 h-6 rounded bg-transparent border-0 cursor-pointer"
                      aria-label="Pick custom ticker hex color"
                    />
                    <span>{customColor.toUpperCase()}</span>
                  </label>
                </div>
              </div>
            </div>

            {/* Persistent vs One-Time Scheduling */}
            <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <CalendarClock className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Broadcast Schedule Mode</span>
                </span>
                <div className="flex items-center gap-1 p-0.5 bg-slate-950 border border-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setScheduleMode('persistent')}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      scheduleMode === 'persistent'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Persistent Loop
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduleMode('one_time')}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      scheduleMode === 'one_time'
                        ? 'bg-amber-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    One-Time Scheduled
                  </button>
                </div>
              </div>

              {scheduleMode === 'persistent' ? (
                <p className="text-[11px] text-slate-400">
                  Loops continuously on the broadcast overlay across Admin &amp; Viewer apps until paused or deleted.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">Start Trigger</label>
                    <select
                      value={startTiming}
                      onChange={(e) => setStartTiming(e.target.value as 'immediate' | 'scheduled')}
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-500"
                    >
                      <option value="immediate">Run Immediately (1-Time)</option>
                      <option value="scheduled">Schedule Specific Time</option>
                    </select>
                  </div>

                  {startTiming === 'scheduled' && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-400 mb-1">Scheduled Start</label>
                      <input
                        type="datetime-local"
                        value={scheduledAtInput}
                        onChange={(e) => setScheduledAtInput(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-500"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">Auto-Expire After</label>
                    <select
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-500"
                    >
                      <option value={1}>1 min (Single Flash Pass)</option>
                      <option value={5}>5 minutes</option>
                      <option value={15}>15 minutes</option>
                      <option value={30}>30 minutes</option>
                      <option value={60}>1 hour</option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            {/* Live Ribbon Preview + Submit */}
            <div className="space-y-2 pt-1">
              <div
                className="p-2.5 bg-slate-950 border rounded-xl flex items-center gap-2.5 overflow-hidden"
                style={{ borderColor: `${customColor}88` }}
              >
                <span
                  className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider text-white shrink-0 flex items-center gap-1"
                  style={{ backgroundColor: customColor }}
                >
                  {urgency === 'critical' && <Radio className="w-3 h-3 animate-pulse" />}
                  {urgency.toUpperCase()} · {category}
                </span>
                <span className="text-xs font-semibold text-white truncate">
                  {headline.trim() || 'Live ribbon preview will appear here...'}
                </span>
                {customTag.trim() && (
                  <span
                    className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border shrink-0"
                    style={{
                      color: '#fff',
                      borderColor: `${customColor}88`,
                      backgroundColor: `${customColor}33`,
                    }}
                  >
                    {customTag}
                  </span>
                )}
                <span className="text-[10px] text-slate-400 ml-auto shrink-0 font-mono">
                  {scheduleMode === 'one_time' ? `1-TIME (${durationMinutes}m)` : 'PERSISTENT'}
                </span>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={!headline.trim() || isSubmitting}
                  style={{ backgroundColor: customColor }}
                  className="px-5 py-2.5 hover:opacity-90 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-lg flex items-center justify-center gap-2 transition-opacity cursor-pointer"
                >
                  <Radio className="w-4 h-4" />
                  <span>
                    {isSubmitting
                      ? 'Syncing...'
                      : editingId
                      ? 'Save Queue Changes'
                      : scheduleMode === 'one_time' && startTiming === 'scheduled'
                      ? 'Schedule Flash Message'
                      : 'Add to Live Ticker Queue'}
                  </span>
                </button>
              </div>
            </div>
          </form>

          {/* Managed Flash Ticker Queue */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                  Managed Flash Ticker Queue ({customTickerItems.length})
                </h3>
                {expiredCount > 0 && (
                  <button
                    type="button"
                    onClick={clearExpiredTickerItems}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-amber-300 cursor-pointer"
                  >
                    Clear {expiredCount} Expired
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => refreshRealNews()}
                className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className={`w-3 h-3 ${isRealNewsLoading ? 'animate-spin' : ''}`} />
                <span>Refresh RSS Wire ({tickerItems.length - customTickerItems.length})</span>
              </button>
            </div>

            {customTickerItems.length === 0 ? (
              <div className="p-4 bg-slate-900/50 border border-slate-800 rounded-xl text-xs text-slate-400 text-center">
                No custom Flash messages queued yet. Compose one above to pin colored alerts ahead of the RSS wire.
              </div>
            ) : (
              <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                {customTickerItems.map((item, idx) => {
                  const runtime = getItemRuntimeBadge(item);
                  const swatchColor = item.customColor || '#0284c7';
                  const isPaused = item.enabled === false;
                  const isExpired = runtime.label === 'EXPIRED';
                  return (
                    <div
                      key={item.id}
                      className={`p-2.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs transition-colors ${
                        isPaused || isExpired
                          ? 'bg-slate-950/60 border-slate-800/70 opacity-75'
                          : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span
                          className="w-2.5 h-6 rounded-sm shrink-0"
                          style={{ backgroundColor: swatchColor }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase text-white shrink-0"
                              style={{ backgroundColor: swatchColor }}
                            >
                              {(item.urgency || 'normal').toUpperCase()}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300 shrink-0">
                              {item.category}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono shrink-0 ${runtime.cls}`}>
                              {runtime.label}
                            </span>
                            {item.change && (
                              <span className="text-[10px] font-mono text-amber-300 shrink-0">
                                ({item.change})
                              </span>
                            )}
                          </div>
                          <div className="text-slate-100 font-medium truncate mt-1">{item.headline}</div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => reorderCustomTickerItem(item.id, 'up')}
                          title="Move earlier in queue"
                          className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === customTickerItems.length - 1}
                          onClick={() => reorderCustomTickerItem(item.id, 'down')}
                          title="Move later in queue"
                          className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        {isExpired ? (
                          <button
                            type="button"
                            onClick={() => {
                              const now = Date.now();
                              const mins = item.durationMinutes || 5;
                              updateCustomTickerItem(item.id, {
                                enabled: true,
                                scheduledStartAt: now,
                                expiresAt: now + mins * 60 * 1000,
                              });
                            }}
                            title="Re-run this scheduled flash now"
                            className="px-2 py-1 rounded bg-amber-600/20 hover:bg-amber-600/40 border border-amber-500/40 text-amber-300 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Clock className="w-3 h-3" />
                            <span>Re-run</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => updateCustomTickerItem(item.id, { enabled: isPaused })}
                            title={isPaused ? 'Resume on broadcast overlay' : 'Pause without deleting'}
                            className={`p-1.5 rounded border cursor-pointer ${
                              isPaused
                                ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300'
                                : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-amber-300'
                            }`}
                          >
                            {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleLoadForEdit(item)}
                          title="Edit queued message"
                          className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeCustomTickerItem(item.id)}
                          title="Delete message"
                          className="p-1.5 rounded bg-slate-800 hover:bg-red-950/60 text-slate-400 hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer: Global Font Size + Scroll Speed */}
        <div className="p-4 border-t border-slate-800/80 bg-slate-950/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
            <div className="flex items-center gap-1.5">
              <span>Size:</span>
              {(['normal', 'large', 'jumbo'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setTickerFontSize(sz)}
                  className={`px-2 py-1 rounded text-[11px] font-bold uppercase cursor-pointer ${
                    tickerFontSize === sz
                      ? 'bg-cyan-600 text-white'
                      : 'bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <span>Speed:</span>
              {(['slow', 'normal', 'fast'] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setTickerSpeed(sp)}
                  className={`px-2 py-1 rounded text-[11px] font-bold uppercase cursor-pointer ${
                    tickerSpeed === sp
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  {sp}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsFlashNewsModalOpen(false)}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
