// Download only the official, pinned Stockfish.js Lite single-threaded release.
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const tag='v19.0.2',sourceCommit='6ab3d63f7fe06d609b113f1caff2eac039542843';
const name='stockfish-19-lite-single',directory=fileURLToPath(new URL('../public/engine/stockfish-19.0.2/',import.meta.url));
const release='https://github.com/nmrugg/stockfish.js/releases/download/'+tag+'/';
const source='https://raw.githubusercontent.com/nmrugg/stockfish.js/'+sourceCommit+'/';
const hash=(bytes,algorithm='sha256')=>createHash(algorithm).update(bytes).digest('hex');
const gitBlob=bytes=>hash(Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]),'sha1');
const assets=[
 {name:name+'.js',url:release+name+'.js',size:28360,sha256:'2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c'},
 {name:name+'.wasm',url:release+name+'.wasm',size:1845971,sha256:'ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de'},
 {name:'Copying.txt',url:source+'Copying.txt',size:35821,git:'818433ecc0e094a4db1023c68b33f24344643ad8'},
 {name:'AUTHORS.txt',url:source+'AUTHORS',size:6881,git:'e2f0f2c209ace991bc24c3401268b228946b4747'},
 // Source archives are fetched by exact immutable commit, not a moving branch.
 // The archive is served for GPL source access and is never executed/extracted.
 {name:'source.tar.gz',url:'https://codeload.github.com/nmrugg/stockfish.js/tar.gz/'+sourceCommit,max:8*1024*1024,gzip:true},
 {name:'nn-61e7af4bb97d.nnue',url:'https://tests.stockfishchess.org/api/nn/nn-61e7af4bb97d.nnue',alternate:'https://github.com/official-stockfish/networks/raw/master/nn-61e7af4bb97d.nnue',max:8*1024*1024,nnue:'61e7af4bb97d'}
];
function valid(a,bytes){
 return !!bytes?.length&&bytes.length<=(a.size??a.max)&&(!a.size||bytes.length===a.size)&&
  (!a.sha256||hash(bytes)===a.sha256)&&(!a.git||gitBlob(bytes)===a.git)&&
  (!a.nnue||hash(bytes).startsWith(a.nnue))&&(!a.gzip||bytes[0]===0x1f&&bytes[1]===0x8b);
}
async function download(url,max){
 // No package lifecycle hooks or downloaded scripts run during preparation.
 const response=await fetch(url,{signal:AbortSignal.timeout(60000),redirect:'follow'});
 if(!response.ok||!response.body)throw Error('Download failed ('+response.status+'): '+url);
 if(new URL(response.url).protocol!=='https:')throw Error('Insecure release redirect');
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   total+=value.byteLength;if(total>max){await reader.cancel();throw Error('Download exceeds size limit: '+url);}
   chunks.push(Buffer.from(value));
  }
 }finally{reader.releaseLock();}
 return Buffer.concat(chunks,total);
}
async function atomic(path,bytes){
 const temp=path+'.'+randomUUID()+'.tmp';
 try{await writeFile(temp,bytes,{flag:'wx'});await rename(temp,path);}
 finally{await rm(temp,{force:true});}
}
await mkdir(directory,{recursive:true});
const manifest=[];
for(const asset of assets){
 const path=join(directory,asset.name);
 let bytes=await readFile(path).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
 if(!valid(asset,bytes)){
  let last;
  for(const url of [asset.url,asset.alternate].filter(Boolean)){
   try{
    bytes=await download(url,asset.size??asset.max);
    if(!valid(asset,bytes))throw Error('Integrity mismatch: '+asset.name);
    await atomic(path,bytes);last=null;break;
   }catch(error){last=error;}
  }
  if(last)throw last;
 }
 manifest.push({file:asset.name,bytes:bytes.length,sha256:hash(bytes)});
}
const notice=[
 'Stockfish.js 19.0.2, Stockfish 19 Lite single-threaded (unmodified engine).',
 'Copyright (C) the Stockfish developers and Stockfish.js contributors; see AUTHORS.txt.',
 'Engine licensed under GNU GPL v3 or later; see Copying.txt.',
 'Exact upstream source commit: '+sourceCommit,
 'https://github.com/nmrugg/stockfish.js/tree/'+sourceCommit,
 'Corresponding source is available from this same directory: source.tar.gz plus nn-61e7af4bb97d.nnue.',
 'Extract source.tar.gz, place the NNUE file under src/, and use the upstream build instructions.',
 'Upstream README: Emscripten 6.0.9; npm run build-single-lite. See build.js and src/emscripten/.',
 'Release: https://github.com/nmrugg/stockfish.js/releases/tag/'+tag,
 'The Arena adapter communicates via the UCI protocol in a separate worker.',
 'No warranty. This distribution uses the smaller Lite evaluation network.'
].join('\n')+'\n';
await atomic(join(directory,'NOTICE.txt'),notice);
await atomic(join(directory,'manifest.json'),JSON.stringify({version:'19.0.2',sourceCommit,assets:manifest},null,2)+'\n');
console.log('Stockfish.js 19.0.2: official executable asset hashes verified; corresponding source and license staged.');
