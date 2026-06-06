// server/sim.js — the authoritative game simulation.
// A player owns one OR MORE cells (after a "blip" split). All of a player's cells
// chase the cursor, collide so they don't overlap, and after a timer liquid-merge
// back together. Bots are single cells. The server steps this at a fixed rate and
// hands each client an area-of-interest snapshot.
import { CONFIG } from '../shared/config.js';
import { Utils } from '../shared/utils.js';
import { integrate } from '../shared/physics.js';

const WORLD = { width: CONFIG.world.width, height: CONFIG.world.height };
let NEXT_ID = 1;

class SpatialHash {
  constructor(cellSize) { this.cellSize = cellSize; this.buckets = new Map(); }
  _key(cx, cy) { return cx * 73856093 ^ cy * 19349663; }
  clear() { this.buckets.clear(); }
  insert(item) {
    const cx = Math.floor(item.x / this.cellSize);
    const cy = Math.floor(item.y / this.cellSize);
    const k = this._key(cx, cy);
    let arr = this.buckets.get(k);
    if (!arr) { arr = []; this.buckets.set(k, arr); }
    arr.push(item);
  }
  query(x, y, r, out) {
    out.length = 0;
    const cs = this.cellSize;
    const minx = Math.floor((x - r) / cs), maxx = Math.floor((x + r) / cs);
    const miny = Math.floor((y - r) / cs), maxy = Math.floor((y + r) / cs);
    for (let cx = minx; cx <= maxx; cx++)
      for (let cy = miny; cy <= maxy; cy++) {
        const arr = this.buckets.get(this._key(cx, cy));
        if (arr) for (let i = 0; i < arr.length; i++) out.push(arr[i]);
      }
    return out;
  }
}

function makeFood() {
  const tiers = CONFIG.food.tiers;
  let roll = Math.random();
  let t = tiers[tiers.length - 1];
  for (const tier of tiers) { if (roll < tier.weight) { t = tier; break; } roll -= tier.weight; }
  return {
    x: Utils.rand(0, WORLD.width),
    y: Utils.rand(0, WORLD.height),
    r: t.r,
    ci: Utils.randInt(0, CONFIG.colors.food.length - 1),
    mass: t.mass,
    eaten: false,
  };
}

class Cell {
  constructor(x, y, mass, color, name, kind, ownerId = null) {
    this.id = NEXT_ID++;
    this.x = x; this.y = y;
    this.vx = 0; this.vy = 0;
    this.mass = mass;
    this.maxMass = mass;
    this.color = color;
    this.name = name;
    this.kind = kind; // 'player' | 'bot'
    this.ownerId = ownerId; // connId for player cells, null for bots
    this.targetX = x; this.targetY = y;
    this.dead = false;
    this.protectUntil = 0;
    this.speedMul = 1;
    this.mergeAt = 0; // sim time after which this cell may merge with same-owner cells
  }
  get radius() { return Utils.massToRadius(this.mass); }
}

class Player {
  constructor(connId, name, color) {
    this.id = connId;
    this.name = name;
    this.color = color;
    this.alive = true;
    this.timeAlive = 0;
    this.killedBy = null;
    this.lastKiller = null;
    this.rank = 1;
    this.maxMass = 0;
    this.blipCooldownUntil = 0;
    this.input = { ox: 0, oy: 0, vhw: CONFIG.net.defViewHW, vhh: CONFIG.net.defViewHH };
    this.cells = [];
  }
  totalMass() { let m = 0; for (const c of this.cells) m += c.mass; return m; }
  centroid() {
    let mx = 0, my = 0, tm = 0;
    for (const c of this.cells) { mx += c.x * c.mass; my += c.y * c.mass; tm += c.mass; }
    if (tm === 0) return { x: 0, y: 0 };
    return { x: mx / tm, y: my / tm };
  }
}

export class Sim {
  constructor() {
    this.food = [];
    this.foodHash = new SpatialHash(140);
    this.players = new Map(); // connId -> Player
    this.bots = [];
    this.time = 0;
    this.leaderboard = [];
    this._scratch = [];

    for (let i = 0; i < CONFIG.food.target; i++) this.food.push(makeFood());
    const names = CONFIG.botNames.slice();
    for (let i = 0; i < CONFIG.bots.count; i++) this.bots.push(this._makeBot(names));
  }

