// Визначення клітинки під курсором (raycasting). Клік відрізняємо від обертання камери.
import * as THREE from 'three';

const CLICK_TOLERANCE_PX = 6;

export class RaycasterHelper {
  /**
   * @param {import('./SceneManager.js').SceneManager} sm
   * @param {(index:number)=>void} onPick   клік по вільній клітинці
   * @param {(index:number)=>void} onHover  курсор над клітинкою (-1 — ні над чим)
   */
  constructor(sm, onPick, onHover = () => {}) {
    this.sm = sm;
    this.onPick = onPick;
    this.onHover = onHover;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.down = null;
    const c = sm.canvas;
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointerleave', () => { this.sm.setHover(-1); this.onHover(-1); });
  }

  pick(e) {
    const r = this.sm.canvas.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.sm.camera);
    const free = this.sm.cells.filter((m) => m.visible);
    const hit = this.raycaster.intersectObjects(free, false)[0];
    return hit ? hit.object.userData.index : -1;
  }

  move(e) {
    const i = (!this.sm.interactive || e.buttons) ? -1 : this.pick(e);
    if (i === this.sm.hovered) return;
    this.sm.setHover(i);
    this.onHover(i);
  }

  up(e) {
    const d = this.down;
    this.down = null;
    if (!d || !this.sm.interactive) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_TOLERANCE_PX) return; // це було обертання
    const i = this.pick(e);
    if (i >= 0) this.onPick(i);
  }
}
