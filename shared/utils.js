// shared/utils.js — pure math helpers, safe to run in Node and the browser.
import { CONFIG } from './config.js';

export const Utils = {
  clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; },
  lerp(a, b, t) { return a + (b - a) * t; },
  rand(min, max) { return min + Math.random() * (max - min); },
  randInt(min, max) { return Math.floor(Utils.rand(min, max + 1)); },
  pick(arr) { return arr[(Math.random() * arr.length) | 0]; },

  dist2(ax, ay, bx, by) { const dx = bx - ax, dy = by - ay; return dx * dx + dy * dy; },
  dist(ax, ay, bx, by) { return Math.sqrt(Utils.dist2(ax, ay, bx, by)); },

  // frame-rate independent smoothing factor: 1 - e^(-dt/tau)
  smooth(tau, dt) { return 1 - Math.exp(-dt / Math.max(1e-4, tau)); },

  massToRadius(mass) {
    return Math.sqrt(Math.max(mass, 0) / Math.PI) * CONFIG.cell.sizeScale;
  },

  massToSpeed(mass) {
    const c = CONFIG.cell;
    const s = c.maxSpeed * Math.pow(c.speedMassRef / Math.max(mass, 1), c.speedFalloff);
    return Utils.clamp(s, c.minSpeed, c.maxSpeed);
  },

  // shade a #rrggbb hex toward white (amt>0) or black (amt<0), amt in [-1,1]
  shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    if (amt >= 0) { r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt; }
    else { const k = 1 + amt; r *= k; g *= k; b *= k; }
    return `rgb(${r | 0}, ${g | 0}, ${b | 0})`;
  },

  formatNumber(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(n | 0);
  },
};
