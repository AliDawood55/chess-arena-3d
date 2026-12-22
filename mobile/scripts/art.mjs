import {deflateSync,crc32} from 'node:zlib';
import {Resvg} from '@resvg/resvg-js';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';

const mark=readFileSync('art/king.svg','utf8');
const android='android/app/src/main/res/';
const ios='ios/App/App/Assets.xcassets/';
function render(file,w,h,scale,fill){
  const d=Math.round(Math.min(w,h)*scale);
  const icon=mark.replace('<svg ',`<svg width="${d}" height="${d}" x="${(w-d)/2}" y="${(h-d)/2}" `);
  const bg=fill?`<rect width="100%" height="100%" fill="${fill}"/>`:'';
  const image=new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${bg}${icon}</svg>`);
  const rendered=image.render();
  if(!file.includes('AppIcon'))return writeFileSync(file,rendered.asPng());
  // Apple requires an opaque RGB icon without an alpha channel.
  const rgba=rendered.pixels,rows=Buffer.alloc((3*w+1)*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const offset=4*(y*w+x);
    if(rgba[offset+3]!==255)throw Error('Transparent icon');
    rows.set(rgba.subarray(offset,offset+3),y*(3*w+1)+1+3*x);
  }
  function chunk(type,bytes){
    const out=Buffer.alloc(bytes.length+12);
    out.writeUInt32BE(bytes.length);out.write(type,4);out.set(bytes,8);
    out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);
    return out;
  }
  const header=Buffer.alloc(13);
  header.writeUInt32BE(w);header.writeUInt32BE(h,4);header.set([8,2],8);
  writeFileSync(file,Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
}
for(const file of readdirSync(android,{recursive:true}).filter(f=>f.endsWith('.png'))){
  const data=readFileSync(android+file);
  const w=data.readUInt32BE(16),h=data.readUInt32BE(20);
  if(file.endsWith('splash.png'))render(android+file,w,h,.3,'#fff9ef');
  else render(android+file,w,h,file.endsWith('foreground.png')?.62:1);
}
render(ios+'AppIcon.appiconset/AppIcon-512@2x.png',1024,1024,.88,'#123f36');
for(const file of readdirSync(ios+'Splash.imageset').filter(f=>f.endsWith('.png')))
  render(ios+'Splash.imageset/'+file,2732,2732,.19,'#fff9ef');
