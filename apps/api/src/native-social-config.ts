import {providerConfig,type Provider,type ProviderConfig} from './social-providers.js';

// Explicit opt-in plus an exact origin. Never derive trust from Host or a client header.
export function nativeSocialEnabled(env=process.env){
 const origin=env.APP_ORIGIN;
 const legacy=env.ARENA_USB_NATIVE_SOCIAL==='1'&&env.NODE_ENV==='development'&&origin==='https://127.0.0.1:8445';
 if(legacy)return true;
 if(env.ARENA_NATIVE_SOCIAL!=='1'||!origin)return false;
 try{
  const url=new URL(origin);
  return url.protocol==='https:'&&url.origin===origin&&
   (env.ARENA_NATIVE_SOCIAL_ORIGINS||'').split(',').map(s=>s.trim()).includes(origin);
 }catch{return false;}
}
export const googleClientId=(value:string|undefined)=>!!value&&value.length<=512&&/^[a-zA-Z0-9._-]+[.]apps[.]googleusercontent[.]com$/.test(value);
export function nativeProviderConfig(provider:Provider,origin:string,env=process.env):ProviderConfig|null{
 if(!nativeSocialEnabled(env))return null;
 if(provider==='google'){
  const clientId=env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  if(!googleClientId(clientId)||!googleClientId(env.ARENA_GOOGLE_ANDROID_CLIENT_ID?.trim()))return null;
  // Native ID-token verification requires no client secret or redirect registration.
  return {provider,clientId:clientId!,clientSecret:'',redirectUri:'',graphVersion:''};
 }
 // Facebook remains confined to its previously supported USB environment.
 return env.ARENA_USB_NATIVE_SOCIAL==='1'&&env.NODE_ENV==='development'&&origin==='https://127.0.0.1:8445'&&env.ARENA_FACEBOOK_ANDROID_READY==='1'?providerConfig(provider,origin,env):null;
}
