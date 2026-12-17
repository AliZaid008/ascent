import * as THREE from 'three';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, quadRig, quadPose, lizardRig, lizardPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addSway, addCaustics, shared, glowTexture, ease } from '../core/util.js';
import { Motes, Bursts, skyDome, godRays } from '../world/underwater.js';
import { Spark } from '../world/spark.js';
import { trunkGeometry, leafClump, fernGeometry, palmTree } from './canopy.js';

export const meta = {
  id: 'jaguar', num: 11, name: 'Jaguar', place: 'The Flooded Forest', move: 'Stalk', gift: 'Patience',
  text: 'The forest floods for half the year. Swim, stalk from the shadows and wait for the one moment that counts.',
  blurb: 'Most of a hunt is waiting.',
  par: 360, scoreFor3: 26000,
  controls: [['W / S', 'Walk, back off'], ['Mouse', 'Steer and look (click to lock)'], ['A+D', 'Turn without the mouse'], ['Shift', 'Run'], ['Q (hold)', 'Stalk, low and slow'], ['Space', 'Pounce, climb, drop'], ['A / D', 'Hold on in a struggle']],
  grade: { lift: [0.0, 0.012, 0.006], gain: [1.0, 1.03, 0.96], sat: 1.06, contrast: 1.12, vignette: 0.48, warp: 0, bloom: [0.45, 0.6, 0.85], exposure: 1.0, tilt: 0.55 },
};

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const nz = makeNoise(23);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const AREA = 80;
const SWIM_Y = -0.5;           // a swimming jaguar's feet; the back stays dry
const LEN = 2.0;

// ---------- the map ----------
const START = { x: -52, z: -6 };
const MEADOWS = [{ x: -22, z: 8, r: 11 }, { x: 18, z: 26, r: 10 }, { x: -2, z: 44, r: 9 }];
const BANKS = [{ x: 30, z: -16, face: -2.2 }, { x: 52, z: 10, face: 2.6 }, { x: 10, z: -42, face: 0.6 }];
const ISLE = { x: -30, z: -36, r: 17 };
const LICK = { x: -30, z: -38 };
// the game trail across the island to the clay lick
const TRAIL = [V(-10, 0, -26), V(-16, 0, -30), V(-21, 0, -33), V(-25.5, 0, -36), V(-30, 0, -38)];
const LEAVE = [V(-30, 0, -38), V(-35, 0, -42), V(-40, 0, -48), V(-44, 0, -56)];
// the two trees that lean over the trail, and the places a jaguar can lie on them
const TREES = [
  { base: V(-17, 0, -36.5), perches: [V(-18, 3.4, -31.6), V(-21.4, 3.9, -33.6)] },
  { base: V(-28.5, 0, -32.5), perches: [V(-26, 3.6, -36.4), V(-29.6, 4.1, -37.4)] },
];
const SUNS = [
  { x: -46, z: -4, r: 3.2 }, { x: -36, z: 2, r: 2.6 }, { x: -24, z: 4, r: 3.4 }, { x: -16, z: 12, r: 3 }, { x: -28, z: 14, r: 2.6 }, { x: -12, z: 2, r: 2.4 },
  { x: 14, z: 22, r: 3 }, { x: 24, z: 30, r: 2.8 }, { x: 6, z: 18, r: 2.4 }, { x: 2, z: 40, r: 3 },
  { x: 24, z: -10, r: 3 }, { x: 36, z: -22, r: 2.8 }, { x: 40, z: 2, r: 3.2 }, { x: 18, z: -30, r: 3 }, { x: 4, z: -34, r: 2.6 }, { x: 46, z: 16, r: 2.4 },
  { x: -24, z: -40, r: 2.6 }, { x: -18, z: -28, r: 2.2 },
];

export function H(x, z) {
  let h = -1.05 + nz.fbm(x * 0.03, z * 0.03, 3) * 0.7;
  // ridges of higher ground through the forest
  h += sstep(0.15, 0.5, nz.n2(x * 0.018 + 4, z * 0.018 - 2)) * 1.1;
  // where the hunt starts: a dry knoll
  h = Math.max(h, lerp(-2, 0.6, sstep(10, 3, Math.hypot(x - START.x, z - START.z))));
  // meadows of floating grass: shallow, wading water
  for (const m of MEADOWS) { const d = Math.hypot(x - m.x, z - m.z); if (d < m.r + 6) h = lerp(-0.32 + nz.n2(x * 0.2, z * 0.2) * 0.08, h, sstep(m.r - 2, m.r + 6, d)); }
  // sandbanks where caimans lie in the sun
  for (const b of BANKS) { const d = Math.hypot(x - b.x, z - b.z); if (d < 8) h = Math.max(h, lerp(0.35, -1.2, sstep(2.5, 7.5, d))); }
  // the island with the clay lick
  const di = Math.hypot(x - ISLE.x, (z - ISLE.z) * 1.15);
  if (di < ISLE.r + 8) h = Math.max(h, lerp(0.55 + nz.n2(x * 0.1, z * 0.1) * 0.25, -1.2, sstep(ISLE.r - 4, ISLE.r + 8, di)));
  return h;
}

const jagRig = quadRig({ hips: [0.33, 0.17], chest: [0.34, -0.2], neck: [0.38, -0.33], head: [0.41, -0.42], tail: [0.33, 0.27], tail2: [0.22, 0.38], legX: 0.06, belly: 0.28, knee: 0.15, front: -0.26, back: 0.19, headCut: -0.36, neckCut: -0.3, tailCut: 0.25 });
const deerRig = quadRig({ hips: [0.52, 0.33], chest: [0.52, -0.1], neck: [0.6, -0.22], head: [0.72, -0.38], tail: [0.53, 0.47], tail2: [0.5, 0.5], legX: 0.06, belly: 0.38, knee: 0.2, front: -0.14, back: 0.37, headCut: -0.3, neckCut: -0.2, tailCut: 0.47 });
const pigRig = quadRig({ hips: [0.3, 0.3], chest: [0.3, -0.08], neck: [0.3, -0.2], head: [0.3, -0.33], tail: [0.33, 0.45], tail2: [0.33, 0.49], legX: 0.06, belly: 0.15, knee: 0.08, front: -0.09, back: 0.37, headCut: -0.25, neckCut: -0.18, tailCut: 0.44 });
const tapirRig = quadRig({ hips: [0.33, 0.3], chest: [0.33, -0.1], neck: [0.36, -0.25], head: [0.33, -0.38], tail: [0.38, 0.45], tail2: [0.37, 0.49], legX: 0.07, belly: 0.17, knee: 0.09, front: -0.12, back: 0.39, headCut: -0.3, neckCut: -0.22, tailCut: 0.45 });

