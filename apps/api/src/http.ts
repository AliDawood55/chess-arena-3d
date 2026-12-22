import type {Request,Response,NextFunction} from 'express';
import {json} from 'express';
import {createHash,randomUUID} from 'node:crypto';
import {config} from './config.js';
import type {Database} from './database.js';
import type {Metrics} from './metrics.js';
import {isMobilePath,mobileRoute,mobileOrigins,allowedPreflightHeaders,admitMobile} from './mobile-boundary.js';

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
    const mobile=isMobilePath(req.path);
    const preflight=mobile&&req.method==='OPTIONS';
    const route=mobile?mobileRoute(preflight?(req.get('Access-Control-Request-Method')||''):req.method,req.path):null;
    if(mobile){
      if(!settings.mobileEnabled||!route)return res.status(404).json({message:'Not found'});
      if(typeof origin!=='string'||!mobileOrigins.has(origin)||req.headers.cookie!==undefined||
         (site!==undefined&&!['cross-site','same-site','same-origin','none'].includes(String(site))))return res.status(403).json({message:'Origin not allowed'});
      res.vary('Origin');res.set('Access-Control-Allow-Origin',origin);
      if(preflight){
        if(req.headers.authorization!==undefined||!allowedPreflightHeaders(req.headers['access-control-request-headers']))return res.status(403).json({message:'Preflight not allowed'});
        res.vary('Access-Control-Request-Method');res.vary('Access-Control-Request-Headers');
        res.set({'Access-Control-Allow-Methods':req.get('Access-Control-Request-Method')!,
          'Access-Control-Allow-Headers':'Accept, Authorization, Content-Type, X-Game-Version','Access-Control-Max-Age':'300'});
        return res.status(204).end();
      }
      admitMobile(req);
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
    if(mobile&&req.method==='GET'){
      try{if(!await consume(db,'mobile-read:'+req.ip,360,60))return res.status(429).json({message:'Too many requests. Try again later.'});}
      catch{return res.status(503).json({message:'Service temporarily unavailable'});}
    }
    if(req.method!=='POST')return next();
    if(!mobile&&req.headers.origin!==settings.appOrigin)return res.status(403).json({message:'Origin not allowed'});
    if((req.headers['transfer-encoding']||Number(req.headers['content-length']))&&!req.is('application/json')){
      return res.status(415).json({message:'JSON required'});
    }
    if(settings.sharedLimits||mobile){
      try{
        const auth=/\/auth\/(register|login|password\/change|email\/(?:request|confirm)|password\/reset\/(?:request|confirm))\/?$/i.test(req.path);
        const category=mobile&&route==='session'?'mobile-session:':auth?'account:':'write:';
        if(!await consume(db,category+req.ip,category==='mobile-session:'?60:auth?20:120,auth?900:60)){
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
