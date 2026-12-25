import {UnauthorizedException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';

const pattern=/^[a-f0-9]{64}$/;
// Reject ambiguous duplicate session cookies consistently on game/report
// routes. The HTTP cookie is never passed into a query or a log.
export function webSessionCookie(header:string|undefined,name:string){
 const matches=(header||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
 const token=matches.length===1?matches[0].slice(name.length+1):'';
 if(!pattern.test(token))throw new UnauthorizedException('Sign in first');
 return token;
}

// Last authorization lock in a transaction. Never acquire business locks
// after this call. DELETE (logout, password reset, erasure) either wins
// before the guard or waits for the authorized business transaction.
export async function requireWebGameSession(client:PoolClient,userId:string,token:unknown){
 if(typeof token!=='string'||!pattern.test(token))throw new UnauthorizedException('Sign in first');
 const digest=createHash('sha256').update(token).digest('hex');
 const params=[userId,digest];
 const query='SELECT 1 FROM sessions WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp()';
 if((await client.query(query+' FOR SHARE',params)).rowCount!==1)throw new UnauthorizedException('Sign in first');
 // Recheck expiry after acquiring a potentially contended row lock.
 if((await client.query(query,params)).rowCount!==1)throw new UnauthorizedException('Sign in first');
}
