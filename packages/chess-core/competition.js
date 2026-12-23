/**
 * Royal Arena monthly competition core. Pure, server-side-ready calculations.
 * Nothing in this module authenticates a caller or certifies a game result.
 * Persistence must supply frozen seeds and authoritative, reviewed results.
 */
export const MONTHLY_FORMAT=Object.freeze({
 capacity:100,groups:10,groupSize:10,groupRounds:9,qualifiers:16,
 groupControl:'15+10',playoffControls:Object.freeze(['15+10','5+3','3+2']),
 version:'royal-monthly-v2'
});
const compareId=(a,b)=>a<b?-1:a>b?1:0;
const ensure=(condition,message)=>{if(!condition)throw new Error(message);};
const pairId=(group,round,board)=>'G'+(group+1)+'-R'+(round+1)+'-B'+(board+1);
const tieCompare=(a,b)=>b.points2-a.points2||b.sonneborn4-a.sonneborn4||b.wins-a.wins;
const equalTie=(a,b)=>a&&b&&tieCompare(a,b)===0;
const seedCompare=(a,b)=>b.rating-a.rating||a.drawNumber-b.drawNumber;

/**
 * Seats are a frozen, published draw. drawNumber must be a unique integer
 * 1..100 assigned and persisted at the frozen roster draw; it only
 * breaks equal initial rating for group placement, not result ties.
 */
export function monthlySchedule(players){
 ensure(Array.isArray(players)&&players.length===100,'Exactly 100 confirmed players required');
 const ids=new Set(),draws=new Set();
 for(const p of players){
  ensure(p&&typeof p.id==='string'&&p.id.length>0&&p.id.length<=128&&!ids.has(p.id),'Duplicate or invalid player ID');
  ensure(Number.isSafeInteger(p.rating)&&p.rating>=0&&p.rating<=10000,'Invalid frozen rating');
  ensure(Number.isInteger(p.drawNumber)&&p.drawNumber>=1&&p.drawNumber<=100&&!draws.has(p.drawNumber),'Invalid draw number');
  ids.add(p.id);draws.add(p.drawNumber);
 }
 const sorted=players.map(({id,rating,drawNumber})=>({id,rating,drawNumber})).sort(seedCompare);
 const groups=Array.from({length:10},(_,i)=>({id:i+1,players:[]}));
 // Snake the rating bands so every group receives one player from each pot.
 sorted.forEach((p,i)=>{const band=Math.floor(i/10),column=i%10;groups[band%2===0?column:9-column].players.push(p);});
 const rounds=Array.from({length:9},(_,i)=>({number:i+1,matches:[]}));
 for(let group=0;group<10;group++){
  const seats=groups[group].players;
  // Berger cycle: odd rounds put the rotating seat first; even rounds
  // put seat 10 first. The remaining 9 seats rotate modulo 9.
  for(let round=0;round<9;round++){
   const center=(5*round)%9;
   const pairs=[round%2===0?[center,9]:[9,center]];
   for(let distance=1;distance<=4;distance++)pairs.push([(center+distance)%9,(center-distance+9)%9]);
   pairs.forEach(([w,b],board)=>rounds[round].matches.push({
    id:pairId(group,round,board),group:group+1,round:round+1,board:board+1,
    whiteId:seats[w].id,blackId:seats[b].id,timeControl:MONTHLY_FORMAT.groupControl
   }));
  }
 }
 return {format:MONTHLY_FORMAT.version,groups,rounds};
}
function scores(result){
 switch(result){case '1-0':return [2,0];case '0-1':return [0,2];case '1/2-1/2':return [1,1];case '0-0':return [0,0];default:throw Error('Invalid result');}
}
function resultIndex(schedule,results){
 ensure(Array.isArray(results),'Invalid results');
 const matches=schedule.rounds.flatMap(r=>r.matches),byMatch=new Map(matches.map(m=>[m.id,m]));
 const found=new Map();
 for(const result of results){
  ensure(result&&byMatch.has(result.matchId)&&!found.has(result.matchId),'Unknown or duplicate match result');
  ensure(result.kind==='played'||result.kind==='forfeit','Invalid result kind');
  scores(result.result);
  ensure(result.kind==='played'?result.result!=='0-0':result.result!=='1/2-1/2','Invalid played/forfeit result');
  found.set(result.matchId,result);
 }
 return {matches,found};
}
/**
 * Exact integer arithmetic: points2 = 2 * score, sonneborn4 = 4 * SB.
 * SB is provisional until every group result has been adjudicated.
 * This calculation covers complete fixed-schedule groups. Withdrawal
 * cases must be held for an arbiter, not silently treated as ordinary loss.
 */
