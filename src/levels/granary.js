import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, owlPose, quadRig, quadPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, shared, glowTexture, ease } from '../core/util.js';
import { Motes, Bursts } from '../world/underwater.js';
import { Spark } from '../world/spark.js';
import { owlActor, wingPose } from './wood.js';

export const meta = {
  id: 'rat', num: 8, name: 'Rat', place: 'The Granary', move: 'Memory', gift: 'Memory',
  text: 'Learn the maze of the old granary, remember where the traps are, and outthink the farmer who keeps moving them.',
  blurb: 'Everything in here wants you dead. Remember all of it.',
  par: 300, scoreFor3: 26000,
  controls: [['W / S', 'Run, back off'], ['Mouse', 'Steer (click to lock)'], ['A+D', 'Turn without the mouse'], ['Shift', 'Sprint (loud)'], ['Space', 'Hop'], ['Q (hold)', 'Remember'], ['F', 'Pick up, taste, put down']],
  grade: { lift: [0.02, 0.012, 0.0], gain: [1.05, 1.0, 0.92], sat: 1.0, contrast: 1.12, vignette: 0.48, warp: 0, bloom: [0.55, 0.6, 0.8], exposure: 1.0, tilt: 0.7 },
};

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const nz = makeNoise(88);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// the barn, in rat lengths: about thirty long, twenty deep, the loft three up
const HX = 15, HZ = 10, ROOF = 7.6, LOFT = 3.0, LOFT_Z = -6.4;
const STEP = 0.24, BODY = 0.3, RAD = 0.17;
const NEST = V(13.2, 0, 8.2), LOFT_NEST = V(-12.4, LOFT, -8.4);
const DOOR_GAP = V(-HX + 0.4, 0, 5.2);

// every solid thing: [x, z, width, depth, bottom, top, kind]
const SOLIDS = [
  // the loft floor and its posts
  [0, (LOFT_Z - HZ) / 2, HX * 2, HZ + LOFT_Z, LOFT - 0.16, LOFT, 'loft'],
  [-10, LOFT_Z + 0.2, 0.36, 0.36, 0, LOFT - 0.16, 'post'], [0, LOFT_Z + 0.2, 0.36, 0.36, 0, LOFT - 0.16, 'post'], [10, LOFT_Z + 0.2, 0.36, 0.36, 0, LOFT - 0.16, 'post'],
  // the way up: sacks, two crates, a barrel
  [7.6, -1.6, 1.7, 1.2, 0, 0.62, 'sackpile'],
  [6.6, -2.9, 1.2, 1.15, 0, 1.22, 'crate'],
  [6.3, -4.1, 1.2, 1.15, 0, 1.82, 'crate'],
  [5.3, -5.45, 1.05, 1.05, 0, 2.42, 'barrel'],
  // grain bins along the east wall
  [13.6, -3.0, 2.6, 2.6, 0, 2.1, 'bin'], [13.6, 0.6, 2.6, 2.6, 0, 2.1, 'bin'],
  // workbench: a top on four legs, room to run underneath
  [-7, 1.8, 4.2, 1.7, 1.24, 1.4, 'bench'],
  [-8.95, 1.1, 0.16, 0.16, 0, 1.24, 'leg'], [-5.05, 1.1, 0.16, 0.16, 0, 1.24, 'leg'], [-8.95, 2.5, 0.16, 0.16, 0, 1.24, 'leg'], [-5.05, 2.5, 0.16, 0.16, 0, 1.24, 'leg'],
  // sack piles
  [-12.4, 6.6, 2.2, 1.6, 0, 0.62, 'sackpile'], [-12.6, 6.4, 1.1, 0.9, 0.62, 1.22, 'sack'],
  [2.6, 3.6, 1.9, 1.3, 0, 0.62, 'sackpile'],
  [-3.2, -1.6, 1.6, 1.2, 0, 0.62, 'sackpile'],
  // barrels and crates in the corners
  [-13.3, -3.2, 1.0, 1.0, 0, 1.3, 'barrel'], [-12.1, -4.4, 1.0, 1.0, 0, 1.3, 'barrel'],
  [9.2, 6.1, 1.1, 1.1, 0, 1.0, 'crate'], [10.5, 6.6, 1.0, 0.9, 0, 0.6, 'crate'],
  [-6.2, -4.0, 1.2, 1.2, 0, 1.2, 'crate'],
  // on the loft: hay bales
  [8, -8.5, 2.2, 1.6, LOFT, LOFT + 0.9, 'bale'], [-4, -8.6, 2.2, 1.6, LOFT, LOFT + 0.9, 'bale'], [-6.4, -8.6, 2.2, 1.6, LOFT, LOFT + 0.9, 'bale'],
].map(([x, z, w, d, y0, y1, kind]) => ({ x, z, w, d, y0, y1, kind, minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 }));

// places you are hidden from above
const COVER = [
  { minX: -9.1, maxX: -4.9, minZ: 0.9, maxZ: 2.7, maxY: 1.0 },  // under the bench
  { minX: -2.2, maxX: 3.2, minZ: 7.1, maxZ: 7.9, maxY: 0.6 },   // the drain pipe
  { minX: -HX, maxX: HX, minZ: -HZ, maxZ: LOFT_Z, maxY: 2.4 },   // under the loft
];
const PIPE = { x0: -2.2, x1: 3.2, z: 7.5, r: 0.42 };
// where loose grain lies and every step rattles
const LOOSE = [[12, -1.2, 2.2], [-1, -8.2, 2.4]];

const GRAIN = [[11.3, -5.4, 0], [11.0, 2.6, 0], [-7.6, 1.9, 0], [-13.6, 8.6, 0], [0.4, 7.5, 0], [6.6, -2.9, 1.22], [-1.6, -8.4, LOFT]];
const TRAPS1 = [[11.2, -4.3, 0.6], [11.1, 3.7, 0], [-6.4, 2.3, 1.57], [-13.6, 7.6, 0], [3.6, 7.5, 1.57], [-2.6, -8.3, 0], [4.8, 1.2, 0.3]];
const TRAPS2 = [[8.4, 3.8, 0.2], [5.2, -1.2, 1.4], [-0.6, 3.2, 0], [-7.6, -1.0, 0.9], [-10.8, 0.2, 0], [12.2, 4.8, 1.57], [-4.4, 8.6, 0.4], [7.4, -6.2, 0]];
const BOWLS = [V(-8.2, 0, 7.6), V(9.6, 0, -0.4), V(-1.6, 0, -4.6)];
const FOOD = [{ name: 'pink', col: '#e58aa0' }, { name: 'blue', col: '#7fa6d8' }, { name: 'green', col: '#9cc46a' }];
const FOX_PATH = [V(-12, 0, 3), V(-6, 0, 5.5), V(0, 0, 5), V(6, 0, 3), V(10.5, 0, 3.4), V(8, 0, -2.4), V(1, 0, -3.4), V(-6, 0, -2.2), V(-11, 0, -1)];

const ratRig = quadRig({
  hips: [0.1, 0.02], chest: [0.1, -0.2], neck: [0.11, -0.3], head: [0.12, -0.36],
  tail: [0.08, 0.1], tail2: [0.08, 0.3],
  legX: 0.035, belly: 0.06, knee: 0.025, front: -0.2, back: -0.02,
  headCut: -0.33, neckCut: -0.27, tailCut: 0.1,
  pick: (p, mat) => mat === 'marrom_medio' ? (p.z > 0.3 ? [['tail2', 1]] : [['tail', 1 - (p.z - 0.1) / 0.4], ['tail2', (p.z - 0.1) / 0.4]]) : null,
});
const foxRig = quadRig({
  hips: [0.33, 0.18], chest: [0.35, -0.18], neck: [0.4, -0.3], head: [0.44, -0.38],
  tail: [0.3, 0.26], tail2: [0.24, 0.38],
  legX: 0.04, belly: 0.25, knee: 0.12, front: -0.2, back: 0.18,
  headCut: -0.33, neckCut: -0.26, tailCut: 0.26,
});

