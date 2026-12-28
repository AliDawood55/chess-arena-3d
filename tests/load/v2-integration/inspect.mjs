import {readReport, ReportError} from '../v2/report.mjs';
import {evidence} from './evidence.mjs';

try {
  if (process.argv.length !== 3) throw new ReportError('Expected one tournament-pressure.json');
  const result = evidence(readReport(process.argv[2]));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof ReportError ? error.message : 'Cannot read local pressure report');
  process.exitCode = 1;
}
