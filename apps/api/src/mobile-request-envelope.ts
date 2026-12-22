import type {Request,Response} from 'express';

// Shared pre-authentication policy for the explicit loopback native API.
// Header names are inspected before Node's normalized header view.
const singletons=new Set(['host','authorization','content-length','content-type','content-encoding','transfer-encoding','x-game-version']);
const foreign=new Set(['origin','cookie','sec-fetch-site','forwarded','x-real-ip','proxy-authorization','x-original-url','x-rewrite-url']);
export function nativeHeaderPolicy(names:readonly string[]):number|null{
 const seen=new Set<string>();
 for(const raw of names){
  const name=raw.toLowerCase();
  if(foreign.has(name)||name.startsWith('x-forwarded-'))return 403;
  if(singletons.has(name)){
   if(seen.has(name))return 400;
   seen.add(name);
  }
 }
 return null;
}
const snapshot=/^\/api\/v1\/mobile\/games\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function nativeEnvelopePolicy(input:{address?:string;names:readonly string[];target:string;path:string;method:string;length?:string;encoding?:string;transfer?:string;version?:string}):number|null{
 if(input.address!=='127.0.0.1')return 403;
 const header=nativeHeaderPolicy(input.names);if(header!==null)return header;
 if(input.target.length>512)return 414;
 if(!/^\/api\/v1\/mobile\/[a-z0-9/-]+$/.test(input.path))return 404;
 if(input.length!==undefined&&(!/^(?:0|[1-9][0-9]{0,9})$/.test(input.length)))return 400;
 if(input.length!==undefined&&Number(input.length)>16384)return 413;
 if(input.encoding!==undefined&&input.encoding.toLowerCase()!=='identity')return 415;
 if(input.transfer!==undefined&&(input.transfer.toLowerCase()!=='chunked'||input.length!==undefined))return 400;
 if(input.method==='GET'&&(input.transfer!==undefined||Number(input.length||0)!==0))return 400;
 if(input.version!==undefined&&(input.method!=='GET'||!snapshot.test(input.path)||!/^(?:0|[1-9][0-9]{0,9})$/.test(input.version)||Number(input.version)>2147483647))return 400;
 return null;
}
export function admitNativeRequest(req:Request,res:Response):boolean{
 const names=req.rawHeaders.filter((_,index)=>index%2===0);
 const status=nativeEnvelopePolicy({address:req.socket.remoteAddress,names,target:req.originalUrl,path:req.path,method:req.method,
  length:req.get('Content-Length'),encoding:req.get('Content-Encoding'),transfer:req.get('Transfer-Encoding'),version:req.get('X-Game-Version')});
 if(status===null)return true;
 const message=status===403?'Native transport required':status===404?'Not found':status===414?'Request target too long':status===413||status===415?'Invalid request body':'Invalid native request';
 res.set('Connection','close').status(status).json({message});return false;
}
