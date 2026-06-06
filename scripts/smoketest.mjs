// scripts/smoketest.mjs — headless multiplayer smoke test.
// Spawns the server, connects two WebSocket clients, and asserts that:
//   - both join and receive snapshots
//   - the server reports 2 players and the clients can see each other (AOI)
//   - bots actually roam (their tracked path length is non-trivial)
//   - food is present
// Run with: npm run smoketest
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const EXTERNAL = process.argv[2]; // optional ws(s):// URL to test a live deploy
const PORT = 3999;
const URL = EXTERNAL || `ws://localhost:${PORT}`;
const CENTER = 3200;

let server = null;
if (!EXTERNAL) {
  server = spawn('node', ['server/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name, color) {
  const c = { name, id: null, states: [], self: null };
  const ws = new WebSocket(URL);
  c.ws = ws;
  ws.on('open', () => ws.send(JSON.stringify({ type: 'join', name, color })));
  ws.on('message', (buf) => {
    const m = JSON.parse(buf.toString());
    if (m.type === 'welcome') c.id = m.id;
    else if (m.type === 'state') {
      c.self = m.self;
      c.states.push(m);
      if (!m.self.alive) { ws.send(JSON.stringify({ type: 'respawn' })); return; } // keep going if eaten
      // steer toward the center so both players converge into each other's AOI
      ws.send(JSON.stringify({ type: 'input', ox: Math.round(CENTER - m.self.x), oy: Math.round(CENTER - m.self.y), vw: 1200, vh: 800 }));
    }
  });
  ws.on('error', (e) => process.stderr.write('[client ' + name + '] ' + e.message + '\n'));
  return c;
}

function cleanup(code) {
  if (server) { try { server.kill('SIGKILL'); } catch {} }
  setTimeout(() => process.exit(code), 150);
}
setTimeout(() => { console.error('TIMEOUT'); cleanup(1); }, 15000);

(async () => {
  await sleep(800);
  const A = client('Alpha', '#5cc8ff');
  const B = client('Beta', '#ff5c7c');

  let minDist = Infinity;
  const sampler = setInterval(() => {
    if (A.self && B.self) minDist = Math.min(minDist, Math.hypot(A.self.x - B.self.x, A.self.y - B.self.y));
  }, 150);
  await sleep(9000);
  clearInterval(sampler);

  const fails = [];
  if (!A.id || !B.id) fails.push('a client did not receive welcome');
  if (A.states.length < 20) fails.push(`A received too few states (${A.states.length})`);

  const maxPlayers = Math.max(0, ...A.states.map((s) => s.players || 0));
  if (maxPlayers < 2) fails.push(`server never reported 2 players (max ${maxPlayers})`);

  const sawB = A.states.some((s) => s.cells.some((c) => c.o === B.id)); // match by owner id
  if (!sawB && minDist < 1400) fails.push(`client A never saw client B despite closing to ${minDist.toFixed(0)}px (AOI bug)`);
  else if (!sawB) fails.push(`A and B never got within AOI range (closest ${minDist.toFixed(0)}px) — could not confirm mutual visibility`);

  const botSeries = new Map();
  for (const s of A.states) for (const c of s.cells) {
    if (c.k === 0) { if (!botSeries.has(c.i)) botSeries.set(c.i, []); botSeries.get(c.i).push([c.x, c.y]); }
  }
  let maxPath = 0;
  for (const pts of botSeries.values()) {
    let d = 0;
    for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    maxPath = Math.max(maxPath, d);
  }
  if (botSeries.size === 0) fails.push('A saw no bots');
  if (maxPath < 100) fails.push(`bots barely moved (max path ${maxPath.toFixed(0)}px) — frozen-bot regression`);

  const hasFood = A.states.some((s) => s.food && s.food.length > 0);
  if (!hasFood) fails.push('no food seen');

  console.log(`--- smoketest (${URL}) ---`);
  console.log(`A.id=${A.id} B.id=${B.id} A.states=${A.states.length} maxPlayers=${maxPlayers} sawB=${sawB} minDist=${minDist.toFixed(0)}px bots=${botSeries.size} maxBotPath=${maxPath.toFixed(0)}px`);
  if (fails.length) { console.error('FAIL:\n' + fails.map((f) => '  - ' + f).join('\n')); cleanup(1); }
  else { console.log('PASS'); cleanup(0); }
})();
