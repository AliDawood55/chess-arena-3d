import {releaseIssues} from './profile.mjs';
for (const issue of releaseIssues('www')) console.error(issue);
process.exitCode=1;
