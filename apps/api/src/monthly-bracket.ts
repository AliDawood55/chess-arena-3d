import {BadRequestException,ConflictException} from '@nestjs/common';
import type {PoolClient} from 'pg';
import {inMonthlyTransaction,type MonthlyDb} from './monthly-transaction.js';
import {monthlySchedule,monthlyQualification,groupStandings,startKnockout,knockoutGame,resolveKnockoutSeries,advanceKnockout,resolveMonthlyCompetition,seasonForMonth,seasonLeaderboard,qualificationPlayoffSchedule,qualificationPlayoffOrder,type QualificationPlayoffGame,type GroupResult,type KnockoutPair,type KnockoutResult,type QualificationOptions,type PublishedMonth,type Placement} from '../../../packages/chess-core/competition.js';

type Executor=Pick<PoolClient,'query'>;
export type Fixture={month:string;fixture_id:string;group_number:number|null;round_number:number;board_number:number;series_index:number|null;tie_key:string|null;tie_index:number|null;tie_wave:number|null;white_id:string;black_id:string;scheduled_at:Date;white_ready_at:Date|null;black_ready_at:Date|null;game_id:string|null;reviewed_at:Date|null;reviewed_kind:'played'|'forfeit'|null;reviewed_result:GroupResult['result']|null;time_control:string;mature:boolean};
type Entrant={id:string;rating:number;drawNumber:number;name:string;withdrawn:boolean;withdrawalResolved:boolean};
export const appealMinutes=5;
// Only database-owned aliases are supplied to these SQL fragments.
export const unsettled=(p:string)=>`(${p}.reviewed_at IS NULL OR ${p}.reviewed_at>clock_timestamp()-interval '5 minutes' OR EXISTS(SELECT 1 FROM monthly_competition_appeals a WHERE a.month=${p}.month AND a.fixture_id=${p}.fixture_id AND a.decision='pending'))`;
export const predecessor=(p:string,f:string)=>`((${f}.tie_key IS NOT NULL AND (${p}.group_number IS NOT NULL OR (${p}.tie_key=${f}.tie_key AND ${p}.tie_wave<${f}.tie_wave))) OR (${f}.tie_key IS NULL AND (${p}.round_number<${f}.round_number OR (${p}.round_number=${f}.round_number AND ${p}.board_number=${f}.board_number AND ${p}.series_index<${f}.series_index))))`;
export async function monthTransaction<T>(pool:MonthlyDb,month:string,fn:(client:PoolClient)=>Promise<T>){
 if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new BadRequestException('Invalid competition month');
 return inMonthlyTransaction(pool,async client=>{
  if(!(await client.query("SELECT 1 FROM monthly_competitions WHERE month=$1 AND state='scheduled' FOR UPDATE",[month])).rowCount)throw new ConflictException('Tournament unavailable');
  return fn(client);
 });
}
export async function loadEvidence(db:Executor,month:string,lock=false){
 const entrants=(await db.query<Entrant>(`SELECT e.user_id AS id,e.seed_rating AS rating,e.draw_number AS "drawNumber",
 CASE WHEN u.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(u.display_name,u.username) END AS name,e.withdrawn_at IS NOT NULL AS withdrawn,e.withdrawal_resolved_at IS NOT NULL AS "withdrawalResolved"
 FROM monthly_competition_entries e JOIN users u ON u.id=e.user_id WHERE e.month=$1 AND e.draw_number IS NOT NULL ${lock?'FOR UPDATE OF e':''}`,[month])).rows;
 if(entrants.length!==100)throw Error('Frozen tournament roster unavailable');
 const schedule=monthlySchedule(entrants);
 const fixtures=(await db.query<Fixture>(`SELECT f.*,NOT ${unsettled('f')} AS mature FROM monthly_competition_fixtures f WHERE month=$1 ORDER BY round_number,board_number,series_index`,[month])).rows;
 const groups=fixtures.filter(f=>f.group_number!==null),ties=fixtures.filter(f=>f.tie_key!==null),ko=fixtures.filter(f=>f.series_index!==null);
 const byId=new Map(groups.map(f=>[f.fixture_id,f]));
 if(groups.length!==450||schedule.rounds.some(r=>r.matches.some(m=>{const f=byId.get(m.id);return !f||m.whiteId!==f.white_id||m.blackId!==f.black_id;})))throw Error('Frozen tournament schedule mismatch');
 const results:GroupResult[]=groups.filter(f=>f.reviewed_at).map(f=>({matchId:f.fixture_id,kind:f.reviewed_kind!,result:f.reviewed_result!,review:'adjudicated'}));
 const options:QualificationOptions={withdrawn:entrants.filter(p=>p.withdrawn&&!p.withdrawalResolved).map(p=>p.id),resolvedWithdrawals:entrants.filter(p=>p.withdrawalResolved).map(p=>p.id)};
 return {entrants,schedule,groups,ties,ko,results,options};
}
type Evidence=Awaited<ReturnType<typeof loadEvidence>>;
type TiePlanned=QualificationPlayoffGame&{key:string;at:Date;board:number};
function qualificationPlan(e:Evidence,now:Date){
 e.options.playoffOrders={};
 let q=monthlyQualification(e.schedule,e.results,e.options);
 const planned:TiePlanned[]=[],seen=new Set<string>(),view:{key:string;players:string[];games:number;settled:number;resolved:boolean}[]=[];
 if(e.groups.some(f=>!f.mature)||q.status==='review')return {q,planned,view};
 for(let iteration=0;iteration<25&&q.status==='playoff';iteration++){
  let progress=false;
  for(const tie of q.ties){
   if(seen.has(tie.key))continue;
   seen.add(tie.key);
   const games=e.ties.filter(f=>f.tie_key===tie.key).sort((a,b)=>a.tie_index!-b.tie_index!);
   const perCycle=tie.players.length*(tie.players.length-1),limit=10*perCycle;
   let blocked=false;
   const reviewed:(QualificationPlayoffGame&{result:'1-0'|'0-1'|'1/2-1/2'})[]=[];
   const expectedAt=(i:number)=>qualificationPlayoffSchedule(tie.players,Math.floor(i/perCycle))[i%perCycle];
   if(games.length>limit)throw Error('Invalid playoff length');
   for(let i=0;i<games.length;i++){
    const f=games[i],expected=expectedAt(i);
    if(f.tie_index!==i||f.tie_wave!==expected.wave||f.fixture_id!=='T'+tie.key+'-G'+(i+1)||f.white_id!==expected.whiteId||f.black_id!==expected.blackId||f.time_control!==expected.timeControl)throw Error('Frozen qualification playoff mismatch');
    if(!f.mature||f.reviewed_result==='0-0'){blocked=true;continue;}
    if(f.reviewed_result!=='1-0'&&f.reviewed_result!=='0-1'&&f.reviewed_result!=='1/2-1/2')throw Error('Invalid reviewed playoff game');
    reviewed.push({...expected,result:f.reviewed_result});
   }
   if(games.length&&games.length<limit&&expectedAt(games.length-1).wave===expectedAt(games.length).wave)throw Error('Incomplete persisted playoff wave');
   let order:string[]|null=null;
   if(!blocked&&games.length>0&&games.length%perCycle===0)order=qualificationPlayoffOrder(tie,reviewed);
   if(order){e.options.playoffOrders![tie.key]=order;progress=true;}
   else if(!blocked&&games.length<limit){
    const start=games.length,wave=expectedAt(start).wave,at=new Date(now.getTime()+10*60000);
    for(let i=start,board=1;i<limit&&expectedAt(i).wave===wave;i++,board++)planned.push({...expectedAt(i),key:tie.key,at,board});
   }
   view.push({key:tie.key,players:tie.players,games:games.length,settled:reviewed.length,resolved:!!order});
  }
  if(!progress)break;
  q=monthlyQualification(e.schedule,e.results,e.options);
 }
 if(e.ties.some(f=>!seen.has(f.tie_key!)))throw Error('Unexpected qualification playoff fixture');
 return {q,planned,view};
}

