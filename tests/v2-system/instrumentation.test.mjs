// Opt-in deterministic contract tests. These samples are synthetic, not load.
import test from 'node:test';
import assert from 'node:assert/strict';
import {GameTimings, enableTimings, disableTimings, gameTimings, admitted}
  from '../../apps/api/src/game-timings.ts';
import {visitReport, networkLedger} from '../v2-browser/metrics.mjs';

function scalar(text, name) {
  const lines = text.split('\n').filter(line => line.startsWith(name+' '));
  assert.equal(lines.length, 1, name);
  return Number(lines[0].slice(name.length+1));
}

test('the paired probe can read the private exporter with its actual stage names and units', () => {
  let now = 0;
  const meter = new GameTimings(() => now);
  for (const stage of ['admission','pool','lock_query','history','replay','rules','commit']) {
    const finish = meter.start(stage);
    now += 4;
    finish();
  }
  const delivered = meter.start('delivery');
  const drained = meter.start('queue');
  now += 2;
  drained();
  now += 6;
  delivered();
  meter.history([{san:'sensitive-marker'}]);
  meter.cache(false);
  meter.cache(true);
  const text = meter.snapshot();
  const observed = {};
  for (const [,stage,count] of text.matchAll(/^arena_game_stage_seconds_count\{stage="([a-z_]+)"\} (\d+)$/gm)) {
    const sum = scalar(text, 'arena_game_stage_seconds_sum{stage="'+stage+'"}');
    observed[stage] = 1000 * sum / Number(count);
  }
  assert.deepEqual(observed, {admission:4,pool:4,lock_query:4,history:4,replay:4,rules:4,commit:4,queue:2,delivery:8});
  assert.equal(scalar(text,'arena_game_history_rows_total'), 1);
  assert.ok(scalar(text,'arena_game_history_json_bytes_total')>0);
  assert.equal(scalar(text,'arena_game_replay_hits_total'), 1);
  assert.equal(scalar(text,'arena_game_replay_misses_total'), 1);
  assert.equal(scalar(text,'arena_game_measurement_errors_total'), 0);
  assert.ok(scalar(text,'arena_game_process_cpu_seconds_total') >= 0);
  assert.doesNotMatch(text,/sensitive-marker/);
});

test('in-flight completion from an old replica never counts against the restarted one', () => {
  const instance = {};
  const request = {};
  const old = enableTimings(instance);
  try {
    old.admission(request);
    const end = old.start('commit');
    disableTimings(instance);
    assert.equal(gameTimings(instance), undefined);
    const fresh = enableTimings(instance);
    end();
    admitted(request);
    for (const stage of ['admission','commit']) {
      const name = 'arena_game_stage_seconds_count{stage="'+stage+'"}';
      assert.equal(scalar(old.snapshot(),name),1);
      assert.equal(scalar(fresh.snapshot(),name),0);
    }
  } finally { disableTimings(instance); }
});

test('selection network window does not inherit lobby reads or hide an optional reopen fetch', () => {
  const origin = 'http://127.0.0.1:8080';
  const ledger = networkLedger(origin);
  for (const [id,ms,route] of [['a',10,'me'],['b',805,'shop/catalog']]) {
    ledger.start({requestId:id,timestamp:1+ms/1000,request:{
      method:'GET',url:origin+'/api/v1/'+route+'?token=sensitive-marker',
    }});
    ledger.response({requestId:id,response:{status:id==='a'?401:200}});
    ledger.finish({requestId:id,encodedDataLength:152});
  }
  const marks = {home:32,play:100,boardFrame:146,select:600,selectedFrame:637,
    back:800,reopenedFrame:846,end:1010};
  const visit = visitReport(ledger.snapshot(1),marks,'2d','2d',0,100);
  assert.equal(visit.phases.selection.totals.apiRequests,0);
  assert.equal(visit.phases.reopen.totals.optionalApi,1);
  assert.equal(visit.traffic.totals.guest401,1);
  assert.equal(visit.traffic.totals.requests,2);
  assert.equal(visit.timing.inputToSelectionMs,37);
  assert.doesNotMatch(JSON.stringify(visit),/sensitive-marker|127\.0\.0\.1/);
});
