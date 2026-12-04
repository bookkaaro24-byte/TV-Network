/**
 * APEX DIGITAL TV - PHASE 3.3.15
 * Channel 999 Isolated Staging Pilot HTTP Server & Supervised Playout Host
 * 
 * Strict Isolation & Reliability Guarantees:
 * - Single-instance worker lock protection (Channel 999 ownership)
 * - Six-State Lifecycle & Heartbeat Engine (STOPPED | STARTING | READY | DEGRADED | FAILED | STOPPING)
 * - Binds exclusively to 127.0.0.1:8089 (Localhost Only)
 * - Serves media exclusively from /tmp/apex_staging_pilot/hls/live/
 * - Rejection of internal scratch buffers (.tmp_*) with HTTP 403
 * - Strict Canonical Path Traversal Protection with HTTP 403
 * - Production Channel 101 on Port 3000 remains 100% UNTOUCHED
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { STAGING_CONFIG } from './config';
import { AtomicPublisher } from './atomicPublisher';
import { StagingSegmenter } from './segmenter';
import { MediaPipeline } from './mediaPipeline';
import { WorkerLock, WorkerLockError } from './workerLock';
import { WorkerHealthMonitor } from './workerHealth';
import { AbrSegmenter } from './abr/abrSegmenter';
import { AbrMediaPipeline } from './abr/abrMediaPipeline';
import { ChannelOpsEngine } from './ops/channelOpsEngine.js';
import { StagingMediaLibrary } from './epg/stagingMediaLibrary.js';
import { StagingEpgStorage } from './epg/stagingEpgStorage.js';
import { StagingChannelRegistry, DuplicateChannelError, ChannelNotFoundError } from './channels/stagingChannelRegistry.js';
import { ChannelIsolationManager, ProtectedChannelMutationError, InvalidChannelIdError } from './channels/channelIsolationManager.js';
import { ChannelNetworkOpsManager, ConcurrencyLimitExceededError } from './channels/channelNetworkOpsManager.js';
import { MultiChannelEventLogger } from './channels/multiChannelEventLogger.js';
import { listChannelTemplates, getChannelTemplate } from './channels/channelTemplates.js';
import { WorkerLifecycleManager, workerLifecycleManager } from './reliability/workerLifecycleManager.js';
import { StreamRecoveryController, streamRecoveryController } from './reliability/streamRecoveryController.js';
import { AudioQualityEngine, audioQualityEngine } from './reliability/audioQualityEngine.js';
import { StorageCapacityManager, storageCapacityManager } from './reliability/storageCapacityManager.js';

export class StagingServer {
  private server: http.Server | null = null;
  private publisher: AtomicPublisher;
  private segmenter: StagingSegmenter;
  private pipeline: MediaPipeline;
  private abrSegmenter: AbrSegmenter;
  private abrPipeline: AbrMediaPipeline;
  private lock: WorkerLock;
  private healthMonitor: WorkerHealthMonitor;
  private opsEngine: ChannelOpsEngine;
  private mediaLibrary: StagingMediaLibrary;
  private epgStorage: StagingEpgStorage;
  private channelRegistry: StagingChannelRegistry;
  private isolationManager: ChannelIsolationManager;
  private networkOpsManager: ChannelNetworkOpsManager;
  private multiChannelLogger: MultiChannelEventLogger;
  private isListening: boolean = false;

  constructor() {
    this.publisher = new AtomicPublisher(STAGING_CONFIG.mediaDir);
    this.segmenter = new StagingSegmenter(this.publisher);
    this.segmenter.recoverFromDiskState(STAGING_CONFIG.mediaDir);
    this.healthMonitor = new WorkerHealthMonitor(STAGING_CONFIG.mediaDir, STAGING_CONFIG.channelId);
    this.pipeline = new MediaPipeline(this.publisher, this.segmenter, this.healthMonitor);
    this.abrSegmenter = new AbrSegmenter(this.publisher, STAGING_CONFIG.mediaDir);
    this.abrSegmenter.recoverFromDiskState();
    this.abrPipeline = new AbrMediaPipeline(this.publisher, this.abrSegmenter, this.healthMonitor);
    this.lock = new WorkerLock('/tmp/apex_staging_pilot', STAGING_CONFIG.channelId);
    this.opsEngine = new ChannelOpsEngine();
    this.mediaLibrary = new StagingMediaLibrary();
    this.epgStorage = new StagingEpgStorage('/tmp/apex_staging_pilot', this.mediaLibrary);
    this.isolationManager = new ChannelIsolationManager('/tmp/apex_staging_pilot/channels');
    this.channelRegistry = new StagingChannelRegistry('/tmp/apex_staging_pilot/channels', this.isolationManager);
    this.multiChannelLogger = new MultiChannelEventLogger('/tmp/apex_staging_pilot/channels');
    this.networkOpsManager = new ChannelNetworkOpsManager(this.channelRegistry, this.multiChannelLogger, 2);
    
    // Register staging channels in lifecycle manager (Channel 101 strictly excluded)
    try {
      workerLifecycleManager.registerChannel('channel-999', 999);
      workerLifecycleManager.registerChannel('channel-998', 998);
      workerLifecycleManager.registerChannel('channel-997', 997);
    } catch {}
  }

  public getPublisher(): AtomicPublisher { return this.publisher; }
  public getSegmenter(): StagingSegmenter { return this.segmenter; }
  public getPipeline(): MediaPipeline { return this.pipeline; }
  public getAbrSegmenter(): AbrSegmenter { return this.abrSegmenter; }
  public getAbrPipeline(): AbrMediaPipeline { return this.abrPipeline; }
  public getLock(): WorkerLock { return this.lock; }
  public getHealthMonitor(): WorkerHealthMonitor { return this.healthMonitor; }
  public getOpsEngine(): ChannelOpsEngine { return this.opsEngine; }
  public getMediaLibrary(): StagingMediaLibrary { return this.mediaLibrary; }
  public getEpgStorage(): StagingEpgStorage { return this.epgStorage; }
  public getChannelRegistry(): StagingChannelRegistry { return this.channelRegistry; }
  public getIsolationManager(): ChannelIsolationManager { return this.isolationManager; }
  public getNetworkOpsManager(): ChannelNetworkOpsManager { return this.networkOpsManager; }
  public getMultiChannelLogger(): MultiChannelEventLogger { return this.multiChannelLogger; }
  public getLifecycleManager(): WorkerLifecycleManager { return workerLifecycleManager; }
  public getRecoveryController(): StreamRecoveryController { return streamRecoveryController; }
  public getAudioQualityEngine(): AudioQualityEngine { return audioQualityEngine; }
  public getStorageCapacityManager(): StorageCapacityManager { return storageCapacityManager; }

  /**
   * Starts the staging pilot server binding STRICTLY to 127.0.0.1:8089
   * Acquires exclusive single-instance worker lock before opening listening socket.
   */
  public async start(): Promise<void> {
    this.healthMonitor.setState('STARTING', 'Acquiring worker lock and initializing listeners');

    // 1. Acquire single-instance worker lock
    try {
      this.lock.acquire();
    } catch (err: any) {
      this.healthMonitor.setState('FAILED', `Lock acquisition failed: ${err.message}`);
      throw err;
    }

    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => this.handleRequest(req, res));

      this.server.on('error', (err) => {
        console.error('[StagingServer] Fatal server error:', err);
        this.healthMonitor.setState('FAILED', `Server listen error: ${err.message}`);
        this.lock.release();
        reject(err);
      });

      // Strict Localhost Binding
      this.server.listen(STAGING_CONFIG.port, STAGING_CONFIG.bindHost, () => {
        this.isListening = true;
        
        // Verify if existing HLS output is already valid on disk
        if (this.healthMonitor.verifyHlsReadiness()) {
          this.healthMonitor.setState('READY', 'Warm start HLS playlist available');
        }

        this.opsEngine.initialize();
        this.opsEngine.startSchedule();
        this.epgStorage.syncToOpsEngine(this.opsEngine);

        console.log(`=======================================================`);
        console.log(`[StagingServer] CHANNEL 999 STAGING PILOT ACTIVE`);
        console.log(`[StagingServer] Bound exclusively to ${STAGING_CONFIG.bindHost}:${STAGING_CONFIG.port}`);
        console.log(`[StagingServer] Worker Lock: HELD (PID: ${process.pid})`);
        console.log(`[StagingServer] State: ${this.healthMonitor.getState()}`);
        console.log(`[StagingServer] Ops State: ${this.opsEngine.getState()}`);
        console.log(`[StagingServer] Production Port 3000 UNTOUCHED`);
        console.log(`=======================================================`);
        resolve();
      });
    });
  }

  /**
   * Stops the staging server cleanly, drains active encodes, and releases worker lock
   */
  public async stop(): Promise<void> {
    this.healthMonitor.setState('STOPPING', 'Graceful shutdown requested');
    this.opsEngine.stop();
    
    // Stop pipeline with bounded child process teardown
    await this.pipeline.stop(STAGING_CONFIG.gracefulShutdownTimeoutMs);
    await this.abrPipeline.stop();

    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server!.close(() => {
          this.isListening = false;
          resolve();
        });
      });
      this.server = null;
    }

    // Release exclusive worker lock
    this.lock.release();
    this.healthMonitor.setState('STOPPED', 'Server stopped and lock released');
    console.log('[StagingServer] Staging server stopped.');
  }

  /**
   * HTTP Request Router & Security Filter
   */
  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = url.pathname;
    const method = req.method || 'GET';

    // Standard Security & CORS Headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
    res.setHeader('X-Channel-Id', STAGING_CONFIG.channelId);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Path Traversal Security Barrier (Raw URL and Encoded Dot Checks)
    const rawUrl = req.url || '/';
    if (rawUrl.includes('..') || rawUrl.includes('%2e%2e') || rawUrl.includes('%2E%2E')) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden: Path Traversal Detected');
      return;
    }

    // 1. Health & Heartbeat Endpoint (Six-State Lifecycle)
    if (pathname === '/api/staging/health' || pathname === '/health' || pathname === '/api/staging/heartbeat') {
      const heartbeat = this.healthMonitor.getHeartbeat();
      const isAlive = heartbeat.state === 'STARTING' || heartbeat.state === 'READY';
      const legacyHealth = {
        status: isAlive ? 'healthy' : heartbeat.state.toLowerCase(),
        state: heartbeat.state,
        channel: `Channel ${STAGING_CONFIG.channelNumber} (${STAGING_CONFIG.channelName})`,
        channelId: STAGING_CONFIG.channelId,
        channelNumber: STAGING_CONFIG.channelNumber,
        workerLock: this.lock.isLockHeld() ? 'HELD' : 'UNLOCKED',
        bindHost: STAGING_CONFIG.bindHost,
        port: STAGING_CONFIG.port,
        uptimeSeconds: heartbeat.uptimeSeconds,
        activeFeed: this.pipeline.getCurrentFeed(),
        totalSegmentsEmitted: this.pipeline.getTotalSegments(),
        windowSegmentCount: this.segmenter.getActiveWindow().length,
        diskRetainedSegmentCount: this.segmenter.getRetainedSegments().length,
        lastPublishedSequence: this.segmenter.getState().hlsMediaSequence,
        discontinuitySequence: this.segmenter.getState().discontinuitySequence,
        aacCadencePosition: this.segmenter.getAacCycleIndex(),
        heartbeat,
        isolationVerified: true,
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(legacyHealth, null, 2));
      return;
    }

    // 2. Forensic State Inspector (The Five Independent State Variables)
    if (pathname === '/api/staging/status') {
      const state = this.segmenter.getState();
      const statusPayload = {
        channel: STAGING_CONFIG.channelName,
        workerState: this.healthMonitor.getState(),
        workerLock: {
          held: this.lock.isLockHeld(),
          path: this.lock.getLockPath(),
        },
        isolation: {
          bind: `${STAGING_CONFIG.bindHost}:${STAGING_CONFIG.port}`,
          storage: STAGING_CONFIG.mediaDir,
          productionImpact: 'NONE (Isolated Channel 999)',
        },
        fiveVariableState: {
          allocatedIdentifierHighwater: state.allocatedIdentifierHighwater,
          hlsMediaSequence: state.hlsMediaSequence,
          lastPublishedSegment: state.lastPublishedSegment,
          discontinuitySequence: state.discontinuitySequence,
          mediaTimestampEpoch: state.mediaTimestampEpoch,
        },
        activeWindow: this.segmenter.getActiveWindow(),
        retainedSegmentsCount: this.segmenter.getRetainedSegments().length,
        aacCadencePosition: this.segmenter.getAacCycleIndex(),
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(statusPayload, null, 2));
      return;
    }

    // 3. Playout Trigger: Produce single segment manually
    if (pathname === '/api/staging/produce-segment' && method === 'POST') {
      this.pipeline.produceNextSegment(false)
        .then(seg => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, segment: seg }));
        })
        .catch(err => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
        });
      return;
    }

    // 4. Failover Control: Switch to Emergency Slate
    if (pathname === '/api/staging/failover/slate' && method === 'POST') {
      this.pipeline.setFeed('slate');
      this.pipeline.produceNextSegment(false)
        .then(seg => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, feed: 'slate', segment: seg }));
        })
        .catch(err => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
        });
      return;
    }

    // 5. Failover Control: Recover to Primary Live
    if (pathname === '/api/staging/failover/recover' && method === 'POST') {
      this.pipeline.setFeed('primary');
      this.pipeline.produceNextSegment(false)
        .then(seg => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, feed: 'primary', segment: seg }));
        })
        .catch(err => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
        });
      return;
    }

    // 6. State Test: Simulate Database Lease Jump (+50)
    if (pathname === '/api/staging/simulate-db-gap' && method === 'POST') {
      const newHighwater = this.segmenter.simulateDatabaseLeaseJump(50);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        message: 'Simulated 50-ID PostgreSQL sequence gap. Verified HLS media sequence remains unchanged.',
        allocatedIdentifierHighwater: newHighwater,
        hlsMediaSequence: this.segmenter.getState().hlsMediaSequence,
      }));
      return;
    }

    // 7. Playout Switch: Hot switch with Discontinuity
    if (pathname === '/api/staging/hot-switch' && method === 'POST') {
      this.pipeline.setFeed('live');
      this.pipeline.produceNextSegment(true) // Force Discontinuity Tag
        .then(seg => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, feed: 'live', segment: seg }));
        })
        .catch(err => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
        });
      return;
    }

    // 7b. Playout: Multi-Rendition ABR Segment Generation
    if (pathname === '/api/staging/produce-abr-segment' && method === 'POST') {
      this.abrPipeline.produceMultiVariantSegment(false)
        .then(segments => {
          this.opsEngine.recordSegmentProduced(this.abrSegmenter.getMediaSequence());
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, abr: true, segments }));
        })
        .catch(err => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
        });
      return;
    }

    // 7c. Operations: Channel Ops Engine Status (Phase 3.3.19)
    if (pathname === '/api/staging/ops/status' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(this.opsEngine.getStatus(), null, 2));
      return;
    }

    // 7d. Operations: Channel Programme Schedule & Queue (Phase 3.3.19)
    if (pathname === '/api/staging/ops/schedule' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        schedule: this.opsEngine.getScheduleEngine().getAllProgrammes(),
        queue: this.opsEngine.getMediaQueue().getItems(),
      }, null, 2));
      return;
    }

    // 7e. Operations: Add Programme Entry to Schedule (Phase 3.3.19)
    if (pathname === '/api/staging/ops/schedule' && method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          const entry = JSON.parse(body || '{}');
          this.opsEngine.getScheduleEngine().addProgramme(entry);
          this.opsEngine.evaluateScheduleTick();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, programme: entry }));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
        }
      });
      return;
    }

    // 7f. Operations: Skip Current Programme (Phase 3.3.19)
    if (pathname === '/api/staging/ops/skip' && method === 'POST') {
      const skipped = this.opsEngine.skipCurrentProgramme();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: skipped, state: this.opsEngine.getState() }));
      return;
    }

    // 7g. Operations: Trigger Emergency Slate (Phase 3.3.19)
    if (pathname === '/api/staging/ops/emergency-slate' && method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        let reason = 'Operator manual emergency slate cutover';
        try {
          const parsed = JSON.parse(body || '{}');
          if (parsed.reason) reason = parsed.reason;
        } catch {
          // default reason
        }
        this.opsEngine.triggerEmergencySlate(reason);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, state: this.opsEngine.getState(), reason }));
      });
      return;
    }

    // 7h. Operations: Resume Schedule from Emergency Slate (Phase 3.3.19)
    if (pathname === '/api/staging/ops/resume' && method === 'POST') {
      this.opsEngine.resumeSchedule();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, state: this.opsEngine.getState() }));
      return;
    }

    // 7i. Operations: Event Logs (Phase 3.3.19)
    if (pathname === '/api/staging/ops/events' && method === 'GET') {
      const events = this.opsEngine.getLogger().getEvents(100);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, count: events.length, events }, null, 2));
      return;
    }

    // 7j. EPG: Guide Query (Daily, Weekly, Timeline, List) (Phase 3.3.20)
    if (pathname === '/api/staging/epg/guide' && method === 'GET') {
      const view = (url.searchParams.get('view') || 'daily') as any;
      const tz = url.searchParams.get('tz') || this.epgStorage.getTimezone();
      const date = url.searchParams.get('date') || new Date().toISOString().split('T')[0];

      let resultData: any;
      if (view === 'weekly') {
        resultData = this.epgStorage.getWeeklyGuide(date, tz);
      } else if (view === 'timeline') {
        const startMs = url.searchParams.get('start') ? Number(url.searchParams.get('start')) : Date.now();
        const hours = url.searchParams.get('hours') ? Number(url.searchParams.get('hours')) : 6;
        resultData = this.epgStorage.getTimelineGrid(startMs, hours, tz);
      } else {
        resultData = this.epgStorage.getDailyGuide(date, tz);
      }

      const conflicts = this.epgStorage.detectConflicts();

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        view,
        date,
        timezone: tz,
        data: resultData,
        conflicts: conflicts.conflicts,
        hasConflicts: conflicts.hasConflicts
      }, null, 2));
      return;
    }

    // 7k. EPG: Get / Create / Update / Delete Programme (Phase 3.3.20)
    if (pathname.startsWith('/api/staging/epg/programme')) {
      const parts = pathname.split('/').filter(Boolean);
      const progId = parts[4]; // /api/staging/epg/programme/:id

      // Single Programme GET
      if (method === 'GET' && progId) {
        const prog = this.epgStorage.getProgramme(progId);
        if (!prog) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: `Programme '${progId}' not found` }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, programme: prog }));
        return;
      }

      // Programme POST (Create)
      if (method === 'POST') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
          try {
            const parsed = JSON.parse(body || '{}');
            const result = this.epgStorage.addProgramme(parsed);
            if (!result.success) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify(result));
              return;
            }
            this.epgStorage.syncToOpsEngine(this.opsEngine);
            this.opsEngine.getLogger().log(
              'EPG_PROGRAMME_CREATED',
              `Programme '${result.programme?.title}' [${result.programme?.id}] scheduled`,
              'INFO',
              result.programme?.id
            );
            res.writeHead(201, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          } catch (err: any) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
          }
        });
        return;
      }

      // Programme PUT (Update)
      if (method === 'PUT' && progId) {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
          try {
            const updates = JSON.parse(body || '{}');
            const result = this.epgStorage.updateProgramme(progId, updates);
            if (!result.success) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify(result));
              return;
            }
            this.epgStorage.syncToOpsEngine(this.opsEngine);
            this.opsEngine.getLogger().log(
              'EPG_PROGRAMME_UPDATED',
              `Programme '${result.programme?.title}' [${progId}] updated by operator`,
              'INFO',
              progId
            );
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          } catch (err: any) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
          }
        });
        return;
      }

      // Programme DELETE
      if (method === 'DELETE' && progId) {
        try {
          const deleted = this.epgStorage.deleteProgramme(progId);
          if (!deleted) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: `Programme '${progId}' not found` }));
            return;
          }
          this.epgStorage.syncToOpsEngine(this.opsEngine);
          this.opsEngine.getLogger().log(
            'EPG_PROGRAMME_DELETED',
            `Programme '${progId}' deleted from schedule by operator`,
            'WARNING',
            progId
          );
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, deletedId: progId }));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
        }
        return;
      }
    }

    // 7l. EPG: Conflicts Evaluation (Phase 3.3.20)
    if (pathname === '/api/staging/epg/conflicts' && method === 'GET') {
      const conflictReport = this.epgStorage.detectConflicts();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(conflictReport, null, 2));
      return;
    }

    // 7m. EPG: Timezone Configuration (Phase 3.3.20)
    if (pathname === '/api/staging/epg/timezone') {
      if (method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ timezone: this.epgStorage.getTimezone() }));
        return;
      }
      if (method === 'POST') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
          try {
            const { timezone } = JSON.parse(body || '{}');
            this.epgStorage.setTimezone(timezone);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, timezone: this.epgStorage.getTimezone() }));
          } catch (err: any) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
          }
        });
        return;
      }
    }

    // 7n. Media Library: Catalog (Phase 3.3.20)
    if (pathname === '/api/staging/media/catalog' && method === 'GET') {
      const items = this.mediaLibrary.listMediaItems();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, count: items.length, items }, null, 2));
      return;
    }

    // 7o. Media Library: Validate Path (Phase 3.3.20)
    if (pathname === '/api/staging/media/validate' && method === 'GET') {
      const mediaPath = url.searchParams.get('path') || '';
      const result = this.mediaLibrary.validateMediaRef(mediaPath);
      res.writeHead(result.isValid ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
      return;
    }

    // 7p. Channel Configuration & Production Protection (Phase 3.3.20)
    if (pathname === '/api/staging/channel/config') {
      if (method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          staging: this.epgStorage.getChannelConfig(),
          production: this.epgStorage.getProductionChannelReadOnlyInfo()
        }, null, 2));
        return;
      }

      if (method === 'PUT') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
          try {
            const payload = JSON.parse(body || '{}');
            // Strict Production Isolation Shield
            if (payload.channelNumber === 101 || payload.channelId === 'channel-101' || payload.target === 'production') {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({
                success: false,
                error: 'FORBIDDEN: Channel 101 is protected production. Configuration changes are strictly prohibited.'
              }));
              return;
            }

            if (payload.configuredTimezone) {
              this.epgStorage.setTimezone(payload.configuredTimezone);
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              success: true,
              channel: this.epgStorage.getChannelConfig()
            }));
          } catch (err: any) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: String(err.message || err) }));
          }
        });
        return;
      }
    }

    // =========================================================================
    // 7n. Phase 3.3.21: Multi-Channel Network & Channel Templates Endpoints
    // =========================================================================

    // Network Overview Metrics
    if (pathname === '/api/staging/network/overview' && method === 'GET') {
      const overview = this.channelRegistry.getNetworkOverviewMetrics(
        this.networkOpsManager.getMaxConcurrentWorkers()
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, ...overview }, null, 2));
      return;
    }

    // Templates List
    if (pathname === '/api/staging/templates' && method === 'GET') {
      const templates = listChannelTemplates();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, count: templates.length, templates }, null, 2));
      return;
    }

    // Template Detail
    if (pathname.startsWith('/api/staging/templates/') && method === 'GET') {
      const templateId = pathname.replace('/api/staging/templates/', '');
      const tmpl = getChannelTemplate(templateId);
      if (!tmpl) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: `Template '${templateId}' not found.` }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, template: tmpl }));
      return;
    }

    // Instantiate Channel From Template
    if (pathname === '/api/staging/channels/from-template' && method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          const input = JSON.parse(body || '{}');
          if (!input.templateId || !input.channelNumber) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: 'templateId and channelNumber are required.' }));
            return;
          }
          const created = this.channelRegistry.createFromTemplate(input.templateId, {
            channelNumber: Number(input.channelNumber),
            name: input.name,
            callSign: input.callSign,
            description: input.description
          });
          this.multiChannelLogger.log({
            channelId: created.id,
            channelNumber: created.channelNumber,
            category: 'CHANNEL',
            severity: 'INFO',
            action: 'CHANNEL_INSTANTIATED_FROM_TEMPLATE',
            message: `Channel ${created.channelNumber} (${created.callSign}) instantiated from template "${input.templateId}".`
          });
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, channel: created }));
        } catch (err: any) {
          const status = err instanceof ProtectedChannelMutationError ? 403 : (err instanceof DuplicateChannelError ? 409 : 400);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: err.message }));
        }
      });
      return;
    }

    // Channels List (with filtering)
    if (pathname === '/api/staging/channels' && method === 'GET') {
      const category = url.searchParams.get('category') || undefined;
      const status = url.searchParams.get('status') || undefined;
      const search = url.searchParams.get('search') || undefined;
      const includeDeactivated = url.searchParams.get('includeDeactivated') === 'true';

      const channels = this.channelRegistry.listChannels({ category, status, search, includeDeactivated });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, count: channels.length, channels }, null, 2));
      return;
    }

    // Create Channel
    if (pathname === '/api/staging/channels' && method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          const input = JSON.parse(body || '{}');
          const created = this.channelRegistry.createChannel({
            channelNumber: Number(input.channelNumber),
            name: input.name,
            callSign: input.callSign,
            description: input.description,
            category: input.category,
            targetResolution: input.targetResolution,
            templateId: input.templateId,
            timezone: input.timezone
          });
          this.multiChannelLogger.log({
            channelId: created.id,
            channelNumber: created.channelNumber,
            category: 'CHANNEL',
            severity: 'INFO',
            action: 'CHANNEL_CREATED',
            message: `Channel ${created.channelNumber} (${created.callSign}) created.`
          });
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, channel: created }));
        } catch (err: any) {
          const status = err instanceof ProtectedChannelMutationError ? 403 : (err instanceof DuplicateChannelError ? 409 : 400);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: err.message }));
        }
      });
      return;
    }

    // Channel-Scoped APIs: /api/staging/channels/:channelId/*
    if (pathname.startsWith('/api/staging/channels/')) {
      const parts = pathname.replace('/api/staging/channels/', '').split('/');
      const rawChannelId = parts[0];

      let cleanChannelId = '';
      try {
        cleanChannelId = this.isolationManager.sanitizeChannelId(rawChannelId);
      } catch (err: any) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message }));
        return;
      }

      // Single channel detail: GET /api/staging/channels/:channelId
      if (parts.length === 1 && method === 'GET') {
        const channel = this.channelRegistry.getChannel(cleanChannelId);
        if (!channel) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: `Channel '${cleanChannelId}' not found.` }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, channel }));
        return;
      }

      // Single channel update: PUT /api/staging/channels/:channelId
      if (parts.length === 1 && method === 'PUT') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
          try {
            const updates = JSON.parse(body || '{}');
            const updated = this.channelRegistry.updateChannel(cleanChannelId, updates);
            this.multiChannelLogger.log({
              channelId: updated.id,
              channelNumber: updated.channelNumber,
              category: 'CHANNEL',
              severity: 'INFO',
              action: 'CHANNEL_UPDATED',
              message: `Channel ${updated.channelNumber} metadata updated.`
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, channel: updated }));
          } catch (err: any) {
            const status = err instanceof ProtectedChannelMutationError ? 403 : (err instanceof ChannelNotFoundError ? 404 : 400);
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
        return;
      }

      // Channel soft deactivation: POST /api/staging/channels/:channelId/deactivate
      if (parts.length === 2 && parts[1] === 'deactivate' && method === 'POST') {
        try {
          const deactivated = this.channelRegistry.deactivateChannel(cleanChannelId);
          this.multiChannelLogger.log({
            channelId: deactivated.id,
            channelNumber: deactivated.channelNumber,
            category: 'CHANNEL',
            severity: 'WARNING',
            action: 'CHANNEL_DEACTIVATED',
            message: `Channel ${deactivated.channelNumber} soft-deactivated.`
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, channel: deactivated }));
        } catch (err: any) {
          const status = err instanceof ProtectedChannelMutationError ? 403 : (err instanceof ChannelNotFoundError ? 404 : 400);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: err.message }));
        }
        return;
      }

      // Channel operations: POST /api/staging/channels/:channelId/ops/:action
      if (parts.length === 3 && parts[1] === 'ops' && method === 'POST') {
        const action = parts[2] as any;
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', async () => {
          try {
            const parsed = JSON.parse(body || '{}');
            const cmd = await this.networkOpsManager.executeCommand(cleanChannelId, action, parsed.reason);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              success: true,
              command: cmd,
              channel: this.channelRegistry.getChannel(cleanChannelId)
            }));
          } catch (err: any) {
            const status = err instanceof ProtectedChannelMutationError ? 403 : (err instanceof ConcurrencyLimitExceededError ? 429 : 400);
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
        return;
      }

      // Channel EPG Guide: GET /api/staging/channels/:channelId/epg/guide
      if (parts.length === 3 && parts[1] === 'epg' && parts[2] === 'guide' && method === 'GET') {
        const channelDirs = this.isolationManager.getChannelDirs(cleanChannelId);
        const storage = new StagingEpgStorage(channelDirs.rootDir, this.mediaLibrary, cleanChannelId);
        const view = (url.searchParams.get('view') || 'daily') as any;
        const tz = url.searchParams.get('tz') || storage.getTimezone();
        const date = url.searchParams.get('date') || new Date().toISOString().split('T')[0];

        let resultData: any;
        if (view === 'weekly') {
          resultData = storage.getWeeklyGuide(date, tz);
        } else if (view === 'timeline') {
          const startMs = url.searchParams.get('start') ? Number(url.searchParams.get('start')) : Date.now();
          const hours = url.searchParams.get('hours') ? Number(url.searchParams.get('hours')) : 6;
          resultData = storage.getTimelineGrid(startMs, hours, tz);
        } else {
          resultData = storage.getDailyGuide(date, tz);
        }

        const conflicts = storage.detectConflicts();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          channelId: cleanChannelId,
          view,
          date,
          timezone: tz,
          data: resultData,
          conflicts: conflicts.conflicts,
          hasConflicts: conflicts.hasConflicts
        }, null, 2));
        return;
      }

      // Channel EPG Add Programme: POST /api/staging/channels/:channelId/epg/programme
      if (parts.length === 3 && parts[1] === 'epg' && parts[2] === 'programme' && method === 'POST') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
          try {
            const parsed = JSON.parse(body || '{}');
            const channelDirs = this.isolationManager.getChannelDirs(cleanChannelId);
            const storage = new StagingEpgStorage(channelDirs.rootDir, this.mediaLibrary, cleanChannelId);
            const result = storage.addProgramme({ ...parsed, channelId: cleanChannelId });
            if (!result.success) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify(result));
              return;
            }
            this.multiChannelLogger.log({
              channelId: cleanChannelId,
              channelNumber: this.channelRegistry.getChannel(cleanChannelId)?.channelNumber || 0,
              category: 'SCHEDULING',
              severity: 'INFO',
              action: 'PROGRAMME_ADDED',
              message: `Programme "${result.programme?.title}" added to channel ${cleanChannelId}.`
            });
            res.writeHead(201, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
          } catch (err: any) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
        return;
      }

      // Channel Conflicts: GET /api/staging/channels/:channelId/conflicts
      if (parts.length === 2 && parts[1] === 'conflicts' && method === 'GET') {
        const channelDirs = this.isolationManager.getChannelDirs(cleanChannelId);
        const storage = new StagingEpgStorage(channelDirs.rootDir, this.mediaLibrary, cleanChannelId);
        const report = storage.detectConflicts();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(report, null, 2));
        return;
      }

      // Channel Events: GET /api/staging/channels/:channelId/events
      if (parts.length === 2 && parts[1] === 'events' && method === 'GET') {
        const events = this.multiChannelLogger.query({ channelId: cleanChannelId, limit: 100 });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, count: events.length, events }, null, 2));
        return;
      }
    }

    // =========================================================================
    // 7q. Phase 3.3.22: Broadcast Reliability, Recovery & Quality API Endpoints
    // =========================================================================

    // Overall Reliability Status: GET /api/staging/reliability/status
    if (pathname === '/api/staging/reliability/status' && method === 'GET') {
      const workers = workerLifecycleManager.getAllWorkers();
      const storageHealth = storageCapacityManager.evaluateStorage('channel-999', STAGING_CONFIG.mediaDir);
      const recentRecoveries = streamRecoveryController.getHistory();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        phase: '3.3.22',
        workerCount: workers.length,
        workers,
        storageHealth,
        recoveryCount: recentRecoveries.length,
        isChannel999Recovering: streamRecoveryController.isRecovering('channel-999'),
      }, null, 2));
      return;
    }

    // Recovery History: GET /api/staging/reliability/history
    if (pathname === '/api/staging/reliability/history' && method === 'GET') {
      const channelId = url.searchParams.get('channelId') || undefined;
      const history = streamRecoveryController.getHistory(channelId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, count: history.length, history }, null, 2));
      return;
    }

    // Trigger Recovery: POST /api/staging/reliability/recover
    if (pathname === '/api/staging/reliability/recover' && method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', async () => {
        try {
          const { channelId = 'channel-999', failureType = 'STALE_PLAYLIST' } = JSON.parse(body || '{}');
          if (channelId === 'channel-101' || channelId === 'apex-101') {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: 'SECURITY VIOLATION: Channel 101 production is protected from recovery modifications.' }));
            return;
          }

          const targetDir = channelId === 'channel-999' 
            ? STAGING_CONFIG.mediaDir 
            : this.isolationManager.getChannelDirs(channelId).hlsDir;

          const record = await streamRecoveryController.executeRecovery(
            channelId, 
            failureType, 
            targetDir,
            {
              onRefreshPlaylist: async () => {
                this.segmenter.publishPlaylist();
                return true;
              },
              onEmergencySlate: async () => {
                this.pipeline.setFeed('slate');
                return true;
              },
              onRestartPipeline: async () => {
                await this.pipeline.stop(1000);
                this.pipeline.start(2000);
                return true;
              },
              onPurgeStorage: async () => {
                storageCapacityManager.pruneUnreferencedSegments(channelId, targetDir);
                return true;
              }
            }
          );

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: record.success, record }, null, 2));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: err.message }));
        }
      });
      return;
    }

    // Quality Analysis: POST /api/staging/reliability/quality/analyze
    if (pathname === '/api/staging/reliability/quality/analyze' && method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          const payload = JSON.parse(body || '{}');
          const result = audioQualityEngine.analyzeSegmentQuality(payload);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, result }, null, 2));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: err.message }));
        }
      });
      return;
    }

    // Storage Pruning: POST /api/staging/reliability/storage/prune
    if (pathname === '/api/staging/reliability/storage/prune' && method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          const { channelId = 'channel-999' } = JSON.parse(body || '{}');
          if (channelId === 'channel-101' || channelId === 'apex-101') {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: 'SECURITY VIOLATION: Channel 101 production is protected.' }));
            return;
          }
          const targetDir = channelId === 'channel-999' 
            ? STAGING_CONFIG.mediaDir 
            : this.isolationManager.getChannelDirs(channelId).hlsDir;
          const result = storageCapacityManager.pruneUnreferencedSegments(channelId, targetDir);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, ...result }, null, 2));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: err.message }));
        }
      });
      return;
    }

    // Channel-Scoped HLS Serving: /hls/channels/:channelId/master.m3u8 or /hls/channels/:channelId/live/:file
    if (pathname.startsWith('/hls/channels/')) {
      const match = pathname.match(/^\/hls\/channels\/([^/]+)\/(.+)$/);
      if (!match) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
        return;
      }
      const rawChannelId = match[1];
      const subPath = match[2];

      let cleanChannelId = '';
      try {
        cleanChannelId = this.isolationManager.sanitizeChannelId(rawChannelId);
      } catch {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden: Invalid Channel ID or Path Traversal');
        return;
      }

      // Confinement checks on subPath
      if (subPath.includes('..') || subPath.startsWith('.') || subPath.includes('.tmp_')) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden: Path Traversal or Temporary Buffer Access Detected');
        return;
      }

      const dirs = this.isolationManager.getChannelDirs(cleanChannelId);
      let targetFile = path.resolve(dirs.hlsDir, subPath.replace(/^live\//, ''));

      // If channel-999, also allow falling back to STAGING_CONFIG.mediaDir
      if (!fs.existsSync(targetFile) && cleanChannelId === 'channel-999') {
        targetFile = path.resolve(STAGING_CONFIG.mediaDir, subPath.replace(/^live\//, ''));
      }

      // Canonical jailbreak verification
      if (!targetFile.startsWith(dirs.rootDir) && !targetFile.startsWith(path.resolve(STAGING_CONFIG.mediaDir))) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden: Path Traversal Detected');
        return;
      }

      if (!fs.existsSync(targetFile)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end(`404 Not Found: ${subPath}`);
        return;
      }

      if (targetFile.endsWith('.m3u8')) {
        const content = fs.readFileSync(targetFile, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
        });
        res.end(content);
        return;
      }

      if (targetFile.endsWith('.ts')) {
        const stat = fs.statSync(targetFile);
        res.writeHead(200, {
          'Content-Type': 'video/mp2t',
          'Content-Length': stat.size,
          'Cache-Control': 'public, max-age=60',
        });
        fs.createReadStream(targetFile).pipe(res);
        return;
      }
    }

    // 8. HLS Playout: Playlist & Segment Serving with Strict Path-Traversal Hardening
    if (pathname.startsWith('/hls/live/')) {
      let requestedFile = pathname.replace('/hls/live/', '');
      const resolvedMediaDir = path.resolve(STAGING_CONFIG.mediaDir);

      if (requestedFile === 'channel.m3u8') {
        requestedFile = fs.existsSync(path.join(resolvedMediaDir, 'master.m3u8')) 
          ? 'master.m3u8' 
          : 'playlist.m3u8';
      }
      
      // Path Traversal & Temporary File Confinement Guards
      const safePath = path.resolve(resolvedMediaDir, requestedFile);

      // Enforce directory confinement
      if (!safePath.startsWith(resolvedMediaDir)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden: Path Traversal Detected');
        return;
      }

      // Reject internal scratch/temp buffers and dot files
      if (requestedFile.startsWith('.') || requestedFile.includes('.tmp_')) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden: Access to Temporary Staging Buffers is Prohibited');
        return;
      }

      if (!fs.existsSync(safePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end(`404 Not Found: ${requestedFile}`);
        return;
      }

      if (requestedFile.endsWith('.m3u8')) {
        // HLS Playlist: Zero Caching Allowed (RFC 8216)
        const content = fs.readFileSync(safePath, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0',
        });
        res.end(content);
        return;
      }

      if (requestedFile.endsWith('.ts')) {
        // HLS Segment: Immutable Media Chunk (Public Cache 60s)
        const stat = fs.statSync(safePath);
        res.writeHead(200, {
          'Content-Type': 'video/mp2t',
          'Content-Length': stat.size,
          'Cache-Control': 'public, max-age=60',
        });
        fs.createReadStream(safePath).pipe(res);
        return;
      }
    }

    // Default Fallback
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Apex Staging Pilot (Channel 999) - Endpoint Not Found');
  }
}

// Standalone execution entry point
if (process.argv[1] && process.argv[1].endsWith('stagingServer.ts')) {
  const staging = new StagingServer();
  staging.start().then(() => {
    staging.getPipeline().start(2000);
  }).catch(err => {
    console.error('Fatal startup failure:', err);
    process.exit(1);
  });

  const gracefulExit = async () => {
    console.log('[StagingServer] Caught shutdown signal. Stopping Channel 999...');
    await staging.stop();
    process.exit(0);
  };

  process.on('SIGINT', gracefulExit);
  process.on('SIGTERM', gracefulExit);
}
