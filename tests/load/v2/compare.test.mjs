import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {ReportError, summarize} from './report.mjs';

const cli = fileURLToPath(new URL('./compare.mjs', import.meta.url));
const fixture = name => fileURLToPath(new URL('./fixtures/synthetic-' + name + '.json', import.meta.url));
const baseline = fixture('100');
const candidate = fixture('candidate');
const large = fixture('1000');
const canary = 'DO_NOT_PRINT_7QZD';
const fresh = () => JSON.parse(readFileSync(baseline, 'utf8'));

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), canary));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  let index = 0;
  return data => {
    const file = join(dir, ++index + '.json');
    writeFileSync(file, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
    return file;
  };
}

function invoke(code, ...args) {
  const {status, stdout, stderr, error} = spawnSync(process.execPath, [cli, ...args], {encoding: 'utf8'});
  assert.ifError(error);
  for (const stream of [stdout, stderr]) {
    assert.ok(!stream.includes(canary) && !stream.includes(cli) && !stream.includes(baseline));
  }
  assert.equal(status, code);
  if (!code) assert.equal(stderr, '');
  else assert.ok(stderr.length > 0 && stderr.length <= 512);
  if (code === 1) assert.equal(stdout, '');
  const output = stdout ? JSON.parse(stdout) : null;
  return {output, stderr};
}

test('synthetic v1 summaries preserve each profile and distinguish sampled peaks', () => {
  for (const path of [baseline, large]) {
    const {output} = invoke(0, path);
    const input = JSON.parse(readFileSync(path, 'utf8'));
    const {baseline: run, notes} = output;
    assert.equal(output.comparison, undefined);
    assert.equal(run.synthetic, true);
    assert.equal(run.integrityChecksPassed, 9);
    assert.equal(run.workload.profile, input.profile);
    const {node, availableParallelism, hostMemoryBytes, ...workload} = input.configuration;
    assert.deepEqual(run.workload, {profile: input.profile, ...workload});
    assert.deepEqual(run.environment, {node, availableParallelism, hostMemoryBytes});
    const {latency, sampling, statuses, verified, ...http} = input.results;
    assert.deepEqual(run.http, http);
    assert.deepEqual(run.latency, latency);
    assert.deepEqual(run.sampling, sampling);
    assert.deepEqual(run.statuses, statuses);
    assert.match(notes.join(' '), /build SHA.*duration.*unknown/);
    assert.match(notes.join(' '), /committed moves/);
    assert.match(notes.join(' '), /expected rejections/);
    assert.match(notes.join(' '), /not guaranteed maxima/);
  }
});

test('synthetic pair uses candidate minus baseline, per-run percentiles and null for zero baseline', () => {
  const {comparison: c} = invoke(0, baseline, candidate).output;
  assert.equal(c.comparable, true);
  assert.deepEqual(c.http.activationMs, {delta: 60, percent: 20});
  assert.deepEqual(c.http.failoverAndFullRecoveryMs, {delta: -20, percent: -10});
  assert.deepEqual(c.http.gameplayRequestsPerSecond, {delta: 33.75, percent: 25});
  assert.deepEqual(c.latency.move.p95Ms, {delta: -8, percent: -20});
  assert.deepEqual(c.latency.move.samples, {delta: 0, percent: 0});
  assert.deepEqual(c.statuses[200], {delta: 0, percent: 0});
  assert.deepEqual(c.sampling.peakPoolWaiting, {delta: 2, percent: null});
  assert.equal(c.sampling.peakEventLoopP99Ms.percent, -50);
  assert.deepEqual(c.gaps, []);
});

