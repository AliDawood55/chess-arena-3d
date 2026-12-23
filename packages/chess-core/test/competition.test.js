import test from 'node:test';
import assert from 'node:assert/strict';
import {monthlySchedule,groupStandings,monthlyQualification,startKnockout,knockoutGame,resolveKnockoutSeries,advanceKnockout,competitiveRank,seasonForMonth} from '../competition.js';

const players=Array.from({length:100},(_,i)=>({id:'player-'+(i+1),rating:2200-i*10,drawNumber:i+1}));
const schedule=monthlySchedule(players);
const games=schedule.rounds.flatMap(r=>r.matches);
const allDraw=games.map(m=>({matchId:m.id,result:'1/2-1/2',kind:'played'}));
function simulated(seed){
 let n=seed;
 return games.map(m=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return {matchId:m.id,result:['1-0','0-1','1/2-1/2'][n%3],kind:'played'};});
}
function qualified(){
 for(let seed=1;seed<=100;seed++){
  const results=simulated(seed),q=monthlyQualification(schedule,results);
  if(q.status==='qualified')return {q,results};
 }
 throw Error('No untied simulation');
}
test('100 confirmed entrants, 10 balanced groups, 9 rounds of exactly 50 legal pairings',()=>{
 assert.equal(schedule.groups.length,10);assert.equal(games.length,450);
 assert.deepEqual(monthlySchedule([...players].reverse()),schedule);
 const pairKeys=new Set();
 for(const group of schedule.groups){
  assert.equal(group.players.length,10);
  assert.equal(new Set(group.players.map(p=>Math.floor((p.drawNumber-1)/10))).size,10);
  assert.equal(group.players.reduce((sum,p)=>sum+p.rating,0),17050);
  const white=new Map(),black=new Map();
  for(const m of games.filter(m=>m.group===group.id)){
   assert.notEqual(m.whiteId,m.blackId);
   assert.ok(group.players.some(p=>p.id===m.whiteId)&&group.players.some(p=>p.id===m.blackId));
   const key=[m.whiteId,m.blackId].sort().join(':');assert.ok(!pairKeys.has(key));pairKeys.add(key);
   white.set(m.whiteId,(white.get(m.whiteId)||0)+1);black.set(m.blackId,(black.get(m.blackId)||0)+1);
  }
  for(const p of group.players){assert.ok([4,5].includes(white.get(p.id)));assert.equal(white.get(p.id)+black.get(p.id),9);}
 }
 assert.equal(pairKeys.size,450);
 for(const round of schedule.rounds){
  assert.equal(round.matches.length,50);
  assert.equal(new Set(round.matches.flatMap(m=>[m.whiteId,m.blackId])).size,100);
  assert.ok(round.matches.every(m=>m.timeControl==='15+10'));
 }
 // Berger cycle seats: independently check the first and final rounds.
 const g=schedule.groups[0].players;
 assert.deepEqual(schedule.rounds[0].matches.filter(m=>m.group===1).map(m=>[g.findIndex(p=>p.id===m.whiteId)+1,g.findIndex(p=>p.id===m.blackId)+1]),[[1,10],[2,9],[3,8],[4,7],[5,6]]);
 assert.deepEqual(schedule.rounds[8].matches.filter(m=>m.group===1).map(m=>[g.findIndex(p=>p.id===m.whiteId)+1,g.findIndex(p=>p.id===m.blackId)+1]),[[5,10],[6,4],[7,3],[8,2],[9,1]]);
});
test('rejects duplicate identities, invalid seed and incomplete registration',()=>{
 assert.throws(()=>monthlySchedule(players.slice(1)));
 assert.throws(()=>monthlySchedule([...players.slice(0,99),players[0]]));
 assert.throws(()=>monthlySchedule(players.map((p,i)=>i===0?{...p,drawNumber:2}:p)));
 assert.throws(()=>monthlySchedule(players.map((p,i)=>i===0?{...p,rating:NaN}:p)));
});
test('FIDE scoring and exact Sonneborn-Berger arithmetic; ties stay tied',()=>{
 const table=groupStandings(schedule,allDraw);
 assert.equal(table.complete,true);assert.equal(table.settled,450);
 for(const row of table.groups.flatMap(g=>g.players)){
  assert.equal(row.points,4.5);assert.equal(row.sonnebornBerger,20.25);assert.equal(row.rank,1);
  assert.equal(row.played,9);assert.equal(row.draws,9);
 }
 const first=games[0];
 const table2=groupStandings(schedule,[{matchId:first.id,kind:'forfeit',result:'1-0'}]);
 const winner=table2.groups[0].players.find(p=>p.id===first.whiteId);
 assert.equal(winner.points,1);assert.equal(winner.played,0);assert.equal(winner.decided,1);
 const double=groupStandings(schedule,[{matchId:first.id,kind:'forfeit',result:'0-0'}]);
 assert.ok(double.groups[0].players.every(p=>p.points===0));
 assert.throws(()=>groupStandings(schedule,[{matchId:first.id,kind:'played',result:'0-0'}]));
 assert.throws(()=>groupStandings(schedule,[{matchId:first.id,kind:'forfeit',result:'1/2-1/2'}]));
 assert.throws(()=>groupStandings(schedule,[allDraw[0],allDraw[0]]));
 assert.throws(()=>groupStandings(schedule,[{...allDraw[0],matchId:'unknown'}]));
});
test('qualification blocks unfinished rounds, withdrawals and sporting ties; no arbitrary winner',()=>{
 assert.deepEqual(monthlyQualification(schedule,[]),{status:'pending',reason:'group-results',remaining:450});
 assert.equal(monthlyQualification(schedule,allDraw,{withdrawn:[players[0].id]}).status,'review');
 const pending=monthlyQualification(schedule,allDraw);
 assert.equal(pending.status,'playoff');assert.equal(pending.ties.length,10);
 assert.throws(()=>monthlyQualification(schedule,allDraw,{playoffOrders:{[pending.ties[0].key]:[players[0].id]}}));
 // Simulate a privileged, already-reviewed playoff order. All groups are
 // still equally tied, so the sixth runner-up cutoff must also be reviewed.
 const orders=Object.fromEntries(pending.ties.map(t=>[t.key,t.players.slice().reverse()]));
 const next=monthlyQualification(schedule,allDraw,{playoffOrders:orders});
 assert.equal(next.status,'playoff');assert.equal(next.ties[0].key,'best-runners-up');
 orders[next.ties[0].key]=next.ties[0].players;
 const resolved=monthlyQualification(schedule,allDraw,{playoffOrders:orders});
 assert.equal(resolved.status,'qualified');assert.equal(resolved.players.length,16);
});
test('ten winners plus six runners-up advance through an actual complete 100-player simulation',()=>{
 const {q,results}=qualified();
 const table=groupStandings(schedule,results);
 assert.equal(q.players.length,16);assert.equal(new Set(q.players.map(p=>p.id)).size,16);
 const top=q.players.slice(0,10).map(p=>p.id);
 for(const g of table.groups)assert.ok(top.includes(g.players[0].id));
 assert.ok(q.players.slice(10).every(p=>table.groups.find(g=>g.id===p.group).players[1].id===p.id));
 let round=startKnockout(q);
 const counts=[],champion=round[0].firstId;
 for(;;){
  counts.push(round.length);
  const completed={};
  for(const p of round)completed[p.id]=[{...knockoutGame(p,0),result:'1-0'},{...knockoutGame(p,1),result:'0-1'}];
  const next=advanceKnockout(round,completed);
  if(next.status==='champion'){assert.equal(next.championId,champion);break;}
  assert.equal(next.status,'next-round');round=next.matches;
 }
 assert.deepEqual(counts,[8,4,2,1]);
});
test('knockout cannot advance on a draw, swaps colors and requires the scheduled time control',()=>{
 const {q}=qualified(),round=startKnockout(q),p=round[0];
 const draw=[{...knockoutGame(p,0),result:'1/2-1/2'},{...knockoutGame(p,1),result:'1/2-1/2'}];
 assert.equal(resolveKnockoutSeries(p,draw).next.timeControl,'5+3');
 assert.equal(advanceKnockout(round,{[p.id]:draw}).status,'pending');
 const rapid=[...draw,{...knockoutGame(p,2),result:'1-0'},{...knockoutGame(p,3),result:'1-0'}];
 assert.equal(resolveKnockoutSeries(p,rapid).next.timeControl,'3+2');
 const decisive=[...rapid,{...knockoutGame(p,4),result:'1-0'},{...knockoutGame(p,5),result:'0-1'}];
 assert.equal(resolveKnockoutSeries(p,decisive).winnerId,p.firstId);
 assert.throws(()=>resolveKnockoutSeries(p,[{...knockoutGame(p,0),timeControl:'untimed',result:'1-0'}]));
 assert.throws(()=>resolveKnockoutSeries(p,[{...knockoutGame(p,0),result:'0-0'}]));
 assert.throws(()=>resolveKnockoutSeries(p,[...decisive,{...knockoutGame(p,6),result:'1-0'}]));
 assert.throws(()=>advanceKnockout(round.slice(1),{}));
});
test('arena tiers and quarterly season are separate from official FIDE ratings',()=>{
 assert.equal(competitiveRank(2000,9),'provisional');
 for(const [rating,rank] of [[0,'bronze'],[1199,'bronze'],[1200,'silver'],[1499,'silver'],[1500,'gold'],[1799,'gold'],[1800,'diamond']])assert.equal(competitiveRank(rating,10),rank);
 assert.equal(seasonForMonth('2027-01'),'2027-Q1');assert.equal(seasonForMonth('2027-04'),'2027-Q2');assert.equal(seasonForMonth('2027-12'),'2027-Q4');
 assert.throws(()=>seasonForMonth('2027-13'));
});

