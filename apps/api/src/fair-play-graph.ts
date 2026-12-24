import type {PoolClient} from 'pg';

type Executor=Pick<PoolClient,'query'>;
export type GraphGame={
 id:string;white_id:string;black_id:string;result:string;reason:string|null;
 plies:number;white_delta:number|null;black_delta:number|null;active:boolean;
};
type Sample=Map<string,GraphGame[]>;
type Edge={from:string;to:string;games:number;ratingLost:number;ratingGained:number};
type Pattern={kind:'converging-rating-gains'|'three-player-cycle';players:string[];games:number};
const HISTORY_LIMIT=100,NEIGHBOR_LIMIT=8,PATTERN_LIMIT=12;
const short=(g:GraphGame)=>g.active&&g.reason==='resign'&&g.plies<=4&&['1-0','0-1'].includes(g.result);
function direction(g:GraphGame){
 if(!short(g)||g.white_delta===null||g.black_delta===null)return null;
 const whiteWins=g.result==='1-0',gain=whiteWins?g.white_delta:g.black_delta,loss=whiteWins?g.black_delta:g.white_delta;
 if(!Number.isInteger(gain)||!Number.isInteger(loss)||gain<=0||loss>=0)return null;
 return {from:whiteWins?g.black_id:g.white_id,to:whiteWins?g.white_id:g.black_id,ratingLost:-loss,ratingGained:gain};
}
function unique(samples:Sample){
 const result=new Map<string,GraphGame>();
 for(const rows of samples.values())for(const g of rows.slice(0,HISTORY_LIMIT))result.set(g.id,g);
 return [...result.values()];
}
export function chooseGraphMembers(seeds:[string,string],samples:Sample){
 const roots=new Set(seeds),counts=new Map<string,number>();
 for(const g of unique(samples)){
  const edge=direction(g);if(!edge)continue;
  const other=roots.has(edge.from)?edge.to:roots.has(edge.to)?edge.from:null;
  if(other&&!roots.has(other))counts.set(other,(counts.get(other)||0)+1);
 }
 const candidates=[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).map(([id])=>id);
 return {members:[...seeds,...candidates.slice(0,NEIGHBOR_LIMIT)],neighborLimitReached:candidates.length>NEIGHBOR_LIMIT};
}

// A bounded induced subgraph of verified short-resignation rating events.
// UUIDs are used internally only. Alias IDs are local to one inspection.
// Repeated games are deduplicated even when observed at both endpoints.
export function summarizeGraph(seeds:[string,string],samples:Sample,selection=chooseGraphMembers(seeds,new Map(seeds.map(id=>[id,samples.get(id)||[]])))){
 const members=selection.members,memberSet=new Set(members);
 const aliases=new Map(members.map((id,i)=>[id,i===0?'white':i===1?'black':'p'+(i-1)]));
 const selected=new Map(members.map(id=>[id,samples.get(id)||[]]));
 const missingSample=members.some(id=>!samples.has(id)),historyLimitReached=members.some(id=>(selected.get(id)?.length||0)>HISTORY_LIMIT);
 const games=unique(selected),edges=new Map<string,Edge>();
 let missingRatingGames=0;
 for(const g of games){
  if(!short(g))continue;
  if(g.white_delta===null||g.black_delta===null){missingRatingGames++;continue;}
  const d=direction(g);if(!d||!memberSet.has(d.from)||!memberSet.has(d.to))continue;
  const from=aliases.get(d.from)!,to=aliases.get(d.to)!;
  const key=from+'>'+to,edge=edges.get(key)||{from,to,games:0,ratingLost:0,ratingGained:0};
  edge.games++;edge.ratingLost+=d.ratingLost;edge.ratingGained+=d.ratingGained;edges.set(key,edge);
 }
 const links=[...edges.values()].sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
 const partial=selection.neighborLimitReached||historyLimitReached||missingSample||missingRatingGames>0;
 const patterns:Pattern[]=[];
 // Corroboration requires at least two separate games per directed edge.
 // Do not call two players trading wins a group cycle. Only three distinct
 // players with all three directed links constitute the triangle indicator.
 if(!partial){
  const strong=new Map(links.filter(e=>e.games>=2).map(e=>[e.from+'>'+e.to,e]));
  const ids=[...aliases.values()];
  for(const target of ids){
   const incoming=[...strong.values()].filter(e=>e.to===target);
   if(incoming.length>=3)patterns.push({kind:'converging-rating-gains',players:[target,...incoming.map(e=>e.from)],games:incoming.reduce((n,e)=>n+e.games,0)});
  }
  for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++)for(let k=j+1;k<ids.length;k++){
   const a=ids[i],b=ids[j],c=ids[k];
   for(const route of [[a,b,c],[a,c,b]]){
    const cycle=route.map((from,n)=>strong.get(from+'>'+route[(n+1)%3]));
    if(cycle.every(e=>e!==undefined))patterns.push({kind:'three-player-cycle',players:route,games:cycle.reduce((n,e)=>n+(e?.games||0),0)});
   }
  }
 }
 return {
  version:'ranked-graph-v1',windowDays:30,scope:'anchor-neighborhood',nodes:[...aliases.values()],
  edges:links,observedRankedGames:games.length,historyLimitReached,neighborLimitReached:selection.neighborLimitReached,
  missingSample,missingRatingGames,partial,patterns:patterns.slice(0,PATTERN_LIMIT),patternCount:patterns.length,
  warning:'Experimental group patterns for human review only. Rating changes are not conserved transfers. Absence of a pattern is not proof of fair play.'
 };
}

