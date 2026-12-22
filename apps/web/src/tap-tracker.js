// Track the identity of a tap, not just its final coordinates. A drag
// returning to its origin or a two-finger pinch must never select a square.
export function createTapTracker(){
 const pointers=new Set();
 let candidate=null;
 function distance(event){
  return Math.hypot(event.clientX-candidate.x,event.clientY-candidate.y);
 }
 return {
  start(event,wasMoving=false){
   pointers.add(event.pointerId);
   candidate=pointers.size===1&&event.isPrimary&&event.button===0?{
    id:event.pointerId,x:event.clientX,y:event.clientY,threshold:event.pointerType==='touch'?10:6,wasMoving
   }:null;
  },
  move(event){
   if(candidate&&candidate.id===event.pointerId&&distance(event)>candidate.threshold)candidate=null;
  },
  end(event){
   pointers.delete(event.pointerId);
   const result=candidate&&candidate.id===event.pointerId&&event.isPrimary&&pointers.size===0&&distance(event)<=candidate.threshold?candidate:null;
   candidate=null;return result;
  },
  cancel(event){if(event)pointers.delete(event.pointerId);candidate=null;},
  reset(){pointers.clear();candidate=null;}
 };
}
