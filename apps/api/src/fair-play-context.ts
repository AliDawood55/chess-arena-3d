import type {PoolClient} from 'pg';
import {loadFairPlayGraph} from './fair-play-graph.js';

type Executor=Pick<PoolClient,'query'>;
type Competition='ranked'|'tournament';
export type HistoryGame={opponent_id:string;result:string;white:boolean;plies:number;termination:string|null;delta:number|null};
type Signal='ranked_pair_concentration'|'ranked_one_sided_short_resignations'|'ranked_repeated_short_resignations'|'ranked_rating_reversal'|'engine_high_agreement';
const LIMIT=100;
const MIN_RANKED=8;
const WIN='1-0',LOSS='0-1';
function outcome(g:HistoryGame){
 if(g.result==='1/2-1/2')return 0;
 if(g.result!==WIN&&g.result!==LOSS)return null;
 return (g.result===WIN)===g.white?1:-1;
}
const shortResign=(g:HistoryGame)=>g.termination==='resign'&&g.plies<=4;

// Input is most recent first. Only the bounded, completed-game sample is
// counted. Forced tournament encounters are never used as ranked signals.
export function summarizeHistory(input:HistoryGame[],opponent:string,competition:Competition){
 const rows=input.slice(0,LIMIT),truncated=input.length>LIMIT;
 const pair=rows.filter(g=>g.opponent_id===opponent);
 const counts=(games:HistoryGame[])=>{
  let wins=0,losses=0,draws=0,shortWins=0,shortLosses=0,ratingDelta=0,ratingSamples=0;
  for(const g of games){
   const score=outcome(g);
   if(score===1){wins++;if(shortResign(g))shortWins++;}
   else if(score===-1){losses++;if(shortResign(g))shortLosses++;}
   else if(score===0)draws++;
   if(competition==='ranked'&&typeof g.delta==='number'&&Number.isFinite(g.delta)){ratingDelta+=g.delta;ratingSamples++;}
  }
  return {games:games.length,wins,losses,draws,shortWins,shortLosses,ratingDelta:competition==='ranked'?ratingDelta:null,ratingSamples};
 };
 const total=counts(rows),against=counts(pair),distinctOpponents=new Set(rows.map(g=>g.opponent_id)).size;
 const shortLossOpponents=new Set(rows.filter(g=>outcome(g)===-1&&shortResign(g)).map(g=>g.opponent_id)).size;
 // Split at the midpoint in chronological order, with complete rating events.
 // The two halves are coarse context, not a model of intent.
 const chronological=rows.slice().reverse(),half=Math.floor(rows.length/2),first=chronological.slice(0,half),second=chronological.slice(half);
 const prior=counts(first),later=counts(second);
 const completeRatings=competition==='ranked'&&total.ratingSamples===rows.length;
 const signals:Signal[]=[];
 if(competition==='ranked'&&!truncated&&rows.length>=MIN_RANKED){
  if(against.games>=5&&against.games*2>=total.games)signals.push('ranked_pair_concentration');
  if(against.games>=5&&(against.shortWins>=4||against.shortLosses>=4))signals.push('ranked_one_sided_short_resignations');
  if(total.shortLosses>=4&&shortLossOpponents>=3)signals.push('ranked_repeated_short_resignations');
  if(completeRatings&&prior.shortLosses>=3&&prior.ratingDelta!==null&&prior.ratingDelta<=-60&&later.ratingDelta!==null&&later.ratingDelta>=60)signals.push('ranked_rating_reversal');
 }
 return {total,against,distinctOpponents,shortLossOpponents,truncated,completeRatings,priorRatingDelta:prior.ratingDelta,laterRatingDelta:later.ratingDelta,signals};
}

