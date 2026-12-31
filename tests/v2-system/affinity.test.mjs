import test from 'node:test';
import assert from 'node:assert/strict';
import {preferredReplica, simulate} from './affinity.mjs';

test('stable placement ignores ordering and only reassigns affected rooms', () => {
  const live = ['a', 'b', 'c'];
  const counts = {a: 0, b: 0, c: 0};
  for (let i = 0; i < 500; i++) {
    const room = 'room-' + i;
    const owner = preferredReplica(room, live);
    counts[owner]++;
    assert.equal(preferredReplica(room, live.toReversed()), owner);
    for (const lost of live) {
      const next = preferredReplica(room, live.filter(id => id !== lost));
      if (lost === owner) assert.notEqual(next, owner);
      else assert.equal(next, owner);
    }
  }
  assert.ok(Object.values(counts).every(n => n > 0));
  assert.throws(() => preferredReplica('room-0', []), /No live replica/);
});

test('only rooms on the failed replica rebuild at ply five when everything fits', () => {
  const {plies, hits, draws, replayed} = simulate({rooms: 24, policy: 'affinity', order: 'shuffled'});
  const lost = plies[3].writes.a;
  assert.ok(lost > 0 && lost < 24);
  assert.equal(draws, 24);
  assert.deepEqual(plies.map(s => s.moved), [0, 0, 0, 0, lost, 0, 0, 0]);
  assert.deepEqual(plies.map(s => s.hits), [0, 24, 24, 24, 24 - lost, 24, 24, 24]);
  assert.equal(hits, 24 * 7 - lost);
  assert.equal(replayed, 4 * lost);
  assert.ok(plies.slice(4).every(s => s.writes.a === 0));
});

test('rotation can hit an older prefix and still replay a suffix', () => {
  const {plies, hits, misses, draws} = simulate({rooms: 6, policy: 'rotation', order: 'ascending'});
  assert.deepEqual(plies.slice(0, 4).map(s => s.hits), [0, 0, 0, 6]);
  assert.equal(plies[3].replayed, 12);
  assert.equal(hits + misses, 48);
  assert.equal(draws, 6);
});

test('repeatable shuffling and bounded caches expose eviction pressure', () => {
  const options = {rooms: 110, order: 'shuffled', policy: 'affinity', seed: 0};
  const a = simulate(options);
  assert.deepEqual(simulate(options), a);
  assert.ok(a.plies[1].hits < options.rooms);
  assert.ok(a.plies[5].hits < options.rooms);
  assert.equal(a.draws, options.rooms);
  assert.ok(a.plies.every(p => Object.values(p.writes).reduce((n, v) => n + v, 0) === options.rooms));
});

test('reject unbounded profiles or unknown schedules before replay', () => {
  for (const arg of [{rooms: 0}, {rooms: 501}, {rooms: 1.2}, {seed: -1}, {policy: 'x'}, {order: 'x'}]) {
    assert.throws(() => simulate({rooms: 5, policy: 'rotation', order: 'ascending', ...arg}));
  }
});
