import React, { useMemo, useState } from 'react';
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { BarChart3, PieChart as PieChartIcon, Play, Zap } from 'lucide-react';
import { useBroadcast } from '../context/BroadcastContext';

/**
 * Anchors session-scoped metrics to the current browser broadcast runtime
 * so switching tabs inside Master Control preserves session counts.
 */
const BROADCAST_SESSION_STARTED_AT = Date.now();

type BreakdownViewMode = 'summary' | 'detailed';
type MetricBasis = 'count' | 'airtime';

interface PieSliceDatum {
  id: string;
  name: string;
  description: string;
  value: number;
  unit: string;
  color: string;
  fill: string;
  percent: number;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number;
    payload?: PieSliceDatum;
  }>;
}

const ChartTooltipContent: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;

  return (
    <div className="bg-[#090d16] border border-slate-700 rounded-lg px-3 py-2 shadow-xl text-xs">
      <div className="flex items-center gap-2">
        <span
          className="w-2.5 h-2.5 rounded-sm shrink-0"
          style={{ backgroundColor: item.color }}
        />
        <span className="font-semibold text-white">{item.name}</span>
      </div>
      <div className="mt-1 font-mono tabular-nums text-slate-300 flex items-center justify-between gap-4">
        <span>
          {item.value} {item.unit}
        </span>
        <span className="text-slate-100 font-bold">{item.percent.toFixed(1)}%</span>
      </div>
      <div className="mt-0.5 text-[11px] text-slate-400">{item.description}</div>
    </div>
  );
};

interface AdSessionAnalyticsDashboardProps {
  compactHeader?: boolean;
}

