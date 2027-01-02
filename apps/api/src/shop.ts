import {BadRequestException,Body,Controller,ForbiddenException,Get,HttpCode,HttpException,Injectable,Post,Req} from '@nestjs/common';
import type {Request} from 'express';
import type {PoolClient} from 'pg';
import {Accounts} from './accounts.js';
import {Database} from './database.js';
import {config} from './config.js';
import {consume} from './http.js';
import {shopCatalog,SHOP_WELCOME_GEMS} from './shop-catalog.js';

type BalanceRow={earned:number;granted:number;spent:number;owned:string[];equipped:string|null};
@Injectable()
export class Shop {
 constructor(private readonly db:Database,private readonly accounts:Accounts){}
 catalog(){return {packs:shopCatalog,welcomeGems:SHOP_WELCOME_GEMS};}
 private async snapshot(client:PoolClient,user:string){
  const {rows}=await client.query<BalanceRow>(`
   SELECT COALESCE((SELECT sum(xp) FROM cosmetic_xp_events WHERE user_id=$1),0)::int AS earned,
   COALESCE((SELECT sum(amount) FROM shop_gem_grants WHERE user_id=$1),0)::int AS granted,
   COALESCE((SELECT sum(price) FROM shop_purchases WHERE user_id=$1),0)::int AS spent,
   ARRAY(SELECT pack_id FROM shop_purchases WHERE user_id=$1 ORDER BY pack_id) AS owned,
   (SELECT pack_id FROM shop_equipment WHERE user_id=$1) AS equipped`,[user]);
  const {earned,granted,spent,owned,equipped}=rows[0];
  return {...this.catalog(),earned,granted,spent,balance:Math.max(0,SHOP_WELCOME_GEMS+earned+granted-spent),owned,equipped};
 }
 async state(token:string|null){
  return this.accounts.withShopAccount(token,(client,id)=>this.snapshot(client,id));
 }
 async mutate(token:string|null,action:'buy'|'equip',input:unknown){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==1||!Object.hasOwn(input,'packId'))throw new BadRequestException('Select a shop pack.');
  const id=(input as {packId?:unknown}).packId,pack=shopCatalog.find(p=>p.id===id);
  if(!pack&&!(action==='equip'&&id===null))throw new BadRequestException('Unknown shop pack.');
  const user=await this.accounts.me(token);
  if(!await consume(this.db,'shop:'+user.id,60,60))throw new HttpException('Too many attempts. Try again later.',429);
  return this.accounts.withShopAccount(token,async(client,userId)=>{
   // User and session locks serialize purchases, equips, deletion and
   // existing cosmetic award writes. Client price/balance is never accepted.
   const state=await this.snapshot(client,userId);
   if(action==='buy'&&pack){
    if(state.owned.includes(pack.id))return state; // safe duplicate/retry
    if(state.balance<pack.price)throw new ForbiddenException('Not enough gems.');
    await client.query('INSERT INTO shop_purchases(user_id,pack_id,price) VALUES($1,$2,$3)',[userId,pack.id,pack.price]);
   }else if(action==='equip'){
    if(id===null)await client.query('DELETE FROM shop_equipment WHERE user_id=$1',[userId]);
    else if(pack){
     if(!state.owned.includes(pack.id))throw new ForbiddenException('Purchase this pack first.');
     await client.query('INSERT INTO shop_equipment(user_id,pack_id) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET pack_id=excluded.pack_id',[userId,pack.id]);
    }
   }
   return this.snapshot(client,userId);
  });
 }
}
@Controller()
export class ShopController {
 private readonly settings=config();
 constructor(private readonly shop:Shop){}
 private token(req:Request){
  const prefix=this.settings.cookieName+'=';
  const found=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(prefix));
  return found.length===1?found[0].slice(prefix.length):null;
 }
 private origin(req:Request){if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');}
 @Get('shop/catalog') catalog(){return this.shop.catalog();}
 @Get('me/shop') state(@Req() req:Request){return this.shop.state(this.token(req));}
 @Post('me/shop/buy') @HttpCode(200)
 buy(@Req() req:Request,@Body() input:unknown){this.origin(req);return this.shop.mutate(this.token(req),'buy',input);}
 @Post('me/shop/equip') @HttpCode(200)
 equip(@Req() req:Request,@Body() input:unknown){this.origin(req);return this.shop.mutate(this.token(req),'equip',input);}
}
