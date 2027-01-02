import {t,pieceLabel,isolate} from './i18n.js';
import {createPhysicalClock} from './physical-clock.js';
import {annotations,inscriptions} from './annotations.js';
import {preferences} from './preferences.js';
import {graphicsProfile} from './mobile-quality.js';
import {shareTileGeometry} from './asset-geometry.js';
import {startupFence} from './render-startup.js';
import {buildFallbackTemplates,loadRoyalAssets,disposeRoyalRoots} from './royal-assets.js';
import {validPack} from './shop-packs.js';
import {loadShopModels} from './shop-models.js';
import {createTapTracker} from './tap-tracker.js';
import {DEFAULT_BOARD,validBoard} from './board-themes.js';
import {cue} from './audio.js';
import { frameBoard,playerOrbitLimits } from './framing.js';
import {capturedPieces,captureSlot,sampleCapture,markCaptured,TRAY_SCALE,TRAY_CENTER,TRAY_WIDTH,TRAY_LENGTH} from './captured-pieces.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BOARD_Y, checkedKing, MAX_CATCH_UP, boardKey, planTransitions, sampleMotion, squarePosition as pos } from './motion.js';
const FILES='abcdefgh';
const mesh=(geometry,material,x,y,z)=>{const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;return m;};
// Lightweight fallback used while the GLBs load or when the collection is unavailable.
const profiles={p:[[.25,0],[.30,.07],[.23,.16],[.13,.38],[.17,.43]],r:[[.32,0],[.36,.08],[.25,.18],[.22,.48],[.32,.53],[.32,.65]],n:[[.3,0],[.34,.08],[.23,.17],[.19,.43],[.22,.56]],b:[[.31,0],[.34,.08],[.24,.18],[.12,.5],[.20,.54],[.20,.59]],q:[[.34,0],[.38,.08],[.26,.18],[.13,.66],[.26,.73],[.29,.83]],k:[[.34,0],[.38,.08],[.27,.18],[.15,.69],[.24,.76],[.24,.83]]};
function makePiece(type,material){
 const g=new THREE.Group();
 const profile=profiles[type];
 const points=[[0,0],...profile,[0,profile.at(-1)[1]]].map(([x,y])=>new THREE.Vector2(x,y));
 g.add(mesh(new THREE.LatheGeometry(points,32),material,0,0,0));
 const sphere=(r,x,y,z)=>g.add(mesh(new THREE.SphereGeometry(r,24,16),material,x,y,z));
 if(type==='p')sphere(.19,0,.56,0);
 if(type==='r')for(let i=0;i<6;i++){let a=i*Math.PI/3;const m=mesh(new THREE.BoxGeometry(.16,.16,.16),material,.25*Math.cos(a),.70,.25*Math.sin(a));m.rotation.y=-a;g.add(m);}
 if(type==='n'){
   const neck=mesh(new THREE.BoxGeometry(.27,.49,.26),material,0,.65,.035);neck.rotation.x=-.20;g.add(neck);
   const head=mesh(new THREE.BoxGeometry(.28,.23,.43),material,0,.86,-.1);head.rotation.x=.24;g.add(head);
   for(const x of [-.09,.09])g.add(mesh(new THREE.ConeGeometry(.07,.22,4),material,x,1.02,.04));
 }
 if(type==='b'){const cap=mesh(new THREE.SphereGeometry(.20,24,16),material,0,.74,0);cap.scale.y=1.35;g.add(cap);sphere(.063,0,1.00,0);}
 if(type==='q'){for(let i=0;i<8;i++){const a=i*Math.PI/4;sphere(.065,.235*Math.cos(a),.89,.235*Math.sin(a));}sphere(.11,0,.91,0);}
 if(type==='k'){g.add(mesh(new THREE.BoxGeometry(.11,.32,.12),material,0,.99,0),mesh(new THREE.BoxGeometry(.31,.10,.12),material,0,1.04,0));}
 return g;
}
// Project diffused window light onto the court without a second shadow pass.
function windowLight(){
 const panes=document.createElement('canvas');
 panes.width=panes.height=512;
 const ctx=panes.getContext('2d');
 ctx.fillStyle='black';
 ctx.fillRect(0,0,512,512);
 ctx.filter='blur(4px)';
 ctx.fillStyle='white';
 ctx.translate(256,256);
 ctx.rotate(-.38);
 for(let x=-224;x<220;x+=112){
  for(let y=-190;y<180;y+=74){
   ctx.fillRect(x,y,33,65);
   ctx.fillRect(x+40,y,33,65);
  }
 }
 const beam=new THREE.SpotLight(0xffe2b3,1300,48,.62,.42);
 beam.position.set(10,13,5);
 beam.target.position.set(-1,0,-5);
 beam.map=new THREE.CanvasTexture(panes);
 return beam;
}

