import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {summarize} from '../v2/report.mjs';
import {evidence} from './evidence.mjs';

const fixture = n => JSON.parse(readFileSync(new URL('../v2/fixtures/synthetic-'+n+'.json', import.meta.url)));
const audit = raw => evidence(summarize(raw));

for (const n of [100,1000]) {
  test('synthetic '+n+' separates distinct plies, retries, setup and streams', () => {
    const result = audit(fixture(n));
    const {countedHttp: http, verifiedSequence: seq} = result;
    assert.equal(result.source, 'synthetic fixture');
    assert.equal(seq.persistedPlies, n * 4);
    assert.equal(seq.distinctAcknowledgedPlies, n * 4);
    assert.equal(seq.duplicateAcknowledgements, n / 2);
    assert.equal(seq.changedHintsChecked, 72);
    assert.equal(seq.resubscriptionsChecked, 3);
    assert.equal(http.beforeGameplay, n === 100 ? 400 : 2200);
    assert.equal(http.gameplay, n === 100 ? 1350 : 13500);
    assert.equal(http.peakClientInflight, n === 100 ? 100 : 120);
    assert.equal(result.gameplayWindow.approximateDistinctPliesPerSecond, n === 100 ? 40 : 80);
  });
}

test('keeps missing observations distinct from a sampled zero', () => {
  const raw = fixture(100);
  assert.equal(audit(raw).poolQueueSeen, false);
  raw.results.sampling.peakPoolWaiting = 1;
  assert.equal(audit(raw).poolQueueSeen, true);
  delete raw.results.sampling;
  delete raw.synthetic;
  assert.equal(audit(raw).poolQueueSeen, null);
  assert.match(audit(raw).source, /unmarked/);
});

test('rejects incompatible topology, failed integrity and missing or reassigned operations', () => {
  for (const change of [
    d => d.configuration.streamedRooms++,
    d => d.results.verified.exactHistory = false,
    d => delete d.results.latency.retry,
    d => {d.results.latency.move.samples--; d.results.latency.snapshot.samples++;},
    d => {d.results.statuses[200]--; d.results.statuses[500] = 1;},
    d => d.results.failoverAndFullRecoveryMs = 90000,
    d => d.results.gameplayElapsedMs = 0,
    d => d.results.gameplayRequestsPerSecond = 175,
  ]) {
    const raw = fixture(100);
    change(raw);
    assert.throws(() => audit(raw));
  }
});

test('accepts independently rounded elapsed time and rate without using full-run requests', () => {
  const raw = fixture(100);
  raw.results.gameplayElapsedMs = 1809;
  raw.results.gameplayRequestsPerSecond = 746.29;
  assert.equal(audit(raw).gameplayWindow.approximateDistinctPliesPerSecond, 221.12);
  raw.results.gameplayRequestsPerSecond = 740;
  assert.throws(() => audit(raw));
});

test('unrecognized fields and failed file reads cannot leak through the CLI', () => {
  const raw = fixture(100);
  raw.account = raw.results.latency.move.token = 'private-marker';
  assert.doesNotMatch(JSON.stringify(audit(raw)), /private-marker/);
  const cli = fileURLToPath(new URL('inspect.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli,'private-marker/not-a-file'], {encoding:'utf8'});
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout + result.stderr, /private-marker/);
});
