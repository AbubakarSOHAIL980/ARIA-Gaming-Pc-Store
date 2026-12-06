import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import inventory from './api/inventory.js';
import orders from './api/orders.js';
import requests from './api/requests.js';
import call from './api/retell/call.js';
import tool from './api/retell/tool.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const routes = {
  '/api/inventory': inventory,
  '/api/orders': orders,
  '/api/requests': requests,
  '/api/retell/call': call,
  '/api/retell/tool': tool
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const handler = routes[url.pathname];
  if (handler) {
    req.url = url.pathname + url.search;
    return handler(req, res);
  }
  const file = url.pathname === '/' ? '/index.html' : url.pathname;
  const full = path.join(root, file);
  if (!full.startsWith(root) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }
  const type = full.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
  res.setHeader('Content-Type', type);
  fs.createReadStream(full).pipe(res);
});

const port = Number(process.env.PORT || 4173);
server.listen(port, () => console.log('ARIA dev server http://localhost:' + port));
