import {estimateClock} from './match-clock.js';

// Local and training games only. Private games always use the API clock.
export function localClock(mode,preset,now=()=>performance.now(),saved=null){
 if(mode==='off')return null;
 const [minutes,seconds]=preset.split('+').map(Number);
 const initialMs=minutes*60000,incrementMs=seconds*1000;
 const history=[];
 let clock={initialMs,incrementMs,whiteMs:initialMs,blackMs:initialMs,running:null};
 let started=0;
 if(saved){
   const valid=c=>c&&c.initialMs===initialMs&&c.incrementMs===incrementMs&&['w','b',null].includes(c.running)&&[c.whiteMs,c.blackMs].every(v=>Number.isFinite(v)&&v>=0&&v<=86400000)&&(!c.waiting||mode==='manual'&&c.running!==null);
   if(!valid(saved.clock)||!Array.isArray(saved.history)||saved.history.length>2048||!saved.history.every(valid))throw Error('Invalid saved clock');
   clock={...saved.clock};history.push(...saved.history.map(c=>({...c})));started=now();
 }
 function read(){
   return estimateClock(clock,now()-started);
 }
 function switchSide(){
   const side=clock.running;
   clock[side==='w'?'whiteMs':'blackMs']+=incrementMs;
   clock.running=side==='w'?'b':'w';
   clock.waiting=false;
   started=now();
 }
 return {
   read,
   serialize(){return {clock:read(),history:history.map(c=>({...c}))};},
   expired(){
     const view=read();
     return view.running&&(view.whiteMs===0||view.blackMs===0)?view.running:null;
   },
   move(side,over,computer){
     clock=read();
     history.push({...clock});
     started=now();
     clock.running=over?null:side;
     if(over)return;
     if(mode==='manual'&&!computer)clock.waiting=true;
     else switchSide();
   },
   press(side){
     if(!clock.waiting||clock.running!==side)return false;
     clock=read();
     switchSide();
     return true;
   },
   stop(){clock={...read(),running:null,waiting:false};},
   undo(){clock=history.pop()||clock;started=now();}
 };
}
