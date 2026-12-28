import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {Games} from '../../../apps/api/dist/games.js';
import {isolated,id,white,seedGames} from './fixture.mjs';

const samples=100,holdMs=10;
function summarize(values){
 values.sort((a,b)=>a-b);
 return [50,95,99].map(p=>Number(values[p-1].toFixed(3)));
}

async function run(db){
 const {pool}=db,games=new Games(db),game=id(3);
 assert.equal(pool.options.max,10);
 await seedGames(pool,[game]);
 const clients=[],queue=[],locks=[],observed=[];
 try{
  for(let i=0;i<pool.options.max;i++)clients.push(await pool.connect());
  for(let i=0;i<samples;i++){
   const start=performance.now();
   const pending=pool.connect();
   const waiting=pool.waitingCount;
   await delay(holdMs);
   clients.pop().release();
   clients.push(await pending);
   queue.push(performance.now()-start);
   assert.equal(waiting,1);
  }
  const [owner,waiter,observer]=clients;
  for(let i=0;i<samples;i++){
   await owner.query('BEGIN');
   try{
    await owner.query('SELECT id FROM games WHERE id=$1 FOR UPDATE',[game]);
    const start=performance.now();
    // A single autocommit membership query. Observe the specific blocker
    // before timing the artificial hold. No other sessions are sampled.
    const pending=games.row(waiter,game,true,white);
    pending.catch(()=>{}); // observed below, including on lock timeout
    let seen;
    try{
     while(performance.now()-start<1000){
      const {rows}=await observer.query('SELECT $1::int=ANY(pg_blocking_pids($2)) AS blocked',
       [owner.processID,waiter.processID]);
      if(rows[0].blocked){seen=performance.now();break;}
      await delay(1);
     }
     assert.ok(seen);
     await delay(holdMs);
    }finally{
     const release=performance.now();
     await owner.query('ROLLBACK');
     await pending;
     if(seen)observed.push(release-seen);
    }
    locks.push(performance.now()-start);
   }catch(error){await owner.query('ROLLBACK');throw error;}
  }
  return {samples,holdMs,percentiles:[50,95,99],saturatedPoolMs:summarize(queue),
   blockedQueryMs:summarize(locks),observedHoldMs:summarize(observed)};
 }finally{for(const client of clients)client.release();}
}
try{console.log(JSON.stringify(await isolated(run)));}
catch{console.error('V2 contention probe failed');process.exitCode=1;}
