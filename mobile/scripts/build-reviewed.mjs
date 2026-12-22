// Acceptance builds use the checked-out integrated source directly.
// No old detached tree, in-memory source patches, or ordinary web dist.
import {execFileSync} from 'node:child_process';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const mobile=fileURLToPath(new URL('../',import.meta.url));
const root=resolve(mobile,'..'),web=join(root,'apps/web');
if(resolve('.')!==resolve(mobile))throw Error('Run from mobile/');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
if(resolve(git('rev-parse','--show-toplevel'))!==root)throw Error('Expected integrated repository root');
git('diff','--quiet','HEAD','--','apps/web','apps/api','packages','assets','package.json','package-lock.json','mobile/bridge','mobile/scripts');
const modes=['native-bundled','native-test','native-bridge-test'];
if(process.argv[2]&&!modes.includes(process.argv[2]))throw Error('Unknown native build');
const {build}=await import(pathToFileURL(join(root,'node_modules/vite/dist/node/index.js')));
const {verifyNativeOutput,nativeOutput}=await import(pathToFileURL(join(web,'scripts/native-distribution.mjs')));
console.log('Acceptance source',git('rev-parse','HEAD'),git('rev-parse','HEAD^{tree}'));
process.chdir(web);
for(const mode of modes){
 if(process.argv[2]&&process.argv[2]!==mode)continue;
 await build({mode,logLevel:'error'});
 console.log(mode,await verifyNativeOutput(nativeOutput(mode),join(web,'public')));
}
