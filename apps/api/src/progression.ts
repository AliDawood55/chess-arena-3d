import { BadRequestException, Controller, Get, Injectable, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { Database } from './database.js';
import { Accounts } from './accounts.js';
import { config } from './config.js';

export const START_RATING=1200;
export const XP_PER_LEVEL=100;
export function calculateElo(white:number,black:number,whiteScore:0|0.5|1){
  const expected=1/(1+10**((black-white)/400));
  const delta=Math.round(32*(whiteScore-expected));
  return {white:Math.max(0,white+delta),black:Math.max(0,black-delta)};
}
export function matchReward(score:0|0.5|1){
  return score===1?{xp:30,coins:10}:score===0.5?{xp:20,coins:6}:{xp:10,coins:3};
}
type Finished={id:string;white_id:string;black_id:string|null;state:string;result:string|null;reason:string|null;competition:string;rated:boolean};
type Rating={user_id:string;rating:number;games_played:number};
const badges=[
  {code:'first_completed_match',title:'First full match',description:'Finish a match by checkmate or draw.',cosmetic:'Arena newcomer badge'},
  {code:'first_checkmate',title:'Checkmate!',description:'Win a match by checkmate.',cosmetic:'Checkmate profile badge'},
  {code:'first_ranked_win',title:'Ranked contender',description:'Win your first eligible ranked match.',cosmetic:'Ranked contender badge'}
] as const;

@Injectable()
export class Progression {
  constructor(private readonly db:Database){}
  private async award(client:PoolClient,user:string,code:string,gameId:string){
    await client.query('INSERT INTO user_achievements(user_id,code,game_id) VALUES($1,$2,$3) ON CONFLICT(user_id,code) DO NOTHING',[user,code,gameId]);
  }
  // Called only within the transaction that persists a server-authoritative terminal state.
  // Reads the persisted row instead of accepting any rating, result or reward from the client.
  async settleFinishedGame(client:PoolClient,gameId:string){
    const {rows}=await client.query<Finished>('SELECT id,white_id,black_id,state,result,reason,competition,rated FROM games WHERE id=$1 FOR UPDATE',[gameId]);
    const g=rows[0];
    if(!g||g.state!=='finished'||!g.black_id||g.white_id===g.black_id||!['1-0','0-1','1/2-1/2'].includes(g.result||''))return;
    const white=g.white_id,black=g.black_id;
    const score:0|0.5|1=g.result==='1-0'?1:g.result==='0-1'?0:0.5;
    // Acquire the same user order for simultaneous matches to avoid reversed lock order.
    const ordered=[white,black].sort();
    if(g.reason==='checkmate'||g.reason==='draw'){
      for(const id of ordered)await this.award(client,id,'first_completed_match',gameId);
      if(g.reason==='checkmate'&&score!==0.5)await this.award(client,score===1?white:black,'first_checkmate',gameId);
    }
    // The friend API never creates rated games. Do not grant repeatable rewards or rating for casual games.
    if(!g.rated||g.competition!=='ranked'||!['checkmate','draw','resign'].includes(g.reason||''))return;
    const eligibility=await client.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) AND verified_at IS NOT NULL',[ordered]);
    if(eligibility.rowCount!==2)return;
    const claimed=await client.query('INSERT INTO game_settlements(game_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING game_id',[gameId]);
    if(!claimed.rowCount)return;
    for(const id of ordered)await client.query('INSERT INTO ratings(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING',[id]);
    const locked=await client.query<Rating>('SELECT user_id,rating,games_played FROM ratings WHERE user_id=ANY($1::uuid[]) ORDER BY user_id FOR UPDATE',[ordered]);
    const old=new Map(locked.rows.map(row=>[row.user_id,row.rating]));
    const next=calculateElo(old.get(white)!,old.get(black)!,score);
    for(const id of ordered){
      const isWhite=id===white,after=isWhite?next.white:next.black,playerScore=isWhite?score:(1-score) as 0|0.5|1;
      const reward=matchReward(playerScore);
      await client.query('UPDATE ratings SET rating=$2,games_played=games_played+1,updated_at=now() WHERE user_id=$1',[id,after]);
      await client.query('INSERT INTO rating_events(game_id,user_id,previous_rating,new_rating) VALUES($1,$2,$3,$4)',[gameId,id,old.get(id),after]);
      await client.query('INSERT INTO reward_events(game_id,user_id,xp,coins) VALUES($1,$2,$3,$4)',[gameId,id,reward.xp,reward.coins]);
      if(playerScore===1)await this.award(client,id,'first_ranked_win',gameId);
    }
  }
  async profile(user:string){
    // Single statement snapshot: stats, rating, reward totals and badges share a database read snapshot.
    const {rows}=await this.db.pool.query<{played:number;wins:number;losses:number;draws:number;rating:number;ranked:number;xp:number;coins:number;earned:{code:string;earnedAt:string}[]}>(`
      WITH finished AS (
        SELECT result,white_id FROM games
        WHERE state='finished' AND competition='private' AND result IS NOT NULL AND (white_id=$1 OR black_id=$1)
      ), stats AS (
        SELECT count(*)::int AS played,
          count(*) FILTER(WHERE (result='1-0' AND white_id=$1) OR (result='0-1' AND white_id<>$1))::int AS wins,
          count(*) FILTER(WHERE (result='0-1' AND white_id=$1) OR (result='1-0' AND white_id<>$1))::int AS losses,
          count(*) FILTER(WHERE result='1/2-1/2')::int AS draws
        FROM finished
      ), rewards AS (
        SELECT COALESCE(sum(xp),0)::int AS xp,COALESCE(sum(coins),0)::int AS coins FROM reward_events WHERE user_id=$1
      )
      SELECT stats.*,COALESCE(r.rating,1200)::int AS rating,COALESCE(r.games_played,0)::int AS ranked,
        rewards.*,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('code',code,'earnedAt',earned_at) ORDER BY earned_at,code) FROM user_achievements WHERE user_id=$1),'[]'::jsonb) AS earned
      FROM stats CROSS JOIN rewards LEFT JOIN ratings r ON r.user_id=$1
    `,[user]);
    const s=rows[0];const earned=new Map(s.earned.map(a=>[a.code,a.earnedAt]));
    return {
      casual:{played:s.played,wins:s.wins,losses:s.losses,draws:s.draws},
      ranked:{rating:s.rating,gamesPlayed:s.ranked,provisional:s.ranked<10,enabled:false},
      rewards:{xp:s.xp,coins:s.coins,level:1+Math.floor(s.xp/XP_PER_LEVEL),xpIntoLevel:s.xp%XP_PER_LEVEL,xpPerLevel:XP_PER_LEVEL},
      achievements:badges.map(b=>({...b,earnedAt:earned.get(b.code)||null,unlocked:earned.has(b.code)}))
    };
  }
  async leaderboard(limit:number,offset:number){
    const {rows}=await this.db.pool.query<{rank:number;username:string;rating:number;gamesPlayed:number}>(`
      WITH ranked AS (
        SELECT row_number() OVER(ORDER BY r.rating DESC,r.games_played DESC,r.user_id)::int AS rank,
          u.username,r.rating,r.games_played AS "gamesPlayed"
        FROM ratings r JOIN users u ON u.id=r.user_id
        WHERE r.games_played>0 AND u.verified_at IS NOT NULL
      ) SELECT * FROM ranked ORDER BY rank LIMIT $1 OFFSET $2
    `,[limit+1,offset]);
    return {players:rows.slice(0,limit),limit,offset,hasMore:rows.length>limit,rankedEnabled:false};
  }
}
function pageValue(value:unknown,fallback:number,min:number,max:number){
  if(value===undefined)return fallback;
  if(typeof value!=='string'||!/^\d{1,5}$/.test(value))throw new BadRequestException('Invalid pagination');
  const n=Number(value);if(n<min||n>max)throw new BadRequestException('Invalid pagination');return n;
}
@Controller()
export class ProgressionController {
  private readonly settings=config();
  constructor(private readonly accounts:Accounts,private readonly progression:Progression){}
  @Get('me/progression')
  async me(@Req() req:Request){
    const prefix=this.settings.cookieName+'=';
    const token=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(prefix))?.slice(prefix.length)||null;
    const user=await this.accounts.me(token);return this.progression.profile(user.id);
  }
  @Get('leaderboard')
  async leaderboard(@Query('limit') limit:unknown,@Query('offset') offset:unknown){
    return this.progression.leaderboard(pageValue(limit,20,1,50),pageValue(offset,0,0,10000));
  }
}
