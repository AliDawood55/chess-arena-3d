import type {Request} from 'express';
import {ForbiddenException,UnauthorizedException} from '@nestjs/common';
import {mobileAccessPattern} from './mobile-proof.js';

const prefix='/api/v1/mobile';
export const mobileOrigins=new Set(['https://localhost','capacitor://localhost']);
const id='[0-9a-fA-F-]{36}';
const routes:ReadonlyArray<readonly [string,RegExp,string]>=[
 ['POST',/^\/auth\/(?:login|register|password\/change|password\/reset\/(?:request|confirm)|email\/(?:request|confirm))$/,'account'],
 ['POST',/^\/auth\/(?:refresh|logout|logout-all)$/,'session'],
 ['GET',/^\/(?:me|me\/progression|me\/boards|games|games\/open|leaderboard|ai\/status)$/,'read'],
 ['GET',new RegExp('^/(?:games/'+id+'(?:/players|/events)?|matchmaking/'+id+')$'),'read'],
 ['POST',/^\/(?:me\/avatar|me\/boards|games|invitations\/(?:preview|redeem)|matchmaking\/(?:join|cancel)|ai\/move)$/,'write'],
 ['POST',new RegExp('^/games/'+id+'/(?:moves|clock/press|resign|report)$'),'write']
];
export function isMobilePath(path:string){return /^\/api\/v1\/mobile(?:\/|$)/i.test(path);}
export function mobileRoute(method:string,path:string){
 if(!path.startsWith(prefix+'/'))return null;
 const relative=path.slice(prefix.length);
 return routes.find(([m,p])=>m===method&&p.test(relative))?.[2]??null;
}
const admitted=new WeakSet<Request>();
export function admitMobile(req:Request){admitted.add(req);}
export function requireMobile(req:Request){
 if(!admitted.has(req)||req.headers.cookie!==undefined)throw new ForbiddenException('Mobile request not allowed');
}
export function mobileBearer(req:Request){
 requireMobile(req);
 const value=req.get('Authorization');
 const token=value?.startsWith('Bearer ')?value.slice(7):'';
 if(!mobileAccessPattern.test(token))throw new UnauthorizedException('Sign in again');
 return token;
}
export function requireNoAuthorization(req:Request){
 requireMobile(req);
 if(req.headers.authorization!==undefined)throw new ForbiddenException('Unexpected authorization');
}
export function allowedPreflightHeaders(value:unknown){
 if(value===undefined)return true;
 if(typeof value!=='string'||value.length>256)return false;
 return value.split(',').every(h=>['accept','authorization','content-type','x-game-version'].includes(h.trim().toLowerCase()));
}
