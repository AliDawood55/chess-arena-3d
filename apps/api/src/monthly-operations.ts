import {BadRequestException,ConflictException} from '@nestjs/common';
import type {Pool} from 'pg';
import {monthTransaction,validReason,type Fixture} from './monthly-bracket.js';
import {monthlyFixtureId} from './monthly-live.js';
import {competitionMonth} from './monthly-competition.js';

function operatorCheck(operator:unknown,reason:unknown){
 if(typeof operator!=='string'||!/^[A-Za-z0-9_.-]{1,64}$/.test(operator)||!validReason(reason))throw new BadRequestException('Invalid operator justification');
 return {operator,reason:reason.trim()};
}
export async function rescheduleMonthlyFixture(pool:Pool,month:string,id:string,value:unknown,operator:unknown,reason:unknown){
 monthlyFixtureId(id);const audit=operatorCheck(operator,reason);
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)||!Number.isFinite(Date.parse(value)))throw new BadRequestException('Use an ISO UTC timestamp');
 const at=new Date(value);
 // Reject normalizations such as February 31.
 if(at.toISOString()!==(value.includes('.')?value:value.replace('Z','.000Z')))throw new BadRequestException('Invalid timestamp');
 return monthTransaction(pool,month,async client=>{
  const f=(await client.query<Fixture>('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2 FOR UPDATE',[month,id])).rows[0];
  if(!f||f.game_id||f.reviewed_at)throw new ConflictException('Only an unstarted, unreviewed fixture can be rescheduled');
  const now=(await client.query<{at:Date}>('SELECT clock_timestamp() AS at')).rows[0].at;
  if(at.getTime()<now.getTime()+10*60000||at.getTime()>now.getTime()+30*86400000)throw new ConflictException('Reschedule at least ten minutes and at most thirty days ahead');
  await client.query('UPDATE monthly_competition_fixtures SET scheduled_at=$3,white_ready_at=NULL,black_ready_at=NULL WHERE month=$1 AND fixture_id=$2',[month,id,at]);
  await client.query("INSERT INTO monthly_competition_operations(month,action,fixture_id,old_scheduled_at,new_scheduled_at,operator_name,justification) VALUES($1,'reschedule',$2,$3,$4,$5,$6)",[month,id,f.scheduled_at,at,audit.operator,audit.reason]);
  return {rescheduled:true,fixtureId:id,scheduledAt:at};
 });
}
export async function cancelMonthlyCompetition(pool:Pool,input:unknown,operator:unknown,reason:unknown){
 const month=competitionMonth(input),audit=operatorCheck(operator,reason),client=await pool.connect();
 try{
  await client.query('BEGIN');
  const row=(await client.query<{state:string}>('SELECT state FROM monthly_competitions WHERE month=$1 FOR UPDATE',[month])).rows[0];
  if(!row)throw new ConflictException('Tournament unavailable');
  if(row.state==='cancelled'){await client.query('COMMIT');return {cancelled:true};}
  if((await client.query("SELECT 1 FROM monthly_competition_publications WHERE month=$1 UNION ALL SELECT 1 FROM monthly_competition_fixtures f JOIN games g ON g.id=f.game_id WHERE f.month=$1 AND g.state='active' UNION ALL SELECT 1 FROM monthly_competition_appeals WHERE month=$1 AND decision='pending' LIMIT 1",[month])).rowCount)throw new ConflictException('Cannot cancel a published event, active match or unresolved appeal');
  await client.query("UPDATE monthly_competitions SET state='cancelled',scheduled_at=NULL WHERE month=$1",[month]);
  await client.query("INSERT INTO monthly_competition_operations(month,action,operator_name,justification) VALUES($1,'cancel',$2,$3)",[month,audit.operator,audit.reason]);
  await client.query('COMMIT');return {cancelled:true};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
