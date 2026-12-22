// Run only on the isolated CI stack with the monitoring overlay enabled.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
if(process.env.CI!=='true'||process.env.ARENA_DISPOSABLE_STACK!=='1')throw Error('Requires disposable monitoring CI stack');
const [stage,...extra]=process.argv.slice(2);
if(extra.length||!['before','after'].includes(stage))throw Error('Expected before or after failover');
const expected=stage==='before'?3:2;
const compose=['compose','-f','compose.distributed.yaml','-f','compose.monitoring.yaml'];
const docker=args=>execFileSync('docker',args,{encoding:'utf8',timeout:30000,maxBuffer:1024*1024}).trim();
const ids=docker([...compose,'ps','--status','running','-q','api']).split(/\s+/);
assert.equal(ids.length,expected);
for(const id of ids){
 const ports=JSON.parse(docker(['inspect','--format','{{json .NetworkSettings.Ports}}',id]));
 assert.ok(Object.values(ports||{}).every(port=>port===null),'API exposes a host port');
}
const prometheus=docker([...compose,'ps','--status','running','-q','prometheus']);
assert.match(prometheus,/^[a-f0-9]{12,64}$/);
const ports=JSON.parse(docker(['inspect','--format','{{json .NetworkSettings.Ports}}',prometheus]));
assert.ok(Object.values(ports||{}).every(port=>port===null),'Prometheus exposes a host port');
const grafana=docker([...compose,'ps','--status','running','-q','grafana']);
assert.match(grafana,/^[a-f0-9]{12,64}$/);
const mapping=JSON.parse(docker(['inspect','--format','{{json .NetworkSettings.Ports}}',grafana]));
assert.deepEqual(mapping['3000/tcp'],[{HostIp:'127.0.0.1',HostPort:'3001'}]);