export function groupStandings(schedule,results){
 const {matches,found}=resultIndex(schedule,results);
 const rows=new Map(schedule.groups.flatMap(g=>g.players.map(p=>[p.id,{...p,group:g.id,played:0,decided:0,points2:0,sonneborn4:0,wins:0,draws:0,losses:0}])));
 const records=[];
 for(const m of matches){
  const r=found.get(m.id);if(!r)continue;
  const [w,b]=scores(r.result),white=rows.get(m.whiteId),black=rows.get(m.blackId);
  for(const [a,points,opponent] of [[white,w,black],[black,b,white]]){
   a.decided++;if(r.kind==='played')a.played++;
   a.points2+=points;
   if(points===2)a.wins++;else if(points===1)a.draws++;else a.losses++;
   records.push({a,points,opponent});
  }
 }
 for(const record of records)record.a.sonneborn4+=record.points*record.opponent.points2;
 const groups=schedule.groups.map(g=>{
  const sorted=g.players.map(p=>rows.get(p.id)).sort((a,b)=>tieCompare(a,b)||compareId(a.id,b.id));
  let rank=0;
  return {id:g.id,players:sorted.map((p,i)=>{if(i===0||!equalTie(p,sorted[i-1]))rank=i+1;return {...p,rank,points:p.points2/2,sonnebornBerger:p.sonneborn4/4};})};
 });
 return {complete:found.size===matches.length,settled:found.size,total:matches.length,groups};
}
function boundaryTie(sorted,cut){
 if(cut<=0||cut>=sorted.length||!equalTie(sorted[cut-1],sorted[cut]))return null;
 let start=cut-1,end=cut+1;
 while(start>0&&equalTie(sorted[start-1],sorted[cut]))start--;
 while(end<sorted.length&&equalTie(sorted[end],sorted[cut]))end++;
 return {players:sorted.slice(start,end).map(x=>x.id),slots:cut-start};
}
/**
 * A playoff order is privileged, already-adjudicated data, NEVER a client
 * request. It must be a full permutation of the exact tied set and match
 * an independently persisted playoff record (integration must enforce).
 * No ID or rating is used to decide who qualifies when sports results tie.
 */
