import {BadRequestException} from '@nestjs/common';

const prefix='data:image/jpeg;base64,';
const bad=()=>new BadRequestException('Use a small JPEG profile photo');

// The browser crops/re-encodes the image. Treat the result as untrusted:
// accept a bounded baseline JPEG, strip APP/COM metadata, require a
// single bounded frame/scan and exact EOI. Never accept remote URLs or SVG.
// This is a structural envelope check, not a full JPEG decoder.
export function avatarPhoto(value:unknown):string|null{
 if(value===null)return null;
 if(typeof value!=='string'||!value.startsWith(prefix)||value.length>11000)throw bad();
 const encoded=value.slice(prefix.length);
 if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw bad();
 const bytes=Buffer.from(encoded,'base64');
 if(bytes.toString('base64')!==encoded||bytes.length>8192||bytes.length<16||bytes[0]!==0xff||bytes[1]!==0xd8)throw bad();
 const parts:Buffer[]=[bytes.subarray(0,2)];
 let pos=2,frame=false,scan=false;
 while(pos<bytes.length){
  const start=pos;
  if(bytes[pos++]!==0xff||pos>=bytes.length)throw bad();
  const marker=bytes[pos++];
  if(pos+2>bytes.length)throw bad();
  const len=bytes.readUInt16BE(pos),end=pos+len;
  if(len<2||end>bytes.length)throw bad();
  if(marker===0xc0){
   if(frame||len<11||bytes[pos+2]!==8)throw bad();
   const height=bytes.readUInt16BE(pos+3),width=bytes.readUInt16BE(pos+5),components=bytes[pos+7];
   if(width!==96||height!==96||![1,3].includes(components)||len!==8+3*components)throw bad();
   frame=true;
  }else if(marker===0xda){
   if(!frame||scan||len<8)throw bad();
   const components=bytes[pos+2];
   if(![1,3].includes(components)||len!==6+2*components)throw bad();
   parts.push(bytes.subarray(start,end));scan=true;
   let cursor=end;
   while(cursor<bytes.length){
    if(bytes[cursor++]!==0xff)continue;
    while(cursor<bytes.length&&bytes[cursor]===0xff)cursor++;
    if(cursor>=bytes.length)throw bad();
    const next=bytes[cursor++];
    if(next===0||next>=0xd0&&next<=0xd7)continue;
    if(next===0xd9&&cursor===bytes.length){
     parts.push(bytes.subarray(end));
     return prefix+Buffer.concat(parts).toString('base64');
    }
    throw bad();
   }
   throw bad();
  }else if(!(marker===0xdb||marker===0xc4||marker===0xdd||marker===0xfe||marker>=0xe0&&marker<=0xef))throw bad();
  if(!(marker===0xfe||marker>=0xe0&&marker<=0xef))parts.push(bytes.subarray(start,end));
  pos=end;
 }
 throw bad();
}