test('zero samples and missing operations stay unavailable in both directions', t => {
  const write = temporary(t);
  const a = fresh(), b = fresh();
  a.results.latency.retry = {samples: 0};
  delete a.results.latency.snapshot;
  delete b.results.latency.checkIn;
  b.results.sampling = {samples: 0, peakRssBytes: 0};
  const output = invoke(0, write(a), write(b)).output;
  assert.equal(output.baseline.latency.retry.percentiles, null);
  assert.equal(output.candidate.sampling.peakRssBytes, null);
  assert.deepEqual(Object.keys(output.comparison.sampling), ['samples']);
  for (const key of ['retry', 'snapshot', 'checkIn']) {
    assert.ok(!Object.hasOwn(output.comparison.latency, key));
  }
  assert.deepEqual(output.comparison.gaps, [
    {operation: 'checkIn', run: 'candidate', reason: 'missing'},
    {operation: 'retry', run: 'baseline', reason: 'no samples'},
    {operation: 'snapshot', run: 'baseline', reason: 'missing'},
  ]);
  delete b.results.sampling;
  assert.equal(invoke(0, baseline, write(b)).output.comparison.sampling, null);
});

test('missing peak is distinct from an observed zero, and new statuses retain counts', t => {
  const b = fresh();
  delete b.results.sampling.peakPoolWaiting;
  b.results.statuses = {200: 1749, 409: 1};
  const {baseline: a, candidate: run, comparison} = invoke(0, baseline, temporary(t)(b)).output;
  assert.equal(a.sampling.peakPoolWaiting, 0);
  assert.equal(run.sampling.peakPoolWaiting, null);
  assert.equal(comparison.sampling.peakPoolWaiting, undefined);
  assert.deepEqual(comparison.statuses[409], {delta: 1, percent: null});
});

test('profile, topology, limits and host differences suppress quantitative comparison', t => {
  const write = temporary(t);
  for (const [overrides, expectedWorkload, expectedEnvironment] of [
    [{replicasBeforeFailure: 4, replicasAfterFailure: 3}, ['replicasBeforeFailure', 'replicasAfterFailure'], []],
    [{poolPerReplica: 7, inflightLimit: 129}, ['poolPerReplica', 'inflightLimit'], []],
    [{streamedRooms: 10, concurrentHttpBound: 110}, ['concurrentHttpBound', 'streamedRooms'], []],
    [{node: 'v24.0.0', availableParallelism: 8, hostMemoryBytes: 4096}, [], ['node', 'availableParallelism', 'hostMemoryBytes']],
    [{poolPerReplica: 8, node: 'v22.16.0'}, ['poolPerReplica'], ['node']],
  ]) {
    const other = fresh();
    Object.assign(other.configuration, overrides);
    const {output, stderr} = invoke(2, baseline, write(other));
    assert.match(stderr, /Non-comparable/);
    assert.deepEqual(output.comparison, {
      comparable: false, workloadDifferences: expectedWorkload, environmentDifferences: expectedEnvironment,
    });
  }
  const {comparison} = invoke(2, baseline, large).output;
  assert.equal(comparison.comparable, false);
  assert.ok(comparison.workloadDifferences.includes('profile'));
  assert.equal(comparison.http, undefined);
});

test('every driver verification flag must be present and exactly true before comparison', t => {
  for (const key of Object.keys(fresh().results.verified)) {
    for (const bad of [undefined, false, 1, 'true']) {
      const input = fresh();
      input.results.verified[key] = bad;
      assert.throws(() => summarize(input), new RegExp('Integrity.*' + key));
    }
  }
  const invalid = fresh();
  invalid.results.verified.exactHistory = false;
  invalid.results.activationMs = -1;
  assert.match(invoke(1, large, temporary(t)(invalid)).stderr, /Integrity.*exactHistory/);
});

