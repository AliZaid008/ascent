import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, quadRig, quadPose, lizardRig, lizardPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addSway, addCaustics, shared, glowTexture, ease } from '../core/util.js';
import { Motes, Bursts, skyDome, waterSurface, godRays } from '../world/underwater.js';
import { Spark } from '../world/spark.js';
import { trunkGeometry, leafClump, fernGeometry, palmTree } from './canopy.js';

export const meta = {
  id: 'otter', num: 9, name: 'Otter', place: 'The River', move: 'Dive', gift: 'Family',
  text: 'A giant otter in a family of eight. Fish the black river together, teach the pups, and drive a caiman off your den.',
  blurb: 'Alone you are quick. Together you are dangerous.',
  par: 300, scoreFor3: 30000,
  controls: [['W / S', 'Swim or run, back off'], ['Mouse', 'Steer and look (click to lock)'], ['A+D', 'Turn without the mouse'], ['Shift', 'Sprint'], ['Space', 'Dive, kick under water'], ['F', 'Bite, carry, let go'], ['E', 'Call the family']],
  grade: { lift: [0.015, 0.01, 0.0], gain: [1.04, 1.0, 0.94], sat: 1.04, contrast: 1.1, vignette: 0.42, warp: 0, bloom: [0.5, 0.6, 0.82], exposure: 1.0, tilt: 0.5 },
};

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const nz = makeNoise(19);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// ---------- the river ----------
// a black-water river bending east; the current runs toward +x
export const cz = x => Math.sin(x * 0.03) * 7 + Math.sin(x * 0.011 + 1) * 4;
const W = x => 11 + Math.sin(x * 0.05 + 2) * 1.5;
const X0 = -62, X1 = 72, AREA = 110;
const SURF = -0.16;                                   // where a swimming otter's feet sit
const DEN = (() => { const x = -30; return { x, z: cz(x) + W(x) + 2.4 }; })();
const DEN_P = V(DEN.x, 0.9, DEN.z);
const NOON = V(0.3, 0.92, 0.25).normalize();   // the noon sun, as in setMood
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const DEN_W = V(DEN.x + 0.4, 0, cz(DEN.x) + W(DEN.x) - 0.6);   // the water at the foot of the slide
const POOL = (() => { const x = 16; return { x, z: cz(x) - W(x) - 1.8, r: 6 }; })();
const NET = (() => { const x = 24; return { x, z0: cz(x) - 1.5, z1: cz(x) + W(x) - 0.4, y0: -2.3 }; })();
const LOGS = [[-19, 0.55, 3.6], [-7, 0.2, 3.2], [5, -0.62, 3.4]].map(([x, f, len]) => ({ x, z: cz(x) + f * W(x), len, yaw: 0.3 + f * 0.6 }));
const SCHOOLS = [{ x0: -14, x1: 10, n: 7, kind: 'piracanjuba', len: 0.5 }, { x0: 4, x1: 40, n: 7, kind: 'pirapitinga_nattereri', len: 0.46 }, { x0: -24, x1: 30, n: 6, kind: 'piracanjuba', len: 0.48 }];
const CUR = 1.25;

export function H(x, z) {
  const c = cz(x), w = W(x), a = Math.abs(z - c);
  let h;
  if (a < w) { const t = a / w; h = lerp(-3.4, -0.4, t * t) + nz.fbm(x * 0.07, z * 0.07, 2) * 0.5 * (1 - t); }
  else { const e = a - w; h = -0.4 + sstep(0, 3.6, e) * 1.9 + e * 0.04 + nz.fbm(x * 0.05, z * 0.05, 3) * 0.9 * sstep(1, 7, e); }
  // the backwater on the south bank, calm and shallow
  const dp = Math.hypot(x - POOL.x, (z - POOL.z) * 1.25);
  if (dp < POOL.r + 3.5) h = Math.min(h, lerp(-1.5 + nz.n2(x * 0.3, z * 0.3) * 0.2, h, sstep(POOL.r - 1.5, POOL.r + 3.5, dp)));
  // the den's clearing up on the north bank
  const dd = Math.hypot(x - DEN.x, z - DEN.z);
  if (dd < 6.5) h = lerp(0.9 + nz.n2(x * 0.6, z * 0.6) * 0.06, h, sstep(3.2, 6.5, dd));
  // the far forest floor climbs away from the water
  h += sstep(W(x) + 10, W(x) + 30, a) * 3;
  return h;
}

// the current at a point, along the river and strongest mid-channel
function flowAt(x, z, out) {
  const c = cz(x), w = W(x), t = (z - c) / w;
  const dcz = (cz(x + 0.5) - cz(x - 0.5));
  const k = Math.max(0, 1 - t * t) * (Math.hypot(x - POOL.x, (z - POOL.z) * 1.25) < POOL.r + 1 ? 0 : 1);
  const l = Math.hypot(1, dcz);
  return out.set(CUR * k / l, 0, CUR * k * dcz / l);
}

const otterRig = quadRig({
  hips: [0.15, 0.08], chest: [0.16, -0.18], neck: [0.18, -0.28], head: [0.2, -0.36],
  tail: [0.13, 0.2], tail2: [0.1, 0.36],
  legX: 0.05, belly: 0.1, knee: 0.05, front: -0.21, back: 0.12,
  headCut: -0.32, neckCut: -0.25, tailCut: 0.2,
});

// paddling at the surface, or the whole body rippling under water
function swimPose(b, ph, k, t, o = {}) {
  const und = o.under ?? 0, turn = o.turn ?? 0, bite = o.bite ?? 0, peri = o.peri ?? 0;
  const w = Math.sin(ph), w2 = Math.sin(ph - 1.1), w3 = Math.sin(ph - 2.1);
  const amp = 0.06 + 0.12 * k;
  b.hips.position.y = b.hips.userData.rest.y;
  b.hips.rotation.set(w * amp * und, -turn * 0.15, 0);
  b.chest.rotation.set(-w * amp * 0.8 * und - peri * 0.25, turn * 0.25, 0);
  b.neck.rotation.set(-0.18 * (1 - und) * (1 - peri) + (o.look ?? 0) * 0.5 - bite * 0.35 + peri * 0.35, turn * 0.3 + Math.sin(t * 0.8) * 0.15 * peri, 0);
  b.head.rotation.set(bite * 0.2 + (o.look ?? 0) * 0.3 + peri * 0.25, turn * 0.3, 0);
  b.tail.rotation.set(w2 * (0.25 + 0.3 * k) * und + Math.sin(t * 2.6) * 0.08 * (1 - und) + peri * 0.6, (1 - und) * Math.sin(ph * 0.5) * 0.3 * (0.3 + k) - turn * 0.3, 0);
  b.tail2.rotation.set(w3 * (0.35 + 0.35 * k) * und + peri * 0.3, (1 - und) * Math.sin(ph * 0.5 - 0.9) * 0.35 * (0.3 + k), 0);
  for (const s of ['L', 'R']) {
    const lr = s === 'L' ? 0 : Math.PI;
    const pad = Math.sin(ph * 1.4 + lr) * 0.8 * (0.25 + k) * (1 - und);
    b['arm' + s].rotation.set(pad * (1 - peri) - und * 1.25 + peri * 0.9, 0, 0);
    b['fore' + s].rotation.set(-0.4 * (1 - und) - peri * 1.1, 0, 0);
    b['thigh' + s].rotation.set(Math.sin(ph * 1.4 + lr + Math.PI) * 0.7 * (0.25 + k) * (1 - und) - und * 1.35, 0, 0);
    b['shin' + s].rotation.set(-0.25 * und + 0.3 * (1 - und), 0, 0);
  }
}

