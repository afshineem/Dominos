// Minimal zero-dependency static server for Cloud Run with gzip + ETag + strict Cache-Control.
// Keeps server egress near-zero while preserving 100% local-first PWA behavior.

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 8080;
const ROOT = __dirname;

const PUBLIC_FILES = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' },
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8', cache: 'public, max-age=2592000' },
  '/sw.js': { file: 'sw.js', type: 'application/javascript; charset=utf-8', cache: 'no-cache' },
  '/manifest.json': { file: 'manifest.json', type: 'application/manifest+json; charset=utf-8', cache: 'public, max-age=2592000' },
  '/icon.svg': { file: 'icon.svg', type: 'image/svg+xml', cache: 'public, max-age=2592000' },
  '/firebase-sync.js': { file: 'firebase-sync.js', type: 'application/javascript; charset=utf-8', cache: 'public, max-age=86400' }
};

// Pre-compress assets once into memory on startup (0 CPU per request, minimal egress)
const ASSET_CACHE = new Map();
for (const [route, meta] of Object.entries(PUBLIC_FILES)) {
  const fullPath = path.join(ROOT, meta.file);
  if (!fs.existsSync(fullPath)) continue;
  const raw = fs.readFileSync(fullPath);
  const gzip = zlib.gzipSync(raw, { level: 9 });
  const etag = '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16) + '"';
  ASSET_CACHE.set(route, { raw, gzip, etag, type: meta.type, cache: meta.cache });
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const reqUrl = new URL(req.url || '/', 'http://localhost');
  const asset = ASSET_CACHE.get(reqUrl.pathname) || (reqUrl.pathname === '/healthz' ? null : null);

  if (reqUrl.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('ok');
    return;
  }

  if (!asset) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const headers = {
    'Content-Type': asset.type,
    'Cache-Control': asset.cache,
    'ETag': asset.etag,
    'Vary': 'Accept-Encoding',
    'X-Content-Type-Options': 'nosniff'
  };

  if (req.headers['if-none-match'] === asset.etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }

  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const useGzip = acceptEncoding.includes('gzip');
  const body = useGzip ? asset.gzip : asset.raw;
  if (useGzip) headers['Content-Encoding'] = 'gzip';
  headers['Content-Length'] = String(body.length);

  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Domino scorekeeper server listening on port ${PORT}`);
});
