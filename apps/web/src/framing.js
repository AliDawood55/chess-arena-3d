import {MathUtils} from 'three';

// Fit the nearest two corners of the gold frame, including perspective.
export function frameBoard(camera,width,height){
  const aspect=width/height;
  const distance=18.6;
  const pitch=MathUtils.degToRad(aspect<.8?55:aspect<1.25?44:34);
  const nearEdge=distance-4.45*Math.cos(pitch);
  const usable=aspect<1.1?.96:.88;
  const tangent=Math.max(4.45/(nearEdge*aspect*usable),height<530?.285:.248);
  camera.aspect=aspect;
  camera.fov=MathUtils.radToDeg(2*Math.atan(tangent));
  camera.position.set(0,.44+distance*Math.sin(pitch),distance*Math.cos(pitch));
  camera.lookAt(0,.44,0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
