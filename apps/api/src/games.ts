import {admitted,gameTimings,type GameTimings} from './game-timings.js';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Injectable, NotFoundException, Param, Post, Req, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { Chess } from 'chess.js';
import { Accounts } from './accounts.js';
import { Database } from './database.js';
import { config,nativeMonthlyEnabled } from './config.js';
import { Progression } from './progression.js';
import {requireMobileGameSession} from './mobile-sessions.js';
import {requireWebGameSession,webSessionCookie} from './web-session-guard.js';
type GameProof={userId:string;accessToken:string}|{userId:string;webToken:string};
function sessionProof(userId:string,nativeAccess?:string,webToken?:string):GameProof|undefined{
 if(nativeAccess!==undefined&&webToken!==undefined)throw new UnauthorizedException('Ambiguous session');
 if(nativeAccess!==undefined)return {userId,accessToken:nativeAccess};
 if(webToken!==undefined)return {userId,webToken};
 return undefined; // trusted internal service calls only
}
import {parsePreset,parseClockMode,presetSettings,readClock,flagResult,type ClockRow} from './clock.js';
import {tournamentForfeitResult} from './monthly-rules.js';
import {GameReplayCache} from './game-replay-cache.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const square=/^[a-h][1-8]$/;
const tokenPattern=/^[a-f0-9]{64}$/;
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
const inviteMs=30*60*1000;
type GameRow=ClockRow&{id:string;white_id:string;black_id:string|null;white_name:string;black_name:string|null;state:'waiting'|'active'|'finished';version:number;initial_fen:string;current_fen:string;result:string|null;reason:string|null;created_at:Date;ended_at:Date|null;rated:boolean;competition:'private'|'casual'|'ranked'|'tournament';ranked_white_start:number|null;ranked_black_start:number|null;arena_skin_pack_id:string|null;arena_skin_owner:'w'|'b'|null};
type SnapshotMove={from_square:string;to_square:string;promotion:string|null;san:string};
type MoveRow=SnapshotMove & {fen_after:string;retry:boolean};
function validId(value:unknown):string {
  if(typeof value!=='string'||!uuid.test(value))throw new BadRequestException('Invalid identifier');
  return value.toLowerCase();
}
function body(input:unknown):Record<string,unknown>{
  if(!input||typeof input!=='object'||Array.isArray(input))throw new BadRequestException('Invalid request body');
  return input as Record<string,unknown>;
}
function version(input:unknown):number {
  if(typeof input!=='number'||!Number.isInteger(input)||input<0||input>2147483646)throw new BadRequestException('Invalid expectedVersion');
  return input;
}
function color(g:GameRow,user:string):'w'|'b'|null{return g.white_id===user?'w':g.black_id===user?'b':null;}
function member(g:GameRow,user:string){if(!color(g,user))throw new NotFoundException('Game not found');}
function summary(g:GameRow,user:string){
  return {id:g.id,state:g.state,version:g.version,myColor:color(g,user),white:g.white_name,black:g.black_name,fen:g.current_fen,result:g.result,reason:g.reason,createdAt:g.created_at.toISOString(),endedAt:g.ended_at?.toISOString()||null,rated:g.rated,competition:g.competition,timeControl:g.clock_preset,clockMode:g.clock_mode,awaitingClockPress:g.awaiting_clock_press,arenaSkin:g.arena_skin_pack_id&&g.arena_skin_owner?{packId:g.arena_skin_pack_id,owner:g.arena_skin_owner}:null};
}

