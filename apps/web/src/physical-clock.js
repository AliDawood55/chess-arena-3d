import {t,language} from './i18n.js';
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

// One instrument per renderer. Only its two numeric readouts use dynamic maps.
export function createPhysicalClock(contacts){
 const root=new THREE.Group();
 root.name='Royal chess clock';
 // Reuse the board's soft contact texture without another shadow pass.
 const shadow=new THREE.Mesh(contacts.geometry,contacts.material);
 shadow.scale.set(5.2,1,2.55);
 shadow.raycast=()=>{};
 root.add(shadow);
 const material=(color,metalness,roughness)=>new THREE.MeshStandardMaterial({color,metalness,roughness});
 const walnut=material(0x462517,.1,.32),ivory=material(0xffefd0,.08,.24);
 const brass=material(0xeab65f,.76,.23),ebony=material(0x251e1b,.2,.29);
 const lit=new THREE.MeshBasicMaterial({color:0xf79016,toneMapped:false});
 function add(parent,geometry,finish,x,y,z){
   const mesh=new THREE.Mesh(geometry,finish);
   mesh.position.set(x,y,z);
   parent.add(mesh);
   return mesh;
 }
 const block=(w,h,d,r)=>new RoundedBoxGeometry(w,h,d,2,r);
 add(root,block(3.54,.28,1.57,.09),walnut,0,.14,0);
 add(root,block(3.48,.055,1.51,.02),brass,0,.3,0);
 add(root,block(3.39,1.2,1.04,.14),walnut,0,.88,0);
 const face=new THREE.Group();
 face.rotation.x=-.46;
 face.position.set(0,.88,.63);
 root.add(face);
 add(face,block(3.32,1.17,.37,.11),brass,0,0,0);
 add(face,block(3.24,1.1,.37,.09),ivory,0,0,.035);
 const bezel=block(1.44,.78,.10,.07),glass=new THREE.PlaneGeometry(1.31,.65);
 const socket=new THREE.CylinderGeometry(.29,.32,.12,32);
 const cap=block(1.19,.18,.71,.085),rim=block(1.22,.085,.73,.04);
 const lamp=new THREE.SphereGeometry(.059,12,8);
 const sides=['w','b'].map((side,i)=>{
   const x=i ? .79 : -.79;
   add(face,bezel,ebony,x,0,.23);
   const canvas=document.createElement('canvas');
   canvas.width=384;canvas.height=192;
   const ctx=canvas.getContext('2d');
   const map=new THREE.CanvasTexture(canvas);
   map.colorSpace=THREE.SRGBColorSpace;
   map.generateMipmaps=false;map.minFilter=THREE.LinearFilter;
   const screen=add(face,glass,new THREE.MeshBasicMaterial({map,toneMapped:false}),x,0,.285);
   const light=add(face,lamp,ebony,x,.463,.245);
   add(root,socket,brass,x,1.5,-.06);
   const key=new THREE.Group();
   root.add(key);key.position.set(x,1.69,-.06);
   add(key,rim,brass,0,-.07,0);
   add(key,cap,i?ebony:ivory,0,.02,0);
   for(const part of [screen,...key.children])part.userData.side=side;
   let last='',lastLanguage;
   function display(text){
     if(text===last&&lastLanguage===language)return false;
     lastLanguage=language;
     last=text;
     ctx.fillStyle=i?'#261e19':'#fff4da';ctx.fillRect(0,0,384,192);
     ctx.fillStyle=i?'#ffdf98':'#24180f';
     ctx.textAlign='center';
     ctx.font='bold 36px Arial';ctx.fillText(t(i?'BLACK':'WHITE'),192,44);
     ctx.font='bold 119px monospace';ctx.fillText(text,192,163,370);
     map.needsUpdate=true;
     return true;
   }
   return {key,light,side,display};
 });
 let running=null,pressed=null,start=0,uploads=0;
 return {
   root,
   get uploads(){return uploads;},
   layout(black,compact){
     const sign=black?-1:1;
     root.position.set(sign*(compact?3.7:8.42),-.78,sign*(compact?5.95:1.22));
     root.rotation.y=(black?Math.PI:0)-(compact ? .12 : .27);
   },
   update(white,black,next,reduced){
     let changed=false;
     for(const item of sides){
       if(item.display(item.side==='w'?white:black)){uploads++;changed=true;}
       if(next!==running){
         if(!next)pressed=null;
         const active=item.side===next;
         item.light.material=active?lit:ebony;
         item.key.position.y=active||!next?1.69:1.58;
         if(!reduced&&next&&item.side===running){pressed=item.key;start=performance.now();}
         changed=true;
       }
     }
     running=next;
     return changed;
   },
   hide(){running=null;pressed=null;for(const {key,light} of sides){key.position.y=1.69;light.material=ebony;}},
   advance(now){
     if(!pressed)return false;
     const t=THREE.MathUtils.clamp((now-start)/190,0,1);
     pressed.position.y=1.69-.11*t-.055*Math.sin(Math.PI*t);
     if(t===1)pressed=null;
     return !!pressed;
   },
   hit(ray){
     root.updateMatrixWorld(true);
     return ray.intersectObject(root,true)[0];
   }
 };
}