type Planned={pair:KnockoutPair;index:number;at:Date};
type PublicPair={id:string;round:number;slot:number;firstId:string;secondId:string;winnerId:string|null;games:number;status:string;firstScore:number;secondScore:number};
type Plan={status:string;rounds:PublicPair[];planned:Planned[];championId?:string;placements?:Placement[]};
const nextGameAt=(month:string,pair:KnockoutPair,index:number,now:Date)=>{
 const planned=Date.parse(month+'-'+String(21+pair.round).padStart(2,'0')+'T17:00:00Z');
 return new Date(Math.max(index===0?planned:0,now.getTime()+(index===0?10:5)*60000));
};
const matchId=(pair:KnockoutPair,index:number)=>pair.id+'-G'+(index+1);
function planBracket(e:Evidence,month:string,now:Date):Plan{
 const q=monthlyQualification(e.schedule,e.results,e.options);
 const rounds:PublicPair[]=[],planned:Planned[]=[],used=new Set<string>();
 if(q.status!=='qualified')return {status:q.status,rounds,planned};
 if(e.groups.some(f=>!f.mature))return {status:'review',rounds,planned};
 let round=startKnockout(q);
 const allSeries:Record<string,KnockoutResult[]>={};
 for(;;){
  const series:Record<string,KnockoutResult[]>={};let waiting=false,needsReview=false;
  for(const pair of round){
   const games=e.ko.filter(f=>f.round_number===pair.round+9&&f.board_number===pair.slot).sort((a,b)=>a.series_index!-b.series_index!);
   let firstScore=0,secondScore=0,hold=false;
   const reviewed:KnockoutResult[]=[];
   games.forEach((f,i)=>{
    const expected=knockoutGame(pair,i);
    if(f.series_index!==i||f.fixture_id!==matchId(pair,i)||f.white_id!==expected.whiteId||f.black_id!==expected.blackId||f.time_control!==expected.timeControl)throw Error('Frozen knockout schedule mismatch');
    used.add(f.fixture_id);
    if(hold)throw Error('Unexpected game before previous decision');
    if(!f.mature){hold=true;return;}
    if(f.reviewed_result==='0-0'){hold=true;needsReview=true;return;}
    const result=f.reviewed_result;
    if(result!=='1-0'&&result!=='0-1'&&result!=='1/2-1/2')throw Error('Missing reviewed knockout result');
    reviewed.push({...expected,result,review:'adjudicated'});
    const white=result==='1-0'?1:result==='1/2-1/2'?.5:0;
    const black=result==='0-1'?1:result==='1/2-1/2'?.5:0;
    firstScore+=i%2===0?white:black;secondScore+=i%2===0?black:white;
   });
   const decision=resolveKnockoutSeries(pair,reviewed);
   let winnerId:string|null=null,status='pending';
   if(hold){waiting=true;status='review';if(decision.status==='decided')throw Error('Game created after deciding series');}
   else if(decision.status==='decided'){winnerId=decision.winnerId;status='decided';}
   else if(decision.status==='pending'){
    waiting=true;planned.push({pair,index:decision.next.index,at:nextGameAt(month,pair,decision.next.index,now)});
   }else{waiting=true;needsReview=true;status='review';}
   series[pair.id]=reviewed;
   rounds.push({...pair,winnerId,games:games.length,status,firstScore,secondScore});
  }
  Object.assign(allSeries,series);
  if(waiting){
   if(e.ko.some(f=>!used.has(f.fixture_id)))throw Error('Unexpected future knockout fixture');
   return {status:needsReview?'review':'knockout',rounds,planned};
  }
  const result=advanceKnockout(round,series);
  if(result.status==='champion'){
   if(e.ko.some(f=>!used.has(f.fixture_id)))throw Error('Unexpected extra knockout fixture');
   const final=resolveMonthlyCompetition(e.schedule,e.results,allSeries,e.options);
   if(final.status!=='champion'||final.championId!==result.championId)throw Error('Champion computation mismatch');
   return {status:'final-review',rounds,planned,championId:final.championId,placements:final.placements};
  }
  if(result.status!=='next-round')throw Error('Unresolved knockout round');
  round=result.matches;
 }
}
export async function reconcileMonthlyBracket(pool:MonthlyDb,month:string){
 return monthTransaction(pool,month,async client=>{
  if((await client.query('SELECT 1 FROM monthly_competition_publications WHERE month=$1',[month])).rowCount)return {status:'published',created:0};
  const e=await loadEvidence(client,month,true);
  const now=(await client.query<{at:Date}>('SELECT clock_timestamp() AS at')).rows[0].at;
  const qualification=qualificationPlan(e,now),plan=planBracket(e,month,now);
  // A report that is already open cannot be bypassed by a review or bracket worker.
  if(await hasPendingReports(client,month))return {status:'review',created:0};
  let created=0;
  for(const g of qualification.planned){
   const inserted=await client.query(`INSERT INTO monthly_competition_fixtures(month,fixture_id,group_number,round_number,board_number,tie_key,tie_index,tie_wave,white_id,black_id,scheduled_at,time_control)
    VALUES($1,$2,NULL,9,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(month,fixture_id) DO NOTHING`,[month,'T'+g.key+'-G'+(g.index+1),g.board,g.key,g.index,g.wave,g.whiteId,g.blackId,g.at,g.timeControl]);
   created+=inserted.rowCount??0;
  }
  for(const {pair,index,at} of plan.planned){
   const game=knockoutGame(pair,index);
   const insert=await client.query(`INSERT INTO monthly_competition_fixtures(month,fixture_id,group_number,round_number,board_number,series_index,white_id,black_id,scheduled_at,time_control)
    VALUES($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(month,fixture_id) DO NOTHING`,[month,matchId(pair,index),pair.round+9,pair.slot,index,game.whiteId,game.blackId,at,game.timeControl]);
   created+=insert.rowCount??0;
  }
  return {status:plan.status,created};
 });
}
export async function hasPendingReports(db:Executor,month:string){
 return !!(await db.query(`SELECT 1 FROM fair_play_reports r JOIN monthly_competition_fixtures f ON f.game_id=r.game_id
 WHERE f.month=$1 AND r.status='pending' LIMIT 1`,[month])).rowCount;
}
export async function bracketStandings(db:Executor,month:string){
 const e=await loadEvidence(db,month);
 const table=groupStandings(e.schedule,e.results),names=new Map(e.entrants.map(p=>[p.id,p.name]));
 const publication=(await db.query<{champion_id:string}>('SELECT champion_id FROM monthly_competition_publications WHERE month=$1',[month])).rows[0];
 if(publication)e.options.withdrawn=[];
 const qualification=qualificationPlan(e,new Date()),q=qualification.q;
 const plan=planBracket(e,month,new Date());
 const mature=e.groups.every(f=>f.mature);
 return {settled:table.settled,total:table.total,complete:table.complete,
 groups:table.groups.map(g=>({id:g.id,players:g.players.map(p=>({name:names.get(p.id),rank:p.rank,played:p.played,points:p.points,sonnebornBerger:p.sonnebornBerger,wins:p.wins}))})),
 qualification:{playoffs:qualification.view.map(p=>({...p,players:p.players.map(id=>names.get(id))})),status:table.complete&&!mature?'review':q.status,...(q.status==='qualified'&&mature?{players:q.players.map(p=>({name:names.get(p.id),seed:p.seed,group:p.group}))}:{})},
 bracket:{status:publication?'published':plan.status,rounds:plan.rounds.filter(p=>p.games>0).map(({firstId,secondId,winnerId,...p})=>({...p,first:names.get(firstId),second:names.get(secondId),winner:winnerId?names.get(winnerId):null,winnerSeat:winnerId===firstId?'first':winnerId===secondId?'second':null})),
 champion:publication?names.get(publication.champion_id):null}};
}
const operatorPattern=/^[A-Za-z0-9_.-]{1,64}$/;
export function validReason(value:unknown):value is string{return typeof value==='string'&&value.trim().length>=12&&value.length<=500&&!/[\u0000-\u001f\u007f]/.test(value);}
export async function publishMonthlyChampion(pool:MonthlyDb,month:string,operator:unknown,reason:unknown){
 if(typeof operator!=='string'||!operatorPattern.test(operator)||!validReason(reason))throw new BadRequestException('Invalid publication justification');
 return monthTransaction(pool,month,async client=>{
  const existing=(await client.query<{champion_id:string}>('SELECT champion_id FROM monthly_competition_publications WHERE month=$1',[month])).rows[0];
  if(existing)return {published:true,championId:existing.champion_id};
  const e=await loadEvidence(client,month,true),now=(await client.query<{at:Date}>('SELECT clock_timestamp() AS at')).rows[0].at;
  qualificationPlan(e,now);const plan=planBracket(e,month,now);
  if(plan.status!=='final-review'||!plan.championId||!plan.placements||await hasPendingReports(client,month))throw new ConflictException('Championship is not ready for publication');
  if(e.ko.some(f=>!f.reviewed_at||now.getTime()-f.reviewed_at.getTime()<24*3600000))throw new ConflictException('Final publication requires a 24-hour review hold');
  await client.query('INSERT INTO monthly_competition_publications(month,champion_id,operator_name,justification) VALUES($1,$2,$3,$4)',[month,plan.championId,operator,reason.trim()]);
  const inserted=await client.query(`INSERT INTO monthly_competition_placements(month,user_id,place)
   SELECT $1,x."playerId",x.place FROM jsonb_to_recordset($2::jsonb) AS x("playerId" uuid,place int)`,[month,JSON.stringify(plan.placements)]);
  if(inserted.rowCount!==100)throw Error('Incomplete placements');
  return {published:true,championId:plan.championId};
 });
}
export async function publishedChampionships(db:Executor,month:string){
 const season=seasonForMonth(month),year=month.slice(0,4),start=1+(Number(season.slice(-1))-1)*3;
 const first=year+'-'+String(start).padStart(2,'0'),last=year+'-'+String(start+2).padStart(2,'0');
 const history=(await db.query<{month:string;name:string;publishedAt:Date}>(`SELECT p.month,CASE WHEN u.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(u.display_name,u.username) END AS name,p.published_at AS "publishedAt"
 FROM monthly_competition_publications p JOIN users u ON u.id=p.champion_id ORDER BY p.month DESC LIMIT 12`)).rows;
 const rows=(await db.query<{month:string;champion_id:string;id:string;place:Placement['place'];name:string}>(`SELECT p.month,p.champion_id,s.user_id AS id,s.place,CASE WHEN u.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(u.display_name,u.username) END AS name
 FROM monthly_competition_publications p JOIN monthly_competition_placements s USING(month) JOIN users u ON u.id=s.user_id WHERE p.month BETWEEN $1 AND $2`,[first,last])).rows;
 const records:PublishedMonth[]=[],names=new Map<string,string>();
 for(const row of rows){let record=records.find(p=>p.month===row.month);if(!record){record={month:row.month,state:'published',championId:row.champion_id,placements:[]};records.push(record);}
  record.placements!.push({playerId:row.id,place:row.place});names.set(row.id,row.name);}
 return {champion:history[0]??null,history,season,leaderboard:seasonLeaderboard(records,season).slice(0,100).map(({playerId,...row})=>({...row,name:names.get(playerId)}))};
}
