import {BadRequestException,ConflictException,Injectable,OnModuleDestroy,OnModuleInit} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {Chess} from 'chess.js';
import type {Pool,PoolClient} from 'pg';
import {Database} from './database.js';
import {tournamentRuleEvidence} from './monthly-rules.js';
import {inMonthlyTransaction,type MonthlyDb} from './monthly-transaction.js';
import {presetSettings,parsePreset} from './clock.js';
import {queueMonthlyAnalysis,runMonthlyAnalysis} from '../scripts/monthly-engine.mjs';
import {bracketStandings,reconcileMonthlyBracket,unsettled,predecessor,type Fixture} from './monthly-bracket.js';
type Executor=Pick<PoolClient,'query'>;
const fixturePattern=/^(?:G(?:[1-9]|10)-R[1-9]-B[1-5]|K[1-4]-[1-8]-G(?:[1-9][0-9]{0,2}|1000)|T(?:group-(?:[1-9]|10)-(?:first|second)|best-runners-up)-G[1-9][0-9]{0,2})$/;
export const monthlyEnabled=()=>process.env.ARENA_MONTHLY_ENABLED==='1'&&['development','test'].includes(process.env.NODE_ENV||'');
export const monthlyFixtureId=(value:unknown)=>{
 if(typeof value!=='string'||!fixturePattern.test(value))throw new BadRequestException('Invalid tournament fixture');
 return value;
};
const transaction=inMonthlyTransaction;
async function lockMonth(client:PoolClient,month:string){
 return (await client.query("SELECT 1 FROM monthly_competitions WHERE month=$1 AND state='scheduled' FOR UPDATE",[month])).rowCount===1;
}
async function previousComplete(client:Executor,f:Fixture){
 return !(await client.query(`SELECT 1 FROM monthly_competition_fixtures p JOIN monthly_competition_fixtures f USING(month) WHERE f.month=$1 AND f.fixture_id=$2 AND ${predecessor('p','f')} AND ${unsettled('p')} LIMIT 1`,[f.month,f.fixture_id])).rowCount;
}
async function fixture(client:Executor,month:string,id:string,lock=false){
 return (await client.query<Fixture>('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2'+(lock?' FOR UPDATE':''),[month,id])).rows[0];
}
async function stageAvailable(client:Executor,f:Fixture){
 return f.group_number!==null||!(await client.query('SELECT 1 FROM monthly_competition_entries WHERE month=$1 AND draw_number IS NOT NULL AND withdrawn_at IS NOT NULL AND withdrawal_resolved_at IS NULL LIMIT 1',[f.month])).rowCount;
}
async function isEligible(client:Executor,users:string[]){
 const result=await client.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL AND verified_at IS NOT NULL AND COALESCE(ranked_restricted_until<=clock_timestamp(),true)',[users]);
 return result.rowCount===users.length;
}
async function occupied(client:Executor,users:string[]){
 return !!(await client.query("SELECT 1 FROM games WHERE (white_id=ANY($1::uuid[]) OR black_id=ANY($1::uuid[])) AND (state='active' OR (state='waiting' AND created_at>clock_timestamp()-interval '30 minutes')) LIMIT 1",[users])).rowCount;
}
async function readyWindow(client:Executor,f:Fixture,starting:boolean){
 return (await client.query("SELECT clock_timestamp()>=$1::timestamptz-$2::int*interval '1 minute' AND clock_timestamp()<$1::timestamptz+interval '5 minutes' AS open",[f.scheduled_at,starting?0:10])).rows[0].open===true;
}
// Caller holds authenticated user lock and validated web session.
export async function markMonthlyReady(client:PoolClient,month:string,id:string,user:string){
 if(!await lockMonth(client,month))throw new ConflictException('Round unavailable');
 const f=await fixture(client,month,id,true);
 if(!f||![f.white_id,f.black_id].includes(user))throw new ConflictException('Round unavailable');
 if(f.game_id||f.reviewed_at)return;
 if(!await stageAvailable(client,f)||!await previousComplete(client,f)||!await readyWindow(client,f,false)||!await isEligible(client,[user])||
   (await client.query('SELECT 1 FROM monthly_competition_entries WHERE month=$1 AND user_id=ANY($2::uuid[]) AND withdrawn_at IS NULL',[month,[f.white_id,f.black_id]])).rowCount!==2)
  throw new ConflictException('Round not ready');
 if(await occupied(client,[user]))throw new ConflictException('Finish other matches first');
 const col=user===f.white_id?'white_ready_at':'black_ready_at';
 await client.query('UPDATE monthly_competition_fixtures SET '+col+'=COALESCE('+col+',clock_timestamp()) WHERE month=$1 AND fixture_id=$2',[month,id]);
}
async function activate(pool:Pool,candidate:Fixture){
 return transaction(pool,async client=>{
  const users=[candidate.white_id,candidate.black_id].sort();
  // All game creation uses user locks before inserting a new game. Never
  // acquire an existing game write lock after these locks; erasure owns
  // existing games first. Registration also follows user -> month order.
  const locked=await client.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[users]);
  if(locked.rowCount!==2||!await isEligible(client,users)||!await lockMonth(client,candidate.month))return false;
  const f=await fixture(client,candidate.month,candidate.fixture_id,true);
  if(!f||f.game_id||f.reviewed_at||!f.white_ready_at||!f.black_ready_at||
    f.white_id!==candidate.white_id||f.black_id!==candidate.black_id||
    !await readyWindow(client,f,true)||!await previousComplete(client,f)||!await stageAvailable(client,f))return false;
  const seats=await client.query('SELECT user_id FROM monthly_competition_entries WHERE month=$1 AND user_id=ANY($2::uuid[]) AND withdrawn_at IS NULL',[f.month,users]);
  if(seats.rowCount!==2||await occupied(client,users))return false;
  const id=randomUUID(),fen=new Chess().fen(),preset=parsePreset(f.time_control),clock=presetSettings(preset);
  if(!clock)throw Error('Tournament clock missing');
  await client.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated,clock_preset,white_ms,black_ms,turn_started_at,clock_mode) VALUES($1,$2,$3,'active',$4,$4,'tournament',false,$5,$6,$6,clock_timestamp(),'automatic')",[id,f.white_id,f.black_id,fen,preset,clock.initialMs]);
  await client.query('UPDATE monthly_competition_fixtures SET game_id=$3 WHERE month=$1 AND fixture_id=$2',[f.month,f.fixture_id,id]);
  // A queued public search cannot accidentally start a competing match.
  await client.query("UPDATE matchmaking_tickets SET closed_reason='cancelled' WHERE user_id=ANY($1::uuid[]) AND game_id IS NULL AND closed_reason IS NULL",[users]);
  return true;
 });
}
/** Persisted fixture rows are the durable jobs: retries/restarts cannot
 * create a second game. The time window deliberately prevents silent
 * late starts after outages. A missing player requires human review. */
