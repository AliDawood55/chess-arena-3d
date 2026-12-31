import {gameTimings} from './game-timings.js';
import {BadRequestException,Controller,ForbiddenException,Get,HttpException,Injectable,NotFoundException,Param,Req,Res,ServiceUnavailableException,UnauthorizedException,type OnModuleDestroy} from '@nestjs/common';
import {createHash} from 'node:crypto';
import pg from 'pg';
import type {Client} from 'pg';
import type {Request,Response} from 'express';
import {config,nativeMonthlyEnabled} from './config.js';
import {Database} from './database.js';
import {consume} from './http.js';
import {webSessionCookie} from './web-session-guard.js';

const CHANNEL='arena_game_version_v1';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Subscription={gameId:string;userId:string;notify:(version:number)=>void;close:()=>void};

@Injectable()
export class GameEvents implements OnModuleDestroy {
 private readonly settings=config();
 // Streams count against the existing HTTP admission budget as well. Keep
 // most of that budget available for normal requests and mutations.
 private readonly limit=Math.min(16,Math.max(1,Math.floor(this.settings.maxInflight/4)));
 private readonly subscriptions=new Set<Subscription>();
 private listener:Client|null=null;
 private connecting:Promise<void>|null=null;
 private stopping=false;
 private notificationCount=0;
 private sentCount=0;
 private failureCount=0;
 get metrics(){return {subscriptions:this.subscriptions.size,limit:this.limit,listenerConnected:this.listener&&!this.connecting?1:0,notifications:this.notificationCount,sent:this.sentCount,failures:this.failureCount};}
 constructor(private readonly db:Database){}

 private async authorize(hash:string,id:string,native=false){
  // Same hashed, unexpired session contract as Accounts.me. A single read
  // also rechecks membership, without touching presence or game clocks.
  const {rows}=await this.db.pool.query<{user_id:string;version:number|null}>(`
    SELECT s.user_id, (
      SELECT g.version FROM games g WHERE g.id=$2 AND (g.white_id=s.user_id OR g.black_id=s.user_id) ${native&&!nativeMonthlyEnabled()?"AND g.competition<>'tournament'":''}
     ) AS version FROM ${native?'mobile_sessions':'sessions'} s WHERE ${native?'s.access_hash=$1 AND s.access_expires_at>clock_timestamp() AND s.idle_expires_at>clock_timestamp() AND s.absolute_expires_at>clock_timestamp()':'s.token_hash=$1 AND s.expires_at>now()'}
  `,[hash,id]);
  const row=rows[0];
  if(!row)throw new UnauthorizedException('Sign in first');
  if(row.version===null)throw new NotFoundException('Game not found');
  return {userId:row.user_id,version:row.version};
 }

 private lost(client:Client){
  if(this.listener!==client)return;
  this.listener=null;
  this.failureCount++;
  for(const sub of [...this.subscriptions])sub.close();
  // Never keep serving streams whose cross-replica listener disappeared.
  // Clients reconnect with backoff and keep using authenticated HTTP polling.
  void client.end().catch(()=>{});
 }

 private async listen(){
  if(this.stopping)throw new ServiceUnavailableException('Live updates unavailable');
  if(this.connecting)return this.connecting;
  if(this.listener)return;
  // One dedicated LISTEN connection per replica, never a pool lease per
  // browser. It performs no long-running transaction and holds no game lock.
  const client=new pg.Client({connectionString:this.settings.databaseUrl,connectionTimeoutMillis:3000,statement_timeout:3000,application_name:'arena_game_events'});
  this.listener=client;
  client.on('error',()=>this.lost(client));
  client.on('end',()=>this.lost(client));
  client.on('notification',notice=>{
   if(this.listener!==client||notice.channel!==CHANNEL)return;
   const match=/^([0-9a-f-]{36}):(\d{1,10})$/.exec(notice.payload||'');
   if(!match||!UUID.test(match[1]))return;
   const version=Number(match[2]);
   if(!Number.isSafeInteger(version)||version>2147483647)return;
   this.notificationCount++;
   for(const sub of this.subscriptions)if(sub.gameId===match[1])sub.notify(version);
  });
  const attempt=(async()=>{
   try{
    await client.connect();
    await client.query('LISTEN '+CHANNEL);
    if(this.stopping||this.listener!==client)throw Error('Listener closed');
   }catch{
    this.lost(client);
    throw new ServiceUnavailableException('Live updates unavailable');
   }
  })();
  this.connecting=attempt;
  try{await attempt;}finally{if(this.connecting===attempt)this.connecting=null;}
 }

