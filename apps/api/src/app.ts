import {boundary} from './http.js';
import 'reflect-metadata';
import { Body, Controller, ForbiddenException, Get, HttpCode, Module, Post, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Request, Response, CookieOptions } from 'express';
import { Accounts } from './accounts.js';
import { config, SESSION_MS } from './config.js';
import { Database } from './database.js';
import { Games, GamesController } from './games.js';
import { Progression, ProgressionController } from './progression.js';
import { StockfishEngine, AiController } from './ai.js';
import { GameEvents, GameEventsController } from './game-events.js';
import { Metrics } from './metrics.js';
import { Matchmaking, MatchmakingController } from './matchmaking.js';
import { FairPlay, FairPlayController } from './fair-play.js';
import {MobileController} from './mobile-controller.js';
import {MobileSessions} from './mobile-sessions.js';

@Controller()
class AccountController {
  private readonly settings=config();
  constructor(private readonly accounts:Accounts) {}
  private token(req:Request) {
    const prefix=this.settings.cookieName+'=';
    return req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(prefix))?.slice(prefix.length)||null;
  }
  private origin(req:Request){
    if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');
  }
  private cookie():CookieOptions {return {httpOnly:true,secure:this.settings.production,sameSite:'lax',path:'/'};}
  @Get('health') health(){return {ok:true};}
  @Get('ready') async ready(){await this.accounts.ready();return {ok:true};}
  @Post('auth/register')
  async register(@Body() body:unknown,@Req() req:Request,@Res({passthrough:true}) res:Response) {
    this.origin(req);this.accounts.limit(req.ip||req.socket.remoteAddress||'unknown');
    const result=await this.accounts.register(body,this.token(req));
    res.cookie(this.settings.cookieName,result.token,{...this.cookie(),maxAge:SESSION_MS});return result.user;
  }
  @Post('auth/login') @HttpCode(200)
  async login(@Body() body:unknown,@Req() req:Request,@Res({passthrough:true}) res:Response) {
    this.origin(req);this.accounts.limit(req.ip||req.socket.remoteAddress||'unknown');
    const result=await this.accounts.login(body,this.token(req));
    res.cookie(this.settings.cookieName,result.token,{...this.cookie(),maxAge:SESSION_MS});return result.user;
  }
  @Post('auth/password/change') @HttpCode(200)
  async changePassword(@Body() body:unknown,@Req() req:Request,@Res({passthrough:true}) res:Response) {
    this.origin(req);this.accounts.limit(req.ip||req.socket.remoteAddress||'unknown');
    const result=await this.accounts.changePassword(body,this.token(req));
    res.cookie(this.settings.cookieName,result.token,{...this.cookie(),maxAge:SESSION_MS});return result.user;
  }
  private clientIp(req:Request){return req.ip||req.socket.remoteAddress||'unknown';}
  @Post('auth/email/request') @HttpCode(202)
  async requestEmail(@Body() body:unknown,@Req() req:Request){
    this.origin(req);await this.accounts.requestEmailVerification(body??{},this.token(req),this.clientIp(req));
    return {accepted:true};
  }
  @Post('auth/email/confirm') @HttpCode(200)
  async confirmEmail(@Body() body:unknown,@Req() req:Request){
    this.origin(req);return this.accounts.confirmEmailVerification(body,this.token(req),this.clientIp(req));
  }
  @Post('auth/password/reset/request') @HttpCode(202)
  async requestReset(@Body() body:unknown,@Req() req:Request){
    this.origin(req);await this.accounts.requestPasswordReset(body,this.clientIp(req));
    return {accepted:true};
  }
  @Post('auth/password/reset/confirm') @HttpCode(204)
  async confirmReset(@Body() body:unknown,@Req() req:Request){
    this.origin(req);await this.accounts.confirmPasswordReset(body,this.clientIp(req));
  }
  @Get('me') me(@Req() req:Request){return this.accounts.me(this.token(req));}
  @Post('me/avatar') @HttpCode(200)
  async changeAvatar(@Body() body:unknown,@Req() req:Request){this.origin(req);return this.accounts.changeAvatar(body,this.token(req));}
  @Post('auth/logout-all') @HttpCode(204)
  async logoutAll(@Req() req:Request,@Res({passthrough:true}) res:Response) {
    this.origin(req);
    await this.accounts.logoutAll(this.token(req));
    res.clearCookie(this.settings.cookieName,this.cookie());
  }
  @Post('auth/logout') @HttpCode(204)
  async logout(@Req() req:Request,@Res({passthrough:true}) res:Response) {
    this.origin(req);await this.accounts.logout(this.token(req));res.clearCookie(this.settings.cookieName,this.cookie());
  }
}
@Module({controllers:[AccountController,GamesController,ProgressionController,AiController,GameEventsController,MatchmakingController,FairPlayController,MobileController],providers:[Database,Accounts,Games,Progression,StockfishEngine,GameEvents,Metrics,Matchmaking,FairPlay,{provide:MobileSessions,useFactory:(db:Database,accounts:Accounts)=>new MobileSessions(db,accounts),inject:[Database,Accounts]}]})
class AppModule {}

export async function startApp(port=3000,host='127.0.0.1'){
  const settings=config();
  const app=await NestFactory.create(AppModule,{bodyParser:false,logger:settings.production?false:['error','warn']});
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  if(settings.proxyIp)app.getHttpAdapter().getInstance().set('trust proxy',settings.proxyIp);
  else if(process.env.TRUST_LOOPBACK_PROXY==='1')app.getHttpAdapter().getInstance().set('trust proxy','loopback');
  app.setGlobalPrefix('api/v1');
  const metrics=app.get(Metrics);
  app.use(boundary(app.get(Database),metrics));
  const server=app.getHttpServer();
  server.headersTimeout=10000;server.requestTimeout=20000;server.keepAliveTimeout=5000;
  await app.listen(port,host);
  try{await metrics.start();}catch(error){await app.close();throw error;}
  return app;
}
