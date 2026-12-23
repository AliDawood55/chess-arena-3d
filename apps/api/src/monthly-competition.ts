import {BadRequestException,Body,ConflictException,Controller,ForbiddenException,Get,HttpCode,HttpException,Injectable,NotFoundException,Param,Post,Req} from '@nestjs/common';
import {randomInt} from 'node:crypto';
import type {Request} from 'express';
import type {Pool,PoolClient} from 'pg';
import {Accounts} from './accounts.js';
import {Database} from './database.js';
import {config} from './config.js';
import {consume} from './http.js';
import {MONTHLY_FORMAT,monthlySchedule,seasonForMonth} from '../../../packages/chess-core/competition.js';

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
async function getMonth(db:Executor,month:string,lock=false){
 const row=(await db.query<MonthRow>('SELECT *,clock_timestamp() AS now FROM monthly_competitions WHERE month=$1'+(lock?' FOR UPDATE':''),[month])).rows[0];
 if(!row)throw new NotFoundException('Monthly competition not found');
 // Re-read the authoritative clock after acquiring the row lock. The
 // SELECT expression itself can be evaluated before waiting on the lock.
 if(lock)row.now=(await db.query<{at:Date}>('SELECT clock_timestamp() AS at')).rows[0].at;
 return row;
}
async function eligible(db:Executor,user:string){
 return !!(await db.query('SELECT 1 FROM users WHERE id=$1 AND deleted_at IS NULL AND verified_at IS NOT NULL AND COALESCE(ranked_restricted_until<=clock_timestamp(),true)',[user])).rowCount;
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
 const view={month,season:seasonForMonth(month),rulesVersion:row.rules_version,phase:phase(row),capacity:100,registrationLimit:maxApplications,...counts,registrationOpensAt:row.registration_opens_at,registrationClosesAt:row.registration_closes_at,checkinClosesAt:row.checkin_closes_at,firstRoundAt:row.first_round_at,format:MONTHLY_FORMAT};
 if(!user)return view;
 const entry=(await db.query<Entry>('SELECT joined_at,checked_in_at,draw_number,withdrawn_at,group_number,seat_number FROM monthly_competition_entries WHERE month=$1 AND user_id=$2',[month,user])).rows[0];
 const ownFixtures=entry?.draw_number&&!entry.withdrawn_at?(await db.query(`SELECT fixture_id AS id,round_number AS round,board_number AS board,scheduled_at AS "scheduledAt",time_control AS "timeControl",
 CASE WHEN white_id=$2 THEN 'white' ELSE 'black' END AS color
 FROM monthly_competition_fixtures WHERE month=$1 AND (white_id=$2 OR black_id=$2) ORDER BY round_number`,[month,user])).rows:[];
 return {...view,entry:entry?{registered:true,checkedIn:!!entry.checked_in_at,selected:entry.draw_number!==null,withdrawn:!!entry.withdrawn_at,group:entry.group_number,seat:entry.seat_number}:null,eligible:await eligible(db,user),fixtures:ownFixtures};
}
// Internal operator entrypoints: no HTTP route creates or freezes a tournament.
export async function createMonthlyCompetition(pool:Pool,input:unknown){
 const c=monthlyCalendar(input);
 await pool.query(`INSERT INTO monthly_competitions(month,rules_version,registration_opens_at,registration_closes_at,checkin_closes_at,first_round_at)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(month) DO NOTHING`,[c.month,MONTHLY_FORMAT.version,c.registrationOpensAt,c.registrationClosesAt,c.checkinClosesAt,c.firstRoundAt]);
 return status(pool,c.month);
}
export async function freezeMonthlyCompetition(pool:Pool,input:unknown){
 const month=competitionMonth(input),client=await pool.connect();
 try{
  await client.query('BEGIN');
  const row=await getMonth(client,month,true);
  if(row.state==='scheduled'){const s=await status(client,month);await client.query('COMMIT');return s;}
  if(row.state!=='registration'||row.now<row.checkin_closes_at||row.now>=row.first_round_at)throw new ConflictException('Schedule after check-in and before round one');
  // Entry locks serialize against account erasure. No new user locks
  // after the competition lock, preserving the existing user->month order.
  const chosen=(await client.query<{id:string;rating:number}>(`SELECT e.user_id AS id,COALESCE(r.rating,1200)::int AS rating
  FROM monthly_competition_entries e JOIN users u ON u.id=e.user_id LEFT JOIN ratings r ON r.user_id=u.id
  WHERE e.month=$1 AND e.checked_in_at IS NOT NULL AND e.withdrawn_at IS NULL AND u.deleted_at IS NULL
  AND u.verified_at IS NOT NULL AND COALESCE(u.ranked_restricted_until<=clock_timestamp(),true)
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
  const s=await status(client,month);await client.query('COMMIT');return s;
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
@Injectable()
export class MonthlyCompetition {
 constructor(private readonly db:Database,private readonly accounts:Accounts){}
 private enabled(){
  // No production registration until the live-game, withdrawal,
  // appeal and result-finalization integration is complete.
  if(process.env.ARENA_MONTHLY_ENABLED!=='1'||!['development','test'].includes(process.env.NODE_ENV||''))throw new NotFoundException('Monthly competition unavailable');
 }
 async view(input:unknown){this.enabled();return status(this.db.pool,competitionMonth(input));}
 async own(token:string|null,input:unknown){this.enabled();const month=competitionMonth(input);return this.accounts.withShopAccount(token,(client,user)=>status(client,month,user));}
 async act(token:string|null,input:unknown,data:unknown){
  this.enabled();const month=competitionMonth(input);
  const value=data as {action?:unknown;rulesVersion?:unknown};
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==2||typeof value.action!=='string'||!['register','check-in','withdraw'].includes(value.action)||value.rulesVersion!==MONTHLY_FORMAT.version)throw new BadRequestException('Accept the current competition rules');
  const user=await this.accounts.me(token);
  if(!await consume(this.db,'monthly:'+user.id,20,60))throw new HttpException('Try again later',429);
  return this.accounts.withShopAccount(token,async(client,id)=>{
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
 @Get('competitions/monthly/:month') view(@Param('month') month:string){return this.competition.view(month);}
 @Get('me/competitions/monthly/:month') own(@Param('month') month:string,@Req() req:Request){return this.competition.own(this.token(req),month);}
 @Post('me/competitions/monthly/:month') @HttpCode(200)
 act(@Param('month') month:string,@Req() req:Request,@Body() data:unknown){
  if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');
  return this.competition.act(this.token(req),month,data);
 }
}
