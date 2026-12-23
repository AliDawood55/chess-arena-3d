import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {Chess} from 'chess.js';

const version='19.0.2',name='stockfish-19-lite-single';
const assets=fileURLToPath(new URL('../../web/public/engine/stockfish-19.0.2/',import.meta.url));
const pinned={js:'2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c',wasm:'ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de'};
const hash=b=>createHash('sha256').update(b).digest('hex');
const uciMove=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const nodes=12000;
// Only the already pinned, hash-verified build used by the game's web
// analysis runs here. No shell, remote input, dynamic executable or download.
export async function openMonthlyEngine(){
 const dir=await mkdtemp(join(tmpdir(),'arena-monthly-engine-'));let child,childDone,reader,waiter=null,closed=false,bytes=0;
 let timer,overall;
 const fail=error=>{closed=true;if(waiter){clearTimeout(timer);const reject=waiter.reject;waiter=null;reject(error);}child?.kill();};
 const close=async()=>{
  closed=true;clearTimeout(timer);clearTimeout(overall);
  if(waiter){const reject=waiter.reject;waiter=null;reject(Error('Engine closed'));}
  if(child){if(child.exitCode===null&&child.signalCode===null)child.kill();await childDone;}
  reader?.close();await rm(dir,{recursive:true,force:true});
 };
 try{
  for(const ext of ['js','wasm']){
   const b=await readFile(join(assets,name+'.'+ext));
   if(hash(b)!==pinned[ext])throw Error('Pinned engine integrity check failed');
   await writeFile(join(dir,name+'.'+ext),b,{flag:'wx'});
  }
  await writeFile(join(dir,'package.json'),'{"type":"commonjs"}',{flag:'wx'});
  child=spawn(process.execPath,[join(dir,name+'.js')],{cwd:dir,windowsHide:true,stdio:['pipe','pipe','pipe']});
  childDone=new Promise(resolve=>child.once('close',resolve));
  child.once('error',()=>fail(Error('Engine startup failed')));
  child.once('close',()=>fail(Error('Engine exited')));
  child.stdin.on('error',()=>fail(Error('Engine input failed')));
  child.stderr.on('data',b=>{bytes+=b.length;if(bytes>2*1024*1024)fail(Error('Engine output budget exceeded'));});
  reader=createInterface({input:child.stdout,crlfDelay:Infinity});
  reader.on('line',line=>{
   bytes+=Buffer.byteLength(line)+1;
   if(bytes>2*1024*1024||line.length>16384){fail(Error('Engine output budget exceeded'));return;}
   if(!waiter)return;
   waiter.lines.push(line);
   if(waiter.until(line)){clearTimeout(timer);const {resolve,lines}=waiter;waiter=null;resolve(lines);}
  });
  overall=setTimeout(()=>fail(Error('Engine overall deadline exceeded')),120000);
  const command=(commands,until)=>new Promise((resolve,reject)=>{
   if(closed||waiter){reject(Error('Engine unavailable'));return;}
   waiter={until,resolve,reject,lines:[]};
   timer=setTimeout(()=>fail(Error('Engine command deadline exceeded')),8000);
   child.stdin.write(commands.join('\n')+'\n');
  });
  await command(['uci'],l=>l==='uciok');
  await command(['setoption name Hash value 16','setoption name Threads value 1','isready'],l=>l==='readyok');
  return {close,search:async(fen,move=null)=>{
   // FEN is reconstructed by chess.js and revalidated; no UCI injection.
   const chess=new Chess(fen);
   if(chess.fen()!==fen||/[\r\n]/.test(fen))throw Error('Invalid engine position');
   const legal=chess.moves({verbose:true}).map(m=>m.from+m.to+(m.promotion||''));
   if(move!==null&&(!uciMove.test(move)||!legal.includes(move)))throw Error('Invalid engine move');
   await command(['ucinewgame','isready'],l=>l==='readyok');
   const lines=await command(['position fen '+fen,'go nodes '+nodes+(move?' searchmoves '+move:'')],l=>l.startsWith('bestmove '));
   const best=lines.at(-1).split(' ')[1];
   if(!uciMove.test(best)||!legal.includes(best)||(move!==null&&best!==move))throw Error('Invalid engine answer');
   let score=null;
   for(const line of lines){const m=/^info depth \d+.*\bscore (cp|mate) (-?\d+)\b/.exec(line);if(m&&!/\b(?:lowerbound|upperbound)\b/.test(line))score={type:m[1],value:Number(m[2])};}
   return {best,score};
  }};
 }catch(error){await close();throw error;}
}
export async function analyzeMonthlyGame(game,moves,{engineFactory=openMonthlyEngine}={}){
 if(game.state!=='finished'||game.competition!=='tournament'||!Array.isArray(moves)||moves.length>1000)throw Error('Unsupported completed tournament game');
 const chess=new Chess(game.initial_fen),candidates={w:[],b:[]},times={w:[],b:[]};
 let previous=null;
 for(let i=0;i<moves.length;i++){
  const row=moves[i],color=chess.turn(),played=row.from_square+row.to_square+(row.promotion||'');
  if(row.ply!==i+1||row.user_id!==(color==='w'?game.white_id:game.black_id)||!uciMove.test(played))throw Error('Game transcript mismatch');
  const legal=chess.moves({verbose:true});
  if(i>=8&&legal.length>=2)candidates[color].push({ply:i+1,fen:chess.fen(),played,legalCount:legal.length});
  const move=chess.move({from:row.from_square,to:row.to_square,...(row.promotion?{promotion:row.promotion}:{})});
  if(move.san!==row.san)throw Error('Game SAN mismatch');
  const at=new Date(row.created_at).getTime();
  if(!Number.isFinite(at)||(previous!==null&&at<previous))throw Error('Game timestamp mismatch');
  if(previous!==null)times[color].push(at-previous);previous=at;
 }
 if(chess.fen()!==game.current_fen)throw Error('Game final position mismatch');
 const sampled={};
 for(const color of ['w','b']){
  const pool=candidates[color],count=Math.min(12,pool.length);
  sampled[color]=Array.from({length:count},(_,i)=>pool[Math.floor(i*pool.length/count)]);
 }
 const total=sampled.w.length+sampled.b.length,evidence={engine:'Stockfish.js '+version+' Lite',engineSha256:pinned.wasm,nodesPerSearch:nodes,plies:moves.length,termination:game.reason,shortResignation:game.reason==='resign'&&moves.length<12,players:{}};
 let engine;
 try{
  if(total)engine=await engineFactory();
  for(const color of ['w','b']){
   const rows=[];
   for(const sample of sampled[color]){
    const best=await engine.search(sample.fen),actual=best.best===sample.played?best:await engine.search(sample.fen,sample.played);
    // Mate scores and bounded/absent scores are never coerced into centipawns.
    const cpLoss=best.score?.type==='cp'&&actual.score?.type==='cp'?Math.max(0,best.score.value-actual.score.value):null;
    rows.push({ply:sample.ply,played:sample.played,best:best.best,legalCount:sample.legalCount,bestScore:best.score,playedScore:actual.score,cpLoss});
   }
   const cp=rows.map(r=>r.cpLoss).filter(Number.isFinite),intervals=times[color].slice().sort((a,b)=>a-b);
   evidence.players[color]={samples:rows.length,eligiblePositions:candidates[color].length,topMoveMatches:rows.filter(r=>r.played===r.best).length,meanCentipawnLoss:cp.length?Math.round(cp.reduce((a,b)=>a+b,0)/cp.length):null,medianServerMoveIntervalMs:intervals.length?intervals[Math.floor(intervals.length/2)]:null,serverMoveIntervalSamples:intervals.length,lowerQuartileServerMoveIntervalMs:intervals.length?intervals[Math.floor((intervals.length-1)*.25)]:null,upperQuartileServerMoveIntervalMs:intervals.length?intervals[Math.floor((intervals.length-1)*.75)]:null,centipawnSamples:cp.length,positions:rows};
  }
  return {...evidence,sampleStatus:total>=12?'sampled':'limited',warning:'Bounded post-game engine and server timing signals are not proof of cheating. Independent contextual review is mandatory.'};
 }finally{await engine?.close();}
}
// A crashed worker leaves a bounded lease. A stale worker cannot overwrite a
// replacement worker's result. At most 3 attempts; failed jobs stay visible.
export async function queueMonthlyAnalysis(pool){
 return (await pool.query("INSERT INTO monthly_competition_analysis(game_id) SELECT g.id FROM monthly_competition_fixtures f JOIN games g ON g.id=f.game_id WHERE g.state='finished' AND NOT EXISTS(SELECT 1 FROM monthly_competition_analysis a WHERE a.game_id=g.id) ORDER BY g.ended_at,g.id LIMIT 100 ON CONFLICT DO NOTHING")).rowCount;
}
export async function runMonthlyAnalysis(pool,{engineFactory=openMonthlyEngine}={}){
 await queueMonthlyAnalysis(pool);
 await pool.query("UPDATE monthly_competition_analysis SET state='failed',lease_token=NULL,lease_until=NULL WHERE state='running' AND lease_until<=clock_timestamp() AND attempts>=3");
 const token=randomUUID(),claim=(await pool.query("WITH next AS (SELECT game_id FROM monthly_competition_analysis WHERE attempts<3 AND (state='pending' OR (state='running' AND lease_until<=clock_timestamp())) ORDER BY created_at,game_id LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE monthly_competition_analysis a SET state='running',attempts=a.attempts+1,lease_token=$1,lease_until=clock_timestamp()+interval '5 minutes' FROM next WHERE a.game_id=next.game_id RETURNING a.game_id,a.attempts",[token])).rows[0];
 if(!claim)return {state:'empty'};
 try{
  const game=(await pool.query('SELECT id,white_id,black_id,state,competition,initial_fen,current_fen,reason FROM games WHERE id=$1',[claim.game_id])).rows[0];
  const moves=(await pool.query('SELECT ply,user_id,from_square,to_square,promotion,san,created_at FROM game_moves WHERE game_id=$1 ORDER BY ply LIMIT 1001',[claim.game_id])).rows;
  const evidence=await analyzeMonthlyGame(game,moves,{engineFactory});
  const result=await pool.query("UPDATE monthly_competition_analysis SET state='complete',lease_token=NULL,lease_until=NULL,completed_at=clock_timestamp(),evidence=$3::jsonb WHERE game_id=$1 AND lease_token=$2 AND lease_until>clock_timestamp()",[claim.game_id,token,JSON.stringify(evidence)]);
  return {state:result.rowCount?'complete':'stale',samples:evidence.players.w.samples+evidence.players.b.samples};
 }catch{
  const result=await pool.query("UPDATE monthly_competition_analysis SET state=CASE WHEN attempts>=3 THEN 'failed' ELSE 'pending' END,lease_token=NULL,lease_until=NULL WHERE game_id=$1 AND lease_token=$2",[claim.game_id,token]);
  return {state:result.rowCount?(claim.attempts>=3?'failed':'retry'):'stale'};
 }
}
