// Local Docker staging recovery tooling. No destructive restore command.
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,mkdtemp,realpath,readFile,writeFile,lstat,rm} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {join,resolve,relative,isAbsolute,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const exec=promisify(execFile);
const root=fileURLToPath(new URL('../../../',import.meta.url));
const archiveName='arena.dump',manifestName='manifest.json';
const deadline=15*60*1000;
const tables=['schema_migrations','users','sessions','games','game_invites','game_moves','ratings','game_settlements','rating_events','reward_events','user_achievements','request_budgets','cosmetic_xp_events','game_presence','account_challenges','matchmaking_tickets','fair_play_reports','fair_play_signals','fair_play_audit','mobile_sessions','mobile_refresh_tokens','social_identities','social_login_attempts','social_friends','shop_purchases','shop_equipment','shop_gem_grants','arena_friendships','friend_jobs','friend_notifications','monthly_competitions','monthly_competition_entries','monthly_competition_fixtures','monthly_competition_publications','monthly_competition_placements','monthly_competition_appeals','monthly_competition_analysis','monthly_competition_operations','monthly_staff','monthly_staff_audit'];
const idPattern=/^[a-f0-9]{12,64}$/;
function containerId(value){
 if(typeof value!=='string'||!idPattern.test(value))throw Error('Expected exact Docker container ID');
 return value;
}
async function docker(args,timeout=30000){
 // No shell, command-line database passwords, or raw PostgreSQL errors in logs.
 try{
  return (await exec('docker',args,{cwd:root,timeout,maxBuffer:1024*1024,windowsHide:true})).stdout.trim();
 }catch{throw Error('Docker command failed: '+args[0]+(args[0]==='exec'?' (container operation)':''));}
}
function transfer(args,source,target){
 // Binary stream; never send custom-format dump bytes through text redirection.
 const child=spawn('docker',args,{
  cwd:root,windowsHide:true,signal:AbortSignal.timeout(deadline),
  stdio:[source?'pipe':'ignore',target?'pipe':'ignore','ignore']
 });
 const finished=new Promise((ok,fail)=>{
  child.once('error',()=>fail(Error('Docker transfer could not start or timed out')));
  child.once('close',code=>code===0?ok():fail(Error('Docker transfer failed: exit '+code)));
 });
 const copied=source?pipeline(source,child.stdin):pipeline(child.stdout,target);
 return Promise.all([finished,copied]).catch(async error=>{
  child.kill();
  await Promise.allSettled([finished,copied]);
  throw Error('Backup transfer failed: '+error.message);
 });
}
export async function sql(id,database,query){
 containerId(id);
 if(!['arena','arena_restore'].includes(database))throw Error('Unsupported database');
 return docker(['exec',id,'psql','-X','-A','-t','-q','-v','ON_ERROR_STOP=1','-U','arena','-d',database,'-c',query],60000);
}
async function archiveInfo(path){
 const st=await lstat(path);
 if(!st.isFile()||st.size<5)throw Error('Invalid backup archive');
 const hash=createHash('sha256');let length=0,header=Buffer.alloc(0);
 for await(const chunk of createReadStream(path)){
  if(header.length<5)header=Buffer.concat([header,chunk.subarray(0,5-header.length)]);
  length+=chunk.length;hash.update(chunk);
 }
 if(header.toString('ascii')!=='PGDMP'||length!==st.size)throw Error('Invalid PostgreSQL custom archive');
 return {bytes:length,sha256:hash.digest('hex')};
}
function inside(parent,path){
 const diff=relative(parent,path);
 return diff===''||(!isAbsolute(diff)&&diff!=='..'&&!diff.startsWith('..'+sep));
}
export async function backupDatabase(source,outputParent){
 source=containerId(source);
 const version=Number(await sql(source,'arena','SHOW server_version_num'));
 if(!Number.isInteger(version)||Math.floor(version/10000)!==17)throw Error('This tool supports PostgreSQL 17 staging only');
 const parent=resolve(outputParent);
 if(inside(await realpath(root),parent))throw Error('Choose a backup directory outside the repository');
 await mkdir(parent,{recursive:true,mode:0o700});
 const actualParent=await realpath(parent);
 if(inside(await realpath(root),actualParent))throw Error('Backup directory resolves inside the repository');
 const dir=await mkdtemp(join(actualParent,'arena-backup-'));
 const archive=join(dir,archiveName);
 const started=Date.now(),createdAt=new Date(started).toISOString();
 try{
  await transfer(['exec',source,'pg_dump','--no-password','--format=custom','--no-owner','--no-privileges','--lock-wait-timeout=5s','-U','arena','-d','arena'],null,createWriteStream(archive,{flags:'wx',mode:0o600}));
  const info=await archiveInfo(archive);
  const manifest={format:1,database:'arena',postgresMajor:17,serverVersion:version,archive:archiveName,createdAt,completedAt:new Date().toISOString(),...info,dumpMs:Date.now()-started};
  await writeFile(join(dir,manifestName),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
  return {directory:dir,manifest};
 }catch(error){
  // Only remove the unique directory created by this invocation.
  await rm(dir,{recursive:true,force:true});
  throw error;
 }
}
export async function inspectBackup(directory){
 const manifestPath=join(directory,manifestName);
 const st=await lstat(manifestPath);
 if(!st.isFile()||st.size>4096)throw Error('Invalid backup manifest');
 const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
 if(manifest.format!==1||manifest.database!=='arena'||manifest.postgresMajor!==17||
    manifest.archive!==archiveName||!Number.isSafeInteger(manifest.bytes)||manifest.bytes<5||
    typeof manifest.sha256!=='string'||!/^[a-f0-9]{64}$/.test(manifest.sha256))throw Error('Unsupported backup manifest');
 const archive=join(directory,archiveName),actual=await archiveInfo(archive);
 if(actual.bytes!==manifest.bytes||actual.sha256!==manifest.sha256)throw Error('Backup checksum mismatch');
 return {archive,manifest};
}
async function ready(id){
 const expires=Date.now()+60000;
 while(Date.now()<expires){
  try{
   // The initialization-only Postgres server has no TCP listener.
   await docker(['exec',id,'pg_isready','-h','127.0.0.1','-U','arena','-d','arena_restore'],5000);
   return;
  }catch{await delay(500);}
 }
 throw Error('Isolated restore database did not become ready');
}
export async function tableCounts(id,database){
 const query='SELECT json_build_object('+tables.map(table=>"'"+table+"',(SELECT count(*) FROM public."+table+")").join(',')+')';
 return JSON.parse(await sql(id,database,query));
}
export async function verifyBackup(directory,verify=async()=>{}){
 // Restore only a trusted backup created by this tool. A checksum detects
 // corruption, not a malicious replacement of both archive and manifest.
 const {archive}=await inspectBackup(directory);
 const name='arena-restore-'+randomUUID();
 let id;
 const started=Date.now();
 try{
  id=containerId(await docker(['run','--detach','--pull=never','--name',name,
   '--network','none','--memory','768m','--cpus','1','--pids-limit','128',
   '--security-opt','no-new-privileges',
   '--env','POSTGRES_USER=arena','--env','POSTGRES_DB=arena_restore',
   '--env','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17'],60000));
  await ready(id);
  // No --clean, --create, external DATABASE_URL, host port, bind mount,
  // or reuse of the source database. Trust is confined to this container.
  await transfer(['exec','-i',id,'pg_restore','--exit-on-error','--single-transaction',
   '--no-owner','--no-privileges','--no-password','-U','arena','-d','arena_restore'],createReadStream(archive),null);
  const counts=await tableCounts(id,'arena_restore');
  const version=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='016_fair_play.sql'");
  if(version!=='1')throw Error('Expected integrated schema migration 016 not found; use the matching release verifier');
  const mobileVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='017_mobile_sessions.sql'");
  if(mobileVersion!=='1')throw Error('Expected mobile session schema migration 017 not found; use the matching release verifier');
  const queueVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='018_native_matchmaking.sql'");
  if(queueVersion!=='1')throw Error('Expected native matchmaking migration 018 not found; use the matching release verifier');
  const erasureVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='019_account_erasure.sql'");
  if(erasureVersion!=='1')throw Error('Expected account erasure migration 019 not found; use the matching release verifier');
  const socialVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='020_social_auth.sql'");
  if(socialVersion!=='1')throw Error('Expected social authentication migration 020 not found; use the matching release verifier');
  const shopVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='021_cosmetic_shop.sql'");
  if(shopVersion!=='1')throw Error('Expected cosmetic shop migration 021 not found');
  const photoVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='022_facebook_profile_photo.sql'");
  if(photoVersion!=='1')throw Error('Expected Facebook profile photo migration 022 not found');
  const friendsVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='023_player_friends.sql'");
  if(friendsVersion!=='1')throw Error('Expected player friends migration 023 not found');
  const monthlyVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='024_monthly_competitions.sql'");
  if(monthlyVersion!=='1')throw Error('Expected monthly competition migration 024 not found');
  const liveVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='025_monthly_live_games.sql'");
  if(liveVersion!=='1')throw Error('Expected monthly live games migration 025 not found');
  const knockoutVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='026_monthly_knockout.sql'");
  if(knockoutVersion!=='1')throw Error('Expected monthly knockout migration 026 not found');
  const staffVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='027_monthly_staff.sql'");
  if(staffVersion!=='1')throw Error('Expected monthly staff migration 027 not found');
  const contextVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='028_fair_play_context.sql'");
  if(contextVersion!=='1')throw Error('Expected fair-play context migration 028 not found');
  const rulesVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='029_monthly_rules.sql'");
  if(rulesVersion!=='1')throw Error('Expected tournament rules migration 029 not found');
  const grantsVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='030_shop_gem_grants.sql'");
  if(grantsVersion!=='1')throw Error('Expected shop grants migration 030 not found');
  const skinVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='031_match_arena_skin.sql'");
  if(skinVersion!=='1')throw Error('Expected shared match skin migration 031 not found');
  const skillVersion=await sql(id,'arena_restore',"SELECT count(*) FROM public.schema_migrations WHERE name='032_skill_matchmaking.sql'");
  if(skillVersion!=='1')throw Error('Expected skill matchmaking migration 032 not found');
  const contextIndexes=await sql(id,'arena_restore',"SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN ('fair_play_history_white','fair_play_history_black')");
  if(contextIndexes!=='2')throw Error('Fair-play history indexes missing');
  const nativeIndex=await sql(id,'arena_restore',"SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE i.indrelid='public.mobile_refresh_tokens'::regclass AND c.relname='mobile_refresh_current_idx' AND i.indisunique AND i.indisvalid AND i.indisready");
  if(nativeIndex!=='1')throw Error('Restored current-refresh uniqueness index missing');
  const deadlineIndex=await sql(id,'arena_restore',"SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE i.indrelid='public.games'::regclass AND c.relname='games_active_clock_due_idx' AND i.indisvalid AND i.indisready");
  if(deadlineIndex!=='1')throw Error('Restored clock deadline index missing or invalid');
  const trigger=await sql(id,'arena_restore',"SELECT count(*) FROM pg_trigger WHERE tgrelid='public.games'::regclass AND tgname='arena_game_version_changed' AND tgenabled='O'");
  if(trigger!=='1')throw Error('Restored game events trigger missing or disabled');
  const badConstraints=await sql(id,'arena_restore',"SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace AND NOT convalidated");
  if(badConstraints!=='0')throw Error('Unvalidated restored constraints');
  await verify(id,counts);
  return {verified:true,restoreMs:Date.now()-started,counts};
 }finally{
  // Exact ID returned by docker run. Never select an existing source volume.
  if(id)await docker(['rm','-f','-v',id],60000);
 }
}
async function main(){
 const [command,path,...extra]=process.argv.slice(2);
 if(!path||extra.length||!['backup','verify'].includes(command)){
  throw Error('Usage: node apps/api/scripts/backup-distributed.mjs backup <outside-repo-directory> | verify <backup-bundle-directory>');
 }
 if(command==='backup'){
  const id=containerId(await docker(['compose','-f','compose.distributed.yaml','ps','-q','postgres']));
  const result=await backupDatabase(id,path);
  console.log(JSON.stringify({directory:result.directory,...result.manifest,restoreVerified:false},null,2));
 }else{
  console.log(JSON.stringify(await verifyBackup(resolve(path)),null,2));
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
