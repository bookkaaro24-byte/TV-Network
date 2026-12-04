import { EPGSchedule } from '../types/broadcast';

export interface RecentChannelStorageResult {
  recentIds: string[];
  previousId: string | null;
}

const RECENT_CHANNELS_STORAGE_KEY = 'bookkaaro_recent_channels_v1';
const MAX_RECENT_CHANNELS = 10;

/**
 * Push a newly tuned channel ID to the front of an MRU list (no duplicates),
 * returning both the updated recent list and the immediate previous channel ID.
 */
export function pushRecentChannelHistory(
  currentHistory: string[],
  nextChannelId: string,
  maxItems: number = MAX_RECENT_CHANNELS
): RecentChannelStorageResult {
  const cleanId = (nextChannelId || '').trim();
  if (!cleanId) {
    return {
      recentIds: currentHistory.slice(0, maxItems),
      previousId: currentHistory[1] ?? null,
    };
  }
  const previousTop = currentHistory[0] && currentHistory[0] !== cleanId ? currentHistory[0] : currentHistory[1] ?? null;
  const deduped = [cleanId, ...currentHistory.filter((id) => id !== cleanId)].slice(0, Math.max(2, maxItems));
  return {
    recentIds: deduped,
    previousId: previousTop,
  };
}

export function loadRecentChannelHistory(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENT_CHANNELS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, MAX_RECENT_CHANNELS);
  } catch {
    return [];
  }
}

export function saveRecentChannelHistory(history: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(RECENT_CHANNELS_STORAGE_KEY, JSON.stringify(history.slice(0, MAX_RECENT_CHANNELS)));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Find up to `limit` channels whose channelNumber begins with the typed numeric prefix.
 * Exact channelNumber match is placed first.
 */
export function findPrefixChannelMatches(
  channels: EPGSchedule[],
  digits: string,
  limit: number = 4
): EPGSchedule[] {
  const clean = digits.replace(/\D/g, '');
  if (!clean || channels.length === 0) return [];

  const exact: EPGSchedule[] = [];
  const prefix: EPGSchedule[] = [];

  for (const ch of channels) {
    const numStr = String(ch.channelNumber ?? '');
    if (numStr === clean) {
      exact.push(ch);
    } else if (numStr.startsWith(clean)) {
      prefix.push(ch);
    }
  }

  return [...exact, ...prefix].slice(0, limit);
}

/**
 * Resolve a typed numeric channel entry (e.g. "101", "205", "1504", or single slot "1".."9").
 * 1. Always prefers exact channelNumber match (e.g. "101" -> CH 101, "1" -> CH 1 if present).
 * 2. If single digit 1..9 has no exact CH 1..9, falls back to 1-based quick slot index in active channel list.
 * 3. Otherwise falls back to first prefix match if unambiguous or closest channelNumber.
 */
export function resolveChannelByNumericInput(
  channels: EPGSchedule[],
  digits: string
): EPGSchedule | null {
  const clean = digits.replace(/\D/g, '');
  if (!clean || channels.length === 0) return null;

  const exact = channels.find((ch) => String(ch.channelNumber) === clean);
  if (exact) return exact;

  const numValue = Number(clean);
  if (clean.length === 1 && numValue >= 1 && numValue <= 9) {
    return channels[numValue - 1] ?? null;
  }

  const prefixMatch = channels.find((ch) => String(ch.channelNumber).startsWith(clean));
  return prefixMatch ?? null;
}

/**
 * Compute continuous program progress percentage (0-100) and remaining minutes for Now & Next HUDs.
 */
export function computeProgramTiming(
  startTimeMs: number | undefined,
  endTimeMs: number | undefined,
  nowMs: number = Date.now()
): { progressPercent: number; remainingMinutes: number; elapsedMinutes: number } {
  if (!startTimeMs || !endTimeMs || endTimeMs <= startTimeMs) {
    return { progressPercent: 18, remainingMinutes: 0, elapsedMinutes: 0 };
  }
  const totalMs = endTimeMs - startTimeMs;
  const elapsedMs = Math.max(0, Math.min(totalMs, nowMs - startTimeMs));
  const remainingMs = Math.max(0, endTimeMs - nowMs);
  return {
    progressPercent: Math.round((elapsedMs / totalMs) * 100),
    remainingMinutes: Math.max(0, Math.ceil(remainingMs / 60_000)),
    elapsedMinutes: Math.max(0, Math.floor(elapsedMs / 60_000)),
  };
}
