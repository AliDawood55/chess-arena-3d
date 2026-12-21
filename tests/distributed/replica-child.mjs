// Test-only process entrypoint, never registered as an HTTP route.
import {startApp} from '../../apps/api/dist/app.js';
import {Database} from '../../apps/api/dist/database.js';
import {consume} from '../../apps/api/dist/http.js';
import {Metrics} from '../../apps/api/dist/metrics.js';
const app=await startApp(0,'127.0.0.1');
process.on('message',async message=>{
 if(message.kind==='budget'){
  try{process.send?.({id:message.id,allowed:await consume(app.get(Database),message.key,message.limit,60)});}
  catch{process.send?.({id:message.id,error:'budget failed'});}
 }
});
process.on('disconnect',async()=>{await app.close();process.exit(0);});
process.send?.({port:app.getHttpServer().address().port,metricsPort:app.get(Metrics).port});
