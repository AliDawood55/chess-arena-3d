import {BadRequestException,Controller,ForbiddenException,Get,HttpCode,HttpException,Injectable,NotFoundException,Post,Body,Req,Param,OnModuleInit,OnModuleDestroy} from '@nestjs/common';
import type {Request} from 'express';
import type {PoolClient} from 'pg';
import {Accounts} from './accounts.js';
import {Database} from './database.js';
import {config} from './config.js';
import {consume} from './http.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Facebook-derived relationships are shown only while both consents remain valid.
const facebook=`SELECT f.friend_id AS id FROM social_friends f
 JOIN social_identities a ON a.user_id=f.user_id AND a.provider='facebook'
 JOIN social_identities b ON b.user_id=f.friend_id AND b.provider='facebook'
 WHERE f.user_id=$1 AND f.expires_at>now() AND a.friends_enabled AND b.friends_enabled
 AND a.friends_expires_at>now() AND b.friends_expires_at>now()`;
const relations=`SELECT CASE WHEN low_id=$1 THEN high_id ELSE low_id END AS id,state,requester_id
 FROM arena_friendships WHERE low_id=$1 OR high_id=$1`;
type Card={id:string;name:string;avatar:string|null;facebook:boolean;relation:string};
@Injectable()
export class Friends implements OnModuleInit,OnModuleDestroy {
 private timer:ReturnType<typeof setInterval>|null=null;
 private draining:Promise<void>|null=null;
 private cleanupAt=0;
 private delivered=0;
 private failures=0;
 private lastSuccessAt=0;
 get metrics(){return {delivered:this.delivered,failures:this.failures,lastSuccessAt:this.lastSuccessAt/1000};}
 constructor(private readonly db:Database,private readonly accounts:Accounts){}
 onModuleInit(){this.timer=setInterval(()=>{if(!this.draining){this.draining=this.drain().catch(()=>{}).finally(()=>{this.draining=null;});}},2000);this.timer.unref();}
 async onModuleDestroy(){if(this.timer)clearInterval(this.timer);await this.draining;}
 // Claim and deliver atomically, with retry after rollback and safe multi-replica workers.
 async drain(){
  try{
  // Bounded catch-up: at most five batches per worker tick.
  for(let batch=0;batch<5;batch++){
   const result=await this.db.pool.query(`WITH claimed AS (SELECT id FROM friend_jobs ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED),
   moved AS (DELETE FROM friend_jobs j USING claimed c WHERE j.id=c.id RETURNING j.*)
   INSERT INTO friend_notifications(id,recipient_id,actor_id,kind,created_at)
   SELECT id,recipient_id,actor_id,kind,created_at FROM moved ON CONFLICT(id) DO NOTHING`);
   this.delivered+=result.rowCount??0;
   if((result.rowCount??0)<100)break;
  }
  if(Date.now()>=this.cleanupAt){
   await this.db.pool.query("DELETE FROM friend_notifications WHERE id IN (SELECT id FROM friend_notifications WHERE created_at<now()-interval '30 days' ORDER BY id LIMIT 1000 FOR UPDATE SKIP LOCKED)");this.cleanupAt=Date.now()+600000;
  }
  this.lastSuccessAt=Date.now();
  }catch(error){this.failures++;throw error;}
 }
 private async cards(client:PoolClient,id:string,target:string|null=null){
  return (await client.query<Card>(`WITH fb AS (${facebook}), rel AS (${relations}),
   candidates AS (SELECT id FROM fb UNION SELECT id FROM rel UNION SELECT $2::uuid WHERE $2::uuid IS NOT NULL)
   SELECT u.id,COALESCE(u.display_name,u.username) AS name,u.avatar_jpeg AS avatar,
    fb.id IS NOT NULL AS facebook,
    CASE WHEN rel.state='accepted' THEN 'friend' WHEN rel.state='pending' AND rel.requester_id=$1 THEN 'sent'
      WHEN rel.state='pending' THEN 'received' WHEN fb.id IS NOT NULL THEN 'facebook' ELSE 'none' END AS relation
   FROM candidates c JOIN users u ON u.id=c.id AND u.deleted_at IS NULL LEFT JOIN fb ON fb.id=c.id LEFT JOIN rel ON rel.id=c.id
   WHERE ($2::uuid IS NULL OR u.id=$2) ORDER BY CASE WHEN rel.state='pending' AND rel.requester_id<>$1 THEN 0 ELSE 1 END,lower(COALESCE(u.display_name,u.username)),u.id LIMIT 200`,[id,target])).rows;
 }
 private async allowed(client:PoolClient,id:string,target:string){
  const r=await client.query(`SELECT 1 FROM users u WHERE u.id=$2 AND u.deleted_at IS NULL AND
    (EXISTS(SELECT 1 FROM games WHERE state IN ('active','finished') AND ((white_id=$1 AND black_id=$2) OR (white_id=$2 AND black_id=$1)))
    OR EXISTS(SELECT 1 FROM arena_friendships WHERE low_id=least($1::uuid,$2::uuid) AND high_id=greatest($1::uuid,$2::uuid))
    OR EXISTS(SELECT 1 FROM (${facebook}) f WHERE f.id=$2))`,[id,target]);
  if(!r.rowCount)throw new NotFoundException('Player not found');
 }
 async list(token:string|null){return this.accounts.withShopAccount(token,async(client,id)=>{
  const players=await this.cards(client,id);
  const {rows}=await client.query<{id:string;kind:string;name:string}>(`SELECT n.id::text,n.kind,COALESCE(u.display_name,u.username) AS name
   FROM friend_notifications n JOIN users u ON u.id=n.actor_id AND u.deleted_at IS NULL WHERE n.recipient_id=$1 ORDER BY n.id DESC LIMIT 20`,[id]);
  return {players,notifications:rows};
 });}
 async player(token:string|null,target:string){
  if(!uuid.test(target))throw new BadRequestException('Invalid player');
  target=target.toLowerCase();
  return this.accounts.withShopAccount(token,async(client,id)=>{
   if(id===target)throw new BadRequestException('Choose another player');
   await this.allowed(client,id,target);
   const card=(await this.cards(client,id,target))[0];if(!card)throw new NotFoundException('Player not found');
   return card;
  });
 }
 async mutate(token:string|null,input:unknown){
  const data=input as {playerId?:unknown;action?:unknown};
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==2||typeof data.playerId!=='string'||!uuid.test(data.playerId)||typeof data.action!=='string'||!['request','accept','decline','remove'].includes(data.action))throw new BadRequestException('Invalid friend request');
  const target=data.playerId.toLowerCase(),action=data.action;
  const user=await this.accounts.me(token);
  if(target===user.id)throw new BadRequestException('Choose another player');
  if(!await consume(this.db,'friend:'+user.id,30,60))throw new HttpException('Try again later',429);
  return this.accounts.withFriendAccount(token,target,async(client,id)=>{
   // Sorted user locks serialize pair changes, including account erasure.
   await this.allowed(client,id,target);
   const current=(await client.query<{state:string;requester_id:string}>('SELECT state,requester_id FROM arena_friendships WHERE low_id=least($1::uuid,$2::uuid) AND high_id=greatest($1::uuid,$2::uuid) FOR UPDATE',[id,target])).rows[0];
   let event:string|null=null;
   if(action==='request'&&!current){
    const count=(await client.query<{n:number}>("SELECT count(*)::int AS n FROM arena_friendships WHERE requester_id=$1 AND state='pending'",[id])).rows[0].n;
    if(count>=100)throw new ForbiddenException('Too many pending requests');
    await client.query("INSERT INTO arena_friendships(low_id,high_id,requester_id,state) VALUES(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),$1,'pending')",[id,target]);event='requested';
   }else if(action==='accept'){
    if(current?.state==='accepted')return (await this.cards(client,id,target))[0];
    if(current?.state!=='pending'||current.requester_id!==target)throw new ForbiddenException('No incoming request');
    await client.query("UPDATE arena_friendships SET state='accepted',updated_at=now() WHERE low_id=least($1::uuid,$2::uuid) AND high_id=greatest($1::uuid,$2::uuid)",[id,target]);event='accepted';
   }else if(action==='decline'||action==='remove'){
    if(current&&(action==='remove'||current.state==='pending'&&current.requester_id===target)){
     await client.query('DELETE FROM arena_friendships WHERE low_id=least($1::uuid,$2::uuid) AND high_id=greatest($1::uuid,$2::uuid)',[id,target]);
    }
   }
   if(event)await client.query('INSERT INTO friend_jobs(recipient_id,actor_id,kind) VALUES($1,$2,$3)',[target,id,event]);
   return (await this.cards(client,id,target))[0];
  });
 }
}
@Controller()
export class FriendsController {
 private readonly settings=config();
 constructor(private readonly friends:Friends){}
 private token(req:Request){const prefix=this.settings.cookieName+'=';const found=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(prefix));return found.length===1?found[0].slice(prefix.length):null;}
 @Get('me/friends') list(@Req() req:Request){return this.friends.list(this.token(req));}
 @Get('players/:id/profile') player(@Req() req:Request,@Param('id') id:string){return this.friends.player(this.token(req),id);}
 @Post('me/friends') @HttpCode(200) mutate(@Req() req:Request,@Body() data:unknown){
  if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');
  return this.friends.mutate(this.token(req),data);
 }
}
