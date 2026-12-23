import {BadRequestException,Body,ConflictException,Controller,ForbiddenException,Get,HttpCode,HttpException,Injectable,NotFoundException,Param,Post,Query,Req} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import type {Request} from 'express';
import type {PoolClient} from 'pg';
import {Accounts} from './accounts.js';
import {adjudicateWithdrawal} from './monthly-withdrawals.js';
import {tournamentRuleEvidence} from './monthly-rules.js';
import {loadFairPlayContext} from './fair-play-context.js';
import {Database} from './database.js';
import {config} from './config.js';
import {consume} from './http.js';
import {competitionMonth,createMonthlyCompetition,freezeMonthlyCompetition} from './monthly-competition.js';
import {monthlyEnabled,monthlyFixtureId,reviewMonthlyFixture} from './monthly-live.js';
import {publishMonthlyChampion,reconcileMonthlyBracket,validReason} from './monthly-bracket.js';
import {decideMonthlyAppeal} from './monthly-appeals.js';
import {cancelMonthlyCompetition,rescheduleMonthlyFixture} from './monthly-operations.js';

export const monthlyStaffEnabled=()=>monthlyEnabled()&&process.env.ARENA_MONTHLY_STAFF_ENABLED==='1';
const permissions={
 admin:['create','freeze','advance','reschedule','cancel','publish','withdraw'],
 arbiter:['review','appeal','resolve-withdrawal'],
 reviewer:['report']
} as const;
type Role=keyof typeof permissions;
type Action=typeof permissions[Role][number];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fields={
 create:[],freeze:[],advance:[],cancel:[],publish:[],
 review:['fixtureId','decision'],appeal:['fixtureId','appellantId','decision'],
 reschedule:['fixtureId','scheduledAt'],report:['fixtureId','reportId','decision'],withdraw:['playerId'],'resolve-withdrawal':['playerId']
} as const;
function parseAction(input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new BadRequestException('Invalid staff action');
 const data=input as Record<string,unknown>;
 if(typeof data.action!=='string'||!Object.hasOwn(fields,data.action)||!validReason(data.reason))throw new BadRequestException('Invalid staff action or justification');
 const action=data.action as Action,expected=['action','reason',...fields[action]];
 if(Object.keys(data).length!==expected.length||expected.some(k=>!Object.hasOwn(data,k)))throw new BadRequestException('Unexpected staff fields');
 return {action,reason:data.reason.trim(),data};
}
function requireRole(role:Role,action:Action){
 if(!(permissions[role] as readonly string[]).includes(action))throw new ForbiddenException('Staff permission denied');
}
async function requireStaff(client:PoolClient,user:string):Promise<Role>{
 const row=(await client.query<{role:Role}>("SELECT s.role FROM monthly_staff s JOIN users u ON u.id=s.user_id WHERE s.user_id=$1 AND s.revoked_at IS NULL AND u.verified_at IS NOT NULL AND u.deleted_at IS NULL FOR SHARE OF s",[user])).rows[0];
 if(!row||!Object.hasOwn(permissions,row.role))throw new ForbiddenException('Staff permission denied');
 return row.role;
}
async function scope(client:PoolClient,user:string,month:string,lock=false){
 if(lock&&!(await client.query('SELECT 1 FROM monthly_competitions WHERE month=$1 FOR UPDATE',[month])).rowCount)throw new NotFoundException('Tournament unavailable');
 if((await client.query('SELECT 1 FROM monthly_competition_entries WHERE month=$1 AND user_id=$2',[month,user])).rowCount)throw new ForbiddenException('Staff cannot administer their own tournament');
}
async function audit(client:PoolClient,user:string,role:Role,month:string,action:string,reason:string,fixtureId:string|null=null,targetId:string|null=null){
 await client.query('INSERT INTO monthly_staff_audit(actor_id,actor_role,month,action,justification,fixture_id,target_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[user,role,month,action,reason,fixtureId,targetId]);
}
async function reportDecision(client:PoolClient,month:string,id:string,input:unknown,decision:unknown,operator:string,reason:string){
 if(typeof input!=='string'||!uuid.test(input)||!['dismiss','review'].includes(String(decision))||typeof decision!=='string')throw new BadRequestException('Invalid report decision');
 const r=(await client.query<{id:string;subject_id:string}>("SELECT r.id,r.subject_id FROM fair_play_reports r JOIN monthly_competition_fixtures f ON f.game_id=r.game_id WHERE r.id=$1 AND f.month=$2 AND f.fixture_id=$3 AND r.status='pending' AND f.reviewed_at IS NULL FOR UPDATE OF r",[input,month,id])).rows[0];
 if(!r)throw new ConflictException('Pending tournament report unavailable');
 await client.query('UPDATE fair_play_reports SET status=$2,reviewed_at=clock_timestamp() WHERE id=$1',[r.id,decision==='dismiss'?'dismissed':'reviewed']);
 await client.query('INSERT INTO fair_play_audit(id,report_id,subject_id,action,operator_name,justification,restricted_until) SELECT $1,$2,u.id,$3,$4,$5,u.ranked_restricted_until FROM users u WHERE u.id=$6',[randomUUID(),r.id,decision,operator,reason,r.subject_id]);
 return {reviewed:true};
}
@Injectable()
export class MonthlyStaff {
 constructor(private readonly db:Database,private readonly accounts:Accounts){}
 private async access<T>(token:string|null,write:boolean,fn:(client:PoolClient,user:string,role:Role)=>Promise<T>){
  if(!monthlyStaffEnabled())throw new NotFoundException('Staff administration unavailable');
  const user=await this.accounts.me(token);
  if(!await consume(this.db,'monthly-staff:'+user.id+(write?':write':':read'),write?20:60,60))throw new HttpException('Try again later',429);
  // Session revocation, staff revocation and role changes serialize with the
  // actual domain write and audit on the same connection.
  return this.accounts.withShopAccount(token,async(client,id)=>fn(client,id,await requireStaff(client,id)));
 }
 list(token:string|null){return this.access(token,false,async(client,_user,role)=>{
  const months=(await client.query("SELECT t.month,CASE WHEN p.month IS NOT NULL THEN 'published' ELSE t.state END AS state,t.registration_opens_at,t.first_round_at FROM monthly_competitions t LEFT JOIN monthly_competition_publications p USING(month) ORDER BY t.month DESC LIMIT 24")).rows;
  return {role,actions:permissions[role],months};
 });}
 overview(token:string|null,input:unknown,offsetValue:unknown){
  return this.access(token,false,async(client,user,role)=>{
   const month=competitionMonth(input),offset=offsetValue===undefined?0:typeof offsetValue==='string'&&/^\d{1,5}$/.test(offsetValue)?Number(offsetValue):-1;
   if(offset<0||offset>10000)throw new BadRequestException('Invalid page offset');
   await scope(client,user,month);
   const event=(await client.query("SELECT t.month,t.state,t.rules_version,t.first_round_at,t.registration_opens_at,t.registration_closes_at,t.checkin_closes_at,(p.month IS NOT NULL) AS published FROM monthly_competitions t LEFT JOIN monthly_competition_publications p USING(month) WHERE t.month=$1",[month])).rows[0];
   if(!event)throw new NotFoundException('Tournament unavailable');
   const counts=(await client.query("SELECT count(*) FILTER (WHERE withdrawn_at IS NULL)::int AS registered,count(*) FILTER (WHERE checked_in_at IS NOT NULL AND withdrawn_at IS NULL)::int AS checked_in,count(*) FILTER (WHERE draw_number IS NOT NULL)::int AS selected,count(*) FILTER (WHERE withdrawn_at IS NOT NULL)::int AS withdrawn FROM monthly_competition_entries WHERE month=$1",[month])).rows[0];
   const fixtures=(await client.query("SELECT f.fixture_id,f.round_number,f.scheduled_at,f.time_control,f.reviewed_result,f.reviewed_at,g.state AS game_state,g.result AS game_result,CASE WHEN w.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(w.display_name,w.username) END AS white,CASE WHEN b.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(b.display_name,b.username) END AS black,(SELECT count(*)::int FROM monthly_competition_appeals a WHERE a.month=f.month AND a.fixture_id=f.fixture_id AND a.decision='pending') AS appeals,(SELECT count(*)::int FROM fair_play_reports r WHERE r.game_id=f.game_id AND r.status='pending') AS reports,z.state AS analysis_state FROM monthly_competition_fixtures f JOIN users w ON w.id=f.white_id JOIN users b ON b.id=f.black_id LEFT JOIN games g ON g.id=f.game_id LEFT JOIN monthly_competition_analysis z ON z.game_id=f.game_id WHERE f.month=$1 ORDER BY f.round_number,f.fixture_id LIMIT 101 OFFSET $2",[month,offset])).rows;
   const roster=role==='reviewer'?[]:(await client.query("SELECT e.user_id AS id,e.group_number,e.withdrawn_at,e.withdrawal_resolved_at,CASE WHEN u.deleted_at IS NOT NULL THEN 'Deleted player' ELSE COALESCE(u.display_name,u.username) END AS name FROM monthly_competition_entries e JOIN users u ON u.id=e.user_id WHERE e.month=$1 AND e.draw_number IS NOT NULL ORDER BY e.group_number,e.seat_number LIMIT 100",[month])).rows;
   return {role,actions:permissions[role],event,counts,roster,fixtures:fixtures.slice(0,100),nextOffset:fixtures.length>100?offset+100:null};
  });
 }
 inspect(token:string|null,input:unknown,fixture:unknown){
  return this.access(token,false,async(client,user,role)=>{
   if(role==='admin')throw new ForbiddenException('Evidence requires arbiter or reviewer permission');
   const month=competitionMonth(input),id=monthlyFixtureId(fixture);
   await scope(client,user,month);
   const f=(await client.query('SELECT fixture_id,game_id,scheduled_at,reviewed_result,reviewed_at,reviewer,review_reason FROM monthly_competition_fixtures WHERE month=$1 AND fixture_id=$2',[month,id])).rows[0];
   if(!f)throw new NotFoundException('Fixture unavailable');
   const game=f.game_id?(await client.query('SELECT initial_fen,current_fen,result,reason,state FROM games WHERE id=$1',[f.game_id])).rows[0]??null:null;
   const moves=f.game_id?(await client.query('SELECT ply,san,created_at FROM game_moves WHERE game_id=$1 ORDER BY ply LIMIT 513',[f.game_id])).rows:[];
   const engine=f.game_id?(await client.query('SELECT state,attempts,completed_at,evidence FROM monthly_competition_analysis WHERE game_id=$1',[f.game_id])).rows[0]??null:null;
   const reports=f.game_id?(await client.query('SELECT id,reason,status,CASE WHEN subject_id=(SELECT white_id FROM games WHERE id=$1) THEN $2 ELSE $3 END AS subject_color FROM fair_play_reports WHERE game_id=$1 ORDER BY created_at,id',[f.game_id,'white','black'])).rows:[];
   const appeals=role==='arbiter'?(await client.query('SELECT a.appellant_id,a.reason,a.decision,a.original_result,a.corrected_result,CASE WHEN a.appellant_id=f.white_id THEN $3::text ELSE $4::text END AS appellant_color FROM monthly_competition_appeals a JOIN monthly_competition_fixtures f USING(month,fixture_id) WHERE a.month=$1 AND a.fixture_id=$2 ORDER BY a.created_at,a.appellant_id',[month,id,'white','black'])).rows:[];
   await audit(client,user,role,month,'inspect','Accessed private fixture evidence',id);
   const canDecideAppeal=role==='arbiter'&&!!(await client.query("SELECT 1 FROM monthly_competition_fixtures f JOIN monthly_staff_audit a ON a.month=f.month AND a.fixture_id=f.fixture_id AND a.action='review' AND f.reviewer='staff-'||a.actor_id::text WHERE f.month=$1 AND f.fixture_id=$2 AND a.actor_id<>$3",[month,id,user])).rowCount;
   const context=f.game_id&&game?.state==='finished'?await loadFairPlayContext(client,f.game_id,engine?.evidence):null;
   const rules=game?.state==='finished'?tournamentRuleEvidence(game.current_fen,game.result,game.reason):null;
   return {role,fixture:f,game,rules,moves:moves.slice(0,512),movesTruncated:moves.length>512,engine,context,reports,appeals,canDecideAppeal,warning:'Evidence is not a cheating verdict. Human review is required.'};
  });
 }
 history(token:string|null,input:unknown){
  return this.access(token,false,async(client,user,role)=>{
   if(role!=='admin')throw new ForbiddenException('Audit requires admin permission');
   const month=competitionMonth(input);await scope(client,user,month);
   const records=(await client.query('SELECT id,actor_id,actor_role,action,fixture_id,target_id,justification,created_at FROM monthly_staff_audit WHERE month=$1 ORDER BY id DESC LIMIT 100',[month])).rows;
   await audit(client,user,role,month,'audit-read','Accessed staff decision history');
   return {role,records};
  });
 }
 act(token:string|null,input:unknown,body:unknown){
  return this.access(token,true,async(client,user,role)=>{
   const month=competitionMonth(input),{action,reason,data}=parseAction(body);
   requireRole(role,action);
   await scope(client,user,month,action!=='create');
   const id=Object.hasOwn(data,'fixtureId')?monthlyFixtureId(data.fixtureId):null;
   const operator='staff-'+user;
   let result:unknown,target:string|null=null;
   switch(action){
    case 'create':result=await createMonthlyCompetition(client,month);break;
    case 'freeze':result=await freezeMonthlyCompetition(client,month);break;
    case 'advance':result=await reconcileMonthlyBracket(client,month);break;
    case 'reschedule':result=await rescheduleMonthlyFixture(client,month,id!,data.scheduledAt,operator,reason);break;
    case 'cancel':result=await cancelMonthlyCompetition(client,month,operator,reason);break;
    case 'publish':result=await publishMonthlyChampion(client,month,operator,reason);break;
    case 'review':result=await reviewMonthlyFixture(client,month,id!,data.decision,operator,reason);break;
    case 'appeal':{
     if(typeof data.appellantId!=='string'||!uuid.test(data.appellantId))throw new BadRequestException('Invalid appellant');
     target=data.appellantId;
     // Legacy free-form names cannot prove reviewer independence. Only
     // authenticated first reviews from this system may be appealed here.
     const prior=(await client.query("SELECT 1 FROM monthly_competition_fixtures f JOIN monthly_staff_audit a ON a.month=f.month AND a.fixture_id=f.fixture_id AND a.action='review' AND f.reviewer='staff-'||a.actor_id::text WHERE f.month=$1 AND f.fixture_id=$2 AND a.actor_id<>$3",[month,id,user])).rowCount;
     if(!prior)throw new ConflictException('Independent authenticated initial reviewer required');
     result=await decideMonthlyAppeal(client,month,id!,target,data.decision,operator,reason);break;
    }
    case 'withdraw':
    case 'resolve-withdrawal':{
     if(typeof data.playerId!=='string'||!uuid.test(data.playerId))throw new BadRequestException('Invalid participant');
     target=data.playerId;
     result=await adjudicateWithdrawal(client,month,target,user,action==='resolve-withdrawal');break;
    }
    case 'report':{
     result=await reportDecision(client,month,id!,data.reportId,data.decision,operator,reason);
     target=String(data.reportId);break;
    }
   }
   await audit(client,user,role,month,action,reason,id,target);
   return {result};
  });
 }
}
@Controller('staff/monthly')
export class MonthlyStaffController {
 private readonly settings=config();
 constructor(private readonly staff:MonthlyStaff){}
 private token(req:Request){
  const prefix=this.settings.cookieName+'=';
  const found=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(prefix));
  return found.length===1?found[0].slice(prefix.length):null;
 }
 @Get() list(@Req() req:Request){return this.staff.list(this.token(req));}
 @Get(':month/audit') history(@Req() req:Request,@Param('month') month:string){return this.staff.history(this.token(req),month);}
 @Get(':month/fixtures/:id') inspect(@Req() req:Request,@Param('month') month:string,@Param('id') id:string){return this.staff.inspect(this.token(req),month,id);}
 @Get(':month') overview(@Req() req:Request,@Param('month') month:string,@Query('offset') offset:unknown){return this.staff.overview(this.token(req),month,offset);}
 @Post(':month/actions') @HttpCode(200)
 act(@Req() req:Request,@Param('month') month:string,@Body() data:unknown){
  if(req.headers.origin!==this.settings.appOrigin)throw new ForbiddenException('Origin not allowed');
  return this.staff.act(this.token(req),month,data);
 }
}
