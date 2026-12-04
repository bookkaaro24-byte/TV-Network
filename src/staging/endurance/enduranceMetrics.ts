/**
 * APEX DIGITAL TV - PHASE 3.3.10
 * High-Precision Resource & Playout Metric Instrumentation
 * 
 * Records 60-second time-series metrics:
 * - Node.js heap used & total
 * - Process RSS
 * - Process CPU utilization (user/system)
 * - Active file descriptor count
 * - Staging disk usage
 * - Segment generation cadence & latency
 * - Playlist availability & HTTP status
 */

import fs from 'fs';
import path from 'path';
import http from 'http';

export interface MetricSnapshot {
  timestamp: string;
  uptimeSeconds: number;
  segmentsEmitted: number;
  heapUsedMb: number;
  heapTotalMb: number;
  rssMb: number;
  cpuUserMs: number;
  cpuSystemMs: number;
  fdCount: number;
  activeWindowCount: number;
  diskRetainedCount: number;
  diskUsageBytes: number;
  playlistHealthy: boolean;
  lastSegmentLatencyMs: number;
}

export class EnduranceMetricsCollector {
  private logDir: string;
  private csvPath: string;
  private jsonlPath: string;
  private startTime: number = Date.now();
  private prevCpuUsage = process.cpuUsage();
  private history: MetricSnapshot[] = [];

  constructor(logDir: string = '/tmp/apex_staging_pilot/endurance_logs') {
    this.logDir = path.resolve(logDir);
    if (!fs.existsSync(this.logDir)) {
      fs.mkdirSync(this.logDir, { recursive: true });
    }
    this.csvPath = path.join(this.logDir, 'metrics.csv');
    this.jsonlPath = path.join(this.logDir, 'metrics.jsonl');

    // Initialize CSV header if file does not exist
    if (!fs.existsSync(this.csvPath)) {
      const header = [
        'timestamp',
        'uptime_sec',
        'segments_emitted',
        'heap_used_mb',
        'heap_total_mb',
        'rss_mb',
        'cpu_user_ms',
        'cpu_system_ms',
        'fd_count',
        'active_window',
        'disk_retained',
        'disk_usage_bytes',
        'playlist_healthy',
        'segment_latency_ms',
      ].join(',') + '\n';
      fs.writeFileSync(this.csvPath, header, 'utf8');
    }
  }

  public getFdCount(): number {
    try {
      if (fs.existsSync('/proc/self/fd')) {
        return fs.readdirSync('/proc/self/fd').length;
      }
    } catch {}
    return -1;
  }

  public calculateDiskUsage(dirPath: string): number {
    let total = 0;
    try {
      if (fs.existsSync(dirPath)) {
        const files = fs.readdirSync(dirPath);
        for (const file of files) {
          const stat = fs.statSync(path.join(dirPath, file));
          total += stat.size;
        }
      }
    } catch {}
    return total;
  }

  public async checkPlaylistHealth(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const req = http.get(`http://127.0.0.1:${port}/hls/live/playlist.m3u8`, { timeout: 1500 }, (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          resolve(res.statusCode === 200 && body.includes('#EXTM3U'));
        });
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  public async captureSnapshot(
    segmentsEmitted: number,
    activeWindow: number,
    diskRetained: number,
    mediaDir: string,
    port: number,
    lastLatencyMs: number
  ): Promise<MetricSnapshot> {
    const mem = process.memoryUsage();
    const cpuDiff = process.cpuUsage(this.prevCpuUsage);
    this.prevCpuUsage = process.cpuUsage();

    const isPlaylistHealthy = await this.checkPlaylistHealth(port);
    const diskBytes = this.calculateDiskUsage(mediaDir);
    const fdCount = this.getFdCount();

    const snapshot: MetricSnapshot = {
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startTime) / 1000),
      segmentsEmitted,
      heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 100) / 100,
      heapTotalMb: Math.round((mem.heapTotal / (1024 * 1024)) * 100) / 100,
      rssMb: Math.round((mem.rss / (1024 * 1024)) * 100) / 100,
      cpuUserMs: Math.round(cpuDiff.user / 1000),
      cpuSystemMs: Math.round(cpuDiff.system / 1000),
      fdCount,
      activeWindowCount: activeWindow,
      diskRetainedCount: diskRetained,
      diskUsageBytes: diskBytes,
      playlistHealthy: isPlaylistHealthy,
      lastSegmentLatencyMs: lastLatencyMs,
    };

    this.history.push(snapshot);

    // Append to CSV
    const row = [
      snapshot.timestamp,
      snapshot.uptimeSeconds,
      snapshot.segmentsEmitted,
      snapshot.heapUsedMb,
      snapshot.heapTotalMb,
      snapshot.rssMb,
      snapshot.cpuUserMs,
      snapshot.cpuSystemMs,
      snapshot.fdCount,
      snapshot.activeWindowCount,
      snapshot.diskRetainedCount,
      snapshot.diskUsageBytes,
      snapshot.playlistHealthy ? 1 : 0,
      snapshot.lastSegmentLatencyMs,
    ].join(',') + '\n';
    fs.appendFileSync(this.csvPath, row, 'utf8');

    // Append to JSONL
    fs.appendFileSync(this.jsonlPath, JSON.stringify(snapshot) + '\n', 'utf8');

    return snapshot;
  }

  public getSummary() {
    if (this.history.length === 0) return null;

    const initial = this.history[0];
    const final = this.history[this.history.length - 1];

    let maxHeap = 0;
    let maxRss = 0;
    let sumHeap = 0;
    let sumRss = 0;
    let maxFd = 0;

    for (const s of this.history) {
      if (s.heapUsedMb > maxHeap) maxHeap = s.heapUsedMb;
      if (s.rssMb > maxRss) maxRss = s.rssMb;
      if (s.fdCount > maxFd) maxFd = s.fdCount;
      sumHeap += s.heapUsedMb;
      sumRss += s.rssMb;
    }

    const avgHeap = Math.round((sumHeap / this.history.length) * 100) / 100;
    const avgRss = Math.round((sumRss / this.history.length) * 100) / 100;
    const hoursElapsed = Math.max(0.001, (Date.now() - this.startTime) / 3600000);
    const heapGrowthMbPerHour = Math.round(((final.heapUsedMb - initial.heapUsedMb) / hoursElapsed) * 100) / 100;

    return {
      samplesCollected: this.history.length,
      initialHeapUsedMb: initial.heapUsedMb,
      maxHeapUsedMb: maxHeap,
      averageHeapUsedMb: avgHeap,
      finalHeapUsedMb: final.heapUsedMb,
      initialRssMb: initial.rssMb,
      maxRssMb: maxRss,
      averageRssMb: avgRss,
      finalRssMb: final.rssMb,
      initialFdCount: initial.fdCount,
      maxFdCount: maxFd,
      finalFdCount: final.fdCount,
      heapGrowthMbPerHour,
      isLeakDetected: heapGrowthMbPerHour > 5.0, // Alert if growing > 5MB/hr continuously
      logDir: this.logDir,
      csvPath: this.csvPath,
      jsonlPath: this.jsonlPath,
    };
  }
}
