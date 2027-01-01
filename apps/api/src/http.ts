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

export function boundary(db:Database,metrics:Metrics,native?:(req:Request,res:Response)=>Promise<void>){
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
    if(process.env.ARENA_USB_NATIVE_SOCIAL==='1'&&settings.appOrigin==='https://127.0.0.1:8445'&&req.method==='POST'&&/^\/api\/v1\/auth\/social\/native\/(google|facebook)\/(start|finish)$/.test(req.path)){
      const route=req.path.split('/').slice(-2).join('/');
      const started=Date.now();
      res.once('finish',()=>console.info('USB social '+route+' HTTP '+res.statusCode+' '+(Date.now()-started)+'ms'));
    }
    // Cookies are also sent on some cross-site top-level GET navigations.
    // Game polling can update presence and finalize expired clocks. Block
    // foreign browser contexts before authentication, SQL or body parsing.
    // Native/test clients without these headers remain supported.
    const origin=req.headers?.origin,site=req.headers?.['sec-fetch-site'];
    // OAuth redirect is the only foreign top-level GET allowed. State,
    // browser binding, expiry and provider proof are checked at the callback.
    const socialCallback=req.method==='GET'&&/^\/api\/v1\/auth\/social\/(google|facebook)\/callback$/.test(req.path)&&origin===undefined&&
      (req.headers['sec-fetch-mode']===undefined||req.headers['sec-fetch-mode']==='navigate')&&
      (req.headers['sec-fetch-dest']===undefined||req.headers['sec-fetch-dest']==='document');
    if(!socialCallback&&((origin!==undefined&&origin!==settings.appOrigin)||
       (site!==undefined&&site!=='same-origin'&&site!=='none'))){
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
    if(native&&req.path.startsWith('/api/v1/mobile/'))return native(req,res);
    if(req.method!=='POST')return next();
    if(req.headers.origin!==settings.appOrigin)return res.status(403).json({message:'Origin not allowed'});
    if((req.headers['transfer-encoding']||Number(req.headers['content-length']))&&!req.is('application/json')){
      return res.status(415).json({message:'JSON required'});
    }
    if(settings.sharedLimits){
      try{
        const auth=/\/auth\/(register|login|password\/change|email\/(?:request|confirm)|password\/reset\/(?:request|confirm))\/?$/i.test(req.path);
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
