// Explicit opt-in internal clock-expiry worker; no HTTP listener or new API.
import 'reflect-metadata';
import {setTimeout as delay} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {Database} from '../dist/database.js';
import {Progression} from '../dist/progression.js';
import {Games} from '../dist/games.js';

const [mode,...extra]=process.argv.slice(2);
if(extra.length||!['--once','--serve'].includes(mode)){
 console.error('Usage: node apps/api/scripts/expire-games.mjs --once | --serve');
 process.exitCode=2;
}else{
 // This is a dedicated worker process. One connection is enough because
 // only one sweep runs at a time. It does not start Nest or an API replica.
 process.env.API_POOL_MAX='1';
 const stop=new AbortController();
 const shutdown=()=>stop.abort();
 process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
 let db;
 try{
  db=new Database();
  const migration=await db.pool.query("SELECT 1 FROM schema_migrations WHERE name='011_clock_deadline_index.sql'");
  if(migration.rowCount!==1)throw Error('Migration 011 is required');
  const games=new Games(db,new Progression(db));
  while(!stop.signal.aborted){
   let pause=1000;
   try{
    const start=performance.now();
    const result=await games.sweepDueClocks();
    const elapsedMs=Math.round(performance.now()-start);
    if(mode==='--once'||result.selected)console.log('EXPIRY_SWEEP '+JSON.stringify({...result,elapsedMs}));
    if(result.failed){
     console.error('Clock expiry encountered stored-row failures; investigate database integrity');
     if(mode==='--once')process.exitCode=1;
     // Avoid repeatedly hammering a malformed row.
     pause=5000;
    }else if(result.selected===16)pause=250;
   }catch{
    console.error('Clock expiry sweep failed; check database connectivity and schema');
    if(mode==='--once')process.exitCode=1;
    pause=5000;
   }
   if(mode==='--once'||stop.signal.aborted)break;
   try{await delay(pause,undefined,{signal:stop.signal});}
   catch(error){if(error?.name!=='AbortError')throw error;}
  }
 }catch{
  console.error('Clock expiry worker could not start; check database and migration 011');
  process.exitCode=1;
 }finally{
  process.off('SIGINT',shutdown);process.off('SIGTERM',shutdown);
  if(db)await db.onModuleDestroy();
 }
}
