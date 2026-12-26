// Synthetic post-query histories. Labels describe the simulated intent,
// assigned before the detector runs. Counts are a stress mix, not prevalence.
export const defaultSeed = 20261224;
const cohorts = [
  // name, cases, coordinated, design
  ['ordinary-ranked', 540, false, 'ordinary'],
  ['reciprocal-pair', 120, false, 'pair'],
  ['near-miss', 100, false, 'near'],
  ['benign-lookalike', 20, false, 'strong'],
  ['partial-benign', 20, false, 'partial'],
  ['coordinated-cycle', 80, true, 'cycle'],
  ['coordinated-hub', 80, true, 'hub'],
  ['partial-coordinated', 40, true, 'partial']
];

function randomInt(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError('Expected an unsigned 32-bit seed');
  }
  let state = seed;
  return limit => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
}

const cycle = [['A', 'B'], ['B', 'C'], ['C', 'A']];
const hub = [['B', 'A'], ['C', 'A'], ['D', 'A']];
const players = ['A', 'B', 'C', 'D'];

function history(design, index, draw) {
  const games = [];
  function play(loser, winner, plies, reason = 'resign') {
    const whiteWins = draw(2) === 1;
    const loss = -(8 + draw(17)), gain = 8 + draw(17);
    games.push({
      id: String(games.length + 1), active: true, reason, plies,
      white_id: whiteWins ? winner : loser, black_id: whiteWins ? loser : winner,
      result: whiteWins ? '1-0' : '0-1',
      white_delta: whiteWins ? gain : loss, black_delta: whiteWins ? loss : gain
    });
  }

  // Vary both the number and timing of coordinated games. Some will
  // resemble ordinary games in the observed history.
  if (design === 'pair') {
    for (let i = 0; i < 3; i++) {
      play('A', 'B', 2);
      play('B', 'A', 2);
    }
  } else if (design !== 'ordinary') {
    const variable = design === 'cycle' || design === 'hub';
    const variant = design === 'partial' ? Math.floor(index / 4) : index;
    const useCycle = variable ? design === 'cycle' : variant % 2 === 1;
    const route = useCycle ? cycle : hub;
    for (const [edge, [from, to]] of route.entries()) {
      const repeats = variable ? 2 + draw(3) : 2;
      for (let i = 0; i < repeats; i++) {
        const late = design === 'near' && edge === 2 && i === 1;
        play(from, to, late ? 5 : 1 + draw(variable ? 5 : 4));
      }
    }
  }

  const background = 8 + draw(17);
  for (let i = 0; i < background; i++) {
    const a = draw(4), b = (a + 1 + draw(3)) % 4;
    if (design === 'ordinary' && draw(5) === 0) {
      play(players[a], players[b], 1 + draw(4));
    } else {
      play(players[a], players[b], 10 + draw(60), draw(2) ? 'checkmate' : 'timeout');
    }
  }

  // Each partial case has one known source of missing coverage.
  const gap = design === 'partial'
    ? ['rating', 'sample', 'neighbors', 'history'][index % 4] : null;
  if (gap === 'rating') games[0].black_delta = null;
  if (gap === 'neighbors') {
    for (let i = 0; i < 9; i++) play('A', 'X' + i, 2);
  }
  if (gap === 'history') {
    for (let i = 0; i < 101; i++) play('A', 'D', 28, 'checkmate');
  }

  // Newest first. The same game ID occurs at both endpoints.
  const samples = new Map(players.map(id => [id, []]));
  for (const game of games) {
    for (const id of [game.white_id, game.black_id]) {
      if (!samples.has(id)) samples.set(id, []);
      const rows = samples.get(id);
      if (rows.length < 101) rows.push(game);
    }
  }
  if (gap === 'sample') samples.delete('C');
  return { seeds: ['A', 'B'], samples, gap };
}

export function* generateCases(seed = defaultSeed) {
  const draw = randomInt(seed);
  for (const [cohort, count, coordinated, design] of cohorts) {
    for (let i = 0; i < count; i++) {
      yield { id: cohort + '/' + i, cohort, coordinated, ...history(design, i, draw) };
    }
  }
}

const ratio = (a, b) => b === 0 ? null : a / b;

export function metrics(rows) {
  const matrix = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const { coordinated, flagged } of rows) {
    if (typeof coordinated !== 'boolean' || typeof flagged !== 'boolean') {
      throw new TypeError('Each case needs a boolean label and prediction');
    }
    if (coordinated) matrix[flagged ? 'tp' : 'fn']++;
    else matrix[flagged ? 'fp' : 'tn']++;
  }
  const { tp, fp, fn, tn } = matrix;
  return {
    count: tp + fp + fn + tn, matrix,
    precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn),
    falsePositiveRate: ratio(fp, fp + tn)
  };
}

// One decision per inspected neighborhood, even with multiple patterns.
// Both views use the same prediction. Partial histories represent abstentions
// in the complete-only view and no referral in the all-cases view.
export function evaluate(summarizeGraph, seed = defaultSeed) {
  const rows = [];
  for (const { id, cohort, coordinated, seeds, samples } of generateCases(seed)) {
    const graph = summarizeGraph(seeds, samples);
    const flagged = graph.patternCount > 0;
    if (graph.partial && flagged) throw new Error('Unexpected partial referral in ' + id);
    rows.push({ id, cohort, coordinated, flagged, partial: graph.partial });
  }
  const complete = rows.filter(row => !row.partial);
  const withheld = rows.filter(row => row.partial);
  return {
    dataset: 'synthetic-ranked-v1', seed, unit: 'anchor-neighborhood',
    decision: 'patternCount > 0', coverage: ratio(complete.length, rows.length),
    withheld: {
      count: withheld.length,
      coordinated: withheld.filter(row => row.coordinated).length,
      benign: withheld.filter(row => !row.coordinated).length
    },
    completeOnly: metrics(complete),
    allCases: metrics(rows),
    byCohortAllCases: Object.fromEntries(cohorts.map(([name]) =>
      [name, metrics(rows.filter(row => row.cohort === name))])),
    falsePositiveIds: rows.filter(row => !row.coordinated && row.flagged).map(row => row.id),
    missedCompleteIds: complete.filter(row => row.coordinated && !row.flagged).map(row => row.id)
  };
}
