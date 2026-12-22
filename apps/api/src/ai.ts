import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, Injectable, OnModuleDestroy, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { isAbsolute } from 'node:path';
import type { Request } from 'express';
import { Chess } from 'chess.js';
import { Accounts } from './accounts.js';
import { config } from './config.js';
import { Database } from './database.js';
import { consume } from './http.js';

const limits={easy:{skill:2,milliseconds:180},medium:{skill:8,milliseconds:400},hard:{skill:20,milliseconds:900}} as const;
type Difficulty=keyof typeof limits;
const uci=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
type BotMove={from:string;to:string;promotion?:string};
function parseMove(s:string):BotMove{
  if(!uci.test(s))throw new BadRequestException('Invalid move format');
  return {from:s.slice(0,2),to:s.slice(2,4),...(s.length===5?{promotion:s.slice(4)}:{})};
}
function readPosition(input:unknown){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new BadRequestException('Invalid request');
  const {moves,difficulty}=input as {moves?:unknown;difficulty?:unknown};
  if(!Array.isArray(moves)||moves.length>400||typeof difficulty!=='string'||!Object.hasOwn(limits,difficulty))throw new BadRequestException('Invalid difficulty or game history');
  const chess=new Chess();const canonical:string[]=[];
  try{
    for(const move of moves){
      if(typeof move!=='string'||chess.isGameOver())throw new Error('Invalid move');
      const played=chess.move(parseMove(move));
      const normalized=played.from+played.to+(played.promotion||'');
      if(move!==normalized)throw new Error('Invalid promotion');
      canonical.push(normalized);
    }
  }catch{throw new BadRequestException('Illegal game history');}
  if(chess.isGameOver())throw new BadRequestException('Game already ended');
  return {chess,moves:canonical,difficulty:difficulty as Difficulty};
}

@Injectable()
export class StockfishEngine implements OnModuleDestroy{
  constructor(private readonly db:Database){}
  private readonly settings=config();
  private readonly path=process.env.STOCKFISH_PATH?.trim()||'';
  private readonly children=new Set<ChildProcessWithoutNullStreams>();
  private readonly users=new Map<string,{count:number;until:number}>();
  private sweepAt=0;
  configured(){return !!this.path&&isAbsolute(this.path);}
  onModuleDestroy(){for(const child of this.children)child.kill('SIGKILL');}
  private limit(user:string){
    const now=Date.now();
    if(now>=this.sweepAt){for(const [key,v] of this.users)if(v.until<=now)this.users.delete(key);this.sweepAt=now+60000;}
    let entry=this.users.get(user);
    if(!entry||entry.until<=now){
      if(this.users.size>=5000&&!entry)throw new HttpException('AI temporarily busy',429);
      entry={count:0,until:now+60000};this.users.set(user,entry);
    }
    if(++entry.count>24)throw new HttpException('AI request limit reached',429);
  }
  private async checkFairPlay(user:string){
    const {rowCount}=await this.db.pool.query("SELECT 1 FROM games WHERE state='active' AND competition='ranked' AND (white_id=$1 OR black_id=$1) LIMIT 1",[user]);
    if(rowCount)throw new ForbiddenException('Engine assistance is unavailable during ranked play.');
  }
  async choose(user:string,input:unknown){
    await this.checkFairPlay(user);
    if(!this.configured())throw new ServiceUnavailableException('Stockfish is not configured; use the local bot.');
    const position=readPosition(input);
    if(this.settings.sharedLimits){
      let allowed:boolean;
      try{allowed=await consume(this.db,'ai-user:'+user,24,60);}catch{throw new ServiceUnavailableException('AI temporarily unavailable');}
      if(!allowed)throw new HttpException('AI request limit reached',429);
    }else this.limit(user);
    if(this.children.size>=2)throw new HttpException('AI temporarily busy',429);
    const options=limits[position.difficulty];
    const move=await this.run(position.moves,options.skill,options.milliseconds);
    const candidate=parseMove(move);
    let played;
    try{played=position.chess.move(candidate);}catch{throw new ServiceUnavailableException('Engine returned an illegal move');}
    if(played.from+played.to+(played.promotion||'')!==move)throw new ServiceUnavailableException('Engine returned an invalid move');
    await this.checkFairPlay(user); // A ranked match may have started while the engine ran.
    return {engine:'stockfish',move:candidate};
  }
  private run(moves:string[],skill:number,milliseconds:number):Promise<string>{
    return new Promise((resolve,reject)=>{
      let child:ChildProcessWithoutNullStreams;
      try{child=spawn(this.path,[],{shell:false,windowsHide:true,env:{SystemRoot:process.env.SystemRoot,LANG:'C'},stdio:['pipe','pipe','pipe']});}
      catch{reject(new ServiceUnavailableException('Could not start Stockfish'));return;}
      this.children.add(child);
      let phase:'uci'|'ready'|'search'='uci',finished=false,result:string|null=null,bytes=0;
      const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
      const fail=()=>finish(null);
      const timer=setTimeout(fail,4500);
      function finish(best:string|null){
        if(finished)return;finished=true;result=best;
        clearTimeout(timer);lines.close();child.kill('SIGKILL');
      }
      const send=(command:string)=>{if(!finished&&!child.stdin.destroyed)child.stdin.write(command+'\n');};
      child.on('error',fail);child.stdin.on('error',fail);child.stderr.resume();
      child.stdout.on('data',chunk=>{bytes+=Buffer.byteLength(chunk);if(bytes>256000)fail();});
      child.once('close',()=>{
        clearTimeout(timer);lines.close();this.children.delete(child);
        if(result)resolve(result);else reject(new ServiceUnavailableException('Stockfish unavailable or timed out'));
      });
      lines.on('line',raw=>{
        if(finished)return;const line=raw.trim();
        if(phase==='uci'&&line==='uciok'){
          phase='ready';send('setoption name Threads value 1');send('setoption name Hash value 16');
          send('setoption name Skill Level value '+skill);send('isready');
        }else if(phase==='ready'&&line==='readyok'){
          phase='search';send('position startpos'+(moves.length?' moves '+moves.join(' '):''));send('go movetime '+milliseconds);
        }else if(phase==='search'&&line.startsWith('bestmove ')){
          const best=line.split(/\s+/)[1];finish(uci.test(best)?best:null);
        }
      });
      send('uci');
    });
  }
}

@Controller('ai')
export class AiController{
  private readonly settings=config();
  constructor(private readonly accounts:Accounts,private readonly engine:StockfishEngine){}
  @Get('status') status(){return {stockfishConfigured:this.engine.configured(),localBot:true};}
  @Post('move') @HttpCode(200)
  async move(@Req() req:Request,@Body() input:unknown){
    if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');
    const prefix=this.settings.cookieName+'=';
    const token=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(prefix))?.slice(prefix.length)||null;
    const user=await this.accounts.me(token);return this.engine.choose(user.id,input);
  }
}
