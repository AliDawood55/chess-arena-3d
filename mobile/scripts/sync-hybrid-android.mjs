// Copy only a validated engine-free distribution into the debug WebView assets.
import {verifyNativeOutput,nativeOutput,webRoot} from '../../apps/web/scripts/native-distribution.mjs';
import {cpSync,mkdirSync,rmSync,renameSync} from 'node:fs';
import {join,resolve} from 'node:path';
const source=nativeOutput('native-hybrid');
const summary=await verifyNativeOutput(source,join(webRoot,'public'),'native-hybrid');
const target=resolve(import.meta.dirname,'../android/app/src/debug/assets/hybrid');
const staging=target+'.staging';
rmSync(staging,{recursive:true,force:true});mkdirSync(staging,{recursive:true});
cpSync(source,staging,{recursive:true});
await verifyNativeOutput(staging,join(webRoot,'public'),'native-hybrid');
rmSync(target,{recursive:true,force:true});renameSync(staging,target);
console.log('HYBRID_ASSETS '+JSON.stringify(summary));
