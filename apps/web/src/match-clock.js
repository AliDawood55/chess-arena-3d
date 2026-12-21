// Local display estimate only. A zero reading never changes the result.
export function estimateClock(clock,elapsedMs){
 if(!clock)return null;
 const elapsed=Number.isFinite(elapsedMs)?Math.max(0,elapsedMs):0;
 return {...clock,whiteMs:Math.max(0,clock.whiteMs-(clock.running==='w'?elapsed:0)),blackMs:Math.max(0,clock.blackMs-(clock.running==='b'?elapsed:0))};
}
export function formatClock(ms){
 const seconds=Math.ceil(Math.max(0,ms)/1000);
 return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
