import {randomBytes, createHash} from 'node:crypto';
import {Chess} from 'chess.js';
import {isolatedNativeSchema} from '../../../apps/api/test/isolated-native-schema.mjs';
import {Database} from '../../../apps/api/dist/database.js';

export const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
export const white=id(1),black=id(2);
export async function isolated(run){
 const url=URL.parse(process.env.DATABASE_URL);
 if(process.env.NODE_ENV!=='test'||process.env.ARENA_V2_DB!=='1'||
    url?.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||url.port!=='55682'||
    url.pathname!=='/arena_v2_bench'||url.username!=='v2bench'||url.search||url.hash)
  throw Error('Dedicated local V2 test cluster required');
 const schema=await isolatedNativeSchema();
 try{
  const db=new Database();
  try{
   const tokens=new Map();
   for(const [user,name] of [[white,'White_Test'],[black,'Black_Test']]){
    await db.pool.query('INSERT INTO users(id,username,username_normalized,email,password_hash) VALUES($1,$2,$3,$4,$5)',
     [user,name,name.toLowerCase(),name+'@example.test','synthetic-only']);
    const token=randomBytes(32).toString('hex');
    tokens.set(user,token);
    await db.pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",
     [user,createHash('sha256').update(token).digest('hex')]);
   }
   return await run(db,tokens);
  }finally{await db.onModuleDestroy();}
 }finally{await schema.close();}
}

// Fixed ordering and seed with locked chess.js. Keep material on the board
// and advance pawns periodically. Every prefix must still be playable.
export function line(length){
 const chess=new Chess(),moves=[];
 let seed=61;
 while(moves.length<length){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const choices=chess.moves({verbose:true});
  const quiet=choices.filter(m=>!m.captured&&((moves.length%10===0)===(m.piece==='p')));
  const pool=quiet.length?quiet:choices;
  const move=chess.move(pool[seed%pool.length]);
  if(chess.isGameOver())throw Error('Synthetic history ended early');
  moves.push({ply:moves.length+1,user_id:move.color==='w'?white:black,client_move_id:id(moves.length+1),
   from_square:move.from,to_square:move.to,promotion:move.promotion??null,san:move.san,fen_after:chess.fen()});
 }
 return moves;
}

export async function seedGames(pool,ids,moves=[],initial=new Chess().fen()){
 await pool.query(`INSERT INTO games(id,white_id,black_id,state,version,initial_fen,current_fen)
   SELECT game,$2,$3,'active',$4,$5,$6 FROM unnest($1::uuid[]) game`,
   [ids,white,black,moves.length+1,initial,moves.at(-1)?.fen_after??initial]);
 if(moves.length)await pool.query(`INSERT INTO game_moves(game_id,ply,user_id,client_move_id,from_square,to_square,promotion,san,fen_after)
   SELECT game,m.* FROM unnest($1::uuid[]) game CROSS JOIN jsonb_to_recordset($2::jsonb)
   AS m(ply int,user_id uuid,client_move_id uuid,from_square text,to_square text,promotion text,san text,fen_after text)
   ORDER BY game,ply`,[ids,JSON.stringify(moves)]);
}