  // ---------- entity lifecycle ----------
  _makeBot(namePool) {
    const mass = Utils.rand(CONFIG.bots.startMassMin, CONFIG.bots.startMassMax);
    const color = Utils.pick(CONFIG.colors.cells);
    const name = namePool && namePool.length
      ? namePool.splice(Utils.randInt(0, namePool.length - 1), 1)[0]
      : Utils.pick(CONFIG.botNames);
    const x = Utils.rand(150, WORLD.width - 150);
    const y = Utils.rand(150, WORLD.height - 150);
    const b = new Cell(x, y, mass, color, name, 'bot');
    b.aggression = Utils.rand(0.5, 1.05);
    b.caution = Utils.rand(0.7, 1.4);
    b.roamTimer = 0;
    b.rx = x; b.ry = y;
    return b;
  }

  addPlayer(connId, name, color) {
    const player = new Player(connId, name, color);
    const spawn = this._findSpawn(CONFIG.player.startMass);
    const c = new Cell(spawn.x, spawn.y, CONFIG.player.startMass, color, name, 'player', connId);
    c.protectUntil = this.time + CONFIG.player.spawnProtect;
    player.cells.push(c);
    player.maxMass = CONFIG.player.startMass;
    this.players.set(connId, player);
    return player;
  }

  removePlayer(connId) { this.players.delete(connId); }

  respawn(connId) {
    const p = this.players.get(connId);
    if (!p) return null;
    const spawn = this._findSpawn(CONFIG.player.startMass);
    const c = new Cell(spawn.x, spawn.y, CONFIG.player.startMass, p.color, p.name, 'player', connId);
    c.protectUntil = this.time + CONFIG.player.spawnProtect;
    p.cells = [c];
    p.alive = true;
    p.timeAlive = 0;
    p.killedBy = null;
    p.lastKiller = null;
    p.rank = 1;
    p.maxMass = CONFIG.player.startMass;
    p.blipCooldownUntil = 0;
    return p;
  }

  setInput(connId, ox, oy, vw, vh) {
    const p = this.players.get(connId);
    if (!p) return;
    p.input.ox = Number.isFinite(ox) ? ox : 0;
    p.input.oy = Number.isFinite(oy) ? oy : 0;
    if (Number.isFinite(vw)) p.input.vhw = Utils.clamp(vw, 200, 4000);
    if (Number.isFinite(vh)) p.input.vhh = Utils.clamp(vh, 200, 4000);
  }

  // split each big-enough cell in two; fling the new halves toward the cursor
  blip(connId, dx, dy) {
    const p = this.players.get(connId);
    if (!p || !p.alive) return;
    if ((p.blipCooldownUntil || 0) > this.time) return;
    if (p.cells.length >= CONFIG.blip.maxCells) return;

    let d = Math.hypot(dx, dy);
    if (!(d > 0.001)) { dx = 1; dy = 0; d = 1; }
    dx /= d; dy /= d;

    let slots = CONFIG.blip.maxCells - p.cells.length;
    const splittable = p.cells.filter((c) => c.mass >= CONFIG.blip.minMass);
    if (splittable.length === 0) return;
    p.blipCooldownUntil = this.time + CONFIG.blip.cooldown;

    const mergeAt = this.time + Utils.rand(CONFIG.blip.mergeMin, CONFIG.blip.mergeMax);
    const fresh = [];
    for (const c of splittable) {
      if (slots <= 0) break;
      const half = c.mass / 2;
      c.mass = half;
      c.mergeAt = mergeAt;
      const nc = new Cell(c.x, c.y, half, p.color, p.name, 'player', connId);
      nc.mergeAt = mergeAt;
      nc.protectUntil = c.protectUntil;
      const pr = Utils.massToRadius(half);
      nc.x = c.x + dx * (pr + 4);
      nc.y = c.y + dy * (pr + 4);
      nc.vx = dx * CONFIG.blip.speed;
      nc.vy = dy * CONFIG.blip.speed;
      fresh.push(nc);
      slots--;
    }
    for (const nc of fresh) p.cells.push(nc);
  }

