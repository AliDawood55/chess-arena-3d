import {BadRequestException,ConflictException} from '@nestjs/common';
import {monthTransaction,unsettled} from './monthly-bracket.js';
import type {MonthlyDb} from './monthly-transaction.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Called by the authenticated staff transaction, which owns the actor and
// event locks. Do not acquire participant user locks after the month lock.
export async function adjudicateWithdrawal(db:MonthlyDb,month:string,player:unknown,actor:string,resolve:boolean){
 if(typeof player!=='string'||!uuid.test(player)||!uuid.test(actor)||player===actor)throw new BadRequestException('Invalid participant identity');
 return monthTransaction(db,month,async client=>{
  if(!(await client.query("SELECT 1 FROM monthly_competitions t WHERE t.month=$1 AND t.rules_version='royal-monthly-v2' AND NOT EXISTS(SELECT 1 FROM monthly_competition_publications p WHERE p.month=t.month)",[month])).rowCount)throw new ConflictException('Withdrawal adjudication unavailable for this event');
  const entry=(await client.query<{withdrawn_at:Date|null;withdrawal_resolved_at:Date|null;group_number:number}>('SELECT withdrawn_at,withdrawal_resolved_at,group_number FROM monthly_competition_entries WHERE month=$1 AND user_id=$2 AND draw_number IS NOT NULL FOR UPDATE',[month,player])).rows[0];
  if(!entry)throw new ConflictException('Frozen tournament participant unavailable');
  if((await client.query("SELECT 1 FROM monthly_competition_fixtures f JOIN games g ON g.id=f.game_id WHERE f.month=$1 AND (f.white_id=$2 OR f.black_id=$2) AND g.state='active' LIMIT 1",[month,player])).rowCount)throw new ConflictException('Finish the active match before recording withdrawal');
  if(!resolve){
   if(entry.withdrawn_at)throw new ConflictException('Withdrawal already recorded');
   await client.query('UPDATE monthly_competition_entries SET withdrawn_at=clock_timestamp() WHERE month=$1 AND user_id=$2',[month,player]);
   await client.query('UPDATE monthly_competition_fixtures SET white_ready_at=NULL,black_ready_at=NULL WHERE month=$1 AND game_id IS NULL AND reviewed_at IS NULL AND (white_id=$2 OR black_id=$2)',[month,player]);
   return {withdrawn:true,resolved:false};
  }
  if(!entry.withdrawn_at||entry.withdrawal_resolved_at)throw new ConflictException('Unresolved withdrawal required');
  if((await client.query("SELECT 1 FROM monthly_staff_audit WHERE month=$1 AND target_id=$2 AND action='withdraw' AND actor_id=$3",[month,player,actor])).rowCount)throw new ConflictException('Independent arbiter required');
  // No recalculation once a frozen qualification/knockout draw exists.
  if((await client.query('SELECT 1 FROM monthly_competition_fixtures WHERE month=$1 AND group_number IS NULL LIMIT 1',[month])).rowCount)throw new ConflictException('Withdrawal after qualification requires organizer review');
  const evidence=(await client.query<{total:number;unsettled:number}>(`SELECT count(*)::int AS total,count(*) FILTER(WHERE ${unsettled('f')})::int AS unsettled FROM monthly_competition_fixtures f WHERE f.month=$1 AND f.group_number IS NOT NULL AND (f.white_id=$2 OR f.black_id=$2)`,[month,player])).rows[0];
  if(evidence.total!==9||evidence.unsettled!==0)throw new ConflictException('Review all nine group fixtures and complete appeal windows first');
  if((await client.query<{remaining:number}>('SELECT count(*)::int AS remaining FROM monthly_competition_entries WHERE month=$1 AND group_number=$2 AND withdrawn_at IS NULL',[month,entry.group_number])).rows[0].remaining<2)throw new ConflictException('At least two eligible seats in every group are required');
  await client.query('UPDATE monthly_competition_entries SET withdrawal_resolved_at=clock_timestamp(),withdrawal_resolved_by=$3 WHERE month=$1 AND user_id=$2',[month,player,actor]);
  return {withdrawn:true,resolved:true};
 });
}
