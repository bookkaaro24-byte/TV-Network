/**
 * APEX DIGITAL TV — Phase 3.3.23: Flash News & Breaking-News Graphics Engine
 * 
 * Target Channel: Channel 999 — Apex Staging Pilot HD
 * Protected Channel: Channel 101 — Apex News & Tech HD (Strictly Protected)
 * 
 * Supports:
 * 1. News Item Creation & Real-Time Management
 * 2. Priorities: BREAKING, URGENT, IMPORTANT, GENERAL
 * 3. Graphics Styles: breaking_banner, lower_third, scrolling_ticker, alert_card
 * 4. Output Mode Distinction: Player-Side Overlays vs Stream-Composited Graphics
 * 5. Operator Safeguards & Channel 101 Isolation
 */

import * as fs from 'fs';
import * as path from 'path';

export type NewsPriority = 'BREAKING' | 'URGENT' | 'IMPORTANT' | 'GENERAL';

export type NewsDisplayStyle =
  | 'breaking_banner'
  | 'lower_third'
  | 'scrolling_ticker'
  | 'alert_card';

export type NewsOutputMode = 'PLAYER_OVERLAY' | 'STREAM_COMPOSITED';

export type NewsStatus = 'PUBLISHED' | 'PAUSED' | 'SCHEDULED' | 'EXPIRED' | 'REMOVED';

export interface FlashNewsItem {
  id: string;
  headline: string;
  description?: string;
  priority: NewsPriority;
  displayStyle: NewsDisplayStyle;
  outputMode: NewsOutputMode;
  targetChannelId: string; // 'channel-999'
  categoryTag?: string;    // e.g. 'BREAKING ALERT', 'SPORTS GOAL', 'MARKET SURGE'
  sourceAttribution?: string;
  customColor?: string;
  displayDurationSec: number; // 0 = continuous until dismissed
  scrollSpeedPxPerSec?: number;
  scheduledStartTime: number;
  scheduledEndTime: number;
  status: NewsStatus;
  isUrgentInterruption: boolean;
  operatorConfirmed: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface NewsGraphicsState {
  activeBanner: FlashNewsItem | null;
  activeTickerItems: FlashNewsItem[];
  isTickerPaused: boolean;
  outputMode: NewsOutputMode;
  lastUpdated: number;
}

export class FlashNewsManager {
  private newsItems: Map<string, FlashNewsItem> = new Map();
  private isTickerPaused: boolean = false;
  private storageDir: string;

  constructor(storageDir: string = '/tmp/apex_staging_pilot/news') {
    this.storageDir = storageDir;
    try {
      if (!fs.existsSync(this.storageDir)) {
        fs.mkdirSync(this.storageDir, { recursive: true });
      }
      this.loadFromDisk();
    } catch {
      // Memory fallback
    }
  }

  /**
   * Creates and publishes or schedules a flash news bulletin
   */
  public createNewsItem(options: {
    headline: string;
    description?: string;
    priority?: NewsPriority;
    displayStyle?: NewsDisplayStyle;
    outputMode?: NewsOutputMode;
    targetChannelId?: string;
    categoryTag?: string;
    sourceAttribution?: string;
    customColor?: string;
    displayDurationSec?: number;
    scheduledStartTime?: number;
    scheduledEndTime?: number;
    isUrgentInterruption?: boolean;
    operatorConfirmed?: boolean;
  }): FlashNewsItem {
    const channelId = options.targetChannelId || 'channel-999';
    this.enforceStagingChannelOnly(channelId);

    if (!options.headline || typeof options.headline !== 'string' || !options.headline.trim()) {
      throw new Error('News headline cannot be empty');
    }

    const priority = options.priority || 'GENERAL';
    const isUrgent = options.isUrgentInterruption || priority === 'BREAKING';

    // Operational Safeguard: Urgent interruptions must be confirmed by operator
    if (isUrgent && options.operatorConfirmed === false) {
      throw new Error('Operational Safeguard: Urgent broadcast interruption requires operator confirmation.');
    }

    const now = Date.now();
    const id = `news-${now}-${Math.random().toString(36).substring(2, 6)}`;
    const startTime = options.scheduledStartTime || now;
    const endTime = options.scheduledEndTime || (startTime + 3600 * 1000 * 4); // Default 4 hours

    const item: FlashNewsItem = {
      id,
      headline: options.headline.trim(),
      description: options.description?.trim(),
      priority,
      displayStyle: options.displayStyle || 'scrolling_ticker',
      outputMode: options.outputMode || 'PLAYER_OVERLAY',
      targetChannelId: channelId,
      categoryTag: options.categoryTag || (priority === 'BREAKING' ? 'BREAKING NEWS' : 'NEWS DESK'),
      sourceAttribution: options.sourceAttribution || 'Apex Newsroom Wire',
      customColor: options.customColor,
      displayDurationSec: options.displayDurationSec ?? 30,
      scrollSpeedPxPerSec: 65,
      scheduledStartTime: startTime,
      scheduledEndTime: endTime,
      status: startTime <= now ? 'PUBLISHED' : 'SCHEDULED',
      isUrgentInterruption: isUrgent,
      operatorConfirmed: options.operatorConfirmed ?? true,
      createdAt: now,
      updatedAt: now,
    };

    this.newsItems.set(id, item);
    this.saveToDisk();
    return item;
  }

