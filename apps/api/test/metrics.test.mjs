import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startApp} from '../dist/app.js';
import {Metrics} from '../dist/metrics.js';
const fetchWithDeadline=(url,options={})=>fetch(url,{...options,signal:AbortSignal.timeout(5000)});
function value(text,name){
 const line=text.split('\n').find(line=>line.startsWith(name+' '));
 assert.ok(line,'Missing metric '+name);return Number(line.slice(name.length+1));
}
test('private loopback exporter counts bounded routes without exposing request data',{timeout:30000},async()=>{
 const previous=process.env.ARENA_METRICS_PORT;
 process.env.ARENA_METRICS_PORT='0';
 let app;
 try{
  app=await startApp(0);
  const port=app.get(Metrics).port,api='http://127.0.0.1:'+app.getHttpServer().address().port;
  assert.ok(port>0);assert.notEqual(port,app.getHttpServer().address().port);
  const url='http://127.0.0.1:'+port+'/metrics';
  const scrape=async()=>{
   const response=await fetchWithDeadline(url);
   assert.equal(response.status,200);
   assert.match(response.headers.get('content-type'),/text\/plain; version=0\.0\.4/);
   assert.equal(response.headers.get('cache-control'),'no-store');
   assert.equal(response.headers.get('access-control-allow-origin'),null);
   const text=await response.text();assert.ok(text.length<64000);return text;
  };
  const initial=await scrape(),sentinel=randomUUID();
  assert.equal(value(initial,'arena_http_inflight'),0);
  assert.ok(value(initial,'arena_friend_jobs_delivered_total')>=0);
  assert.ok(value(initial,'arena_friend_worker_failures_total')>=0);
  assert.ok(value(initial,'arena_friend_worker_last_success_timestamp_seconds')>=0);
  assert.equal(value(initial,'arena_http_requests_total{route="health",status="2xx"}'),0);
  for(const [path,status] of [
   ['/health',200],['/ready',200],['/me?secret='+sentinel,401],
   ['/games/'+sentinel,401],['/private-'+sentinel,404],['/metrics',404],['/competitions/monthly/2099-12/standings?private='+sentinel,404]
  ]){
   const response=await fetchWithDeadline(api+'/api/v1'+path);
   assert.equal(response.status,status);await response.text();
  }
  // Denied requests must still use fixed labels. Never put query strings,
  // submitted identifiers, credentials, or bearer proofs in a series label.
  const recoveryRoutes=[
   ['/auth/password/change','password_change'],
   ['/auth/email/request','email_verify_request'],
   ['/auth/email/confirm','email_verify_confirm'],
   ['/auth/password/reset/request','password_reset_request'],
   ['/auth/password/reset/confirm','password_reset_confirm'],
   ['/matchmaking/join','matchmaking_join'],
   ['/matchmaking/cancel','matchmaking_cancel']
  ];
  for(const [path] of recoveryRoutes){
   const response=await fetchWithDeadline(api+'/api/v1'+path+'?private='+sentinel,{
    method:'POST',headers:{Origin:'https://untrusted.invalid','Content-Type':'application/json'},
    body:JSON.stringify({email:sentinel+'@example.test',token:sentinel,newPassword:sentinel})
   });
   assert.equal(response.status,403);await response.text();
  }
  const ticketStatus=await fetchWithDeadline(api+'/api/v1/matchmaking/'+sentinel);
  assert.equal(ticketStatus.status,401);await ticketStatus.text();
  const measured=await scrape();
  assert.equal(value(measured,'arena_http_requests_total{route="matchmaking_status",status="4xx"}'),1);
  for(const [,label] of recoveryRoutes){
   assert.equal(value(measured,'arena_http_requests_total{route="'+label+'",status="4xx"}'),1);
   assert.equal(value(measured,'arena_http_request_duration_seconds_count{route="'+label+'"}'),1);
  }
  assert.equal(value(measured,'arena_http_requests_total{route="health",status="2xx"}'),1);
  assert.equal(value(measured,'arena_http_requests_total{route="profile",status="4xx"}'),1);
  assert.equal(value(measured,'arena_http_requests_total{route="game_snapshot",status="4xx"}'),1);
  assert.equal(value(measured,'arena_http_requests_total{route="other",status="4xx"}'),2);
  assert.equal(value(measured,'arena_http_requests_total{route="progression",status="4xx"}'),1);
  assert.equal(value(measured,'arena_http_request_duration_seconds_count{route="health"}'),1);
  assert.equal(value(measured,'arena_http_request_duration_seconds_bucket{route="health",le="+Inf"}'),1);
  assert.ok(value(measured,'arena_http_request_duration_seconds_sum{route="health"}')>=0);
  assert.equal(value(measured,'arena_http_inflight'),0);
  assert.ok(value(measured,'arena_db_pool_connections')>=1);
  assert.equal(value(measured,'arena_sse_subscriptions'),0);
  assert.equal(value(measured,'arena_sse_listener_connected'),0);
  assert.ok(value(measured,'arena_process_rss_bytes')>0);
  assert.doesNotMatch(measured,new RegExp(sentinel));
  assert.doesNotMatch(measured,/route="[^"]*\//);
  assert.ok(!measured.includes('arena_http_request_duration_seconds_count{route="game_events"}'));
  for(const headers of [{Origin:'https://untrusted.invalid'},{'Sec-Fetch-Site':'same-origin'},{Host:'untrusted.invalid'}]){
   // node:http is used for Host because some fetch implementations normalize it.
   const {request}=await import('node:http');
   const status=await new Promise((resolve,reject)=>{
    const req=request(url,{headers},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
    req.setTimeout(5000,()=>req.destroy(Error('Metrics check timeout')));req.on('error',reject);req.end();
   });
   assert.equal(status,403);
  }
  const missing=await fetchWithDeadline(url+'?anything=1');assert.equal(missing.status,404);await missing.text();
  await app.close();app=null;
  await assert.rejects(fetchWithDeadline(url));
 }finally{
  if(app)await app.close();
  if(previous===undefined)delete process.env.ARENA_METRICS_PORT;else process.env.ARENA_METRICS_PORT=previous;
 }
});
