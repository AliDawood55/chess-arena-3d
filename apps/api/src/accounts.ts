import { BadRequestException, ConflictException, HttpException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import type { PoolClient } from 'pg';
import { Database } from './database.js';
import { SESSION_MS } from './config.js';

type UserRow = { id:string; username:string; email:string; password_hash:string; created_at:Date; verified_at:Date|null };
type Fields = Record<string,unknown>;
const options = { type:argon2.argon2id, memoryCost:19456, timeCost:2, parallelism:1 };
const tokenPattern = /^[a-f0-9]{64}$/;
const digest = (token:string) => createHash('sha256').update(token).digest('hex');
const fields = (input:unknown):Fields => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Invalid request body');
  return input as Fields;
};
function emailOf(value:unknown) {
  if(typeof value !== 'string') return '';
  const email=value.trim().toLowerCase();
  return !email.includes('\0')&&email.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}
function validPassword(value:unknown): value is string {
  return typeof value==='string' && value.length>=12 && value.length<=256 && Buffer.byteLength(value,'utf8')<=1024;
}
function profile(row:UserRow) {
  return {id:row.id,username:row.username,email:row.email,createdAt:row.created_at.toISOString(),emailVerified:!!row.verified_at};
}

@Injectable()
export class Accounts {
  private hashes=0;
  private readonly attempts=new Map<string,{count:number;until:number}>();
  private nextSweep=0;
  constructor(private readonly db:Database) {}
  async ready(){
    try{
      await this.db.pool.query('SELECT s.token_hash,g.clock_preset,g.clock_mode,g.awaiting_clock_press,p.last_seen_at FROM sessions s CROSS JOIN games g CROSS JOIN game_presence p LIMIT 0');
    }catch{throw new ServiceUnavailableException('Database or schema unavailable');}
  }
  limit(ip:string) {
    const now=Date.now();
    if(now>=this.nextSweep){for(const [key,v] of this.attempts)if(v.until<=now)this.attempts.delete(key);this.nextSweep=now+60_000;}
    let record=this.attempts.get(ip);
    if(!record||record.until<=now){
      if(this.attempts.size>=5000&&!record)throw new HttpException('Try again later',429);
      record={count:0,until:now+15*60_000};this.attempts.set(ip,record);
    }
    if(++record.count>20)throw new HttpException('Too many attempts. Try again later.',429);
  }
  private async withHash<T>(fn:()=>Promise<T>):Promise<T>{
    if(this.hashes>=4)throw new HttpException('Service busy. Try again shortly.',429);
    this.hashes++;try{return await fn();}finally{this.hashes--;}
  }
  private async newSession(client:PoolClient, userId:string, oldToken:string|null){
    const token=randomBytes(32).toString('hex');
    if(oldToken&&tokenPattern.test(oldToken))await client.query('DELETE FROM sessions WHERE token_hash=$1',[digest(oldToken)]);
    await client.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)',[digest(token),userId,new Date(Date.now()+SESSION_MS)]);
    return token;
  }
  private async transaction<T>(fn:(client:PoolClient)=>Promise<T>):Promise<T>{
    const client=await this.db.pool.connect();
    try{await client.query('BEGIN');const value=await fn(client);await client.query('COMMIT');return value;}
    catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  async register(input:unknown,oldToken:string|null) {
    const data=fields(input);const username=typeof data.username==='string'?data.username.trim():'';
    const email=emailOf(data.email);const password=data.password;
    if(!/^[A-Za-z0-9_]{3,24}$/.test(username)||!email||!validPassword(password))throw new BadRequestException('Use a username of 3–24 letters, digits or underscores, a valid email, and a 12–256 character password.');
    const hash=await this.withHash(()=>argon2.hash(password,options));
    try {
      return await this.transaction(async client=>{
        const {rows}=await client.query<UserRow>('INSERT INTO users(id,username,username_normalized,email,password_hash) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),username,username.toLowerCase(),email,hash]);
        return {user:profile(rows[0]),token:await this.newSession(client,rows[0].id,oldToken)};
      });
    } catch(error) {
      if((error as {code?:string}).code==='23505')throw new ConflictException('Email or username is unavailable');
      throw error;
    }
  }
  async login(input:unknown,oldToken:string|null) {
    const data=fields(input), email=emailOf(data.email),password=data.password;
    if(!email||!validPassword(password))throw new UnauthorizedException('Invalid email or password');
    const {rows}=await this.db.pool.query<UserRow>('SELECT * FROM users WHERE email=$1',[email]);
    const user=rows[0];
    const ok=await this.withHash(async()=>{
      if(!user){await argon2.hash(password,options);return false;}
      return argon2.verify(user.password_hash,password);
    });
    if(!user||!ok)throw new UnauthorizedException('Invalid email or password');
    const token=await this.transaction(client=>this.newSession(client,user.id,oldToken));
    return {user:profile(user),token};
  }
  async me(token:string|null) {
    if(!token||!tokenPattern.test(token))throw new UnauthorizedException('Sign in first');
    const {rows}=await this.db.pool.query<UserRow>('SELECT u.id,u.email,u.username,u.created_at,u.verified_at FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>now()',[digest(token)]);
    if(!rows[0])throw new UnauthorizedException('Sign in first');
    return profile(rows[0]);
  }
  async logoutAll(token:string|null){
    const user=await this.me(token);
    await this.db.pool.query('DELETE FROM sessions WHERE user_id=$1',[user.id]);
  }
  async logout(token:string|null){
    if(token&&tokenPattern.test(token))await this.db.pool.query('DELETE FROM sessions WHERE token_hash=$1',[digest(token)]);
  }
}
