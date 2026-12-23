// Destructive operations are confined to containers created by this CI drill.
// No Compose services, external DATABASE_URL, host directories or user
// volumes are accepted as inputs. Both servers run on the same test host.
import assert from 'node:assert/strict';
import {execFile,fork} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {randomBytes,randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {Chess} from 'chess.js';
import {openEvents} from '../distributed/event-stream.mjs';
import {Accounts} from '../../apps/api/dist/accounts.js';
import {MobileSessions} from '../../apps/api/dist/mobile-sessions.js';

if(process.env.CI!=='true'||process.env.ARENA_DISPOSABLE_REPLICATION!=='1')throw Error('Requires a disposable replication CI runner');
const exec=promisify(execFile);
const root=fileURLToPath(new URL('../../',import.meta.url));
const runId='arena-replication-'+randomUUID().slice(0,12);
const appPassword=randomBytes(24).toString('hex');
const replicationPassword=randomBytes(24).toString('hex');
const origin='http://127.0.0.1:5173';
const workers=[],streams=[],containers=[];
let network,primary,standby;
const sanitize=value=>String(value).replaceAll(appPassword,'[redacted]').replaceAll(replicationPassword,'[redacted]');
function exactId(value){
 assert.match(value,/^[a-f0-9]{64}$/,'Expected exact Docker resource ID');
 return value;
}
async function docker(args,{timeout=60000,env={}}={}){
 try{
  const {stdout}=await exec('docker',args,{cwd:root,timeout,maxBuffer:1024*1024,env:{...process.env,...env}});
  return stdout.trim();
 }catch(error){
  throw Error('Docker '+args[0]+' failed: '+sanitize(error.stderr||error.message).slice(-1600));
 }
}
async function createContainer(suffix,args,env={}){
 const id=exactId(await docker(['run','--detach','--pull=never','--name',runId+'-'+suffix,
  '--label','arena.replication.drill='+runId,'--network',network,'--restart=no',
  '--publish','127.0.0.1::5432','--memory','768m','--cpus','1',
  '--pids-limit','128','--security-opt','no-new-privileges',...args],{env}));
 containers.push(id);
 return id;
}
async function databaseUrl(id){
 const binding=await docker(['port',id,'5432/tcp']);
 const port=/^127\.0\.0\.1:(\d+)$/.exec(binding)?.[1];
 assert.ok(port,'Expected a loopback-only database port');
 return 'postgresql://arena:'+appPassword+'@127.0.0.1:'+port+'/arena';
}
async function sql(url,query,params=[],timeout=10000){
 const client=new pg.Client({connectionString:url,connectionTimeoutMillis:3000,
  statement_timeout:timeout,query_timeout:timeout+1000});
 try{await client.connect();return (await client.query(query,params)).rows;}
 finally{await client.end();}
}
async function value(url,query,params=[],timeout=10000){
 const rows=await sql(url,query,params,timeout);
 assert.equal(rows.length,1);return Object.values(rows[0])[0];
}
async function waitFor(description,probe,timeout=45000){
 const until=Date.now()+timeout;let last;
 while(Date.now()<until){
  try{if(await probe())return;}catch(error){last=error;}
  await delay(400);
 }
 throw Error(description+' not ready'+(last?': '+sanitize(last.message).slice(0,200):''));
}
async function migrate(url){
 try{
  await exec(process.execPath,['apps/api/scripts/migrate.mjs'],{
   cwd:root,timeout:60000,env:{...process.env,DATABASE_URL:url},maxBuffer:1024*1024
  });
 }catch(error){throw Error('Fixture migration failed: '+sanitize(error.stderr||error.message).slice(-1000));}
}
function launch(url){
 return new Promise((resolve,reject)=>{
  const child=fork(new URL('../distributed/replica-child.mjs',import.meta.url),[],{
   env:{...process.env,DATABASE_URL:url,NODE_ENV:'test',APP_ORIGIN:origin,
    API_POOL_MAX:'3',API_MAX_INFLIGHT:'64',SHARED_RATE_LIMITS:'1',ARENA_RANKED_ENABLED:'1'},
   stdio:['ignore','inherit','inherit','ipc']
  });
  workers.push(child);
  const timer=setTimeout(()=>reject(Error('API startup timeout')),20000);
  child.once('error',error=>{clearTimeout(timer);reject(error);});
  child.once('exit',code=>{clearTimeout(timer);reject(Error('API exited: '+code));});
  child.once('message',message=>{
   clearTimeout(timer);assert.ok(message.port);
   resolve({child,base:'http://127.0.0.1:'+message.port+'/api/v1'});
  });
 });
}
async function stop(child){
 if(child.exitCode!==null||child.signalCode!==null)return;
 const done=once(child,'exit');
 if(child.connected)child.disconnect();else child.kill();
 const timer=setTimeout(()=>child.kill('SIGKILL'),5000);
 try{await done;}finally{clearTimeout(timer);}
}
async function request(replica,path,{cookie,body,status=200}={}){
 const response=await fetch(replica.base+path,{
  method:body===undefined?'GET':'POST',
  headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)
 });
 const raw=await response.text();
 assert.equal(response.status,status,path.replace(/[a-f0-9-]{36}/g,':id'));
 return {data:raw?JSON.parse(raw):null,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function player(replica){
 const suffix=randomUUID().slice(0,8);
 const result=await request(replica,'/auth/register',{
  body:{username:'Replica_'+suffix,email:'replica_'+suffix+'@example.test',password:'disposable-replication-fixture-pass-123'},status:201
 });
 assert.ok(result.cookie);return {id:result.data.id,email:result.data.email,cookie:result.cookie};
}
async function game(replica,a,b,settings){
 const {data:created}=await request(replica,'/games',{cookie:a.cookie,body:settings,status:201});
 return (await request(replica,'/invitations/redeem',{cookie:b.cookie,body:{token:created.invitation.token}})).data;
}
async function subscribe(replica,id,cookie){
 const stream=await openEvents(replica.base+'/games/'+id+'/events',cookie);
 streams.push(stream);assert.deepEqual(await stream.next(),{event:'ready',data:{}});return stream;
}
async function move(replica,g,player,from,to){
 const body={from,to,expectedVersion:g.version,clientMoveId:randomUUID()};
 const {data}=await request(replica,'/games/'+g.id+'/moves',{cookie:player.cookie,body});
 return {data,body};
}
async function press(replica,g,player){
 return (await request(replica,'/games/'+g.id+'/clock/press',{
  cookie:player.cookie,body:{expectedVersion:g.version}
 })).data;
}
const tables=['schema_migrations','users','sessions','games','game_invites','game_moves',
 'ratings','game_settlements','rating_events','reward_events','user_achievements','request_budgets','cosmetic_xp_events','game_presence','account_challenges','matchmaking_tickets','fair_play_reports','fair_play_signals','fair_play_audit','mobile_sessions','mobile_refresh_tokens','social_identities','social_login_attempts','social_friends','shop_purchases','shop_equipment','arena_friendships','friend_jobs','friend_notifications','monthly_competitions','monthly_competition_entries','monthly_competition_fixtures','monthly_competition_publications','monthly_competition_placements','monthly_competition_appeals','monthly_competition_analysis','monthly_competition_operations','monthly_staff','monthly_staff_audit'];
async function withNative(url,fn){
 const pool=new pg.Pool({connectionString:url,max:2,statement_timeout:8000,lock_timeout:3000});
 try{const db={pool};return await fn(new MobileSessions(db,new Accounts(db)));}finally{await pool.end();}
}
async function fingerprints(url){
 const result={};
 // These are tiny isolated fixtures, not a general large-database scan.
 // Never print row contents or fingerprints of account/session data.
 for(const table of tables){
  const query="SELECT encode(sha256(convert_to(COALESCE(string_agg(row_to_json(t)::text, E'\\n' ORDER BY row_to_json(t)::text),''),'UTF8')),'hex') FROM public."+table+" t";
  result[table]=await value(url,query);
 }
 return result;
}
try{
 network=exactId(await docker(['network','create','--driver','bridge','--label','arena.replication.drill='+runId,runId]));
 primary=await createContainer('primary',[
  '--network-alias','arena-primary','--env','POSTGRES_USER=arena','--env','POSTGRES_DB=arena',
  '--env','POSTGRES_PASSWORD','--env','POSTGRES_HOST_AUTH_METHOD=scram-sha-256','postgres:17',
  '-c','wal_level=replica','-c','max_wal_senders=5','-c','wal_keep_size=128MB',
  '-c','fsync=on','-c','full_page_writes=on'
 ],{POSTGRES_PASSWORD:appPassword});
 const primaryUrl=await databaseUrl(primary);
 await waitFor('Primary',async()=>await value(primaryUrl,'SELECT NOT pg_is_in_recovery()')===true);
 assert.equal(await value(primaryUrl,"SELECT current_setting('server_version_num')::int/10000"),17);
 await sql(primaryUrl,"CREATE ROLE arena_replica LOGIN REPLICATION PASSWORD '"+replicationPassword+"'");
 // The only replication client is a dedicated role on this fresh bridge.
 // Ordinary application connections still use the fixture's SCRAM password.
 const info=JSON.parse(await docker(['network','inspect',network,'--format','{{json .IPAM.Config}}']));
 const subnet=info.find(x=>/^\d+\.\d+\.\d+\.\d+\/\d+$/.test(x.Subnet))?.Subnet;
 assert.ok(subnet,'Expected an isolated IPv4 subnet');
 await docker(['exec','--user','postgres',primary,'sh','-ec',
  'printf "\\nhost replication arena_replica %s scram-sha-256\\n" "$1" >> "$PGDATA/pg_hba.conf"','sh',subnet]);
 assert.equal(await value(primaryUrl,'SELECT pg_reload_conf()'),true);

 // Base backup initializes only the anonymous volume of this new container.
 // pg_basebackup -R writes standby.signal and primary connection information.
 // The passfile survives promotion, but contains only a disposable role.
 const bootstrap=[
  'install -d -m 0700 -o postgres -g postgres "$PGDATA"',
  'umask 077',
  'printf "arena-primary:5432:*:arena_replica:%s\\n" "$ARENA_REPLICATION_PASSWORD" > /tmp/arena-replication.pgpass',
  'chown postgres:postgres /tmp/arena-replication.pgpass',
  'unset ARENA_REPLICATION_PASSWORD',
  'gosu postgres pg_basebackup --no-password --checkpoint=fast --wal-method=stream --write-recovery-conf --pgdata="$PGDATA" --dbname="host=arena-primary port=5432 user=arena_replica application_name=arena_standby passfile=/tmp/arena-replication.pgpass sslmode=disable connect_timeout=5"',
  // After explicit promotion there is no second standby. Do not inherit a
  // synchronous quorum that would block every write on the promoted node.
  'exec gosu postgres postgres -D "$PGDATA" -c listen_addresses="*" -c hot_standby=on -c synchronous_standby_names=""'
 ].join('\n');
 standby=await createContainer('standby',['--env','ARENA_REPLICATION_PASSWORD',
  '--entrypoint','/bin/bash','postgres:17','-euc',bootstrap],{ARENA_REPLICATION_PASSWORD:replicationPassword});
 const standbyUrl=await databaseUrl(standby);
 await waitFor('Physical standby',async()=>await value(standbyUrl,'SELECT pg_is_in_recovery()')===true,90000);
 const systemId=await value(primaryUrl,'SELECT system_identifier::text FROM pg_control_system()');
 assert.equal(await value(standbyUrl,'SELECT system_identifier::text FROM pg_control_system()'),systemId);
 await waitFor('WAL streaming',async()=>await value(primaryUrl,"SELECT EXISTS(SELECT 1 FROM pg_stat_replication WHERE application_name='arena_standby' AND state='streaming')"));
 // Require a replay acknowledgement, not merely a connected replica.
 await sql(primaryUrl,"ALTER SYSTEM SET synchronous_standby_names = 'FIRST 1 (arena_standby)'");
 await sql(primaryUrl,"ALTER SYSTEM SET synchronous_commit = 'remote_apply'");
 assert.equal(await value(primaryUrl,'SELECT pg_reload_conf()'),true);
 await waitFor('Synchronous remote apply',async()=>await value(primaryUrl,"SELECT current_setting('synchronous_commit')='remote_apply' AND EXISTS(SELECT 1 FROM pg_stat_replication WHERE application_name='arena_standby' AND sync_state='sync' AND state='streaming')"));
 await assert.rejects(sql(standbyUrl,'CREATE TABLE public.forbidden_standby_write(id int)'),error=>error.code==='25006');

 // Migrate and create actual application data only after sync is confirmed.
 await migrate(primaryUrl);
 assert.equal(Number(await value(standbyUrl,'SELECT count(*) FROM schema_migrations')),29);
 assert.equal(await value(standbyUrl,"SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE name='029_monthly_rules.sql')"),true);
 assert.equal(await value(standbyUrl,"SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE name='028_fair_play_context.sql')"),true);
 assert.equal(Number(await value(standbyUrl,"SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN ('fair_play_history_white','fair_play_history_black')")),2);
 assert.equal(await value(standbyUrl,"SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE name='027_monthly_staff.sql')"),true);
 assert.equal(await value(standbyUrl,"SELECT to_regclass('public.monthly_staff') IS NOT NULL AND to_regclass('public.monthly_staff_audit') IS NOT NULL"),true);
 const before=await Promise.all([launch(primaryUrl),launch(primaryUrl)]);
 for(const replica of before)await request(replica,'/ready');
 const a=await player(before[0]),b=await player(before[1]),outsider=await player(before[0]);
 const mobile=await withNative(primaryUrl,async native=>{
  const first=await native.login({email:a.email,password:'disposable-replication-fixture-pass-123'});
  const rotated=await native.rotate(first.refreshToken);
  assert.equal((await native.authenticate(rotated.accessToken)).userId,a.id);
  return rotated;
 });

 let completed=await game(before[0],a,b,{timeControl:'untimed'});
 const chess=new Chess(),opening=['a3','a6','b3','b6','c3','c6','h3','h6','a4','a5','b4','b5','c4','c5','f3','e5','g4','Qh4#'];
 for(let i=0;i<opening.length;i++){
  const played=chess.move(opening[i]);
  completed=(await move(before[i%2],completed,i%2?b:a,played.from,played.to)).data;
 }
 assert.equal(completed.result,'0-1');assert.equal(completed.moves.length,18);
 const rewards=async(replica,player)=>(await request(replica,'/me/progression',{cookie:player.cookie})).data.rewards.cosmeticXp;
 assert.equal(await rewards(before[0],a),20);assert.equal(await rewards(before[1],b),20);

 let active=await game(before[0],a,b,{timeControl:'10+5',clockMode:'manual'});
 const oldStream=await subscribe(before[1],active.id,b.cookie);
 active=(await move(before[0],active,a,'e2','e4')).data;
 assert.deepEqual(await oldStream.next(),{event:'changed',data:{version:2}});
 active=await press(before[0],active,a);
 assert.deepEqual(await oldStream.next(),{event:'changed',data:{version:3}});
 const accepted=await move(before[1],active,b,'e7','e5');active=accepted.data;
 assert.deepEqual(await oldStream.next(),{event:'changed',data:{version:4}});
 assert.equal(active.version,4);assert.equal(active.awaitingClockPress,true);assert.equal(active.clock.running,'b');
 assert.equal(active.moves.length,2);
 await request(before[0],'/games/'+active.id,{cookie:outsider.cookie,status:404});
 await request(before[1],'/auth/logout-all',{cookie:outsider.cookie,body:{},status:204});
 await request(before[0],'/me',{cookie:outsider.cookie,status:401});
 assert.equal(await value(primaryUrl,"SELECT current_setting('synchronous_commit')"),'remote_apply');
 // A real ranked match and private report must survive the same cutover.
 await sql(primaryUrl,'UPDATE users SET verified_at=clock_timestamp() WHERE id=ANY($1::uuid[])',[[a.id,b.id]]);
 const ta=randomUUID(),tb=randomUUID();
 const waiting=(await request(before[0],'/matchmaking/join',{cookie:a.cookie,body:{requestId:ta,timeControl:'3+2',competition:'ranked'}})).data;
 assert.equal(waiting.state,'waiting');
 const matched=(await request(before[1],'/matchmaking/join',{cookie:b.cookie,body:{requestId:tb,timeControl:'3+2',competition:'ranked'}})).data;
 assert.equal(matched.state,'matched');
 const ranked=(await request(before[1],'/games/'+matched.gameId+'/resign',{cookie:b.cookie,body:{expectedVersion:0}})).data;
 assert.deepEqual(ranked.ratingChange,{previous:1200,current:1184});
 await request(before[0],'/games/'+matched.gameId+'/report',{cookie:a.cookie,body:{reason:'rating_manipulation'},status:202});
 const flush=await value(primaryUrl,'SELECT pg_current_wal_flush_lsn()::text');
 await waitFor('Standby replay of acknowledged writes',async()=>await value(standbyUrl,'SELECT pg_last_wal_replay_lsn()>=$1::pg_lsn',[flush])===true);
 const expected=await fingerprints(primaryUrl);
 assert.deepEqual(await fingerprints(standbyUrl),expected);
 assert.equal(Number(await value(standbyUrl,'SELECT count(*) FROM game_moves')),20);

 // Hard stop the *exact container created above*, not any Compose service.
 // No automatic promotion, no replay of unknown HTTP writes, no failback.
 // The old writer remains fenced throughout the rest of the drill.
 const failureAt=performance.now();
 assert.equal(await docker(['inspect','--format','{{.HostConfig.RestartPolicy.Name}}',primary]),'no');
 await docker(['kill','--signal=KILL',primary]);
 await waitFor('Old primary fenced',async()=>await docker(['inspect','--format','{{.State.Running}}',primary])==='false',15000);
 await request(before[0],'/health');
 await request(before[0],'/ready',{status:503});
 try{assert.equal(await oldStream.next(),null);}
 catch(error){assert.equal(error?.name,'TypeError');assert.match(String(error),/terminated|socket|closed/i);}
 await oldStream.close();
 await Promise.all(before.map(replica=>stop(replica.child)));

 const promotionAt=performance.now();
 assert.equal(await value(standbyUrl,'SELECT pg_promote(true,30)',[],40000),true);
 await waitFor('Promoted writer',async()=>await value(standbyUrl,'SELECT NOT pg_is_in_recovery()')===true);
 const promotionMs=performance.now()-promotionAt;
 assert.equal(await value(standbyUrl,"SELECT current_setting('transaction_read_only')"),'off');
 assert.equal(await value(standbyUrl,"SELECT current_setting('synchronous_standby_names')"),'');
 assert.equal(await value(standbyUrl,'SELECT system_identifier::text FROM pg_control_system()'),systemId);
 assert.deepEqual(await fingerprints(standbyUrl),expected);
 await withNative(standbyUrl,async native=>{
  assert.equal((await native.authenticate(mobile.accessToken)).userId,a.id);
  const rotated=await native.rotate(mobile.refreshToken);
  assert.equal((await native.authenticate(rotated.accessToken)).userId,a.id);
  await assert.rejects(native.rotate(mobile.refreshToken),e=>e?.getStatus?.()===401);
  await assert.rejects(native.authenticate(rotated.accessToken),e=>e?.getStatus?.()===401);
 });

 // The application reconnects through an explicit configuration cutover;
 // this is intentionally NOT a transparent automated database endpoint.
 const after=await Promise.all([launch(standbyUrl),launch(standbyUrl)]);
 for(const replica of after)await request(replica,'/ready');
 const apiRecoveryMs=performance.now()-failureAt;
 assert.equal((await request(after[0],'/me',{cookie:a.cookie})).data.id,a.id);
 assert.equal((await request(after[1],'/me',{cookie:b.cookie})).data.id,b.id);
 await request(after[0],'/me',{cookie:outsider.cookie,status:401});
 const rankedAfter=(await request(after[0],'/games/'+matched.gameId,{cookie:a.cookie})).data;
 assert.deepEqual(rankedAfter.ratingChange,{previous:1200,current:1216});
 assert.equal((await request(after[1],'/matchmaking/'+tb,{cookie:b.cookie})).data.gameId,matched.gameId);
 assert.equal(Number(await value(standbyUrl,'SELECT count(*) FROM fair_play_reports')),1);
 const path='/games/'+active.id;
 const restored=(await request(after[0],path,{cookie:b.cookie})).data;
 assert.equal(restored.version,active.version);assert.equal(restored.fen,active.fen);
 assert.deepEqual(restored.moves,active.moves);
 assert.equal(restored.awaitingClockPress,true);assert.equal(restored.clock.running,'b');
 assert.ok(restored.clock.blackMs<=active.clock.blackMs&&restored.clock.blackMs>0);
 const oldResult=(await request(after[1],'/games/'+completed.id,{cookie:a.cookie})).data;
 assert.equal(oldResult.result,completed.result);assert.deepEqual(oldResult.moves,completed.moves);
 assert.equal(await rewards(after[0],a),20);assert.equal(await rewards(after[1],b),20);
 const recoveredEvents=await subscribe(after[1],active.id,a.cookie);
 // Idempotent retry of the acknowledged move must not create a new ply,
 // even though the old primary is gone and a new API process serves it.
 const repeated=(await request(after[0],path+'/moves',{cookie:b.cookie,body:accepted.body})).data;
 assert.equal(repeated.version,4);assert.deepEqual(repeated.moves,active.moves);
 active=await press(after[0],restored,b);
 assert.equal(active.version,5);assert.equal(active.awaitingClockPress,false);assert.equal(active.clock.running,'w');
 assert.deepEqual(await recoveredEvents.next(),{event:'changed',data:{version:5}});
 active=(await move(after[0],active,a,'g1','f3')).data;
 assert.equal(active.version,6);assert.equal(active.moves.length,3);
 assert.deepEqual(await recoveredEvents.next(),{event:'changed',data:{version:6}});
 const final=(await request(after[0],path+'/resign',{cookie:b.cookie,body:{expectedVersion:active.version}})).data;
 assert.equal(final.result,'1-0');assert.equal(final.version,7);
 assert.deepEqual(await recoveredEvents.next(),{event:'changed',data:{version:7}});
 await recoveredEvents.close();
 assert.equal(await rewards(after[0],a),20);assert.equal(await rewards(after[1],b),20);
 assert.equal(Number(await value(standbyUrl,'SELECT count(*) FROM game_moves')),21);
 assert.equal(Number(await value(standbyUrl,'SELECT count(*) FROM cosmetic_xp_events')),2);
 assert.equal(await docker(['inspect','--format','{{.State.Running}}',primary]),'false');
 console.log('REPLICATION_SMOKE '+JSON.stringify({
  postgresMajor:17,mode:'synchronous_remote_apply',physicalBaseBackup:true,
  readOnlyStandby:true,oldPrimaryFenced:true,committedTablesMatched:tables.length,
  acknowledgedFixtureWritesPreserved:true,manualClockPreserved:true,sessionsPreserved:true,
  revocationPreserved:true,mobileRefreshRotationPreserved:true,cosmeticRewardsPreserved:true,idempotentRetry:true,
  newLegalWrites:true,sseReconnected:true,explicitApiRestart:true,
  promotionMs:Math.round(promotionMs),apiRecoveryMs:Math.round(apiRecoveryMs),
  remainingStandbys:0
 }));
}catch(error){
 // Show only sanitized, disposable test diagnostics. No database rows,
 // secret environment dump or replication connection string is printed.
 console.error(sanitize(error.stack||error.message).slice(0,4000));
 if(standby){
  try{console.error('Standby log tail: '+sanitize(await docker(['logs','--tail','12',standby])).slice(-2000));}catch{}
 }
 process.exitCode=1;
}finally{
 const cleanup=await Promise.allSettled(streams.map(stream=>stream.close()));
 const stopped=await Promise.allSettled(workers.map(stop));
 // Delete only exact IDs captured from successful docker run. The -v
 // option removes the anonymous fixture volume, never a named user volume.
 const removed=await Promise.allSettled(containers.map(id=>docker(['rm','-f','-v',id])));
 let networkFailed=false;
 if(network){try{await docker(['network','rm',network]);}catch{networkFailed=true;}}
 if(networkFailed||[...cleanup,...stopped,...removed].some(result=>result.status==='rejected')){
  console.error('Disposable replication resource cleanup failed');process.exitCode=1;
 }
}
