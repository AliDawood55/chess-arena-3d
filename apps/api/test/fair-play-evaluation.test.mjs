import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { summarizeGraph } from '../dist/fair-play-graph.js';
import { defaultSeed, evaluate, generateCases, metrics } from '../scripts/fair-play-evaluation.mjs';

test('hand-counted matrix distinguishes false positive rate from false discovery rate', () => {
  const rows = [[true, true], [true, true], [true, false], [true, false],
    [false, true], [false, false], [false, false], [false, false], [false, false]];
  assert.deepEqual(metrics(rows.map(([coordinated, flagged]) => ({ coordinated, flagged }))), {
    count: 9, matrix: { tp: 2, fp: 1, fn: 2, tn: 4 },
    precision: 2 / 3, recall: 1 / 2, falsePositiveRate: 1 / 5
  });
});

test('undefined ratios stay null, measured zeros stay zero, missing labels fail', () => {
  const negative = metrics([{ coordinated: false, flagged: false }]);
  assert.equal(negative.precision, null);
  assert.equal(negative.recall, null);
  assert.equal(negative.falsePositiveRate, 0);
  const miss = metrics([{ coordinated: true, flagged: false }]);
  assert.equal(miss.recall, 0);
  assert.equal(miss.falsePositiveRate, null);
  assert.equal(metrics([]).count, 0);
  assert.throws(() => metrics([{ flagged: false }]), TypeError);
});

test('seed reproduces histories, both colors share one game ID, labels are external', () => {
  const first = seed => generateCases(seed).next().value;
  assert.deepEqual(first(0), first(0));
  assert.notDeepEqual(first(0).samples, first(1).samples);
  for (const seed of [-1, 0.1, 2 ** 32, NaN]) assert.throws(() => first(seed), RangeError);
  const { samples } = first(defaultSeed);
  for (const game of samples.get('A')) {
    assert.ok(samples.get(game.white_id).includes(game));
    assert.ok(samples.get(game.black_id).includes(game));
    assert.ok(!('coordinated' in game));
  }
});

test('each incomplete history is withheld for its intended reason', () => {
  const gaps = { rating: 0, sample: 0, neighbors: 0, history: 0 };
  for (const { id, gap, seeds, samples } of generateCases()) {
    if (!gap) continue;
    const graph = summarizeGraph(seeds, samples);
    assert.equal(graph.partial, true, id);
    assert.equal(graph.patternCount, 0, id);
    assert.equal(graph.missingRatingGames, gap === 'rating' ? 1 : 0, id);
    assert.equal(graph.missingSample, gap === 'sample', id);
    assert.equal(graph.neighborLimitReached, gap === 'neighbors', id);
    assert.equal(graph.historyLimitReached, gap === 'history', id);
    gaps[gap]++;
  }
  assert.deepEqual(gaps, { rating: 15, sample: 15, neighbors: 15, history: 15 });
});

test('synthetic v1 regression counts referrals once per graph and exposes coverage', () => {
  const result = evaluate(summarizeGraph);
  assert.equal(result.coverage, 0.94);
  assert.deepEqual(result.withheld, { count: 60, coordinated: 40, benign: 20 });
  assert.deepEqual(result.completeOnly.matrix, { tp: 93, fp: 20, fn: 67, tn: 760 });
  assert.deepEqual(result.allCases.matrix, { tp: 93, fp: 20, fn: 107, tn: 780 });
  assert.equal(result.completeOnly.recall, 93 / 160);
  assert.equal(result.allCases.recall, 93 / 200);
  assert.equal(result.allCases.precision, 93 / 113);
  assert.equal(result.allCases.falsePositiveRate, 20 / 800);
  assert.equal(result.byCohortAllCases['coordinated-cycle'].matrix.tp, 40);
  assert.equal(result.byCohortAllCases['coordinated-hub'].matrix.tp, 53);
  assert.equal(result.byCohortAllCases['benign-lookalike'].matrix.fp, 20);
  assert.equal(result.falsePositiveIds.length, 20);
  assert.equal(result.missedCompleteIds.length, 67);
});

test('changing predictions cannot change ground truth or multiply counted cases', () => {
  const all = evaluate(() => ({ partial: false, patternCount: 3 }));
  assert.deepEqual(all.allCases.matrix, { tp: 200, fp: 800, fn: 0, tn: 0 });
  assert.throws(() => evaluate(() => ({ partial: true, patternCount: 1 })), /partial referral/);
});

test('source CLI reproduces the built detector report with a custom seed', () => {
  const script = fileURLToPath(new URL('../scripts/evaluate-fair-play.mjs', import.meta.url));
  const json = execFileSync(process.execPath, ['--experimental-strip-types', script, '42']);
  assert.deepEqual(JSON.parse(json), evaluate(summarizeGraph, 42));
});
