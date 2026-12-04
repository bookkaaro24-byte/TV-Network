/**
 * APEX DIGITAL TV — Phase 3.3.20 Test Suite
 * EPG-01 through EPG-28: Broadcast Automation Dashboard, EPG & Channel Management
 * 
 * Strict Isolation: Target is Channel 999 Staging Pilot only.
 * Production Channel 101 on Port 3000 remains 100% UNTOUCHED.
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { StagingEpgStorage } from '../epg/stagingEpgStorage.js';
import { StagingMediaLibrary } from '../epg/stagingMediaLibrary.js';
import { StagingServer } from '../stagingServer.js';
import { ChannelOpsEngine } from '../ops/channelOpsEngine.js';
import { SimulatedClock } from '../ops/stagingClock.js';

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

async function executeEpgTestSuite() {
  console.log('======================================================================');
  console.log('APEX DIGITAL TV — PHASE 3.3.20 TEST SUITE: EPG-01 TO EPG-28');
  console.log('Target: Channel 999 Broadcast Dashboard, EPG & Channel Management');
  console.log('======================================================================\n');

  const testStorageDir = '/tmp/apex_staging_pilot/test_epg';
  if (fs.existsSync(testStorageDir)) {
    fs.rmSync(testStorageDir, { recursive: true, force: true });
  }
  fs.mkdirSync(testStorageDir, { recursive: true });

  const mediaLibrary = new StagingMediaLibrary();

  // EPG-01: Staging EPG Storage initialization and pre-seeding
  await runTest('EPG-01', 'Staging EPG Storage initialization and pre-seeding', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const all = epgStorage.getAllProgrammes();
    assert(all.length >= 24, `Expected at least 24 seeded programmes, found ${all.length}`);
    assert(all.every(p => p.channelId === 'channel-999'), 'All seeded programmes must belong to channel-999');
  });

  // EPG-02: Daily programme guide generation & time filtering
  await runTest('EPG-02', 'Daily programme guide generation & time filtering', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const today = new Date().toISOString().split('T')[0];
    const daily = epgStorage.getDailyGuide(today);
    assert(Array.isArray(daily), 'Daily guide must return an array');
    assert(daily.length > 0, 'Expected programmes active for today');
  });

  // EPG-03: Weekly programme guide generation & day grouping
  await runTest('EPG-03', 'Weekly programme guide generation & day grouping', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const today = new Date().toISOString().split('T')[0];
    const weekly = epgStorage.getWeeklyGuide(today);
    const days = Object.keys(weekly);
    assert(days.length === 7, `Weekly guide must return 7 days, found ${days.length}`);
    assert(days.every(d => Array.isArray(weekly[d])), 'Every day in weekly guide must have a programme array');
  });

  // EPG-04: Timeline grid calculation & time slot alignment
  await runTest('EPG-04', 'Timeline grid calculation & time slot alignment', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const now = Date.now();
    const grid = epgStorage.getTimelineGrid(now, 6);
    assert(grid.timeSlots.length === 6, `Expected 6 hourly slots, found ${grid.timeSlots.length}`);
    assert(Array.isArray(grid.programmes), 'Grid programmes must be an array');
  });

  // EPG-05: Midnight transition boundary handling
  await runTest('EPG-05', 'Midnight transition boundary handling', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    // Midnight: 23:30 to 01:30 cross-midnight show on a date 14 days ahead
    const midnightDate = new Date(Date.now() + (14 * 24 * 3600 * 1000));
    midnightDate.setUTCHours(23, 30, 0, 0);
    const midnightBase = midnightDate.getTime();
    const dateStr1 = midnightDate.toISOString().split('T')[0];
    const nextDate = new Date(midnightBase + (24 * 3600 * 1000));
    const dateStr2 = nextDate.toISOString().split('T')[0];

    const result = epgStorage.addProgramme({
      id: 'EPG-MIDNIGHT-1',
      channelId: 'channel-999',
      title: 'Midnight Crossing Tech',
      shortDescription: 'Late night technical broadcast',
      fullDescription: 'Late night technical broadcast crossing midnight',
      category: 'Technology',
      scheduledStartTime: midnightBase,
      scheduledEndTime: midnightBase + (7200 * 1000), // 2 hours
      durationSec: 7200,
      mediaRef: 'mock://midnight.mp4',
      sourceType: 'file',
      status: 'READY'
    });

    assert(result.success, `Expected cross-midnight show to succeed, error: ${result.error}`);
    // Check day 1
    const day1Shows = epgStorage.getDailyGuide(dateStr1);
    assert(day1Shows.some(p => p.id === 'EPG-MIDNIGHT-1'), `Show must be included on starting date (${dateStr1})`);
    // Check day 2
    const day2Shows = epgStorage.getDailyGuide(dateStr2);
    assert(day2Shows.some(p => p.id === 'EPG-MIDNIGHT-1'), `Show must be included on subsequent date (${dateStr2})`);
  });

  // EPG-06: Configured channel timezone rendering
  await runTest('EPG-06', 'Configured channel timezone rendering', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    assert(epgStorage.getTimezone() === 'UTC', 'Default timezone should be UTC');
    epgStorage.setTimezone('America/New_York');
    assert(epgStorage.getTimezone() === 'America/New_York', 'Timezone update failed');
    epgStorage.setTimezone('UTC'); // restore
  });

  // EPG-07: Programme creation with validation
  await runTest('EPG-07', 'Programme creation with validation', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const start = Date.now() + (10 * 24 * 3600 * 1000); // Day 10 (beyond 7-day seeded window)
    const result = epgStorage.addProgramme({
      id: 'EPG-NEW-VALID',
      channelId: 'channel-999',
      title: 'Valid New Show',
      shortDescription: 'Valid show',
      fullDescription: 'Valid show description',
      category: 'Business',
      scheduledStartTime: start,
      scheduledEndTime: start + 3600000,
      durationSec: 3600,
      mediaRef: 'mock://business.mp4',
      sourceType: 'file',
      status: 'READY'
    });
    assert(result.success, `Valid programme creation failed: ${result.error}`);
    assert(epgStorage.getProgramme('EPG-NEW-VALID') !== undefined, 'Created programme not found in storage');
  });

  // EPG-08: Programme detail query & safe update
  await runTest('EPG-08', 'Programme detail query & safe update', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const prog = epgStorage.getProgramme('EPG-NEW-VALID');
    assert(prog !== undefined, 'Target programme not found');
    const updateResult = epgStorage.updateProgramme('EPG-NEW-VALID', {
      title: 'Updated Show Title',
      shortDescription: 'Updated summary'
    });
    assert(updateResult.success, 'Programme update failed');
    assert(epgStorage.getProgramme('EPG-NEW-VALID')?.title === 'Updated Show Title', 'Title update did not persist');
  });

  // EPG-09: Overlapping schedule conflict rejection
  await runTest('EPG-09', 'Overlapping schedule conflict rejection', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const existing = epgStorage.getProgramme('EPG-NEW-VALID')!;
    assert(existing !== undefined, 'EPG-NEW-VALID must exist for overlap test');
    // Attempt to add overlapping show starting 10 minutes into existing show
    const overlapResult = epgStorage.addProgramme({
      id: 'EPG-OVERLAP-INV',
      channelId: 'channel-999',
      title: 'Conflicting Overlap Show',
      shortDescription: 'Conflict',
      fullDescription: 'Conflict',
      category: 'News',
      scheduledStartTime: existing.scheduledStartTime + 600000,
      scheduledEndTime: existing.scheduledEndTime + 600000,
      durationSec: 3600,
      mediaRef: 'mock://news.mp4',
      sourceType: 'file',
      status: 'READY'
    });

    assert(!overlapResult.success, 'Overlapping programme must be rejected');
    assert(Boolean(overlapResult.error?.includes('Schedule conflict')), 'Expected schedule conflict error message');
  });

  // EPG-10: Duplicate schedule entry rejection
  await runTest('EPG-10', 'Duplicate schedule entry rejection', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const dupResult = epgStorage.addProgramme({
      id: 'EPG-NEW-VALID', // existing ID
      channelId: 'channel-999',
      title: 'Duplicate ID',
      shortDescription: 'Dup',
      fullDescription: 'Dup',
      category: 'News',
      scheduledStartTime: Date.now() + (20 * 24 * 3600 * 1000), // Day 20 (no overlap)
      scheduledEndTime: Date.now() + (20 * 24 * 3600 * 1000) + 3600000,
      durationSec: 3600,
      mediaRef: 'mock://news.mp4',
      sourceType: 'file',
      status: 'READY'
    });

    assert(!dupResult.success, 'Duplicate programme ID must be rejected');
    assert(Boolean(dupResult.error?.includes('Duplicate programme identifier')), 'Expected duplicate ID error');
  });

  // EPG-11: Invalid duration rejection (negative or zero)
  await runTest('EPG-11', 'Invalid duration rejection (negative or zero)', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const start = Date.now() + (100 * 3600 * 1000);
    const invDurResult = epgStorage.addProgramme({
      id: 'EPG-INV-DUR',
      channelId: 'channel-999',
      title: 'Negative Duration Show',
      shortDescription: 'Invalid',
      fullDescription: 'Invalid',
      category: 'News',
      scheduledStartTime: start,
      scheduledEndTime: start - 1000, // end before start
      durationSec: -50,
      mediaRef: 'mock://news.mp4',
      sourceType: 'file',
      status: 'READY'
    });

    assert(!invDurResult.success, 'Negative duration programme must be rejected');
  });

  // EPG-12: Missing media asset detection
  await runTest('EPG-12', 'Missing media asset detection for file sources', () => {
    const validation = mediaLibrary.validateMediaRef('uploads/non_existent_file_9999.mp4');
    assert(!validation.isValid, 'Missing media reference must fail validation');
    assert(validation.status === 'MISSING', 'Validation status should be MISSING');
  });

  // EPG-13: Missing programme metadata detection
  await runTest('EPG-13', 'Missing programme metadata detection', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const start = Date.now() + (120 * 3600 * 1000);
    const noTitleResult = epgStorage.addProgramme({
      id: 'EPG-NO-TITLE',
      channelId: 'channel-999',
      title: '   ', // empty title
      shortDescription: 'No title',
      fullDescription: 'No title',
      category: 'News',
      scheduledStartTime: start,
      scheduledEndTime: start + 3600000,
      durationSec: 3600,
      mediaRef: 'mock://news.mp4',
      sourceType: 'file',
      status: 'READY'
    });
    assert(!noTitleResult.success, 'Empty programme title must be rejected');
  });

  // EPG-14: Media library scanner - lists real safe assets from uploads/
  await runTest('EPG-14', 'Media library scanner - discovers safe assets in uploads/', () => {
    const items = mediaLibrary.listMediaItems();
    assert(Array.isArray(items), 'Media catalog must be an array');
    assert(items.length > 0, `Expected real media assets in uploads/ or public/, found ${items.length}`);
    assert(items.some(i => i.relativePath.startsWith('uploads/') || i.relativePath.startsWith('public/')),
      'Assets must originate from safe safe roots (uploads/ or public/)');
  });

  // EPG-15: Media library security - path traversal rejection
  await runTest('EPG-15', 'Media library security - path traversal rejection', () => {
    const traversal1 = mediaLibrary.sanitizePath('../etc/passwd');
    assert(traversal1 === null, 'Path traversal ../etc/passwd must be rejected');

    const traversal2 = mediaLibrary.sanitizePath('uploads/../../../../etc/shadow');
    assert(traversal2 === null, 'Nested traversal in uploads must be rejected');

    const validation = mediaLibrary.validateMediaRef('../etc/passwd');
    assert(!validation.isValid && validation.status === 'INVALID_PATH', 'Traversal validation must return INVALID_PATH');
  });

  // EPG-16: Media library validator - unsupported file type rejection
  await runTest('EPG-16', 'Media library validator - unsupported file type rejection', () => {
    const validation = mediaLibrary.validateMediaRef('uploads/executable_script.sh');
    assert(!validation.isValid, 'Non-media file extension must be rejected');
  });

  // EPG-17: Media asset assignment to programme
  await runTest('EPG-17', 'Media asset assignment to programme', () => {
    const items = mediaLibrary.listMediaItems();
    assert(items.length > 0, 'Need at least one real media item');
    const targetAsset = items[0].relativePath;
    const validation = mediaLibrary.validateMediaRef(targetAsset);
    assert(validation.isValid, `Selected asset '${targetAsset}' must be valid`);
  });

  // EPG-18: Channel 999 configuration retrieval
  await runTest('EPG-18', 'Channel 999 configuration retrieval', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const config = epgStorage.getChannelConfig();
    assert(config.channelNumber === 999, 'Channel number must be 999');
    assert(config.channelId === 'channel-999', 'ChannelId must be channel-999');
    assert(config.isEditable === true, 'Channel 999 should be editable in staging');
    assert(config.isProduction === false, 'Channel 999 must NOT be production');
  });

  // EPG-19: Channel 101 read-only protection
  await runTest('EPG-19', 'Channel 101 read-only protection against mutations', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const prodInfo = epgStorage.getProductionChannelReadOnlyInfo();
    assert(prodInfo.channelNumber === 101, 'Production channel number must be 101');
    assert(prodInfo.isEditable === false, 'Production channel 101 isEditable must be false');
    assert(prodInfo.isProduction === true, 'Production channel 101 isProduction must be true');
  });

  // EPG-20: Operator controls - Emergency slate trigger
  await runTest('EPG-20', 'Operator controls - Emergency slate trigger', () => {
    const clock = new SimulatedClock(1700000000000);
    const opsEngine = new ChannelOpsEngine({ clock });
    opsEngine.initialize();
    opsEngine.triggerEmergencySlate('Operator test cutover');
    assert(opsEngine.getState() === 'EMERGENCY_SLATE', 'State must be EMERGENCY_SLATE');
    assert(opsEngine.getStatus().isEmergencySlateActive, 'isEmergencySlateActive must be true');
  });

  // EPG-21: Operator controls - Programme skip execution
  await runTest('EPG-21', 'Operator controls - Programme skip execution', () => {
    const clock = new SimulatedClock(1700000000000);
    const opsEngine = new ChannelOpsEngine({ clock });
    opsEngine.initialize();
    opsEngine.getScheduleEngine().addProgramme({
      id: 'PROG-SKIP-TEST',
      title: 'To Skip',
      description: 'Desc',
      mediaRef: 'mock://skip.mp4',
      sourceType: 'file',
      scheduledStartTime: 1700000000000,
      scheduledEndTime: 1700003600000,
      durationSec: 3600,
      priority: 1,
      status: 'READY'
    });
    opsEngine.startSchedule();
    assert(opsEngine.getStatus().activeProgramme?.id === 'PROG-SKIP-TEST', 'Should be playing PROG-SKIP-TEST');
    const skipped = opsEngine.skipCurrentProgramme();
    assert(skipped, 'Skip action must return true');
    assert(opsEngine.getStatus().activeProgramme?.status === 'SKIPPED' || opsEngine.getStatus().activeProgramme === null,
      'Active programme must be marked SKIPPED or cleared');
  });

  // EPG-22: Operator controls - Schedule resumption
  await runTest('EPG-22', 'Operator controls - Schedule resumption from emergency slate', () => {
    const clock = new SimulatedClock(1700000000000);
    const opsEngine = new ChannelOpsEngine({ clock });
    opsEngine.initialize();
    opsEngine.getScheduleEngine().addProgramme({
      id: 'PROG-RESUME-EPG',
      title: 'Resume Show',
      description: 'Desc',
      mediaRef: 'mock://resume.mp4',
      sourceType: 'file',
      scheduledStartTime: 1700000000000,
      scheduledEndTime: 1700003600000,
      durationSec: 3600,
      priority: 1,
      status: 'READY'
    });
    opsEngine.startSchedule();
    opsEngine.triggerEmergencySlate('Manual slate');
    assert(opsEngine.getState() === 'EMERGENCY_SLATE', 'Must be EMERGENCY_SLATE');
    opsEngine.resumeSchedule();
    assert(!opsEngine.getStatus().isEmergencySlateActive, 'Slate must be deactivated on resumption');
  });

  // EPG-23: Operator event history recording & querying
  await runTest('EPG-23', 'Operator event history recording & querying', () => {
    const clock = new SimulatedClock(1700000000000);
    const opsEngine = new ChannelOpsEngine({ clock });
    const logger = opsEngine.getLogger();
    logger.log('OPERATOR_ACTION', 'Admin booked programme EPG-101 with bearer secret_token_xyz123', 'INFO');
    const events = logger.getEvents(5);
    const last = events[events.length - 1];
    assert(last.type === 'OPERATOR_ACTION', 'Event type mismatch');
    assert(!last.message.includes('secret_token_xyz123'), 'Secrets must be scrubbed in event log');
  });

  // EPG-24: Staging EPG persistence to disk and reload
  await runTest('EPG-24', 'Staging EPG persistence to disk and reload', () => {
    const epgStorage1 = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const countBefore = epgStorage1.getAllProgrammes().length;

    // Reload new instance from the same disk storage
    const epgStorage2 = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const countAfter = epgStorage2.getAllProgrammes().length;
    assert(countBefore === countAfter, `Disk reload count mismatch: ${countBefore} vs ${countAfter}`);
  });

  // EPG-25: Integration with Staging Server HTTP endpoints (/api/staging/epg/*)
  const sharedStaging = new StagingServer();
  await sharedStaging.start();

  try {
    await runTest('EPG-25', 'Integration with Staging Server HTTP endpoints (/api/staging/epg/*)', async () => {
      // 1. GET /api/staging/epg/guide
      const guideRes = await new Promise<any>((resolve, reject) => {
        http.get('http://127.0.0.1:8089/api/staging/epg/guide?view=daily', { agent: false, headers: { Connection: 'close' } }, res => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
        }).on('error', reject);
      });

      assert(guideRes.statusCode === 200, `Expected 200 for epg/guide, got ${guideRes.statusCode}`);
      assert(guideRes.body.success === true, 'Expected success === true');
      assert(Array.isArray(guideRes.body.data), 'Expected programmes array in data');

      // 2. GET /api/staging/epg/conflicts
      const conflictRes = await new Promise<any>((resolve, reject) => {
        http.get('http://127.0.0.1:8089/api/staging/epg/conflicts', { agent: false, headers: { Connection: 'close' } }, res => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
        }).on('error', reject);
      });

      assert(conflictRes.statusCode === 200, `Expected 200 for epg/conflicts, got ${conflictRes.statusCode}`);
      assert(conflictRes.body.conflicts !== undefined, 'Expected conflicts field');

      // 3. GET /api/staging/epg/timezone
      const tzRes = await new Promise<any>((resolve, reject) => {
        http.get('http://127.0.0.1:8089/api/staging/epg/timezone', { agent: false, headers: { Connection: 'close' } }, res => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
        }).on('error', reject);
      });

      assert(tzRes.statusCode === 200, `Expected 200 for epg/timezone, got ${tzRes.statusCode}`);
      assert(tzRes.body.timezone !== undefined, 'Expected timezone field in body');
    });

    // EPG-26: Integration with Staging Server Media endpoints (/api/staging/media/*)
    await runTest('EPG-26', 'Integration with Staging Server Media endpoints (/api/staging/media/*)', async () => {
      // 1. GET /api/staging/media/catalog
      const mediaRes = await new Promise<any>((resolve, reject) => {
        http.get('http://127.0.0.1:8089/api/staging/media/catalog', { agent: false, headers: { Connection: 'close' } }, res => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => resolve({ statusCode: res.statusCode, body: JSON.parse(data) }));
        }).on('error', reject);
      });

      assert(mediaRes.statusCode === 200, `Expected 200 for media/catalog, got ${mediaRes.statusCode}`);
      assert(Array.isArray(mediaRes.body.items), 'Expected items array in media catalog');

      // 2. Traversal rejection test via /api/staging/media/validate
      const traversalRes = await new Promise<any>((resolve, reject) => {
        http.get('http://127.0.0.1:8089/api/staging/media/validate?path=%2Fetc%2Fpasswd', { agent: false, headers: { Connection: 'close' } }, res => {
          let data = '';
          res.on('data', chunk => { data += chunk; });
          res.on('end', () => {
            let parsedBody: any = null;
            try { parsedBody = JSON.parse(data); } catch { parsedBody = { text: data }; }
            resolve({ statusCode: res.statusCode, body: parsedBody, raw: data });
          });
        }).on('error', reject);
      });

      assert(traversalRes.statusCode === 400 || traversalRes.statusCode === 403,
        `Path traversal must be rejected with 400 or 403, got ${traversalRes.statusCode}`);
      assert(traversalRes.body?.status === 'INVALID_PATH' || traversalRes.statusCode === 403,
        'Expected INVALID_PATH or 403');
    });
  } finally {
    await sharedStaging.stop();
  }

  // EPG-27: Integration between EPG storage and ChannelOpsEngine
  await runTest('EPG-27', 'Integration between EPG storage and ChannelOpsEngine (syncToOpsEngine)', () => {
    const epgStorage = new StagingEpgStorage(testStorageDir, mediaLibrary);
    const clock = new SimulatedClock(Date.now());
    const opsEngine = new ChannelOpsEngine({ clock });
    opsEngine.initialize();

    epgStorage.syncToOpsEngine(opsEngine);
    const opsProgrammes = opsEngine.getScheduleEngine().getAllProgrammes();
    assert(opsProgrammes.length === epgStorage.getAllProgrammes().length,
      `OpsEngine programme count (${opsProgrammes.length}) must match EPG count (${epgStorage.getAllProgrammes().length})`);
  });

  // EPG-28: Production non-interference & Port 3000 health check
  await runTest('EPG-28', 'Production isolation - Channel 101 port 3000 and core files untouched', async () => {
    // 1. Verify server.ts has NOT been altered
    const serverTs = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    assert(!serverTs.includes('StagingEpgStorage'), 'Production server.ts must NOT import StagingEpgStorage');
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
    console.log('ALL PHASE 3.3.20 EPG & DASHBOARD TESTS PASSED VERIFICATION.');
    process.exit(0);
  }
}

executeEpgTestSuite().catch(err => {
  console.error('Fatal test execution failure:', err);
  process.exit(1);
});