  /**
   * Updates an existing news bulletin
   */
  public updateNewsItem(id: string, updates: Partial<FlashNewsItem>): FlashNewsItem {
    const item = this.newsItems.get(id);
    if (!item) {
      throw new Error(`Flash news item "${id}" not found`);
    }

    if (updates.targetChannelId) {
      this.enforceStagingChannelOnly(updates.targetChannelId);
    }

    const updated: FlashNewsItem = {
      ...item,
      ...updates,
      updatedAt: Date.now(),
    };

    this.newsItems.set(id, updated);
    this.saveToDisk();
    return updated;
  }

  /**
   * Pauses an active news item or the whole ticker
   */
  public pauseNewsItem(id: string): FlashNewsItem {
    return this.updateNewsItem(id, { status: 'PAUSED' });
  }

  /**
   * Resumes a paused news item
   */
  public resumeNewsItem(id: string): FlashNewsItem {
    return this.updateNewsItem(id, { status: 'PUBLISHED' });
  }

  /**
   * Removes a news item
   */
  public removeNewsItem(id: string): boolean {
    const existed = this.newsItems.delete(id);
    if (existed) {
      this.saveToDisk();
    }
    return existed;
  }

  /**
   * Pauses / Resumes the scrolling news ticker globally
   */
  public setTickerPaused(paused: boolean): boolean {
    this.isTickerPaused = paused;
    this.saveToDisk();
    return this.isTickerPaused;
  }

  public getIsTickerPaused(): boolean {
    return this.isTickerPaused;
  }

  /**
   * Returns current active on-air graphics state for a channel
   */
  public getActiveGraphicsState(channelId: string = 'channel-999'): NewsGraphicsState {
    const now = Date.now();
    const items = Array.from(this.newsItems.values()).filter(
      (item) =>
        item.targetChannelId === channelId &&
        item.status === 'PUBLISHED' &&
        item.scheduledStartTime <= now &&
        item.scheduledEndTime > now
    );

    // Active banner: highest priority breaking banner / alert card
    const banner = items
      .filter((i) => i.displayStyle === 'breaking_banner' || i.displayStyle === 'alert_card')
      .sort((a, b) => this.priorityWeight(b.priority) - this.priorityWeight(a.priority))[0] || null;

    // Active ticker items sorted by priority then creation time
    const tickerItems = items
      .filter((i) => i.displayStyle === 'scrolling_ticker' || i.displayStyle === 'lower_third')
      .sort((a, b) => {
        const pDiff = this.priorityWeight(b.priority) - this.priorityWeight(a.priority);
        return pDiff !== 0 ? pDiff : b.createdAt - a.createdAt;
      });

    return {
      activeBanner: banner,
      activeTickerItems: tickerItems,
      isTickerPaused: this.isTickerPaused,
      outputMode: banner?.outputMode || (tickerItems[0]?.outputMode ?? 'PLAYER_OVERLAY'),
      lastUpdated: now,
    };
  }

  /**
   * Generates FFmpeg drawtext filter string for stream-composited output (Implementation F.4.B)
   */
  public generateFfmpegFilterSpec(item: FlashNewsItem): string {
    const safeText = item.headline.replace(/'/g, "\\'").replace(/:/g, '\\:');
    const color = item.priority === 'BREAKING' ? 'red' : 'white';
    return `drawtext=text='${safeText}':fontsize=28:fontcolor=${color}:box=1:boxcolor=black@0.8:x=(w-text_w)/2:y=h-64`;
  }

  /**
   * Lists all news bulletins with optional filters
   */
  public listNewsItems(filter?: {
    channelId?: string;
    status?: NewsStatus;
    priority?: NewsPriority;
  }): FlashNewsItem[] {
    let result = Array.from(this.newsItems.values());

    if (filter?.channelId) {
      result = result.filter((i) => i.targetChannelId === filter.channelId);
    }
    if (filter?.status) {
      result = result.filter((i) => i.status === filter.status);
    }
    if (filter?.priority) {
      result = result.filter((i) => i.priority === filter.priority);
    }

    return result.sort((a, b) => b.createdAt - a.createdAt);
  }

  private priorityWeight(priority: NewsPriority): number {
    switch (priority) {
      case 'BREAKING': return 4;
      case 'URGENT': return 3;
      case 'IMPORTANT': return 2;
      case 'GENERAL': return 1;
      default: return 0;
    }
  }

  private enforceStagingChannelOnly(channelId: string): void {
    if (
      channelId === 'channel-101' ||
      channelId === '101' ||
      channelId === 'apex-101' ||
      channelId === 'ch-101'
    ) {
      throw new Error(
        'STRICT PRODUCTION ISOLATION: Production Channel 101 graphics are protected and cannot be mutated by staging news manager.'
      );
    }
  }

  private saveToDisk(): void {
    try {
      const file = path.join(this.storageDir, 'news.json');
      fs.writeFileSync(file, JSON.stringify(Array.from(this.newsItems.values()), null, 2), 'utf-8');
      const stateFile = path.join(this.storageDir, 'news_state.json');
      fs.writeFileSync(stateFile, JSON.stringify({ isTickerPaused: this.isTickerPaused }, null, 2), 'utf-8');
    } catch {
      // Memory fallback
    }
  }

  private loadFromDisk(): void {
    try {
      const file = path.join(this.storageDir, 'news.json');
      if (fs.existsSync(file)) {
        const list = JSON.parse(fs.readFileSync(file, 'utf-8'));
        if (Array.isArray(list)) {
          for (const item of list) {
            this.newsItems.set(item.id, item);
          }
        }
      }
      const stateFile = path.join(this.storageDir, 'news_state.json');
      if (fs.existsSync(stateFile)) {
        const st = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
        if (typeof st?.isTickerPaused === 'boolean') {
          this.isTickerPaused = st.isTickerPaused;
        }
      }
    } catch {
      // Start fresh
    }
  }
}
