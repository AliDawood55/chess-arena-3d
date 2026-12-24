import pg from 'pg';
import {createMonthlyCompetition,freezeMonthlyCompetition} from '../dist/monthly-competition.js';
import {reviewMonthlyFixture} from '../dist/monthly-live.js';
import {reconcileMonthlyBracket,publishMonthlyChampion} from '../dist/monthly-bracket.js';
import {decideMonthlyAppeal} from '../dist/monthly-appeals.js';
import {rescheduleMonthlyFixture,cancelMonthlyCompetition} from '../dist/monthly-operations.js';
const [action,month,...rest]=process.argv.slice(2);
if(process.env.ARENA_MONTHLY_STAFF_ENABLED==='1')throw Error('Use authenticated staff administration in staff mode');
if(rest.some(value=>/^staff-[0-9a-f-]{36}$/i.test(value)))throw Error('Reserved authenticated staff identity');
const lengths={create:0,freeze:0,review:4,advance:0,publish:2,appeal:5,reschedule:4,cancel:2};
if(!Object.hasOwn(lengths,action)||!month||rest.length!==lengths[action])throw Error('Usage: create|freeze|advance YYYY-MM; review YYYY-MM FIXTURE accept|RESULT OPERATOR REASON; publish YYYY-MM OPERATOR REASON; appeal YYYY-MM FIXTURE PLAYER_UUID deny|RESULT OPERATOR REASON; reschedule YYYY-MM FIXTURE UTC_ISO OPERATOR REASON; cancel YYYY-MM OPERATOR REASON');
const url=new URL(process.env.DATABASE_URL||'');
if(!['postgresql:','postgres:'].includes(url.protocol)||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.searchParams.has('host')||url.searchParams.has('port')||!['development','test'].includes(process.env.NODE_ENV||'')||process.env.ARENA_MONTHLY_ENABLED!=='1')throw Error('Experimental operator tool requires explicitly enabled local development/test database');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2,connectionTimeoutMillis:5000});
try{
 const result=await (action==='create'?createMonthlyCompetition(pool,month):action==='freeze'?freezeMonthlyCompetition(pool,month):action==='advance'?reconcileMonthlyBracket(pool,month):action==='publish'?publishMonthlyChampion(pool,month,...rest):action==='appeal'?decideMonthlyAppeal(pool,month,...rest):action==='reschedule'?rescheduleMonthlyFixture(pool,month,...rest):action==='cancel'?cancelMonthlyCompetition(pool,month,...rest):reviewMonthlyFixture(pool,month,...rest));
 console.log(JSON.stringify(result,null,2));
}finally{await pool.end();}
