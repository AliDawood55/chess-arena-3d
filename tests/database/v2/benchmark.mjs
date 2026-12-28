// Direct service measurements, no HTTP server or load generator.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {isolated,id,white,line,seedGames} from './fixture.mjs';

const samples=100,warmup=5,lengths=[8,64,160];
const now=()=>performance.now();
const bytes=rows=>Buffer.byteLength(JSON.stringify(rows));
function distribution(values){
 const sorted=values.toSorted((a,b)=>a-b);
 return [50,95,99].map(p=>Number(sorted[Math.ceil(p*sorted.length/100)-1].toFixed(4)));
}

// Wrap this instance only. Preserve the application timing callbacks.
// Keep SQL and parameters in memory only for scoped EXPLAIN.
async function instrument(pool,dist){
 const {Games}=await import(new URL('games.js',dist));
 const {enableTimings,disableTimings}=await import(new URL('game-timings.js',dist));
 let current,queries={};
 const db={pool:{async connect(){
  const client=await pool.connect();
  return {release:()=>client.release(),async query(sql,params){
   const start=now();
   const result=await client.query(sql,params);
   if(current){
    current.statements++;
    if(sql==='BEGIN')current.begin=start;
    if(sql==='COMMIT')current.transaction=now()-current.begin;
    if(sql.includes('FOR UPDATE OF g')&&params.length===2)queries.lock=[sql,params];
    if(sql.startsWith('SELECT')&&sql.includes('FROM game_moves'))queries.history=[sql,params];
   }
   return result;
  }};
 }}};
 const meter=enableTimings(db);
 const start=meter.start.bind(meter),cache=meter.cache.bind(meter),history=meter.history.bind(meter);
 meter.start=stage=>{
  const end=start(stage),before=now();
  return ()=>{if(current)current[stage]=now()-before;end();};
 };
 meter.cache=hit=>{if(current)current.hit=hit;cache(hit);};
 meter.history=rows=>{if(current)current.rows=rows;history(rows);};
 const games=new Games(db);
 return {games,queries,close:()=>disableTimings(db),async sample(play){
  current={statements:0};
  const t=now();
  try{
   const result=await play();
   const service=now()-t;
   const {begin,hit,rows,...metrics}=current;
   const {rss,heapUsed}=process.memoryUsage();
   return {result,hit,metrics:{...metrics,service,rows:rows.length,bytes:bytes(rows),rss,heapUsed}};
  }finally{current=null;}
 }};
}

