import {HttpException} from '@nestjs/common';
import type {Request,Response} from 'express';
import {json} from 'express';
import type {Database} from './database.js';
import type {Games} from './games.js';
import type {FairPlay} from './fair-play.js';
import type {MobileSessions} from './mobile-sessions.js';
import {consume} from './http.js';
import {nativeMonthlyEnabled} from './config.js';

const root='/api/v1/mobile';
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const gamePath=new RegExp('^'+root+'/games/('+uuid+')(?:/(moves|clock/press|resign|players|report))?$');
const parse=json({limit:'16kb',inflate:false,strict:true});
export function nativeGameHandler(db:Database,sessions:MobileSessions,games:Games,fairPlay:FairPlay){
 return async(req:Request,res:Response):Promise<boolean>=>{
  const match=gamePath.exec(req.path),collection=req.path===root+'/games',open=req.path===root+'/games/open',redeem=req.path===root+'/invitations/redeem',preview=req.path===root+'/invitations/preview';
  if(!match&&!collection&&!open&&!redeem&&!preview)return false;
  const create=collection&&req.method==='POST';
  if(req.originalUrl!==req.path){res.status(404).json({message:'Not found'});return true;}
  const read=(collection&&!create)||open||!!match&&(!match[2]||match[2]==='players'),method=read?'GET':'POST';
  if(req.method!==method){res.set('Allow',collection?'GET, POST':method).status(405).json({message:'Method not allowed'});return true;}
  if(req.headers.cookie!==undefined||req.headers.origin!==undefined||req.headers['sec-fetch-site']!==undefined){
   res.status(403).json({message:'Native transport required'});return true;
  }
  const token=req.get('Authorization')?.match(/^Bearer (ma_[a-f0-9]{64})$/)?.[1];
  if(!token){res.status(401).json({message:'Sign in again'});return true;}
  if(!read&&!req.is('application/json')){res.status(415).json({message:'JSON required'});return true;}
  const ip=req.ip||req.socket.remoteAddress||'unknown';
  const respondError=(error:unknown)=>{
   if(res.headersSent||res.destroyed||res.writableEnded)return;
   const status=error instanceof HttpException?error.getStatus():503;
   res.status(status).json({message:status===401?'Sign in again':status===404?'Game not found':status===403?'Not allowed':status===409?'Game changed; refresh snapshot':status===400?'Invalid game request':status===429?'Too many requests':'Service temporarily unavailable'});
  };
  try{
   if(!await consume(db,'native-game-ip:'+ip,180,60)){res.status(429).json({message:'Too many requests'});return true;}
   const {userId}=await sessions.authenticate(token);
   if(!await consume(db,'native-game-user:'+userId,120,60)){res.status(429).json({message:'Too many requests'});return true;}
   // Keep the native tournament contract opt-in and test-only.
   if(match&&!nativeMonthlyEnabled()&&(await db.pool.query("SELECT 1 FROM games WHERE id=$1 AND competition='tournament'",[match[1]])).rowCount){res.status(404).json({message:'Game not found'});return true;}
   if(read){
    const result=collection?await games.list(userId,token):open?await games.listOpen(userId,token):match![2]==='players'?await games.players(userId,match![1],token):await games.get(userId,match![1],req.get('X-Game-Version'),token);
    res.status(200).json(result);return true;
   }
   parse(req,res,async(err?:{status?:number})=>{
    if(err){res.status(err.status===413?413:err.status===415?415:400).json({message:'Invalid request body'});return;}
    try{
     const input=req.body;
     if(create){res.status(201).json(await games.create(userId,input??{},token));return;}
     if(redeem){res.status(200).json(await games.redeem(userId,input,token));return;}
     if(preview){res.status(200).json(await games.previewInvite(userId,input,token));return;}
     const id=match![1],action=match![2];
     if(action==='report'){res.status(202).json(await fairPlay.report(userId,id,input,token));return;}
     const result=action==='moves'?await games.move(userId,id,input,token):action==='clock/press'?await games.pressClock(userId,id,input,token):await games.resign(userId,id,input,token);
     res.status(200).json(result);
    }catch(error){respondError(error);}
   });
  }catch(error){respondError(error);}
  return true;
 };
}
