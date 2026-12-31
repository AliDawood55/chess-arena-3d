import {closeSync, constants, fstatSync, openSync, readSync} from 'node:fs';

const maxBytes = 256 * 1024;
const operations = [
  'registration', 'checkIn', 'readiness', 'createPrivate', 'joinPrivate',
  'snapshot', 'move', 'retry',
];
const checks = [
  'actualTournamentRegistrationAndReadiness', 'all450Fixtures', 'oneRound50Games',
  'exactHistory', 'duplicateSuppression', 'replicaCrashRecovery',
  'tournamentResultsProvisional', 'noTournamentXpOrRankedRewards', 'threefoldRepetition',
];
const workload = [
  'syntheticAccounts', 'activeRooms', 'tournamentRooms', 'privateRooms',
  'concurrentHttpBound', 'streamedRooms', 'replicasBeforeFailure',
  'replicasAfterFailure', 'poolPerReplica', 'inflightLimit',
];
const timings = ['activationMs', 'failoverAndFullRecoveryMs', 'gameplayElapsedMs', 'gameplayRequestsPerSecond'];
const percentiles = ['p50Ms', 'p95Ms', 'p99Ms', 'maxMs'];
const peaks = [
  'peakPoolWaiting', 'peakPoolConnections', 'peakRssBytes',
  'peakSse', 'peakServerInflight', 'peakEventLoopP99Ms',
];

// Only static messages and schema keys may cross the CLI error boundary.
export class ReportError extends Error {}

function requireValid(condition, message) {
  if (!condition) throw new ReportError(message);
}

function record(value, field) {
  requireValid(value !== null && typeof value === 'object' && !Array.isArray(value), 'Invalid ' + field);
  return value;
}

function metric(value, key, integer = false) {
  requireValid(Number.isFinite(value) && value >= 0 && (!integer || Number.isSafeInteger(value)),
    'Invalid ' + key + (integer ? ' count' : ' measurement'));
  return value;
}

function configuration(profile, input) {
  const c = record(input, 'configuration');
  const load = {profile};
  for (const key of workload) load[key] = metric(c[key], key, true);
  requireValid(c.syntheticAccounts === profile && c.tournamentRooms === 50 &&
    c.activeRooms === profile / 2 && c.privateRooms === c.activeRooms - c.tournamentRooms,
    'Inconsistent profile, accounts or rooms');
  requireValid(c.streamedRooms <= c.activeRooms && c.concurrentHttpBound > 0 &&
    c.replicasAfterFailure > 0 && c.replicasBeforeFailure === c.replicasAfterFailure + 1 &&
    c.poolPerReplica > 0 && c.inflightLimit > 0, 'Invalid workload topology or limits');

  requireValid(typeof c.node === 'string' && /^v\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(c.node), 'Invalid Node version');
  const environment = {node: c.node};
  for (const key of ['availableParallelism', 'hostMemoryBytes']) {
    environment[key] = metric(c[key], key, true);
    requireValid(environment[key] > 0, 'Invalid ' + key);
  }
  return {load, environment};
}

function statuses(input, requests) {
  const counts = {};
  let total = 0;
  for (const [key, value] of Object.entries(record(input, 'statuses'))) {
    if (!/^[1-5]\d\d$/.test(key)) continue;
    counts[key] = metric(value, 'HTTP status', true);
    total += counts[key];
  }
  requireValid(total === requests, 'HTTP status counts disagree with requests');
  return counts;
}

function latency(input, requests) {
  const output = {};
  let total = 0;
  record(input, 'latency');
  for (const op of operations) {
    if (!Object.hasOwn(input, op)) continue;
    const row = record(input[op], 'latency.' + op);
    const samples = metric(row.samples, op + '.samples', true);
    total += samples;
    const summary = {samples};
    let last = 0;
    for (const key of percentiles) {
      if (!samples && row[key] == null) continue;
      const value = metric(row[key], op + '.' + key);
      requireValid(samples || value === 0, 'Nonzero latency without samples for ' + op);
      requireValid(value >= last, 'Unordered percentiles for ' + op);
      last = value;
      if (samples) summary[key] = value;
    }
    output[op] = samples ? summary : {samples, percentiles: null};
  }
  requireValid(total <= requests, 'Latency sample counts exceed requests');
  return output;
}

function sampling(input, load) {
  if (input == null) return null;
  record(input, 'sampling');
  const samples = metric(input.samples, 'sampling.samples', true);
  const output = {samples};
  for (const key of peaks) {
    const value = input[key] == null ? null : metric(input[key], key, key !== 'peakEventLoopP99Ms');
    requireValid(samples || !value, 'Nonzero peak without samples');
    output[key] = samples ? value : null;
  }
  const replicas = load.replicasBeforeFailure;
  const limits = {
    peakPoolConnections: replicas * load.poolPerReplica,
    peakServerInflight: replicas * load.inflightLimit,
    peakSse: load.streamedRooms,
  };
  for (const [key, limit] of Object.entries(limits)) {
    requireValid(output[key] === null || output[key] <= limit, key + ' exceeds workload limit');
  }
  return output;
}

export function summarize(input) {
  record(input, 'report');
  requireValid(input.format === 1, 'Unsupported format (expected 1)');
  requireValid([100, 1000].includes(input.profile), 'Unsupported profile (expected 100 or 1000)');
  const r = record(input.results, 'results');
  const verified = record(r.verified, 'integrity checks');
  for (const key of checks) {
    requireValid(verified[key] === true, 'Integrity check failed or missing: ' + key);
  }

  const {load, environment} = configuration(input.profile, input.configuration);
  const http = {};
  for (const key of timings) http[key] = metric(r[key], key);
  http.requests = metric(r.requests, 'requests', true);
  http.peakClientInflight = metric(r.peakClientInflight, 'peakClientInflight', true);
  requireValid(http.peakClientInflight <= load.concurrentHttpBound, 'Client inflight exceeds HTTP bound');

  return {
    format: 1, synthetic: input.synthetic === true ? true : null, integrityChecksPassed: checks.length,
    workload: load, environment, http, statuses: statuses(r.statuses, http.requests),
    latency: latency(r.latency, http.requests), sampling: sampling(r.sampling, load),
  };
}

export function readReport(file) {
  // Reject URLs, network shares and Windows device namespaces before opening.
  requireValid(!/^(?:[a-z][a-z0-9+.-]*:\/\/|[\\/]{2})/i.test(file), 'Expected a local file');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  let offset = 0;
  const buffer = Buffer.alloc(maxBytes + 1);
  try {
    const stat = fstatSync(fd);
    requireValid(stat.isFile(), 'Expected a regular file');
    requireValid(stat.size <= maxBytes, 'Input exceeds 256 KiB');
    // Enforce the same bound if a writer grows the file after fstat.
    while (offset < buffer.length) {
      const bytes = readSync(fd, buffer, offset, buffer.length - offset);
      if (!bytes) break;
      offset += bytes;
    }
    requireValid(offset <= maxBytes, 'Input exceeds 256 KiB');
  } finally {
    closeSync(fd);
  }
  let input;
  try {
    input = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(buffer.subarray(0, offset)));
  } catch {
    throw new ReportError('Malformed UTF-8 or JSON');
  }
  return summarize(input);
}
