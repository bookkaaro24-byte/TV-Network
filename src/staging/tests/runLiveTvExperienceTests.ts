/**
 * APEX DIGITAL TV - LIVE TV EXPERIENCE & REMOTE CONTROL TESTS
 * Verifies recent channel MRU history, multi-digit prefix search & direct tuning,
 * and program progress / remaining-time timing calculations.
 */

import {
  pushRecentChannelHistory,
  findPrefixChannelMatches,
  resolveChannelByNumericInput,
  computeProgramTiming,
} from '../../utils/channelRemote.js';
import type { EPGSchedule } from '../../types/broadcast.js';

interface TestResult {
  id: string;
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

function assert(condition: boolean, id: string, name: string, errMsg = 'Assertion failed') {
  if (condition) {
    results.push({ id, name, passed: true });
    console.log(`  ✓ [${id}] ${name}`);
  } else {
    results.push({ id, name, passed: false, error: errMsg });
    console.error(`  ✗ [${id}] ${name} - ${errMsg}`);
  }
}

function makeChannel(channelId: string, channelNumber: number, channelName: string): EPGSchedule {
  return {
    channelId,
    channelNumber,
    channelName,
    callSign: channelId.toUpperCase(),
    resolution: '1080p',
    category: 'Sports',
    programs: [],
    day: '2026-12-02',
  };
}

function runTests() {
  console.log('================================================================');
  console.log('LIVE TV REMOTE & EXPERIENCE TEST SUITE');
  console.log('================================================================\n');

  const sampleChannels: EPGSchedule[] = [
    makeChannel('apex-101', 101, 'Apex Sports Prime'),
    makeChannel('apex-102', 102, 'Apex Global News'),
    makeChannel('apex-103', 103, 'Apex Business & AI'),
    makeChannel('apex-205', 205, 'Willow Cricket HD'),
    makeChannel('apex-1014', 1014, 'Ten Sports Live'),
    makeChannel('apex-1504', 1504, 'Star Sports 1 HD'),
  ];

  // Group 1: MRU Recent Channel History & Last-CH Recall
  const step1 = pushRecentChannelHistory([], 'apex-101', 5);
  assert(
    step1.recentIds.length === 1 && step1.recentIds[0] === 'apex-101' && step1.previousId === null,
    'LTV-01',
    'Initial channel push sets MRU top and null previousId'
  );

  const step2 = pushRecentChannelHistory(step1.recentIds, 'apex-205', 5);
  assert(
    step2.recentIds.join(',') === 'apex-205,apex-101' && step2.previousId === 'apex-101',
    'LTV-02',
    'Second channel tune records exact Last CH recall target'
  );

  const step3 = pushRecentChannelHistory(['c1', 'c2', 'c3', 'c4', 'c5'], 'c3', 4);
  assert(
    step3.recentIds.join(',') === 'c3,c1,c2,c4' && step3.previousId === 'c1',
    'LTV-03',
    'Re-tuning an existing channel deduplicates MRU list and enforces maxItems'
  );

  const step4 = pushRecentChannelHistory(['apex-101', 'apex-102'], 'apex-101', 5);
  assert(
    step4.recentIds.join(',') === 'apex-101,apex-102' && step4.previousId === 'apex-102',
    'LTV-04',
    'Re-selecting active top channel preserves second entry as previousId'
  );

  // Group 2: Prefix Matching & Direct Numeric Dialing
  const prefix10 = findPrefixChannelMatches(sampleChannels, '10', 4);
  assert(
    prefix10.length === 4 && prefix10[0].channelNumber === 101 && prefix10[3].channelNumber === 1014,
    'LTV-05',
    'Prefix search for "10" finds CH 101, 102, 103, and 1014 in order'
  );

  const prefixExactFirst = findPrefixChannelMatches(
    [makeChannel('ch-1010', 1010, 'Sub'), makeChannel('ch-101', 101, 'Main')],
    '101',
    4
  );
  assert(
    prefixExactFirst.length === 2 && prefixExactFirst[0].channelNumber === 101,
    'LTV-06',
    'Prefix search prioritizes exact channel number before longer prefix matches'
  );

  const exact1504 = resolveChannelByNumericInput(sampleChannels, '1504');
  assert(
    exact1504?.channelId === 'apex-1504',
    'LTV-07',
    'Exact 4-digit channel number 1504 tunes Star Sports 1 HD'
  );

  const slotFallback = resolveChannelByNumericInput(sampleChannels, '2');
  assert(
    slotFallback?.channelId === 'apex-102',
    'LTV-08',
    'Single-digit input without CH 2 falls back cleanly to 1-based slot index 2'
  );

  const prefixFallback = resolveChannelByNumericInput(sampleChannels, '20');
  assert(
    prefixFallback?.channelId === 'apex-205',
    'LTV-09',
    'Multi-digit prefix "20" tunes matching CH 205'
  );

  const noMatch = resolveChannelByNumericInput(sampleChannels, '9999');
  assert(noMatch === null, 'LTV-10', 'Unmatched multi-digit channel returns null cleanly');

  // Group 3: Program Progress & Remaining Minutes
  const baseStart = 1_700_000_000_000;
  const baseEnd = baseStart + 60 * 60_000; // 60 minutes
  const midpoint = baseStart + 15 * 60_000; // 15m elapsed -> 25%, 45m remaining
  const timingMid = computeProgramTiming(baseStart, baseEnd, midpoint);
  assert(
    timingMid.progressPercent === 25 &&
      timingMid.elapsedMinutes === 15 &&
      timingMid.remainingMinutes === 45,
    'LTV-11',
    'Program timing computes 25% progress, 15m elapsed, and 45m remaining at quarter mark'
  );

  const timingOver = computeProgramTiming(baseStart, baseEnd, baseEnd + 10_000);
  assert(
    timingOver.progressPercent === 100 && timingOver.remainingMinutes === 0,
    'LTV-12',
    'Program timing clamps completed shows at 100% and 0m remaining'
  );

  const timingInvalid = computeProgramTiming(undefined, undefined, midpoint);
  assert(
    timingInvalid.progressPercent === 18 && timingInvalid.remainingMinutes === 0,
    'LTV-13',
    'Program timing returns safe defaults for missing timestamps'
  );

  const failed = results.filter((r) => !r.passed);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} tests passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

runTests();
