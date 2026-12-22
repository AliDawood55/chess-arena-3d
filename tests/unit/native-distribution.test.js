import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {nativeMode,nativePublicAssets,stripWebEngineLinks,nativeTestEntry,assertNativeChunk,verifyNativeOutput} from '../../apps/web/scripts/native-distribution.mjs';
import {ENGINE_AVAILABLE,parseUci,searchWasm} from '../../apps/web/src/wasm-engine-disabled.js';

async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'arena-native-build-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const pub=join(root,'public'),out=join(root,'dist-native');
 const write=async(root,name,bytes)=>{await mkdir(dirname(join(root,name)),{recursive:true});await writeFile(join(root,name),bytes);};
 const model=Buffer.alloc(24);model.writeUInt32LE(0x46546c67,0);model.writeUInt32LE(2,4);model.writeUInt32LE(24,8);
 const files=Object.fromEntries([...['w','b'].flatMap(c=>[...'prnbqk'].map(k=>c+k)),'board','hall'].map(k=>[k+'.glb',24]));
 await write(pub,'court.webp','fixture');
 await write(pub,'models/royal/manifest.json',JSON.stringify({theme:'royal',pieces:12,files}));
 for(const name of Object.keys(files))await write(pub,'models/royal/'+name,model);
 await write(pub,'engine/stockfish/hidden.wasm',Buffer.from([0,97,115,109]));
 await write(pub,'unexpected.txt','not public for native');
 const publicFiles=await nativePublicAssets(pub);
 for(const [name,data] of publicFiles)await write(out,name,data);
 await write(out,'index.html','<!doctype html><script src="/assets/main.js"></script>');
 await write(out,'assets/main.js','console.log("local computer play")');
 return {pub,out,write,publicFiles};
}
test('native distribution modes are exact and disabled engine never opens a worker',async()=>{
 assert.equal(nativeMode('native-bundled'),true);assert.equal(nativeMode('native-test'),true);
 assert.equal(nativeMode('native-bridge-test'),true);
 assert.equal(nativeMode('production'),false);assert.equal(nativeMode('__proto__'),false);
 assert.equal(ENGINE_AVAILABLE,false);assert.deepEqual(parseUci('a7a8n'),{from:'a7',to:'a8',promotion:'n'});
 await assert.rejects(searchWasm([], 'hard',new AbortController().signal,100,()=>{throw Error('worker must not run');}),/unavailable/);
});
test('native HTML transformation removes only the engine links and PWA manifest',()=>{
 const html='<link rel="manifest" href="/manifest.webmanifest"><footer>CHESS ARENA &middot; ROYAL EDITION &middot; <a href="/engine/a">License</a> &middot; <a href="/engine/b">Source</a> &middot; <a href="/engine/c">Network</a></footer>';
 const native=stripWebEngineLinks(html);
 assert.equal(native,'<footer>CHESS ARENA &middot; ROYAL EDITION &middot; <span>Local computer play</span></footer>');
 assert.throws(()=>stripWebEngineLinks(html+'<script src="/engine/d"></script>'),/Unexpected engine footer/);
 assert.throws(()=>stripWebEngineLinks('<footer>No expected links</footer>'),/Unexpected engine footer/);
});
test('module graph rejects actual engine adapters and executable paths, not descriptive labels',()=>{
 assert.throws(()=>assertNativeChunk({type:'chunk',fileName:'assets/app.js',code:'',modules:{'/tmp/src/wasm-engine.js':{}}}),/Engine module/);
 assert.throws(()=>assertNativeChunk({type:'chunk',fileName:'assets/app.js',code:'new Worker("/engine/test.js")',modules:{}}),/runtime marker/);
 assert.throws(()=>assertNativeChunk({type:'asset',fileName:'assets/embedded.wasm'}),/Engine payload/);
 assert.doesNotThrow(()=>assertNativeChunk({type:'chunk',fileName:'assets/app.js',code:'"Stockfish GPLv3 & source"',modules:{'/tmp/src/wasm-engine-disabled.js':{}}}));
});
test('public inventory omits all unapproved files even if a web engine has already been prepared',async t=>{
 const f=await fixture(t);
 assert.equal(f.publicFiles.size,16);
 assert.equal(f.publicFiles.has('engine/stockfish/hidden.wasm'),false);
 assert.equal(f.publicFiles.has('unexpected.txt'),false);
 assert.equal((await verifyNativeOutput(f.out,f.pub)).royalModels,14);
 await f.write(f.out,'assets/hidden.js',Buffer.from([0,97,115,109]));
 await assert.rejects(verifyNativeOutput(f.out,f.pub),/WASM binary/);
 await rm(join(f.out,'assets/hidden.js'));
 await f.write(f.out,'assets/hidden.js','fetch("/engine/payload.js")');
 await assert.rejects(verifyNativeOutput(f.out,f.pub),/Engine reference/);
 await rm(join(f.out,'assets/hidden.js'));
 await f.write(f.out,'renamed.bin','bad');
 await assert.rejects(verifyNativeOutput(f.out,f.pub),/Unexpected native payload/);
});
test('missing, altered and symlinked public files fail verification',async t=>{
 const f=await fixture(t);
 const file='models/royal/wp.glb';
 await f.write(f.out,file,'changed');
 await assert.rejects(verifyNativeOutput(f.out,f.pub),/missing or changed/);
 await rm(join(f.pub,file));
 await assert.rejects(nativePublicAssets(f.pub),{code:'ENOENT'});
 await symlink(join(f.pub,'models/royal/bp.glb'),join(f.pub,file));
 await assert.rejects(nativePublicAssets(f.pub),/Invalid public asset/);
});

test('native test HTML has one explicit composition entry, not racing account scripts',()=>{
 const main='<script type="module" src="/src/main.js"></script>',auth='<script type="module" src="/src/auth.js"></script>';
 const html=main+'\n'+auth;
 const result=nativeTestEntry(html);
 assert.match(result,/\/src\/native-entry\.js/);
 assert.doesNotMatch(result,/\/src\/(?:main|auth)\.js/);
 assert.throws(()=>nativeTestEntry(html+auth),/Unexpected native application entry points/);
 assert.throws(()=>nativeTestEntry(main),/Unexpected native application entry points/);
});
