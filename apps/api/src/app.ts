import 'reflect-metadata';
import { Body, Controller, ForbiddenException, Get, HttpCode, Module, Post, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Request, Response, NextFunction, CookieOptions } from 'express';
import { Accounts } from './accounts.js';
import { config, SESSION_MS } from './config.js';
import { Database } from './database.js';
import { Games, GamesController } from './games.js';
import { Progression, ProgressionController } from './progression.js';
import { StockfishEngine, AiController } from './ai.js';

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
  @Get('me') me(@Req() req:Request){return this.accounts.me(this.token(req));}
  @Post('auth/logout') @HttpCode(204)
  async logout(@Req() req:Request,@Res({passthrough:true}) res:Response) {
    this.origin(req);await this.accounts.logout(this.token(req));res.clearCookie(this.settings.cookieName,this.cookie());
  }
}
@Module({controllers:[AccountController,GamesController,ProgressionController,AiController],providers:[Database,Accounts,Games,Progression,StockfishEngine]})
class AppModule {}

export async function startApp(port=3000,host='127.0.0.1'){
  config();
  const app=await NestFactory.create(AppModule,{logger:['error','warn']});
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  app.setGlobalPrefix('api/v1');
  app.use((_req:Request,res:Response,next:NextFunction)=>{res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');next();});
  await app.listen(port,host);
  return app;
}