function apiExec(id,code){
 return docker(['exec',id,'node','--input-type=module','-e',code]);
}
if(stage==='before'){
 // Read the credential only inside each API. Do not put secrets in the
 // Docker command line, output, assertion diffs or GitHub logs.
 const check=String.raw`
import assert from 'node:assert/strict';
import {networkInterfaces} from 'node:os';
import {readFile} from 'node:fs/promises';
const addresses=Object.values(networkInterfaces()).flatMap(x=>x??[]).filter(x=>x.family==='IPv4'&&!x.internal);
const addr=addresses.find(x=>x.address.startsWith('172.30.43.')).address;
const gameAddr=addresses.find(x=>x.address.startsWith('172.30.42.')).address;
const token=(await readFile(process.env.ARENA_MONITORING_TOKEN_FILE,'utf8')).trim();
const url='http://'+addr+':9465/metrics';
const get=(headers={})=>fetch(url,{headers,signal:AbortSignal.timeout(5000)});
for(const [headers,status] of [[{},401],[{Authorization:'Bearer '+'0'.repeat(64)},401],[{Authorization:'Bearer '+token,Origin:'http://127.0.0.1:3001'},403],[{Authorization:'Bearer '+token,'Sec-Fetch-Site':'same-origin'},403]]){
 const r=await get(headers);assert.equal(r.status,status);await r.text();
}
const r=await get({Authorization:'Bearer '+token});
assert.equal(r.status,200);
assert.equal(r.headers.get('cache-control'),'no-store');
const metrics=await r.text();
assert.ok(metrics.includes('# TYPE arena_http_requests_total counter'));
assert.ok(!metrics.includes(token));
assert.ok(metrics.length<128000);
for(const [host,port] of [[gameAddr,9465],[addr,9464]]){
 await assert.rejects(fetch('http://'+host+':'+port+'/metrics',{signal:AbortSignal.timeout(2000)}));
}
console.log('AUTHENTICATED_SCRAPE_OK');
`;
 for(const id of ids)assert.equal(apiExec(id,check),'AUTHENTICATED_SCRAPE_OK');
}
// Query Prometheus over the private network using an already-running API
// container, never expose the TSDB HTTP listener on the host.
const discovery=String.raw`
import assert from 'node:assert/strict';
const base='http://prometheus:9090/api/v1/';
const get=async(path)=>{
 const r=await fetch(base+path,{signal:AbortSignal.timeout(3000)});
 if(!r.ok)throw Error('Prometheus query failed');
 const j=await r.json();if(j.status!=='success')throw Error('Prometheus response failed');return j.data;
};
const {activeTargets}=await get('targets');
const targets=activeTargets.filter(t=>t.labels.job==='arena-api');
const healthy=targets.filter(t=>t.health==='up').length;
const q=await get('query?query='+encodeURIComponent('sum(up{job="arena-api"})'));
const actual=Number(q.result[0]?.value[1]??0);
const pool=await get('query?query='+encodeURIComponent('arena_db_pool_connections{job="arena-api"}'));
const counts=await get('query?query='+encodeURIComponent('arena_http_requests_total{job="arena-api",route="ready",status="2xx"}'));
const rules=await get('rules');
assert.ok(targets.every(t=>/^http:\/\/172\.30\.43\.\d+:9465\/metrics$/.test(t.scrapeUrl)));
console.log(JSON.stringify({targets:targets.length,healthy,actual,poolSeries:pool.result.length,readySeries:counts.result.length,rules:rules.groups.flatMap(g=>g.rules).map(r=>r.name)}));
`;
let sample;
const until=Date.now()+90000;
while(Date.now()<until){
 try{
  sample=JSON.parse(apiExec(ids[0],discovery));
  if(sample.targets===expected&&sample.healthy===expected&&sample.actual===expected&&sample.poolSeries===expected&&sample.readySeries===expected)break;
 }catch(error){if(error?.name==='AssertionError')throw error;}
 await delay(1500);
}
assert.ok(sample,'No Prometheus data');
for(const key of ['targets','healthy','actual','poolSeries','readySeries'])assert.equal(sample[key],expected,key);
assert.ok(sample.rules.includes('ArenaNoHealthyAPI'));
assert.ok(sample.rules.includes('ArenaDatabasePoolWaiting'));
if(stage==='before'){
 const base='http://127.0.0.1:3001';
 const password=(await readFile(join(process.env.ARENA_MONITORING_SECRET_DIR,'grafana-password'),'utf8')).trim();
 const auth={Authorization:'Basic '+Buffer.from('arena-operator:'+password).toString('base64')};
 const get=async(path,headers={})=>fetch(base+path,{headers,redirect:'manual',signal:AbortSignal.timeout(5000)});
 let ready=false;
 for(let i=0;i<40;i++){
  try{const response=await get('/api/health');ready=response.ok;await response.text();if(ready)break;}catch{}
  await delay(1000);
 }
 assert.ok(ready,'Grafana health failed');
 const denied=await get('/api/dashboards/uid/arena-overview');
 assert.ok([401,403].includes(denied.status));await denied.text();
 const response=await get('/api/dashboards/uid/arena-overview',auth);
 assert.equal(response.status,200);
 const {dashboard}=await response.json();
 assert.equal(dashboard.uid,'arena-overview');assert.equal(dashboard.panels.length,12);
 const ds=await get('/api/datasources/uid/arena-prometheus',auth);
 assert.equal(ds.status,200);assert.equal((await ds.json()).url,'http://prometheus:9090');
 const query=await get('/api/datasources/proxy/uid/arena-prometheus/api/v1/query?query='+encodeURIComponent('sum(up{job="arena-api"})'),auth);
 assert.equal(query.status,200);
 const data=await query.json();assert.equal(data.status,'success');
 assert.equal(Number(data.data.result[0].value[1]),3);
 const hidden=await fetch('http://127.0.0.1:8080/api/v1/metrics',{signal:AbortSignal.timeout(5000)});
 assert.equal(hidden.status,404);
 assert.ok(!(await hidden.text()).includes('arena_http_requests_total'));
}
console.log('MONITORING_SMOKE '+JSON.stringify({stage,expected,...sample,privateOnly:true,authenticated:true,dashboardProvisioned:stage==='before'}));
