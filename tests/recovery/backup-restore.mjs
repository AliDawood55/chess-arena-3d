// Only the disposable PostgreSQL service supplied by the recovery CI job.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp,mkdir,rm,appendFile,truncate} from 'node:fs/promises';
import {Chess} from 'chess.js';
import pg from 'pg';
import {applyReview} from '../../apps/api/dist/fair-play-review.js';
import {startApp} from '../../apps/api/dist/app.js';
import {Accounts} from '../../apps/api/dist/accounts.js';
import {Database} from '../../apps/api/dist/database.js';
import {MobileSessions} from '../../apps/api/dist/mobile-sessions.js';
import {backupDatabase,inspectBackup,verifyBackup,sql,tableCounts} from '../../apps/api/scripts/backup-distributed.mjs';

if(process.env.CI!=='true'||process.env.ARENA_DISPOSABLE_RECOVERY!=='1')throw Error('Requires disposable recovery CI database');
const source=process.env.RECOVERY_SOURCE_CONTAINER;
assert.match(source||'',/^[a-f0-9]{12,64}$/);
assert.equal(await sql(source,'arena','SELECT count(*) FROM public.users'),'0','Recovery fixture requires an empty migrated source');
const origin=process.env.APP_ORIGIN;
assert.ok(origin);
const temp=await mkdtemp(join(tmpdir(),'arena-recovery-ci-'));
const mail=join(temp,'mail');await mkdir(mail,{mode:0o700});
process.env.ARENA_LOCAL_MAIL_DIR=mail;process.env.ARENA_RANKED_ENABLED='1';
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
 // Internal-only native fixture; no HTTP native route is enabled.
 const native=new MobileSessions(app.get(Database),app.get(Accounts));
 const initialNative=await native.login({email:a.data.email,password:'disposable-recovery-password-123'});
 const rotatedNative=await native.rotate(initialNative.refreshToken);
 assert.equal((await native.authenticate(rotatedNative.accessToken)).userId,a.data.id);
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
 // The same isolated fixture now includes real ranked tickets, Elo,
 // a pending recovery proof, a report, a signal and a reviewed decision.
 const reviewPool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
 try{
  await reviewPool.query('UPDATE users SET verified_at=clock_timestamp() WHERE id=ANY($1::uuid[])',[[a.data.id,b.data.id]]);
  const t1=randomUUID(),t2=randomUUID();
  const queued=(await request('/matchmaking/join',a.cookie,{requestId:t1,timeControl:'3+2',competition:'ranked'})).data;
  assert.equal(queued.state,'waiting');
  const matched=(await request('/matchmaking/join',b.cookie,{requestId:t2,timeControl:'3+2',competition:'ranked'})).data;
  assert.equal(matched.state,'matched');
  const ranked=(await request('/games/'+matched.gameId+'/resign',b.cookie,{expectedVersion:0})).data;
  assert.equal(ranked.rated,true);assert.deepEqual(ranked.ratingChange,{previous:1200,current:1184});
  await request('/games/'+matched.gameId+'/report',a.cookie,{reason:'rating_manipulation'},202);
  const report=(await reviewPool.query('SELECT id FROM fair_play_reports WHERE game_id=$1',[matched.gameId])).rows[0];
  await applyReview(reviewPool,report.id,'review','recovery-fixture','Preserve reviewed fixture audit record');
  await request('/auth/password/reset/request',null,{email:a.data.email},202);
 }finally{await reviewPool.end();}
 await app.close();closed=true;
 const counts=await tableCounts(source,'arena');
 assert.equal(counts.users,2);assert.equal(counts.sessions,2);
 assert.equal(counts.games,3);assert.equal(counts.game_moves,20);
 assert.equal(counts.cosmetic_xp_events,2);assert.equal(counts.user_achievements,4);
 // Ranked rating settles once; ranked currency remains disabled.
 assert.equal(counts.game_settlements,1);assert.equal(counts.rating_events,2);assert.equal(counts.reward_events,0);assert.equal(counts.ratings,2);
 assert.equal(counts.game_presence,2);assert.equal(counts.schema_migrations,27);assert.equal(counts.monthly_staff,0);assert.equal(counts.monthly_staff_audit,0);assert.equal(counts.monthly_competition_publications,0);assert.equal(counts.monthly_competition_placements,0);assert.equal(counts.monthly_competition_appeals,0);assert.equal(counts.monthly_competition_analysis,0);assert.equal(counts.monthly_competition_operations,0);assert.equal(counts.monthly_competitions,0);assert.equal(counts.monthly_competition_entries,0);assert.equal(counts.monthly_competition_fixtures,0);assert.equal(counts.arena_friendships,0);assert.equal(counts.friend_jobs,0);assert.equal(counts.friend_notifications,0);assert.equal(counts.shop_purchases,0);assert.equal(counts.shop_equipment,0);
 assert.equal(counts.social_identities,0);assert.equal(counts.social_login_attempts,0);assert.equal(counts.social_friends,0);
 assert.equal(counts.mobile_sessions,1);assert.equal(counts.mobile_refresh_tokens,2);
 assert.equal(counts.account_challenges,1);assert.equal(counts.matchmaking_tickets,2);
 assert.equal(counts.fair_play_reports,1);assert.equal(counts.fair_play_signals,1);assert.equal(counts.fair_play_audit,1);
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
  assert.equal(await sql(id,'arena_restore','SELECT count(*) FROM mobile_refresh_tokens WHERE consumed_at IS NOT NULL'),'1');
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
