/**
 * APEX DIGITAL TV — Phase 3.3.21: Channel Network Operations Manager
 * Centralized coordinator for multi-channel broadcast playout.
 * Enforces concurrency budgets (MAX_CONCURRENT_BROADCAST_WORKERS) to prevent host resource starvation.
 * Channels are cleanly isolated, and Channel 101 production operations are strictly prohibited.
 */

import { StagingChannelRegistry, ChannelNotFoundError } from './stagingChannelRegistry.js';
import { ProtectedChannelMutationError } from './channelIsolationManager.js';
import { ChannelOperationCommand, ChannelAuditEvent } from './channelTypes.js';
import { MultiChannelEventLogger } from './multiChannelEventLogger.js';

export class ConcurrencyLimitExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConcurrencyLimitExceededError';
  }
}

export class DuplicateOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateOperationError';
  }
}

export class ChannelNetworkOpsManager {
  private registry: StagingChannelRegistry;
  private logger: MultiChannelEventLogger;
  private maxConcurrentWorkers: number;
  private activeWorkers: Map<string, number> = new Map(); // channelId -> worker PID
  private activeCommands: Map<string, ChannelOperationCommand> = new Map();

  constructor(
    registry: StagingChannelRegistry,
    logger?: MultiChannelEventLogger,
    maxConcurrentWorkers: number = 2
  ) {
    this.registry = registry;
    this.logger = logger ?? new MultiChannelEventLogger();
    this.maxConcurrentWorkers = maxConcurrentWorkers;

    // Initialize with primary Channel 999 as active worker if already running
    const ch999 = this.registry.getChannel('channel-999');
    if (ch999 && ch999.status === 'ONLINE') {
      this.activeWorkers.set(ch999.id, ch999.activeWorkerPid || process.pid);
    }
  }

  public getLogger(): MultiChannelEventLogger {
    return this.logger;
  }

  public getMaxConcurrentWorkers(): number {
    return this.maxConcurrentWorkers;
  }

  public setMaxConcurrentWorkers(max: number): void {
    this.maxConcurrentWorkers = max;
  }

  public getActiveWorkerCount(): number {
    return this.activeWorkers.size;
  }

  public isChannelBroadcasting(channelId: string): boolean {
    return this.activeWorkers.has(channelId);
  }

  /**
   * Executes a channel operation command with safety validations and concurrency limits.
   */
  public async executeCommand(
    channelId: string,
    action: ChannelOperationCommand['action'],
    reason?: string
  ): Promise<ChannelOperationCommand> {
    const channel = this.registry.getChannel(channelId);
    if (!channel) {
      throw new ChannelNotFoundError(`Channel with ID "${channelId}" not found in registry.`);
    }

    if (channel.isProtectedProduction || channel.channelNumber === 101) {
      this.logger.log({
        channelId: channel.id,
        channelNumber: channel.channelNumber,
        category: 'SECURITY',
        severity: 'CRITICAL',
        action: `PROHIBITED_MUTATION_${action.toUpperCase()}`,
        message: `Attempted prohibited operational action "${action}" on protected production Channel 101.`
      });
      throw new ProtectedChannelMutationError('Cannot execute operations on Channel 101; it is protected production.');
    }

    if (channel.status === 'DEACTIVATED') {
      throw new Error(`Cannot execute action "${action}" on deactivated channel "${channelId}".`);
    }

    const commandId = `cmd-${channelId}-${Date.now()}`;
    const command: ChannelOperationCommand = {
      commandId,
      channelId,
      action,
      status: 'ACCEPTED',
      reason,
      initiatedAt: Date.now()
    };
    this.activeCommands.set(commandId, command);

    const isolationManager = this.registry.getIsolationManager();

    try {
      command.status = 'RUNNING';

      switch (action) {
        case 'start': {
          if (this.activeWorkers.has(channelId)) {
            // Channel already broadcasting
            command.status = 'COMPLETED';
            command.completedAt = Date.now();
            return command;
          }

          // Check concurrency limit
          if (this.activeWorkers.size >= this.maxConcurrentWorkers) {
            throw new ConcurrencyLimitExceededError(
              `Maximum concurrent broadcast workers (${this.maxConcurrentWorkers}) reached. Stop another channel before starting ${channelId}.`
            );
          }

          // Acquire isolated channel lock
          isolationManager.acquireChannelLock(channelId, process.pid);
          this.activeWorkers.set(channelId, process.pid);
          this.registry.setChannelWorkerStatus(channelId, 'ONLINE', process.pid);

          this.logger.log({
            channelId,
            channelNumber: channel.channelNumber,
            category: 'PLAYOUT',
            severity: 'INFO',
            action: 'CHANNEL_STARTED',
            message: `Channel ${channel.channelNumber} (${channel.callSign}) broadcast worker started successfully.`
          });
          break;
        }

        case 'stop': {
          if (this.activeWorkers.has(channelId)) {
            isolationManager.releaseChannelLock(channelId);
            this.activeWorkers.delete(channelId);
          }
          this.registry.setChannelWorkerStatus(channelId, 'STANDBY', null);

          this.logger.log({
            channelId,
            channelNumber: channel.channelNumber,
            category: 'PLAYOUT',
            severity: 'INFO',
            action: 'CHANNEL_STOPPED',
            message: `Channel ${channel.channelNumber} (${channel.callSign}) transitioned to STANDBY.`
          });
          break;
        }

        case 'slate': {
          this.registry.setChannelWorkerStatus(
            channelId,
            'EMERGENCY_SLATE',
            this.activeWorkers.get(channelId) || null
          );

          this.logger.log({
            channelId,
            channelNumber: channel.channelNumber,
            category: 'EMERGENCY',
            severity: 'WARNING',
            action: 'EMERGENCY_SLATE_ENGAGED',
            message: `Emergency slate engaged on Channel ${channel.channelNumber}: ${reason || 'Operator override'}`
          });
          break;
        }

        case 'resume': {
          const newStatus = this.activeWorkers.has(channelId) ? 'ONLINE' : 'STANDBY';
          this.registry.setChannelWorkerStatus(
            channelId,
            newStatus,
            this.activeWorkers.get(channelId) || null
          );

          this.logger.log({
            channelId,
            channelNumber: channel.channelNumber,
            category: 'EMERGENCY',
            severity: 'INFO',
            action: 'EMERGENCY_SLATE_RESUMED',
            message: `Emergency slate cleared on Channel ${channel.channelNumber}. Normal operations resumed.`
          });
          break;
        }

        case 'skip': {
          this.logger.log({
            channelId,
            channelNumber: channel.channelNumber,
            category: 'SCHEDULING',
            severity: 'INFO',
            action: 'PROGRAMME_SKIPPED',
            message: `Operator skipped current scheduled item on Channel ${channel.channelNumber}.`
          });
          break;
        }

        default:
          throw new Error(`Unknown channel operation: ${action}`);
      }

      command.status = 'COMPLETED';
      command.completedAt = Date.now();
      return command;
    } catch (err: any) {
      command.status = 'FAILED';
      command.error = err.message;
      command.completedAt = Date.now();

      this.logger.log({
        channelId,
        channelNumber: channel.channelNumber,
        category: 'PLAYOUT',
        severity: 'ERROR',
        action: `OPERATION_${action.toUpperCase()}_FAILED`,
        message: `Command "${action}" on Channel ${channel.channelNumber} failed: ${err.message}`
      });

      throw err;
    }
  }
}
