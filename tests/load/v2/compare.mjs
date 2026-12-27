import {readReport, ReportError} from './report.mjs';

const notes = [
  'Comparability covers reported fields only. Machine identity, build SHA and full run duration are unknown.',
  'Gameplay HTTP requests/s is not committed moves/s. Total requests include setup.',
  'v1 statuses do not classify expected rejections versus unexpected errors. The deliberate 404 probe is excluded.',
  'Sampled peaks are observations, not guaranteed maxima. Null means unavailable.',
];

function differences(before, after) {
  return Object.keys(before).filter(key => before[key] !== after[key]);
}

function change(before, after) {
  const delta = after - before;
  const percent = before === 0 ? null : delta / before * 100;
  if (percent !== null && !Number.isFinite(percent)) throw new ReportError('Percent change out of range');
  return {delta, percent};
}

function changes(before, after) {
  const output = {};
  for (const key of Object.keys(before)) {
    if (before[key] != null && after[key] != null) output[key] = change(before[key], after[key]);
  }
  return output;
}

function compare(baseline, candidate) {
  const workloadDifferences = differences(baseline.workload, candidate.workload);
  const environmentDifferences = differences(baseline.environment, candidate.environment);
  if (baseline.synthetic !== candidate.synthetic) workloadDifferences.push('synthetic');
  if (workloadDifferences.length || environmentDifferences.length) {
    return {comparable: false, workloadDifferences, environmentDifferences};
  }

  const latency = {};
  const gaps = [];
  const operations = new Set([...Object.keys(baseline.latency), ...Object.keys(candidate.latency)]);
  for (const op of operations) {
    const a = baseline.latency[op];
    const b = candidate.latency[op];
    if (a?.samples && b?.samples) {
      latency[op] = changes(a, b);
    } else {
      if (!a?.samples) gaps.push({operation: op, run: 'baseline', reason: a ? 'no samples' : 'missing'});
      if (!b?.samples) gaps.push({operation: op, run: 'candidate', reason: b ? 'no samples' : 'missing'});
    }
  }

  const statuses = {};
  for (const code of new Set([...Object.keys(baseline.statuses), ...Object.keys(candidate.statuses)])) {
    statuses[code] = change(baseline.statuses[code] ?? 0, candidate.statuses[code] ?? 0);
  }
  return {
    comparable: true, direction: 'candidate minus baseline',
    http: changes(baseline.http, candidate.http), statuses, latency, gaps,
    sampling: baseline.sampling && candidate.sampling ? changes(baseline.sampling, candidate.sampling) : null,
  };
}

function main(files) {
  if (files.length < 1 || files.length > 2) {
    throw new ReportError('Usage: node tests/load/v2/compare.mjs <baseline.json> [candidate.json]');
  }
  const [baseline, candidate] = files.map(readReport);
  const output = {baseline, notes};
  if (candidate) {
    const comparison = compare(baseline, candidate);
    if (!comparison.comparable) {
      const fields = [...comparison.workloadDifferences, ...comparison.environmentDifferences];
      console.error('Non-comparable reports. Mismatched fields: ' + fields.join(', '));
      process.exitCode = 2;
    }
    Object.assign(output, {candidate, comparison});
  }
  console.log(JSON.stringify(output, null, 2));
}

try {
  main(process.argv.slice(2));
} catch (error) {
  const reason = error instanceof ReportError ? error.message : 'Cannot read local report';
  console.error(reason.slice(0, 512));
  process.exitCode = 1;
}
