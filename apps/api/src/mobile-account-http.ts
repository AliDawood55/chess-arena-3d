import {BadRequestException,HttpException} from '@nestjs/common';
import type {Request,Response} from 'express';
import {json} from 'express';
import type {Database} from './database.js';
import type {Accounts} from './accounts.js';
import type {Games} from './games.js';
import {type MobileSessions,withNativeSession} from './mobile-sessions.js';
import {type Progression,pageValue} from './progression.js';
import {consume} from './http.js';

const root='/api/v1/mobile';
const methods:ReadonlyMap<string,readonly string[]>=new Map([
 ['/me',['GET']],['/me/avatar',['POST']],['/me/progression',['GET']],
 ['/me/boards',['GET','POST']],['/leaderboard',['GET']],['/auth/logout-all',['POST']],
 ['/auth/email/request',['POST']],['/auth/email/confirm',['POST']],['/auth/password/change',['POST']],['/auth/delete-account',['POST']]
]);
const parse=json({limit:'16kb',inflate:false,strict:true});
function pagination(raw:string){
 // The only allowed query is two bounded decimal page parameters. In
 // particular no token, extra parameter, percent encoding or duplicate.
 if(!/^(?:\?(?:limit|offset)=\d{1,5}(?:&(?:limit|offset)=\d{1,5})?)?$/.test(raw))throw new BadRequestException('Invalid pagination');
 const q=new URLSearchParams(raw);
 if(q.getAll('limit').length>1||q.getAll('offset').length>1)throw new BadRequestException('Invalid pagination');
 return {limit:pageValue(q.get('limit')??undefined,20,1,50),offset:pageValue(q.get('offset')??undefined,0,0,10000)};
}
export function nativeAccountHandler(db:Database,accounts:Accounts,sessions:MobileSessions,progression:Progression,games:Games){
 return async(req:Request,res:Response):Promise<boolean>=>{
  if(!req.path.startsWith(root+'/'))return false;
  const path=req.path.slice(root.length),allowed=methods.get(path);
  if(!allowed)return false;
  if(req.originalUrl!==req.path&&(path!=='/leaderboard'||!req.originalUrl.startsWith(req.path+'?'))){res.status(404).json({message:'Not found'});return true;}
  if(!allowed.includes(req.method)){res.set('Allow',allowed.join(', ')).status(405).json({message:'Method not allowed'});return true;}
  if(req.headers.cookie!==undefined||req.headers.origin!==undefined||req.headers['sec-fetch-site']!==undefined){res.status(403).json({message:'Native transport required'});return true;}
  const token=req.get('Authorization')?.match(/^Bearer (ma_[a-f0-9]{64})$/)?.[1];
  if(!token){res.status(401).json({message:'Sign in again'});return true;}
  const read=req.method==='GET';
  if(!read&&!req.is('application/json')){res.status(415).json({message:'JSON required'});return true;}
  const respondError=(error:unknown)=>{
   if(res.headersSent||res.destroyed||res.writableEnded)return;
   const status=error instanceof HttpException?error.getStatus():503;
   res.status(status).json({message:status===401?'Sign in again':status===403?'Not allowed':status===400?'Invalid account request':status===409?'Account changed; confirm again':status===429?'Too many requests':'Service temporarily unavailable'});
  };
  const ip=req.ip||req.socket.remoteAddress||'unknown';
  try{
   if(!await consume(db,'native-account-ip:'+ip,120,60)){res.status(429).json({message:'Too many requests'});return true;}
   const {userId}=await sessions.authenticate(token);
   if((path.startsWith('/auth/email/')||path==='/auth/password/change'||path==='/auth/delete-account')&&!await consume(db,'account:'+ip,20,900)){res.status(429).json({message:'Too many requests'});return true;}
   if(!await consume(db,'native-account:'+userId,60,60)){res.status(429).json({message:'Too many requests'});return true;}
   if(read){
    if(path==='/me'){res.json(await accounts.nativeMe(userId,token));return true;}
    if(path==='/leaderboard'){
     const {limit,offset}=pagination(req.originalUrl.slice(req.path.length));
     res.json(await withNativeSession(db,userId,token,client=>progression.leaderboard(limit,offset,client)));return true;
    }
    if(path==='/me/boards'){res.json(await withNativeSession(db,userId,token,client=>progression.boards(userId,client)));return true;}
    res.json(await withNativeSession(db,userId,token,client=>progression.profile(userId,client)));return true;
   }
   parse(req,res,async(err?:{status?:number})=>{
    if(err){res.status(err.status===413?413:err.status===415?415:400).json({message:'Invalid request body'});return;}
    try{
     if(path==='/auth/email/request'){await accounts.requestEmailVerification(req.body,token,ip,userId);res.status(202).json({accepted:true});return;}
     if(path==='/auth/email/confirm'){res.json(await accounts.confirmEmailVerification(req.body,token,ip,userId));return;}
     if(path==='/auth/delete-account'){accounts.limit(ip);await accounts.deleteNativeAccount(req.body,token,userId,(client,user)=>games.closeForAccountDeletion(client,user));res.status(204).end();return;}
     if(path==='/auth/password/change'){accounts.limit(ip);await accounts.changeNativePassword(req.body,token,userId);res.status(204).end();return;}
     if(path==='/auth/logout-all'){
      if(!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length!==0)throw new BadRequestException('Expected empty object');
      await accounts.logoutAll(token,userId);res.status(204).end();return;
     }
     if(path==='/me/avatar'){res.json(await accounts.changeAvatar(req.body,token,userId));return;}
     res.json(await withNativeSession(db,userId,token,client=>progression.selectBoard(userId,req.body,client)));
    }catch(error){respondError(error);}
   });
  }catch(error){respondError(error);}
  return true;
 };
}