export class Flooded extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'jungle'; this.musicRoot = 87; this.timers = []; }

  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    this.hi = hi;
    const S = this.scene, R = rng(11);
    this.fogLin = new THREE.Fog('#a9b8a0', 18, 120); S.fog = this.fogLin;
    this.hemi = new THREE.HemisphereLight('#d6e6cf', '#3c3a22', 0.8); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffe6b8', 2.6); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -30; c.right = 30; c.top = 30; c.bottom = -30; c.near = 1; c.far = 200;
      this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.05;
    }
    this.moonFill = new THREE.PointLight('#bcd0ff', 0, 10, 1.5); S.add(this.moonFill);
    this.sky = skyDome('#7aa4b6', '#e4e6d2'); this.sky.visible = true; S.add(this.sky);

    // ---------- ground under the flood ----------
    {
      const g = new THREE.PlaneGeometry(AREA * 2, AREA * 2, hi ? 260 : 180, hi ? 260 : 180); g.rotateX(-Math.PI / 2);
      const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
      const silt = new THREE.Color('#5a4a30'), mud = new THREE.Color('#3e3020'), litter = new THREE.Color('#5c4428'), moss = new THREE.Color('#4a5a24'), sand = new THREE.Color('#c2a274'), clay = new THREE.Color('#a4583a');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), h = H(x, z);
        p.setY(i, h);
        if (h < -0.15) c.copy(silt).lerp(mud, clamp(nz.n2(x * 0.2, z * 0.2) * 0.6 + 0.3, 0, 1));
        else { c.copy(mud).lerp(litter, sstep(-0.15, 0.4, h)); c.lerp(moss, clamp(nz.n2(x * 0.07, z * 0.07) + 0.1, 0, 0.6)); }
        for (const b of BANKS) { const d = Math.hypot(x - b.x, z - b.z); if (d < 7) c.lerp(sand, sstep(7, 3, d)); }
        const dl = Math.hypot(x - LICK.x, z - LICK.z); if (dl < 6) c.lerp(clay, sstep(6, 2, dl) * 0.9);
        c.multiplyScalar(0.88 + nz.n2(x * 0.9, z * 0.9) * 0.14);
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeVertexNormals();
      this.ground = new THREE.Mesh(g, addCaustics(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), { strength: 0.4, scale: 0.45, surface: 6, maxY: -0.2 }));
      this.ground.receiveShadow = true; S.add(this.ground);
    }
    this.water = makeFloodWater(); S.add(this.water); this.wu = this.water.material.uniforms; this.ripN = 0;
    progress(0.12);

    // ---------- the forest standing in the water ----------
    const D = new THREE.Object3D(), tint = new THREE.Color();
    this.trunks = [];
    {
      const n = hi ? 240 : 150;
      const trunkM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
      const leafM = addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }), 0.1, 0.5, 0.04);
      const trunks = new THREE.InstancedMesh(trunkGeometry(), trunkM, n), leaves = new THREE.InstancedMesh(leafClump(), leafM, n * 5);
      let k = 0, kl = 0;
      const clear = (x, z) => SUNS.some(s => Math.hypot(x - s.x, z - s.z) < s.r + 1.2) || MEADOWS.some(m => Math.hypot(x - m.x, z - m.z) < m.r - 2) || BANKS.some(b => Math.hypot(x - b.x, z - b.z) < 6) || Math.hypot(x - LICK.x, z - LICK.z) < 6 || Math.hypot(x - START.x, z - START.z) < 4 || TRAIL.some(p => Math.hypot(x - p.x, z - p.z) < 2.6) || TREES.some(t => Math.hypot(x - t.base.x, z - t.base.z) < 4);
      for (let tries = 0; k < n && tries < n * 8; tries++) {
        const x = (R() - 0.5) * AREA * 1.9, z = (R() - 0.5) * AREA * 1.9;
        if (clear(x, z)) continue;
        if (this.trunks.some(t => Math.hypot(x - t.x, z - t.z) < t.r + 2.4)) continue;
        const r = 0.45 + Math.pow(R(), 2) * 1.1, h = 16 + R() * 14;
        // a dark water line on every trunk where the flood sits half the year
        D.position.set(x, H(x, z) - 0.3, z); D.rotation.set((R() - 0.5) * 0.06, R() * 6.28, (R() - 0.5) * 0.06); D.scale.set(r, h, r); D.updateMatrix();
        trunks.setMatrixAt(k, D.matrix); trunks.setColorAt(k, tint.setHSL(0.09, 0.1 + R() * 0.08, 0.7 + R() * 0.3));
        this.trunks.push({ x, z, r: r * 0.9 });
        const cl = 3 + (R() * 3 | 0);
        for (let j = 0; j < cl && kl < n * 5; j++) {
          const s = 4 + R() * 4;
          D.position.set(x + (R() - 0.5) * s * 1.6, D.position.y + h * (0.82 + R() * 0.25), z + (R() - 0.5) * s * 1.6);
          D.position.y = H(x, z) + h * (0.8 + R() * 0.25);
          D.rotation.set(R(), R() * 6, R()); D.scale.set(s, s * (0.5 + R() * 0.2), s); D.updateMatrix();
          leaves.setMatrixAt(kl, D.matrix); leaves.setColorAt(kl, tint.setHSL(0.25 + R() * 0.06, 0.34, 0.55 + R() * 0.3)); kl++;
        }
        k++;
      }
      trunks.count = k; leaves.count = kl;
      trunks.castShadow = leaves.castShadow = hi; trunks.receiveShadow = true;
      S.add(trunks, leaves);
      // palms and understorey poking out of the flood
      for (let i = 0; i < (hi ? 40 : 24); i++) {
        const x = (R() - 0.5) * AREA * 1.8, z = (R() - 0.5) * AREA * 1.8;
        if (clear(x, z)) continue;
        const pt = palmTree(5 + R() * 5, R); pt.position.set(x, H(x, z) - 0.2, z); pt.rotation.y = R() * 6.28; pt.scale.setScalar(0.7 + R() * 0.4); S.add(pt);
      }
      // ferns on dry ground
      const fn = hi ? 1100 : 600;
      const ferns = new THREE.InstancedMesh(fernGeometry(), addSway(new THREE.MeshStandardMaterial({ vertexColors: true, color: '#5c8432', roughness: 0.8, side: THREE.DoubleSide }), 0.16, 1.1, 0.6), fn);
      let kf = 0;
      for (let tries = 0; kf < fn && tries < fn * 6; tries++) {
        const x = (R() - 0.5) * AREA * 1.9, z = (R() - 0.5) * AREA * 1.9, y = H(x, z);
        if (y < 0.08 || Math.hypot(x - LICK.x, z - LICK.z) < 5 || Math.hypot(x - START.x, z - START.z) < 6 || BANKS.some(b => Math.hypot(x - b.x, z - b.z) < 7.5) || TRAIL.some(p => Math.hypot(x - p.x, z - p.z) < 4.5) || TREES.some(T => Math.hypot(x - T.base.x, z - T.base.z) < 3)) continue;
        D.position.set(x, y, z); D.rotation.set(0, R() * 6.28, 0); D.scale.setScalar(0.8 + R() * 1.3); D.updateMatrix();
        ferns.setMatrixAt(kf, D.matrix); ferns.setColorAt(kf, tint.setHSL(0.22 + R() * 0.07, 0.45, 0.5 + R() * 0.35)); kf++;
      }
      ferns.count = kf; S.add(ferns);
      // lianas hanging into the water
      const lianaM = new THREE.MeshStandardMaterial({ color: '#4c4a2a', roughness: 0.9 });
      for (let i = 0; i < (hi ? 70 : 40); i++) {
        const t = this.trunks[(R() * this.trunks.length) | 0]; if (!t) break;
        const a = R() * 6.28, top = V(t.x + Math.cos(a) * 3, 15 + R() * 6, t.z + Math.sin(a) * 3);
        const bot = V(top.x + (R() - 0.5) * 2, Math.max(H(top.x, top.z), -0.2) + R() * 1.2, top.z + (R() - 0.5) * 2);
        const c = new THREE.QuadraticBezierCurve3(top, top.clone().lerp(bot, 0.5).add(V((R() - 0.5) * 2, 0, (R() - 0.5) * 2)), bot);
        const m = new THREE.Mesh(new THREE.TubeGeometry(c, 10, 0.035 + R() * 0.03, 4), lianaM); S.add(m);
      }
    }
    progress(0.3);

    // ---------- light through the canopy ----------
    {
      this.shafts = godRays(SUNS.length, { x0: 0, x1: 1, z0: 0, z1: 1 }, 26, '#fff2d0');
      const inst = this.shafts;
      SUNS.forEach((s, i) => { D.position.set(s.x - 6, 26, s.z - 4); D.rotation.set(0.24, R() * Math.PI, 0.12); D.scale.set(s.r * 2.2, 34, 1); D.updateMatrix(); inst.setMatrixAt(i, D.matrix); });
      inst.instanceMatrix.needsUpdate = true; S.add(this.shafts);
      const pool = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: glowTexture(), color: '#fff0c8', transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: true }), SUNS.length);
      SUNS.forEach((s, i) => { D.position.set(s.x, Math.max(H(s.x, s.z), 0) + 0.04, s.z); D.rotation.set(0, 0, 0); D.scale.set(s.r * 1.25, 1, s.r * 1.25); D.updateMatrix(); pool.setMatrixAt(i, D.matrix); });
      pool.renderOrder = 3; this.pools = pool; S.add(pool);
    }

    // ---------- floating meadows, sandbanks, the island ----------
    {
      const blade = new THREE.PlaneGeometry(0.06, 0.7, 1, 2); blade.translate(0, 0.35, 0);
      const bp = blade.attributes.position; for (let i = 0; i < bp.count; i++) bp.setZ(i, bp.getY(i) * bp.getY(i) * 0.3);
      const gn = hi ? 9000 : 5000;
      const grass = new THREE.InstancedMesh(blade, addSway(new THREE.MeshStandardMaterial({ color: '#8aa848', roughness: 0.8, side: THREE.DoubleSide }), 0.12, 1.4, 0.9), gn);
      let kg = 0;
      for (let tries = 0; kg < gn && tries < gn * 3; tries++) {
        const m = MEADOWS[(R() * MEADOWS.length) | 0], a = R() * 6.28, d = Math.sqrt(R()) * (m.r + 3);
        const x = m.x + Math.cos(a) * d, z = m.z + Math.sin(a) * d;
        if (nz.n2(x * 0.25, z * 0.25) < -0.25) continue;
        D.position.set(x, Math.max(H(x, z), -0.05), z); D.rotation.set((R() - 0.5) * 0.4, R() * 6.28, 0); D.scale.set(1, 0.6 + R() * 0.9, 1); D.updateMatrix();
        grass.setMatrixAt(kg, D.matrix); grass.setColorAt(kg, tint.setHSL(0.18 + R() * 0.07, 0.5, 0.45 + R() * 0.3)); kg++;
      }
      grass.count = kg; S.add(grass);
      // fallen logs, mossy, half sunk
      const logM = new THREE.MeshStandardMaterial({ color: '#4e4232', roughness: 0.9 });
      for (let i = 0; i < 18; i++) {
        const x = (R() - 0.5) * AREA * 1.6, z = (R() - 0.5) * AREA * 1.6;
        if (Math.hypot(x - LICK.x, z - LICK.z) < 8) continue;
        const L = 4 + R() * 6, m = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, L, 9), logM);
        m.rotation.set(0, R() * 6, Math.PI / 2); m.rotation.order = 'YXZ'; m.position.set(x, Math.max(H(x, z), -0.25) + 0.1, z); m.castShadow = hi; S.add(m);
      }
      // the clay lick: wet red clay scraped bare
      const lick = new THREE.Mesh(new THREE.CircleGeometry(4.5, 32).rotateX(-Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: '#8e4a30', roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.4 }));
      lick.position.set(LICK.x, H(LICK.x, LICK.z) + 0.03, LICK.z); lick.scale.set(1, 1, 0.75); lick.receiveShadow = true; S.add(lick);
      // the trail, trodden into the litter
      const pts = TRAIL.map(p => V(p.x, H(p.x, p.z) + 0.04, p.z));
      const curve = new THREE.CatmullRomCurve3(pts);
      const tg = new THREE.TubeGeometry(curve, 60, 0.9, 5, false); tg.scale(1, 0.04, 1);
      const trail = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ color: '#3a2a1c', roughness: 1 })); trail.position.y = 0; trail.receiveShadow = true;
      // flatten it onto the ground
      const tp = tg.attributes.position; for (let i = 0; i < tp.count; i++) { const x = tp.getX(i), z = tp.getZ(i); tp.setY(i, H(x, z) + 0.035); }
      S.add(trail);
      this.trailCurve = new THREE.CatmullRomCurve3(TRAIL.map(p => V(p.x, 0, p.z)));
      this.leaveCurve = new THREE.CatmullRomCurve3(LEAVE.map(p => V(p.x, 0, p.z)));
      // the two leaning trees with limbs reaching over the trail
      const barkM = new THREE.MeshStandardMaterial({ color: '#5e4c3a', roughness: 0.9 });
      const leafM = addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }), 0.1, 0.5, 0.04);
      for (const T of TREES) {
        const by = H(T.base.x, T.base.z);
        const top = V(T.base.x, by + 9, T.base.z);
        const trunk = new THREE.Mesh(trunkGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })); trunk.position.set(T.base.x, by - 0.2, T.base.z); trunk.scale.set(0.8, 18, 0.8); trunk.castShadow = hi; S.add(trunk);
        let prev = V(T.base.x, by + 3.0, T.base.z);
        for (const p of T.perches) {
          const c = new THREE.QuadraticBezierCurve3(prev.clone(), prev.clone().lerp(p, 0.5).add(V(0, 0.5, 0)), p.clone().add(p.clone().sub(prev).setY(0).normalize().multiplyScalar(1.6)));
          const limb = new THREE.Mesh(new THREE.TubeGeometry(c, 14, 0.32, 8), barkM); limb.castShadow = hi; limb.receiveShadow = true; S.add(limb);
          prev = p.clone();
        }
        for (let j = 0; j < 4; j++) { const l = new THREE.Mesh(leafClump(), leafM); l.position.copy(top).add(V((R() - 0.5) * 6, 6 + R() * 4, (R() - 0.5) * 6)); l.scale.setScalar(4 + R() * 2); l.castShadow = hi; S.add(l); }
        this.trunks.push({ x: T.base.x, z: T.base.z, r: 0.8 });
      }
    }
    progress(0.42);

    // ---------- you ----------
    const jagMat = m => {
      if (m.name === 'fulvo') m.color.set('#cf9446');
      if (m.name === 'olho') { m.color.set('#c8a238'); m.emissive = new THREE.Color('#4a3a08'); m.emissiveIntensity = 0.5; }
      m.roughness = 0.6; addRim(m, '#fff0d0', 0.25);
    };
    const A = await instance('onca_pintada', { length: LEN, groundY: 0, roughness: 0.6, sheen: 0.4, material: jagMat });
    const rig = autoRig(A.root, jagRig);
    A.root.traverse(o => { if (o.isMesh) o.castShadow = true; });
    const holder = new THREE.Group(); holder.add(A.obj);
    const obj = new THREE.Group(); obj.add(holder); S.add(obj);
    this.player = { obj, holder, bones: rig.bones, pos: V(), vel: V(), yaw: 0, ph: 0, hp: 1, state: 'land', crouch: 0, pounce: 0, leap: null, perch: -1, climb: null, stumble: 0, look: 0 };
    progress(0.5);

    // ---------- the animals ----------
    const makeQuad = async (name, len, spec, mat) => {
      const A = await instance(name, { length: len, groundY: 0, roughness: 0.75, material: m => { addRim(m, '#fff4e0', 0.18); mat?.(m); } });
      const r = autoRig(A.root, spec);
      A.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      const holder = new THREE.Group(); holder.add(A.obj);
      const obj = new THREE.Group(); obj.add(holder); S.add(obj); obj.visible = false;
      const mark = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffd28a', transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false }));
      mark.position.y = len * 0.72; mark.scale.setScalar(0.5); obj.add(mark);
      return { obj, holder, bones: r.bones, mark, len, pos: V(), vel: V(), yaw: 0, ph: R() * 6, aware: 0, mode: 'off', t: R() * 5, head: 0, graze: 0, sniff: 0, look: 0, speed: 0 };
    };
    this.deer = [];
    for (let i = 0; i < 5; i++) this.deer.push(await makeQuad('cervo_do_pantanal', 2.0 + R() * 0.25, deerRig, m => { if (m.name === 'mamiferos_gerais_veado') m.color.offsetHSL(0, 0, (R() - 0.5) * 0.08); }));
    progress(0.6);
    this.pigs = [];
    for (let i = 0; i < 6; i++) this.pigs.push(await makeQuad('queixada', 1.2 + R() * 0.15, pigRig));
    this.tapir = await makeQuad('anta', 2.3, tapirRig);
    progress(0.7);
    // howler monkeys keeping watch from the treetops
    this.sentinels = [];
    const SENT = [{ x: 24, z: -6, base: 3.0 }, { x: 38, z: -30, base: 1.2 }, { x: 42, z: 20, base: -2.0 }, { x: 18, z: -34, base: 0.2 }, { x: 4, z: -26, base: -0.9 }];
    for (const s of SENT) {
      const A = await instance('guariba', { length: 1.0, material: m => addRim(m, '#ffe8c8', 0.25) });
      const obj = new THREE.Group(); obj.add(A.obj); A.obj.rotation.x = -0.9; A.obj.position.set(0, 0.25, 0.2);
      const y = 7 + R() * 3; obj.position.set(s.x, y, s.z); S.add(obj);
      const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 6, 7), new THREE.MeshStandardMaterial({ color: '#5a4836', roughness: 0.9 })); branch.rotation.z = Math.PI / 2; branch.position.set(s.x, y - 0.05, s.z); branch.rotation.y = s.base; S.add(branch);
      const fan = new THREE.Mesh(fanGeometry(22, 0.62), new THREE.MeshBasicMaterial({ color: '#fff6dc', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, fog: true }));
      fan.position.set(s.x, 0.06, s.z); fan.renderOrder = 4; S.add(fan);
      const mark = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffcf80', transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false })); mark.position.set(s.x, y + 1.3, s.z); mark.scale.setScalar(0.8); S.add(mark);
      this.sentinels.push({ obj, fan, mark, base: s.base, yaw: s.base, aware: 0, t: R() * 10, roar: 0, pos: V(s.x, y, s.z) });
    }
    // the spectacled caiman on the sandbank
    {
      const A = await instance('calango_vanzoi', { length: 4.3, groundY: 0, roughness: 0.5, clearcoat: 0.5, material: m => {
        if (m.name === 'olho') { this.caimanEye = m; m.color.set('#c9a040'); m.emissive = new THREE.Color('#4a3a10'); m.emissiveIntensity = 0.4; }
        else if (m.name === 'branco') m.color.set('#b2a888');
        else m.color.set(m.name === 'preto' ? '#2a2a22' : '#5a5a40');
        addRim(m, '#e8e4c8', 0.3);
      } });
      const rig = autoRig(A.root, lizardRig);
      rig.bones.head.scale.set(1.15, 0.8, 1.9); if (rig.bones.tail2) rig.bones.tail2.scale.setScalar(0.8);
      A.root.scale.y *= 1.7; A.root.scale.x *= 2.6;
      A.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      const holder = new THREE.Group(); holder.add(A.obj);
      const obj = new THREE.Group(); obj.add(holder); S.add(obj); obj.visible = false;
      this.caiman = { obj, holder, bones: rig.bones, pos: V(), yaw: 0, ph: 0, mode: 'off', bank: 0, t: 0, patience: 0, asleep: 0, from: V(), to: V() };
    }
    progress(0.82);

    // ---------- small things ----------
    this.spray = new Bursts(hi ? 500 : 300, '#f0eedc', false); this.spray.gravity = 9; S.add(this.spray.points);
    this.motes = new Motes(hi ? 420 : 220, 12, '#fff2c8', 0.045); this.motes.mat.uniforms.uDrift.value.set(0.08, 0.02, 0.04); S.add(this.motes.points);
    this.leavesFx = new Bursts(hi ? 200 : 120, '#9a8a3a', false); this.leavesFx.gravity = 0.5; S.add(this.leavesFx.points);
    this.spark = new Spark(S, { color: '#ffe0a8', light: false }); this.spark.group.scale.setScalar(0.45); this.spark.halo.material.opacity = 0.4;
    this.camLook = V(); this.camYaw = 0; this.camPitch = 0.1; this.wind = V(1, 0, 0); this.windA = 0;
    progress(1);
  }

  abilityList() {
    const a = [{ id: 'stalk', key: 'Q', name: 'Stalk' }, { id: 'pounce', key: 'Space', name: 'Pounce' }];
    if (this.chapter === 2) a[1].name = 'Climb, drop';
    return a;
  }
  later(sec, fn) { this.timers.push({ t: sec, fn, ch: this.chapter }); }
  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  setMood(kind) {
    this.mood = kind;
    const cfg = {
      morning: { sun: [-0.6, 0.55, 0.4], col: '#ffe2b0', int: 2.6, hemi: ['#d6e6cf', '#3c3a22', 0.85], fog: ['#a9b8a0', 16, 115], zen: '#78a2b2', hor: '#dfe4cc', sh: '#4e4424', dp: '#0e0c06', exp: 1.0, shaft: '#fff0c8', motes: '#fff2c8' },
      noon: { sun: [0.2, 0.95, 0.15], col: '#fff6e0', int: 3.1, hemi: ['#e2eef0', '#46422a', 0.95], fog: ['#b8c6ae', 24, 150], zen: '#5c94b6', hor: '#e2ead8', sh: '#5a4c28', dp: '#120e06', exp: 0.98, shaft: '#fff8e0', motes: '#fffae0' },
      dusk: { sun: [0.85, 0.2, -0.35], col: '#ffa060', int: 2.2, hemi: ['#b8a6b8', '#30261c', 0.7], fog: ['#a88a70', 14, 100], zen: '#4c5a86', hor: '#eea474', sh: '#4a3a22', dp: '#0c0805', exp: 1.03, shaft: '#ffb880', motes: '#ffd6a8' },
      night: { sun: [-0.4, 0.7, 0.35], col: '#a8bce8', int: 1.0, hemi: ['#6a7aa8', '#1c1a16', 0.55], fog: ['#1c2232', 10, 80], zen: '#0c1430', hor: '#2c3858', sh: '#221e18', dp: '#05050a', exp: 1.08, shaft: '#b8c8ff', motes: '#d8e4ff' },
    }[kind];
    this.cfg = cfg;
    this.sunDir = V(...cfg.sun).normalize();
    this.sun.color.set(cfg.col); this.sun.intensity = cfg.int;
    this.hemi.color.set(cfg.hemi[0]); this.hemi.groundColor.set(cfg.hemi[1]); this.hemi.intensity = cfg.hemi[2];
    this.fogLin.color.set(cfg.fog[0]); this.fogLin.near = cfg.fog[1]; this.fogLin.far = cfg.fog[2];
    const su = this.sky.material.uniforms; su.uZen.value.set(cfg.zen); su.uHor.value.set(cfg.hor); su.uSun.value.copy(this.sunDir);
    Object.assign(this.wu, {}); this.wu.uShallow.value.set(cfg.sh); this.wu.uDeep.value.set(cfg.dp); this.wu.uZen.value.set(cfg.zen); this.wu.uHor.value.set(cfg.hor); this.wu.uSun.value.copy(this.sunDir); this.wu.uSunC.value.set(cfg.col);
    this.shafts.material.uniforms.uColor.value.set(cfg.shaft);
    this.pools.material.color.set(cfg.shaft); this.pools.material.opacity = kind === 'night' ? 0.22 : kind === 'dusk' ? 0.35 : 0.5;
    this.engine.renderer.toneMappingExposure = cfg.exp;
    this.motes.mat.uniforms.uColor.value.set(cfg.motes);
    audio.night = kind === 'night' || kind === 'dusk';
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    this.timers = [];
    const P = this.player;
    Object.assign(P, { hp: 1, state: 'land', leap: null, perch: -1, climb: null, stumble: 0, crouch: 0, pounce: 0 });
    P.vel.set(0, 0, 0);
    this.state = 'cine';
    ui.hud.clear(); ui.hud.meter2(null);
    this.caught = 0; this.alarms = 0; this.wrestle = null; this.waveT = 0; this.wave = 0; this.dropped = false;
    [...this.deer, ...this.pigs, this.tapir].forEach(a => { a.obj.visible = false; a.mode = 'off'; a.aware = 0; a.mark.material.opacity = 0; });
    this.caiman.obj.visible = false; this.caiman.mode = 'off';
    this.sentinels.forEach(s => { s.obj.visible = chapter === 1; s.fan.visible = chapter === 1; s.aware = 0; s.mark.visible = chapter === 1; });
    if (chapter === 0) {
      this.setMood('morning');
      P.pos.set(START.x, 0, START.z); P.pos.y = H(P.pos.x, P.pos.z); P.yaw = -Math.PI / 2 - 0.3; this.camYaw = P.yaw;
      this.placeHerd(MEADOWS[0]);
      ui.hud.chapter('I · Shadows');
      await ui.card('I', 'Shadows', 'High water. The forest floor is a lake for half the year, and the marsh deer wade out to the floating meadows to graze. You are fast for a few seconds. The rest of the hunt is patience.');
      ui.hud.obj('Catch two marsh deer');
      this.prompt('Hold <kbd>Q</kbd> to stalk · freeze when a head comes up', 7000);
      this.later(9, () => this.prompt('Pools of sunlight show you up. Keep to the shade', 6000));
      this.later(18, () => this.prompt('<kbd>Space</kbd> pounces when you are close', 5000));
    } else if (chapter === 1) {
      this.setMood('noon');
      P.pos.set(6, 0, 4); P.pos.y = Math.max(H(P.pos.x, P.pos.z), SWIM_Y); P.state = H(P.pos.x, P.pos.z) < -0.55 ? 'swim' : 'land'; P.yaw = Math.PI * 0.75; this.camYaw = P.yaw;
      this.placeCaiman(0, true);
      ui.hud.chapter('II · The Watchers');
      await ui.card('II', 'The Watchers', 'Midday. A caiman lies on a sandbank in the sun. Howler monkeys keep watch from the treetops, and if they see you they will roar and every animal on the water will know.');
      ui.hud.obj('Take the caiman on the sandbank');
      this.prompt('Swim low. The pale fans on the water are where the monkeys look', 7500);
      this.later(10, () => this.prompt('Close to the caiman, stay still until it sleeps', 6000));
    } else {
      this.setMood('dusk');
      P.pos.set(-12, 0, -40); P.pos.y = H(P.pos.x, P.pos.z); P.yaw = 0.6; this.camYaw = 2.2;
      this.windA = 0; this.setWind(0, true);
      ui.hud.chapter('III · The Long Wait');
      await ui.card('III', 'The Long Wait', 'Dusk on the island. Every animal in the flooded forest comes to the clay lick to eat the earth. Climb above the trail, keep the wind in your face, and let everything pass until the tapir comes.');
      ui.hud.obj('Climb a tree over the trail and wait for the tapir');
      this.prompt('<kbd>Space</kbd> at a leaning tree to climb · <kbd>W</kbd> moves along the limb', 7000);
      this.later(9, () => this.prompt('Watch the drifting seeds: your scent goes where they go', 6500));
      this.later(4, () => { this.wave = 1; this.waveT = 0; });
    }
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  updateHud() {
    if (this.chapter === 0) ui.hud.ticks(this.caught, 2);
    else if (this.chapter === 1) ui.hud.ticks(this.caught, 1);
    else ui.hud.ticks(this.wave >= 3 ? 2 : this.wave >= 2 ? 1 : 0, 3);
  }

  placeHerd(m) {
    this.meadow = m;
    let i = 0;
    for (const d of this.deer) {
      if (d.mode === 'dead') continue;
      const a = i * 1.37 + Math.random(), r = 2 + Math.random() * (m.r - 3);
      d.pos.set(m.x + Math.cos(a) * r, 0, m.z + Math.sin(a) * r); d.pos.y = Math.max(H(d.pos.x, d.pos.z), -0.5);
      d.yaw = Math.random() * 6.28; d.mode = 'graze'; d.aware = 0; d.obj.visible = true; d.t = Math.random() * 4; d.head = 0; d.home = V(m.x, 0, m.z);
      i++;
    }
  }

  placeCaiman(bank, instant) {
    const C = this.caiman, B = BANKS[bank];
    C.bank = bank; C.obj.visible = true;
    const face = V(Math.sin(B.face), 0, Math.cos(B.face));
    C.pos.set(B.x, 0, B.z).addScaledVector(face, 0.6); C.pos.y = H(C.pos.x, C.pos.z);
    C.yaw = Math.atan2(-face.x, -face.z) + Math.PI;
    C.mode = 'bask'; C.patience = 0; C.asleep = 0; C.t = 0;
  }

  setWind(a, quiet) {
    this.windA = a;
    this.wind.set(Math.cos(a), 0, Math.sin(a));
    this.motes.mat.uniforms.uDrift.value.set(this.wind.x * 0.9, 0.02, this.wind.z * 0.9);
    if (!quiet) { ui.hud.alert('The wind has turned', true, 1800); audio.whoosh(); }
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t; this.wu.uT.value = t;
    for (const tm of this.timers) { tm.t -= dt; if (tm.t <= 0 && tm.ch === this.chapter) tm.fn(); }
    this.timers = this.timers.filter(tm => tm.t > 0 && tm.ch === this.chapter);
    if (this.state === 'play') this.control(dt, t);
    if (['play', 'cine', 'final'].includes(this.state)) this.simulate(dt, t);
    if (this.state === 'attract') this.attract(dt, t); else this.updateCamera(dt);
    this.spark.update(dt);
    this.spray.update(dt, 0, 1.2); this.leavesFx.update(dt, 0, 0.6);
    this.motes.update(this.camera);
    const P = this.player;
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).addScaledVector(this.sunDir, 80); }
    else { this.sun.target.position.set(0, 0, 0); this.sun.position.copy(this.sunDir).multiplyScalar(100); }
    this.sky.position.copy(this.camera.position);
    this.moonFill.position.copy(P.pos).add(V(0, 2.5, 0)); this.moonFill.intensity = this.mood === 'night' ? 5 : this.mood === 'dusk' ? 2.5 : 0;
    const u = this.engine.grade.uniforms;
    u.uHurt.value = Math.max(0, u.uHurt.value - dt * 1.4);
    // stalking pulls the picture in: darker edges, less colour
    const stalk = P.crouch;
    u.uVignette.value = damp(u.uVignette.value, meta.grade.vignette + stalk * 0.22, 4, dt);
    u.uSat.value = damp(u.uSat.value, meta.grade.sat - stalk * 0.18, 4, dt);
    const pp = P.pos.clone().add(V(0, 0.6, 0)).project(this.camera);
    u.uFocus.value = damp(u.uFocus.value, clamp(pp.y * 0.5 + 0.5, 0.25, 0.75), 6, dt);
  }

  inSun(p) { return SUNS.some(s => Math.hypot(p.x - s.x, p.z - s.z) < s.r) && this.mood !== 'night'; }

  control(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.4, 0.9);
    if (this.wrestle) return this.wrestleControl(dt, t);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 2.0 * dt;
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const stalk = input.down('KeyQ') && P.state !== 'swim';
    P.crouch = damp(P.crouch, stalk ? 1 : 0, 8, dt);
    ui.hud.ability('stalk', 1, stalk);
    if (P.leap || P.climb || P.stumble > 0) return;
    if (P.perch >= 0) return this.perchControl(dt, fwd);
    const dir = V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const g = H(P.pos.x, P.pos.z);
    const wade = P.state === 'land' && g < 0 ? clamp(1 + g * 0.6, 0.6, 1) : 1;
    const sprint = input.any('ShiftLeft', 'ShiftRight') && !stalk && fwd > 0 && P.state !== 'swim';
    const speed = P.state === 'swim' ? 2.3 : stalk ? 1.35 : sprint ? 8.5 * wade : 3.4 * wade;
    const want = dir.multiplyScalar(fwd > 0 ? speed * fwd : fwd * 1.2);
    const k = P.state === 'swim' ? 2.5 : 8;
    P.vel.x = damp(P.vel.x, want.x, k, dt); P.vel.z = damp(P.vel.z, want.z, k, dt);
    P.sprint = sprint;
    if (sprint && Math.hypot(P.vel.x, P.vel.z) > 4) this.noise(18, dt * 0.4);
    if (sprint && g < -0.05 && Math.random() < dt * 14) { this.spray.emit(V(P.pos.x, 0.05, P.pos.z), 3, 2, 0.5, 0.16, undefined, 0.6, V(0, 1, 0)); this.noise(16, 0.6 * dt * 4); }
    if (input.hit('Space')) this.space();
  }

  // space: climb a tree, pounce on something, or drop from a branch
  space() {
    const P = this.player;
    if (this.chapter === 2) {
      const T = TREES.findIndex(T => Math.hypot(P.pos.x - T.base.x, P.pos.z - T.base.z) < 2.6);
      if (T >= 0 && P.state === 'land') { this.climbTo(TREES[T].perches[0], T * 2); return; }
    }
    const target = this.pounceTarget();
    if (target) this.pounce(target);
    else if (P.state !== 'swim') { P.vel.addScaledVector(V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw)), 3); P.stumble = 0.35; audio.dash(); this.noise(10, 0.3); }
  }

  prey() {
    if (this.chapter === 0) return this.deer.filter(d => d.mode !== 'off' && d.mode !== 'dead');
    if (this.chapter === 1) return this.caiman.obj.visible && this.caiman.mode !== 'swim' ? [this.caiman] : [];
    return [...this.pigs, ...this.deer, this.tapir].filter(a => a.obj.visible && a.mode !== 'off');
  }
  pounceTarget() {
    const P = this.player;
    const f = V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    const reach = P.perch >= 0 ? 5.5 : 7.5;
    let best = null, bd = 1e9;
    for (const a of this.prey()) {
      const d = a.pos.clone().sub(P.pos); const h = Math.hypot(d.x, d.z);
      if (h > reach) continue;
      if (P.perch < 0 && h > 1.2 && d.setY(0).normalize().dot(f) < 0.35) continue;
      if (h < bd) { bd = h; best = a; }
    }
    return best;
  }
  pounce(a) {
    const P = this.player;
    const dur = P.perch >= 0 ? 0.55 : 0.5;
    const to = a.pos.clone().addScaledVector(a.vel || V(), dur * 0.8);
    P.leap = { t: 0, dur, from: P.pos.clone(), to, target: a, h: P.perch >= 0 ? 0.6 : 1.1 };
    P.perch = -1; P.state = 'land';
    audio.dash(); audio.growl(0.1);
    this.hitstop(40);
    // an animal that already knows you are there starts moving the moment you leap
    if (a.aware > 0.55 && a !== this.caiman) this.bolt(a);
    if (a === this.caiman && !this.caiman.asleep) this.caimanEscape(true);
  }
  climbTo(p, idx) {
    const P = this.player;
    P.climb = { t: 0, dur: 1.1, from: P.pos.clone(), to: p.clone(), idx };
    P.vel.set(0, 0, 0);
    audio.scurry(0.8);
    this.leavesFx.emit(P.pos.clone().add(V(0, 2, 0)), 8, 1, 1.4, 0.1);
  }
  perchControl(dt, fwd) {
    const P = this.player;
    const perches = TREES.flatMap(T => T.perches);
    const cur = perches[P.perch];
    P.pos.copy(cur); P.vel.set(0, 0, 0);
    if (input.hit('Space')) {
      const target = this.pounceTarget();
      if (target) { this.pounce(target); return; }
      // nothing below: climb down to the ground
      const ground = cur.clone().add(V(0.8, 0, 0.8)); ground.y = H(ground.x, ground.z);
      P.leap = { t: 0, dur: 0.5, from: P.pos.clone(), to: ground, target: null, h: 0.4 }; P.perch = -1;
      audio.step(); this.noise(12, 0.5);
      return;
    }
    if (input.hit('KeyW') || input.hit('KeyS')) {
      const dir = V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).multiplyScalar(fwd >= 0 ? 1 : -1);
      let best = -1, bs = 0.35;
      perches.forEach((p, i) => { if (i === P.perch) return; const d = p.clone().sub(cur); const h = Math.hypot(d.x, d.z); if (h > 9) return; const s = d.setY(0).normalize().dot(dir); if (s > bs) { bs = s; best = i; } });
      if (best >= 0) this.climbTo(perches[best], best);
    }
  }

  // something heard you: every animal near p gets more alert
  noise(r, k) {
    const P = this.player;
    for (const a of [...this.deer, ...this.pigs, this.tapir]) if (a.obj.visible && a.mode !== 'dead' && a.mode !== 'flee' && a.pos.distanceTo(P.pos) < r) a.aware = Math.min(1, a.aware + k);
  }

  simulate(dt, t) {
    const P = this.player;
    P.stumble = Math.max(0, P.stumble - dt);
    if (P.leap) this.leapUpdate(dt);
    else if (P.climb) {
      const c = P.climb; c.t += dt / c.dur;
      const e = ease.io(clamp(c.t, 0, 1));
      P.pos.lerpVectors(c.from, c.to, e); P.pos.y += Math.sin(e * Math.PI) * 0.6;
      const d = c.to.clone().sub(c.from); if (Math.hypot(d.x, d.z) > 0.3) P.yaw = angleDamp(P.yaw, Math.atan2(-d.x, -d.z), 8, dt);
      if (c.t >= 1) { P.climb = null; P.perch = c.idx; P.state = 'perch'; audio.creak?.(); this.leavesFx.emit(P.pos.clone().add(V(0, 0.5, 0)), 5, 0.8, 1.4, 0.08); if (!this._perchHint) { this._perchHint = true; this.prompt('<kbd>W</kbd> to the next limb · <kbd>Space</kbd> drops on what is below', 5500); } }
    } else if (P.perch < 0 && !this.wrestle) {
      P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
      const g = H(P.pos.x, P.pos.z);
      if (g < -0.6) { if (P.state !== 'swim') { P.state = 'swim'; audio.splash(); this.splash(P.pos, 0.6); } P.pos.y = damp(P.pos.y, SWIM_Y + Math.sin(t * 2) * 0.03, 6, dt); }
      else { if (P.state === 'swim') audio.splash(); P.state = 'land'; P.pos.y = damp(P.pos.y, Math.max(g, SWIM_Y), 16, dt); }
      // trunks are solid
      for (const tr of this.trunks) { const dx = P.pos.x - tr.x, dz = P.pos.z - tr.z, d = Math.hypot(dx, dz), m = tr.r + 0.55; if (d < m && d > 0) { P.pos.x = tr.x + dx / d * m; P.pos.z = tr.z + dz / d * m; } }
      P.pos.x = clamp(P.pos.x, -AREA + 4, AREA - 4); P.pos.z = clamp(P.pos.z, -AREA + 4, AREA - 4);
    }
    const hs = Math.hypot(P.vel.x, P.vel.z);
    if (!P.leap && !P.climb && P.perch < 0 && hs > 0.25) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 9, dt);
    if (P.perch >= 0) P.yaw = angleDamp(P.yaw, this.camYaw, 3, dt);
    this.poseJaguar(dt, t, hs);
    if (P.state === 'swim' && hs > 0.5 && Math.random() < dt * 4) this.ripple(P.pos.x, P.pos.z, 0.3);
    if (P.state === 'land' && hs > 1.2 && Math.random() < dt * hs * (P.crouch > 0.5 ? 0.3 : 1)) audio.step();
    if (H(P.pos.x, P.pos.z) < -0.05 && P.state === 'land' && hs > 1 && Math.random() < dt * 3) this.ripple(P.pos.x, P.pos.z, 0.2);

    if (this.chapter === 0) this.deerUpdate(dt, t);
    if (this.chapter === 1) { this.sentinelUpdate(dt, t); this.caimanUpdate(dt, t); }
    if (this.chapter === 2) this.lickUpdate(dt, t);
    if (this.wrestle) this.wrestleUpdate(dt, t);
    if (this.state !== 'play') return;
    ui.hud.vital(P.hp, 'Strength');
    const near = this.prey().filter(a => a.pos.distanceTo(P.pos) < 25);
    const seen = near.reduce((m, a) => Math.max(m, a.aware || 0), 0);
    if (this.wrestle) {}
    else if (this.chapter === 1 && this.caiman.mode === 'bask' && this.caiman.pos.distanceTo(P.pos) < 11) ui.hud.meter2(this.caiman.asleep > 0 ? 1 : this.caiman.patience, this.caiman.asleep > 0 ? 'Asleep · now' : 'Patience');
    else if (this.chapter === 1) ui.hud.meter2(this.sentinels.reduce((m, s) => Math.max(m, s.aware), 0), this.alarms ? `Watched · ${this.alarms} of 3 alarms` : 'Watched');
    else if (near.length) ui.hud.meter2(seen, seen > 0.6 ? 'Seen · freeze' : 'Seen');
    else ui.hud.meter2(null);
    ui.hud.ability('pounce', this.pounceTarget() ? 1 : 0.35, !!this.pounceTarget());
    if (P.hp <= 0) return this.onFail?.('The peccaries came for you as a herd. A herd is never the one to drop on.', 'Mobbed');
  }

  leapUpdate(dt) {
    const P = this.player, L = P.leap;
    L.t += dt / L.dur;
    const e = clamp(L.t, 0, 1);
    if (L.target && L.target.mode !== 'flee' && L.target !== this.caiman) L.to.lerp(L.target.pos, 0.2);
    P.pos.lerpVectors(L.from, L.to, e); P.pos.y += Math.sin(e * Math.PI) * L.h * (1 - Math.max(0, L.from.y - L.to.y) * 0.1);
    const d = L.to.clone().sub(L.from); if (Math.hypot(d.x, d.z) > 0.2) P.yaw = Math.atan2(-d.x, -d.z);
    P.pounce = Math.sin(e * Math.PI);
    if (L.t < 1) return;
    P.leap = null; P.pounce = 0; P.vel.set(0, 0, 0);
    P.pos.y = Math.max(H(P.pos.x, P.pos.z), SWIM_Y);
    this.splash(P.pos, H(P.pos.x, P.pos.z) < 0 ? 1 : 0.3);
    const a = L.target;
    if (a && a.pos.distanceTo(P.pos) < (a === this.tapir ? 2.0 : 1.7) && a.mode !== 'flee') this.catchPrey(a);
    else if (a) { P.stumble = 0.7; ui.hud.alert('Missed', true, 1100); audio.splash(); this.breakCombo(); this.noise(20, 1); if (a === this.tapir) this.tapirGone('You dropped short. The tapir was gone into the water before you landed.'); }
  }

  catchPrey(a) {
    const P = this.player;
    this.shake(0.8); this.hitstop(140); audio.snap(1); audio.growl(0.18);
    this.engine.grade.uniforms.uFlash.value = 0.3;
    if (this.chapter === 0) {
      const clean = 1 - a.aware;
      a.mode = 'dead'; a.obj.visible = false;
      this.caught++; this.updateHud();
      this.addScore(1500 + Math.round(clean * 1500), a.pos.clone().add(V(0, 1.5, 0)), clean > 0.8 ? 'unseen' : 'caught');
      this.deer.forEach(d => { if (d.mode !== 'dead') this.bolt(d); });
      if (this.caught >= 2) { this.state = 'cine'; ui.hud.alert('Enough for days', false, 1800); audio.chime(587); this.later(1.8, async () => { await ui.fade(true); await this.start(1); ui.fade(false); }); }
      else {
        ui.hud.obj('Catch two marsh deer · 1 of 2'); ui.hud.alert('The herd has scattered', false, 1600);
        this.later(5, () => { this.placeHerd(MEADOWS[1]); this.spark.goTo(V(MEADOWS[1].x, 2, MEADOWS[1].z)); this.prompt('The herd has settled on another meadow. Follow the light', 5000); });
      }
    } else if (this.chapter === 1) {
      const C = this.caiman;
      C.mode = 'dead'; C.obj.visible = false;
      this.caught = 1; this.updateHud();
      this.addScore(3000 + (3 - this.alarms) * 800, C.pos.clone().add(V(0, 1.5, 0)), this.alarms ? 'taken' : 'unheard');
      this.state = 'cine'; audio.chime(523);
      ui.hud.alert('The caiman is yours', false, 1800);
      this.later(2, async () => { await ui.fade(true); await this.start(2); ui.fade(false); });
    } else {
      if (a !== this.tapir) {
        a.mode = 'flee';
        return this.onFail?.(a.kind === 'pig' ? 'You dropped into the peccary herd. They turned on you as one. Let them pass.' : 'A deer, when the tapir was on its way. Everything ran, and the tapir never came. Patience.', a.kind === 'pig' ? 'Mobbed' : 'Too soon');
      }
      // onto the tapir's back
      this.wrestle = { t: 0, b: 0.1, out: 0, drift: 0, kick: 0 };
      this.tapir.mode = 'drag';
      ui.hud.alert('Hold on', true, 1500);
      this.prompt('<kbd>A</kbd> <kbd>D</kbd> keep your balance', 5000);
      audio.whistle?.(1400, false);
    }
  }

  bolt(a) {
    if (a.mode === 'flee' || a.mode === 'dead') return;
    a.mode = 'flee'; a.t = 0; a.aware = 1;
    const away = a.pos.clone().sub(this.player.pos).setY(0).normalize();
    a.fleeDir = away.lengthSq() ? away : V(1, 0, 0);
    if (a.kind === 'pig') audio.clack?.(); else audio.blow();
    this.splash(a.pos, 0.6);
  }

  // ---------- chapter I: the deer ----------
  deerUpdate(dt, t) {
    const P = this.player;
    let fleeing = false;
    for (const d of this.deer) {
      if (!d.obj.visible) continue;
      d.t += dt;
      const toP = P.pos.clone().sub(d.pos); const dist = Math.hypot(toP.x, toP.z);
      if (d.mode === 'graze') {
        // heads down to feed, up to look round
        d.graze -= dt;
        if (d.graze <= 0) { d.head = d.head ? 0 : 1; d.graze = d.head ? 1.4 + Math.random() * 1.8 : 3 + Math.random() * 4.5; if (d.head && dist < 22) audio.step(); }
        // drift slowly while feeding
        if (!d.head && Math.random() < dt * 0.15) d.yaw += (Math.random() - 0.5) * 1.5;
        const fwd = V(-Math.sin(d.yaw), 0, -Math.cos(d.yaw));
        const home = d.home.clone().sub(d.pos).setY(0); if (home.length() > this.meadow.r - 2) d.yaw = angleDamp(d.yaw, Math.atan2(-home.x, -home.z), 1, dt);
        d.vel.copy(fwd).multiplyScalar(d.head ? 0 : 0.25);
        this.sense(d, dt, dist, toP);
        if (d.aware > 0.5) d.head = 1, d.graze = Math.max(d.graze, 1);
        if (d.aware >= 1) { this.deer.forEach(o => this.bolt(o)); fleeing = true; this.breakCombo(); ui.hud.alert('Seen', true, 1200); }
      } else if (d.mode === 'flee') {
        fleeing = true;
        d.vel.copy(d.fleeDir).multiplyScalar(d.t < 4 ? 8 : 0);
        d.yaw = angleDamp(d.yaw, Math.atan2(-d.fleeDir.x, -d.fleeDir.z), 8, dt);
        if (Math.random() < dt * 10) this.spray.emit(V(d.pos.x, 0.1, d.pos.z), 3, 2.4, 0.6, 0.18, undefined, 0.6, V(0, 1, 0));
      }
      d.pos.addScaledVector(d.vel, dt);
      for (const tr of this.trunks) { const dx = d.pos.x - tr.x, dz = d.pos.z - tr.z, dd = Math.hypot(dx, dz), m = tr.r + 0.6; if (dd < m && dd > 0) { d.pos.x = tr.x + dx / dd * m; d.pos.z = tr.z + dz / dd * m; d.fleeDir.applyAxisAngle(V(0, 1, 0), 0.4); } }
      d.pos.y = Math.max(H(d.pos.x, d.pos.z), -0.55);
      this.poseAnimal(d, dt, t);
    }
    // a scattered herd settles again on the next meadow
    if (fleeing && this.deer.every(d => d.mode !== 'graze') && !this._resettle) {
      this._resettle = true;
      this.later(6, () => {
        this._resettle = false;
        const next = MEADOWS.filter(m => m !== this.meadow).sort((a, b) => Math.hypot(b.x - this.player.pos.x, b.z - this.player.pos.z) - Math.hypot(a.x - this.player.pos.x, a.z - this.player.pos.z))[0];
        this.placeHerd(next); this.spark.goTo(V(next.x, 2, next.z));
        ui.hud.alert('The herd has settled again', false, 1500);
      });
    }
    if (!fleeing) this.spark.goTo(V(this.meadow.x, 2.2, this.meadow.z));
  }

  // how much an animal notices you this frame
  sense(a, dt, dist, toP) {
    const P = this.player;
    const range = a.head ? 24 : 13;
    const moving = Math.hypot(P.vel.x, P.vel.z) > 0.3 || P.leap;
    let vis = (P.crouch > 0.5 ? 0.32 : 1) * (moving ? (P.sprint ? 2.2 : 1) : 0.12) * (this.inSun(P.pos) ? 2.0 : 1) * (P.state === 'swim' ? 0.45 : 1);
    // they see best ahead; behind them you are almost invisible
    const f = V(-Math.sin(a.yaw), 0, -Math.cos(a.yaw)), dir = toP.clone().setY(0).normalize();
    const facing = f.dot(dir);
    vis *= facing > -0.2 ? 1 : 0.3;
    if (a.head) vis *= 2;
    const rate = vis * clamp((range - dist) / range, 0, 1) * 0.55;
    a.aware = clamp(a.aware + (rate > 0.02 ? rate * dt : -0.12 * dt), 0, 1);
    a.mark.material.opacity = damp(a.mark.material.opacity, a.aware > 0.12 ? 0.3 + a.aware * 0.7 : 0, 6, dt);
    a.mark.material.color.setHSL(lerp(0.12, 0.02, a.aware), 0.9, 0.62);
    a.mark.scale.setScalar(0.35 + a.aware * 0.5);
    if (a.aware > 0.5) { a.look = 1; a.lookYaw = Math.atan2(-toP.x, -toP.z); }
    else a.look = 0;
    if (a.aware > 0.5 && !a._warned) { a._warned = true; audio.blow(); }
    if (a.aware < 0.3) a._warned = false;
  }

  poseAnimal(a, dt, t) {
    const hs = Math.hypot(a.vel.x, a.vel.z);
    if (hs > 0.2) a.yaw = angleDamp(a.yaw, Math.atan2(-a.vel.x, -a.vel.z), 5, dt);
    a.ph += hs * dt * 3.2 / (a.len * 0.6);
    const turn = a.look ? clamp(wrap((a.lookYaw ?? a.yaw) - a.yaw), -1, 1) : 0;
    const graze = a.mode === 'graze' || a.mode === 'lick' ? (a.head ? 0 : 1) : 0;
    a.sniff = damp(a.sniff, graze, 4, dt);
    quadPose(a.bones, a.ph, hs / (a.len * 1.2), t, { sniff: a.sniff, turn, look: a.look ? 0.2 : 0 });
    a.obj.position.copy(a.pos); a.obj.rotation.y = a.yaw;
  }

  // ---------- chapter II: the watchers and the caiman ----------
  sentinelUpdate(dt, t) {
    const P = this.player;
    for (const s of this.sentinels) {
      s.t += dt;
      // the watch sweeps slowly back and forth, with a long look now and then
      const sweep = Math.sin(s.t * 0.32) * 1.0 + Math.sin(s.t * 0.11 + 1) * 0.35;
      s.yaw = s.base + sweep;
      s.obj.rotation.y = s.yaw;
      s.fan.rotation.y = s.yaw;
      s.fan.material.opacity = damp(s.fan.material.opacity, 0.05 + s.aware * 0.1, 4, dt);
      const to = P.pos.clone().sub(s.pos); const dist = Math.hypot(to.x, to.z);
      const ang = Math.abs(wrap(Math.atan2(-to.x, -to.z) - s.yaw));
      const moving = Math.hypot(P.vel.x, P.vel.z) > 0.3;
      let rate = 0;
      if (ang < 0.62 && dist < 22 && this.state === 'play') {
        rate = 0.75 * clamp((22 - dist) / 14, 0, 1) * (P.state === 'swim' ? 0.3 : 1) * (P.crouch > 0.5 ? 0.4 : 1) * (moving ? (P.sprint ? 1.8 : 1) : 0.18) * (this.inSun(P.pos) ? 1.8 : 1);
      }
      s.aware = clamp(s.aware + (rate > 0.02 ? rate * dt : -0.15 * dt), 0, 1);
      s.mark.material.opacity = damp(s.mark.material.opacity, s.aware > 0.1 ? 0.3 + s.aware * 0.7 : 0, 6, dt);
      s.mark.material.color.setHSL(lerp(0.12, 0.02, s.aware), 0.9, 0.62);
      s.roar = Math.max(0, s.roar - dt);
      s.obj.position.y = s.pos.y + (s.roar > 0 ? Math.abs(Math.sin(t * 9)) * 0.12 : 0);
      if (s.aware >= 1 && this.state === 'play') this.alarm(s);
    }
  }
  alarm(s) {
    s.aware = 0.2; s.roar = 3;
    this.alarms++;
    audio.howl?.(); this.breakCombo(); this.shake(0.25);
    this.sentinels.forEach(o => { if (o !== s) { o.roar = 2.2; setTimeout(() => audio.howl?.(0.5), 500 + Math.random() * 900); } });
    this.leavesFx.emit(s.pos.clone(), 18, 1.5, 2, 0.12);
    if (this.alarms >= 3) return this.onFail?.('The howlers roared three times. Nothing on the water will let you near it now. Swim low and keep out of their gaze.', 'The forest knows');
    ui.hud.alert(`The howlers roar · ${this.alarms} of 3`, true, 2000);
    this.caimanEscape(false);
  }
  caimanEscape(snap) {
    const C = this.caiman, P = this.player;
    if (C.mode !== 'bask') return;
    if (snap && C.pos.distanceTo(P.pos) < 3.2) { P.hp -= 0.25; this.engine.grade.uniforms.uHurt.value = 0.7; audio.snap(1); this.shake(0.6); ui.hud.alert('It was awake', true, 1400); }
    // slides into the water and swims to another bank
    const next = (C.bank + 1 + (Math.random() < 0.5 ? 1 : 0)) % BANKS.length;
    const B = BANKS[next];
    C.mode = 'slide'; C.t = 0; C.from = C.pos.clone(); C.next = next;
    C.to = V(B.x, SWIM_Y * 0.4, B.z).addScaledVector(V(Math.sin(B.face), 0, Math.cos(B.face)), 7);
    audio.splash(); this.splash(C.pos, 1);
    this.spark.goTo(V(B.x, 2, B.z));
  }
  caimanUpdate(dt, t) {
    const C = this.caiman, P = this.player;
    if (!C.obj.visible || C.mode === 'dead') return;
    C.t += dt;
    let sp = 0;
    if (C.mode === 'bask') {
      const dist = C.pos.distanceTo(P.pos);
      const moving = Math.hypot(P.vel.x, P.vel.z) > 0.3 || P.leap;
      const watched = this.sentinels.some(s => s.aware > 0.4);
      if (C.asleep > 0) {
        C.asleep -= dt;
        if (moving && dist < 6 && !P.leap && P.crouch < 0.5) C.asleep -= dt * 2;
        if (C.asleep <= 0) { C.patience = 0.45; ui.hud.alert('It is awake again', true, 1200); }
      } else if (dist < 11) {
        if (moving && P.crouch < 0.5) C.patience = Math.max(0, C.patience - dt * 0.35);
        else if (!moving && !watched) C.patience = Math.min(1, C.patience + dt / 9);
        if (C.patience >= 1) { C.asleep = 6; audio.chime(392); this.addScore(600, C.pos.clone().add(V(0, 1.2, 0)), 'patience'); this.prompt('Now · <kbd>Space</kbd>', 3000); }
        if (dist < 3.4 && moving && P.crouch < 0.5 && !P.leap) this.caimanEscape(true);
      }
      if (this.caimanEye) this.caimanEye.color.set(C.asleep > 0 ? '#2a2a22' : '#c9a040');
      this.spark.goTo(C.pos.clone().add(V(0, 2.4, 0)));
    } else if (C.mode === 'slide') {
      const d = C.to.clone().sub(C.pos); d.y = 0;
      const dist = d.length();
      if (dist > 1) { C.yaw = angleDamp(C.yaw, Math.atan2(-d.x, -d.z), 2, dt); sp = 2.6; }
      C.pos.addScaledVector(V(-Math.sin(C.yaw), 0, -Math.cos(C.yaw)), sp * dt);
      C.pos.y = damp(C.pos.y, Math.max(H(C.pos.x, C.pos.z), -0.45), 3, dt);
      if (Math.random() < dt * 3) this.ripple(C.pos.x, C.pos.z, 0.35);
      if (dist < 1.2) { this.placeCaiman(C.next); C.patience = 0; }
    }
    C.ph += (0.4 + sp * 1.4) * dt;
    lizardPose(C.bones, C.ph, sp > 0 ? 0.8 : 0.05, t, {});
    C.obj.position.copy(C.pos); C.obj.rotation.y = C.yaw;
  }

  // ---------- chapter III: the clay lick ----------
  lickUpdate(dt, t) {
    const P = this.player;
    this.waveT += dt;
    // the wind swings round every half minute or so
    this._windT = (this._windT ?? 0) + dt;
    if (this._windT > 26 && this.state === 'play') { this._windT = 0; this.setWind(this.windA + (Math.random() < 0.5 ? 1 : -1) * (1.2 + Math.random() * 1.2)); }
    if (Math.random() < dt * 3) this.leavesFx.emit(P.pos.clone().add(V((Math.random() - 0.5) * 8, 2 + Math.random() * 3, (Math.random() - 0.5) * 8)), 1, 0.2, 3, 0.07, undefined, 0.2, this.wind.clone().multiplyScalar(1.5));
    if (this.mood === 'dusk' && this.waveT > 50 && this.wave >= 2) this.setMood('night');
    // the visitors come in turn: peccaries, then two deer, then the tapir
    if (this.wave === 1 && !this._w1) { this._w1 = true; this.sendGroup(this.pigs, 'pig', 16, 1.5); ui.hud.alert('Peccaries on the trail', false, 1800); this.later(2.5, () => this.prompt('A herd. Let them pass', 4000)); }
    if (this.wave === 2 && !this._w2) { this._w2 = true; this.sendGroup(this.deer.slice(0, 2), 'deer', 12, 1.4); ui.hud.alert('Two deer', false, 1600); this.later(2.5, () => this.prompt('Not these either', 3500)); }
    if (this.wave === 3 && !this._w3) { this._w3 = true; this.sendGroup([this.tapir], 'tapir', 28, 1.0); ui.hud.alert('The tapir', false, 2000); audio.whistle?.(1300, false); this.later(3, () => this.prompt('Wait until it is right under you', 4500)); }
    const all = [...this.pigs, ...this.deer.slice(0, 2), this.tapir];
    let active = 0;
    for (const a of all) {
      if (!a.obj.visible) continue;
      active++;
      a.t += dt;
      const toP = P.pos.clone().sub(a.pos); const dist = Math.hypot(toP.x, toP.z);
      if (a.mode === 'walk' || a.mode === 'lick' || a.mode === 'leave') {
        // scent: downwind of you they smell you whatever you do
        const toA = a.pos.clone().sub(P.pos).setY(0); const dA = toA.length(); toA.normalize();
        const smell = dA < 18 && this.wind.dot(toA) > 0.55 ? (P.perch >= 0 ? 0.14 : 0.55) * (1 - dA / 18) : 0;
        // sight: on a branch you are hard to see unless you move
        const moving = Math.hypot(P.vel.x, P.vel.z) > 0.3 || P.climb;
        const sight = dist < 14 ? (P.perch >= 0 ? (moving ? 0.5 : 0.02) : (moving ? 0.9 : 0.25) * (P.crouch > 0.5 ? 0.4 : 1)) * (1 - dist / 14) : 0;
        const rate = smell + sight;
        a.aware = clamp(a.aware + (rate > 0.02 ? rate * dt : -0.1 * dt), 0, 1);
        a.mark.material.opacity = damp(a.mark.material.opacity, a.aware > 0.12 ? 0.3 + a.aware * 0.7 : 0, 6, dt);
        a.mark.material.color.setHSL(lerp(0.12, 0.02, a.aware), 0.9, 0.62);
        a.mark.scale.setScalar(0.35 + a.aware * 0.5);
        if (smell > 0.05 && !a._sniffed) { a._sniffed = true; a.head = 1; if (a.kind === 'pig') audio.clack?.(); else audio.blow(); if (a === this.tapir) ui.hud.alert('It smells you', true, 1400); }
        if (smell <= 0.05) a._sniffed = false;
        if (a.aware >= 1) {
          if (a.kind === 'pig') { a.aware = 0.6; a.t = Math.min(a.t, a.stay - 6); a.mode = 'lick'; }   // peccaries stand their ground and stay longer
          else if (a === this.tapir) return this.tapirGone('The tapir caught your scent and went back into the flood. Keep downwind of the trail.');
          else this.bolt(a);
        }
      }
      if (a.mode === 'walk') {
        a.u = Math.min(1, a.u + dt * a.speed / this.trailCurve.getLength());
        const p = this.trailCurve.getPointAt(a.u); p.add(a.off); a.vel.copy(p).sub(a.pos).setY(0).divideScalar(Math.max(dt, 1e-3)); a.pos.x = p.x; a.pos.z = p.z;
        if (a.u >= 1) { a.mode = 'lick'; a.t = 0; }
      } else if (a.mode === 'lick') {
        // nose down in the clay, shuffling about
        a.head = a._sniffed ? 1 : 0;
        if (Math.random() < dt * 0.4) a.wander = V(LICK.x + (Math.random() - 0.5) * 5, 0, LICK.z + (Math.random() - 0.5) * 4);
        const w = (a.wander || V(LICK.x, 0, LICK.z)).clone().sub(a.pos).setY(0);
        a.vel.copy(w.length() > 0.5 ? w.normalize().multiplyScalar(0.5) : V());
        a.pos.addScaledVector(a.vel, dt);
        if (a.t > a.stay) { a.mode = 'leave'; a.u = 0; }
      } else if (a.mode === 'leave') {
        a.u = Math.min(1, a.u + dt * a.speed / this.leaveCurve.getLength());
        const p = this.leaveCurve.getPointAt(a.u); p.add(a.off); a.vel.copy(p).sub(a.pos).setY(0).divideScalar(Math.max(dt, 1e-3)); a.pos.x = p.x; a.pos.z = p.z;
        if (a.u >= 1) { a.obj.visible = false; a.mode = 'off'; if (a === this.tapir) return this.tapirGone('The tapir licked its fill and left. Drop on it while it is under your branch.'); }
      } else if (a.mode === 'flee') {
        a.vel.copy(a.fleeDir).multiplyScalar(a.t < 4 ? 7 : 0); a.pos.addScaledVector(a.vel, dt);
        if (a.t > 4) { a.obj.visible = false; a.mode = 'off'; }
      } else if (a.mode === 'drag') { /* moved by the struggle */ }
      a.pos.y = Math.max(H(a.pos.x, a.pos.z), -0.55);
      if (a.mode !== 'drag') this.poseAnimal(a, dt, t);
    }
    // the next visitors come once the last have gone
    if (this.state === 'play' && active === 0 && this.wave < 3 && this.waveT > 6) { this.wave++; this.waveT = 0; this.updateHud(); }
    // light the way to the trees until you are up
    if (P.perch < 0 && !P.climb) { const T = TREES.slice().sort((a, b) => a.base.distanceTo(P.pos) - b.base.distanceTo(P.pos))[0]; this.spark.goTo(T.base.clone().add(V(0, 2, 0))); this.spark.visible = true; }
    else this.spark.visible = false;
    // pigs that find you on the ground come for you
    if (P.perch < 0 && !P.leap && !this.wrestle) for (const g of this.pigs) if (g.obj.visible && g.mode !== 'off' && g.pos.distanceTo(P.pos) < 1.6 && this.state === 'play') { P.hp -= dt * 0.5; this.engine.grade.uniforms.uHurt.value = 0.5; if (Math.random() < dt * 4) audio.clack?.(); }
  }
  sendGroup(list, kind, stay, speed) {
    list.forEach((a, i) => {
      a.kind = kind; a.mode = 'walk'; a.u = -i * 0.05; a.t = 0; a.stay = stay + Math.random() * 4; a.speed = speed * (0.9 + Math.random() * 0.2); a.aware = 0; a.head = 0; a.obj.visible = true;
      a.off = V((Math.random() - 0.5) * (kind === 'pig' ? 2.2 : 0.8), 0, (Math.random() - 0.5) * (kind === 'pig' ? 2.2 : 0.8));
      a.u = Math.max(0, a.u); const p = this.trailCurve.getPointAt(0).add(a.off).add(V(i * 1.3, 0, i * 0.6)); a.pos.copy(p); a.pos.y = H(p.x, p.z);
    });
  }
  tapirGone(text) {
    if (this.state !== 'play') return;
    this.onFail?.(text, 'The tapir got away');
  }

  // ---------- the struggle ----------
  wrestleControl(dt) {
    const W = this.wrestle;
    W.b += input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) * 1.9 * dt;
  }
  wrestleUpdate(dt, t) {
    const W = this.wrestle, P = this.player, A = this.tapir;
    W.t += dt;
    // the tapir bucks and swerves; you have to lean against it
    W.drift = Math.sin(W.t * 1.7) * 0.9 + Math.sin(W.t * 3.9 + 1) * 0.5;
    W.kick -= dt;
    if (W.kick <= 0) { W.kick = 0.8 + Math.random() * 0.9; W.b += (Math.random() < 0.5 ? -1 : 1) * (0.28 + Math.random() * 0.2); this.shake(0.35); audio.thud?.(); }
    W.b += W.drift * 0.55 * dt;
    W.b = clamp(W.b, -1.2, 1.2);
    if (Math.abs(W.b) > 0.75) W.out += dt; else W.out = Math.max(0, W.out - dt * 0.5);
    ui.hud.meter2(clamp(1 - Math.abs(W.b) / 0.75, 0, 1), 'Balance');
    // dragged toward the water
    const goal = V(-46, 0, -44);
    const d = goal.clone().sub(A.pos).setY(0); const dir = d.normalize();
    A.vel.copy(dir).multiplyScalar(3.6 * (1 - W.t / 9));
    A.pos.addScaledVector(A.vel, dt); A.pos.y = Math.max(H(A.pos.x, A.pos.z), -0.55);
    A.yaw = angleDamp(A.yaw, Math.atan2(-dir.x, -dir.z) + Math.sin(W.t * 2) * 0.4, 4, dt);
    A.ph += dt * 9;
    quadPose(A.bones, A.ph, 1.6 * (1 - W.t / 9), t, {});
    A.obj.position.copy(A.pos); A.obj.rotation.y = A.yaw; A.holder.rotation.z = -W.b * 0.25;
    P.pos.copy(A.pos).add(V(0, A.len * 0.32, 0)); P.yaw = A.yaw; P.vel.set(0, 0, 0);
    P.holder.rotation.z = W.b * 0.5;
    if (Math.random() < dt * 8) this.spray.emit(A.pos.clone().setY(0.1), 2, 1.5, 0.5, 0.15);
    if (this.state !== 'play') return;
    if (W.out > 1.1) {
      P.holder.rotation.z = 0; this.wrestle = null;
      return this.onFail?.('The tapir threw you off and was gone into the water. Lean against it: A and D.', 'Thrown off');
    }
    if (W.t > 7) {
      P.holder.rotation.z = 0; A.holder.rotation.z = 0;
      this.wrestle = null; A.mode = 'dead';
      this.addScore(5000, A.pos.clone().add(V(0, 1.6, 0)), 'the tapir');
      this.finale();
    }
  }

  async finale() {
    if (this.state !== 'play') return;
    this.state = 'final';
    ui.cine(true); ui.hud.prompt(null); ui.hud.meter2(null);
    this.addScore(Math.max(0, Math.round((360 - this.elapsed) * 8)), this.player.pos.clone().add(V(0, 1.3, 0)), 'time to spare');
    audio.swell();
    this.finaleT = 0;
    this.later(2.6, async () => {
      await ui.fade(true);
      this.setMood('night');
      ui.fade(false);
      await ui.card('', 'Patience', 'Most of the hunt was waiting, and the waiting was the skill. The forest gives to the animal that can hold still longest.');
      this.later(6, async () => {
        await ui.fade(true, true);
        ui.cine(false);
        this.state = 'done';
        this.onComplete?.();
      });
    });
  }

  poseJaguar(dt, t, hs) {
    const P = this.player;
    P.ph += (P.state === 'swim' ? 2.6 : hs * 3.0 / 1.3) * dt;
    const k = P.state === 'swim' ? 0.7 : P.perch >= 0 ? 0 : hs / 2.6;
    const crouch = P.perch >= 0 ? 1.2 : P.crouch;
    quadPose(P.bones, P.ph, k, t, { crouch, pounce: P.pounce, look: P.perch >= 0 ? 0.35 : 0 });
    P.obj.position.copy(P.pos); P.obj.rotation.y = P.yaw;
    const pitch = P.leap ? (P.leap.to.y - P.leap.from.y) * -0.08 * Math.cos(P.leap.t * Math.PI) : 0;
    P.holder.rotation.x = damp(P.holder.rotation.x, pitch + (P.state === 'swim' ? -0.12 : 0), 8, dt);
  }

  splash(p, k) { this.spray.emit(V(p.x, 0.05, p.z), Math.round(6 + k * 14), 1.4 + k * 2.4, 0.6, 0.18, undefined, 0.6, V(0, 1, 0)); this.ripple(p.x, p.z, k); }
  ripple(x, z, amp) { const r = this.wu.uRip.value[this.ripN++ % 8]; r.set(x, z, shared.uTime.value, amp); }

  // ---------- camera ----------
  updateCamera(dt) {
    const P = this.player;
    const st = P.crouch;
    let dist = lerp(4.8, 3.6, st), pitch = lerp(0.26, 0.14, st) + this.camPitch, lift = lerp(0.8, 0.45, st);
    let look = P.pos.clone().add(V(-Math.sin(this.camYaw) * 1.4, lerp(0.7, 0.45, st), -Math.cos(this.camYaw) * 1.4));
    if (P.perch >= 0 || P.climb) { dist = 4.2; pitch = 0.45 + this.camPitch; look = P.pos.clone().add(V(-Math.sin(this.camYaw) * 4, -1.6, -Math.cos(this.camYaw) * 4)); }
    if (this.wrestle) { dist = 6; pitch = 0.3; this.camYaw = angleDamp(this.camYaw, this.tapir.yaw, 2, dt); }
    if (this.state === 'final') { this.finaleT += dt; dist = 6 + this.finaleT * 0.5; pitch = 0.3 + this.finaleT * 0.02; this.camYaw += dt * 0.1; }
    const off = V(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(dist);
    const want = P.pos.clone().add(off).add(V(0, lift, 0));
    want.y = Math.max(want.y, H(want.x, want.z) + 0.5, 0.35);
    this.camera.position.lerp(want, 1 - Math.exp(-6 * dt));
    this.camLook.lerp(look, 1 - Math.exp(-9 * dt));
    this.camera.lookAt(this.camLook);
    const fov = 58 + (P.sprint ? 6 : 0) - st * 4 + (P.leap ? 8 : 0);
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 5, dt); this.camera.updateProjectionMatrix(); }
  }
  attract(dt, t) {
    const a = t * 0.04;
    this.camera.position.set(MEADOWS[0].x + Math.sin(a) * 18, 3 + Math.sin(t * 0.2) * 0.5, MEADOWS[0].z + Math.cos(a) * 18);
    this.camera.lookAt(MEADOWS[0].x, 1, MEADOWS[0].z);
  }
}