async function inspect(pool,probe,game,n){
 const client=await pool.connect();
 const out={};
 try{
  await client.query('BEGIN');
  // Capture the exact snapshot projection without including other poll work.
  const capture={query:(sql,params)=>{probe.queries.snapshot=[sql,params];return {rows:[]};}};
  await probe.games.moves(capture,game);
  const queries={...probe.queries,
   retry:['SELECT ply FROM game_moves WHERE game_id=$1 AND user_id=$2 AND client_move_id=$3',[game,white,id(1)]],
   suffix:['SELECT from_square,to_square,promotion,fen_after FROM game_moves WHERE game_id=$1 AND ply>$2 ORDER BY ply LIMIT 9',[game,n-8]]};
  assert.ok(queries.history&&queries.lock&&queries.snapshot);
  for(const [name,[sql,params]] of Object.entries(queries)){
   const args=[game,...params.slice(1)];
   const {rows}=await client.query(sql,args);
   const elapsed=[];
   for(let i=0;i<samples;i++){
    const t=now();
    await client.query(sql,args);
    elapsed.push(now()-t);
   }
   const plan=(await client.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '+sql,args)).rows[0]['QUERY PLAN'][0];
   const nodes=[];
   function visit(node){
    nodes.push([node['Node Type'],node['Index Name']].filter(Boolean).join(' '));
    node.Plans?.forEach(visit);
   }
   visit(plan.Plan);
   out[name]={nodes,ms:distribution(elapsed),serverMs:plan['Execution Time'],rows:rows.length,
    bytes:bytes(rows),hits:plan.Plan['Shared Hit Blocks'],reads:plan.Plan['Shared Read Blocks']};
  }
  return out;
 }finally{try{await client.query('ROLLBACK');}finally{client.release();}}
}

async function run(db,tokens){
 const start=now(),moves=line(Math.max(...lengths)+1);
 const builds={candidate:new URL('../../../apps/api/dist/',import.meta.url)};
 // Optional trusted compiled reference. Keep dependencies and Node identical.
 if(process.argv[2])builds.reference=pathToFileURL(resolve(process.argv[2])+'/');
 const report={node:process.version,postgres:(await db.pool.query('SHOW server_version')).rows[0].server_version,
  samples,warmup,percentiles:[50,95,99],builds:{}};
 const probes={};
 const play=(label,game,index)=>{
  const m=moves[index];
  return probes[label].games.move(m.user_id,game,{expectedVersion:index+1,clientMoveId:m.client_move_id,
   from:m.from_square,to:m.to_square,promotion:m.promotion??undefined},undefined,tokens.get(m.user_id));
 };
 try{
  const labels=Object.keys(builds);
  for(const label of labels){
   probes[label]=await instrument(db.pool,builds[label]);
   report.builds[label]={cases:{},plans:{}};
  }
  const batches=[];
  let next=1000;
  for(const n of lengths){
   for(const warm of [false,true]){
    const ids=Array.from({length:samples+warmup},()=>Object.fromEntries(labels.map(label=>[label,id(next++)])));
    await seedGames(db.pool,ids.flatMap(pair=>Object.values(pair)),moves.slice(0,n-Number(warm)));
    batches.push({n,warm,ids});
   }
   await seedGames(db.pool,[id(n)],moves.slice(0,n));
  }
  await db.pool.query('ANALYZE games,game_moves');
  for(const {n,warm,ids} of batches){
   const records=Object.fromEntries(labels.map(label=>[label,[]]));
   for(const [i,pair] of ids.entries()){
    // Alternate who pays first access. Prime both before either timed call.
    const order=i%2?labels.toReversed():labels;
    if(warm)for(const label of order)await play(label,pair[label],n-1);
    let expected;
    for(const label of order){
     const {result,hit,metrics}=await probes[label].sample(()=>play(label,pair[label],n));
     assert.equal(hit,warm);
     assert.equal(result.moves.length,n+1);
     assert.equal(result.fen,moves[n].fen_after);
     assert.equal(result.version,n+2);
     assert.equal(metrics.rows,n);
     if(expected)assert.deepEqual(result.moves,expected);
     expected=result.moves;
     if(i>=warmup)records[label].push({hit,metrics});
    }
   }
   for(const label of labels){
    const rows=records[label],hits=rows.filter(row=>row.hit).length;
    assert.equal(rows.length,samples);
    const summary={hits,misses:samples-hits};
    for(const key of Object.keys(rows[0].metrics)){
     const values=rows.map(row=>row.metrics[key]);
     assert.ok(values.every(Number.isFinite));
     summary[key]=distribution(values);
    }
    for(const key of ['transaction','pool','lock_query','history','replay','commit'])assert.ok(summary[key]);
    const build=report.builds[label];
    build.cases[n+(warm?'warm':'cold')]=summary;
    if(warm)build.plans[n]=await inspect(db.pool,probes[label],id(n),n);
   }
  }
  return {...report,durationMs:Math.round(now()-start)};
 }finally{for(const probe of Object.values(probes))probe.close();}
}

try{console.log(JSON.stringify(await isolated(run)));}
catch(error){
 // Never print connection details, query arguments, records or child output.
 console.error('V2 database benchmark failed',error.name,/^[A-Z0-9]{5}$/.test(error.code)?error.code:'');
 process.exitCode=1;
}