test('publication waits for fair-play review; current champion persists until next confirmed event',async()=>{
 const {resolveMonthlyCompetition,reigningChampion,seasonLeaderboard}=await import('../competition.js');
 const {q,results}=qualified();
 const groupResults=results.map(g=>({...g,review:'cleared'})),series={};
 let round=startKnockout(q);
 for(;;){
  const completed={};
  for(const p of round)completed[p.id]=[{...knockoutGame(p,0),result:'1-0',review:'cleared'},{...knockoutGame(p,1),result:'0-1',review:'cleared'}];
  Object.assign(series,completed);
  const next=advanceKnockout(round,completed);
  if(next.status==='champion')break;
  round=next.matches;
 }
 const pending=groupResults.map((g,i)=>i===0?{...g,review:'pending'}:g);
 assert.equal(resolveMonthlyCompetition(schedule,pending,series).reason,'group-fair-play');
 const finalId=round[0].id;
 const appealed={...series,[finalId]:series[finalId].map((g,i)=>i===0?{...g,review:'appealed'}:g)};
 assert.equal(resolveMonthlyCompetition(schedule,groupResults,appealed).reason,'knockout-fair-play');
 const final=resolveMonthlyCompetition(schedule,groupResults,series);
 assert.equal(final.status,'champion');assert.equal(final.placements.length,100);
 assert.equal(final.placements[0].playerId,final.championId);
 assert.equal(final.placements.filter(p=>p.place===9).length,8);
 assert.equal(final.placements.filter(p=>p.place===17).length,84);
 const january={month:'2027-01',state:'published',championId:final.championId,placements:final.placements};
 const february={...january,month:'2027-02',state:'provisional'};
 assert.deepEqual(reigningChampion([january,february]),{month:'2027-01',playerId:final.championId});
 const changed=final.placements[1].playerId;
 const switched=final.placements.map(p=>p.place===1?{...p,place:2}:p.place===2?{...p,place:1}:p);
 const published={...february,state:'published',championId:changed,placements:switched};
 assert.deepEqual(reigningChampion([january,published]),{month:'2027-02',playerId:changed});
 const season=seasonLeaderboard([january,published],'2027-Q1');
 assert.equal(season[0].points,170);assert.equal(season[1].points,170);
 assert.equal(season[0].rank,1);assert.equal(season[1].rank,1);
 assert.throws(()=>reigningChampion([january,january]));
});

