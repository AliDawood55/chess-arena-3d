import {HttpException} from '@nestjs/common';
import type {Request,Response} from 'express';
import {json} from 'express';
import type {Database} from './database.js';
import type {MobileSessions} from './mobile-sessions.js';
import type {Matchmaking} from './matchmaking.js';
import {consume} from './http.js';
const path=/^\/api\/v1\/mobile\/matchmaking\/(join|cancel|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
const parse=json({limit:'16kb',inflate:false,strict:true});
export function nativeMatchmakingHandler(db:Database,sessions:MobileSessions,queue:Matchmaking){
 return async(req:Request,res:Response):Promise<boolean>=>{
  const match=path.exec(req.path);
  if(!match)return false;
  if(req.originalUrl!==req.path){res.status(404).json({message:'Not found'});return true;}
  const action=match[1],read=action!=='join'&&action!=='cancel',method=read?'GET':'POST';
  if(req.method!==method){res.set('Allow',method).status(405).json({message:'Method not allowed'});return true;}
  if(req.headers.origin!==undefined||req.headers['sec-fetch-site']!==undefined||req.headers.cookie!==undefined){res.status(403).json({message:'Native transport required'});return true;}
  const token=req.get('Authorization')?.match(/^Bearer (ma_[a-f0-9]{64})$/)?.[1];
  if(!token){res.status(401).json({message:'Sign in again'});return true;}
  if(!read&&!req.is('application/json')){res.status(415).json({message:'JSON required'});return true;}
  const errorResponse=(error:unknown)=>{
   if(res.headersSent||res.destroyed||res.writableEnded)return;
   const status=error instanceof HttpException?error.getStatus():503;
   res.status(status).json({message:status===401?'Sign in again':status===403?'Matchmaking not allowed':status===404?'Search not found':status===409?'Search conflict':status===429?'Too many requests':status===400?'Invalid matchmaking request':'Matchmaking temporarily unavailable'});
  };
  try{
   if(!await consume(db,'native-queue-ip:'+(req.ip||req.socket.remoteAddress||'unknown'),240,60)){res.status(429).json({message:'Too many requests'});return true;}
   const {userId}=await sessions.authenticate(token);
   if(read){
    if(!await consume(db,'native-queue-status:'+userId,60,60)){res.status(429).json({message:'Too many requests'});return true;}
    res.status(200).json(await queue.status(userId,action,token));return true;
   }
   parse(req,res,async(err?:{status?:number})=>{
    if(err){res.status(err.status===413?413:err.status===415?415:400).json({message:'Invalid request body'});return;}
    try{
     const result=action==='join'?await queue.join(userId,token,req.body,true):await queue.cancel(userId,token,req.body,true);
     res.status(200).json(result);
    }catch(error){errorResponse(error);}
   });
  }catch(error){errorResponse(error);}
  return true;
 };
}
