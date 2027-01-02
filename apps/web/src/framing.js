import {MathUtils} from 'three';

// Identical mirrored geometry for both seats. On portrait screens dolly
// backwards rather than stretching the perspective into a very wide lens.
export function frameBoard(camera,width,height,black=false,timed=false){
  const aspect=Math.max(.2,width/height);
  const pitch=MathUtils.degToRad(aspect<.8?58:aspect<1.25?50:42);
  const compact=aspect<1.18,usable=aspect<1.1?.96:.88;
  const fit=distance=>{
    const nearEdge=distance-4.45*Math.cos(pitch);
    const trayFit=5.86/((distance-2.8*Math.cos(pitch))*aspect*usable);
    const clockFit=!timed?0:compact?Math.max(.46,6.05/((distance-6.7*Math.cos(pitch))*aspect)):8.95/((distance-2.6)*aspect);
    return Math.max(clockFit,4.45/(nearEdge*aspect*usable),trayFit,height<530?.30:.26);
  };
  let distance=18.6;
  const lensLimit=Math.tan(MathUtils.degToRad(64/2));
  while(distance<45&&fit(distance)>lensLimit)distance+=.25;
  const tangent=fit(distance);
  camera.clearViewOffset();
  if(timed&&compact)camera.setViewOffset(width,height,width*.022,aspect>.78?height*.045:0,width,height);
  if(timed&&!compact)camera.setViewOffset(width,height,width*.107,0,width,height);
  camera.aspect=aspect;
  camera.fov=MathUtils.radToDeg(2*Math.atan(tangent));
  camera.far=Math.max(100,distance+75);
  camera.position.set(0,.44+distance*Math.sin(pitch),(black?-1:1)*distance*Math.cos(pitch));
  camera.lookAt(0,.44,0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return {distance,pitch};
}

// Orbit limits are relative to the player's assigned side, not world White.
// Keep online players on their own side; local play retains free orbit.
export function playerOrbitLimits(black,online,distance,pitch){
  const center=black?Math.PI:0,polar=Math.PI/2-pitch;
  const half=MathUtils.degToRad(18),tilt=MathUtils.degToRad(5);
  return {
    minAzimuthAngle:online?center-half:-Infinity,
    maxAzimuthAngle:online?center+half:Infinity,
    minPolarAngle:online?polar-tilt:0,
    maxPolarAngle:online?polar+tilt:Math.PI/2.65,
    minDistance:online?distance:8,
    maxDistance:Math.max(23,distance*1.25)
  };
}
