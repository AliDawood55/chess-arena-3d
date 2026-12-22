import {defineConfig} from 'vite';
import {readFile} from 'node:fs/promises';
import {lstatSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {nativeMode,nativeOutput,nativeDistributionPlugin,webRoot} from './scripts/native-distribution.mjs';
import {ENGINE_WORKER} from './src/wasm-engine.js';

const proxy={'/api/v1':{target:'http://127.0.0.1:'+(process.env.ARENA_TEST_PORT||3000),changeOrigin:false}};
const headers={
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; img-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
};
// Only the dedicated, pinned worker receives permission to compile WASM.
// The page and every other script retain the original CSP.
const enginePolicy="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'none'; frame-ancestors 'none'; base-uri 'none'";
function engineHeaders(){
 const serve=directory=>async(req,res,next)=>{
  const path=(req.url||'').split('?')[0];
  if(path!==ENGINE_WORKER||!['GET','HEAD'].includes(req.method))return next();
  try{
   const bytes=await readFile(new URL('.'+ENGINE_WORKER,new URL(directory,import.meta.url)));
   res.writeHead(200,{...headers,'Content-Security-Policy':enginePolicy,'Content-Type':'text/javascript; charset=utf-8','Content-Length':bytes.length,'Cache-Control':'no-cache'});
   res.end(req.method==='HEAD'?undefined:bytes);
  }catch{res.writeHead(404,{'Content-Type':'text/plain','X-Content-Type-Options':'nosniff'});res.end('Engine unavailable');}
 };
 return {name:'arena-engine-worker-csp',configureServer(server){server.middlewares.use(serve('./public/'));},
  configurePreviewServer(server){server.middlewares.use(serve('./dist/'));}};
}
export default defineConfig(({mode,command})=>{
 if(!nativeMode(mode))return {plugins:[engineHeaders()],server:{proxy,headers},preview:{proxy,headers}};
 // Do not expose the web public/engine tree through a native-mode dev server.
 if(command!=='build')throw Error('Native distributions require an explicit build');
 const providerAliases=[];
 if(mode==='native-bridge-test'){
  // This file is owned by the native-platform branch. Do not accept an
  // arbitrary path or a runtime URL, and fail if the handoff is missing.
  const provider=fileURLToPath(new URL('../../mobile/bridge/renderer-exchange.js',import.meta.url));
  let real;
  try{if(lstatSync(provider).isFile())real=realpathSync(provider);}catch{}
  const root=realpathSync(fileURLToPath(new URL('../../',import.meta.url)));
  if(real!==join(root,'mobile','bridge','renderer-exchange.js'))throw Error('Reviewed native bridge provider is missing or not a regular repository file');
  providerAliases.push({find:'./native-exchange-provider.js',replacement:real});
 }
 return {
  publicDir:false,
  resolve:{alias:[
   ...providerAliases,
   {find:'./wasm-engine.js',replacement:fileURLToPath(new URL('./src/wasm-engine-disabled.js',import.meta.url))},
   // Once PWA is integrated, the bundled build still must not install a SW.
   {find:'./pwa.js',replacement:fileURLToPath(new URL('./src/pwa-disabled.js',import.meta.url))}
  ]},
  plugins:[nativeDistributionPlugin(join(webRoot,'public'),mode)],
  build:{outDir:nativeOutput(mode),emptyOutDir:true,sourcemap:false}
 };
});
