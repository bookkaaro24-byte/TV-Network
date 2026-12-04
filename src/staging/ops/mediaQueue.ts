/**
 * APEX DIGITAL TV — Phase 3.3.19: Media Queue Management
 * Implements 8-state media queue with protected playing item and safe reordering.
 */

import { ProgrammeScheduleEntry, ProgrammeQueueStatus } from './opsTypes.js';

export class MediaQueue {
  private items: ProgrammeScheduleEntry[] = [];

  public enqueue(item: ProgrammeScheduleEntry): void {
    if (!item.status) {
      item.status = 'PENDING';
    }
    this.items.push(item);
  }

  public enqueueBatch(items: ProgrammeScheduleEntry[]): void {
    for (const item of items) {
      this.enqueue(item);
    }
  }

  public peek(): ProgrammeScheduleEntry | null {
    return this.items.length > 0 ? this.items[0] : null;
  }

  public dequeue(): ProgrammeScheduleEntry | null {
    if (this.items.length === 0) return null;
    const item = this.items[0];
    if (item.status === 'PLAYING') {
      throw new Error(`Cannot dequeue item '${item.id}' while it is in PLAYING state`);
    }
    return this.items.shift() ?? null;
  }

  public getItems(): ProgrammeScheduleEntry[] {
    return [...this.items];
  }

  public getItem(id: string): ProgrammeScheduleEntry | undefined {
    return this.items.find(i => i.id === id);
  }

  public updateStatus(id: string, status: ProgrammeQueueStatus): boolean {
    const item = this.getItem(id);
    if (!item) return false;
    item.status = status;
    return true;
  }

  public remove(id: string): boolean {
    const idx = this.items.findIndex(i => i.id === id);
    if (idx === -1) return false;

    if (this.items[idx].status === 'PLAYING') {
      throw new Error(`Forbidden: Cannot remove item '${id}' because it is currently PLAYING`);
    }

    this.items.splice(idx, 1);
    return true;
  }

  public reorder(id: string, newPosition: number): boolean {
    const currentIndex = this.items.findIndex(i => i.id === id);
    if (currentIndex === -1) return false;

    if (this.items[currentIndex].status === 'PLAYING') {
      throw new Error(`Forbidden: Cannot reorder item '${id}' because it is currently PLAYING`);
    }

    if (newPosition < 0 || newPosition >= this.items.length) {
      throw new Error(`Invalid position: ${newPosition}. Must be between 0 and ${this.items.length - 1}`);
    }

    // If position 0 is occupied by a PLAYING item, an item cannot be moved to position 0
    if (newPosition === 0 && this.items.length > 0 && this.items[0].status === 'PLAYING') {
      throw new Error('Forbidden: Position 0 is occupied by a currently PLAYING programme');
    }

    const [item] = this.items.splice(currentIndex, 1);
    this.items.splice(newPosition, 0, item);
    return true;
  }

  public get count(): number {
    return this.items.length;
  }

  public clear(): void {
    // If any item is playing, preserve it or throw
    const playingItem = this.items.find(i => i.status === 'PLAYING');
    if (playingItem) {
      this.items = [playingItem];
    } else {
      this.items = [];
    }
  }
}