function orderForCut(sorted,cut,key,playoffOrders,unresolved){
 const tie=boundaryTie(sorted,cut);
 if(!tie)return sorted;
 const order=playoffOrders[key];
 if(order===undefined){unresolved.push({key,...tie});return null;}
 ensure(Array.isArray(order)&&order.length===tie.players.length&&new Set(order).size===order.length&&order.every(id=>tie.players.includes(id)),'Invalid adjudicated playoff order: '+key);
 const ranks=new Map(order.map((id,index)=>[id,index]));
 return [...sorted].sort((a,b)=>tieCompare(a,b)||(ranks.has(a.id)&&ranks.has(b.id)?ranks.get(a.id)-ranks.get(b.id):compareId(a.id,b.id)));
}
export function monthlyQualification(schedule,results,{playoffOrders={},withdrawn=[],resolvedWithdrawals=[]}={}){
 ensure(Array.isArray(withdrawn)&&new Set(withdrawn).size===withdrawn.length&&withdrawn.every(id=>schedule.groups.some(g=>g.players.some(p=>p.id===id))),'Invalid withdrawn list');
 ensure(Array.isArray(resolvedWithdrawals)&&new Set(resolvedWithdrawals).size===resolvedWithdrawals.length&&resolvedWithdrawals.every(id=>!withdrawn.includes(id)&&schedule.groups.some(g=>g.players.some(p=>p.id===id))),'Invalid resolved withdrawals');
 if(withdrawn.length)return {status:'review',reason:'withdrawals',withdrawn:[...withdrawn]};
 const excluded=new Set(resolvedWithdrawals);
 if(schedule.groups.some(g=>g.players.filter(p=>!excluded.has(p.id)).length<2))return {status:'review',reason:'withdrawals',withdrawn:[...resolvedWithdrawals]};
 const standings=groupStandings(schedule,results);
 if(!standings.complete)return {status:'pending',reason:'group-results',remaining:standings.total-standings.settled};
 const unresolved=[],winners=[],runners=[];
 for(const group of standings.groups){
  const eligible=group.players.filter(p=>!excluded.has(p.id));
  let sorted=eligible;
  const first=orderForCut(sorted,1,'group-'+group.id+'-first',playoffOrders,unresolved);
  if(!first)continue;
  sorted=first;
  // When the same exact tied set spans first and second, one verified
  // playoff order resolves both boundaries consistently.
  const firstTie=boundaryTie(eligible,1),secondTie=boundaryTie(eligible,2);
  const same=firstTie&&secondTie&&firstTie.players.length===secondTie.players.length&&firstTie.players.every(id=>secondTie.players.includes(id));
  if(!same){
   sorted=orderForCut(sorted,2,'group-'+group.id+'-second',playoffOrders,unresolved);
   if(!sorted)continue;
  }
  winners.push(sorted[0]);runners.push(sorted[1]);
 }
 if(unresolved.length)return {status:'playoff',ties:unresolved};
 const sortedRunners=runners.sort((a,b)=>tieCompare(a,b)||compareId(a.id,b.id));
 const six=orderForCut(sortedRunners,6,'best-runners-up',playoffOrders,unresolved);
 if(!six)return {status:'playoff',ties:unresolved};
 // Qualification is already settled. Frozen seed only breaks ties in bracket
 // placement among already-qualified players; it never eliminates a player.
 const bracketOrder=(a,b)=>tieCompare(a,b)||seedCompare(a,b);
 const qualified=[...winners.sort(bracketOrder),...six.slice(0,6).sort(bracketOrder)].map((p,i)=>({...p,seed:i+1}));
 return {status:'qualified',players:qualified};
}
const bracketOrder=[1,16,8,9,4,13,5,12,2,15,7,10,3,14,6,11];
function knockoutPair(round,slot,first,second){
 return {id:'K'+round+'-'+(slot+1),round,slot:slot+1,firstId:first,secondId:second};
}
export function startKnockout(qualification){
 const p=qualification?.players;
 ensure(qualification?.status==='qualified'&&Array.isArray(p)&&p.length===16&&new Set(p.map(x=>x.id)).size===16&&p.every((x,i)=>x.seed===i+1),'Exactly 16 verified qualifiers required');
 const ordered=bracketOrder.map(n=>p[n-1].id);
 return Array.from({length:8},(_,i)=>knockoutPair(1,i,ordered[2*i],ordered[2*i+1]));
}
/** At least two games per pairing; alternate colors. Rapid, then blitz
 * 5+3, then 3+2 pairs. No random winner, no advance after a drawn pair. */
export function knockoutGame(pair,index){
 ensure(Number.isInteger(index)&&index>=0&&index<1000&&pair?.firstId!==pair?.secondId,'Invalid knockout game');
 return {index,whiteId:index%2===0?pair.firstId:pair.secondId,blackId:index%2===0?pair.secondId:pair.firstId,timeControl:index<2?'15+10':index<4?'5+3':'3+2'};
}
export function resolveKnockoutSeries(pair,games){
 ensure(Array.isArray(games)&&games.length<=1000,'Invalid knockout results');
 let score2=0;
 for(let i=0;i<games.length;i++){
  const expected=knockoutGame(pair,i),g=games[i];
  ensure(g&&g.index===i&&g.whiteId===expected.whiteId&&g.blackId===expected.blackId&&g.timeControl===expected.timeControl,'Unexpected knockout game');
  ensure(g.result==='1-0'||g.result==='0-1'||g.result==='1/2-1/2','Decisive or drawn game required; double forfeit must be reviewed');
  const [w,b]=scores(g.result);score2+=i%2===0?w:b;
  if(i%2===1){
   if(score2!==2){
    ensure(i===games.length-1,'Unexpected game after a decided series');
    return {status:'decided',winnerId:score2>2?pair.firstId:pair.secondId,gamesPlayed:i+1};
   }
   score2=0;
  }
 }
 if(games.length===1000)return {status:'review',reason:'series-limit'};
 return {status:'pending',next:knockoutGame(pair,games.length)};
}
export function advanceKnockout(round,seriesById){
 ensure(Array.isArray(round)&&[8,4,2,1].includes(round.length),'Invalid knockout round size');
 const n=round[0].round;ensure(n>=1&&n<=4&&round.length===2**(4-n)&&round.every((p,i)=>p.round===n&&p.slot===i+1),'Invalid knockout round');
 ensure(new Set(round.flatMap(p=>[p.firstId,p.secondId])).size===round.length*2,'Duplicate knockout participant');
 ensure(seriesById&&Object.keys(seriesById).every(id=>round.some(p=>p.id===id)),'Unknown knockout series');
 const decisions=round.map(pair=>({id:pair.id,...resolveKnockoutSeries(pair,seriesById[pair.id]??[])}));
 if(decisions.some(d=>d.status!=='decided'))return {status:'pending',decisions};
 const winners=decisions.map(d=>d.winnerId);
 if(winners.length===1)return {status:'champion',championId:winners[0]};
 return {status:'next-round',matches:Array.from({length:winners.length/2},(_,i)=>knockoutPair(n+1,i,winners[2*i],winners[2*i+1]))};
}
export function competitiveRank(rating,gamesPlayed){
 ensure(Number.isInteger(rating)&&rating>=0&&Number.isInteger(gamesPlayed)&&gamesPlayed>=0,'Invalid rating');
 if(gamesPlayed<10)return 'provisional';
 return rating<1200?'bronze':rating<1500?'silver':rating<1800?'gold':'diamond';
}
export function seasonForMonth(month){
 ensure(typeof month==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month),'Use UTC month YYYY-MM');
 return month.slice(0,4)+'-Q'+Math.ceil(Number(month.slice(5))/3);
}

