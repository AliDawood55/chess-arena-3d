import {BadRequestException,ConflictException,Injectable,OnModuleDestroy,OnModuleInit} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {Chess} from 'chess.js';
import type {Pool,PoolClient} from 'pg';
import {Database} from './database.js';
import {monthlySchedule,groupStandings,monthlyQualification,type GroupResult} from '../../../packages/chess-core/competition.js';

type Fixture={month:string;fixture_id:string;round_number:number;white_id:string;black_id:string;scheduled_at:Date;white_ready_at:Date|null;black_ready_at:Date|null;game_id:string|null;reviewed_at:Date|null;reviewed_kind:'played'|'forfeit'|null;reviewed_result:GroupResult['result']|null;time_control:string};
type Executor=Pick<PoolClient,'query'>;
const fixturePattern=/^G(?:[1-9]|10)-R[1-9]-B[1-5]$/;
export const monthlyEnabled=()=>process.env.ARENA_MONTHLY_ENABLED==='1'&&['development','test'].includes(process.env.NODE_ENV||'');
export const monthlyFixtureId=(value:unknown)=>{
 if(typeof value!=='string'||!fixturePattern.test(value))throw new BadRequestException('Invalid tournament fixture');
 return value;
};
async function transaction<T>(pool:Pool,fn:(client:PoolClient)=>Promise<T>){
 const client=await pool.connect();
 try{await client.query('BEGIN');const value=await fn(client);await client.query('COMMIT');return value;}
 catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
async function lockMonth(client:PoolClient,month:string){
 return (await client.query("SELECT 1 FROM monthly_competitions WHERE month=$1 AND state='scheduled' FOR UPDATE",[month])).rowCount===1;
}
async function previousComplete(client:Executor,f:Fixture){
 return !(await client.query('SELECT 1 FROM monthly_competition_fixtures WHERE month=$1 AND round_number<$2 AND reviewed_at IS NULL LIMIT 1',[f.month,f.round_number])).rowCount;
}
async function fixture(client:Executor,month:string,id:string,lock=false){
 return (await client.query<Fixture>('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2'+(lock?' FOR UPDATE':''),[month,id])).rows[0];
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
 if(!await previousComplete(client,f)||!await readyWindow(client,f,false)||!await isEligible(client,[user])||
   (await client.query('SELECT 1 FROM monthly_competition_entries WHERE month=$1 AND user_id=$2 AND withdrawn_at IS NULL',[month,user])).rowCount!==1)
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
    !await readyWindow(client,f,true)||!await previousComplete(client,f))return false;
  const seats=await client.query('SELECT user_id FROM monthly_competition_entries WHERE month=$1 AND user_id=ANY($2::uuid[]) AND withdrawn_at IS NULL',[f.month,users]);
  if(seats.rowCount!==2||await occupied(client,users))return false;
  const id=randomUUID(),fen=new Chess().fen();
  await client.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,competition,rated,clock_preset,white_ms,black_ms,turn_started_at,clock_mode) VALUES($1,$2,$3,'active',$4,$4,'tournament',false,'15+10',900000,900000,clock_timestamp(),'automatic')",[id,f.white_id,f.black_id,fen]);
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
 AND NOT EXISTS(SELECT 1 FROM monthly_competition_fixtures p WHERE p.month=f.month AND p.round_number<f.round_number AND p.reviewed_at IS NULL)
 ORDER BY f.scheduled_at,f.month,f.fixture_id LIMIT 100`);
 let started=0,failed=0;
 for(const f of rows){try{if(await activate(pool,f))started++;}catch{failed++;}}
 return {selected:rows.length,started,failed};
}
@Injectable()
export class MonthlyLiveWorker implements OnModuleInit,OnModuleDestroy{
 private timer:ReturnType<typeof setInterval>|null=null;
 private pending:Promise<unknown>|null=null;
 constructor(private readonly db:Database){}
 onModuleInit(){
  this.timer=setInterval(()=>{
   if(!monthlyEnabled()||this.pending)return;
   this.pending=drainMonthlyFixtures(this.db.pool).then(r=>{if(r.failed)console.warn('Monthly fixture activation needs retry');}).catch(()=>console.warn('Monthly fixture worker unavailable')).finally(()=>{this.pending=null;});
  },2000);this.timer.unref();
 }
 async onModuleDestroy(){if(this.timer)clearInterval(this.timer);await this.pending;}
}
// Trusted LOCAL operator only. There is no HTTP result-write endpoint.
// One immutable decision per fixture; an appeal/reversal ledger is a
// production release gate. Do not approve based on engine score alone.
export async function reviewMonthlyFixture(pool:Pool,month:string,id:string,decision:unknown,operator:unknown,reason:unknown){
 monthlyFixtureId(id);
 if(typeof operator!=='string'||!/^[A-Za-z0-9_.-]{1,64}$/.test(operator)||typeof reason!=='string'||reason.trim().length<12||reason.length>500||/[\u0000-\u001f\u007f]/.test(reason)||typeof decision!=='string'||!['accept','1-0','0-1','1/2-1/2','0-0'].includes(decision))throw new BadRequestException('Invalid review');
 return transaction(pool,async client=>{
  if(!await lockMonth(client,month))throw new ConflictException('Round unavailable');
  const f=await fixture(client,month,id,true);
  if(!f||f.reviewed_at)throw new ConflictException('Fixture unavailable or already reviewed');
  if(!await previousComplete(client,f))throw new ConflictException('Previous rounds not reviewed');
  let result:string,kind:'played'|'forfeit';
  if(f.game_id){
   const g=(await client.query<{state:string;result:string|null;competition:string;white_id:string;black_id:string}>('SELECT state,result,competition,white_id,black_id FROM games WHERE id=$1',[f.game_id])).rows[0];
   if(!g||g.state!=='finished'||g.competition!=='tournament'||g.white_id!==f.white_id||g.black_id!==f.black_id||!g.result)throw new ConflictException('Game is not finished');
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
export async function monthlyStandings(db:Executor,month:string){
 const entrants=(await db.query<{id:string;rating:number;drawNumber:number;name:string;withdrawn:boolean}>(`SELECT e.user_id AS id,e.seed_rating AS rating,e.draw_number AS "drawNumber",
 CASE WHEN u.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(u.display_name,u.username) END AS name,e.withdrawn_at IS NOT NULL AS withdrawn
 FROM monthly_competition_entries e JOIN users u ON u.id=e.user_id WHERE e.month=$1 AND e.draw_number IS NOT NULL`,[month])).rows;
 if(entrants.length!==100)throw Error('Frozen tournament roster unavailable');
 const schedule=monthlySchedule(entrants);
 const matches=(await db.query<Fixture>('SELECT * FROM monthly_competition_fixtures WHERE month=$1',[month])).rows;
 const byId=new Map(matches.map(m=>[m.fixture_id,m]));
 // Never calculate qualification from an inconsistent reconstructed draw.
 if(matches.length!==450||schedule.rounds.some(r=>r.matches.some(m=>{const f=byId.get(m.id);return !f||m.whiteId!==f.white_id||m.blackId!==f.black_id;})))throw Error('Frozen tournament schedule mismatch');
 const results=matches.filter(m=>m.reviewed_at).map(m=>({matchId:m.fixture_id,kind:m.reviewed_kind!,result:m.reviewed_result!}));
 const table=groupStandings(schedule,results),names=new Map(entrants.map(p=>[p.id,p.name]));
 const q=monthlyQualification(schedule,results,{withdrawn:entrants.filter(p=>p.withdrawn).map(p=>p.id)});
 return {settled:table.settled,total:table.total,complete:table.complete,
 groups:table.groups.map(g=>({id:g.id,players:g.players.map(p=>({name:names.get(p.id),rank:p.rank,played:p.played,points:p.points,sonnebornBerger:p.sonnebornBerger,wins:p.wins}))})),
 qualification:{status:q.status,...(q.status==='qualified'?{players:q.players.map(p=>({name:names.get(p.id),seed:p.seed,group:p.group}))}:{} )}};
}