// ---------- pieces ----------

// a flat fan on the water showing where a watcher is looking
function fanGeometry(r, half) {
  const g = new THREE.BufferGeometry(); const pos = [], uv = [];
  const n = 18;
  for (let i = 0; i < n; i++) {
    const a0 = -half + (i / n) * half * 2, a1 = -half + ((i + 1) / n) * half * 2;
    pos.push(0, 0, 0, -Math.sin(a0) * r, 0, -Math.cos(a0) * r, -Math.sin(a1) * r, 0, -Math.cos(a1) * r);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function makeFloodWater() {
  // tea-dark still water: mirror-like, with the forest reflected near the horizon
  const N = 256, data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -AREA + (i + 0.5) / N * AREA * 2, z = -AREA + (j + 0.5) / N * AREA * 2;
    data.set([clamp(-H(x, z) / 1.8, 0, 1) * 255, 0, 0, 255], (j * N + i) * 4);
  }
  const tex = new THREE.DataTexture(data, N, N); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const u = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uT: { value: 0 }, uDepth: { value: null }, uArea: { value: AREA },
    uShallow: { value: new THREE.Color('#4e4424') }, uDeep: { value: new THREE.Color('#0e0c06') },
    uZen: { value: new THREE.Color('#78a2b2') }, uHor: { value: new THREE.Color('#dfe4cc') },
    uSun: { value: V(-0.6, 0.5, 0.4).normalize() }, uSunC: { value: new THREE.Color('#ffe2b0') },
    uRip: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -100, 0)) },
  }]);
  u.uDepth.value = tex;
  const m = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, fog: true,
    vertexShader: `varying vec3 vW; varying float vFogDepth;
      void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vec4 mv = viewMatrix * w; vFogDepth = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uT, uArea; uniform sampler2D uDepth; uniform vec3 uShallow, uDeep, uZen, uHor, uSun, uSunC; uniform vec4 uRip[8];
      uniform vec3 fogColor; uniform float fogNear, fogFar; varying vec3 vW; varying float vFogDepth;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      float wav(vec2 p){ return n(p * 1.3 + vec2(uT * 0.12, uT * 0.05)) + n(p * 3.1 - vec2(uT * 0.08, -uT * 0.11)) * 0.4; }
      void main(){
        vec2 uv = (vW.xz + uArea) / (2.0 * uArea);
        float depth = texture2D(uDepth, uv).r * 1.8;
        vec2 p = vW.xz; float e = 0.1;
        float a0 = wav(p), ax = wav(p + vec2(e, 0.0)), az = wav(p + vec2(0.0, e));
        vec2 g = vec2(ax - a0, az - a0) / e * 0.02;
        for (int i = 0; i < 8; i++) {
          vec4 r = uRip[i]; float age = uT - r.z; if (age < 0.0 || age > 4.0) continue;
          vec2 dv = p - r.xy; float d = length(dv) + 1e-4; float front = d - age * 1.6;
          g += dv / d * cos(d * 10.0 - age * 9.0) * exp(-front * front * 2.5) * exp(-age * 1.2) * r.w * 0.9;
        }
        vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
        vec3 Vd = normalize(cameraPosition - vW);
        float fr = 0.03 + 0.97 * pow(1.0 - max(dot(N, Vd), 0.0), 5.0);
        vec3 R = reflect(-Vd, N);
        vec3 sky = mix(uHor, uZen, clamp(R.y * 1.5, 0.0, 1.0));
        // under the canopy most of what the water reflects is leaves and trunks
        sky = mix(sky, vec3(0.05, 0.07, 0.035), smoothstep(0.6, 0.05, R.y) * 0.85);
        vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 1.2, depth));
        float sp = pow(max(dot(R, uSun), 0.0), 220.0);
        vec3 c = mix(body, sky, clamp(fr * 0.95 + 0.08, 0.0, 1.0)) + uSunC * sp * 2.5;
        float edge = smoothstep(0.1, 0.0, depth);
        c = mix(c, vec3(0.5, 0.46, 0.32), edge * 0.3);
        float alpha = clamp(mix(0.45, 0.96, smoothstep(0.0, 0.7, depth)) + fr * 0.3, 0.0, 1.0);
        c = mix(c, fogColor, smoothstep(fogNear, fogFar, vFogDepth));
        gl_FragColor = vec4(c, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const g = new THREE.PlaneGeometry(AREA * 2, AREA * 2, 1, 1); g.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 2;
  return mesh;
}
