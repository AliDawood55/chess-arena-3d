import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {BadRequestException,ConflictException,UnauthorizedException} from '@nestjs/common';
import type {PoolClient} from 'pg';
import type {Database} from './database.js';
import type {Accounts} from './accounts.js';

// Internal Phase 3 foundation only. Not a Nest controller or provider.
// Never expose these methods through the web cookie endpoints.
const ACCESS_MS=5*60_000, IDLE_MS=24*60*60_000, ABSOLUTE_MS=7*24*60*60_000;
const MAX_FAMILIES=5, MAX_ROTATIONS=2048;
const accessPattern=/^ma_[a-f0-9]{64}$/, refreshPattern=/^mr_[a-f0-9]{64}$/;
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const secret=(prefix:string)=>prefix+randomBytes(32).toString('hex');
const denied=()=>new UnauthorizedException('Sign in again');
function deadline(now:Date,ms:number,cap:Date){return new Date(Math.min(now.getTime()+ms,cap.getTime()));}
type Family={id:string;user_id:string;access_expires_at:Date;idle_expires_at:Date;absolute_expires_at:Date;rotations:number;consumed_at:Date|null};
type Proof={session_id:string;user_id:string};
function credentials(id:string,accessToken:string,refreshToken:string,access:Date,idle:Date,absolute:Date){
 return {sessionId:id,accessToken,refreshToken,accessExpiresAt:access.toISOString(),refreshExpiresAt:idle.toISOString(),absoluteExpiresAt:absolute.toISOString()};
}

export class MobileSessions {
 constructor(private readonly db:Database,private readonly accounts:Accounts){}
 private async tx<T>(fn:(client:PoolClient)=>Promise<T>):Promise<T>{
  const client=await this.db.pool.connect();
  try{await client.query('BEGIN');const value=await fn(client);await client.query('COMMIT');return value;}
  catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
 }
 private async now(client:PoolClient):Promise<Date>{
  return (await client.query<{now:Date}>('SELECT clock_timestamp() AS now')).rows[0].now;
 }
 private async proof(token:unknown):Promise<Proof|null>{
  if(typeof token!=='string'||!refreshPattern.test(token))return null;
  const {rows}=await this.db.pool.query<Proof>('SELECT r.session_id,s.user_id FROM mobile_refresh_tokens r JOIN mobile_sessions s ON s.id=r.session_id WHERE r.token_hash=$1',[hash(token)]);
  return rows[0]??null;
 }
 // All issuance, rotation and account-wide revocation serialize on the
 // same user lock as password change/reset/logout-all. Check proof again
 // after the lock: the lookup before the transaction is only a locator.
 private async lockedFamily(client:PoolClient,proof:Proof,token:string):Promise<Family|null>{
  const user=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[proof.user_id]);
  if(user.rowCount!==1)return null;
  const {rows}=await client.query<Family>(`
    SELECT s.id,s.user_id,s.access_expires_at,s.idle_expires_at,s.absolute_expires_at,s.rotations,r.consumed_at
    FROM mobile_sessions s JOIN mobile_refresh_tokens r ON r.session_id=s.id
    WHERE s.id=$1 AND s.user_id=$2 AND r.token_hash=$3 FOR UPDATE OF s,r
  `,[proof.session_id,proof.user_id,hash(token)]);
  return rows[0]??null;
 }
 async login(input:unknown){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||!Object.hasOwn(input,'email')||!Object.hasOwn(input,'password'))throw new BadRequestException('Provide email and password');
  // HTTP admission, IP budget and exact native-origin policy are required
  // before exposing this internal service; identity budget/hash cap shared.
  return this.accounts.withVerifiedLogin(input,async(client,user)=>{const {displayName:_displayName,...nativeUser}=user;return {user:nativeUser,...await this.issueFamily(client,user.id)};});
 }
 async register(input:unknown){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==3||!['username','email','password'].every(key=>Object.hasOwn(input,key)))throw new BadRequestException('Provide username, email and password');
  return this.accounts.withRegistration(input,async(client,user)=>({user,...await this.issueFamily(client,user.id)}));
 }
 // Called only while the existing account lock is held, or on a new user
 // created in this same transaction. No temporary web cookie is minted.
 private async issueFamily(client:PoolClient,userId:string){
   const now=await this.now(client);
   await client.query('DELETE FROM mobile_sessions WHERE user_id=$1 AND (idle_expires_at<=$2 OR absolute_expires_at<=$2)',[userId,now]);
   const count=(await client.query<{n:number}>('SELECT count(*)::int AS n FROM mobile_sessions WHERE user_id=$1',[userId])).rows[0].n;
   if(count>=MAX_FAMILIES)throw new ConflictException('Mobile session limit reached. Sign out of other sessions first.');
   const id=randomUUID(),accessToken=secret('ma_'),refreshToken=secret('mr_');
   const absolute=new Date(now.getTime()+ABSOLUTE_MS),idle=deadline(now,IDLE_MS,absolute),access=deadline(now,ACCESS_MS,idle);
   await client.query('INSERT INTO mobile_sessions(id,user_id,access_hash,created_at,access_expires_at,idle_expires_at,absolute_expires_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,userId,hash(accessToken),now,access,idle,absolute]);
   await client.query('INSERT INTO mobile_refresh_tokens(token_hash,session_id,issued_at) VALUES($1,$2,$3)',[hash(refreshToken),id,now]);
   return credentials(id,accessToken,refreshToken,access,idle,absolute);
 }
 async authenticate(token:unknown){
  if(typeof token!=='string'||!accessPattern.test(token))throw denied();
  const {rows}=await this.db.pool.query<{session_id:string;user_id:string}>(`
    SELECT id AS session_id,user_id FROM mobile_sessions WHERE access_hash=$1
    AND access_expires_at>statement_timestamp() AND idle_expires_at>statement_timestamp()
    AND absolute_expires_at>statement_timestamp()
  `,[hash(token)]);
  if(!rows[0])throw denied();
  return {sessionId:rows[0].session_id,userId:rows[0].user_id};
 }
 async rotate(token:unknown){
  const proof=await this.proof(token);
  if(!proof||typeof token!=='string')throw denied();
  const result=await this.tx(async client=>{
   const row=await this.lockedFamily(client,proof,token);
   if(!row)return null;
   const now=await this.now(client);
   // A replay or exhaustion revokes the family, not the whole account.
   // Return null and throw only AFTER commit, so revocation cannot roll back.
   if(row.consumed_at||row.idle_expires_at<=now||row.absolute_expires_at<=now||row.rotations>=MAX_ROTATIONS){
    await client.query('DELETE FROM mobile_sessions WHERE id=$1',[row.id]);return null;
   }
   const accessToken=secret('ma_'),refreshToken=secret('mr_');
   const idle=deadline(now,IDLE_MS,row.absolute_expires_at),access=deadline(now,ACCESS_MS,idle);
   await client.query('UPDATE mobile_refresh_tokens SET consumed_at=$2 WHERE token_hash=$1',[hash(token),now]);
   await client.query('INSERT INTO mobile_refresh_tokens(token_hash,session_id,issued_at) VALUES($1,$2,$3)',[hash(refreshToken),row.id,now]);
   await client.query('UPDATE mobile_sessions SET access_hash=$2,access_expires_at=$3,idle_expires_at=$4,rotations=rotations+1 WHERE id=$1',[row.id,hash(accessToken),access,idle]);
   return credentials(row.id,accessToken,refreshToken,access,idle,row.absolute_expires_at);
  });
  if(!result)throw denied();
  return result;
 }
 async revoke(token:unknown){
  const proof=await this.proof(token);
  if(!proof||typeof token!=='string')return;
  await this.tx(async client=>{
   const row=await this.lockedFamily(client,proof,token);
   if(row)await client.query('DELETE FROM mobile_sessions WHERE id=$1',[row.id]);
  });
 }
}