// Two index-backed scans per member, merged and capped before enrichment.
// Deleted accounts contribute no edges. The result includes no names, emails
// or persistent identifiers and does not modify any game or rating.
async function readSamples(db:Executor,ids:string[],ended:Date):Promise<Sample>{
 const result=new Map<string,GraphGame[]>(ids.map(id=>[id,[]]));
 if(!ids.length)return result;
 const rows=(await db.query<GraphGame&{owner_id:string}>(`
 SELECT p.owner_id,g.id,g.white_id,g.black_id,g.result,g.reason,
  COALESCE((SELECT max(m.ply) FROM game_moves m WHERE m.game_id=g.id),0)::int AS plies,
  (w.new_rating-w.previous_rating)::int AS white_delta,
  (b.new_rating-b.previous_rating)::int AS black_delta,
  (wu.deleted_at IS NULL AND bu.deleted_at IS NULL) AS active
 FROM unnest($1::uuid[]) AS p(owner_id)
 CROSS JOIN LATERAL (
  SELECT * FROM (
   (SELECT id,white_id,black_id,result,reason,ended_at FROM games
    WHERE white_id=p.owner_id AND competition='ranked' AND rated AND state='finished'
      AND result IS NOT NULL AND ended_at IS NOT NULL
      AND ended_at>$2::timestamptz-interval '30 days' AND ended_at<=$2::timestamptz
    ORDER BY ended_at DESC,id DESC LIMIT 101)
   UNION ALL
   (SELECT id,white_id,black_id,result,reason,ended_at FROM games
    WHERE black_id=p.owner_id AND competition='ranked' AND rated AND state='finished'
      AND result IS NOT NULL AND ended_at IS NOT NULL
      AND ended_at>$2::timestamptz-interval '30 days' AND ended_at<=$2::timestamptz
    ORDER BY ended_at DESC,id DESC LIMIT 101)
  ) recent ORDER BY ended_at DESC,id DESC LIMIT 101
 ) g
 JOIN users wu ON wu.id=g.white_id JOIN users bu ON bu.id=g.black_id
 LEFT JOIN rating_events w ON w.game_id=g.id AND w.user_id=g.white_id
 LEFT JOIN rating_events b ON b.game_id=g.id AND b.user_id=g.black_id
 ORDER BY p.owner_id,g.ended_at DESC,g.id DESC`,[ids,ended])).rows;
 for(const row of rows)result.get(row.owner_id)?.push(row);
 return result;
}
export async function loadFairPlayGraph(db:Executor,white:string,black:string,ended:Date){
 const seeds:[string,string]=[white,black],samples=await readSamples(db,seeds,ended);
 const selection=chooseGraphMembers(seeds,samples);
 const others=await readSamples(db,selection.members.slice(2),ended);
 for(const [id,rows] of others)samples.set(id,rows);
 return summarizeGraph(seeds,samples,selection);
}
