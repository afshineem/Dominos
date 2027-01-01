// Minimal static + Gemini Vision API server for Cloud Run with gzip + ETag + strict Cache-Control.
// Keeps server egress near-zero while preserving 100% local-first PWA behavior.

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { countDominoPips, isGeminiConfigured, DEFAULT_MODEL } = require('./gemini-domino');

const PORT = Number(process.env.PORT) || 8080;
const ROOT = __dirname;
const MAX_JSON_BODY_BYTES = 6 * 1024 * 1024; // ~4 MB decoded image in base64 + JSON envelope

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

function sendJson(res, statusCode, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': String(body.length)
  });
  res.end(body);
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        const err = new Error('حجم درخواست بیش از حد مجاز است.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        const err = new Error('بدنه JSON نامعتبر است.');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

async function handleCountDominoes(req, res) {
  try {
    const body = await readJsonBody(req, MAX_JSON_BODY_BYTES);
    const result = await countDominoPips({
      imageBase64: body && body.imageBase64,
      mimeType: body && body.mimeType
    });
    sendJson(res, 200, result);
  } catch (err) {
    const statusCode = Number.isInteger(err && err.statusCode)
      ? err.statusCode
      : (Number.isInteger(err && err.status) ? err.status : 500);

    let messageFa = 'خطا در تحلیل تصویر مهره‌های دومینه. دوباره تلاش کنید.';
    if (err && err.code === 'MISSING_API_KEY') {
      messageFa = 'کلید GEMINI_API_KEY روی سرور تنظیم نشده است.';
    } else if (err && err.code === 'MISSING_SDK') {
      messageFa = 'پکیج @google/genai نصب نشده است (npm install را اجرا کنید).';
    } else if (statusCode >= 400 && statusCode < 500 && err && err.message) {
      messageFa = err.message;
    }

    if (statusCode >= 500) {
      console.error('Gemini domino count error:', err && err.message ? err.message : err);
    }

    sendJson(res, statusCode, {
      error: messageFa,
      code: (err && err.code) || 'SCAN_ERROR'
    });
  }
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', 'http://localhost');

  if (reqUrl.pathname === '/api/ai-status' && req.method === 'GET') {
    sendJson(res, 200, {
      enabled: isGeminiConfigured(),
      model: DEFAULT_MODEL
    });
    return;
  }

  if (reqUrl.pathname === '/api/count-dominoes') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', 'Allow': 'POST' });
      res.end('Method Not Allowed');
      return;
    }
    handleCountDominoes(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const asset = ASSET_CACHE.get(reqUrl.pathname);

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
  console.log(`Domino scorekeeper server listening on port ${PORT} (Gemini AI: ${isGeminiConfigured() ? DEFAULT_MODEL : 'unconfigured'})`);
});
