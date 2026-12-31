// First-frame shader queries can stall the main thread behind PMREM.
// Poll once per scheduled frame, never wait on the GPU. Slow downloads
// must still get the procedural board even if the driver never signals.
export function startupFence(gl,now=()=>performance.now()){
 let sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
 const deadline=now()+150;
 function release(){
  if(sync)gl.deleteSync(sync);
  sync=null;
 }
 return {
  release,
  defer(){
   if(!sync)return false;
   if(now()<deadline&&gl.clientWaitSync(sync,0,0)===gl.TIMEOUT_EXPIRED)return true;
   release();
   return false;
  }
 };
}
