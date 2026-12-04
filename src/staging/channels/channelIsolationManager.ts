/**
 * APEX DIGITAL TV — Phase 3.3.21: Channel Isolation Manager
 * Enforces strict per-channel filesystem namespaces under /tmp/apex_staging_pilot/channels/{channelId}/
 * Prevents cross-channel media contamination, playlist collision, and path traversal attacks.
 * Channel 101 production paths are strictly protected and forbidden from staging operations.
 */

import fs from 'node:fs';
import path from 'node:path';

export interface ChannelDirectories {
  rootDir: string;
  mediaDir: string;
  hlsDir: string;
  schedulesDir: string;
  logsDir: string;
  configFile: string;
  lockFile: string;
}

export class ProtectedChannelMutationError extends Error {
  constructor(message: string = 'Channel 101 is protected production infrastructure. Modifications prohibited.') {
    super(message);
    this.name = 'ProtectedChannelMutationError';
  }
}

export class InvalidChannelIdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidChannelIdError';
  }
}

export class ChannelLockContentionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChannelLockContentionError';
  }
}

export class ChannelIsolationManager {
  private baseDir: string;

  constructor(baseDir: string = '/tmp/apex_staging_pilot/channels') {
    this.baseDir = path.resolve(baseDir);
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  /**
   * Sanitizes and validates a channel ID.
   * Throws InvalidChannelIdError if path traversal or invalid characters are detected.
   * Throws ProtectedChannelMutationError if channel-101 is targeted for mutation.
   */
  public sanitizeChannelId(channelId: string, isMutationCheck: boolean = false): string {
    if (!channelId || typeof channelId !== 'string') {
      throw new InvalidChannelIdError('Channel ID must be a non-empty string.');
    }

    const trimmed = channelId.trim();

    // Canonical defense: Check for path traversal characters
    if (
      trimmed.includes('..') ||
      trimmed.includes('/') ||
      trimmed.includes('\\') ||
      trimmed.includes('\0') ||
      trimmed.includes('%')
    ) {
      throw new InvalidChannelIdError(`Potential path traversal or malicious characters in channel ID: "${trimmed}"`);
    }

    // Must match safe slug pattern
    const validPattern = /^[a-zA-Z0-9_-]{3,32}$/;
    if (!validPattern.test(trimmed)) {
      throw new InvalidChannelIdError(`Channel ID "${trimmed}" does not match required format (3-32 alphanumeric, dash, or underscore characters).`);
    }

    // Protection check for Channel 101
    if (isMutationCheck && (trimmed === 'channel-101' || trimmed === '101')) {
      throw new ProtectedChannelMutationError();
    }

    return trimmed;
  }

  /**
   * Returns directory paths for a given channel ID, strictly contained within the baseDir.
   */
  public getChannelDirs(channelId: string, isMutationCheck: boolean = false): ChannelDirectories {
    const cleanId = this.sanitizeChannelId(channelId, isMutationCheck);
    const rootDir = path.resolve(path.join(this.baseDir, cleanId));

    // Canonical jailbreak verification
    if (!rootDir.startsWith(this.baseDir + path.sep)) {
      throw new InvalidChannelIdError(`Resolved path escapes staging channels base directory: ${rootDir}`);
    }

    return {
      rootDir,
      mediaDir: path.join(rootDir, 'media'),
      hlsDir: path.join(rootDir, 'hls', 'live'),
      schedulesDir: path.join(rootDir, 'schedules'),
      logsDir: path.join(rootDir, 'logs'),
      configFile: path.join(rootDir, 'config.json'),
      lockFile: path.join(rootDir, 'worker.lock')
    };
  }

  /**
   * Creates isolated subdirectories for the channel if they do not exist.
   */
  public initChannelDirs(channelId: string): ChannelDirectories {
    const dirs = this.getChannelDirs(channelId, true);

    fs.mkdirSync(dirs.rootDir, { recursive: true });
    fs.mkdirSync(dirs.mediaDir, { recursive: true });
    fs.mkdirSync(dirs.hlsDir, { recursive: true });
    fs.mkdirSync(dirs.schedulesDir, { recursive: true });
    fs.mkdirSync(dirs.logsDir, { recursive: true });

    return dirs;
  }

  /**
   * Verifies that two channel directory namespaces are completely independent.
   */
  public verifyChannelIsolation(channelIdA: string, channelIdB: string): boolean {
    const dirsA = this.getChannelDirs(channelIdA);
    const dirsB = this.getChannelDirs(channelIdB);

    if (dirsA.rootDir === dirsB.rootDir) {
      return false;
    }

    const relative = path.relative(dirsA.rootDir, dirsB.rootDir);
    // If one is inside the other, relative path won't start with '..' and won't be absolute
    if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
      return false;
    }

    return true;
  }

  /**
   * Acquires a channel-specific process lock.
   */
  public acquireChannelLock(channelId: string, pid: number = process.pid): void {
    const dirs = this.getChannelDirs(channelId, true);
    if (!fs.existsSync(dirs.rootDir)) {
      this.initChannelDirs(channelId);
    }

    if (fs.existsSync(dirs.lockFile)) {
      try {
        const raw = fs.readFileSync(dirs.lockFile, 'utf8');
        const lockData = JSON.parse(raw);
        // Check if existing PID is still active
        if (lockData.pid && this.isProcessActive(lockData.pid)) {
          throw new ChannelLockContentionError(
            `Channel "${channelId}" is already locked by active PID ${lockData.pid} since ${new Date(lockData.acquiredAt).toISOString()}`
          );
        }
      } catch (err: any) {
        if (err instanceof ChannelLockContentionError) {
          throw err;
        }
        // Stale or corrupted lock; overwrite safely
      }
    }

    const payload = {
      channelId,
      pid,
      acquiredAt: Date.now()
    };
    fs.writeFileSync(dirs.lockFile, JSON.stringify(payload, null, 2), 'utf8');
  }

  /**
   * Releases a channel-specific lock.
   */
  public releaseChannelLock(channelId: string): void {
    const dirs = this.getChannelDirs(channelId, true);
    if (fs.existsSync(dirs.lockFile)) {
      try {
        fs.unlinkSync(dirs.lockFile);
      } catch {
        // ignore if already unlinked
      }
    }
  }

  /**
   * Checks if a channel lock is currently held.
   */
  public isChannelLocked(channelId: string): boolean {
    const dirs = this.getChannelDirs(channelId);
    if (!fs.existsSync(dirs.lockFile)) {
      return false;
    }
    try {
      const raw = fs.readFileSync(dirs.lockFile, 'utf8');
      const lockData = JSON.parse(raw);
      return lockData.pid && this.isProcessActive(lockData.pid);
    } catch {
      return false;
    }
  }

  private isProcessActive(pid: number): boolean {
    try {
      // Sending signal 0 checks for process existence without killing it
      process.kill(pid, 0);
      return true;
    } catch (e: any) {
      return e.code === 'EPERM'; // Exists but belongs to another user
    }
  }
}

export const channelIsolationManager = new ChannelIsolationManager();
