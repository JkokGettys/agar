// main.js — ties net + multi-cell prediction + interpolation + rendering + HUD.
import { CONFIG } from '../shared/config.js';
import { Utils } from '../shared/utils.js';
import { integrate } from '../shared/physics.js';
import { Camera } from './camera.js';
import { Particles } from './particles.js';
import { Renderer } from './renderer.js';
import { Net } from './net.js';
import { HUD } from './hud.js';

const renderer = new Renderer(document.getElementById('game'), document.getElementById('minimap'));
const camera = new Camera();
const particles = new Particles();
const net = new Net();
const hud = new HUD();

const mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
window.addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });

let joined = false;
let intentPlay = false;
let deadShown = false;
let snapCam = false;
let lastName = '';
let lastColor = null;
const predCells = new Map(); // cellId -> { x, y, vx, vy, mass, mg, pr, speedMul, targetX, targetY }
let prevOthers = new Map();
let prevSelfMass = 0;

function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}`;
}

function play(name, color) {
  lastName = name; lastColor = color; intentPlay = true;
  hud.hideGameOver();
  hud.setStatus('Connecting…');
  net.connect(wsUrl());
  net.join(name, color);
}

hud.onPlay(play);
hud.onRespawn(() => {
  hud.hideGameOver();
  deadShown = false;
  if (net.connected) net.respawn();
  else { net.connect(wsUrl()); net.join(lastName, lastColor); }
});

// keyboard: Space = Blip (split), R = respawn / reset
window.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'Space') {
    e.preventDefault();
    const s = net.latest && net.latest.self;
    if (joined && s && s.alive) doBlip();
  } else if (e.code === 'KeyR') {
    e.preventDefault();
    if (joined) { hud.hideGameOver(); deadShown = false; if (net.connected) net.respawn(); }
  }
});

net.onWelcome = () => { joined = true; predCells.clear(); deadShown = false; snapCam = true; hud.hideStart(); hud.setStatus(null); };
net.onClose = () => {
  if (!intentPlay) return;
  joined = false;
  hud.setStatus('Reconnecting…');
  setTimeout(() => { net.connect(wsUrl()); net.join(lastName, lastColor); }, 1200);
};

setInterval(() => {
  if (!joined) return;
  const z = camera.zoom || 1;
  net.sendInput(
    (mouse.x - renderer.viewW / 2) / z,
    (mouse.y - renderer.viewH / 2) / z,
    (renderer.viewW / 2) / z,
    (renderer.viewH / 2) / z
  );
}, 1000 / CONFIG.net.inputRate);
setInterval(() => { if (net.connected) net.sendPing(); }, 2000);

function ownCentroid() {
  let mx = 0, my = 0, tm = 0;
  for (const pc of predCells.values()) { mx += pc.x * pc.mass; my += pc.y * pc.mass; tm += pc.mass; }
  if (tm === 0) return null;
  return { x: mx / tm, y: my / tm, m: tm };
}

function doBlip() {
  const z = camera.zoom || 1;
  let dx = (mouse.x - renderer.viewW / 2) / z;
  let dy = (mouse.y - renderer.viewH / 2) / z;
  if (Math.hypot(dx, dy) < 1) { dx = 1; dy = 0; }
  net.sendBlip(dx, dy);
  const cen = ownCentroid();
  if (cen && net.latest && net.latest.self) particles.burst(cen.x, cen.y, net.latest.self.c, 10, 240, 4);
}

// predict each of my cells: all chase the cursor, collide (no overlap) until their
// merge timer is up, then reconcile toward the authoritative server positions.
function predictOwnCells(s, dt) {
  const server = s.cells || [];
  let cen = ownCentroid() || { x: s.x, y: s.y };
  const z = camera.zoom || 1;
  const cursorX = cen.x + (mouse.x - renderer.viewW / 2) / z;
  const cursorY = cen.y + (mouse.y - renderer.viewH / 2) / z;

  const seen = new Set();
  for (const sc of server) {
    seen.add(sc.i);
    let pc = predCells.get(sc.i);
    if (!pc) { pc = { x: sc.x, y: sc.y, vx: 0, vy: 0 }; predCells.set(sc.i, pc); }
    pc.mass = sc.m; pc.mg = sc.mg; pc.pr = sc.pr; pc.speedMul = sc.sm || 1;
    pc.targetX = cursorX; pc.targetY = cursorY;
    integrate(pc, dt, net.world);
  }
  for (const id of [...predCells.keys()]) if (!seen.has(id)) predCells.delete(id);

  // same-owner collision (push apart) for cells not yet mergeable
  const arr = [...predCells.values()];
  for (let i = 0; i < arr.length; i++) {
    for (let j = i + 1; j < arr.length; j++) {
      const a = arr[i], b = arr[j];
      if (a.mg && b.mg) continue; // both mergeable: allow overlap (server merges)
      const ra = Utils.massToRadius(a.mass), rb = Utils.massToRadius(b.mass);
      const dx = b.x - a.x, dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 0.0001;
      const overlap = ra + rb - dist;
      if (overlap > 0) {
        const nx = dx / dist, ny = dy / dist, push = overlap / 2;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
      }
    }
  }

  // reconcile toward authoritative positions
  const k = Utils.smooth(0.14, dt);
  for (const sc of server) {
    const pc = predCells.get(sc.i);
    if (!pc) continue;
    if (Utils.dist(pc.x, pc.y, sc.x, sc.y) > 320) { pc.x = sc.x; pc.y = sc.y; pc.vx = 0; pc.vy = 0; }
    else { pc.x += (sc.x - pc.x) * k; pc.y += (sc.y - pc.y) * k; }
  }
}

function spawnEventParticles(view, centroid) {
  const cur = new Map();
  for (const e of view.others) cur.set(e.i, e);
  for (const [id, p] of prevOthers) { if (!cur.has(id)) particles.burst(p.x, p.y, p.c, 12, 150, 4); }
  prevOthers = new Map();
  for (const e of view.others) prevOthers.set(e.i, { x: e.x, y: e.y, c: e.c });

  if (view.self && view.self.alive) {
    if (prevSelfMass && view.self.m > prevSelfMass + 0.01 && centroid) particles.burst(centroid.x, centroid.y, view.self.c, 4, 70, 3);
    prevSelfMass = view.self.m;
  } else {
    prevSelfMass = 0;
  }
}

let last = performance.now();
function frame(now) {
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.05) dt = 0.05;

  const view = net.buildView(now);
  const selfId = net.selfId;
  let centroid = null;

  if (joined && view.self) {
    const s = view.self;
    if (s.alive) {
      predictOwnCells(s, dt);
      deadShown = false;
      const cen = ownCentroid();
      if (cen) {
        centroid = { x: cen.x, y: cen.y };
        if (snapCam) { camera.snapTo(cen.x, cen.y); snapCam = false; }
        camera.follow({ x: cen.x, y: cen.y, mass: cen.m }, dt);
      }
      hud.setScore(Math.floor(s.m));
    } else {
      predCells.clear();
      if (!deadShown) { deadShown = true; hud.showGameOver({ score: s.score, rank: s.rank, killedBy: s.killedBy, time: s.time }); }
      centroid = { x: s.x, y: s.y };
      camera.follow({ x: s.x, y: s.y, mass: Math.max(s.m, CONFIG.player.startMass) }, dt);
    }
  }

  hud.setPlayers(view.players || 1);
  hud.setPing(net.ping);
  hud.setLeaderboard(view.lb || [], selfId);

  const entities = view.others ? view.others.slice() : [];
  if (view.self && view.self.alive) {
    for (const [id, pc] of predCells) {
      entities.push({ i: id, x: pc.x, y: pc.y, m: pc.mass, c: view.self.c, n: view.self.n, k: 1, o: selfId, pr: pc.pr, mg: pc.mg });
    }
  }

  spawnEventParticles(view, centroid);
  particles.update(dt);

  renderer.draw({ camera, entities, food: view.food || [], particles, selfId, time: now / 1000, blips: view.blips || [], selfPos: centroid });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.NUCLEUS = { net, camera, renderer, predCells };