export async function drainMonthlyFixtures(pool:Pool){
 const {rows}=await pool.query<Fixture>(`SELECT f.* FROM monthly_competition_fixtures f
 JOIN monthly_competitions t USING(month)
 WHERE t.state='scheduled' AND f.game_id IS NULL AND f.reviewed_at IS NULL
 AND f.white_ready_at IS NOT NULL AND f.black_ready_at IS NOT NULL
 AND f.scheduled_at<=clock_timestamp() AND f.scheduled_at>clock_timestamp()-interval '5 minutes'
 AND NOT EXISTS(SELECT 1 FROM monthly_competition_entries e WHERE e.month=f.month AND e.user_id IN (f.white_id,f.black_id) AND e.withdrawn_at IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM monthly_competition_fixtures p WHERE p.month=f.month AND ${predecessor('p','f')} AND ${unsettled('p')})
 ORDER BY f.scheduled_at,f.month,f.fixture_id LIMIT 100`);
 let started=0,failed=0;
 for(const f of rows){try{if(await activate(pool,f))started++;}catch{failed++;}}
 return {selected:rows.length,started,failed};
}
@Injectable()
export class MonthlyLiveWorker implements OnModuleInit,OnModuleDestroy{
 private timer:ReturnType<typeof setInterval>|null=null;
 private pending:Promise<unknown>|null=null;
 private analysisPending:Promise<unknown>|null=null;
 private bracketCursor='';
 constructor(private readonly db:Database){}
 onModuleInit(){
  this.timer=setInterval(()=>{
   if(!monthlyEnabled())return;
   if(process.env.ARENA_MONTHLY_ENGINE_ENABLED==='1'&&!this.analysisPending){
    this.analysisPending=runMonthlyAnalysis(this.db.pool).catch(()=>console.warn('Monthly analysis worker unavailable')).finally(()=>{this.analysisPending=null;});
   }
   if(this.pending)return;
   this.pending=drainMonthlyFixtures(this.db.pool).then(async r=>{if(r.failed)console.warn('Monthly fixture activation needs retry');
    await queueMonthlyAnalysis(this.db.pool);
    const {rows}=await this.db.pool.query<{month:string}>(`SELECT t.month FROM monthly_competitions t WHERE t.state='scheduled'
      AND NOT EXISTS(SELECT 1 FROM monthly_competition_publications p WHERE p.month=t.month)
      AND NOT EXISTS(SELECT 1 FROM monthly_competition_fixtures f WHERE f.month=t.month AND f.group_number IS NOT NULL AND ${unsettled('f')}) ORDER BY (t.month<=$1),t.month LIMIT 2`,[this.bracketCursor]);
    for(const row of rows){
     this.bracketCursor=row.month;
     try{await reconcileMonthlyBracket(this.db.pool,row.month);}catch{console.warn('Monthly bracket needs organizer review');}
    }
   }).catch(()=>console.warn('Monthly fixture worker unavailable')).finally(()=>{this.pending=null;});
  },2000);this.timer.unref();
 }
 async onModuleDestroy(){if(this.timer)clearInterval(this.timer);await Promise.all([this.pending,this.analysisPending]);}
}
// Trusted LOCAL operator only. There is no HTTP result-write endpoint.
// First adjudication is immutable except for the audited independent appeal
// workflow. Do not approve or sanction based on engine score alone.
export async function reviewMonthlyFixture(pool:MonthlyDb,month:string,id:string,decision:unknown,operator:unknown,reason:unknown){
 monthlyFixtureId(id);
 if(typeof operator!=='string'||!/^[A-Za-z0-9_.-]{1,64}$/.test(operator)||typeof reason!=='string'||reason.trim().length<12||reason.length>500||/[\u0000-\u001f\u007f]/.test(reason)||typeof decision!=='string'||!['accept','1-0','0-1','1/2-1/2','0-0'].includes(decision))throw new BadRequestException('Invalid review');
 return transaction(pool,async client=>{
  if(!await lockMonth(client,month))throw new ConflictException('Round unavailable');
  const f=await fixture(client,month,id,true);
  if(!f||f.reviewed_at)throw new ConflictException('Fixture unavailable or already reviewed');
  if(!await previousComplete(client,f))throw new ConflictException('Previous rounds not reviewed');
  let result:string,kind:'played'|'forfeit';
  if(f.game_id){
   const g=(await client.query<{state:string;result:string|null;competition:string;white_id:string;black_id:string;current_fen:string;reason:string|null}>('SELECT state,result,competition,white_id,black_id,current_fen,reason FROM games WHERE id=$1',[f.game_id])).rows[0];
   if(!g||g.state!=='finished'||g.competition!=='tournament'||g.white_id!==f.white_id||g.black_id!==f.black_id||!g.result)throw new ConflictException('Game is not finished');
   if((await client.query("SELECT 1 FROM fair_play_reports WHERE game_id=$1 AND status='pending' LIMIT 1",[f.game_id])).rowCount)throw new ConflictException('Resolve pending fair-play reports first');
   if((await client.query("SELECT 1 FROM game_moves WHERE game_id=$1 OFFSET 11 LIMIT 1",[f.game_id])).rowCount&&!(await client.query("SELECT 1 FROM monthly_competition_analysis WHERE game_id=$1 AND state='complete'",[f.game_id])).rowCount)throw new ConflictException('Completed engine evidence required before review');
   if(decision==='accept'&&(g.reason==='timeout'||g.reason==='resign')&&tournamentRuleEvidence(g.current_fen,g.result,g.reason).requiresExplicitReview)throw new ConflictException('Explicit arbiter decision required for uncertain mate possibility');
   result=decision==='accept'?g.result:decision;
   kind=result==='0-0'?'forfeit':'played';
  }else{
   if(decision==='accept'||decision==='1/2-1/2'||(await client.query("SELECT clock_timestamp()<$1::timestamptz+interval '5 minutes' AS early",[f.scheduled_at])).rows[0].early)throw new ConflictException('Only an adjudicated missed match can be reviewed');
   result=decision;kind='forfeit';
  }
  await client.query('UPDATE monthly_competition_fixtures SET reviewed_result=$3,reviewed_kind=$4,reviewed_at=clock_timestamp(),reviewer=$5,review_reason=$6 WHERE month=$1 AND fixture_id=$2',[month,id,result,kind,operator,reason.trim()]);
  return {fixtureId:id,result,kind,reviewed:true};
 });
}
export const monthlyStandings=bracketStandings;
