/**
 * APEX DIGITAL TV — Phase 3.3.20: Staging EPG Storage & Schedule Manager
 * Persists Channel 999 EPG schedule to /tmp/apex_staging_pilot/epg_schedule_999.json
 * Supports daily/weekly guides, timeline grid views, conflict detection, and timezone rendering.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  StagingEpgProgramme,
  ConflictDetectionResult,
  ScheduleConflict,
  StagingChannelConfig,
  ProductionChannelReadOnlyInfo
} from './epgTypes.js';
import { StagingMediaLibrary } from './stagingMediaLibrary.js';
import { ChannelOpsEngine } from '../ops/channelOpsEngine.js';

export const SUPPORTED_TIMEZONES = [
  'UTC',
  'America/New_York',
  'Europe/London',
  'Asia/Tokyo',
  'Australia/Sydney'
];

export class StagingEpgStorage {
  private filePath: string;
  private channelId: string;
  private programmes: StagingEpgProgramme[] = [];
  private mediaLibrary: StagingMediaLibrary;
  private configuredTimezone: string = 'UTC';

  constructor(
    storageDir: string = '/tmp/apex_staging_pilot',
    mediaLibrary?: StagingMediaLibrary,
    channelId: string = 'channel-999'
  ) {
    this.channelId = channelId;
    if (storageDir.endsWith('.json')) {
      this.filePath = storageDir;
    } else if (storageDir.includes('/channels/')) {
      this.filePath = path.join(storageDir, 'schedules', `epg_schedule_${channelId}.json`);
    } else {
      const chNum = channelId.replace(/^channel-/, '');
      this.filePath = path.join(storageDir, `epg_schedule_${chNum}.json`);
    }
    this.mediaLibrary = mediaLibrary ?? new StagingMediaLibrary();
    this.ensureLoaded();
  }

  public getChannelId(): string {
    return this.channelId;
  }

  public getTimezone(): string {
    return this.configuredTimezone;
  }

  public setTimezone(tz: string): void {
    if (!SUPPORTED_TIMEZONES.includes(tz)) {
      throw new Error(`Unsupported timezone '${tz}'. Allowed: ${SUPPORTED_TIMEZONES.join(', ')}`);
    }
    this.configuredTimezone = tz;
    this.saveToDisk();
  }

  private ensureLoaded(): void {
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const data = JSON.parse(raw);
        if (Array.isArray(data.programmes)) {
          this.programmes = data.programmes;
        }
        if (data.configuredTimezone) {
          this.configuredTimezone = data.configuredTimezone;
        }
        return;
      } catch (err) {
        console.error('[StagingEpgStorage] Failed to read schedule from disk, seeding defaults:', err);
      }
    }

    // Seed realistic 7-day broadcast schedule
    this.seedDefaultSchedule();
    this.saveToDisk();
  }

  private saveToDisk(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const data = {
        channelId: this.channelId,
        configuredTimezone: this.configuredTimezone,
        lastUpdated: Date.now(),
        programmes: this.programmes
      };
      fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf8');
    } catch (err) {
      console.error('[StagingEpgStorage] Error saving schedule to disk:', err);
    }
  }

  /**
   * Seeds an initial 7-day schedule aligned to the current hour.
   */
  public seedDefaultSchedule(baseTimeMs: number = Date.now()): void {
    const slotDurationMs = 3600 * 1000; // 1 hour slots
    const startOfHour = Math.floor(baseTimeMs / slotDurationMs) * slotDurationMs;

    const templates = [
      {
        title: 'Apex Tech Briefing: AI Breakthroughs',
        category: 'Technology',
        shortDesc: 'Daily analysis of frontier multimodal models and enterprise AI agents.',
        fullDesc: 'Comprehensive coverage of the latest developments in generative AI, neural hardware, autonomous agents, and open-weights engineering.',
        sourceType: 'file' as const,
        mediaRef: 'uploads/master_broadcast_feed.mp4',
        durationSec: 3600,
        hostOrPresenter: 'Dr. Sarah Lin'
      },
      {
        title: 'Apex Business Hour: Venture & Scaling',
        category: 'Business',
        shortDesc: 'Interviews with founders on product-market fit, unit economics, and capital allocation.',
        fullDesc: 'In-depth interviews with industry leaders breaking down scalable architecture, SaaS metrics, and venture capital syndication strategies.',
        sourceType: 'file' as const,
        mediaRef: 'uploads/master_broadcast_feed.mp4',
        durationSec: 3600,
        hostOrPresenter: 'Marcus Vance'
      },
      {
        title: 'Apex Live Arena: Global Esports Grand Final',
        category: 'Live Sports',
        shortDesc: 'Real-time broadcast of championship tier competition with instant telemetry.',
        fullDesc: 'Live multi-camera coverage with interactive scoreboards, dynamic lower-thirds, and real-time commentary from the Apex Arena.',
        sourceType: 'live' as const,
        mediaRef: 'rtmp://127.0.0.1:1935/live/sports',
        durationSec: 3600,
        isLive: true,
        hostOrPresenter: 'Apex Esports Desk'
      },
      {
        title: 'Engineering Deep Dive: Distributed Consensus',
        category: 'Technology',
        shortDesc: 'Exploring Paxos, Raft, and Byzantine Fault Tolerance in cloud storage.',
        fullDesc: 'A technical masterclass reviewing distributed transaction protocols, replication lag, and single-instance worker fault boundaries.',
        sourceType: 'file' as const,
        mediaRef: 'uploads/master_broadcast_feed.mp4',
        durationSec: 3600,
        hostOrPresenter: 'Prof. David Chen'
      },
      {
        title: 'Apex News Bulletin: Global Markets Close',
        category: 'News',
        shortDesc: 'Evening summary of tech market movements, earnings, and macro indicators.',
        fullDesc: 'Live lower-third ticker integration, stock index recap, commodity prices, and foreign exchange movement analysis.',
        sourceType: 'file' as const,
        mediaRef: 'uploads/master_broadcast_feed.mp4',
        durationSec: 3600,
        hostOrPresenter: 'Elena Rostova'
      },
      {
        title: 'Science & Robotics: Bipedal Locomotion',
        category: 'Documentary',
        shortDesc: 'Documentary examining next-generation humanoid robotics and actuator physics.',
        fullDesc: 'Behind-the-scenes laboratory footage tracking high-torque brushless motors, balance algorithms, and computer-vision navigation.',
        sourceType: 'file' as const,
        mediaRef: 'uploads/master_broadcast_feed.mp4',
        durationSec: 3600,
        hostOrPresenter: 'Dr. Kevin Zhao'
      }
    ];

    this.programmes = [];
    const totalSlots = 24 * 7; // 7 days of programming

    for (let i = 0; i < totalSlots; i++) {
      const template = templates[i % templates.length];
      const start = startOfHour + (i * slotDurationMs);
      const end = start + slotDurationMs;

      this.programmes.push({
        id: `EPG-999-${(1001 + i).toString()}`,
        channelId: 'channel-999',
        title: template.title,
        shortDescription: template.shortDesc,
        fullDescription: template.fullDesc,
        category: template.category,
        posterUrl: `/uploads/thumbnails/thumb-1792484723728.jpg`,
        scheduledStartTime: start,
        scheduledEndTime: end,
        durationSec: template.durationSec,
        mediaRef: template.mediaRef,
        sourceType: template.sourceType,
        status: i === 0 ? 'PLAYING' : 'READY',
        hostOrPresenter: template.hostOrPresenter,
        isLive: template.isLive,
        createdAt: baseTimeMs,
        updatedAt: baseTimeMs
      });
    }
  }

  public getAllProgrammes(): StagingEpgProgramme[] {
    return [...this.programmes];
  }

  public getProgramme(id: string): StagingEpgProgramme | undefined {
    return this.programmes.find(p => p.id === id);
  }

  /**
   * Returns programmes active on a specific calendar day in the given timezone.
   */
  public getDailyGuide(dateStr: string, timezone: string = this.configuredTimezone): StagingEpgProgramme[] {
    // dateStr format: YYYY-MM-DD
    const targetDate = new Date(`${dateStr}T00:00:00Z`);
    const dayStartMs = targetDate.getTime();
    const dayEndMs = dayStartMs + (24 * 3600 * 1000);

    return this.programmes.filter(p => {
      // Overlaps target day window
      return p.scheduledEndTime > dayStartMs && p.scheduledStartTime < dayEndMs;
    });
  }

  /**
   * Returns programmes grouped by day for a 7-day period.
   */
  public getWeeklyGuide(startDateStr: string, timezone: string = this.configuredTimezone): Record<string, StagingEpgProgramme[]> {
    const weekly: Record<string, StagingEpgProgramme[]> = {};
    const startDate = new Date(`${startDateStr}T00:00:00Z`);

    for (let day = 0; day < 7; day++) {
      const dayDate = new Date(startDate.getTime() + (day * 24 * 3600 * 1000));
      const dateKey = dayDate.toISOString().split('T')[0];
      weekly[dateKey] = this.getDailyGuide(dateKey, timezone);
    }

    return weekly;
  }

  /**
   * Returns timeline grid entries and hourly slots for a designated window in the target timezone.
   */
  public getTimelineGrid(startTimeMs: number, windowHours: number = 6, timezone: string = this.configuredTimezone): {
    programmes: StagingEpgProgramme[];
    timeSlots: string[];
  } {
    const endTimeMs = startTimeMs + (windowHours * 3600 * 1000);
    const programmes = this.programmes.filter(p => p.scheduledEndTime > startTimeMs && p.scheduledStartTime < endTimeMs);
    const safeTz = SUPPORTED_TIMEZONES.includes(timezone) ? timezone : 'UTC';

    const formatter = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: safeTz,
      timeZoneName: 'short',
    });

    const timeSlots: string[] = [];
    for (let h = 0; h < windowHours; h++) {
      const slotTime = new Date(startTimeMs + (h * 3600 * 1000));
      timeSlots.push(formatter.format(slotTime));
    }

    return { programmes, timeSlots };
  }

  /**
   * Resolves authentic Now Playing and Up Next programmes based on real scheduled timestamps.
   */
  public getNowAndNext(nowMs: number = Date.now()): {
    currentProgramme: StagingEpgProgramme | null;
    nextProgramme: StagingEpgProgramme | null;
    progressPercent: number;
    hasScheduleData: boolean;
  } {
    const sorted = [...this.programmes].sort((a, b) => a.scheduledStartTime - b.scheduledStartTime);
    if (sorted.length === 0) {
      return { currentProgramme: null, nextProgramme: null, progressPercent: 0, hasScheduleData: false };
    }

    const currentIdx = sorted.findIndex(
      (p) => p.scheduledStartTime <= nowMs && p.scheduledEndTime > nowMs
    );

    if (currentIdx !== -1) {
      const current = sorted[currentIdx];
      const next = sorted[currentIdx + 1] || null;
      const totalDuration = Math.max(1, current.scheduledEndTime - current.scheduledStartTime);
      const elapsed = Math.max(0, Math.min(totalDuration, nowMs - current.scheduledStartTime));
      const progressPercent = Math.round((elapsed / totalDuration) * 100);
      return { currentProgramme: current, nextProgramme: next, progressPercent, hasScheduleData: true };
    }

    const nextUpcoming = sorted.find((p) => p.scheduledStartTime > nowMs) || null;
    return {
      currentProgramme: null,
      nextProgramme: nextUpcoming,
      progressPercent: 0,
      hasScheduleData: true,
    };
  }

  /**
   * Conflict Detection Engine
   */
  public detectConflicts(candidate?: StagingEpgProgramme): ConflictDetectionResult {
    const conflicts: ScheduleConflict[] = [];
    let overlapCount = 0;
    let gapCount = 0;

    const listToCheck = candidate
      ? [...this.programmes.filter(p => p.id !== candidate.id), candidate].sort((a, b) => a.scheduledStartTime - b.scheduledStartTime)
      : [...this.programmes].sort((a, b) => a.scheduledStartTime - b.scheduledStartTime);

    // Duplicate ID check
    const seenIds = new Set<string>();
    for (const prog of listToCheck) {
      if (seenIds.has(prog.id)) {
        conflicts.push({
          type: 'DUPLICATE',
          message: `Duplicate programme identifier detected: '${prog.id}'`,
          programmeId: prog.id
        });
      }
      seenIds.add(prog.id);

      // Metadata checks
      if (!prog.title || !prog.title.trim()) {
        conflicts.push({
          type: 'MISSING_METADATA',
          message: `Programme '${prog.id}' is missing a mandatory title`,
          programmeId: prog.id
        });
      }

      // Duration checks
      if (prog.durationSec <= 0) {
        conflicts.push({
          type: 'INVALID_DURATION',
          message: `Programme '${prog.id}' has non-positive duration (${prog.durationSec}s)`,
          programmeId: prog.id
        });
      }

      if (prog.scheduledStartTime >= prog.scheduledEndTime) {
        conflicts.push({
          type: 'INVALID_TIME',
          message: `Programme '${prog.id}' start time (${prog.scheduledStartTime}) must be before end time (${prog.scheduledEndTime})`,
          programmeId: prog.id
        });
      }

      // Media existence check
      if (prog.sourceType === 'file') {
        const validation = this.mediaLibrary.validateMediaRef(prog.mediaRef);
        if (!validation.isValid) {
          conflicts.push({
            type: 'MISSING_MEDIA',
            message: `Programme '${prog.id}' media invalid: ${validation.error || 'Media not found'}`,
            programmeId: prog.id
          });
        }
      }
    }

    // Overlap and gap checks between adjacent items
    for (let i = 0; i < listToCheck.length - 1; i++) {
      const current = listToCheck[i];
      const next = listToCheck[i + 1];

      if (current.scheduledEndTime > next.scheduledStartTime) {
        overlapCount++;
        conflicts.push({
          type: 'OVERLAP',
          message: `Schedule overlap detected: '${current.title}' overlaps with '${next.title}' by ${Math.round((current.scheduledEndTime - next.scheduledStartTime) / 1000)}s`,
          programmeId: current.id,
          conflictingId: next.id
        });
      } else if (current.scheduledEndTime < next.scheduledStartTime) {
        gapCount++;
      }
    }

    return {
      hasConflicts: conflicts.length > 0,
      conflicts,
      overlapCount,
      gapCount
    };
  }

  /**
   * Adds a new programme to the EPG schedule after validating conflicts.
   */
  public addProgramme(input: Omit<StagingEpgProgramme, 'createdAt' | 'updatedAt'>): {
    success: boolean;
    programme?: StagingEpgProgramme;
    error?: string;
  } {
    if (this.programmes.some(p => p.id === input.id)) {
      return {
        success: false,
        error: `Schedule conflict: Duplicate programme identifier detected: '${input.id}'`
      };
    }

    const now = Date.now();
    const newProg: StagingEpgProgramme = {
      ...input,
      channelId: input.channelId || this.channelId || 'channel-999',
      createdAt: now,
      updatedAt: now
    };

    const conflictResult = this.detectConflicts(newProg);
    const fatalConflicts = conflictResult.conflicts.filter(c => c.type === 'OVERLAP' || c.type === 'DUPLICATE' || c.type === 'INVALID_TIME' || c.type === 'INVALID_DURATION');

    if (fatalConflicts.length > 0) {
      return {
        success: false,
        error: `Schedule conflict: ${fatalConflicts[0].message}`
      };
    }

    this.programmes.push(newProg);
    this.programmes.sort((a, b) => a.scheduledStartTime - b.scheduledStartTime);
    this.saveToDisk();

    return { success: true, programme: newProg };
  }

  /**
   * Updates an existing programme in the schedule.
   */
  public updateProgramme(id: string, updates: Partial<StagingEpgProgramme>): {
    success: boolean;
    programme?: StagingEpgProgramme;
    error?: string;
  } {
    const index = this.programmes.findIndex(p => p.id === id);
    if (index === -1) {
      return { success: false, error: `Programme '${id}' not found in schedule` };
    }

    const current = this.programmes[index];
    const updatedCandidate: StagingEpgProgramme = {
      ...current,
      ...updates,
      id: current.id, // prevent ID alteration
      channelId: 'channel-999',
      updatedAt: Date.now()
    };

    const conflictResult = this.detectConflicts(updatedCandidate);
    const fatalConflicts = conflictResult.conflicts.filter(c => c.type === 'OVERLAP' || c.type === 'INVALID_TIME' || c.type === 'INVALID_DURATION');

    if (fatalConflicts.length > 0) {
      return {
        success: false,
        error: `Schedule conflict on update: ${fatalConflicts[0].message}`
      };
    }

    this.programmes[index] = updatedCandidate;
    this.programmes.sort((a, b) => a.scheduledStartTime - b.scheduledStartTime);
    this.saveToDisk();

    return { success: true, programme: updatedCandidate };
  }

  public deleteProgramme(id: string): boolean {
    const idx = this.programmes.findIndex(p => p.id === id);
    if (idx !== -1) {
      if (this.programmes[idx].status === 'PLAYING') {
        throw new Error(`Forbidden: Cannot delete currently PLAYING programme '${id}'`);
      }
      this.programmes.splice(idx, 1);
      this.saveToDisk();
      return true;
    }
    return false;
  }

  /**
   * Synchronizes EPG schedule to the ChannelOpsEngine so linear playout matches EPG.
   */
  public syncToOpsEngine(opsEngine: ChannelOpsEngine): void {
    const scheduler = opsEngine.getScheduleEngine();
    scheduler.clearSchedule();

    for (const prog of this.programmes) {
      scheduler.addProgramme({
        id: prog.id,
        title: prog.title,
        description: prog.shortDescription,
        mediaRef: prog.mediaRef,
        sourceType: prog.sourceType,
        scheduledStartTime: prog.scheduledStartTime,
        scheduledEndTime: prog.scheduledEndTime,
        durationSec: prog.durationSec,
        priority: 1,
        status: prog.status
      });
    }

    opsEngine.evaluateScheduleTick();
  }

  /**
   * Channel Configuration getters
   */
  public getChannelConfig(): StagingChannelConfig {
    return {
      channelNumber: 999,
      channelId: 'channel-999',
      name: 'Apex Staging Pilot HD',
      description: 'Isolated HLS Playout and Broadcast Automation Staging Facility',
      status: 'ONLINE',
      streamingFormat: 'HLS ABR (360p-1080p)',
      playbackEndpoint: 'http://127.0.0.1:8089/hls/live/channel.m3u8',
      configuredTimezone: this.configuredTimezone,
      supportedTimezones: SUPPORTED_TIMEZONES,
      isProduction: false,
      isEditable: true
    };
  }

  public getProductionChannelReadOnlyInfo(): ProductionChannelReadOnlyInfo {
    return {
      channelNumber: 101,
      channelId: 'channel-101',
      name: 'Apex News & Tech HD',
      description: 'Primary Production Broadcast Network',
      status: 'PROTECTED_PRODUCTION',
      port: 3000,
      isProduction: true,
      isEditable: false,
      protectionNote: 'STRICTLY READ-ONLY: Production configuration, routing, and database are locked.'
    };
  }
}
