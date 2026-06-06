// camera.js — smooth follow camera with size-based zoom.
import { CONFIG } from '../shared/config.js';
import { Utils } from '../shared/utils.js';

export class Camera {
  constructor() {
    this.x = CONFIG.world.width / 2;
    this.y = CONFIG.world.height / 2;
    this.zoom = CONFIG.camera.zoomBase;
    this.targetZoom = this.zoom;
  }

  // target = { x, y, mass }
  follow(target, dt) {
    if (!target) return;
    const cam = CONFIG.camera;

    const pk = Utils.smooth(1 / cam.posSmooth, dt);
    this.x = Utils.lerp(this.x, target.x, pk);
    this.y = Utils.lerp(this.y, target.y, pk);

    const refR = Utils.massToRadius(CONFIG.player.startMass);
    const z = cam.zoomBase * Math.pow(refR / Utils.massToRadius(target.mass), cam.zoomFalloff);
    this.targetZoom = Utils.clamp(z, cam.zoomMin, cam.zoomMax);
    this.zoom = Utils.lerp(this.zoom, this.targetZoom, Utils.smooth(1 / cam.zoomSmooth, dt));
  }

  snapTo(x, y) { this.x = x; this.y = y; }

  apply(ctx, viewW, viewH) {
    ctx.translate(viewW / 2, viewH / 2);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.x, -this.y);
  }

  viewBounds(viewW, viewH) {
    const hw = viewW / 2 / this.zoom;
    const hh = viewH / 2 / this.zoom;
    return { left: this.x - hw, right: this.x + hw, top: this.y - hh, bottom: this.y + hh };
  }
}
