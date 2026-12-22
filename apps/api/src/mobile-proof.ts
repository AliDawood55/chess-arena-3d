import {createHash} from 'node:crypto';
import {UnauthorizedException} from '@nestjs/common';
import type {PoolClient} from 'pg';
export const mobileAccessPattern=/^ma_[a-f0-9]{64}$/;
export const mobileDigest=(value:string)=>createHash('sha256').update(value).digest('hex');
export type TransactionGuard=(client:PoolClient)=>Promise<void>;
// The final guard runs before COMMIT, after domain locks/work. A revoked or
// rotated credential rolls the entire mutation back. FOR SHARE conflicts
// with rotation/deletion, including non-key updates.
export function mobileGuard(user:string,token:string):TransactionGuard{
 return async client=>{
  if(!mobileAccessPattern.test(token))throw new UnauthorizedException('Sign in again');
  const result=await client.query('SELECT id FROM mobile_sessions WHERE user_id=$1 AND access_hash=$2 AND access_expires_at>clock_timestamp() AND idle_expires_at>clock_timestamp() AND absolute_expires_at>clock_timestamp() FOR SHARE',[user,mobileDigest(token)]);
  if(result.rowCount!==1)throw new UnauthorizedException('Sign in again');
 };
}
