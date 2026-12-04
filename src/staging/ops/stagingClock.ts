/**
 * APEX DIGITAL TV — Phase 3.3.19: Staging Clock Abstraction
 * Supports both standard real-world clock and deterministic time-travel for automated schedule verification.
 */

export interface IClock {
  now(): number;
  advance(ms: number): void;
  setTime(timestampMs: number): void;
  isRealtime(): boolean;
}

export class SystemClock implements IClock {
  public now(): number {
    return Date.now();
  }

  public advance(_ms: number): void {
    // System clock cannot be artificially advanced; no-op in real-time mode
  }

  public setTime(_timestampMs: number): void {
    // System clock cannot be manually set; no-op in real-time mode
  }

  public isRealtime(): boolean {
    return true;
  }
}

export class SimulatedClock implements IClock {
  private currentTimestampMs: number;

  constructor(initialTimeMs: number = Date.now()) {
    this.currentTimestampMs = initialTimeMs;
  }

  public now(): number {
    return this.currentTimestampMs;
  }

  public advance(ms: number): void {
    if (ms < 0) {
      throw new Error('Simulated clock cannot travel backwards in time');
    }
    this.currentTimestampMs += ms;
  }

  public setTime(timestampMs: number): void {
    if (timestampMs < 0) {
      throw new Error('Timestamp must be a positive integer');
    }
    this.currentTimestampMs = timestampMs;
  }

  public isRealtime(): boolean {
    return false;
  }
}
