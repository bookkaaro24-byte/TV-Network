/**
 * APEX DIGITAL TV — Phase 3.3.21: Staging Channel Registry
 * Central catalog of television channels within the Apex network.
 * Persisted to /tmp/apex_staging_pilot/channels/channel_registry.json.
 * Enforces unique IDs, unique channel numbers, soft deactivation, and Channel 101 production shield.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  StagingChannel,
  CreateChannelInput,
  UpdateChannelInput,
  NetworkOverviewMetrics
} from './channelTypes.js';
import { getChannelTemplate } from './channelTemplates.js';
import {
  ChannelIsolationManager,
  ProtectedChannelMutationError,
  InvalidChannelIdError
} from './channelIsolationManager.js';

export class DuplicateChannelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateChannelError';
  }
}

export class ChannelNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChannelNotFoundError';
  }
}

export class StagingChannelRegistry {
  private registryFilePath: string;
  private channels: Map<string, StagingChannel> = new Map();
  private isolationManager: ChannelIsolationManager;

  constructor(
    storageDir: string = '/tmp/apex_staging_pilot/channels',
    isolationManager?: ChannelIsolationManager
  ) {
    this.isolationManager = isolationManager ?? new ChannelIsolationManager(storageDir);
    this.registryFilePath = path.join(storageDir, 'channel_registry.json');
    this.ensureLoaded();
  }

  public getIsolationManager(): ChannelIsolationManager {
    return this.isolationManager;
  }

  private ensureLoaded(): void {
    const parentDir = path.dirname(this.registryFilePath);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }

    if (fs.existsSync(this.registryFilePath)) {
      try {
        const raw = fs.readFileSync(this.registryFilePath, 'utf8');
        const list: StagingChannel[] = JSON.parse(raw);
        if (Array.isArray(list)) {
          this.channels.clear();
          for (const ch of list) {
            this.channels.set(ch.id, ch);
          }
        }
      } catch (err) {
        console.error('[StagingChannelRegistry] Failed to read registry from disk. Re-seeding defaults:', err);
        this.seedDefaultChannels();
        this.saveToDisk();
      }
    } else {
      this.seedDefaultChannels();
      this.saveToDisk();
    }
  }

  private seedDefaultChannels(): void {
    this.channels.clear();

    const now = Date.now();

    // 1. Channel 999: Apex Staging Pilot HD (Primary Staging Channel)
    const ch999: StagingChannel = {
      id: 'channel-999',
      channelNumber: 999,
      name: 'Apex Staging Pilot HD',
      callSign: 'APEX-PILOT',
      description: 'Primary supervised staging playout channel for continuous HLS live broadcast testing.',
      category: 'news',
      status: 'ONLINE',
      targetResolution: '1080p',
      isProtectedProduction: false,
      templateId: 'news',
      timezone: 'UTC',
      storageDir: '/tmp/apex_staging_pilot/channels/channel-999',
      hlsEndpoint: '/hls/channels/channel-999/master.m3u8',
      activeWorkerPid: process.pid,
      currentShowTitle: 'Global Tech Breakthroughs Live',
      nextShowTitle: 'Autonomous Systems & AI Playout',
      createdAt: now - 86400000,
      updatedAt: now
    };
    this.isolationManager.initChannelDirs(ch999.id);
    this.channels.set(ch999.id, ch999);

    // 2. Channel 998: Apex Entertainment Test HD
    const ch998: StagingChannel = {
      id: 'channel-998',
      channelNumber: 998,
      name: 'Apex Entertainment Test HD',
      callSign: 'APEX-ENT-TEST',
      description: 'Staging feed for scripted series, variety shows, and cultural broadcasting.',
      category: 'entertainment',
      status: 'STANDBY',
      targetResolution: '1080p',
      isProtectedProduction: false,
      templateId: 'entertainment',
      timezone: 'UTC',
      storageDir: '/tmp/apex_staging_pilot/channels/channel-998',
      hlsEndpoint: '/hls/channels/channel-998/master.m3u8',
      activeWorkerPid: null,
      currentShowTitle: 'Silicon Horizon: The Pilot Episode',
      nextShowTitle: 'The Late Evening Comedy Hour',
      createdAt: now - 43200000,
      updatedAt: now
    };
    this.isolationManager.initChannelDirs(ch998.id);
    this.channels.set(ch998.id, ch998);

    // 3. Channel 997: Apex Documentary Test HD
    const ch997: StagingChannel = {
      id: 'channel-997',
      channelNumber: 997,
      name: 'Apex Documentary Test HD',
      callSign: 'APEX-DOCS-TEST',
      description: 'High-definition nature, planetary science, and deep-space documentary showcase.',
      category: 'documentary',
      status: 'STANDBY',
      targetResolution: '1080p',
      isProtectedProduction: false,
      templateId: 'documentary',
      timezone: 'UTC',
      storageDir: '/tmp/apex_staging_pilot/channels/channel-997',
      hlsEndpoint: '/hls/channels/channel-997/master.m3u8',
      activeWorkerPid: null,
      currentShowTitle: 'Cosmic Horizons: Deep Space Observatories',
      nextShowTitle: 'Abyssal Depths: The Mariana Trench',
      createdAt: now - 21600000,
      updatedAt: now
    };
    this.isolationManager.initChannelDirs(ch997.id);
    this.channels.set(ch997.id, ch997);

    // 4. Channel 101: Protected Production Channel Reference (Read-Only)
    const ch101: StagingChannel = {
      id: 'channel-101',
      channelNumber: 101,
      name: 'Apex News & Tech HD (Production)',
      callSign: 'APEX-PROD',
      description: 'Protected Production Channel 101. Bound to port 3000. Changes strictly prohibited.',
      category: 'news',
      status: 'ONLINE',
      targetResolution: '1080p',
      isProtectedProduction: true,
      timezone: 'America/New_York',
      storageDir: '/tmp/apex_production_protected',
      hlsEndpoint: '/api/stream/prod_live.m3u8',
      activeWorkerPid: null,
      currentShowTitle: 'Apex Live Prime Broadcast',
      nextShowTitle: 'Nightly Business Report',
      createdAt: 1704067200000,
      updatedAt: now
    };
    this.channels.set(ch101.id, ch101);
  }

  private saveToDisk(): void {
    const list = Array.from(this.channels.values());
    const tmpPath = `${this.registryFilePath}.tmp_${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.registryFilePath);
  }

  /**
   * Lists channels with optional filtering.
   */
  public listChannels(filters?: {
    category?: string;
    status?: string;
    search?: string;
    includeDeactivated?: boolean;
  }): StagingChannel[] {
    let result = Array.from(this.channels.values());

    if (!filters?.includeDeactivated) {
      result = result.filter(ch => ch.status !== 'DEACTIVATED');
    }

    if (filters?.category) {
      result = result.filter(ch => ch.category.toLowerCase() === filters.category?.toLowerCase());
    }

    if (filters?.status) {
      result = result.filter(ch => ch.status === filters.status);
    }

    if (filters?.search) {
      const q = filters.search.toLowerCase();
      result = result.filter(
        ch =>
          ch.name.toLowerCase().includes(q) ||
          ch.callSign.toLowerCase().includes(q) ||
          ch.description.toLowerCase().includes(q) ||
          String(ch.channelNumber).includes(q)
      );
    }

    // Sort by channelNumber ascending
    return result.sort((a, b) => a.channelNumber - b.channelNumber);
  }

  /**
   * Retrieves a channel by ID.
   */
  public getChannel(id: string): StagingChannel | null {
    return this.channels.get(id) || null;
  }

  /**
   * Retrieves a channel by channel number.
   */
  public getChannelByNumber(channelNumber: number): StagingChannel | null {
    for (const ch of this.channels.values()) {
      if (ch.channelNumber === channelNumber) {
        return ch;
      }
    }
    return null;
  }

  /**
   * Creates a new isolated channel in the staging network.
   */
  public createChannel(input: CreateChannelInput): StagingChannel {
    // 1. Channel 101 production shield
    if (input.channelNumber === 101) {
      throw new ProtectedChannelMutationError('Cannot create or override Channel 101; it is protected production.');
    }

    if (input.channelNumber <= 0 || input.channelNumber > 9999 || !Number.isInteger(input.channelNumber)) {
      throw new Error('Channel number must be an integer between 1 and 9999.');
    }

    if (!input.name || input.name.trim().length < 3) {
      throw new Error('Channel name must be at least 3 characters long.');
    }

    if (!input.callSign || input.callSign.trim().length < 2) {
      throw new Error('Call sign must be at least 2 characters long.');
    }

    // 2. Uniqueness checks
    if (this.getChannelByNumber(input.channelNumber)) {
      throw new DuplicateChannelError(`Channel number ${input.channelNumber} is already registered.`);
    }

    const channelId = `channel-${input.channelNumber}`;
    if (this.channels.has(channelId)) {
      throw new DuplicateChannelError(`Channel ID "${channelId}" is already registered.`);
    }

    // 3. Initialize directory namespace
    const dirs = this.isolationManager.initChannelDirs(channelId);

    const now = Date.now();
    const newChannel: StagingChannel = {
      id: channelId,
      channelNumber: input.channelNumber,
      name: input.name.trim(),
      callSign: input.callSign.trim().toUpperCase(),
      description: input.description?.trim() || `Channel ${input.channelNumber} (${input.category})`,
      category: input.category,
      status: 'STANDBY',
      targetResolution: input.targetResolution || '1080p',
      isProtectedProduction: false,
      templateId: input.templateId,
      timezone: input.timezone || 'UTC',
      storageDir: dirs.rootDir,
      hlsEndpoint: `/hls/channels/${channelId}/master.m3u8`,
      activeWorkerPid: null,
      currentShowTitle: 'Off-Air / Standby Slate',
      nextShowTitle: 'Scheduled Programme',
      createdAt: now,
      updatedAt: now
    };

    // Save channel configuration file in channel directory
    fs.writeFileSync(dirs.configFile, JSON.stringify(newChannel, null, 2), 'utf8');

    this.channels.set(channelId, newChannel);
    this.saveToDisk();

    return newChannel;
  }

  /**
   * Instantiates a new channel from a predefined template.
   */
  public createFromTemplate(
    templateId: string,
    options: {
      channelNumber: number;
      name?: string;
      callSign?: string;
      description?: string;
    }
  ): StagingChannel {
    const template = getChannelTemplate(templateId);
    if (!template) {
      throw new Error(`Template "${templateId}" not found. Available: news, entertainment, movies, sports, music, documentary, educational, kids, regional, general`);
    }

    const channel = this.createChannel({
      channelNumber: options.channelNumber,
      name: options.name || `Apex ${template.name}`,
      callSign: options.callSign || `${template.suggestedCallSign}-${options.channelNumber}`,
      description: options.description || template.description,
      category: template.category,
      targetResolution: template.defaultResolution,
      templateId: template.id,
      timezone: template.defaultTimezone
    });

    // Seed default schedule in channel schedules directory
    const dirs = this.isolationManager.getChannelDirs(channel.id);
    const scheduleFile = path.join(dirs.schedulesDir, `epg_schedule_${channel.id}.json`);
    const now = Date.now();
    let rollingTime = now;

    const programmes = template.defaultProgrammes.map((p, index) => {
      const startTime = rollingTime;
      const endTime = startTime + p.durationSec * 1000;
      rollingTime = endTime;
      return {
        id: `prog-${channel.id}-${index + 1}`,
        channelId: channel.id,
        title: p.title,
        shortDescription: p.shortDescription,
        fullDescription: `${p.shortDescription} Format: ${template.programmingFormat}`,
        category: p.category,
        scheduledStartTime: startTime,
        scheduledEndTime: endTime,
        durationSec: p.durationSec,
        mediaRef: p.sourceType === 'LIVE_STREAM' ? 'stream://live_feed' : 'fixtures/sample_preview.mp4',
        sourceType: p.sourceType,
        status: index === 0 ? 'PLAYING' : 'QUEUED',
        hostOrPresenter: p.hostOrPresenter,
        isLive: p.sourceType === 'LIVE_STREAM',
        createdAt: now,
        updatedAt: now
      };
    });

    fs.writeFileSync(
      scheduleFile,
      JSON.stringify({ channelId: channel.id, programmes, updatedAt: now }, null, 2),
      'utf8'
    );

    // Update current and next show titles
    if (programmes.length > 0) {
      channel.currentShowTitle = programmes[0].title;
    }
    if (programmes.length > 1) {
      channel.nextShowTitle = programmes[1].title;
    }
    this.saveToDisk();

    return channel;
  }

  /**
   * Updates an existing staging channel. Channel 101 is forbidden from mutation.
   */
  public updateChannel(id: string, updates: UpdateChannelInput): StagingChannel {
    const cleanId = this.isolationManager.sanitizeChannelId(id, true);

    const channel = this.channels.get(cleanId);
    if (!channel) {
      throw new ChannelNotFoundError(`Channel with ID "${cleanId}" not found.`);
    }

    if (channel.isProtectedProduction || channel.channelNumber === 101) {
      throw new ProtectedChannelMutationError();
    }

    if (updates.name !== undefined) {
      if (updates.name.trim().length < 3) {
        throw new Error('Channel name must be at least 3 characters.');
      }
      channel.name = updates.name.trim();
    }

    if (updates.callSign !== undefined) {
      if (updates.callSign.trim().length < 2) {
        throw new Error('Call sign must be at least 2 characters.');
      }
      channel.callSign = updates.callSign.trim().toUpperCase();
    }

    if (updates.description !== undefined) {
      channel.description = updates.description.trim();
    }

    if (updates.category !== undefined) {
      channel.category = updates.category;
    }

    if (updates.targetResolution !== undefined) {
      channel.targetResolution = updates.targetResolution;
    }

    if (updates.timezone !== undefined) {
      channel.timezone = updates.timezone;
    }

    channel.updatedAt = Date.now();

    // Sync to channel config file
    const dirs = this.isolationManager.getChannelDirs(channel.id);
    fs.writeFileSync(dirs.configFile, JSON.stringify(channel, null, 2), 'utf8');

    this.saveToDisk();
    return channel;
  }

  /**
   * Performs soft deactivation of a channel.
   * Modifies status to DEACTIVATED, marks deactivatedAt, retains data and media files.
   * Channel 101 is protected and cannot be deactivated.
   */
  public deactivateChannel(id: string): StagingChannel {
    const cleanId = this.isolationManager.sanitizeChannelId(id, true);

    const channel = this.channels.get(cleanId);
    if (!channel) {
      throw new ChannelNotFoundError(`Channel with ID "${cleanId}" not found.`);
    }

    if (channel.isProtectedProduction || channel.channelNumber === 101) {
      throw new ProtectedChannelMutationError('Channel 101 is protected production infrastructure and cannot be deactivated.');
    }

    channel.status = 'DEACTIVATED';
    channel.activeWorkerPid = null;
    channel.deactivatedAt = Date.now();
    channel.updatedAt = Date.now();

    // Release any file lock
    this.isolationManager.releaseChannelLock(channel.id);

    // Sync to channel config file
    const dirs = this.isolationManager.getChannelDirs(channel.id);
    fs.writeFileSync(dirs.configFile, JSON.stringify(channel, null, 2), 'utf8');

    this.saveToDisk();
    return channel;
  }

  /**
   * Updates runtime worker status of a channel.
   */
  public setChannelWorkerStatus(
    id: string,
    status: StagingChannel['status'],
    workerPid: number | null = null
  ): void {
    const channel = this.channels.get(id);
    if (!channel) return;
    if (channel.isProtectedProduction) return;

    channel.status = status;
    channel.activeWorkerPid = workerPid;
    channel.updatedAt = Date.now();
    this.saveToDisk();
  }

  /**
   * Computes high-level network overview metrics.
   */
  public getNetworkOverviewMetrics(maxConcurrentWorkers: number = 2): NetworkOverviewMetrics {
    const all = Array.from(this.channels.values());
    let activeWorkers = 0;

    for (const ch of all) {
      if (ch.activeWorkerPid !== null && ch.activeWorkerPid !== undefined) {
        activeWorkers++;
      }
    }

    return {
      totalChannels: all.filter(c => c.status !== 'DEACTIVATED').length,
      activeChannels: all.filter(c => c.status === 'ONLINE').length,
      standbyChannels: all.filter(c => c.status === 'STANDBY').length,
      emergencyChannels: all.filter(c => c.status === 'EMERGENCY_SLATE').length,
      deactivatedChannels: all.filter(c => c.status === 'DEACTIVATED').length,
      maxConcurrentWorkers,
      activeWorkers,
      serverUptime: process.uptime(),
      lastRefreshed: Date.now()
    };
  }
}
