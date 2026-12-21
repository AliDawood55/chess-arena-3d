// Local-only delivery adapter for account recovery development. Never
// return a bearer proof through an HTTP route or write it to application logs.
import {ServiceUnavailableException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {lstat,realpath,open,rm} from 'node:fs/promises';
import {isAbsolute,relative,sep,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {config} from './config.js';

export type ChallengePurpose='verify_email'|'reset_password';
export type AccountMessage={recipient:string;purpose:ChallengePurpose;token:string;expiresAt:string};
const root=fileURLToPath(new URL('../../../',import.meta.url));
const unavailable=()=>new ServiceUnavailableException('Account email delivery unavailable');

export class LocalAccountMail {
 private readonly configured=process.env.ARENA_LOCAL_MAIL_DIR;
 constructor(){
  if(this.configured!==undefined){
   if(!['development','test'].includes(process.env.NODE_ENV||'')||!isAbsolute(this.configured)){
    throw Error('ARENA_LOCAL_MAIL_DIR requires an absolute path and development/test mode');
   }
  }
 }
 async directory(){
  if(!this.configured||!['development','test'].includes(process.env.NODE_ENV||''))throw unavailable();
  try{
   const st=await lstat(this.configured);
   if(!st.isDirectory())throw Error('Expected private directory');
   // POSIX: owner-only access and process ownership. Windows ACLs need
   // operator review; POSIX mode bits do not establish Windows privacy.
   if(process.platform!=='win32'&&((st.mode&0o077)!==0||st.uid!==process.getuid?.()))throw Error('Unsafe mailbox permissions');
   const directory=await realpath(this.configured),repo=await realpath(root);
   const diff=relative(repo,directory);
   if(diff===''||(!isAbsolute(diff)&&diff!=='..'&&!diff.startsWith('..'+sep)))throw Error('Mailbox inside repository');
   return directory;
  }catch{throw unavailable();}
 }
 async send(directory:string,message:AccountMessage){
  const action=message.purpose==='verify_email'?'verify-email':'reset-password';
  // Canonical configured origin, never Host or forwarded request headers.
  // A fragment avoids putting the proof into an HTTP request URL.
  const link=new URL('/#'+action+'='+message.token,config().appOrigin).href;
  const path=join(directory,randomUUID()+'.json');
  let handle:Awaited<ReturnType<typeof open>>|undefined;
  let created=false;
  try{
   handle=await open(path,'wx',0o600);created=true;
   await handle.writeFile(JSON.stringify({...message,link},null,2)+'\n','utf8');
   await handle.close();handle=undefined;
  }catch{
   if(handle)await handle.close().catch(()=>{});
   if(created)await rm(path,{force:true}).catch(()=>{});
   throw unavailable();
  }
 }
}
