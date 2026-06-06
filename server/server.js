// server/server.js — serves the client, runs the WebSocket game, broadcasts state.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Sim } from './sim.js';
import { CONFIG } from '../shared/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const SHARED = path.join(ROOT, 'shared');
const PORT = process.env.PORT || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ---------- static file server (public/ at /, shared/ at /shared/) ----------
function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found'); return; }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';

  let baseDir, rel;
  if (urlPath.startsWith('/shared/')) { baseDir = SHARED; rel = urlPath.slice('/shared/'.length); }
  else { baseDir = PUBLIC; rel = urlPath.replace(/^\/+/, ''); }

  const filePath = path.normalize(path.join(baseDir, rel));
  if (!filePath.startsWith(baseDir)) { res.writeHead(403); res.end('Forbidden'); return; } // no traversal
  serveFile(res, filePath);
});

// ---------- websocket game ----------
const wss = new WebSocketServer({ server });
const sim = new Sim();
let connSeq = 1;

function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }
function sanitizeName(name) {
  if (typeof name !== 'string') name = '';
  let out = '';
  for (const ch of name) {
    const code = ch.codePointAt(0);
    if (code >= 32 && ch !== '<' && ch !== '>') out += ch; // drop control chars + angle brackets
  }
  return out.trim().slice(0, 14) || pick(CONFIG.guestNames);
}
function sanitizeColor(color) {
  return CONFIG.colors.cells.includes(color) ? color : pick(CONFIG.colors.cells);
}
function worldMsg(cell, connId) {
  return JSON.stringify({
    type: 'welcome', id: cell.id, connId,
    world: { width: CONFIG.world.width, height: CONFIG.world.height },
  });
}

wss.on('connection', (ws) => {
  ws.connId = connSeq++;
  ws.joined = false;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (buf) => {
    let msg;
    try { msg = JSON.parse(buf.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      const cell = sim.addPlayer(ws.connId, sanitizeName(msg.name), sanitizeColor(msg.color));
      ws.joined = true;
      ws.send(worldMsg(cell, ws.connId));
    } else if (msg.type === 'input') {
      sim.setInput(ws.connId, msg.ox, msg.oy, msg.vw, msg.vh);
    } else if (msg.type === 'blip') {
      sim.blip(ws.connId, msg.dx, msg.dy);
    } else if (msg.type === 'respawn') {
      const cell = sim.respawn(ws.connId);
      if (cell) ws.send(worldMsg(cell, ws.connId));
    } else if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong', t: msg.t }));
    }
  });

  ws.on('close', () => sim.removePlayer(ws.connId));
  ws.on('error', () => {});
});

// fixed-step simulation + per-client snapshot broadcast
const dt = 1 / CONFIG.net.tick;
setInterval(() => {
  sim.step(dt);
  for (const ws of wss.clients) {
    if (ws.readyState !== ws.OPEN || !ws.joined) continue;
    const p = sim.players.get(ws.connId);
    if (!p) continue;
    ws.send(JSON.stringify(sim.snapshotFor(p)));
  }
}, 1000 / CONFIG.net.tick);

// drop dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 15000);

server.listen(PORT, () => {
  console.log(`Nucleus server listening on :${PORT}  (tick ${CONFIG.net.tick}Hz, ${CONFIG.bots.count} bots)`);
});