/**
 * High-level gate for a future authoritative worker. It cannot be used as a
 * substitute for DB-backed authorization or independent fair-play evidence.
 * Pending/appealed games never advance the bracket or publish a champion.
 */
const reviewed=g=>g?.review==='cleared'||g?.review==='adjudicated';
export function resolveMonthlyCompetition(schedule,groupResults,seriesById,options={}){
 ensure(Array.isArray(groupResults)&&seriesById&&typeof seriesById==='object'&&!Array.isArray(seriesById),'Invalid tournament evidence');
 const qualification=monthlyQualification(schedule,groupResults,options);
 if(groupResults.some(g=>!reviewed(g)))return {status:'review',reason:'group-fair-play'};
 if(qualification.status!=='qualified')return qualification;
 let round=startKnockout(qualification);
 const places=new Map(schedule.groups.flatMap(g=>g.players.map(p=>[p.id,17])));
 const used=new Set();
 for(;;){
  const series={};
  for(const pair of round){
   used.add(pair.id);
   const games=seriesById[pair.id]??[];
   ensure(Array.isArray(games),'Invalid series evidence');
   if(games.some(g=>!reviewed(g)))return {status:'review',reason:'knockout-fair-play',seriesId:pair.id};
   series[pair.id]=games;
  }
  const decisions=round.map(p=>resolveKnockoutSeries(p,series[p.id]));
  const next=advanceKnockout(round,series);
  if(next.status==='pending'){
   ensure(Object.keys(seriesById).every(id=>used.has(id)),'Results received for a future round');
   return next;
  }
  round.forEach((p,i)=>{
   const loser=decisions[i].winnerId===p.firstId?p.secondId:p.firstId;
   places.set(loser,round.length+1);
  });
  if(next.status==='champion'){
   ensure(Object.keys(seriesById).every(id=>used.has(id)),'Unexpected extra series');
   places.set(next.championId,1);
   return {...next,placements:[...places].map(([playerId,place])=>({playerId,place})).sort((a,b)=>a.place-b.place||compareId(a.playerId,b.playerId))};
  }
  round=next.matches;
 }
}
const seasonPoints=Object.freeze({1:100,2:70,3:45,5:25,9:10,17:0});
function publishedMonths(records){
 ensure(Array.isArray(records),'Invalid championship history');
 const seen=new Set(),published=[];
 for(const r of records){
  seasonForMonth(r.month);
  ensure(!seen.has(r.month),'Duplicate monthly record');seen.add(r.month);
  ensure(['provisional','published'].includes(r.state),'Invalid championship state');
  if(r.state!=='published')continue;
  ensure(typeof r.championId==='string'&&Array.isArray(r.placements)&&r.placements.length===100&&new Set(r.placements.map(p=>p.playerId)).size===100,'Invalid published result');
  const expected={1:1,2:1,3:2,5:4,9:8,17:84},counts={};
  for(const p of r.placements){ensure(Object.hasOwn(seasonPoints,p.place),'Invalid placement');counts[p.place]=(counts[p.place]||0)+1;}
  ensure(Object.keys(expected).every(k=>counts[k]===expected[k])&&r.placements.some(p=>p.playerId===r.championId&&p.place===1),'Invalid final placements');
  published.push(r);
 }
 return published.sort((a,b)=>compareId(b.month,a.month));
}
/** A new provisional tournament does not displace the published champion. */
export function reigningChampion(records){
 const latest=publishedMonths(records)[0];
 return latest?{month:latest.month,playerId:latest.championId}:null;
}
/** Three-month internal season. Shared scores retain shared ranks. */
export function seasonLeaderboard(records,season){
 ensure(typeof season==='string'&&/^\d{4}-Q[1-4]$/.test(season),'Invalid season');
 const scores=new Map();
 for(const r of publishedMonths(records).filter(x=>seasonForMonth(x.month)===season)){
  for(const p of r.placements){
   const row=scores.get(p.playerId)||{playerId:p.playerId,points:0,championships:0,appearances:0};
   row.points+=seasonPoints[p.place];row.championships+=Number(p.place===1);row.appearances++;
   scores.set(p.playerId,row);
  }
 }
 const sorted=[...scores.values()].sort((a,b)=>b.points-a.points||b.championships-a.championships||compareId(a.playerId,b.playerId));
 let rank=0;return sorted.map((p,i)=>{if(i===0||p.points!==sorted[i-1].points||p.championships!==sorted[i-1].championships)rank=i+1;return {...p,rank};});
}

