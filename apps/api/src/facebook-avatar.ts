import sharp from 'sharp';
import {avatarPhoto} from './avatar.js';

// Only Meta-owned HTTPS image endpoints. Never forward OAuth credentials to
// the CDN or follow an unchecked redirect. Keep both network and decode bounded.
function imageUrl(value:unknown):URL{
 if(typeof value!=='string'||value.length>4096)throw Error('Invalid photo URL');
 const u=new URL(value),h=u.hostname;
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||
    !(h==='lookaside.facebook.com'||h==='platform-lookaside.fbsbx.com'||h.endsWith('.fbcdn.net')))
  throw Error('Untrusted photo URL');
 return u;
}
const maxBytes=512*1024;
export async function facebookAvatar(value:unknown,request:typeof fetch=fetch):Promise<string>{
 let u=imageUrl(value);
 for(let hop=0;hop<4;hop++){
  const r=await request(u,{redirect:'manual',signal:AbortSignal.timeout(5000),headers:{Accept:'image/jpeg,image/png,image/webp'}});
  if([301,302,303,307,308].includes(r.status)){
   const location=r.headers.get('location');
   await r.body?.cancel();if(!location)throw Error('Invalid image redirect');
   u=imageUrl(new URL(location,u).href);continue;
  }
  const mime=r.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if(!r.ok||!r.body||!['image/jpeg','image/png','image/webp'].includes(mime||'')||Number(r.headers.get('content-length'))>maxBytes){
   await r.body?.cancel();throw Error('Photo unavailable');
  }
  const reader=r.body.getReader();let size=0;const chunks:Uint8Array[]=[];
  try{
   for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw Error('Photo too large');}chunks.push(value);}
  }finally{reader.releaseLock();}
  const bytes=Buffer.concat(chunks);
  const jpeg=bytes[0]===0xff&&bytes[1]===0xd8;
  const png=bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
  const webp=bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP';
  if(!jpeg&&!png&&!webp)throw Error('Invalid photo format');
  const input=sharp(bytes,{limitInputPixels:1024*1024,failOn:'error'});
  const m=await input.metadata();
  if(!['jpeg','png','webp'].includes(m.format||'')||!m.width||!m.height||m.width>2048||m.height>2048||(m.pages??1)>1)throw Error('Invalid image dimensions');
  const pixels=await input.autoOrient().resize(96,96,{fit:'cover',position:'centre'}).flatten({background:'#ffffff'}).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  for(const quality of [82,65,48,32,18]){
   const output=await sharp(pixels.data,{raw:pixels.info}).jpeg({quality,progressive:false}).toBuffer();
   if(output.length<=8192){const safe=avatarPhoto('data:image/jpeg;base64,'+output.toString('base64'));if(safe)return safe;}
  }
  throw Error('Unable to encode photo');
 }
 throw Error('Too many photo redirects');
}
