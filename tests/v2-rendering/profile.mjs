// Run against a renderer-profile build. Only local V2-01B fixtures are served.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chromium} from '@playwright/test';
import {startSite} from '../v2-browser/server.mjs';

function observe(){
  localStorage.setItem('arena.preferences.v1',JSON.stringify({language:'en',view:'3d',mute:true}));
  const stats=window.stats={draws:0,uploads:0,uploadBytes:0,buffers:0,textures:0,compileCalls:0,compileMs:0,long:[]};
  new PerformanceObserver(list=>stats.long.push(...list.getEntries().map(e=>e.duration)))
    .observe({type:'longtask',buffered:true});
  const proto=WebGL2RenderingContext.prototype;
  for(const name of ['bufferData','createBuffer','deleteBuffer','createTexture','deleteTexture',
    'compileShader','linkProgram','drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']){
    const original=proto[name];
    proto[name]=function(...args){
      if(name.startsWith('draw'))stats.draws++;
      if(name==='bufferData'){
        stats.uploads++;
        stats.uploadBytes+=args[1]?.byteLength??args[1]??0;
      }
      if(name.endsWith('Texture')||name.endsWith('Buffer')){
        stats[name.endsWith('Texture')?'textures':'buffers']+=name.startsWith('create')?1:-1;
      }
      if(name==='compileShader'||name==='linkProgram'){
        const start=performance.now();
        const result=original.apply(this,args);
        stats.compileCalls++;
        stats.compileMs+=performance.now()-start;
        return result;
      }
      return original.apply(this,args);
    };
  }
}

const browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server']});
try{
  const site=await startSite();
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
    const cdp=await page.context().newCDPSession(page);
    const errors=[];
    let api=0,models=0;
    page.on('pageerror',e=>errors.push(e.name));
    page.on('request',r=>{
      const path=new URL(r.url()).pathname;
      if(path.startsWith('/api/'))api++;
      if(path.endsWith('.glb'))models++;
    });
    await page.addInitScript(observe);
    await page.goto(site.origin);
    const scene=page.locator('#scene');
    const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const enter=async()=>{
      await page.click('#play-local');
      await page.waitForSelector('#scene[data-assets=royal] canvas',{timeout:45000});
      await settle();
    };
    const snapshot=async()=>{
      await cdp.send('HeapProfiler.collectGarbage');
      const {usedSize,backingStorageSize}=await cdp.send('Runtime.getHeapUsage');
      return {usedSize,backingStorageSize,...await page.evaluate(()=>({buffers:stats.buffers,textures:stats.textures}))};
    };
    await enter();
    const initial=await scene.evaluate(host=>{
      const gl=host.querySelector('canvas').getContext('webgl2');
      const ext=gl.getExtension('WEBGL_debug_renderer_info');
      return {software:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL).includes('SwiftShader'):null,
        ...JSON.parse(host.dataset.royalProfile),...stats};
    });
    const image=createHash('sha256').update(await scene.locator('canvas').screenshot()).digest('hex');
    const memory=[await snapshot()];
    const draws=()=>page.evaluate(()=>stats.draws);
    const before=await draws();
    await page.waitForTimeout(500);
    const idleDraws=await draws()-before;
    const calls=api;
    await scene.focus();
    await settle();
    const start=await draws();
    for(let i=0;i<4;i++){
      await page.keyboard.press(i%2?'ArrowDown':'ArrowUp');
      await settle();
    }
    const cursorDraws=await draws()-start;
    assert.equal(cursorDraws,0);
    assert.equal(idleDraws,0);
    assert.match(await page.textContent('#square-info'),/e2/);
    const frames=await scene.locator('canvas').evaluate(async canvas=>{
      const samples=[];
      const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      let last=await tick();
      for(let i=0;i<25;i++){
        const before=stats.draws;
        canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:i%2?-60:60,cancelable:true}));
        const now=await tick();
        samples.push({ms:now-last,draws:stats.draws-before});
        last=now;
      }
      return samples;
    });
    await settle();
    assert.ok(frames.some(f=>f.draws>0));
    for(const key of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
    await page.waitForSelector('#scene[data-motion=idle]');
    assert.equal(await scene.getAttribute('data-last-move'),'e2e4');
    assert.equal(api,calls);
    page.on('dialog',d=>d.accept());
    for(let i=1;i<=5;i++){
      await page.click('#back-lobby');
      await page.waitForFunction(()=>document.querySelector('#scene canvas').width===1);
      await enter();
      if(i===1||i===5)memory.push(await snapshot());
    }
    assert.equal(models,14);
    assert.equal(api,2);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({initial,image,memory,idleDraws,cursorDraws,frames,api,models}));
  }finally{site.close();}
}finally{await browser.close();}
