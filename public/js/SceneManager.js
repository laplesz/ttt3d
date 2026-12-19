// 3D-сцена поля на Three.js
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { N, idx, coords } from './board.js';

const GAP = 1.3; // відстань між клітинками
const CELL = 0.46;
const RED = 0xc8323a;
const BLUE = 0x1f4fb8;
const INK = 0x262a31;

// центр куба — у точці (0,0,0)
const pos = (x, y, z) => {
  const c = (N - 1) / 2;
  return new THREE.Vector3((x - c) * GAP, (y - c) * GAP, (z - c) * GAP);
};

export class SceneManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    const d = N * GAP;
    this.camera.position.set(d * 1.25, d * 1.0, d * 1.55);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = d * 1.2;
    this.controls.maxDistance = d * 4;

    this.scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(4, 8, 6);
    this.scene.add(sun);

    this.buildFrame();
    this.cells = [];
    this.marks = []; // X/O або null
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

  // контур куба і тонкі площини між шарами
  buildFrame() {
    const size = N * GAP;
    const outer = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(size, size, size)),
      new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.35 }),
    );
    this.scene.add(outer);
    const layerMat = new THREE.LineBasicMaterial({ color: BLUE, transparent: true, opacity: 0.18 });
    for (let k = 1; k < N; k++) {
      const plane = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(size, size)), layerMat);
      plane.rotation.x = -Math.PI / 2;
      plane.position.y = (k - N / 2) * GAP;
      this.scene.add(plane);
    }
  }

  buildCells() {
    const geo = new THREE.BoxGeometry(CELL, CELL, CELL);
    for (let i = 0; i < N * N * N; i++) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xbfd3ea, transparent: true, opacity: 0.3, roughness: 0.4 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos(...coords(i)));
      mesh.userData.index = i;
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({ color: BLUE, transparent: true, opacity: 0.4 }),
      );
      mesh.add(edges);
      this.scene.add(mesh);
      this.cells.push(mesh);
      this.marks.push(null);
    }
  }

  makeX() {
    const mat = new THREE.MeshStandardMaterial({ color: RED, roughness: 0.5 });
    const g = new THREE.Group();
    const bar = new THREE.BoxGeometry(0.8, 0.13, 0.13);
    const a = new THREE.Mesh(bar, mat);
    a.rotation.z = Math.PI / 4;
    const b = new THREE.Mesh(bar, mat);
    b.rotation.z = -Math.PI / 4;
    g.add(a, b);
    g.userData.symbol = 'X';
    return g;
  }

  makeO() {
    const mat = new THREE.MeshStandardMaterial({ color: BLUE, roughness: 0.5 });
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.07, 16, 40), mat);
    m.userData.symbol = 'O';
    return m;
  }

  // повністю синхронізує сцену зі станом із сервера
  setBoard(board, { lastMove = null, winningLine = null, interactive = false } = {}) {
    for (let i = 0; i < board.length; i++) {
      const value = board[i];
      const cell = this.cells[i];
      cell.visible = value === null;
      if (this.marks[i] && this.marks[i].userData.symbol !== value) {
        this.scene.remove(this.marks[i]);
        this.marks[i] = null;
      }
      if (value && !this.marks[i]) {
        const m = value === 'X' ? this.makeX() : this.makeO();
        m.position.copy(cell.position);
        m.userData.born = this.clock.getElapsedTime();
        this.scene.add(m);
        this.marks[i] = m;
      }
    }
    this.lastIndex = lastMove ? idx(lastMove.x, lastMove.y, lastMove.z) : -1;
    this.setWinningLine(winningLine);
    this.interactive = interactive;
    this.canvas.style.cursor = interactive ? 'pointer' : 'grab';
    this.setHover(-1);
  }

  setWinningLine(line) {
    if (this.winLine) {
      this.scene.remove(this.winLine);
      this.winLine = null;
    }
    for (const m of this.marks) if (m) m.scale.setScalar(1);
    if (!line) return;
    const p1 = pos(...line[0]);
    const p2 = pos(...line[line.length - 1]);
    const dir = p2.clone().sub(p1);
    const cyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, dir.length() + 0.8, 12),
      new THREE.MeshBasicMaterial({ color: 0xe2b400 }),
    );
    cyl.position.copy(p1.clone().add(p2).multiplyScalar(0.5));
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    this.scene.add(cyl);
    this.winLine = cyl;
    for (const cell of line) this.marks[idx(...cell)]?.scale.setScalar(1.25);
  }

  setHover(i) {
    if (this.hovered >= 0) {
      const m = this.cells[this.hovered].material;
      m.opacity = 0.3;
      m.color.set(0xbfd3ea);
    }
    this.hovered = i;
    if (i >= 0) {
      const m = this.cells[i].material;
      m.opacity = 0.85;
      m.color.set(0x8fb0e6);
    }
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // на телефоні ширший кут, щоб куб влазив
    this.camera.fov = w / h < 0.8 ? 62 : 45;
    this.camera.updateProjectionMatrix();
  }

  tick() {
    const t = this.clock.getElapsedTime();
    for (let i = 0; i < this.marks.length; i++) {
      const m = this.marks[i];
      if (!m) continue;
      m.quaternion.copy(this.camera.quaternion); // завжди повернуті до камери
      const age = t - m.userData.born;
      if (age < 0.25) m.scale.setScalar(0.4 + (age / 0.25) * 0.6);
      if (i === this.lastIndex && !this.winLine) m.scale.setScalar(1 + Math.sin(t * 4) * 0.06);
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
