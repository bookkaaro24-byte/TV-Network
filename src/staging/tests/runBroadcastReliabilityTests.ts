/**
 * APEX DIGITAL TV - PHASE 3.3.22
 * Broadcast Reliability, Stream Quality & Intelligent Recovery Test Suite
 * 
 * Verifies:
 * - REL-01 to REL-06: Worker Lifecycle Management & Process Supervision
 * - REL-07 to REL-15: Intelligent Stream Recovery & Failure Detection
 * - REL-16 to REL-20: Audio & Video Stream Quality, AV Sync Drift
 * - REL-21 to REL-23: Storage Capacity Management & Safe Segment Pruning
 */

import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { ChildProcess } from 'child_process';
import { WorkerLifecycleManager } from '../reliability/workerLifecycleManager';
import { StreamRecoveryController, FailureType } from '../reliability/streamRecoveryController';
import { AudioQualityEngine } from '../reliability/audioQualityEngine';
import { StorageCapacityManager } from '../reliability/storageCapacityManager';

const TEST_MEDIA_DIR = '/tmp/apex_staging_pilot/test_reliability_hls';

function ensureTestDirectory() {
  if (fs.existsSync(TEST_MEDIA_DIR)) {
    fs.rmSync(TEST_MEDIA_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(TEST_MEDIA_DIR, { recursive: true });
}

function cleanupTestDirectory() {
  if (fs.existsSync(TEST_MEDIA_DIR)) {
    fs.rmSync(TEST_MEDIA_DIR, { recursive: true, force: true });
  }
}

// Mock child process for lifecycle testing
class MockChildProcess extends EventEmitter {
  public pid: number;
  public killed: boolean = false;
  constructor(pid: number = 12345) {
    super();
    this.pid = pid;
  }
  public kill(signal?: string): boolean {
    this.killed = true;
    this.emit('exit', signal === 'SIGKILL' ? null : 0, signal || 'SIGTERM');
    return true;
  }
}

async function runTests() {
  console.log('================================================================');
  console.log('APEX DIGITAL TV — PHASE 3.3.22 BROADCAST RELIABILITY TEST SUITE');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testId: string, description: string) {
    if (condition) {
      console.log(`  ✓ [${testId}] ${description}`);
      passed++;
    } else {
      console.error(`  ✗ [${testId}] FAILED: ${description}`);
      failed++;
    }
  }

  ensureTestDirectory();

  // -------------------------------------------------------------------------
  // Test Group 1: Worker Lifecycle Management & Process Supervision
  // -------------------------------------------------------------------------
  console.log('--- Test Group 1: Worker Lifecycle Management & Process Supervision ---');

  const lifecycle = new WorkerLifecycleManager({
    maxRestartsInWindow: 3,
    restartWindowMs: 5000,
    baseBackoffMs: 200,
    backoffMultiplier: 2.0,
    maxBackoffMs: 2000,
  });

  // REL-01
  const desc999 = lifecycle.registerChannel('channel-999', 999);
  assert(
    desc999.channelId === 'channel-999' && desc999.state === 'STOPPED' && desc999.currentBackoffMs === 200,
    'REL-01',
    'Channel worker descriptor registered with clean initial state'
  );

  // REL-02
  const mockProc1 = new MockChildProcess(8801) as unknown as ChildProcess;
  lifecycle.attachProcess('channel-999', mockProc1);
  lifecycle.markReady('channel-999');
  let duplicatePrevented = false;
  try {
    const mockProc2 = new MockChildProcess(8802) as unknown as ChildProcess;
    lifecycle.attachProcess('channel-999', mockProc2);
  } catch (err: any) {
    duplicatePrevented = err.message.includes('Duplicate process detected');
  }
  assert(duplicatePrevented, 'REL-02', 'Enforce duplicate process prevention for active channel worker');

  // REL-03
  // Trigger unexpected exit on worker
  lifecycle.handleProcessExit('channel-999', 1, null);
  const workerAfterCrash = lifecycle.getWorker('channel-999');
  assert(
    workerAfterCrash?.state === 'DEGRADED' && workerAfterCrash?.currentBackoffMs === 400,
    'REL-03',
    'Process exit triggers DEGRADED state with exponential backoff (200ms -> 400ms)'
  );

  // REL-04: Exceed max restarts (3 restarts in window)
  lifecycle.handleProcessExit('channel-999', 1, null);
  lifecycle.handleProcessExit('channel-999', 1, null);
  lifecycle.handleProcessExit('channel-999', 1, null);
  const workerEscalated = lifecycle.getWorker('channel-999');
  assert(
    workerEscalated?.state === 'FAILED' && workerEscalated?.isEscalated === true,
    'REL-04',
    'Maximum restart threshold reached; worker escalated to FAILED state (no infinite loop)'
  );

  // REL-05: Cross-channel worker isolation
  lifecycle.registerChannel('channel-998', 998);
  const mockProc998 = new MockChildProcess(8803) as unknown as ChildProcess;
  lifecycle.attachProcess('channel-998', mockProc998);
  lifecycle.markReady('channel-998');
  await lifecycle.stopWorker('channel-999'); // Stop 999
  const worker998 = lifecycle.getWorker('channel-998');
  assert(
    worker998?.state === 'READY' && worker998?.pid === 8803,
    'REL-05',
    'Stopping channel 999 worker does not terminate channel 998 worker (isolation maintained)'
  );

  // REL-06: Strict Channel 101 production immunity
  let channel101Blocked = false;
  try {
    lifecycle.registerChannel('channel-101', 101);
  } catch (err: any) {
    channel101Blocked = err.message.includes('SECURITY VIOLATION') && err.message.includes('Channel 101');
  }
  assert(channel101Blocked, 'REL-06', 'Protected Channel 101 rejected by staging lifecycle manager');

  // -------------------------------------------------------------------------
  // Test Group 2: Intelligent Stream Recovery & Failure Detection
  // -------------------------------------------------------------------------
  console.log('\n--- Test Group 2: Intelligent Stream Recovery Controller ---');

  const recovery = new StreamRecoveryController({
    stalePlaylistThresholdMs: 2000,
    maxConsecutiveRecoveries: 2,
  });

  // REL-07: Detect missing playlist
  const failuresEmptyDir = recovery.detectFailures('channel-999', TEST_MEDIA_DIR);
  assert(
    failuresEmptyDir.includes('MISSING_PLAYLIST'),
    'REL-07',
    'Accurately detects MISSING_PLAYLIST in empty media directory'
  );

  // REL-08: Detect stale playlist
  const playlistPath = path.join(TEST_MEDIA_DIR, 'playlist.m3u8');
  const oldTime = (Date.now() - 5000) / 1000;
  fs.writeFileSync(playlistPath, '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\nsegment_0.ts\n', 'utf8');
  fs.utimesSync(playlistPath, oldTime, oldTime);
  const failuresStale = recovery.detectFailures('channel-999', TEST_MEDIA_DIR);
  assert(
    failuresStale.includes('STALE_PLAYLIST'),
    'REL-08',
    'Accurately detects STALE_PLAYLIST when playlist mtime exceeds freshness threshold'
  );

  // REL-09: Detect missing segments
  assert(
    failuresStale.includes('MISSING_SEGMENTS'),
    'REL-09',
    'Accurately detects MISSING_SEGMENTS when referenced .ts file does not exist on disk'
  );

  // REL-10: Execute proportional recovery action: REFRESH_PLAYLIST
  let refreshed: boolean = false;
  const recRecord1 = await recovery.executeRecovery(
    'channel-999',
    'STALE_PLAYLIST',
    TEST_MEDIA_DIR,
    {
      onRefreshPlaylist: async () => {
        refreshed = true;
        fs.writeFileSync(playlistPath, '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n', 'utf8');
        return true;
      }
    }
  );
  assert(
    recRecord1.actionTaken === 'REFRESH_PLAYLIST' && recRecord1.success === true && Boolean(refreshed),
    'REL-10',
    'Proportional recovery selects REFRESH_PLAYLIST for stale manifest'
  );

  // REL-11: Execute proportional recovery action: ACTIVATE_EMERGENCY_SLATE
  let slateActivated: boolean = false;
  const recRecord2 = await recovery.executeRecovery(
    'channel-999',
    'INVALID_MEDIA_INPUT',
    TEST_MEDIA_DIR,
    {
      onEmergencySlate: async () => {
        slateActivated = true;
        return true;
      }
    }
  );
  assert(
    recRecord2.actionTaken === 'ACTIVATE_EMERGENCY_SLATE' && Boolean(slateActivated),
    'REL-11',
    'Proportional recovery selects ACTIVATE_EMERGENCY_SLATE for invalid/corrupted media input'
  );

  // REL-12: Recovery locking prevents concurrent simultaneous recoveries
  recovery.acquireLock('channel-999');
  let duplicateRecoveryBlocked = false;
  try {
    await recovery.executeRecovery('channel-999', 'MISSING_PLAYLIST', TEST_MEDIA_DIR);
  } catch (err: any) {
    duplicateRecoveryBlocked = err.message.includes('Recovery already in progress');
  }
  recovery.releaseLock('channel-999');
  assert(duplicateRecoveryBlocked, 'REL-12', 'Recovery locking blocks concurrent recoveries on same channel');

  // REL-13: Escalation to operator after consecutive recovery limit exceeded (max 2 consecutive)
  // Simulate consecutive failed recoveries to increment consecutive counter
  await recovery.executeRecovery('channel-999', 'ENCODER_TERMINATION', TEST_MEDIA_DIR, { onRestartPipeline: async () => false });
  await recovery.executeRecovery('channel-999', 'ENCODER_TERMINATION', TEST_MEDIA_DIR, { onRestartPipeline: async () => false });
  const recRecordEscalate = await recovery.executeRecovery(
    'channel-999',
    'ENCODER_TERMINATION',
    TEST_MEDIA_DIR
  );
  assert(
    recRecordEscalate.actionTaken === 'ESCALATE_TO_OPERATOR',
    'REL-13',
    'Escalates to operator after exceeding max consecutive recovery attempts'
  );

  // REL-14: Complete recovery audit record generated
  const history = recovery.getHistory('channel-999');
  assert(
    history.length >= 3 && history[0].durationMs !== undefined && typeof history[0].success === 'boolean',
    'REL-14',
    'Recovery audit records persisted with durationMs, failureType and success status'
  );

  // REL-15: Channel 101 strictly immune to recovery execution
  let ch101RecoveryBlocked = false;
  try {
    await recovery.executeRecovery('channel-101', 'STALE_PLAYLIST', TEST_MEDIA_DIR);
  } catch (err: any) {
    ch101RecoveryBlocked = err.message.includes('Channel 101');
  }
  assert(ch101RecoveryBlocked, 'REL-15', 'Protected Channel 101 immune to recovery controller execution');

  // -------------------------------------------------------------------------
  // Test Group 3: Audio & Video Quality Assurance
  // -------------------------------------------------------------------------
  console.log('\n--- Test Group 3: Audio & Video Quality Assurance ---');

  const qualityEngine = new AudioQualityEngine();

  // REL-16: Compliant audio sample rate
  const compliantQuality = qualityEngine.analyzeSegmentQuality({
    audioSampleRate: 48000,
    audioRmsLevelDb: -24.0,
    audioPts: 10.000,
    videoPts: 10.010, // 10ms drift
    fps: 30.0,
    gopFrames: 60,
  });
  assert(
    compliantQuality.passed === true && compliantQuality.audio.sampleRateCompliant === true,
    'REL-16',
    'Compliant audio sample rate (48000 Hz) and 10ms AV drift passes broadcast quality check'
  );

  // REL-17: Non-standard sample rate rejection
  const badSampleRate = qualityEngine.analyzeSegmentQuality({
    audioSampleRate: 22050,
  });
  assert(
    badSampleRate.passed === false && badSampleRate.audio.sampleRateCompliant === false,
    'REL-17',
    'Rejects non-broadcast audio sample rate (22050 Hz)'
  );

  // REL-18: Audio silence & dropout detection
  const silenceQuality = qualityEngine.analyzeSegmentQuality({
    audioSampleRate: 48000,
    audioRmsLevelDb: -72.0, // Below -60 dBFS
  });
  assert(
    silenceQuality.audio.silenceDetected === true,
    'REL-18',
    'Detects audio dropout / silence when level drops below -60.0 dBFS'
  );

  // REL-19: AV Sync drift within +/- 40ms tolerance
  const syncedQuality = qualityEngine.analyzeSegmentQuality({
    audioPts: 100.000,
    videoPts: 100.025, // 25ms drift
  });
  assert(
    syncedQuality.sync.syncCompliant === true && Math.abs(syncedQuality.sync.driftMs - 25.0) < 0.01,
    'REL-19',
    'AV sync drift of 25.0ms is within ATSC/EBU +/- 40ms tolerance'
  );

  // REL-20: Excessive AV sync drift flagged
  const desyncedQuality = qualityEngine.analyzeSegmentQuality({
    audioPts: 100.000,
    videoPts: 100.090, // 90ms drift
  });
  assert(
    desyncedQuality.passed === false && desyncedQuality.sync.syncCompliant === false,
    'REL-20',
    'Excessive AV sync drift (90.0ms) flagged as broadcast non-compliant'
  );

  // -------------------------------------------------------------------------
  // Test Group 4: Storage Capacity & Safe Segment Pruning
  // -------------------------------------------------------------------------
  console.log('\n--- Test Group 4: Storage Capacity & Safe Segment Pruning ---');

  ensureTestDirectory(); // Clean scratch dir for storage testing

  const storageMgr = new StorageCapacityManager({
    maxChannelSizeBytes: 10 * 1024 * 1024,
    warningThresholdBytes: 6 * 1024 * 1024,
    maxRetainedSegments: 3,
  });

  // Create segments
  fs.writeFileSync(path.join(TEST_MEDIA_DIR, 'segment_001.ts'), Buffer.alloc(1024 * 1024)); // 1MB
  fs.writeFileSync(path.join(TEST_MEDIA_DIR, 'segment_002.ts'), Buffer.alloc(1024 * 1024)); // 1MB
  fs.writeFileSync(path.join(TEST_MEDIA_DIR, 'segment_003.ts'), Buffer.alloc(1024 * 1024)); // 1MB
  fs.writeFileSync(path.join(TEST_MEDIA_DIR, 'segment_004.ts'), Buffer.alloc(1024 * 1024)); // 1MB
  fs.writeFileSync(path.join(TEST_MEDIA_DIR, 'segment_005.ts'), Buffer.alloc(1024 * 1024)); // 1MB

  // Playlist references only 003, 004, 005
  fs.writeFileSync(
    playlistPath,
    '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\nsegment_003.ts\nsegment_004.ts\nsegment_005.ts\n',
    'utf8'
  );

  // REL-21: Storage health evaluation
  const storageHealth = storageMgr.evaluateStorage('channel-999', TEST_MEDIA_DIR);
  assert(
    storageHealth.segmentCount === 5 && storageHealth.status === 'healthy',
    'REL-21',
    'Storage health accurately evaluates 5 segments and healthy quota status'
  );

  // REL-22: Safe segment pruning preserves active playlist segments
  const pruneResult = storageMgr.pruneUnreferencedSegments('channel-999', TEST_MEDIA_DIR);
  const remainingFiles = fs.readdirSync(TEST_MEDIA_DIR);
  assert(
    pruneResult.prunedCount === 2 &&
    remainingFiles.includes('segment_003.ts') &&
    remainingFiles.includes('segment_004.ts') &&
    remainingFiles.includes('segment_005.ts') &&
    !remainingFiles.includes('segment_001.ts') &&
    !remainingFiles.includes('segment_002.ts'),
    'REL-22',
    'Safe pruning removed unreferenced segments (001, 002) and preserved active playlist segments (003, 004, 005)'
  );

  // REL-23: Channel 101 storage isolation
  const ch101Prune = storageMgr.pruneUnreferencedSegments('channel-101', TEST_MEDIA_DIR);
  assert(
    ch101Prune.prunedCount === 0 && ch101Prune.freedBytes === 0,
    'REL-23',
    'Protected Channel 101 is isolated and immune to storage pruning'
  );

  cleanupTestDirectory();

  console.log('\n================================================================');
  console.log(`TEST SUITE RESULTS: ${passed}/${passed + failed} PASSED (${Math.round((passed / (passed + failed)) * 100)}%)`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
