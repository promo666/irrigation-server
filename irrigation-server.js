// ============================================================
//  irrigation-server.js - the farm's internet relay (no extra packages).
//
//  What it does:
//    - serves the same app page to your phone (from anywhere)
//    - keeps the latest state the hub sent
//    - queues your taps and gives them to the hub on its next sync (every 5 s)
//
//  Needs: Node.js 18 or newer.
//  Run:   ACCESS_CODE=1133557799 HUB_TOKEN=your-secret-token PORT=8080 node irrigation-server.js
//  Put it behind HTTPS (most hosting services do this for you). The hub and the phone
//  must use https:// with this address.
//
//  Set the SAME HUB_TOKEN in the hub firmware, and enter this server's address
//  (without https://) in the app's Settings > Internet server address.
// ============================================================
const http = require('http');
const fs = require('fs');
const path = require('path');

const ACCESS = process.env.ACCESS_CODE || '';
const TOKEN = process.env.HUB_TOKEN || '';
const PORT = process.env.PORT || 8080;
if (!ACCESS || !TOKEN) {
  console.error('Set ACCESS_CODE and HUB_TOKEN first.');
  process.exit(1);
}
const PAGE = fs.readFileSync(path.join(__dirname, 'index.html'));

let lastState = null;     // JSON text from the hub
let lastSeen = 0;         // time of the last sync from the hub
let queue = [];           // commands waiting for the hub, e.g. "/api/cmd?c=W2"
const HUB_OFFLINE_MS = 60000;
const CMD_PATHS = ['/api/cmd', '/api/power', '/api/pair', '/api/config'];

function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => {
      data += c;
      if (data.length > 200000) { req.destroy(); reject(new Error('too big')); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function hubOnline() { return lastState !== null && Date.now() - lastSeen < HUB_OFFLINE_MS; }

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  try {
    // illustration photos: files in the photos folder (jpg, png or webp only)
    if (req.method === 'GET' && u.pathname.startsWith('/photos/')) {
      const name = path.basename(u.pathname);
      if (!/^[a-z0-9_]+\.(jpg|png|webp)$/i.test(name)) return send(res, 404, 'text/plain', 'not found');
      const file = path.join(__dirname, 'photos', name);
      if (!fs.existsSync(file)) return send(res, 404, 'text/plain', 'not found');
      const type = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
      return fs.createReadStream(file).pipe(res);
    }

    // the app page
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/index.html')) {
      return send(res, 200, 'text/html; charset=utf-8', PAGE);
    }

    // the hub: sends its state, receives the queued commands
    if (u.pathname === '/hub/sync' && req.method === 'POST') {
      if (u.searchParams.get('token') !== TOKEN) return send(res, 403, 'text/plain', 'forbidden');
      lastState = await readBody(req);
      lastSeen = Date.now();
      const out = queue.join('\n');
      queue = [];
      return send(res, 200, 'text/plain', out);
    }

    // the app (same /api paths as the hub, with the access code)
    if (u.pathname.startsWith('/api/')) {
      if (u.searchParams.get('k') !== ACCESS) return send(res, 403, 'text/plain', 'forbidden');

      if (u.pathname === '/api/state' && req.method === 'GET') {
        if (!hubOnline()) return send(res, 503, 'text/plain', 'hub offline');
        return send(res, 200, 'application/json', lastState);
      }

      if (CMD_PATHS.includes(u.pathname) && req.method === 'GET') {
        if (!hubOnline()) return send(res, 503, 'text/plain', 'hub offline');
        const params = new URLSearchParams(u.search);
        params.delete('k');
        if (queue.length >= 50) return send(res, 503, 'text/plain', 'busy');
        queue.push(u.pathname + '?' + params.toString());
        return send(res, 200, 'text/plain', 'queued');
      }
      return send(res, 404, 'text/plain', 'not found');
    }

    return send(res, 404, 'text/plain', 'not found');
  } catch (e) {
    return send(res, 500, 'text/plain', 'server error');
  }
}).listen(PORT, () => console.log('Irrigation server on port ' + PORT));
