import {BadRequestException,ConflictException,Controller,Get,HttpCode,HttpException,Injectable,Param,Post,Body,Req,Res,ServiceUnavailableException,UnauthorizedException} from '@nestjs/common';
import type {Request,Response,CookieOptions} from 'express';
import {createHash,randomBytes} from 'node:crypto';
import {Accounts} from './accounts.js';
import {Database} from './database.js';
import {Games} from './games.js';
import {config,SESSION_MS} from './config.js';
import {consume} from './http.js';
import {authorizationUrl,exchangeIdentity,isProvider,providerConfig,type Provider} from './social-providers.js';

const secret=()=>randomBytes(32).toString('hex');
const valid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
type Mode='login'|'link'|'delete'|'photo';
type Attempt={provider:Provider;mode:Mode;verifier:string;nonce:string;session_hash:string|null;link_user_id:string|null};
type Start={url:string;browser:string};

function cookie(req:Request,name:string){
 const values=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
 return values.length===1?values[0].slice(name.length+1):null;
}
function tokenHash(token:string|null){return valid(token)?hash(token):null;}

@Injectable()
export class SocialAuth {
 private readonly settings=config();
 constructor(private readonly db:Database,private readonly accounts:Accounts){}
 providers(){return {google:!!providerConfig('google',this.settings.appOrigin),facebook:!!providerConfig('facebook',this.settings.appOrigin)};}
 private async budget(ip:string,phase:string){
  if(!await consume(this.db,'social:'+phase+':'+ip,20,900))throw new HttpException('Too many attempts. Try again later.',429);
 }
 async start(provider:unknown,input:unknown,session:string|null,ip:string):Promise<Start>{
  if(!isProvider(provider))throw new BadRequestException('Unknown sign-in provider');
  const c=providerConfig(provider,this.settings.appOrigin);
  if(!c)throw new ServiceUnavailableException('Social sign-in is not configured');
  if(!input||typeof input!=='object'||Array.isArray(input))throw new BadRequestException('Invalid social request');
  const data=input as Record<string,unknown>,mode=data.mode;
  if((mode!=='login'&&mode!=='link'&&mode!=='delete'&&mode!=='photo')||
   (mode==='delete'?(Object.keys(data).length!==2||data.confirm!=='DELETE'):Object.keys(data).length!==1))throw new BadRequestException('Invalid social request');
  await this.budget(ip,'start');
  let current:{id:string}|null=null;
  if(session){
   try{current=await this.accounts.me(session);}catch(e){if(!(e instanceof UnauthorizedException))throw e;}
  }
  if(mode==='login'&&current)throw new ConflictException('Sign out or link the provider from your profile');
  if(mode!=='login'&&!current)throw new UnauthorizedException('Sign in first');
  if(mode==='photo'&&provider!=='facebook')throw new BadRequestException('Unknown photo provider');
  if(mode==='delete'||mode==='photo'){
   const identities=await this.accounts.socialProfile(session);
   if(!identities.identities.some(i=>i.provider===provider))throw new ConflictException('Connect this sign-in provider first');
  }
  const state=secret(),browser=secret(),verifier=randomBytes(48).toString('base64url'),nonce=secret();
  await this.db.pool.query('DELETE FROM social_login_attempts WHERE expires_at<=now()');
  await this.db.pool.query(`INSERT INTO social_login_attempts(state_hash,browser_hash,provider,mode,verifier,nonce,session_hash,link_user_id,expires_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '10 minutes')`,[hash(state),hash(browser),provider,mode,verifier,nonce,tokenHash(session),current?.id??null]);
  return {url:authorizationUrl(c,{state,verifier,nonce},mode!=='delete'&&mode!=='photo'),browser};
 }
 async finish(provider:unknown,query:Request['query'],browser:string|null,session:string|null,ip:string,
   erase:(userId:string,provider:Provider,subject:string,session:string|null)=>Promise<void>){
  if(!isProvider(provider)||!valid(query.state)||!valid(browser))throw new BadRequestException('Invalid or expired social sign-in');
  await this.budget(ip,'callback');
  // Atomic consumption is shared across replicas. A wrong browser/provider
  // cannot burn another browser's state. The session must still be the same.
  const {rows}=await this.db.pool.query<Attempt>(`DELETE FROM social_login_attempts
   WHERE state_hash=$1 AND browser_hash=$2 AND provider=$3 AND expires_at>clock_timestamp()
    AND session_hash IS NOT DISTINCT FROM $4::char(64) RETURNING *`,[hash(query.state),hash(browser),provider,tokenHash(session)]);
  const a=rows[0];
  if(!a)throw new BadRequestException('Invalid or expired social sign-in');
  if(query.error!==undefined||typeof query.code!=='string')return {status:'cancelled' as const};
  const c=providerConfig(provider,this.settings.appOrigin);
  if(!c)throw new ServiceUnavailableException('Social sign-in is not configured');
  const identity=await exchangeIdentity(c,query.code,{state:query.state,verifier:a.verifier,nonce:a.nonce},fetch,a.mode==='login'||a.mode==='link',a.mode==='login'||a.mode==='link'||a.mode==='photo');
  if(a.mode==='photo'){
   if(!a.link_user_id)throw new UnauthorizedException('Sign in first');
   const saved=await this.accounts.importFacebookPhoto(identity,session,a.link_user_id);
   return {status:saved?'photo-saved' as const:'photo-unavailable' as const};
  }
  if(a.mode==='delete'){
   if(!a.link_user_id)throw new UnauthorizedException('Sign in first');
   await erase(a.link_user_id,identity.provider,identity.subject,session);
   return {status:'deleted' as const};
  }
  const result=await this.accounts.socialAuthenticate(identity,session,a.link_user_id);
  return {status:a.mode==='link'?'linked' as const:'success' as const,token:result.token};
 }
}