test('invalid shapes, units, nonfinite numbers, counts, limits and reversed percentiles fail closed', () => {
  for (const [path, value] of [
    ['format', 2], ['profile', 500], ['results', null], ['results.verified', []],
    ['configuration.syntheticAccounts', 101], ['configuration.privateRooms', -1],
    ['configuration.tournamentRooms', 49], ['configuration.activeRooms', 51],
    ['configuration.concurrentHttpBound', 99], ['configuration.replicasAfterFailure', 1],
    ['configuration.streamedRooms', 51], ['configuration.poolPerReplica', 0],
    ['configuration.inflightLimit', 0], ['configuration.node', '22'],
    ['configuration.hostMemoryBytes', Number.MAX_SAFE_INTEGER + 1], ['configuration.availableParallelism', 1.5],
    ['results.activationMs', '100ms'], ['results.failoverAndFullRecoveryMs', -1],
    ['results.gameplayElapsedMs', Infinity], ['results.gameplayRequestsPerSecond', NaN],
    ['results.peakClientInflight', 1.5], ['results.requests', 10], ['results.statuses.200', -1],
    ['results.latency', []], ['results.latency.move.samples', 401], ['results.latency.move.samples', -1],
    ['results.latency.move.p50Ms', 50], ['results.latency.move.p95Ms', 60],
    ['results.latency.move.maxMs', 0], ['results.latency.move.p99Ms', null],
    ['results.sampling.samples', 0], ['results.sampling.peakPoolConnections', 19],
    ['results.sampling.peakServerInflight', 385], ['results.sampling.peakSse', 10],
    ['results.sampling.peakEventLoopP99Ms', -1], ['results.sampling.peakRssBytes', 0.1],
  ]) {
    const input = fresh();
    const keys = path.split('.');
    const last = keys.pop();
    keys.reduce((obj, k) => obj[k], input)[last] = value;
    assert.throws(() => summarize(input), ReportError, path);
  }
});

test('CLI emits bounded diagnostics without private filenames, JSON fragments or stack traces', t => {
  const write = temporary(t);
  const original = JSON.stringify(fresh());
  for (const [file, reason] of [
    [write('{"' + canary + '":'), /Malformed/],
    [write(Buffer.from([0xff, 0xfe])), /Malformed/],
    [write(' '.repeat(256 * 1024 + 1)), /256 KiB/],
    [write({...fresh(), format: canary}), /Unsupported format/],
    [write(original.replace('"activationMs":300', '"activationMs":1e999')), /activationMs/],
    [write(original.replace('v22.14.0', canary)), /Node version/],
    [join(tmpdir(), canary, 'missing.json'), /Cannot read/],
    ['https://example.invalid/' + canary, /local file/],
    ['//example.invalid/' + canary, /local file/],
  ]) assert.match(invoke(1, file).stderr, reason);
  assert.match(invoke(1).stderr, /Usage/);
  assert.match(invoke(1, baseline, candidate, large).stderr, /Usage/);
});

test('allowlist drops private extras, unknown operations and prototype-like keys on both streams', t => {
  const write = temporary(t);
  const data = fresh();
  data.cookie = canary;
  data.configuration.buildSha = canary;
  data.results.verified[canary] = false;
  data.results.sampling[canary] = 12;
  data.results.latency[canary] = {samples: 1};
  data.results.latency.move.link = canary;
  data.results.statuses[canary] = 42;
  data.results.statuses.constructor = canary;
  const path = write('{"__proto__":"' + canary + '",' + JSON.stringify(data).slice(1));
  assert.deepEqual(invoke(0, path, candidate).output, invoke(0, baseline, candidate).output);
  invoke(2, path, large);
  data.results.verified.replicaCrashRecovery = canary;
  invoke(1, baseline, write(data));
  assert.equal(invoke(0, baseline, candidate).output.comparison.comparable, true);
});

test('unmarked v1 files have unknown provenance and cannot silently mix with synthetic fixtures', t => {
  const data = fresh();
  delete data.synthetic;
  const unmarked = temporary(t)(data);
  const {output} = invoke(0, unmarked, unmarked);
  assert.equal(output.baseline.synthetic, null);
  assert.equal(output.comparison.comparable, true);
  assert.deepEqual(invoke(2, unmarked, baseline).output.comparison.workloadDifferences, ['synthetic']);
});
