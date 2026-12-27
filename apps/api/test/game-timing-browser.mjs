// Opt-in, local-only. Run in a separate process against a disposable test DB.
import {chromium} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer,request} from 'node:http';
import {fileURLToPath} from 'node:url';
import express from 'express';
import {startApp} from '../dist/app.js';
import {Metrics} from '../dist/metrics.js';
import {isolatedNativeSchema} from './isolated-native-schema.mjs';

const host='127.0.0.1';
const sequence=['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6'];
const cell=square=>'#flat-grid [data-square="'+square+'"]';
const report={attempted:0,accepted:0,rejected:0,unacknowledged:0,missingUpdates:0,samples:[],stages:{}};
let step='setup';

async function post(context,origin,path,data){
 const r=await context.request.post(origin+'/api/v1/'+path,{headers:{Origin:origin},data,maxRedirects:0,timeout:10000});
 if(!r.ok())throw Error();
 return r.json();
}

// Bound clock offset by bracketing each sample with the same monotonic Node clock.
async function calibrate(page){
 let best;
 for(let i=0;i<5;i++){
  const a=performance.now();
  const local=await page.evaluate(()=>performance.now());
  const b=performance.now();
  if(!best||b-a<best.width)best={width:b-a,offset:(a+b)/2-local};
 }
 return best;
}

async function play(pages,move){
 const [from,to]=[move.slice(0,2),move.slice(2)];
 const [sender,receiver]=pages;
 step='select';
 await sender.locator(cell(from)).click();
 await sender.locator(cell(from)+'.flat-selected').waitFor();
 const [source,target]=await Promise.all(pages.map(calibrate));
 await receiver.evaluate(selector=>{
  window.arenaSeen=null;
  const update=()=>{
   const el=document.querySelector(selector);
   if(el?.checkVisibility()&&el.textContent){
    window.arenaSeen=performance.now();
   }else requestAnimationFrame(update);
  };
  requestAnimationFrame(update);
 },cell(to)+'.flat-last .flat-glyph');
 await sender.evaluate(selector=>{
  window.arenaInput=null;
  document.querySelector(selector).addEventListener('pointerdown',e=>{window.arenaInput=e.timeStamp;},{once:true});
 },cell(to));
 step='move';
 report.attempted++;
 const receipt=sender.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/moves'),{timeout:8000})
  .then(r=>r.ok(),()=>null);
 try{
  await sender.locator(cell(to)).click();
 }finally{
  const ok=await receipt;
  if(ok===null)report.unacknowledged++;
  else if(!ok)report.rejected++;
  else report.accepted++;
 }
 step='opponent';
 const seen=await receiver.waitForFunction(()=>window.arenaSeen!==null,undefined,{timeout:8000})
  .then(()=>receiver.evaluate(()=>window.arenaSeen),()=>null);
 if(seen===null){report.missingUpdates++;throw Error();}
 const input=await sender.evaluate(()=>window.arenaInput);
 if(!Number.isFinite(input)||!Number.isFinite(seen))throw Error();
 report.samples.push({inputToReadyFrameMs:+(seen+target.offset-input-source.offset).toFixed(2),
  calibrationHalfWidthMs:+((source.width+target.width)/2).toFixed(2)});
 if(report.accepted!==report.attempted)throw Error();
}

