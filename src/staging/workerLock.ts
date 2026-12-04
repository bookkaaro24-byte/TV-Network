/**
 * APEX DIGITAL TV - PHASE 3.3.15
 * Single-Instance Worker Protection & Advisory Lock Engine
 * 
 * Strict Process Ownership Guarantees:
 * 1. Single-instance worker lockfile per channel.
 * 2. Active PID verification via process.kill(pid, 0) before declaring a lock stale.
 * 3. Prevents competing FFmpeg playout pipelines for Channel 999.
 * 4. Safe lock release verified against current process PID.
 * 5. Bounded stale lock recovery.
 */

import fs from 'fs';
import path from 'path';

export interface LockMetadata {
  pid: number;
  channelId: string;
  acquiredAt: number;
  hostname: string;
}

export class WorkerLockError extends Error {
  constructor(message: string, public readonly activePid?: number) {
    super(message);
    this.name = 'WorkerLockError';
  }
}

export class WorkerLock {
  private lockFilePath: string;
  private channelId: string;
  private isHeld: boolean = false;
  private heldPid: number | null = null;

  constructor(lockDirectory: string, channelId: string = 'apex-999') {
    const resolvedDir = path.resolve(lockDirectory);
    if (!fs.existsSync(resolvedDir)) {
      fs.mkdirSync(resolvedDir, { recursive: true });
    }
    this.lockFilePath = path.join(resolvedDir, `${channelId}.lock`);
    this.channelId = channelId;
  }

  public getLockPath(): string {
    return this.lockFilePath;
  }

  public isLockHeld(): boolean {
    return this.isHeld;
  }

  /**
   * Attempts to acquire exclusive worker lock for the channel.
   * If a lock exists, checks whether the recorded PID is genuinely alive.
   * Rejects immediately if another live process owns the channel.
   */
  public acquire(): boolean {
    const myPid = process.pid;
    const metadata: LockMetadata = {
      pid: myPid,
      channelId: this.channelId,
      acquiredAt: Date.now(),
      hostname: 'localhost',
    };
    const content = JSON.stringify(metadata, null, 2);

    // Attempt atomic creation via 'wx' flag (O_CREAT | O_EXCL)
    try {
      const fd = fs.openSync(this.lockFilePath, 'wx');
      try {
        fs.writeSync(fd, content, 0, 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      this.isHeld = true;
      this.heldPid = myPid;
      console.log(`[WorkerLock] Successfully acquired exclusive lock for ${this.channelId} (PID: ${myPid})`);
      return true;
    } catch (err: any) {
      if (err.code === 'EEXIST') {
        // Lockfile exists - inspect lock ownership
        return this.handleExistingLock(myPid, content);
      }
      throw err;
    }
  }

  /**
   * Handles collision with an existing lockfile.
   * Validates if the owning process is actually alive via POSIX signal 0.
   */
  private handleExistingLock(myPid: number, newContent: string): boolean {
    let existingMeta: LockMetadata | null = null;
    try {
      const raw = fs.readFileSync(this.lockFilePath, 'utf8');
      existingMeta = JSON.parse(raw);
    } catch {
      // Unreadable or malformed lockfile
      console.warn(`[WorkerLock] Corrupted lockfile detected at ${this.lockFilePath}. Overwriting.`);
      return this.forceAcquire(myPid, newContent);
    }

    if (!existingMeta || !existingMeta.pid) {
      console.warn(`[WorkerLock] Invalid lock metadata in ${this.lockFilePath}. Overwriting.`);
      return this.forceAcquire(myPid, newContent);
    }

    const owningPid = existingMeta.pid;

    // Check if the owning process is actually running
    const isOwnerAlive = this.isProcessAlive(owningPid);

    if (isOwnerAlive && owningPid !== myPid) {
      // The lock is held by another genuine active process.
      // Must NOT remove the lock merely because its timestamp is old.
      const ageSec = Math.floor((Date.now() - existingMeta.acquiredAt) / 1000);
      console.error(`[WorkerLock] REJECTED: Channel ${this.channelId} is actively owned by PID ${owningPid} (lock age: ${ageSec}s).`);
      throw new WorkerLockError(
        `Channel ${this.channelId} is already owned by active PID ${owningPid}`,
        owningPid
      );
    }

    if (owningPid === myPid) {
      // Re-entrant acquisition by the same process
      this.isHeld = true;
      this.heldPid = myPid;
      return true;
    }

    // The owning process is dead (stale lock). Safe to recover.
    console.warn(`[WorkerLock] Stale lock detected: PID ${owningPid} is no longer running. Recovering lock for PID ${myPid}.`);
    return this.forceAcquire(myPid, newContent);
  }

  /**
   * Checks if a process PID is currently alive via signal 0
   */
  public isProcessAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err: any) {
      // ESRCH means no such process exists
      // EPERM means process exists but we lack permission to signal it (still alive)
      return err.code === 'EPERM';
    }
  }

  /**
   * Overwrites a verified stale lockfile with new process ownership
   */
  private forceAcquire(myPid: number, content: string): boolean {
    try {
      fs.unlinkSync(this.lockFilePath);
    } catch {}

    const fd = fs.openSync(this.lockFilePath, 'w');
    try {
      fs.writeSync(fd, content, 0, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }

    this.isHeld = true;
    this.heldPid = myPid;
    console.log(`[WorkerLock] Recovered and acquired exclusive lock for ${this.channelId} (PID: ${myPid})`);
    return true;
  }

  /**
   * Releases lock safely only if held by current process
   */
  public release(): boolean {
    if (!this.isHeld) {
      return false;
    }

    try {
      if (fs.existsSync(this.lockFilePath)) {
        // Read file to verify we still own it
        const raw = fs.readFileSync(this.lockFilePath, 'utf8');
        const meta: LockMetadata = JSON.parse(raw);
        if (meta.pid === process.pid) {
          fs.unlinkSync(this.lockFilePath);
          this.isHeld = false;
          this.heldPid = null;
          console.log(`[WorkerLock] Released exclusive lock for ${this.channelId} (PID: ${process.pid})`);
          return true;
        } else {
          console.warn(`[WorkerLock] Lock was taken by PID ${meta.pid}; refusing to unlink.`);
          this.isHeld = false;
          this.heldPid = null;
          return false;
        }
      }
    } catch (err) {
      console.warn('[WorkerLock] Error during lock release:', err);
    }

    this.isHeld = false;
    this.heldPid = null;
    return false;
  }
}
