// Графічний рушій: 3D-сцена поля 3x3x3 на Three.js (пакет «Графічний рушій», ЛР №3).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const GAP = 1.5;          // відстань між центрами клітинок
const CELL = 0.62;        // розмір «скляного» кубика вільної клітинки
const RED = 0xc8323a;
const BLUE = 0x1f4fb8;
const INK = 0x262a31;

export const index = (x, y, z) => x + y * 3 + z * 9;
export const coordsOf = (i) => [i % 3, Math.floor(i / 3) % 3, Math.floor(i / 9)];
const pos = (x, y, z) => new THREE.Vector3((x - 1) * GAP, (y - 1) * GAP, (z - 1) * GAP);

export class SceneManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    this.camera.position.set(5.2, 4.2, 6.4);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 16;

    this.scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(4, 8, 6);
    this.scene.add(sun);

    this.buildFrame();
    this.cells = [];   // меш вільної клітинки для кожного з 27 індексів
    this.marks = [];   // меш символу (X/O) або null
    this.dying = [];   // фігури, що зараз зникають (анімація)
    this.buildCells();
    this.winLine = null;
    this.hovered = -1;
    this.lastIndex = -1;

    this.resize = this.resize.bind(this);
    window.addEventListener('resize', this.resize);
    this.resize();
    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  /** Тонкі «олівцеві» лінії, що окреслюють куб і три шари. */
  buildFrame() {
    const half = GAP * 1.5;
    const mat = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.35 });
    const outer = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(half * 2, half * 2, half * 2)), mat);
    this.scene.add(outer);
    const layerMat = new THREE.LineBasicMaterial({ color: BLUE, transparent: true, opacity: 0.18 });
    for (const y of [-GAP / 2, GAP / 2]) {
      const plane = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(half * 2, half * 2)), layerMat);
      plane.rotation.x = -Math.PI / 2;
      plane.position.y = y;
      this.scene.add(plane);
    }
  }

  buildCells() {
    const geo = new THREE.BoxGeometry(CELL, CELL, CELL);
    for (let i = 0; i < 27; i++) {
      const [x, y, z] = coordsOf(i);
      const mat = new THREE.MeshStandardMaterial({ color: 0xbfd3ea, transparent: true, opacity: 0.35, roughness: 0.4 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos(x, y, z));
      mesh.userData.index = i;
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: BLUE, transparent: true, opacity: 0.45 }));
      mesh.add(edges);
      this.scene.add(mesh);
      this.cells.push(mesh);
      this.marks.push(null);
    }
  }

  makeX() {
    const mat = new THREE.MeshStandardMaterial({ color: RED, roughness: 0.5, transparent: true });
    const g = new THREE.Group();
    const bar = new THREE.BoxGeometry(0.95, 0.16, 0.16);
    const a = new THREE.Mesh(bar, mat); a.rotation.z = Math.PI / 4;
    const b = new THREE.Mesh(bar, mat); b.rotation.z = -Math.PI / 4;
    g.add(a, b);
    g.userData = { symbol: 'X', mat };
    return g;
  }

  makeO() {
    const mat = new THREE.MeshStandardMaterial({ color: BLUE, roughness: 0.5, transparent: true });
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.08, 16, 40), mat);
    m.userData = { symbol: 'O', mat };
    return m;
  }

  /** Фігура зникає не миттєво, а стискається за 0,3 с — так видно, яка саме зникла. */
  vanish(i) {
    const m = this.marks[i];
    this.marks[i] = null;
    m.userData.dyingSince = this.clock.getElapsedTime();
    this.dying.push(m);
  }

  /**
   * Повністю синхронізує сцену зі станом сервера (масив із 27 значень).
   * fading — індекси фігур, які зникнуть наступним ходом власника (показуємо напівпрозорими).
   */
  setBoard(board, { lastMove = null, winningLine = null, interactive = false, fading = [] } = {}) {
    const fade = new Set(fading);
    for (let i = 0; i < 27; i++) {
      const value = board[i];
      const cell = this.cells[i];
      cell.visible = value === null;
      if (this.marks[i] && this.marks[i].userData.symbol !== value) this.vanish(i);
      if (value && !this.marks[i]) {
        const m = value === 'X' ? this.makeX() : this.makeO();
        m.position.copy(cell.position);
        m.userData.born = this.clock.getElapsedTime();
        this.scene.add(m);
        this.marks[i] = m;
      }
      if (this.marks[i]) this.marks[i].userData.mat.opacity = fade.has(i) ? 0.3 : 1;
    }
    this.lastIndex = lastMove ? index(lastMove.x, lastMove.y, lastMove.z) : -1;
    this.setWinningLine(winningLine);
    this.interactive = interactive;
    this.canvas.style.cursor = interactive ? 'pointer' : 'grab';
    this.setHover(-1);
  }

  setWinningLine(line) {
    if (this.winLine) { this.scene.remove(this.winLine); this.winLine = null; }
    for (const m of this.marks) if (m) m.scale.setScalar(1);
    if (!line) return;
    const [a, , c] = line;
    const p1 = pos(...a); const p2 = pos(...c);
    const dir = p2.clone().sub(p1);
    const len = dir.length() + 0.9;
    const cyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, len, 12),
      new THREE.MeshBasicMaterial({ color: 0xe2b400 }),
    );
    cyl.position.copy(p1.clone().add(p2).multiplyScalar(0.5));
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    this.scene.add(cyl);
    this.winLine = cyl;
    for (const cell of line) this.marks[index(...cell)]?.scale.setScalar(1.25);
  }

  setHover(i) {
    if (this.hovered >= 0) {
      const m = this.cells[this.hovered].material;
      m.opacity = 0.35; m.color.set(0xbfd3ea);
    }
    this.hovered = i;
    if (i >= 0) {
      const m = this.cells[i].material;
      m.opacity = 0.8; m.color.set(0x8fb0e6);
    }
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // На вузьких екранах відсуваємо камеру, щоб куб вміщався.
    this.camera.fov = w / h < 0.8 ? 62 : 45;
    this.camera.updateProjectionMatrix();
  }

  tick() {
    const t = this.clock.getElapsedTime();
    for (let i = 0; i < 27; i++) {
      const m = this.marks[i];
      if (!m) continue;
      m.quaternion.copy(this.camera.quaternion); // символи завжди «дивляться» на гравця
      const age = t - m.userData.born;
      if (age < 0.25) m.scale.setScalar(0.4 + (age / 0.25) * 0.6);
      if (i === this.lastIndex && !this.winLine) {
        m.scale.setScalar(1 + Math.sin(t * 4) * 0.06);
      }
    }
    this.dying = this.dying.filter((m) => {
      const k = (t - m.userData.dyingSince) / 0.3;
      if (k >= 1) { this.scene.remove(m); return false; }
      m.quaternion.copy(this.camera.quaternion);
      m.scale.setScalar(1 - k);
      return true;
    });
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
