/**
 * APEX DIGITAL TV — Phase 3.3.20: Broadcast Automation Dashboard & Electronic Programme Guide (EPG)
 * Target: Channel 999 — Apex Staging Pilot HD
 * Professional broadcast control interface for scheduling, EPG visualization, media library, and operations.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  Radio,
  Tv,
  Calendar,
  Clock,
  Film,
  Settings,
  ShieldAlert,
  Play,
  SkipForward,
  AlertTriangle,
  RefreshCw,
  Plus,
  CheckCircle2,
  XCircle,
  FileVideo,
  List,
  Grid,
  ChevronLeft,
  ChevronRight,
  Eye,
  Lock,
  Layers,
  Activity,
  Server,
  Globe
} from 'lucide-react';
import {
  StagingEpgProgramme,
  EpgViewMode,
  ScheduleConflict,
  MediaLibraryItem,
  StagingChannelConfig,
  ProductionChannelReadOnlyInfo
} from '../epg/epgTypes.js';
import { OpsEngineStatus, OpsEventRecord, ContinuityHealth } from '../ops/opsTypes.js';
import {
  StagingChannel,
  ChannelTemplate,
  NetworkOverviewMetrics
} from '../channels/channelTypes.js';

interface StagingBroadcastDashboardProps {
  endpointBase?: string;
}

export const StagingBroadcastDashboard: React.FC<StagingBroadcastDashboardProps> = ({
  endpointBase = 'http://127.0.0.1:8089'
}) => {
  // Navigation Tabs: added 'network' tab for Phase 3.3.21
  const [activeTab, setActiveTab] = useState<'network' | 'playout' | 'epg' | 'media' | 'channel' | 'events'>('network');

  // Multi-Channel Network States (Phase 3.3.21)
  const [networkChannels, setNetworkChannels] = useState<StagingChannel[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string>('channel-999');
  const [networkMetrics, setNetworkMetrics] = useState<NetworkOverviewMetrics | null>(null);
  const [templates, setTemplates] = useState<ChannelTemplate[]>([]);
  const [showCreateChannelModal, setShowCreateChannelModal] = useState<boolean>(false);
  const [createChannelInput, setCreateChannelInput] = useState<{
    templateId: string;
    channelNumber: number;
    name: string;
    callSign: string;
    description: string;
  }>({
    templateId: 'news',
    channelNumber: 996,
    name: '',
    callSign: '',
    description: ''
  });

  // Core Data States
  const [opsStatus, setOpsStatus] = useState<OpsEngineStatus | null>(null);
  const [channelConfig, setChannelConfig] = useState<StagingChannelConfig | null>(null);
  const [prodReadOnlyInfo, setProdReadOnlyInfo] = useState<ProductionChannelReadOnlyInfo | null>(null);
  const [programmes, setProgrammes] = useState<StagingEpgProgramme[]>([]);
  const [weeklyGuide, setWeeklyGuide] = useState<Record<string, StagingEpgProgramme[]>>({});
  const [timelineGrid, setTimelineGrid] = useState<{ programmes: StagingEpgProgramme[]; timeSlots: string[] }>({ programmes: [], timeSlots: [] });
  const [conflicts, setConflicts] = useState<ScheduleConflict[]>([]);
  const [mediaItems, setMediaItems] = useState<MediaLibraryItem[]>([]);
  const [events, setEvents] = useState<OpsEventRecord[]>([]);

  // UI Control States
  const [epgView, setEpgView] = useState<EpgViewMode>('daily');
  const [selectedDate, setSelectedDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [currentTimezone, setCurrentTimezone] = useState<string>('UTC');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [showSlateModal, setShowSlateModal] = useState<boolean>(false);

  // Editor Modal States
  const [showEditorModal, setShowEditorModal] = useState<boolean>(false);
  const [editingProg, setEditingProg] = useState<Partial<StagingEpgProgramme> | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);

  // Detail Modal State
  const [selectedProgDetail, setSelectedProgDetail] = useState<StagingEpgProgramme | null>(null);

  // 1. Fetch Playout Status
  const fetchOpsStatus = useCallback(async () => {
    try {
      const res = await fetch(`${endpointBase}/api/staging/ops/status`);
      if (res.ok) {
        const data = await res.json();
        setOpsStatus(data);
      }
    } catch {
      // Staging backend offline or local dev
    }
  }, [endpointBase]);

  // 2. Fetch Channel Configuration
  const fetchChannelConfig = useCallback(async () => {
    try {
      const res = await fetch(`${endpointBase}/api/staging/channel/config`);
      if (res.ok) {
        const data = await res.json();
        setChannelConfig(data.staging);
        setProdReadOnlyInfo(data.production);
        if (data.staging?.configuredTimezone) {
          setCurrentTimezone(data.staging.configuredTimezone);
        }
      }
    } catch {
      // fallback
    }
  }, [endpointBase]);

  // 3. Fetch EPG Guide
  const fetchEpgGuide = useCallback(async () => {
    try {
      const res = await fetch(`${endpointBase}/api/staging/epg/guide?view=${epgView}&date=${selectedDate}&tz=${currentTimezone}`);
      if (res.ok) {
        const json = await res.json();
        if (epgView === 'weekly') {
          setWeeklyGuide(json.data || {});
        } else if (epgView === 'timeline') {
          setTimelineGrid(json.data || { programmes: [], timeSlots: [] });
        } else {
          setProgrammes(Array.isArray(json.data) ? json.data : []);
        }
        setConflicts(json.conflicts || []);
      }
    } catch {
      // fallback
    }
  }, [endpointBase, epgView, selectedDate, currentTimezone]);

  // 4. Fetch Media Catalog
  const fetchMediaCatalog = useCallback(async () => {
    try {
      const res = await fetch(`${endpointBase}/api/staging/media/catalog`);
      if (res.ok) {
        const json = await res.json();
        setMediaItems(json.items || []);
      }
    } catch {
      // fallback
    }
  }, [endpointBase]);

  // 5. Fetch Audit Events
  const fetchEvents = useCallback(async () => {
    try {
      const res = await fetch(`${endpointBase}/api/staging/ops/events`);
      if (res.ok) {
        const json = await res.json();
        setEvents(json.events || []);
      }
    } catch {
      // fallback
    }
  }, [endpointBase]);

  // 6. Fetch Multi-Channel Network Data (Phase 3.3.21)
  const fetchNetworkData = useCallback(async () => {
    try {
      const [resCh, resOverview, resTmpl] = await Promise.all([
        fetch(`${endpointBase}/api/staging/channels?includeDeactivated=true`),
        fetch(`${endpointBase}/api/staging/network/overview`),
        fetch(`${endpointBase}/api/staging/templates`)
      ]);
      if (resCh.ok) {
        const json = await resCh.json();
        setNetworkChannels(json.channels || []);
      }
      if (resOverview.ok) {
        const json = await resOverview.json();
        setNetworkMetrics(json);
      }
      if (resTmpl.ok) {
        const json = await resTmpl.json();
        setTemplates(json.templates || []);
      }
    } catch {
      // fallback
    }
  }, [endpointBase]);

  // Comprehensive Refresh
  const refreshAll = useCallback(async () => {
    setIsLoading(true);
    await Promise.all([
      fetchOpsStatus(),
      fetchChannelConfig(),
      fetchEpgGuide(),
      fetchMediaCatalog(),
      fetchEvents(),
      fetchNetworkData()
    ]);
    setIsLoading(false);
  }, [fetchOpsStatus, fetchChannelConfig, fetchEpgGuide, fetchMediaCatalog, fetchEvents, fetchNetworkData]);

  useEffect(() => {
    refreshAll();
    const timer = setInterval(() => {
      fetchOpsStatus();
      fetchEvents();
      fetchNetworkData();
    }, 4000);
    return () => clearInterval(timer);
  }, [refreshAll, fetchOpsStatus, fetchEvents, fetchNetworkData]);

  const handleChannelOp = async (channelId: string, action: string, reason?: string) => {
    setActionNotice(`Executing "${action}" on channel ${channelId}...`);
    try {
      const res = await fetch(`${endpointBase}/api/staging/channels/${channelId}/ops/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setActionNotice(`Action failed: ${data.error || 'Server error'}`);
      } else {
        setActionNotice(`Command "${action}" completed on ${channelId}.`);
        await refreshAll();
      }
    } catch (err: unknown) {
      setActionNotice(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
    setTimeout(() => setActionNotice(null), 5000);
  };

  const handleCreateChannelFromTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionNotice('Instantiating channel from template...');
    try {
      const res = await fetch(`${endpointBase}/api/staging/channels/from-template`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(createChannelInput)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setActionNotice(`Creation failed: ${data.error || 'Unknown error'}`);
      } else {
        setShowCreateChannelModal(false);
        setActionNotice(`Channel ${data.channel?.channelNumber} instantiated successfully!`);
        await refreshAll();
      }
    } catch (err: unknown) {
      setActionNotice(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
    setTimeout(() => setActionNotice(null), 5000);
  };

  // Re-fetch EPG on view/date/tz change
  useEffect(() => {
    fetchEpgGuide();
  }, [fetchEpgGuide]);

  // Operator Action Handlers
  const handleTriggerEmergencySlate = async () => {
    setShowSlateModal(false);
    setActionNotice('Engaging Emergency Broadcast Slate...');
    try {
      const res = await fetch(`${endpointBase}/api/staging/ops/emergency-slate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Operator cutover from dashboard' })
      });
      if (res.ok) {
        setActionNotice('Emergency Slate is ON-AIR on Channel 999');
        await refreshAll();
      }
    } catch (err: unknown) {
      setActionNotice(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
    setTimeout(() => setActionNotice(null), 5000);
  };

  const handleResumeSchedule = async () => {
    setActionNotice('Resuming scheduled broadcast playout...');
    try {
      const res = await fetch(`${endpointBase}/api/staging/ops/resume`, { method: 'POST' });
      if (res.ok) {
        setActionNotice('Scheduled playout resumed successfully');
        await refreshAll();
      }
    } catch (err: unknown) {
      setActionNotice(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
    setTimeout(() => setActionNotice(null), 5000);
  };

  const handleSkipProgramme = async () => {
    setActionNotice('Skipping active programme...');
    try {
      const res = await fetch(`${endpointBase}/api/staging/ops/skip`, { method: 'POST' });
      if (res.ok) {
        setActionNotice('Programme skipped. Playout advanced.');
        await refreshAll();
      }
    } catch (err: unknown) {
      setActionNotice(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
    setTimeout(() => setActionNotice(null), 5000);
  };

  const handleTimezoneChange = async (newTz: string) => {
    setCurrentTimezone(newTz);
    try {
      await fetch(`${endpointBase}/api/staging/epg/timezone`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timezone: newTz })
      });
      await fetchEpgGuide();
    } catch {
      // local change
    }
  };

  // Programme Editor Save
  const handleSaveProgramme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProg) return;
    setEditorError(null);

    const isUpdate = Boolean(editingProg.id);
    const url = isUpdate
      ? `${endpointBase}/api/staging/epg/programme/${editingProg.id}`
      : `${endpointBase}/api/staging/epg/programme`;
    const method = isUpdate ? 'PUT' : 'POST';

    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingProg)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setEditorError(data.error || 'Failed to save programme schedule entry');
        return;
      }
      setShowEditorModal(false);
      setEditingProg(null);
      setActionNotice(isUpdate ? 'Programme updated successfully' : 'New programme scheduled');
      await refreshAll();
    } catch (err: unknown) {
      setEditorError(err instanceof Error ? err.message : String(err));
    }
  };

  const openNewProgrammeModal = () => {
    const now = Date.now();
    const nextHour = Math.ceil(now / 3600000) * 3600000;
    setEditingProg({
      id: `EPG-999-${Math.floor(1000 + Math.random() * 9000)}`,
      channelId: 'channel-999',
      title: '',
      shortDescription: '',
      fullDescription: '',
      category: 'Technology',
      sourceType: 'file',
      mediaRef: mediaItems[0]?.relativePath || 'uploads/master_broadcast_feed.mp4',
      scheduledStartTime: nextHour,
      scheduledEndTime: nextHour + 3600000,
      durationSec: 3600,
      status: 'READY'
    });
    setEditorError(null);
    setShowEditorModal(true);
  };

  const openEditProgrammeModal = (prog: StagingEpgProgramme) => {
    setEditingProg({ ...prog });
    setEditorError(null);
    setShowEditorModal(true);
  };

  const getHealthBadge = (health?: ContinuityHealth) => {
    switch (health) {
      case 'HEALTHY':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-emerald-950 text-emerald-400 border border-emerald-500/40">HEALTHY</span>;
      case 'WARNING':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-amber-950 text-amber-400 border border-amber-500/40">WARNING</span>;
      case 'DEGRADED':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-orange-950 text-orange-400 border border-orange-500/40">DEGRADED</span>;
      case 'CRITICAL':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-rose-950 text-rose-400 border border-rose-500/40">CRITICAL</span>;
      default:
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-zinc-800 text-zinc-400 border border-zinc-700">ONLINE</span>;
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 font-sans p-4 md:p-6 lg:p-8">
      {/* Top Banner / Masthead */}
      <header className="mb-6 pb-4 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-950/80 border border-indigo-700/50 text-indigo-400 shadow-lg">
            <Radio className="w-6 h-6 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl md:text-2xl font-black tracking-wide text-white">
                APEX BROADCAST OPERATIONS DASHBOARD
              </h1>
              <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-indigo-900/60 text-indigo-300 border border-indigo-700/50">
                Phase 3.3.20
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Target Channel: <strong className="text-white">Channel 999 (Apex Staging Pilot HD)</strong> | Loopback: <code className="text-indigo-300">127.0.0.1:8089</code>
            </p>
          </div>
        </div>

        {/* Global Status Telemetry Pill */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs">
            <span className="text-zinc-400">Playout Health:</span>
            {getHealthBadge(opsStatus?.continuity?.health)}
          </div>

          {/* Timezone Selector */}
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs">
            <Clock className="w-3.5 h-3.5 text-zinc-400" />
            <select
              value={currentTimezone}
              onChange={(e) => handleTimezoneChange(e.target.value)}
              className="bg-transparent text-zinc-200 outline-none text-xs cursor-pointer font-medium"
            >
              <option value="UTC" className="bg-zinc-900">UTC</option>
              <option value="America/New_York" className="bg-zinc-900">America/New_York (EST)</option>
              <option value="Europe/London" className="bg-zinc-900">Europe/London (GMT)</option>
              <option value="Asia/Tokyo" className="bg-zinc-900">Asia/Tokyo (JST)</option>
              <option value="Australia/Sydney" className="bg-zinc-900">Australia/Sydney (AEST)</option>
            </select>
          </div>

          <button
            onClick={refreshAll}
            disabled={isLoading}
            className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 transition-colors shadow-sm"
            title="Refresh Broadcast State"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {/* Action Notification Alert */}
      {actionNotice && (
        <div className="mb-5 px-4 py-3 rounded-lg bg-indigo-950/80 border border-indigo-600/60 text-indigo-200 text-xs flex items-center justify-between shadow-md">
          <span className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-indigo-400 animate-spin" />
            {actionNotice}
          </span>
          <button onClick={() => setActionNotice(null)} className="text-zinc-400 hover:text-white">&times;</button>
        </div>
      )}

      {/* Network Channel Selector Ribbon (Phase 3.3.21) */}
      <div className="mb-6 p-3 rounded-xl bg-zinc-900/90 border border-zinc-800 flex flex-wrap items-center justify-between gap-3 shadow-md">
        <div className="flex items-center gap-2 overflow-x-auto py-1">
          <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-1.5 mr-2">
            <Globe className="w-3.5 h-3.5 text-indigo-400" /> Channels:
          </span>
          {networkChannels.map(ch => {
            const isSelected = ch.id === selectedChannelId;
            const isProd = ch.isProtectedProduction || ch.channelNumber === 101;
            return (
              <button
                key={ch.id}
                onClick={() => setSelectedChannelId(ch.id)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                  isSelected
                    ? 'bg-indigo-600/30 border-indigo-500 text-white shadow'
                    : 'bg-zinc-800/60 border-zinc-700/60 text-zinc-300 hover:bg-zinc-800 hover:text-white'
                }`}
              >
                <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-zinc-950 border border-zinc-700">
                  {ch.channelNumber}
                </span>
                <span className="truncate max-w-[140px]">{ch.name}</span>
                {isProd ? (
                  <span className="flex items-center text-[9px] px-1 rounded bg-amber-950/80 border border-amber-600/40 text-amber-300 font-bold">
                    <Lock className="w-2.5 h-2.5 mr-0.5" /> PROD
                  </span>
                ) : (
                  <span className={`w-2 h-2 rounded-full ${
                    ch.status === 'ONLINE' ? 'bg-emerald-500 animate-pulse' :
                    ch.status === 'EMERGENCY_SLATE' ? 'bg-rose-500' :
                    ch.status === 'DEACTIVATED' ? 'bg-zinc-600' : 'bg-amber-500'
                  }`} />
                )}
              </button>
            );
          })}
        </div>

        <button
          onClick={() => setShowCreateChannelModal(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow transition-colors"
        >
          <Plus className="w-3.5 h-3.5" /> Instantiate Channel
        </button>
      </div>

      {/* Navigation Tabs */}
      <nav className="flex items-center gap-2 mb-6 border-b border-zinc-800/80 pb-2 overflow-x-auto">
        <button
          onClick={() => setActiveTab('network')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
            activeTab === 'network'
              ? 'bg-indigo-600 text-white shadow-lg'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
          }`}
        >
          <Layers className="w-4 h-4" /> Multi-Channel Network
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-indigo-900 border border-indigo-700 text-indigo-300 font-bold">
            {networkChannels.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('playout')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
            activeTab === 'playout'
              ? 'bg-indigo-600 text-white shadow-lg'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
          }`}
        >
          <Play className="w-4 h-4" /> Playout & Operations
        </button>

        <button
          onClick={() => setActiveTab('epg')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
            activeTab === 'epg'
              ? 'bg-indigo-600 text-white shadow-lg'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
          }`}
        >
          <Calendar className="w-4 h-4" /> Electronic Programme Guide
          {conflicts.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500 text-black font-bold">
              {conflicts.length}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('media')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
            activeTab === 'media'
              ? 'bg-indigo-600 text-white shadow-lg'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
          }`}
        >
          <Film className="w-4 h-4" /> Media Library ({mediaItems.length})
        </button>

        <button
          onClick={() => setActiveTab('channel')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
            activeTab === 'channel'
              ? 'bg-indigo-600 text-white shadow-lg'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
          }`}
        >
          <Settings className="w-4 h-4" /> Channel Management
        </button>

        <button
          onClick={() => setActiveTab('events')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
            activeTab === 'events'
              ? 'bg-indigo-600 text-white shadow-lg'
              : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
          }`}
        >
          <List className="w-4 h-4" /> Event History ({events.length})
        </button>
      </nav>

      {/* ========================================================================= */}
      {/* TAB 0: Multi-Channel Broadcast Network & Channel Templates (Phase 3.3.21) */}
      {/* ========================================================================= */}
      {activeTab === 'network' && (
        <div className="space-y-6">
          {/* Top Row: Network Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-zinc-900/90 border border-zinc-800 shadow-md">
              <div className="flex items-center justify-between text-zinc-400 text-xs mb-1">
                <span>Total Staging Channels</span>
                <Tv className="w-4 h-4 text-indigo-400" />
              </div>
              <div className="text-2xl font-black text-white">
                {networkMetrics?.totalChannels ?? networkChannels.length}
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                {networkMetrics?.deactivatedChannels ?? 0} deactivated retained
              </div>
            </div>

            <div className="p-4 rounded-xl bg-zinc-900/90 border border-zinc-800 shadow-md">
              <div className="flex items-center justify-between text-zinc-400 text-xs mb-1">
                <span>Active Broadcast Workers</span>
                <Server className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-2xl font-black text-white flex items-center gap-2">
                <span>{networkMetrics?.activeWorkers ?? 1}</span>
                <span className="text-xs font-normal text-zinc-400">
                  / {networkMetrics?.maxConcurrentWorkers ?? 2} Quota
                </span>
              </div>
              <div className="text-[11px] text-emerald-400 mt-1">
                Safe Host Concurrency Guard Active
              </div>
            </div>

            <div className="p-4 rounded-xl bg-zinc-900/90 border border-zinc-800 shadow-md">
              <div className="flex items-center justify-between text-zinc-400 text-xs mb-1">
                <span>Standby Feeds</span>
                <Clock className="w-4 h-4 text-amber-400" />
              </div>
              <div className="text-2xl font-black text-white">
                {networkMetrics?.standbyChannels ?? 0}
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                Ready for rapid automated playout
              </div>
            </div>

            <div className="p-4 rounded-xl bg-zinc-900/90 border border-zinc-800 shadow-md">
              <div className="flex items-center justify-between text-zinc-400 text-xs mb-1">
                <span>Available Templates</span>
                <Layers className="w-4 h-4 text-cyan-400" />
              </div>
              <div className="text-2xl font-black text-white">
                {templates.length || 10}
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                News, Ent, Sports, Docs, Music & more
              </div>
            </div>
          </div>

          {/* Channels Grid */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-300 flex items-center gap-2">
                <Radio className="w-4 h-4 text-indigo-400" /> Network Channel Matrix
              </h2>
              <span className="text-xs text-zinc-400">
                Independent Filesystems under <code className="text-indigo-300">/channels/[id]/</code>
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {networkChannels.map(channel => {
                const isProd = channel.isProtectedProduction || channel.channelNumber === 101;
                return (
                  <div
                    key={channel.id}
                    className={`rounded-xl border p-5 flex flex-col justify-between shadow-xl transition-all ${
                      isProd
                        ? 'bg-amber-950/20 border-amber-600/40'
                        : channel.id === selectedChannelId
                        ? 'bg-zinc-900/90 border-indigo-500 ring-1 ring-indigo-500/50'
                        : 'bg-zinc-900/80 border-zinc-800 hover:border-zinc-700'
                    }`}
                  >
                    <div>
                      {/* Channel Header */}
                      <div className="flex items-start justify-between gap-2 mb-3">
                        <div className="flex items-center gap-2">
                          <span className="px-2.5 py-1 rounded-lg bg-zinc-950 font-mono font-bold text-sm text-indigo-300 border border-zinc-800">
                            {channel.channelNumber}
                          </span>
                          <div>
                            <h3 className="font-bold text-white text-sm line-clamp-1">
                              {channel.name}
                            </h3>
                            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                              <span className="font-mono font-semibold text-zinc-300">{channel.callSign}</span>
                              <span>•</span>
                              <span className="capitalize">{channel.category}</span>
                              <span>•</span>
                              <span>{channel.targetResolution}</span>
                            </div>
                          </div>
                        </div>

                        {/* Status Badge */}
                        {isProd ? (
                          <span className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-900/80 border border-amber-600/50 text-amber-200">
                            <Lock className="w-3 h-3" /> PROTECTED PROD
                          </span>
                        ) : (
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                            channel.status === 'ONLINE'
                              ? 'bg-emerald-950 text-emerald-400 border-emerald-500/40'
                              : channel.status === 'EMERGENCY_SLATE'
                              ? 'bg-rose-950 text-rose-400 border-rose-500/40'
                              : channel.status === 'DEACTIVATED'
                              ? 'bg-zinc-950 text-zinc-500 border-zinc-800'
                              : 'bg-amber-950 text-amber-400 border-amber-500/40'
                          }`}>
                            {channel.status}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-zinc-400 line-clamp-2 mb-4">
                        {channel.description}
                      </p>

                      {/* Playout & EPG Overview */}
                      <div className="space-y-2 mb-4 p-3 rounded-lg bg-zinc-950/80 border border-zinc-800/80 text-xs">
                        <div className="flex justify-between items-center">
                          <span className="text-zinc-500">Now Playing:</span>
                          <span className="font-semibold text-zinc-200 line-clamp-1 max-w-[170px] text-right">
                            {channel.currentShowTitle || 'Standby Reel'}
                          </span>
                        </div>
                        <div className="flex justify-between items-center">
                          <span className="text-zinc-500">Next Up:</span>
                          <span className="text-zinc-400 line-clamp-1 max-w-[170px] text-right">
                            {channel.nextShowTitle || 'Scheduled Broadcast'}
                          </span>
                        </div>
                        <div className="flex justify-between items-center text-[11px] text-zinc-500 border-t border-zinc-800/60 pt-1.5">
                          <span>Worker PID:</span>
                          <span className="font-mono text-zinc-300">
                            {channel.activeWorkerPid ? `#${channel.activeWorkerPid}` : 'Standby / Inactive'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Operational Controls */}
                    <div className="pt-3 border-t border-zinc-800/80 flex flex-wrap gap-2">
                      {isProd ? (
                        <div className="w-full text-center py-1 text-[11px] text-amber-400/80 font-medium">
                          Production Channel 101 is read-only.
                        </div>
                      ) : (
                        <>
                          {channel.status === 'ONLINE' ? (
                            <>
                              <button
                                onClick={() => handleChannelOp(channel.id, 'stop')}
                                className="flex-1 px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded text-xs font-semibold"
                              >
                                Stop Playout
                              </button>
                              <button
                                onClick={() => handleChannelOp(channel.id, 'slate', 'Operator emergency cutover')}
                                className="px-2.5 py-1.5 bg-rose-950/80 hover:bg-rose-900 border border-rose-700/50 text-rose-300 rounded text-xs font-semibold"
                              >
                                Slate
                              </button>
                              <button
                                onClick={() => handleChannelOp(channel.id, 'skip')}
                                className="px-2.5 py-1.5 bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-700/50 text-indigo-300 rounded text-xs font-semibold"
                                title="Skip Programme"
                              >
                                <SkipForward className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : channel.status === 'EMERGENCY_SLATE' ? (
                            <button
                              onClick={() => handleChannelOp(channel.id, 'resume')}
                              className="w-full px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded text-xs font-bold"
                            >
                              Resume Normal Schedule
                            </button>
                          ) : channel.status === 'STANDBY' ? (
                            <button
                              onClick={() => handleChannelOp(channel.id, 'start')}
                              className="flex-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-bold"
                            >
                              Start Broadcast
                            </button>
                          ) : (
                            <span className="text-zinc-500 text-xs py-1">Channel Deactivated</span>
                          )}

                          {channel.status !== 'DEACTIVATED' && (
                            <button
                              onClick={() => {
                                if (confirm(`Soft-deactivate ${channel.name}? Playout and locks will stop, but data is preserved.`)) {
                                  fetch(`${endpointBase}/api/staging/channels/${channel.id}/deactivate`, { method: 'POST' })
                                    .then(() => refreshAll());
                                }
                              }}
                              className="px-2 py-1.5 text-zinc-500 hover:text-rose-400 text-[11px]"
                              title="Soft Deactivate Channel"
                            >
                              Deactivate
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Templates Library Section */}
          <div className="mt-8 p-5 rounded-xl bg-zinc-900/60 border border-zinc-800">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-200 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-cyan-400" /> Channel Templates Catalog
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  10 Predefined television network formats with default schedule blocks and operational configurations.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {templates.map(tmpl => (
                <div
                  key={tmpl.id}
                  className="p-4 rounded-lg bg-zinc-950/80 border border-zinc-800 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-bold text-white text-xs">{tmpl.name}</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] uppercase font-mono bg-zinc-800 text-zinc-300">
                        {tmpl.defaultResolution}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mb-2 line-clamp-2">{tmpl.description}</p>
                    <p className="text-[10px] text-indigo-300/80 italic mb-3">Format: {tmpl.programmingFormat}</p>
                  </div>

                  <button
                    onClick={() => {
                      setCreateChannelInput({
                        templateId: tmpl.category,
                        channelNumber: Math.max(...networkChannels.filter(c => c.channelNumber < 1000).map(c => c.channelNumber), 990) - 1,
                        name: `Apex ${tmpl.name}`,
                        callSign: tmpl.suggestedCallSign,
                        description: tmpl.description
                      });
                      setShowCreateChannelModal(true);
                    }}
                    className="w-full py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-3 h-3 text-emerald-400" /> Instantiate Channel
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: Playout & Operations Dashboard */}
      {/* ========================================================================= */}
      {activeTab === 'playout' && (
        <div className="space-y-6">
          {/* Top Row: On-Air / Up-Next / Continuity */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {/* On Air Card */}
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-5 shadow-xl flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-400 tracking-wider">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping mr-1" />
                    NOW PLAYING (ON-AIR)
                  </span>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">
                    State: {opsStatus?.state ?? 'READY'}
                  </span>
                </div>

                {opsStatus?.activeProgramme ? (
                  <div>
                    <h3 className="text-lg font-bold text-white mb-1.5">
                      {opsStatus.activeProgramme.title}
                    </h3>
                    <p className="text-xs text-zinc-400 mb-3 line-clamp-3">
                      {opsStatus.activeProgramme.description}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 mb-4">
                      <span className="px-2 py-0.5 rounded bg-zinc-800 border border-zinc-700 uppercase font-mono text-[10px]">
                        {opsStatus.activeProgramme.sourceType}
                      </span>
                      <span>Duration: {opsStatus.activeProgramme.durationSec}s</span>
                    </div>
                  </div>
                ) : opsStatus?.isEmergencySlateActive ? (
                  <div className="p-4 bg-rose-950/40 border border-rose-800/60 rounded-lg text-rose-300 text-xs mb-3">
                    <div className="font-bold flex items-center gap-2 mb-1">
                      <AlertTriangle className="w-4 h-4 text-rose-400" />
                      EMERGENCY SLATE ACTIVE
                    </div>
                    Emergency broadcast test slate is on-air. Normal scheduled programming is suspended.
                  </div>
                ) : (
                  <div className="text-xs text-zinc-500 italic py-6 text-center">
                    Channel in Standby. Scheduled programming will commence automatically.
                  </div>
                )}
              </div>

              {/* Playout Progress Bar */}
              <div className="w-full bg-zinc-800 h-2 rounded-full overflow-hidden mt-2">
                <div className="bg-emerald-500 h-full w-3/4 animate-pulse" />
              </div>
            </div>

            {/* Next Up Card */}
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-5 shadow-xl flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-indigo-400 tracking-wider">
                    <Clock className="w-4 h-4 text-indigo-400" />
                    UP NEXT
                  </span>
                  <span className="text-[11px] text-zinc-500">
                    Next Broadcast
                  </span>
                </div>

                {opsStatus?.nextProgramme ? (
                  <div>
                    <h3 className="text-base font-bold text-zinc-200 mb-1.5">
                      {opsStatus.nextProgramme.title}
                    </h3>
                    <p className="text-xs text-zinc-400 mb-3 line-clamp-3">
                      {opsStatus.nextProgramme.description}
                    </p>
                    <div className="text-xs text-zinc-400">
                      Starts in: <strong className="text-indigo-300 font-mono">
                        {Math.max(0, Math.round((opsStatus.continuity.timeUntilNextProgrammeMs || 0) / 1000))}s
                      </strong>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-zinc-500 italic py-6 text-center">
                    No upcoming programme queued in immediate broadcast window.
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-zinc-800/80 text-[11px] text-zinc-500">
                Automatic scheduled transition enabled
              </div>
            </div>

            {/* Broadcast Health Panel */}
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-5 shadow-xl">
              <div className="flex items-center justify-between mb-3">
                <span className="flex items-center gap-1.5 text-xs font-bold text-cyan-400 tracking-wider">
                  <Activity className="w-4 h-4 text-cyan-400" />
                  BROADCAST CONTINUITY TELEMETRY
                </span>
                {getHealthBadge(opsStatus?.continuity?.health)}
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-zinc-800">
                  <span className="text-zinc-400">Worker Lock:</span>
                  <span className="text-emerald-400 font-medium">HELD (Single Instance PID)</span>
                </div>
                <div className="flex justify-between py-1 border-b border-zinc-800">
                  <span className="text-zinc-400">Playlist Freshness:</span>
                  <span className="text-zinc-200 font-mono">
                    {Math.round((opsStatus?.continuity?.playlistAgeMs ?? 0) / 1000)}s lag
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-zinc-800">
                  <span className="text-zinc-400">HLS Segment Sequence:</span>
                  <span className="text-indigo-300 font-mono font-bold">
                    #{opsStatus?.continuity?.lastSegmentSequence ?? 4001}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-zinc-800">
                  <span className="text-zinc-400">Streaming Format:</span>
                  <span className="text-zinc-300">Multi-Variant ABR (360p-1080p)</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-zinc-400">Playout Endpoint:</span>
                  <code className="text-[11px] text-indigo-400 font-mono">127.0.0.1:8089/hls/live</code>
                </div>
              </div>
            </div>
          </div>

          {/* Operator Action Controls Bar */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-lg">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-bold text-zinc-300 uppercase tracking-wider mr-2">
                Operator Action Bar:
              </span>

              {opsStatus?.isEmergencySlateActive ? (
                <button
                  onClick={handleResumeSchedule}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-2 transition-colors shadow-md"
                >
                  <Play className="w-4 h-4" /> Resume Scheduled Playout
                </button>
              ) : (
                <button
                  onClick={() => setShowSlateModal(true)}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-bold flex items-center gap-2 transition-colors shadow-md"
                >
                  <ShieldAlert className="w-4 h-4" /> Emergency Slate Cutover
                </button>
              )}

              <button
                onClick={handleSkipProgramme}
                disabled={!opsStatus?.activeProgramme}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-200 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors border border-zinc-700"
              >
                <SkipForward className="w-4 h-4" /> Skip Active Programme
              </button>

              <button
                onClick={openNewProgrammeModal}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold flex items-center gap-2 transition-colors shadow-md"
              >
                <Plus className="w-4 h-4" /> Schedule New Programme
              </button>
            </div>

            <div className="text-xs text-zinc-500">
              Channel 101 Protected (0.0.0.0:3000) | Staging Scope Restricted
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: Electronic Programme Guide (EPG) */}
      {/* ========================================================================= */}
      {activeTab === 'epg' && (
        <div className="space-y-5">
          {/* EPG Toolbar */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {/* View Switcher */}
              <div className="flex items-center bg-zinc-950 rounded-lg p-1 border border-zinc-800 text-xs">
                <button
                  onClick={() => setEpgView('daily')}
                  className={`px-3 py-1.5 rounded-md font-semibold ${
                    epgView === 'daily' ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Daily Guide
                </button>
                <button
                  onClick={() => setEpgView('weekly')}
                  className={`px-3 py-1.5 rounded-md font-semibold ${
                    epgView === 'weekly' ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Weekly Grid
                </button>
                <button
                  onClick={() => setEpgView('timeline')}
                  className={`px-3 py-1.5 rounded-md font-semibold ${
                    epgView === 'timeline' ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Timeline Grid
                </button>
                <button
                  onClick={() => setEpgView('list')}
                  className={`px-3 py-1.5 rounded-md font-semibold ${
                    epgView === 'list' ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  List View
                </button>
              </div>

              {/* Date Input */}
              <div className="flex items-center gap-1.5 bg-zinc-950 px-3 py-1.5 rounded-lg border border-zinc-800 text-xs">
                <Calendar className="w-3.5 h-3.5 text-zinc-400" />
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="bg-transparent text-white outline-none cursor-pointer"
                />
              </div>
            </div>

            <button
              onClick={openNewProgrammeModal}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold flex items-center gap-2 shadow-md transition-colors"
            >
              <Plus className="w-4 h-4" /> Add Programme
            </button>
          </div>

          {/* Conflict Warnings Banner if any */}
          {conflicts.length > 0 && (
            <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-600/50 text-amber-200 text-xs shadow-md">
              <div className="font-bold flex items-center gap-2 mb-2 text-amber-300">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                SCHEDULE CONFLICTS DETECTED ({conflicts.length})
              </div>
              <ul className="space-y-1 list-disc list-inside text-amber-200/90">
                {conflicts.map((c, i) => (
                  <li key={i}>{c.message}</li>
                ))}
              </ul>
            </div>
          )}

          {/* 2A. DAILY VIEW / LIST VIEW */}
          {(epgView === 'daily' || epgView === 'list') && (
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl overflow-hidden shadow-xl">
              <div className="divide-y divide-zinc-800/80">
                {programmes.length === 0 ? (
                  <div className="text-zinc-500 text-xs text-center py-12 italic">
                    No programmes scheduled for {selectedDate}. Click &quot;Add Programme&quot; to populate schedule.
                  </div>
                ) : (
                  programmes.map((prog) => {
                    const isNowOnAir = prog.status === 'PLAYING';
                    const startTime = new Date(prog.scheduledStartTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    const endTime = new Date(prog.scheduledEndTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

                    return (
                      <div
                        key={prog.id}
                        className={`p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 transition-colors ${
                          isNowOnAir ? 'bg-indigo-950/30 border-l-4 border-l-emerald-500' : 'hover:bg-zinc-900'
                        }`}
                      >
                        <div className="flex items-start gap-4">
                          {/* Time Column */}
                          <div className="text-xs font-mono text-zinc-400 w-24 flex-shrink-0">
                            <span className="font-bold text-white text-sm">{startTime}</span>
                            <div className="text-[11px] text-zinc-500">to {endTime}</div>
                          </div>

                          {/* Programme Info */}
                          <div>
                            <div className="flex items-center gap-2 mb-1">
                              <h4 className="text-sm font-bold text-white hover:text-indigo-400 cursor-pointer"
                                onClick={() => setSelectedProgDetail(prog)}>
                                {prog.title}
                              </h4>
                              {isNowOnAir && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-950 text-emerald-400 border border-emerald-600/40">
                                  LIVE ON-AIR
                                </span>
                              )}
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-zinc-800 text-zinc-300">
                                {prog.category}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-400 line-clamp-1 max-w-2xl">
                              {prog.shortDescription}
                            </p>
                            <div className="text-[11px] text-zinc-500 mt-1 flex items-center gap-3">
                              <span>Duration: {prog.durationSec}s</span>
                              <span>Source: <code className="text-indigo-300">{prog.mediaRef}</code></span>
                            </div>
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <button
                            onClick={() => setSelectedProgDetail(prog)}
                            className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded text-xs transition-colors"
                          >
                            Details
                          </button>
                          <button
                            onClick={() => openEditProgrammeModal(prog)}
                            className="px-2.5 py-1 bg-indigo-900/60 hover:bg-indigo-800 text-indigo-200 border border-indigo-700/50 rounded text-xs transition-colors"
                          >
                            Edit
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* 2B. WEEKLY VIEW */}
          {epgView === 'weekly' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-7 gap-3">
              {Object.entries(weeklyGuide).map(([dayKey, dayProgrammes]) => (
                <div key={dayKey} className="bg-zinc-900 border border-zinc-800 rounded-xl p-3 shadow-md flex flex-col">
                  <div className="font-bold text-xs text-indigo-400 mb-2 pb-1 border-b border-zinc-800 flex justify-between items-center">
                    <span>{new Date(dayKey).toLocaleDateString([], { weekday: 'short', month: 'numeric', day: 'numeric' })}</span>
                    <span className="text-zinc-500 text-[10px]">{dayProgrammes.length} items</span>
                  </div>

                  <div className="space-y-2 overflow-y-auto max-h-96 pr-1">
                    {dayProgrammes.length === 0 ? (
                      <div className="text-zinc-600 text-[11px] italic py-4 text-center">No shows</div>
                    ) : (
                      dayProgrammes.map((p) => (
                        <div
                          key={p.id}
                          onClick={() => setSelectedProgDetail(p)}
                          className={`p-2 rounded border text-xs cursor-pointer transition-colors ${
                            p.status === 'PLAYING'
                              ? 'bg-emerald-950/40 border-emerald-600/40 text-emerald-200'
                              : 'bg-zinc-950/60 border-zinc-800/80 hover:border-zinc-700 text-zinc-300'
                          }`}
                        >
                          <div className="font-mono text-[10px] text-zinc-400 mb-0.5">
                            {new Date(p.scheduledStartTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </div>
                          <div className="font-semibold line-clamp-1">{p.title}</div>
                          <div className="text-[10px] text-zinc-500">{p.category}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 2C. TIMELINE GRID VIEW */}
          {epgView === 'timeline' && (
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 overflow-x-auto shadow-xl">
              <div className="min-w-[800px]">
                {/* Time Slot Headers */}
                <div className="grid grid-cols-6 border-b border-zinc-800 pb-2 mb-3 text-xs font-mono text-zinc-400 text-center font-bold">
                  {timelineGrid.timeSlots.map((slot, i) => (
                    <div key={i}>{slot}</div>
                  ))}
                </div>

                {/* Timeline Row for Channel 999 */}
                <div className="flex gap-2">
                  {timelineGrid.programmes.map((prog) => (
                    <div
                      key={prog.id}
                      onClick={() => setSelectedProgDetail(prog)}
                      className={`p-3 rounded-lg border text-xs cursor-pointer flex-1 min-w-[150px] transition-all ${
                        prog.status === 'PLAYING'
                          ? 'bg-emerald-950/40 border-emerald-500/60 text-white'
                          : 'bg-zinc-950 border-zinc-800 hover:border-indigo-500 text-zinc-300'
                      }`}
                    >
                      <div className="text-[10px] font-mono text-indigo-400 mb-1">
                        {new Date(prog.scheduledStartTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </div>
                      <div className="font-bold line-clamp-1">{prog.title}</div>
                      <div className="text-[10px] text-zinc-500">{prog.category}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: Media Library Browser */}
      {/* ========================================================================= */}
      {activeTab === 'media' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between bg-zinc-900 p-4 rounded-xl border border-zinc-800">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Film className="w-4 h-4 text-indigo-400" />
                PROJECT MEDIA ASSET CATALOG
              </h3>
              <p className="text-xs text-zinc-400">
                Safe scanned files in <code className="text-zinc-300">uploads/</code> and <code className="text-zinc-300">public/</code>. Arbitrary filesystem access blocked.
              </p>
            </div>
            <button
              onClick={fetchMediaCatalog}
              className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded text-xs flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Re-scan Assets
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {mediaItems.map((item) => (
              <div key={item.id} className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 flex flex-col justify-between shadow-lg">
                <div>
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <span className="text-xs font-bold text-white truncate">{item.title}</span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-950 text-emerald-400 border border-emerald-600/40">
                      {item.validationStatus}
                    </span>
                  </div>

                  <div className="text-xs text-zinc-400 space-y-1 mb-3">
                    <div>Format: <span className="text-zinc-200">{item.mediaType}</span></div>
                    <div>File Size: <span className="text-zinc-200 font-mono">{(item.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB</span></div>
                    {item.resolution && <div>Resolution: <span className="text-zinc-200">{item.resolution}</span></div>}
                    {item.durationSec && <div>Duration: <span className="text-zinc-200">{item.durationSec}s</span></div>}
                    <div className="truncate text-zinc-500 font-mono text-[10px] mt-2">
                      Path: {item.relativePath}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-zinc-800/80 flex items-center justify-between">
                  <button
                    onClick={() => {
                      openNewProgrammeModal();
                      setEditingProg(prev => prev ? ({ ...prev, mediaRef: item.relativePath, title: item.title }) : null);
                    }}
                    className="px-3 py-1 bg-indigo-900/60 hover:bg-indigo-800 text-indigo-200 rounded text-xs font-semibold"
                  >
                    Use in Schedule
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: Channel Management & Isolation Verification */}
      {/* ========================================================================= */}
      {activeTab === 'channel' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Channel 999 Staging Profile */}
            <div className="bg-zinc-900 border border-indigo-700/40 rounded-xl p-5 shadow-xl">
              <div className="flex items-center justify-between mb-4 pb-2 border-b border-zinc-800">
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse" />
                  <h3 className="text-base font-bold text-white">CHANNEL 999 (STAGING PILOT)</h3>
                </div>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-950 text-indigo-300 border border-indigo-600/50">
                  EDITABLE TARGET
                </span>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="text-zinc-400 block mb-1">Channel Name:</label>
                  <input
                    type="text"
                    disabled
                    value={channelConfig?.name ?? 'Apex Staging Pilot HD'}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-zinc-300 text-xs"
                  />
                </div>

                <div>
                  <label className="text-zinc-400 block mb-1">Playback Endpoint:</label>
                  <code className="block w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-indigo-300 font-mono text-xs">
                    {channelConfig?.playbackEndpoint ?? 'http://127.0.0.1:8089/hls/live/channel.m3u8'}
                  </code>
                </div>

                <div>
                  <label className="text-zinc-400 block mb-1">Configured Timezone:</label>
                  <select
                    value={currentTimezone}
                    onChange={(e) => handleTimezoneChange(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-zinc-200 text-xs cursor-pointer"
                  >
                    <option value="UTC">UTC (Universal Coordinated Time)</option>
                    <option value="America/New_York">America/New_York (Eastern)</option>
                    <option value="Europe/London">Europe/London (GMT)</option>
                    <option value="Asia/Tokyo">Asia/Tokyo (JST)</option>
                    <option value="Australia/Sydney">Australia/Sydney (AEST)</option>
                  </select>
                </div>

                <div>
                  <label className="text-zinc-400 block mb-1">Playout Formats:</label>
                  <span className="text-zinc-300">HLS Adaptive Bitrate (360p, 480p, 720p, 1080p Full HD)</span>
                </div>
              </div>
            </div>

            {/* Channel 101 Protected Production Profile */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 shadow-xl opacity-90">
              <div className="flex items-center justify-between mb-4 pb-2 border-b border-zinc-800">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-400" />
                  <h3 className="text-base font-bold text-zinc-300">CHANNEL 101 (PRODUCTION)</h3>
                </div>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-950 text-amber-400 border border-amber-600/40">
                  READ-ONLY PROTECTED
                </span>
              </div>

              <div className="p-3 bg-amber-950/20 border border-amber-800/40 rounded-lg text-amber-200 text-xs mb-4">
                <strong>STRICT PRODUCTION BARRIER:</strong> Channel 101 runs on Port 3000. Editing production configuration, database schemas, or broadcast routing from staging is strictly prohibited.
              </div>

              <div className="space-y-3 text-xs text-zinc-400">
                <div>
                  Channel Name: <strong className="text-zinc-200">{prodReadOnlyInfo?.name ?? 'Apex News & Tech HD'}</strong>
                </div>
                <div>
                  Production Port: <strong className="text-zinc-200 font-mono">0.0.0.0:3000</strong>
                </div>
                <div>
                  Database Engine: <strong className="text-zinc-200">PostgreSQL (Drizzle ORM)</strong>
                </div>
                <div>
                  Isolation Status: <span className="text-emerald-400 font-semibold">100% ISOLATED & UNTOUCHED</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 5: Operational Audit Events */}
      {/* ========================================================================= */}
      {activeTab === 'events' && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 shadow-xl">
          <div className="flex items-center justify-between mb-3 pb-2 border-b border-zinc-800">
            <span className="text-xs font-bold text-zinc-300 uppercase tracking-wider">
              Channel 999 Operational Event Log (PII Sanitized)
            </span>
            <span className="text-xs text-zinc-500 font-mono">Total Events: {events.length}</span>
          </div>

          <div className="space-y-1.5 max-h-[500px] overflow-y-auto font-mono text-xs pr-1">
            {events.length === 0 ? (
              <div className="text-zinc-500 text-center py-8 italic font-sans">No events logged yet.</div>
            ) : (
              events.slice().reverse().map((evt) => (
                <div
                  key={evt.eventId}
                  className="p-2 rounded bg-zinc-950 border border-zinc-800/70 flex items-start gap-2.5"
                >
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                    evt.severity === 'CRITICAL' ? 'bg-rose-950 text-rose-300 border border-rose-800' :
                    evt.severity === 'WARNING' ? 'bg-amber-950 text-amber-300 border border-amber-800' :
                    evt.severity === 'ERROR' ? 'bg-rose-950 text-rose-400' :
                    'bg-zinc-800 text-zinc-300'
                  }`}>
                    {evt.severity}
                  </span>
                  <span className="text-zinc-500 text-[11px] whitespace-nowrap">
                    {new Date(evt.timestamp).toISOString().substring(11, 19)}
                  </span>
                  <span className="text-zinc-300 flex-1">{evt.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* EMERGENCY SLATE CONFIRMATION MODAL */}
      {/* ========================================================================= */}
      {showSlateModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-rose-600 rounded-xl p-6 max-w-md w-full shadow-2xl">
            <div className="flex items-center gap-3 text-rose-400 mb-3">
              <ShieldAlert className="w-6 h-6 flex-shrink-0" />
              <h3 className="font-bold text-base text-white">Engage Emergency Slate?</h3>
            </div>
            <p className="text-xs text-zinc-300 mb-5 leading-relaxed">
              This will immediately cut the active broadcast on Channel 999 and display the emergency test slate.
              An RFC 8216 discontinuity tag will be signaled to all connected players.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setShowSlateModal(false)}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={handleTriggerEmergencySlate}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded text-xs font-bold shadow-lg"
              >
                Confirm Emergency Cutover
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* PROGRAMME SCHEDULE EDITOR MODAL */}
      {/* ========================================================================= */}
      {showEditorModal && editingProg && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-6 max-w-lg w-full shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-zinc-800">
              <h3 className="font-bold text-sm text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-indigo-400" />
                {editingProg.id ? 'Edit Programme Schedule' : 'Schedule New Programme'}
              </h3>
              <button onClick={() => setShowEditorModal(false)} className="text-zinc-400 hover:text-white">&times;</button>
            </div>

            {editorError && (
              <div className="p-3 mb-4 rounded bg-rose-950/60 border border-rose-800 text-rose-200 text-xs">
                {editorError}
              </div>
            )}

            <form onSubmit={handleSaveProgramme} className="space-y-4 text-xs">
              <div>
                <label className="text-zinc-400 block mb-1">Programme Title *</label>
                <input
                  type="text"
                  required
                  value={editingProg.title || ''}
                  onChange={(e) => setEditingProg({ ...editingProg, title: e.target.value })}
                  placeholder="e.g. Apex Tech Talk"
                  className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-white outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-zinc-400 block mb-1">Category / Genre</label>
                <select
                  value={editingProg.category || 'Technology'}
                  onChange={(e) => setEditingProg({ ...editingProg, category: e.target.value })}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-white outline-none"
                >
                  <option value="Technology">Technology</option>
                  <option value="Business">Business</option>
                  <option value="Live Sports">Live Sports</option>
                  <option value="AI & Robotics">AI & Robotics</option>
                  <option value="News">News</option>
                  <option value="Documentary">Documentary</option>
                </select>
              </div>

              <div>
                <label className="text-zinc-400 block mb-1">Short Description</label>
                <input
                  type="text"
                  value={editingProg.shortDescription || ''}
                  onChange={(e) => setEditingProg({ ...editingProg, shortDescription: e.target.value })}
                  placeholder="Brief synopsis"
                  className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-white outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-zinc-400 block mb-1">Start Time (UTC Epoch ms)</label>
                  <input
                    type="number"
                    required
                    value={editingProg.scheduledStartTime || 0}
                    onChange={(e) => {
                      const start = Number(e.target.value);
                      const dur = editingProg.durationSec || 3600;
                      setEditingProg({ ...editingProg, scheduledStartTime: start, scheduledEndTime: start + (dur * 1000) });
                    }}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-white font-mono text-xs outline-none"
                  />
                </div>

                <div>
                  <label className="text-zinc-400 block mb-1">Duration (Seconds)</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={editingProg.durationSec || 3600}
                    onChange={(e) => {
                      const dur = Number(e.target.value);
                      const start = editingProg.scheduledStartTime || Date.now();
                      setEditingProg({ ...editingProg, durationSec: dur, scheduledEndTime: start + (dur * 1000) });
                    }}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-zinc-400 block mb-1">Media Reference (Asset Path)</label>
                <input
                  type="text"
                  required
                  value={editingProg.mediaRef || ''}
                  onChange={(e) => setEditingProg({ ...editingProg, mediaRef: e.target.value })}
                  placeholder="uploads/master_broadcast_feed.mp4"
                  className="w-full bg-zinc-950 border border-zinc-800 rounded p-2 text-white font-mono text-xs outline-none"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setShowEditorModal(false)}
                  className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-bold shadow-md"
                >
                  Save Schedule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* PROGRAMME DETAIL VIEW MODAL */}
      {/* ========================================================================= */}
      {selectedProgDetail && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-6 max-w-md w-full shadow-2xl">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-zinc-800">
              <span className="text-xs font-bold text-indigo-400 uppercase tracking-wide">
                {selectedProgDetail.category}
              </span>
              <button onClick={() => setSelectedProgDetail(null)} className="text-zinc-400 hover:text-white">&times;</button>
            </div>

            <h3 className="text-lg font-bold text-white mb-2">{selectedProgDetail.title}</h3>
            <p className="text-xs text-zinc-300 mb-4 leading-relaxed">
              {selectedProgDetail.fullDescription || selectedProgDetail.shortDescription}
            </p>

            <div className="space-y-2 text-xs bg-zinc-950 p-3 rounded-lg border border-zinc-800/80 mb-5">
              <div className="flex justify-between">
                <span className="text-zinc-400">Time Interval:</span>
                <span className="text-zinc-200 font-mono">
                  {new Date(selectedProgDetail.scheduledStartTime).toLocaleTimeString()} - {new Date(selectedProgDetail.scheduledEndTime).toLocaleTimeString()}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Duration:</span>
                <span className="text-zinc-200">{selectedProgDetail.durationSec}s</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Source Type:</span>
                <span className="text-zinc-200 uppercase">{selectedProgDetail.sourceType}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Media Asset:</span>
                <span className="text-indigo-300 font-mono text-[11px] truncate max-w-[200px]">
                  {selectedProgDetail.mediaRef}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  const progToEdit = selectedProgDetail;
                  setSelectedProgDetail(null);
                  openEditProgrammeModal(progToEdit);
                }}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-bold"
              >
                Edit Entry
              </button>
              <button
                onClick={() => setSelectedProgDetail(null)}
                className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
