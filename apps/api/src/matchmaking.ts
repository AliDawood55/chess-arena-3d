import {BadRequestException,Body,ConflictException,Controller,ForbiddenException,Get,HttpCode,HttpException,Injectable,NotFoundException,Param,Post,Req,ServiceUnavailableException,UnauthorizedException} from '@nestjs/common';
import {createHash,randomInt,randomUUID} from 'node:crypto';
import type {Request} from 'express';
import type {PoolClient} from 'pg';
import {Chess} from 'chess.js';
import {Accounts} from './accounts.js';
import {Database} from './database.js';
import {config} from './config.js';
import {consume} from './http.js';
import {presetSettings} from './clock.js';
import {requireMobileGameSession} from './mobile-sessions.js';

const presets=['3+2','5+3','10+5','15+10'] as const;
type Preset=typeof presets[number];
type Competition='casual'|'ranked';
function competitionOf(value:unknown):Competition{
 if(value===undefined||value==='casual')return 'casual';
 if(value==='ranked')return 'ranked';
 throw new BadRequestException('Unknown matchmaking mode');
}
type Ticket={user_id:string;request_id:string;session_hash:string|null;native_session_id:string|null;clock_preset:Preset;competition:Competition;created_at:Date;expires_at:Date;closed_reason:'cancelled'|'expired'|null;game_id:string|null;expired:boolean;session_live:boolean};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern=/^[a-f0-9]{64}$/;
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
// Native tickets survive access rotation; the short queue heartbeat is still mandatory.
const ticketLive="((t.native_session_id IS NULL AND EXISTS(SELECT 1 FROM sessions s WHERE s.token_hash=t.session_hash AND s.user_id=t.user_id AND s.expires_at>clock_timestamp())) OR (t.native_session_id IS NOT NULL AND EXISTS(SELECT 1 FROM mobile_sessions s WHERE s.id=t.native_session_id AND s.user_id=t.user_id AND s.idle_expires_at>clock_timestamp() AND s.absolute_expires_at>clock_timestamp())))";
const ticketSelect="SELECT t.*,(t.expires_at<=clock_timestamp() OR t.last_seen_at<=clock_timestamp()-interval '25 seconds') AS expired,"+ticketLive+" AS session_live FROM matchmaking_tickets t";
function requestId(value:unknown){
 if(typeof value!=='string'||!uuid.test(value))throw new BadRequestException('Invalid requestId');
 return value.toLowerCase();
}
function fields(input:unknown,keys:string[]){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==keys.length||!keys.every(k=>Object.hasOwn(input,k)))throw new BadRequestException('Invalid matchmaking request');
 return input as Record<string,unknown>;
}
function view(t:Ticket){
 const state=t.game_id?'matched':t.closed_reason??(t.expired?'expired':!t.session_live?'cancelled':'waiting');
 return {requestId:t.request_id,state,timeControl:t.clock_preset,competition:t.competition,expiresAt:t.expires_at.toISOString(),gameId:t.game_id};
}

