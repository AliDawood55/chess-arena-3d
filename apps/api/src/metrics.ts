import {enableTimings,disableTimings,type GameTimings} from './game-timings.js';
import {Injectable,type OnModuleDestroy} from '@nestjs/common';
import {createServer,type Server} from 'node:http';
import {performance,monitorEventLoopDelay} from 'node:perf_hooks';
import type {AddressInfo} from 'node:net';
import type {Request,Response} from 'express';
import {Database} from './database.js';
import {GameEvents} from './game-events.js';
import {Friends} from './friends.js';
import {startMetricsScrape} from './metrics-scrape.js';

const bounds=[.005,.01,.025,.05,.1,.25,.5,1,2,5,10];
const routes:ReadonlyArray<readonly [string,RegExp]>=[
 ['health',/^GET \/api\/v1\/health\/?$/],
 ['ready',/^GET \/api\/v1\/ready\/?$/],
 ['register',/^POST \/api\/v1\/auth\/register\/?$/],
 ['login',/^POST \/api\/v1\/auth\/login\/?$/],
 ['password_change',/^POST \/api\/v1\/auth\/password\/change\/?$/i],
 ['email_verify_request',/^POST \/api\/v1\/auth\/email\/request\/?$/i],
 ['email_verify_confirm',/^POST \/api\/v1\/auth\/email\/confirm\/?$/i],
 ['password_reset_request',/^POST \/api\/v1\/auth\/password\/reset\/request\/?$/i],
 ['password_reset_confirm',/^POST \/api\/v1\/auth\/password\/reset\/confirm\/?$/i],
 ['logout',/^POST \/api\/v1\/auth\/logout(?:-all)?\/?$/],
 ['profile',/^GET \/api\/v1\/me\/?$/],
 ['profile_username',/^POST \/api\/v1\/me\/username\/?$/],
 ['shop_catalog',/^GET \/api\/v1\/shop\/catalog\/?$/],
 ['shop_state',/^GET \/api\/v1\/me\/shop\/?$/],
 ['shop_purchase',/^POST \/api\/v1\/me\/shop\/buy\/?$/],
 ['shop_equip',/^POST \/api\/v1\/me\/shop\/equip\/?$/],
 ['social_providers',/^GET \/api\/v1\/auth\/social\/providers$/],
 ['social_start',/^POST \/api\/v1\/auth\/social\/(?:google|facebook)\/start$/],
 ['social_callback',/^GET \/api\/v1\/auth\/social\/(?:google|facebook)\/callback$/],
 ['social_profile',/^GET \/api\/v1\/me\/social$/],
 ['friends_list',/^GET \/api\/v1\/me\/friends$/],
 ['friends_mutate',/^POST \/api\/v1\/me\/friends$/],
 ['player_profile',/^GET \/api\/v1\/players\/[a-f0-9-]{36}\/profile$/i],
 ['social_hide_friends',/^POST \/api\/v1\/me\/social\/hide-friends$/],
 ['profile_avatar',/^POST \/api\/v1\/me\/avatar\/?$/i],
 ['fair_play_report',/^POST \/api\/v1\/games\/[a-f0-9-]{36}\/report\/?$/i],
 ['game_players',/^GET \/api\/v1\/games\/[a-f0-9-]{36}\/players\/?$/i],
 // Competition endpoints share the fixed progression series to preserve the 64 KB exporter budget.
 ['progression',/^(?:GET|POST) \/api\/v1\/(?:me\/progression|leaderboard|me\/boards|(?:me\/)?competitions\/monthly(?:\/\d{4}-\d{2}(?:\/(?:ready|standings|appeal))?)?)\/?$/],
 ['matchmaking_join',/^POST \/api\/v1\/matchmaking\/join\/?$/i],
 ['matchmaking_cancel',/^POST \/api\/v1\/matchmaking\/cancel\/?$/i],
 ['matchmaking_status',/^GET \/api\/v1\/matchmaking\/[a-f0-9-]{36}\/?$/i],
 ['games_list',/^GET \/api\/v1\/games\/?$/],
 ['games_create',/^POST \/api\/v1\/games\/?$/],
 ['invitation_preview',/^POST \/api\/v1\/invitations\/preview\/?$/i],
 ['invitation_redeem',/^POST \/api\/v1\/invitations\/redeem\/?$/],
 ['game_snapshot',/^GET \/api\/v1\/games\/[a-f0-9-]{36}\/?$/i],
 ['game_events',/^GET \/api\/v1\/games\/[a-f0-9-]{36}\/events\/?$/i],
 ['game_move',/^POST \/api\/v1\/games\/[a-f0-9-]{36}\/moves\/?$/i],
 ['game_clock',/^POST \/api\/v1\/games\/[a-f0-9-]{36}\/clock\/press\/?$/i],
 ['game_resign',/^POST \/api\/v1\/games\/[a-f0-9-]{36}\/resign\/?$/i],
 ['ai_move',/^POST \/api\/v1\/ai\/move\/?$/]
];
const statuses=['2xx','3xx','4xx','5xx','other','aborted'] as const;
type Status=typeof statuses[number];
type Series={requests:Record<Status,number>;buckets:number[];count:number;sum:number};
function series():Series{
 return {requests:{'2xx':0,'3xx':0,'4xx':0,'5xx':0,other:0,aborted:0},buckets:bounds.map(()=>0),count:0,sum:0};
}

