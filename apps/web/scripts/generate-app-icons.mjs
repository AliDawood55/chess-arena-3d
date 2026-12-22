// Reproduce Royal Arena's opaque crown icons without external tooling.
import {mkdirSync,writeFileSync} from 'node:fs';
function iconPng(size,maskable=false){
 const u32=n=>[(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255];
 const crc=bytes=>{let c=0xffffffff;for(const v of bytes){c^=v;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
 const chunk=(name,data)=>{const content=[...name].map(c=>c.charCodeAt(0)).concat(Array.from(data));return [...u32(data.length),...content,...u32(crc(content))];};
 const inside=(x,y,p)=>{let yes=false;for(let i=0,j=p.length-1;i<p.length;j=i++){const [ax,ay]=p[i],[bx,by]=p[j];if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)yes=!yes;}return yes;};
 const crown=[[.235,.35],[.36,.465],[.5,.25],[.64,.465],[.765,.35],[.695,.64],[.305,.64]];
 const inner=[[.293,.447],[.373,.52],[.5,.331],[.627,.52],[.707,.447],[.66,.592],[.34,.592]];
 const stride=Math.ceil(size/4),raw=new Uint8Array(size*(stride+1));
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const xx=(x+.5)/size,yy=(y+.5)/size,dx=xx-.5,dy=yy-.5;
  let p=0;
  if(!maskable&&dx*dx+dy*dy>.445*.445&&dx*dx+dy*dy<.453*.453)p=1;
  if(inside(xx,yy,crown))p=1;
  if(inside(xx,yy,inner))p=2;
  if(xx>=.31&&xx<=.69&&yy>=.675&&yy<=.717)p=1;
  if(xx>=.481&&xx<=.519&&yy>=.46&&yy<=.542)p=0;
  raw[y*(stride+1)+1+(x>>2)]|=p<<(6-2*(x&3));
 }
 // PNG indexed 2-bit, deterministic zlib stored blocks; no dependencies.
 const z=[0x78,0x01];let a=1,b=0;
 for(let o=0;o<raw.length;){const n=Math.min(65535,raw.length-o),end=o+n===raw.length;z.push(end?1:0,n&255,n>>>8,(~n)&255,((~n)>>>8)&255);for(let j=o;j<o+n;j++){const v=raw[j];z.push(v);a=(a+v)%65521;b=(b+a)%65521;}o+=n;}
 z.push(...u32((b<<16)|a));
 return new Uint8Array([137,80,78,71,13,10,26,10,...chunk('IHDR',[...u32(size),...u32(size),2,3,0,0,0]),...chunk('PLTE',[21,78,65,199,145,69,255,250,235,128,85,27]),...chunk('IDAT',z),...chunk('IEND',[])]);
}
const directory=new URL('../public/icons/',import.meta.url);
mkdirSync(directory,{recursive:true});
for(const [name,size,mask] of [["icon-192.png",192,false],["icon-512.png",512,false],["maskable-512.png",512,true],["apple-touch-icon.png",180,false]])writeFileSync(new URL(name,directory),iconPng(size,mask));
