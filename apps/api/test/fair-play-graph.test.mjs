import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {summarizeGraph,loadFairPlayGraph} from '../dist/fair-play-graph.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';
const game=(from,to,extra={})=>({id:randomUUID(),white_id:from,black_id:to,result:'0-1',reason:'resign',plies:2,white_delta:-16,black_delta:16,active:true,...extra});
const pair=(from,to)=>[game(from,to),game(to,from,{result:'1-0',white_delta:16,black_delta:-16})];
function samples(games,ids=['A','B','C','D']){
 return new Map(ids.map(id=>[id,games.filter(g=>g.white_id===id||g.black_id===id)]));
}
test('three-player cycle uses distinct accounts and deduplicates games across colors and samples',()=>{
 const rows=[...pair('A','B'),...pair('B','C'),...pair('C','A')];
 const result=summarizeGraph(['A','B'],samples(rows));
 assert.equal(result.partial,false);assert.equal(result.observedRankedGames,6);
 assert.equal(result.edges.length,3);assert.ok(result.edges.every(e=>e.games===2&&e.ratingLost===32&&e.ratingGained===32));
 assert.deepEqual(result.patterns,[{kind:'three-player-cycle',players:['white','black','p1'],games:6}]);
 assert.deepEqual(result.nodes,['white','black','p1']);
 assert.ok(!JSON.stringify(result).includes('"A"'));
});
test('three independent donors converge on a player; ordinary rematches and reciprocal pairs alone are not group patterns',()=>{
 const rows=[...pair('B','A'),...pair('C','A'),...pair('D','A')];
 const hub=summarizeGraph(['A','B'],samples(rows));
 assert.deepEqual(hub.patterns,[{kind:'converging-rating-gains',players:['white','black','p1','p2'],games:6}]);
 const normal=[...pair('A','B'),...pair('B','A'),...Array.from({length:20},()=>game('C','A',{plies:40,reason:'checkmate'})),game('D','A',{reason:'timeout'})];
 assert.deepEqual(summarizeGraph(['A','B'],samples(normal)).patterns,[]);
});
test('incomplete and capped samples suppress group flags; deleted users contribute no link',()=>{
 const rows=[...pair('A','B'),...pair('B','C'),...pair('C','A')];
 const missing=summarizeGraph(['A','B'],samples([...rows,game('A','B',{white_delta:null})]));
 assert.equal(missing.partial,true);assert.equal(missing.missingRatingGames,1);assert.deepEqual(missing.patterns,[]);
 const capped=samples(rows);capped.get('A').push(...Array.from({length:101},()=>game('A','D',{reason:'checkmate'})));
 assert.equal(summarizeGraph(['A','B'],capped).historyLimitReached,true);assert.deepEqual(summarizeGraph(['A','B'],capped).patterns,[]);
 const inactive=summarizeGraph(['A','B'],samples(rows.map(g=>({...g,active:g.white_id!=='C'&&g.black_id!=='C'}))));
 assert.equal(inactive.edges.length,1);assert.deepEqual(inactive.patterns,[]);
 const broad=Array.from({length:10},(_,i)=>game('A','X'+i));
 const many=summarizeGraph(['A','B'],samples(broad,['A','B',...Array.from({length:10},(_,i)=>'X'+i)]));
 assert.equal(many.nodes.length,10);assert.equal(many.neighborLimitReached,true);assert.deepEqual(many.patterns,[]);
});
test('real migrated PostgreSQL: graph is scoped to ranked history, anchor date and complete rating evidence',{timeout:60000},async()=>{
 process.env.NODE_ENV='test';
 const schema=await isolatedNativeSchema(),pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
 try{
  const ids=[randomUUID(),randomUUID(),randomUUID(),randomUUID()];
  for(let i=0;i<ids.length;i++)await pool.query('INSERT INTO users(id,username,username_normalized,email,password_hash) VALUES($1,$2,$3,$4,$5)',[ids[i],'GraphUser'+i,'graphuser'+i,'graph'+i+'@example.test','synthetic-test']);
  const fen='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',anchor=new Date('2027-03-20T12:00:00Z');
  async function insert(from,to,ended,competition='ranked'){
   const id=randomUUID(),ranked=competition==='ranked';
   await pool.query("INSERT INTO games(id,white_id,black_id,state,initial_fen,current_fen,result,reason,created_at,ended_at,competition,rated) VALUES($1,$2,$3,'finished',$4,$4,'0-1','resign',$5,$5,$6,$7)",[id,from,to,fen,ended,competition,ranked]);
   if(ranked){await pool.query('INSERT INTO game_settlements(game_id) VALUES($1)',[id]);await pool.query('INSERT INTO rating_events(game_id,user_id,previous_rating,new_rating) VALUES($1,$2,1200,1184),($1,$3,1200,1216)',[id,from,to]);}
   return id;
  }
  for(const [from,to] of [[ids[0],ids[1]],[ids[1],ids[2]],[ids[2],ids[0]]])for(let i=0;i<2;i++)await insert(from,to,'2027-03-19T12:00:00Z');
  await insert(ids[0],ids[3],'2027-03-21T12:00:00Z');await insert(ids[0],ids[3],'2027-02-01T12:00:00Z');
  await insert(ids[0],ids[3],'2027-03-19T12:00:00Z','private');
  const result=await loadFairPlayGraph(pool,ids[0],ids[1],anchor);
  assert.equal(result.partial,false);assert.equal(result.observedRankedGames,6);
  assert.equal(result.patterns.length,1);assert.equal(result.patterns[0].kind,'three-player-cycle');
  assert.equal(result.edges.length,3);assert.ok(ids.every(id=>!JSON.stringify(result).includes(id)));
  assert.equal(Number((await pool.query('SELECT count(*) FROM rating_events')).rows[0].count),16);
 }finally{await pool.end();await schema.close();}
});
