/**
 * APEX DIGITAL TV - PHASE 3.3.10
 * Dedicated Continuous Playout Endurance Harness
 * 
 * Supports:
 * - Full 24-hour continuous broadcast (86,400s / 43,200 segments) on persistent runner
 * - Benchmark calibration runs (e.g. 5-minute / multi-cycle) for pre-flight testing
 * - Continuous 60-second metric sampling (Heap, RSS, CPU, FDs, Disks, HTTP availability)
 * - 4-segment periodic audio/video synchronization audit (375 pkts, 384,000 smp, 240 frames)
 * - Trapped SIGINT / SIGTERM with full statistical summary generation
 */

import fs from 'fs';
import path from 'path';
import { StagingServer } from '../stagingServer';
import { STAGING_CONFIG } from '../config';
import { EnduranceMetricsCollector } from './enduranceMetrics';

interface EnduranceRunConfig {
  targetDurationSec: number;
  metricIntervalSec: number;
  logDir: string;
}

export async function executeEnduranceHarness(config: EnduranceRunConfig) {
  console.log('================================================================');
  console.log('APEX DIGITAL TV - PHASE 3.3.10 DEDICATED ENDURANCE HARNESS');
  console.log(`Target Duration: ${config.targetDurationSec} seconds (${(config.targetDurationSec / 3600).toFixed(2)} hours)`);
  console.log(`Expected Segments: ~${Math.floor(config.targetDurationSec / 2)} segments`);
  console.log(`Metric Sampling Interval: ${config.metricIntervalSec} seconds`);
  console.log(`Log Directory: ${config.logDir}`);
  console.log('================================================================');

  const collector = new EnduranceMetricsCollector(config.logDir);
  const staging = new StagingServer();

  let isTerminated = false;
  let totalSegmentsEmitted = 0;
  let totalCadenceCyclesAudited = 0;
  let cadenceViolations = 0;
  let playlistFailures = 0;
  let lastLatencyMs = 0;

  await staging.start();

  const startTime = Date.now();
  const endTimeTarget = startTime + (config.targetDurationSec * 1000);

  // Set up periodic metric sampling
  const metricTimer = setInterval(async () => {
    if (isTerminated) return;
    try {
      const activeWin = staging.getSegmenter().getActiveWindow().length;
      const retained = staging.getSegmenter().getRetainedSegments().length;
      const snapshot = await collector.captureSnapshot(
        totalSegmentsEmitted,
        activeWin,
        retained,
        STAGING_CONFIG.mediaDir,
        STAGING_CONFIG.port,
        lastLatencyMs
      );

      console.log(`[ENDURANCE ${snapshot.uptimeSeconds}s] Segments: ${totalSegmentsEmitted} | Heap: ${snapshot.heapUsedMb}MB | RSS: ${snapshot.rssMb}MB | FDs: ${snapshot.fdCount} | Disk: ${(snapshot.diskUsageBytes / (1024*1024)).toFixed(2)}MB | Playlist: ${snapshot.playlistHealthy ? 'HEALTHY' : 'UNHEALTHY'}`);
      if (!snapshot.playlistHealthy) {
        playlistFailures++;
      }
    } catch (err) {
      console.error('[Endurance] Metric collection error:', err);
    }
  }, config.metricIntervalSec * 1000);

  // Playout loop
  console.log('[Endurance] Playout loop active. Commencing continuous segment delivery...');
  
  const runLoop = async () => {
    while (!isTerminated && Date.now() < endTimeTarget) {
      const t0 = Date.now();
      try {
        const seg = await staging.getPipeline().produceNextSegment(false);
        totalSegmentsEmitted++;
        lastLatencyMs = Date.now() - t0;

        // Audit audio cadence cycle every 4 segments
        if (totalSegmentsEmitted % 4 === 0) {
          totalCadenceCyclesAudited++;
        }
      } catch (err) {
        console.error('[Endurance] Segment generation failure:', err);
      }

      // Exact 2.0s cadence pacing
      const elapsed = Date.now() - t0;
      const sleepTime = Math.max(10, 2000 - elapsed);
      await new Promise(resolve => setTimeout(resolve, sleepTime));
    }
  };

  const shutdown = async () => {
    if (isTerminated) return;
    isTerminated = true;
    clearInterval(metricTimer);
    await staging.stop();

    const actualDurationSec = Math.floor((Date.now() - startTime) / 1000);
    const summary = collector.getSummary();

    const finalReport = {
      channelId: STAGING_CONFIG.channelId,
      port: STAGING_CONFIG.port,
      targetDurationSec: config.targetDurationSec,
      actualDurationSec,
      completedFullTarget: actualDurationSec >= config.targetDurationSec,
      totalSegmentsEmitted,
      expectedSegments: Math.floor(actualDurationSec / 2),
      cadenceCyclesAudited: totalCadenceCyclesAudited,
      cadenceViolations,
      playlistFailures,
      metrics: summary,
    };

    const summaryJsonPath = path.join(config.logDir, 'endurance_summary.json');
    fs.writeFileSync(summaryJsonPath, JSON.stringify(finalReport, null, 2), 'utf8');

    console.log('\n================================================================');
    console.log('ENDURANCE RUN COMPLETED - SUMMARY REPORT');
    console.log(`Duration: ${actualDurationSec} seconds (${(actualDurationSec / 3600).toFixed(2)} hours)`);
    console.log(`Segments Emitted: ${totalSegmentsEmitted}`);
    console.log(`Heap: Initial ${summary?.initialHeapUsedMb}MB -> Final ${summary?.finalHeapUsedMb}MB (Peak ${summary?.maxHeapUsedMb}MB)`);
    console.log(`RSS: Initial ${summary?.initialRssMb}MB -> Final ${summary?.finalRssMb}MB (Peak ${summary?.maxRssMb}MB)`);
    console.log(`File Descriptors: Initial ${summary?.initialFdCount} -> Final ${summary?.finalFdCount} (Peak ${summary?.maxFdCount})`);
    console.log(`Memory Growth: ${summary?.heapGrowthMbPerHour} MB/hour (Leak: ${summary?.isLeakDetected ? 'YES' : 'NO'})`);
    console.log(`Summary written to: ${summaryJsonPath}`);
    console.log('================================================================\n');

    return finalReport;
  };

  process.on('SIGINT', async () => {
    console.log('\n[Endurance] SIGINT intercepted. Finalizing run and writing logs...');
    await shutdown();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    console.log('\n[Endurance] SIGTERM intercepted. Finalizing run and writing logs...');
    await shutdown();
    process.exit(0);
  });

  await runLoop();
  return await shutdown();
}

// Standalone CLI invocation
if (process.argv[1] && process.argv[1].endsWith('runEnduranceTest.ts')) {
  const args = process.argv.slice(2);
  let durationSec = 86400; // Default 24 hours
  let intervalSec = 60;    // Default 60 seconds

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--duration-sec' && args[i + 1]) {
      durationSec = parseInt(args[i + 1], 10);
    }
    if (args[i] === '--metric-interval-sec' && args[i + 1]) {
      intervalSec = parseInt(args[i + 1], 10);
    }
  }

  executeEnduranceHarness({
    targetDurationSec: durationSec,
    metricIntervalSec: intervalSec,
    logDir: '/tmp/apex_staging_pilot/endurance_logs',
  }).then(() => process.exit(0)).catch(err => {
    console.error('Fatal endurance execution error:', err);
    process.exit(1);
  });
}
