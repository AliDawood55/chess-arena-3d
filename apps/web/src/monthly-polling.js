// Bounded read-only refresh policy; no mutation retries.
export function monthlyPollDelay(failures=0,random=Math.random()){
 const n=Math.min(3,Math.max(0,Math.floor(Number.isFinite(failures)?failures:0)));
 return Math.min(30000,5000*2**n)+Math.floor(Math.max(0,Math.min(1,random))*500);
}