export class Granary extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'barn'; this.musicRoot = 98; this.timers = []; }

  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    this.hi = hi;
    const S = this.scene;
    S.background = new THREE.Color('#0b0d12');
    S.fog = new THREE.Fog('#0b0d12', 14, 46);
    this.hemi = new THREE.HemisphereLight('#9fb4e0', '#3a2a1e', 0.5); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#bcd0ff', 1.4); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -20; c.right = 20; c.top = 16; c.bottom = -16; c.near = 1; c.far = 80;
      this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.03;
    }
    this.lamp = new THREE.PointLight('#ffb35c', 26, 16, 1.5); this.lamp.position.set(1.6, 4.9, 2.2); S.add(this.lamp);
    this.fill = new THREE.PointLight('#ff9a4a', 0, 10, 1.8); S.add(this.fill);
    this.bolt = new THREE.AmbientLight('#c8d8ff', 0); S.add(this.bolt);

    // ---------- the building ----------
    const plank = plankTexture('#6b4a33', 512, 512, 7, 3), plankDark = plankTexture('#3f2c20', 512, 512, 9, 5), floorTex = plankTexture('#5e4330', 512, 512, 8, 9);
    floorTex.repeat.set(5, 3.4); plank.repeat.set(5, 1.5); plankDark.repeat.set(4, 1);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(HX * 2, HZ * 2), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.92 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; S.add(floor);
    const wallMat = new THREE.MeshStandardMaterial({ map: plank, roughness: 0.95, side: THREE.BackSide });
    const walls = new THREE.Mesh(new THREE.BoxGeometry(HX * 2, ROOF, HZ * 2), wallMat); walls.position.y = ROOF / 2; walls.receiveShadow = true; S.add(walls);
    // light through the gaps between boards and the high window; it moves with the mood
    this.gaps = new THREE.Group(); S.add(this.gaps);
    const gapMat = new THREE.MeshBasicMaterial({ color: '#cfe0ff', fog: false });
    this.gapMat = gapMat;
    const addGap = (x, y, z, w, h, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), gapMat); m.position.set(x, y, z); m.rotation.y = ry; this.gaps.add(m); };
    for (let i = 0; i < 9; i++) addGap(-4 + i * 1.02, 2.6 + (i % 3) * 0.3, HZ - 0.02, 0.04, 4.2 + (i % 2), Math.PI); // the big door
    addGap(-HX + 0.02, 4.6, 0, 2.2, 1.5, Math.PI / 2); // window
    for (let i = 0; i < 6; i++) addGap(HX - 0.02, 1.6 + i * 0.9, -7 + i * 2.6, 0.04, 1.1, -Math.PI / 2);
    // the door frame and its cross brace
    const trim = new THREE.MeshStandardMaterial({ map: plankDark, roughness: 0.9 });
    const brace = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.3, 0.16), trim); brace.position.set(0.5, 3.4, HZ - 0.1); brace.rotation.z = 0.48; S.add(brace);
    const doorTop = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.4, 0.2), trim); doorTop.position.set(0.5, 5.6, HZ - 0.1); S.add(doorTop);
    const winBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.12), trim); winBar.position.set(-HX + 0.06, 4.6, 0); S.add(winBar);
    // the broken board the fox gets in by
    const hole = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.9), new THREE.MeshBasicMaterial({ color: '#05070b' })); hole.position.set(-HX + 0.03, 0.45, DOOR_GAP.z); hole.rotation.y = Math.PI / 2; S.add(hole);
    // rafters and the roof beams
    const beamMat = new THREE.MeshStandardMaterial({ map: plankDark, roughness: 0.85 });
    const beams = [];
    for (const z of [-6, -2, 2, 6]) { const b = new THREE.Mesh(new THREE.BoxGeometry(HX * 2, 0.36, 0.36), beamMat); b.position.set(0, 6.4, z); b.castShadow = hi; S.add(b); beams.push(b); }
    for (const x of [-10, 0, 10]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, HZ * 2), beamMat); b.position.set(x, 7.1, 0); S.add(b); }
    progress(0.15);

    // ---------- things in it ----------
    const crateTex = plankTexture('#8a6440', 256, 256, 4, 21);
    const crateMat = new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.85 });
    const burlap = burlapTexture();
    const sackMat = new THREE.MeshStandardMaterial({ map: burlap, bumpMap: burlap, bumpScale: 2, roughness: 1, color: '#c9b08a' });
    const binMat = new THREE.MeshStandardMaterial({ map: plankDark, roughness: 0.9, color: '#a08068' });
    const barrelMat = new THREE.MeshStandardMaterial({ map: plank, roughness: 0.8, color: '#9a7a5a' });
    const hoopMat = new THREE.MeshStandardMaterial({ color: '#2e2c2a', roughness: 0.5, metalness: 0.7 });
    const baleMat = new THREE.MeshStandardMaterial({ map: hayTexture(), roughness: 1 });
    const R = rng(8);
    for (const b of SOLIDS) {
      let m = null;
      const h = b.y1 - b.y0;
      if (b.kind === 'loft') {
        const g = new THREE.Group();
        const top = new THREE.Mesh(new THREE.BoxGeometry(b.w, h, b.d), new THREE.MeshStandardMaterial({ map: floorTex.clone(), roughness: 0.9 }));
        top.material.map.repeat.set(5, 0.8); top.material.map.needsUpdate = true;
        top.position.y = h / 2; top.castShadow = top.receiveShadow = true; g.add(top);
        const edge = new THREE.Mesh(new THREE.BoxGeometry(b.w, 0.34, 0.26), beamMat); edge.position.set(0, -0.1, b.d / 2 - 0.1); edge.castShadow = hi; g.add(edge);
        m = g;
      } else if (b.kind === 'crate') {
        const g = new THREE.Group();
        const box = new THREE.Mesh(new THREE.BoxGeometry(b.w, h, b.d), crateMat); box.position.y = h / 2; g.add(box);
        const edgeG = new THREE.BoxGeometry(b.w + 0.04, 0.1, 0.1);
        for (const [y, z] of [[0.05, b.d / 2], [h - 0.05, b.d / 2], [0.05, -b.d / 2], [h - 0.05, -b.d / 2]]) { const e = new THREE.Mesh(edgeG, binMat); e.position.set(0, y, z); g.add(e); }
        const diag = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(b.w, h) - 0.1, 0.1, 0.06), binMat); diag.position.set(0, h / 2, b.d / 2 + 0.02); diag.rotation.z = Math.atan2(h, b.w); g.add(diag);
        const diag2 = diag.clone(); diag2.position.z = -b.d / 2 - 0.02; g.add(diag2);
        g.rotation.y = (R() - 0.5) * 0.06;
        m = g;
      } else if (b.kind === 'barrel') {
        const g = new THREE.Group();
        const bg = new THREE.CylinderGeometry(b.w * 0.47, b.w * 0.47, h, 20, 6);
        const p = bg.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i) / h; const k = 1 + (0.25 - y * y) * 0.32; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
        bg.computeVertexNormals();
        const body = new THREE.Mesh(bg, barrelMat); body.position.y = h / 2; g.add(body);
        for (const y of [0.15, 0.5, 0.85]) { const hoop = new THREE.Mesh(new THREE.TorusGeometry(b.w * 0.47 * (1 + (0.25 - (y - 0.5) ** 2) * 0.32) + 0.01, 0.025, 6, 28), hoopMat); hoop.rotation.x = Math.PI / 2; hoop.position.y = y * h; g.add(hoop); }
        const lid = new THREE.Mesh(new THREE.CircleGeometry(b.w * 0.47, 20), binMat); lid.rotation.x = -Math.PI / 2; lid.position.y = h - 0.005; g.add(lid);
        m = g;
      } else if (b.kind === 'bin') {
        const g = new THREE.Group();
        const box = new THREE.Mesh(new THREE.BoxGeometry(b.w, h, b.d), binMat); box.position.y = h / 2; g.add(box);
        const grain = new THREE.Mesh(new THREE.BoxGeometry(b.w - 0.2, 0.05, b.d - 0.2), new THREE.MeshStandardMaterial({ color: '#d8b45c', roughness: 0.9 })); grain.position.y = h - 0.08; g.add(grain);
        m = g;
      } else if (b.kind === 'sackpile' || b.kind === 'sack') {
        const g = new THREE.Group();
        const n = b.kind === 'sack' ? 1 : Math.max(2, Math.round(b.w / 0.9));
        for (let i = 0; i < n; i++) {
          const s = new THREE.Mesh(sackGeometry(i * 7 + b.x), sackMat);
          s.add(sackTie(sackMat));
          const w = b.w / n;
          s.scale.set(w * 0.5, h * 0.7, b.d * 0.5);
          s.castShadow = hi; s.receiveShadow = true;
          s.position.set(-b.w / 2 + w * (i + 0.5), h * 0.48, (R() - 0.5) * 0.1); s.rotation.y = (i % 2 ? Math.PI : 0) + (R() - 0.5) * 0.3; // ties alternate ends
          g.add(s);
        }
        m = g;
      } else if (b.kind === 'bale') {
        const g = new THREE.Group();
        const box = new THREE.Mesh(new RoundBox(b.w, h, b.d, 0.08), baleMat); box.position.y = h / 2; g.add(box);
        for (const x of [-0.45, 0.45]) { const tw = new THREE.Mesh(new THREE.BoxGeometry(0.04, h + 0.02, b.d + 0.02), new THREE.MeshStandardMaterial({ color: '#7a5a2a', roughness: 0.8 })); tw.position.set(x * b.w * 0.6, h / 2, 0); g.add(tw); }
        m = g;
      } else if (b.kind === 'bench') {
        const top = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.2, h, b.d + 0.2), new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.75, color: '#b89a7a' }));
        top.position.y = h / 2; m = top;
      } else if (b.kind === 'leg' || b.kind === 'post') {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(b.w, h, b.d), beamMat); leg.position.y = h / 2; m = leg;
      }
      if (m) {
        m.position.x += b.x; m.position.z += b.z; m.position.y += b.y0;
        m.traverse(o => { if (o.isMesh) { o.castShadow = hi || b.kind === 'loft'; o.receiveShadow = true; } });
        S.add(m);
      }
    }
    // things on the bench: a lantern-less clutter of jars and a coil of rope
    {
      const jarMat = new THREE.MeshPhysicalMaterial({ color: '#c8d8c8', roughness: 0.08, transmission: hi ? 0.6 : 0, transparent: true, opacity: 0.6, thickness: 0.3 });
      for (let i = 0; i < 4; i++) { const j = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.42 + i * 0.05, 14), jarMat); j.position.set(-8.4 + i * 0.42, 1.4 + 0.22, 1.5 + (i % 2) * 0.25); S.add(j); }
      const rope = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.07, 8, 28), new THREE.MeshStandardMaterial({ color: '#b39468', roughness: 1 })); rope.rotation.x = Math.PI / 2; rope.position.set(-5.8, 1.48, 2.0); S.add(rope);
    }
    // the drain pipe lying across the floor
    {
      const g = new THREE.CylinderGeometry(PIPE.r, PIPE.r, PIPE.x1 - PIPE.x0, 24, 1, true); g.rotateZ(Math.PI / 2);
      const pipe = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#7d8a8c', roughness: 0.45, metalness: 0.75, side: THREE.DoubleSide }));
      pipe.position.set((PIPE.x0 + PIPE.x1) / 2, PIPE.r, PIPE.z); pipe.castShadow = hi; S.add(pipe);
      for (const x of [PIPE.x0, PIPE.x1]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(PIPE.r, 0.04, 8, 28), hoopMat); ring.rotation.y = Math.PI / 2; ring.position.set(x, PIPE.r, PIPE.z); S.add(ring); }
    }
    // the old nest under the loose board, and the new one up in the loft
    {
      const holeM = new THREE.Mesh(new THREE.CircleGeometry(0.55, 20), new THREE.MeshBasicMaterial({ color: '#0a0705' })); holeM.rotation.x = -Math.PI / 2; holeM.position.set(NEST.x, 0.012, NEST.z); holeM.scale.set(1.3, 0.8, 1); S.add(holeM);
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.06, 0.34), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.9 })); board.position.set(NEST.x - 0.4, 0.1, NEST.z - 0.7); board.rotation.set(0.0, 0.2, 0.16); S.add(board);
      this.loftNest = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.22, 8, 22), new THREE.MeshStandardMaterial({ map: hayTexture(), roughness: 1, color: '#d9c48c' }));
      this.loftNest.rotation.x = Math.PI / 2; this.loftNest.position.copy(LOFT_NEST).add(V(0, 0.12, 0)); this.loftNest.scale.z = 0.6; S.add(this.loftNest);
    }
    // straw everywhere
    {
      const blade = new THREE.PlaneGeometry(0.03, 0.5); blade.rotateX(-Math.PI / 2);
      const n = hi ? 2600 : 1300;
      const im = new THREE.InstancedMesh(blade, new THREE.MeshStandardMaterial({ color: '#c9a960', roughness: 1, side: THREE.DoubleSide }), n);
      const D = new THREE.Object3D(), c = new THREE.Color();
      let k = 0;
      for (let g = 0; k < n && g < n * 4; g++) {
        let x = (R() - 0.5) * HX * 2 * 0.97, z = (R() - 0.5) * HZ * 2 * 0.97;
        let y = 0.006;
        if (R() < 0.35) { x = (R() - 0.5) * HX * 1.9; z = -HZ + 0.3 + R() * (HZ + LOFT_Z - 0.4); y = LOFT + 0.006; }
        if (y < 1 && SOLIDS.some(b => b.y0 < 0.1 && b.kind !== 'leg' && b.kind !== 'post' && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ && b.kind !== 'bench')) continue;
        if (nz.n2(x * 0.15, z * 0.15) < -0.25 && y < 1) continue;
        D.position.set(x, y, z); D.rotation.set(0, R() * 6.28, (R() - 0.5) * 0.2); D.scale.setScalar(0.6 + R() * 0.9); D.updateMatrix();
        im.setMatrixAt(k, D.matrix); im.setColorAt(k, c.setHSL(0.1 + R() * 0.03, 0.38, 0.3 + R() * 0.16)); k++;
      }
      im.count = k; im.receiveShadow = true; S.add(im);
      // loose grain heaps that rattle when you cross them
      const kern = new THREE.SphereGeometry(0.035, 5, 4); kern.scale(1, 0.6, 1.5);
      const kn = hi ? 900 : 500;
      const km = new THREE.InstancedMesh(kern, new THREE.MeshStandardMaterial({ color: '#d9b25a', roughness: 0.6 }), kn);
      for (let i = 0; i < kn; i++) {
        const [cx, cz, r] = LOOSE[i % LOOSE.length];
        const a = R() * 6.28, d = Math.sqrt(R()) * r;
        const y = cz < LOFT_Z ? LOFT : 0;
        D.position.set(cx + Math.cos(a) * d, y + 0.02 + (1 - d / r) * 0.08 * R(), cz + Math.sin(a) * d * 0.7); D.rotation.set(R() * 3, R() * 3, R() * 3); D.scale.setScalar(1); D.updateMatrix(); km.setMatrixAt(i, D.matrix);
      }
      S.add(km);
    }
    // the lantern on its chain
    {
      const g = new THREE.Group();
      const frame = new THREE.MeshStandardMaterial({ color: '#2a2622', roughness: 0.4, metalness: 0.8 });
      const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.5, 12), new THREE.MeshBasicMaterial({ color: '#ffcf8a', transparent: true, opacity: 0.85 }));
      g.add(glass);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.22, 12), frame); cap.position.y = 0.36; g.add(cap);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.08, 12), frame); base.position.y = -0.28; g.add(base);
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.3, 4), frame); chain.position.y = 1.1; g.add(chain);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffb35c', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.5, fog: false }));
      halo.scale.setScalar(3); g.add(halo);
      g.position.copy(this.lamp.position);
      S.add(g); this.lantern = { g, glass, halo };
    }
    // god rays from the window and the door
    this.rays = new THREE.Group(); S.add(this.rays);
    this.rayMat = rayMaterial();
    const addRay = (from, dir, w, len) => {
      const geo = new THREE.PlaneGeometry(w, len, 1, 1); geo.translate(0, -len / 2, 0);
      for (const r of [0, Math.PI / 2]) {
        const m = new THREE.Mesh(geo, this.rayMat);
        m.position.copy(from);
        m.quaternion.setFromUnitVectors(V(0, -1, 0), dir.clone().normalize());
        m.rotateY(r);
        this.rays.add(m);
      }
    };
    addRay(V(-HX + 0.2, 4.6, 0), V(1, -0.55, 0.15), 1.9, 11);
    addRay(V(-2.5, 4.4, HZ - 0.2), V(0.1, -0.7, -1), 0.5, 8); addRay(V(1.6, 4.4, HZ - 0.2), V(0.1, -0.7, -1), 0.4, 8);
    progress(0.35);

    // ---------- you ----------
    const A = await instance('rato_do_mato_lamia', { length: 0.74, groundY: 0, roughness: 0.7, clearcoat: 0.05, sheen: 0.25, material: m => {
      if (m.name === 'ruivo') m.color.lerp(new THREE.Color('#5a4232'), 0.6);
      if (m.name === 'bege' || m.name === 'cinza_claro') m.color.lerp(new THREE.Color('#8a7262'), 0.55);
      if (m.name === 'olho') { m.emissive = new THREE.Color('#2a1a10'); m.roughness = 0.05; m.clearcoat = 1; }
      addRim(m, '#ffe2c2', 0.16);
    } });
    const rig = autoRig(A.root, ratRig);
    A.root.traverse(o => { if (o.isMesh) o.castShadow = true; });
    const pobj = new THREE.Group(); pobj.add(A.obj); S.add(pobj);
    this.player = { obj: pobj, bones: rig.bones, pos: V(), vel: V(), yaw: 0, ph: 0, hp: 1, stam: 1, ground: true, up: V(0, 1, 0), carry: null, recall: 0, sniff: 0, sick: 0, nibble: 0, hurtT: 0, coyote: 0, landK: 0 };
    // what it carries
    this.carryObj = new THREE.Group(); pobj.add(this.carryObj);
    progress(0.5);

    // ---------- the grain heads ----------
    const headGeo = grainHeadGeometry();
    const headMat = new THREE.MeshStandardMaterial({ color: '#e3c06a', roughness: 0.55, emissive: '#3a2a00', emissiveIntensity: 0.3 });
    this.heads = GRAIN.map(([x, z, y]) => {
      const m = new THREE.Mesh(headGeo, headMat); m.scale.setScalar(1.5); m.position.set(x, y + 0.08, z); m.rotation.set(0, R() * 6, Math.PI / 2 - 0.2); m.castShadow = true; S.add(m);
      const heap = new THREE.Mesh(new THREE.CircleGeometry(0.3, 16), new THREE.MeshStandardMaterial({ color: '#9a7a3e', roughness: 1, transparent: true, opacity: 0.55, depthWrite: false })); heap.rotation.x = -Math.PI / 2; heap.position.set(x, y + 0.008, z); S.add(heap);
      return { pos: V(x, y, z), m, heap, taken: false };
    });
    this.carryHead = new THREE.Mesh(headGeo, headMat); this.carryHead.scale.setScalar(1.1);

    // ---------- traps ----------
    this.traps = [];
    for (let i = 0; i < 8; i++) this.traps.push(makeTrap(S, hi));

    // ---------- food bowls ----------
    this.bowls = BOWLS.map((p, i) => {
      const g = new THREE.Group();
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.32, 0.14, 20, 1, true), new THREE.MeshStandardMaterial({ color: '#c9c2b4', roughness: 0.35, side: THREE.DoubleSide }));
      dish.position.y = 0.07; g.add(dish);
      const pel = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.035, 0.07, 3, 6), new THREE.MeshStandardMaterial({ color: '#fff', roughness: 0.6 }), 40);
      const D = new THREE.Object3D();
      for (let k = 0; k < 40; k++) { const a = R() * 6.28, d = Math.sqrt(R()) * 0.3; D.position.set(Math.cos(a) * d, 0.06 + R() * 0.05 + (0.3 - d) * 0.2, Math.sin(a) * d); D.rotation.set(R() * 3, R() * 3, R() * 3); D.updateMatrix(); pel.setMatrixAt(k, D.matrix); }
      g.add(pel);
      g.position.copy(p); S.add(g);
      return { g, pel, pos: p.clone(), food: i, tasted: 0 };
    });
    const pelGeo = new THREE.CapsuleGeometry(0.05, 0.1, 3, 8); pelGeo.rotateZ(Math.PI / 2);
    this.carryPellet = new THREE.Mesh(pelGeo, new THREE.MeshStandardMaterial({ roughness: 0.5 }));

    // ---------- pups ----------
    const pupMat = new THREE.MeshPhysicalMaterial({ color: '#e7b3a8', roughness: 0.45, sheen: 0.6, sheenColor: new THREE.Color('#fff'), clearcoat: 0.3 });
    const pupGeo = new THREE.CapsuleGeometry(0.07, 0.14, 4, 10); pupGeo.rotateX(Math.PI / 2);
    this.pups = [0, 1, 2].map(i => { const m = new THREE.Mesh(pupGeo, pupMat); m.castShadow = true; S.add(m); m.visible = false; return { m, at: 'nest', i }; });
    this.carryPup = new THREE.Mesh(pupGeo, pupMat);
    progress(0.6);

    // ---------- the barn owl on the rafters ----------
    this.owl = { ...(await owlActor(S, 1.15, '#e9dcc4', 0.55, hi, '#ffe9cc')), pos: V(0, 6.6, 2), yaw: 0, mode: 'off', t: 0, flapPh: 0, aim: V(), from: V(), heard: 0, cd: 0, fly: 0 };
    this.owl.obj.visible = false;
    this.owlShadow = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0, depthWrite: false }));
    this.owlShadow.rotation.x = -Math.PI / 2; S.add(this.owlShadow);
    progress(0.72);

    // ---------- the fox ----------
    {
      const f = await instance('raposa_do_campo', { length: 2.1, groundY: 0, roughness: 0.78, clearcoat: 0.08, sheen: 0.5, material: m => addRim(m, '#bcd2ff', 0.4) });
      const rig2 = autoRig(f.root, foxRig);
      f.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      S.add(f.obj); f.obj.visible = false;
      this.fox = { obj: f.obj, bones: rig2.bones, pos: V(), yaw: 0, ph: 0, k: 0, mode: 'off', t: 0, way: 0, target: V(), look: 0, cd: 0, sniff: 0, pounce: 0 };
      this.foxEyes = new THREE.Group();
      const eye = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#c8ff9a', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
      eye.scale.setScalar(0.22);
      const e2 = eye.clone(); eye.position.set(0.06, 0, 0); e2.position.set(-0.06, 0, 0); this.foxEyes.add(eye, e2); S.add(this.foxEyes); this.foxEyes.visible = false;
    }
    progress(0.82);

    // ---------- the flood ----------
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(HX * 2, HZ * 2, 1, 1), new THREE.MeshStandardMaterial({ color: '#33464f', roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.72, depthWrite: false }));
    this.water.rotation.x = -Math.PI / 2; this.water.visible = false; S.add(this.water);
    this.leaks = [V(-5, ROOF - 0.4, 4), V(3, ROOF - 0.4, -1), V(9, ROOF - 0.4, 5), V(-10, ROOF - 0.4, -2)];

    // ---------- memory ----------
    this.trail = new Trail(1600); S.add(this.trail.points);
    this.marks = [];
    this.markTex = { trap: iconTexture('trap'), food: iconTexture('food'), safe: iconTexture('safe'), bad: iconTexture('bad'), home: iconTexture('home'), moved: iconTexture('moved') };
    this.homeMark = this.addMark('home', NEST.clone().add(V(0, 0.7, 0)), true);
    this.loftMark = this.addMark('home', LOFT_NEST.clone().add(V(0, 0.8, 0)), false);
    this.recallRing = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 64), new THREE.MeshBasicMaterial({ color: '#ffd38a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    this.recallRing.rotation.x = -Math.PI / 2; S.add(this.recallRing);

    this.dust = new Bursts(500, '#b8977a', false); this.dust.gravity = 4; S.add(this.dust.points);
    this.sparks = new Bursts(300, '#ffd9a0', true); S.add(this.sparks.points);
    this.drips = new Bursts(hi ? 500 : 280, '#9fb6c8', true); this.drips.gravity = 14; S.add(this.drips.points);
    this.motes = new Motes(hi ? 320 : 160, 9, '#ffe2b0', 0.035); this.motes.mat.uniforms.uDrift.value.set(0.08, 0.02, 0.04); S.add(this.motes.points);
    this.spark = new Spark(S, { color: '#ffd9a0', light: false }); this.spark.group.scale.setScalar(0.3); this.spark.halo.material.opacity = 0.4;
    this.camLook = V(); this.camYaw = 0; this.camPitch = 0; this.camDist = 2.4;
    this.food = 0; this.dirty = 0;
    progress(1);
  }

  abilityList() {
    return [{ id: 'recall', key: 'Q', name: 'Remember' }, { id: 'grab', key: 'F', name: this.chapter === 1 ? 'Taste, carry' : 'Carry' }, { id: 'hop', key: 'Space', name: 'Hop' }];
  }
  later(sec, fn) { this.timers.push({ t: sec, fn, ch: this.chapter }); }
  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  addMark(kind, pos, on = true) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.markTex[kind], transparent: true, depthTest: false, depthWrite: false, fog: false, opacity: 0 }));
    s.scale.setScalar(0.42); s.renderOrder = 10; s.position.copy(pos); this.scene.add(s);
    const m = { s, kind, pos: pos.clone(), on, k: 0, stale: false, born: 0 };
    this.marks.push(m);
    return m;
  }
  setMarkKind(m, kind) { m.kind = kind; m.s.material.map = this.markTex[kind]; m.s.material.needsUpdate = true; }

  // ---------- light ----------
  setMood(kind) {
    this.mood = kind;
    const cfg = {
      night: { sun: [-1, 0.55, 0.15], col: '#a9c0ff', int: 1.5, hemi: ['#7d90c0', '#2a1e16', 0.62], fog: '#0b0d12', gap: '#bcd0ff', lamp: 26, ray: 0.17, rayC: '#b8ccff', exp: 1.05, motes: '#ffe2b0' },
      day: { sun: [-1, 0.62, 0.2], col: '#ffd9a0', int: 3.2, hemi: ['#ffe9c8', '#5a3c26', 0.95], fog: '#2a2018', gap: '#fff2cf', lamp: 0, ray: 0.34, rayC: '#ffdca0', exp: 1.0, motes: '#fff0c8' },
      storm: { sun: [-1, 0.5, 0.2], col: '#9fb2d6', int: 0.95, hemi: ['#7c8fb8', '#30302e', 1.05], fog: '#0e131c', gap: '#5a6a90', lamp: 0, ray: 0.09, rayC: '#9fb6ff', exp: 1.1, motes: '#9fb6c8' },
      dawn: { sun: [-1, 0.35, 0.4], col: '#ffc28a', int: 2.6, hemi: ['#ffd8b8', '#4a3226', 0.75], fog: '#241a16', gap: '#ffe0b8', lamp: 0, ray: 0.42, rayC: '#ffc890', exp: 1.0, motes: '#ffe6c4' },
    }[kind];
    this.moodCfg = cfg;
    if (this.bolt) this.bolt.intensity = 0;
    this.sunDir = V(...cfg.sun).normalize();
    this.sun.color.set(cfg.col); this.sun.intensity = cfg.int;
    this.hemi.color.set(cfg.hemi[0]); this.hemi.groundColor.set(cfg.hemi[1]); this.hemi.intensity = cfg.hemi[2];
    this.scene.fog.color.set(cfg.fog); this.scene.background.set(cfg.fog);
    this.gapMat.color.set(cfg.gap);
    this.lamp.intensity = cfg.lamp; this.lantern.g.visible = true; this.lantern.halo.visible = cfg.lamp > 0; this.lantern.glass.material.color.set(cfg.lamp > 0 ? '#ffcf8a' : '#4a4038');
    this.rayMat.uniforms.uA.value = cfg.ray; this.rayMat.uniforms.uC.value.set(cfg.rayC);
    this.engine.renderer.toneMappingExposure = cfg.exp;
    this.motes.mat.uniforms.uColor.value.set(cfg.motes);
    audio.night = kind !== 'day' && kind !== 'dawn';
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    this.timers = [];
    const P = this.player;
    Object.assign(P, { hp: 1, stam: 1, carry: null, recall: 0, sniff: 0, sick: 0, nibble: 0, hurtT: 0, ground: true, coyote: 0 });
    P.vel.set(0, 0, 0);
    this.state = 'cine';
    ui.hud.clear(); ui.hud.meter2(null);
    this.setCarry(null);
    this.engine.grade.uniforms.uWarp.value = 0;
    this.owl.mode = 'off'; this.owl.obj.visible = false; this.owl.heard = 0; this.owlShadow.material.opacity = 0;
    this.fox.mode = 'off'; this.fox.obj.visible = false; this.foxEyes.visible = false;
    this.water.visible = false; this.waterY = -0.3; this.flash = 0; this.nextBolt = 3;
    this.heads.forEach(h => { h.taken = false; h.m.visible = chapter === 0; h.heap.visible = chapter === 0; });
    this.bowls.forEach(b => { b.g.visible = chapter === 1; b.tasted = 0; });
    this.pups.forEach(p => { p.at = 'nest'; p.m.visible = chapter === 2; });
    this.marks.forEach(m => { if (m.kind !== 'home') { this.scene.remove(m.s); m.dead = true; } });
    this.marks = this.marks.filter(m => !m.dead);
    this.homeMark.on = chapter < 2; this.loftMark.on = chapter === 2;
    this.delivered = 0; this.pellets = 0; this.taste = null; this.safe = -1; this.moved = 0;
    if (chapter === 0) {
      this.trail.clear();
      this.setMood('night');
      this.placeTraps(TRAPS1);
      P.pos.copy(NEST).add(V(-1.2, 0, -1.4)); P.yaw = 0.6; this.camYaw = 0.6;
      ui.hud.chapter('I · The Map');
      await ui.card('I', 'The Map', 'Night in the granary. The farmer sets traps by the grain, and a barn owl sleeps in the rafters. Learn every corner of it.');
      ui.hud.obj('Carry all seven heads of grain back to the nest');
      this.prompt('Hold <kbd>Q</kbd> to remember: sniff out traps, see your trail', 6000);
      this.later(7, () => this.prompt('<kbd>F</kbd> picks up grain · sprinting and loose grain are loud', 5000));
    } else if (chapter === 1) {
      this.setMood('day');
      // last night's traps are where you remember them, but the farmer has been round
      for (const [x, z] of TRAPS1) { const m = this.addMark('moved', V(x, 0.55, z)); m.stale = true; }
      this.placeTraps(TRAPS2);
      this.safe = Math.floor(Math.random() * 3);
      P.pos.copy(NEST).add(V(-1.2, 0, -1.4)); P.yaw = 0.6; this.camYaw = 0.6;
      ui.hud.chapter('II · New Food');
      await ui.card('II', 'New Food', 'Morning. The farmer has moved every trap and set out three bowls of something new. Some of it will make you sick. Some of it is dinner.');
      ui.hud.obj('Taste each new food once, then bring five of the safe one home');
      this.prompt('Old marks are stale. Hold <kbd>Q</kbd> near one to check it', 6000);
      this.later(7, () => this.prompt('<kbd>F</kbd> at a bowl takes one nibble. Then wait.', 5000));
    } else {
      this.setMood('storm');
      this.placeTraps(TRAPS2);
      // you learned these yesterday
      for (const t of this.traps) if (t.on) { t.mark = this.addMark('trap', t.pos.clone().add(V(0, 0.55, 0))); }
      this.water.visible = true; this.waterY = -0.2;
      P.pos.copy(NEST).add(V(-1.2, 0, -1.4)); P.yaw = 0.6; this.camYaw = 0.6;
      this.pups.forEach((p, i) => p.m.position.copy(NEST).add(V(Math.cos(i * 2.1) * 0.25, 0.08, Math.sin(i * 2.1) * 0.2)));
      ui.hud.chapter('III · Lights Out');
      await ui.card('III', 'Lights Out', 'A storm takes the power and the river comes up through the floor. Your litter is in the old nest. Get them up to the loft before the water does, in the dark, from memory.');
      ui.hud.obj('Carry three pups up to the loft');
      this.prompt('Hold <kbd>Q</kbd> to find the way. Lightning shows the rest.', 6000);
      this.later(5, () => { this.fox.mode = 'patrol'; this.fox.obj.visible = true; this.fox.pos.copy(DOOR_GAP).add(V(0.8, 0, 0)); this.fox.way = 0; ui.hud.alert('A fox is in the barn', true, 2200); audio.growl(0.1); });
    }
    P.pos.y = this.groundAt(P.pos.x, P.pos.z, 10);
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  placeTraps(list) {
    this.traps.forEach((t, i) => {
      const s = list[i];
      t.on = !!s; t.g.visible = !!s; t.mark = null; t.known = false; t.sprung = false; t.bar.rotation.x = 0; t.flip = 0;
      if (!s) return;
      const y = this.groundAt(s[0], s[1], 10);
      t.pos.set(s[0], y, s[1]); t.g.position.copy(t.pos); t.g.rotation.y = s[2]; t.yaw = s[2];
    });
  }

  updateHud() {
    if (this.chapter === 0) ui.hud.ticks(this.delivered, 7);
    else if (this.chapter === 1) ui.hud.ticks(this.pellets, 5);
    else ui.hud.ticks(this.pups.filter(p => p.at === 'loft').length, 3);
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    for (const tm of this.timers) { tm.t -= dt; if (tm.t <= 0 && tm.ch === this.chapter) tm.fn(); }
    this.timers = this.timers.filter(tm => tm.t > 0 && tm.ch === this.chapter);
    if (this.state === 'play') this.control(dt, t);
    if (this.state === 'play' || this.state === 'cine' || this.state === 'final') this.simulate(dt, t);
    if (this.state === 'attract') this.attract(dt, t); else this.updateCamera(dt);
    this.trapsUpdate(dt, t);
    this.marksUpdate(dt, t);
    if (this.chapter === 0) { this.headsUpdate(dt, t); this.owlUpdate(dt, t); }
    if (this.chapter === 1) this.tasteUpdate(dt, t);
    if (this.chapter === 2) { this.stormUpdate(dt, t); this.foxUpdate(dt, t); this.pupsUpdate(dt, t); }
    this.trail.update(this.player.recall, t);
    this.spark.update(dt);
    this.dust.update(dt, 0, 2.4); this.sparks.update(dt, 0.2, 2); this.drips.update(dt, 0, 0.2);
    this.motes.update(this.camera);
    // lantern sways and breathes
    const L = this.lantern;
    L.g.rotation.z = Math.sin(t * 0.7) * 0.05; L.g.rotation.x = Math.sin(t * 0.53 + 1) * 0.04;
    if (this.moodCfg.lamp > 0) this.lamp.intensity = this.moodCfg.lamp * (0.92 + Math.sin(t * 13) * 0.03 + Math.sin(t * 7.3) * 0.04);
    const P = this.player;
    if (this.sun.castShadow) { this.sun.target.position.set(0, 0, 0); this.sun.position.copy(this.sunDir).multiplyScalar(40); }
    else this.sun.position.copy(this.sunDir).multiplyScalar(40);
    // a warm fill that follows you so you never vanish into the dark
    this.fill.position.copy(P.pos).add(V(0, 1.2, 0)).addScaledVector(V(Math.sin(this.camYaw), 0, Math.cos(this.camYaw)), 0.9);
    this.fill.intensity = this.mood === 'storm' ? 6 : this.mood === 'night' ? 1.8 : 0;
    this.fill.color.set(this.mood === 'storm' ? '#a9bedc' : '#ff9a4a'); this.fill.distance = this.mood === 'storm' ? 11 : 10;
    const u = this.engine.grade.uniforms;
    const pp = P.pos.clone().add(V(0, 0.2, 0)).project(this.camera);
    u.uFocus.value = damp(u.uFocus.value, clamp(pp.y * 0.5 + 0.5, 0.25, 0.75), 6, dt);
    u.uSat.value = lerp(meta.grade.sat, 0.35, P.recall * 0.8);
    u.uVignette.value = lerp(meta.grade.vignette, 0.78, P.recall);
    u.uWarp.value = damp(u.uWarp.value, P.sick > 0 ? 0.5 + Math.sin(t * 2.3) * 0.2 : 0, 3, dt);
    u.uHurt.value = Math.max(0, u.uHurt.value - dt * 1.6);
    u.uFlash.value = Math.max(0, (u.uFlash.value || 0) - dt * 3);
  }

  control(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.4, 0.9);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 2.2 * dt;
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const dir = V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    // remembering: you stop, whiskers out, and the barn comes back to you
    const wantRecall = input.down('KeyQ') && P.nibble <= 0;
    if (wantRecall && P.recall < 0.05) { audio.sniff(); this.ringT = 0; }
    P.recall = clamp(P.recall + (wantRecall ? 3.5 : -2.2) * dt, 0, 1);
    if (wantRecall) this.remember(dt);
    const sprint = input.any('ShiftLeft', 'ShiftRight') && P.stam > 0.05 && fwd > 0 && P.recall < 0.3 && P.sick <= 0;
    P.stam = clamp(P.stam + (sprint ? -0.28 : 0.2) * dt, 0, 1);
    let speed = sprint ? 5.4 : 3.1;
    if (P.recall > 0.3) speed *= 0.25;
    if (P.nibble > 0) speed = 0;
    if (P.sick > 0) speed *= 0.55;
    if (P.carry === 'pup') speed *= 0.85;
    const wet = this.chapter === 2 && P.pos.y < this.waterY - 0.05;
    if (wet) speed *= 0.6;
    const want = dir.clone().multiplyScalar(fwd * speed);
    const k = P.ground ? 12 : 3.5;
    P.vel.x = damp(P.vel.x, want.x, k, dt); P.vel.z = damp(P.vel.z, want.z, k, dt);
    // hop
    P.coyote = P.ground ? 0.1 : Math.max(0, P.coyote - dt);
    if (input.hit('Space') && P.coyote > 0 && P.nibble <= 0) {
      P.vel.y = P.carry === 'pup' ? 4.9 : 5.2; P.ground = false; P.coyote = 0; audio.scurry(0.7);
      this.dust.emit(P.pos.clone().add(V(0, 0.05, 0)), 6, 1.2, 0.4, 0.15);
    }
    // noise: what the owl and the fox listen for
    const sp = Math.hypot(P.vel.x, P.vel.z);
    let noise = 0;
    if (P.ground && sp > 0.5) {
      noise = sprint ? 0.55 : 0.1;
      if (this.onLoose(P.pos)) noise += sprint ? 0.5 : 0.35;
      if (wet) noise += 0.2;
    }
    this.noise = noise;
    if (input.hit('KeyF')) this.interact();
    ui.hud.ability('recall', 1, P.recall > 0.5);
    ui.hud.ability('grab', 1, !!P.carry);
    ui.hud.ability('hop', P.ground ? 1 : 0.3, false);
  }

  onLoose(p) { return LOOSE.some(([x, z, r]) => Math.abs((p.z < LOFT_Z ? LOFT : 0) - p.y) < 0.2 && Math.hypot(p.x - x, (p.z - z) / 0.7) < r); }

  remember(dt) {
    const P = this.player;
    // traps close by: your nose finds them and you will not forget
    for (const tr of this.traps) {
      if (!tr.on || tr.known) continue;
      const d = tr.pos.distanceTo(P.pos);
      if (d < 4.2) {
        tr.known = true;
        tr.mark = this.addMark('trap', tr.pos.clone().add(V(0, 0.55, 0)));
        tr.mark.born = 1;
        this.addScore(150, tr.pos.clone().add(V(0, 0.5, 0)), 'trap');
        audio.ping();
      }
    }
    // marks from last night that are out of date
    for (const m of this.marks) {
      if (!m.stale || m.dead) continue;
      if (m.pos.distanceTo(P.pos.clone().add(V(0, 0.55, 0))) < 3.4) {
        const still = this.traps.some(tr => tr.on && Math.hypot(tr.pos.x - m.pos.x, tr.pos.z - m.pos.z) < 0.5);
        if (!still) { m.dead = true; this.scene.remove(m.s); this.moved++; this.addScore(80, m.pos, 'moved'); audio.chime(880); }
        else { m.stale = false; this.setMarkKind(m, 'trap'); }
      }
    }
    this.marks = this.marks.filter(m => !m.dead);
    // what's worth fetching
    if (this.chapter === 0) for (const h of this.heads) if (!h.taken && !h.mark && h.pos.distanceTo(P.pos) < 6) h.mark = this.addMark('food', h.pos.clone().add(V(0, 0.6, 0)));
  }

  interact() {
    const P = this.player;
    const near = (p, r = 0.75) => Math.hypot(p.x - P.pos.x, p.z - P.pos.z) < r && Math.abs(p.y - P.pos.y) < 0.6;
    if (this.chapter === 0) {
      if (!P.carry) {
        const h = this.heads.find(h => !h.taken && near(h.pos));
        if (h) { h.taken = true; h.m.visible = false; h.heap.visible = false; if (h.mark) { h.mark.dead = true; this.scene.remove(h.mark.s); } this.setCarry('grain'); audio.grab(); P.nibble = 0.25; return; }
      }
      return;
    }
    if (this.chapter === 1) {
      if (P.carry) return;
      const b = this.bowls.find(b => near(b.pos, 0.85));
      if (!b) return;
      const f = FOOD[b.food];
      if (b.tasted === 0) {
        if (this.taste) { ui.hud.toast('One new food at a time. Wait to see how the last one sits.', 2600); audio.thud(); return; }
        b.tasted = 1; this.taste = { b, t: 0 };
        P.nibble = 1.3; audio.nibble();
        b.mark = this.addMark('food', b.pos.clone().add(V(0, 0.75, 0)));
        ui.hud.toast(`A nibble of the ${f.name}. Now wait and see how it sits.`, 3000);
        return;
      }
      if (b.tasted === 1) { ui.hud.toast('Give it a moment. You are still waiting to see how it sits.', 2200); return; }
      if (b.tasted === 3) { ui.hud.toast(`Not the ${f.name}. You remember how that went.`, 2400); audio.thud(); return; }
      this.carryPellet.material.color.set(f.col);
      this.setCarry('pellet'); audio.grab(); P.nibble = 0.25;
      return;
    }
    if (this.chapter === 2 && !P.carry) {
      const p = this.pups.find(p => p.at === 'nest' && near(p.m.position, 0.9));
      if (p) { p.at = 'carried'; p.m.visible = false; this.setCarry('pup'); audio.squeak(); P.nibble = 0.3; }
    }
  }

  setCarry(kind) {
    const P = this.player;
    P.carry = kind;
    this.carryObj.clear();
    const o = kind === 'grain' ? this.carryHead : kind === 'pellet' ? this.carryPellet : kind === 'pup' ? this.carryPup : null;
    if (o) { o.position.set(0, 0.11, -0.36); o.rotation.set(0, kind === 'grain' ? Math.PI / 2 : 0, kind === 'grain' ? 0.25 : 0); this.carryObj.add(o); }
    // the light shows you the way home when your mouth is full
    if (kind && this.chapter < 2) this.spark.goTo(NEST.clone().add(V(0, 1.1, 0)));
  }

  delivered_(where) {
    const P = this.player;
    const at = P.pos.clone().add(V(0, 0.6, 0));
    if (P.carry === 'grain') {
      this.delivered++; this.addScore(400, at, 'grain home'); audio.eat(this.delivered);
      if (this.delivered === 1) this.later(2.5, () => { if (this.owl.mode === 'off') this.wakeOwl(); });
      if (this.delivered >= 7) this.endChapter();
    } else if (P.carry === 'pellet') {
      this.pellets++; this.addScore(300, at, 'food home'); audio.eat(this.pellets);
      if (this.pellets >= 5) this.endChapter();
    } else if (P.carry === 'pup') {
      const p = this.pups.find(p => p.at === 'carried');
      p.at = 'loft'; p.m.visible = true;
      const n = this.pups.filter(p => p.at === 'loft').length;
      p.m.position.copy(LOFT_NEST).add(V(Math.cos(n * 2.1) * 0.22, 0.1, Math.sin(n * 2.1) * 0.15));
      this.addScore(1200, at, 'safe'); audio.chime(523 + n * 80); audio.squeak();
      if (n >= 3) this.finale();
    }
    this.setCarry(null);
    this.sparks.emit(where.clone().add(V(0, 0.3, 0)), 16, 1.6, 0.8, 0.25);
    this.updateHud();
  }

  async endChapter() {
    if (this.state !== 'play') return;
    this.state = 'cine';
    ui.hud.prompt(null);
    const bonus = Math.round(this.player.hp * 800);
    this.addScore(bonus, this.player.pos.clone().add(V(0, 0.9, 0)), 'unhurt');
    if (this.chapter === 0) { ui.hud.alert('The nest is stocked', false, 1800); audio.chime(587); }
    else { ui.hud.alert('You found the safe food', false, 1800); audio.chime(659); }
    this.later(2, async () => { await ui.fade(true); await this.start(this.chapter + 1); ui.fade(false); });
  }

  // ---------- body ----------
  groundAt(x, z, y) {
    let g = 0;
    for (const b of SOLIDS) {
      if (x < b.minX + 0.05 || x > b.maxX - 0.05 || z < b.minZ + 0.05 || z > b.maxZ - 0.05) continue;
      if (b.y1 <= y + STEP && b.y1 > g) g = b.y1;
    }
    return g;
  }

  simulate(dt, t) {
    const P = this.player;
    const sp0 = Math.hypot(P.vel.x, P.vel.z);
    // gravity and the ground under you
    P.vel.y -= 16 * dt;
    P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt; P.pos.y += P.vel.y * dt;
    // push out of anything solid at body height
    for (const b of SOLIDS) {
      if (b.y1 <= P.pos.y + STEP || b.y0 >= P.pos.y + BODY) continue;
      const cx = clamp(P.pos.x, b.minX, b.maxX), cz = clamp(P.pos.z, b.minZ, b.maxZ);
      const dx = P.pos.x - cx, dz = P.pos.z - cz, d = Math.hypot(dx, dz);
      if (d < RAD) {
        if (d > 1e-5) { P.pos.x = cx + dx / d * RAD; P.pos.z = cz + dz / d * RAD; }
        else {
          // inside: leave by the nearest side
          const o = [[P.pos.x - b.minX, -1, 0], [b.maxX - P.pos.x, 1, 0], [P.pos.z - b.minZ, 0, -1], [b.maxZ - P.pos.z, 0, 1]].sort((a, c) => a[0] - c[0])[0];
          P.pos.x += o[1] * (o[0] + RAD); P.pos.z += o[2] * (o[0] + RAD);
        }
      }
      // heads bump the underside
      if (P.vel.y > 0 && P.pos.y + BODY > b.y0 && P.pos.y < b.y0 && P.pos.x > b.minX && P.pos.x < b.maxX && P.pos.z > b.minZ && P.pos.z < b.maxZ) { P.vel.y = 0; P.pos.y = b.y0 - BODY; }
    }
    P.pos.x = clamp(P.pos.x, -HX + 0.25, HX - 0.25); P.pos.z = clamp(P.pos.z, -HZ + 0.25, HZ - 0.25);
    const g = this.groundAt(P.pos.x, P.pos.z, P.pos.y);
    const was = P.ground;
    if (P.pos.y <= g + 0.001) {
      if (!was && P.vel.y < -6) { audio.thud(); this.dust.emit(P.pos.clone().add(V(0, 0.05, 0)), 10, 1.6, 0.5, 0.2); this.noiseBurst = 0.35 + Math.min(0.4, -P.vel.y * 0.03); P.landK = 1; }
      else if (!was) { audio.scurry(0.6); P.landK = 0.5; }
      P.pos.y = g; P.vel.y = 0; P.ground = true;
    } else if (P.pos.y > g + 0.05 && P.vel.y <= 0 && was && g < P.pos.y - STEP) { P.ground = false; }
    else if (P.pos.y - g < 0.05 && P.vel.y <= 0) { P.pos.y = g; P.vel.y = 0; P.ground = true; }
    if (P.pos.y > g + 0.05) P.ground = false;
    // facing and pose
    const sp = Math.hypot(P.vel.x, P.vel.z);
    if (sp > 0.3) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 14, dt);
    P.ph += sp * dt * 7.5;
    if (P.ground && sp > 2 && Math.random() < dt * sp * 1.5) audio.scurry(sp > 4.5 ? 0.9 : 0.4);
    P.nibble = Math.max(0, P.nibble - dt);
    P.sniff = damp(P.sniff, P.recall > 0.2 || P.nibble > 0 ? 1 : 0, 8, dt);
    P.landK = Math.max(0, P.landK - dt * 4);
    quadPose(P.bones, P.ph, clamp(sp / 3.1, 0, 1.6), t, { sniff: P.sniff, crouch: P.landK * 0.8 + (P.recall > 0.2 ? 0.4 : 0), pounce: P.ground ? 0 : 0.6 });
    // whiskers out: lift the head and sniff while remembering
    if (P.bones.head) P.bones.head.rotation.x += P.recall * (-0.35 + Math.sin(t * 22) * 0.06);
    const air = P.ground ? 0 : clamp(P.vel.y * 0.08, -0.35, 0.35);
    P.obj.rotation.set(-air, P.yaw, 0, 'YXZ');
    P.obj.position.copy(P.pos);
    if (this.chapter === 2 && P.pos.y < this.waterY) P.obj.position.y = Math.max(P.pos.y, this.waterY - 0.12);
    if (sp > 3 && P.ground && Math.random() < dt * 6) this.dust.emit(P.pos.clone().add(V(0, 0.03, 0)), 1, 0.6, 0.4, 0.14);
    // the recall ring
    if (this.ringT !== undefined && this.ringT < 1) {
      this.ringT += dt / 0.8;
      this.recallRing.position.set(P.pos.x, P.pos.y + 0.04, P.pos.z); this.recallRing.scale.setScalar(Math.max(0.01, ease.out(this.ringT) * 4.2));
      this.recallRing.material.opacity = (1 - this.ringT) * 0.6;
    } else this.recallRing.material.opacity = 0;
    // remember where you went
    this.trail.add(P.pos, this.chapter);
    (this.hist ||= []).push({ t: this.elapsed, p: P.pos.clone() }); if (this.hist.length > 90) this.hist.shift();
    P.hurtT = Math.max(0, P.hurtT - dt);
    if (this.state !== 'play') return;
    // home?
    if (P.carry && P.carry !== 'pup' && this.chapter < 2 && Math.hypot(P.pos.x - NEST.x, P.pos.z - NEST.z) < 0.8 && P.pos.y < 0.3) this.delivered_(NEST);
    if (P.carry === 'pup' && Math.hypot(P.pos.x - LOFT_NEST.x, P.pos.z - LOFT_NEST.z) < 0.9 && Math.abs(P.pos.y - LOFT) < 0.3) this.delivered_(LOFT_NEST);
    // sickness wears off
    if (P.sick > 0) { P.sick = Math.max(0, P.sick - dt); if (Math.random() < dt * 0.8) audio.sick(); }
    P.stam = clamp(P.stam, 0, 1);
    P.hp = Math.min(1, P.hp + dt * 0.008);
    ui.hud.vital(P.hp, 'Health');
    if (this.chapter === 0) ui.hud.meter2(this.owl.heard > 0.02 || this.owl.mode !== 'perch' && this.owl.mode !== 'off' ? this.owl.heard : null, this.owl.mode === 'dive' || this.owl.mode === 'drop' ? 'Heard you' : 'Heard');
    this.updateHud();
    if (P.hp <= 0) {
      this.state = 'fail';
      const why = this.lastHurt;
      if (why === 'trap') this.onFail?.('Snapped. Hold Q before you go near the grain: your nose finds traps within a few lengths, and the marks stay.', 'Snapped');
      else if (why === 'owl') this.onFail?.('The owl heard you. Walk, don\'t sprint, over loose grain, and get under something when it drops.', 'Taken');
      else if (why === 'fox') this.onFail?.('The fox had you. Get up high, anything over a crate\'s height, or into the pipe.', 'Caught');
      else this.onFail?.('Too sick to go on. One nibble of each, and never the one that made you ill.', 'Poisoned');
    }
  }

  hurt(k, why, from) {
    const P = this.player;
    if (P.hurtT > 0) return;
    P.hp -= k; P.hurtT = 1; this.lastHurt = why;
    this.engine.grade.uniforms.uHurt.value = 1;
    this.shake(0.5); this.hitstop(90); audio.hurt(); audio.squeak(); this.breakCombo();
    if (from) { const d = P.pos.clone().sub(from).setY(0).normalize(); P.vel.addScaledVector(d, 4); P.vel.y = 3; P.ground = false; }
    if (P.carry && P.carry !== 'pup' && why !== 'trap') { ui.hud.toast('You dropped it', 1600); this.dropCarry(); }
  }
  dropCarry() {
    const P = this.player;
    if (P.carry === 'grain') { const h = this.heads.find(h => h.taken && !h.home && !h.m.visible); if (h) { h.taken = false; h.pos.set(P.pos.x, P.pos.y, P.pos.z); h.m.position.set(P.pos.x, P.pos.y + 0.08, P.pos.z); h.m.visible = true; h.mark = null; } }
    this.setCarry(null);
  }

  // ---------- traps ----------
  trapsUpdate(dt, t) {
    const P = this.player;
    for (const tr of this.traps) {
      if (!tr.on) continue;
      if (tr.sprung) { tr.flip = Math.min(1, tr.flip + dt * 14); tr.bar.rotation.x = -tr.flip * Math.PI * 0.94; continue; }
      if (this.state !== 'play') continue;
      // the trigger plate, in the trap's own frame
      const dx = P.pos.x - tr.pos.x, dz = P.pos.z - tr.pos.z;
      const c = Math.cos(tr.yaw), s = Math.sin(tr.yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(P.pos.y - tr.pos.y) > 0.25) continue;
      if (Math.abs(lx) < 0.2 && Math.abs(lz) < 0.3) this.spring(tr, true);
      else if (Math.abs(lx) < 0.42 && Math.abs(lz) < 0.5 && Math.hypot(P.vel.x, P.vel.z) > 4.5 && Math.random() < dt * 6) this.spring(tr, false);
    }
    // a known trap glows faintly when you get close, even without remembering
    for (const tr of this.traps) if (tr.mark) tr.mark.near = tr.pos.distanceTo(P.pos) < 2.2;
  }

  spring(tr, hit) {
    tr.sprung = true; tr.flip = 0;
    audio.snap(hit ? 1 : 0.7);
    this.sparks.emit(tr.pos.clone().add(V(0, 0.15, 0)), 14, 2.2, 0.4, 0.14, new THREE.Color('#fff0d0'));
    this.dust.emit(tr.pos.clone().add(V(0, 0.05, 0)), 10, 1.6, 0.5, 0.18);
    this.shake(hit ? 0.45 : 0.2);
    if (!tr.mark) { tr.mark = this.addMark('trap', tr.pos.clone().add(V(0, 0.55, 0))); tr.known = true; }
    if (hit) { this.hurt(0.42, 'trap'); ui.hud.alert('Trap', true, 1200); }
    else { this.addScore(200, tr.pos.clone().add(V(0, 0.5, 0)), 'too quick for it'); ui.hud.toast('Snapped behind you', 1400); }
    this.noiseBurst = 0.5;
  }

  marksUpdate(dt, t) {
    const P = this.player;
    for (const m of this.marks) {
      const show = m.on !== false && (P.recall > 0.1 || m.near || m.kind === 'home' && m.on || m.born > 0 || (this.chapter === 2 && this.flash > 0.3 && m.kind === 'trap'));
      const base = m.kind === 'home' ? (P.carry ? 0.95 : 0.35) : m.stale ? 0.55 : 0.95;
      const want = show ? base * (P.recall > 0.1 ? 1 : m.kind === 'home' ? 1 : 0.65) : 0;
      m.k = damp(m.k, want, 8, dt);
      m.born = Math.max(0, m.born - dt * 0.7);
      m.s.material.opacity = m.k * clamp((m.pos.distanceTo(this.camera.position) - 0.9) / 1.4, 0, 1);
      const pulse = 1 + Math.sin(t * 5 + m.pos.x) * 0.05 + m.born * 0.4;
      const d = m.pos.distanceTo(this.camera.position);
      m.s.scale.setScalar(0.32 * pulse * clamp(d / 3.5, 0.8, 3.2));
      m.s.position.copy(m.pos).add(V(0, Math.sin(t * 2 + m.pos.z) * 0.04, 0));
      m.s.visible = m.k > 0.01;
    }
  }

  // ---------- chapter I ----------
  headsUpdate(dt, t) {
    for (const h of this.heads) if (h.m.visible) { h.m.rotation.y += dt * 0.4; h.m.position.y = h.pos.y + 0.1 + Math.sin(t * 2 + h.pos.x) * 0.02; }
    if (this.state !== 'play') return;
    // the light drifts toward the nearest grain when your mouth is empty
    const P = this.player;
    if (!P.carry) {
      let best = null, bd = 1e9;
      for (const h of this.heads) if (!h.taken) { const d = h.pos.distanceTo(P.pos); if (d < bd) { bd = d; best = h; } }
      if (best) this.spark.goTo(best.pos.clone().add(V(0, 1.4, 0)));
    }
  }

  wakeOwl() {
    const O = this.owl;
    O.mode = 'perch'; O.obj.visible = true; O.pos.set(0, 6.58, 2); O.heard = 0; O.t = 0; O.cd = 3;
    audio.screech(0, 0.6);
    ui.hud.alert('The owl is awake', true, 2000);
    this.prompt('When it drops, freeze, or get under cover', 5500);
  }

  // where the rat was a moment ago: what the owl actually heard
  heardAt(ago) {
    const h = this.hist, now = this.elapsed;
    for (let i = h.length - 1; i >= 0; i--) if (now - h[i].t >= ago) return h[i].p;
    return h.length ? h[0].p : this.player.pos;
  }

  inCover(p) { return COVER.some(c => p.x > c.minX && p.x < c.maxX && p.z > c.minZ && p.z < c.maxZ && p.y < c.maxY); }

  owlUpdate(dt, t) {
    const O = this.owl, P = this.player;
    if (O.mode === 'off') return;
    O.t += dt; O.cd = Math.max(0, O.cd - dt);
    const noise = (this.noise || 0) * dt * 1.2 + (this.noiseBurst || 0);
    this.noiseBurst = 0;
    if (O.mode === 'perch') {
      O.fly = damp(O.fly, 0, 5, dt);
      const hide = this.inCover(P.pos) ? 0.25 : 1;
      O.heard = clamp(O.heard + noise * hide - dt * 0.055, 0, 1);
      // its face follows the sound
      const to = P.pos.clone().sub(O.pos);
      O.yaw = angleDamp(O.yaw, Math.atan2(-to.x, -to.z), O.heard > 0.3 ? 3 : 0.6, dt);
      if (O.heard > 0.5 && !this._owlWarn) { this._owlWarn = true; audio.screech(clamp(to.x / 8, -1, 1), 0.35); ui.hud.toast('The owl turned its head', 1600); }
      if (O.heard < 0.3) this._owlWarn = false;
      if (O.heard >= 1 && O.cd <= 0 && this.state === 'play') {
        O.mode = 'drop'; O.t = 0; O.from.copy(O.pos); O.aim.copy(this.heardAt(0.4));
        audio.screech(clamp(to.x / 8, -1, 1), 1); ui.hud.alert('Freeze, or get under cover', true, 1500);
      }
      O.obj.position.copy(O.pos);
      O.obj.rotation.set(0, O.yaw, 0);
      owlPose(O.bones, t, { fly: 0, turn: 0, look: O.heard * 0.4 });
      wingPose(O.wings, { open: 0 });
      this.owlShadow.material.opacity = 0;
      return;
    }
    if (O.mode === 'drop') {
      // a long silent glide that ends at the last place it heard you
      const T = 1.5, k = Math.min(1, O.t / T);
      // it steers by ear on the way down: keep moving and it follows you
      if (k < 0.97 && Math.hypot(P.vel.x, P.vel.z) > 1.4 && !this.inCover(P.pos)) O.aim.lerp(P.pos, 1 - Math.exp(-6.5 * dt));
      const mid = O.from.clone().lerp(O.aim, 0.5).add(V(0, 0.8, 0));
      const a = O.from.clone().lerp(mid, k), b = mid.clone().lerp(O.aim.clone().add(V(0, 0.25, 0)), k);
      const p = a.lerp(b, ease.io(k));
      const dir = p.clone().sub(O.pos);
      O.pos.copy(p);
      if (dir.lengthSq() > 1e-6) O.yaw = Math.atan2(-dir.x, -dir.z);
      O.fly = 1; O.flapPh += dt * 3;
      O.obj.position.copy(O.pos); O.obj.rotation.set(0.5 * (1 - k), O.yaw, 0, 'YXZ');
      owlPose(O.bones, t, { fly: 1, talons: sstep(0.5, 0.95, k) });
      wingPose(O.wings, { open: 1, ph: O.flapPh, amp: 0.08, strike: sstep(0.6, 1, k) });
      this.owlShadow.position.set(O.aim.x, O.aim.y + 0.02, O.aim.z); this.owlShadow.scale.setScalar(lerp(2.2, 0.55, k)); this.owlShadow.material.opacity = 0.15 + k * 0.4;
      if (k >= 1) {
        const hit = P.pos.distanceTo(O.aim) < 0.75 && !this.inCover(P.pos);
        if (hit) this.hurt(0.45, 'owl', O.pos);
        else { this.addScore(350, P.pos.clone().add(V(0, 0.6, 0)), 'missed you'); audio.whoosh(); }
        this.dust.emit(O.aim.clone().add(V(0, 0.05, 0)), 18, 2, 0.6, 0.25);
        O.mode = 'rise'; O.t = 0; O.from.copy(O.pos); O.heard = 0.2; O.cd = 6;
      }
      return;
    }
    if (O.mode === 'rise') {
      const k = Math.min(1, O.t / 1.6);
      const home = V(k < 0.5 ? O.from.x : 0, 6.58, 2);
      O.pos.lerpVectors(O.from, V(0, 6.58, 2), ease.io(k));
      O.pos.y += Math.sin(k * Math.PI) * 0.8;
      O.flapPh += dt * 13;
      const d = V(0, 6.58, 2).sub(O.from); O.yaw = angleDamp(O.yaw, Math.atan2(-d.x, -d.z), 6, dt);
      O.obj.position.copy(O.pos); O.obj.rotation.set(-0.3 * (1 - k), O.yaw, 0, 'YXZ');
      owlPose(O.bones, t, { fly: 1 - sstep(0.8, 1, k) });
      wingPose(O.wings, { open: 1 - sstep(0.85, 1, k), ph: O.flapPh, amp: 0.8 });
      if (Math.random() < dt * 4) audio.flap(0.5);
      this.owlShadow.material.opacity = damp(this.owlShadow.material.opacity, 0, 6, dt);
      if (k >= 1) { O.mode = 'perch'; O.pos.set(0, 6.58, 2); home.y = 0; }
    }
  }

  // ---------- chapter II ----------
  tasteUpdate(dt, t) {
    const P = this.player;
    if (this.taste && this.state === 'play') {
      this.taste.t += dt;
      const k = this.taste.t / 5;
      ui.hud.meter2(Math.min(1, k), 'Waiting to see how it sits');
      if (k >= 1) {
        const b = this.taste.b, f = FOOD[b.food];
        this.taste = null; ui.hud.meter2(null);
        if (b.food === this.safe) {
          b.tasted = 2; this.setMarkKind(b.mark, 'safe');
          ui.hud.alert(`The ${f.name} is good`, false, 2000); audio.chime(659);
          this.addScore(400, b.pos.clone().add(V(0, 0.8, 0)), 'safe');
          this.spark.goTo(b.pos.clone().add(V(0, 1.4, 0)));
        } else {
          b.tasted = 3; this.setMarkKind(b.mark, 'bad');
          P.sick = 7; this.hurt(0.22, 'poison'); P.hurtT = 0;
          ui.hud.alert(`The ${f.name} made you sick`, true, 2200);
          this.addScore(100, P.pos.clone().add(V(0, 0.6, 0)), 'learned');
        }
      }
    }
    if (P.carry !== 'pellet') {
      const safe = this.bowls.find(b => b.tasted === 2);
      if (safe) this.spark.goTo(safe.pos.clone().add(V(0, 1.4, 0)));
      else this.spark.goTo(P.pos.clone().add(V(0, 1.6, 0)));
    }
    for (const b of this.bowls) b.pel.material.color.set(FOOD[b.food].col);
  }

  // ---------- chapter III ----------
  stormUpdate(dt, t) {
    const P = this.player;
    if (this.state === 'play') {
      // the water comes up through the floor; the old nest goes under at about three minutes
      this.waterY = Math.min(0.42, this.waterY + dt * 0.0025 + (this.waterY > 0.1 ? dt * 0.0006 : 0));
      const flood = clamp((this.waterY + 0.2) / 0.44, 0, 1);
      if (this.pups.some(p => p.at !== 'loft')) ui.hud.meter2(flood, flood > 0.75 ? 'The nest is flooding' : 'Water at the nest');
      else ui.hud.meter2(null);
      if (this.waterY >= 0.24 && this.pups.some(p => p.at === 'nest')) {
        this.state = 'fail';
        this.onFail?.('The water reached the nest first. Carry one at a time, straight up the sacks, crates and barrel to the loft. Hold Q to see the way.', 'Flooded');
      }
    }
    this.water.position.y = this.waterY;
    this.water.material.opacity = 0.42 + clamp(this.waterY + 0.2, 0, 0.3);
    // leaks
    for (const l of this.leaks) if (Math.random() < dt * 9) this.drips.emit(l.clone().add(V((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3)), 1, 0.1, 0.45, 0.1, undefined, 0.2, V(0, -2, 0));
    if (Math.random() < dt * 1.5) audio.drip(0.6);
    // lightning
    this.nextBolt -= dt;
    if (this.nextBolt <= 0) {
      this.nextBolt = 5 + Math.random() * 5;
      this.flash = 1;
      this.engine.grade.uniforms.uFlash.value = 0.35;
      this.later(0.8 + Math.random() * 1.2, () => audio.thunder());
    }
    this.flash = Math.max(0, this.flash - dt * 2.2);
    const f = this.flash > 0.6 ? 1 : this.flash > 0.4 ? 0.2 : this.flash > 0.2 ? 0.8 : this.flash;
    this.hemi.intensity = 1.05 + f * 1.2;
    this.bolt.intensity = f * 2.4;
    this.sun.intensity = 0.95 + f * 4;
    this.gapMat.color.setRGB(0.35 + f * 0.6, 0.42 + f * 0.55, 0.56 + f * 0.44);
  }

  pupsUpdate(dt, t) {
    const P = this.player;
    for (const p of this.pups) if (p.m.visible) { p.m.rotation.y = Math.sin(t * 3 + p.i) * 0.4; p.m.position.y += Math.sin(t * 9 + p.i * 2) * 0.0008; }
    if (this.state !== 'play') return;
    if (!P.carry) { const p = this.pups.find(p => p.at === 'nest'); if (p) this.spark.goTo(p.m.position.clone().add(V(0, 1, 0))); }
    else this.spark.goTo(LOFT_NEST.clone().add(V(0, 1.1, 0)));
    if (Math.random() < dt * 0.4 && this.pups.some(p => p.at === 'nest')) audio.squeak();
  }

  foxUpdate(dt, t) {
    const F = this.fox, P = this.player;
    if (F.mode === 'off') return;
    F.t += dt; F.cd = Math.max(0, F.cd - dt);
    const toP = P.pos.clone().sub(F.pos).setY(0), dP = toP.length();
    const reach = P.pos.y < 1.05 && !this.inPipe(P.pos);
    const loud = (this.noise || 0) > 0.3 || (this.noiseBurst || 0) > 0.2;
    this.noiseBurst = 0;
    const seen = (this.flash > 0.3 && dP < 9) || dP < 2.6;
    let speed = 2.3;
    if (F.mode === 'patrol') {
      const w = FOX_PATH[F.way % FOX_PATH.length];
      F.target.copy(w);
      if (F.pos.distanceTo(w) < 0.8) F.way++;
      if (((loud && dP < 10) || seen) && reach && F.cd <= 0) { F.mode = 'chase'; F.t = 0; audio.growl(0.14); ui.hud.toast('It has your scent', 1400); }
      if (Math.random() < dt * 0.3) F.sniff = 1;
    } else if (F.mode === 'chase') {
      F.target.copy(P.pos).setY(0);
      speed = 4.6;
      if (!reach) { F.mode = 'wait'; F.t = 0; audio.growl(0.08); }
      else if (dP < 0.62 && F.cd <= 0) { F.mode = 'snap'; F.t = 0; }
      if (F.t > 7) { F.mode = 'patrol'; F.cd = 3; }
    } else if (F.mode === 'snap') {
      speed = 0; F.pounce = Math.min(1, F.t / 0.25);
      if (F.t > 0.22 && F.t - dt <= 0.22) { if (dP < 0.85 && reach) this.hurt(0.36, 'fox', F.pos); else { this.addScore(300, P.pos.clone().add(V(0, 0.6, 0)), 'slipped it'); } audio.growl(0.18); }
      if (F.t > 0.6) { F.mode = 'chase'; F.t = 0; F.cd = 0.9; F.pounce = 0; }
    } else if (F.mode === 'wait') {
      // you are up out of reach: it paces and stares, then gives up
      F.target.copy(P.pos).setY(0); speed = dP > 1.4 ? 1.6 : 0;
      F.look = 1;
      if (reach && P.pos.y < 0.7) { F.mode = 'chase'; F.t = 0; }
      if (F.t > 4.5) { F.mode = 'patrol'; F.cd = 4; F.look = 0; this.addScore(250, P.pos.clone().add(V(0, 0.6, 0)), 'out of reach'); }
    }
    const to = F.target.clone().sub(F.pos).setY(0), d = to.length();
    const wet = this.waterY > 0.02 ? 0.85 : 1;
    if (d > 0.1 && speed > 0) { to.multiplyScalar(1 / d); F.yaw = angleDamp(F.yaw, Math.atan2(-to.x, -to.z), 6, dt); const v = Math.min(speed * wet, d / dt); F.pos.addScaledVector(V(-Math.sin(F.yaw), 0, -Math.cos(F.yaw)), v * dt); F.k = damp(F.k, speed / 2.3, 5, dt); }
    else { F.k = damp(F.k, 0, 6, dt); if (F.mode === 'wait') F.yaw = angleDamp(F.yaw, Math.atan2(-toP.x, -toP.z), 6, dt); }
    // it walks round crates, not through them
    for (const b of SOLIDS) {
      if (b.y0 > 0.5 || b.kind === 'leg') continue;
      const cx = clamp(F.pos.x, b.minX, b.maxX), cz = clamp(F.pos.z, b.minZ, b.maxZ), dx = F.pos.x - cx, dz = F.pos.z - cz, dd = Math.hypot(dx, dz);
      if (dd < 0.5 && dd > 1e-5) { F.pos.x = cx + dx / dd * 0.5; F.pos.z = cz + dz / dd * 0.5; }
    }
    F.pos.x = clamp(F.pos.x, -HX + 0.5, HX - 0.5); F.pos.z = clamp(F.pos.z, -HZ + 0.5, HZ - 0.5);
    F.ph += F.k * 2.3 * dt * 4.2;
    F.sniff = Math.max(0, F.sniff - dt * 0.5);
    const yUp = Math.max(0, this.waterY - 0.05);
    F.obj.position.copy(F.pos).setY(0);
    F.obj.rotation.y = F.yaw;
    quadPose(F.bones, F.ph, F.k, t, { sniff: F.sniff, crouch: F.mode === 'wait' ? 0.2 : 0, pounce: F.pounce });
    if (F.mode === 'wait' && F.bones.head) F.bones.head.rotation.x -= 0.6;
    // eyeshine, the only part of it you see in the dark
    const head = F.bones.head ? F.bones.head.getWorldPosition(V()) : F.pos.clone().add(V(0, 0.8, 0));
    this.foxEyes.visible = true; this.foxEyes.position.copy(head).add(V(-Math.sin(F.yaw) * 0.32, 0.05, -Math.cos(F.yaw) * 0.32)); this.foxEyes.rotation.y = F.yaw;
    this.foxEyes.children.forEach(e => e.material.opacity = 0.5 + (F.mode === 'chase' ? 0.5 : 0));
    if (yUp > 0 && F.k > 0.3 && Math.random() < dt * 5) this.drips.emit(F.pos.clone().setY(this.waterY + 0.02), 3, 1.2, 0.35, 0.12);
    if (F.mode === 'chase' && Math.random() < dt * 2) audio.scurry(0.5);
  }
  inPipe(p) { return p.x > PIPE.x0 && p.x < PIPE.x1 && Math.abs(p.z - PIPE.z) < PIPE.r && p.y < 0.5; }

  async finale() {
    if (this.state !== 'play') return;
    this.state = 'final';
    ui.cine(true); ui.hud.prompt(null); ui.hud.meter2(null);
    this.addScore(2000, this.player.pos.clone().add(V(0, 1, 0)), 'all three dry');
    this.addScore(Math.round((0.24 - this.waterY) * 6000), this.player.pos.clone().add(V(0, 1.3, 0)), 'time to spare');
    this.fox.mode = 'off';
    audio.swell();
    this.later(2.2, async () => {
      await ui.fade(true);
      this.chapter = 3;
      this.setMood('dawn');
      this.water.position.y = 0.05; this.fox.obj.visible = false; this.foxEyes.visible = false;
      const P = this.player; P.pos.copy(LOFT_NEST).add(V(0.8, 0, 0.4)); P.vel.set(0, 0, 0); P.yaw = 2.2; P.recall = 0;
      this.setCarry(null);
      this.marks.forEach(m => m.on = false);
      this.finaleT = 0; this.camYaw = 2.6;
      ui.fade(false);
      await ui.card('', 'Harvest', 'The water went down by morning. The farmer would move the traps again, and buy new poison, and none of it would matter. You knew this place better than he did.');
      this.later(6, async () => {
        await ui.fade(true, true);
        ui.cine(false);
        this.state = 'done';
        this.onComplete?.();
      });
    });
  }

  // ---------- camera ----------
  updateCamera(dt) {
    const P = this.player;
    let dist = 1.12 + P.recall * 1.0, pitch = 0.24 + this.camPitch + P.recall * 0.32;
    let look = P.pos.clone().add(V(-Math.sin(this.camYaw) * 0.5, 0.2, -Math.cos(this.camYaw) * 0.5));
    if (this.state === 'final' || this.chapter === 3) {
      this.finaleT = (this.finaleT || 0) + dt;
      dist = 2.4 + this.finaleT * 0.6; pitch = 0.25 + this.finaleT * 0.04;
      this.camYaw += dt * 0.12;
      look = P.pos.clone().add(V(0, 0.3 + this.finaleT * 0.1, 0));
    }
    const off = V(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch));
    const base = P.pos.clone().add(V(0, 0.2, 0));
    // pull in so the camera never ends up inside a crate, a wall or under the loft floor
    let d = dist;
    for (let i = 1; i <= 12; i++) {
      const q = base.clone().addScaledVector(off, dist * i / 12);
      if (this.solidAt(q, 0.12)) { d = dist * (i - 1) / 12; break; }
    }
    d = Math.max(0.35, d);
    const want = base.clone().addScaledVector(off, d);
    want.x = clamp(want.x, -HX + 0.2, HX - 0.2); want.z = clamp(want.z, -HZ + 0.2, HZ - 0.2); want.y = clamp(want.y, 0.15, ROOF - 0.3);
    this.camera.position.lerp(want, 1 - Math.exp(-10 * dt));
    if (this.chapter === 0 && (this.owl.mode === 'drop')) look.lerp(this.owl.pos, 0.25);
    if (this.chapter === 2 && this.fox.mode === 'chase') look.lerp(this.fox.pos.clone().add(V(0, 0.4, 0)), 0.2);
    this.camLook.lerp(look, 1 - Math.exp(-12 * dt));
    this.camera.lookAt(this.camLook);
    const sp = Math.hypot(P.vel.x, P.vel.z);
    const fov = 62 + clamp(sp - 3.2, 0, 3) * 2.4;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }
  solidAt(q, pad) {
    if (q.x < -HX + pad || q.x > HX - pad || q.z < -HZ + pad || q.z > HZ - pad || q.y < 0.05) return true;
    return SOLIDS.some(b => q.x > b.minX - pad && q.x < b.maxX + pad && q.z > b.minZ - pad && q.z < b.maxZ + pad && q.y > b.y0 - pad && q.y < b.y1 + pad);
  }

  attract(dt, t) {
    const a = t * 0.05;
    this.camera.position.set(Math.sin(a) * 6, 1.6 + Math.sin(t * 0.2) * 0.3, 2 + Math.cos(a) * 5);
    this.camera.lookAt(0, 0.8, 0);
  }
}

