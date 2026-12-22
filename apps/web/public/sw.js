/* Online-first PWA: no CacheStorage, no API interception and no mutation
 * replay. Only the public app document has a disconnected fallback.
 * This keeps HTML and unversioned GLBs on the existing release policy.
 */
const offline='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Royal Arena — Offline</title><style>body{margin:0;padding:24px;background:#f7f6f0;color:#154e41;font:16px/1.6 system-ui}main{max-width:32rem;margin:10vh auto;background:#fffefa;border:1px solid #dedbd0;border-radius:18px;padding:24px}h1{font-size:1.5rem}a{color:#154e41}</style><main><h1>Royal Arena is offline</h1><p>Reconnect and reload to open the game. Online matches and their clocks are controlled by the server.</p><p lang="ar" dir="rtl">لا يوجد اتصال بالإنترنت. أعد الاتصال ثم حدّث الصفحة لفتح اللعبة. تستمر ساعة المباراة عبر الإنترنت على السيرفر.</p><a href="/">Open Royal Arena / فتح اللعبة</a></main></html>';
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET'||req.mode!=='navigate')return;
 const url=new URL(req.url);
 if(url.origin!==self.location.origin||!['/','/index.html'].includes(url.pathname))return;
 event.respondWith(fetch(req,{cache:'no-store'}).catch(()=>new Response(offline,{
  status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
   'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
   'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}
 })));
});
// No skipWaiting: never force a running match to reload for an update.