@Injectable()
export class Metrics implements OnModuleDestroy{
 private game?:GameTimings;
 private server:Server|null=null;
 private scrapeServer:Server|null=null;
 private readonly delay=monitorEventLoopDelay({resolution:20});
 private readonly data=new Map([...routes.map(([name])=>name),'other'].map(name=>[name,series()]));
 private inflight=0;
 private rejected=0;
 constructor(private readonly db:Database,private readonly events:GameEvents,private readonly friends:Friends){}

 // The exporter is off by default. It has a separate, loopback-only
 // socket; it is never registered on the Nest API or the public gateway.
 async start(){
  const raw=process.env.ARENA_METRICS_PORT;
  if(raw===undefined){
   if(process.env.ARENA_MONITORING_TOKEN_FILE!==undefined)throw Error('Enable local metrics before monitoring transport');
   return;
  }
  const port=Number(raw);
  if(!/^\d+$/.test(raw)||!Number.isInteger(port)||port<0||port>65535||(port!==0&&port<1024))throw Error('Invalid ARENA_METRICS_PORT');
  if(this.server)throw Error('Metrics already started');
  const server=createServer({headersTimeout:2000,requestTimeout:3000,keepAliveTimeout:1000,maxHeaderSize:4096},(req,res)=>{
   res.setHeader('Cache-Control','no-store');
   res.setHeader('X-Content-Type-Options','nosniff');
   res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
   res.setHeader('Connection','close');
   // Exact loopback Host and no browser requests; no CORS or forwarded
   // headers. The local operator must not expose this port through a proxy.
   if(req.headers.host!=='127.0.0.1:'+this.port||req.headers.origin||req.headers['sec-fetch-site']){
    res.writeHead(403,{'Content-Type':'text/plain'}).end('Forbidden\n');return;
   }
   // A separate private scrape preserves the original exporter's 64 KB budget.
   if(this.game&&req.method==='GET'&&req.url==='/metrics/game'){
    try{
     const text=this.game.snapshot();
     res.writeHead(200,{'Content-Type':'text/plain; version=0.0.4; charset=utf-8'}).end(text);
    }catch{res.writeHead(503).end();}
    return;
   }
   if(req.method!=='GET'||req.url!=='/metrics'){
    res.writeHead(404,{'Content-Type':'text/plain'}).end('Not found\n');return;
   }
   res.writeHead(200,{'Content-Type':'text/plain; version=0.0.4; charset=utf-8'}).end(this.snapshot());
  });
  server.maxConnections=8;
  server.setTimeout(3000,socket=>socket.destroy());
  server.on('clientError',(_error,socket)=>socket.destroy());
  this.server=server;
  try{
   await new Promise<void>((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve();});
   });
   server.on('error',()=>console.error('Private metrics listener error'));
   this.delay.enable();
   if(process.env.ARENA_GAME_TIMINGS==='1')this.game=enableTimings(this.db);
  }catch(error){this.server=null;throw error;}
  this.scrapeServer=await startMetricsScrape(()=>this.snapshot());
 }
 get port(){return (this.server?.address() as AddressInfo|null)?.port??null;}

 observe(req:Request,res:Response){
  if(!this.server)return;
  const route=routes.find(([,pattern])=>pattern.test(req.method+' '+req.path))?.[0]??'other';
  if(route==='game_move')this.game?.admission(req);
  const values=this.data.get(route)!;
  const start=performance.now();
  this.inflight++;
  let recorded=false;
  const done=(aborted:boolean)=>{
   if(recorded)return;recorded=true;this.inflight--;
   const group=Math.floor(res.statusCode/100)+'xx';
   const status:Status=aborted?'aborted':group==='2xx'||group==='3xx'||group==='4xx'||group==='5xx'?group:'other';
   values.requests[status]++;
   // A long-lived SSE connection lifetime is not an HTTP latency sample.
   // Rejected stream handshakes are counted in response totals instead.
   if(!aborted&&route!=='game_events'){
    const seconds=(performance.now()-start)/1000;
    values.count++;values.sum+=seconds;
    for(let i=0;i<bounds.length;i++)if(seconds<=bounds[i])values.buckets[i]++;
   }
  };
  res.once('finish',()=>done(false));
  res.once('close',()=>done(!res.writableFinished));
 }
 rejectAdmission(){if(this.server)this.rejected++;}

 private snapshot(){
  const lines:string[]=[];
  const metric=(name:string,help:string,type:'counter'|'gauge'|'histogram')=>{
   lines.push('# HELP '+name+' '+help,'# TYPE '+name+' '+type);
  };
  const scalar=(name:string,help:string,type:'counter'|'gauge',value:number)=>{
   metric(name,help,type);lines.push(name+' '+(Number.isFinite(value)?value:0));
  };
  metric('arena_http_requests_total','Completed or aborted HTTP requests by fixed route and status class.','counter');
  for(const [route,values] of this.data)for(const status of statuses)lines.push('arena_http_requests_total{route="'+route+'",status="'+status+'"} '+values.requests[status]);
  metric('arena_http_request_duration_seconds','Completed non-stream HTTP response duration.','histogram');
  for(const [route,values] of this.data){
   if(route==='game_events')continue;
   for(let i=0;i<bounds.length;i++)lines.push('arena_http_request_duration_seconds_bucket{route="'+route+'",le="'+bounds[i]+'"} '+values.buckets[i]);
   lines.push('arena_http_request_duration_seconds_bucket{route="'+route+'",le="+Inf"} '+values.count,
    'arena_http_request_duration_seconds_count{route="'+route+'"} '+values.count,
    'arena_http_request_duration_seconds_sum{route="'+route+'"} '+values.sum);
  }
  scalar('arena_http_inflight','Observed HTTP requests currently open, including SSE.','gauge',this.inflight);
  scalar('arena_http_admission_rejected_total','Requests rejected by the API inflight limit.','counter',this.rejected);
  scalar('arena_db_pool_connections','Ordinary PostgreSQL pool connections.','gauge',this.db.pool.totalCount);
  scalar('arena_db_pool_idle','Idle ordinary PostgreSQL pool connections.','gauge',this.db.pool.idleCount);
  scalar('arena_db_pool_waiting','Callers waiting for a PostgreSQL pool connection.','gauge',this.db.pool.waitingCount);
  const events=this.events.metrics;
  scalar('arena_sse_subscriptions','Pending and active game event subscriptions on this replica.','gauge',events.subscriptions);
  scalar('arena_sse_subscription_limit','Local game event subscription limit.','gauge',events.limit);
  scalar('arena_sse_listener_connected','Dedicated PostgreSQL LISTEN connection ready.','gauge',events.listenerConnected);
  scalar('arena_sse_notifications_total','Valid game version notifications received by this replica.','counter',events.notifications);
  scalar('arena_sse_changed_sent_total','Changed event frames accepted by the response writer.','counter',events.sent);
  scalar('arena_sse_listener_failures_total','Dedicated listener losses or failed setup attempts.','counter',events.failures);
    const queue=this.friends.metrics;
    scalar('arena_friend_jobs_delivered_total','Friend notification jobs delivered by this replica.','counter',queue.delivered);
    scalar('arena_friend_worker_failures_total','Failed friend notification worker drains on this replica.','counter',queue.failures);
    scalar('arena_friend_worker_last_success_timestamp_seconds','Last successful friend worker drain on this replica.','gauge',queue.lastSuccessAt);
  const mem=process.memoryUsage();
  scalar('arena_process_rss_bytes','Process resident memory.','gauge',mem.rss);
  scalar('arena_process_heap_used_bytes','V8 heap used.','gauge',mem.heapUsed);
  scalar('arena_process_uptime_seconds','Process uptime.','gauge',process.uptime());
  scalar('arena_event_loop_delay_p99_seconds','Process lifetime event-loop delay p99 since exporter start.','gauge',this.delay.count?this.delay.percentile(99)/1e9:0);
  return lines.join('\n')+'\n';
 }
 async onModuleDestroy(){
  if(this.game){disableTimings(this.db);this.game=undefined;}
  this.delay.disable();
  const servers=[this.server,this.scrapeServer];this.server=null;this.scrapeServer=null;
  await Promise.all(servers.map(server=>server?new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();}):Promise.resolve()));
 }
}
