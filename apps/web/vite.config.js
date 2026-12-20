import {defineConfig} from 'vite';

const proxy={'/api/v1':{target:'http://127.0.0.1:'+(process.env.ARENA_TEST_PORT||3000),changeOrigin:false}};
const headers={
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; img-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
};
export default defineConfig({server:{proxy,headers},preview:{proxy,headers}});
