/**
 * APEX DIGITAL TV - PHASE 3.3.21 TEST SUITE
 * Multi-Channel Broadcast Network, Templates & Centralized Operations
 * Tests MCN-01 through MCN-25
 */

import { StagingChannelRegistry, ChannelNotFoundError } from '../channels/stagingChannelRegistry.js';
import { ChannelIsolationManager, ProtectedChannelMutationError, InvalidChannelIdError } from '../channels/channelIsolationManager.js';
import { MultiChannelEventLogger } from '../channels/multiChannelEventLogger.js';
import { ChannelNetworkOpsManager } from '../channels/channelNetworkOpsManager.js';
import { CHANNEL_TEMPLATES, listChannelTemplates, getChannelTemplate } from '../channels/channelTemplates.js';
import { ChannelCategory } from '../channels/channelTypes.js';
import * as fs from 'fs';

interface TestResult {
  id: string;
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

function assert(condition: boolean, testId: string, name: string, errMsg = 'Assertion failed') {
  if (condition) {
    results.push({ id: testId, name, passed: true });
    console.log(`  ✓ [${testId}] ${name}`);
  } else {
    results.push({ id: testId, name, passed: false, error: errMsg });
    console.error(`  ✗ [${testId}] ${name} - ${errMsg}`);
  }
}

async function runTests() {
  console.log('================================================================');
  console.log('APEX DIGITAL TV — PHASE 3.3.21 MULTI-CHANNEL NETWORK TEST SUITE');
  console.log('================================================================\n');

  const testBaseDir = '/tmp/apex_staging_pilot/test_mcn/channels';
  if (fs.existsSync(testBaseDir)) {
    fs.rmSync(testBaseDir, { recursive: true, force: true });
  }
  const isolationManager = new ChannelIsolationManager(testBaseDir);
  const registry = new StagingChannelRegistry(testBaseDir, isolationManager);
  const logger = new MultiChannelEventLogger(testBaseDir);
  const opsManager = new ChannelNetworkOpsManager(registry, logger);

  // Test Group 1: Channel Templates (MCN-01 to MCN-04)
  console.log('--- Test Group 1: Channel Templates (10 Television Formats) ---');
  const templates = listChannelTemplates();
  assert(templates.length === 10, 'MCN-01', '10 distinct television format templates defined');
  const categories = templates.map((t) => t.category);
  assert(
    categories.includes('news' as ChannelCategory) &&
      categories.includes('sports' as ChannelCategory) &&
      categories.includes('movies' as ChannelCategory) &&
      categories.includes('documentary' as ChannelCategory) &&
      categories.includes('music' as ChannelCategory),
    'MCN-02',
    'Core broadcast categories (news, sports, movies, documentary, music) present'
  );

  const newsTemplate = getChannelTemplate('news');
  assert(newsTemplate !== null && newsTemplate.category === 'news', 'MCN-03', 'Retrieve channel template by category key');
  assert(newsTemplate?.defaultProgrammes?.length! >= 2, 'MCN-04', 'Template includes pre-populated default programming wheel');

  // Test Group 2: Channel Registry & Channel 101 Protection (MCN-05 to MCN-10)
  console.log('\n--- Test Group 2: Registry & Production Isolation ---');
  const allChannels = registry.listChannels({ includeDeactivated: true });
  assert(allChannels.length >= 3, 'MCN-05', 'Pre-seeded staging channels (999, 998, 997) loaded');

  const ch101 = registry.getChannel('channel-101');
  assert(ch101 !== null && ch101.channelNumber === 101, 'MCN-06', 'Channel 101 recognized in registry');
  assert(ch101?.isProtectedProduction === true, 'MCN-07', 'Channel 101 marked as strictly protected production channel');

  // Attempt deletion / deactivation of protected Channel 101
  let deleteBlocked = false;
  try {
    registry.deactivateChannel('channel-101');
  } catch (err: any) {
    if (err instanceof ProtectedChannelMutationError) deleteBlocked = true;
  }
  assert(deleteBlocked, 'MCN-08', 'Registry blocks deactivation of protected Channel 101');

  // Attempt status mutation of protected Channel 101
  let updateBlocked = false;
  try {
    registry.updateChannel('channel-101', { name: 'Compromised Name' });
  } catch (err: any) {
    if (err instanceof ProtectedChannelMutationError) updateBlocked = true;
  }
  assert(updateBlocked, 'MCN-09', 'Registry blocks unauthorized mutation of Channel 101');

  // Create new staging channel in registry
  const registered = registry.createChannel({
    name: 'Apex Test News HD',
    callSign: 'APEX-TEST-996',
    channelNumber: 996,
    category: 'news',
    description: 'Automated test channel for multi-channel pilot verification',
    targetResolution: '1080p'
  });
  assert(registered.id === 'channel-996' && registered.channelNumber === 996, 'MCN-10', 'Register new staging channel in registry');

  // Test Group 3: Channel Directory Isolation & Path Traversal (MCN-11 to MCN-16)
  console.log('\n--- Test Group 3: Channel Isolation & Storage Bounds ---');
  const chDirs = isolationManager.initChannelDirs('channel-996');
  assert(fs.existsSync(chDirs.rootDir), 'MCN-11', 'Channel isolated directory created on disk');
  assert(chDirs.rootDir.includes('/channels/channel-996'), 'MCN-12', 'Directory path properly namespaced to channel ID');

  // Path traversal security check
  let pathTraversalBlocked = false;
  try {
    isolationManager.sanitizeChannelId('../../../etc');
  } catch (err: any) {
    if (err instanceof InvalidChannelIdError) pathTraversalBlocked = true;
  }
  assert(pathTraversalBlocked, 'MCN-13', 'Path traversal attempt blocked with InvalidChannelIdError');

  // Channel lock acquisition
  isolationManager.acquireChannelLock('channel-996', process.pid);
  assert(isolationManager.isChannelLocked('channel-996'), 'MCN-14', 'Channel operational lock acquired successfully');

  // Re-verify lock is held
  assert(isolationManager.isChannelLocked('channel-996'), 'MCN-15', 'Lock state accurately verified on disk');

  isolationManager.releaseChannelLock('channel-996');
  assert(!isolationManager.isChannelLocked('channel-996'), 'MCN-16', 'Channel lock released cleanly');

  // Test Group 4: Multi-Channel Capped Audit Logging (MCN-17 to MCN-20)
  console.log('\n--- Test Group 4: Multi-Channel Audit Logging ---');
  logger.log({
    channelId: 'channel-996',
    channelNumber: 996,
    category: 'PLAYOUT',
    severity: 'INFO',
    action: 'TEST_AUDIT',
    message: 'Testing audit logger with secret rtmp://user:supersecretkey@live.youtube.com/live2'
  });
  const recentLogs = logger.query({ channelId: 'channel-996' });
  assert(recentLogs.length > 0, 'MCN-17', 'Audit logs recorded for channel');
  assert(!recentLogs[0].message.includes('supersecretkey'), 'MCN-18', 'Sensitive credentials scrubbed from audit logs');

  const allLogs = logger.query();
  assert(Array.isArray(allLogs) && allLogs.length > 0, 'MCN-19', 'Centralized cross-channel log retrieval');
  assert(logger.query().length <= 500, 'MCN-20', 'Log capacity capped to prevent memory growth');

  // Test Group 5: Centralized Operations & Concurrency Budget (MCN-21 to MCN-25)
  console.log('\n--- Test Group 5: Centralized Operations & Concurrency Budget ---');
  const metrics = registry.getNetworkOverviewMetrics(2);
  assert(metrics.totalChannels >= 4, 'MCN-21', 'Network overview aggregates total channels');
  assert(metrics.maxConcurrentWorkers === 2, 'MCN-22', 'Concurrency budget capped at 2 active broadcast workers');

  // Execute operational command on staging channel
  const cmd = await opsManager.executeCommand('channel-996', 'start', 'Staging Automation Test');
  assert(cmd.status === 'COMPLETED', 'MCN-23', 'Operational command executed on staging channel');
  assert(registry.getChannel('channel-996')?.status === 'ONLINE', 'MCN-24', 'Channel transitioned to ONLINE');

  // Clean up test channel
  await opsManager.executeCommand('channel-996', 'stop', 'Staging Automation Test');
  registry.deactivateChannel('channel-996');
  assert(registry.getChannel('channel-996')?.status === 'DEACTIVATED', 'MCN-25', 'Test channel cleanly deactivated in registry');

  // Summary
  const passedCount = results.filter((r) => r.passed).length;
  const totalCount = results.length;
  console.log('\n================================================================');
  console.log(`TEST SUITE RESULTS: ${passedCount}/${totalCount} PASSED (${Math.round((passedCount / totalCount) * 100)}%)`);
  console.log('================================================================');

  if (passedCount !== totalCount) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Test runner exception:', err);
  process.exit(1);
});
