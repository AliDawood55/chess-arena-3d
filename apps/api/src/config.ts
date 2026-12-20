export function config() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  if(process.env.NODE_ENV&&!['production','development','test'].includes(process.env.NODE_ENV))throw new Error('Invalid NODE_ENV');
  const production = process.env.NODE_ENV === 'production';
  const appOrigin = process.env.APP_ORIGIN || 'http://localhost:5173';
  const url = new URL(appOrigin);
  if (url.origin !== appOrigin || !['http:', 'https:'].includes(url.protocol)) throw new Error('APP_ORIGIN must be an exact HTTP(S) origin with no trailing slash');
  if (production && url.protocol !== 'https:') throw new Error('Production APP_ORIGIN must use HTTPS');
  return { databaseUrl, production, appOrigin, cookieName: production ? '__Host-arena_session' : 'arena_session' };
}
export const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
