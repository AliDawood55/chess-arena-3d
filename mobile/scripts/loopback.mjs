// Creates its own cluster. Never accepts a database URL, remote origin or TLS overrides.
import {spawnSync} from 'node:child_process';
import {readdirSync,readFileSync,writeFileSync,mkdtempSync,mkdirSync,existsSync,unlinkSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {resolve} from 'node:path';
import {createServer} from 'node:https';
import {request} from 'node:http';
const dir=mkdtempSync(resolve('.tools/pg-')),db=dir+'/data',host='127.0.0.1';
const mail=dir+'/mail';
mkdirSync(mail,{mode:0o700});
if(process.platform==='win32')run('icacls',mail,'/inheritance:r','/grant:r',process.env.USERNAME+':(OI)(CI)F');
const adb=resolve(process.env.ANDROID_HOME,'platform-tools',process.platform==='win32'?'adb.exe':'adb');
const device=['-P','5097','-s','emulator-5596'];
if(spawnSync(adb,[...device,'emu','avd','name'],{encoding:'utf8'}).stdout?.split(/\r?\n/)[0].trim()!=='RoyalTest')throw Error('Expected RoyalTest');
// Only the test UID in the dedicated emulator can request this fixture.
// No HTTP endpoint or caller-supplied SQL, identifiers or credentials.
async function expireOnce(pool){
 const marker=['shell','run-as','com.royalarena.chess.debug'];
 const present=spawnSync(adb,[...device,...marker,'ls','files/arena-expire'],{stdio:'ignore',timeout:2000});
 if(present.status!==0)return;
 const result=await pool.query("UPDATE mobile_sessions SET access_expires_at=statement_timestamp()-interval '1 second' WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'arena%@example.test') AND access_expires_at>statement_timestamp()");
 if(result.rowCount!==1)throw Error('Expected one isolated test session');
 run(adb,...device,...marker,'rm','files/arena-expire');
}
function deliver(){
 for(const file of readdirSync(mail)){
  let message;
  try{message=JSON.parse(readFileSync(mail+'/'+file,'utf8'));}catch{continue;} // mail write still in progress
  if(!/^arena[a-z0-9]+@example[.]test$/.test(message.recipient)||!/^[a-f0-9]{64}$/.test(message.token))throw Error('Unexpected mail');
  const result=spawnSync(adb,[...device,'shell','-T','run-as','com.royalarena.chess.debug','tee','files/arena-test-mail'],
   {input:message.token,stdio:['pipe','ignore','ignore'],timeout:4000});
  if(result.status===0)unlinkSync(mail+'/'+file);
 }
}
const password=randomBytes(32).toString('hex'),stop=dir+'/stop';
function run(exe,...args){
 const task=spawnSync(exe,args,{stdio:'ignore',windowsHide:true});
 if(task.status!==0)throw Error(exe+' failed');
};
writeFileSync(dir+'/pw',password,{mode:0o600});
run('initdb','-D',db,'-U','arena','--auth=scram-sha-256','--pwfile='+dir+'/pw','-E','UTF8','--locale=C');
unlinkSync(dir+'/pw');
mkdirSync('.tools/tls-assets',{recursive:true});
const cert='.tools/tls-assets/arena.crt',key=dir+'/key.pem';
run('openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
 '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert);
run('pg_ctl','-D',db,'-l',dir+'/pg.log','-o','-p 55476 -h 127.0.0.1','-w','start');
let api,tls,timer,pool;
try{
 Object.assign(process.env,{NODE_ENV:'test',ARENA_LOCAL_MAIL_DIR:mail,DATABASE_URL:'postgresql://arena:'+password+'@127.0.0.1:55476/postgres',
  APP_ORIGIN:'https://127.0.0.1:45471',ARENA_RANKED_ENABLED:'1'});
 run(process.execPath,'.tools/integrated/apps/api/scripts/migrate.mjs');
 const {default:pg}=await import('../.tools/integrated/node_modules/pg/lib/index.js');
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
 const {startApp}=await import('../.tools/integrated/apps/api/dist/app.js');
 api=await startApp(0,host,{testNativeAuth:true});
 tls=createServer({cert:readFileSync(cert),key:readFileSync(key)},(req,res)=>{
  if(req.headers.host!=='127.0.0.1:45471'||!req.url.startsWith('/api/v1/'))return res.writeHead(404).end();
  const upstream=request({host,port:api.getHttpServer().address().port,path:req.url,method:req.method,headers:req.headers},r=>{
   res.writeHead(r.statusCode,r.headers);r.pipe(res);
  });
  res.on('close',()=>upstream.destroy());
  upstream.on('error',()=>res.destroy());
  req.pipe(upstream);
 });
 await new Promise((ok,fail)=>tls.once('error',fail).listen(45471,host,ok));
 console.log('Loopback ready',stop);
 await new Promise((done,fail)=>{
  process.once('SIGINT',done);process.once('SIGTERM',done);
  let busy=false;
  timer=setInterval(async()=>{
   if(busy)return;
   busy=true;
   try{
    if(existsSync(stop))return done();
    deliver();
    await expireOnce(pool);
   }catch(error){fail(error);}
   finally{busy=false;}
  },650);
 });
}finally{
 clearInterval(timer);tls?.close();tls?.closeAllConnections();
 try{await pool?.end();await api?.close();}finally{run('pg_ctl','-D',db,'-m','fast','-w','stop');}
}
