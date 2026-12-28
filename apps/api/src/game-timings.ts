import {performance} from 'node:perf_hooks';

// Explicitly scoped to one API instance. No player, room, URL or trace labels.
const stages=['admission','pool','lock_query','history','replay','rules','commit','queue','delivery'] as const;
type Stage=typeof stages[number];
const bounds=[.0001,.0005,.001,.005,.01,.025,.05,.1,.25,.5,1,2,5,10];
const active=new WeakMap<object,GameTimings>();
const admissions=new WeakMap<object,()=>void>();
export const gameTimings=(db:object)=>active.get(db);
export function enableTimings(db:object){
 const timings=new GameTimings();
 active.set(db,timings);
 return timings;
}
export function disableTimings(db:object){active.delete(db);}
export function admitted(req:object){
 const finish=admissions.get(req);
 admissions.delete(req);
 finish?.();
}

export class GameTimings {
 private readonly data=new Map(stages.map(name=>[name,{count:0,sum:0,buckets:bounds.map(()=>0)}]));
 private rows=0;
 private bytes=0;
 private hits=0;
 private misses=0;
 private dropped=0;
 constructor(private readonly clock:()=>number=()=>performance.now()){}

 // Start and finish are best effort. A clock or aggregation fault must
 // neither escape into the caller nor hide a transaction exception.
 start(stage:Stage){
  try{
   const start=this.clock();
   return ()=>{
    try{
     const seconds=(this.clock()-start)/1000;
     const series=this.data.get(stage);
     if(!series||!Number.isFinite(seconds)||seconds<0){this.dropped++;return;}
     series.count++;
     series.sum+=seconds;
     for(let i=0;i<bounds.length;i++)if(seconds<=bounds[i])series.buckets[i]++;
    }catch{this.dropped++;}
   };
  }catch{this.dropped++;return undefined;}
 }
 admission(req:object){
  const end=this.start('admission');
  if(end)admissions.set(req,end);
 }
 history(moves:readonly object[]){
  try{
   // Comparable logical payload size, not PostgreSQL wire bytes.
   const bytes=Buffer.byteLength(JSON.stringify(moves));
   this.rows+=moves.length;
   this.bytes+=bytes;
  }catch{this.dropped++;}
 }
 cache(hit:boolean){if(hit)this.hits++;else this.misses++;}
 snapshot(){
  const lines=['# HELP arena_game_stage_seconds Server spans including unsuccessful attempts where the stage ended.',
   '# TYPE arena_game_stage_seconds histogram'];
  for(const [stage,s] of this.data){
   const label='stage="'+stage+'"';
   for(let i=0;i<bounds.length;i++)lines.push('arena_game_stage_seconds_bucket{'+label+',le="'+bounds[i]+'"} '+s.buckets[i]);
   lines.push('arena_game_stage_seconds_bucket{'+label+',le="+Inf"} '+s.count,
    'arena_game_stage_seconds_count{'+label+'} '+s.count,
    'arena_game_stage_seconds_sum{'+label+'} '+s.sum);
  }
  const counter=(name:string,value:number)=>lines.push('# TYPE '+name+' counter',name+' '+value);
  counter('arena_game_history_rows_total',this.rows);
  counter('arena_game_history_json_bytes_total',this.bytes);
  counter('arena_game_replay_hits_total',this.hits);
  counter('arena_game_replay_misses_total',this.misses);
  counter('arena_game_measurement_errors_total',this.dropped);
  const cpu=process.cpuUsage();
  counter('arena_game_process_cpu_seconds_total',(cpu.user+cpu.system)/1e6);
  return lines.join('\n')+'\n';
 }
}