export class River extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'river'; this.musicRoot = 92; this.timers = []; }

  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    this.hi = hi;
    const S = this.scene;
    const R = rng(9);
    this.fogLin = new THREE.Fog('#c8c0a4', 30, 170);
    this.fogUnder = new THREE.FogExp2('#3a240f', 0.12);
    S.fog = this.fogLin;
    this.hemi = new THREE.HemisphereLight('#d8e4d0', '#4a3a26', 0.9); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffe0b0', 2.6); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -26; c.right = 26; c.top = 26; c.bottom = -26; c.near = 1; c.far = 160;
      this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.04;
    }
    this.fill = new THREE.PointLight('#ffb27a', 0, 9, 1.6); S.add(this.fill);
    this.sky = skyDome('#6fa3c0', '#e8dcc0'); this.sky.visible = true; S.add(this.sky);

    // ---------- ground: banks, mud, the river bed ----------
    {
      const g = new THREE.PlaneGeometry(X1 - X0 + 90, 130, hi ? 300 : 210, hi ? 150 : 105); g.rotateX(-Math.PI / 2);
      g.translate((X0 + X1) / 2, 0, 0);
      const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
      const mud = new THREE.Color('#5c4330'), wet = new THREE.Color('#3a2a1c'), bed = new THREE.Color('#6e5032'), sand = new THREE.Color('#b08a58'), litter = new THREE.Color('#6b5233'), moss = new THREE.Color('#4f5a26');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), h = H(x, z);
        p.setY(i, h);
        if (h < -0.6) c.copy(bed).lerp(sand, clamp(nz.n2(x * 0.15, z * 0.15) * 0.6 + 0.2, 0, 0.5));
        else if (h < 0.15) c.copy(wet).lerp(mud, sstep(-0.6, 0.15, h));
        else { c.copy(mud).lerp(litter, sstep(0.15, 0.9, h)); c.lerp(moss, clamp(nz.n2(x * 0.09, z * 0.09) * 0.9 + 0.1, 0, 0.7) * sstep(0.4, 1.4, h)); }
        c.multiplyScalar(0.9 + nz.n2(x * 0.8, z * 0.8) * 0.12);
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeVertexNormals();
      this.ground = new THREE.Mesh(g, addCaustics(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), { strength: 0.7, scale: 0.5, surface: 6, maxY: -0.25 }));
      this.ground.receiveShadow = true; S.add(this.ground);
    }
    progress(0.12);

    // ---------- water ----------
    this.water = makeRiverWater(); S.add(this.water);
    this.wu = this.water.material.uniforms; this.ripN = 0;
    this.under = waterSurface(0, 420); this.under.visible = false; S.add(this.under);
    this.under.material.uniforms.uDeep.value.set('#3e2610'); this.under.material.uniforms.uBright.value.set('#e0a85c');
    this.rays = godRays(hi ? 60 : 30, { x0: X0, x1: X1, z0: -20, z1: 20 }, 0, '#ffcf8a'); this.rays.visible = false; S.add(this.rays);
    progress(0.2);

    // ---------- the forest ----------
    {
      const trunkG = trunkGeometry(), leafG = leafClump();
      const n = hi ? 280 : 160;
      const trunkM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
      const leafM = addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), 0.12, 0.7, 0.05);
      const trunks = new THREE.InstancedMesh(trunkG, trunkM, n), leaves = new THREE.InstancedMesh(leafG, leafM, n * 4);
      const D = new THREE.Object3D(), tint = new THREE.Color();
      let k = 0, kl = 0;
      for (let tries = 0; k < n && tries < n * 6; tries++) {
        const x = X0 - 20 + R() * (X1 - X0 + 40);
        const side = R() < 0.5 ? -1 : 1;
        const e = R() < 0.3 ? 1.2 + R() * 3 : 4 + Math.pow(R(), 1.6) * 30;
        const z = cz(x) + side * (W(x) + e);
        if (Math.hypot(x - DEN.x, z - DEN.z) < 5.5) continue;
        if (Math.hypot(x - POOL.x, (z - POOL.z) * 1.25) < POOL.r + 2) continue;
        const y = H(x, z);
        const near = e < 4.5;
        const r = near ? 0.28 + R() * 0.3 : 0.35 + R() * 0.7, h = near ? 7 + R() * 6 : 11 + R() * 14;
        // trees on the very edge lean out over the water for the light
        const lean = near ? 0.22 + R() * 0.3 : (R() - 0.5) * 0.1;
        D.position.set(x, y - 0.2, z); D.rotation.set(-side * lean, R() * 6.28, 0, 'XYZ'); D.scale.set(r, h, r); D.updateMatrix();
        // keep the den's clearing in the midday sun: a tree whose crown would throw its shadow there is left out
        // (its random draws still happen, so everything placed after it stays where it was)
        const shades = Math.hypot(x - (DEN.x + NOON.x / NOON.y * h), z - (DEN.z + NOON.z / NOON.y * h)) < 5;
        trunks.setMatrixAt(k, shades ? ZERO : D.matrix);
        trunks.setColorAt(k, tint.setHSL(0.08, 0.12 + R() * 0.1, 0.75 + R() * 0.3));
        const top = V(0, h, 0).applyEuler(D.rotation).add(D.position);
        const clumps = near ? 2 + (R() * 2 | 0) : 3 + (R() * 2 | 0);
        for (let j = 0; j < clumps && kl < n * 4; j++) {
          const s = (near ? 1.6 : 2.4) + R() * 2.2;
          D.position.copy(top).add(V((R() - 0.5) * s * 1.6, (R() - 0.3) * s * 0.6, (R() - 0.5) * s * 1.6));
          if (near) D.position.z -= side * s * 0.5;
          D.rotation.set(R(), R() * 6, R()); D.scale.set(s, s * (0.55 + R() * 0.25), s); D.updateMatrix();
          leaves.setMatrixAt(kl, shades ? ZERO : D.matrix); leaves.setColorAt(kl, tint.setHSL(0.24 + R() * 0.06, 0.3, 0.75 + R() * 0.3)); kl++;
        }
        k++;
      }
      trunks.count = k; leaves.count = kl;
      trunks.castShadow = leaves.castShadow = hi; trunks.receiveShadow = true;
      S.add(trunks, leaves);
      // palms along the water
      for (let i = 0; i < (hi ? 26 : 16); i++) {
        const x = X0 + R() * (X1 - X0), side = R() < 0.5 ? -1 : 1, z = cz(x) + side * (W(x) + 1.5 + R() * 5);
        if (Math.hypot(x - DEN.x, z - DEN.z) < 5) continue;
        const pt = palmTree(6 + R() * 5, R); pt.position.set(x, H(x, z) - 0.1, z); pt.rotation.y = side > 0 ? -Math.PI / 2 + (R() - 0.5) : Math.PI / 2 + (R() - 0.5); pt.scale.setScalar(0.8 + R() * 0.3); S.add(pt);
      }
      // ferns and low leaves on the banks
      const fern = fernGeometry();
      const fn = hi ? 1400 : 700;
      const ferns = new THREE.InstancedMesh(fern, addSway(new THREE.MeshStandardMaterial({ vertexColors: true, color: '#5e8a34', roughness: 0.8, side: THREE.DoubleSide }), 0.18, 1.2, 0.6), fn);
      let kf = 0;
      for (let tries = 0; kf < fn && tries < fn * 4; tries++) {
        const x = X0 - 10 + R() * (X1 - X0 + 20), side = R() < 0.5 ? -1 : 1, z = cz(x) + side * (W(x) + 0.3 + Math.pow(R(), 1.5) * 16);
        const y = H(x, z); if (y < 0.05) continue;
        if (Math.hypot(x - DEN.x, z - DEN.z) < 7.5) continue;
        D.position.set(x, y, z); D.rotation.set(0, R() * 6.28, 0); D.scale.setScalar(0.8 + R() * 1.4); D.updateMatrix();
        ferns.setMatrixAt(kf, D.matrix); ferns.setColorAt(kf, tint.setHSL(0.22 + R() * 0.07, 0.45, 0.55 + R() * 0.35)); kf++;
      }
      ferns.count = kf; S.add(ferns);
      // dead trees standing in the shallows, bleached grey
      const snagG = trunkGeometry();
      const sn = 14, snags = new THREE.InstancedMesh(snagG, new THREE.MeshStandardMaterial({ vertexColors: true, color: '#b8b0a6', roughness: 0.85 }), sn);
      this.snags = [];
      for (let i = 0; i < sn; i++) {
        const x = X0 + 8 + R() * (X1 - X0 - 16), side = R() < 0.5 ? -1 : 1, z = cz(x) + side * (W(x) - 1.2 - R() * 2.2);
        if (Math.abs(x - NET.x) < 3 || Math.hypot(x - DEN_W.x, z - DEN_W.z) < 4) continue;
        D.position.set(x, H(x, z), z); D.rotation.set((R() - 0.5) * 0.2, R() * 6, (R() - 0.5) * 0.2); D.scale.set(0.18 + R() * 0.16, 2.5 + R() * 4, 0.18 + R() * 0.16); D.updateMatrix();
        snags.setMatrixAt(i, D.matrix); this.snags.push({ x, z, r: D.scale.x * 1.4 });
      }
      snags.castShadow = hi; S.add(snags);
      // rafts of water lettuce along the edges
      const rosette = rosetteGeometry();
      const rn = hi ? 700 : 380;
      const rafts = new THREE.InstancedMesh(rosette, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), rn);
      let kr = 0;
      for (let tries = 0; kr < rn && tries < rn * 5; tries++) {
        const x = X0 + R() * (X1 - X0), side = R() < 0.5 ? -1 : 1;
        const z = cz(x) + side * (W(x) - 0.3 - Math.pow(R(), 2.2) * 3.5);
        if (nz.n2(x * 0.12, z * 0.12) < 0) continue;
        if (Math.hypot(x - DEN_W.x, z - DEN_W.z) < 5 || Math.abs(x - NET.x) < 2) continue;
        D.position.set(x, 0.02, z); D.rotation.set(0, R() * 6.28, 0); D.scale.setScalar(0.25 + R() * 0.35); D.updateMatrix();
        rafts.setMatrixAt(kr, D.matrix); kr++;
      }
      rafts.count = kr; this.rafts = rafts; S.add(rafts);
    }
    progress(0.35);

    // ---------- the den, the slide and the logs ----------
    {
      const mudM = new THREE.MeshStandardMaterial({ color: '#76563a', roughness: 0.6, metalness: 0.0 });
      const mound = new THREE.Mesh(new THREE.SphereGeometry(3.2, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#7a5e42', roughness: 0.95 }));
      mound.scale.set(1.3, 0.75, 0.9); mound.position.set(DEN.x - 0.4, 0.6, DEN.z + 3.4); mound.receiveShadow = true; mound.castShadow = hi; S.add(mound);
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.62, 24), new THREE.MeshBasicMaterial({ color: '#0b0705' }));
      hole.scale.set(1.2, 0.75, 1); hole.position.set(DEN.x - 0.3, 1.25, DEN.z + 0.9); hole.rotation.x = -0.25; S.add(hole);
      // roots hanging over the mouth of the den
      for (let i = 0; i < 9; i++) {
        const a = -1.3 + i * 0.32;
        const curve = new THREE.QuadraticBezierCurve3(V(DEN.x - 0.3 + Math.sin(a) * 1.6, 2.2, DEN.z + 1.6 + Math.cos(a) * 0.4), V(DEN.x - 0.3 + Math.sin(a) * 1.2, 1.7, DEN.z + 0.7), V(DEN.x - 0.3 + Math.sin(a) * 1.1 + (R() - 0.5) * 0.3, 0.95, DEN.z + 0.4 + R() * 0.3));
        const r = new THREE.Mesh(new THREE.TubeGeometry(curve, 8, 0.04 + R() * 0.03, 5), new THREE.MeshStandardMaterial({ color: '#5a4430', roughness: 0.9 })); S.add(r);
      }
      // the slide: a polished wet strip from the clearing into the water
      const sl = new THREE.PlaneGeometry(1.6, 1, 1, 12); sl.rotateX(-Math.PI / 2);
      const sp = sl.attributes.position;
      const a = V(DEN.x, 0, DEN.z - 1.6), b = DEN_W.clone();
      for (let i = 0; i < sp.count; i++) {
        const u = sp.getZ(i) + 0.5, x = lerp(a.x, b.x, u) + sp.getX(i), z = lerp(a.z, b.z, u);
        sp.setXYZ(i, x, H(x, z) + 0.03, z);
      }
      sl.computeVertexNormals();
      const slide = new THREE.Mesh(sl, new THREE.MeshPhysicalMaterial({ color: '#2a1c12', roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.1 })); S.add(slide);
      // the clearing is trampled flat, with old fish bones and scraped earth
      const scrape = new THREE.Mesh(new THREE.CircleGeometry(3.4, 28), mudM); scrape.rotation.x = -Math.PI / 2; scrape.position.set(DEN.x, 0.93, DEN.z); scrape.scale.set(1, 0.8, 1); scrape.receiveShadow = true; S.add(scrape);
      // the logs where tired pups can rest
      const logM = new THREE.MeshStandardMaterial({ color: '#5a4634', roughness: 0.85 });
      this.logs = LOGS.map(L => {
        const g = new THREE.Group();
        const body = new THREE.Mesh(logGeometry(L.len), logM); body.castShadow = hi; body.receiveShadow = true; g.add(body);
        const moss = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.47, L.len * 0.7, 10, 1, true, -0.8, 1.6), new THREE.MeshStandardMaterial({ color: '#56702e', roughness: 1, side: THREE.DoubleSide })); moss.rotation.z = Math.PI / 2; g.add(moss);
        g.position.set(L.x, -0.08, L.z); g.rotation.y = L.yaw; S.add(g);
        return { ...L, g, top: 0.38 };
      });
    }
    progress(0.42);

    // ---------- the gill net ----------
    {
      const g = new THREE.Group();
      const len = NET.z1 - NET.z0;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, -NET.y0, 1, 1), new THREE.MeshBasicMaterial({ map: netTexture(len, -NET.y0), transparent: true, side: THREE.DoubleSide, depthWrite: false, color: '#d9d0bc' }));
      mesh.rotation.y = Math.PI / 2; mesh.position.set(0, NET.y0 / 2, (NET.z0 + NET.z1) / 2); g.add(mesh);
      const floatM = new THREE.MeshStandardMaterial({ color: '#e0662e', roughness: 0.5 });
      this.floats = [];
      for (let z = NET.z0; z <= NET.z1; z += 0.9) { const f = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), floatM); f.scale.y = 0.7; f.position.set(0, 0.03, z); g.add(f); this.floats.push(f); }
      const line = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, len, 4), new THREE.MeshBasicMaterial({ color: '#2a2a22' })); line.rotation.x = Math.PI / 2; line.position.set(0, 0.02, (NET.z0 + NET.z1) / 2); g.add(line);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.6, 8), new THREE.MeshStandardMaterial({ color: '#6a5a46', roughness: 0.9 })); post.position.set(0, 0.6, NET.z1 + 0.3); g.add(post);
      g.position.x = NET.x; S.add(g); this.net = g;
    }

    // ---------- you ----------
    const otterTint = (k, throat) => m => {
      if (m.name === 'mamiferos_gerais_ariranha') m.color.set('#3e2a1e').multiplyScalar(k);
      if (m.name === 'marrom_medio') m.color.set('#5a3c28').multiplyScalar(k);
      if (m.name === 'creme') m.color.set(throat);
      if (m.name === 'olho') { m.roughness = 0.05; m.clearcoat = 1; }
      addRim(m, '#ffe8cc', 0.22);
    };
    const makeOtter = async (len, k, throat) => {
      const A = await instance('ariranha', { length: len, groundY: 0, roughness: 0.42, clearcoat: 0.55, sheen: 0.5, material: otterTint(k, throat) });
      const rig = autoRig(A.root, otterRig);
      A.root.traverse(o => { if (o.isMesh) o.castShadow = true; });
      const holder = new THREE.Group(); holder.add(A.obj);
      const obj = new THREE.Group(); obj.add(holder); S.add(obj);
      return { obj, holder, bones: rig.bones, pos: V(), vel: V(), yaw: 0, pitch: 0, ph: R() * 6, len, peri: 0, under: 0, swim: 0, bite: 0 };
    };
    const P = await makeOtter(1.6, 1, '#f0dcb0');
    this.player = Object.assign(P, { hp: 1, stam: 1, air: 1, state: 'land', carry: null, kickCd: 0, tangle: 0, hurtT: 0, coyote: 0, vy: 0 });
    this.carryObj = new THREE.Group(); this.carryObj.position.set(0, 0.34, -0.84); P.obj.add(this.carryObj);
    progress(0.52);

    // ---------- the family ----------
    const throats = ['#e9d2a2', '#f2e4c4', '#dcc192', '#efd9b0', '#e4caa0'];
    this.family = [];
    for (let i = 0; i < 5; i++) {
      const f = await makeOtter(1.3 + (i < 2 ? 0.2 : 0) + R() * 0.08, 0.9 + R() * 0.2, throats[i]);
      Object.assign(f, { i, mode: 'loaf', home: V(), t: R() * 4, target: V(), a: i / 5 * Math.PI * 2, call: 0 });
      this.family.push(f);
    }
    this.pups = [];
    for (let i = 0; i < 2; i++) {
      const p = await makeOtter(0.72, 1.25, '#f6ead0');
      Object.assign(p, { i, mode: 'den', stam: 1, t: 0, cry: 0, lesson: false, rested: false });
      this.pups.push(p);
    }
    progress(0.66);

    // ---------- fish ----------
    this.schools = [];
    const fishMat = m => { addRim(m, '#fff4dc', 0.3); m.clearcoat = 0.8; m.metalness = 0.25; m.roughness = 0.3; };
    for (const sd of SCHOOLS) {
      const s = { ...sd, c: V(), tgt: V(), vel: V(), herd: 0, fish: [], retarget: 0, heading: 0 };
      for (let i = 0; i < sd.n; i++) {
        const A = await instance(sd.kind, { length: sd.len * (0.85 + R() * 0.3), material: fishMat });
        S.add(A.obj);
        s.fish.push({ obj: A.obj, pos: V(), vel: V(), off: V((R() - 0.5) * 2.4, (R() - 0.5) * 0.6, (R() - 0.5) * 1.4), state: 'school', t: R() * 6, gone: 0 });
      }
      this.schools.push(s);
    }
    // a small shoal of cichlids that live in the backwater
    {
      const s = { x0: POOL.x - 3, x1: POOL.x + 3, pool: true, c: V(), tgt: V(), vel: V(), herd: 0, fish: [], retarget: 0, heading: 0 };
      for (let i = 0; i < 6; i++) {
        const A = await instance('acara', { length: 0.34 + R() * 0.06, material: fishMat });
        S.add(A.obj);
        s.fish.push({ obj: A.obj, pos: V(), vel: V(), off: V((R() - 0.5) * 2, (R() - 0.5) * 0.4, (R() - 0.5) * 1.2), state: 'school', t: R() * 6, gone: 0 });
      }
      this.poolSchool = s;
    }
    progress(0.78);

    // ---------- the black caiman ----------
    {
      const A = await instance('calango_vanzoi', { length: 4.2, groundY: 0, roughness: 0.48, clearcoat: 0.5, material: m => {
        if (m.name === 'olho') { m.color.set('#c9a040'); m.emissive = new THREE.Color('#6a4a10'); m.emissiveIntensity = 0.6; }
        else if (m.name === 'branco') m.color.set('#9a9070');
        else m.color.set(m.name === 'preto' ? '#141512' : '#2a2b22');
        addRim(m, '#d8dcc0', 0.35);
      } });
      const rig = autoRig(A.root, lizardRig);
      // a longer, flatter head than the lizard it is built on
      rig.bones.head.scale.set(1.15, 0.8, 1.9);
      A.root.scale.y *= 1.3; A.root.scale.x *= 2.2;
      rig.bones.tail2.scale.setScalar(0.8);
      A.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      const holder = new THREE.Group(); holder.add(A.obj);
      const obj = new THREE.Group(); obj.add(holder); S.add(obj); obj.visible = false;
      // the eyes catch the light
      const eyeM = new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffc860', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.0, fog: false });
      const e1 = new THREE.Sprite(eyeM); e1.scale.setScalar(0.28); e1.position.set(0.12, 0.28, -1.38);
      const e2 = e1.clone(); e2.position.x = -0.12; holder.add(e1, e2);
      this.caiman = { obj, holder, bones: rig.bones, eyeM, pos: V(), yaw: 0, ph: 0, mode: 'off', t: 0, nerve: 1, cd: 0, aim: V(), lungeDir: V(), hitDone: false, sink: 0, open: 0, stage: 0, target: null, sp: 0 };
    }
    progress(0.88);

    // ---------- small things ----------
    this.bubbles = new Bursts(hi ? 600 : 360, '#f0d8a8', true); S.add(this.bubbles.points);
    this.spray = new Bursts(hi ? 500 : 300, '#f4ecdc', false); this.spray.gravity = 9; S.add(this.spray.points);
    this.motes = new Motes(hi ? 380 : 200, 10, '#f4e2b8', 0.04); this.motes.mat.uniforms.uDrift.value.set(0.12, 0.03, 0.05); S.add(this.motes.points);
    this.spark = new Spark(S, { color: '#ffd9a0', light: false }); this.spark.group.scale.setScalar(0.45); this.spark.halo.material.opacity = 0.45;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), new THREE.MeshBasicMaterial({ color: '#ffe0a8', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })); this.ring.rotation.x = -Math.PI / 2; S.add(this.ring);
    this.camLook = V(); this.camYaw = 0; this.camPitch = 0;
    this._f = V();
    progress(1);
  }

  abilityList() {
    const a = [{ id: 'dive', key: 'Space', name: 'Dive' }, { id: 'bite', key: 'F', name: this.chapter === 1 ? 'Bite, carry' : 'Bite' }];
    if (this.chapter !== 1) a.push({ id: 'call', key: 'E', name: 'Family' });
    return a;
  }
  later(sec, fn) { this.timers.push({ t: sec, fn, ch: this.chapter }); }
  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  // ---------- light ----------
  setMood(kind) {
    this.mood = kind;
    const cfg = {
      morning: { sun: [-0.8, 0.32, 0.45], col: '#ffd6a0', int: 2.4, hemi: ['#e6ead6', '#4a3a26', 0.95], fog: ['#d6ccae', 22, 150], zen: '#7aa6bc', hor: '#efe0c0', sh: '#6a4a26', dp: '#120a04', exp: 1.0, under: ['#5a3a18', 0.06], uw: ['#3e2610', '#e6b26a'], motes: '#fff0cc' },
      noon: { sun: [0.3, 0.92, 0.25], col: '#fff2d8', int: 3.0, hemi: ['#d8ecf0', '#6a5636', 1.15], fog: ['#b9cfc4', 45, 220], zen: '#4f8fb8', hor: '#dfe8dc', sh: '#704e28', dp: '#150c05', exp: 1.0, under: ['#66431f', 0.05], uw: ['#4a2e14', '#f0c072'], motes: '#fff6dc' },
      dusk: { sun: [0.9, 0.12, -0.4], col: '#ff9a5a', int: 2.2, hemi: ['#b7a0b8', '#3a2620', 0.75], fog: ['#c08a6a', 25, 140], zen: '#4c5a86', hor: '#f0a070', sh: '#5a3a22', dp: '#0e0805', exp: 1.02, under: ['#3a2412', 0.07], uw: ['#2a1a0c', '#f09a5a'], motes: '#ffd2a8' },
      night: { sun: [-0.5, 0.6, 0.3], col: '#a8bce8', int: 0.9, hemi: ['#6a7aa8', '#221a18', 0.6], fog: ['#1a2030', 18, 110], zen: '#0e1630', hor: '#34405e', sh: '#2a2420', dp: '#06050a', exp: 1.05, under: ['#1a120c', 0.09], uw: ['#140e0a', '#8a9cc8'], motes: '#cfdcff' },
    }[kind];
    this.cfg = cfg;
    this.sunDir = V(...cfg.sun).normalize();
    this.sun.color.set(cfg.col); this.sun.intensity = cfg.int;
    this.hemi.color.set(cfg.hemi[0]); this.hemi.groundColor.set(cfg.hemi[1]); this.hemi.intensity = cfg.hemi[2];
    this.fogLin.color.set(cfg.fog[0]); this.fogLin.near = cfg.fog[1]; this.fogLin.far = cfg.fog[2];
    this.fogUnder.color.set(cfg.under[0]); this.fogUnder.density = cfg.under[1];
    const su = this.sky.material.uniforms; su.uZen.value.set(cfg.zen); su.uHor.value.set(cfg.hor); su.uSun.value.copy(this.sunDir);
    this.wu.uShallow.value.set(cfg.sh); this.wu.uDeep.value.set(cfg.dp); this.wu.uZen.value.set(cfg.zen); this.wu.uHor.value.set(cfg.hor); this.wu.uSun.value.copy(this.sunDir); this.wu.uSunC.value.set(cfg.col); this.wu.uNight.value = kind === 'night' ? 1 : 0;
    this.under.material.uniforms.uDeep.value.set(cfg.uw[0]); this.under.material.uniforms.uBright.value.set(cfg.uw[1]);
    this.engine.renderer.toneMappingExposure = cfg.exp;
    this.motes.mat.uniforms.uColor.value.set(cfg.motes);
    audio.night = kind === 'night' || kind === 'dusk';
  }
  setWorld(under) {
    if (this._under === under) return;
    this._under = under;
    this.scene.fog = under ? this.fogUnder : this.fogLin;
    this.sky.visible = !under; this.under.visible = under; this.rays.visible = under && this.mood !== 'night';
    this.motes.mat.uniforms.uColor.value.set(under ? '#d8b07a' : this.cfg.motes);
    audio.surfUnder(under ? 1 : 0);
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    this.timers = [];
    const P = this.player;
    Object.assign(P, { hp: 1, stam: 1, air: 1, carry: null, kickCd: 0, tangle: 0, hurtT: 0, pitch: 0, vy: 0 });
    P.vel.set(0, 0, 0);
    this.setCarry(null);
    this.state = 'cine';
    ui.hud.clear(); ui.hud.meter2(null);
    this.callT = 0; this.callCd = 0; this.delivered = 0; this.steps = 0; this.lessons = 0; this.denT = 0; this.bites = 0; this.dodges = 0;
    this.net.visible = chapter === 0;
    this.caiman.obj.visible = false; this.caiman.mode = 'off'; this.caiman.nerve = 1; this.caiman.stage = 0;
    this.schools.forEach((s, i) => { s.on = chapter === 0; this.resetSchool(s, i); });
    this.poolSchool.on = chapter === 1; this.resetSchool(this.poolSchool, 9);
    // the family loafs about the clearing until called
    this.family.forEach((f, i) => {
      const a = i / 5 * Math.PI * 2 + 0.4;
      f.home.set(DEN.x + Math.cos(a) * 2.3, 0, DEN.z + Math.sin(a) * 1.7 - 0.4); f.home.y = H(f.home.x, f.home.z);
      f.pos.copy(f.home); f.mode = 'loaf'; f.yaw = a + Math.PI; f.t = Math.random() * 4; f.vel.set(0, 0, 0); f.call = 0;
    });
    this.pups.forEach((p, i) => { p.mode = 'den'; p.stam = 1; p.lesson = false; p.rested = false; p.pos.set(DEN.x - 0.2 + i * 0.6, 0.95, DEN.z + 0.5); p.yaw = Math.PI; p.vel.set(0, 0, 0); p.obj.visible = true; });
    P.pos.set(DEN.x + 0.8, 0, DEN.z - 1.4); P.pos.y = H(P.pos.x, P.pos.z); P.state = 'land';
    P.yaw = Math.PI + 0.25; this.camYaw = P.yaw + Math.PI; this.camYaw = Math.atan2(Math.sin(P.yaw), Math.cos(P.yaw)); this.camPitch = 0.05;
    this.camYaw = 0.35;
    if (chapter === 0) {
      this.setMood('morning');
      ui.hud.chapter('I · The Hunt');
      await ui.card('I', 'The Hunt', 'Mist on the black river. Eight of you live in the den on the bank, and the pups are hungry. The fish are quick, but the family is quicker together.');
      ui.hud.obj('Catch fish and bring five back to the pups');
      this.prompt('Slide in and <kbd>Space</kbd> to dive · <kbd>F</kbd> to bite', 7000);
      this.later(8, () => this.prompt('Fish scatter when you rush · <kbd>E</kbd> calls the family', 7000));
      this.later(22, () => { if (this.delivered === 0) this.prompt('Orange floats mean a net below', 5000); });
    } else if (chapter === 1) {
      this.setMood('noon');
      this.pups.forEach((p, i) => { p.mode = 'follow'; p.pos.set(DEN.x - 0.6 + i * 0.8, 0, DEN.z - 1.0); p.pos.y = H(p.pos.x, p.pos.z); });
      ui.hud.chapter('II · The Pups');
      await ui.card('II', 'The Pups', 'Midday. The two pups have never crossed the river. Take them over to the backwater, show them how to catch a fish, and bring them home against the current.');
      ui.hud.obj('Lead both pups across to the backwater');
      this.prompt('Pups follow when you stay close · slow down for them', 7000);
      this.later(9, () => this.prompt('<kbd>F</kbd> carries a tired pup · logs let them rest', 7000));
      this.later(16, () => { this.caimanLurk(); });
    } else {
      this.setMood('dusk');
      this.pups.forEach((p, i) => { p.mode = 'den'; p.pos.set(DEN.x - 0.2 + i * 0.6, 0.95, DEN.z + 0.6); });
      ui.hud.chapter('III · The Den');
      await ui.card('III', 'The Den', 'Dusk. A black caiman has found the den, and the pups are inside. No otter can fight one alone. Eight of you can.');
      ui.hud.obj('Drive the caiman away from the den');
      this.prompt('<kbd>E</kbd> rings it with the family · bite its tail', 7500);
      this.later(9, () => this.prompt('Never stay in front of its jaws', 5000));
      this.caimanIn();
    }
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  updateHud() {
    if (this.chapter === 0) ui.hud.ticks(this.delivered, 5);
    else if (this.chapter === 1) ui.hud.ticks(this.steps, 4);
    else ui.hud.ticks(this.caiman.stage, 3);
  }

  resetSchool(s, i) {
    const x = s.pool ? POOL.x : lerp(s.x0, s.x1, 0.3 + (i % 3) * 0.2);
    const z = s.pool ? POOL.z : cz(x) + (i % 2 ? -3 : 3);
    s.c.set(x, s.pool ? -0.8 : -1.5, z); s.tgt.copy(s.c); s.retarget = 0; s.herd = 0;
    s.fish.forEach(f => { f.state = (s.on ? 'school' : 'off'); f.pos.copy(s.c).add(f.off); f.vel.set(0, 0, 0); f.obj.visible = s.on; f.gone = 0; f.obj.scale.setScalar(1); });
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    for (const tm of this.timers) { tm.t -= dt; if (tm.t <= 0 && tm.ch === this.chapter) tm.fn(); }
    this.timers = this.timers.filter(tm => tm.t > 0 && tm.ch === this.chapter);
    this.wu.uT.value = t;
    if (this.state === 'play') this.control(dt, t);
    if (['play', 'cine', 'final'].includes(this.state)) this.simulate(dt, t);
    if (this.state === 'attract') this.attract(dt, t); else this.updateCamera(dt);
    this.schools.forEach(s => this.schoolUpdate(s, dt, t));
    this.schoolUpdate(this.poolSchool, dt, t);
    this.familyUpdate(dt, t);
    this.pupsUpdate(dt, t);
    this.caimanUpdate(dt, t);
    if (this.net.visible) this.floats.forEach((f, i) => { f.position.y = 0.03 + Math.sin(t * 1.8 + i * 0.7) * 0.03; });
    this.spark.update(dt);
    this.bubbles.update(dt, 1.4, 1.6); this.spray.update(dt, 0, 1.2);
    this.motes.update(this.camera);
    if (this.ringT !== undefined && this.ringT < 1) {
      this.ringT += dt / 0.7;
      this.ring.scale.setScalar(0.5 + ease.out(this.ringT) * this.ringR);
      this.ring.material.opacity = (1 - this.ringT) * 0.5;
    } else this.ring.material.opacity = 0;
    const P = this.player;
    const under = this.camera.position.y < 0.0;
    this.setWorld(under);
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).addScaledVector(this.sunDir, 70); }
    else { this.sun.target.position.set(0, 0, 0); this.sun.position.copy(this.sunDir).multiplyScalar(100); }
    this.sky.position.copy(this.camera.position);
    this.under.position.x = this.camera.position.x; this.under.position.z = this.camera.position.z;
    // a soft warm light near you at dusk so the family stays readable
    this.fill.position.copy(P.pos).add(V(0, 1.6, 0)); this.fill.intensity = this.mood === 'dusk' ? 6 : this.mood === 'night' ? 4 : 0;
    const u = this.engine.grade.uniforms;
    const pp = P.pos.clone().add(V(0, 0.3, 0)).project(this.camera);
    u.uFocus.value = damp(u.uFocus.value, clamp(pp.y * 0.5 + 0.5, 0.25, 0.75), 6, dt);
    u.uHurt.value = Math.max(0, u.uHurt.value - dt * 1.4);
    u.uFlash.value = Math.max(0, (u.uFlash.value || 0) - dt * 3);
    u.uSat.value = damp(u.uSat.value, under ? 0.82 : meta.grade.sat, 4, dt);
  }

  // ---------- you ----------
  control(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    const dive = P.state === 'dive';
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, dive ? -1.15 : -0.35, dive ? 1.0 : 0.85);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 2.0 * dt;
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    if (P.tangle > 0) {
      // caught in the net: thrash free
      P.vel.multiplyScalar(Math.exp(-6 * dt));
      if (input.hit('Space') || input.hit('KeyW')) { P.tangle -= 1; this.shake(0.15); audio.splash(); this.bubbles.emit(P.pos.clone().add(V(0, 0.3, 0)), 10, 2, 0.6, 0.14); }
      if (P.tangle <= 0) { P.tangle = 0; ui.hud.alert('Free', false, 1000); this.netCd = 2.5; }
      ui.hud.ability('dive', 1, true);
      return;
    }
    const sprint = input.any('ShiftLeft', 'ShiftRight') && P.stam > 0.05 && fwd > 0;
    P.stam = clamp(P.stam + (sprint ? -0.22 : 0.16) * dt, 0, 1);
    const carryK = P.carry === 'pup' ? 0.72 : 1;
    if (dive) {
      // swim in three dimensions, toward where you look
      const pitch = this.camPitch;
      const dir = V(-Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(this.camYaw) * Math.cos(pitch));
      P.kickCd = Math.max(0, P.kickCd - dt);
      if (input.hit('Space') && P.kickCd <= 0 && P.stam > 0.1) {
        P.vel.addScaledVector(dir, 3.2); P.kickCd = 0.55; P.stam -= 0.1; audio.dash();
        this.bubbles.emit(P.pos.clone().add(V(0, 0.3, 0)), 12, 1.6, 0.7, 0.12);
      }
      const speed = (sprint ? 5.2 : 3.6) * carryK;
      const want = dir.multiplyScalar(fwd > 0 ? speed * fwd : fwd * 1.2);
      P.vel.lerp(want, 1 - Math.exp(-(fwd ? 2.6 : 1.2) * dt));
      // a little natural lift when you stop swimming
      if (!fwd) P.vel.y += 0.5 * dt;
    } else {
      const dir = V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
      const swim = P.state === 'swim';
      const speed = (swim ? (sprint ? 4.6 : 3.0) : (sprint ? 6.0 : 3.4)) * carryK;
      const want = dir.multiplyScalar(fwd > 0 ? speed * fwd : fwd * 1.4);
      const k = swim ? 3.2 : 9;
      P.vel.x = damp(P.vel.x, want.x, k, dt); P.vel.z = damp(P.vel.z, want.z, k, dt);
      if (input.hit('Space')) {
        if (swim) this.dive();
        else if (P.coyote > 0) { P.vy = 4.4; P.coyote = 0; P.state = 'air'; audio.scurry(0.6); }
      }
    }
    if (input.hit('KeyF') || input.mouse.clicked) this.act();
    if (input.hit('KeyE') && this.chapter !== 1) this.callFamily();
    ui.hud.ability('dive', P.state === 'dive' ? 1 - P.kickCd / 0.55 : 1, false);
    ui.hud.ability('bite', 1 - P.bite, !!P.carry);
    if (this.chapter !== 1) ui.hud.ability('call', 1 - this.callCd / 10, this.callT > 0);
  }

  dive() {
    const P = this.player;
    P.state = 'dive'; P.vel.y = -2.6; P.vel.x *= 1.2; P.vel.z *= 1.2;
    this.camPitch = -0.45;
    audio.plunge();
    this.splashAt(P.pos, 0.8);
    this.bubbles.emit(P.pos.clone().add(V(0, -0.2, 0)), 22, 2.2, 0.9, 0.14);
  }

  mouth(out = V()) {
    const P = this.player;
    const f = V(-Math.sin(P.yaw) * Math.cos(P.pitch), Math.sin(P.pitch), -Math.cos(P.yaw) * Math.cos(P.pitch));
    return out.copy(P.pos).add(V(0, P.len * 0.2, 0)).addScaledVector(f, P.len * 0.5);
  }

  // F: bite whatever is in front of you, or let go of what you carry
  act() {
    const P = this.player;
    if (P.bite > 0.2) return;
    P.bite = 1;
    const m = this.mouth();
    if (P.carry === 'fish') {
      // let it go: near a pup in the backwater it becomes a lesson
      if (this.chapter === 1) {
        const pup = this.pups.find(p => p.mode === 'pool' && !p.lesson && p.pos.distanceTo(P.pos) < 2.6);
        if (pup) { this.teach(pup); return; }
      }
      this.releaseFish(); return;
    }
    if (P.carry === 'pup') { this.dropPup(); return; }
    // a pup that needs carrying
    if (this.chapter === 1) {
      const pup = this.pups.find(p => (p.mode === 'tired' || p.mode === 'follow' || p.mode === 'rest') && p.pos.distanceTo(P.pos) < 1.9);
      if (pup && (pup.mode === 'tired' || pup.stam < 0.5)) { this.pickPup(pup); return; }
    }
    // the caiman's tail
    if (this.chapter === 2 && this.caiman.obj.visible && this.caiman.mode !== 'flee') {
      const C = this.caiman;
      const back = V(Math.sin(C.yaw), 0, Math.cos(C.yaw));
      const tail = C.pos.clone().addScaledVector(back, 1.5);
      if (m.distanceTo(tail.setY(Math.min(m.y, -0.2))) < 1.5 || P.pos.distanceTo(C.pos.clone().addScaledVector(back, 1.1)) < 1.3) { this.biteCaiman(); return; }
    }
    // a fish
    let best = null, bd = 1.15;
    for (const s of [...this.schools, this.poolSchool]) {
      if (!s.on) continue;
      for (const f of s.fish) { if (f.state !== 'school' && f.state !== 'flee') continue; const d = f.pos.distanceTo(m); if (d < bd) { bd = d; best = { f, s }; } }
    }
    audio.snap(0.5);
    if (best) this.catchFish(best.f, best.s);
    else if (P.state === 'dive') this.bubbles.emit(m, 6, 1, 0.4, 0.1);
  }

  catchFish(f, s) {
    const P = this.player;
    f.state = 'held'; f.obj.visible = false; f.gone = 12;
    this.setCarry('fish', f);
    this.hitstop(70); this.shake(0.18);
    audio.grab(); audio.splash();
    this.bubbles.emit(this.mouth(), 18, 2, 0.7, 0.14);
    const together = s.herd > 0;
    this.addScore(together ? 450 : 300, this.mouth(), together ? 'together' : 'catch');
    if (this.chapter === 0) { ui.hud.obj('Take it back to the pups at the den'); this.spark.goTo(DEN_P.clone().add(V(0, 1.6, 0))); }
    if (this.chapter === 1) ui.hud.obj('Let the fish go next to a pup');
  }
  releaseFish() {
    const P = this.player;
    const f = this.carryRef;
    this.setCarry(null);
    if (!f) return;
    // it swims off, dazed, and goes back to its school
    f.state = 'flee'; f.obj.visible = true; f.pos.copy(this.mouth()); f.vel.set((Math.random() - 0.5) * 2, -0.5, (Math.random() - 0.5) * 2);
    f.gone = 0;
    if (f.pos.y > -0.3) f.pos.y = -0.3;
  }
  setCarry(kind, ref = null) {
    const P = this.player;
    P.carry = kind; this.carryRef = ref;
    this.carryObj.clear();
    if (kind === 'fish' && ref) {
      const m = ref.obj.clone(); m.visible = true; m.position.set(0, 0, 0); m.rotation.set(0, Math.PI / 2, 0.3); m.scale.setScalar(1 / P.obj.scale.x);
      this.carryObj.add(m);
    }
    ui.hud.ability('bite', 1, !!kind);
  }

  callFamily() {
    if (this.callCd > 0) { ui.hud.alert('The family is still coming', false, 900); return; }
    const P = this.player;
    this.callCd = 10; this.callT = this.chapter === 2 ? 7 : 6;
    audio.otterCall(1);
    setTimeout(() => audio.otterCall(0.6, 1.2), 260);
    this.ringR = 9; this.ringT = 0; this.ring.position.set(P.pos.x, Math.max(P.pos.y, 0) + 0.05, P.pos.z);
    P.peri = 1;
    if (this.chapter === 0) {
      // drive the nearest school toward you
      let best = null, bd = 30;
      for (const s of this.schools) { const d = s.c.distanceTo(P.pos); if (d < bd) { bd = d; best = s; } }
      if (best) { best.herd = 6; this.herding = best; this.family.forEach(f => f.mode = 'herd'); this.addScore(100, P.pos.clone().add(V(0, 1, 0)), 'family'); }
      else ui.hud.alert('No fish near enough', false, 1200);
    } else if (this.chapter === 2) {
      this.family.forEach(f => f.mode = 'mob');
      this.addScore(150, P.pos.clone().add(V(0, 1, 0)), 'family');
    }
  }

  simulate(dt, t) {
    const P = this.player;
    P.bite = Math.max(0, P.bite - dt * 3);
    P.hurtT = Math.max(0, P.hurtT - dt);
    this.callCd = Math.max(0, this.callCd - dt); this.callT = Math.max(0, this.callT - dt);
    this.netCd = Math.max(0, (this.netCd || 0) - dt);
    const fl = flowAt(P.pos.x, P.pos.z, this._f);
    const g = H(P.pos.x, P.pos.z);
    if (P.state === 'land' || P.state === 'air') {
      if (P.state === 'air') { P.vy -= 18 * dt; P.pos.y += P.vy * dt; }
      P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
      const ng = H(P.pos.x, P.pos.z);
      if (P.state === 'land') { P.pos.y = damp(P.pos.y, ng, 20, dt); P.coyote = 0.12; }
      else if (P.pos.y <= ng) { P.pos.y = ng; P.state = 'land'; audio.step(); }
      P.coyote = Math.max(0, P.coyote - dt);
      if (ng < -0.32) { P.state = 'swim'; P.pos.y = SURF; this.splashAt(P.pos, P.vy < -2 ? 1 : 0.5); audio.splash(); P.vy = 0; }
    } else if (P.state === 'swim') {
      P.pos.x += (P.vel.x + fl.x * 0.75) * dt; P.pos.z += (P.vel.z + fl.z * 0.75) * dt;
      P.pos.y = damp(P.pos.y, SURF + Math.sin(t * 2.2) * 0.03, 8, dt);
      if (H(P.pos.x, P.pos.z) > -0.3) { P.state = 'land'; audio.step(); }
      P.air = Math.min(1, P.air + dt * 0.6);
    } else if (P.state === 'dive') {
      P.pos.addScaledVector(P.vel, dt);
      P.pos.x += fl.x * 0.5 * dt; P.pos.z += fl.z * 0.5 * dt;
      const bed = H(P.pos.x, P.pos.z) + 0.15;
      if (P.pos.y < bed) { P.pos.y = bed; P.vel.y = Math.max(0, P.vel.y); }
      if (P.pos.y > SURF - 0.05 && P.vel.y > -0.2) this.surface();
      if (bed > SURF) { P.state = 'land'; P.pos.y = H(P.pos.x, P.pos.z); }
      if (this.state === 'play') {
        P.air = Math.max(0, P.air - dt / 26);
        if (P.air < 0.25 && !this._airMsg) { this._airMsg = true; ui.hud.alert('Air. Go up', true, 1500); audio.alert(); }
        if (P.air <= 0) P.hp -= dt * 0.14;
      }
      // the net
      if (this.net.visible && !this.netCd && P.tangle <= 0 && Math.abs(P.pos.x - NET.x) < 0.45 && P.pos.z > NET.z0 && P.pos.z < NET.z1 && P.pos.y > NET.y0) {
        P.tangle = 6; P.hp -= 0.08; P.vel.set(0, 0, 0); this.shake(0.4); audio.hurt(); this.engine.grade.uniforms.uHurt.value = 0.5;
        ui.hud.alert('Caught in the net. Thrash free', true, 1800); this.prompt('Mash <kbd>Space</kbd> to break free', 3000); this.breakCombo();
      }
    }
    if (P.air > 0.35) this._airMsg = false;
    // keep inside the river valley
    const d = P.pos.z - cz(P.pos.x), lim = W(P.pos.x) + 7;
    if (Math.abs(d) > lim) P.pos.z = cz(P.pos.x) + Math.sign(d) * lim;
    P.pos.x = clamp(P.pos.x, X0, X1);
    for (const s of this.snags) { const dx = P.pos.x - s.x, dz = P.pos.z - s.z, dd = Math.hypot(dx, dz); if (dd < s.r + 0.4 && dd > 0) { P.pos.x = s.x + dx / dd * (s.r + 0.4); P.pos.z = s.z + dz / dd * (s.r + 0.4); } }
    // body
    const sp = P.vel.length();
    const hs = Math.hypot(P.vel.x, P.vel.z);
    if (hs > 0.3) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), P.state === 'dive' ? 6 : 9, dt);
    const wantPitch = P.state === 'dive' && sp > 0.3 ? Math.asin(clamp(P.vel.y / sp, -1, 1)) : 0;
    P.pitch = damp(P.pitch, wantPitch, 6, dt);
    P.peri = damp(P.peri, 0, 1.2, dt);
    this.poseActor(P, dt, t, sp, P.state === 'dive' ? 1 : P.state === 'swim' ? 0 : -1);
    // splashes and bubbles as you go
    if (P.state === 'swim' && hs > 1.2 && Math.random() < dt * 8) { this.spray.emit(P.pos.clone().add(V(0, 0.3, 0)), 2, 0.8, 0.5, 0.14, undefined, 0.5, V(0, 1, 0)); }
    if (P.state === 'swim' && hs > 0.8 && Math.random() < dt * 3) this.ripple(P.pos.x, P.pos.z, 0.35);
    if (P.state === 'dive' && Math.random() < dt * (2 + sp)) this.bubbles.emit(P.pos.clone().add(V(0, 0.35, 0)), 1, 0.4, 0.8, 0.08);
    if (P.state === 'land' && hs > 1 && Math.random() < dt * hs * 1.2) audio.step();
    if (this.state !== 'play') return;
    // vitals
    P.hp = Math.min(1, P.hp + dt * 0.012);
    ui.hud.vital(P.hp, P.air < 0.25 && P.state === 'dive' ? 'Strength · air' : 'Strength');
    if (P.state === 'dive' || P.air < 0.98) ui.hud.meter2(P.air, P.air < 0.25 ? 'Air · go up' : 'Air');
    else if (this.chapter === 2) ui.hud.meter2(this.caiman.nerve, "Caiman's nerve");
    else if (this.chapter === 1) ui.hud.meter2(Math.min(...this.pups.map(p => p.stam)), 'Pups');
    else ui.hud.meter2(null);
    if (this.chapter === 0) this.huntLogic(dt, t);
    if (this.chapter === 1) this.pupLogic(dt, t);
    if (P.hp <= 0) return this.onFail?.(P.air <= 0 ? 'Otters breathe air. Come up before the meter runs out.' : 'The caiman caught you in its jaws. Bite from behind and let the family hold its attention.', P.air <= 0 ? 'Drowned' : 'Taken');
  }

  surface() {
    const P = this.player;
    P.state = 'swim'; P.pos.y = SURF; P.vel.y = 0; this.camPitch = 0.1;
    if (P.air < 0.9) audio.blow();
    this.splashAt(P.pos, 0.5);
  }

  poseActor(A, dt, t, sp, mode) {
    // mode: -1 on land, 0 at the surface, 1 under water
    const hs = Math.hypot(A.vel.x, A.vel.z);
    A.swim = damp(A.swim, mode >= 0 ? 1 : 0, 8, dt);
    A.under = damp(A.under, mode === 1 ? 1 : 0, 5, dt);
    A.obj.position.copy(A.pos);
    A.obj.rotation.y = A.yaw;
    if (A.swim < 0.5) {
      A.ph += hs * dt * 3.6 / A.len;
      quadPose(A.bones, A.ph, hs / 2.2, t, { look: A.peri * 0.6 - A.bite * 0.3 });
      A.holder.rotation.x = damp(A.holder.rotation.x, A.peri * 0.55, 6, dt);
      A.holder.position.y = 0;
    } else {
      A.ph += (1.6 + sp * 2.2 / A.len) * dt;
      swimPose(A.bones, A.ph, clamp(sp / 4, 0, 1), t, { under: A.under, bite: A.bite, peri: A.peri });
      A.holder.rotation.x = damp(A.holder.rotation.x, A.pitch + A.peri * 1.15, 6, dt);
      A.holder.position.y = A.peri * A.len * 0.12;
      A.holder.rotation.z = Math.sin(t * 1.7 + A.ph * 0.2) * 0.05 * (1 - A.under);
    }
  }

  splashAt(p, k) { this.spray.emit(V(p.x, 0.05, p.z), Math.round(8 + k * 16), 1.4 + k * 2.4, 0.6, 0.18, undefined, 0.6, V(0, 1, 0)); this.ripple(p.x, p.z, k); }
  ripple(x, z, amp) { const r = this.wu.uRip.value[this.ripN++ % 8]; r.set(x, z, shared.uTime.value, amp); }

  hurt(k, why, from) {
    const P = this.player;
    if (P.hurtT > 0) return;
    P.hp -= k; P.hurtT = 1.2;
    this.engine.grade.uniforms.uHurt.value = 0.8; this.shake(0.7); this.hitstop(120); audio.hurt(); this.breakCombo();
    if (from) { const d = P.pos.clone().sub(from).setY(0).normalize(); P.vel.addScaledVector(d, 6); }
    if (P.carry === 'fish') this.releaseFish();
    if (P.carry === 'pup') this.dropPup();
    if (why) ui.hud.alert(why, true, 1500);
  }

  // ---------- chapter I: the hunt ----------
  huntLogic(dt, t) {
    const P = this.player;
    if (P.carry === 'fish') {
      this.spark.goTo(DEN_P.clone().add(V(0, 1.6, 0)));
      if (P.pos.distanceTo(DEN_P) < 3.4 || P.pos.distanceTo(DEN_W) < 2.2) this.deliver();
    } else {
      let best = null, bd = 1e9;
      for (const s of this.schools) { const d = s.c.distanceTo(P.pos); if (d < bd) { bd = d; best = s; } }
      if (best) this.spark.goTo(best.c.clone().setY(1.4));
    }
  }
  deliver() {
    const P = this.player;
    const pup = this.pups[this.delivered % 2];
    this.setCarry(null);
    this.delivered++;
    this.addScore(500, DEN_P.clone().add(V(0, 1.2, 0)), 'fed');
    audio.eat(this.delivered); audio.squeak();
    pup.peri = 1; pup.t = 0;
    this.updateHud();
    if (this.delivered >= 5) {
      this.state = 'cine';
      ui.hud.alert('The pups are full', false, 2000); audio.chime(587);
      this.later(1.6, async () => { await ui.fade(true); await this.start(1); ui.fade(false); });
    } else {
      ui.hud.obj(`Catch fish and bring five back to the pups · ${this.delivered} of 5`);
      if (this.delivered === 2) this.prompt('Ringed fish are slow · <kbd>E</kbd>', 5000);
    }
  }

  schoolUpdate(s, dt, t) {
    if (!s.on) return;
    const P = this.player;
    s.herd = Math.max(0, s.herd - dt);
    s.retarget -= dt;
    if (s.herd > 0) {
      // the family drives the fish toward you
      const front = V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
      s.tgt.copy(P.pos).addScaledVector(front, 3).setY(Math.min(-0.9, P.state === 'dive' ? P.pos.y : -1.2));
    } else if (s.retarget <= 0 || s.c.distanceTo(s.tgt) < 1.5) {
      s.retarget = 5 + Math.random() * 5;
      if (s.pool) { const a = Math.random() * 6.28; s.tgt.set(POOL.x + Math.cos(a) * 2.6, -0.9, POOL.z + Math.sin(a) * 2); }
      else { const x = lerp(s.x0, s.x1, Math.random()); const z = cz(x) + (Math.random() - 0.5) * W(x) * 1.2; const y = Math.max(H(x, z) + 0.7, -2.4 + Math.random() * 1.2); s.tgt.set(x, Math.min(y, -0.8), z); }
    }
    // the whole school shies from a fast otter close by
    const pd = s.c.distanceTo(P.pos), psp = P.vel.length();
    const scare = s.herd > 0 ? 0 : (pd < 5 && psp > 2.6 ? 1 : 0);
    const away = s.c.clone().sub(P.pos).normalize();
    const want = s.tgt.clone().sub(s.c);
    const len = want.length();
    want.multiplyScalar(len > 0.01 ? (s.herd > 0 ? 2.6 : 1.1) / Math.max(len, 1) : 0);
    if (scare) want.addScaledVector(away, 4);
    s.vel.lerp(want, 1 - Math.exp(-1.6 * dt));
    s.c.addScaledVector(s.vel, dt);
    s.c.y = Math.min(s.c.y, -0.6);
    s.c.y = Math.max(s.c.y, H(s.c.x, s.c.z) + 0.5);
    const lim = W(s.c.x) - 1; if (!s.pool && Math.abs(s.c.z - cz(s.c.x)) > lim) s.c.z = cz(s.c.x) + Math.sign(s.c.z - cz(s.c.x)) * lim;
    if (s.vel.lengthSq() > 0.04) s.heading = angleDamp(s.heading, Math.atan2(-s.vel.x, -s.vel.z), 2, dt);
    const tight = s.herd > 0 ? 0.55 : 1;
    const ch = Math.cos(s.heading), sh = Math.sin(s.heading);
    for (const f of s.fish) {
      if (f.state === 'held' || f.state === 'off' || f.state === 'eaten' || f.state === 'lesson') {
        if ((f.state === 'held' || f.state === 'eaten') && this.carryRef !== f) { f.gone -= dt; if (f.gone <= 0) { f.state = 'school'; f.pos.copy(s.c).add(V(0, -0.5, 0)); f.vel.set(0, 0, 0); f.obj.visible = true; f.obj.scale.setScalar(0.01); } }
        continue;
      }
      f.t += dt;
      if (f.obj.scale.x < 1) f.obj.scale.setScalar(Math.min(1, f.obj.scale.x + dt * 1.5));
      const ox = f.off.x * tight, oz = f.off.z * tight;
      const home = V(s.c.x + ox * ch + oz * sh, s.c.y + f.off.y * tight + Math.sin(f.t * 1.3) * 0.1, s.c.z - ox * sh + oz * ch);
      const acc = home.sub(f.pos).multiplyScalar(2.2);
      // each fish darts from the otter's mouth when it gets close
      const fd = f.pos.distanceTo(this.mouth(this._m || (this._m = V())));
      const fleeR = s.herd > 0 ? 0.55 : psp > 2.2 ? 2.2 : 1.1;
      if (fd < fleeR) { acc.addScaledVector(f.pos.clone().sub(P.pos).normalize(), s.herd > 0 ? 6 : 22); f.state = 'flee'; }
      else if (f.state === 'flee' && fd > 3) f.state = 'school';
      f.vel.addScaledVector(acc, dt);
      const maxV = s.herd > 0 ? 2.4 : f.state === 'flee' ? 6.5 : 3;
      const v = f.vel.length(); if (v > maxV) f.vel.multiplyScalar(maxV / v);
      f.vel.multiplyScalar(Math.exp(-1.2 * dt));
      f.pos.addScaledVector(f.vel, dt);
      f.pos.y = clamp(f.pos.y, H(f.pos.x, f.pos.z) + 0.2, -0.25);
      f.obj.position.copy(f.pos);
      if (f.vel.lengthSq() > 0.02) f.obj.rotation.y = angleDamp(f.obj.rotation.y, Math.atan2(-f.vel.x, -f.vel.z), 8, dt);
      f.obj.rotation.z = Math.sin(f.t * (f.state === 'flee' ? 22 : 9)) * 0.12;
    }
  }

  // ---------- the family ----------
  familyUpdate(dt, t) {
    const P = this.player;
    const C = this.caiman;
    if (this.callT <= 0 && this.chapter !== 1) this.family.forEach(f => { if (f.mode === 'herd' || f.mode === 'mob') f.mode = this.chapter === 2 && C.obj.visible ? 'guard' : 'loaf'; });
    this.family.forEach((f, i) => {
      f.t += dt;
      let tgt = null, swimSpeed = 3.2;
      if (f.mode === 'loaf') {
        // grooming, rolling and looking about on the clearing
        tgt = f.home; swimSpeed = 2.2;
        if (f.t > 4 + i) { f.t = 0; f.peri = Math.random() < 0.4 ? 1 : 0; f.home.set(DEN.x + Math.cos(f.a + Math.random()) * 2.4, 0, DEN.z + Math.sin(f.a) * 1.7 - 0.4); f.home.y = H(f.home.x, f.home.z); }
      } else if (f.mode === 'herd' && this.herding) {
        const s = this.herding;
        const toP = P.pos.clone().sub(s.c).setY(0).normalize();
        const a = (i - 2) * 0.55;
        const dir = toP.clone().applyAxisAngle(V(0, 1, 0), Math.PI + a);
        tgt = s.c.clone().addScaledVector(dir, 3.5).setY(-1); swimSpeed = 5.5;
      } else if (f.mode === 'mob' && C.obj.visible) {
        const a = f.a + t * 0.35;
        tgt = C.pos.clone().add(V(Math.cos(a) * 3.4, 0, Math.sin(a) * 3.4)); tgt.y = SURF; swimSpeed = 5.2;
      } else if (f.mode === 'guard') {
        // between the caiman and the den, screaming at it
        const a = (i - 2) * 0.7;
        tgt = DEN_W.clone().add(V(Math.cos(a) * 2.6 + 1.5, 0, Math.sin(a) * 2.2 - 1.5)); tgt.y = SURF; swimSpeed = 3.8;
      } else if (f.mode === 'finale') {
        const a = i / 5 * Math.PI * 2;
        tgt = DEN_W.clone().add(V(Math.cos(a) * 2.2, 0, Math.sin(a) * 1.6 - 1.2)); tgt.y = SURF; swimSpeed = 2.5;
      }
      if (!tgt) tgt = f.home;
      const water = H(f.pos.x, f.pos.z) < -0.32 || f.pos.y < -0.1;
      const d = tgt.clone().sub(f.pos); if (!water) d.y = 0;
      const dist = d.length();
      const want = dist > 0.6 ? d.multiplyScalar(Math.min(swimSpeed, dist * 1.5) / dist) : V();
      f.vel.lerp(want, 1 - Math.exp(-2.5 * dt));
      f.pos.addScaledVector(f.vel, dt);
      const g = H(f.pos.x, f.pos.z);
      let mode;
      if (g > -0.3) { f.pos.y = g; mode = -1; }
      else if (f.pos.y < SURF - 0.3 && (f.mode === 'herd')) { f.pos.y = Math.max(f.pos.y, g + 0.2); mode = 1; }
      else { f.pos.y = damp(f.pos.y, f.mode === 'herd' && dist < 4 ? -1 : SURF + Math.sin(t * 2 + i) * 0.03, 3, dt); mode = f.pos.y < SURF - 0.25 ? 1 : 0; }
      if (f.pos.y > SURF && g < -0.3) f.pos.y = SURF;
      const hs = Math.hypot(f.vel.x, f.vel.z);
      if (hs > 0.3) f.yaw = angleDamp(f.yaw, Math.atan2(-f.vel.x, -f.vel.z), 5, dt);
      else if (f.mode === 'mob' || f.mode === 'guard') { const to = C.pos.clone().sub(f.pos); f.yaw = angleDamp(f.yaw, Math.atan2(-to.x, -to.z), 4, dt); }
      // they rear up to scream at the caiman
      if ((f.mode === 'mob' || f.mode === 'guard' || f.mode === 'finale') && dist < 2) f.peri = damp(f.peri, 0.6 + Math.sin(t * 3 + i) * 0.3, 3, dt);
      else f.peri = damp(f.peri, f.mode === 'loaf' && f.t < 2.5 ? f.peri : 0, 2, dt);
      f.pitch = mode === 1 && f.vel.length() > 0.3 ? Math.asin(clamp(f.vel.y / f.vel.length(), -1, 1)) : 0;
      this.poseActor(f, dt, t, f.vel.length(), mode);
      if (mode === 0 && hs > 1.5 && Math.random() < dt * 2) this.ripple(f.pos.x, f.pos.z, 0.25);
      if ((f.mode === 'mob' || f.mode === 'guard') && Math.random() < dt * 0.35) audio.otterCall(0.25 + Math.random() * 0.2, 0.8 + Math.random() * 0.5);
    });
  }

  // ---------- chapter II: the pups ----------
  pupsUpdate(dt, t) {
    const P = this.player;
    this.pups.forEach((p, i) => {
      p.t += dt;
      const g = H(p.pos.x, p.pos.z);
      const inWater = g < -0.3;
      const fl = flowAt(p.pos.x, p.pos.z, V());
      let tgt = null, speed = 2.5;
      if (p.mode === 'den') { tgt = V(DEN.x - 0.2 + i * 0.6, 0.95, DEN.z + 0.5); speed = 1.5; }
      else if (p.mode === 'follow') {
        const behind = V(Math.sin(P.yaw), 0, Math.cos(P.yaw)).multiplyScalar(1.4 + i * 0.9).add(V(Math.cos(P.yaw) * (i ? 0.5 : -0.5), 0, -Math.sin(P.yaw) * (i ? 0.5 : -0.5)));
        tgt = P.pos.clone().add(behind);
        speed = p.pos.distanceTo(P.pos) > 4 ? 3.4 : 2.5;
        if (p.pos.distanceTo(P.pos) > 8) { tgt = null; if (p.cry <= 0) { p.cry = 2.4; audio.squeak(); } }
      } else if (p.mode === 'rest') {
        tgt = null;
        p.stam = Math.min(1, p.stam + dt * 0.25);
        if (p.pos.distanceTo(P.pos) < 3.2 && p.stam > 0.6 && P.pos.distanceTo(p.restAt) > 1.5) p.mode = 'follow';
      } else if (p.mode === 'pool') {
        const a = t * 0.4 + i * 3;
        tgt = V(POOL.x + Math.cos(a) * 2, SURF, POOL.z + Math.sin(a) * 1.5);
        if (this.lessons >= 2) { p.mode = 'follow'; }
      } else if (p.mode === 'lesson') {
        const f = p.fishRef;
        tgt = f ? f.pos.clone() : null; speed = 3.4;
        if (f && Math.hypot(p.pos.x - f.pos.x, p.pos.z - f.pos.z) < 0.6) {
          f.state = 'eaten'; f.obj.visible = false; f.gone = 10; p.fishRef = null;
          p.lesson = true; p.mode = 'pool'; this.lessons++; this.steps++; this.updateHud();
          audio.eat(4 + this.lessons); audio.squeak(); this.addScore(600, p.pos.clone().add(V(0, 0.8, 0)), 'lesson');
          this.bubbles.emit(p.pos.clone(), 12, 1.4, 0.6, 0.1);
          if (this.lessons >= 2) { ui.hud.alert('Both pups can fish', false, 1800); audio.chime(659); ui.hud.obj('Bring the pups home, upstream to the den'); this.prompt('Against the current now. Use the logs.', 5000); }
          else ui.hud.obj('Catch another fish for the other pup');
        }
      } else if (p.mode === 'carried') {
        p.pos.copy(this.mouth()).add(V(0, -0.12, 0)); p.yaw = P.yaw + Math.PI / 2; p.vel.set(0, 0, 0);
        p.stam = Math.min(1, p.stam + dt * 0.08);
        p.pitch = 0; this.poseActor(p, dt, t, 0, 0);
        p.obj.position.copy(p.pos);
        return;
      } else if (p.mode === 'tired') {
        tgt = null;
        if (p.cry <= 0) { p.cry = 1.8; audio.squeak(); }
      } else if (p.mode === 'home') { tgt = V(DEN.x - 0.2 + i * 0.6, 0.95, DEN.z + 0.5); speed = 2; }
      p.cry -= dt;
      const want = V();
      if (tgt) { const d = tgt.clone().sub(p.pos).setY(0); const dist = d.length(); if (dist > (p.mode === 'lesson' ? 0.05 : 0.4)) want.copy(d.multiplyScalar((p.mode === 'lesson' ? speed : Math.min(speed, dist * 1.6)) / dist)); }
      p.vel.lerp(want, 1 - Math.exp(-3 * dt));
      // the current takes small swimmers
      const drift = inWater ? (p.mode === 'tired' ? 1 : 0.55) : 0;
      p.pos.x += (p.vel.x + fl.x * drift) * dt; p.pos.z += (p.vel.z + fl.z * drift) * dt;
      // swimming tires a pup, mostly against the current
      if (inWater && this.chapter === 1 && (p.mode === 'follow' || p.mode === 'tired')) {
        const against = Math.max(0, -(p.vel.x * fl.x + p.vel.z * fl.z)) / (CUR * 2.5);
        p.stam = Math.max(0, p.stam - dt * (0.035 + against * 0.09 + fl.length() * 0.03));
        if (p.stam <= 0 && p.mode === 'follow') { p.mode = 'tired'; ui.hud.alert('A pup is too tired to swim', true, 1600); }
      } else if (!inWater && p.mode !== 'carried') p.stam = Math.min(1, p.stam + dt * 0.2);
      if (p.mode === 'tired' && p.stam > 0.4) p.mode = 'follow';
      // climbing onto a log
      if (this.chapter === 1 && (p.mode === 'follow' || p.mode === 'tired') && p.stam < 0.75) {
        const L = this.logs.find(L => Math.hypot(p.pos.x - L.x, p.pos.z - L.z) < L.len * 0.5);
        if (L) { p.mode = 'rest'; p.restAt = V(L.x, 0, L.z); p.pos.set(L.x + (i - 0.5) * 0.6, L.top, L.z); if (!p.rested) { p.rested = true; this.addScore(150, p.pos.clone().add(V(0, 0.6, 0)), 'rest'); } }
      }
      let mode = -1;
      if (p.mode === 'rest') { p.pos.y = this.logs.reduce((m, L) => Math.hypot(p.pos.x - L.x, p.pos.z - L.z) < L.len * 0.6 ? L.top : m, p.pos.y); mode = -1; }
      else if (inWater) { p.pos.y = damp(p.pos.y, SURF * 0.5 + Math.sin(t * 3 + i) * 0.02, 8, dt); mode = 0; }
      else { p.pos.y = damp(p.pos.y, g, 14, dt); }
      const hs = Math.hypot(p.vel.x, p.vel.z);
      if (hs > 0.25) p.yaw = angleDamp(p.yaw, Math.atan2(-p.vel.x, -p.vel.z), 6, dt);
      p.pitch = 0;
      this.poseActor(p, dt, t, hs, mode);
      p.peri = damp(p.peri, p.mode === 'tired' ? 0.5 : 0, 2, dt);
      if (inWater && hs > 0.6 && Math.random() < dt * 2) this.ripple(p.pos.x, p.pos.z, 0.15);
      // swept away downstream
      if (this.state === 'play' && this.chapter === 1 && p.pos.x > X1 - 4) this.onFail?.('A pup was swept away downstream. Carry tired pups, and rest them on the logs.', 'Swept away');
    });
  }

  pickPup(p) {
    p.mode = 'carried'; this.setCarry('pup', p); audio.squeak(); audio.grab();
    this.prompt('<kbd>F</kbd> puts the pup down · near a log it will rest', 3500);
  }
  dropPup() {
    const p = this.carryRef; this.setCarry(null);
    if (!p) return;
    p.mode = 'follow';
    const L = this.logs.find(L => Math.hypot(p.pos.x - L.x, p.pos.z - L.z) < L.len * 0.6 + 0.8);
    if (L) { p.mode = 'rest'; p.restAt = V(L.x, 0, L.z); p.pos.set(L.x, L.top, L.z); if (!p.rested) { p.rested = true; this.addScore(150, p.pos.clone().add(V(0, 0.6, 0)), 'rest'); } }
    else if (H(p.pos.x, p.pos.z) > -0.3) p.pos.y = H(p.pos.x, p.pos.z);
  }
  teach(p) {
    const f = this.carryRef;
    this.setCarry(null);
    if (!f) return;
    // let it go just in front of the pup, slowed
    f.state = 'lesson'; f.obj.visible = true; f.pos.copy(p.pos).add(V(0.9, -0.35, 0.4)); f.vel.set(0.6, 0, 0.3);
    p.mode = 'lesson'; p.fishRef = f;
    this.prompt(null);
    audio.splash();
  }

  pupLogic(dt, t) {
    const P = this.player;
    const [a, b] = this.pups;
    // lesson fish swim slowly away from the pup that chases them
    for (const p of this.pups) if (p.mode === 'lesson' && p.fishRef) {
      const f = p.fishRef; f.t += dt;
      const away = f.pos.clone().sub(p.pos).setY(0).normalize();
      f.vel.lerp(away.multiplyScalar(1.15), 1 - Math.exp(-2 * dt)); f.pos.addScaledVector(f.vel, dt); f.pos.y = -0.35;
      f.obj.position.copy(f.pos); f.obj.rotation.y = Math.atan2(-f.vel.x, -f.vel.z); f.obj.rotation.z = Math.sin(f.t * 16) * 0.15;
    }
    const inPool = p => Math.hypot(p.pos.x - POOL.x, (p.pos.z - POOL.z) * 1.25) < POOL.r;
    if (this.steps === 0) {
      this.spark.goTo(V(POOL.x, 1.4, POOL.z));
      if (inPool(a) && inPool(b) && P.carry !== 'pup') {
        this.steps = 1; this.updateHud();
        this.pups.forEach(p => { p.mode = 'pool'; });
        this.addScore(800, V(POOL.x, 1, POOL.z), 'across');
        ui.hud.alert('Across', false, 1400); audio.chime(523);
        ui.hud.obj('Catch a fish and let it go next to a pup');
        this.prompt('Catch a little fish · <kbd>F</kbd> again by a pup', 6000);
      }
    } else if (this.steps < 3) {
      const free = this.poolSchool.fish.find(f => f.state === 'school');
      if (P.carry === 'fish') { const p = this.pups.find(p => !p.lesson); if (p) this.spark.goTo(p.pos.clone().add(V(0, 1.2, 0))); }
      else if (free) this.spark.goTo(this.poolSchool.c.clone().setY(1));
    } else {
      this.spark.goTo(DEN_P.clone().add(V(0, 1.6, 0)));
      const home = p => p.pos.distanceTo(DEN_P) < 3.4 && p.mode !== 'carried';
      this.pups.forEach(p => { if (home(p) && p.mode !== 'home') { p.mode = 'home'; this.addScore(400, p.pos.clone().add(V(0, 0.8, 0)), 'home'); audio.squeak(); } });
      if (this.pups.every(p => p.mode === 'home')) {
        this.steps = 4; this.updateHud(); this.state = 'cine';
        ui.hud.alert('Home', false, 1800); audio.chime(587);
        this.later(1.8, async () => { await ui.fade(true); await this.start(2); ui.fade(false); });
      }
    }
    // the caiman waits downstream for anything small that drifts by
    const C = this.caiman;
    if (C.mode === 'lurk') for (const p of this.pups) {
      if (p.mode === 'carried' || p.mode === 'rest') continue;
      if (p.pos.distanceTo(C.pos) < 2.4 && this.state === 'play') { audio.snap(1); this.shake(0.8); return this.onFail?.('The caiman downstream took a pup that drifted too far. Carry tired pups, rest them on the logs.', 'A pup was taken'); }
    }
  }

  // ---------- the caiman ----------
  caimanLurk() {
    const C = this.caiman;
    C.mode = 'lurk'; C.obj.visible = true;
    const x = 40; C.pos.set(x, -0.28, cz(x) + 1); C.home = C.pos.clone(); C.yaw = -Math.PI / 2;
    ui.hud.alert('Eyes on the water downstream', true, 2200); audio.growl(0.08);
  }
  caimanIn() {
    const C = this.caiman;
    C.obj.visible = true; C.mode = 'come'; C.t = 0; C.nerve = 1; C.stage = 0;
    const x = 26; C.pos.set(x, -0.28, cz(x) + W(x) * 0.35); C.yaw = Math.PI / 2;
    this.family.forEach(f => f.mode = 'guard');
    this.later(1.5, () => { ui.hud.alert('A black caiman is coming upriver', true, 2400); audio.growl(0.14); });
  }
  biteCaiman() {
    const C = this.caiman, P = this.player;
    const k = this.callT > 0 ? 1.6 : 1;
    C.nerve = Math.max(0, C.nerve - 0.11 * k);
    this.bites++;
    this.addScore(400, C.pos.clone().add(V(0, 1, 0)), this.callT > 0 ? 'together' : 'bite');
    this.hitstop(90); this.shake(0.4); audio.snap(1); audio.growl(0.16);
    this.splashAt(C.pos.clone().addScaledVector(V(Math.sin(C.yaw), 0, Math.cos(C.yaw)), 1.4), 1);
    // it whips round on whoever bit it
    C.mode = 'face'; C.t = 0; C.target = P; C.cd = 0.45;
    this.checkStage();
  }
  checkStage() {
    const C = this.caiman;
    const st = C.nerve <= 0 ? 3 : C.nerve < 0.34 ? 2 : C.nerve < 0.67 ? 1 : 0;
    if (st > C.stage) {
      C.stage = st; this.updateHud();
      if (st >= 3) { this.caimanFlee(); return; }
      C.mode = 'back'; C.t = 0; ui.hud.alert('It is backing off', false, 1600); audio.chime(440 + st * 80);
      this.addScore(600, C.pos.clone().add(V(0, 1.4, 0)), 'pushed back');
    }
  }
  caimanFlee() {
    const C = this.caiman;
    C.mode = 'flee'; C.t = 0;
    ui.hud.alert('It is leaving', false, 2000);
    this.finale();
  }
  caimanUpdate(dt, t) {
    const C = this.caiman;
    if (!C.obj.visible) return;
    const P = this.player;
    C.t += dt; C.cd = Math.max(0, C.cd - dt);
    const fwd = V(-Math.sin(C.yaw), 0, -Math.cos(C.yaw));
    let speed = 0, turnTo = null;
    if (C.mode === 'lurk') {
      // drifts toward small things in the current, sinks away from you
      const pup = this.pups.filter(p => p.mode !== 'carried' && p.mode !== 'rest' && p.pos.distanceTo(C.pos) < 12).sort((a, b) => a.pos.distanceTo(C.pos) - b.pos.distanceTo(C.pos))[0];
      if (pup) { turnTo = pup.pos; speed = 0.9; }
      else { const d = C.home.clone().sub(C.pos); if (d.length() > 1) { turnTo = C.home; speed = 0.6; } }
      if (P.pos.distanceTo(C.pos) < 4.5) { C.sink = damp(C.sink, 1, 2, dt); const away = C.pos.clone().sub(P.pos).setY(0).normalize(); C.pos.addScaledVector(away, dt * 1.2); }
      else C.sink = damp(C.sink, 0, 1, dt);
    } else if (C.mode === 'come') {
      // straight for the den, unless the family is ringing it
      if (this.callT > 0) { const near = this.family.concat([P]).sort((a, b) => a.pos.distanceTo(C.pos) - b.pos.distanceTo(C.pos))[0]; turnTo = near.pos; speed = 0; C.nerve = Math.max(0, C.nerve - dt * 0.03); this.checkStage(); if (C.cd <= 0 && Math.random() < dt * 0.6) { C.mode = 'wind'; C.t = 0; C.target = near; } }
      else { turnTo = DEN_W; speed = 0.95; }
      if (P.pos.distanceTo(C.pos) < 3.2 && Math.abs(wrap(Math.atan2(-(P.pos.x - C.pos.x), -(P.pos.z - C.pos.z)) - C.yaw)) < 0.7 && C.cd <= 0) { C.mode = 'wind'; C.t = 0; C.target = P; }
    } else if (C.mode === 'face') {
      turnTo = C.target.pos;
      if (C.t > 0.45) {
        const tp = C.target.pos;
        if (tp.distanceTo(C.pos) < 3.6) { C.mode = 'wind'; C.t = 0; } else { C.mode = 'come'; C.t = 0; }
      }
    } else if (C.mode === 'wind') {
      // rears its head and opens its jaws: the warning
      turnTo = C.target.pos;
      C.open = damp(C.open, 1, 10, dt);
      if (C.target === P && C.t < 0.05) { this._inCone = true; ui.hud.alert('Jaws', true, 700); }
      if (C.t > 0.7) { C.mode = 'lunge'; C.t = 0; C.lungeDir.copy(fwd); C.hitDone = false; audio.snap(1); this.splashAt(C.pos, 1.2); }
    } else if (C.mode === 'lunge') {
      speed = 0; C.pos.addScaledVector(C.lungeDir, dt * 7 * (1 - C.t / 0.35));
      const mouth = C.pos.clone().addScaledVector(C.lungeDir, 1.6);
      if (!C.hitDone && C.target === P && mouth.distanceTo(P.pos.clone().setY(Math.max(P.pos.y, -0.3))) < 1.15 && P.state !== 'land') { C.hitDone = true; this.hurt(0.32, 'Bitten', C.pos); }
      if (!C.hitDone && C.target !== P && mouth.distanceTo(C.target.pos) < 0.8) { C.target.vel.addScaledVector(C.target.pos.clone().sub(C.pos).setY(0).normalize(), 6); }
      if (C.t > 0.35) {
        if (C.target === P && !C.hitDone) { this.dodges++; this.addScore(250, P.pos.clone().add(V(0, 1, 0)), 'dodge'); audio.whoosh(); }
        C.mode = 'recover'; C.t = 0; C.cd = 1.6;
      }
    } else if (C.mode === 'recover') {
      C.open = damp(C.open, 0, 6, dt);
      if (C.t > 0.9) { C.mode = 'come'; C.t = 0; }
    } else if (C.mode === 'back') {
      // pushed back downstream for a little while
      const away = V(1, 0, (cz(C.pos.x + 1) - cz(C.pos.x)));
      turnTo = C.pos.clone().add(away); speed = 2.2; C.sink = damp(C.sink, 0.6, 2, dt);
      if (C.t > 4.5) { C.mode = 'come'; C.t = 0; C.sink = 0; ui.hud.alert('It is coming back', true, 1600); audio.growl(0.12); }
    } else if (C.mode === 'flee') {
      const away = V(1, 0, (cz(C.pos.x + 1) - cz(C.pos.x)));
      turnTo = C.pos.clone().add(away); speed = 4; C.sink = damp(C.sink, 1.4, 0.8, dt);
      if (C.t > 6) C.obj.visible = false;
    }
    if (C.mode !== 'wind' && C.mode !== 'lunge') C.open = damp(C.open, 0, 6, dt);
    if (turnTo) { const d = turnTo.clone().sub(C.pos); C.yaw = angleDamp(C.yaw, Math.atan2(-d.x, -d.z), C.mode === 'face' || C.mode === 'wind' ? 7 : 1.6, dt); }
    C.sp = damp(C.sp, speed, 2, dt);
    C.pos.addScaledVector(V(-Math.sin(C.yaw), 0, -Math.cos(C.yaw)), C.sp * dt);
    // stays in the water
    const dz = C.pos.z - cz(C.pos.x), lim = W(C.pos.x) - 1.4;
    if (Math.abs(dz) > lim) C.pos.z = cz(C.pos.x) + Math.sign(dz) * lim;
    C.pos.y = -0.13 - C.sink * 0.55;
    C.ph += (0.6 + C.sp * 1.6) * dt;
    lizardPose(C.bones, C.ph, clamp(C.sp / 1.5, 0.15, 1), t, { look: C.open * 0.5, turn: 0 });
    C.bones.head.rotation.x -= C.open * 0.35;
    C.obj.position.copy(C.pos); C.obj.rotation.y = C.yaw;
    C.holder.rotation.x = C.open * 0.12;
    C.eyeM.opacity = (this.mood === 'dusk' || this.mood === 'night' ? 0.85 : 0.3) * (1 - C.sink);
    if (C.sp > 0.5 && Math.random() < dt * 2) this.ripple(C.pos.x, C.pos.z, 0.4);
    // the den
    if (this.chapter === 2 && this.state === 'play' && C.mode !== 'flee') {
      const near = C.pos.distanceTo(DEN_W) < 5;
      this.denT = near ? this.denT + dt : Math.max(0, this.denT - dt * 0.5);
      if (near && !this._denMsg) { this._denMsg = true; ui.hud.alert('It is at the den', true, 1800); audio.alert(); this.pups.forEach(p => p.peri = 1); }
      if (!near) this._denMsg = false;
      if (this.denT > 6) return this.onFail?.('The caiman reached the den. Call the family early and keep biting its tail.', 'The den was taken');
      this.spark.goTo(C.pos.clone().addScaledVector(V(Math.sin(C.yaw), 0, Math.cos(C.yaw)), 1.6).setY(1.2));
    }
  }

  async finale() {
    if (this.state !== 'play') return;
    this.state = 'final';
    ui.cine(true); ui.hud.prompt(null); ui.hud.meter2(null);
    this.addScore(2000, this.player.pos.clone().add(V(0, 1, 0)), 'driven off');
    this.addScore(Math.max(0, Math.round((300 - this.elapsed) * 8)), this.player.pos.clone().add(V(0, 1.3, 0)), 'time to spare');
    audio.swell();
    this.family.forEach(f => f.mode = 'finale');
    this.callT = 99;
    this.later(2.4, async () => {
      await ui.fade(true);
      this.setMood('night');
      const P = this.player; P.state = 'swim'; P.pos.set(DEN_W.x + 1.2, SURF, DEN_W.z - 1.6); P.vel.set(0, 0, 0); P.yaw = 0.6; P.peri = 1;
      this.setCarry(null);
      this.finaleT = 0; this.camYaw = 2.4;
      ui.fade(false);
      await ui.card('', 'Family', 'The caiman did not come back that night or the next. Eight voices, one river. Nothing alone could have done it.');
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
    const under = P.state === 'dive' || P.tangle > 0;
    let dist = under ? 3.2 : (P.state === 'land' ? 5 : 3.8), pitch = under ? clamp(-this.camPitch * 0.6 + 0.12, -0.5, 0.9) : 0.3 + this.camPitch;
    // looking a little less far ahead keeps the whole otter in the frame, tail included
    let look = P.pos.clone().add(V(-Math.sin(this.camYaw) * 0.8, 0.45, -Math.cos(this.camYaw) * 0.8));
    if (under) look = P.pos.clone().add(V(-Math.sin(this.camYaw) * Math.cos(this.camPitch) * 1.4, 0.3 + Math.sin(this.camPitch) * 1.2, -Math.cos(this.camYaw) * Math.cos(this.camPitch) * 1.4));
    if (this.chapter === 2 && this.caiman.obj.visible && this.caiman.pos.distanceTo(P.pos) < 9) { dist += 1.4; pitch += 0.08; }
    if (this.state === 'final') {
      this.finaleT = (this.finaleT || 0) + dt;
      dist = 5 + this.finaleT * 0.8; pitch = 0.22 + this.finaleT * 0.03;
      this.camYaw += dt * 0.12;
      look = P.pos.clone().add(V(0, 0.6 + this.finaleT * 0.1, 0));
    }
    const off = V(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(dist);
    const want = P.pos.clone().add(off).add(V(0, 0.4, 0));
    const gh = H(want.x, want.z);
    if (under) want.y = clamp(want.y, gh + 0.35, -0.35);
    else want.y = Math.max(want.y, gh + 0.6, 0.55);
    this.camera.position.lerp(want, 1 - Math.exp(-6 * dt));
    // never sit right on the surface, where it looks like a pane of glass
    if (Math.abs(this.camera.position.y) < 0.18) this.camera.position.y = under ? -0.18 : 0.18;
    this.camLook.lerp(look, 1 - Math.exp(-9 * dt));
    this.camera.lookAt(this.camLook);
    const sp = P.vel.length();
    const fov = 60 + clamp(sp - 3.4, 0, 3) * 2.2;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }

  attract(dt, t) {
    const a = t * 0.04;
    this.camera.position.set(DEN.x + 14 + Math.sin(a) * 10, 2.4 + Math.sin(t * 0.2) * 0.4, cz(DEN.x + 14) + Math.cos(a) * 6);
    this.camera.lookAt(DEN.x, 0.6, DEN.z - 2);
  }
}

// ---------- pieces ----------

function makeRiverWater() {
  // black water: almost mirror-dark where deep, amber where the bed shows through
  const N = 256, data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -AREA + (i + 0.5) / N * AREA * 2, z = -AREA + (j + 0.5) / N * AREA * 2;
    const d = clamp(-H(x, z) / 3.4, 0, 1);
    data.set([d * 255, 0, 0, 255], (j * N + i) * 4);
  }
  const tex = new THREE.DataTexture(data, N, N); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const u = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uT: { value: 0 }, uDepth: { value: null }, uArea: { value: AREA }, uCur: { value: CUR },
    uShallow: { value: new THREE.Color('#6a4a26') }, uDeep: { value: new THREE.Color('#120a04') },
    uZen: { value: new THREE.Color('#7aa6bc') }, uHor: { value: new THREE.Color('#efe0c0') },
    uSun: { value: V(-0.8, 0.3, 0.4).normalize() }, uSunC: { value: new THREE.Color('#ffd6a0') }, uNight: { value: 0 },
    uRip: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -100, 0)) },
  }]);
  u.uDepth.value = tex;
  const m = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, fog: true,
    vertexShader: `varying vec3 vW; varying float vFogDepth;
      void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vec4 mv = viewMatrix * w; vFogDepth = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uT, uArea, uNight, uCur; uniform sampler2D uDepth; uniform vec3 uShallow, uDeep, uZen, uHor, uSun, uSunC; uniform vec4 uRip[8];
      uniform vec3 fogColor; uniform float fogNear, fogFar; varying vec3 vW; varying float vFogDepth;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      float wav(vec2 p){
        // two layers of ripples carried downstream, a third against them in the eddies
        return n(p * vec2(0.9, 1.6) - vec2(uT * uCur * 0.8, 0.0)) + n(p * vec2(2.2, 3.4) - vec2(uT * uCur * 1.3, uT * 0.1)) * 0.5 + n(p * 5.0 + vec2(uT * 0.3, -uT * 0.2)) * 0.18;
      }
      void main(){
        vec2 uv = (vW.xz + uArea) / (2.0 * uArea);
        float depth = texture2D(uDepth, uv).r * 3.4;
        vec2 p = vW.xz;
        float e = 0.12;
        float a0 = wav(p), ax = wav(p + vec2(e, 0.0)), az = wav(p + vec2(0.0, e));
        vec2 g = vec2(ax - a0, az - a0) / e * 0.045;
        for (int i = 0; i < 8; i++) {
          vec4 r = uRip[i]; float age = uT - r.z; if (age < 0.0 || age > 4.0) continue;
          vec2 dv = p - r.xy; float d = length(dv) + 1e-4;
          float front = d - age * 1.7;
          float env = exp(-front * front * 2.5) * exp(-age * 1.2) * r.w;
          g += dv / d * cos(d * 10.0 - age * 9.0) * env * 0.9;
        }
        vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
        vec3 Vd = normalize(cameraPosition - vW);
        float fr = 0.02 + 0.98 * pow(1.0 - max(dot(N, Vd), 0.0), 5.0);
        vec3 R = reflect(-Vd, N);
        vec3 sky = mix(uHor, uZen, clamp(R.y * 1.5, 0.0, 1.0));
        // the forest walls reflect dark green near the horizon
        sky = mix(sky, vec3(0.06, 0.08, 0.04), smoothstep(0.32, 0.05, R.y) * 0.75);
        vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 1.6, depth));
        float sp = pow(max(dot(R, uSun), 0.0), mix(260.0, 90.0, uNight));
        float glint = pow(max(dot(R, uSun), 0.0), 14.0) * 0.18;
        vec3 c = mix(body, sky, clamp(fr * 0.95 + 0.06, 0.0, 1.0));
        c += uSunC * (sp * 3.5 + glint);
        // foam and scum where the water meets the mud
        float edge = smoothstep(0.12, 0.0, depth);
        c = mix(c, vec3(0.55, 0.47, 0.36), edge * 0.35 * (0.6 + 0.4 * n(p * 3.0 - vec2(uT * 0.3, 0.0))));
        float alpha = clamp(mix(0.55, 0.97, smoothstep(0.0, 0.9, depth)) + fr * 0.3, 0.0, 1.0);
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

function logGeometry(len) {
  const g = new THREE.CylinderGeometry(0.46, 0.5, len, 12, 8); g.rotateZ(Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), a = Math.atan2(p.getZ(i), p.getY(i)); const s = 1 + Math.sin(a * 7 + x * 3) * 0.04 + nz.n2(x * 2, a) * 0.06; p.setY(i, p.getY(i) * s); p.setZ(i, p.getZ(i) * s); }
  g.computeVertexNormals();
  // a broken stub of a branch
  const b = new THREE.CylinderGeometry(0.1, 0.16, 1.1, 7); b.rotateZ(0.9); b.translate(len * 0.2, 0.55, 0.1);
  return mergeGeometries([g.toNonIndexed(), b.toNonIndexed()]);
}

function rosetteGeometry() {
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const g = new THREE.SphereGeometry(0.5, 6, 4, 0, Math.PI * 2, 0, Math.PI / 2);
    g.scale(0.55, 0.35, 1); g.translate(0, 0, 0.45); g.rotateX(-0.35); g.rotateY(i / 7 * Math.PI * 2);
    parts.push(g.toNonIndexed());
  }
  const g = mergeGeometries(parts);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { const r = Math.hypot(p.getX(i), p.getZ(i)); c.set('#a9c86a').lerp(new THREE.Color('#5f8a3a'), clamp(r * 0.9, 0, 1)); col.set([c.r, c.g, c.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function netTexture(w, h) {
  const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * h / w) || 128;
  const x = c.getContext('2d');
  x.clearRect(0, 0, c.width, c.height);
  x.strokeStyle = 'rgba(235,225,205,0.55)'; x.lineWidth = 1.2;
  const step = 512 / (w / 0.12);
  for (let i = -c.height; i < c.width + c.height; i += step) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + c.height, c.height); x.stroke(); x.beginPath(); x.moveTo(i, 0); x.lineTo(i - c.height, c.height); x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
