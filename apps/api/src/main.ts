import { startApp } from './app.js';
const port=Number(process.env.PORT||3000);
if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid PORT');
const app=await startApp(port,process.env.API_HOST||'127.0.0.1');
app.enableShutdownHooks();
console.log('Chess Arena API listening on '+port);
