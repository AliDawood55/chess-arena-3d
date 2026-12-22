import {BadRequestException,Body,Controller,Get,HttpCode,Param,Post,Query,Req,Res} from '@nestjs/common';
import type {Request,Response} from 'express';
import {Accounts} from './accounts.js';
import {MobileSessions} from './mobile-sessions.js';
import {mobileBearer,requireMobile,requireNoAuthorization} from './mobile-boundary.js';
import {mobileGuard} from './mobile-proof.js';
import {Games} from './games.js';
import {Matchmaking} from './matchmaking.js';
import {Progression,pageValue} from './progression.js';
import {FairPlay} from './fair-play.js';
import {StockfishEngine} from './ai.js';
import {GameEvents} from './game-events.js';

function refreshProof(body:unknown){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!Object.hasOwn(body,'refreshToken'))throw new BadRequestException('Provide refreshToken');
 return (body as {refreshToken:unknown}).refreshToken;
}
@Controller('mobile')
export class MobileController{
 constructor(private readonly accounts:Accounts,private readonly sessions:MobileSessions,private readonly games:Games,private readonly queue:Matchmaking,private readonly progression:Progression,private readonly fair:FairPlay,private readonly engine:StockfishEngine,private readonly events:GameEvents){}
 private ip(req:Request){return req.ip||req.socket.remoteAddress||'unknown';}
 private async actor(req:Request){
  const token=mobileBearer(req),identity=await this.sessions.authenticate(token);
  return {user:identity.userId,token,guard:mobileGuard(identity.userId,token)};
 }
 @Post('auth/register') async register(@Req() req:Request,@Body() body:unknown){requireNoAuthorization(req);this.accounts.limit(this.ip(req));return this.sessions.register(body);}
 @Post('auth/login') @HttpCode(200) async login(@Req() req:Request,@Body() body:unknown){requireNoAuthorization(req);this.accounts.limit(this.ip(req));return this.sessions.login(body);}
 @Post('auth/refresh') @HttpCode(200) async refresh(@Req() req:Request,@Body() body:unknown){requireNoAuthorization(req);return this.sessions.rotate(refreshProof(body));}
 @Post('auth/logout') @HttpCode(204) async logout(@Req() req:Request,@Body() body:unknown){requireNoAuthorization(req);await this.sessions.revoke(refreshProof(body));}
 @Post('auth/logout-all') @HttpCode(204) async logoutAll(@Req() req:Request){await this.accounts.logoutAll(mobileBearer(req),'mobile');}
 @Post('auth/password/change') @HttpCode(200) async password(@Req() req:Request,@Body() body:unknown){return this.sessions.changePassword(body,mobileBearer(req));}
 @Post('auth/email/request') @HttpCode(202) async requestEmail(@Req() req:Request,@Body() body:unknown){await this.accounts.requestEmailVerification(body??{},mobileBearer(req),this.ip(req),'mobile');return {accepted:true};}
 @Post('auth/email/confirm') @HttpCode(200) async confirmEmail(@Req() req:Request,@Body() body:unknown){return this.accounts.confirmEmailVerification(body,mobileBearer(req),this.ip(req),'mobile');}
 @Post('auth/password/reset/request') @HttpCode(202) async requestReset(@Req() req:Request,@Body() body:unknown){requireNoAuthorization(req);await this.accounts.requestPasswordReset(body,this.ip(req));return {accepted:true};}
 @Post('auth/password/reset/confirm') @HttpCode(204) async confirmReset(@Req() req:Request,@Body() body:unknown){requireNoAuthorization(req);await this.accounts.confirmPasswordReset(body,this.ip(req));}
 @Get('me') me(@Req() req:Request){return this.accounts.me(mobileBearer(req),'mobile');}
 @Post('me/avatar') @HttpCode(200) avatar(@Req() req:Request,@Body() body:unknown){return this.accounts.changeAvatar(body,mobileBearer(req),'mobile');}
 @Get('games') async list(@Req() req:Request){return this.games.list((await this.actor(req)).user);}
 @Get('games/open') async listOpen(@Req() req:Request){const a=await this.actor(req);return this.games.listOpen(a.user,a.guard);}
 @Post('games') async create(@Req() req:Request,@Body() body:unknown){const a=await this.actor(req);return this.games.create(a.user,body??{},a.guard);}
 @Post('invitations/preview') @HttpCode(200) async preview(@Req() req:Request,@Body() body:unknown){return this.games.previewInvite((await this.actor(req)).user,body);}
 @Post('invitations/redeem') @HttpCode(200) async redeem(@Req() req:Request,@Body() body:unknown){const a=await this.actor(req);return this.games.redeem(a.user,body,a.guard);}
 @Get('games/:id/players') async players(@Req() req:Request,@Param('id') id:string){return this.games.players((await this.actor(req)).user,id);}
 @Get('games/:id/events') async stream(@Req() req:Request,@Res() res:Response,@Param('id') id:string){await this.events.openNative(req,res,id);}
 @Get('games/:id') async game(@Req() req:Request,@Param('id') id:string){const a=await this.actor(req);return this.games.get(a.user,id,req.get('X-Game-Version'),a.guard);}
 @Post('games/:id/moves') @HttpCode(200) async move(@Req() req:Request,@Param('id') id:string,@Body() body:unknown){const a=await this.actor(req);return this.games.move(a.user,id,body,a.guard);}
 @Post('games/:id/clock/press') @HttpCode(200) async press(@Req() req:Request,@Param('id') id:string,@Body() body:unknown){const a=await this.actor(req);return this.games.pressClock(a.user,id,body,a.guard);}
 @Post('games/:id/resign') @HttpCode(200) async resign(@Req() req:Request,@Param('id') id:string,@Body() body:unknown){const a=await this.actor(req);return this.games.resign(a.user,id,body,a.guard);}
 @Post('games/:id/report') @HttpCode(202) async report(@Req() req:Request,@Param('id') id:string,@Body() body:unknown){const a=await this.actor(req);return this.fair.report(a.user,id,body,a.guard);}
 @Post('matchmaking/join') @HttpCode(200) async join(@Req() req:Request,@Body() body:unknown){const a=await this.actor(req);return this.queue.join(a.user,a.token,body,'mobile');}
 @Post('matchmaking/cancel') @HttpCode(200) async cancel(@Req() req:Request,@Body() body:unknown){const a=await this.actor(req);return this.queue.cancel(a.user,a.token,body,'mobile');}
 @Get('matchmaking/:id') async status(@Req() req:Request,@Param('id') id:string){return this.queue.status((await this.actor(req)).user,id);}
 @Get('me/progression') async progress(@Req() req:Request){return this.progression.profile((await this.actor(req)).user);}
 @Get('me/boards') async boards(@Req() req:Request){return this.progression.boards((await this.actor(req)).user);}
 @Post('me/boards') @HttpCode(200) async selectBoard(@Req() req:Request,@Body() body:unknown){const a=await this.actor(req);return this.progression.selectBoard(a.user,body,a.guard);}
 @Get('leaderboard') leaderboard(@Req() req:Request,@Query('limit') limit:unknown,@Query('offset') offset:unknown){requireNoAuthorization(req);return this.progression.leaderboard(pageValue(limit,20,1,50),pageValue(offset,0,0,10000));}
 @Get('ai/status') aiStatus(@Req() req:Request){requireNoAuthorization(req);return {stockfishConfigured:this.engine.configured(),localBot:true};}
 @Post('ai/move') @HttpCode(200) async ai(@Req() req:Request,@Body() body:unknown){const a=await this.actor(req);const move=await this.engine.choose(a.user,body);await this.sessions.authenticate(a.token);return move;}
}
