import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=resolve('.tools/integrated'),web=join(root,'apps/web');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
if(git('write-tree')!=='b7d054fccc458333c5f7258b5004d91d7ad1cad4')throw Error('Reviewed integration tree required');
git('diff','--quiet');
const provider=join(root,'mobile/bridge');
mkdirSync(provider,{recursive:true});
copyFileSync('bridge/renderer-exchange.js',join(provider,'renderer-exchange.js'));
const {build}=await import(pathToFileURL(join(root,'node_modules/vite/dist/node/index.js')));
const {verifyNativeOutput,nativeOutput}=await import(pathToFileURL(join(web,'scripts/native-distribution.mjs')));
const modes=['native-bundled','native-test','native-bridge-test'];
process.chdir(web);
for(const mode of modes){
 if(process.argv[2]&&process.argv[2]!==mode)continue;
 const plugins=[{
  name:'arena-mobile-test-entry',enforce:'pre',
  transform(code,id){
   // Instrument the reviewed profiler only in the test artifact.
   if(mode==='native-bridge-test' && id.endsWith('/src/board.js'))return replace(code,"import.meta.env.MODE==='renderer-profile'","true");
   if(!id.endsWith('/src/main.js'))return;
   // Adapt the in-memory composition root. Keep a single game and the existing
   // flat-board handlers alive until Royal assets finish installing.
   code=replace(code,"if(board3d){activateBoard(board3d,false);return;}",`
    if(boardLoading)return boardLoading;
    if(board3d){activateBoard(board3d,false);return;}
    if(board!==board2d || !board)showFlat();`);
   code=replace(code,"if(!boardUnavailable)activateBoard(board3d,false);",`
    const surface=$('scene');
    if(surface.dataset.assets==='loading'){
      await new Promise(resolve=>{
        const observer=new MutationObserver(()=>{
          if(surface.dataset.assets!=='loading'){observer.disconnect();resolve();}
        });
        observer.observe(surface,{attributes:true,attributeFilter:['data-assets']});
      });
    }
    if(!boardUnavailable && playing && preferences.view==='3d' && (!isFriend()||friend.snapshot())){
      activateBoard(board3d,false);
    }else surface.hidden=true;`);
   return code;
  }
 }];
 await build({mode,plugins,logLevel:'error'});
 console.log(mode,await verifyNativeOutput(nativeOutput(mode),join(web,'public')));
}
function replace(code,needle,replacement){
 if(code.split(needle).length!==2)throw Error('Refresh reviewed entry adapter');
 return code.replace(needle,()=>replacement);
}
