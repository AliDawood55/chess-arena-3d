import {nativeAuthEnabled,nativeOrigins,nativeAuthPaths} from './mobile-http-policy.js';
import type {Request,Response,NextFunction} from 'express';
import {json} from 'express';
import {createHash,randomUUID} from 'node:crypto';
import {config} from './config.js';
import type {Database} from './database.js';
import type {Metrics} from './metrics.js';

// Atomic shared counters for production replicas. Parameters contain no raw identities.
export async function consume(db:Database,key:string,limit:number,seconds:number){
  const bucket=createHash('sha256').update(key).digest('hex');
  const result=await db.pool.query(`
    INSERT INTO request_budgets AS b VALUES ($1,1,now()+$2*interval '1 second')
    ON CONFLICT (bucket) DO UPDATE SET
      hits=CASE WHEN b.expires_at<=now() THEN 1 ELSE b.hits+1 END,
      expires_at=CASE WHEN b.expires_at<=now() THEN excluded.expires_at ELSE b.expires_at END
    WHERE b.expires_at<=now() OR b.hits<$3 RETURNING hits`,[bucket,seconds,limit]);
  return result.rowCount===1;
}

export function boundary(db:Database,metrics:Metrics){
  const settings=config();
  const parse=json({limit:'16kb',inflate:false,strict:true});
  let inflight=0;
  return async(req:Request,res:Response,next:NextFunction)=>{
    metrics.observe(req,res);
    const requestId=randomUUID();
    res.set({
      'X-Request-Id':requestId,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
      'X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
    });
    if(settings.production)res.set('Strict-Transport-Security','max-age=31536000');
    res.on('finish',()=>{
      if(res.statusCode>=500)console.error(JSON.stringify({requestId,status:res.statusCode}));
    });
    // Cookies are also sent on some cross-site top-level GET navigations.
    // Game polling can update presence and finalize expired clocks. Block
    // foreign browser contexts before authentication, SQL or body parsing.
    // Native/test clients without these headers remain supported.
    const origin=req.headers?.origin,site=req.headers?.['sec-fetch-site'];
    const native=req.path.startsWith('/api/v1/mobile/');
    if(native&&nativeAuthEnabled()){
      if(!nativeAuthPaths.has(req.path))return res.status(404).json({message:'Not found'});
      if(typeof origin!=='string'||!nativeOrigins.has(origin)||req.headers.cookie!==undefined)return res.status(403).json({message:'Origin not allowed'});
      res.set({'Access-Control-Allow-Origin':origin,'Vary':'Origin','Cross-Origin-Resource-Policy':'cross-origin'});
      const expected=req.path.endsWith('/me')?'GET':'POST';
      if(req.method==='OPTIONS'){
        const headers=(req.get('Access-Control-Request-Headers')||'').toLowerCase().split(',').map(x=>x.trim()).filter(Boolean);
        if(req.get('Access-Control-Request-Method')!==expected||headers.some(x=>!['authorization','content-type'].includes(x)))return res.status(403).end();
        res.set({'Access-Control-Allow-Methods':expected,'Access-Control-Allow-Headers':'Authorization, Content-Type'});return res.status(204).end();
      }
      if(req.method!==expected)return res.status(405).end();
    }else if((origin!==undefined&&origin!==settings.appOrigin)||
       (site!==undefined&&site!=='same-origin'&&site!=='none')){
      return res.status(403).json({message:'Origin not allowed'});
    }
    // Bound concurrent work before allocating a DB connection. Reserve the
    // lightweight liveness route so overload does not trigger restart loops.
    if(req.method==='GET'&&req.path==='/api/v1/health')return next();
    if(inflight>=settings.maxInflight){
      metrics.rejectAdmission();
      res.set('Retry-After','1');
      return res.status(503).json({message:'Service busy. Retry shortly.'});
    }
    inflight++;
    let released=false;
    const release=()=>{if(!released){released=true;inflight--;}};
    res.once('finish',release);res.once('close',release);
    if(req.method!=='POST')return next();
    if(!(native&&nativeAuthEnabled())&&req.headers.origin!==settings.appOrigin)return res.status(403).json({message:'Origin not allowed'});
    if((req.headers['transfer-encoding']||Number(req.headers['content-length']))&&!req.is('application/json')){
      return res.status(415).json({message:'JSON required'});
    }
    if(settings.sharedLimits||(native&&nativeAuthEnabled())){
      try{
        const auth=native||/\/auth\/(register|login|password\/change|email\/(?:request|confirm)|password\/reset\/(?:request|confirm))\/?$/i.test(req.path);
        if(!await consume(db,(auth?'account:':'write:')+req.ip,auth?20:120,auth?900:60)){
          return res.status(429).json({message:'Too many requests. Try again later.'});
        }
      }catch{return res.status(503).json({message:'Service temporarily unavailable'});}
    }
    parse(req,res,(err?:{status?:number})=>{
      if(err)return res.status(err.status===413?413:err.status===415?415:400).json({message:'Invalid request body'});
      next();
    });
  };
}
