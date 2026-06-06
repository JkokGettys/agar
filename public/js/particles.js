// particles.js — lightweight client-side burst particles for eat feedback.
import { Utils } from '../shared/utils.js';

export class Particles {
  constructor() { this.items = []; }

  burst(x, y, color, count, speed, size) {
    if (this.items.length > 1500) return; // safety cap
    for (let i = 0; i < count; i++) {
      const a = Utils.rand(0, Math.PI * 2);
      const s = Utils.rand(speed * 0.3, speed);
      this.items.push({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: 1,
        decay: Utils.rand(1.6, 3.0),
        r: Utils.rand(size * 0.5, size),
        color,
      });
    }
  }

  update(dt) {
    const it = this.items;
    for (let i = it.length - 1; i >= 0; i--) {
      const p = it[i];
      p.life -= p.decay * dt;
      if (p.life <= 0) { it[i] = it[it.length - 1]; it.pop(); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - 3 * dt;
      p.vy *= 1 - 3 * dt;
    }
  }
}
