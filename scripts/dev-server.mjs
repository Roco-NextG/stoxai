#!/usr/bin/env node
// Lightweight local dev server: serves public/ as static files and routes
// requests to netlify/functions/*.js based on each function's `config.path`
// export, mirroring `netlify dev` without needing the Deno/Edge Functions
// bootstrap (which this project doesn't use and can't download in this sandbox).
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const FUNCTIONS_DIR = path.join(ROOT, 'netlify', 'functions');
const PORT = process.env.PORT || 8888;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

async function loadRoutes() {
  const routes = new Map();
  const files = (await readdir(FUNCTIONS_DIR)).filter((f) => f.endsWith('.js'));
  for (const file of files) {
    const modUrl = `file://${path.join(FUNCTIONS_DIR, file)}?t=${Date.now()}`;
    try {
      const mod = await import(modUrl);
      const name = file.replace(/\.js$/, '');
      const routePath = mod.config?.path || `/.netlify/functions/${name}`;
      routes.set(routePath, { handler: mod.default, name });
      // Always also expose the raw function invocation path.
      routes.set(`/.netlify/functions/${name}`, { handler: mod.default, name });
    } catch (err) {
      console.error(`Failed to load function ${file}:`, err.message);
    }
  }
  return routes;
}

function matchRoute(routes, pathname) {
  if (routes.has(pathname)) return routes.get(pathname);
  // Support simple `:param` segments used in some function configs.
  for (const [routePath, entry] of routes) {
    if (!routePath.includes(':')) continue;
    const routeParts = routePath.split('/');
    const pathParts = pathname.split('/');
    if (routeParts.length !== pathParts.length) continue;
    const isMatch = routeParts.every((part, i) => part.startsWith(':') || part === pathParts[i]);
    if (isMatch) return entry;
  }
  return null;
}

async function toWebRequest(req, bodyBuffer) {
  const url = `http://localhost:${PORT}${req.url}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  const init = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD' && bodyBuffer?.length) {
    init.body = bodyBuffer;
  }
  return new Request(url, init);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function serveStatic(req, res, pathname) {
  let filePath = path.join(PUBLIC_DIR, decodeURIComponent(pathname));
  if (pathname === '/' || !path.extname(pathname)) {
    const candidate = pathname === '/' ? path.join(PUBLIC_DIR, 'index.html') : `${filePath}.html`;
    if (pathname !== '/' && existsSync(candidate)) {
      filePath = candidate;
    } else if (pathname === '/') {
      filePath = candidate;
    } else if (existsSync(path.join(filePath, 'index.html'))) {
      filePath = path.join(filePath, 'index.html');
    }
  }
  if (!filePath.startsWith(PUBLIC_DIR) || !existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath);
  const data = await readFile(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  res.end(data);
}

const routes = await loadRoutes();
console.log(`Loaded ${routes.size} function routes.`);

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const match = matchRoute(routes, url.pathname);

  if (match) {
    try {
      const bodyBuffer = await readBody(req);
      const webReq = await toWebRequest(req, bodyBuffer);
      const webRes = await match.handler(webReq);
      res.writeHead(webRes.status, Object.fromEntries(webRes.headers.entries()));
      const buf = Buffer.from(await webRes.arrayBuffer());
      res.end(buf);
    } catch (err) {
      console.error(`Error in function ${match.name}:`, err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    await serveStatic(req, res, url.pathname);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

server.listen(PORT, () => {
  console.log(`Dev server ready: http://localhost:${PORT}`);
});
