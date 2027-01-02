import { BadRequestException, ConflictException, HttpException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import type { PoolClient } from 'pg';
import { Database } from './database.js';
import { SESSION_MS } from './config.js';
import { consume } from './http.js';
import {LocalAccountMail,type AccountMessage,type ChallengePurpose} from './account-mail.js';
import {avatarPhoto} from './avatar.js';
import type {Identity,Provider} from './social-providers.js';
import {requireMobileGameSession,withNativeSession} from './mobile-sessions.js';

type UserRow = { id:string; username:string; email:string; password_hash:string; created_at:Date; verified_at:Date|null; avatar_jpeg:string|null;display_name?:string|null;avatar_customized?:boolean };
type Fields = Record<string,unknown>;
// Retain the existing Argon2id parameters; preserve the literal type for 0.45+.
const options = { type:argon2.argon2id, memoryCost:19456, timeCost:2, parallelism:1 } as const;
const tokenPattern = /^[a-f0-9]{64}$/;
const noPassword='!social!';
const internalEmail=(email:string)=>email.endsWith('@social.invalid');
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
function profile(row:UserRow,includeDisplayName=true) {
  return {id:row.id,username:row.username,email:row.email,createdAt:row.created_at.toISOString(),emailVerified:!!row.verified_at,avatar:row.avatar_jpeg,...(includeDisplayName&&row.display_name?{displayName:row.display_name}:{})};
}

@Injectable()
export class Accounts {
  private hashes=0;
  private readonly mail=new LocalAccountMail();
  private readonly attempts=new Map<string,{count:number;until:number}>();
  private nextSweep=0;
  constructor(private readonly db:Database) {}
  async ready(){
    try{
      await this.db.pool.query('SELECT s.token_hash,g.clock_preset,g.clock_mode,g.awaiting_clock_press,p.last_seen_at,c.token_hash,t.request_id,t.last_seen_at,t.competition,t.native_session_id,g.ranked_white_start,g.ranked_black_start,u.avatar_jpeg,u.ranked_restricted_until,u.deleted_at,r.reporter_id,f.kind,a.action FROM sessions s CROSS JOIN games g CROSS JOIN game_presence p CROSS JOIN account_challenges c CROSS JOIN matchmaking_tickets t CROSS JOIN users u CROSS JOIN fair_play_reports r CROSS JOIN fair_play_signals f CROSS JOIN fair_play_audit a LIMIT 0');
      await this.db.pool.query("SELECT arena_clock_deadline_utc(NULL::timestamptz,NULL::text,NULL::boolean,NULL::integer,NULL::integer)");
      await this.db.pool.query('SELECT s.access_hash,r.token_hash FROM mobile_sessions s CROSS JOIN mobile_refresh_tokens r LIMIT 0');
      await this.db.pool.query('SELECT i.subject,a.state_hash,f.friend_id FROM social_identities i CROSS JOIN social_login_attempts a CROSS JOIN social_friends f LIMIT 0');
      await this.db.pool.query('SELECT p.price,e.pack_id FROM shop_purchases p CROSS JOIN shop_equipment e LIMIT 0');
      await this.db.pool.query('SELECT u.display_name,f.state,j.kind,n.id FROM users u CROSS JOIN arena_friendships f CROSS JOIN friend_jobs j CROSS JOIN friend_notifications n LIMIT 0');
      await this.db.pool.query('SELECT t.state,e.draw_number,f.fixture_id,f.series_index,f.game_id,f.reviewed_at,p.champion_id,s.place,a.decision,z.state,o.action FROM monthly_competitions t CROSS JOIN monthly_competition_entries e CROSS JOIN monthly_competition_fixtures f CROSS JOIN monthly_competition_publications p CROSS JOIN monthly_competition_placements s CROSS JOIN monthly_competition_appeals a CROSS JOIN monthly_competition_analysis z CROSS JOIN monthly_competition_operations o LIMIT 0');
      await this.db.pool.query('SELECT s.role,a.actor_id,e.withdrawal_resolved_at FROM monthly_staff s CROSS JOIN monthly_staff_audit a CROSS JOIN monthly_competition_entries e LIMIT 0');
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
  // Serialize credential updates, session issuance and account-wide
  // revocation on the same user row. Never hold the lock during Argon2.
  private async lockUser(client:PoolClient,id:string):Promise<UserRow>{
    const {rows}=await client.query<UserRow>('SELECT * FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[id]);
    if(!rows[0])throw new UnauthorizedException('Sign in first');
    return rows[0];
  }
  private async requireLockedSession(client:PoolClient,userId:string,token:string|null){
    if(!token||!tokenPattern.test(token))throw new UnauthorizedException('Sign in first');
    const result=await client.query('SELECT 1 FROM sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>clock_timestamp() FOR UPDATE',[digest(token),userId]);
    if(result.rowCount!==1)throw new UnauthorizedException('Sign in first');
  }
  async register(input:unknown,oldToken:string|null) {
    return this.withRegistration(input,async(client,user)=>({user,token:await this.newSession(client,user.id,oldToken)}));
  }
  // Native and web registration share validation, hashing and atomic issuance.
  async withRegistration<T>(input:unknown,issue:(client:PoolClient,user:ReturnType<typeof profile>)=>Promise<T>):Promise<T>{
    const data=fields(input);const username=typeof data.username==='string'?data.username.trim():'';
    const email=emailOf(data.email);const password=data.password;
    if(!/^[A-Za-z0-9_]{3,24}$/.test(username)||/^deleted_[0-9a-f]{16}$/i.test(username)||!email||email.endsWith('@deleted.invalid')||internalEmail(email)||!validPassword(password))throw new BadRequestException('Use a username of 3–24 letters, digits or underscores, a valid email, and a 12–256 character password.');
    const hash=await this.withHash(()=>argon2.hash(password,options));
    try {
      return await this.transaction(async client=>{
        const {rows}=await client.query<UserRow>('INSERT INTO users(id,username,username_normalized,email,password_hash) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),username,username.toLowerCase(),email,hash]);
        return issue(client,profile(rows[0]));
      });
    } catch(error) {
      if((error as {code?:string}).code==='23505')throw new ConflictException('Email or username is unavailable');
      throw error;
    }
  }
  async login(input:unknown,oldToken:string|null) {
    return this.withVerifiedLogin(input,async(client,user)=>({user,token:await this.newSession(client,user.id,oldToken)}));
  }
  // Internal issuance hook: shared Argon2 admission and stale-password
  // protection. No raw password hash or proof escapes the user lock.
  async withVerifiedLogin<T>(input:unknown,issue:(client:PoolClient,user:ReturnType<typeof profile>)=>Promise<T>):Promise<T>{
    const data=fields(input), email=emailOf(data.email),password=data.password;
    if(!email||!validPassword(password))throw new UnauthorizedException('Invalid email or password');
    // A per-IP budget alone cannot bound guesses against one identity
    // from multiple addresses. Apply the same shared, normalized key to
    // existent and nonexistent emails before performing expensive hashing.
    let allowed:boolean;
    try{allowed=await consume(this.db,'login-identity:'+email,20,900);}
    catch{throw new ServiceUnavailableException('Service temporarily unavailable');}
    if(!allowed)throw new HttpException('Too many attempts. Try again later.',429);
    const {rows}=await this.db.pool.query<UserRow>('SELECT * FROM users WHERE email=$1 AND deleted_at IS NULL',[email]);
    const user=rows[0];
    const ok=await this.withHash(async()=>{
      if(!user||user.password_hash===noPassword){await argon2.hash(password,options);return false;}
      return argon2.verify(user.password_hash,password);
    });
    if(!user||!ok)throw new UnauthorizedException('Invalid email or password');
    return this.transaction(async client=>{
      const current=await this.lockUser(client,user.id);
      // The verified hash was read before the expensive Argon2 operation.
      // A password rotation may have committed during that interval. Do not
      // issue a fresh session using proof of a now-invalid credential.
      if(current.password_hash!==user.password_hash||current.email!==email)throw new UnauthorizedException('Invalid email or password');
      return issue(client,profile(current));
    });
  }
  private async revokeAccountSessions(client:PoolClient,userId:string){
    await client.query('DELETE FROM sessions WHERE user_id=$1',[userId]);
    await client.query('DELETE FROM mobile_sessions WHERE user_id=$1',[userId]);
  }
  async changePassword(input:unknown,token:string|null){
    return this.withPasswordChange(input,token,async(client,user)=>({user,token:await this.newSession(client,user.id,null)}));
  }
  async changeNativePassword(input:unknown,token:string,userId:string){
    // Native password changes revoke every family and require explicit login.
    await this.withPasswordChange(input,token,async()=>undefined,userId);
  }
  private async withPasswordChange<T>(input:unknown,token:string|null,issue:(client:PoolClient,user:ReturnType<typeof profile>)=>Promise<T>,nativeUser?:string){
    const data=fields(input),currentPassword=data.currentPassword,newPassword=data.newPassword;
    if(Object.keys(data).length!==2||!validPassword(currentPassword)||!validPassword(newPassword)){
      throw new BadRequestException('Provide currentPassword and a new 12–256 character password');
    }
    if(currentPassword===newPassword)throw new BadRequestException('Choose a different new password');
    const user=nativeUser===undefined?await this.me(token):await this.nativeMe(nativeUser,token??'');
    // Authenticated account-wide budget, independent of source IP, session
    // or replica. Count before expensive verification; fail closed on DB loss.
    let allowed:boolean;
    try{allowed=await consume(this.db,'password-change:'+user.id,5,900);}
    catch{throw new ServiceUnavailableException('Service temporarily unavailable');}
    if(!allowed)throw new HttpException('Too many attempts. Try again later.',429);
    const {rows}=await this.db.pool.query<Pick<UserRow,'password_hash'>>('SELECT password_hash FROM users WHERE id=$1',[user.id]);
    const observed=rows[0]?.password_hash;
    if(!observed||observed===noPassword)throw new UnauthorizedException('Use your sign-in provider or reset your password');
    const hash=await this.withHash(async()=>{
      if(!await argon2.verify(observed,currentPassword))throw new UnauthorizedException('Current password is incorrect');
      return argon2.hash(newPassword,options);
    });
    return this.transaction(async client=>{
      const locked=await this.lockUser(client,user.id);
      if(locked.password_hash!==observed)throw new UnauthorizedException('Sign in first');
      if(nativeUser===undefined)await this.requireLockedSession(client,locked.id,token);
      else await requireMobileGameSession(client,locked.id,token);
      await client.query('UPDATE users SET password_hash=$2 WHERE id=$1',[locked.id,hash]);
      // Atomic replacement: the password and all prior sessions either
      // change together or not at all. Web receives a replacement session;
      // native must sign in again. Verification, rating and profile are kept.
      await this.revokeAccountSessions(client,locked.id);
      await client.query('DELETE FROM account_challenges WHERE user_id=$1',[locked.id]);
      return issue(client,profile(locked));
    });
  }
  private async challengeBudget(key:string,limit:number,seconds:number){
    try{return await consume(this.db,'account-challenge:'+key,limit,seconds);}
    catch{throw new ServiceUnavailableException('Service temporarily unavailable');}
  }
  private async challengeAdmission(action:'verify-request'|'verify-confirm'|'reset-request'|'reset-confirm',ip:string){
    const directory=await this.mail.directory();
    const limit=action.endsWith('request')?12:30;
    // Always use a shared IP budget, including local opt-in delivery.
    if(!await this.challengeBudget(action+':ip:'+ip,limit,900)){
      throw new HttpException('Too many attempts. Try again later.',429);
    }
    return directory;
  }
  private async issueChallenge(client:PoolClient,user:UserRow,purpose:ChallengePurpose):Promise<AccountMessage>{
    const token=randomBytes(32).toString('hex'),lifetime=purpose==='verify_email'?1800:900;
    // Caller owns the user row lock. Any new proof of this purpose replaces
    // the previous one; credential rotation revokes both purposes.
    const {rows}=await client.query<{expires_at:Date}>(`
      INSERT INTO account_challenges(user_id,purpose,email,token_hash,created_at,expires_at)
      VALUES($1,$2,$3,$4,statement_timestamp(),statement_timestamp()+$5*interval '1 second')
      ON CONFLICT(user_id,purpose) DO UPDATE SET
        email=excluded.email,token_hash=excluded.token_hash,
        created_at=excluded.created_at,expires_at=excluded.expires_at
      RETURNING expires_at
    `,[user.id,purpose,user.email,digest(token),lifetime]);
    return {recipient:user.email,purpose,token,expiresAt:rows[0].expires_at.toISOString()};
  }
  private invalidChallenge(){return new BadRequestException('Invalid or expired account token');}
  private async consumeChallenge(client:PoolClient,user:UserRow,purpose:ChallengePurpose,token:string){
    const result=await client.query('DELETE FROM account_challenges WHERE user_id=$1 AND purpose=$2 AND email=$3 AND token_hash=$4 AND expires_at>clock_timestamp() RETURNING user_id',[user.id,purpose,user.email,digest(token)]);
    if(result.rowCount!==1)throw this.invalidChallenge();
  }
  async requestEmailVerification(input:unknown,session:string|null,ip:string,nativeUser?:string){
    const directory=await this.challengeAdmission('verify-request',ip);
    if(Object.keys(fields(input)).length)throw new BadRequestException('No verification request fields accepted');
    const user=nativeUser===undefined?await this.me(session):await this.nativeMe(nativeUser,session??'');
    if(internalEmail(user.email))throw new BadRequestException('Connect a verified Google email first');
    if(user.emailVerified)return;
    if(!await this.challengeBudget('verify-user:'+user.id,3,3600)){
      throw new HttpException('Too many attempts. Try again later.',429);
    }
    const message=await this.transaction(async client=>{
      const locked=await this.lockUser(client,user.id);
      if(nativeUser===undefined)await this.requireLockedSession(client,locked.id,session);
      else await requireMobileGameSession(client,locked.id,session);
      return locked.verified_at?null:this.issueChallenge(client,locked,'verify_email');
    });
    // The token is committed before delivery. A transport failure never
    // marks the email verified; a later bounded request can replace it.
    if(message)await this.mail.send(directory,message);
  }
  async confirmEmailVerification(input:unknown,session:string|null,ip:string,nativeUser?:string){
    await this.challengeAdmission('verify-confirm',ip);
    const data=fields(input),token=data.token;
    if(Object.keys(data).length!==1||typeof token!=='string'||!tokenPattern.test(token))throw this.invalidChallenge();
    const user=nativeUser===undefined?await this.me(session):await this.nativeMe(nativeUser,session??'');
    return this.transaction(async client=>{
      const locked=await this.lockUser(client,user.id);
      if(nativeUser===undefined)await this.requireLockedSession(client,locked.id,session);
      else await requireMobileGameSession(client,locked.id,session);
      await this.consumeChallenge(client,locked,'verify_email',token);
      const {rows}=await client.query<UserRow>('UPDATE users SET verified_at=COALESCE(verified_at,clock_timestamp()) WHERE id=$1 RETURNING *',[locked.id]);
      return profile(rows[0],nativeUser===undefined);
    });
  }
  async requestPasswordReset(input:unknown,ip:string){
    const directory=await this.challengeAdmission('reset-request',ip);
    const data=fields(input),email=emailOf(data.email);
    if(Object.keys(data).length!==1||!email)throw new BadRequestException('Provide a valid email');
    const {rows}=await this.db.pool.query<Pick<UserRow,'id'>>('SELECT id FROM users WHERE email=$1 AND deleted_at IS NULL',[email]);
    const user=rows[0];
    // Known/unknown addresses, account-specific quota exhaustion and
    // local delivery failure all have the same accepted response. This
    // does not establish identical timing or fully prevent enumeration.
    if(!user||internalEmail(email)||!await this.challengeBudget('reset-user:'+user.id,3,3600))return;
    const message=await this.transaction(async client=>{
      const {rows}=await client.query<UserRow>('SELECT * FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[user.id]);
      const locked=rows[0];
      if(!locked||locked.email!==email)return null;
      return this.issueChallenge(client,locked,'reset_password');
    });
    if(message){
      try{await this.mail.send(directory,message);}
      catch{console.error('Local account recovery delivery failed');}
    }
  }
  async confirmPasswordReset(input:unknown,ip:string){
    await this.challengeAdmission('reset-confirm',ip);
    const data=fields(input),token=data.token,newPassword=data.newPassword;
    if(Object.keys(data).length!==2||typeof token!=='string'||!tokenPattern.test(token)||!validPassword(newPassword)){
      throw new BadRequestException('Provide a valid reset token and new 12–256 character password');
    }
    const {rows}=await this.db.pool.query<{user_id:string}>("SELECT user_id FROM account_challenges WHERE token_hash=$1 AND purpose='reset_password' AND expires_at>clock_timestamp()",[digest(token)]);
    if(!rows[0])throw this.invalidChallenge();
    // Expensive hashing stays outside the transaction and existing
    // per-process concurrency cap still applies.
    const hash=await this.withHash(()=>argon2.hash(newPassword,options));
    await this.transaction(async client=>{
      const locked=await this.lockUser(client,rows[0].user_id);
      await this.consumeChallenge(client,locked,'reset_password',token);
      await client.query('UPDATE users SET password_hash=$2 WHERE id=$1',[locked.id,hash]);
      await this.revokeAccountSessions(client,locked.id);
      await client.query('DELETE FROM account_challenges WHERE user_id=$1',[locked.id]);
      // No automatic login and no change to email verification or rewards.
    });
  }
  // Only the server's verified provider exchange calls this entry point.
  async socialAuthenticate(identity:Identity,session:string|null,linkUserId:string|null){
    const {provider,subject,displayName}=identity;
    const email=identity.email&&!internalEmail(identity.email)&&!identity.email.endsWith('@deleted.invalid')?identity.email:null;
    try{
      return await this.transaction(async client=>{
        // Serialize sign-in/first registration for the same provider subject.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[provider+':'+subject]);
        const existing=(await client.query<{user_id:string}>('SELECT user_id FROM social_identities WHERE provider=$1 AND subject=$2',[provider,subject])).rows[0];
        let user:UserRow;
        if(linkUserId){
          user=await this.lockUser(client,linkUserId);
          await this.requireLockedSession(client,user.id,session);
          if(existing&&existing.user_id!==user.id)throw new ConflictException('This sign-in provider is linked to another account');
          // A provider cannot replace a different connected identity.
          const linked=(await client.query<{subject:string}>('SELECT subject FROM social_identities WHERE user_id=$1 AND provider=$2',[user.id,provider])).rows[0];
          if(linked&&linked.subject!==subject)throw new ConflictException('A different identity is already connected');
          if(!linked&&!(await client.query("SELECT 1 FROM sessions WHERE token_hash=$1 AND user_id=$2 AND created_at>now()-interval '15 minutes'",[digest(session!),user.id])).rowCount)throw new ConflictException('Sign in again before connecting a new provider');
        }else if(existing){
          user=await this.lockUser(client,existing.user_id);
        }else{
          // Never silently merge accounts by email, even if the provider
          // verifies it. Sign in to the existing Arena account and link it.
          if(email&&(await client.query('SELECT 1 FROM users WHERE email=$1',[email])).rowCount)throw new ConflictException('Sign in to your existing account and connect the provider');
          const prefix=displayName.normalize('NFKD').replace(/[^A-Za-z0-9]/g,'').slice(0,10)||'Player';
          const username=prefix+'_'+randomBytes(6).toString('hex');
          const id=randomUUID(),address=email||'social_'+id+'@social.invalid';
          user=(await client.query<UserRow>(`INSERT INTO users(id,username,username_normalized,email,password_hash,verified_at,avatar_jpeg,display_name)
            VALUES($1,$2::text,lower($2::text),$3,$4,CASE WHEN $5::boolean THEN statement_timestamp() ELSE NULL END,$6,$7) RETURNING *`,
            [id,username,address,noPassword,!!email,provider==='facebook'&&identity.avatar?avatarPhoto(identity.avatar):null,provider==='facebook'?displayName||null:null])).rows[0];
        }
        // Connecting an authoritative Google mailbox completes a social-only
        // profile, or verifies an identical existing email. No account merge.
        if(email&&(internalEmail(user.email)||(!user.verified_at&&user.email===email))){
          user=(await client.query<UserRow>('UPDATE users SET email=$2,verified_at=statement_timestamp() WHERE id=$1 RETURNING *',[user.id,email])).rows[0];
          await client.query('DELETE FROM account_challenges WHERE user_id=$1',[user.id]);
        }
        await client.query(`INSERT INTO social_identities(provider,subject,user_id,display_name)
          VALUES($1,$2,$3,$4) ON CONFLICT(provider,subject) DO UPDATE SET display_name=excluded.display_name,last_login_at=now()`,
          [provider,subject,user.id,displayName||null]);
        if(provider==='facebook'){
          if(identity.avatar&&!user.avatar_jpeg&&!user.avatar_customized){
            user=(await client.query<UserRow>('UPDATE users SET avatar_jpeg=$2 WHERE id=$1 RETURNING *',[user.id,avatarPhoto(identity.avatar)])).rows[0];
          }
          // Explicit link/refresh may opt back in. Ordinary login respects
          // an in-app opt-out. Never persist access or refresh tokens.
          if(linkUserId)await client.query("UPDATE social_identities SET friends_enabled=true WHERE user_id=$1 AND provider='facebook'",[user.id]);
          const enabled=(await client.query<{friends_enabled:boolean}>("SELECT friends_enabled FROM social_identities WHERE user_id=$1 AND provider='facebook'",[user.id])).rows[0].friends_enabled;
          await client.query('DELETE FROM social_friends WHERE user_id=$1 OR expires_at<=now()',[user.id]);
          const discover=enabled&&identity.friends!==null;
          await client.query("UPDATE social_identities SET friends_expires_at=CASE WHEN $2::boolean THEN now()+interval '1 hour' ELSE NULL END WHERE user_id=$1 AND provider='facebook'",[user.id,discover]);
          if(discover)await client.query(`INSERT INTO social_friends(user_id,friend_id,expires_at)
            SELECT $1,i.user_id,now()+interval '1 hour' FROM social_identities i JOIN users u ON u.id=i.user_id
            WHERE i.provider='facebook' AND i.subject=ANY($2::text[]) AND i.user_id<>$1 AND u.deleted_at IS NULL
            ON CONFLICT(user_id,friend_id) DO UPDATE SET expires_at=excluded.expires_at`,[user.id,identity.friends]);
        }
        return {user:profile(user),token:await this.newSession(client,user.id,session)};
      });
    }catch(error){
      if((error as {code?:string}).code==='23505')throw new ConflictException('Sign in to your existing account and connect the provider');
      throw error;
    }
  }
  async importFacebookPhoto(identity:Identity,session:string|null,userId:string){
    const user=await this.me(session);
    if(user.id!==userId||identity.provider!=='facebook')throw new UnauthorizedException('Sign in first');
    return this.transaction(async client=>{
      await this.lockUser(client,user.id);
      await this.requireLockedSession(client,user.id,session);
      if(!(await client.query("SELECT 1 FROM social_identities WHERE provider='facebook' AND subject=$1 AND user_id=$2",[identity.subject,user.id])).rowCount)
        throw new ConflictException('Sign in with the connected Facebook account');
      if(!identity.avatar)return false;
      const avatar=avatarPhoto(identity.avatar);
      await client.query('UPDATE users SET avatar_jpeg=$2 WHERE id=$1',[user.id,avatar]);
      return true;
    });
  }
  async socialProfile(token:string|null){
    const user=await this.me(token);
    const identities=(await this.db.pool.query<{provider:Provider;display_name:string|null;friends_enabled:boolean;friends_ready:boolean}>(
      "SELECT provider,display_name,friends_enabled,COALESCE(friends_expires_at>now(),false) AS friends_ready FROM social_identities WHERE user_id=$1 ORDER BY provider",[user.id])).rows;
    const fb=identities.find(i=>i.provider==='facebook');
    const friends=fb?.friends_enabled&&fb.friends_ready?(await this.db.pool.query<{id:string;username:string;display_name:string|null;avatar_jpeg:string|null}>(
      `SELECT u.id,u.username,i.display_name,u.avatar_jpeg FROM social_friends f
       JOIN users u ON u.id=f.friend_id AND u.deleted_at IS NULL
       JOIN social_identities i ON i.user_id=u.id AND i.provider='facebook'
       WHERE f.user_id=$1 AND f.expires_at>now() AND i.friends_enabled AND i.friends_expires_at>now()
       ORDER BY u.username_normalized LIMIT 100`,[user.id])).rows:[];
    const hasPassword=(await this.db.pool.query<{enabled:boolean}>('SELECT password_hash<>$2 AS enabled FROM users WHERE id=$1',[user.id,noPassword])).rows[0]?.enabled===true;
    return {hasPassword,identities:identities.map(i=>({provider:i.provider,displayName:i.display_name})),
      emailConnected:!internalEmail(user.email),
      friendsStatus:!fb?'not-linked':!fb.friends_enabled?'hidden':fb.friends_ready?'ready':'refresh',
      friends:friends.map(f=>({id:f.id,username:f.username,displayName:f.display_name,avatar:f.avatar_jpeg}))};
  }
  async hideSocialFriends(token:string|null){
    const user=await this.me(token);
    await this.transaction(async client=>{
      await this.lockUser(client,user.id);await this.requireLockedSession(client,user.id,token);
      await client.query("UPDATE social_identities SET friends_enabled=false,friends_expires_at=NULL WHERE user_id=$1 AND provider='facebook'",[user.id]);
      await client.query('DELETE FROM social_friends WHERE user_id=$1 OR friend_id=$1',[user.id]);
    });
  }
  async withFriendAccount<T>(token:string|null,target:string,fn:(client:PoolClient,userId:string)=>Promise<T>){
    const user=await this.me(token);
    return this.transaction(async client=>{
      for(const id of [user.id,target].sort())await this.lockUser(client,id);
      await this.requireLockedSession(client,user.id,token);
      return fn(client,user.id);
    });
  }
  async withShopAccount<T>(token:string|null,fn:(client:PoolClient,userId:string)=>Promise<T>){
    const user=await this.me(token);
    return this.transaction(async client=>{
      await this.lockUser(client,user.id);
      await this.requireLockedSession(client,user.id,token);
      return fn(client,user.id);
    });
  }
  async me(token:string|null) {
    if(!token||!tokenPattern.test(token))throw new UnauthorizedException('Sign in first');
    const {rows}=await this.db.pool.query<UserRow>('SELECT u.id,u.email,u.username,u.created_at,u.verified_at,u.avatar_jpeg,u.display_name FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.deleted_at IS NULL',[digest(token)]);
    if(!rows[0])throw new UnauthorizedException('Sign in first');
    return profile(rows[0]);
  }
  async nativeMe(userId:string,accessToken:string){
    return withNativeSession(this.db,userId,accessToken,async client=>{
      const {rows}=await client.query<UserRow>('SELECT id,email,username,created_at,verified_at,avatar_jpeg FROM users WHERE id=$1 AND deleted_at IS NULL',[userId]);
      if(!rows[0])throw new UnauthorizedException('Sign in first');
      return profile(rows[0]);
    });
  }
  async changeUsername(input:unknown,token:string|null){
    const data=fields(input);
    const username=typeof data.username==='string'?data.username.trim():'';
    if(Object.keys(data).length!==1||!Object.hasOwn(data,'username')||
      !/^[A-Za-z0-9_]{3,24}$/.test(username)||/^deleted_[0-9a-f]{16}$/i.test(username))
      throw new BadRequestException('Choose a username of 3–24 English letters, numbers or underscores.');
    const user=await this.me(token);
    if(!await this.challengeBudget('username:'+user.id,8,3600))throw new HttpException('Too many attempts. Try again later.',429);
    try{
      return await this.transaction(async client=>{
        await this.lockUser(client,user.id);
        await this.requireLockedSession(client,user.id,token);
        const {rows}=await client.query<UserRow>('UPDATE users SET username=$2,username_normalized=$3,display_name=NULL WHERE id=$1 RETURNING *',[user.id,username,username.toLowerCase()]);
        return profile(rows[0]);
      });
    }catch(error){
      if((error as {code?:string}).code==='23505')throw new ConflictException('Username is already taken.');
      throw error;
    }
  }
  async changeAvatar(input:unknown,token:string|null,nativeUser?:string){
    const data=fields(input);
    if(Object.keys(data).length!==1||!Object.hasOwn(data,'avatar'))throw new BadRequestException('Provide one profile photo');
    const user=nativeUser===undefined?await this.me(token):{id:nativeUser};
    const avatar=avatarPhoto(data.avatar);
    if(!await this.challengeBudget('avatar:'+user.id,8,60))throw new HttpException('Too many attempts. Try again later.',429);
    return this.transaction(async client=>{
      await this.lockUser(client,user.id);
      if(nativeUser===undefined)await this.requireLockedSession(client,user.id,token);
      const {rows}=await client.query<UserRow>('UPDATE users SET avatar_jpeg=$2,avatar_customized=true WHERE id=$1 RETURNING *',[user.id,avatar]);
      if(nativeUser!==undefined)await requireMobileGameSession(client,user.id,token);
      return profile(rows[0],nativeUser===undefined);
    });
  }
  // The callback is the trusted Games service, never client data.
  // Game finalization and account erasure are committed together.
  async deleteNativeAccount(input:unknown,accessToken:string,userId:string,closeGames:(client:PoolClient,user:string)=>Promise<void>){
    const data=fields(input),password=data.currentPassword;
    if(Object.keys(data).length!==2||data.confirm!=='DELETE'||!validPassword(password))throw new BadRequestException('Provide currentPassword and confirm DELETE');
    await this.nativeMe(userId,accessToken);
    let allowed:boolean;
    try{allowed=await consume(this.db,'account-delete:'+userId,5,900);}
    catch{throw new ServiceUnavailableException('Service temporarily unavailable');}
    if(!allowed)throw new HttpException('Too many attempts. Try again later.',429);
    const observed=(await this.db.pool.query<Pick<UserRow,'password_hash'>>('SELECT password_hash FROM users WHERE id=$1 AND deleted_at IS NULL',[userId])).rows[0]?.password_hash;
    if(!observed||observed===noPassword||!await this.withHash(()=>argon2.verify(observed,password)))throw new UnauthorizedException('Current password is incorrect');
    return this.eraseAccount(userId,closeGames,async(client,locked)=>{
      if(locked.password_hash!==observed)throw new UnauthorizedException('Sign in first');
      await requireMobileGameSession(client,userId,accessToken);
    });
  }
  async deleteSocialAccount(userId:string,provider:Provider,subject:string,session:string|null,closeGames:(client:PoolClient,user:string)=>Promise<void>){
    const user=await this.me(session);
    if(user.id!==userId)throw new UnauthorizedException('Sign in first');
    if(!await consume(this.db,'account-delete:'+userId,5,900))throw new HttpException('Too many attempts. Try again later.',429);
    return this.eraseAccount(userId,closeGames,async(client,locked)=>{
      await this.requireLockedSession(client,locked.id,session);
      if(!(await client.query('SELECT 1 FROM social_identities WHERE user_id=$1 AND provider=$2 AND subject=$3',[locked.id,provider,subject])).rowCount)throw new UnauthorizedException('Sign in with the connected identity');
    });
  }
  private async eraseAccount(userId:string,closeGames:(client:PoolClient,user:string)=>Promise<void>,authorize:(client:PoolClient,locked:UserRow)=>Promise<void>){
    try{
      await this.transaction(async client=>{
        // Follow existing game -> user settlement lock ordering. Recheck
        // for games created between the initial scan and the account lock.
        await closeGames(client,userId);
        const locked=await this.lockUser(client,userId);
        await authorize(client,locked);
        const open=await client.query("SELECT 1 FROM games WHERE (white_id=$1 OR black_id=$1) AND state<>'finished' LIMIT 1",[userId]);
        if(open.rowCount)throw new ConflictException('A game changed during deletion. Confirm again.');
        await this.revokeAccountSessions(client,userId);
        await client.query('UPDATE monthly_staff SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE user_id=$1',[userId]);
        await client.query('DELETE FROM account_challenges WHERE user_id=$1',[userId]);
        await client.query('DELETE FROM matchmaking_tickets WHERE user_id=$1',[userId]);
        await client.query('DELETE FROM social_friends WHERE user_id=$1 OR friend_id=$1',[userId]);
        await client.query('DELETE FROM social_identities WHERE user_id=$1',[userId]);
        await client.query('DELETE FROM social_login_attempts WHERE link_user_id=$1',[userId]);
        await client.query('DELETE FROM arena_friendships WHERE low_id=$1 OR high_id=$1',[userId]);
        await client.query('DELETE FROM friend_jobs WHERE actor_id=$1 OR recipient_id=$1',[userId]);
        await client.query('DELETE FROM friend_notifications WHERE actor_id=$1 OR recipient_id=$1',[userId]);
        // Retain pseudonymous frozen fixture seats just like game history.
        await client.query('DELETE FROM monthly_competition_entries WHERE user_id=$1 AND draw_number IS NULL',[userId]);
        await client.query('UPDATE monthly_competition_entries SET withdrawn_at=COALESCE(withdrawn_at,clock_timestamp()) WHERE user_id=$1 AND draw_number IS NOT NULL',[userId]);
        await client.query("UPDATE monthly_competition_appeals SET reason='Removed after account erasure' WHERE appellant_id=$1",[userId]);
        await client.query('DELETE FROM shop_equipment WHERE user_id=$1',[userId]);
        await client.query('DELETE FROM shop_purchases WHERE user_id=$1',[userId]);
        await client.query('DELETE FROM shop_gem_grants WHERE user_id=$1',[userId]);
        for(const table of ['ratings','rating_events','reward_events','cosmetic_xp_events','user_achievements','fair_play_signals']){
          await client.query('DELETE FROM '+table+' WHERE user_id=$1',[userId]);
        }
        await client.query('DELETE FROM fair_play_reports WHERE reporter_id=$1 OR subject_id=$1',[userId]);
        await client.query('DELETE FROM game_invites WHERE redeemed_by=$1 OR game_id IN (SELECT id FROM games WHERE white_id=$1 OR black_id=$1)',[userId]);
        await client.query('DELETE FROM game_presence WHERE game_id IN (SELECT id FROM games WHERE white_id=$1 OR black_id=$1)',[userId]);
        const placeholder='Deleted_'+randomBytes(8).toString('hex');
        await client.query(`UPDATE users SET username=$2::text,username_normalized=lower($2::text),
          email=lower($2::text)||'@deleted.invalid',password_hash='!deleted!',avatar_jpeg=NULL,display_name=NULL,avatar_customized=false,
          verified_at=NULL,ranked_restricted_until=NULL,selected_board_level=1,
          created_at=statement_timestamp(),deleted_at=statement_timestamp()
          WHERE id=$1`,[userId,placeholder]);
      });
    }catch(error){
      // A concurrent invite, review or settlement may contend for locks.
      // Fail closed; never automatically replay a destructive request.
      if(['55P03','57014','40P01','40001','23505'].includes((error as {code?:string}).code??''))throw new ServiceUnavailableException('Account deletion temporarily busy; confirm again');
      throw error;
    }
  }
  async logoutAll(token:string|null,nativeUser?:string){
    const user=nativeUser===undefined?await this.me(token):{id:nativeUser};
    await this.transaction(async client=>{
      await this.lockUser(client,user.id);
      if(nativeUser===undefined)await this.requireLockedSession(client,user.id,token);
      else await requireMobileGameSession(client,user.id,token);
      await this.revokeAccountSessions(client,user.id);
    });
  }
  async logout(token:string|null){
    if(token&&tokenPattern.test(token))await this.db.pool.query('DELETE FROM sessions WHERE token_hash=$1',[digest(token)]);
  }
}
