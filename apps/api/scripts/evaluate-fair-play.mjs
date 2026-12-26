// Run the current source directly, without a build, database or stale dist files.
import { summarizeGraph } from '../src/fair-play-graph.ts';
import { defaultSeed, evaluate } from './fair-play-evaluation.mjs';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !/^\d+$/.test(args[0]))) {
  throw new Error('Usage: npm run evaluate:fair-play -- [unsigned-32-bit-seed]');
}
const seed = args.length ? Number(args[0]) : defaultSeed;
console.log(JSON.stringify(evaluate(summarizeGraph, seed), null, 2));