@Injectable()
export class Games {
  private readonly replays=new GameReplayCache();
  constructor(private readonly db:Database,private readonly progression:Progression){}
  private async tx<T>(fn:(client:PoolClient)=>Promise<T>,proof?:GameProof,timing?:GameTimings):Promise<T>{
    const connected=timing?.start('pool');
    let client:PoolClient;
    try{client=await this.db.pool.connect();}finally{connected?.();}
    try{
      await client.query('BEGIN');const result=await fn(client);
      // Last lock in the transaction. No game, user, rating or presence
      // work may follow it. Revocation wins or waits for this commit.
      if(proof){
        if('accessToken' in proof)await requireMobileGameSession(client,proof.userId,proof.accessToken);
        else await requireWebGameSession(client,proof.userId,proof.webToken);
      }
      const committed=timing?.start('commit');
      try{await client.query('COMMIT');}finally{committed?.();}
      return result;
    }
    catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  private async row(client:PoolClient,id:string,write=false,user?:string){
    // On player-facing paths, exclude nonmembers in SQL before acquiring
    // a row lock. Keep the internal expiry and capability-invite paths
    // explicit: those callers have a separate authorization mechanism.
    const membership=user===undefined?'':' AND (g.white_id=$2 OR g.black_id=$2)';
    // A poll can wait behind invitation redemption. Lock the game before
    // joining profiles so a refreshed black_id cannot keep the old empty
    // seat's LEFT JOIN result for the newly active version.
    const lock=write?'FOR UPDATE OF g':'FOR SHARE OF g';
    const query=`SELECT g.*,
      CASE WHEN w.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(w.display_name,w.username) END AS white_name,
      CASE WHEN b.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(b.display_name,b.username) END AS black_name
      FROM (SELECT g.* FROM games g WHERE g.id=$1${membership} ${lock}) g
      JOIN users w ON w.id=g.white_id
      LEFT JOIN users b ON b.id=g.black_id`;
    const {rows}=await client.query<GameRow>(query,user===undefined?[id]:[id,user]);
    if(!rows[0])throw new NotFoundException('Game not found');
    return rows[0];
  }
  private async moves(client:PoolClient,id:string){
    return (await client.query<SnapshotMove>('SELECT from_square,to_square,promotion,san FROM game_moves WHERE game_id=$1 ORDER BY ply',[id])).rows;
  }
  private async moveHistory(client:PoolClient,id:string,user:string,moveId:string){
    // The full ordered prefix is still required for validation and the response.
    // Match even early retries in this read without returning two UUIDs per ply.
    return (await client.query<MoveRow>(`SELECT from_square,to_square,promotion,san,fen_after,
      (user_id=$2 AND client_move_id=$3) AS retry
      FROM game_moves WHERE game_id=$1 ORDER BY ply`,[id,user,moveId])).rows;
  }
  private async now(client:PoolClient){return (await client.query<{at:Date}>('SELECT clock_timestamp() AS at')).rows[0].at;}
  // Must run after obtaining the game write lock. Finalization and any move
  // race serialize on that same row. Time is measured by PostgreSQL.
  private async expire(client:PoolClient,g:GameRow,now:Date){
    const clock=readClock(g,now);
    if(!clock?.running||(clock.running==='w'?clock.whiteMs:clock.blackMs)>0)return g;
    const result=g.competition==='tournament'?tournamentForfeitResult(g.current_fen,clock.running):flagResult(g.current_fen,clock.running);
    await client.query("UPDATE games SET state='finished',version=version+1,result=$2,reason='timeout',ended_at=$3,white_ms=$4,black_ms=$5,turn_started_at=NULL,awaiting_clock_press=false WHERE id=$1",[g.id,result,now,clock.whiteMs,clock.blackMs]);
    if(g.rated)await this.progression.settleFinishedGame(client,g.id);
    // The game row and rating settlement commit together.
    return this.row(client,g.id,true);
  }
  // Internal worker entrypoint only: no new HTTP route or client-selected
  // game IDs. Bounded transactions and SKIP LOCKED avoid holding up a move
  // or clock press on a row currently owned by another API/worker.
  async sweepDueClocks(limit=16):Promise<{selected:number;expired:number;failed:number}>{
    if(!Number.isInteger(limit)||limit<1||limit>16)throw Error('Invalid expiry batch size');
    return this.tx(async client=>{
      const {rows}=await client.query<GameRow>(`
        SELECT g.*,CASE WHEN w.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(w.display_name,w.username) END AS white_name,CASE WHEN b.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(b.display_name,b.username) END AS black_name
        FROM games g JOIN users w ON w.id=g.white_id LEFT JOIN users b ON b.id=g.black_id
        WHERE g.state='active' AND g.clock_preset<>'untimed'
          AND arena_clock_deadline_utc(g.turn_started_at,g.current_fen,g.awaiting_clock_press,g.white_ms,g.black_ms)
              <= (statement_timestamp() AT TIME ZONE 'UTC')
        ORDER BY arena_clock_deadline_utc(g.turn_started_at,g.current_fen,g.awaiting_clock_press,g.white_ms,g.black_ms),g.id
        LIMIT $1 FOR UPDATE OF g SKIP LOCKED`,[limit]);
      if(!rows.length)return {selected:0,expired:0,failed:0};
      const at=await this.now(client);
      let expired=0,failed=0;
      for(const game of rows){
        // A malformed stored position must not roll back other valid flags
        // in the batch. Report the failure; never invent a timeout result.
        await client.query('SAVEPOINT expiry_row');
        try{
          const end=await this.expire(client,game,at);
          if(end.state==='finished'&&end.reason==='timeout'&&end.version===game.version+1)expired++;
        }catch{
          await client.query('ROLLBACK TO SAVEPOINT expiry_row');
          failed++;
        }
        await client.query('RELEASE SAVEPOINT expiry_row');
      }
      return {selected:rows.length,expired,failed};
    });
  }
  private async snapshot(client:PoolClient,g:GameRow,user:string,at?:Date,history?:readonly SnapshotMove[]){
    member(g,user);
    const moves=history??await this.moves(client,g.id);
    const ratingChange=g.rated&&g.state==='finished'?(await client.query<{previous:number;current:number}>('SELECT previous_rating AS previous,new_rating AS current FROM rating_events WHERE game_id=$1 AND user_id=$2',[g.id,user])).rows[0]??null:null;
    return {...summary(g,user),...(g.rated?{rankedRatings:{white:g.ranked_white_start,black:g.ranked_black_start},ratingChange}:{}),clock:g.clock_preset==='untimed'?null:readClock(g,at??await this.now(client)),initialFen:g.initial_fen,moves:moves.map(m=>({from:m.from_square,to:m.to_square,...(m.promotion?{promotion:m.promotion}:{}),san:m.san}))};
  }
  private async readForCaller<T>(user:string,nativeAccess:string|undefined,read:(executor:Pick<PoolClient,'query'>)=>Promise<T>,webToken?:string){
    const proof=sessionProof(user,nativeAccess,webToken);
    return proof?this.tx(read,proof):read(this.db.pool);
  }
  async players(user:string,id:string,nativeAccess?:string,webToken?:string){
    const {rows}=await this.readForCaller(user,nativeAccess,executor=>executor.query<{white_name:string;white_avatar:string|null;black_name:string|null;black_avatar:string|null;white_id:string|null;black_id:string|null}>(`
      SELECT CASE WHEN w.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(w.display_name,w.username) END AS white_name,w.avatar_jpeg AS white_avatar,CASE WHEN b.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(b.display_name,b.username) END AS black_name,b.avatar_jpeg AS black_avatar,CASE WHEN w.deleted_at IS NULL THEN w.id END AS white_id,CASE WHEN b.deleted_at IS NULL THEN b.id END AS black_id
      FROM games g JOIN users w ON w.id=g.white_id LEFT JOIN users b ON b.id=g.black_id
      WHERE g.id=$1 AND (g.white_id=$2 OR g.black_id=$2)
    `,[validId(id),user]),webToken);
    if(!rows[0])throw new NotFoundException('Game not found');
    const row=rows[0];
    return {white:{username:row.white_name,avatar:row.white_avatar,...(nativeAccess===undefined?{id:row.white_id}:{})},black:row.black_name?{username:row.black_name,avatar:row.black_avatar,...(nativeAccess===undefined?{id:row.black_id}:{})}:null};
  }
  async list(user:string,nativeAccess?:string,webToken?:string){
    const {rows}=await this.readForCaller(user,nativeAccess,executor=>executor.query<GameRow>(`SELECT g.*,CASE WHEN w.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(w.display_name,w.username) END AS white_name,CASE WHEN b.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(b.display_name,b.username) END AS black_name FROM games g JOIN users w ON w.id=g.white_id LEFT JOIN users b ON b.id=g.black_id WHERE (g.white_id=$1 OR g.black_id=$1) ${nativeAccess===undefined||nativeMonthlyEnabled()?'':"AND g.competition<>'tournament'"} ORDER BY g.created_at DESC LIMIT 20`,[user]),webToken);
    return rows.map(g=>summary(g,user));
  }
  // A separate bounded list of actionable games, independent of the
  // recent-history limit. Looking at the lobby must not advertise a
  // player as present on a board or count as a move/clock press.
  async listOpen(user:string,nativeAccess?:string,webToken?:string){
    const {rows}=await this.readForCaller(user,nativeAccess,executor=>executor.query<GameRow&{observed_at:Date}>(`
      SELECT g.*,CASE WHEN w.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(w.display_name,w.username) END AS white_name,CASE WHEN b.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(b.display_name,b.username) END AS black_name,statement_timestamp() AS observed_at
      FROM games g JOIN users w ON w.id=g.white_id LEFT JOIN users b ON b.id=g.black_id
      WHERE (g.white_id=$1 OR g.black_id=$1)
        ${nativeAccess===undefined||nativeMonthlyEnabled()?'':"AND g.competition<>'tournament'"}
        AND (g.state='active' OR (g.state='waiting' AND g.created_at>statement_timestamp()-interval '30 minutes'))
      ORDER BY CASE WHEN g.state='active' AND g.competition IN ('casual','ranked','tournament') THEN 0
                    WHEN g.state='active' THEN 1 ELSE 2 END,g.created_at DESC,g.id
      LIMIT 20`,[user]),webToken);
    const open=[];
    for(const row of rows){
      let game:GameRow=row;
      const clock=readClock(row,row.observed_at);
      if(clock?.running&&(clock.running==='w'?clock.whiteMs:clock.blackMs)<=0){
        // Do not require a running expiry worker or an open match tab.
        // Recheck under the same membership-scoped write lock used by
        // resign/moves; settlement remains exactly once and atomic.
        game=await this.tx(async client=>{
          const current=await this.row(client,row.id,true,user);
          return this.expire(client,current,await this.now(client));
        },sessionProof(user,nativeAccess,webToken));
      }
      if(game.state!=='finished')open.push(summary(game,user));
    }
    return open;
  }
  private async reserveSeat(client:PoolClient,user:string){
      if((await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[user])).rowCount!==1)throw new UnauthorizedException('Sign in first');
      const {rows}=await client.query<{n:number;tournament_active:boolean}>("SELECT count(*)::int AS n,COALESCE(bool_or(state='active' AND competition='tournament'),false) AS tournament_active FROM games WHERE (white_id=$1 OR black_id=$1) AND (state='active' OR (state='waiting' AND created_at>now()-interval '30 minutes'))",[user]);
      if(rows[0].tournament_active||rows[0].n>=5)throw new ConflictException('Finish or cancel a match before creating another');
  }
  async create(user:string,input:unknown={},nativeAccess?:string,webToken?:string){
    const data=body(input),preset=parsePreset(data.timeControl),settings=presetSettings(preset),mode=parseClockMode(data.clockMode,preset);
    return this.tx(async client=>{
      await this.reserveSeat(client,user);
      const id=randomUUID(),fen=new Chess().fen(),token=randomBytes(32).toString('hex'),expiresAt=new Date(Date.now()+inviteMs);
      await client.query("INSERT INTO games(id,white_id,state,initial_fen,current_fen,clock_preset,white_ms,black_ms,clock_mode) VALUES($1,$2,'waiting',$3,$3,$4,$5,$5,$6)",[id,user,fen,preset,settings?.initialMs??null,mode]);
      await client.query('INSERT INTO game_invites(token_hash,game_id,expires_at) VALUES($1,$2,$3)',[digest(token),id,expiresAt]);
      return {game:await this.snapshot(client,await this.row(client,id,true),user),invitation:{token,expiresAt:expiresAt.toISOString()}};
    },sessionProof(user,nativeAccess,webToken));
  }
  async previewInvite(user:string,input:unknown,nativeAccess?:string,webToken?:string){
    const data=body(input),token=data.token;
    if(Object.keys(data).length!==1||typeof token!=='string'||!tokenPattern.test(token))throw new BadRequestException('Invalid invitation');
    const {rows}=await this.readForCaller(user,nativeAccess,executor=>executor.query<{username:string;avatar:string|null;timeControl:string}>(`
      SELECT COALESCE(u.display_name,u.username) AS username,u.avatar_jpeg AS avatar,g.clock_preset AS "timeControl"
      FROM game_invites i JOIN games g ON g.id=i.game_id JOIN users u ON u.id=g.white_id
      WHERE i.token_hash=$1 AND i.expires_at>clock_timestamp() AND i.redeemed_by IS NULL
        AND g.state='waiting' AND g.black_id IS NULL AND g.white_id<>$2 AND u.deleted_at IS NULL
    `,[digest(token),user]),webToken);
    if(!rows[0])throw new NotFoundException('Invitation unavailable');
    return rows[0];
  }
  async redeem(user:string,input:unknown,nativeAccess?:string,webToken?:string){
    const token=body(input).token;
    if(typeof token!=='string'||!tokenPattern.test(token))throw new BadRequestException('Invalid invitation');
    return this.tx(async client=>{
      // Serialize concurrent claims of a seat; never redeem a link from a GET request.
      const {rows}=await client.query<{game_id:string;expires_at:Date;redeemed_by:string|null}>('SELECT game_id,expires_at,redeemed_by FROM game_invites WHERE token_hash=$1 FOR UPDATE',[digest(token)]);
      const invite=rows[0];if(!invite)throw new NotFoundException('Invitation unavailable');
      const g=await this.row(client,invite.game_id,true);
      if(g.white_id===user)throw new ConflictException('You cannot join your own invitation');
      if(invite.redeemed_by===user&&g.black_id===user){const at=await this.now(client);return this.snapshot(client,await this.expire(client,g,at),user,at);}
      if(invite.redeemed_by||invite.expires_at.getTime()<=Date.now()||g.state!=='waiting'||g.black_id)throw new ConflictException('Invitation expired or already used');
      await this.reserveSeat(client,user);
      await client.query("UPDATE games SET black_id=$2,state='active',version=version+1,turn_started_at=CASE WHEN clock_preset<>'untimed' THEN clock_timestamp() ELSE NULL END WHERE id=$1",[g.id,user]);
      await client.query('UPDATE game_invites SET redeemed_by=$2,redeemed_at=now() WHERE game_id=$1',[g.id,user]);
      return this.snapshot(client,await this.row(client,g.id,true),user);
    },sessionProof(user,nativeAccess,webToken));
  }
  // Read-only polls share locks; only an actual flag needs a write lock.
  // Release the shared transaction before rechecking expiry under FOR UPDATE.
  private async readSnapshot(user:string,id:string,known:string|undefined,write:boolean,nativeAccess?:string,webToken?:string){
    return this.tx(async client=>{
      let game=await this.row(client,id,write,user);
      member(game,user);
      const at=game.clock_preset==='untimed'?undefined:await this.now(client);
      const clock=at?readClock(game,at):null;
      if(clock?.running&&(clock.running==='w'?clock.whiteMs:clock.blackMs)<=0){
        if(!write)return null;
        game=await this.expire(client,game,at!);
      }
      const snapshot=known===String(game.version)?{...summary(game,user),clock:game.clock_preset==='untimed'?null:readClock(game,at!),unchanged:true}:await this.snapshot(client,game,user,at);
      let opponentPresent:boolean|null=null;
      if((nativeAccess!==undefined||webToken!==undefined)&&snapshot.state==='active'&&snapshot.myColor){
        // Presence is optional, but a failed SQL statement must not poison
        // the game transaction. Its successful write shares the final guard.
        await client.query('SAVEPOINT native_presence');
        try{opponentPresent=await this.presenceQuery(id,snapshot.myColor,client);}
        catch{await client.query('ROLLBACK TO SAVEPOINT native_presence');}
        await client.query('RELEASE SAVEPOINT native_presence');
      }
      return {...snapshot,opponentPresent};
    },sessionProof(user,nativeAccess,webToken));
  }
  // Presence is shared and best effort. Coalesce heartbeats to at most one
  // persisted update per seat every 5s, even when requests hit different APIs.
  private async presenceQuery(id:string,side:'w'|'b',executor:Pick<PoolClient,'query'>){
      const {rows}=await executor.query<{present:boolean}>(`
        WITH touched AS (
          INSERT INTO game_presence AS p(game_id,color,last_seen_at)
          VALUES($1,$2,clock_timestamp())
          ON CONFLICT(game_id,color) DO UPDATE SET last_seen_at=excluded.last_seen_at
          WHERE p.last_seen_at<=clock_timestamp()-interval '5 seconds'
        )
        SELECT last_seen_at>clock_timestamp()-interval '15 seconds' AS present
        FROM game_presence WHERE game_id=$1 AND color<>$2
      `,[id,side]);
      return rows[0]?.present??null;
  }
  private async presence(id:string,side:'w'|'b'){
    try{return await this.presenceQuery(id,side,this.db.pool);}catch{return null;}
  }
  async get(user:string,id:string,known?:string,nativeAccess?:string,webToken?:string){
    const gameId=validId(id);
    const result=await this.readSnapshot(user,gameId,known,false,nativeAccess,webToken)??await this.readSnapshot(user,gameId,known,true,nativeAccess,webToken);
    if(!result)throw Error('Missing game snapshot');
    if(nativeAccess!==undefined||webToken!==undefined)return result;
    const opponentPresent=result.state==='active'&&result.myColor?await this.presence(gameId,result.myColor):null;
    return {...result,opponentPresent};
  }
  async move(user:string,id:string,input:unknown,nativeAccess?:string,webToken?:string){
    id=validId(id);const data=body(input),expected=version(data.expectedVersion),moveId=validId(data.clientMoveId);
    const from=data.from,to=data.to,promotion=data.promotion;
    if(typeof from!=='string'||typeof to!=='string'||!square.test(from)||!square.test(to)||(promotion!==undefined&&(typeof promotion!=='string'||!['q','r','b','n'].includes(promotion))))throw new BadRequestException('Invalid move');
    const timing=gameTimings(this.db);
    const replayCommit:{save?:()=>void}={};
    let measuredHistory:MoveRow[]|undefined;
    const transaction=this.tx(async client=>{
      const locked=timing?.start('lock_query');
      let g:GameRow;
      try{g=await this.row(client,id,true,user);}finally{locked?.();}
      member(g,user);
      const at=await this.now(client),wasActive=g.state==='active';
      g=await this.expire(client,g,at);
      if(wasActive&&g.state==='finished')return this.snapshot(client,g,user,at);
      const clock=readClock(g,at);
      const read=timing?.start('history');
      let history:MoveRow[];
      try{history=await this.moveHistory(client,id,user,moveId);}finally{read?.();}
      if(timing)measuredHistory=history;
      const prior=history.find(m=>m.retry);
      if(prior){
        if(prior.from_square!==from||prior.to_square!==to||(prior.promotion||undefined)!==promotion)throw new ConflictException('Move identifier already used');
        return this.snapshot(client,g,user,undefined,history);
      }
      if(g.state!=='active')throw new ConflictException('Game is not active');
      if(g.version!==expected)throw new ConflictException('Game version changed; refresh and try again');
      if(g.awaiting_clock_press)throw new ConflictException('The moving player must press their clock first');
      const replayed=timing?.start('replay');
      const hits=timing?this.replays.stats.hits:0;
      let chess;
      try{chess=this.replays.take(id,g.initial_fen,g.current_fen,history,g.version);}
      finally{replayed?.();}
      // take() is synchronous. No other checkout can interleave here.
      timing?.cache(this.replays.stats.hits>hits);
      const validated=timing?.start('rules');
      let played,result:string|null=null,reason:string|null=null;
      try{
        if(chess.turn()!==color(g,user))throw new ForbiddenException('It is not your turn');
        if(chess.isGameOver())throw new ConflictException('Game is over');
        try{played=chess.move({from,to,...(promotion?{promotion}:{})});}catch{throw new BadRequestException('Illegal chess move');}
        if(played.promotion!==promotion)throw new BadRequestException('Promotion is only valid for a promoting pawn');
        if(chess.isCheckmate()){result=chess.turn()==='w'?'0-1':'1-0';reason='checkmate';}
        else if(chess.isDraw()){result='1/2-1/2';reason='draw';}
      }finally{validated?.();}
      const fen=chess.fen();
      await client.query('INSERT INTO game_moves(game_id,ply,user_id,client_move_id,from_square,to_square,promotion,san,fen_after) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,history.length+1,user,moveId,from,to,played.promotion||null,played.san,fen]);
      const awaiting=!!clock&&g.clock_mode==='manual'&&!result;
      // In manual mode the mover keeps spending their own time until pressing.
      // Checkmate/draw ends immediately, without requiring a clock press.
      const increment=g.clock_mode==='automatic'?(clock?.incrementMs??0):0;
      const whiteMs=clock?clock.whiteMs+(clock.running==='w'?increment:0):null;
      const blackMs=clock?clock.blackMs+(clock.running==='b'?increment:0):null;
      await client.query("UPDATE games SET current_fen=$2,version=version+1,state=$3::varchar,result=$4,reason=$5,ended_at=CASE WHEN $3::varchar='finished' THEN $6::timestamptz ELSE NULL END,white_ms=$7,black_ms=$8,turn_started_at=CASE WHEN $3::varchar='active' AND clock_preset<>'untimed' THEN $6::timestamptz ELSE NULL END,awaiting_clock_press=$9 WHERE id=$1",[id,fen,result?'finished':'active',result,reason,at,whiteMs,blackMs,awaiting]);
      if(result)await this.progression.settleFinishedGame(client,id);
      const committedHistory=[...history,{from_square:from,to_square:to,promotion:played.promotion||null,san:played.san,fen_after:fen}];
      const updated=await this.row(client,id,true);
      const snapshot=await this.snapshot(client,updated,user,undefined,committedHistory);
      replayCommit.save=()=>{if(updated.state==='active')this.replays.remember(id,g.initial_fen,committedHistory,chess,updated.version);else this.replays.forget(id);};
      return snapshot;
    },sessionProof(user,nativeAccess,webToken),timing);
    // Count logical bytes only after the transaction has released its locks.
    const response=await (timing?transaction.finally(()=>{
      if(measuredHistory)timing.history(measuredHistory);
    }):transaction);
    // Commit and final native-session guard have succeeded. Cache failure
    // must never turn an already committed move into an HTTP failure.
    try{replayCommit.save?.();}catch{this.replays.forget(id);}
    return response;
  }
  async pressClock(user:string,id:string,input:unknown,nativeAccess?:string,webToken?:string){
    id=validId(id);const data=body(input),expected=version(data.expectedVersion);
    if(Object.keys(data).length!==1)throw new BadRequestException('Only expectedVersion is accepted');
    return this.tx(async client=>{
      let g=await this.row(client,id,true,user);member(g,user);
      const at=await this.now(client);g=await this.expire(client,g,at);
      if(g.state==='finished')return this.snapshot(client,g,user,at);
      if(g.version!==expected)throw new ConflictException('Game version changed; refresh and try again');
      if(g.state!=='active'||g.clock_mode!=='manual'||!g.awaiting_clock_press)throw new ConflictException('Make a legal move before pressing the clock');
      const clock=readClock(g,at);
      if(!clock||clock.running!==color(g,user))throw new ForbiddenException('You can only press your own clock');
      const whiteMs=clock.whiteMs+(clock.running==='w'?clock.incrementMs:0);
      const blackMs=clock.blackMs+(clock.running==='b'?clock.incrementMs:0);
      await client.query("UPDATE games SET white_ms=$2,black_ms=$3,turn_started_at=$4,awaiting_clock_press=false,version=version+1 WHERE id=$1",[id,whiteMs,blackMs,at]);
      return this.snapshot(client,await this.row(client,id,true),user,at);
    },sessionProof(user,nativeAccess,webToken));
  }
  private async finishForfeit(client:PoolClient,g:GameRow,user:string,at:Date,clock=readClock(g,at)){
    member(g,user);
    if(g.state==='finished')return;
    const side=color(g,user);
    if(!side)throw new ForbiddenException('Not a player in this game');
    const result=g.state==='waiting'?null:g.competition==='tournament'?tournamentForfeitResult(g.current_fen,side):side==='w'?'0-1':'1-0';
    await client.query("UPDATE games SET state='finished',version=version+1,result=$2,reason=$3,ended_at=$4,white_ms=$5,black_ms=$6,turn_started_at=NULL,awaiting_clock_press=false WHERE id=$1",[g.id,result,g.state==='waiting'?'cancelled':'resign',at,clock?.whiteMs??null,clock?.blackMs??null]);
    if(result)await this.progression.settleFinishedGame(client,g.id);
  }
  // Internal erasure hook; caller owns the transaction and session checks.
  async closeForAccountDeletion(client:PoolClient,user:string){
    const {rows}=await client.query<{id:string}>(`
      SELECT id FROM games WHERE (white_id=$1 OR black_id=$1)
      AND state<>'finished' ORDER BY id FOR UPDATE
    `,[user]);
    for(const {id} of rows){
      let g=await this.row(client,id,true,user);
      const at=await this.now(client);
      g=await this.expire(client,g,at);
      if(g.state!=='finished')await this.finishForfeit(client,g,user,at);
    }
  }
  async resign(user:string,id:string,input:unknown,nativeAccess?:string,webToken?:string){
    id=validId(id);const expected=version(body(input).expectedVersion);
    return this.tx(async client=>{
      let g=await this.row(client,id,true,user);member(g,user);
      const at=await this.now(client);g=await this.expire(client,g,at);
      if(g.state==='finished')return this.snapshot(client,g,user,at);
      const clock=readClock(g,at);
      if(g.version!==expected)throw new ConflictException('Game version changed; refresh and try again');
      await this.finishForfeit(client,g,user,at,clock);
      return this.snapshot(client,await this.row(client,id,true),user);
    },sessionProof(user,nativeAccess,webToken));
  }
}

@Controller()
export class GamesController {
  private readonly settings=config();
  constructor(private readonly accounts:Accounts,private readonly games:Games){}
  private async user(req:Request,mutating=false){
    if(mutating&&req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');
    const token=webSessionCookie(req.headers.cookie,this.settings.cookieName);
    return {id:(await this.accounts.me(token)).id,token};
  }
  @Get('games') async list(@Req() req:Request){const {id,token}=await this.user(req);return this.games.list(id,undefined,token);}
  @Get('games/open') async listOpen(@Req() req:Request){const {id,token}=await this.user(req);return this.games.listOpen(id,undefined,token);}
  @Post('games') async create(@Req() req:Request,@Body() data:unknown){const {id,token}=await this.user(req,true);return this.games.create(id,data??{},undefined,token);}
  @Post('invitations/preview') @HttpCode(200)
  async previewInvite(@Req() req:Request,@Body() data:unknown){const {id,token}=await this.user(req,true);return this.games.previewInvite(id,data,undefined,token);}
  @Post('invitations/redeem') @HttpCode(200)
  async redeem(@Req() req:Request,@Body() data:unknown){const {id,token}=await this.user(req,true);return this.games.redeem(id,data,undefined,token);}
  @Get('games/:id/players') async players(@Req() req:Request,@Param('id') id:string){const auth=await this.user(req);return this.games.players(auth.id,id,undefined,auth.token);}
  @Get('games/:id') async get(@Req() req:Request,@Param('id') id:string){const auth=await this.user(req);return this.games.get(auth.id,id,req.get('X-Game-Version'),undefined,auth.token);}
  @Post('games/:id/moves') @HttpCode(200)
  async move(@Req() req:Request,@Param('id') id:string,@Body() data:unknown){admitted(req);const auth=await this.user(req,true);return this.games.move(auth.id,id,data,undefined,auth.token);}
  @Post('games/:id/clock/press') @HttpCode(200)
  async pressClock(@Req() req:Request,@Param('id') id:string,@Body() data:unknown){const auth=await this.user(req,true);return this.games.pressClock(auth.id,id,data,undefined,auth.token);}
  @Post('games/:id/resign') @HttpCode(200)
  async resign(@Req() req:Request,@Param('id') id:string,@Body() data:unknown){const auth=await this.user(req,true);return this.games.resign(auth.id,id,data,undefined,auth.token);}
}
