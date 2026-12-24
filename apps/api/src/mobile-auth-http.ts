import {HttpException} from '@nestjs/common';
import type {Request,Response} from 'express';
import {json} from 'express';
import type {MobileSessions} from './mobile-sessions.js';
import type {Accounts} from './accounts.js';
import type {Database} from './database.js';
import type {GameEvents} from './game-events.js';
import {consume} from './http.js';
import type {Games} from './games.js';
import type {FairPlay} from './fair-play.js';
import {nativeGameHandler} from './mobile-game-http.js';
import {nativeAccountHandler} from './mobile-account-http.js';
import type {Progression} from './progression.js';
import {nativeMatchmakingHandler} from './mobile-matchmaking-http.js';
import {admitNativeRequest} from './mobile-request-envelope.js';
import type {Matchmaking} from './matchmaking.js';
import type {MonthlyCompetition} from './monthly-competition.js';
import {nativeMonthlyHandler} from './mobile-monthly-http.js';

// Test-only native HTTP contract. Native networking, not WebView fetch.
// Origin absence is not authentication; credentials are always required.
const paths=new Set(['/api/v1/mobile/auth/login','/api/v1/mobile/auth/register','/api/v1/mobile/auth/refresh','/api/v1/mobile/auth/logout','/api/v1/mobile/auth/password/reset/request','/api/v1/mobile/auth/password/reset/confirm']);
const parse=json({limit:'16kb',inflate:false,strict:true});
export function nativeAuthHandler(db:Database,accounts:Accounts,sessions:MobileSessions,events:GameEvents,games:Games,matchmaking:Matchmaking,progression:Progression,fairPlay:FairPlay,monthly:MonthlyCompetition){
 const gameHandler=nativeGameHandler(db,sessions,games,fairPlay);
 const queueHandler=nativeMatchmakingHandler(db,sessions,matchmaking);
 const accountHandler=nativeAccountHandler(db,accounts,sessions,progression,games);
 const monthlyHandler=nativeMonthlyHandler(db,sessions,monthly);
 return async(req:Request,res:Response)=>{
  if(!admitNativeRequest(req,res))return;
  const stream=/^\/api\/v1\/mobile\/games\/([a-f0-9-]{36})\/events$/.exec(req.path);
  if(stream&&req.originalUrl===req.path){
   if(req.method!=='GET'){res.set('Allow','GET').status(405).json({message:'Method not allowed'});return;}
   if(req.headers.cookie!==undefined||req.headers.origin!==undefined||req.headers['sec-fetch-site']!==undefined){res.status(403).json({message:'Native transport required'});return;}
   try{
    if(!await consume(db,'native-stream:'+ (req.ip||req.socket.remoteAddress||'unknown'),24,60)){res.status(429).json({message:'Too many requests'});return;}
    await events.open(req,res,stream[1],true);
   }catch(error){if(!res.headersSent&&!res.destroyed&&!res.writableEnded){const status=error instanceof HttpException?error.getStatus():503;res.status(status).json({message:status===401?'Sign in again':status===404?'Game not found':'Live updates unavailable'});}}
   return;
  }
  if(await monthlyHandler(req,res))return;
  if(await accountHandler(req,res))return;
  if(await queueHandler(req,res))return;
  if(await gameHandler(req,res))return;
  if(!paths.has(req.path)||req.originalUrl!==req.path){res.status(404).json({message:'Not found'});return;}
  if(req.method!=='POST'){res.set('Allow','POST').status(405).json({message:'Method not allowed'});return;}
  if(req.headers.origin!==undefined||req.headers['sec-fetch-site']!==undefined||req.headers.cookie!==undefined||req.headers.authorization!==undefined){
   res.status(403).json({message:'Native transport required'});return;
  }
  if(!req.is('application/json')){res.status(415).json({message:'JSON required'});return;}
  const ip=req.ip||req.socket.remoteAddress||'unknown';
  const login=req.path.endsWith('/login'),register=req.path.endsWith('/register');
  const resetRequest=req.path.endsWith('/password/reset/request'),resetConfirm=req.path.endsWith('/password/reset/confirm');
  const accountAction=login||register||resetRequest||resetConfirm;
  try{
   if(!await consume(db,(accountAction?'account:':'mobile-refresh:')+ip,accountAction?20:60,accountAction?900:60)){
    res.status(429).json({message:'Too many requests'});return;
   }
  }catch{res.status(503).json({message:'Service temporarily unavailable'});return;}
  parse(req,res,async(err?:{status?:number})=>{
   if(err){res.status(err.status===413?413:err.status===415?415:400).json({message:'Invalid request body'});return;}
   try{
    if(login){accounts.limit(ip);res.status(200).json(await sessions.login(req.body));return;}
    if(register){accounts.limit(ip);res.status(201).json(await sessions.register(req.body));return;}
    if(resetRequest){await accounts.requestPasswordReset(req.body,ip);res.status(202).json({accepted:true});return;}
    if(resetConfirm){await accounts.confirmPasswordReset(req.body,ip);res.status(204).end();return;}
    const body=req.body;
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!Object.hasOwn(body,'refreshToken')||
       typeof body.refreshToken!=='string'||!/^mr_[a-f0-9]{64}$/.test(body.refreshToken)){
     res.status(400).json({message:'Invalid refresh request'});return;
    }
    if(req.path.endsWith('/refresh')){res.status(200).json(await sessions.rotate(body.refreshToken));return;}
    await sessions.revoke(body.refreshToken);res.status(204).end();
   }catch(error){
    const status=error instanceof HttpException?error.getStatus():500;
    res.status(status).json({message:status===401?'Sign in again':status===429?'Too many requests':status===409?'Account or session conflict':status===400?'Invalid request': 'Service temporarily unavailable'});
   }
  });
 };
}
