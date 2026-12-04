/**
 * Ad Campaign Scheduler Engine Helpers
 * Pure deterministic functions for evaluating campaign time windows,
 * channel targeting, repeat cadences, priority resolution, and validation.
 */

import { AdCampaign, AdCampaignRuntimeStatus } from '../types/broadcast';

export function getCampaignRuntimeStatus(
  campaign: AdCampaign,
  now: number = Date.now()
): AdCampaignRuntimeStatus {
  if (!campaign.enabled) return 'paused';
  if (now >= campaign.endTime) return 'completed';
  if (now < campaign.startTime) return 'scheduled';
  return 'active';
}

export function normalizeChannelTargetToken(id: string): string {
  const trimmed = String(id || '').trim().toLowerCase();
  if (!trimmed || trimmed === 'all') return 'ALL';
  if (trimmed.startsWith('ch-')) return `apex-${trimmed.slice(3)}`;
  if (/^\d+$/.test(trimmed)) return `apex-${trimmed}`;
  return trimmed;
}

export function doesAdTargetChannel(
  targetChannelIds: string[] | undefined | null,
  channelId: string
): boolean {
  if (!Array.isArray(targetChannelIds) || targetChannelIds.length === 0) return true;
  if (targetChannelIds.some((t) => normalizeChannelTargetToken(t) === 'ALL')) return true;

  const normalizedActive = normalizeChannelTargetToken(channelId);
  return targetChannelIds.some((t) => {
    const norm = normalizeChannelTargetToken(t);
    return norm === normalizedActive || String(t || '').toLowerCase() === String(channelId || '').toLowerCase();
  });
}

export function doesCampaignTargetChannel(
  campaign: Pick<AdCampaign, 'targetChannelIds'>,
  channelId: string
): boolean {
  return doesAdTargetChannel(campaign.targetChannelIds, channelId);
}

export function isCampaignDueToTrigger(
  campaign: AdCampaign,
  activeChannelId: string,
  now: number = Date.now()
): boolean {
  if (!campaign.enabled) return false;
  if (!Number.isFinite(campaign.startTime) || !Number.isFinite(campaign.endTime)) return false;
  if (campaign.endTime <= campaign.startTime) return false;
  if (now < campaign.startTime || now >= campaign.endTime) return false;
  if (!doesCampaignTargetChannel(campaign, activeChannelId)) return false;

  const last = typeof campaign.lastTriggeredAt === 'number' ? campaign.lastTriggeredAt : null;

  // Triggered before this window started? Doesn't count for the current window.
  const triggeredInCurrentWindow = last !== null && last >= campaign.startTime;

  if (campaign.repeatIntervalMinutes <= 0) {
    // Single-shot campaign: trigger once upon entering [startTime, endTime)
    return !triggeredInCurrentWindow;
  }

  // Recurring campaign: trigger immediately on window entry, then repeat every repeatIntervalMinutes
  if (!triggeredInCurrentWindow || last === null) {
    return true;
  }

  const intervalMs = Math.max(15_000, campaign.repeatIntervalMinutes * 60_000);
  return now - last >= intervalMs;
}

export function pickDueCampaign(
  campaigns: AdCampaign[],
  activeChannelId: string,
  now: number = Date.now()
): AdCampaign | null {
  const due = campaigns.filter((c) => isCampaignDueToTrigger(c, activeChannelId, now));
  if (due.length === 0) return null;

  due.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.startTime !== b.startTime) return a.startTime - b.startTime;
    return a.createdAt - b.createdAt;
  });

  return due[0] || null;
}

export function validateAdCampaignInput(input: {
  name: string;
  adCreativeId: string;
  adCreativeUrl: string;
  startTime: number;
  endTime: number;
  durationSeconds: number;
  repeatIntervalMinutes: number;
  priority: number;
}): string | null {
  if (!input.name || !input.name.trim()) {
    return 'Campaign name is required.';
  }
  if (input.name.trim().length > 160) {
    return 'Campaign name must be 160 characters or fewer.';
  }
  if (!input.adCreativeId || !input.adCreativeUrl) {
    return 'Please select an ad spot creative for this campaign.';
  }
  if (!Number.isFinite(input.startTime) || !Number.isFinite(input.endTime)) {
    return 'Valid start and end date/times are required.';
  }
  if (input.endTime <= input.startTime) {
    return 'Campaign end time must be strictly after start time.';
  }
  if (!Number.isFinite(input.durationSeconds) || input.durationSeconds < 5 || input.durationSeconds > 180) {
    return 'Spot duration must be between 5 and 180 seconds.';
  }
  if (!Number.isFinite(input.repeatIntervalMinutes) || input.repeatIntervalMinutes < 0 || input.repeatIntervalMinutes > 1440) {
    return 'Repeat interval must be between 0 (single-shot) and 1440 minutes.';
  }
  if (!Number.isFinite(input.priority) || input.priority < 1 || input.priority > 10) {
    return 'Priority must be between 1 and 10.';
  }
  return null;
}

export function formatCampaignCountdown(targetMs: number, now: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((targetMs - now) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function toLocalDateTimeInputValue(epochMs: number): string {
  const d = new Date(epochMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hour = String(d.getHours()).padStart(2, '0');
  const minute = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hour}:${minute}`;
}
