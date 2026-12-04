/**
 * APEX DIGITAL TV — PHASE 3.3.24
 * Real Viewer Operational Session & Playback Analytics Tracker
 *
 * Tracks genuine client playback lifecycle without collecting PII:
 * - session_started, channel_selected, playback_started, playback_failed,
 *   playback_recovered, heartbeat, viewer_disconnected
 * - Distinguishes currently active viewer sessions (heartbeat within 45s)
 *   from cumulative historical session/channel requests.
 */

import fs from 'node:fs';
import path from 'node:path';

export type ViewerAnalyticsEventType =
  | 'session_started'
  | 'channel_selected'
  | 'playback_started'
  | 'playback_failed'
  | 'playback_recovered'
  | 'heartbeat'
  | 'viewer_disconnected';

export interface ViewerSessionRecord {
  sessionId: string;
  currentChannelId: string;
  startedAt: number;
  lastHeartbeatAt: number;
  disconnectedAt: number | null;
  isPlaying: boolean;
  watchTimeSec: number;
  failuresCount: number;
  recoveriesCount: number;
}

export interface ViewerAnalyticsEventRecord {
  eventId: string;
  sessionId: string;
  channelId: string;
  type: ViewerAnalyticsEventType;
  timestamp: number;
  watchDeltaSec?: number;
  errorCode?: string;
}

export interface ViewerAnalyticsSummary {
  activeViewerCount: number;
  totalSessionRequests: number;
  totalPlaybackStarts: number;
  totalPlaybackFailures: number;
  totalPlaybackRecoveries: number;
  totalWatchTimeSec: number;
  activeViewersByChannel: Record<string, number>;
  channelWatchTimeSec: Record<string, number>;
  recentEvents: ViewerAnalyticsEventRecord[];
}

const ACTIVE_HEARTBEAT_TTL_MS = 45_000;

export class ViewerAnalyticsManager {
  private storageFile: string;
  private sessions: Map<string, ViewerSessionRecord> = new Map();
  private events: ViewerAnalyticsEventRecord[] = [];
  private totalSessionRequests: number = 0;

  constructor(storageDir: string = '/tmp/apex_staging_pilot') {
    this.storageFile = path.join(storageDir, 'viewer_analytics.json');
    this.ensureLoaded();
  }

  public recordEvent(input: {
    sessionId: string;
    channelId: string;
    type: ViewerAnalyticsEventType;
    watchDeltaSec?: number;
    errorCode?: string;
  }): ViewerAnalyticsEventRecord {
    const sessionId = String(input.sessionId || '').trim();
    const channelId = String(input.channelId || '').trim();
    if (!sessionId || !channelId) {
      throw new Error('sessionId and channelId are required for viewer analytics');
    }
    if (channelId === 'channel-101' || channelId === 'apex-101') {
      throw new Error('Production Channel 101 analytics are isolated from staging tracker');
    }

    const now = Date.now();
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = {
        sessionId,
        currentChannelId: channelId,
        startedAt: now,
        lastHeartbeatAt: now,
        disconnectedAt: null,
        isPlaying: false,
        watchTimeSec: 0,
        failuresCount: 0,
        recoveriesCount: 0,
      };
      this.sessions.set(sessionId, session);
    }

    session.lastHeartbeatAt = now;

    if (input.type === 'session_started') {
      this.totalSessionRequests += 1;
      session.disconnectedAt = null;
      session.currentChannelId = channelId;
    } else if (input.type === 'channel_selected') {
      this.totalSessionRequests += 1;
      session.disconnectedAt = null;
      session.currentChannelId = channelId;
    } else if (input.type === 'playback_started') {
      session.isPlaying = true;
      session.disconnectedAt = null;
      session.currentChannelId = channelId;
    } else if (input.type === 'playback_failed') {
      session.isPlaying = false;
      session.failuresCount += 1;
    } else if (input.type === 'playback_recovered') {
      session.isPlaying = true;
      session.recoveriesCount += 1;
    } else if (input.type === 'heartbeat') {
      session.currentChannelId = channelId;
      const delta = typeof input.watchDeltaSec === 'number' && input.watchDeltaSec > 0 && input.watchDeltaSec <= 120
        ? Math.round(input.watchDeltaSec)
        : 0;
      session.watchTimeSec += delta;
    } else if (input.type === 'viewer_disconnected') {
      session.isPlaying = false;
      session.disconnectedAt = now;
    }

    const eventRecord: ViewerAnalyticsEventRecord = {
      eventId: `va-${now}-${Math.random().toString(36).slice(2, 6)}`,
      sessionId,
      channelId,
      type: input.type,
      timestamp: now,
      watchDeltaSec: input.watchDeltaSec,
      errorCode: input.errorCode,
    };

    this.events.push(eventRecord);
    if (this.events.length > 500) {
      this.events.splice(0, this.events.length - 500);
    }

    this.saveToDisk();
    return eventRecord;
  }

  public getSummary(nowMs: number = Date.now()): ViewerAnalyticsSummary {
    const activeViewersByChannel: Record<string, number> = {};
    let activeViewerCount = 0;
    let totalWatchTimeSec = 0;

    for (const session of this.sessions.values()) {
      totalWatchTimeSec += session.watchTimeSec;
      const isActive =
        session.disconnectedAt === null &&
        nowMs - session.lastHeartbeatAt <= ACTIVE_HEARTBEAT_TTL_MS;

      if (isActive) {
        activeViewerCount += 1;
        activeViewersByChannel[session.currentChannelId] =
          (activeViewersByChannel[session.currentChannelId] || 0) + 1;
      }
    }

    const channelWatchTimeSec: Record<string, number> = {};
    let totalPlaybackStarts = 0;
    let totalPlaybackFailures = 0;
    let totalPlaybackRecoveries = 0;

    for (const ev of this.events) {
      if (ev.type === 'playback_started') totalPlaybackStarts += 1;
      if (ev.type === 'playback_failed') totalPlaybackFailures += 1;
      if (ev.type === 'playback_recovered') totalPlaybackRecoveries += 1;
      if (ev.type === 'heartbeat' && ev.watchDeltaSec && ev.watchDeltaSec > 0) {
        channelWatchTimeSec[ev.channelId] = (channelWatchTimeSec[ev.channelId] || 0) + ev.watchDeltaSec;
      }
    }

    return {
      activeViewerCount,
      totalSessionRequests: this.totalSessionRequests,
      totalPlaybackStarts,
      totalPlaybackFailures,
      totalPlaybackRecoveries,
      totalWatchTimeSec,
      activeViewersByChannel,
      channelWatchTimeSec,
      recentEvents: this.events.slice(-25).reverse(),
    };
  }

  private ensureLoaded(): void {
    try {
      const dir = path.dirname(this.storageFile);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (fs.existsSync(this.storageFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.storageFile, 'utf8'));
        if (typeof parsed.totalSessionRequests === 'number') {
          this.totalSessionRequests = parsed.totalSessionRequests;
        }
        if (Array.isArray(parsed.sessions)) {
          for (const s of parsed.sessions) {
            this.sessions.set(s.sessionId, s);
          }
        }
        if (Array.isArray(parsed.events)) {
          this.events = parsed.events;
        }
      }
    } catch {
      // Fresh start
    }
  }

  private saveToDisk(): void {
    try {
      const dir = path.dirname(this.storageFile);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const payload = {
        totalSessionRequests: this.totalSessionRequests,
        sessions: Array.from(this.sessions.values()).slice(-200),
        events: this.events.slice(-500),
      };
      fs.writeFileSync(this.storageFile, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // Ignore write failures
    }
  }
}
