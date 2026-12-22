import {readFileSync} from 'node:fs';

console.log('| Layout | Activity | 2D | Cold 3D | Warm 3D | Back to flat | Max gap | Redraw Hz | PSS MiB | Parse | First Royal CPU | Environment |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for(const layout of ['portrait','landscape','tablet']){
 const samples=Array.from({length:5},(_,i)=>{
  const data=readFileSync('.tools/'+layout+'-'+(i+1)+'.log');
  const log=data.toString(data[0]===255?'utf16le':'utf8');
  if(!log.includes('OK (1 test)'))throw Error('Incomplete profile');
  const p=JSON.parse(log.match(/RoyalProfile (.+)/)[1]);
  if(p.glbs!==14||!p.royal.drawCalls||p.failed)throw Error('No Royal renderer');
  return [p.activityReadyMs,p.firstFlatMs,p.loadMs,p.warmMs,p.toFlatMs,p.maxStartupGapMs,p.redrawHz,
          +(p.pssKiB/1024).toFixed(1),Math.round(p.royal.parseMs),Math.round(p.royal.royalRenderCpuMs),Math.round(p.royal.environmentMs)];
 });
 for(const [i,sample] of samples.entries())console.log('| '+layout+' '+(i+1)+' | '+sample.join(' | ')+' |');
 const medians=samples[0].map((_,i)=>samples.map(row=>row[i]).sort((a,b)=>a-b)[2]);
 console.log('| **'+layout+' median** | '+medians.join(' | ')+' |');
}
