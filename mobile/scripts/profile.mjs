import {readFileSync,statSync,lstatSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {isIP} from 'node:net';

export function staging(input) {
  // Explicit root origin only. Reject credentials, wildcards, ports and URL normalization tricks.
  if (!/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\/?$/.test(input))
    throw Error('Set ARENA_STAGING_ORIGIN to an approved HTTPS domain root');
  const url=new URL(input);
  if (isIP(url.hostname)||url.hostname.endsWith('.localhost')||url.hostname.endsWith('.local'))
    throw Error('Invalid staging host');
  return url.origin;
}

export function validateDist(dir) {
  const files=readdirSync(dir,{recursive:true});
  for (const name of files) if(lstatSync(join(dir,name)).isSymbolicLink()) throw Error('Linked asset');
  const html=readFileSync(join(dir,'index.html'),'utf8');
  const refs=[...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(m=>m[1]);
  if(!refs.some(x=>x.endsWith('.js')))throw Error('Missing .js');
  if(!refs.some(x=>x.endsWith('.css'))&&!files.some(f=>/^assets[\\/][\w.-]+[.]css$/.test(f)&&statSync(join(dir,f)).size))throw Error('Missing .css');
  for(const ref of refs) {
    if((ref!=='/native-shell.js'&&!/^\/?assets\/[\w.-]+$/.test(ref))||!statSync(join(dir,ref)).size) throw Error('Invalid web asset');
  }
  for(const model of ['board','hall',...['b','w'].flatMap(c=>Array.from('kqrbnp',p=>c+p))]){
    const bytes=readFileSync(join(dir,'models/royal',model+'.glb'));
    if(bytes.toString('ascii',0,4)!=='glTF'||bytes.readUInt32LE(4)!==2||bytes.readUInt32LE(8)!==bytes.length)
      throw Error('Invalid GLB '+model);
  }
  if(!statSync(join(dir,'court.webp')).size) throw Error('Missing court');
  return html;
}

export function releaseIssues(dir){
  const issues=['Bundled authentication and API verification pending','Engine and GPL review pending'];
  const files=readdirSync(dir,{recursive:true});
  if(files.some(p=>/stockfish|\.wasm|\.nnue|(^|[\\/])engine([\\/]|$)/i.test(p))) issues.push('Engine payload detected');
  const profile=JSON.parse(readFileSync(join(dir,'native-profile.json'),'utf8'));
  if(profile.mode!=='bundled'||profile.origin)issues.push('Remote profile forbidden');
  return issues;
}
