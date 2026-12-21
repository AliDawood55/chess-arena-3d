// Generate separate, fresh secrets outside Git. Output only their directory.
import {randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,realpath,writeFile,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,relative,isAbsolute,sep,join} from 'node:path';
const [parent,...extra]=process.argv.slice(2);
if(!parent||extra.length)throw Error('Usage: node apps/api/scripts/monitoring-secrets.mjs <outside-repo-directory>');
const root=await realpath(fileURLToPath(new URL('../../../',import.meta.url)));
const outside=path=>{
 const diff=relative(root,path);
 return isAbsolute(diff)||diff==='..'||diff.startsWith('..'+sep);
};
if(!outside(resolve(parent)))throw Error('Choose a directory outside the repository');
await mkdir(resolve(parent),{recursive:true,mode:0o700});
const actual=await realpath(resolve(parent));
if(!outside(actual))throw Error('Choose a directory resolving outside the repository');
const dir=await mkdtemp(join(actual,'arena-monitoring-'));
try{
 // Local Compose secrets are file bind mounts. Files must be readable by
 // the distinct non-root service UIDs; the unique parent is mode 0700.
 for(const name of ['metrics-token','grafana-password']){
  await writeFile(join(dir,name),randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o644});
 }
 console.log(dir);
}catch(error){await rm(dir,{recursive:true,force:true});throw error;}
