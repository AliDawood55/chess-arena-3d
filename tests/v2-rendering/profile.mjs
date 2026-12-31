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

const gpu = process.env.ARENA_PROFILE_GPU ?? 'software';
const expected = {intel:/Intel.*Iris.*Xe/i,nvidia:/NVIDIA.*RTX 3050 Ti/i};
assert.ok(['software','intel','nvidia'].includes(gpu), 'Unknown GPU profile');
const hardware = gpu !== 'software';
if(hardware) assert.equal(process.platform,'win32','Hardware profile uses Windows D3D11');
const bounded = (name, fallback, min, max) => {
  const n = Number(process.env[name] ?? fallback);
  assert.ok(Number.isInteger(n) && n >= min && n <= max, name + ' out of range');
  return n;
};
const wheelSamples = bounded('ARENA_PROFILE_WHEELS',25,25,1200);
const reentries = bounded('ARENA_PROFILE_REENTRIES',5,5,50);
const baseline = process.env.ARENA_PROFILE_BASELINE === '1';
const args = hardware
  ? ['--use-angle=d3d11','--disable-software-rasterizer',gpu==='nvidia'?'--force-high-performance-gpu':'--force-low-power-gpu']
  : ['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
const browser=await chromium.launch({...(hardware?{channel:'chrome',headless:true}:{}),args:[...args,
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
      return {renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null,software:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL).includes('SwiftShader'):null,
        ...JSON.parse(host.dataset.royalProfile),...stats};
    });
    if(hardware){
      assert.equal(initial.software,false);
      assert.match(initial.renderer,expected[gpu]);
    }
    const image=createHash('sha256').update(await scene.locator('canvas').screenshot()).digest('hex');
    const memory=[{reentry:0,...await snapshot()}];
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
    if(baseline) assert.ok(cursorDraws>0); else assert.equal(cursorDraws,0);
    assert.equal(idleDraws,0);
    assert.match(await page.textContent('#square-info'),/e2/);
    const frames=await scene.locator('canvas').evaluate(async (canvas,wheelSamples)=>{
      const samples=[];
      const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      let last=await tick();
      for(let i=0;i<wheelSamples;i++){
        const before=stats.draws;
        canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:i%2?-60:60,cancelable:true}));
        const now=await tick();
        samples.push({ms:now-last,draws:stats.draws-before});
        last=now;
      }
      return samples;
    },wheelSamples);
    await settle();
    assert.ok(frames.some(f=>f.draws>0));
    for(const key of ['Enter','ArrowUp','ArrowUp','Enter'])await page.keyboard.press(key);
    await page.waitForSelector('#scene[data-motion=idle]');
    assert.equal(await scene.getAttribute('data-last-move'),'e2e4');
    assert.equal(api,calls);
    page.on('dialog',d=>d.accept());
    for(let i=1;i<=reentries;i++){
      await page.click('#back-lobby');
      await page.waitForFunction(()=>document.querySelector('#scene canvas').width===1);
      await enter();
      if(i===1||i%5===0||i===reentries)memory.push({reentry:i,...await snapshot()});
    }
    assert.equal(models,14);
    assert.equal(api,2);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({environment:{gpu,browser:browser.version(),node:process.version,platform:process.platform,wheelSamples,reentries,baseline},initial,image,memory,idleDraws,cursorDraws,frames,api,models}));
  }finally{site.close();}
}finally{await browser.close();}
