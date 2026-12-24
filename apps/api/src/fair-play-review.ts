import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {loadFairPlayContext} from './fair-play-context.js';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Decision='dismiss'|'review'|'restrict'|'clear';
type PairGame={competition:string;result:string;subject_white:boolean;plies:number;delta:number|null};
export function summarizePairHistory(rows:PairGame[]){
 const sample=rows.slice(0,100);
 const summarize=(competition:string)=>{
  const games=sample.filter(g=>g.competition===competition);
  let wins=0,losses=0,draws=0,earlyWins=0,earlyLosses=0,ratingChange=0;
  for(const g of games){
   if(g.result==='1/2-1/2')draws++;
   else if((g.result==='1-0')===g.subject_white){wins++;if(g.plies<=4)earlyWins++;}
   else{losses++;if(g.plies<=4)earlyLosses++;}
   ratingChange+=g.delta??0;
  }
  return {games:games.length,wins,losses,draws,earlyWins,earlyLosses,ratingChange};
 };
 return {windowDays:30,truncated:rows.length>100,ranked:summarize('ranked'),tournament:summarize('tournament'),
  warning:'Tournament rematches may be required by the schedule. These are context counts, not a collusion verdict.'};
}
export async function reviewQueue(pool:Pool){
 return (await pool.query("SELECT id,game_id,reason,created_at FROM fair_play_reports WHERE status='pending' ORDER BY created_at,id LIMIT 100")).rows;
}
export async function inspectReport(pool:Pool,id:string){
 if(!uuid.test(id))throw Error('Invalid report ID');
 const client=await pool.connect();
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const {rows}=await client.query("SELECT r.id,r.game_id,r.reason,r.status,r.created_at,r.subject_id,u.username AS subject,g.competition,g.result,g.reason AS termination,g.initial_fen,g.ended_at,u.ranked_restricted_until FROM fair_play_reports r JOIN users u ON u.id=r.subject_id JOIN games g ON g.id=r.game_id WHERE r.id=$1",[id]);
  const report=rows[0];if(!report)throw Error('Report not found');
  const moves=(await client.query("SELECT ply,CASE WHEN user_id=$2 THEN 'subject' ELSE 'opponent' END AS player,from_square,to_square,promotion,san,created_at FROM game_moves WHERE game_id=$1 ORDER BY ply LIMIT 513",[report.game_id,report.subject_id])).rows;
  const signals=(await client.query("SELECT game_id,kind,created_at FROM fair_play_signals WHERE user_id=$1 AND created_at>clock_timestamp()-interval '30 days' ORDER BY created_at DESC LIMIT 100",[report.subject_id])).rows;
  const history=(await client.query("SELECT action,operator_name,justification,restricted_until,created_at FROM fair_play_audit WHERE report_id=$1 ORDER BY created_at,id LIMIT 100",[id])).rows;
  // Context for possible collusion: compare the same pair, separate
  // scheduled tournament encounters from ranked rematches, and cap reads.
  const pairRows=(await client.query<{competition:string;result:string;subject_white:boolean;plies:number;delta:number|null}>(`
   WITH anchor AS (SELECT white_id,black_id FROM games WHERE id=$1),
   recent AS (SELECT g.id,g.competition,g.result,g.white_id,g.ended_at FROM games g CROSS JOIN anchor a
    WHERE g.state='finished' AND g.result IS NOT NULL AND g.competition IN ('ranked','tournament')
    AND g.ended_at>statement_timestamp()-interval '30 days'
    AND ((g.white_id=a.white_id AND g.black_id=a.black_id) OR (g.white_id=a.black_id AND g.black_id=a.white_id))
    ORDER BY g.ended_at DESC,g.id LIMIT 101)
   SELECT r.competition,r.result,r.white_id=$2 AS subject_white,COALESCE((SELECT max(m.ply) FROM game_moves m WHERE m.game_id=r.id),0)::int AS plies,
    (e.new_rating-e.previous_rating)::int AS delta FROM recent r LEFT JOIN rating_events e ON e.game_id=r.id AND e.user_id=$2 ORDER BY r.ended_at DESC,r.id`,[report.game_id,report.subject_id])).rows;
  const pairSummary=summarizePairHistory(pairRows);
  const engine=report.competition==='tournament'?((await client.query('SELECT state,attempts,completed_at,evidence FROM monthly_competition_analysis WHERE game_id=$1',[report.game_id])).rows[0]??null):null;
  const context=await loadFairPlayContext(client,report.game_id,engine?.evidence);
  await client.query('COMMIT');
  return {context,report,moves:moves.slice(0,512),movesTruncated:moves.length>512,signals,history,pairSummary,engine,warning:'Reports, short games, repeated pairings and engine similarity are not proof of cheating. Review the full evidence; no automatic sanctions.'};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
export async function applyReview(pool:Pool,id:string,action:Decision,operator:string,justification:string,days=0){
 if(!uuid.test(id)||!['dismiss','review','restrict','clear'].includes(action)||!/^[A-Za-z0-9_.-]{1,64}$/.test(operator)||justification.trim().length<12||justification.length>500||/[\u0000-\u001f\u007f]/.test(justification))throw Error('Invalid review decision');
 if(!Number.isInteger(days)||(action==='restrict'?(days<1||days>30):days!==0))throw Error('Restriction must be 1–30 days; other decisions take no duration');
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const {rows}=await client.query<{subject_id:string;status:string}>('SELECT subject_id,status FROM fair_play_reports WHERE id=$1 FOR UPDATE',[id]);
  const report=rows[0];if(!report)throw Error('Report not found');
  if(report.status!=='pending'&&(action==='dismiss'||action==='review'))throw Error('Report already reviewed');
  if(report.status==='dismissed'&&action==='restrict')throw Error('Cannot restrict on a dismissed report');
  if((await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL FOR NO KEY UPDATE',[report.subject_id])).rowCount!==1)throw Error('Account unavailable');
  if(action==='restrict')await client.query("UPDATE users SET ranked_restricted_until=GREATEST(COALESCE(ranked_restricted_until,clock_timestamp()),clock_timestamp()+$2::int*interval '1 day') WHERE id=$1",[report.subject_id,days]);
  if(action==='clear')await client.query('UPDATE users SET ranked_restricted_until=NULL WHERE id=$1',[report.subject_id]);
  if(report.status==='pending')await client.query('UPDATE fair_play_reports SET status=$2,reviewed_at=clock_timestamp() WHERE id=$1',[id,action==='dismiss'?'dismissed':'reviewed']);
  const current=(await client.query<{ranked_restricted_until:Date|null}>('SELECT ranked_restricted_until FROM users WHERE id=$1',[report.subject_id])).rows[0].ranked_restricted_until;
  await client.query('INSERT INTO fair_play_audit(id,report_id,subject_id,action,operator_name,justification,restricted_until) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),id,report.subject_id,action,operator,justification.trim(),current]);
  await client.query('COMMIT');
  return {reviewed:true,action,restrictedUntil:current};
 }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