async function run(){
 const db=new URL(process.env.DATABASE_URL);
 if(process.env.NODE_ENV!=='test'||process.env.ARENA_LOCAL_PAIR!=='1'||db.hostname!==host||db.search||
    process.env.ARENA_MONITORING_TOKEN_FILE!==undefined)throw Error();
 const schema=await isolatedNativeSchema();
 let app,browser;
 const site=express();
 const server=createServer(site);
 try{
  server.listen(0,host);await once(server,'listening');
  const origin='http://'+host+':'+server.address().port;
  process.env.APP_ORIGIN=origin;
  process.env.ARENA_METRICS_PORT='0';
  report.timing=process.env.ARENA_GAME_TIMINGS==='1';
  app=await startApp(0,host);
  const port=app.getHttpServer().address().port;
  site.use((req,res,next)=>{
   if(req.headers.host!==new URL(origin).host)return res.sendStatus(403);
   if(!req.path.startsWith('/api/'))return next();
   const upstream=request({host,port,path:req.url,method:req.method,headers:req.headers},response=>{
    res.writeHead(response.statusCode,response.headers);
    response.pipe(res);
   });
   upstream.on('error',()=>res.destroy());
   res.on('close',()=>upstream.destroy());
   req.pipe(upstream);
  });
  site.use(express.static(fileURLToPath(new URL('../../web/dist/',import.meta.url))));
  step='browser';
  browser=await chromium.launch({executablePath:process.env.ARENA_MEASURE_CHROMIUM||undefined,
   args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server']});
  report.browser=browser.version();
  const contexts=[];
  for(let i=0;i<2;i++){
   const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:900}});
   await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   const username='Pair_'+randomUUID().slice(0,8);
   step='synthetic registration';
   await post(ctx,origin,'auth/register',{username,email:username+'@example.test',password:randomUUID()});
   contexts.push(ctx);
  }
  step='private match';
  const created=await post(contexts[0],origin,'games',{timeControl:'untimed'});
  await post(contexts[1],origin,'invitations/redeem',{token:created.invitation.token});
  const pages=[];
  for(const ctx of contexts){
   const page=await ctx.newPage();
   page.setDefaultTimeout(10000);
   await page.addInitScript(()=>localStorage.setItem('arena.preferences.v1',JSON.stringify({language:'en',view:'2d',mute:true})));
   step='lobby';
   await page.goto(origin);
   step='resume';
   await page.locator('[data-recovery-action="resume"]').click();
   await page.locator(cell('e2')+' .flat-glyph[data-color="w"]').waitFor();
   pages.push(page);
  }
  const cpu=process.cpuUsage(),started=performance.now();
  for(const move of sequence){
   await play(pages,move);
   pages.reverse();
  }
  const used=process.cpuUsage(cpu);
  report.durationMs=+(performance.now()-started).toFixed(2);
  report.nodeCpuMs=(used.user+used.system)/1000;
  step='private scrape';
  const endpoint='http://'+host+':'+app.get(Metrics).port+'/metrics';
  const scrape=async path=>fetch(endpoint+path,{signal:AbortSignal.timeout(4000)});
  const detail=await scrape('/game');
  if(detail.status!==(report.timing?200:404))throw Error();
  if(report.timing){
   const text=await detail.text();
   for(const [,key,n] of text.matchAll(/^arena_game_stage_seconds_count\{stage="([a-z_]+)"\} (\d+)$/gm)){
    const sum=text.split('\n').find(l=>l.startsWith('arena_game_stage_seconds_sum{stage="'+key+'"} '));
    report.stages[key]={count:+n,meanMs:+n?+(1000*Number(sum.split(' ')[1])/Number(n)).toFixed(3):null};
   }
   for(const field of ['history_rows','history_json_bytes','replay_hits','replay_misses','measurement_errors']){
    const value=text.split('\n').find(l=>l.startsWith('arena_game_'+field+'_total '));
    report[field]=value?Number(value.split(' ')[1]):null;
   }
   if(report.measurement_errors!==0||report.history_rows!==sequence.length*(sequence.length-1)/2)throw Error();
   if(report.stages.commit?.count!==sequence.length||!report.stages.delivery?.count)throw Error();
  }
  const common=await (await scrape('')).text();
  for(const name of ['arena_process_rss_bytes','arena_event_loop_delay_p99_seconds','arena_sse_changed_sent_total']){
   const line=common.split('\n').find(l=>l.startsWith(name+' '));
   report[name]=line?Number(line.split(' ')[1]):null;
  }
 }finally{
  await browser?.close().catch(()=>{});
  server.close();server.closeAllConnections();
  try{await app?.close();}finally{await schema.close();}
 }
}
try{await run();}
catch{report.failure=step;process.exitCode=1;}
finally{console.log(JSON.stringify(report));}