type Dict=Record<string,unknown>;
const object=(value:unknown):Dict=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Dict:{};
const finite=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)?v:null;
export function summarizeEngine(evidence:unknown,color:'w'|'b'){
 const p=object(object(object(evidence).players)[color]);
 // Derive coverage from per-position data rather than trusting totals.
 const positions=Array.isArray(p.positions)?p.positions.slice(0,12).map(object).filter(r=>typeof r.played==='string'&&typeof r.best==='string'&&typeof r.legalCount==='number'&&r.legalCount>=2):[];
 const cp=positions.map(r=>finite(r.cpLoss)).filter((v):v is number=>v!==null&&v>=0);
 const matched=positions.filter(r=>r.played===r.best).length;
 const mean=cp.length?Math.round(cp.reduce((sum,n)=>sum+n,0)/cp.length):null;
 const signals:Signal[]=[];
 if(positions.length>=10&&cp.length>=8&&matched*10>=positions.length*9&&mean!==null&&mean<=15)signals.push('engine_high_agreement');
 return {samples:positions.length,centipawnSamples:cp.length,matched,meanCentipawnLoss:mean,serverIntervals:finite(p.serverMoveIntervalSamples),medianServerIntervalMs:finite(p.medianServerMoveIntervalMs),lowerQuartileServerIntervalMs:finite(p.lowerQuartileServerMoveIntervalMs),upperQuartileServerIntervalMs:finite(p.upperQuartileServerMoveIntervalMs),signals};
}
function priority(signals:Signal[],sampled:boolean){
 return signals.length>=2?'multiple-signals':signals.length===1?'review-suggested':sampled?'no-pattern-flagged':'insufficient-sample';
}
// Each side/color scan is independently capped before enrichment and uses
// a matching partial index. Anchor time prevents later games affecting an
// earlier case. No emails, opponent IDs or other private profile data leave
// this module, and no account/game/ratings are mutated.
async function history(db:Executor,user:string,other:string,competition:Competition,ended:Date){
 const rows=(await db.query<HistoryGame>(`
 WITH candidates AS (
  (SELECT id,white_id,black_id,result,reason,ended_at FROM games
   WHERE white_id=$1 AND competition=$2 AND competition IN ('ranked','tournament')
   AND state='finished' AND result IS NOT NULL AND ended_at IS NOT NULL
   AND ended_at>$3::timestamptz-interval '30 days' AND ended_at<=$3::timestamptz
   ORDER BY ended_at DESC,id DESC LIMIT 101)
  UNION ALL
  (SELECT id,white_id,black_id,result,reason,ended_at FROM games
   WHERE black_id=$1 AND competition=$2 AND competition IN ('ranked','tournament')
   AND state='finished' AND result IS NOT NULL AND ended_at IS NOT NULL
   AND ended_at>$3::timestamptz-interval '30 days' AND ended_at<=$3::timestamptz
   ORDER BY ended_at DESC,id DESC LIMIT 101)
 ), recent AS (SELECT * FROM candidates ORDER BY ended_at DESC,id DESC LIMIT 101)
 SELECT CASE WHEN g.white_id=$1 THEN g.black_id ELSE g.white_id END AS opponent_id,
   g.result,g.white_id=$1 AS white,g.reason AS termination,
   COALESCE((SELECT max(m.ply) FROM game_moves m WHERE m.game_id=g.id),0)::int AS plies,
   (r.new_rating-r.previous_rating)::int AS delta
 FROM recent g LEFT JOIN rating_events r ON r.game_id=g.id AND r.user_id=$1
 ORDER BY g.ended_at DESC,g.id DESC`,[user,competition,ended])).rows;
 return summarizeHistory(rows,other,competition);
}

export async function loadFairPlayContext(db:Executor,gameId:string,evidence:unknown){
 const anchor=(await db.query<{white_id:string;black_id:string;ended_at:Date}>(`
 SELECT g.white_id,g.black_id,g.ended_at FROM games g
 JOIN users w ON w.id=g.white_id AND w.deleted_at IS NULL
 JOIN users b ON b.id=g.black_id AND b.deleted_at IS NULL
 WHERE g.id=$1 AND g.state='finished' AND g.result IS NOT NULL AND g.ended_at IS NOT NULL
 AND g.competition IN ('ranked','tournament')`,[gameId])).rows[0];
 if(!anchor)return null;
 async function side(color:'w'|'b',user:string,other:string){
  const ranked=await history(db,user,other,'ranked',anchor.ended_at),tournament=await history(db,user,other,'tournament',anchor.ended_at);
  const engine=summarizeEngine(evidence,color),signals=[...ranked.signals,...engine.signals];
  return {ranked,tournament,engine,signals,priority:priority(signals,(!ranked.truncated&&ranked.total.games>=MIN_RANKED)||engine.samples>=10)};
 }
 const white=await side('w',anchor.white_id,anchor.black_id),black=await side('b',anchor.black_id,anchor.white_id);
 const graph=await loadFairPlayGraph(db,anchor.white_id,anchor.black_id,anchor.ended_at);
 return {version:'fair-play-context-v2',windowDays:30,asOf:anchor.ended_at,white,black,graph,warning:'Uncalibrated review-priority signals; not a probability or verdict. Scheduled rematches, skill, network delay and missing data can explain patterns. Human review only.'};
}
