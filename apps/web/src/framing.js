import {MathUtils} from 'three';

// Fit the nearest two corners of the gold frame, including perspective.
export function frameBoard(camera,width,height,black=false){
  const aspect=width/height;
  const distance=18.6;
  const pitch=MathUtils.degToRad(aspect<.8?55:aspect<1.25?46:38);
  const nearEdge=distance-4.45*Math.cos(pitch);
  const usable=aspect<1.1?.96:.88;
  const trayFit=5.86/((distance-2.8*Math.cos(pitch))*aspect*usable);
  const tangent=Math.max(4.45/(nearEdge*aspect*usable),trayFit,height<530?.30:.26);
  camera.aspect=aspect;
  camera.fov=MathUtils.radToDeg(2*Math.atan(tangent));
  camera.position.set(0,.44+distance*Math.sin(pitch),(black?-1:1)*distance*Math.cos(pitch));
  camera.lookAt(0,.44,0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
