// Check actual HTTP response bytes, not fetch's automatically decoded body.
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {gunzipSync} from 'node:zlib';
import {readFile,readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

if(process.env.ARENA_DISPOSABLE_STACK!=='1')throw Error('Requires isolated distributed staging');
const origin='http://127.0.0.1:8080';
const dist='apps/web/dist';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function get(path,headers={}){
 return new Promise((resolve,reject)=>{
  const req=request(origin+path,{headers,method:'GET'},res=>{
   const chunks=[];let size=0;
   res.on('data',chunk=>{
    size+=chunk.length;
    if(size>16*1024*1024){res.destroy(Error('Response too large'));return;}
    chunks.push(chunk);
   });
   res.on('error',reject);
   res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
  });
  req.setTimeout(15000,()=>req.destroy(Error('Static request timed out')));
  req.on('error',reject);req.end();
 });
}
const immutable=/\bimmutable\b/;
const publicCsp=/'frame-ancestors'|frame-ancestors 'none'/;
const html=await get('/',{'Accept-Encoding':'identity'});
assert.equal(html.status,200);assert.match(html.headers['cache-control'],/no-cache/);
assert.doesNotMatch(html.headers['cache-control'],immutable);
assert.match(html.headers['content-security-policy'],publicCsp);
assert.doesNotMatch(html.headers['content-security-policy'],/wasm-unsafe-eval/);
assert.equal(html.headers['x-content-type-options'],'nosniff');
const entry=html.body.toString().match(/<script[^>]+src="(\/assets\/[^"]+[.]js)"/)?.[1];
const css=html.body.toString().match(/<link[^>]+href="(\/assets\/[^"]+[.]css)"/)?.[1];
assert.ok(entry&&css,'Expected production bundle URLs');
const bundleFiles=await readdir(join(dist,'assets'));
const board=bundleFiles.find(name=>/^board-.*[.]js$/.test(name));
assert.ok(board,'Expected deferred board chunk');
const paths=[entry,css,'/assets/'+board,'/manifest.webmanifest','/sw.js','/icons/icon-192.png','/icons/icon-512.png','/icons/maskable-512.png','/icons/apple-touch-icon.png','/engine/stockfish-19.0.2/stockfish-19-lite-single.js','/engine/stockfish-19.0.2/stockfish-19-lite-single.wasm','/models/royal/board.glb','/models/royal/hall.glb','/models/royal/manifest.json','/index.html'];
const samples=[];
for(const path of paths){
 const original=await readFile(join(dist,path.slice(1)));
 const plain=await get(path,{'Accept-Encoding':'identity'});
 const offered=await get(path,{'Accept-Encoding':'gzip'});
 assert.equal(plain.status,200,path);assert.equal(offered.status,200,path);
 assert.equal(plain.headers['content-encoding'],undefined,path);
 assert.equal(hash(plain.body),hash(original),path);
 const hasSidecar=await stat(join(dist,path.slice(1)+'.gz')).then(s=>s.isFile()).catch(e=>{if(e.code==='ENOENT')return false;throw e;});
 if(hasSidecar){
  assert.equal(offered.headers['content-encoding'],'gzip',path);
  assert.match(offered.headers.vary||'',/Accept-Encoding/i,path);
  assert.match(plain.headers.vary||'',/Accept-Encoding/i,path);
  assert.equal(hash(gunzipSync(offered.body)),hash(original),path);
  assert.ok(offered.body.length<plain.body.length,path);
  const denied=await get(path,{'Accept-Encoding':'gzip;q=0, identity;q=1'});
  assert.equal(denied.status,200,path);assert.equal(denied.headers['content-encoding'],undefined,path);
  assert.equal(hash(denied.body),hash(original),path);
  samples.push({path,identityBytes:plain.body.length,gzipBytes:offered.body.length});
 }else{
  assert.equal(offered.headers['content-encoding'],undefined,path);
  assert.equal(hash(offered.body),hash(original),path);
 }
 const pinned=path.startsWith('/assets/')||path.startsWith('/engine/');
 if(pinned){
  assert.match(plain.headers['cache-control'],immutable,path);
  assert.match(offered.headers['cache-control'],immutable,path);
 }else{
  assert.equal(plain.headers['cache-control'],'no-cache',path);
  assert.equal(offered.headers['cache-control'],'no-cache',path);
 }
 assert.equal(offered.headers['x-content-type-options'],'nosniff',path);
 assert.match(offered.headers['content-security-policy'],/frame-ancestors 'none'/,path);
 if(path.endsWith('stockfish-19-lite-single.js'))assert.match(offered.headers['content-security-policy'],/'wasm-unsafe-eval'/);
 else assert.doesNotMatch(offered.headers['content-security-policy'],/wasm-unsafe-eval/);
 assert.doesNotMatch(offered.headers['content-security-policy'],/'unsafe-eval'/);
 assert.ok(plain.headers.etag,path);
 const fresh=await get(path,{'Accept-Encoding':'identity','If-None-Match':plain.headers.etag});
 assert.equal(fresh.status,304,path);assert.equal(fresh.body.length,0,path);
 if(pinned)assert.match(fresh.headers['cache-control'],immutable,path);
 else assert.equal(fresh.headers['cache-control'],'no-cache',path);
}
for(const path of [entry,css,'/assets/'+board])assert.ok(samples.some(s=>s.path===path),'Expected precompressed JS/CSS: '+path);
for(const path of ['/assets/missing-AbCd1234.js','/engine/stockfish-19.0.2/missing.wasm','/icons/missing.png',entry+'.gz']){
 const missing=await get(path,{'Accept-Encoding':'gzip'});
 assert.equal(missing.status,404,path);
 assert.equal(missing.headers['cache-control'],'no-store',path);
}
const manifest=await get('/manifest.webmanifest');
assert.match(manifest.headers['content-type'],/^application\/manifest\+json/);
assert.equal(JSON.parse(manifest.body).display,'standalone');
const worker=await get('/sw.js');
assert.match(worker.headers['content-type'],/^(?:text|application)\/javascript/);
assert.equal(worker.headers['cache-control'],'no-cache');
const api=await get('/api/v1/ready',{'Accept-Encoding':'gzip'});
assert.equal(api.status,200);
assert.match(api.headers['cache-control'],/no-store/);
assert.doesNotMatch(api.headers['cache-control'],immutable);
assert.equal(api.headers['content-encoding'],undefined);
const source=await get('/engine/stockfish-19.0.2/source.tar.gz',{'Accept-Encoding':'gzip'});
assert.equal(source.status,200);
assert.equal(source.headers['content-encoding'],undefined);
assert.deepEqual([...source.body.subarray(0,2)],[31,139]);
const identityBytes=samples.reduce((n,s)=>n+s.identityBytes,0),gzipBytes=samples.reduce((n,s)=>n+s.gzipBytes,0);
console.log('STATIC_DELIVERY_SMOKE '+JSON.stringify({samples,identityBytes,gzipBytes,savedBytes:identityBytes-gzipBytes,immutable:true,mutableRevalidation:true,errorNoStore:true,apiUncompressed:true,scopedCsp:true}));