const royalBase=import.meta.env.BASE_URL+'models/royal/';
function fetchRoyal(loader,signal){
 return loadRoyalAssets({base:royalBase,parse:async(buffer,base)=>(await loader.parseAsync(buffer,base)).scene,signal});
}
// Native startup stages CPU-side GLB roots while the flat board is playable.
// No WebGL context, PMREM environment or shadow rendering is created yet.
export async function prepareRoyalBoard(){
 const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),180000);
 try{
  const result=await fetchRoyal(new GLTFLoader(),controller.signal);
  return {result,dispose:()=>disposeRoyalRoots(result.assets.map(([,root])=>root))};
 }catch(error){return {error};}
 finally{clearTimeout(deadline);}
}
export function createBoard(host,onSquare,onContextLost=()=>{},prepared=null){
 let black=false,hallRoot,clock,playerView=false;
 let cameraTurn=null,queuedSide=null,canAnimateTurn=false;
 const up=new THREE.Vector3(0,1,0);
 const startup=performance.now(),profileAssets=import.meta.env.DEV||['renderer-profile','native-bridge-test'].includes(import.meta.env.MODE);
 const assetProfile={};let royalFrameRecorded=false;
 const publishAssetProfile=()=>{if(profileAssets)host.dataset.royalProfile=JSON.stringify(assetProfile);};
 const overlay=annotations(host),print=inscriptions();
 host.dataset.orientation='w';host.dataset.cameraMotion='idle';
 const fallbackResources=new Set();
 const scene=new THREE.Scene();scene.background=new THREE.Color('#fff1db');scene.fog=new THREE.Fog('#fff1db',23,55);
 const camera=new THREE.PerspectiveCamera(34,1,.1,100);const initialFrame=frameBoard(camera,Math.max(1,host.clientWidth),Math.max(1,host.clientHeight));
 const renderer=new THREE.WebGLRenderer({antialias:true});renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFShadowMap;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=.81;host.append(renderer.domElement);
 // The directional light is fixed in world space. Orbiting the camera does
 // not change its shadow map. Refresh it only when shadow casters/materials
 // or the lighting configuration change.
 renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
 let contactsDirty=true,contextLost=false;
 // Development-only counters measure work requested, not GPU timing/FPS.
 const metrics={frames:0,shadowUpdates:0,contactUpdates:0,rebuilds:0};
 function invalidateShadows(){renderer.shadowMap.needsUpdate=true;}
 function invalidateGeometry(){contactsDirty=true;invalidateShadows();}
 // A slow software GPU can spend seconds in synchronous reflection
 // generation. Do not start a network deadline during this blocking work.
 host.dataset.assets='loading';
 const royalLoader=new GLTFLoader();
 const environmentStart=performance.now();
 const pmrem=new THREE.PMREMGenerator(renderer);const studio=new RoomEnvironment();
 const reflection=pmrem.fromScene(studio,.04);scene.environment=reflection.texture;scene.environmentIntensity=.48;studio.dispose();pmrem.dispose();
 if(profileAssets){assetProfile.environmentMs=performance.now()-environmentStart;publishAssetProfile();}
 // Native startup already has the final assets or an explicit fallback.
 const startupWork=prepared?null:startupFence(renderer.getContext());
const assetStatus=document.getElementById('asset-status');
 const showAssets=(value,message)=>{host.dataset.assets=value;const loading=document.getElementById('loading');if(loading)loading.hidden=true;if(assetStatus)assetStatus.textContent=t(message);};
 const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,.44,0);controls.enablePan=false;controls.enableDamping=true;Object.assign(controls,playerOrbitLimits(false,false,initialFrame.distance,initialFrame.pitch));controls.update();controls.saveState();
 scene.add(new THREE.HemisphereLight(0xfff7ed,0xffd8ab,.69));
 const key=new THREE.DirectionalLight(0xffe7c8,3.2);key.position.set(-8,10,-4);key.castShadow=true;const resolution=matchMedia('(pointer:coarse)').matches?1024:2048;key.shadow.mapSize.set(resolution,resolution);key.shadow.radius=1.65;Object.assign(key.shadow.camera,{left:-10,right:10,top:12,bottom:-8,near:.1,far:34});key.shadow.bias=-.00025;key.shadow.normalBias=.012;scene.add(key);
 const daylight=windowLight();
 scene.add(daylight,daylight.target);
 const fill=new THREE.DirectionalLight(0xe2eeff,.8);fill.position.set(7,5,-4);scene.add(fill);
 const mat=(color,metalness=.12,roughness=.42)=>new THREE.MeshStandardMaterial({color,metalness,roughness});
 const dark=mat('#24242b'),light=mat('#c6a980'),rim=mat('#211e23',.15),gold=mat('#b78b46',.65,.32),floor=mat('#f5e2c9',.05,.75);
 const fallbackBoard=new THREE.Group();scene.add(fallbackBoard,print.group);
 const fallbackPlinth=mesh(new THREE.BoxGeometry(8.7,.33,8.7),rim,0,-.20,0),fallbackTrim=mesh(new THREE.BoxGeometry(8.43,.045,8.43),gold,0,-.015,0);
 fallbackBoard.add(fallbackPlinth,fallbackTrim);
 fallbackBoard.add(mesh(new THREE.BoxGeometry(80,.12,80),floor,0,-.85,0));
 const squares=new Map(),baseMaterials=new Map(),targets=[];
 const geom=new THREE.BoxGeometry(.993,.09,.993);
 for(let r=1;r<=8;r++)for(let f=0;f<8;f++){const square=FILES[f]+r;const [x,z]=pos(square);const obj=mesh(geom,((f+r)%2===0?light:dark),x,.055,z);obj.userData.square=square;squares.set(square,obj);baseMaterials.set(square,obj.material);targets.push(obj);fallbackBoard.add(obj);}
 const originalSquares=new Map(baseMaterials),frameMaterials=new Map([[fallbackPlinth,{original:rim,trim:false}],[fallbackTrim,{original:gold,trim:true}]]);
 const skinLight=mat('#ffffff',.06,.4),skinDark=mat('#ffffff',.06,.4),skinFrame=mat('#ffffff',.52,.35);
 let theme=DEFAULT_BOARD;host.dataset.boardTheme=theme.id;
 const grains=new Map();
 function grain(finish){
  if(grains.has(finish))return grains.get(finish);
  // A tiny deterministic greyscale material texture, not a new asset download.
  const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');
  const image=ctx.createImageData(128,128);
  for(let y=0;y<128;y++)for(let x=0;x<128;x++){
   const noise=Math.sin(x*.71+y*1.43+Math.sin(x*.19-y*.31)*3);
   const wave=finish==='wood'?Math.sin(y*.56+Math.sin(x*.042)*1.2):
     finish==='marble'?Math.sin((x+y)*.09+Math.sin(y*.13)*2):noise;
   const tone=Math.round(244+(finish==='wood'?7:finish==='marble'?5:3)*wave+2*noise);
   const i=(y*128+x)*4;image.data[i]=image.data[i+1]=image.data[i+2]=tone;image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  const texture=new THREE.CanvasTexture(c);texture.colorSpace=THREE.SRGBColorSpace;
  grains.set(finish,texture);return texture;
 }
 function restoreOriginals(){
  for(const [square,obj] of squares)obj.material=originalSquares.get(square);
  for(const [obj,info] of frameMaterials)obj.material=info.original;
 }
 function applyTheme(){
  const original=theme.id===DEFAULT_BOARD.id;
  if(!original){
   const texture=grain(theme.finish);
   for(const [material,color] of [[skinLight,theme.light],[skinDark,theme.dark]]){
    material.color.set(color);material.roughness=theme.roughness;
    if(material.map!==texture){material.map=texture;material.needsUpdate=true;}
   }
   skinFrame.color.set(theme.frame);
  }
  for(const [square,obj] of squares){
   const lightSquare=(FILES.indexOf(square[0])+Number(square[1]))%2===0;
   const material=original?originalSquares.get(square):lightSquare?skinLight:skinDark;
   baseMaterials.set(square,material);obj.material=material;
  }
  for(const [obj,info] of frameMaterials)obj.material=original?info.original:info.trim?skinFrame:skinDark;
  host.dataset.boardTheme=theme.id;
  invalidateShadows();
  if(last)highlight(last.selected,last.legal,true);else requestFrame();
 }
 function setTheme(next){
  const chosen=validBoard(next)&&next.unlocked?next:DEFAULT_BOARD;
  if(theme.id===chosen.id)return;
  theme=chosen;applyTheme();
 }
 const pieces=new THREE.Group();scene.add(pieces);
 // Physical side trays are outside the legal board and never raycast targets.
 const trays=new THREE.Group(),trayPieces=new THREE.Group();scene.add(trays);trays.add(trayPieces);
 const trayBase=mat('#68543f',.12,.48),trayIvory=mat('#efe1c6',.08,.42),trayDark=mat('#574a40',.08,.42);
 for(const side of [-1,1]){
  const x=side*TRAY_CENTER;
  trays.add(mesh(new THREE.BoxGeometry(TRAY_WIDTH,.45,TRAY_LENGTH),trayBase,x,-.17,0));
  trays.add(mesh(new THREE.BoxGeometry(TRAY_WIDTH,.045,TRAY_LENGTH),gold,x,.061,0));
  trays.add(mesh(new THREE.BoxGeometry(TRAY_WIDTH-.12,.028,TRAY_LENGTH-.12),side===1?trayDark:trayIvory,x,BOARD_Y-.014,0));
 }
 let visibleCaptures={w:[],b:[]};markCaptured(host,visibleCaptures);
 function rebuildCaptured(){
  trayPieces.clear();
  for(const color of ['w','b'])visibleCaptures[color].forEach((type,index)=>{
   const root=activeModels()[color+type].clone(),slot=captureSlot(color,index);
   root.position.set(slot.x,slot.y,slot.z);root.scale.setScalar(TRAY_SCALE);
   root.rotation.y=(color==='b'?Math.PI:0)-(black?Math.PI:0);
   trayPieces.add(root);
  });
  markCaptured(host,visibleCaptures);
  invalidateShadows();
 }
 // One instanced contact shadow per base. Keep it on the stone during jumps.
 const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
 const ctx=canvas.getContext('2d'),gradient=ctx.createRadialGradient(32,32,0,32,32,32);
 gradient.addColorStop(0,'#301608cf');
 gradient.addColorStop(.55,'#30160891');
 gradient.addColorStop(1,'#30160800');
 ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64);
 const contacts=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2),
   new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(canvas),transparent:true,depthWrite:false}),32);
 contacts.frustumCulled=false;
 scene.add(contacts);
 const stamp=new THREE.Matrix4();
 function updateContacts(){
  let i=0;
  for(const root of pieces.children){
   if(i>=32||!root.scale.x||Math.abs(root.position.x)>4||Math.abs(root.position.z)>4)continue;
   const {x,y,z}=root.position;
   const size=root.scale.x*Math.max(0,1-(y-BOARD_Y));
   contacts.setMatrixAt(i++,stamp.makeScale(size,1,size).setPosition(x,.101,z));
  }
  contacts.count=i;contacts.instanceMatrix.needsUpdate=true;
 }
 const materials={w:mat('#f2d7aa',.25,.32),b:mat('#30313b',.45,.29)};
 const models=buildFallbackTemplates(makePiece,materials);
 let shopModels=null,shopDecor=null,shopId=null,shopRequest=null,shopStatus="";
 const activeModels=()=>shopModels||models;
 const selectedMat=mat('#f1bc45',.13,.45);
 const originMat=mat('#cf9d55',.1,.5),destinationMat=mat('#efc374',.12,.45),checkMat=mat('#bf4834',.08,.5);
 // Keyboard and pointer input share the same legal-move handler.
 const names={p:'pawn',n:'knight',b:'bishop',r:'rook',q:'queen',k:'king'};
 let cursor='e2',keyboardFocus=false;
 function showCursor(){
  const info=document.getElementById('square-info');
  const focused=document.activeElement===host&&keyboardFocus;
  overlay.focus(focused?cursor:null);
  if(info){
   const piece=last?.board.flat().find(p=>p?.square===cursor);
   const warning=!activeMotion&&last?.checked===cursor?t(last.history.at(-1).san.endsWith('#')?'Checkmate':'Check'):'';
   const label=pieceLabel(piece?.color,names[piece?.type])+(warning?' · '+warning:'');
   const hint=last?.selected===cursor?' · '+t('selected'):last?.legal.includes(cursor)?' · '+t('legal move'):'';
   info.textContent=focused?isolate(cursor)+' · '+label+hint:'';
  }
  // Keyboard focus is a DOM overlay. Camera, highlights and motion
  // independently invalidate the WebGL frame when the scene changes.
  overlay.draw(camera);
 }
 // The first keydown after a programmatic focus can precede Chromium's
 // :focus-visible style update. Track actual board keyboard input explicitly.
 host.addEventListener('focus',()=>{keyboardFocus=host.matches(':focus-visible');showCursor();});
 host.addEventListener('blur',()=>{keyboardFocus=false;showCursor();});
 host.addEventListener('pointerdown',()=>{keyboardFocus=false;showCursor();});
 host.addEventListener('keydown',event=>{
  const step=black?-1:1;
  const delta={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,step],ArrowDown:[0,-step]}[event.key];
  if(!delta&&!['Enter',' ','Escape'].includes(event.key))return;
  event.preventDefault();
  keyboardFocus=true;
  if(motionBusy()){showCursor();return;}
  if(delta){
   const file=THREE.MathUtils.clamp(FILES.indexOf(cursor[0])+delta[0],0,7);
   cursor=FILES[file]+THREE.MathUtils.clamp(Number(cursor[1])+delta[1],1,8);
  }else if(event.key==='Escape'){
   if(last?.selected)onSquare(last.selected);
  }else if(!event.repeat)onSquare(cursor);
  showCursor();
 });
 const ray=new THREE.Raycaster(),pointer=new THREE.Vector2(),tap=createTapTracker();
 renderer.domElement.addEventListener('pointermove',e=>tap.move(e));
 renderer.domElement.addEventListener('pointerdown',e=>tap.start(e,motionBusy()));
 renderer.domElement.addEventListener('pointercancel',e=>tap.cancel(e));
 window.addEventListener('blur',()=>tap.reset());
 renderer.domElement.addEventListener('pointerup',e=>{
  const hitTap=tap.end(e);
  if(!hitTap||cameraTurn)return;
  const {wasMoving}=hitTap;
  const rect=renderer.domElement.getBoundingClientRect();
  pointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
  ray.setFromCamera(pointer,camera);
  // A pointer event may precede the first frame after a GLB swap.
  pieces.updateMatrixWorld(true);
  const hits=ray.intersectObjects(pieces.children,true);
  if(clock?.root.visible){
    const hit=clock.hit(ray);
    if(hit&&hit.distance<(hits[0]?.distance??Infinity)){
      const side=hit.object.userData.side;
      if(side)document.getElementById(side==='w'?'white-clock-box':'black-clock-box').click();
      return;
    }
  }
  if(motionBusy()||wasMoving)return;
  const tile=ray.intersectObjects(targets,false)[0]?.object.userData.square;
  // A tall crown can obscure the pawn behind it. Prefer the hit whose
  // projected body is closest to the pointer, including on touch screens.
  const candidates=new Set();
  for(const hit of hits){
   let obj=hit.object;
   while(obj&&!obj.userData.square)obj=obj.parent;
   if(obj)candidates.add(obj);
  }
  let choice=tile,best=Infinity;
  for(const obj of candidates){
   const center=obj.position.clone();
   center.y+=.42;
   center.project(camera);
   const score=Math.hypot((center.x-pointer.x)*rect.width,(center.y-pointer.y)*rect.height);
   if(score<best){choice=obj.userData.square;best=score;}
  }
  if(last?.legal.includes(tile)&&!pieceRoots.has(tile))choice=tile;
  if(choice)onSquare(choice);
 });
 let frameId=null,surfaceSuspended=false;
 function cancelFrame(){
  if(frameId!==null)cancelAnimationFrame(frameId);
  frameId=null;
 }
 function requestFrame(){
  if(frameId!==null||surfaceSuspended||document.hidden||contextLost||!host.clientWidth||!host.clientHeight)return;
  frameId=requestAnimationFrame(time=>{
   if(surfaceSuspended||document.hidden||contextLost||!host.clientWidth||!host.clientHeight){frameId=null;return;}
   if(host.dataset.assets==='loading'&&!activeMotion&&!last?.selected&&startupWork?.defer()){
    frameId=null;requestFrame();return;
   }
   startupWork?.release();
   const pressing=clock?.root.visible&&clock.advance(time);
   // Landing highlights belong to this frame. Let damping schedule the next.
   try{advanceMotion(time);advanceCamera(time);}finally{frameId=null;}
   if(contactsDirty){
    updateContacts();contactsDirty=false;
    if(import.meta.env.DEV)metrics.contactUpdates++;
   }
   controls.update();
   const fogStart=Math.max(23,controls.getDistance()+7);scene.fog.near=fogStart;scene.fog.far=fogStart+32;
   print.update(preferences.coordinates,black);
   overlay.draw(camera);
   projectionChanged?.();
   if(import.meta.env.DEV&&renderer.shadowMap.enabled&&renderer.shadowMap.needsUpdate)metrics.shadowUpdates++;
   const renderStart=profileAssets?performance.now():0;
   renderer.render(scene,camera);
   if(profileAssets){
    if(assetProfile.initialFrameMs===undefined)assetProfile.initialFrameMs=performance.now()-startup;
    if(host.dataset.assets==='royal'&&!royalFrameRecorded){
     royalFrameRecorded=true;assetProfile.royalFrameMs=performance.now()-startup;
     assetProfile.royalRenderCpuMs=performance.now()-renderStart;
     assetProfile.drawCalls=renderer.info.render.calls;assetProfile.triangles=renderer.info.render.triangles;
    }
    if(!royalFrameRecorded||assetProfile.royalFrameMs!==undefined&&host.dataset.royalProfile!==JSON.stringify(assetProfile))publishAssetProfile();
   }
   if(import.meta.env.DEV){
    metrics.frames++;
    host.dataset.renderFrames=String(metrics.frames);
    host.dataset.shadowUpdates=String(metrics.shadowUpdates);
    host.dataset.contactUpdates=String(metrics.contactUpdates);
   }
   if(motionBusy()||pressing)requestFrame();
  });
 }
 // Cancel queued work in background tabs; a hidden board is additionally
 // reduced to a minimal drawing buffer by ResizeObserver.
 document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelFrame();else requestFrame();});
 controls.addEventListener('change',()=>{overlay.invalidate();requestFrame();});
 controls.addEventListener('start',()=>startupWork?.release());
 renderer.domElement.addEventListener('webglcontextlost',event=>{
  event.preventDefault();contextLost=true;startupWork?.release();cancelFrame();tap.reset();onContextLost();
 });
 renderer.domElement.addEventListener('webglcontextrestored',()=>{
  contextLost=false;surfaceSuspended=false;invalidateGeometry();resize();applyPreferences();
 });
 // Reframe on a clock/side change without reallocating the drawing buffer.
 const size=new THREE.Vector2(),coarsePointer=matchMedia('(pointer:coarse)');
 function profile(w=host.clientWidth,h=host.clientHeight){
  return graphicsProfile({quality:preferences.quality,coarse:coarsePointer.matches,memory:navigator.deviceMemory,cores:navigator.hardwareConcurrency,dpr:window.devicePixelRatio,width:w,height:h});
 }
 function applyResolution(w,h){
  const quality=profile(w,h);
  // Apply the size and pixel ratio together, avoiding a temporary allocation
  // at the previous dimensions. Never grow the buffer for a hidden board.
  if(w&&h&&!contextLost&&!surfaceSuspended){
   renderer.getSize(size);
   if(size.x!==w||size.y!==h||renderer.getPixelRatio()!==quality.ratio)
    renderer.setDrawingBufferSize(w,h,quality.ratio);
  }
  host.dataset.graphicsProfile=quality.automaticLow?'auto-low':quality.low?'low':preferences.quality;
  host.dataset.renderRatio=String(renderer.getPixelRatio());
  host.dataset.graphicsShadows=String(quality.shadows);
  return quality;
 }
 function suspendSurface(){
  startupWork?.release();
  cancelFrame();
  if(contextLost||surfaceSuspended)return;
  surfaceSuspended=true;
  if(cameraTurn)settleCameraTurn();
  // Keep the scene, models and WebGL context ready for the next match.
  // The CSS still controls the canvas's visible layout on resume.
  renderer.setDrawingBufferSize(1,1,1);
  host.dataset.renderRatio='1';
  if(key.shadow.map){key.shadow.map.dispose();key.shadow.map=null;}
  invalidateShadows();
 }
 const resize=()=>{
  const w=host.clientWidth,h=host.clientHeight;
  if(!w||!h){suspendSurface();return;}
  if(contextLost)return;
  surfaceSuspended=false;
  if(cameraTurn)settleCameraTurn();
  controls.reset();
  controls.target.set(0,.44,0);
  const frame=frameBoard(camera,w,h,black,!!clock?.root.visible);
  Object.assign(controls,playerOrbitLimits(black,playerView,frame.distance,frame.pitch));
  host.dataset.cameraMode=playerView?'player':'free';
  clock?.layout(black,w/h<1.18);
  overlay.invalidate();
  controls.update();
  controls.saveState();
  applyResolution(w,h);
  requestFrame();
 };
 new ResizeObserver(resize).observe(host);
 function applyPreferences(){
  const quality=applyResolution(host.clientWidth,host.clientHeight);
  renderer.shadowMap.enabled=quality.shadows;
  daylight.visible=!quality.low;
  invalidateShadows();
  overlay.invalidate();
  requestFrame();
 }
 resize();
 applyPreferences();
 coarsePointer.addEventListener('change',()=>{applyPreferences();resize();});

 // Keep the logical position separate from the meshes currently in motion.
 const pieceRoots=new Map(),reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
 let last=null,lastHighlight='',activeMotion=null,queue=[];
 host.dataset.motion='idle';
 function rebuildPieces(position){
  if(import.meta.env.DEV)host.dataset.pieceRebuilds=String(++metrics.rebuilds);
  invalidateGeometry();
  pieces.clear();pieceRoots.clear();trayPieces.clear();
  for(const resource of fallbackResources)resource.dispose();
  fallbackResources.clear();
  for(const p of position.flat()){
   if(!p)continue;
   const root=activeModels()[p.color+p.type].clone(),[x,z]=pos(p.square);
   root.position.set(x,BOARD_Y,z);if(p.color==='b')root.rotation.y=Math.PI;
   root.userData.square=p.square;pieces.add(root);pieceRoots.set(p.square,root);
  }
  rebuildCaptured();
 }
 function highlight(selected,legal,force=false){
  const move=activeMotion?null:last?.history.at(-1);
  const checked=activeMotion?null:last?.checked;
  const key=[selected,...legal,move?.from,move?.to,checked].join(';');
  if(!force&&key===lastHighlight)return;
  lastHighlight=key;
  overlay.highlight(legal,pieceRoots);
  for(const [square,obj] of squares){
   obj.material=square===checked?checkMat:square===selected?selectedMat:
     square===move?.to?destinationMat:square===move?.from?originMat:baseMaterials.get(square);
  }
  host.dataset.checked=checked||'';
  host.dataset.lastMove=move?move.from+move.to:'';
  requestFrame();
 }
 function motionBusy(){return !!(activeMotion||cameraTurn||queuedSide);}
 function markMotion(){host.dataset.motion=motionBusy()?'moving':'idle';}
 function cancelMotion(){
  activeMotion=null;queue=[];tap.cancel();markMotion();
 }
 function snap(position){
  cancelMotion();visibleCaptures=capturedPieces(last?.history||[]);rebuildPieces(position);
  if(last)highlight(last.selected,last.legal);
  requestFrame();
 }
 function resetMotion(){
  if(settleCameraTurn(true))resize();
  canAnimateTurn=false;cursor=black?'e7':'e2';
  cancelMotion();last=null;lastHighlight='';visibleCaptures={w:[],b:[]};rebuildCaptured();requestFrame();
 }
 function startNext(){
  if(activeMotion||!queue.length)return;
  const step=queue.shift();
  const tracks=step.tracks.map(track=>({track,root:pieceRoots.get(track.from)}));
  const captured=step.captured?pieceRoots.get(step.captured):null;
  if(tracks.some(t=>!t.root)||(step.captured&&!captured)){if(last)snap(last.board);return;}
  const duration=Math.round(step.duration*({normal:1,fast:.55,smooth:1.24}[preferences.speed]||1));
  const promoted=step.move.promotion?activeModels()[step.after.find(p=>p.square===step.move.to).color+step.move.promotion].clone():null;
  cue('move');
  activeMotion={duration,promoted,step,tracks,captured,start:null};
  tap.cancel();host.dataset.motion='moving';requestFrame();
 }
 // Keep the existing roots and shared GLB resources on a normal landing.
 // A model swap during playback still needs a complete piece refresh.
 function land(active){
  const {step,captured,promoted}=active;
  const taken=step.capturePiece;
  if(taken)visibleCaptures[taken.color].push(taken.type);
  if(fallbackResources.size){rebuildPieces(step.after);return;}
  if(captured){
   pieceRoots.delete(step.captured);
   const slot=captureSlot(taken.color,visibleCaptures[taken.color].length-1);
   captured.position.set(slot.x,slot.y,slot.z);
   captured.rotation.y=(taken.color==='b'?Math.PI:0)-(black?Math.PI:0);
   captured.scale.setScalar(TRAY_SCALE);
   trayPieces.add(captured);
   markCaptured(host,visibleCaptures);
  }
  for(const {track,root} of active.tracks){
   const final=promoted||root;
   if(promoted){pieces.remove(root);promoted.rotation.copy(root.rotation);}
   pieceRoots.delete(track.from);
   final.userData.square=track.to;
   pieceRoots.set(track.to,final);
  }
 }
 const shadowIntervalMs=12;
 let lastShadow=-Infinity;
 function advanceMotion(time){
  const active=activeMotion;if(!active)return;
  if(active.start===null)active.start=time;
  const progress=Math.min(1,(time-active.start)/active.duration);
  // Update contacts every frame. Reuse the directional map between
  // high-refresh samples, always refreshing at takeoff and landing.
  contactsDirty=true;
  if(progress===0||progress===1||time-lastShadow>=shadowIntervalMs){
   invalidateShadows();lastShadow=time;
  }
  for(const {track,root} of active.tracks){
   const point=sampleMotion(track,progress);root.position.set(point.x,point.y,point.z);
  }
  if(active.promoted&&progress>.75){
   const pawn=active.tracks[0].root;
   const phase=THREE.MathUtils.smoothstep(progress,.75,1);
   pawn.scale.setScalar(phase<.5?1-.9*phase:0);
   if(phase>=.5){
    if(!active.promoted.parent)pieces.add(active.promoted);
    active.promoted.position.copy(pawn.position);
    active.promoted.scale.setScalar(.9*phase+.1);
   }
  }
  if(active.captured){
   const color=active.step.capturePiece.color;
   const point=sampleCapture(active.step.captured,color,visibleCaptures[color].length,progress,black);
   active.captured.position.set(point.x,point.y,point.z);
   active.captured.scale.setScalar(point.scale);
  }
  if(progress>=1){
   land(active);activeMotion=null;
   cue(active.step.sound);
   host.dispatchEvent(new CustomEvent('arena:move-landed',{detail:{...active.step.move,duration:active.duration}}));
   if(queue.length)startNext();
   else{
    markMotion();
    highlight(last.selected,last.legal);
    if(document.activeElement===host)showCursor();
   }
  }
 }
 let projectionChanged;
 function point(square){
   const [x,z]=pos(square),p=new THREE.Vector3(x,BOARD_Y+.08,z).project(camera);
   const rect=host.getBoundingClientRect();
   return {x:rect.left+(1+p.x)*rect.width/2,y:rect.top+(1-p.y)*rect.height/2};
 }
 function update(position,selected,legal,history=[],review=false){
  const prior=last;
  canAnimateTurn=!!prior&&!review;
  last={board:position,selected,legal,history,checked:checkedKing(position,history.at(-1))};
  if(review){
   if(!prior||activeMotion||boardKey(prior.board)!==boardKey(position)||prior.history.length!==history.length)snap(position);
  }else if(!prior){snap(position);}
  else{
   const steps=planTransitions(prior.board,position,prior.history,history);
   if(steps===null){snap(position);}
   else if(steps.length){
    if(reducedMotion.matches||preferences.speed==='disabled'||queue.length+(activeMotion?1:0)+steps.length>MAX_CATCH_UP){snap(position);if(steps.length===1)cue(steps[0].sound);}
    else{queue.push(...steps);startNext();}
   }
   else if(boardKey(prior.board)!==boardKey(position)){snap(position);}
  }
  highlight(selected,legal,!prior);
  if(document.activeElement===host)showCursor();
 }
 function motionPreference(){
  controls.enableDamping=!reducedMotion.matches;
  if(reducedMotion.matches){
   if(activeMotion&&last)snap(last.board);
   if(settleCameraTurn(true))resize();
  }
 }
 motionPreference();
 reducedMotion.addEventListener('change',motionPreference);
 async function loadRoyal(){
  let staged,installing=false;
  try{
    if(prepared&&!prepared.result)throw prepared.error;
    const {assets,stats}=prepared?prepared.result:await fetchRoyal(royalLoader);
    staged=assets;
    if(profileAssets)Object.assign(assetProfile,stats);
    const validationStart=performance.now(),keys=Object.keys(models);
    const map=new Map(assets);
    for(const [name,root] of assets){
      root.traverse(obj=>{if(obj.isMesh){obj.castShadow=!/paving|satin|wall/i.test(obj.name);obj.receiveShadow=true;}});
      if(keys.includes(name)){
        const bounds=new THREE.Box3().setFromObject(root),size=bounds.getSize(new THREE.Vector3());
        if(bounds.isEmpty()||size.x>.95||size.z>.95||size.y<.4||size.y>1.6||Math.abs(bounds.min.y)>.035)throw Error('Invalid piece scale: '+name);
      }
    }
    const artBoard=map.get('board'),artSquares=new Map();
    artBoard.traverse(obj=>{
      if(obj.isMesh&&/^square_[a-h][1-8]$/.test(obj.name)){
        const name=obj.name.slice(7);obj.userData.square=name;artSquares.set(name,obj);
      }
    });
    if(artSquares.size!==64)throw Error('Board must expose all 64 named square meshes');
    // Validate the authoring coordinate contract before replacing any active geometry.
    artBoard.updateMatrixWorld(true);
    for(const [name,obj] of artSquares){
      const center=new THREE.Box3().setFromObject(obj).getCenter(new THREE.Vector3()),[x,z]=pos(name);
      if(Math.abs(center.x-x)>.025||Math.abs(center.z-z)>.025||Math.abs(center.y-.055)>.025)throw Error('Square coordinate mismatch: '+name);
    }
    shareTileGeometry(artSquares.values());
    if(profileAssets)assetProfile.validationMs=performance.now()-validationStart;
    const installStart=performance.now();installing=true;
    restoreOriginals(); // Never dispose the reusable theme materials during a GLB swap.
    for(const root of [fallbackBoard,...Object.values(models)]){
      root.traverse(obj=>{
        if(obj.isMesh){fallbackResources.add(obj.geometry);fallbackResources.add(obj.material);}
      });
    }
    for(const k of keys)models[k]=map.get(k);
    const hall=map.get('hall');
    hallRoot=hall;hall.rotation.y=black?Math.PI:0;
    hall.traverse(obj=>{
      if(obj.isMesh && obj.name.startsWith('Brazier_bowl')){
        const flame=new THREE.PointLight(0xff8036,18,6);
        flame.position.copy(obj.getWorldPosition(new THREE.Vector3()));
        flame.position.y+=.65;
        hall.worldToLocal(flame.position);hall.add(flame);
      }
    });
    scene.remove(fallbackBoard);fallbackBoard.clear();scene.add(artBoard,hall);
    invalidateGeometry();
    squares.clear();baseMaterials.clear();originalSquares.clear();frameMaterials.clear();targets.length=0;
    for(const [name,obj] of artSquares){squares.set(name,obj);baseMaterials.set(name,obj.material);originalSquares.set(name,obj.material);targets.push(obj);}
    artBoard.traverse(obj=>{if(obj.isMesh&&!obj.userData.square)frameMaterials.set(obj,{original:obj.material,trim:/gilt|lip/i.test(obj.name)});});
    applyTheme();
    if(last){if(!activeMotion)rebuildPieces(last.board);highlight(last.selected,last.legal,true);requestFrame();}
    showAssets('royal','ROYAL ARENA / BLENDER GLB');
    if(profileAssets){assetProfile.installMs=performance.now()-installStart;publishAssetProfile();}
    requestFrame();
  }catch(error){
    // Local developer diagnostic only; never expose request URLs or user data.
    if(profileAssets){assetProfile.failure=installing?'install':staged?'validation':error?.name==='AbortError'?'transfer-timeout':'transfer-or-decode';publishAssetProfile();}
    if(staged&&!installing)disposeRoyalRoots(staged.map(([,root])=>root));
    showAssets('fallback','CLASSIC / PROCEDURAL FALLBACK');
    // A failure during installation may leave a partially replaced scene.
    // Do not present it as a playable fallback; switch to the existing 2D path.
    if(installing)onContextLost();
  }
 }
 loadRoyal();
 function paintShopStatus(key){
  shopStatus=key;
  const note=document.getElementById('shop-match-note');
  note.hidden=!key;note.textContent=t(key);
 }
 window.addEventListener('arena:language',()=>paintShopStatus(shopStatus));
 function installShop(next,id){
  const previous=shopModels,oldDecor=shopDecor;shopModels=next?.models||null;shopDecor=next?.decor||null;
  if(oldDecor)scene.remove(oldDecor);if(shopDecor)scene.add(shopDecor);
  host.dataset.shopPack=id||'classic';
  // Never change logical state or leave an in-flight animation referencing
  // geometry that is about to be released.
  if(last)snap(last.board);
  else{pieces.clear();pieceRoots.clear();trayPieces.clear();cancelMotion();}
  if(previous)disposeRoyalRoots([...Object.values(previous),oldDecor]);
  invalidateGeometry();requestFrame();
 }
 function setShopPack(pack){
  const next=validPack(pack)?pack:null,id=next?.id||null;
  if(shopId===id)return;
  shopId=id;shopRequest?.abort();shopRequest=null;
  installShop(null,null);host.dataset.shopAssets=id?'loading':'classic';
  paintShopStatus(id?'Preparing cosmetic set…':'');
  if(!next)return;
  const controller=new AbortController();shopRequest=controller;
  void loadShopModels(royalLoader,next,controller.signal).then(result=>{
   if(controller.signal.aborted||shopId!==id){disposeRoyalRoots([...Object.values(result.models),result.decor]);return;}
   installShop(result,id);host.dataset.shopAssets='ready';paintShopStatus('');
  }).catch(()=>{
   if(!controller.signal.aborted&&shopId===id){host.dataset.shopAssets='error';paintShopStatus('Cosmetic models unavailable. Original pieces remain playable.');}
  });
 }
 function configure(name){
  if(name==='speed'&&preferences.speed==='disabled'){
   if(activeMotion&&last)snap(last.board);
   if(settleCameraTurn(true))resize();
  }
  if(name==='quality')applyPreferences();
  if(name==='coordinates'){overlay.invalidate();requestFrame();}
 }
 // Local handoffs use a bounded, on-demand orbit. Chess coordinates stay
 // fixed. Finish piece travel first, including movement into capture trays.
 function applySide(side){
  black=side==='b';cursor=black?'e7':'e2';
  const angle=black?Math.PI:0;
  if(hallRoot)hallRoot.rotation.y=angle;
  trays.rotation.y=angle;
  if(clock?.root.visible&&host.clientHeight)clock.layout(black,host.clientWidth/host.clientHeight<1.18);
  host.dataset.orientation=side;overlay.invalidate();invalidateShadows();
 }
 function settleCameraTurn(includeQueued=false,override=null){
  const side=override||cameraTurn?.side||(includeQueued?queuedSide:null);
  if(!side)return false;
  cameraTurn=null;queuedSide=null;controls.enabled=true;
  controls.enableDamping=!reducedMotion.matches;
  host.dataset.cameraMotion='idle';applySide(side);tap.reset();markMotion();
  return true;
 }
 function advanceCamera(time){
  if(activeMotion)return;
  if(!cameraTurn&&queuedSide){
   const side=queuedSide;queuedSide=null;
   if(reducedMotion.matches||preferences.speed==='disabled'){
    settleCameraTurn(false,side);resize();return;
   }
   controls.enabled=false;controls.enableDamping=false;controls.update();
   const from=new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
   const target=new THREE.PerspectiveCamera();
   frameBoard(target,host.clientWidth,host.clientHeight,side==='b',!!clock?.root.visible);
   const to=new THREE.Spherical().setFromVector3(target.position.clone().sub(controls.target));
   const delta=Math.atan2(Math.sin(to.theta-from.theta),Math.cos(to.theta-from.theta));
   cameraTurn={side,from,to,delta,start:time,stage:black?Math.PI:0,
    stageDelta:(delta<0?-1:1)*Math.PI,duration:({fast:380,normal:600,smooth:750}[preferences.speed]||600)};
   host.dataset.cameraMotion='turning';markMotion();
  }
  if(!cameraTurn)return;
  const {side,from,to,delta,start,stage,stageDelta,duration}=cameraTurn;
  const p=Math.min(1,(time-start)/duration),ease=p*p*(3-2*p);
  if(p===1){
   settleCameraTurn(false,side);resize();
   if(document.activeElement===host)showCursor();
   return;
  }
  const radius=THREE.MathUtils.lerp(from.radius,to.radius,ease);
  const phi=THREE.MathUtils.lerp(from.phi,to.phi,ease);
  camera.position.setFromSphericalCoords(radius,phi,from.theta+delta*ease).add(controls.target);
  const angle=stage+stageDelta*ease;
  if(hallRoot)hallRoot.rotation.y=angle;
  trays.rotation.y=angle;
  if(clock?.root.visible){
   clock.layout(false,host.clientWidth/host.clientHeight<1.18);
   clock.root.position.applyAxisAngle(up,angle);clock.root.rotation.y+=angle;
  }
  overlay.invalidate();invalidateShadows();
 }
 function orient(side,{animate=false}={}){
  side=side==='b'?'b':'w';
  const current=black?'b':'w',requested=cameraTurn?.side||queuedSide||current;
  const smooth=animate&&canAnimateTurn&&!reducedMotion.matches&&preferences.speed!=='disabled'&&!!host.clientWidth&&!!host.clientHeight;
  if(side===requested&&(smooth||!cameraTurn&&!queuedSide))return;
  if(!smooth||cameraTurn){
   settleCameraTurn(true,side);resize();return;
  }
  queuedSide=side===current?null:side;tap.cancel();markMotion();requestFrame();
 }
 function setPlayerView(value){
  const next=!!value;if(next===playerView)return;
  playerView=next;resize();
 }
 function resetCamera(){
  settleCameraTurn(true);resize();
 }
 function syncClock(show,white,blackTime,running){
  if(show&&!clock){
   clock=createPhysicalClock(contacts);
   clock.root.visible=false;
   scene.add(clock.root);
  }
  if(!clock)return;
  if(show!==clock.root.visible){
   clock.root.visible=show;
   if(!show)clock.hide();
   resize();
  }
  if(show&&clock.update(white,blackTime,running,reducedMotion.matches))requestFrame();
  if(import.meta.env.DEV){
   host.dataset.clockVisible=String(show);
   host.dataset.clockUploads=String(clock.uploads);
  }
 }
 return {point,onProjection:callback=>{projectionChanged=callback;},syncClock,resetCamera,setPlayerView,configure,orient,update,resetMotion,setTheme,setShopPack,isAnimating:motionBusy};

}