// Internal transaction guard for game mutations. Caller must already be in
// the game transaction, after all business SQL and immediately before COMMIT.
// Never authorize a caller-supplied user ID without the matching proof.
export async function requireMobileGameSession(client:PoolClient,userId:string,accessToken:unknown){
 if(typeof accessToken!=='string'||!accessPattern.test(accessToken))throw denied();
 const {rows}=await client.query<{id:string}>(`
  SELECT id FROM mobile_sessions
  WHERE user_id=$1 AND access_hash=$2
  AND access_expires_at>clock_timestamp() AND idle_expires_at>clock_timestamp()
  AND absolute_expires_at>clock_timestamp()
  FOR SHARE
 `,[userId,hash(accessToken)]);
 if(!rows[0])throw denied();
 // Re-evaluate time after a potentially blocking lock acquisition.
 const live=await client.query(`
  SELECT id FROM mobile_sessions WHERE id=$1 AND access_hash=$2
  AND access_expires_at>clock_timestamp() AND idle_expires_at>clock_timestamp()
  AND absolute_expires_at>clock_timestamp()
 `,[rows[0].id,hash(accessToken)]);
 if(live.rowCount!==1)throw denied();
 return rows[0].id;
}

/** Business work and native authorization commit together. Never acquire
 * business locks after the final session guard. Used only by native routes. */
export async function withNativeSession<T>(db:Database,userId:string,accessToken:string,work:(client:PoolClient)=>Promise<T>):Promise<T>{
 const client=await db.pool.connect();
 try{
  await client.query('BEGIN');
  const result=await work(client);
  await requireMobileGameSession(client,userId,accessToken);
  await client.query('COMMIT');
  return result;
 }catch(error){await client.query('ROLLBACK');throw error;}
 finally{client.release();}
}
