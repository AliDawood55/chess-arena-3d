// Compute changes only between two server-confirmed snapshots in the same
// signed-in session. A first load or a repeated response is not a new reward.
export function rewardChange(previous,next){
 if(!previous||!next)return null;
 const before=new Set(previous.boards.filter(b=>b.unlocked).map(b=>b.id));
 const unlocked=next.boards.filter(b=>b.unlocked&&!before.has(b.id));
 const xp=Math.max(0,next.xp-previous.xp);
 if(!xp&&!unlocked.length)return null;
 return {xp,unlocked,level:next.level};
}
export function levelProgress(data){
 const size=data.xpPerLevel;
 return {current:data.xp%size,max:size,remaining:size-data.xp%size};
}