 async open(req:Request,res:Response,id:string,native=false){
  id=id.toLowerCase();
  if(!UUID.test(id))throw new BadRequestException('Invalid identifier');
  const origin=req.headers.origin,site=req.get('Sec-Fetch-Site');
  if((origin&&origin!==this.settings.appOrigin)||(site&&site!=='same-origin'))throw new ForbiddenException('Origin not allowed');
  if(!req.get('Accept')?.split(',').some(value=>value.trim().split(';')[0]==='text/event-stream'))throw new BadRequestException('Event stream required');
  const proof=native?req.get('Authorization')?.match(/^Bearer (ma_[a-f0-9]{64})$/)?.[1]:webSessionCookie(req.headers.cookie,this.settings.cookieName);
  if(native?(req.headers.cookie!==undefined||req.headers.origin!==undefined||req.headers['sec-fetch-site']!==undefined||!proof):!proof||!/^[a-f0-9]{64}$/.test(proof))throw new UnauthorizedException('Sign in first');
  const hash=createHash('sha256').update(proof!).digest('hex');
  if(this.stopping||this.subscriptions.size>=this.limit)throw new ServiceUnavailableException('Live updates busy');
  const {userId}=await this.authorize(hash,id,native);
  if(this.settings.sharedLimits&&!await consume(this.db,'game-events:'+userId,24,60))throw new HttpException('Live updates rate limit',429);
  if(res.destroyed||res.writableEnded)return;
  // Check again after asynchronous authorization. Reservations include
  // streams waiting for LISTEN startup, so concurrent opens cannot overrun.
  if(this.stopping||this.subscriptions.size>=this.limit)throw new ServiceUnavailableException('Live updates busy');
  if([...this.subscriptions].filter(sub=>sub.userId===userId).length>=2)throw new HttpException('Too many live streams',429);

  const timing=gameTimings(this.db);
  let dequeued:(()=>void)|undefined,delivered:(()=>void)|undefined;
  let closed=false,started=false,checking=false,heartbeat=false,pendingVersion:number|null=null,lastSentVersion=-1;
  let timer:ReturnType<typeof setInterval>|undefined;
  const close=()=>{
   if(closed)return;closed=true;
   if(timer)clearInterval(timer);
   this.subscriptions.delete(sub);
   res.off('close',close);
   if(res.headersSent&&!res.destroyed&&!res.writableEnded)res.end();
  };
  const send=(frame:string)=>{
   if(closed||res.destroyed||res.writableEnded){close();return;}
   // Do not buffer unbounded events for a stalled or slow client.
   if(!res.write(frame)){res.destroy();close();return false;}
   return true;
  };
  const drain=async()=>{
   if(closed||!started||checking)return;
   checking=true;
   try{
    while(!closed&&(pendingVersion!==null||heartbeat)){
     // A pending batch starts with its first hint, even if later hints coalesce.
     dequeued?.();dequeued=undefined;
     const written=delivered;delivered=undefined;
     const wasHeartbeat=heartbeat;pendingVersion=null;heartbeat=false;
     // NOTIFY is an advisory wake-up, not an authoritative version.
     // The existing authorization query also reads the committed version.
     // Heartbeats therefore repair a missing hint without another query.
     const current=await this.authorize(hash,id,native);
     if(current.userId!==userId){close();return;}
     if(closed)return;
     if(current.version>lastSentVersion){
      if(send('event: changed\ndata: '+JSON.stringify({version:current.version})+'\n\n')){
       lastSentVersion=current.version;this.sentCount++;written?.();
      }
     }else if(current.version<lastSentVersion){
      // Database history must never regress within a subscription.
      close();return;
     }else if(wasHeartbeat)send(': heartbeat\n\n');
    }
   }catch{close();}
   finally{checking=false;}
  };
  const sub:Subscription={gameId:id,userId,notify:version=>{
   if(closed||version<=lastSentVersion)return;
   if(pendingVersion===null&&timing){
    dequeued=timing.start('queue');
    delivered=timing.start('delivery');
   }
   pendingVersion=Math.max(pendingVersion??-1,version);
   void drain();
  },close};
  this.subscriptions.add(sub);
  res.once('close',close);
  try{
   await this.listen();
   if(res.destroyed||res.writableEnded){close();return;}
   if(closed||this.stopping||!this.listener)throw new ServiceUnavailableException('Live updates unavailable');
   // Recheck authorization after possibly waiting for a shared listener.
   const baseline=await this.authorize(hash,id,native);
   if(baseline.userId!==userId)throw new UnauthorizedException('Sign in first');
   lastSentVersion=baseline.version;
   if(res.destroyed||res.writableEnded){close();return;}
   if(closed||this.stopping||!this.listener)throw new ServiceUnavailableException('Live updates unavailable');
   res.status(200).set({'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'});
   res.flushHeaders();
   started=true;
   // Always force a fresh snapshot after the listener is attached. This
   // closes the race between the client's previous GET and subscription.
   send('event: ready\ndata: {}\n\n');
   if(!closed){
    timer=setInterval(()=>{heartbeat=true;void drain();},8000);
    void drain();
   }
  }catch(error){
   close();
   if(!res.headersSent&&!res.destroyed&&!res.writableEnded)throw error;
  }
 }

 async onModuleDestroy(){
  this.stopping=true;
  for(const sub of [...this.subscriptions])sub.close();
  const client=this.listener;this.listener=null;
  if(client)await client.end().catch(()=>{});
  if(this.connecting)await this.connecting.catch(()=>{});
 }
}

@Controller('games')
export class GameEventsController{
 constructor(private readonly events:GameEvents){}
 @Get(':id/events') async stream(@Req() req:Request,@Res() res:Response,@Param('id') id:string){
  await this.events.open(req,res,id);
 }
}
