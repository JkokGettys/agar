# Nucleus

A clean, modern, **multiplayer** take on the classic **agar.io**-style arena. One
authoritative Node server runs the whole world (players, AI bots, food); browser
clients connect over WebSocket, predict their own movement for snappy control, and
interpolate everyone else for smooth motion. No build step, two dependencies.

**Live:** https://agar-production-23a5.up.railway.app

## Run it locally

```bash
npm install
npm start          # serves the client + game on http://localhost:3000
```

Open the URL in a couple of tabs (or share your machine's IP) to play together.

## Controls

- **Mouse** — all of your cells follow the cursor (with a smooth delay curve).
- **Space — Blip** — split each big-enough cell in two and fling the new halves
  toward the cursor. Both halves stay yours and follow the mouse; they collide
  (no overlap) for 15–25s, then **liquid-merge** back together. Use it to juke a
  bigger blob or to lunge at prey.
- **R** — respawn / reset.

Eat food and any cell clearly smaller than you; avoid anything bigger. Larger
cells move slower — but when you're *much* bigger than nearby prey you get a small
speed boost so you can actually run it down.

### Food

Three tiers spawn across the map: small, large, and a rare **super** pellet
(glowing halo) worth 4× the smallest. Watch the minimap (bottom-right) for the
whole arena and the leaderboard (top-right) for the standings.

## Project layout

```
shared/            code shared verbatim by server AND browser (ES modules)
  config.js        all tuning lives here — speeds, food tiers, blip, AOI, colors
  utils.js         math helpers
  physics.js       the one movement integrator (server + client prediction use it)
server/
  sim.js           authoritative simulation: players (multi-cell), bots, food,
                   eating, same-owner collision + merge, area-of-interest snapshots
  server.js        HTTP static server + WebSocket game loop (listens on $PORT)
public/            the client, served over HTTP
  index.html, css/style.css
  js/net.js        WebSocket client, snapshot buffer, entity interpolation
  js/main.js       prediction (per cell), input, render loop, HUD wiring
  js/renderer.js   canvas drawing incl. the metaball "liquid" merge rendering
  js/camera.js, particles.js, hud.js
scripts/
  simtest.mjs      deterministic unit checks (npm run simtest)
  smoketest.mjs    headless 2-client multiplayer test (npm run smoketest [wsUrl])
```

## How the netcode works

- Server simulates at 30 Hz and sends each client an **area-of-interest** snapshot
  (only entities near their view) plus whole-map "blips" for the minimap.
- The client **predicts** its own cells locally (same `shared/physics.js` the
  server runs) for zero-lag control, then gently reconciles to the server.
- Everyone else is rendered ~100 ms in the past and **interpolated** between
  snapshots, so motion stays smooth regardless of packet timing.

## Tests

```bash
npm run simtest        # mechanics: speed, food tiers, blip split/merge, catch assist
npm run smoketest      # spins up a server, connects 2 clients, checks they see
                       # each other + bots roam. Pass a wss:// URL to test a deploy.
```

## Deploy (Railway)

The repo deploys as-is on [Railway](https://railway.app) (Nixpacks detects Node and
runs `npm start`; the server binds `$PORT`). To redeploy from the CLI:

```bash
railway up
```
