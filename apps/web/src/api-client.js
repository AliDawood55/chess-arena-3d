// All application HTTP traffic stays on the same-origin web API.
// Native transport will be a separate, explicitly selected build profile.
// Never take an API origin, credentials or transport override from a URL,
// localStorage, user input or a remotely loaded configuration.
import {createNativeTransport} from './native-api-transport.js';
import {hybrid,serviceState,probeService} from './hybrid-network.js';
const API_PREFIX='/api/v1';
// Vite's explicit build mode is the only selector. Remote web builds
// never discover plugins or switch transports from URL/storage/globals.
export const nativeTransportSelected=import.meta.env?.MODE==='native-test'||import.meta.env?.MODE==='native-bridge-test';
const bundledOffline=import.meta.env?.MODE==='native-bundled';
let nativeTransport=null;
export function installNativeTestExchange(exchange){
 if(!nativeTransportSelected||nativeTransport||(typeof window!=='undefined'&&window.self!==window.top))throw new Error('Native test transport installation denied');
 nativeTransport=createNativeTransport(exchange);
}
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
 if(bundledOffline)return Promise.reject(new Error('Online services are unavailable in this bundled build.'));
 if(hybrid&&serviceState()==='offline'&&path!=='/ready')return Promise.reject(new Error('Offline: online services need a connection.'));
 if(nativeTransportSelected){
  if(!nativeTransport)return Promise.reject(new Error('Native test transport unavailable'));
  return nativeTransport.request(path,{method,headers,body,signal,timeoutMs});
 }
 const safeHeaders=new Headers(headers);
 if(safeHeaders.has('Authorization')||safeHeaders.has('Proxy-Authorization')||safeHeaders.has('Cookie')||safeHeaders.has('Origin')||safeHeaders.has('Sec-Fetch-Site'))throw new TypeError('Web authentication headers are browser managed');
 if(!safeHeaders.has('Accept'))safeHeaders.set('Accept','application/json');
 // Keep the caller's response parsing, status handling and version checks.
 // No automatic retries, redirects, token refresh or mutation replay here.
 const response=fetch(url,{method,headers:safeHeaders,...(body===undefined?{}:{body}),signal:signal??requestDeadline(timeoutMs),credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store'});
 return hybrid?response.catch(error=>{if(!signal?.aborted&&error?.name!=='AbortError')void probeService();throw error;}):response;
}

export function gameEventsSupported(){return !bundledOffline&&(nativeTransportSelected?!!nativeTransport?.eventsSupported():typeof globalThis.EventSource==='function');}
export function openGameEvents(id){
 if(typeof id!=='string'||!gameIdPattern.test(id))throw new TypeError('Invalid game id');
 if(!gameEventsSupported())throw new Error('EventSource unavailable');
 if(nativeTransportSelected)return nativeTransport.openEvents(id);
 return new EventSource(apiPath('/games/'+id+'/events'),{withCredentials:false});
}
