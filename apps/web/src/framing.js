import {MathUtils} from 'three';

// Fit the nearest two corners of the gold frame, including perspective.
export function frameBoard(camera,width,height,black=false,timed=false){
  const aspect=width/height;
  const distance=18.6;
  const pitch=MathUtils.degToRad(aspect<.8?55:aspect<1.25?46:38);
  const nearEdge=distance-4.45*Math.cos(pitch);
  const usable=aspect<1.1?.96:.88;
  const trayFit=5.86/((distance-2.8*Math.cos(pitch))*aspect*usable);
  const compact=aspect<1.18;
  const clockFit=!timed?0:compact?Math.max(.46,6.05/((distance-6.7*Math.cos(pitch))*aspect)):8.95/(16*aspect);
  const tangent=Math.max(clockFit,4.45/(nearEdge*aspect*usable),trayFit,height<530?.30:.26);
  camera.clearViewOffset();
  // On nearly square screens the front clock needs clearance above the
  // bottom controls. Balance the right-hand case against the left tray.
  if(timed&&compact)camera.setViewOffset(width,height,width*.022,aspect>.78?height*.045:0,width,height);
  if(timed&&!compact)camera.setViewOffset(width,height,width*.107,0,width,height);
  camera.aspect=aspect;
  camera.fov=MathUtils.radToDeg(2*Math.atan(tangent));
  camera.position.set(0,.44+distance*Math.sin(pitch),(black?-1:1)*distance*Math.cos(pitch));
  camera.lookAt(0,.44,0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
