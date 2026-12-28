// Run with node --experimental-strip-types from the repository root.
import {simulate} from '../../v2-system/affinity.mjs';

const results = [];
for (const rooms of [50, 500]) {
  for (const order of ['ascending', 'alternating', 'shuffled']) {
    for (const policy of ['rotation', 'affinity']) {
      results.push(simulate({rooms, order, policy, seed: 61}));
    }
  }
}
console.log(JSON.stringify({
  experiment: 'v2-01e-offline-replay', synthetic: true, node: process.version,
  replicas: ['a', 'b', 'c'], removedAfterPly4: 'a', results,
}, null, 2));