test('qualification playoff pools balance every opponent and color, even with odd ties',async()=>{
 const {qualificationPlayoffSchedule,qualificationPlayoffOrder}=await import('../competition.js');
 for(const n of [2,3,5,10]){
  const players=Array.from({length:n},(_,i)=>'tied-'+i);
  const games=qualificationPlayoffSchedule(players,0);
  assert.equal(games.length,n*(n-1));
  for(const p of players){
   assert.equal(games.filter(g=>g.whiteId===p).length,n-1);
   assert.equal(games.filter(g=>g.blackId===p).length,n-1);
  }
  for(const wave of new Set(games.map(g=>g.wave))){
   const ids=games.filter(g=>g.wave===wave).flatMap(g=>[g.whiteId,g.blackId]);
   assert.equal(new Set(ids).size,ids.length);assert.equal(ids.length,2*Math.floor(n/2));
  }
  const tie={key:'best-runners-up',players,slots:1};
  assert.equal(qualificationPlayoffOrder(tie,games.map(g=>({...g,result:'1/2-1/2'}))),null);
  const decisive=games.map(g=>({...g,result:g.whiteId===players[0]?'1-0':g.blackId===players[0]?'0-1':'1/2-1/2'}));
  assert.equal(qualificationPlayoffOrder(tie,decisive)[0],players[0]);
  assert.ok(qualificationPlayoffSchedule(players,1).every(g=>g.timeControl==='3+2'));
 }
});

test('adjudicated withdrawal preserves past scores and excludes player from qualification and ties',()=>{
 const player=schedule.groups[0].players[0].id;
 assert.equal(monthlyQualification(schedule,allDraw,{withdrawn:[player]}).status,'review');
 const options={resolvedWithdrawals:[player]},pending=monthlyQualification(schedule,allDraw,options);
 assert.equal(pending.status,'playoff');assert.ok(pending.ties.every(t=>!t.players.includes(player)));
 const orders=Object.fromEntries(pending.ties.map(t=>[t.key,t.players.slice().reverse()]));
 const next=monthlyQualification(schedule,allDraw,{...options,playoffOrders:orders});
 assert.equal(next.status,'playoff');orders[next.ties[0].key]=next.ties[0].players;
 const result=monthlyQualification(schedule,allDraw,{...options,playoffOrders:orders});
 assert.equal(result.status,'qualified');assert.equal(result.players.length,16);assert.ok(!result.players.some(p=>p.id===player));
 assert.equal(groupStandings(schedule,allDraw).groups[0].players.find(p=>p.id===player).points,4.5);
 assert.equal(monthlyQualification(schedule,allDraw,{resolvedWithdrawals:schedule.groups[0].players.slice(0,9).map(p=>p.id)}).status,'review');
 assert.throws(()=>monthlyQualification(schedule,allDraw,{withdrawn:[player],resolvedWithdrawals:[player]}));
});
