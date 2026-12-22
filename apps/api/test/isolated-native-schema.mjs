// Native account regressions need an independent rate-limit budget.
// Use an isolated schema with the real migrations instead of trusting a
// synthetic proxy header, resetting another test's counters, or weakening
// the native HTTP admission policy.
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const run=promisify(execFile);
export async function isolatedNativeSchema(){
 if(process.env.NODE_ENV!=='test')throw Error('Explicit test environment required');
 const original=process.env.DATABASE_URL;
 const url=new URL(original||'');
 if(!['postgresql:','postgres:'].includes(url.protocol)||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||
    url.searchParams.has('options')||url.searchParams.has('host')||url.searchParams.has('port'))throw Error('Use a local test PostgreSQL database without connection overrides');
 const name='arena_native_test_'+randomUUID().replaceAll('-','');
 const owner=new pg.Pool({connectionString:original,max:1,connectionTimeoutMillis:5000,statement_timeout:15000});
 let created=false,closed=false;
 async function close(){
  if(closed)return;
  closed=true;
  process.env.DATABASE_URL=original;
  try{if(created)await owner.query('DROP SCHEMA "'+name+'" CASCADE');}
  finally{await owner.end();}
 }
 try{
  await owner.query('CREATE SCHEMA "'+name+'"');created=true;
  url.searchParams.set('options','-c search_path='+name);
  const scoped=url.href;
  const probe=new pg.Pool({connectionString:scoped,max:1,connectionTimeoutMillis:5000});
  try{
   const {rows}=await probe.query('SELECT current_schema() AS schema');
   if(rows[0]?.schema!==name)throw Error('Test schema isolation unavailable');
  }finally{await probe.end();}
  // Execute the repository's actual migration script with the scoped
  // connection. Public schema and other test data remain untouched.
  await run(process.execPath,[fileURLToPath(new URL('../scripts/migrate.mjs',import.meta.url))],{
   env:{...process.env,DATABASE_URL:scoped},timeout:25000,maxBuffer:256*1024
  });
  process.env.DATABASE_URL=scoped;
  return {name,close};
 }catch(error){await close();throw error;}
}
