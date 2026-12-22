// All application HTTP traffic stays on the same-origin web API.
// Native transport will be a separate, explicitly selected build profile.
// Never take an API origin, credentials or transport override from a URL,
// localStorage, user input or a remotely loaded configuration.
const API_PREFIX='/api/v1';
const routePattern=/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*(?:\?[^#\s\\\x00-\x1f\x7f]*)?$/;
const gameIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function apiPath(path){
 if(typeof path!=='string'||path.length>2048||!routePattern.test(path))throw new TypeError('Invalid API path');
 return API_PREFIX+path;
}

// Older WKWebView and Android WebView releases may not have the static
// AbortSignal helpers. Retain the deadline and caller cancellation in
// either case; do not silently issue an unbounded network request.
export function requestDeadline(ms,parent){
 if(!Number.isFinite(ms)||ms<0||ms>60000)throw new RangeError('Invalid request deadline');
 const delay=Math.ceil(ms);
 if(parent?.aborted)return parent;
 if(typeof AbortSignal.timeout==='function'&&(!parent||typeof AbortSignal.any==='function')){
  const deadline=AbortSignal.timeout(delay);
  return parent?AbortSignal.any([parent,deadline]):deadline;
 }
 const controller=new AbortController();
 let timer;
 const cleanup=()=>{
  clearTimeout(timer);
  parent?.removeEventListener('abort',cancel);
 };
 const cancel=()=>controller.abort(parent.reason);
 controller.signal.addEventListener('abort',cleanup,{once:true});
 parent?.addEventListener('abort',cancel,{once:true});
 timer=setTimeout(()=>controller.abort(new DOMException('Request deadline exceeded','TimeoutError')),delay);
 // This timer intentionally covers response-body reads as well as headers.
 // It and the parent listener are bounded by the request deadline.
 if(parent?.aborted)cancel();
 return controller.signal;
}

export function apiFetch(path,{method='GET',headers,body,signal,timeoutMs=10000}={}){
 const url=apiPath(path);
 if(!['GET','POST'].includes(method))throw new TypeError('Invalid API method');
 if(method==='GET'&&body!==undefined)throw new TypeError('GET cannot carry a body');
 const safeHeaders=new Headers(headers);
 if(safeHeaders.has('Authorization')||safeHeaders.has('Proxy-Authorization')||safeHeaders.has('Cookie')||safeHeaders.has('Origin')||safeHeaders.has('Sec-Fetch-Site'))throw new TypeError('Web authentication headers are browser managed');
 if(!safeHeaders.has('Accept'))safeHeaders.set('Accept','application/json');
 // Keep the caller's response parsing, status handling and version checks.
 // No automatic retries, redirects, token refresh or mutation replay here.
 return fetch(url,{method,headers:safeHeaders,...(body===undefined?{}:{body}),signal:signal??requestDeadline(timeoutMs),credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store'});
}

export function gameEventsSupported(){return typeof globalThis.EventSource==='function';}
export function openGameEvents(id){
 if(typeof id!=='string'||!gameIdPattern.test(id))throw new TypeError('Invalid game id');
 if(!gameEventsSupported())throw new Error('EventSource unavailable');
 return new EventSource(apiPath('/games/'+id+'/events'),{withCredentials:false});
}