// ---------- the trail you remember ----------
class Trail {
  constructor(max) {
    this.max = max; this.n = 0; this.last = null;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3); this.age = new Float32Array(max).fill(-1);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aT', new THREE.BufferAttribute(this.age, 1));
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uK: { value: 0 }, uNow: { value: 0 }, uMap: { value: glowTexture() } },
      vertexShader: `attribute float aT; uniform float uNow, uK; varying float vA; varying vec3 vC;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float age = uNow - aT;
          // fresh steps are warm and bright, old ones cool and faint
          vA = aT < 0.0 ? 0.0 : uK * mix(0.9, 0.3, clamp(age / 240.0, 0.0, 1.0)) * smoothstep(0.0, 1.5, age);
          vC = mix(vec3(1.0, 0.78, 0.42), vec3(0.45, 0.75, 1.0), clamp(age / 200.0, 0.0, 1.0));
          gl_PointSize = 70.0 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform sampler2D uMap; varying float vA; varying vec3 vC; void main(){ float a = texture2D(uMap, gl_PointCoord).a * vA; gl_FragColor = vec4(vC * a, a); }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = 9;
    this.t = 0;
  }
  clear() { this.age.fill(-1); this.n = 0; this.last = null; this.geo.attributes.aT.needsUpdate = true; }
  add(p) {
    if (this.last && this.last.distanceToSquared(p) < 0.35 * 0.35) return;
    this.last = (this.last || new THREE.Vector3()).copy(p);
    const i = this.n++ % this.max;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y + 0.04; this.pos[i * 3 + 2] = p.z;
    this.age[i] = this.t;
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.aT.needsUpdate = true;
  }
  update(k, t) { this.t = t; this.mat.uniforms.uNow.value = t; this.mat.uniforms.uK.value = k; this.points.visible = k > 0.01; }
}

// ---------- shapes and textures ----------
function makeTrap(S, hi) {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#7a5a3a', roughness: 0.8 });
  const steel = new THREE.MeshStandardMaterial({ color: '#9aa0a6', roughness: 0.3, metalness: 0.9 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.68), wood); base.position.y = 0.02; g.add(base);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.015, 0.16), new THREE.MeshStandardMaterial({ color: '#c9a35a', roughness: 0.4, metalness: 0.6 })); plate.position.set(0, 0.05, -0.12); g.add(plate);
  const bait = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshStandardMaterial({ color: '#f0d060', roughness: 0.5 })); bait.position.set(0, 0.07, -0.12); g.add(bait);
  const spring = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 6, 14), steel); spring.rotation.y = Math.PI / 2; spring.position.set(0, 0.07, 0.04); g.add(spring);
  // the killing bar, hinged across the middle
  const hinge = new THREE.Group(); hinge.position.set(0, 0.05, 0.04); g.add(hinge);
  const bar = new THREE.Group(); hinge.add(bar);
  const side = new THREE.BoxGeometry(0.014, 0.014, 0.3);
  const l = new THREE.Mesh(side, steel); l.position.set(0.14, 0, 0.15); bar.add(l);
  const r = l.clone(); r.position.x = -0.14; bar.add(r);
  const cross = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.014, 0.014), steel); cross.position.set(0, 0, 0.3); bar.add(cross);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.3), steel); arm.position.set(0, 0.02, -0.12); g.add(arm);
  g.traverse(o => { if (o.isMesh) { o.castShadow = hi; o.receiveShadow = true; } });
  S.add(g);
  return { g, bar: hinge, pos: new THREE.Vector3(), yaw: 0, on: false, sprung: false, flip: 0, known: false, mark: null };
}

function grainHeadGeometry() {
  // an ear of grain: a tapering spike of kernels on a short stalk
  const parts = [];
  const k = new THREE.SphereGeometry(0.03, 6, 4); k.scale(1, 1.6, 0.8);
  for (let i = 0; i < 16; i++) {
    const t = i / 16, a = i * 2.4;
    const g = k.clone(); const r = 0.025 * (1 - t * 0.5);
    g.rotateZ(Math.cos(a) * 0.4); g.translate(Math.cos(a) * r, 0.05 + t * 0.22, Math.sin(a) * r);
    parts.push(g);
  }
  const stalk = new THREE.CylinderGeometry(0.008, 0.01, 0.22, 5); stalk.translate(0, -0.06, 0);
  parts.push(stalk);
  const m = mergeGeometries(parts.map(p => p.index ? p.toNonIndexed() : p));
  m.translate(0, -0.08, 0);
  m.computeVertexNormals();
  return m;
}

function sackGeometry(seed) {
  // a full grain sack lying on its side: boxy, slumped at the shoulders,
  // gathered and tied at one end, with folds pulled across the cloth
  const g = new THREE.SphereGeometry(1, 36, 22);
  const p = g.attributes.position, n = makeNoise(31 + (seed | 0));
  const sq = v => Math.sign(v) * Math.pow(Math.abs(v), 0.55);
  for (let i = 0; i < p.count; i++) {
    let x = sq(p.getX(i)), y = sq(p.getY(i)), z = sq(p.getZ(i));
    // the belly sags: top drops toward the ends, the base sits flat
    if (y > 0) y *= 0.86 - 0.22 * x * x;
    else y = Math.max(y * 0.8, -0.66);
    // the tied end gathers in and pokes out a little
    const f = clamp((x - 0.62) / 0.38, 0, 1), ff = f * f * (3 - 2 * f);
    y = y * (1 - 0.62 * ff) + ff * 0.08; z *= 1 - 0.62 * ff; x += ff * 0.12;
    // the other end is folded flat with corners
    if (x < -0.7) { z *= 1 + (-0.7 - x) * 0.5; y *= 1 - (-0.7 - x) * 0.9; }
    // folds run diagonally across the cloth, deeper near the gathered end
    const fold = Math.sin(x * 9 + z * 3 + n.n2(x * 2, z * 2 + seed) * 3) * (0.012 + ff * 0.05) * (1 - Math.abs(y));
    const lump = n.n2(x * 2.4 + z * 1.3, y * 2.2 + seed * 0.1) * 0.05;
    const s = 1 + lump;
    p.setXYZ(i, x * s, y * s + fold, z * s + fold * 0.6);
  }
  g.computeVertexNormals();
  return g;
}

const _tieMat = new THREE.MeshStandardMaterial({ color: '#6b5232', roughness: 0.95 });
function sackTie(sackMat) {
  const g = new THREE.Group();
  const knot = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.05, 6, 14), _tieMat);
  knot.rotation.y = Math.PI / 2; knot.position.set(1.0, 0.08, 0); g.add(knot);
  const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.28, 9, 1, true), sackMat);
  tuft.rotation.z = Math.PI / 2; tuft.position.set(1.22, 0.1, 0); g.add(tuft);
  return g;
}

class RoundBox extends THREE.BoxGeometry {
  constructor(w, h, d, r) {
    super(w, h, d, 6, 4, 6);
    const p = this.attributes.position, v = new THREE.Vector3();
    const hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const c = new THREE.Vector3(clamp(v.x, -hx, hx), clamp(v.y, -hy, hy), clamp(v.z, -hz, hz));
      const o = v.clone().sub(c); if (o.lengthSq() > 1e-8) o.setLength(r);
      v.copy(c).add(o);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    this.computeVertexNormals();
  }
}

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }

function plankTexture(base, w, h, boards, seed) {
  const [c, g] = canvas(w, h);
  const R = rng(seed), col = new THREE.Color(base);
  const bh = h / boards;
  for (let i = 0; i < boards; i++) {
    const t = col.clone().offsetHSL((R() - 0.5) * 0.02, (R() - 0.5) * 0.08, (R() - 0.5) * 0.08);
    g.fillStyle = '#' + t.getHexString(); g.fillRect(0, i * bh, w, bh);
    // grain lines run along the board
    for (let k = 0; k < 26; k++) {
      const y = i * bh + R() * bh, a = 0.04 + R() * 0.08;
      g.strokeStyle = R() < 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,230,200,${a * 0.6})`;
      g.lineWidth = 0.6 + R() * 1.4;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x * 0.01 + k) * 2 + (R() - 0.5) * 1.5);
      g.stroke();
    }
    // a knot or two
    for (let k = 0; k < 2; k++) if (R() < 0.6) { const x = R() * w, y = i * bh + bh * (0.3 + R() * 0.4); const r = 4 + R() * 7; g.fillStyle = 'rgba(40,22,10,0.45)'; g.beginPath(); g.ellipse(x, y, r * 1.6, r, 0, 0, 6.28); g.fill(); g.strokeStyle = 'rgba(30,16,8,0.35)'; g.beginPath(); g.ellipse(x, y, r * 2.6, r * 1.6, 0, 0, 6.28); g.stroke(); }
    // the dark seam between boards, and nail heads
    g.fillStyle = 'rgba(15,8,4,0.85)'; g.fillRect(0, i * bh, w, 2);
    for (let x = w * 0.1; x < w; x += w * 0.45) { g.fillStyle = 'rgba(30,30,32,0.9)'; g.beginPath(); g.arc(x + R() * 6, i * bh + bh * 0.5, 2.2, 0, 6.28); g.fill(); }
    // butt joints
    if (R() < 0.7) { const x = R() * w; g.fillStyle = 'rgba(15,8,4,0.7)'; g.fillRect(x, i * bh, 2, bh); }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function burlapTexture() {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#b89a6e'; g.fillRect(0, 0, 256, 256);
  const R = rng(3);
  for (let y = 0; y < 256; y += 4) { g.fillStyle = `rgba(60,40,20,${0.12 + R() * 0.1})`; g.fillRect(0, y, 256, 1.6); }
  for (let x = 0; x < 256; x += 4) { g.fillStyle = `rgba(255,240,210,${0.05 + R() * 0.06})`; g.fillRect(x, 0, 1.6, 256); }
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(40,25,10,${R() * 0.08})`; g.fillRect(R() * 256, R() * 256, 1 + R() * 6, 1); }
  // a faded stencil band
  g.fillStyle = 'rgba(90,40,30,0.25)'; g.fillRect(0, 110, 256, 10); g.fillRect(0, 136, 256, 4);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(2, 2);
  return t;
}

function hayTexture() {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#b8964e'; g.fillRect(0, 0, 256, 256);
  const R = rng(17);
  for (let i = 0; i < 900; i++) {
    const x = R() * 256, y = R() * 256, a = (R() - 0.5) * 0.9, l = 8 + R() * 26;
    g.strokeStyle = R() < 0.5 ? `rgba(240,210,130,${0.3 + R() * 0.4})` : `rgba(90,60,20,${0.2 + R() * 0.3})`;
    g.lineWidth = 0.8 + R() * 1.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// small marker icons drawn with paths: a ring with a symbol inside
function iconTexture(kind) {
  const [c, g] = canvas(128, 128);
  const col = { trap: '#ff7a4a', food: '#ffcf6a', safe: '#9fe07a', bad: '#ff5a5a', home: '#ffe2b8', moved: '#c8c2b8' }[kind];
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.fillStyle = 'rgba(14,10,8,0.55)'; g.beginPath(); g.arc(64, 64, 50, 0, 6.28); g.fill();
  g.strokeStyle = col; g.lineWidth = 7; g.beginPath(); g.arc(64, 64, 48, 0, 6.28); g.stroke();
  g.lineWidth = 9;
  if (kind === 'trap' || kind === 'bad') { g.beginPath(); g.moveTo(44, 44); g.lineTo(84, 84); g.moveTo(84, 44); g.lineTo(44, 84); g.stroke(); }
  else if (kind === 'safe') { g.beginPath(); g.moveTo(42, 66); g.lineTo(58, 82); g.lineTo(88, 48); g.stroke(); }
  else if (kind === 'food') { g.fillStyle = col; g.beginPath(); g.ellipse(64, 64, 12, 20, 0.4, 0, 6.28); g.fill(); }
  else if (kind === 'home') { g.beginPath(); g.moveTo(42, 68); g.lineTo(64, 44); g.lineTo(86, 68); g.moveTo(50, 62); g.lineTo(50, 86); g.lineTo(78, 86); g.lineTo(78, 62); g.stroke(); }
  else if (kind === 'moved') { g.setLineDash([8, 10]); g.lineWidth = 6; g.beginPath(); g.moveTo(46, 46); g.lineTo(82, 82); g.moveTo(82, 46); g.lineTo(46, 82); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function rayMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uA: { value: 0.2 }, uC: { value: new THREE.Color('#b8ccff') }, uTime: shared.uTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uA, uTime; uniform vec3 uC; varying vec2 vUv;
      void main(){
        float edge = smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x);
        float along = smoothstep(0.0, 0.25, vUv.y) * (0.35 + 0.65 * vUv.y);
        float dust = 0.85 + 0.15 * sin(vUv.y * 40.0 + uTime * 0.6) * sin(vUv.x * 23.0 - uTime * 0.3);
        float a = edge * along * dust * uA;
        gl_FragColor = vec4(uC * a, a);
      }`,
  });
}