export const AdSessionAnalyticsDashboard: React.FC<AdSessionAnalyticsDashboardProps> = ({
  compactHeader = false,
}) => {
  const {
    activeChannel,
    playout,
    adEngineConfig,
    fireAdEngineSpotNow,
    tvChannelLogs,
  } = useBroadcast();

  const [viewMode, setViewMode] = useState<BreakdownViewMode>('summary');
  const [metricBasis, setMetricBasis] = useState<MetricBasis>('count');

  const sessionMetrics = useMemo(() => {
    const sessionLogs = tvChannelLogs.filter(
      (entry) => entry.timestamp >= BROADCAST_SESSION_STARTED_AT
    );

    // Count commercial video ad breaks (deduplicated across playout analytics, eventLogs, and channel logs)
    const playoutAdStarts = playout.eventLogs.filter(
      (evt) => evt.type === 'AD_BREAK_START'
    ).length;
    const logAdBreaks = sessionLogs.filter(
      (entry) => entry.eventType === 'AD_BREAK'
    ).length;
    const commercialSpotCount = Math.max(
      playout.analytics.adImpressions,
      playoutAdStarts,
      logAdBreaks
    );

    // Count non-linear sponsor overlays aired in the current session (L-Bar, Corner Promo, Auto Lower-Third)
    const sponsorOverlayLogs = sessionLogs.filter(
      (entry) =>
        entry.eventType === 'L_BAR' ||
        entry.eventType === 'CORNER_AD' ||
        (entry.eventType === 'LOWER_THIRD' && entry.triggerSource === 'AUTO ENGINE')
    );
    const sponsorOverlayCount = sponsorOverlayLogs.length;

    // Count program plays & live hot-switch content plays in the current session
    const playoutProgramStarts = playout.eventLogs.filter(
      (evt) => evt.type === 'PROGRAM_STARTED'
    ).length;
    const logProgramStarts = sessionLogs.filter(
      (entry) => entry.eventType === 'PROGRAM'
    ).length;
    const linearProgramCount = Math.max(
      playout.currentProgram ? 1 : 0,
      playoutProgramStarts,
      logProgramStarts
    );

    const playoutHotSwitchStarts = playout.eventLogs.filter(
      (evt) => evt.type === 'HOT_SWITCH_INITIATED'
    ).length;
    const logHotSwitches = sessionLogs.filter(
      (entry) => entry.eventType === 'HOT_SWITCH'
    ).length;
    const hotSwitchCount = Math.max(playoutHotSwitchStarts, logHotSwitches);

    const totalAdImpressions = commercialSpotCount + sponsorOverlayCount;
    const totalContentPlays = linearProgramCount + hotSwitchCount;

    // Airtime duration calculations (in seconds)
    const loggedAdBreakSeconds = sessionLogs
      .filter((entry) => entry.eventType === 'AD_BREAK')
      .reduce((acc, item) => acc + (item.durationSeconds || 0), 0);
    const commercialAirtimeSec =
      loggedAdBreakSeconds > 0
        ? loggedAdBreakSeconds
        : commercialSpotCount * (adEngineConfig.defaultDurationSeconds || 15);
    const overlayAirtimeSec = sponsorOverlayLogs.reduce(
      (acc, item) => acc + (item.durationSeconds > 0 ? item.durationSeconds : 15),
      0
    );
    const totalAdAirtimeSec = commercialAirtimeSec + overlayAirtimeSec;

    const totalSessionWatchSec = Math.max(1, playout.analytics.totalWatchTimeSeconds);
    const contentAirtimeSec = Math.max(
      1,
      totalSessionWatchSec > totalAdAirtimeSec
        ? totalSessionWatchSec - totalAdAirtimeSec
        : totalSessionWatchSec
    );
    const hotSwitchAirtimeSec = hotSwitchCount * 30;
    const linearContentAirtimeSec = Math.max(1, contentAirtimeSec - Math.min(contentAirtimeSec - 1, hotSwitchAirtimeSec));

    // Recent session continuity items (combining playout events & session channel logs)
    const recentSessionActivity = [
      ...playout.eventLogs
        .filter((e) => e.type === 'AD_BREAK_START' || e.type === 'PROGRAM_STARTED' || e.type === 'HOT_SWITCH_COMPLETED')
        .map((e) => ({
          id: e.id,
          timestamp: e.timestamp,
          kind: e.type === 'AD_BREAK_START' ? ('AD' as const) : ('CONTENT' as const),
          label: e.type === 'AD_BREAK_START' ? 'Ad Impression' : e.type === 'HOT_SWITCH_COMPLETED' ? 'Live Ingest' : 'Content Play',
          title: e.message,
        })),
      ...sessionLogs
        .filter((l) => l.eventType === 'L_BAR' || l.eventType === 'CORNER_AD')
        .map((l) => ({
          id: l.id,
          timestamp: l.timestamp,
          kind: 'AD' as const,
          label: l.eventType === 'L_BAR' ? 'L-Bar Ad' : 'Corner Ad',
          title: `${l.title} (${l.advertiserOrSource})`,
        })),
    ]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 4);

    return {
      commercialSpotCount,
      sponsorOverlayCount,
      totalAdImpressions,
      linearProgramCount,
      hotSwitchCount,
      totalContentPlays,
      commercialAirtimeSec,
      overlayAirtimeSec,
      totalAdAirtimeSec,
      linearContentAirtimeSec,
      hotSwitchAirtimeSec: Math.min(contentAirtimeSec - 1, hotSwitchAirtimeSec),
      contentAirtimeSec,
      recentSessionActivity,
    };
  }, [
    tvChannelLogs,
    playout.eventLogs,
    playout.analytics.adImpressions,
    playout.analytics.totalWatchTimeSeconds,
    playout.currentProgram,
    adEngineConfig.defaultDurationSeconds,
  ]);

  const rawSlices = useMemo<Omit<PieSliceDatum, 'percent'>[]>(() => {
    const unit = metricBasis === 'count' ? 'plays' : 'sec';

    if (viewMode === 'summary') {
      return [
        {
          id: 'ad-impressions',
          name: 'Ad Impressions',
          description: 'SCTE-35 commercials & on-air sponsor placements',
          value:
            metricBasis === 'count'
              ? sessionMetrics.totalAdImpressions
              : sessionMetrics.totalAdAirtimeSec,
          unit,
          color: '#f59e0b',
          fill: '#f59e0b',
        },
        {
          id: 'content-plays',
          name: 'Content Plays',
          description: 'Scheduled linear programs & live hot-switch feeds',
          value:
            metricBasis === 'count'
              ? sessionMetrics.totalContentPlays
              : sessionMetrics.contentAirtimeSec,
          unit,
          color: '#3b82f6',
          fill: '#3b82f6',
        },
      ];
    }

    return [
      {
        id: 'commercial-spots',
        name: 'Video Ad Spots',
        description: 'Full-screen SCTE-35 / Ad Engine commercials',
        value:
          metricBasis === 'count'
            ? sessionMetrics.commercialSpotCount
            : sessionMetrics.commercialAirtimeSec,
        unit,
        color: '#f59e0b',
        fill: '#f59e0b',
      },
      {
        id: 'sponsor-overlays',
        name: 'Sponsor Overlays',
        description: 'L-Bar squeeze frames & corner promo graphics',
        value:
          metricBasis === 'count'
            ? sessionMetrics.sponsorOverlayCount
            : sessionMetrics.overlayAirtimeSec,
        unit,
        color: '#fb923c',
        fill: '#fb923c',
      },
      {
        id: 'linear-programs',
        name: 'Linear Programs',
        description: 'Scheduled network & EPG program blocks',
        value:
          metricBasis === 'count'
            ? sessionMetrics.linearProgramCount
            : sessionMetrics.linearContentAirtimeSec,
        unit,
        color: '#3b82f6',
        fill: '#3b82f6',
      },
      {
        id: 'live-hotswitch',
        name: 'Live Hot-Switches',
        description: 'SRT/RTMP live ingest cutovers',
        value:
          metricBasis === 'count'
            ? sessionMetrics.hotSwitchCount
            : sessionMetrics.hotSwitchAirtimeSec,
        unit,
        color: '#10b981',
        fill: '#10b981',
      },
    ];
  }, [metricBasis, viewMode, sessionMetrics]);

  const totalMetricValue = useMemo(
    () => rawSlices.reduce((sum, s) => sum + s.value, 0),
    [rawSlices]
  );

  const slices = useMemo<PieSliceDatum[]>(() => {
    const denom = totalMetricValue > 0 ? totalMetricValue : 1;
    return rawSlices.map((s) => ({
      ...s,
      percent: (s.value / denom) * 100,
    }));
  }, [rawSlices, totalMetricValue]);

  const activeChartSlices = useMemo(
    () => slices.filter((s) => s.value > 0),
    [slices]
  );

  const adSharePercent = useMemo(() => {
    const adVal =
      metricBasis === 'count'
        ? sessionMetrics.totalAdImpressions
        : sessionMetrics.totalAdAirtimeSec;
    const total =
      metricBasis === 'count'
        ? sessionMetrics.totalAdImpressions + sessionMetrics.totalContentPlays
        : sessionMetrics.totalAdAirtimeSec + sessionMetrics.contentAirtimeSec;
    return total > 0 ? ((adVal / total) * 100).toFixed(1) : '0.0';
  }, [metricBasis, sessionMetrics]);

  const formatClockTime = (ts: number) =>
    new Date(ts).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

  return (
    <section
      aria-label="Broadcast Session Ad Impressions vs Content Plays Dashboard"
      className="bg-[#090d16] border border-slate-800 rounded-xl overflow-hidden"
    >
      {/* Top Toolbar */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <PieChartIcon className="w-4 h-4 text-amber-400 shrink-0" />
            <h3 className={compactHeader ? 'text-sm font-bold text-white' : 'text-base font-bold text-white'}>
              Session Broadcast Breakdown: Ad Impressions vs. Content Plays
            </h3>
          </div>
          <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
            CH {activeChannel.channelNumber} · {activeChannel.callSign} / Session Start{' '}
            {formatClockTime(BROADCAST_SESSION_STARTED_AT)} /{' '}
            {playout.currentProgram?.title || activeChannel.channelName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Metric Basis Switcher */}
          <div className="inline-flex bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMetricBasis('count')}
              className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap transition-colors ${
                metricBasis === 'count'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              By Play Count
            </button>
            <button
              type="button"
              onClick={() => setMetricBasis('airtime')}
              className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap transition-colors ${
                metricBasis === 'airtime'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              By Airtime (sec)
            </button>
          </div>

          {/* Granularity Switcher */}
          <div className="inline-flex bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('summary')}
              className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap transition-colors ${
                viewMode === 'summary'
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Ad vs Content
            </button>
            <button
              type="button"
              onClick={() => setViewMode('detailed')}
              className={`px-2.5 py-1 rounded-md font-semibold whitespace-nowrap transition-colors ${
                viewMode === 'detailed'
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Detailed Mix
            </button>
          </div>

          <button
            type="button"
            onClick={() => fireAdEngineSpotNow()}
            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Trigger Ad Spot</span>
          </button>
        </div>
      </div>

      {/* KPI Strip (Single-Elevation, Strict Tabular Figures) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-800 border-b border-slate-800 bg-slate-950/60">
        <div className="px-4 py-3">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            Session Ad Impressions
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-amber-400">
              {sessionMetrics.totalAdImpressions}
            </span>
            <span className="text-xs text-slate-400">
              {sessionMetrics.commercialSpotCount} spots · {sessionMetrics.sponsorOverlayCount} overlays
            </span>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            Session Content Plays
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-blue-400">
              {sessionMetrics.totalContentPlays}
            </span>
            <span className="text-xs text-slate-400">
              {sessionMetrics.linearProgramCount} linear · {sessionMetrics.hotSwitchCount} live
            </span>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            Ad Load Share ({metricBasis === 'count' ? 'Count' : 'Time'})
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-white">{adSharePercent}%</span>
            <span className="text-xs text-slate-400">
              {(100 - Number(adSharePercent)).toFixed(1)}% content
            </span>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            Session Airtime Tracked
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-emerald-400">
              {sessionMetrics.totalAdAirtimeSec + sessionMetrics.contentAirtimeSec}s
            </span>
            <span className="text-xs text-slate-400">
              {sessionMetrics.totalAdAirtimeSec}s ads · {sessionMetrics.contentAirtimeSec}s pgm
            </span>
          </div>
        </div>
      </div>

      {/* Main Chart + Breakdown Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
        {/* Left: Recharts Pie Chart */}
        <div className="lg:col-span-5 p-4 sm:p-5 flex flex-col justify-between bg-slate-950/40 min-w-0">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
            <span className="font-semibold text-slate-200 flex items-center gap-1.5">
              <BarChart3 className="w-3.5 h-3.5 text-amber-400" />
              {viewMode === 'summary' ? 'Ad vs. Content Ratio' : 'Format Mix Ratio'}
            </span>
            <span className="font-mono tabular-nums text-[11px]">
              Total: {totalMetricValue} {metricBasis === 'count' ? 'events' : 'sec'}
            </span>
          </div>

          <div className="relative w-full h-[260px] min-w-0">
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie
                  data={activeChartSlices}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={62}
                  outerRadius={96}
                  paddingAngle={activeChartSlices.length > 1 ? 3 : 0}
                  stroke="#090d16"
                  strokeWidth={2}
                  isAnimationActive={true}
                >
                  {activeChartSlices.map((entry) => (
                    <Cell key={entry.id} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip content={<ChartTooltipContent />} />
              </PieChart>
            </ResponsiveContainer>

            {/* Center Donut Readout */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Ad Share
              </span>
              <span className="text-2xl font-bold font-mono tabular-nums text-white mt-0.5">
                {adSharePercent}%
              </span>
              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                {sessionMetrics.totalAdImpressions} / {sessionMetrics.totalContentPlays}
              </span>
            </div>
          </div>

          {sessionMetrics.totalAdImpressions === 0 && (
            <div className="mt-2 pt-3 border-t border-slate-800/80 flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-400">
                No ad impressions fired yet this session (100% content playback).
              </span>
              <button
                type="button"
                onClick={() => fireAdEngineSpotNow()}
                className="px-2.5 py-1 bg-slate-800 hover:bg-amber-600 text-slate-200 hover:text-white rounded font-semibold whitespace-nowrap transition-colors flex items-center gap-1 shrink-0"
              >
                <Play className="w-3 h-3" />
                <span>Air Spot</span>
              </button>
            </div>
          )}
        </div>

        {/* Right: Structured Tabular Breakdown & Recent Session Events */}
        <div className="lg:col-span-7 p-4 sm:p-5 space-y-5 min-w-0">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-xs font-mono uppercase tracking-wider text-slate-400">
                Session Distribution Ledger
              </h4>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {metricBasis === 'count' ? 'Unit: Broadcast Events' : 'Unit: Seconds On Air'}
              </span>
            </div>

            <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-slate-950/60">
              {slices.map((slice) => (
                <div key={slice.id} className="px-3.5 py-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: slice.color }}
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">{slice.name}</div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {slice.description}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0 font-mono tabular-nums text-right">
                      <div>
                        <div className="text-sm font-bold text-white">
                          {slice.value} {slice.unit}
                        </div>
                      </div>
                      <div className="w-14 text-xs font-semibold text-slate-300">
                        {slice.percent.toFixed(1)}%
                      </div>
                    </div>
                  </div>

                  {/* Proportional Share Bar */}
                  <div className="w-full h-1.5 bg-slate-800 rounded-sm overflow-hidden">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${Math.max(0, Math.min(100, slice.percent))}%`,
                        backgroundColor: slice.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Live Session Event Feed Mapping Directly to Chart Slices */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-mono uppercase tracking-wider text-slate-400">
                Latest Session Triggers
              </h4>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {sessionMetrics.recentSessionActivity.length} recent
              </span>
            </div>

            {sessionMetrics.recentSessionActivity.length === 0 ? (
              <div className="border border-slate-800 rounded-lg px-3.5 py-3 text-xs text-slate-400 bg-slate-950/40">
                Current broadcast program is active. Trigger an ad break or switch channels to record new session events.
              </div>
            ) : (
              <div className="border border-slate-800 rounded-lg divide-y divide-slate-800/80 bg-slate-950/40 text-xs">
                {sessionMetrics.recentSessionActivity.map((item) => (
                  <div
                    key={item.id}
                    className="px-3 py-2 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`font-mono text-[10px] font-bold uppercase w-20 shrink-0 ${
                          item.kind === 'AD' ? 'text-amber-400' : 'text-blue-400'
                        }`}
                      >
                        {item.label}
                      </span>
                      <span className="text-slate-200 truncate">{item.title}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                      {formatClockTime(item.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
