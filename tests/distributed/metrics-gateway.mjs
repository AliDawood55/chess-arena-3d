// Operator-only inspection of all three container-local exporters.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
if(process.env.ARENA_DISPOSABLE_STACK!=='1')throw Error('Requires isolated distributed staging');
const compose=['compose','-f','compose.distributed.yaml'];
const ids=execFileSync('docker',[...compose,'ps','-q','api'],{encoding:'utf8'}).trim().split(/\s+/);
assert.equal(ids.length,3);
const samples=[];
for(let i=0;i<ids.length;i++){
 const bindings=JSON.parse(execFileSync('docker',['inspect','--format','{{json .NetworkSettings.Ports}}',ids[i]],{encoding:'utf8'}));
 assert.ok(Object.values(bindings||{}).every(value=>value===null),'An API port is published');
 const command="const r=await fetch('http://127.0.0.1:9464/metrics',{signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error(String(r.status));console.log(await r.text());";
 const text=execFileSync('docker',[...compose,'exec','-T','--index',String(i+1),'api','node','--input-type=module','-e',command],{encoding:'utf8',timeout:15000});
 assert.match(text,/# TYPE arena_http_request_duration_seconds histogram/);
 assert.match(text,/# TYPE arena_sse_subscriptions gauge/);
 const read=name=>{
  const line=text.split('\n').find(l=>l.startsWith(name+' '));
  assert.ok(line,'Missing '+name);const n=Number(line.slice(name.length+1));assert.ok(Number.isFinite(n));return n;
 };
 assert.equal(read('arena_sse_subscription_limit'),16);
 assert.ok(read('arena_db_pool_connections')<=6);
 assert.ok(read('arena_process_rss_bytes')>0);
 samples.push({replica:i+1,connections:read('arena_db_pool_connections'),waiting:read('arena_db_pool_waiting'),rssBytes:read('arena_process_rss_bytes')});
}
for(const path of ['/api/v1/metrics','/metrics']){
 const response=await fetch('http://127.0.0.1:8080'+path,{signal:AbortSignal.timeout(10000)});
 const body=await response.text();
 if(path.startsWith('/api/'))assert.equal(response.status,404);
 assert.doesNotMatch(body,/# TYPE arena_http_requests_total/);
}
console.log('METRICS_GATEWAY '+JSON.stringify({replicas:3,privateOnly:true,exporters:samples}));
