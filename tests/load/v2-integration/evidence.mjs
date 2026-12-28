// Offline only. The v1 reader already enforces the input cap, redaction,
// fixed operation names, numeric ranges and all nine integrity flags.
import {ReportError} from '../v2/report.mjs';

function check(ok, message) {
  if (!ok) throw new ReportError(message);
}

// Narrower than the general comparator. These identities are specific to
// tests/load/tournament-pressure.mjs at 49ba5da. Never infer a completed
// ledger from request totals alone or apply them to another load driver.
export function evidence(summary) {
  const {workload: w, latency, http, statuses, sampling} = summary;
  check(summary.format === 1 && summary.integrityChecksPassed === 9, 'Unverified report');
  const {syntheticAccounts: players, activeRooms: rooms, privateRooms: extra} = w;
  check(w.concurrentHttpBound === (players === 100 ? 100 : 120) &&
    w.replicasBeforeFailure === 3 && w.replicasAfterFailure === 2 &&
    w.streamedRooms === 9 && w.poolPerReplica === 6 && w.inflightLimit === 128,
    'Unexpected driver topology');

  // Initial poll, eight post-move polls and a recovery poll. A lost
  // response is simulated once per room, reusing the first command ID.
  const mix = {
    registration: 100, checkIn: 100, readiness: 100,
    createPrivate: extra, joinPrivate: extra,
    snapshot: players * 10, move: rooms * 8, retry: rooms,
  };
  for (const [op, n] of Object.entries(mix)) {
    check((latency[op]?.samples ?? 0) === n, 'Unexpected sample count for ' + op);
  }
  const total = Object.values(mix).reduce((sum,n) => sum + n, 0);
  check(http.requests === total && statuses[200] === total - extra &&
    (statuses[201] ?? 0) === extra, 'Unexpected counted HTTP results');
  const gameplay = mix.move + mix.retry + mix.snapshot - players;
  const ms = http.gameplayElapsedMs;
  const rate = http.gameplayRequestsPerSecond;
  // The driver rounds elapsed milliseconds to an integer and rate to 0.01.
  check(Number.isSafeInteger(ms) && ms > 0 &&
    rate >= gameplay * 1000 / (ms + .5) - .005 &&
    rate <= gameplay * 1000 / (ms - .5) + .005,
    'Elapsed time and gameplay throughput disagree');
  check(http.peakClientInflight > 0 && http.failoverAndFullRecoveryMs <= ms + 1,
    'Impossible client peak or recovery time');

  // A successful job proves the asserted sequence. These are derived
  // counts, not extra telemetry. Peaks may be from different instants.
  return {
    source: summary.synthetic ? 'synthetic fixture' : 'unmarked v1, verify provenance externally',
    workload: w, environment: summary.environment,
    integrityChecksPassed: summary.integrityChecksPassed,
    countedHttp: {total, beforeGameplay: total - gameplay, gameplay, statuses, mix,
      peakClientInflight: http.peakClientInflight, gameplayRequestsPerSecond: rate},
    verifiedSequence: {
      distinctAcknowledgedPlies: mix.move, persistedPlies: rooms * 8,
      duplicateAcknowledgements: mix.retry,
      changedHintsChecked: w.streamedRooms * 8,
      forcedStreamClosuresChecked: w.streamedRooms / w.replicasBeforeFailure,
      resubscriptionsChecked: w.streamedRooms / w.replicasBeforeFailure,
      intentionalReplicaLosses: 1, deliberate404OutsideHistogram: 1,
    },
    gameplayWindow: {
      elapsedMs: ms, activationBeforeWindowMs: http.activationMs,
      recoveryInsideWindowMs: http.failoverAndFullRecoveryMs,
      approximateDistinctPliesPerSecond: +(mix.move * 1000 / ms).toFixed(2),
    },
    clientHttpLatency: latency,
    sampledPeaks: sampling,
    poolQueueSeen: sampling?.peakPoolWaiting == null ? null : sampling.peakPoolWaiting > 0,
    unavailable: ['server admission-to-commit latency','isolated lock wait','SSE-only delay',
      'opponent paint','network bytes','generator CPU','replica CPU','unexpected disconnect count'],
  };
}
