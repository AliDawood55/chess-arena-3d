import {verifyInventory} from './inventory.mjs';
import {releaseIssues} from './profile.mjs';
verifyInventory('www');
for (const issue of releaseIssues('www')) console.error(issue);
process.exitCode=1;