@Injectable()
export class Matchmaking {
 private readonly settings=config();
 constructor(private readonly db:Database){}
 private async tx<T>(fn:(client:PoolClient)=>Promise<T>):Promise<T>{
  const client=await this.db.pool.connect();
  try{
   await client.query('BEGIN');
   // A deliberately simple shared lock for this initial queue. Every join
   // and cancel is serialized across replicas; private game operations do
   // not acquire it. Never hold it while performing network or hash work.
   await client.query('SELECT pg_advisory_xact_lock(17381236)');
   const result=await fn(client);await client.query('COMMIT');return result;
  }catch(error){
   await client.query('ROLLBACK');
   if(['55P03','57014','40P01','40001'].includes((error as {code?:string}).code??''))throw new ServiceUnavailableException('Matchmaking busy; retry the same request');
   throw error;
  }finally{client.release();}
 }
 private async budget(user:string,action:'join'|'cancel'){
  let allowed:boolean;
  try{allowed=await consume(this.db,'matchmaking:'+action+':'+user,action==='join'?30:12,60);}
  catch{throw new ServiceUnavailableException('Matchmaking temporarily unavailable');}
  if(!allowed)throw new HttpException('Too many matchmaking requests',429);
 }
 private async liveSession(client:PoolClient,user:string,hash:string|null,nativeId:string|null=null){
  if(nativeId!==null){
   const locked=await client.query('SELECT id FROM mobile_sessions WHERE id=$1 AND user_id=$2 AND idle_expires_at>clock_timestamp() AND absolute_expires_at>clock_timestamp() FOR SHARE',[nativeId,user]);
   if(locked.rowCount!==1)return false;
   return (await client.query('SELECT id FROM mobile_sessions WHERE id=$1 AND user_id=$2 AND idle_expires_at>clock_timestamp() AND absolute_expires_at>clock_timestamp()',[nativeId,user])).rowCount===1;
  }
  if(hash===null)return false;
  return (await client.query('SELECT token_hash FROM sessions WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp() FOR KEY SHARE',[user,hash])).rowCount===1;
 }
 private async lockRequester(client:PoolClient,user:string,token:string|null,native=false):Promise<{hash:string|null;nativeId:string|null}>{
  if(native){
   if((await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[user])).rowCount!==1)throw new UnauthorizedException('Sign in first');
   return {hash:null,nativeId:await requireMobileGameSession(client,user,token)};
  }
  if(!token||!tokenPattern.test(token))throw new UnauthorizedException('Sign in first');
  const hash=digest(token);
  // Shared with private seat reservation and credential changes. Recheck
  // the session after the user lock, not merely at HTTP admission.
  if((await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[user])).rowCount!==1||!await this.liveSession(client,user,hash))throw new UnauthorizedException('Sign in first');
  return {hash,nativeId:null};
 }
 private async requireRanked(client:PoolClient,user:string,competition:Competition){
  if(competition!=='ranked')return;
  if(!this.settings.rankedEnabled)throw new ForbiddenException('Ranked matchmaking is not open yet.');
  const {rows}=await client.query<{verified:boolean;restricted:boolean}>("SELECT verified_at IS NOT NULL AS verified,COALESCE(ranked_restricted_until>clock_timestamp(),false) AS restricted FROM users WHERE id=$1",[user]);
  if(!rows[0]?.verified)throw new ForbiddenException('Verify your email to play ranked.');
  if(rows[0].restricted)throw new ForbiddenException('Ranked access is temporarily restricted.');
 }
 private async rating(client:PoolClient,user:string){
  const {rows}=await client.query<{rating:number}>('SELECT COALESCE(r.rating,1200)::int AS rating FROM users u LEFT JOIN ratings r ON r.user_id=u.id WHERE u.id=$1',[user]);
  return rows[0].rating;
 }
 private async canSeat(client:PoolClient,user:string){
  const {rows}=await client.query<{n:number;public_active:number}>(`
   SELECT count(*)::int AS n,count(*) FILTER(WHERE state='active' AND competition IN ('casual','ranked','tournament'))::int AS public_active
   FROM games WHERE (white_id=$1 OR black_id=$1)
   AND (state='active' OR (state='waiting' AND created_at>now()-interval '30 minutes'))
  `,[user]);
  return rows[0].n<5&&rows[0].public_active===0;
 }
 // Only players who are actively requesting a public match can appear.
 // Do not expose emails, user IDs, session identifiers or offline accounts.
 private async waitingView(client:PoolClient,user:string,id:string,preset:Preset,competition:Competition,skill:number){
  const own=view((await this.ticket(client,user,id))!);
  if(own.state!=='waiting')return own;
  const {rows}=await client.query<{username:string;avatar:string|null}>(`
   SELECT u.username,u.avatar_jpeg AS avatar FROM matchmaking_tickets t JOIN users u ON u.id=t.user_id
   WHERE t.user_id<>$1 AND u.deleted_at IS NULL AND t.clock_preset=$2 AND t.competition=$3
    AND t.game_id IS NULL AND t.closed_reason IS NULL AND t.expires_at>clock_timestamp()
    AND t.last_seen_at>clock_timestamp()-interval '25 seconds' AND ${ticketLive}
    AND NOT EXISTS(SELECT 1 FROM games g WHERE g.state='active' AND g.competition IN ('casual','ranked','tournament') AND (g.white_id=t.user_id OR g.black_id=t.user_id))
   ORDER BY abs(arena_match_skill(t.user_id,$3='ranked')::bigint-$4::bigint),t.created_at,t.user_id LIMIT 4
  `,[user,preset,competition,skill]);
  return {...own,queuedPlayers:rows};
 }
 private async ticket(client:PoolClient,user:string,id:string){
  return (await client.query<Ticket>(ticketSelect+' WHERE t.user_id=$1 AND t.request_id=$2',[user,id])).rows[0];
 }
 async status(user:string,id:unknown,nativeToken?:string){
  if(nativeToken!==undefined)return this.tx(async client=>{
   await this.lockRequester(client,user,nativeToken,true);
   const t=await this.ticket(client,user,requestId(id));
   if(!t)throw new NotFoundException('Search not found');
   return view(t);
  });
  const t=(await this.db.pool.query<Ticket>(ticketSelect+' WHERE t.user_id=$1 AND t.request_id=$2',[user,requestId(id)])).rows[0];
  if(!t)throw new NotFoundException('Search not found');
  return view(t);
 }
 async join(user:string,token:string|null,input:unknown,native=false){
  const data=fields(input,input&&typeof input==='object'&&Object.hasOwn(input,'competition')?['requestId','timeControl','competition']:['requestId','timeControl']),id=requestId(data.requestId);
  const competition=competitionOf(data.competition);
  if(typeof data.timeControl!=='string'||!presets.includes(data.timeControl as Preset))throw new BadRequestException('Unsupported public time control');
  const preset=data.timeControl as Preset;
  await this.budget(user,'join');
  return this.tx(async client=>{
   const session=await this.lockRequester(client,user,token,native);
   const own=await this.ticket(client,user,id);
   if(own){
    if(own.clock_preset!==preset||own.competition!==competition)throw new ConflictException('Request identifier already used with another mode or time control');
    if(view(own).state!=='waiting')return view(own);
    await this.requireRanked(client,user,competition);
    if(own.session_hash!==session.hash||own.native_session_id!==session.nativeId)throw new ConflictException('Search belongs to another session; cancel it first');
    await client.query("UPDATE matchmaking_tickets SET last_seen_at=clock_timestamp(),expires_at=clock_timestamp()+interval '2 minutes' WHERE user_id=$1 AND request_id=$2",[user,id]);
   }else{
    await this.requireRanked(client,user,competition);
    // Expiry/revocation is checked against DB time and durable sessions.
    // Retain old request IDs to make delayed retries harmless.
    await client.query(`
     UPDATE matchmaking_tickets t SET closed_reason=CASE WHEN t.expires_at<=clock_timestamp() OR t.last_seen_at<=clock_timestamp()-interval '25 seconds' THEN 'expired' ELSE 'cancelled' END
     WHERE t.user_id=$1 AND t.game_id IS NULL AND t.closed_reason IS NULL
     AND (t.expires_at<=clock_timestamp() OR t.last_seen_at<=clock_timestamp()-interval '25 seconds' OR NOT ${ticketLive})
    `,[user]);
    if((await client.query("SELECT 1 FROM matchmaking_tickets WHERE user_id=$1 AND game_id IS NULL AND closed_reason IS NULL",[user])).rowCount)throw new ConflictException('Cancel the existing search first');
    if(!await this.canSeat(client,user))throw new ConflictException('Finish or cancel a match before searching');
    await client.query("INSERT INTO matchmaking_tickets(user_id,request_id,session_hash,native_session_id,clock_preset,competition,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,statement_timestamp(),statement_timestamp()+interval '2 minutes')",[user,id,session.hash,session.nativeId,preset,competition]);
   }
   if(!await this.canSeat(client,user))throw new ConflictException('Finish or cancel a match before searching');
   // Closest skill first, oldest ticket breaks ties. Both players must
   // accept the progressively widened skill band; ranked safety stays intact.
   const skill=(await client.query<{skill:number}>("SELECT arena_match_skill($1,$2) AS skill",[user,competition==='ranked'])).rows[0].skill;
   const candidate=(await client.query<Ticket>(`
    SELECT t.*,false AS expired,true AS session_live FROM matchmaking_tickets t
    JOIN users u ON u.id=t.user_id
    JOIN matchmaking_tickets mine ON mine.user_id=$2 AND mine.request_id=$4
    WHERE u.deleted_at IS NULL AND t.clock_preset=$1 AND t.user_id<>$2 AND t.competition=$3 AND t.game_id IS NULL AND t.closed_reason IS NULL
    AND ($3='casual' OR (
      u.verified_at IS NOT NULL AND (u.ranked_restricted_until IS NULL OR u.ranked_restricted_until<=clock_timestamp())
      AND NOT EXISTS(SELECT 1 FROM games prior WHERE prior.competition='ranked' AND prior.state='finished'
       AND prior.ended_at>clock_timestamp()-interval '10 minutes'
       AND ((prior.white_id=$2 AND prior.black_id=t.user_id) OR (prior.black_id=$2 AND prior.white_id=t.user_id)))
    ))
    AND abs(arena_match_skill(t.user_id,$3='ranked')::bigint-$5::bigint) <= LEAST(
       CASE WHEN $3='ranked' THEN 400 ELSE 600 END,
       (CASE WHEN $3='ranked' THEN 100 ELSE 150 END)+50*GREATEST(0,floor(extract(epoch FROM clock_timestamp()-t.created_at)/15)),
       (CASE WHEN $3='ranked' THEN 100 ELSE 150 END)+50*GREATEST(0,floor(extract(epoch FROM clock_timestamp()-mine.created_at)/15)))
    AND t.expires_at>clock_timestamp() AND t.last_seen_at>clock_timestamp()-interval '25 seconds'
    AND ${ticketLive}
    AND NOT EXISTS(SELECT 1 FROM games g WHERE g.competition IN ('casual','ranked','tournament') AND g.state='active' AND (g.white_id=t.user_id OR g.black_id=t.user_id))
    AND (SELECT count(*) FROM games g WHERE (g.white_id=t.user_id OR g.black_id=t.user_id)
     AND (g.state='active' OR (g.state='waiting' AND g.created_at>now()-interval '30 minutes')))<5
    ORDER BY abs(arena_match_skill(t.user_id,$3='ranked')::bigint-$5::bigint),t.created_at,t.user_id LIMIT 1 FOR UPDATE OF u SKIP LOCKED
   `,[preset,user,competition,id,skill])).rows[0];
   if(!candidate||!await this.liveSession(client,candidate.user_id,candidate.session_hash,candidate.native_session_id)||!await this.canSeat(client,candidate.user_id))return this.waitingView(client,user,id,preset,competition,skill);
   // Both user rows and originating sessions are locked. Recheck ticket
   // leases immediately before creating the real server-owned game.
   const live=await client.query("SELECT 1 FROM matchmaking_tickets WHERE ((user_id=$1 AND request_id=$2) OR (user_id=$3 AND request_id=$4)) AND expires_at>clock_timestamp() AND last_seen_at>clock_timestamp()-interval '25 seconds' AND game_id IS NULL AND closed_reason IS NULL",[user,id,candidate.user_id,candidate.request_id]);
   if(live.rowCount!==2)return view((await this.ticket(client,user,id))!);
   if(native)await requireMobileGameSession(client,user,token);
   if(!await this.liveSession(client,candidate.user_id,candidate.session_hash,candidate.native_session_id))return view((await this.ticket(client,user,id))!);
   const gameId=randomUUID(),fen=new Chess().fen(),[white,black]=randomInt(2)===0?[user,candidate.user_id]:[candidate.user_id,user];
   const rated=competition==='ranked';
   let whiteStart:number|null=null,blackStart:number|null=null;
   if(rated){
    await this.requireRanked(client,candidate.user_id,competition);
    whiteStart=await this.rating(client,white);blackStart=await this.rating(client,black);
   }
   await client.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated,clock_preset,white_ms,black_ms,turn_started_at,clock_mode,ranked_white_start,ranked_black_start) VALUES($1,$2,$3,'active',$4,$4,$5,$6,$7,$8,$8,clock_timestamp(),'automatic',$9,$10)",[gameId,white,black,fen,competition,rated,preset,presetSettings(preset)!.initialMs,whiteStart,blackStart]);
   const matched=await client.query("UPDATE matchmaking_tickets SET game_id=$5 WHERE ((user_id=$1 AND request_id=$2) OR (user_id=$3 AND request_id=$4)) AND game_id IS NULL AND closed_reason IS NULL AND expires_at>clock_timestamp() AND last_seen_at>clock_timestamp()-interval '25 seconds'",[user,id,candidate.user_id,candidate.request_id,gameId]);
   if(matched.rowCount!==2)throw new ConflictException('Search expired; retry to recover its status');
   return view((await this.ticket(client,user,id))!);
  });
 }
 async cancel(user:string,token:string|null,input:unknown,native=false){
  const keys=['requestId'];
  if(input&&typeof input==='object'&&Object.hasOwn(input,'timeControl'))keys.push('timeControl');
  if(input&&typeof input==='object'&&Object.hasOwn(input,'competition'))keys.push('competition');
  const data=fields(input,keys);
  const id=requestId(data.requestId),preset=data.timeControl,competition=competitionOf(data.competition);
  if(preset!==undefined&&(typeof preset!=='string'||!presets.includes(preset as Preset)))throw new BadRequestException('Unsupported public time control');
  await this.budget(user,'cancel');
  return this.tx(async client=>{
   const session=await this.lockRequester(client,user,token,native);
   const t=await this.ticket(client,user,id);
   if(!t){
    if(preset===undefined)throw new NotFoundException('Search not found');
    // A cancel can overtake a delayed join. Preserve a tombstone for its UUID.
    await client.query("INSERT INTO matchmaking_tickets(user_id,request_id,session_hash,native_session_id,clock_preset,competition,created_at,expires_at,closed_reason) VALUES($1,$2,$3,$4,$5,$6,statement_timestamp(),statement_timestamp()+interval '2 minutes','cancelled')",[user,id,session.hash,session.nativeId,preset,competition]);
    return view((await this.ticket(client,user,id))!);
   }
   if((preset!==undefined&&t.clock_preset!==preset)||(data.competition!==undefined&&t.competition!==competition))throw new ConflictException('Request identifier already used with another mode or time control');
   // If the match won the race, return its ID; never silently resign it.
   if(view(t).state!=='waiting')return view(t);
   await client.query("UPDATE matchmaking_tickets SET closed_reason=CASE WHEN expires_at<=clock_timestamp() OR last_seen_at<=clock_timestamp()-interval '25 seconds' THEN 'expired' ELSE 'cancelled' END WHERE user_id=$1 AND request_id=$2 AND game_id IS NULL AND closed_reason IS NULL",[user,id]);
   return view((await this.ticket(client,user,id))!);
  });
 }
}

@Controller('matchmaking')
export class MatchmakingController {
 private readonly settings=config();
 constructor(private readonly accounts:Accounts,private readonly matchmaking:Matchmaking){}
 private async identity(req:Request,write=false){
  if(write&&req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');
  const prefix=this.settings.cookieName+'=';
  const token=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(prefix))?.slice(prefix.length)||null;
  return {user:(await this.accounts.me(token)).id,token};
 }
 @Post('join') @HttpCode(200)
 async join(@Req() req:Request,@Body() body:unknown){const {user,token}=await this.identity(req,true);return this.matchmaking.join(user,token,body);}
 @Post('cancel') @HttpCode(200)
 async cancel(@Req() req:Request,@Body() body:unknown){const {user,token}=await this.identity(req,true);return this.matchmaking.cancel(user,token,body);}
 @Get(':id')
 async status(@Req() req:Request,@Param('id') id:string){return this.matchmaking.status((await this.identity(req)).user,id);}
}
