import {verifyInventory} from './inventory.mjs';
import {cpSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import {execFileSync} from 'node:child_process';
import {staging,validateDist} from './profile.mjs';

if(resolve('.')!==resolve(import.meta.dirname,'..'))throw Error('Run from mobile/');
const mode=process.argv[2],target=process.argv[3];
if(!['android','ios'].includes(target)||!['bundled','remote'].includes(mode))
  throw Error('Expected bundled|remote android|ios');
const profile=mode==='remote'?{mode,origin:staging(process.env.ARENA_STAGING_ORIGIN)}:{mode};
const variant=process.argv[4]??'native-bundled';
if(!['native-bundled','native-test','native-bridge-test'].includes(variant))throw Error('Unknown profile');
if(mode==='bundled')execFileSync(process.execPath,['scripts/build-reviewed.mjs',variant],{stdio:'inherit'});
const dest=resolve('www'),src=resolve('.tools/integrated/apps/web',variant==='native-bundled'?'dist-native':'dist-'+variant);
const html=mode==='bundled'?validateDist(src):null;
if(!relative(src,dest)||!relative(src,dest).startsWith('..')||!relative(dest,src).startsWith('..'))
  throw Error('Use a separate dist directory');
rmSync(dest,{recursive:true,force:true});
mkdirSync(dest);
if(html){
  verifyInventory(src);
  cpSync(src,dest,{recursive:true});
  // Static WebViews don't receive Vite's HTTP headers. Keep the game page script policy strict.
  const policy="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; img-src 'self' data: blob:; worker-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-src 'none'; object-src 'none'";
  if(!html.includes('<head>'))throw Error('Missing head');
  writeFileSync(dest+'/index.html',html.replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="'+policy+'"><script defer src="/native-shell.js"></script>'));
  cpSync('scripts/native-shell.js',dest+'/native-shell.js');
  if(variant==='native-bridge-test'){
    writeFileSync(dest+'/index.html',readFileSync(dest+'/index.html','utf8').replace('</head>',"<style>#scene canvas{object-fit:contain}#match-screen[data-view='2d'] #scene{visibility:hidden}#match-screen[data-view='2d'] #loading{display:none}</style></head>"));
  }
  validateDist(dest);
  verifyInventory(dest);
}else{
  writeFileSync(dest+'/index.html','<!doctype html><html><head><title>Royal Arena</title></head><body>Debug profile requires the native staging view.</body></html>');
}
writeFileSync(dest+'/native-profile.json',JSON.stringify(profile));
execFileSync(process.execPath,['node_modules/@capacitor/cli/bin/capacitor','sync',target],{stdio:'inherit'});
const root=target==='android'?'android/app/src/main/assets':'ios/App/App';
const config=JSON.parse(readFileSync(root+'/capacitor.config.json'));
if(config.server.url||config.server.allowNavigation||config.server.cleartext) throw Error('Unsafe bridge configuration');
if(html){validateDist(root+'/public');verifyInventory(root+'/public');}
if(readFileSync(root+'/public/native-profile.json','utf8')!==JSON.stringify(profile))throw Error('Profile mismatch');
