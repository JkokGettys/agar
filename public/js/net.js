// net.js — WebSocket client: connection, message handling, snapshot buffering,
// and entity interpolation for everyone except the local player.
import { CONFIG } from '../shared/config.js';

export class Net {
  constructor() {
    this.ws = null;
    this.url = null;
    this.selfId = null;
    this.connId = null;
    this.world = { width: CONFIG.world.width, height: CONFIG.world.height };
    this.connected = false;
    this.latest = null; // most recent state message
    this.snaps = []; // [{ recv, s }] for interpolation
    this.ping = null;
    this._wantJoin = null;
    // callbacks (assigned by main)
    this.onOpen = null;
    this.onWelcome = null;
    this.onClose = null;
  }

  connect(url) {
    this.url = url;
    if (this.ws) { try { this.ws.onclose = null; this.ws.close(); } catch {} }
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      if (this.onOpen) this.onOpen();
      if (this._wantJoin) this._send({ type: 'join', ...this._wantJoin });
    };
    ws.onmessage = (ev) => this._onMessage(ev.data);
    ws.onclose = () => { this.connected = false; if (this.onClose) this.onClose(); };
    ws.onerror = () => {};
  }

  _onMessage(data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'welcome') {
      this.selfId = m.id;
      this.connId = m.connId;
      if (m.world) this.world = m.world;
      this.snaps.length = 0;
      this.latest = null;
      if (this.onWelcome) this.onWelcome(m);
    } else if (m.type === 'state') {
      this.latest = m;
      const now = performance.now();
      this.snaps.push({ recv: now, s: m });
      const cutoff = now - 1000;
      while (this.snaps.length > 2 && this.snaps[0].recv < cutoff) this.snaps.shift();
    } else if (m.type === 'pong') {
      this.ping = Math.round(performance.now() - m.t);
    }
  }

  join(name, color) {
    this._wantJoin = { type: 'join', name, color };
    if (this.connected) this._send(this._wantJoin);
  }
  respawn() { this._send({ type: 'respawn' }); }
  sendBlip(dx, dy) { this._send({ type: 'blip', dx: Math.round(dx), dy: Math.round(dy) }); }
  sendInput(ox, oy, vw, vh) {
    this._send({ type: 'input', ox: Math.round(ox), oy: Math.round(oy), vw: Math.round(vw), vh: Math.round(vh) });
  }
  sendPing() { this._send({ type: 'ping', t: Math.round(performance.now()) }); }

  _send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }

  // Assemble a render-ready view: authoritative self (latest), interpolated
  // others (rendered slightly in the past), and latest food/leaderboard.
  buildView(now) {
    const view = { self: null, others: [], food: null, blips: [], lb: [], players: 0 };
    if (!this.latest) return view;
    view.self = this.latest.self;
    view.food = this.latest.food;
    view.blips = this.latest.blips || [];
    view.lb = this.latest.lb || [];
    view.players = this.latest.players || 0;

    const snaps = this.snaps;
    if (snaps.length === 1) { view.others = snaps[0].s.cells || []; return view; }

    const target = now - CONFIG.net.interpDelayMs;
    let s0 = snaps[0], s1 = snaps[snaps.length - 1];
    for (let i = 0; i < snaps.length - 1; i++) {
      if (snaps[i].recv <= target && snaps[i + 1].recv >= target) { s0 = snaps[i]; s1 = snaps[i + 1]; break; }
    }
    let alpha = s1.recv === s0.recv ? 1 : (target - s0.recv) / (s1.recv - s0.recv);
    alpha = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;

    const prev = new Map();
    for (const c of s0.s.cells) prev.set(c.i, c);
    const out = [];
    for (const c of s1.s.cells) {
      const a = prev.get(c.i);
      if (a) {
        out.push({ i: c.i, x: a.x + (c.x - a.x) * alpha, y: a.y + (c.y - a.y) * alpha, m: a.m + (c.m - a.m) * alpha, c: c.c, n: c.n, k: c.k, o: c.o, pr: c.pr });
      } else {
        out.push(c);
      }
    }
    view.others = out;
    return view;
  }
}
