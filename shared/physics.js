// shared/physics.js — the ONE movement integrator, run by both sides.
// The server runs it authoritatively; the client runs the exact same step to
// predict the local player, so prediction matches the server and corrections
// stay tiny. `e` is any object with {x,y,vx,vy,mass,targetX,targetY}.
import { CONFIG } from './config.js';
import { Utils } from './utils.js';

export function integrate(e, dt, world) {
  const r = Utils.massToRadius(e.mass);
  const dx = e.targetX - e.x;
  const dy = e.targetY - e.y;
  const d = Math.hypot(dx, dy);

  let desVx = 0, desVy = 0;
  if (d > 0.001) {
    // ease off near the target so the cell settles instead of jittering
    const speed = Utils.massToSpeed(e.mass) * (e.speedMul || 1) * Utils.clamp(d / (r + 6), 0, 1);
    desVx = (dx / d) * speed;
    desVy = (dy / d) * speed;
  }

  const k = Utils.smooth(CONFIG.cell.accelTau, dt);
  e.vx += (desVx - e.vx) * k;
  e.vy += (desVy - e.vy) * k;

  e.x += e.vx * dt;
  e.y += e.vy * dt;

  if (e.x < r) { e.x = r; e.vx = 0; }
  else if (e.x > world.width - r) { e.x = world.width - r; e.vx = 0; }
  if (e.y < r) { e.y = r; e.vy = 0; }
  else if (e.y > world.height - r) { e.y = world.height - r; e.vy = 0; }

  return r;
}
