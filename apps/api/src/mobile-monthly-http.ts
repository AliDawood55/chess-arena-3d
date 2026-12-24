import {HttpException} from '@nestjs/common';
import type {Request,Response} from 'express';
import {json} from 'express';
import type {Database} from './database.js';
import type {MobileSessions} from './mobile-sessions.js';
import type {MonthlyCompetition} from './monthly-competition.js';
import {nativeMonthlyEnabled} from './config.js';
import {consume} from './http.js';

const root='/api/v1/mobile';
const month='([0-9]{4}-(?:0[1-9]|1[0-2]))';
const publicPath=new RegExp('^'+root+'/competitions/monthly/'+month+'(?:/(standings))?$');
const ownPath=new RegExp('^'+root+'/me/competitions/monthly/'+month+'(?:/(ready|appeal))?$');
const parse=json({limit:'16kb',inflate:false,strict:true});
export function nativeMonthlyHandler(db:Database,sessions:MobileSessions,competition:MonthlyCompetition){
 return async(req:Request,res:Response):Promise<boolean>=>{
  const current=req.path===root+'/competitions/monthly',pub=publicPath.exec(req.path),own=ownPath.exec(req.path);
  if(!current&&!pub&&!own)return false;
  if(!nativeMonthlyEnabled()||req.originalUrl!==req.path){res.status(404).json({message:'Not found'});return true;}
  const allowed=own?(own[2]?['POST']:['GET','POST']):['GET'];
  if(!allowed.includes(req.method)){res.set('Allow',allowed.join(', ')).status(405).json({message:'Method not allowed'});return true;}
  // Defense in depth in addition to the outer loopback native envelope.
  if(req.headers.cookie!==undefined||req.headers.origin!==undefined||req.headers['sec-fetch-site']!==undefined){res.status(403).json({message:'Native transport required'});return true;}
  const accessToken=req.get('Authorization')?.match(/^Bearer (ma_[a-f0-9]{64})$/)?.[1];
  if(!accessToken){res.status(401).json({message:'Sign in again'});return true;}
  const read=req.method==='GET';
  if(!read&&!req.is('application/json')){res.status(415).json({message:'JSON required'});return true;}
  const fail=(error:unknown)=>{
   if(res.headersSent||res.destroyed||res.writableEnded)return;
   const status=error instanceof HttpException?error.getStatus():503;
   res.status(status).json({message:status===401?'Sign in again':status===403?'Not allowed':status===404?'Tournament unavailable':status===409?'Tournament changed; refresh':status===429?'Too many requests':status===400?'Invalid tournament request':'Service temporarily unavailable'});
  };
  try{
   if(!await consume(db,'native-monthly-ip:'+(req.ip||req.socket.remoteAddress||'unknown'),180,60)){res.status(429).json({message:'Too many requests'});return true;}
   const {userId}=await sessions.authenticate(accessToken),proof={userId,accessToken};
   if(!await consume(db,'native-monthly-user:'+userId,60,60)){res.status(429).json({message:'Too many requests'});return true;}
   if(read){
    const result=own?await competition.own(null,own[1],proof):await competition.nativePublic(proof,current?'current':pub![2]==='standings'?'standings':'view',pub?.[1]);
    res.status(200).json(result);return true;
   }
   parse(req,res,async(err?:{status?:number})=>{
    if(err){res.status(err.status===413?413:err.status===415?415:400).json({message:'Invalid request body'});return;}
    try{
     const result=own![2]==='ready'?await competition.ready(null,own![1],req.body,proof):own![2]==='appeal'?await competition.appeal(null,own![1],req.body,proof):await competition.act(null,own![1],req.body,proof);
     res.status(200).json(result);
    }catch(error){fail(error);}
   });
  }catch(error){fail(error);}
  return true;
 };
}
