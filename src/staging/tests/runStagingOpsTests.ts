/**
 * APEX DIGITAL TV — Phase 3.3.19 Test Suite
 * OPS-01 through OPS-28: Intelligent Live Channel Operations, Automated Scheduling & Continuity
 * 
 * Strict Isolation: Target is Channel 999 Staging Pilot only.
 * Production Channel 101 on Port 3000 remains 100% UNTOUCHED.
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { ChannelOpsEngine } from '../ops/channelOpsEngine.js';
import { SimulatedClock } from '../ops/stagingClock.js';
import { ScheduleEngine } from '../ops/scheduleEngine.js';
import { MediaQueue } from '../ops/mediaQueue.js';
import { ContinuityMonitor } from '../ops/continuityMonitor.js';
import { OpsEventLogger } from '../ops/eventLogger.js';
import { ProgrammeScheduleEntry, TransitionEvent } from '../ops/opsTypes.js';
import { StagingServer } from '../stagingServer.js';

interface TestResult {
  id: string;
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

function assert(condition: boolean, msg: string) {
  if (!condition) throw new Error(msg);
}

async function runTest(id: string, name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push({ id, name, passed: true });
    console.log(`[PASS] ${id}: ${name}`);
  } catch (err: any) {
    results.push({ id, name, passed: false, error: err.message || String(err) });
    console.error(`[FAIL] ${id}: ${name} — ${err.message || String(err)}`);
  }
}

async function executeOpsTestSuite() {
  console.log('======================================================================');
  console.log('APEX DIGITAL TV — PHASE 3.3.19 TEST SUITE: OPS-01 TO OPS-28');
  console.log('Target: Channel 999 Staging Operations, Automated Scheduling & Continuity');
  console.log('======================================================================\n');

  // OPS-01: Engine initialization & default IDLE state
  await runTest('OPS-01', 'Engine initialization & default IDLE state', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock });
    assert(engine.getState() === 'IDLE', `Expected IDLE, got ${engine.getState()}`);
    engine.initialize();
    assert(engine.getState() === 'READY', `Expected READY, got ${engine.getState()}`);
  });

  // OPS-02: State transition validation (rejects invalid transitions)
  await runTest('OPS-02', 'State transition validation against allowed graph', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock });
    engine.initialize(); // now READY

    // READY to PLAYING_FILE is allowed
    engine.transitionTo('PLAYING_FILE', 'Test valid transition');
    assert(engine.getState() === 'PLAYING_FILE', 'Expected PLAYING_FILE');

    // PLAYING_FILE directly to IDLE is not allowed (must STOPPING or FAILED)
    let rejected = false;
    try {
      engine.transitionTo('IDLE');
    } catch {
      rejected = true;
    }
    assert(rejected, 'Illegal transition from PLAYING_FILE to IDLE should have been rejected');
  });

  // OPS-03: Controllable clock abstraction & time advancement
  await runTest('OPS-03', 'Controllable clock abstraction & deterministic advancement', () => {
    const baseTime = 1700000000000;
    const clock = new SimulatedClock(baseTime);
    assert(clock.now() === baseTime, 'Initial clock mismatch');
    assert(!clock.isRealtime(), 'SimulatedClock must report isRealtime() === false');

    clock.advance(15000);
    assert(clock.now() === baseTime + 15000, 'Clock failed to advance by 15000ms');

    clock.setTime(baseTime + 100000);
    assert(clock.now() === baseTime + 100000, 'Clock setTime failed');
  });

  // OPS-04: Schedule validation - valid schedule
  await runTest('OPS-04', 'Schedule validation - valid non-conflicting schedule', () => {
    const clock = new SimulatedClock(1700000000000);
    const scheduler = new ScheduleEngine(clock);

    const base = clock.now();
    scheduler.addProgramme({
      id: 'PROG-01',
      title: 'Apex Morning Tech',
      description: 'Morning broadcast',
      mediaRef: 'mock://tech.mp4',
      sourceType: 'file',
      scheduledStartTime: base,
      scheduledEndTime: base + 3600000,
      durationSec: 3600,
      priority: 1,
      status: 'PENDING'
    });

    scheduler.addProgramme({
      id: 'PROG-02',
      title: 'Apex Midday AI',
      description: 'AI trends',
      mediaRef: 'mock://ai.mp4',
      sourceType: 'file',
      scheduledStartTime: base + 3600000,
      scheduledEndTime: base + 7200000,
      durationSec: 3600,
      priority: 1,
      status: 'PENDING'
    });

    const report = scheduler.validateSchedule(false);
    assert(report.isValid, `Expected schedule to be valid, got errors: ${report.errors.join(', ')}`);
    assert(report.overlapCount === 0, 'Expected 0 overlaps');
    assert(report.gapCount === 0, 'Expected 0 gaps');
  });

  // OPS-05: Schedule validation - overlap detection
  await runTest('OPS-05', 'Schedule validation - overlap detection between adjacent entries', () => {
    const clock = new SimulatedClock(1700000000000);
    const scheduler = new ScheduleEngine(clock);
    const base = clock.now();

    scheduler.addProgramme({
      id: 'PROG-A',
      title: 'Show A',
      description: 'Show A',
      mediaRef: 'mock://a.mp4',
      sourceType: 'file',
      scheduledStartTime: base,
      scheduledEndTime: base + 3600000, // ends at +3600s
      durationSec: 3600,
      priority: 1,
      status: 'PENDING'
    });

    scheduler.addProgramme({
      id: 'PROG-B',
      title: 'Show B',
      description: 'Show B',
      mediaRef: 'mock://b.mp4',
      sourceType: 'file',
      scheduledStartTime: base + 3000000, // starts at +3000s (600s overlap!)
      scheduledEndTime: base + 6000000,
      durationSec: 3000,
      priority: 1,
      status: 'PENDING'
    });

    const report = scheduler.validateSchedule(false);
    assert(!report.isValid, 'Overlapping schedule must not be valid');
    assert(report.overlapCount === 1, `Expected 1 overlap, got ${report.overlapCount}`);
    assert(report.errors.some(e => e.includes('Overlap detected')), 'Expected overlap error message');
  });

  // OPS-06: Schedule validation - gap detection
  await runTest('OPS-06', 'Schedule validation - broadcast gap detection', () => {
    const clock = new SimulatedClock(1700000000000);
    const scheduler = new ScheduleEngine(clock);
    const base = clock.now();

    scheduler.addProgramme({
      id: 'PROG-X',
      title: 'Show X',
      description: 'Show X',
      mediaRef: 'mock://x.mp4',
      sourceType: 'file',
      scheduledStartTime: base,
      scheduledEndTime: base + 3600000, // ends at +3600s
      durationSec: 3600,
      priority: 1,
      status: 'PENDING'
    });

    scheduler.addProgramme({
      id: 'PROG-Y',
      title: 'Show Y',
      description: 'Show Y',
      mediaRef: 'mock://y.mp4',
      sourceType: 'file',
      scheduledStartTime: base + 4200000, // starts at +4200s (600s gap!)
      scheduledEndTime: base + 7800000,
      durationSec: 3600,
      priority: 1,
      status: 'PENDING'
    });

    const report = scheduler.validateSchedule(false);
    assert(report.gapCount === 1, `Expected 1 gap, got ${report.gapCount}`);
    assert(report.warnings.some(w => w.includes('Broadcast gap detected')), 'Expected gap warning');
  });

  // OPS-07: Schedule validation - invalid duration detection
  await runTest('OPS-07', 'Schedule validation - invalid or negative duration detection', () => {
    const clock = new SimulatedClock(1700000000000);
    const scheduler = new ScheduleEngine(clock);
    const base = clock.now();

    let threw = false;
    try {
      scheduler.addProgramme({
        id: 'PROG-INV',
        title: 'Invalid',
        description: 'Negative duration',
        mediaRef: 'mock://inv.mp4',
        sourceType: 'file',
        scheduledStartTime: base + 3000,
        scheduledEndTime: base + 1000, // end before start
        durationSec: -2,
        priority: 1,
        status: 'PENDING'
      });
    } catch {
      threw = true;
    }
    assert(threw, 'Adding programme with end before start must throw error');
  });

  // OPS-08: Schedule validation - missing media detection
  await runTest('OPS-08', 'Schedule validation - missing media file detection on disk', () => {
    const clock = new SimulatedClock(1700000000000);
    const scheduler = new ScheduleEngine(clock);
    const base = clock.now();

    scheduler.addProgramme({
      id: 'PROG-MISSING',
      title: 'Missing File',
      description: 'Non-existent media file',
      mediaRef: '/tmp/apex_non_existent_file_xyz_123.mp4',
      sourceType: 'file',
      scheduledStartTime: base,
      scheduledEndTime: base + 1800000,
      durationSec: 1800,
      priority: 1,
      status: 'PENDING'
    });

    const report = scheduler.validateSchedule(true);
    assert(!report.isValid, 'Schedule with missing file must be invalid');
    assert(report.errors.some(e => e.includes('Missing media file')), 'Expected missing media error');
  });

  // OPS-09: Media queue - enqueue and 8-state transitions
  await runTest('OPS-09', 'Media queue - 8-state model progression', () => {
    const queue = new MediaQueue();
    const item: ProgrammeScheduleEntry = {
      id: 'QUEUE-01',
      title: 'Queued Video',
      description: 'Test queue',
      mediaRef: 'mock://vid.mp4',
      sourceType: 'file',
      scheduledStartTime: 1700000000000,
      scheduledEndTime: 1700003600000,
      durationSec: 3600,
      priority: 1,
      status: 'PENDING'
    };

    queue.enqueue(item);
    assert(queue.count === 1, 'Queue count should be 1');

    queue.updateStatus('QUEUE-01', 'VALIDATING');
    assert(queue.getItem('QUEUE-01')?.status === 'VALIDATING', 'Status should be VALIDATING');

    queue.updateStatus('QUEUE-01', 'READY');
    assert(queue.getItem('QUEUE-01')?.status === 'READY', 'Status should be READY');

    queue.updateStatus('QUEUE-01', 'PLAYING');
    assert(queue.getItem('QUEUE-01')?.status === 'PLAYING', 'Status should be PLAYING');

    queue.updateStatus('QUEUE-01', 'COMPLETED');
    assert(queue.getItem('QUEUE-01')?.status === 'COMPLETED', 'Status should be COMPLETED');
  });

  // OPS-10: Media queue - item reordering
  await runTest('OPS-10', 'Media queue - item reordering', () => {
    const queue = new MediaQueue();
    const item1: ProgrammeScheduleEntry = {
      id: 'Q-1', title: 'First', description: '1', mediaRef: 'mock://1', sourceType: 'file',
      scheduledStartTime: 100, scheduledEndTime: 200, durationSec: 100, priority: 1, status: 'READY'
    };
    const item2: ProgrammeScheduleEntry = {
      id: 'Q-2', title: 'Second', description: '2', mediaRef: 'mock://2', sourceType: 'file',
      scheduledStartTime: 200, scheduledEndTime: 300, durationSec: 100, priority: 1, status: 'READY'
    };
    const item3: ProgrammeScheduleEntry = {
      id: 'Q-3', title: 'Third', description: '3', mediaRef: 'mock://3', sourceType: 'file',
      scheduledStartTime: 300, scheduledEndTime: 400, durationSec: 100, priority: 1, status: 'READY'
    };

    queue.enqueueBatch([item1, item2, item3]);
    assert(queue.getItems()[0].id === 'Q-1', 'Initial position 0 should be Q-1');

    // Reorder Q-3 to position 1
    queue.reorder('Q-3', 1);
    const orderAfter = queue.getItems().map(i => i.id);
    assert(orderAfter[0] === 'Q-1' && orderAfter[1] === 'Q-3' && orderAfter[2] === 'Q-2',
      `Unexpected order after reorder: ${orderAfter.join(', ')}`);
  });

  // OPS-11: Media queue - protected playing item cannot be removed or reordered
  await runTest('OPS-11', 'Media queue - protected playing item protection', () => {
    const queue = new MediaQueue();
    const item: ProgrammeScheduleEntry = {
      id: 'PROTECTED-01', title: 'On Air', description: 'Playing', mediaRef: 'mock://p', sourceType: 'file',
      scheduledStartTime: 100, scheduledEndTime: 200, durationSec: 100, priority: 1, status: 'PLAYING'
    };
    queue.enqueue(item);

    let removeThrew = false;
    try {
      queue.remove('PROTECTED-01');
    } catch {
      removeThrew = true;
    }
    assert(removeThrew, 'Removing PLAYING item from queue must throw forbidden error');

    let dequeueThrew = false;
    try {
      queue.dequeue();
    } catch {
      dequeueThrew = true;
    }
    assert(dequeueThrew, 'Dequeueing PLAYING item must throw forbidden error');
  });

  // OPS-12: Programme transition - file-to-file
  await runTest('OPS-12', 'Programme transition - file-to-file state progression', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock });
    engine.initialize();

    const prog1: ProgrammeScheduleEntry = {
      id: 'PROG-1', title: 'News Bulletin', description: 'News', mediaRef: 'mock://news.mp4',
      sourceType: 'file', scheduledStartTime: 1700000000000, scheduledEndTime: 1700001800000,
      durationSec: 1800, priority: 1, status: 'READY'
    };
    const prog2: ProgrammeScheduleEntry = {
      id: 'PROG-2', title: 'Tech Talk', description: 'Tech', mediaRef: 'mock://tech.mp4',
      sourceType: 'file', scheduledStartTime: 1700001800000, scheduledEndTime: 1700003600000,
      durationSec: 1800, priority: 1, status: 'READY'
    };

    engine.getScheduleEngine().addProgramme(prog1);
    engine.getScheduleEngine().addProgramme(prog2);

    engine.startSchedule();
    assert(engine.getState() === 'PLAYING_FILE', `Expected PLAYING_FILE, got ${engine.getState()}`);
    assert(engine.getStatus().activeProgramme?.id === 'PROG-1', 'Active programme should be PROG-1');

    // Advance clock to prog2 start time
    clock.setTime(1700001800000);
    engine.evaluateScheduleTick();

    assert(engine.getState() === 'PLAYING_FILE', `Expected PLAYING_FILE for prog2, got ${engine.getState()}`);
    assert(engine.getStatus().activeProgramme?.id === 'PROG-2', 'Active programme should be PROG-2');
    assert(prog1.status === 'COMPLETED', 'Previous programme status should be COMPLETED');
  });

  // OPS-13: Programme transition - HLS discontinuity signaling callback
  await runTest('OPS-13', 'Programme transition - HLS discontinuity signaling callback', () => {
    const clock = new SimulatedClock(1700000000000);
    let discontinuitySignaled = false;
    let transitionEvent: TransitionEvent | null = null;

    const engine = new ChannelOpsEngine({
      clock,
      onDiscontinuity: (event) => {
        discontinuitySignaled = true;
        transitionEvent = event;
      }
    });

    engine.initialize();
    const prog: ProgrammeScheduleEntry = {
      id: 'DISC-PROG', title: 'Discontinuity Show', description: 'Test', mediaRef: 'mock://disc.mp4',
      sourceType: 'file', scheduledStartTime: 1700000000000, scheduledEndTime: 1700001800000,
      durationSec: 1800, priority: 1, status: 'READY'
    };

    engine.getScheduleEngine().addProgramme(prog);
    engine.startSchedule();

    assert(discontinuitySignaled, 'Discontinuity signaling callback must be called on transition');
    const evt = transitionEvent as TransitionEvent | null;
    assert(evt !== null && evt.discontinuitySignaled, 'Discontinuity must be true');
    assert(evt?.toProgrammeId === 'DISC-PROG', 'Target programme ID mismatch in transition');
  });

  // OPS-14: Programme transition - file-to-live source
  await runTest('OPS-14', 'Programme transition - file-to-live source transition', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock });
    engine.initialize();

    const liveProg: ProgrammeScheduleEntry = {
      id: 'LIVE-MATCH', title: 'Apex Live Football Final', description: 'Live Sports',
      mediaRef: 'rtmp://127.0.0.1:1935/live/sports', sourceType: 'live',
      scheduledStartTime: 1700000000000, scheduledEndTime: 1700007200000,
      durationSec: 7200, priority: 2, status: 'READY'
    };

    engine.getScheduleEngine().addProgramme(liveProg);
    engine.startSchedule();

    assert(engine.getState() === 'PLAYING_LIVE', `Expected PLAYING_LIVE, got ${engine.getState()}`);
    assert(engine.getStatus().activeSourceType === 'live', 'Expected activeSourceType to be live');
  });

  // OPS-15: Programme transition - live-to-file source
  await runTest('OPS-15', 'Programme transition - live-to-file source transition', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock });
    engine.initialize();

    const liveProg: ProgrammeScheduleEntry = {
      id: 'LIVE-MATCH', title: 'Apex Live Football Final', description: 'Live Sports',
      mediaRef: 'rtmp://127.0.0.1:1935/live/sports', sourceType: 'live',
      scheduledStartTime: 1700000000000, scheduledEndTime: 1700003600000,
      durationSec: 3600, priority: 2, status: 'READY'
    };
    const postMatchFile: ProgrammeScheduleEntry = {
      id: 'POST-MATCH', title: 'Match Analysis', description: 'File Analysis',
      mediaRef: 'mock://analysis.mp4', sourceType: 'file',
      scheduledStartTime: 1700003600000, scheduledEndTime: 1700007200000,
      durationSec: 3600, priority: 1, status: 'READY'
    };

    engine.getScheduleEngine().addProgramme(liveProg);
    engine.getScheduleEngine().addProgramme(postMatchFile);
    engine.startSchedule();

    assert(engine.getState() === 'PLAYING_LIVE', 'Should start PLAYING_LIVE');

    // Advance clock past live match
    clock.setTime(1700003600000);
    engine.evaluateScheduleTick();

    assert(engine.getState() === 'PLAYING_FILE', `Expected return to PLAYING_FILE, got ${engine.getState()}`);
    assert(engine.getStatus().activeProgramme?.id === 'POST-MATCH', 'Expected POST-MATCH programme active');
  });

  // OPS-16: Live source failure detection & disconnect handling
  await runTest('OPS-16', 'Live source disconnect detection and recovery initiation', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock, maxRetries: 3 });
    engine.initialize();

    const liveProg: ProgrammeScheduleEntry = {
      id: 'LIVE-FEED', title: 'Live Ingest', description: 'Live',
      mediaRef: 'rtmp://127.0.0.1:1935/live/feed', sourceType: 'live',
      scheduledStartTime: 1700000000000, scheduledEndTime: 1700003600000,
      durationSec: 3600, priority: 1, status: 'READY'
    };

    engine.getScheduleEngine().addProgramme(liveProg);
    engine.startSchedule();

    // Simulate RTMP stream ingest disconnect
    engine.handlePlaybackFailure('Ingest socket ECONNRESET - upstream encoder disconnected');
    assert(engine.getState() === 'RECOVERING', `Expected RECOVERING on first disconnect, got ${engine.getState()}`);
    assert(engine.getStatus().retryCount === 1, 'Retry count should be 1');
  });

  // OPS-17: Emergency slate activation on critical failure
  await runTest('OPS-17', 'Emergency slate activation upon repeated source failure', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock, maxRetries: 3 });
    engine.initialize();

    const prog: ProgrammeScheduleEntry = {
      id: 'PROG-CRITICAL', title: 'Bad Stream', description: 'Bad',
      mediaRef: 'mock://corrupted.mp4', sourceType: 'file',
      scheduledStartTime: 1700000000000, scheduledEndTime: 1700003600000,
      durationSec: 3600, priority: 1, status: 'READY'
    };

    engine.getScheduleEngine().addProgramme(prog);
    engine.startSchedule();

    // Trigger 3 failures
    engine.handlePlaybackFailure('Attempt 1 failed');
    engine.handlePlaybackFailure('Attempt 2 failed');
    engine.handlePlaybackFailure('Attempt 3 failed: Unrecoverable moov atom corruption');

    assert(engine.getState() === 'EMERGENCY_SLATE', `Expected EMERGENCY_SLATE, got ${engine.getState()}`);
    assert(engine.getStatus().isEmergencySlateActive === true, 'Emergency slate flag should be true');
    assert(engine.getStatus().activeSourceType === 'slate', 'Active source type should be slate');
  });

  // OPS-18: Emergency slate manual activation by operator
  await runTest('OPS-18', 'Emergency slate manual operator override', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock });
    engine.initialize();

    const prog: ProgrammeScheduleEntry = {
      id: 'PROG-OP', title: 'Standard Show', description: 'Desc',
      mediaRef: 'mock://show.mp4', sourceType: 'file',
      scheduledStartTime: 1700000000000, scheduledEndTime: 1700003600000,
      durationSec: 3600, priority: 1, status: 'READY'
    };

    engine.getScheduleEngine().addProgramme(prog);
    engine.startSchedule();
    assert(engine.getState() === 'PLAYING_FILE', 'Must be PLAYING_FILE');

    engine.triggerEmergencySlate('Operator manual emergency test');
    assert(engine.getState() === 'EMERGENCY_SLATE', `Expected EMERGENCY_SLATE, got ${engine.getState()}`);
    assert(engine.getStatus().isEmergencySlateActive, 'Slate must be active');
  });

  // OPS-19: Emergency slate deactivation and schedule resumption
  await runTest('OPS-19', 'Emergency slate deactivation and schedule resumption', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock });
    engine.initialize();

    const prog: ProgrammeScheduleEntry = {
      id: 'PROG-RESUME', title: 'Resumed Show', description: 'Desc',
      mediaRef: 'mock://resume.mp4', sourceType: 'file',
      scheduledStartTime: 1700000000000, scheduledEndTime: 1700003600000,
      durationSec: 3600, priority: 1, status: 'READY'
    };

    engine.getScheduleEngine().addProgramme(prog);
    engine.startSchedule();
    engine.triggerEmergencySlate('Manual trigger');
    assert(engine.getState() === 'EMERGENCY_SLATE', 'Must be EMERGENCY_SLATE');

    // Operator resumes schedule
    engine.resumeSchedule();
    assert(!engine.getStatus().isEmergencySlateActive, 'Slate should no longer be active');
    assert(engine.getState() === 'PLAYING_FILE', `Expected PLAYING_FILE, got ${engine.getState()}`);
  });

  // OPS-20: Bounded recovery - retry counter limits (max 3 retries)
  await runTest('OPS-20', 'Bounded recovery - strictly enforced 3-retry limit', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock, maxRetries: 3 });
    engine.initialize();

    const prog: ProgrammeScheduleEntry = {
      id: 'PROG-RETRY', title: 'Retry Test', description: 'Desc',
      mediaRef: 'mock://retry.mp4', sourceType: 'file',
      scheduledStartTime: 1700000000000, scheduledEndTime: 1700003600000,
      durationSec: 3600, priority: 1, status: 'READY'
    };

    engine.getScheduleEngine().addProgramme(prog);
    engine.startSchedule();

    engine.handlePlaybackFailure('Error 1');
    assert(engine.getStatus().retryCount === 1, 'Retry count should be 1');
    assert(engine.getState() === 'RECOVERING', 'State should be RECOVERING');

    engine.handlePlaybackFailure('Error 2');
    assert(engine.getStatus().retryCount === 2, 'Retry count should be 2');
    assert(engine.getState() === 'RECOVERING', 'State should be RECOVERING');

    engine.handlePlaybackFailure('Error 3');
    assert(engine.getStatus().retryCount === 3, 'Retry count should be 3');
    assert(engine.getState() === 'EMERGENCY_SLATE', 'State must become EMERGENCY_SLATE on 3rd failure');
  });

  // OPS-21: Continuity monitor - HEALTHY state assessment
  await runTest('OPS-21', 'Continuity monitor - HEALTHY state assessment under nominal conditions', () => {
    const monitor = new ContinuityMonitor();
    const now = Date.now();
    const metrics = monitor.evaluate({
      activeWorker: true,
      activeFfmpeg: true,
      lastPlaylistUpdateMs: now - 3000, // 3s old
      lastSegmentSequence: 1050,
      droppedSegments: 0,
      queueDepth: 5,
      nextProgrammeStartTimeMs: now + 300000,
      nowMs: now,
      isEmergencySlateActive: false
    });

    assert(metrics.health === 'HEALTHY', `Expected HEALTHY, got ${metrics.health}`);
    assert(metrics.playlistAgeMs === 3000, 'Playlist age calculation mismatch');
  });

  // OPS-22: Continuity monitor - WARNING state on playlist lag (>10s)
  await runTest('OPS-22', 'Continuity monitor - WARNING state on playlist lag (12s)', () => {
    const monitor = new ContinuityMonitor();
    const now = Date.now();
    const metrics = monitor.evaluate({
      activeWorker: true,
      activeFfmpeg: true,
      lastPlaylistUpdateMs: now - 12000, // 12s old (>10s warning threshold)
      lastSegmentSequence: 1050,
      droppedSegments: 0,
      queueDepth: 5,
      nextProgrammeStartTimeMs: now + 300000,
      nowMs: now,
      isEmergencySlateActive: false
    });

    assert(metrics.health === 'WARNING', `Expected WARNING, got ${metrics.health}`);
    assert(metrics.notes.some(n => n.includes('Playlist lag warning')), 'Expected warning note');
  });

  // OPS-23: Continuity monitor - CRITICAL state on stalled segments (>45s) or inactive worker
  await runTest('OPS-23', 'Continuity monitor - CRITICAL state on stalled playlist (>45s) and offline worker', () => {
    const monitor = new ContinuityMonitor();
    const now = Date.now();
    
    // Test 1: Stalled playlist
    const metricsStalled = monitor.evaluate({
      activeWorker: true,
      activeFfmpeg: true,
      lastPlaylistUpdateMs: now - 50000, // 50s old
      lastSegmentSequence: 1050,
      droppedSegments: 0,
      queueDepth: 5,
      nextProgrammeStartTimeMs: null,
      nowMs: now,
      isEmergencySlateActive: false
    });
    assert(metricsStalled.health === 'CRITICAL', `Expected CRITICAL for stalled playlist, got ${metricsStalled.health}`);

    // Test 2: Inactive worker
    const metricsNoWorker = monitor.evaluate({
      activeWorker: false,
      activeFfmpeg: false,
      lastPlaylistUpdateMs: now - 1000,
      lastSegmentSequence: 1050,
      droppedSegments: 0,
      queueDepth: 0,
      nextProgrammeStartTimeMs: null,
      nowMs: now,
      isEmergencySlateActive: false
    });
    assert(metricsNoWorker.health === 'CRITICAL', `Expected CRITICAL for inactive worker, got ${metricsNoWorker.health}`);
  });

  // OPS-24: Event logger - structured log generation, circular buffering & querying
  await runTest('OPS-24', 'Event logger - structured log generation & circular buffer cap', () => {
    const logger = new OpsEventLogger(10); // cap at 10
    for (let i = 0; i < 25; i++) {
      logger.log('TEST_EVENT', `Event number ${i}`, 'INFO');
    }

    assert(logger.count === 10, `Expected count capped at 10, got ${logger.count}`);
    const events = logger.getEvents(5);
    assert(events.length === 5, 'Expected 5 events returned');
    assert(events[4].message === 'Event number 24', 'Expected latest event at end');
  });

  // OPS-25: Event logger - PII and sensitive token scrubbing
  await runTest('OPS-25', 'Event logger - PII, secret, token, and bearer scrubbing', () => {
    const logger = new OpsEventLogger();
    const rawMsg = 'Authenticated user test.admin@apexnetwork.tv with Bearer secret_token_xyz123 and password=SuperSecretPassword!';
    logger.log('AUTH_EVENT', rawMsg, 'INFO', undefined, undefined, {
      apiKey: 'secret_key_9999',
      username: 'john.doe@apexnetwork.tv'
    });

    const latest = logger.getEvents(1)[0];
    assert(!latest.message.includes('secret_token_xyz123'), 'Bearer token was not scrubbed');
    assert(!latest.message.includes('SuperSecretPassword!'), 'Password was not scrubbed');
    assert(!latest.message.includes('test.admin@apexnetwork.tv'), 'Email PII was not scrubbed');
    assert(latest.message.includes('[REDACTED]') || latest.message.includes('[PII-EMAIL-REDACTED]'), 'Expected redacted placeholder');
    
    // Details object check
    assert(latest.details?.apiKey === '[REDACTED]', 'apiKey in details was not redacted');
  });

  // OPS-26: Operator controls - skip programme execution
  await runTest('OPS-26', 'Operator controls - skip programme advances queue', () => {
    const clock = new SimulatedClock(1700000000000);
    const engine = new ChannelOpsEngine({ clock });
    engine.initialize();

    const progA: ProgrammeScheduleEntry = {
      id: 'SKIP-A', title: 'Skipped Show', description: 'To skip', mediaRef: 'mock://skip.mp4',
      sourceType: 'file', scheduledStartTime: 1700000000000, scheduledEndTime: 1700003600000,
      durationSec: 3600, priority: 1, status: 'READY'
    };
    const progB: ProgrammeScheduleEntry = {
      id: 'NEXT-B', title: 'Next Up Show', description: 'Next', mediaRef: 'mock://next.mp4',
      sourceType: 'file', scheduledStartTime: 1700003600000, scheduledEndTime: 1700007200000,
      durationSec: 3600, priority: 1, status: 'READY'
    };

    engine.getScheduleEngine().addProgramme(progA);
    engine.getScheduleEngine().addProgramme(progB);
    engine.startSchedule();

    assert(engine.getStatus().activeProgramme?.id === 'SKIP-A', 'Active programme should be SKIP-A');

    const skipped = engine.skipCurrentProgramme();
    assert(skipped === true, 'skipCurrentProgramme must return true');
    assert(progA.status === 'SKIPPED', 'progA status must be SKIPPED');
  });

  // OPS-27: Integration with Staging Server HTTP endpoints
  await runTest('OPS-27', 'Integration with Staging Server HTTP endpoints (/api/staging/ops/*)', async () => {
    const staging = new StagingServer();
    await staging.start();

    try {
      // 1. Check /api/staging/ops/status
      const statusRes = await new Promise<any>((resolve, reject) => {
        http.get('http://127.0.0.1:8089/api/staging/ops/status', res => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
        }).on('error', reject);
      });

      assert(statusRes.statusCode === 200, `Expected 200 for ops/status, got ${statusRes.statusCode}`);
      assert(statusRes.body.state !== undefined, 'Expected state in status body');

      // 2. Add programme via POST /api/staging/ops/schedule
      const newProg = {
        id: 'HTTP-PROG-1',
        title: 'HTTP Added Programme',
        description: 'Test programme via API',
        mediaRef: 'mock://http.mp4',
        sourceType: 'file',
        scheduledStartTime: Date.now() + 10000,
        scheduledEndTime: Date.now() + 70000,
        durationSec: 60,
        priority: 1,
        status: 'READY'
      };

      const postRes = await new Promise<any>((resolve, reject) => {
        const req = http.request({
          hostname: '127.0.0.1',
          port: 8089,
          path: '/api/staging/ops/schedule',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        }, res => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
        });
        req.on('error', reject);
        req.write(JSON.stringify(newProg));
        req.end();
      });

      assert(postRes.statusCode === 200, `Expected 200 for POST ops/schedule, got ${postRes.statusCode}`);
      assert(postRes.body.success === true, 'Expected success === true');

      // 3. Check /api/staging/ops/events
      const eventsRes = await new Promise<any>((resolve, reject) => {
        http.get('http://127.0.0.1:8089/api/staging/ops/events', res => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
        }).on('error', reject);
      });

      assert(eventsRes.statusCode === 200, `Expected 200 for ops/events, got ${eventsRes.statusCode}`);
      assert(eventsRes.body.events && eventsRes.body.events.length > 0, 'Expected events array in response');
    } finally {
      await staging.stop();
    }
  });

  // OPS-28: Production isolation verification
  await runTest('OPS-28', 'Production isolation - Channel 101 port 3000 and core files untouched', async () => {
    // 1. Verify server.ts has NOT been modified
    const serverTs = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    assert(!serverTs.includes('ChannelOpsEngine'), 'Production server.ts must NOT import ChannelOpsEngine');
    assert(!serverTs.includes('channel-999'), 'Production server.ts must NOT mention channel-999');

    // 2. Verify Channel 101 production port 3000 health endpoint
    const prodHealth = await new Promise<any>((resolve, reject) => {
      http.get('http://127.0.0.1:3000/api/health', res => {
        let data = '';
        res.on('data', chunk => { data += chunk; });
        res.on('end', () => resolve({ statusCode: res.statusCode, data }));
      }).on('error', reject);
    });

    assert(prodHealth.statusCode === 200, `Production port 3000 must return 200 OK, got ${prodHealth.statusCode}`);
  });

  console.log('\n======================================================================');
  console.log(`TEST SUMMARY: ${results.filter(r => r.passed).length}/${results.length} PASSED`);
  console.log('======================================================================');

  const failed = results.filter(r => !r.passed);
  if (failed.length > 0) {
    console.error(`FAILED TESTS (${failed.length}):`);
    for (const f of failed) {
      console.error(`- ${f.id}: ${f.name} => ${f.error}`);
    }
    process.exit(1);
  } else {
    console.log('ALL PHASE 3.3.19 OPERATIONS TESTS PASSED VERIFICATION.');
    process.exit(0);
  }
}

executeOpsTestSuite().catch(err => {
  console.error('Fatal test execution failure:', err);
  process.exit(1);
});
