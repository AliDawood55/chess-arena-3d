import type {TransactionGuard} from './mobile-proof.js';
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { Database } from './database.js';
import { Accounts } from './accounts.js';
import { config } from './config.js';
import {boardCatalog,boardCollection,cosmeticXpPerMatch,cosmeticDailyLimit,cosmeticMinPlies,levelFromXp,xpPerLevel} from './boards.js';

export const START_RATING=1200;
export const XP_PER_LEVEL=xpPerLevel;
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
  private readonly settings=config();
  constructor(private readonly db:Database){}
  private async award(client:PoolClient,user:string,code:string,gameId:string){
    await client.query('INSERT INTO user_achievements(user_id,code,game_id) VALUES($1,$2,$3) ON CONFLICT(user_id,code) DO NOTHING',[user,code,gameId]);
  }
  private async awardCosmeticXp(client:PoolClient,g:Finished,ordered:string[]){
    if(g.rated||g.competition!=='private'||!['checkmate','draw'].includes(g.reason||''))return;
    const plies=await client.query<{n:number}>('SELECT count(*)::int AS n FROM game_moves WHERE game_id=$1',[g.id]);
    if(plies.rows[0].n<cosmeticMinPlies)return;
    // Per-user locks in a stable order serialize the daily cap across all matches.
    await client.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE',[ordered]);
    for(const id of ordered){
      const opponent=id===g.white_id?g.black_id:g.white_id;
      await client.query(`INSERT INTO cosmetic_xp_events(game_id,user_id,opponent_id,xp)
        SELECT $1,$2,$3,$4 WHERE (SELECT count(*) FROM cosmetic_xp_events WHERE user_id=$2 AND earned_day=(now() AT TIME ZONE 'UTC')::date)<$5
        ON CONFLICT DO NOTHING`,[g.id,id,opponent,cosmeticXpPerMatch,cosmeticDailyLimit]);
    }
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
    // Cosmetic XP cannot grant coins or rating, and is capped independently.
    await this.awardCosmeticXp(client,g,ordered);
    // The friend API never creates rated games. No ranked rewards or rating for casual games.
    if(!g.rated||g.competition!=='ranked'||!['checkmate','draw','resign','timeout'].includes(g.reason||''))return;
    const eligibility=await client.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) AND verified_at IS NOT NULL',[ordered]);
    if(eligibility.rowCount!==2)return;
    const claimed=await client.query('INSERT INTO game_settlements(game_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING game_id',[gameId]);
    if(!claimed.rowCount)return;
    // Record a narrowly defined review signal, not a cheating verdict.
    // A legitimate disconnect or a beginner mistake may produce the same pattern.
    if(['resign','timeout'].includes(g.reason||'')&&score!==0.5){
      await client.query(`INSERT INTO fair_play_signals(game_id,user_id,kind)
        SELECT $1,$2,'early_loss' WHERE (SELECT count(*) FROM game_moves WHERE game_id=$1)<=4
        ON CONFLICT DO NOTHING`,[gameId,score===1?black:white]);
    }
    for(const id of ordered)await client.query('INSERT INTO ratings(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING',[id]);
    const locked=await client.query<Rating>('SELECT user_id,rating,games_played FROM ratings WHERE user_id=ANY($1::uuid[]) ORDER BY user_id FOR UPDATE',[ordered]);
    const old=new Map(locked.rows.map(row=>[row.user_id,row.rating]));
    const next=calculateElo(old.get(white)!,old.get(black)!,score);
    for(const id of ordered){
      const isWhite=id===white,after=isWhite?next.white:next.black,playerScore=isWhite?score:(1-score) as 0|0.5|1;
      await client.query('UPDATE ratings SET rating=$2,games_played=games_played+1,updated_at=now() WHERE user_id=$1',[id,after]);
      await client.query('INSERT INTO rating_events(game_id,user_id,previous_rating,new_rating) VALUES($1,$2,$3,$4)',[gameId,id,old.get(id),after]);
      // Hold new ranked currency and XP until anti-farming policy is reviewed.
      // Historical reward events and private cosmetic progression remain intact.
      if(playerScore===1)await this.award(client,id,'first_ranked_win',gameId);
    }
  }
  async profile(user:string){
    // Single statement snapshot: stats, rating, reward totals and badges share a database read snapshot.
    const {rows}=await this.db.pool.query<{played:number;wins:number;losses:number;draws:number;rating:number;ranked:number;xp:number;ranked_xp:number;cosmetic_xp:number;coins:number;selected_board_level:number;verified:boolean;restricted:boolean;earned:{code:string;earnedAt:string}[]}>(`
      WITH finished AS (
        SELECT result,white_id FROM games
        WHERE state='finished' AND competition IN ('private','casual') AND NOT rated AND result IS NOT NULL AND (white_id=$1 OR black_id=$1)
      ), stats AS (
        SELECT count(*)::int AS played,
          count(*) FILTER(WHERE (result='1-0' AND white_id=$1) OR (result='0-1' AND white_id<>$1))::int AS wins,
          count(*) FILTER(WHERE (result='0-1' AND white_id=$1) OR (result='1-0' AND white_id<>$1))::int AS losses,
          count(*) FILTER(WHERE result='1/2-1/2')::int AS draws
        FROM finished
      ), rewards AS (
        SELECT COALESCE(sum(xp),0)::int AS ranked_xp,COALESCE(sum(coins),0)::int AS coins FROM reward_events WHERE user_id=$1
      ), cosmetic AS (
        SELECT COALESCE(sum(xp),0)::int AS cosmetic_xp FROM cosmetic_xp_events WHERE user_id=$1
      )
      SELECT stats.*,COALESCE(r.rating,1200)::int AS rating,COALESCE(r.games_played,0)::int AS ranked,
        rewards.*,cosmetic.cosmetic_xp,(rewards.ranked_xp+cosmetic.cosmetic_xp)::int AS xp,u.selected_board_level,u.verified_at IS NOT NULL AS verified,COALESCE(u.ranked_restricted_until>clock_timestamp(),false) AS restricted,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('code',code,'earnedAt',earned_at) ORDER BY earned_at,code) FROM user_achievements WHERE user_id=$1),'[]'::jsonb) AS earned
      FROM stats CROSS JOIN rewards CROSS JOIN cosmetic JOIN users u ON u.id=$1 LEFT JOIN ratings r ON r.user_id=$1
    `,[user]);
    const s=rows[0];const earned=new Map(s.earned.map(a=>[a.code,a.earnedAt]));
    return {
      casual:{played:s.played,wins:s.wins,losses:s.losses,draws:s.draws},
      ranked:{rating:s.rating,gamesPlayed:s.ranked,provisional:s.ranked<10,enabled:this.settings.rankedEnabled,eligible:this.settings.rankedEnabled&&s.verified&&!s.restricted,restricted:s.restricted},
      rewards:{xp:s.xp,rankedXp:s.ranked_xp,cosmeticXp:s.cosmetic_xp,coins:s.coins,level:levelFromXp(s.xp),xpIntoLevel:s.xp%XP_PER_LEVEL,xpPerLevel:XP_PER_LEVEL},
      boardCollection:boardCollection(s.xp,s.cosmetic_xp,s.selected_board_level),
      achievements:badges.map(b=>({...b,earnedAt:earned.get(b.code)||null,unlocked:earned.has(b.code)}))
    };
  }
  async boards(user:string){return (await this.profile(user)).boardCollection;}
  async selectBoard(user:string,input:unknown,guard?:TransactionGuard){
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==1)throw new BadRequestException('Select a board ID');
    const id=(input as {boardId?:unknown}).boardId;
    const board=boardCatalog.find(b=>b.id===id);
    if(!board)throw new BadRequestException('Unknown board');
    // The session identifies the owner. No client-supplied XP or level is trusted.
    const save=(client:PoolClient|Database['pool'])=>client.query(`UPDATE users SET selected_board_level=$2 WHERE id=$1
      AND COALESCE((SELECT sum(xp) FROM reward_events WHERE user_id=$1),0)
          +COALESCE((SELECT sum(xp) FROM cosmetic_xp_events WHERE user_id=$1),0)>=$3 RETURNING id`,[user,board.level,(board.level-1)*XP_PER_LEVEL]);
    if(guard){
      const client=await this.db.pool.connect();
      try{await client.query('BEGIN');const saved=await save(client);if(!saved.rowCount)throw new ForbiddenException('Reach the required level to unlock this board');await guard(client);await client.query('COMMIT');}
      catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    }else if(!(await save(this.db.pool)).rowCount)throw new ForbiddenException('Reach the required level to unlock this board');
    return this.boards(user);
  }
  async leaderboard(limit:number,offset:number){
    const {rows}=await this.db.pool.query<{rank:number;username:string;rating:number;gamesPlayed:number}>(`
      WITH ranked AS (
        SELECT row_number() OVER(ORDER BY r.rating DESC,r.games_played DESC,r.user_id)::int AS rank,
          u.username,r.rating,r.games_played AS "gamesPlayed"
        FROM ratings r JOIN users u ON u.id=r.user_id
        WHERE r.games_played>0 AND u.verified_at IS NOT NULL AND (u.ranked_restricted_until IS NULL OR u.ranked_restricted_until<=clock_timestamp())
      ) SELECT * FROM ranked ORDER BY rank LIMIT $1 OFFSET $2
    `,[limit+1,offset]);
    return {players:rows.slice(0,limit),limit,offset,hasMore:rows.length>limit,rankedEnabled:this.settings.rankedEnabled};
  }
}
export function pageValue(value:unknown,fallback:number,min:number,max:number){
  if(value===undefined)return fallback;
  if(typeof value!=='string'||!/^\d{1,5}$/.test(value))throw new BadRequestException('Invalid pagination');
  const n=Number(value);if(n<min||n>max)throw new BadRequestException('Invalid pagination');return n;
}
@Controller()
export class ProgressionController {
  private readonly settings=config();
  constructor(private readonly accounts:Accounts,private readonly progression:Progression){}
  private async user(req:Request){
    const prefix=this.settings.cookieName+'=';
    const token=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(prefix))?.slice(prefix.length)||null;
    return (await this.accounts.me(token)).id;
  }
  @Get('me/progression') async me(@Req() req:Request){return this.progression.profile(await this.user(req));}
  @Get('me/boards') async boards(@Req() req:Request){return this.progression.boards(await this.user(req));}
  @Post('me/boards') @HttpCode(200)
  async selectBoard(@Req() req:Request,@Body() input:unknown){
    if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');
    return this.progression.selectBoard(await this.user(req),input);
  }
  @Get('leaderboard')
  async leaderboard(@Query('limit') limit:unknown,@Query('offset') offset:unknown){
    return this.progression.leaderboard(pageValue(limit,20,1,50),pageValue(offset,0,0,10000));
  }
}
