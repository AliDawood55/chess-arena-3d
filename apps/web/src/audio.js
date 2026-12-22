import {preferences} from './preferences.js';

// Short original pitched knocks. An AudioContext is created only on a user gesture.
const pitches={
  select:[670],move:[235],land:[165],capture:[210,122],castle:[196,294],
  check:[523,659],mate:[392,494,587,784],promote:[440,660,880],
  start:[392,523],finish:[523,392,330]
};
let context,master;
export function unlock(){
  if(!window.AudioContext||preferences.mute||!preferences.volume)return;
  try{
    if(!context){
      context=new AudioContext();
      master=context.createGain();
      master.connect(context.destination);
      adjustVolume();
    }
    if(context.state==='suspended')context.resume().catch(()=>{});
  }catch{/* Gameplay remains available when audio is blocked. */}
}
export function adjustVolume(){
  if(master)master.gain.setTargetAtTime(preferences.mute?0:preferences.volume/100,context.currentTime,.01);
}
export function cue(name){
  if(!context||context.state==='closed'||preferences.mute||!preferences.volume||document.hidden)return;
  pitches[name].forEach((hz,i)=>{
    const start=context.currentTime+i*.085;
    const osc=context.createOscillator(),gain=context.createGain();
    const short=['land','move','select','capture'].includes(name);
    osc.type=short?'triangle':'sine';
    osc.frequency.setValueAtTime(hz,start);
    if(short)osc.frequency.exponentialRampToValueAtTime(hz*.59,start+.065);
    gain.gain.setValueAtTime(0,start);
    gain.gain.linearRampToValueAtTime(name==='move'?.049:.16,start+.005);
    gain.gain.exponentialRampToValueAtTime(.0001,start+(short?.11:.38));
    osc.connect(gain).connect(master);
    osc.onended=()=>{osc.disconnect();gain.disconnect();};
    osc.start(start);osc.stop(start+(short?.12:.4));
  });
}
