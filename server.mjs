import http from 'node:http';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTryOnFiles } from './src/lib/validation.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.join(root, 'public');

async function loadDotEnv() {
  try {
    await access(path.join(root, '.env'));
    const text = await readFile(path.join(root, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const split = trimmed.indexOf('=');
      if (split < 1) continue;
      const key = trimmed.slice(0, split).trim();
      const value = trimmed.slice(split + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
      if (!(key in process.env)) process.env[key] = value;
    }
  } catch {
    // .env is optional; environment variables may be provided by the host.
  }
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function readRequestBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error('Request exceeds the configured upload limit.'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readForm(req, maxBytes) {
  const body = await readRequestBody(req, maxBytes);
  const request = new Request('http://localhost/api/try-on', {
    method: 'POST',
    headers: req.headers,
    body,
  });
  return request.formData();
}

function asFile(value) {
  return value && typeof value.arrayBuffer === 'function' && typeof value.name === 'string';
}

async function handleTryOn(req, res) {
  const maxRequestBytes = Number(process.env.MAX_REQUEST_BYTES || 25 * 1024 * 1024);
  const maxImageBytes = Number(process.env.MAX_IMAGE_BYTES || 8 * 1024 * 1024);
  try {
    if (!req.headers['content-type']?.startsWith('multipart/form-data')) {
      return sendJson(res, 415, { error: 'Expected multipart/form-data.' });
    }
    const form = await readForm(req, maxRequestBytes);
    const person = form.get('person');
    const garments = form.getAll('garments').filter(asFile);
    const validation = validateTryOnFiles(asFile(person) ? person : null, garments, maxImageBytes);
    if (!validation.ok) return sendJson(res, 400, { error: validation.error });

    const endpoint = process.env.MODEL_API_URL;
    const apiKey = process.env.MODEL_API_KEY;
    if (!endpoint || !apiKey) {
      return sendJson(res, 503, { error: '模型服务未配置。请在服务端设置 MODEL_API_URL 和 MODEL_API_KEY。' });
    }
    const providerUrl = new URL(endpoint);
    if (providerUrl.protocol !== 'https:' && providerUrl.hostname !== 'localhost' && providerUrl.hostname !== '127.0.0.1') {
      return sendJson(res, 400, { error: 'MODEL_API_URL must use HTTPS, except for a local development service.' });
    }

    const providerForm = new FormData();
    providerForm.set('person_image', new Blob([await person.arrayBuffer()], { type: person.type }), person.name);
    for (const garment of garments) {
      providerForm.append('garment_images', new Blob([await garment.arrayBuffer()], { type: garment.type }), garment.name);
    }
    providerForm.set('prompt', String(form.get('prompt') || '').slice(0, 1000));
    if (process.env.MODEL_NAME) providerForm.set('model', process.env.MODEL_NAME);

    const providerResponse = await fetch(providerUrl, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}` },
      body: providerForm,
      signal: AbortSignal.timeout(120_000),
    });
    if (!providerResponse.ok) {
      return sendJson(res, 502, { error: `模型服务返回 HTTP ${providerResponse.status}。请检查服务端日志和供应商配置。` });
    }
    const contentType = providerResponse.headers.get('content-type') || '';
    if (contentType.startsWith('image/')) {
      const image = Buffer.from(await providerResponse.arrayBuffer());
      return sendJson(res, 200, { imageDataUrl: `data:${contentType};base64,${image.toString('base64')}` });
    }
    const payload = await providerResponse.json();
    if (typeof payload.imageUrl === 'string') return sendJson(res, 200, { imageUrl: payload.imageUrl });
    const encoded = payload.imageBase64 || payload.b64_json;
    if (typeof encoded === 'string') {
      const mime = typeof payload.mimeType === 'string' && payload.mimeType.startsWith('image/') ? payload.mimeType : 'image/png';
      return sendJson(res, 200, { imageDataUrl: `data:${mime};base64,${encoded}` });
    }
    return sendJson(res, 502, { error: '模型服务响应中没有可识别的图像。' });
  } catch (error) {
    const status = Number(error.status) || (error.name === 'TimeoutError' ? 504 : 400);
    return sendJson(res, status, { error: status === 504 ? '模型服务请求超时。' : error.message || '请求处理失败。' });
  }
}

async function serveStatic(req, res, pathname) {
  const requestPath = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const resolved = path.resolve(publicRoot, `.${requestPath}`);
  if (!resolved.startsWith(`${publicRoot}${path.sep}`) && resolved !== path.join(publicRoot, 'index.html')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const contents = await readFile(resolved);
    const extension = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'content-type': mimeTypes[extension] || 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'cache-control': extension === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    res.end(contents);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

await loadDotEnv();
const port = Number(process.env.PORT || 4173);
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'GET' && url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, modelConfigured: Boolean(process.env.MODEL_API_URL && process.env.MODEL_API_KEY) });
  }
  if (req.method === 'POST' && url.pathname === '/api/try-on') return handleTryOn(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD, POST' });
    return res.end('Method not allowed');
  }
  return serveStatic(req, res, url.pathname);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Meizitu draft server listening on http://localhost:${port}`);
});
