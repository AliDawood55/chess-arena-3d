// Optional, local-staging-only scrape transport. The original loopback
// exporter remains available. Never bind the authenticated endpoint to all
// interfaces or to the game/database network.
import {createServer,type Server} from 'node:http';
import {networkInterfaces} from 'node:os';
import {readFile,stat} from 'node:fs/promises';
import {timingSafeEqual} from 'node:crypto';

const port=9465;
const monitoringPrefix='172.30.43.';
export async function startMetricsScrape(snapshot:()=>string):Promise<Server|null>{
 const path=process.env.ARENA_MONITORING_TOKEN_FILE;
 if(path===undefined)return null;
 if(process.env.NODE_ENV!=='development')throw Error('Monitoring scrape transport is local staging only');
 const addresses=Object.values(networkInterfaces()).flatMap(entries=>entries??[])
  .filter(info=>info.family==='IPv4'&&!info.internal&&info.address.startsWith(monitoringPrefix));
 if(addresses.length!==1)throw Error('Expected exactly one private monitoring interface');
 const address=addresses[0].address;
 let token:string;
 try{
  const metadata=await stat(path);
  if(!metadata.isFile()||metadata.size>128)throw Error('Invalid secret file');
  token=(await readFile(path,'utf8')).trim();
 }catch{throw Error('Monitoring token file unavailable');}
 if(!/^[a-f0-9]{64}$/.test(token))throw Error('Invalid monitoring token');
 const expected=Buffer.from(token,'hex');
 const server=createServer({headersTimeout:2000,requestTimeout:3000,keepAliveTimeout:1000,maxHeaderSize:4096},(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Connection','close');
  const reject=(status:number,message:string)=>res.writeHead(status,{'Content-Type':'text/plain'}).end(message+'\n');
  if(req.headers.host!==address+':'+port||req.headers.origin||req.headers['sec-fetch-site']){
   reject(403,'Forbidden');return;
  }
  const supplied=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization??'');
  if(!supplied||!timingSafeEqual(Buffer.from(supplied[1],'hex'),expected)){
   reject(401,'Unauthorized');return;
  }
  if(req.method!=='GET'||req.url!=='/metrics'){reject(404,'Not found');return;}
  res.writeHead(200,{'Content-Type':'text/plain; version=0.0.4; charset=utf-8'}).end(snapshot());
 });
 server.maxConnections=8;
 server.setTimeout(3000,socket=>socket.destroy());
 server.on('clientError',(_error,socket)=>socket.destroy());
 await new Promise<void>((resolve,reject)=>{
  server.once('error',reject);
  server.listen(port,address,()=>{server.off('error',reject);resolve();});
 });
 server.on('error',()=>console.error('Monitoring scrape listener error'));
 return server;
}
