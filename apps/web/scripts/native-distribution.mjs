// Native debug distributions are built from an explicit public inventory,
 // never by copying the ordinary web dist and deleting filename matches.
import {readFile,lstat,readdir} from 'node:fs/promises';
import {join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

export const webRoot=fileURLToPath(new URL('../',import.meta.url));
export const nativeModes=Object.freeze({'native-bundled':'dist-native','native-test':'dist-native-test','native-bridge-test':'dist-native-bridge-test','native-hybrid':'dist-native-hybrid'});
export const nativeMode=mode=>Object.hasOwn(nativeModes,mode);
const keys=[...['w','b'].flatMap(color=>[...'prnbqk'].map(piece=>color+piece)),'board','hall'];
const modelFiles=keys.map(k=>'models/royal/'+k+'.glb');
const icons=['apple-touch-icon.png','icon-192.png','icon-512.png','maskable-512.png'].map(name=>'icons/'+name);
const required=['court.webp','models/royal/manifest.json',...modelFiles];
const magic=Buffer.from([0,97,115,109]);
const forbidden=/(?:^|\/)(?:engine|stockfish[^/]*)(?:\/|$)|\.(?:wasm|nnue|tgz|tar|gz)(?:$|\.)/i;
// The words Stockfish in translations or fair-play information are not
// executable assets. Check pinned runtime paths and actual module graph
// separately, rather than claiming a string scan proves license status.
const runtimeMarker=/(?:\/engine\/|stockfish-19-lite-single|nn-61e7af4bb97d\.nnue|wasm-unsafe-eval|id name Stockfish)/i;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

async function regular(root,name,optional=false){
 const parts=name.split('/');let path=root;
 for(let i=0;i<parts.length;i++){
  path=join(path,parts[i]);
  const stat=await lstat(path).catch(error=>{if(optional&&error.code==='ENOENT')return null;throw error;});
  if(!stat)return null;
  if(stat.isSymbolicLink()||(i<parts.length-1?!stat.isDirectory():!stat.isFile()))throw Error('Invalid public asset: '+name);
 }
 return readFile(path);
}
export async function nativePublicAssets(publicRoot,mode){
 const files=new Map();
 for(const name of required)files.set(name,await regular(publicRoot,name));
 for(const name of icons){const bytes=await regular(publicRoot,name,true);if(bytes)files.set(name,bytes);}
 const manifest=JSON.parse(files.get('models/royal/manifest.json').toString('utf8'));
 if(manifest.theme!=='royal'||manifest.pieces!==12||!manifest.files||Object.keys(manifest.files).length!==14)throw Error('Expected Royal art manifest');
 for(const name of modelFiles){
  const bytes=files.get(name),file=name.split('/').at(-1);
  if(bytes.length<20||bytes.length!==manifest.files[file]||bytes.readUInt32LE(0)!==0x46546c67||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length)throw Error('Invalid Royal asset: '+file);
 }
 if(mode==='native-hybrid'){
  const catalog=JSON.parse(await readFile(join(webRoot,'../../assets/blender/shop_catalog.json'),'utf8'));
  if(catalog.length!==20||new Set(catalog.map(p=>p.id)).size!==20)throw Error('Invalid shop catalog');
  const manifest=await regular(publicRoot,'models/shop/manifest.json');
  const sizes=JSON.parse(manifest).packs;
  files.set('models/shop/manifest.json',manifest);
  for(const pack of catalog){
   if(!/^[a-z0-9-]{1,40}$/.test(pack.id))throw Error('Invalid shop id');
   for(const ext of ['glb','png']){
    const name='models/shop/'+pack.id+'.'+ext,bytes=await regular(publicRoot,name);
    if(ext==='glb'&&(bytes.length<20||bytes.length!==sizes[pack.id]||bytes.readUInt32LE(0)!==0x46546c67||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length||bytes.length>3*1024*1024))throw Error('Invalid shop model '+name);
    if(ext==='png'&&(bytes.length<24||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'))throw Error('Invalid shop image '+name);
    files.set(name,bytes);
   }
  }
 }
 return files;
}
export function stripWebEngineLinks(html){
 let removed=0;
 const result=html.replace(/\s*&middot;\s*<a\b[^>]*\bhref=["']\/engine\/[^"']+["'][^>]*>[^<]*<\/a>/gi,()=>{removed++;return '';})
 .replace(/<link\b[^>]*\brel=["']manifest["'][^>]*>/gi,'');
 if(removed!==3||/\/engine\//i.test(result))throw Error('Unexpected engine footer; review native distribution');
 return result.replace(/(<footer>CHESS ARENA &middot; ROYAL EDITION)(<\/footer>)/i,'$1 &middot; <span>Local computer play</span>$2');
}
export function assertNativeChunk(chunk){
 if(chunk.type==='chunk'){
  for(const id of Object.keys(chunk.modules||{})){
   const path=id.replace(/\\/g,'/').split('?')[0];
   if(path.endsWith('/wasm-engine.js')||/(?:^|\/)node_modules\/(?:@[^/]+\/)?stockfish[^/]*(?:\/|$)/i.test(path)||forbidden.test(path))throw Error('Engine module in native build: '+path);
  }
  if(runtimeMarker.test(chunk.code))throw Error('Engine runtime marker in native chunk: '+chunk.fileName);
 }
 if(forbidden.test(chunk.fileName))throw Error('Engine payload in native build: '+chunk.fileName);
}
// Keep web and offline entry points untouched. For native integration,
 // reject a changed/duplicated HTML entry instead of racing auth startup.
export function nativeTestEntry(html){
 const main='<script type="module" src="/src/main.js"></script>';
 const auth='<script type="module" src="/src/auth.js"></script>';
 if(html.split(main).length!==2||html.split(auth).length!==2)throw Error('Unexpected native application entry points');
 return html.replace(main,'<script type="module" src="/src/native-entry.js"></script>').replace(auth,'');
}
export function nativeDistributionPlugin(publicRoot,mode){
 return {
  name:'arena-native-engine-free',
  enforce:'post',
  transformIndexHtml: {order:'pre',handler:html=>{
   const stripped=stripWebEngineLinks(html);
   return mode==='native-test'||mode==='native-bridge-test'?nativeTestEntry(stripped):stripped;
  }},
  async generateBundle(_options,bundle){
   for(const entry of Object.values(bundle))assertNativeChunk(entry);
   for(const [fileName,source] of await nativePublicAssets(publicRoot,mode)){
    if(bundle[fileName])throw Error('Public asset collision: '+fileName);
    this.emitFile({type:'asset',fileName,source});
   }
  }
 };
}
async function walk(root,dir=root){
 const out=[];
 for(const entry of await readdir(dir,{withFileTypes:true})){
  const path=join(dir,entry.name);
  if(entry.isSymbolicLink())throw Error('Symlink in native output');
  if(entry.isDirectory())out.push(...await walk(root,path));
  else if(entry.isFile())out.push(relative(root,path).split(sep).join('/'));
  else throw Error('Unexpected native output entry');
 }
 return out;
}
export async function verifyNativeOutput(output,publicRoot,mode){
 const expected=await nativePublicAssets(publicRoot,mode);
 const files=await walk(output),found=new Set(files);
 if(!found.has('index.html')||!files.some(name=>/^assets\/[^/]+\.js$/.test(name)))throw Error('Missing application bundle');
 for(const [name,bytes] of expected){
  if(!found.has(name)||digest(await readFile(join(output,name)))!==digest(bytes))throw Error('Public asset missing or changed: '+name);
 }
 let bytes=0;
 for(const name of files){
  if(forbidden.test(name)||!expected.has(name)&&name!=='index.html'&&!/^assets\/[A-Za-z0-9_.-]+\.(?:js|css)$/.test(name))throw Error('Unexpected native payload: '+name);
  const data=await readFile(join(output,name));bytes+=data.length;
  if(data.subarray(0,4).equals(magic))throw Error('WASM binary in native output: '+name);
  if(/\.(?:js|html|css)$/.test(name)&&runtimeMarker.test(data.toString('utf8')))throw Error('Engine reference in native output: '+name);
 }
 return {files:files.length,bytes,royalModels:modelFiles.length};
}
export function nativeOutput(mode){
 if(!nativeMode(mode))throw Error('Invalid native build mode');
 return resolve(webRoot,nativeModes[mode]);
}
