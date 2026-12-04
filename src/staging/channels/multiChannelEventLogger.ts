/**
 * APEX DIGITAL TV — Phase 3.3.21: Multi-Channel Event Logger
 * Centralized, channel-aware structured event history for the Apex Broadcast Network.
 * Supports channel filtering, severity filtering, circular buffer capping, and credential scrubbing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { ChannelAuditEvent } from './channelTypes.js';

export class MultiChannelEventLogger {
  private events: ChannelAuditEvent[] = [];
  private maxEvents: number;
  private logBaseDir: string;

  constructor(logBaseDir: string = '/tmp/apex_staging_pilot/channels', maxEvents: number = 500) {
    this.logBaseDir = logBaseDir;
    this.maxEvents = maxEvents;
  }

  /**
   * Sanitizes strings to prevent credential, secret, or bearer token leakage in operational logs.
   */
  private scrubSensitiveData(text: string): string {
    if (!text || typeof text !== 'string') return text;
    return text
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
      .replace(/key=[A-Za-z0-9_\-]+/gi, 'key=[REDACTED]')
      .replace(/password[:=][^\s&]+/gi, 'password=[REDACTED]')
      .replace(/token[:=][^\s&]+/gi, 'token=[REDACTED]')
      .replace(/secret[:=][^\s&]+/gi, 'secret=[REDACTED]')
      .replace(/(rtmps?:\/\/[^:]+:)[^@]+(@)/gi, '$1[REDACTED]$2');
  }

  /**
   * Records a channel-scoped audit event.
   */
  public log(event: Omit<ChannelAuditEvent, 'id' | 'timestamp'>): ChannelAuditEvent {
    const fullEvent: ChannelAuditEvent = {
      id: `evt-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      channelId: event.channelId,
      channelNumber: event.channelNumber,
      category: event.category,
      severity: event.severity,
      action: event.action,
      message: this.scrubSensitiveData(event.message),
      timestamp: Date.now(),
      metadata: event.metadata ? JSON.parse(this.scrubSensitiveData(JSON.stringify(event.metadata))) : undefined
    };

    this.events.unshift(fullEvent);
    if (this.events.length > this.maxEvents) {
      this.events.length = this.maxEvents;
    }

    // Attempt append to channel-specific log file
    try {
      const channelLogDir = path.join(this.logBaseDir, event.channelId, 'logs');
      if (fs.existsSync(channelLogDir)) {
        const logFile = path.join(channelLogDir, 'events.log');
        fs.appendFileSync(logFile, JSON.stringify(fullEvent) + '\n', 'utf8');
      }
    } catch {
      // Best-effort file sync
    }

    return fullEvent;
  }

  /**
   * Queries events with multi-criteria filtering.
   */
  public query(filters?: {
    channelId?: string;
    category?: ChannelAuditEvent['category'];
    severity?: ChannelAuditEvent['severity'];
    sinceTime?: number;
    limit?: number;
  }): ChannelAuditEvent[] {
    let result = this.events;

    if (filters?.channelId) {
      result = result.filter(e => e.channelId === filters.channelId);
    }

    if (filters?.category) {
      result = result.filter(e => e.category === filters.category);
    }

    if (filters?.severity) {
      result = result.filter(e => e.severity === filters.severity);
    }

    if (filters?.sinceTime) {
      result = result.filter(e => e.timestamp >= (filters.sinceTime || 0));
    }

    const limit = filters?.limit || 100;
    return result.slice(0, limit);
  }

  public clear(): void {
    this.events = [];
  }
}

export const multiChannelEventLogger = new MultiChannelEventLogger();
