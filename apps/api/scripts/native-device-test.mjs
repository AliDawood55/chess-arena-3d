// Explicit disposable device harness. Never loaded by dist/main.js.
// Do not import a workspace .env. Never bind a test-native API publicly.
import {lstat,readFile,realpath} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {X509Certificate} from 'node:crypto';
import {createSecureContext} from 'node:tls';
import {pathToFileURL} from 'node:url';
import pg from 'pg';

export const deviceDatabase='arena_native_device_test';
export const deviceOrigin='https://127.0.0.1:8443';
export const webOrigin='http://127.0.0.1:5173';

export function validateDeviceEnvironment(env){
 if(env.NODE_ENV!=='test'||env.ARENA_NATIVE_DEVICE_TEST!=='1')throw Error('Explicit native device test opt-in required');
 if(env.APP_ORIGIN!==webOrigin)throw Error('Exact local web origin required');
 if(env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw Error('TLS verification must remain enabled');
 if(env.TRUST_PROXY_IP!==undefined||env.TRUST_LOOPBACK_PROXY!==undefined||env.ARENA_METRICS_PORT!==undefined||env.ARENA_MONITORING_TOKEN_FILE!==undefined)throw Error('No proxy or metrics exposure in the native test harness');
 const url=new URL(env.DATABASE_URL||'');
 if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||url.port!=='55432'||url.pathname!=='/'+deviceDatabase||
    url.username!==deviceDatabase||!url.password||url.search||url.hash)throw Error('Dedicated disposable PostgreSQL database required');
 for(const path of [env.ARENA_DEVICE_TLS_CERT,env.ARENA_DEVICE_TLS_KEY])if(typeof path!=='string'||!isAbsolute(path))throw Error('Absolute temporary TLS certificate and key paths required');
 return {databaseUrl:env.DATABASE_URL,certPath:env.ARENA_DEVICE_TLS_CERT,keyPath:env.ARENA_DEVICE_TLS_KEY};
}
export async function readDeviceTls(certPath,keyPath){
 async function regular(path,secret){
  const stat=await lstat(path);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size===0||stat.size>65536||await realpath(path)!==path)throw Error('Expected a regular canonical TLS file');
  if(secret&&process.platform!=='win32'&&((stat.mode&0o077)!==0||stat.uid!==process.getuid?.()))throw Error('TLS private key must be owner-only');
  return readFile(path);
 }
 const cert=await regular(certPath,false),key=await regular(keyPath,true);
 const certificate=new X509Certificate(cert);
 if(!certificate.checkIP('127.0.0.1')||Date.parse(certificate.validFrom)>Date.now()||Date.parse(certificate.validTo)<=Date.now())throw Error('Current loopback certificate with an IP SAN required');
 createSecureContext({key,cert,minVersion:'TLSv1.2'});
 return {key,cert};
}
async function verifyDatabase(connectionString){
 const pool=new pg.Pool({connectionString,max:1,connectionTimeoutMillis:5000,statement_timeout:5000});
 try{
  const {rows}=await pool.query("SELECT current_database() AS db,current_user AS role,to_regclass('public.schema_migrations') IS NOT NULL AS migrated");
  if(rows[0]?.db!==deviceDatabase||rows[0]?.role!==deviceDatabase||!rows[0]?.migrated)throw Error('Disposable database identity or migration missing');
  const marker=await pool.query("SELECT 1 FROM schema_migrations WHERE name='024_monthly_competitions.sql'");
  if(marker.rowCount!==1)throw Error('Expected native test migrations');
 }finally{await pool.end();}
}

export async function startDeviceHarness(env=process.env){
 // Do not permit alternate injected environments to disagree with the real
 // application config. Validation has no side effects and is unit testable.
 if(env!==process.env)throw Error('Use explicit process environment for the harness');
 const options=validateDeviceEnvironment(env);
 const tls=await readDeviceTls(options.certPath,options.keyPath);
 await verifyDatabase(options.databaseUrl);
 const {startApp}=await import('../dist/app.js');
 const apps=[];
 try{
  // Native HTTPS and ordinary HTTP web API share PostgreSQL, but the web
  // listener does not register test-native routes. Both remain loopback.
  apps.push(await startApp(8443,'127.0.0.1',{testNativeAuth:true,testTls:tls}));
  apps.push(await startApp(3000,'127.0.0.1'));
  return {async close(){
   for(const app of apps)app.getHttpServer().closeAllConnections?.();
   await Promise.all(apps.map(app=>app.close()));
  }};
 }catch(error){
  for(const app of apps)app.getHttpServer().closeAllConnections?.();
  await Promise.allSettled(apps.map(app=>app.close()));
  throw error;
 }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const harness=await startDeviceHarness();
  console.log('Disposable native API: '+deviceOrigin+'; web API: http://127.0.0.1:3000; both loopback only.');
  let closing=false;
  async function stop(){if(closing)return;closing=true;try{await harness.close();}catch{process.exitCode=1;}}
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
 }catch{
  // Never print connection strings, key paths or request data.
  console.error('Native device harness failed. Check the explicit test environment, disposable database, migrations, certificate and free ports.');
  process.exitCode=1;
 }
}
