import {BadRequestException,ConflictException} from '@nestjs/common';
import type {PoolClient} from 'pg';
import type {MonthlyDb} from './monthly-transaction.js';
import {monthTransaction,validReason,predecessor,type Fixture} from './monthly-bracket.js';

const operatorPattern=/^[A-Za-z0-9_.-]{1,64}$/;
// Caller already holds the user's authenticated session lock. Serialize with
// review, advancement and publication using the same competition-row lock.
export async function submitMonthlyAppeal(client:PoolClient,month:string,id:string,user:string,reason:unknown){
 if(!validReason(reason))throw new BadRequestException('A reason of 12 to 500 characters is required');
 if(!(await client.query("SELECT 1 FROM monthly_competitions WHERE month=$1 AND state='scheduled' FOR UPDATE",[month])).rowCount)throw new ConflictException('Tournament unavailable');
 const f=(await client.query<Fixture>('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2 FOR UPDATE',[month,id])).rows[0];
 if(!f||![f.white_id,f.black_id].includes(user)||!f.reviewed_at||!f.reviewed_result)throw new ConflictException('Appeal unavailable');
 if((await client.query('SELECT 1 FROM monthly_competition_appeals WHERE month=$1 AND fixture_id=$2 AND appellant_id=$3',[month,id,user])).rowCount)return {accepted:true};
 if(!(await client.query("SELECT 1 FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2 AND reviewed_at>clock_timestamp()-interval '5 minutes'",[month,id])).rowCount)throw new ConflictException('Appeal window closed');
 if((await client.query('SELECT 1 FROM monthly_competition_publications WHERE month=$1',[month])).rowCount)throw new ConflictException('Championship published');
 await client.query('INSERT INTO monthly_competition_appeals(month,fixture_id,appellant_id,reason,original_result) VALUES($1,$2,$3,$4,$5)',[month,id,user,reason.trim(),f.reviewed_result]);
 return {accepted:true};
}
export async function decideMonthlyAppeal(pool:MonthlyDb,month:string,id:string,user:string,result:unknown,operator:unknown,reason:unknown){
 if(typeof operator!=='string'||!operatorPattern.test(operator)||!validReason(reason)||typeof user!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user)||typeof result!=='string'||!['deny','1-0','0-1','1/2-1/2','0-0'].includes(result))throw new BadRequestException('Invalid appeal decision');
 return monthTransaction(pool,month,async client=>{
  if((await client.query('SELECT 1 FROM monthly_competition_publications WHERE month=$1',[month])).rowCount)throw new ConflictException('Championship published');
  const f=(await client.query<Fixture&{reviewer:string}>('SELECT * FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2 FOR UPDATE',[month,id])).rows[0];
  if(!f||!f.reviewed_at||f.reviewer===operator)throw new ConflictException('An independent reviewer is required');
  const appeal=(await client.query<{decision:string}>('SELECT decision FROM monthly_competition_appeals WHERE month=$1 AND fixture_id=$2 AND appellant_id=$3 FOR UPDATE',[month,id,user])).rows[0];
  if(!appeal||appeal.decision!=='pending')throw new ConflictException('Appeal not pending');
  // No appeal can rewrite a result after a dependent game has started.
  if((await client.query(`SELECT 1 FROM monthly_competition_fixtures p JOIN monthly_competition_fixtures f USING(month)
   WHERE p.fixture_id=$2 AND p.month=$1 AND ${predecessor('p','f')} AND (f.game_id IS NOT NULL OR f.reviewed_at IS NOT NULL) LIMIT 1`,[month,id])).rowCount)throw new ConflictException('Dependent game already started');
  if(result!=='deny'&&!f.game_id&&result==='1/2-1/2')throw new BadRequestException('A missing game cannot be a played draw');
  await client.query("UPDATE monthly_competition_appeals SET decision=$4,decided_at=clock_timestamp(),reviewer=$5,justification=$6,corrected_result=$7 WHERE month=$1 AND fixture_id=$2 AND appellant_id=$3",[month,id,user,result==='deny'?'denied':'upheld',operator,reason.trim(),result==='deny'?null:result]);
  if(result!=='deny'){
   const kind=!f.game_id||result==='0-0'?'forfeit':'played';
   // Preserve original reviewer/reason and original decision in the appeal.
   await client.query('UPDATE monthly_competition_fixtures SET reviewed_result=$3,reviewed_kind=$4,reviewed_at=clock_timestamp() WHERE month=$1 AND fixture_id=$2',[month,id,result,kind]);
  }
  return {accepted:true,decision:result==='deny'?'denied':'upheld'};
 });
}
