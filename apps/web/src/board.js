import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BOARD_Y, MAX_CATCH_UP, boardKey, planTransitions, sampleMotion, squarePosition as pos } from './motion.js';
const FILES='abcdefgh';
const mesh=(geometry,material,x,y,z)=>{const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;return m;};
// All six silhouettes are procedural placeholder geometry, replaceable by GLB assets later.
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
export function createBoard(host,onSquare){
 const scene=new THREE.Scene();scene.background=new THREE.Color('#151218');scene.fog=new THREE.Fog('#151218',24,58);
 const camera=new THREE.PerspectiveCamera(34,1,.1,100);camera.position.set(7.4,10.4,12.0);
 const renderer=new THREE.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.5));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFShadowMap;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=.91;host.append(renderer.domElement);
 const pmrem=new THREE.PMREMGenerator(renderer);const studio=new RoomEnvironment();
 const reflection=pmrem.fromScene(studio,.04);scene.environment=reflection.texture;scene.environmentIntensity=.72;studio.dispose();pmrem.dispose();
 host.dataset.assets='loading';const assetStatus=document.getElementById('asset-status');
 const showAssets=(value,message)=>{host.dataset.assets=value;if(assetStatus)assetStatus.textContent=message;};
 const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,.25,0);controls.enableDamping=true;controls.minDistance=8;controls.maxDistance=23;controls.maxPolarAngle=Math.PI/2.15;controls.update();controls.saveState();
 scene.add(new THREE.HemisphereLight(0xfff2dd,0x434f42,2.4));
 const key=new THREE.DirectionalLight(0xffe2b7,3);key.position.set(-4,10,6);key.castShadow=true;key.shadow.mapSize.set(2048,2048);Object.assign(key.shadow.camera,{left:-6,right:6,top:6,bottom:-6,near:1,far:25});key.shadow.bias=-.0007;scene.add(key);
 const fill=new THREE.DirectionalLight(0xb6d3ff,.7);fill.position.set(7,5,-4);scene.add(fill);
 const mat=(color,metalness=.12,roughness=.42)=>new THREE.MeshStandardMaterial({color,metalness,roughness});
 const dark=mat('#24242b'),light=mat('#c6a980'),rim=mat('#211e23',.15),gold=mat('#b78b46',.65,.32),floor=mat('#201a20',.05,.75);
 const fallbackBoard=new THREE.Group();scene.add(fallbackBoard);
 fallbackBoard.add(mesh(new THREE.BoxGeometry(8.7,.33,8.7),rim,0,-.20,0),mesh(new THREE.BoxGeometry(8.43,.045,8.43),gold,0,-.015,0));
 fallbackBoard.add(mesh(new THREE.BoxGeometry(80,.12,80),floor,0,-.85,0));
 const squares=new Map(),baseMaterials=new Map(),targets=[];
 const geom=new THREE.BoxGeometry(.993,.09,.993);
 for(let r=1;r<=8;r++)for(let f=0;f<8;f++){const square=FILES[f]+r;const [x,z]=pos(square);const obj=mesh(geom,((f+r)%2===0?light:dark),x,.055,z);obj.userData.square=square;squares.set(square,obj);baseMaterials.set(square,obj.material);targets.push(obj);fallbackBoard.add(obj);}
 const pieces=new THREE.Group();scene.add(pieces);
 const materials={w:mat('#f2d7aa',.25,.32),b:mat('#30313b',.45,.29)};
 const models={};for(const color of ['w','b'])for(const type of ['p','r','n','b','q','k'])models[color+type]=makePiece(type,materials[color]);
 const selectedMat=mat('#f1bc45',.13,.45),legalMat=mat('#568e76',.08,.55);
 const ray=new THREE.Raycaster(),pointer=new THREE.Vector2();let down=null;
 renderer.domElement.addEventListener('pointerdown',e=>{if(e.button===0&&!activeMotion)down=[e.clientX,e.clientY];});
 renderer.domElement.addEventListener('pointercancel',()=>{down=null;});
 renderer.domElement.addEventListener('pointerup',e=>{if(!down||activeMotion){down=null;return;}const d=Math.hypot(e.clientX-down[0],e.clientY-down[1]);down=null;if(d>6)return;const rect=renderer.domElement.getBoundingClientRect();pointer.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);ray.setFromCamera(pointer,camera);const hit=ray.intersectObjects([...pieces.children,...targets],true)[0];if(!hit)return;let obj=hit.object;while(obj&&!obj.userData.square)obj=obj.parent;if(obj)onSquare(obj.userData.square);});
 let framePending=false;
 function requestFrame(){
  if(framePending)return;
  framePending=true;
  requestAnimationFrame(time=>{
   framePending=false;
   if(!host.clientWidth||!host.clientHeight)return;
   advanceMotion(time);
   controls.update();
   renderer.render(scene,camera);
   if(activeMotion)requestFrame();
  });
 }
 controls.addEventListener('change',requestFrame);
 renderer.domElement.addEventListener('webglcontextrestored',requestFrame);
 const resize=()=>{const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;camera.aspect=w/h;camera.fov=camera.aspect<1.2?48:34;camera.updateProjectionMatrix();renderer.setSize(w,h,false);requestFrame();};new ResizeObserver(resize).observe(host);resize();

 // Keep the logical position separate from the meshes currently in motion.
 const pieceRoots=new Map(),reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
 let last=null,lastHighlight='',activeMotion=null,queue=[];
 host.dataset.motion='idle';
 function rebuildPieces(position){
  pieces.clear();pieceRoots.clear();
  for(const p of position.flat()){
   if(!p)continue;
   const root=models[p.color+p.type].clone(),[x,z]=pos(p.square);
   root.position.set(x,BOARD_Y,z);if(p.color==='b')root.rotation.y=Math.PI;
   root.userData.square=p.square;pieces.add(root);pieceRoots.set(p.square,root);
  }
 }
 function highlight(selected,legal,force=false){
  const key=(selected||'')+';'+legal.join(',');
  if(!force&&key===lastHighlight)return;
  lastHighlight=key;
  for(const [square,obj] of squares)obj.material=square===selected?selectedMat:legal.includes(square)?legalMat:baseMaterials.get(square);
  requestFrame();
 }
 function cancelMotion(){
  activeMotion=null;queue=[];down=null;host.dataset.motion='idle';
 }
 function snap(position){
  cancelMotion();rebuildPieces(position);requestFrame();
 }
 function resetMotion(){
  cancelMotion();last=null;lastHighlight='';
 }
 function startNext(){
  if(activeMotion||!queue.length)return;
  const step=queue.shift();
  const tracks=step.tracks.map(track=>({track,root:pieceRoots.get(track.from)}));
  const captured=step.captured?pieceRoots.get(step.captured):null;
  if(tracks.some(t=>!t.root)||(step.captured&&!captured)){if(last)snap(last.board);return;}
  activeMotion={step,tracks,captured,captureScale:captured?.scale.clone(),start:null};
  down=null;host.dataset.motion='moving';requestFrame();
 }
 function advanceMotion(time){
  const active=activeMotion;if(!active)return;
  if(active.start===null)active.start=time;
  const progress=Math.min(1,(time-active.start)/active.step.duration);
  for(const {track,root} of active.tracks){
   const point=sampleMotion(track,progress);root.position.set(point.x,point.y,point.z);
  }
  if(active.captured){
   // Remove the captured piece close to contact; do not mutate shared materials.
   const scale=1-Math.max(0,Math.min(1,(progress-.65)/.35));
   active.captured.scale.copy(active.captureScale).multiplyScalar(scale);
  }
  if(progress>=1){
   rebuildPieces(active.step.after);activeMotion=null;
   host.dispatchEvent(new CustomEvent('arena:move-landed',{detail:{...active.step.move,duration:active.step.duration}}));
   if(queue.length)startNext();else host.dataset.motion='idle';
  }
 }
 function update(position,selected,legal,history=[]){
  const prior=last;
  last={board:position,selected,legal,history};
  if(!prior){snap(position);}
  else{
   const steps=planTransitions(prior.board,position,prior.history,history);
   if(steps===null){snap(position);}
   else if(steps.length){
    if(reducedMotion.matches||queue.length+(activeMotion?1:0)+steps.length>MAX_CATCH_UP){snap(position);}
    else{queue.push(...steps);startNext();}
   }
   else if(boardKey(prior.board)!==boardKey(position)){snap(position);}
  }
  highlight(selected,legal,!prior);
 }
 reducedMotion.addEventListener('change',()=>{if(reducedMotion.matches&&last)snap(last.board);});
 async function loadRoyal(){
  const base=import.meta.env.BASE_URL+'models/royal/';
  try{
    const response=await fetch(base+'manifest.json',{signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw Error('Asset manifest unavailable');
    const manifest=await response.json();
    const keys=Object.keys(models);
    if(manifest.theme!=='royal'||manifest.pieces!==12||![...keys,'board','hall'].every(k=>manifest.files[k+'.glb']>0))throw Error('Invalid asset manifest');
    const loader=new GLTFLoader();
    const assets=await Promise.all([...keys,'board','hall'].map(async k=>[k,(await loader.loadAsync(base+k+'.glb')).scene]));
    const map=new Map(assets);
    for(const [name,root] of assets){
      root.traverse(obj=>{if(obj.isMesh){obj.castShadow=name!=='hall';obj.receiveShadow=true;}});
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
    for(const k of keys)models[k]=map.get(k);
    const hall=map.get('hall');
    hall.traverse(obj=>{
      if(obj.isMesh && obj.name.startsWith('Brazier_bowl')){
        const flame=new THREE.PointLight(0xff8036,18,6);
        flame.position.copy(obj.getWorldPosition(new THREE.Vector3()));
        flame.position.y+=.65;
        scene.add(flame);
      }
    });
    scene.remove(fallbackBoard);scene.add(artBoard,hall);
    squares.clear();baseMaterials.clear();targets.length=0;
    for(const [name,obj] of artSquares){squares.set(name,obj);baseMaterials.set(name,obj.material);targets.push(obj);}
    if(last){if(!activeMotion)rebuildPieces(last.board);highlight(last.selected,last.legal,true);requestFrame();}
    showAssets('royal','ROYAL ARENA / BLENDER GLB');
  }catch{
    showAssets('fallback','CLASSIC / PROCEDURAL FALLBACK');
  }
 }
 loadRoyal();
 return {resetCamera:()=>controls.reset(),update,resetMotion,isAnimating:()=>!!activeMotion};

}