  _findSpawn(mass) {
    const threats = this._allCells().filter((o) => o.mass >= mass * CONFIG.cell.eatRatio);
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < 30; i++) {
      const x = Utils.rand(300, WORLD.width - 300);
      const y = Utils.rand(300, WORLD.height - 300);
      let nearest = Infinity;
      for (const o of threats) nearest = Math.min(nearest, Utils.dist2(x, y, o.x, o.y));
      if (nearest > bestScore) { bestScore = nearest; best = { x, y }; }
    }
    return best || { x: WORLD.width / 2, y: WORLD.height / 2 };
  }

  _allCells() {
    const out = [];
    for (const p of this.players.values()) if (p.alive) for (const c of p.cells) out.push(c);
    for (const b of this.bots) if (!b.dead) out.push(b);
    return out;
  }

  // ---------- simulation step ----------
  step(dt) {
    this.time += dt;

    this.foodHash.clear();
    for (const f of this.food) this.foodHash.insert(f);

    const cells = this._allCells();
    this._applySpeedBoosts(cells);

    // players: every cell of a player chases the same cursor point
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      p.timeAlive += dt;
      const ce = p.centroid();
      const tx = ce.x + p.input.ox;
      const ty = ce.y + p.input.oy;
      for (const c of p.cells) { c.targetX = tx; c.targetY = ty; integrate(c, dt, WORLD); }
    }

    for (const b of this.bots) { if (!b.dead) this._botThink(b, dt, cells); }

    this._resolvePlayerCells(); // same-owner collision + merge
    this._eatFood(cells);
    this._eatCells(cells);
    this._decay(dt, cells);
    this._replenishFood();
    this._respawnBots(dt);
    this._cleanupPlayers();
    this._updateLeaderboard();
  }

  _applySpeedBoosts(cells) {
    const c = CONFIG.cell;
    for (const a of cells) {
      a.speedMul = 1;
      for (const b of cells) {
        if (b === a) continue;
        if (a.ownerId != null && a.ownerId === b.ownerId) continue; // don't chase your own cell
        if (a.mass > b.mass * c.catchMassRatio && Utils.dist2(a.x, a.y, b.x, b.y) < c.catchRange * c.catchRange) {
          a.speedMul = c.catchBoost;
          break;
        }
      }
    }
  }

  // same-owner cells push apart until their merge timer elapses, then liquid-merge
  _resolvePlayerCells() {
    for (const p of this.players.values()) {
      if (!p.alive || p.cells.length < 2) continue;
      const cs = p.cells;
      let merged = false;
      for (let i = 0; i < cs.length; i++) {
        const a = cs[i];
        if (a.dead) continue;
        for (let j = i + 1; j < cs.length; j++) {
          const b = cs[j];
          if (b.dead) continue;
          const dx = b.x - a.x, dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.0001;
          const ra = a.radius, rb = b.radius;
          const canMerge = a.mergeAt <= this.time && b.mergeAt <= this.time;
          if (canMerge) {
            if (dist < Math.max(ra, rb) * 0.9) {
              const big = a.mass >= b.mass ? a : b;
              const small = big === a ? b : a;
              const tm = a.mass + b.mass;
              big.x = (a.x * a.mass + b.x * b.mass) / tm;
              big.y = (a.y * a.mass + b.y * b.mass) / tm;
              big.vx = (a.vx * a.mass + b.vx * b.mass) / tm;
              big.vy = (a.vy * a.mass + b.vy * b.mass) / tm;
              big.mass = tm;
              if (big.mass > big.maxMass) big.maxMass = big.mass;
              big.mergeAt = 0;
              small.dead = true;
              merged = true;
            }
          } else {
            const overlap = ra + rb - dist;
            if (overlap > 0) {
              const nx = dx / dist, ny = dy / dist;
              const push = overlap / 2;
              a.x = Utils.clamp(a.x - nx * push, ra, WORLD.width - ra);
              a.y = Utils.clamp(a.y - ny * push, ra, WORLD.height - ra);
              b.x = Utils.clamp(b.x + nx * push, rb, WORLD.width - rb);
              b.y = Utils.clamp(b.y + ny * push, rb, WORLD.height - rb);
            }
          }
        }
      }
      if (merged) p.cells = cs.filter((c) => !c.dead);
    }
  }

  // ---------- AI: flee > hunt > roam (snacking on the way) ----------
  _botThink(b, dt, cells) {
    const c = CONFIG.cell;
    const r = b.radius;
    const senseThreat = (r * 9 + 360) * b.caution;
    const sensePrey = (r * 8 + 260) * b.aggression;

    let threat = null, td = Infinity, prey = null, pd = Infinity;
    for (const o of cells) {
      if (o === b || o.dead) continue;
      const d = Utils.dist(b.x, b.y, o.x, o.y);
      if (o.mass > b.mass * c.eatRatio) {
        if (d < senseThreat && d < td) { threat = o; td = d; }
      } else if (b.mass > o.mass * c.eatRatio && (o.protectUntil || 0) <= this.time) {
        if (d < sensePrey && d < pd) { prey = o; pd = d; }
      }
    }

    if (threat) {
      const a = Math.atan2(b.y - threat.y, b.x - threat.x);
      b.targetX = b.x + Math.cos(a) * 600;
      b.targetY = b.y + Math.sin(a) * 600;
    } else if (prey) {
      const lead = pd / Math.max(Utils.massToSpeed(b.mass), 1);
      b.targetX = prey.x + prey.vx * lead;
      b.targetY = prey.y + prey.vy * lead;
    } else {
      this._botRoam(b, dt);
    }

    const m = 200;
    b.targetX = Utils.clamp(b.targetX, m, WORLD.width - m);
    b.targetY = Utils.clamp(b.targetY, m, WORLD.height - m);
    integrate(b, dt, WORLD);
  }

  _botRoam(b, dt) {
    b.roamTimer -= dt;
    const reached = Utils.dist2(b.x, b.y, b.rx, b.ry) < 170 * 170;
    if (b.roamTimer <= 0 || reached) {
      b.roamTimer = Utils.rand(CONFIG.bots.roamRepickMin, CONFIG.bots.roamRepickMax);
      b.rx = Utils.rand(200, WORLD.width - 200);
      b.ry = Utils.rand(200, WORLD.height - 200);
    }
    const toX = b.rx - b.x, toY = b.ry - b.y;
    const tl = Math.hypot(toX, toY) || 1;
    const dirX = toX / tl, dirY = toY / tl;

    const near = this.foodHash.query(b.x, b.y, CONFIG.bots.snackRadius, this._scratch);
    let best = null, bestScore = -Infinity;
    for (const f of near) {
      if (f.eaten) continue;
      const fx = f.x - b.x, fy = f.y - b.y;
      const fl = Math.hypot(fx, fy) || 1;
      const dot = (fx * dirX + fy * dirY) / fl;
      if (dot < CONFIG.bots.snackConeDot) continue;
      const score = dot - (fl / CONFIG.bots.snackRadius) * 0.5;
      if (score > bestScore) { bestScore = score; best = f; }
    }
    if (best) { b.targetX = best.x; b.targetY = best.y; }
    else { b.targetX = b.rx; b.targetY = b.ry; }
  }

  // ---------- collisions ----------
  _eatFood(cells) {
    const s = this._scratch;
    for (const cell of cells) {
      const r = cell.radius;
      const reach = r - 1;
      const near = this.foodHash.query(cell.x, cell.y, r, s);
      for (const f of near) {
        if (f.eaten) continue;
        if (Utils.dist2(cell.x, cell.y, f.x, f.y) < reach * reach) {
          f.eaten = true;
          cell.mass += f.mass;
          if (cell.mass > cell.maxMass) cell.maxMass = cell.mass;
        }
      }
    }
    let w = 0;
    for (let i = 0; i < this.food.length; i++) if (!this.food[i].eaten) this.food[w++] = this.food[i];
    this.food.length = w;
  }

  _eatCells(cells) {
    const c = CONFIG.cell;
    for (let i = 0; i < cells.length; i++) {
      const a = cells[i];
      if (a.dead) continue;
      for (let j = i + 1; j < cells.length; j++) {
        const b = cells[j];
        if (b.dead) continue;
        if (a.ownerId != null && a.ownerId === b.ownerId) continue; // same player: collide/merge, never eat
        const big = a.mass >= b.mass ? a : b;
        const small = big === a ? b : a;
        if (big.mass < small.mass * c.eatRatio) continue;
        if ((small.protectUntil || 0) > this.time) continue;
        if (Utils.dist(a.x, a.y, b.x, b.y) < big.radius - small.radius * c.eatOverlap) {
          this._consume(big, small);
          if (small === a) break;
        }
      }
    }
  }

  _consume(big, small) {
    big.mass += small.mass;
    if (big.mass > big.maxMass) big.maxMass = big.mass;
    small.dead = true;
    if (small.kind === 'player') {
      const p = this.players.get(small.ownerId);
      if (p) {
        const killer = big.kind === 'player' ? ((this.players.get(big.ownerId) || {}).name || big.name) : big.name;
        p.lastKiller = killer;
      }
    }
  }

  _rankOf(mass) {
    let rank = 1;
    for (const p of this.players.values()) if (p.alive && p.totalMass() > mass) rank++;
    for (const b of this.bots) if (!b.dead && b.mass > mass) rank++;
    return rank;
  }

  _decay(dt, cells) {
    const c = CONFIG.cell;
    for (const cell of cells) {
      if (cell.dead) continue;
      if (cell.mass > c.decayMass) {
        cell.mass -= cell.mass * c.decayRate * dt;
        if (cell.mass < c.minMass) cell.mass = c.minMass;
      }
    }
  }

  _replenishFood() {
    let added = 0;
    while (this.food.length < CONFIG.food.target && added < CONFIG.food.spawnPerTick) {
      this.food.push(makeFood());
      added++;
    }
  }

  _respawnBots(dt) {
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (!b.dead) continue;
      if (b.respawnTimer === undefined) b.respawnTimer = CONFIG.bots.respawnDelay;
      b.respawnTimer -= dt;
      if (b.respawnTimer <= 0) this.bots[i] = this._makeBot(null);
    }
  }

  // drop eaten cells; a player with no cells left has died
  _cleanupPlayers() {
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (p.cells.some((c) => c.dead)) p.cells = p.cells.filter((c) => !c.dead);
      const tm = p.totalMass();
      if (tm > p.maxMass) p.maxMass = tm;
      if (p.cells.length === 0) {
        p.alive = false;
        p.killedBy = p.lastKiller || '???';
        p.rank = this._rankOf(p.maxMass);
      }
    }
  }

  _updateLeaderboard() {
    const arr = [];
    for (const p of this.players.values()) if (p.alive) arr.push({ n: p.name, m: Math.round(p.totalMass()), owner: p.id });
    for (const b of this.bots) if (!b.dead) arr.push({ n: b.name, m: Math.round(b.mass), owner: null });
    arr.sort((a, b) => b.m - a.m);
    this.leaderboard = arr.slice(0, 10);
  }

  // ---------- snapshot for one client ----------
  snapshotFor(p) {
    const ce = p.cells.length ? p.centroid() : { x: WORLD.width / 2, y: WORLD.height / 2 };
    const vhw = p.input ? p.input.vhw : CONFIG.net.defViewHW;
    const vhh = p.input ? p.input.vhh : CONFIG.net.defViewHH;
    const pad = CONFIG.net.aoiPad;
    const left = ce.x - vhw - pad, right = ce.x + vhw + pad;
    const top = ce.y - vhh - pad, bottom = ce.y + vhh + pad;

    // other entities in the area of interest
    const cells = [];
    for (const o of this._allCells()) {
      if (o.ownerId === p.id) continue; // own cells go in `self`
      if (o.x < left || o.x > right || o.y < top || o.y > bottom) continue;
      cells.push({
        i: o.id,
        x: Math.round(o.x), y: Math.round(o.y), m: Math.round(o.mass),
        c: o.color, n: o.name, k: o.kind === 'player' ? 1 : 0,
        o: o.ownerId || 0,
        pr: o.protectUntil > this.time ? 1 : 0,
      });
    }

    const food = [];
    for (const f of this.food) {
      if (f.x < left || f.x > right || f.y < top || f.y > bottom) continue;
      food.push(Math.round(f.x), Math.round(f.y), f.r, f.ci);
    }

    // every one of MY cells (authoritative; used for prediction + rendering)
    const myCells = p.cells.map((c) => ({
      i: c.id, x: c.x, y: c.y, m: c.mass,
      sm: c.speedMul || 1,
      pr: c.protectUntil > this.time ? 1 : 0,
      mg: c.mergeAt <= this.time ? 1 : 0, // may merge with siblings now?
    }));

    const self = {
      x: ce.x, y: ce.y, m: Math.round(p.totalMass()),
      alive: !!p.alive, n: p.name, c: p.color,
      score: Math.floor(p.maxMass),
      cells: myCells,
    };
    if (!p.alive) { self.rank = p.rank; self.killedBy = p.killedBy; self.time = p.timeAlive; }

    const blips = [];
    for (const o of this._allCells()) {
      if (o.ownerId === p.id) continue;
      blips.push(Math.round(o.x), Math.round(o.y), o.kind === 'player' ? 1 : 0);
    }

    const lb = this.leaderboard.map((e) => ({ n: e.n, m: e.m, me: e.owner != null && e.owner === p.id }));

    return { type: 'state', self, cells, food, blips, lb, players: this.players.size };
  }
}