@Controller()
export class SocialController {
 private readonly settings=config();
 private readonly flowName=this.settings.production?'__Secure-arena_social':'arena_social';
 constructor(private readonly social:SocialAuth,private readonly accounts:Accounts,private readonly games:Games){}
 private session(req:Request){return cookie(req,this.settings.cookieName);}
 private ip(req:Request){return req.ip||req.socket.remoteAddress||'unknown';}
 private flowCookie():CookieOptions{return {httpOnly:true,sameSite:'lax',secure:this.settings.production,path:'/api/v1/auth/social'};}
 private sessionCookie():CookieOptions{return {httpOnly:true,sameSite:'lax',secure:this.settings.production,path:'/'};}
 @Get('auth/social/providers') providers(){return this.social.providers();}
 @Get('me/social') profile(@Req() req:Request){return this.accounts.socialProfile(this.session(req));}
 @Post('me/social/hide-friends') @HttpCode(204)
 async hideFriends(@Req() req:Request){await this.accounts.hideSocialFriends(this.session(req));}
 @Post('auth/social/:provider/start') @HttpCode(200)
 async start(@Param('provider') provider:string,@Body() body:unknown,@Req() req:Request,@Res({passthrough:true}) res:Response){
  const result=await this.social.start(provider,body,this.session(req),this.ip(req));
  res.cookie(this.flowName,result.browser,{...this.flowCookie(),maxAge:600000});
  return {url:result.url};
 }
 @Get('auth/social/:provider/callback')
 async callback(@Param('provider') provider:string,@Req() req:Request,@Res() res:Response){
  let status:string;
  try{
   const result=await this.social.finish(provider,req.query,cookie(req,this.flowName),this.session(req),this.ip(req),
     (id,p,subject,session)=>this.accounts.deleteSocialAccount(id,p,subject,session,(client,user)=>this.games.closeForAccountDeletion(client,user)));
   res.clearCookie(this.flowName,this.flowCookie());
   status=result.status;
   if('token' in result&&result.token)res.cookie(this.settings.cookieName,result.token,{...this.sessionCookie(),maxAge:SESSION_MS});
   if(status==='deleted')res.clearCookie(this.settings.cookieName,this.sessionCookie());
  }catch(error){
   // Provider errors, tokens, OAuth codes and upstream bodies must never
   // reach URLs, client responses, or application logs.
   status=error instanceof ConflictException?'conflict':'failed';
  }
  res.redirect(303,this.settings.appOrigin+'/?social='+status);
 }
}
