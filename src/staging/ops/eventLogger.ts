/**
 * APEX DIGITAL TV — Phase 3.3.19: Structured Operational Event Logger
 * Records lifecycle events for Channel 999 with automatic scrubbing of sensitive data.
 */

import { OpsEventRecord, EventSeverity } from './opsTypes.js';

export class OpsEventLogger {
  private events: OpsEventRecord[] = [];
  private maxEvents: number;

  constructor(maxEvents: number = 500) {
    this.maxEvents = maxEvents;
  }

  /**
   * Scrubs sensitive tokens, passwords, bearer credentials, and private user identifiers.
   */
  public sanitizeMessage(text: string): string {
    if (!text) return '';
    return text
      .replace(/bearer\s+[A-Za-z0-9_\-\.]+/gi, 'Bearer [REDACTED]')
      .replace(/password\s*[:=]\s*[^\s,]+/gi, 'password=[REDACTED]')
      .replace(/token\s*[:=]\s*[^\s,]+/gi, 'token=[REDACTED]')
      .replace(/apiKey\s*[:=]\s*[^\s,]+/gi, 'apiKey=[REDACTED]')
      .replace(/secret\s*[:=]\s*[^\s,]+/gi, 'secret=[REDACTED]')
      .replace(/([a-zA-Z0-9_\-\.]+)@([a-zA-Z0-9_\-\.]+)\.([a-zA-Z]{2,5})/gi, '[PII-EMAIL-REDACTED]');
  }

  public log(
    type: string,
    message: string,
    severity: EventSeverity = 'INFO',
    programmeId?: string,
    sourceId?: string,
    details?: Record<string, unknown>
  ): OpsEventRecord {
    const sanitizedMsg = this.sanitizeMessage(message);
    const sanitizedDetails = details ? this.sanitizeObject(details) : undefined;

    const record: OpsEventRecord = {
      eventId: `EVT-${Date.now()}-${Math.floor(Math.random() * 10000).toString().padStart(4, '0')}`,
      timestamp: Date.now(),
      channelId: 'channel-999',
      type,
      severity,
      programmeId,
      sourceId,
      message: sanitizedMsg,
      details: sanitizedDetails
    };

    this.events.push(record);
    if (this.events.length > this.maxEvents) {
      this.events.shift();
    }

    return record;
  }

  private sanitizeObject(obj: Record<string, unknown>): Record<string, unknown> {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(obj)) {
      if (/password|token|secret|auth|bearer|api[_-]?key|credential/i.test(key)) {
        clean[key] = '[REDACTED]';
      } else if (typeof val === 'string') {
        clean[key] = this.sanitizeMessage(val);
      } else if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
        clean[key] = this.sanitizeObject(val as Record<string, unknown>);
      } else {
        clean[key] = val;
      }
    }
    return clean;
  }

  public getEvents(limit: number = 50, severityFilter?: EventSeverity): OpsEventRecord[] {
    let result = this.events;
    if (severityFilter) {
      result = result.filter(e => e.severity === severityFilter);
    }
    return result.slice(-limit);
  }

  public clear(): void {
    this.events = [];
  }

  public get count(): number {
    return this.events.length;
  }
}
