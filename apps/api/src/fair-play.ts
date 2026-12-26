import {BadRequestException,Body,ConflictException,Controller,ForbiddenException,HttpCode,HttpException,Injectable,NotFoundException,Param,Post,Req,UnauthorizedException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import type {Request} from 'express';
import {Accounts} from './accounts.js';
import {Database} from './database.js';
import {config,nativeMonthlyEnabled} from './config.js';
import {requireMobileGameSession} from './mobile-sessions.js';
import {requireWebGameSession,webSessionCookie} from './web-session-guard.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reasons=['engine_assistance','rating_manipulation','other_fair_play'] as const;
@Injectable()
export class FairPlay{
 constructor(private readonly db:Database){}
 async report(user:string,id:string,input:unknown,nativeAccess?:string,webToken?:string){
  if(nativeAccess!==undefined&&webToken!==undefined)throw new UnauthorizedException('Ambiguous session');
  if(!uuid.test(id)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==1)throw new BadRequestException('Invalid fair-play report');
  const reason=(input as {reason?:unknown}).reason;
  if(typeof reason!=='string'||!reasons.includes(reason as typeof reasons[number]))throw new BadRequestException('Invalid fair-play reason');
  const client=await this.db.pool.connect();
  try{
   await client.query('BEGIN');
   // Follow game -> stable user order, including the implicit FK locks
   // needed by report insertion. This also serializes the reporter's
   // daily quota across replicas and prevents a deleted subject race.
   const {rows}=await client.query<{white_id:string;black_id:string|null;state:string;recent:boolean;competition:string}>("SELECT white_id,black_id,state,competition,ended_at>clock_timestamp()-interval '30 days' AS recent FROM games WHERE id=$1 AND (white_id=$2 OR black_id=$2) FOR SHARE",[id,user]);
   const g=rows[0];
   if(!g||!g.black_id)throw new NotFoundException('Game not found');
   const subject=g.white_id===user?g.black_id:g.white_id;
   const locked=await client.query<{id:string}>('SELECT id FROM users WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR NO KEY UPDATE',[[user,subject]]);
   if(!locked.rows.some(row=>row.id===user))throw new UnauthorizedException('Sign in first');
   if(!locked.rows.some(row=>row.id===subject))throw new ConflictException('Opponent account unavailable');
   const existing=await client.query('SELECT 1 FROM fair_play_reports WHERE game_id=$1 AND reporter_id=$2',[id,user]);
   if(existing.rowCount){
    if(nativeAccess!==undefined)await requireMobileGameSession(client,user,nativeAccess);
    else if(webToken!==undefined)await requireWebGameSession(client,user,webToken);
    await client.query('COMMIT');return {accepted:true};
   }
   if(g.state!=='finished'||!g.recent)throw new ConflictException('Report a completed match within 30 days.');
   if(g.competition==='tournament'){
    if(nativeAccess!==undefined&&!nativeMonthlyEnabled())throw new NotFoundException('Game not found');
    const fixture=(await client.query<{month:string}>('SELECT month FROM monthly_competition_fixtures WHERE game_id=$1',[id])).rows[0];
    if(!fixture)throw new ConflictException('Tournament fixture unavailable');
    await client.query('SELECT 1 FROM monthly_competitions WHERE month=$1 FOR UPDATE',[fixture.month]);
    if(!(await client.query('SELECT 1 FROM monthly_competition_fixtures WHERE game_id=$1 AND reviewed_at IS NULL',[id])).rowCount)throw new ConflictException('Result reviewed; use the tournament appeal window');
   }
   const budget=await client.query<{n:number}>("SELECT count(*)::int n FROM fair_play_reports WHERE reporter_id=$1 AND created_at>clock_timestamp()-interval '24 hours'",[user]);
   if(budget.rows[0].n>=5)throw new HttpException('Daily report limit reached.',429);
   await client.query('INSERT INTO fair_play_reports(id,game_id,reporter_id,subject_id,reason) VALUES($1,$2,$3,$4,$5)',[randomUUID(),id,user,subject,reason]);
   // A rotated/revoked proof must also roll back an inserted report.
   if(nativeAccess!==undefined)await requireMobileGameSession(client,user,nativeAccess);
    else if(webToken!==undefined)await requireWebGameSession(client,user,webToken);
   await client.query('COMMIT');
   return {accepted:true};
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
 }
}
@Controller('games')
export class FairPlayController{
 private readonly settings=config();
 constructor(private readonly accounts:Accounts,private readonly fairPlay:FairPlay){}
 @Post(':id/report') @HttpCode(202)
 async report(@Req() req:Request,@Param('id') id:string,@Body() data:unknown){
  if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');
  const token=webSessionCookie(req.headers.cookie,this.settings.cookieName);
  return this.fairPlay.report((await this.accounts.me(token)).id,id,data,undefined,token);
 }
}
