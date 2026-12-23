// Browser integration tests use real authentication. A single long-lived
// API has a 20-attempt/15-minute per-IP registration/login budget, so the
// full suite must not share one process across all fixture-heavy specs.
// Run disjoint groups with fresh Playwright-managed web servers, never
// change production limits or fake successful registration responses.
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';

const require=createRequire(import.meta.url);
const cli=join(dirname(require.resolve('@playwright/test/package.json')),'cli.js');
const args=process.argv.slice(2);
function run(suite,options){
 const env={...process.env};
 if(suite)env.ARENA_BROWSER_SUITE=suite;
 console.log('[browser] '+(suite||'explicit Playwright invocation'));
 const result=spawnSync(process.execPath,[cli,'test',...options],{env,stdio:'inherit'});
 if(result.error){console.error(result.error.message);return 1;}
 return result.status??1;
}
if(args.length){
 // Preserve direct Playwright filters/options for focused developer runs.
 process.exitCode=run(undefined,args);
}else{
 const core=run('core',[]);
 const online=run('online',[]);
 const social=run('social',[]);
 // Run every group even if another fails; never mask a failed group.
 process.exitCode=core||online||social;
}
