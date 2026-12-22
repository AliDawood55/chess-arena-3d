// Experimental native authentication boundary. Disabled outside explicit test mode.
export function nativeAuthEnabled(){return process.env.NODE_ENV==='test'&&process.env.ARENA_NATIVE_AUTH_TEST==='1';}
export const nativeOrigins=new Set(['https://localhost','capacitor://localhost']);
export const nativeAuthPaths=new Set(['/api/v1/mobile/auth/login','/api/v1/mobile/auth/refresh','/api/v1/mobile/auth/logout','/api/v1/mobile/me']);
