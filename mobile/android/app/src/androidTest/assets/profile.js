(() => {
  const prefs = name => document.querySelector('[name=' + name + ']');
  const change = (name,value) => {
    const select=prefs(name);
    select.value=value;
    select.dispatchEvent(new Event('input',{bubbles:true}));
  };
  const stats=window.arenaStats={};
  const scene=document.getElementById('scene');
  const gl=WebGL2RenderingContext.prototype;
  const startPage=performance.getEntriesByType('navigation')[0];
  stats.domReadyMs=Math.round(startPage.domContentLoadedEventEnd);
  stats.pageLoadMs=Math.round(startPage.loadEventEnd);
  const timings=stats.calls={};
  const hooks=[];
  function monitor(proto,key){
    const original=proto[key];
    const metric=timings[key]={count:0,totalMs:0,maxMs:0};
    proto[key]=function(...args){
      const t=performance.now();
      try{return original.apply(this,args);}
      finally{
        const ms=performance.now()-t;
        metric.count++;
        metric.totalMs=Math.round((metric.totalMs+ms)*100)/100;
        metric.maxMs=Math.max(metric.maxMs,Math.round(ms));
      }
    };
    hooks.push(()=>{proto[key]=original;});
  }
  monitor(HTMLCanvasElement.prototype,'getContext');
  for(const key of ['compileShader','linkProgram','getProgramParameter','bufferData'])monitor(gl,key);
  const parse=JSON.parse;
  stats.gltfJSON={count:0,totalMs:0};
  JSON.parse=function(input,...rest){
    const t=performance.now();
    const result=parse.call(this,input,...rest);
    if(result?.asset?.version==='2.0' && Array.isArray(result.meshes)){
      stats.gltfJSON.count++;
      stats.gltfJSON.totalMs=Math.round((stats.gltfJSON.totalMs+performance.now()-t)*100)/100;
    }
    return result;
  };
  hooks.push(()=>{JSON.parse=parse;});
  const clear=gl.clear;
  let frames=0;
  gl.clear=function(mask){
    if (this.canvas.parentElement===scene && !this.getParameter(this.FRAMEBUFFER_BINDING)) frames++;
    return clear.call(this,mask);
  };
  const raf=()=>new Promise(requestAnimationFrame);
  async function wait(ready) {
    const start=performance.now();
    while (!ready()) {
      if(performance.now()-start>60000)throw Error('not ready');
      await raf();
    }
    await raf();
    await raf();
    return Math.round(performance.now()-start);
  }
  async function run(){
    change('quality','auto');
    change('view','2d');
    document.getElementById('play-local').click();
    stats.firstFlatMs=await wait(()=>document.getElementById('flat-grid').offsetWidth);
    const start=performance.now();
    let last=start,maxGap=0;
    const mark=()=>{const now=performance.now();maxGap=Math.max(maxGap,now-last);last=now;};
    change('view','3d');
    for(const square of ['e2','e4']) document.querySelector('[data-square='+square+']').click();
    if(!document.getElementById('moves').textContent.includes('e4'))throw Error('Flat input lost');
    await wait(()=>{mark();return scene.dataset.assets==='royal' && frames>0;});
    stats.loadMs=Math.round(performance.now()-start);
    stats.maxStartupGapMs=Math.round(maxGap);
    const resources=performance.getEntriesByType('resource').filter(x=>x.name.endsWith('.glb'));
    stats.glbs=resources.length;
    stats.lastGLBms=Math.round(Math.max(0,...resources.map(x=>x.responseEnd-start)));
    stats.buffer=[scene.querySelector('canvas').width,scene.querySelector('canvas').height];
    const idle=frames;
    await new Promise(resolve=>setTimeout(resolve,1500));
    stats.idleClears=frames-idle;
    scene.focus();
    const from=performance.now(),base=frames;
    let right=true;
    do {
      scene.dispatchEvent(new KeyboardEvent('keydown',{key:right?'ArrowRight':'ArrowLeft',bubbles:true}));
      right=!right;
      await raf();
    }while(performance.now()-from<4000);
    stats.redraws=frames-base;
    stats.redrawHz=+(stats.redraws*1000/(performance.now()-from)).toFixed(2);
    change('view','2d');
    stats.toFlatMs=await wait(()=>document.getElementById('flat-grid').offsetWidth);
    change('view','3d');
    stats.warmMs=await wait(()=>scene.offsetWidth && scene.dataset.assets==='royal');
    stats.royal=JSON.parse(scene.dataset.royalProfile||'{}');
    stats.done=true;
  }
  run().catch(()=>stats.failed=true).finally(()=>{ gl.clear=clear;hooks.forEach(restore=>restore()); });
  return true;
})()
