import {createNativeBootstrap} from './native-bootstrap.js';
import {installNativeTestExchange} from './api-client.js';
import {getNativeExchange} from './native-exchange-provider.js';

const start=createNativeBootstrap({
 provide:getNativeExchange,
 install:installNativeTestExchange,
 mainFrame:window.self===window.top,
 loadMain:()=>import('./main.js'),
 loadAuth:()=>import('./auth.js'),
 report:state=>{document.documentElement.dataset.nativeBridge=state;}
});
void start().catch(()=>console.error('Royal Arena application initialization failed.'));
