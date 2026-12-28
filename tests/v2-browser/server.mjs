import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, realpath } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = new URL('../../', import.meta.url);
const types = {
  '.html':'text/html', '.js':'text/javascript', '.css':'text/css',
  '.json':'application/json', '.webmanifest':'application/manifest+json',
  '.png':'image/png', '.webp':'image/webp', '.glb':'model/gltf-binary',
  '.svg':'image/svg+xml', '.wasm':'application/wasm',
};

// No proxy and no arbitrary target. Browser routing would disable the HTTP cache.
export async function startSite() {
  const root = await realpath(fileURLToPath(new URL('apps/web/dist', base)));
  const catalog = JSON.parse(await readFile(new URL('assets/blender/shop_catalog.json', base), 'utf8'));
  const fixtures = new Map([
    ['/api/v1/me', [401, {message:'Guest'}]],
    ['/api/v1/competitions/monthly', [200, {month:'2026-12'}]],
    ['/api/v1/shop/catalog', [200, {packs:catalog, welcomeGems:120}]],
  ]);
  let host;
  async function serve(req, res) {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'");
    if (req.headers.host !== host || req.method !== 'GET') return res.writeHead(403).end();
    const path = req.url.split('?')[0];
    if (path.startsWith('/api/')) {
      const [status, body] = fixtures.get(path) ?? [404, {}];
      return res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify(body));
    }
    const file = path === '/' ? '/index.html' : path;
    const mime = types[extname(file)];
    if (!mime || !/^\/[a-z0-9_./-]+$/i.test(file) || file.includes('..')) {
      return res.writeHead(404).end();
    }
    const asset = await realpath(join(root,file));
    if (!asset.startsWith(root + sep)) return res.writeHead(403).end();
    let data;
    if (/\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
      try {
        const gz = await realpath(asset + '.gz');
        if (gz.startsWith(root + sep)) data = await readFile(gz);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    if (data) res.setHeader('Content-Encoding','gzip');
    else data = await readFile(asset);
    if (file.startsWith('/assets/')) res.setHeader('Cache-Control','public,max-age=31536000,immutable');
    res.writeHead(200, {'Content-Type':mime, 'Content-Length':data.length, Vary:'Accept-Encoding'}).end(data);
  }
  const server = createServer((req,res) => {
    serve(req,res).catch(e => res.writeHead(e.code === 'ENOENT' ? 404 : 500).end());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  host = '127.0.0.1:' + server.address().port;
  return {
    origin:'http://' + host,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
