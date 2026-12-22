import {Body,Controller,Get,HttpCode,NotFoundException,Post,Req,UnauthorizedException} from '@nestjs/common';
import type {Request} from 'express';
import {Accounts} from './accounts.js';
import {Database} from './database.js';
import {MobileSessions} from './mobile-sessions.js';
import {nativeAuthEnabled,nativeOrigins} from './mobile-http-policy.js';
@Controller('mobile')
export class MobileAuthController{
 private readonly sessions:MobileSessions;
 constructor(db:Database,private readonly accounts:Accounts){this.sessions=new MobileSessions(db,accounts);}
 private guard(req:Request){
  if(!nativeAuthEnabled())throw new NotFoundException();
  if(!nativeOrigins.has(req.get('Origin')||'')||req.headers.cookie!==undefined)throw new UnauthorizedException();
 }
 private refresh(body:unknown){
  if(!body||typeof body!=='object'||Object.keys(body).length!==1||!Object.hasOwn(body,'refreshToken'))throw new UnauthorizedException();
  return (body as {refreshToken:unknown}).refreshToken;
 }
 @Post('auth/login') @HttpCode(200)
 login(@Req() req:Request,@Body() body:unknown){this.guard(req);this.accounts.limit(req.ip||'unknown');return this.sessions.login(body);}
 @Post('auth/refresh') @HttpCode(200)
 rotate(@Req() req:Request,@Body() body:unknown){this.guard(req);return this.sessions.rotate(this.refresh(body));}
 @Post('auth/logout') @HttpCode(204)
 async logout(@Req() req:Request,@Body() body:unknown){this.guard(req);await this.sessions.revoke(this.refresh(body));}
 @Get('me')
 me(@Req() req:Request){this.guard(req);const token=/^Bearer (ma_[a-f0-9]{64})$/.exec(req.get('Authorization')||'')?.[1];return this.sessions.authenticate(token);}
}
