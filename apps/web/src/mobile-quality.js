// Coarse-pointer devices share the same models and gameplay. Conservative
// hints are deliberately optional: Safari does not expose deviceMemory.
// Explicit high quality always wins; no user-agent or device fingerprint.
export function graphicsProfile({quality='auto',coarse=false,memory,cores,dpr=1,width=0,height=0}={}){
 const knownLowMemory=Number.isFinite(memory)&&memory>0&&memory<=2;
 const knownLowCores=Number.isFinite(cores)&&cores>0&&cores<=4;
 const automaticLow=quality==='auto'&&coarse&&(knownLowMemory||knownLowCores);
 const low=quality==='low'||automaticLow;
 const cap=low?1:quality==='high'?2:coarse?1.25:1.5;
 const pixels=width>0&&height>0?width*height:0;
 const budget=quality==='high'||!coarse?Infinity:low?800000:1600000;
 const ratio=Math.min(Number.isFinite(dpr)&&dpr>0?dpr:1,cap,pixels?Math.sqrt(budget/pixels):Infinity);
 return {low,automaticLow,ratio,shadows:!low};
}
