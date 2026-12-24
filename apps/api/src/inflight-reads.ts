// Single-flight, not a TTL cache. Only public, read-only results may be
// shared. No retained values, user-specific responses or error caching.
export class InflightReads<K,V>{
 private readonly pending=new Map<K,Promise<V>>();
 constructor(private readonly limit=8){
  if(!Number.isSafeInteger(limit)||limit<1)throw new RangeError('Invalid inflight read limit');
 }
 get size(){return this.pending.size;}
 run(key:K,work:()=>Promise<V>):Promise<V>{
  const existing=this.pending.get(key);if(existing)return existing;
  if(this.pending.size>=this.limit)return Promise.resolve().then(work);
  const flight=Promise.resolve().then(work).finally(()=>{
   if(this.pending.get(key)===flight)this.pending.delete(key);
  });
  this.pending.set(key,flight);return flight;
 }
}
