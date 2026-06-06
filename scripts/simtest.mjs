// scripts/simtest.mjs — deterministic unit checks for the simulation mechanics.
// Run with: npm run simtest
import { Sim } from '../server/sim.js';
import { CONFIG } from '../shared/config.js';
import { Utils } from '../shared/utils.js';

const fails = [];
const check = (cond, msg) => { if (!cond) fails.push(msg); };

const sim = new Sim();
const dt = 1 / CONFIG.net.tick;

// --- start speed is ~15% slower ---
check(CONFIG.cell.maxSpeed === 323, `maxSpeed should be 323, got ${CONFIG.cell.maxSpeed}`);
check(Math.abs(Utils.massToSpeed(CONFIG.player.startMass) - 323) < 1, 'start-mass speed should equal maxSpeed');

// --- food tiers: small / large / super(4x), super is rare ---
const masses = sim.food.map((f) => f.mass);
const set = new Set(masses);
check(set.has(2.6), 'small food (2.6) present');
check(set.has(5.2), 'large food (5.2) present');
check(set.has(10.4), 'super food (10.4 = 4x smallest) present');
const superCount = masses.filter((m) => m === 10.4).length;
check(superCount > 0 && superCount < sim.food.length * 0.2, `super food should be rare (got ${superCount}/${sim.food.length})`);

// --- blip: split a cell into two equal halves, both kept, one flung outward ---
const p = sim.addPlayer(1, 'Tester', CONFIG.colors.cells[0]);
const c0 = p.cells[0];
c0.x = 3000; c0.y = 3000; c0.mass = 120; c0.maxMass = 120; c0.protectUntil = 0;
const before = p.totalMass();
sim.blip(1, 1, 0); // split toward +x
check(p.cells.length === 2, `blip should make 2 cells (got ${p.cells.length})`);
check(Math.abs(p.totalMass() - before) < 1e-6, 'split conserves total mass (no longer halves you)');
check(Math.abs(p.cells[0].mass - before / 2) < 1 && Math.abs(p.cells[1].mass - before / 2) < 1, 'two equal halves');
check(p.cells.some((c) => c.vx > 100), 'one half launched toward +x');
check(p.cells[0].mergeAt > sim.time && p.cells[1].mergeAt > sim.time, 'merge timer set (collide first)');

// --- collision: halves do not overlap before the merge timer ---
for (let i = 0; i < 12; i++) sim.step(dt);
check(p.cells.length === 2, 'still two separate cells before the merge timer');
{
  const a = p.cells[0], b = p.cells[1];
  const dist = Math.hypot(a.x - b.x, a.y - b.y);
  check(dist > (a.radius + b.radius) * 0.6, 'same-owner cells collide (stay apart) before merging');
}

// --- merge: once eligible and overlapping, they liquid-merge into one ---
p.cells.forEach((c) => { c.mergeAt = 0; });
p.cells[1].x = p.cells[0].x; p.cells[1].y = p.cells[0].y; // overlap them
sim._resolvePlayerCells();
check(p.cells.length === 1, 'eligible overlapping halves merge into one');
check(Math.abs(p.cells[0].mass - before) < 1e-6, 'merged mass equals the original total');

// --- blip ignored below min mass ---
const smol = sim.addPlayer(2, 'Smol', CONFIG.colors.cells[1]);
smol.cells[0].mass = 30; // < blip.minMass (44)
sim.blip(2, 1, 0);
check(smol.cells.length === 1, 'blip ignored when no cell is big enough');

// --- catch assist: much-bigger cell near smaller prey gets a speed boost ---
const A = { mass: 400, x: 0, y: 0, ownerId: null, speedMul: 1 };
const B = { mass: 40, x: 100, y: 0, ownerId: null, speedMul: 1 };
sim._applySpeedBoosts([A, B]);
check(Math.abs(A.speedMul - CONFIG.cell.catchBoost) < 1e-6, 'big cell gets catch boost near much-smaller prey');
check(B.speedMul === 1, 'small cell gets no boost');

if (fails.length) { console.error('SIMTEST FAIL:\n' + fails.map((f) => '  - ' + f).join('\n')); process.exit(1); }
console.log('SIMTEST PASS — speed, food tiers, blip(split/collide/merge/cooldown), catch assist');
process.exit(0);
