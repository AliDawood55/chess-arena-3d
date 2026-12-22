import {createNativeBootstrap} from './native-bootstrap.js';
import {installNativeTestExchange} from './api-client.js';
import {getNativeExchange} from './native-exchange-provider.js';
import {nativeLinkInbox} from './verified-links.js';

const start=createNativeBootstrap({
 provide:getNativeExchange,
 install:installNativeTestExchange,
 offerLink:link=>nativeLinkInbox.offer(link),
 mainFrame:window.self===window.top,
 loadMain:()=>import('./main.js'),
 loadAuth:()=>import('./auth.js'),
 report:state=>{document.documentElement.dataset.nativeBridge=state;}
});
void start().catch(()=>console.error('Royal Arena application initialization failed.'));
