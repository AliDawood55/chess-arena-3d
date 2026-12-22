// Only the disposable PostgreSQL service supplied by the recovery CI job.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp,mkdir,rm,appendFile,truncate} from 'node:fs/promises';
import {Chess} from 'chess.js';
import {startApp} from '../../apps/api/dist/app.js';
import {backupDatabase,inspectBackup,verifyBackup,sql,tableCounts} from '../../apps/api/scripts/backup-distributed.mjs';

if(process.env.CI!=='true'||process.env.ARENA_DISPOSABLE_RECOVERY!=='1')throw Error('Requires disposable recovery CI database');
const source=process.env.RECOVERY_SOURCE_CONTAINER;
assert.match(source||'',/^[a-f0-9]{12,64}$/);
assert.equal(await sql(source,'arena','SELECT count(*) FROM public.users'),'0','Recovery fixture requires an empty migrated source');
const origin=process.env.APP_ORIGIN;
assert.ok(origin);
const temp=await mkdtemp(join(tmpdir(),'arena-recovery-ci-'));
const mailbox=join(temp,'mail');
await mkdir(mailbox,{mode:0o700});
process.env.ARENA_LOCAL_MAIL_DIR=mailbox;
const app=await startApp(0,'127.0.0.1');
const api='http://127.0.0.1:'+app.getHttpServer().address().port+'/api/v1';
let closed=false;
async function request(path,cookie,body,status=200){
 const response=await fetch(api+path,{method:body===undefined?'GET':'POST',
  headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
 assert.equal(response.status,status,path);
 return {data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function player(){
 const suffix=randomUUID().slice(0,8);
 const r=await request('/auth/register',null,{username:'Restore_'+suffix,email:'restore_'+suffix+'@example.test',password:'disposable-recovery-password-123'},201);
 assert.ok(r.cookie);return r;
}
async function game(a,b,settings){
 const {data:created}=await request('/games',a.cookie,settings,201);
 return (await request('/invitations/redeem',b.cookie,{token:created.invitation.token})).data;
}
async function move(g,player,from,to){
 return (await request('/games/'+g.id+'/moves',player.cookie,{from,to,expectedVersion:g.version,clientMoveId:randomUUID()})).data;
}
async function fingerprints(id,database,counts){
 const result={};
 for(const table of Object.keys(counts)){
  assert.match(table,/^[a-z_]+$/);
  // Small disposable fixture only. Never print raw persisted rows.
  result[table]=await sql(id,database,"SELECT encode(sha256(convert_to(COALESCE(string_agg(row_to_json(t)::text, E'\\n' ORDER BY row_to_json(t)::text),''),'UTF8')),'hex') FROM public."+table+" t");
 }
 return result;
}
try{
 const a=await player(),b=await player();
 let active=await game(a,b,{timeControl:'5+0',clockMode:'manual'});
 active=await move(active,a,'e2','e4');
 assert.equal(active.awaitingClockPress,true);
 active=(await request('/games/'+active.id+'/clock/press',a.cookie,{expectedVersion:active.version})).data;
 active=await move(active,b,'e7','e5');
 assert.equal(active.clock.running,'b');assert.equal(active.awaitingClockPress,true);
 let finished=await game(a,b,{timeControl:'untimed'});
 const chess=new Chess(),moves=['a3','a6','b3','b6','c3','c6','h3','h6','a4','a5','b4','b5','c4','c5','f3','e5','g4','Qh4#'];
 for(let i=0;i<moves.length;i++){
  const played=chess.move(moves[i]);
  finished=await move(finished,i%2?b:a,played.from,played.to);
 }
 assert.equal(finished.result,'0-1');
 assert.equal((await request('/me/progression',a.cookie)).data.rewards.cosmeticXp,20);
 assert.equal((await request('/me/progression',b.cookie)).data.rewards.cosmeticXp,20);
 await request('/games/'+active.id,a.cookie);await request('/games/'+active.id,b.cookie);
 // Persist new account verification and queue records through the real API.
 // The token stays in the owner-only disposable mailbox, never in logs.
 const verification=await request('/auth/email/request',a.cookie,{},202);
 assert.deepEqual(verification.data,{accepted:true});
 const ticket=randomUUID();
 const queued=await request('/matchmaking/join',a.cookie,{requestId:ticket,timeControl:'3+2'});
 assert.equal(queued.data.state,'waiting');assert.equal(queued.data.requestId,ticket);
 assert.equal((await request('/matchmaking/'+ticket,a.cookie)).data.state,'waiting');
 await app.close();closed=true;
 const counts=await tableCounts(source,'arena');
 assert.equal(counts.users,2);assert.equal(counts.sessions,2);
 assert.equal(counts.games,2);assert.equal(counts.game_moves,20);
 assert.equal(counts.cosmetic_xp_events,2);assert.equal(counts.user_achievements,3);
 // Casual results never create ranked settlement/rating/currency records.
 assert.equal(counts.game_settlements,0);assert.equal(counts.rating_events,0);assert.equal(counts.reward_events,0);assert.equal(counts.ratings,0);
 assert.equal(counts.game_presence,2);assert.equal(counts.schema_migrations,13);
 assert.equal(counts.account_challenges,1);assert.equal(counts.matchmaking_tickets,1);
 const expected=await fingerprints(source,'arena',counts);
 const backup=await backupDatabase(source,temp);
 const inspected=await inspectBackup(backup.directory);
 assert.equal(inspected.manifest.sha256,backup.manifest.sha256);
 await appendFile(inspected.archive,Buffer.from('corruption'));
 await assert.rejects(verifyBackup(backup.directory),/checksum mismatch/);
 await truncate(inspected.archive,backup.manifest.bytes);
 const result=await verifyBackup(backup.directory,async(id,restored)=>{
  assert.deepEqual(restored,counts);
  assert.deepEqual(await fingerprints(id,'arena_restore',restored),expected);
  const handoff=await sql(id,'arena_restore',"SELECT count(*) FROM games WHERE state='active' AND clock_mode='manual' AND awaiting_clock_press");
  assert.equal(handoff,'1');
  await assert.rejects(sql(id,'arena_restore',"BEGIN; INSERT INTO users SELECT * FROM users LIMIT 1; ROLLBACK"),/Docker command failed/);
 });
 assert.equal(result.verified,true);
 assert.deepEqual(await tableCounts(source,'arena'),counts);
 assert.deepEqual(await fingerprints(source,'arena',counts),expected);
 console.log('RECOVERY_SMOKE '+JSON.stringify({verified:true,checksumCorruptionRejected:true,allTablesMatch:true,sourceUnchanged:true,archiveBytes:backup.manifest.bytes,dumpMs:backup.manifest.dumpMs,restoreMs:result.restoreMs,counts}));
}finally{
 if(!closed)await app.close();
 await rm(temp,{recursive:true,force:true});
}
