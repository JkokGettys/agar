// shared/config.js — single source of truth for tuning, imported by BOTH the
// Node server and the browser client (so gameplay constants never drift).
export const CONFIG = {
  world: {
    width: 6400,
    height: 6400,
    grid: 64,
  },

  net: {
    tick: 30, // server simulation + broadcast rate (Hz)
    inputRate: 30, // client -> server input messages per second
    interpDelayMs: 110, // render other players this far in the past, then interpolate
    aoiPad: 340, // world units of "area of interest" beyond a client's viewport
    defViewHW: 1100, // fallback view half-width (world units) before client reports its own
    defViewHH: 700,
  },

  food: {
    target: 800,
    spawnPerTick: 18,
    superRadius: 12, // pellets at/above this radius get the "super" glow treatment
    // Weighted spawn tiers. `mass` is the growth value; base (small) is doubled
    // from the old 1.3, and the rare "super" pellet is worth 4x the smallest.
    tiers: [
      { mass: 2.6, r: 5, weight: 0.70 }, // small  (base)
      { mass: 5.2, r: 8, weight: 0.25 }, // large  (2x)
      { mass: 10.4, r: 14, weight: 0.05 }, // super (4x, rare)
    ],
  },

  player: {
    startMass: 24,
    spawnProtect: 2.0, // seconds of "can't be eaten" after (re)spawning
  },

  // "Blip" — split each big-enough cell into two equal halves and fling the new
  // halves toward the cursor. BOTH halves stay yours and follow the mouse; they
  // collide (no overlap) for a while, then liquid-merge back together.
  blip: {
    minMass: 44, // a cell must be at least this to split (each half stays >= 22)
    speed: 760, // launch velocity of the freshly split halves
    cooldown: 0.45, // seconds between blips
    maxCells: 8, // most cells one player can have at once
    mergeMin: 15, // seconds after a split before halves may merge
    mergeMax: 25,
  },

  bots: {
    count: 16,
    startMassMin: 16,
    startMassMax: 70,
    respawnDelay: 2.5,
    // roaming brain
    roamRepickMin: 4, // seconds between picking a new far waypoint
    roamRepickMax: 10,
    snackRadius: 460, // how far a roaming bot will divert for a pellet
    snackConeDot: 0.25, // only grab pellets roughly ahead (dot product threshold)
  },

  cell: {
    sizeScale: 6.2, // radius = sqrt(mass / PI) * sizeScale
    minMass: 12,
    maxSpeed: 323, // ~15% slower than the old 380 (start felt too fast)
    speedMassRef: 24,
    speedFalloff: 0.31,
    minSpeed: 72,
    accelTau: 0.12, // velocity-smoothing time constant => the "delay curve"
    eatRatio: 1.18,
    eatOverlap: 0.55,
    decayMass: 240,
    decayRate: 0.007,
    // predator assist: when MUCH bigger than a nearby blob, move a touch faster
    // so a big cell can actually run a small one down.
    catchBoost: 1.12,
    catchRange: 620,
    catchMassRatio: 1.34,
  },

  camera: {
    posSmooth: 7.0,
    zoomBase: 1.06,
    zoomFalloff: 0.42,
    zoomMin: 0.4,
    zoomMax: 1.2,
    zoomSmooth: 3.0,
  },

  colors: {
    outside: '#070a0f',
    inside: '#0d1219',
    grid: 'rgba(150,180,230,0.05)',
    border: 'rgba(120,160,220,0.30)',
    cells: [
      '#ff5c7c', '#ff8f5c', '#ffc75c', '#9be35c', '#5ce0b0', '#5cc8ff',
      '#5c7cff', '#a55cff', '#ff5cd6', '#ff6b6b', '#22d3ee', '#f4a259',
    ],
    food: [
      '#ff6b8a', '#ffd166', '#06d6a0', '#4cc9f0', '#b388ff',
      '#f9844a', '#90f1ef', '#ffadad', '#bdb2ff', '#caffbf',
    ],
  },

  botNames: [
    'Mochi', 'Zephyr', 'Pixel', 'Volt', 'Nova', 'Comet', 'Echo', 'Biscuit',
    'Tofu', 'Gizmo', 'Pluto', 'Mango', 'Ziggy', 'Bubbles', 'Quark', 'Pebble',
    'Sprout', 'Disco', 'Wasabi', 'Noodle', 'Cosmo', 'Pesto', 'Juno', 'Bandit',
    'Cinder', 'Maple', 'Onyx', 'Fizz', 'Tango', 'Yuki',
  ],

  guestNames: ['Blobby', 'Anon', 'Nibbler', 'Squish', 'Gobble', 'Wobble'],
};
