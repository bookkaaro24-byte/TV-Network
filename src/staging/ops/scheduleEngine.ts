/**
 * APEX DIGITAL TV — Phase 3.3.19: Programme Schedule Engine
 * Manages scheduled programming for Channel 999, validating timelines, gaps, and overlaps.
 */

import fs from 'node:fs';
import { ProgrammeScheduleEntry } from './opsTypes.js';
import { IClock } from './stagingClock.js';

export interface ScheduleValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  gapCount: number;
  overlapCount: number;
}

export class ScheduleEngine {
  private schedule: ProgrammeScheduleEntry[] = [];
  private clock: IClock;

  constructor(clock: IClock) {
    this.clock = clock;
  }

  public setClock(clock: IClock): void {
    this.clock = clock;
  }

  public addProgramme(entry: ProgrammeScheduleEntry): void {
    // Validate entry integrity
    if (!entry.id || !entry.title) {
      throw new Error('Programme entry must have valid id and title');
    }
    if (entry.scheduledStartTime >= entry.scheduledEndTime) {
      throw new Error(`Start time (${entry.scheduledStartTime}) must be before end time (${entry.scheduledEndTime})`);
    }
    if (entry.durationSec <= 0) {
      throw new Error(`Duration (${entry.durationSec}) must be positive`);
    }

    // Insert sorted by scheduledStartTime
    const index = this.schedule.findIndex(p => p.scheduledStartTime > entry.scheduledStartTime);
    if (index === -1) {
      this.schedule.push(entry);
    } else {
      this.schedule.splice(index, 0, entry);
    }
  }

  public removeProgramme(id: string): boolean {
    const idx = this.schedule.findIndex(p => p.id === id);
    if (idx !== -1) {
      this.schedule.splice(idx, 1);
      return true;
    }
    return false;
  }

  public clearSchedule(): void {
    this.schedule = [];
  }

  public getProgramme(id: string): ProgrammeScheduleEntry | undefined {
    return this.schedule.find(p => p.id === id);
  }

  public getAllProgrammes(): ProgrammeScheduleEntry[] {
    return [...this.schedule];
  }

  public getCurrentProgramme(nowMs?: number): ProgrammeScheduleEntry | null {
    const time = nowMs ?? this.clock.now();
    return this.schedule.find(p => p.status !== 'SKIPPED' && p.status !== 'COMPLETED' && p.scheduledStartTime <= time && time < p.scheduledEndTime) ?? null;
  }

  public getNextProgramme(nowMs?: number): ProgrammeScheduleEntry | null {
    const time = nowMs ?? this.clock.now();
    return this.schedule.find(p => p.status !== 'SKIPPED' && p.status !== 'COMPLETED' && p.scheduledStartTime > time) ?? null;
  }

  public getScheduleBetween(fromMs: number, toMs: number): ProgrammeScheduleEntry[] {
    return this.schedule.filter(p => p.scheduledEndTime > fromMs && p.scheduledStartTime < toMs);
  }

  /**
   * Validates the current schedule for consistency, gaps, overlaps, and missing media files.
   */
  public validateSchedule(checkFilesOnDisk: boolean = true): ScheduleValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    let gapCount = 0;
    let overlapCount = 0;

    for (let i = 0; i < this.schedule.length; i++) {
      const current = this.schedule[i];

      // Duration check
      const calculatedDurationSec = Math.round((current.scheduledEndTime - current.scheduledStartTime) / 1000);
      if (Math.abs(calculatedDurationSec - current.durationSec) > 2) {
        warnings.push(`Programme '${current.id}' durationSec (${current.durationSec}s) mismatch with start/end interval (${calculatedDurationSec}s)`);
      }

      // Media existence check
      if (current.sourceType === 'file' && checkFilesOnDisk) {
        if (!fs.existsSync(current.mediaRef) && !current.mediaRef.startsWith('mock://') && !current.mediaRef.startsWith('/mock/')) {
          errors.push(`Missing media file for programme '${current.id}': ${current.mediaRef}`);
        }
      }

      // Check against subsequent programme
      if (i < this.schedule.length - 1) {
        const next = this.schedule[i + 1];

        // Overlap check
        if (current.scheduledEndTime > next.scheduledStartTime) {
          overlapCount++;
          const overlapSec = Math.round((current.scheduledEndTime - next.scheduledStartTime) / 1000);
          errors.push(`Overlap detected between '${current.id}' and '${next.id}': ${overlapSec}s overlap`);
        }
        // Gap check
        else if (current.scheduledEndTime < next.scheduledStartTime) {
          gapCount++;
          const gapSec = Math.round((next.scheduledStartTime - current.scheduledEndTime) / 1000);
          warnings.push(`Broadcast gap detected between '${current.id}' and '${next.id}': ${gapSec}s gap`);
        }
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings,
      gapCount,
      overlapCount
    };
  }
}
