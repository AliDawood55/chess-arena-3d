// Build-time gzip for public, non-personalized assets only.
import {readdir,readFile,writeFile,stat,utimes,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';

const dist=fileURLToPath(new URL('../dist/',import.meta.url));
async function list(dir,pattern,optional=false){
 const entries=await readdir(join(dist,dir),{withFileTypes:true}).catch(error=>{
  if(optional&&error.code==='ENOENT')return []; // Preserve procedural-art builds.
  throw error;
 });
 return entries.filter(e=>e.isFile()&&pattern.test(e.name)).map(e=>join(dir,e.name)).sort();
}
// /assets is reserved for Vite's generated, content-hashed build outputs.
// The GLBs/manifest are mutable and will continue to use revalidation.
const files=[
 'index.html',
 ...await list('assets',/\.(?:js|css)$/),
 ...await list('models/royal',/\.(?:glb|json)$/,true),
 ...await list('models/shop',/\.(?:glb|json)$/,true),
 'engine/stockfish-19.0.2/stockfish-19-lite-single.js',
 'engine/stockfish-19.0.2/stockfish-19-lite-single.wasm'
];
let original=0,compressed=0,count=0;
for(const name of files){
 const path=join(dist,name),out=path+'.gz';
 const bytes=await readFile(path);
 if(bytes.length<1024){await rm(out,{force:true});continue;}
 const zipped=gzipSync(bytes,{level:6});
 // Do not create a larger or marginally smaller representation.
 if(zipped.length>bytes.length*.95){await rm(out,{force:true});continue;}
 await writeFile(out,zipped);
 const {atime,mtime}=await stat(path);
 // Stable Last-Modified for both encodings of the same resource.
 await utimes(out,atime,mtime);
 original+=bytes.length;compressed+=zipped.length;count++;
 console.log('STATIC_GZIP '+JSON.stringify({file:name,originalBytes:bytes.length,gzipBytes:zipped.length}));
}
console.log('STATIC_GZIP_TOTAL '+JSON.stringify({files:count,originalBytes:original,gzipBytes:compressed,savedBytes:original-compressed}));
