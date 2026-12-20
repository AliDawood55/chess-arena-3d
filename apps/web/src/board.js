import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
const FILES='abcdefgh';
const pos=s=>[FILES.indexOf(s[0])-3.5,4.5-Number(s[1])];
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
 const scene=new THREE.Scene();scene.background=new THREE.Color('#252922');
 const camera=new THREE.PerspectiveCamera(39,1,.1,100);camera.position.set(7.4,10.4,12.0);
 const renderer=new THREE.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.75));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.3;host.append(renderer.domElement);
 const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,.25,0);controls.enableDamping=true;controls.minDistance=8;controls.maxDistance=23;controls.maxPolarAngle=Math.PI/2.15;controls.update();controls.saveState();
 scene.add(new THREE.HemisphereLight(0xfff2dd,0x434f42,2.4));
 const key=new THREE.DirectionalLight(0xffe2b7,3);key.position.set(-4,10,6);key.castShadow=true;key.shadow.mapSize.set(2048,2048);Object.assign(key.shadow.camera,{left:-6,right:6,top:6,bottom:-6,near:1,far:25});key.shadow.bias=-.0007;scene.add(key);
 const fill=new THREE.DirectionalLight(0xb6d3ff,.7);fill.position.set(7,5,-4);scene.add(fill);
 const mat=(color,metalness=.12,roughness=.42)=>new THREE.MeshStandardMaterial({color,metalness,roughness});
 const dark=mat('#4a4b39'),light=mat('#cab58c'),rim=mat('#30251b',.15),gold=mat('#af8c4c',.55,.32),floor=mat('#30372d',.05,.8);
 scene.add(mesh(new THREE.BoxGeometry(8.7,.33,8.7),rim,0,-.20,0),mesh(new THREE.BoxGeometry(8.43,.045,8.43),gold,0,-.015,0),mesh(new THREE.BoxGeometry(80,.12,80),floor,0,-.44,0));
 const squares=new Map(),targets=[];
 const geom=new THREE.BoxGeometry(.993,.09,.993);
 for(let r=1;r<=8;r++)for(let f=0;f<8;f++){const square=FILES[f]+r;const [x,z]=pos(square);const obj=mesh(geom,((f+r)%2===0?light:dark),x,.055,z);obj.userData.square=square;squares.set(square,obj);targets.push(obj);scene.add(obj);}
 const pieces=new THREE.Group();scene.add(pieces);
 const materials={w:mat('#f3dfad',.2,.32),b:mat('#252a2c',.35,.29)};
 const models={};for(const color of ['w','b'])for(const type of ['p','r','n','b','q','k'])models[color+type]=makePiece(type,materials[color]);
 const selectedMat=mat('#d2a84b',.15,.5),legalMat=mat('#71906c',.05,.65);
 const ray=new THREE.Raycaster(),pointer=new THREE.Vector2();let down=null;
 renderer.domElement.addEventListener('pointerdown',e=>{if(e.button===0)down=[e.clientX,e.clientY];});
 renderer.domElement.addEventListener('pointercancel',()=>{down=null;});
 renderer.domElement.addEventListener('pointerup',e=>{if(!down)return;const d=Math.hypot(e.clientX-down[0],e.clientY-down[1]);down=null;if(d>6)return;const rect=renderer.domElement.getBoundingClientRect();pointer.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);ray.setFromCamera(pointer,camera);const hit=ray.intersectObjects([...pieces.children,...targets],true)[0];if(!hit)return;let obj=hit.object;while(obj&&!obj.userData.square)obj=obj.parent;if(obj)onSquare(obj.userData.square);});
 const resize=()=>{const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;camera.aspect=w/h;camera.fov=camera.aspect<1.2?48:39;camera.updateProjectionMatrix();renderer.setSize(w,h,false);};new ResizeObserver(resize).observe(host);resize();
 renderer.setAnimationLoop(()=>{controls.update();renderer.render(scene,camera);});
 return { resetCamera:()=>controls.reset(), update(board,selected,legal){
  pieces.clear();for(const p of board.flat()){if(!p)continue;const g=models[p.color+p.type].clone();const [x,z]=pos(p.square);g.position.set(x,.102,z);if(p.color==='b')g.rotation.y=Math.PI;g.userData.square=p.square;pieces.add(g);}
  for(const [square,obj] of squares){const f=FILES.indexOf(square[0]),r=Number(square[1]);obj.material=square===selected?selectedMat:legal.includes(square)?legalMat:((f+r)%2===0?light:dark);}
 }};
}
