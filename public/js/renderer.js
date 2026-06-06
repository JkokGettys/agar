// renderer.js — all canvas drawing, driven by a view model (no simulation here).
import { CONFIG } from '../shared/config.js';
import { Utils } from '../shared/utils.js';

export class Renderer {
  constructor(canvas, minimap) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.minimap = minimap;
    this.mctx = minimap.getContext('2d');
    this.dpr = 1;
    this.viewW = 0;
    this.viewH = 0;
    this.mSize = 160;
    this.vignette = null;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    this.viewW = window.innerWidth;
    this.viewH = window.innerHeight;
    this.canvas.width = Math.floor(this.viewW * dpr);
    this.canvas.height = Math.floor(this.viewH * dpr);
    this.canvas.style.width = this.viewW + 'px';
    this.canvas.style.height = this.viewH + 'px';

    const ms = Math.round(Utils.clamp(Math.min(this.viewW, this.viewH) * 0.18, 120, 200));
    this.mSize = ms;
    this.minimap.width = Math.floor(ms * dpr);
    this.minimap.height = Math.floor(ms * dpr);
    this.minimap.style.width = ms + 'px';
    this.minimap.style.height = ms + 'px';

    this._buildVignette();
  }

  _buildVignette() {
    const cx = this.viewW / 2, cy = this.viewH / 2;
    const g = this.ctx.createRadialGradient(
      cx, cy, Math.min(this.viewW, this.viewH) * 0.35,
      cx, cy, Math.max(this.viewW, this.viewH) * 0.75
    );
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.45)');
    this.vignette = g;
  }

  draw({ camera, entities, food, particles, selfId, time, blips, selfPos }) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    ctx.fillStyle = CONFIG.colors.outside;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    ctx.save();
    camera.apply(ctx, this.viewW, this.viewH);
    const view = camera.viewBounds(this.viewW, this.viewH);

    this._drawArena(ctx, view);
    this._drawFood(ctx, food, view, time);
    this._drawParticles(ctx, particles.items);
    this._drawCells(ctx, entities, selfId, camera.zoom, time);

    ctx.restore();

    ctx.fillStyle = this.vignette;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    this._drawMinimap(blips, selfPos);
  }

  _drawArena(ctx, view) {
    const W = CONFIG.world.width, H = CONFIG.world.height;
    ctx.fillStyle = CONFIG.colors.inside;
    ctx.fillRect(0, 0, W, H);

    const g = CONFIG.world.grid;
    const left = Math.max(0, view.left), right = Math.min(W, view.right);
    const top = Math.max(0, view.top), bottom = Math.min(H, view.bottom);
    ctx.beginPath();
    for (let x = Math.ceil(left / g) * g; x <= right; x += g) { ctx.moveTo(x, top); ctx.lineTo(x, bottom); }
    for (let y = Math.ceil(top / g) * g; y <= bottom; y += g) { ctx.moveTo(left, y); ctx.lineTo(right, y); }
    ctx.lineWidth = 1;
    ctx.strokeStyle = CONFIG.colors.grid;
    ctx.stroke();

    ctx.lineWidth = 6;
    ctx.strokeStyle = CONFIG.colors.border;
    ctx.strokeRect(0, 0, W, H);
  }

  // food is a flat array: [x, y, r, colorIndex, ...]
  _drawFood(ctx, food, view, time) {
    if (!food) return;
    const m = 20;
    const palette = CONFIG.colors.food;
    const superR = CONFIG.food.superRadius;
    for (let i = 0; i < food.length; i += 4) {
      const x = food[i], y = food[i + 1], r = food[i + 2], ci = food[i + 3];
      if (x < view.left - m || x > view.right + m || y < view.top - m || y > view.bottom + m) continue;
      const isSuper = r >= superR;
      const pulse = 1 + Math.sin(time * 2 + (x * 0.013 + y * 0.017)) * (isSuper ? 0.18 : 0.1);
      ctx.beginPath();
      ctx.arc(x, y, r * pulse, 0, Math.PI * 2);
      ctx.fillStyle = palette[ci] || '#9fb3c8';
      ctx.fill();
      if (isSuper) { // rare super pellet: bright halo ring so it stands out
        ctx.lineWidth = 2;
        ctx.strokeStyle = `rgba(255,255,255,${0.45 + 0.25 * Math.sin(time * 4 + x)})`;
        ctx.stroke();
      }
    }
  }

  _drawParticles(ctx, items) {
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      ctx.globalAlpha = Utils.clamp(p.life, 0, 1);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  _drawCells(ctx, entities, selfId, zoom, time) {
    // group a player's cells by owner so they render as one liquid blob; bots are solo
    const groups = new Map();
    const items = [];
    for (const e of entities) {
      if (e.o) {
        let g = groups.get(e.o);
        if (!g) { g = { cells: [], mass: 0, isSelf: e.o === selfId }; groups.set(e.o, g); items.push(g); }
        g.cells.push(e); g.mass += e.m;
      } else {
        items.push({ cells: [e], mass: e.m, isSelf: false });
      }
    }
    items.sort((a, b) => a.mass - b.mass); // smaller first, bigger on top

    for (const it of items) this._drawBody(ctx, it, time);
    for (const it of items) for (const e of it.cells) this._drawLabel(ctx, e, zoom);
  }

  // Render one owner-group as a metaball: union-fill the circles plus "necks"
  // between near siblings so split halves look fused / liquid as they merge.
  _drawBody(ctx, group, time) {
    const cells = group.cells;
    const color = cells[0].c;
    const multi = cells.length > 1;
    const wob = multi ? 0.06 : 0;

    ctx.beginPath();
    for (const e of cells) {
      const r = Utils.massToRadius(e.m) * (1 + (wob ? Math.sin(time * 5 + e.i) * wob : 0));
      e._r = r;
      ctx.moveTo(e.x + r, e.y);
      ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
    }
    if (multi) {
      for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
        const a = cells[i], b = cells[j];
        const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy) || 0.0001;
        if (dist < (a._r + b._r) * 1.15) {
          const nx = -dy / dist, ny = dx / dist;
          const wa = a._r * 0.72, wb = b._r * 0.72;
          ctx.moveTo(a.x + nx * wa, a.y + ny * wa);
          ctx.lineTo(b.x + nx * wb, b.y + ny * wb);
          ctx.lineTo(b.x - nx * wb, b.y - ny * wb);
          ctx.lineTo(a.x - nx * wa, a.y - ny * wa);
          ctx.closePath();
        }
      }
    }
    ctx.fillStyle = color;
    ctx.fill();

    // per-lobe highlight for a bit of depth
    for (const e of cells) {
      const r = e._r;
      const grad = ctx.createRadialGradient(e.x - r * 0.28, e.y - r * 0.28, r * 0.2, e.x, e.y, r);
      grad.addColorStop(0, Utils.shade(color, 0.16));
      grad.addColorStop(0.75, 'rgba(0,0,0,0)');
      ctx.beginPath();
      ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // clean dark rim only for a lone cell (a merged group stays seamless)
    if (!multi) {
      const e = cells[0], r = e._r;
      ctx.lineWidth = Math.max(2, r * 0.06);
      ctx.strokeStyle = Utils.shade(color, -0.28);
      ctx.beginPath();
      ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    for (const e of cells) {
      const r = e._r;
      if (e.pr) {
        ctx.lineWidth = Math.max(2, r * 0.05);
        ctx.strokeStyle = `rgba(255,255,255,${0.35 + 0.25 * Math.sin(time * 6)})`;
        ctx.beginPath();
        ctx.arc(e.x, e.y, r + Math.max(3, r * 0.05), 0, Math.PI * 2);
        ctx.stroke();
      }
      if (group.isSelf) {
        ctx.lineWidth = Math.max(2, r * 0.05);
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath();
        ctx.arc(e.x, e.y, r + Math.max(3, r * 0.04), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  _drawLabel(ctx, e, zoom) {
    const r = Utils.massToRadius(e.m);
    if (r * zoom <= 13 || !e.n) return;
    const x = e.x, y = e.y;
    const fs = Utils.clamp(r * 0.42, 11, 64);
    const showMass = r * zoom > 26;
    const nameY = y - (showMass ? fs * 0.35 : 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${fs}px Inter, system-ui, sans-serif`;
    ctx.lineWidth = Math.max(2, fs * 0.16);
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.fillStyle = '#ffffff';
    ctx.strokeText(e.n, x, nameY);
    ctx.fillText(e.n, x, nameY);
    if (showMass) {
      const ms = fs * 0.62;
      ctx.font = `600 ${ms}px Inter, system-ui, sans-serif`;
      ctx.lineWidth = Math.max(2, ms * 0.16);
      ctx.strokeText(Utils.formatNumber(e.m), x, y + fs * 0.55);
      ctx.fillText(Utils.formatNumber(e.m), x, y + fs * 0.55);
    }
  }

  // blips: flat whole-map array [x, y, isPlayer, ...]; selfPos: {x,y} or null
  _drawMinimap(blips, selfPos) {
    const ctx = this.mctx;
    const s = this.mSize;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, s, s);
    ctx.fillStyle = 'rgba(10,14,20,0.55)';
    ctx.fillRect(0, 0, s, s);

    const sx = s / CONFIG.world.width, sy = s / CONFIG.world.height;
    if (blips) {
      for (let i = 0; i < blips.length; i += 3) {
        const isPlayer = blips[i + 2];
        ctx.beginPath();
        ctx.arc(blips[i] * sx, blips[i + 1] * sy, isPlayer ? 3 : 2, 0, Math.PI * 2);
        ctx.fillStyle = isPlayer ? '#9fd0ff' : 'rgba(150,170,200,0.7)';
        ctx.fill();
      }
    }

    if (selfPos) {
      ctx.beginPath();
      ctx.arc(selfPos.x * sx, selfPos.y * sy, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(150,180,230,0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, s - 1, s - 1);
  }
}
