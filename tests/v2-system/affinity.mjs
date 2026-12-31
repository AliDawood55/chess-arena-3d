// Offline replay experiment. No network, sessions, database or routing changes.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Chess} from 'chess.js';
import {GameReplayCache} from '../../apps/api/src/game-replay-cache.ts';

const replicas = ['a', 'b', 'c'];
const initial = new Chess().fen();
const moves = ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8'];
const reference = new Chess();
const ledger = moves.map(san => {
  const move = reference.move(san);
  return {from_square: move.from, to_square: move.to, promotion: null, fen_after: reference.fen()};
});

// Highest random weight (rendezvous hashing). IDs are synthetic and stable.
// Removing a replica only affects the rooms for which it had the highest score.
export function preferredReplica(room, live) {
  if (!live.length) throw new RangeError('No live replica');
  let best, score;
  for (const replica of live) {
    const rank = createHash('sha256').update(JSON.stringify([room, replica])).digest('hex');
    if (best === undefined || rank > score || (rank === score && replica < best)) {
      best = replica;
      score = rank;
    }
  }
  return best;
}

function schedule(rooms, order, step, seed) {
  const ids = Array.from({length: rooms}, (_, i) => i);
  if (order === 'alternating' && step % 2 === 0) ids.reverse();
  if (order === 'shuffled') {
    // Same deterministic permutation per step for both policies.
    let state = (seed ^ Math.imul(step, 0x9e3779b9)) >>> 0;
    for (let i = rooms - 1; i > 0; i--) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const j = Math.floor((state / 2 ** 32) * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
  }
  return ids;
}

export function simulate({rooms, policy, order, seed = 61}) {
  assert.ok(Number.isInteger(rooms) && rooms >= 1 && rooms <= 500);
  assert.ok(['rotation', 'affinity'].includes(policy));
  assert.ok(['ascending', 'alternating', 'shuffled'].includes(order));
  assert.ok(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff);
  const caches = new Map(replicas.map(id => [id, new GameReplayCache()]));
  // The last published depth only accounts for work after a confirmed hit.
  // An eviction always causes a full replay even if we have a prior depth.
  const depths = new Map(replicas.map(id => [id, new Map()]));
  const previous = new Map();
  const plies = [];
  let hits = 0, replayed = 0, draws = 0;
  for (let step = 1; step <= moves.length; step++) {
    const live = step <= 4 ? replicas : replicas.slice(1);
    const row = {step, writes: {a: 0, b: 0, c: 0}, moved: 0, hits: 0, replayed: 0};
    const history = ledger.slice(0, step - 1);
    const fen = history.at(-1)?.fen_after ?? initial;
    for (const i of schedule(rooms, order, step, seed)) {
      const room = 'room-' + i;
      const id = policy === 'rotation' ? live[(i + step) % live.length] : preferredReplica(room, live);
      if (previous.has(room) && previous.get(room) !== id) row.moved++;
      previous.set(room, id);
      row.writes[id]++;
      const cache = caches.get(id);
      const before = cache.stats.hits;
      const board = cache.take(room, initial, fen, history, step);
      const hit = cache.stats.hits > before;
      const prefix = hit ? depths.get(id).get(room) : 0;
      assert.ok(prefix >= 0 && prefix <= history.length);
      row.hits += Number(hit);
      row.replayed += history.length - prefix;
      const move = board.move(moves[step - 1]);
      assert.equal(move.san, moves[step - 1]);
      assert.equal(board.fen(), ledger[step - 1].fen_after);
      const finished = step === moves.length;
      assert.equal(board.isThreefoldRepetition(), finished);
      if (finished) {
        assert.deepEqual(board.history(), moves);
        cache.forget(room);
        draws++;
      } else {
        cache.remember(room, initial, ledger.slice(0, step), board, step + 1);
        depths.get(id).set(room, step);
      }
    }
    hits += row.hits;
    replayed += row.replayed;
    plies.push(row);
  }
  const attempts = rooms * moves.length;
  const stats = [...caches.values()].map(cache => cache.stats);
  assert.equal(stats.reduce((n, s) => n + s.misses, 0), attempts - hits);
  assert.equal(draws, rooms);
  return {rooms, policy, order, seed, attempts, hits, misses: attempts - hits, replayed, draws, plies};
}
