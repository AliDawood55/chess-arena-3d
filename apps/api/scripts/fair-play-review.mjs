// Private operator tool: run only with a restricted database account.
// No moderation endpoint, no automatic verdict, no credentials in output.
import pg from 'pg';
import {reviewQueue,inspectReport,applyReview} from '../dist/fair-play-review.js';
const [command,id,operator,justification,rawDays,...extra]=process.argv.slice(2);
let pool;
try{
 if(!process.env.DATABASE_URL||extra.length)throw Error('Configuration or arguments invalid');
 pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,statement_timeout:10000,lock_timeout:2000});
 let result;
 if(/^staff-[0-9a-f-]{36}$/i.test(operator||''))throw Error('Reserved authenticated staff identity');
 if(process.env.ARENA_MONTHLY_STAFF_ENABLED==='1'&&['dismiss','review','restrict','clear'].includes(command)&&id&&
    (await pool.query("SELECT 1 FROM fair_play_reports r JOIN games g ON g.id=r.game_id WHERE r.id=$1 AND g.competition='tournament'",[id])).rowCount)throw Error('Use authenticated tournament staff review');
 if(command==='list'&&!id)result=await reviewQueue(pool);
 else if(command==='inspect'&&id&&!operator)result=await inspectReport(pool,id);
 else if(['dismiss','review','restrict','clear'].includes(command)&&id&&operator&&justification&&(command==='restrict'?/^\d+$/.test(rawDays||''):rawDays===undefined))result=await applyReview(pool,id,command,operator,justification,Number(rawDays||0));
 else throw Error('Usage: fair-play-review.mjs list | inspect REPORT_ID | dismiss|review|clear REPORT_ID OPERATOR "JUSTIFICATION" | restrict REPORT_ID OPERATOR "JUSTIFICATION" DAYS');
 console.log(JSON.stringify(result,null,2));
}catch(error){console.error('Fair-play review failed. Check command, report and restricted database access.');process.exitCode=1;}
finally{if(pool)await pool.end();}
