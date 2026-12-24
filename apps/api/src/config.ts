import {isIP} from 'node:net';

function boundedInt(name:string,fallback:number,min:number,max:number){
  const raw=process.env[name];if(raw===undefined)return fallback;
  if(!/^\d+$/.test(raw))throw new Error('Invalid '+name);
  const n=Number(raw);if(!Number.isSafeInteger(n)||n<min||n>max)throw new Error('Invalid '+name);
  return n;
}
// Explicit test-only opt-in; ordinary native and production profiles stay closed.
export function nativeMonthlyEnabled(){
 return process.env.NODE_ENV==='test'&&process.env.ARENA_MONTHLY_ENABLED==='1'&&process.env.ARENA_NATIVE_MONTHLY_ENABLED==='1';
}
export function config() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  if(process.env.NODE_ENV&&!['production','development','test'].includes(process.env.NODE_ENV))throw new Error('Invalid NODE_ENV');
  const production = process.env.NODE_ENV === 'production';
  const appOrigin = process.env.APP_ORIGIN || 'http://localhost:5173';
  const url = new URL(appOrigin);
  if (url.origin !== appOrigin || !['http:', 'https:'].includes(url.protocol)) throw new Error('APP_ORIGIN must be an exact HTTP(S) origin with no trailing slash');
  if (production && url.protocol !== 'https:') throw new Error('Production APP_ORIGIN must use HTTPS');
  const proxyIp=process.env.TRUST_PROXY_IP||undefined;
  if(proxyIp&&(!isIP(proxyIp)||process.env.TRUST_LOOPBACK_PROXY==='1'))throw new Error('Invalid or conflicting trusted proxy');
  const sharedLimits=process.env.SHARED_RATE_LIMITS;
  if(sharedLimits!==undefined&&!['0','1'].includes(sharedLimits))throw new Error('Invalid SHARED_RATE_LIMITS');
  const ranked=process.env.ARENA_RANKED_ENABLED;
  if(ranked!==undefined&&!['0','1'].includes(ranked))throw new Error('Invalid ARENA_RANKED_ENABLED');
  if(production&&ranked==='1')throw new Error('Ranked release requires anti-abuse and security review');
  const monthly=process.env.ARENA_MONTHLY_ENABLED;
  if(monthly!==undefined&&!['0','1'].includes(monthly))throw new Error('Invalid ARENA_MONTHLY_ENABLED');
  if(production&&monthly==='1')throw new Error('Monthly competition registration is experimental; production release is not enabled');
  const staff=process.env.ARENA_MONTHLY_STAFF_ENABLED;
  if(staff!==undefined&&!['0','1'].includes(staff))throw new Error('Invalid ARENA_MONTHLY_STAFF_ENABLED');
  if(staff==='1'&&(production||monthly!=='1'))throw new Error('Tournament staff administration requires an experimental monthly environment');
  const nativeMonthly=process.env.ARENA_NATIVE_MONTHLY_ENABLED;
  if(nativeMonthly!==undefined&&!['0','1'].includes(nativeMonthly))throw new Error('Invalid ARENA_NATIVE_MONTHLY_ENABLED');
  if(nativeMonthly==='1'&&!nativeMonthlyEnabled())throw new Error('Native monthly competition requires explicit test mode');
  return {databaseUrl,production,rankedEnabled:ranked==='1',appOrigin,cookieName:production?'__Host-arena_session':'arena_session',
    poolMax:boundedInt('API_POOL_MAX',10,1,50),maxInflight:boundedInt('API_MAX_INFLIGHT',128,8,2048),
    sharedLimits:production||sharedLimits==='1',proxyIp};
}
export const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