/** Balanced two-leg round robin for a tied qualification pool. A rest for
 * an odd pool changes only the wave schedule, never the points or eligibility. */
export function qualificationPlayoffSchedule(players,cycle){
 ensure(Array.isArray(players)&&players.length>=2&&players.length<=10&&new Set(players).size===players.length&&players.every(p=>typeof p==='string'&&p.length>0),'Invalid playoff pool');
 ensure(Number.isInteger(cycle)&&cycle>=0&&cycle<10,'Invalid playoff cycle');
 const seats=[...players].sort(compareId);if(seats.length%2)seats.push(null);
 const n=seats.length,rounds=n-1,base=cycle*players.length*(players.length-1),out=[];
 let ring=[...seats];
 for(let round=0;round<rounds;round++){
  for(let j=0;j<n/2;j++){
   const a=ring[j],b=ring[n-1-j];if(a===null||b===null)continue;
   const [whiteId,blackId]=(round+j)%2?[b,a]:[a,b];
   out.push({wave:cycle*2*rounds+round+1,whiteId,blackId,timeControl:cycle===0?'5+3':'3+2'});
  }
  ring=[ring[0],ring[n-1],...ring.slice(1,n-1)];
 }
 const reverse=out.map(g=>({...g,wave:g.wave+rounds,whiteId:g.blackId,blackId:g.whiteId}));
 return [...out,...reverse].map((g,i)=>({...g,index:base+i}));
}
export function qualificationPlayoffOrder(tie,games){
 ensure(tie&&typeof tie.key==='string'&&Number.isInteger(tie.slots)&&tie.slots>=1&&tie.slots<tie.players.length,'Invalid qualification boundary');
 const n=tie.players.length,perCycle=n*(n-1);
 ensure(Array.isArray(games)&&games.length>0&&games.length%perCycle===0&&games.length/perCycle<=10,'Incomplete playoff cycle');
 const stats=new Map(tie.players.map(id=>[id,{id,points2:0,sonneborn4:0,wins:0}]));
 const records=[];
 for(let i=0;i<games.length;i++){
  const g=games[i],expected=qualificationPlayoffSchedule(tie.players,Math.floor(i/perCycle))[i%perCycle];
  ensure(g.index===expected.index&&g.whiteId===expected.whiteId&&g.blackId===expected.blackId&&g.timeControl===expected.timeControl,'Unexpected qualification playoff game');
  ensure(g.result==='1-0'||g.result==='0-1'||g.result==='1/2-1/2','Double forfeit requires adjudication');
  const [w,b]=scores(g.result),white=stats.get(g.whiteId),black=stats.get(g.blackId);
  for(const [player,score,opponent] of [[white,w,black],[black,b,white]]){player.points2+=score;if(score===2)player.wins++;records.push({player,score,opponent});}
 }
 for(const r of records)r.player.sonneborn4+=r.score*r.opponent.points2;
 const sorted=[...stats.values()].sort((a,b)=>tieCompare(a,b)||compareId(a.id,b.id));
 // A first-place tie may also determine the group runner-up. Neither
 // relevant boundary can be decided by a non-sporting fallback.
 const cuts=new Set([tie.slots]);if(tie.key.endsWith('-first')&&n>2)cuts.add(2);
 if([...cuts].some(cut=>tieCompare(sorted[cut-1],sorted[cut])===0))return null;
 return sorted.map(p=>p.id);
}
