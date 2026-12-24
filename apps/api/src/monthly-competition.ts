import {BadRequestException,Body,ConflictException,Controller,ForbiddenException,Get,HttpCode,HttpException,Injectable,NotFoundException,Param,Post,Req,UnauthorizedException} from '@nestjs/common';
import {randomInt} from 'node:crypto';
import type {Request} from 'express';
import type {PoolClient} from 'pg';
import {inMonthlyTransaction,type MonthlyDb} from './monthly-transaction.js';
import {Accounts} from './accounts.js';
import {Database} from './database.js';
import {config,nativeMonthlyEnabled} from './config.js';
import {withNativeSession} from './mobile-sessions.js';
import {consume} from './http.js';
import {InflightReads} from './inflight-reads.js';
import {monthlyEnabled,monthlyFixtureId,markMonthlyReady,monthlyStandings} from './monthly-live.js';
import {predecessor,unsettled,publishedChampionships} from './monthly-bracket.js';
import {submitMonthlyAppeal} from './monthly-appeals.js';
import {MONTHLY_FORMAT,monthlySchedule,competitiveRank} from '../../../packages/chess-core/competition.js';

const maxApplications=200;
const pattern=/^\d{4}-(0[1-9]|1[0-2])$/;
export function competitionMonth(value:unknown){
 if(typeof value!=='string'||!pattern.test(value)||Number(value.slice(0,4))<2026||Number(value.slice(0,4))>2099)throw new BadRequestException('Invalid competition month');
 return value;
}
export function monthlyCalendar(value:unknown){
 const month=competitionMonth(value);
 const date=(day:number,hour=0)=>new Date(month+'-'+String(day).padStart(2,'0')+'T'+String(hour).padStart(2,'0')+':00:00Z');
 return {month,registrationOpensAt:date(1),registrationClosesAt:date(8),checkinClosesAt:date(10),firstRoundAt:date(11,17)};
}
type MonthRow={month:string;rules_version:string;state:string;registration_opens_at:Date;registration_closes_at:Date;checkin_closes_at:Date;first_round_at:Date;scheduled_at:Date|null;now:Date};
type Entry={joined_at:Date;checked_in_at:Date|null;draw_number:number|null;withdrawn_at:Date|null;group_number:number|null;seat_number:number|null};
type Executor=Pick<PoolClient,'query'>;
type NativeProof={userId:string;accessToken:string};
async function getMonth(db:Executor,month:string,lock=false){
 const row=(await db.query<MonthRow>('SELECT *,clock_timestamp() AS now FROM monthly_competitions WHERE month=$1'+(lock?' FOR UPDATE':''),[month])).rows[0];
 if(!row)throw new NotFoundException('Monthly competition not found');
 // Re-read the authoritative clock after acquiring the row lock. The
 // SELECT expression itself can be evaluated before waiting on the lock.
 if(lock)row.now=(await db.query<{at:Date}>('SELECT clock_timestamp() AS at')).rows[0].at;
 return row;
}
// Shared eligibility predicate, used by both the read model and registration.
const eligibleAccount="u.deleted_at IS NULL AND u.verified_at IS NOT NULL AND COALESCE(u.ranked_restricted_until<=clock_timestamp(),true) AND NOT EXISTS(SELECT 1 FROM monthly_staff s WHERE s.user_id=u.id AND s.revoked_at IS NULL)";
async function eligible(db:Executor,user:string){
 return !!(await db.query('SELECT 1 FROM users u WHERE u.id=$1 AND '+eligibleAccount,[user])).rowCount;
}
function phase(row:MonthRow){
 if(row.state!=='registration')return row.state;
 if(row.now<row.registration_opens_at)return 'upcoming';
 if(row.now<row.registration_closes_at)return 'registration';
 if(row.now<row.checkin_closes_at)return 'check-in';
 return 'awaiting-schedule';
}
async function status(db:Executor,month:string,user?:string){
 const row=await getMonth(db,month);
 const counts=(await db.query<{registered:number;checkedIn:number;selected:number}>(`SELECT count(*) FILTER(WHERE withdrawn_at IS NULL)::int AS registered,
 count(*) FILTER(WHERE checked_in_at IS NOT NULL AND withdrawn_at IS NULL)::int AS "checkedIn",
 count(*) FILTER(WHERE draw_number IS NOT NULL)::int AS selected FROM monthly_competition_entries WHERE month=$1`,[month])).rows[0];
 const view={month,serverNow:row.now,rulesVersion:row.rules_version,phase:phase(row),capacity:100,registrationLimit:maxApplications,...counts,registrationOpensAt:row.registration_opens_at,registrationClosesAt:row.registration_closes_at,checkinClosesAt:row.checkin_closes_at,firstRoundAt:row.first_round_at,format:{...MONTHLY_FORMAT,version:row.rules_version},...await publishedChampionships(db,month)};
 if(!user)return view;
 // Read registration, eligibility and rating in one indexed lookup rather
 // than holding an authenticated transaction across three round trips.
 const account=(await db.query<Entry&{registered:boolean;eligible:boolean;rating:number;games_played:number}>(`
  SELECT e.joined_at,e.checked_in_at,e.draw_number,e.withdrawn_at,e.group_number,e.seat_number,
   e.user_id IS NOT NULL AS registered,(${eligibleAccount}) AS eligible,
   COALESCE(r.rating,1200)::int AS rating,COALESCE(r.games_played,0)::int AS games_played
  FROM users u
  LEFT JOIN monthly_competition_entries e ON e.month=$1 AND e.user_id=u.id
  LEFT JOIN ratings r ON r.user_id=u.id WHERE u.id=$2`,[month,user])).rows[0];
 const entry=account?.registered?account:null;
 const ownFixtures=entry?.draw_number?(await db.query(`SELECT f.fixture_id AS id,f.round_number AS round,f.board_number AS board,f.scheduled_at AS "scheduledAt",f.time_control AS "timeControl",
 CASE WHEN f.white_id=$2 THEN 'white' ELSE 'black' END AS color,
 CASE WHEN f.white_id=$2 THEN f.white_ready_at IS NOT NULL ELSE f.black_ready_at IS NOT NULL END AS "myReady",
 CASE WHEN f.white_id=$2 THEN f.black_ready_at IS NOT NULL ELSE f.white_ready_at IS NOT NULL END AS "opponentReady",
 CASE WHEN opponent.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(opponent.display_name,opponent.username) END AS opponent,
 f.game_id AS "gameId",g.state AS "gameState",g.result AS "gameResult",f.reviewed_result AS "reviewedResult",f.series_index AS "seriesIndex",f.tie_key AS "tieKey",f.tie_wave AS "tieWave",
 (f.reviewed_at>clock_timestamp()-interval '5 minutes' AND a.appellant_id IS NULL) AS "appealAllowed",
 a.decision AS "appealStatus",
 (f.game_id IS NULL AND f.reviewed_at IS NULL AND NOT EXISTS(SELECT 1 FROM monthly_competition_entries e WHERE e.month=f.month AND e.user_id IN (f.white_id,f.black_id) AND e.withdrawn_at IS NOT NULL) AND clock_timestamp()>=f.scheduled_at-interval '10 minutes'
 AND clock_timestamp()<f.scheduled_at+interval '5 minutes' AND NOT EXISTS(SELECT 1 FROM monthly_competition_fixtures p WHERE p.month=f.month AND ${predecessor('p','f')} AND ${unsettled('p')})) AS "readyAllowed"
 FROM monthly_competition_fixtures f JOIN users opponent ON opponent.id=CASE WHEN f.white_id=$2 THEN f.black_id ELSE f.white_id END
 LEFT JOIN games g ON g.id=f.game_id
 LEFT JOIN monthly_competition_appeals a ON a.month=f.month AND a.fixture_id=f.fixture_id AND a.appellant_id=$2
 WHERE f.month=$1 AND (f.white_id=$2 OR f.black_id=$2) ORDER BY f.round_number,CASE WHEN f.group_number IS NOT NULL THEN 0 ELSE 1 END,f.tie_wave,f.series_index`,[month,user])).rows:[];
 return {...view,entry:entry?{registered:true,checkedIn:!!entry.checked_in_at,selected:entry.draw_number!==null,withdrawn:!!entry.withdrawn_at,group:entry.group_number,seat:entry.seat_number}:null,eligible:account?.eligible??false,fixtures:ownFixtures,rank:competitiveRank(account?.rating??1200,account?.games_played??0)};
}
// Internal operator entrypoints: no HTTP route creates or freezes a tournament.
export async function createMonthlyCompetition(pool:MonthlyDb,input:unknown){
 const c=monthlyCalendar(input);
 await pool.query(`INSERT INTO monthly_competitions(month,rules_version,registration_opens_at,registration_closes_at,checkin_closes_at,first_round_at)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(month) DO NOTHING`,[c.month,MONTHLY_FORMAT.version,c.registrationOpensAt,c.registrationClosesAt,c.checkinClosesAt,c.firstRoundAt]);
 return status(pool,c.month);
}
export async function freezeMonthlyCompetition(pool:MonthlyDb,input:unknown){
 const month=competitionMonth(input);
 return inMonthlyTransaction(pool,async client=>{
  const row=await getMonth(client,month,true);
  if(row.state==='scheduled')return status(client,month);
  if(row.state!=='registration'||row.now<row.checkin_closes_at||row.now>=row.first_round_at)throw new ConflictException('Schedule after check-in and before round one');
  // Entry locks serialize against account erasure. No new user locks
  // after the competition lock, preserving the existing user->month order.
  const chosen=(await client.query<{id:string;rating:number}>(`SELECT e.user_id AS id,COALESCE(r.rating,1200)::int AS rating
  FROM monthly_competition_entries e JOIN users u ON u.id=e.user_id LEFT JOIN ratings r ON r.user_id=u.id
  WHERE e.month=$1 AND e.checked_in_at IS NOT NULL AND e.withdrawn_at IS NULL AND u.deleted_at IS NULL
  AND u.verified_at IS NOT NULL AND COALESCE(u.ranked_restricted_until<=clock_timestamp(),true)
  AND NOT EXISTS(SELECT 1 FROM monthly_staff s WHERE s.user_id=u.id AND s.revoked_at IS NULL)
  ORDER BY e.joined_at,e.user_id LIMIT 100 FOR UPDATE OF e`,[month])).rows;
  if(chosen.length!==100)throw new ConflictException('Exactly 100 eligible checked-in players required; reschedule or cancel');
  // Secure lottery only for equal-rating seed placement. Persist each
  // draw number before publishing fixtures so retries cannot re-draw.
  const draws=Array.from({length:100},(_,i)=>i+1);
  for(let i=draws.length-1;i>0;i--){const j=randomInt(i+1);[draws[i],draws[j]]=[draws[j],draws[i]];}
  const schedule=monthlySchedule(chosen.map((p,i)=>({...p,drawNumber:draws[i]})));
  const assignments=schedule.groups.flatMap(g=>g.players.map((p,i)=>({id:p.id,rating:p.rating,draw:p.drawNumber,group:g.id,seat:i+1})));
  const updated=await client.query(`UPDATE monthly_competition_entries e SET seed_rating=a.rating,draw_number=a.draw,group_number=a.grp,seat_number=a.seat
   FROM jsonb_to_recordset($2::jsonb) AS a(id uuid,rating int,draw int,grp int,seat int)
   WHERE e.month=$1 AND e.user_id=a.id AND e.draw_number IS NULL`,[month,JSON.stringify(assignments.map(({group,...p})=>({...p,grp:group})))]);
  if(updated.rowCount!==100)throw Error('Roster changed before freeze');
  const fixtures=schedule.rounds.flatMap(r=>r.matches.map(m=>({id:m.id,grp:m.group,round:m.round,board:m.board,white:m.whiteId,black:m.blackId})));
  const inserted=await client.query(`INSERT INTO monthly_competition_fixtures(month,fixture_id,group_number,round_number,board_number,white_id,black_id,scheduled_at,time_control)
   SELECT $1,f.id,f.grp,f.round,f.board,f.white,f.black,$3::timestamptz+(f.round-1)*interval '24 hours','15+10'
   FROM jsonb_to_recordset($2::jsonb) AS f(id text,grp int,round int,board int,white uuid,black uuid)`,[month,JSON.stringify(fixtures),row.first_round_at]);
  if(inserted.rowCount!==450)throw Error('Incomplete group schedule');
  await client.query("UPDATE monthly_competitions SET state='scheduled',scheduled_at=clock_timestamp() WHERE month=$1",[month]);
  return status(client,month);
 });
}
@Injectable()
export class MonthlyCompetition {
 private readonly publicStandings=new InflightReads<string,Awaited<ReturnType<typeof monthlyStandings>>>(8);
 constructor(private readonly db:Database,private readonly accounts:Accounts){}
 private enabled(){
  // No production registration until the live-game, withdrawal,
  // appeal and result-finalization integration is complete.
  if(!monthlyEnabled())throw new NotFoundException('Monthly competition unavailable');
 }
 async current(db:Executor=this.db.pool){this.enabled();const {rows}=await db.query("SELECT t.month FROM monthly_competitions t WHERE state<>'cancelled' AND (t.month>=to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM') OR (t.state='scheduled' AND NOT EXISTS(SELECT 1 FROM monthly_competition_publications p WHERE p.month=t.month))) ORDER BY CASE WHEN t.state='scheduled' AND NOT EXISTS(SELECT 1 FROM monthly_competition_publications p WHERE p.month=t.month) THEN 0 ELSE 1 END,t.month LIMIT 1");const latest=rows[0]?.month??(await db.query<{month:string}>('SELECT month FROM monthly_competition_publications ORDER BY month DESC LIMIT 1')).rows[0]?.month??null;return {month:latest};}
 async view(input:unknown,db:Executor=this.db.pool){this.enabled();return status(db,competitionMonth(input));}
 private async standingsIn(client:PoolClient,month:string){
  const row=await getMonth(client,month);
  if(row.state!=='scheduled')throw new ConflictException('Standings unavailable');
  return monthlyStandings(client,month);
 }
 async standings(input:unknown){
  this.enabled();const month=competitionMonth(input);
  // Public web standings only. Each overlapping read of the same month
  // shares one repeatable-read transaction. No finished result is cached.
  // Native reads remain independently authenticated and commit-guarded.
  return this.publicStandings.run(month,async()=>{
   const client=await this.db.pool.connect();
   try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const standings=await this.standingsIn(client,month);
    await client.query('COMMIT');return standings;
   }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  });
 }
 private nativeEnabled(){if(!nativeMonthlyEnabled())throw new NotFoundException('Monthly competition unavailable');}
 async nativePublic(proof:NativeProof,operation:'current'|'view'|'standings',input?:unknown){
  this.enabled();this.nativeEnabled();
  return withNativeSession(this.db,proof.userId,proof.accessToken,async client=>{
   // A repeatable snapshot also keeps standings coherent. The final session
   // guard is still part of the transaction, so a revoked proof cannot commit.
   await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
   if(operation==='current')return this.current(client);
   if(operation==='view')return this.view(input,client);
   return this.standingsIn(client,competitionMonth(input));
  });
 }
 private async participantId(token:string|null,native?:NativeProof){
  if(native){this.nativeEnabled();return native.userId;}
  return (await this.accounts.me(token)).id;
 }
 private participant<T>(token:string|null,native:NativeProof|undefined,work:(client:PoolClient,user:string)=>Promise<T>){
  if(!native)return this.accounts.withShopAccount(token,work);
  this.nativeEnabled();
  return withNativeSession(this.db,native.userId,native.accessToken,async client=>{
   // Same user -> event lock ordering as web; the final native session
   // guard must come after all business work, not before the event lock.
   if(!(await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[native.userId])).rowCount)throw new UnauthorizedException('Sign in first');
   return work(client,native.userId);
  });
 }
 async ready(token:string|null,input:unknown,data:unknown,native?:NativeProof){
  this.enabled();const month=competitionMonth(input);
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==1)throw new BadRequestException('Invalid tournament fixture');
  const id=monthlyFixtureId((data as {fixtureId?:unknown}).fixtureId),user=await this.participantId(token,native);
  if(!await consume(this.db,'monthly-ready:'+user,20,60))throw new HttpException('Try again later',429);
  return this.participant(token,native,async(client,uid)=>{await markMonthlyReady(client,month,id,uid);return status(client,month,uid);});
 }
 async appeal(token:string|null,input:unknown,data:unknown,native?:NativeProof){
  this.enabled();const month=competitionMonth(input);
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==2)throw new BadRequestException('Invalid appeal');
  const value=data as {fixtureId?:unknown;reason?:unknown},id=monthlyFixtureId(value.fixtureId),user=await this.participantId(token,native);
  if(!await consume(this.db,'monthly-appeal:'+user,10,60))throw new HttpException('Try again later',429);
  return this.participant(token,native,async(client,uid)=>{await submitMonthlyAppeal(client,month,id,uid,value.reason);return status(client,month,uid);});
 }
 async own(token:string|null,input:unknown,native?:NativeProof){this.enabled();const month=competitionMonth(input);return this.participant(token,native,(client,user)=>status(client,month,user));}
 async act(token:string|null,input:unknown,data:unknown,native?:NativeProof){
  this.enabled();const month=competitionMonth(input);
  const value=data as {action?:unknown;rulesVersion?:unknown};
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==2||typeof value.action!=='string'||!['register','check-in','withdraw'].includes(value.action)||typeof value.rulesVersion!=='string'||!['royal-monthly-v1',MONTHLY_FORMAT.version].includes(value.rulesVersion))throw new BadRequestException('Accept the current competition rules');
  const user=await this.participantId(token,native);
  if(!await consume(this.db,'monthly:'+user,20,60))throw new HttpException('Try again later',429);
  return this.participant(token,native,async(client,id)=>{
   const row=await getMonth(client,month,true);
   if(row.state!=='registration'||row.rules_version!==value.rulesVersion)throw new ConflictException('Registration closed');
   const current=(await client.query<Entry>('SELECT * FROM monthly_competition_entries WHERE month=$1 AND user_id=$2 FOR UPDATE',[month,id])).rows[0];
   const stage=phase(row);
   if(value.action==='withdraw'){
    if(stage!=='registration'&&stage!=='check-in')throw new ConflictException('Registration closed');
    await client.query('DELETE FROM monthly_competition_entries WHERE month=$1 AND user_id=$2',[month,id]);
   }else{
    if(!await eligible(client,id))throw new ForbiddenException('Verified account without an active restriction required');
    if(value.action==='register'){
     if((await client.query('SELECT 1 FROM monthly_staff WHERE user_id=$1 AND revoked_at IS NULL',[id])).rowCount)throw new ForbiddenException('Staff accounts cannot enter tournaments');
     if(stage!=='registration')throw new ConflictException('Registration closed');
     if(!current){
      const count=(await client.query<{n:number}>('SELECT count(*)::int AS n FROM monthly_competition_entries WHERE month=$1',[month])).rows[0].n;
      if(count>=maxApplications)throw new ConflictException('Registration and waitlist full');
      await client.query('INSERT INTO monthly_competition_entries(month,user_id) VALUES($1,$2)',[month,id]);
     }
    }else{
     if(stage!=='check-in'||!current)throw new ConflictException('Check-in unavailable');
     await client.query('UPDATE monthly_competition_entries SET checked_in_at=COALESCE(checked_in_at,clock_timestamp()) WHERE month=$1 AND user_id=$2',[month,id]);
    }
   }
   return status(client,month,id);
  });
 }
}
@Controller()
export class MonthlyCompetitionController {
 private readonly settings=config();
 constructor(private readonly competition:MonthlyCompetition){}
 private token(req:Request){
  const prefix=this.settings.cookieName+'=';
  const found=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(prefix));
  return found.length===1?found[0].slice(prefix.length):null;
 }
 @Get('competitions/monthly') current(){return this.competition.current();}
 @Get('competitions/monthly/:month/standings') standings(@Param('month') month:string){return this.competition.standings(month);}
 @Post('me/competitions/monthly/:month/appeal') @HttpCode(200)
 appeal(@Param('month') month:string,@Req() req:Request,@Body() data:unknown){if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');return this.competition.appeal(this.token(req),month,data);}
 @Post('me/competitions/monthly/:month/ready') @HttpCode(200)
 ready(@Param('month') month:string,@Req() req:Request,@Body() data:unknown){if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');return this.competition.ready(this.token(req),month,data);}
 @Get('competitions/monthly/:month') view(@Param('month') month:string){return this.competition.view(month);}
 @Get('me/competitions/monthly/:month') own(@Param('month') month:string,@Req() req:Request){return this.competition.own(this.token(req),month);}
 @Post('me/competitions/monthly/:month') @HttpCode(200)
 act(@Param('month') month:string,@Req() req:Request,@Body() data:unknown){
  if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');
  return this.competition.act(this.token(req),month,data);
 }
}
