import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, blend, quadRig, quadPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addSway, addNearFade, addGroundDetail, shared, glowTexture, ease } from '../core/util.js';
import { Motes, Bursts, skyDome } from '../world/underwater.js';
import { Spark } from '../world/spark.js';
import { rockGeometry } from '../world/coral.js';
import { leafClump, palmTree } from './canopy.js';

export const meta = {
  id: 'parrot', num: 13, name: 'Macaw', place: 'The Cliffs', move: 'Voice', gift: 'Voice',
  text: 'Fly with the flock, keep pace with your mate wing to wing, and learn the calls that keep everyone alive at the clay lick.',
  blurb: 'A word is only a sound that everyone agrees on.',
  par: 340, scoreFor3: 38000,
  controls: [['Mouse', 'Steer (click to lock)'], ['W', 'Flap: speed and height'], ['S', 'Slow down'], ['A / D', 'Turn without the mouse'], ['Space', 'Land, take off'], ['E', 'Contact call, sky alarm'], ['Q', 'Ground alarm'], ['Shift', 'Look closer']],
  grade: { lift: [0.012, 0.006, 0.0], gain: [1.04, 1.0, 0.93], sat: 1.08, contrast: 1.1, vignette: 0.42, warp: 0, bloom: [0.45, 0.6, 0.85], exposure: 1.0, tilt: 0.22 },
};

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const nz = makeNoise(53);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = a => ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
const fwdOf = yaw => V(-Math.sin(yaw), 0, -Math.cos(yaw));
const rightOf = yaw => V(Math.cos(yaw), 0, -Math.sin(yaw));
const LEN = 0.75;
const RIM = 30, ZN = 190, ZS = -300;

// A sandstone canyon in the caatinga: a dry floor that winds north to south, walls
// that step up in ledges, a wide bend with stone towers, and the palms at the far end.
const cx = z => 26 * Math.sin(z * 0.011) + 8 * Math.sin(z * 0.029 + 1.3);
const bump = (z, c, w) => Math.exp(-(((z - c) / w) ** 2));
const halfW = z => 18 + 5 * Math.sin(z * 0.017 + 0.4) + 20 * bump(z, -95, 38) + 16 * sstep(-175, -215, z);
export function H(x, z) {
  const w = halfW(z);
  const d = Math.abs(x - cx(z)) + nz.n2(x * 0.035, z * 0.035) * 6;
  const t = clamp((d - w) / 24, 0, 1);
  const v = t * 4, i = Math.min(3, Math.floor(v)), f = v - i;
  const terr = (i + sstep(0.45, 0.92, f)) / 4;
  let h = lerp(t, terr, 0.82) * RIM;
  h += nz.fbm(x * 0.03, z * 0.03, 3) * 1.3 * (1 - t) + nz.n2(x * 0.13, z * 0.13) * 1.6 * t * (1 - t);
  h += sstep(w + 26, w + 50, d) * nz.fbm(x * 0.015 + 5, z * 0.015, 3) * 5;
  return h;
}
// where the wall on one side reaches a height
function wallX(z, side, y) {
  let x = cx(z);
  for (let s = 0; s < 400; s++) { x += side * 0.2; if (H(x, z) >= y) return x; }
  return x;
}
const grad = (x, z) => V((H(x + 0.5, z) - H(x - 0.5, z)), 0, (H(x, z + 0.5) - H(x, z - 0.5)));

const TOWERS = [{ z: -72, dx: 7, r: 4.4, h: 25 }, { z: -98, dx: -9, r: 5.2, h: 30 }, { z: -124, dx: 5, r: 3.8, h: 22 }].map(T => { const x = cx(T.z) + T.dx; return { ...T, x, y0: H(x, T.z) - 1 }; });
const LICK = (() => { const z = -168, x = wallX(z, 1, 1.4) - 2.6; return V(x, H(x, z), z); })();
const SNAG = V(LICK.x - 7.5, 0, LICK.z + 3.5); SNAG.y = H(SNAG.x, SNAG.z);
const NEST = (() => { const z = -90, x = wallX(z, 1, 17) - 0.7; return V(x, 17, z); })();

// Lear's macaw from the kit: perched upright, beak toward -z, the long tail hanging
// down past a perch we hide. Rigged for the head, the tail and the feet only; the
// wings it flies with are built here.
const macawRig = {
  bones: [
    { name: 'body', at: [0, 0.66, -0.04] },
    { name: 'head', parent: 'body', at: [0, 0.8, -0.1] },
    { name: 'tail', parent: 'body', at: [0, 0.52, 0.06] },
    { name: 'feet', parent: 'body', at: [0, 0.6, -0.1] },
  ],
  pick(p, mat) {
    if (mat.includes('madeira') || mat === 'grafite') return 'feet';
    if (mat === 'olho' || mat === 'preto' || mat === 'amarelo_claro' || mat === 'azul') return 'head';
    if (mat === 'azul_cobalto') return p.y < 0.5 ? 'tail' : p.y < 0.6 ? blend('body', 'tail', (0.6 - p.y) / 0.1) : 'body';
    if (p.y > 0.78) return p.y > 0.84 ? 'head' : blend('body', 'head', (p.y - 0.78) / 0.06);
    if (p.z > 0.1 && p.y < 0.52) return 'tail';
    return 'body';
  },
};
function macawPose(b, t, o = {}) {
  const fly = o.fly ?? 0, gr = (o.ground ?? 0) * (1 - fly), peck = o.peck ?? 0;
  b.head.rotation.set(fly * 1.2 + gr * 0.85 - peck * 0.9 + (o.look ?? 0) + Math.sin(t * 1.1) * 0.03 * (1 - fly), o.turn ?? 0, o.tilt ?? 0);
  b.tail.rotation.set(-0.35 * fly - 0.55 * gr + Math.sin(t * 2.1) * 0.05 * fly, 0, (o.bank ?? 0) * 0.3);
  b.feet.rotation.set(-1.2 * fly, 0, 0);
}
const foxRig = quadRig({
  hips: [0.33, 0.18], chest: [0.35, -0.18], neck: [0.4, -0.3], head: [0.44, -0.38],
  tail: [0.3, 0.26], tail2: [0.24, 0.38],
  legX: 0.04, belly: 0.25, knee: 0.12, front: -0.2, back: 0.18,
  headCut: -0.33, neckCut: -0.26, tailCut: 0.26,
});

export class Cliffs extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'wind'; this.musicRoot = 110; this.timers = []; }

  async build(progress = () => {}) {
    this.nearU = { value: 2 }; // scrub, cacti and loose rock between you and the camera dissolve
    const hi = this.engine.quality === 'high';
    this.hi = hi;
    const S = this.scene, R = rng(13);
    this.fogLin = new THREE.Fog('#e6d2b0', 30, 260); S.fog = this.fogLin;
    this.hemi = new THREE.HemisphereLight('#e8e4d8', '#6a4a30', 0.9); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffe0b0', 2.8); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -40; c.right = 40; c.top = 40; c.bottom = -40; c.near = 1; c.far = 260;
      this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.05;
    }
    this.sky = skyDome('#5a8cc0', '#f2dcb4'); this.sky.visible = true; S.add(this.sky);
    this.perches = [];

    // ---------- the canyon ----------
    {
      const W = 300, L = 540, zc = (ZN + ZS) / 2;
      const g = new THREE.PlaneGeometry(W, L, hi ? 230 : 160, hi ? 420 : 290); g.rotateX(-Math.PI / 2); g.translate(0, 0, zc);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, H(p.getX(i), p.getZ(i)));
      g.computeVertexNormals();
      const nrm = g.attributes.normal, col = new Float32Array(p.count * 3), c = new THREE.Color();
      const strata = ['#efdcb8', '#c98a58', '#a2583a', '#e8c79a', '#93492f', '#dcb184', '#b8704a'].map(s => new THREE.Color(s));
      const sand = new THREE.Color('#cdb48a'), scrub = new THREE.Color('#8e8a52'), ledge = new THREE.Color('#b8a676'), top = new THREE.Color('#9c9462'), clay = new THREE.Color('#94503a');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), h = p.getY(i), ny = nrm.getY(i);
        if (h < 1.8 && ny > 0.8) c.copy(sand).lerp(scrub, clamp(nz.n2(x * 0.07, z * 0.07) * 0.6 + 0.25, 0, 0.7));
        else {
          const b = (h + nz.n2(x * 0.025, z * 0.025) * 2.5 + Math.sin(x * 0.02) * 1.2) / 3.1;
          const i0 = Math.floor(b), f = b - i0, n = strata.length;
          c.copy(strata[((i0 % n) + n) % n]).lerp(strata[(((i0 + 1) % n) + n) % n], sstep(0.72, 1, f));
          if (ny > 0.8) c.lerp(h > RIM - 2 ? top : ledge, 0.6 * sstep(0.8, 0.95, ny));
        }
        const dl = Math.hypot(x - LICK.x, z - LICK.z); if (dl < 10 && h < 7) c.lerp(clay, sstep(10, 3, dl) * 0.85 * (0.6 + nz.n2(x * 0.6, z * 0.6) * 0.4));
        c.multiplyScalar(0.84 + nz.n2(x * 0.45, z * 0.45) * 0.1 + (ny < 0.5 ? -0.07 + Math.sin(h * 7.3 + nz.n2(x * 0.1, z * 0.1) * 3) * 0.05 : 0));
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const ground = new THREE.Mesh(g, addGroundDetail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94 }), { strength: 0.2, stones: 0.4 }));
      ground.receiveShadow = true; S.add(ground);
    }
    progress(0.15);

    // ---------- stone towers in the wide bend ----------
    {
      const strata = ['#e4c696', '#cf8c56', '#b8643f', '#e2bb88'].map(s => new THREE.Color(s));
      for (const T of TOWERS) {
        const g = new THREE.CylinderGeometry(1, 1, 1, 18, 28); g.translate(0, 0.5, 0);
        const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
        for (let i = 0; i < p.count; i++) {
          const y = p.getY(i), a = Math.atan2(p.getZ(i), p.getX(i)), r = Math.hypot(p.getX(i), p.getZ(i));
          const yy = y * T.h, band = Math.floor(yy / 3.4);
          let k = 1.08 - y * 0.2 + nz.n2(Math.cos(a) * 2 + T.x, yy * 0.15) * 0.14 + ((band % 2) ? -0.06 : 0.04) * sstep(0.2, 0.9, (yy / 3.4) % 1);
          if (y > 0.999) k *= 0.85;
          p.setXYZ(i, p.getX(i) * k * T.r * (r > 0.01 ? 1 : 0), yy, p.getZ(i) * k * T.r * (r > 0.01 ? 1 : 0));
          c.copy(strata[band % 4]).lerp(strata[(band + 1) % 4], sstep(0.7, 1, (yy / 3.4) % 1)).multiplyScalar(0.86 + nz.n2(a * 3, yy * 0.4) * 0.08);
          if (y > 0.999) c.set('#a88660').lerp(new THREE.Color('#8f8a5a'), clamp(nz.n2(p.getX(i) * 2 + T.x, p.getZ(i) * 2) + 0.2, 0, 0.6));
          col.set([c.r, c.g, c.b], i * 3);
        }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
        const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93 }));
        m.position.set(T.x, T.y0, T.z); m.castShadow = hi; m.receiveShadow = true; S.add(m);
        T.top = T.y0 + T.h;
        for (let k = 0; k < 5; k++) {
          const a = R() * 6.28, rr = T.r * (0.25 + R() * 0.5), q = new THREE.Mesh(k < 3 ? leafClump() : rockGeometry(k * 7 + T.z, 1), addNearFade(new THREE.MeshStandardMaterial(k < 3 ? { color: '#7c8250', roughness: 0.9 } : { vertexColors: true, color: '#e0b890', roughness: 0.95 }), this.nearU));
          q.position.set(T.x + Math.cos(a) * rr, T.top - 0.1, T.z + Math.sin(a) * rr); const sc = k < 3 ? 0.6 + R() * 0.5 : 0.3 + R() * 0.4; q.scale.set(sc, sc * 0.7, sc); q.castShadow = hi; S.add(q);
        }
        this.perches.push({ p: V(T.x + 0.6, T.top, T.z - T.r * 0.6), yaw: R() * 6, kind: 'tower' }, { p: V(T.x - 0.7, T.top, T.z - T.r * 0.5), yaw: R() * 6, kind: 'tower' });
      }
    }

    // ---------- plants: mandacaru, thorny scrub, licuri palms ----------
    const D = new THREE.Object3D(), tint = new THREE.Color();
    const place = (n, ok) => { const out = []; for (let k = 0; k < n * 30 && out.length < n; k++) { const z = ZS + 10 + R() * (ZN - ZS - 20), x = cx(z) + (R() - 0.5) * (halfW(z) + 55) * 2, y = H(x, z), gr = grad(x, z).length(); if (ok(x, y, z, gr)) out.push(V(x, y, z)); } return out; };
    const nearThing = (x, z) => Math.hypot(x - LICK.x, z - LICK.z) < 13 || TOWERS.some(T => Math.hypot(x - T.x, z - T.z) < T.r + 2);
    {
      const cactM = addNearFade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), this.nearU);
      addRim(cactM, '#fff0d0', 0.25);
      const kinds = [cactusGeometry(R, 2), cactusGeometry(R, 3), cactusGeometry(R, 0)];
      const spots = place(hi ? 170 : 110, (x, y, z, g) => g < 0.35 && !nearThing(x, z));
      kinds.forEach((geo, k) => {
        const mine = spots.filter((_, i) => i % 3 === k);
        const im = new THREE.InstancedMesh(geo, cactM, mine.length);
        mine.forEach((s, i) => { D.position.copy(s).y -= 0.1; D.rotation.set(0, R() * 6.28, 0); D.scale.setScalar(0.8 + R() * 0.7); D.updateMatrix(); im.setMatrixAt(i, D.matrix); });
        im.castShadow = hi; S.add(im);
      });
      const shrubM = addNearFade(addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), 0.06, 0.8, 0.3), this.nearU);
      const sp = place(hi ? 1200 : 650, (x, y, z, g) => g < 0.55 && !nearThing(x, z));
      const shrubs = new THREE.InstancedMesh(leafClump(), shrubM, sp.length);
      sp.forEach((s, i) => { D.position.copy(s); D.rotation.set(0, R() * 6, 0); const k = 0.5 + R() * 0.9; D.scale.set(k * (1 + R() * 0.5), k * 0.6, k); D.updateMatrix(); shrubs.setMatrixAt(i, D.matrix); shrubs.setColorAt(i, tint.setHSL(0.16 + R() * 0.07, 0.22 + R() * 0.12, 0.34 + R() * 0.16)); });
      shrubs.castShadow = hi; shrubs.receiveShadow = true; S.add(shrubs);
      // boulders fallen from the walls
      const rs = place(hi ? 160 : 100, (x, y, z, g) => { const d = Math.abs(x - cx(z)) - halfW(z); return d > -3 && d < 7 && !nearThing(x, z); });
      const rocks = new THREE.InstancedMesh(rockGeometry(4, hi ? 3 : 2), addNearFade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, color: '#e0b890' }), this.nearU), rs.length);
      rs.forEach((s, i) => { D.position.copy(s); D.rotation.set(R(), R() * 6, R()); D.scale.setScalar(0.5 + R() * R() * 2.6); D.updateMatrix(); rocks.setMatrixAt(i, D.matrix); });
      rocks.castShadow = hi; rocks.receiveShadow = true; S.add(rocks);
      // thorny trees, grey and bare in the dry season
      const barkM = new THREE.MeshStandardMaterial({ color: '#8c8478', roughness: 0.95 });
      const leafM = addSway(new THREE.MeshStandardMaterial({ color: '#7c8a58', roughness: 0.85 }), 0.1, 0.7, 0.05);
      for (const s of place(hi ? 44 : 28, (x, y, z, g) => y < 2 && g < 0.3 && !nearThing(x, z))) {
        const t = new THREE.Group(); t.position.copy(s);
        let q = V(), dir = V((R() - 0.5) * 0.4, 1, (R() - 0.5) * 0.4).normalize();
        const pts = [q.clone()];
        for (let k = 0; k < 4; k++) { dir.add(V((R() - 0.5) * 0.9, 0, (R() - 0.5) * 0.9)).normalize(); q = q.clone().addScaledVector(dir, 0.8 + R() * 0.5); pts.push(q); }
        const trunk = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.13, 6), barkM); trunk.castShadow = hi; t.add(trunk);
        for (let k = 0; k < 3; k++) { const l = new THREE.Mesh(leafClump(), leafM); l.position.copy(q).add(V((R() - 0.5) * 2, R() * 0.5, (R() - 0.5) * 2)); l.scale.set(1.3 + R(), 0.6, 1.3 + R()); t.add(l); }
        S.add(t);
      }
    }
    progress(0.3);

    // licuri palms: a grove at the south end, and a few strays
    this.palms = [];
    {
      const nutGeo = new THREE.SphereGeometry(0.07, 7, 5);
      const nuts = new THREE.InstancedMesh(nutGeo, new THREE.MeshStandardMaterial({ color: '#c8762c', roughness: 0.55 }), 26 * 22);
      let kn = 0;
      const spots = [];
      for (let k = 0; k < 400 && spots.length < 22; k++) {
        const z = k < 300 ? -205 - R() * 60 : ZS + 40 + R() * 300, w = halfW(z), x = cx(z) + (R() - 0.5) * (w - 6) * 2;
        if (H(x, z) > 2.2 || spots.some(s => Math.hypot(s.x - x, s.z - z) < 6) || nearThing(x, z)) continue;
        spots.push(V(x, H(x, z) - 0.1, z));
      }
      for (const s of spots) {
        const h = 6 + R() * 3, a = R() * 6.28, tree = palmTree(h, R);
        tree.position.copy(s); tree.rotation.y = a; tree.scale.setScalar(0.9);
        tree.traverse(o => { if (o.isMesh) { o.castShadow = hi; if (o.material.color && !o.material.vertexColors) o.material.color.set('#7e9454'); } });
        S.add(tree);
        const crown = s.clone().add(V(0.9 * Math.cos(a), h, -0.9 * Math.sin(a)).multiplyScalar(0.9));
        this.palms.push({ x: s.x, z: s.z, y0: s.y, top: crown.y, crown });
        this.perches.push({ p: crown.clone().add(V(0, 0.15, 0)), yaw: R() * 6, kind: 'palm' });
        // a bunch of nuts hanging under the fronds
        const out = V(Math.cos(a), 0, -Math.sin(a));
        for (let j = 0; j < 22; j++) {
          D.position.copy(crown).addScaledVector(out, 0.35 + R() * 0.2).add(V((R() - 0.5) * 0.35, -0.6 - R() * 0.5, (R() - 0.5) * 0.35));
          D.rotation.set(0, 0, 0); D.scale.setScalar(0.8 + R() * 0.5); D.updateMatrix(); nuts.setMatrixAt(kn++, D.matrix);
        }
      }
      nuts.count = kn; S.add(nuts);
    }

    // nest holes in the walls, a dark one for every pair
    {
      const g = new THREE.CircleGeometry(0.55, 14); g.scale(1, 0.72, 1);
      const holes = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: '#2a1810', polygonOffset: true, polygonOffsetFactor: -2 }), 90);
      let k = 0;
      const put = (x, y, z, s) => {
        const n = grad(x, z).multiplyScalar(-1); n.y = 0; if (n.length() < 1.1) return false;
        n.normalize();
        D.position.set(x, y, z).addScaledVector(n, 0.18); D.lookAt(D.position.clone().add(n)); D.scale.setScalar(s); D.updateMatrix(); holes.setMatrixAt(k++, D.matrix); return true;
      };
      put(NEST.x + 0.55, NEST.y + 0.45, NEST.z, 1.2);
      for (let tries = 0; k < 90 && tries < 1200; tries++) {
        const z = ZS + 20 + R() * (ZN - ZS - 40), side = R() < 0.5 ? -1 : 1, y = 5 + R() * 21;
        put(wallX(z, side, y) + side * 0.1, y, z, 0.6 + R() * 0.7);
      }
      holes.count = k; S.add(holes);
      // a lip of rock under our nest
      const lip = new THREE.Mesh(rockGeometry(9, 2), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, color: '#e0b890' }));
      lip.position.copy(NEST).add(V(0.4, -0.25, 0)); lip.scale.set(1.2, 0.35, 1.6); S.add(lip);
      this.perches.push({ p: NEST.clone(), yaw: Math.PI / 2, kind: 'nest' }, { p: NEST.clone().add(V(0, 0, 1.1)), yaw: Math.PI / 2, kind: 'nest' });
    }

    // the clay lick: a red bank under a shelf of rock, and a dead tree to keep watch from
    {
      // a pile of fallen blocks at the foot of the wall: the flock's cover
      const blockM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, color: '#e8b080' });
      this.cover = [];
      for (let i = 0; i < 6; i++) {
        const z = LICK.z + (i - 2.5) * 2.3 + (R() - 0.5), x = wallX(z, 1, 2.2) - 0.6 - R() * 0.8, sc = 0.75 + R() * 0.55;
        const m = new THREE.Mesh(rockGeometry(31 + i * 5, hi ? 3 : 2), blockM);
        m.position.set(x, H(x, z) + sc * 0.25, z); m.scale.set(sc, sc * (1.1 + R() * 0.5), sc * 1.2); m.rotation.y = R() * 6;
        m.castShadow = hi; m.receiveShadow = true; S.add(m);
        this.cover.push(m.position.clone());
      }
      const barkM = new THREE.MeshStandardMaterial({ color: '#b7aea0', roughness: 0.9 });
      const t = new THREE.Group(); t.position.copy(SNAG);
      const main = [V(0, -0.3, 0), V(0.2, 1.1, 0.1), V(-0.1, 2.3, -0.2), V(0.1, 3.0, 0)];
      t.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(main), 14, 0.2, 7), barkM));
      t.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(-0.1, 2.0, -0.2), V(-0.9, 2.7, 0.2), V(-1.5, 3.0, 0.6)]), 8, 0.08, 5), barkM));
      t.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(0.15, 1.6, 0.05), V(0.9, 2.5, -0.2), V(1.6, 3.15, -0.4), V(1.9, 3.3, -0.5)]), 10, 0.08, 6), barkM));
      t.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      S.add(t);
      // the watch perch is the end of the branch that leans out over the lick
      this.snagP = SNAG.clone().add(V(1.75, 3.33, -0.46));
      this.lickSpots = []; this.hideSpots = [];
      for (let i = 0; i < 8; i++) {
        const a = (i / 7 - 0.5) * 2.2, r = 3.2 + (i % 2) * 1.6;
        const s = V(LICK.x - Math.cos(a) * r + 1.2, 0, LICK.z + Math.sin(a) * r * 1.2); s.y = H(s.x, s.z);
        this.lickSpots.push(s);
        const hz = LICK.z + (i - 3.5) * 1.5, h = V(wallX(hz, 1, 0.8) - 0.2, 0, hz); h.y = H(h.x, h.z);
        this.hideSpots.push(h);
      }
    }
    progress(0.45);

    // ---------- birds and the rest ----------
    this.player = await this.makeMacaw(LEN, null, true);
    Object.assign(this.player, { hp: 1, hurtT: 0, cool: 0, speed: 0, lift: 0, pitchT: 0, flapT: 0, mouseT: 0, flare: false });
    this.flock = [];
    const tints = ['#2a5ec0', '#3866c8', '#2656b4', '#3a70d0', '#2d62c4', '#2450aa', '#3568c6', '#2b5cba'];
    for (let i = 0; i < 8; i++) {
      const b = await this.makeMacaw(LEN * (0.92 + R() * 0.12), tints[i], hi);
      b.idx = i; b.pitchV = 1 + (R() - 0.5) * 0.25;
      b.off = V((i % 2 ? 1 : -1) * (1.3 + (i >> 1) * 1.1) + (R() - 0.5) * 0.6, (R() - 0.5) * 2.2, 0.6 + i * 0.9 + R());
      this.flock.push(b);
    }
    this.mate = this.flock[0];
    progress(0.65);
    this.hawk = await this.makeHawk(hi);
    this.parakeets = [];
    for (let i = 0; i < 7; i++) this.parakeets.push(await this.makeParakeet());
    {
      const A = await instance('raposa_do_campo', { length: 0.95, groundY: 0, roughness: 0.75, sheen: 0.4, material: m => addRim(m, '#ffe8cc', 0.3) });
      const r = autoRig(A.root, foxRig);
      A.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      const obj = new THREE.Group(); obj.add(A.obj); S.add(obj); obj.visible = false;
      this.fox = { obj, bones: r.bones, pos: V(), vel: V(), yaw: 0, ph: 0 };
    }
    {
      const A = await instance('moco_rupestris', { length: 0.45, groundY: 0, roughness: 0.8, material: m => addRim(m, '#fff0d8', 0.3) });
      A.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      const obj = new THREE.Group(); obj.add(A.obj); S.add(obj); obj.visible = false;
      this.moco = { obj, body: A.obj, pos: V(), yaw: 0, hop: 0 };
    }
    progress(0.85);

    // the two routes: the flock's morning commute, and the pair's loop round the towers
    const r = (z, dx, y) => V(cx(z) + dx, y, z);
    this.roosts = [];
    for (let i = 0; i < 9; i++) {
      const z = 156 - i * 2.4 + (i % 2) * 0.6, x = wallX(z, -1, 13.5) - 1.6 - (i % 3) * 0.3;
      this.roosts.push({ p: V(x, H(x, z), z), yaw: -Math.PI / 2 + (R() - 0.5) * 0.6, kind: 'ledge' });
    }
    this.perches.push(...this.roosts);
    const st = this.roosts[4].p;
    this.route = new THREE.CatmullRomCurve3([
      st.clone().add(V(3, 1.5, 0)), r(136, -3, 13), r(108, 6, 11), r(76, -6, 14), r(44, 0, 20), r(14, 30, 38), r(-18, 44, 42), r(-46, 22, 34),
      r(-72, -8, 23), r(-98, 9, 17), r(-124, -10, 14), r(-150, 0, 12), r(-172, -6, 11), r(-198, 0, 12), r(-222, 2, 11),
    ]);
    this.routeLen = this.route.getLength();
    const [T0, T1, T2] = TOWERS;
    const loop = [
      { p: r(-44, -4, 17) }, { p: V(T0.x - 13, 13, T0.z - 3) }, { p: V(T0.x + 1, 10, T0.z - 16), flap: true }, { p: V(T1.x + 13, 12, T1.z + 1) },
      { p: V(T1.x + 7, 15, T1.z - 17) }, { p: V(T2.x - 12, 13, T2.z - 2) }, { p: V(T2.x, 21, T2.z - 16) }, { p: V(T2.x + 13, 24, T2.z + 3), flap: true },
      { p: V(T1.x + 19, 25, T1.z) }, { p: V(T0.x + 16, 15, T0.z - 2) }, { p: V(T0.x + 8, 20, T0.z + 18) },
    ];
    this.loop = new THREE.CatmullRomCurve3(loop.map(l => l.p), true);
    this.loopLen = this.loop.getLength();
    const lens = this.loop.getLengths(600), n = loop.length;
    this.moves = [];
    loop.forEach((l, i) => {
      const prev = loop[(i - 1 + n) % n].p, next = loop[(i + 1) % n].p;
      const a = Math.atan2(-(l.p.x - prev.x), -(l.p.z - prev.z)), b = Math.atan2(-(next.x - l.p.x), -(next.z - l.p.z)), dy = wrap(b - a);
      const u = lens[Math.round(i / n * 600)] / lens[600];
      let kind = null;
      if (l.flap) kind = 'flap';
      else if (Math.abs(dy) > 0.5) kind = dy > 0 ? 'left' : 'right';
      else if (next.y - l.p.y > 3.5) kind = 'climb';
      else if (next.y - l.p.y < -3.5) kind = 'dive';
      if (kind) this.moves.push({ u, kind });
    });

    this.dust = new Bursts(hi ? 300 : 180, '#e0c8a0', false); this.dust.gravity = 1.5; S.add(this.dust.points);
    this.feathers = new Bursts(120, '#3a6cd0', false); this.feathers.gravity = 0.8; S.add(this.feathers.points);
    this.motes = new Motes(hi ? 360 : 200, 18, '#fff2d8', 0.05); S.add(this.motes.points);
    this.spark = new Spark(S, { color: '#ffe0a8', light: false }); this.spark.group.scale.setScalar(0.5);
    this.ping = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), color: '#fff4dc', transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false }));
    S.add(this.ping); this.pingT = 0;
    this.camLook = V(); this.camYaw = 0; this.camPitch = 0.1; this.zoom = 0;
    progress(1);
  }

  // ---------- actors ----------
  async makeMacaw(len, tint, shadow = true) {
    const A = await instance('arara_azul_de_lear', { length: len, roughness: 0.55, clearcoat: 0.25, sheen: 0.5, shadow, material: m => {
      if (m.name.includes('madeira')) { m.visible = false; return; }
      // the kit's navy goes almost black against a bright sky, so lift it toward cobalt
      if (m.name.startsWith('azul')) m.color.lerp(new THREE.Color(tint || '#3a70d4'), 0.62);
      if (m.name === 'amarelo_claro') { m.emissive = new THREE.Color('#ffd040'); m.emissiveIntensity = 0.25; }
      addRim(m, '#ffe8c8', 0.4);
    } });
    const rig = autoRig(A.root, macawRig);
    A.root.traverse(o => { if (o.isMesh && o.material?.name?.includes('madeira')) o.visible = false; });
    const obj = new THREE.Group(), holder = new THREE.Group(); holder.add(A.obj); obj.add(holder); this.scene.add(obj);
    const wings = makeWings('macaw', len, tint);
    obj.add(wings.group);
    return { obj, holder, bones: rig.bones, wings, len, pos: V(), vel: V(), yaw: 0, pitch: 0, roll: 0, fly: 0, ground: 0, flapPh: Math.random() * 6, flapK: 0, peck: 0, look: 0, turn: 0, mode: 'perch', seed: Math.random() * 10, t: 0 };
  }
  async makeHawk(hi) {
    const A = await instance('gaviao_cinza', { length: 0.62, roughness: 0.7, sheen: 0.4, material: m => {
      if (m.name === 'olho' || m.name === 'amarelo_ouro') { m.emissive = new THREE.Color('#ffb020'); m.emissiveIntensity = 0.4; }
      addRim(m, '#fff0dc', 0.35);
    } });
    A.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
    const obj = new THREE.Group(), holder = new THREE.Group(); holder.add(A.obj); obj.add(holder); this.scene.add(obj);
    holder.rotation.x = -0.3;
    const wings = makeWings('hawk', 0.62);
    wings.shoulder.set(0, 0.12, -0.06); obj.add(wings.group);
    obj.visible = false;
    return { obj, holder, wings, pos: V(), vel: V(), yaw: 0, pitch: 0, roll: 0, flapPh: 0, mode: 'off', t: 0, carry: null };
  }
  async makeParakeet() {
    const A = await instance('ararajuba', { length: 0.3, roughness: 0.5, clearcoat: 0.3, material: m => addRim(m, '#fff4c0', 0.4) });
    const obj = new THREE.Group(), holder = new THREE.Group(); holder.add(A.obj); obj.add(holder); this.scene.add(obj);
    holder.rotation.x = -1.2;
    const wings = makeWings('parakeet', 0.3);
    wings.shoulder.set(0, 0.2, -0.04); obj.add(wings.group);
    obj.visible = false;
    return { obj, holder, wings, pos: V(), vel: V(), yaw: 0, flapPh: Math.random() * 6, off: V((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 6) };
  }

  // place a macaw's feet on a perch
  sit(B, pc) { B.pos.copy(pc.p).add(V(0, -0.1 * B.len, 0)); B.yaw = pc.yaw; B.mode = 'perch'; B.perch = pc; B.fly = 0; B.ground = 0; B.vel.set(0, 0, 0); }
  // and on the ground, leaning forward, tail out behind
  stand(B, at) { B.pos.copy(at).add(V(0, 0.02, 0)); B.mode = 'ground'; B.fly = 0; B.ground = 1; B.vel.set(0, 0, 0); }

  poseMacaw(B, dt, t) {
    B.flapK = Math.max(0, B.flapK - dt * 2.4);
    B.flapPh += dt * (B.flapK > 0.05 ? 15 : 2.2);
    const gr = B.ground * (1 - B.fly);
    B.holder.rotation.x = -1.3 * B.fly - 1.0 * gr;
    B.obj.position.copy(B.pos);
    B.obj.rotation.set(B.pitch * 0.7 * B.fly, B.yaw, B.roll * B.fly, 'YXZ');
    macawPose(B.bones, t + B.seed, { fly: B.fly, ground: B.ground, peck: B.peck, look: B.look, turn: B.turn, bank: B.roll });
    wingPose(B.wings, B.holder.rotation.x, { open: sstep(0.35, 0.85, B.fly), ph: B.flapPh, amp: 0.08 + 0.85 * Math.min(1, B.flapK * 1.6), flare: B.flare ? 1 : 0 });
  }

  abilityList() {
    if (this.chapter === 2) return [{ id: 'sky', key: 'E', name: 'Sky alarm' }, { id: 'ground', key: 'Q', name: 'Ground alarm' }, { id: 'look', key: 'Shift', name: 'Look closer' }];
    return [{ id: 'flap', key: 'W', name: this.chapter === 1 ? 'Flap in time' : 'Flap' }, { id: 'call', key: 'E', name: 'Contact call' }, { id: 'land', key: 'Space', name: 'Land' }];
  }
  later(sec, fn) { this.timers.push({ t: sec, fn, ch: this.chapter }); }
  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }
  pan(p) { const to = p.clone().sub(this.camera.position); const d = to.length(); return { pan: clamp(to.normalize().dot(rightOf(this.camYaw)) * 1.2, -1, 1), d }; }
  squawk(B, v = 1) { const { pan, d } = this.pan(B.pos); audio.squawk(pan, v * clamp(1.3 - d / 60, 0.15, 1), B.pitchV ?? 1); }

  setMood(kind) {
    this.mood = kind;
    const cfg = {
      dawn: { sun: [0.85, 0.2, -0.25], col: '#ffb47a', int: 2.5, hemi: ['#d6c6c2', '#4a3020', 0.8], fog: ['#e6c2a0', 40, 240], zen: '#6a8ab8', hor: '#f6c69a', exp: 1.05 },
      morning: { sun: [0.5, 0.6, 0.35], col: '#ffe8c4', int: 3.0, hemi: ['#e4e6e0', '#5a4028', 0.95], fog: ['#e6d8c0', 50, 300], zen: '#4c8cc6', hor: '#efe4cc', exp: 1.0 },
      afternoon: { sun: [-0.62, 0.42, -0.2], col: '#ffd4ac', int: 2.4, hemi: ['#e6d8c8', '#5a3a24', 0.9], fog: ['#e8cca8', 40, 260], zen: '#5a86b8', hor: '#f4d2a6', exp: 1.02 },
    }[kind];
    this.sunDir = V(...cfg.sun).normalize();
    this.sun.color.set(cfg.col); this.sun.intensity = cfg.int;
    this.hemi.color.set(cfg.hemi[0]); this.hemi.groundColor.set(cfg.hemi[1]); this.hemi.intensity = cfg.hemi[2];
    this.fogLin.color.set(cfg.fog[0]); this.fogLin.near = cfg.fog[1]; this.fogLin.far = cfg.fog[2];
    const su = this.sky.material.uniforms; su.uZen.value.set(cfg.zen); su.uHor.value.set(cfg.hor); su.uSun.value.copy(this.sunDir);
    this.engine.renderer.toneMappingExposure = cfg.exp;
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    this.timers = [];
    const P = this.player;
    Object.assign(P, { hp: 1, hurtT: 0, cool: 0, speed: 0, lift: 0, pitch: 0, pitchT: 0, roll: 0, flapT: 0, mouseT: 0, flare: false, flapK: 0 });
    this.state = 'cine';
    ui.hud.clear(); ui.hud.meter2(null); ui.hud.ticks(0, 0);
    this.hawk.obj.visible = false; this.hawk.mode = 'off'; this.hawk.carry = null;
    this.parakeets.forEach(k => k.obj.visible = false);
    this.fox.obj.visible = false; this.moco.obj.visible = false;
    this.flock.forEach(b => { b.obj.visible = true; b.gone = false; b.look = 0; b.turn = 0; b.peck = 0; b.flare = false; });
    this.zoom = 0; this.camPitch = 0.1;
    if (chapter === 0) {
      this.setMood('dawn');
      this.sit(P, this.roosts[4]);
      this.flock.forEach((b, i) => this.sit(b, this.roosts[i < 4 ? i : i + 1]));
      this.leader = { u: 0, speed: 0, go: false, slowT: 0, done: false, landed: false };
      this.lost = 0; this.hawkDone = false; this.tight = 1; this.inFlockT = 0;
      { const T = this.route.getTangentAt(0.03); this.camYaw = Math.atan2(-T.x, -T.z); }
      ui.hud.chapter('I · The Flock');
      await ui.card('I', 'The Flock', 'Dawn on the sandstone. Every day the flock flies from the cliffs to the palms and back, and nobody flies alone. Stay inside the flock: a macaw on its own is a meal.');
      ui.hud.obj('Fly with the flock to the licuri palms');
      this.prompt('<kbd>W</kbd> or <kbd>Space</kbd> to take off. The flock is leaving', 6500);
      this.later(6, () => { if (!this.leader.go) this.flockGo(); });
    } else if (chapter === 1) {
      this.setMood('morning');
      const T0 = TOWERS[0], tops = this.perches.filter(p => p.kind === 'tower');
      this.sit(P, tops[0]); this.sit(this.mate, tops[1]);
      P.yaw = this.mate.yaw = Math.PI * 0.85;
      this.flock.forEach((b, i) => { if (i) { b.obj.visible = false; b.mode = 'off'; } });
      this.duet = { u: this.loopU(this.mate.pos), speed: 0, go: false, side: 1, matched: 0, next: 0, ev: null, drift: 0, done: false, landed: false, firsts: {}, gap: 4, alt: 0, altT: 0, spont: 0 };
      this.duet.next = this.moves.findIndex(m => m.u > this.duet.u + 0.04); if (this.duet.next < 0) this.duet.next = 0;
      this.camYaw = P.yaw + 0.6;
      ui.hud.chapter('II · The Pair');
      await ui.card('II', 'The Pair', 'Macaws pair for life, and a pair flies so close their wingtips nearly touch. Your mate wants to know you can keep up. Stay off its wingtip and move when it moves.');
      ui.hud.obj('Fly in step with your mate');
      this.prompt('Take off when it does. Its call means a move is coming: watch which way its head turns', 7500);
      this.later(3.5, () => { if (!this.duet.go) this.duetGo(); });
    } else {
      this.setMood('afternoon');
      this.sit(P, { p: this.snagP, yaw: Math.PI / 2 + 0.3 });
      this.flock.forEach((b, i) => { this.stand(b, this.lickSpots[i]); b.yaw = -Math.PI / 2 + (Math.random() - 0.5) * 1.2; b.home = this.lickSpots[i]; b.eatT = Math.random() * 3; });
      this.voice = { clay: 0, trust: 1, lost: 0, state: 'eat', stateT: 0, queue: ['hawk', 'parakeets', 'fox', 'moco', 'hawk'], threats: [], firsts: {}, cool: 0, n: 0, last: [], falseN: 0 };
      this.camYaw = Math.atan2(-(LICK.x - SNAG.x), -(LICK.z - SNAG.z)) + 0.3; this.camPitch = -0.5; P.yaw = this.camYaw;
      ui.hud.chapter('III · Voice');
      await ui.card('III', 'Voice', 'The flock is down at the clay lick, heads in the red bank, eating the clay that helps them stomach bitter seeds. Someone keeps watch. Today it is you. Danger from the sky and danger from the ground need different calls, and a wrong call is as bad as none.');
      ui.hud.obj('Keep watch while the flock eats');
      this.prompt('Look around with the mouse · hold <kbd>Shift</kbd> to look closer', 7000);
      this.later(5, () => this.nextThreat());
    }
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  updateHud() {
    if (this.chapter === 1) { ui.hud.ticks(this.duet.matched, 8); ui.hud.obj(this.duet.done ? 'Land beside your mate at the nest hole' : `Fly in step with your mate · ${this.duet.matched} of 8`); }
    else if (this.chapter === 2) ui.hud.ticks(8 - this.voice.lost, 8);
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    for (const tm of this.timers) { tm.t -= dt; if (tm.t <= 0 && tm.ch === this.chapter) tm.fn(); }
    this.timers = this.timers.filter(tm => tm.t > 0 && tm.ch === this.chapter);
    if (this.state === 'play') this.control(dt, t);
    if (['play', 'cine', 'final'].includes(this.state)) this.simulate(dt, t);
    if (this.state === 'attract') this.attract(dt, t); else this.updateCamera(dt);
    this.spark.update(dt); this.dust.update(dt, 0, 1.2); this.feathers.update(dt, 0, 1.5); this.motes.update(this.camera);
    const P = this.player;
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).addScaledVector(this.sunDir, 120); }
    else { this.sun.target.position.set(0, 0, -60); this.sun.position.copy(this.sunDir).multiplyScalar(200).add(V(0, 0, -60)); }
    this.sky.position.copy(this.camera.position);
    if (this.pingT > 0) { this.pingT -= dt; const k = 1 - this.pingT / 1.4; this.ping.material.opacity = Math.sin(Math.min(1, k) * Math.PI) * 0.85; const s = this.pingD * 0.08 * (0.5 + k); this.ping.scale.set(s, s, 1); }
    else this.ping.material.opacity = 0;
    const u = this.engine.grade.uniforms;
    u.uHurt.value = Math.max(0, u.uHurt.value - dt * 1.4);
    const pp = P.pos.clone().project(this.camera);
    u.uFocus.value = damp(u.uFocus.value, clamp(pp.y * 0.5 + 0.5, 0.25, 0.75), 6, dt);
  }

  control(dt, t) {
    const P = this.player;
    const mdx = input.mouse.dx, mdy = input.mouse.dy;
    const turn = input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']);
    P.cool = Math.max(0, P.cool - dt);
    if (this.chapter === 2) return this.watchControl(dt, t, mdx, mdy, turn);
    ui.hud.ability('call', 1 - P.cool / 1.5, false);
    if (input.hit('KeyE') && P.cool <= 0) this.contactCall();
    if (input.hit('KeyW')) this.wPress = this.clock;
    if (P.mode === 'perch') {
      this.camYaw += turn * 1.8 * dt - mdx * 0.0024;
      this.camPitch = clamp(this.camPitch - mdy * 0.002, -0.5, 0.8);
      if (input.hit('KeyW') || input.hit('Space')) this.takeOff();
      return;
    }
    if (P.mode !== 'fly') return;
    P.yaw += turn * 1.6 * dt - mdx * 0.0026;
    if (Math.abs(mdy) > 0.5) { P.pitchT = clamp(P.pitchT - mdy * 0.0019, -0.75, 0.5); P.mouseT = 0.7; }
    P.mouseT = Math.max(0, P.mouseT - dt);
    if (P.mouseT <= 0) P.pitchT = damp(P.pitchT, 0, 1.1, dt);
    P.flare = input.down('KeyS');
    P.flapT -= dt;
    if (input.down('KeyW') && P.flapT <= 0) this.flapBeat();
    ui.hud.ability('flap', 1, input.down('KeyW'));
    const near = this.perchNear(7);
    ui.hud.ability('land', near ? 1 : 0.25, !!near);
    if (input.hit('Space')) {
      if (near) this.landOn(near);
      else this.prompt('Nothing to land on here. Fly close to a palm, a ledge or a tower top', 2200);
    }
  }

  flapBeat() {
    const P = this.player;
    P.speed = Math.min(14, P.speed + 1.15); P.lift = Math.min(3.6, P.lift + 1.7);
    P.flapK = 1; P.flapT = 0.27;
    audio.flap(0.45);
  }

  takeOff() {
    const P = this.player;
    P.mode = 'fly'; P.perch = null; P.yaw = this.camYaw;
    if (this.chapter === 0 && this.leader.u < 0.05) { const T = this.route.getTangentAt(0.03); P.yaw = Math.atan2(-T.x, -T.z); } P.speed = 6.5; P.lift = 3.2; P.pitch = 0.15; P.pitchT = 0.15;
    P.flapK = 1; P.flapT = 0.27; audio.flap(0.8); this.later(0.2, () => audio.flap(0.6));
    this.feathers.emit(P.pos.clone(), 4, 0.8, 1.4, 0.08);
    if (this.chapter === 0 && !this.leader.go) this.later(0.8, () => this.flockGo());
    if (this.chapter === 1 && !this.duet.go) this.later(0.4, () => this.duetGo());
    if (!this.toldFly) { this.toldFly = true; this.prompt('Mouse steers · hold <kbd>W</kbd> to flap and climb · <kbd>S</kbd> slows you · <kbd>Space</kbd> near a perch to land', 8000); }
  }

  perchNear(r) {
    const P = this.player;
    let best = null, bd = r;
    for (const pc of this.perches) {
      if (this.chapter === 1 && pc.kind === 'nest' && !this.duet.done) continue;
      const d = pc.p.distanceTo(P.pos);
      if (d < bd && !this.flock.some(b => b.perch === pc && b.mode !== 'fly' && b.obj.visible)) { bd = d; best = pc; }
    }
    return best;
  }
  landOn(pc) {
    const P = this.player;
    P.mode = 'land';
    P.land = { pc, from: P.pos.clone(), t: 0, dur: clamp(P.pos.distanceTo(pc.p) / 7, 0.45, 1.0), yaw0: P.yaw };
    audio.flap(0.6);
  }
  landBird(B, pc) {
    B.mode = 'land'; B.land = { pc, from: B.pos.clone(), t: 0, dur: clamp(B.pos.distanceTo(pc.p) / 7, 0.6, 1.6) };
    B.perch = pc;
  }
  // a short arc onto the perch, flaring at the end
  stepLand(B, dt) {
    const L = B.land; L.t += dt / L.dur;
    const k = ease.io(Math.min(1, L.t)), to = L.pc.p.clone().add(V(0, -0.1 * B.len, 0));
    const mid = L.from.clone().lerp(to, 0.6).add(V(0, 0.8, 0));
    const a = L.from.clone().lerp(mid, k), b = mid.clone().lerp(to, k);
    const prev = B.pos.clone();
    B.pos.copy(a.lerp(b, k));
    const d = B.pos.clone().sub(prev);
    if (d.lengthSq() > 1e-6 && L.t < 0.8) B.yaw = angleDamp(B.yaw, Math.atan2(-d.x, -d.z), 8, dt);
    B.pitch = damp(B.pitch, 0.3, 6, dt); B.roll = damp(B.roll, 0, 6, dt);
    B.fly = damp(B.fly, 1 - sstep(0.6, 1, L.t), 8, dt);
    B.flare = L.t > 0.5; B.flapK = L.t > 0.55 ? 0.6 : B.flapK;
    if (L.t >= 1) { this.sit(B, L.pc); B.flare = false; return true; }
    return false;
  }

  contactCall() {
    const P = this.player;
    P.cool = 1.5;
    audio.squawk(0, 0.9, 1.05);
    if (this.chapter === 0) {
      const live = this.flock.filter(b => b.mode === 'fly');
      live.slice(0, 3).forEach((b, i) => this.later(0.3 + i * 0.2, () => this.squawk(b, 0.9)));
      if (this.leader.go && !this.leader.done) { this.leader.slowT = 3; if (P.pos.distanceTo(this.flockC) > 14) ui.hud.alert('They heard you', false, 1000); }
    } else if (this.chapter === 1) this.later(0.35, () => this.squawk(this.mate, 1));
  }

  // ---------- the sentinel's job ----------
  watchControl(dt, t, mdx, mdy, turn) {
    const P = this.player, Vv = this.voice;
    const z = this.zoom, k = 1 - z * 0.65;
    this.camYaw += (turn * 1.6 * dt - mdx * 0.0024) * k;
    this.camPitch = clamp(this.camPitch - mdy * 0.002 * k, -0.55, 0.7);
    this.zoom = damp(this.zoom, input.down('ShiftLeft') || input.down('ShiftRight') ? 1 : 0, 7, dt);
    ui.hud.ability('look', 1, this.zoom > 0.5);
    ui.hud.ability('sky', 1 - P.cool, false); ui.hud.ability('ground', 1 - P.cool, false);
    if (P.cool > 0) return;
    if (input.hit('KeyE')) this.alarm('sky');
    else if (input.hit('KeyQ')) this.alarm('ground');
  }

  alarm(kind) {
    const P = this.player, Vv = this.voice;
    P.cool = 1.1;
    if (kind === 'sky') audio.alarmSky(0, 1); else audio.alarmGround(0, 1);
    P.flapK = 0.6;
    const live = Vv.threats.filter(th => th.seen && !th.done && !th.called);
    const want = kind === 'sky' ? 'hawk' : 'fox';
    const other = kind === 'sky' ? 'fox' : 'hawk';
    const hit = live.find(th => th.kind === want && th.mode !== 'leave');
    const wrong = live.find(th => th.kind === other && th.mode !== 'leave');
    this.flock.filter(b => !b.gone).slice(0, 3).forEach((b, i) => this.later(0.15 + i * 0.12, () => this.squawk(b, 0.7)));
    if (hit) {
      hit.called = kind;
      this.setFlock(kind === 'sky' ? 'hide' : 'up');
      const early = Math.max(0, hit.pos.distanceTo(LICK) - 20);
      this.addScore(700 + Math.round(early * 25), hit.pos.clone(), kind === 'sky' ? 'sky alarm' : 'ground alarm');
      ui.hud.alert(kind === 'sky' ? 'Hawk! Everyone into the rocks' : 'Fox! Everyone up', false, 1400);
      audio.chime(kind === 'sky' ? 660 : 523);
      return;
    }
    if (wrong) {
      // the flock does what it was told, and that is the wrong thing for this danger
      wrong.called = kind;
      this.setFlock(kind === 'sky' ? 'hide' : 'up');
      return;
    }
    // nothing there: a false alarm
    Vv.falseN++;
    Vv.trust = Math.max(0, Vv.trust - 0.34);
    for (const th of live) th.falsed = true;
    if (Vv.state === 'eat') this.setFlock('pause');
    this.breakCombo();
    const harmless = live.find(th => th.kind === 'parakeets' || th.kind === 'moco');
    ui.hud.alert(harmless ? (harmless.kind === 'moco' ? 'Only a rock cavy' : 'Only parakeets') : 'False alarm', true, 1500);
    if (Vv.falseN === 1) this.later(1.6, () => this.prompt('Every false alarm makes the flock trust you less. Call only for real danger', 5000));
    this.engine.grade.uniforms.uHurt.value = 0.25;
    if (Vv.trust <= 0.01) this.onFail?.('Too many false alarms, and the flock stopped listening. A call only works while everyone believes it.', 'Nobody listens');
  }

  setFlock(state) {
    const Vv = this.voice;
    Vv.state = state; Vv.stateT = 0;
    this.flock.forEach((b, i) => {
      if (b.gone) return;
      if (state === 'up') { b.mode = 'circle'; b.ang = i / 8 * Math.PI * 2; b.fly = Math.max(b.fly, 0.3); b.flapK = 1; audio.flap(0.5); }
      else if (state === 'hide') { b.mode = 'hide'; }
      else if (state === 'pause') { b.mode = b.mode === 'circle' ? 'circle' : 'ground'; }
    });
    if (state === 'up') this.dust.emit(LICK.clone().add(V(-2, 0.3, 0)), 20, 2, 0.8, 0.15);
  }

  // ---------- threats at the lick ----------
  nextThreat() {
    if (this.state !== 'play' || this.chapter !== 2) return;
    const Vv = this.voice;
    if (Vv.clay >= 1) return this.finale();
    let kind = Vv.queue.shift();
    if (!kind) {
      const pool = ['hawk', 'hawk', 'fox', 'fox', 'parakeets', 'moco', 'hawk', 'fox'];
      do kind = pool[(Math.random() * pool.length) | 0]; while (Vv.last.length >= 2 && Vv.last.every(k => k === kind));
    }
    Vv.last = [...Vv.last.slice(-1), kind];
    this.spawnThreat(kind);
    Vv.n++;
    // later on, something harmless turns up at the same time as something that is not
    if (Vv.n > 5 && (kind === 'hawk' || kind === 'fox') && Math.random() < 0.5) {
      const extra = kind === 'hawk' ? (Math.random() < 0.6 ? 'parakeets' : 'moco') : (Math.random() < 0.6 ? 'moco' : 'parakeets');
      this.later(1.5 + Math.random() * 2, () => { if (!Vv.threats.some(th => th.kind === extra && !th.done)) this.spawnThreat(extra); });
    }
  }

  spawnThreat(kind) {
    const Vv = this.voice;
    const dir = Math.random() < 0.5 ? 1 : -1;
    const th = { kind, t: 0, mode: 'come', called: null, seen: false, done: false, falsed: false, dir };
    if (kind === 'hawk') {
      const z = LICK.z + dir * 85, H0 = this.hawk;
      th.pos = V(cx(z) + (Math.random() - 0.5) * 24, 34 + Math.random() * 6, z);
      H0.pos.copy(th.pos); H0.obj.visible = true; H0.mode = 'come'; H0.t = 0; H0.carry = null; H0.vel.set(0, 0, -dir * 8);
      th.actor = H0;
    } else if (kind === 'fox') {
      const z = LICK.z + dir * 64, x = cx(z) + (Math.random() - 0.5) * 10;
      th.pos = V(x, H(x, z), z);
      this.fox.pos.copy(th.pos); this.fox.obj.visible = true; this.fox.vel.set(0, 0, 0);
      th.actor = this.fox;
    } else if (kind === 'parakeets') {
      const z0 = LICK.z + dir * 90, z1 = LICK.z - dir * 95, s = Math.random() < 0.5 ? -1 : 1;
      th.from = V(cx(z0) + s * 10, 18 + Math.random() * 8, z0); th.to = V(cx(z1) - s * 6, 22 + Math.random() * 8, z1);
      th.pos = th.from.clone();
      this.parakeets.forEach(k => { k.obj.visible = true; k.pos.copy(th.pos).add(k.off); });
    } else {
      // a rock cavy along a ledge on the far wall
      const z = LICK.z + (Math.random() - 0.5) * 30, x = wallX(z, -1, 7.8) - 0.9;
      th.from = V(x, H(x, z), z); th.to = V(x - 0.5, 0, z + (Math.random() < 0.5 ? 9 : -9)); th.to.y = H(th.to.x, th.to.z);
      th.pos = th.from.clone(); th.seen = false;
      this.moco.pos.copy(th.pos); this.moco.obj.visible = true; this.moco.hop = 0;
    }
    Vv.threats.push(th);
  }

  notice(th) {
    th.seen = true;
    const Vv = this.voice;
    const { pan, d } = this.pan(th.pos);
    this.ping.position.copy(th.pos).add(V(0, th.kind === 'fox' || th.kind === 'moco' ? 0.6 : 0, 0)); this.pingT = 1.4; this.pingD = d;
    if (th.kind === 'hawk') audio.screech(pan, 0.6);
    else if (th.kind === 'fox') audio.rustle(pan, 0.8);
    else if (th.kind === 'parakeets') audio.chatter(pan, 0.8);
    else audio.scurry(0.8);
    if (!Vv.firsts[th.kind]) {
      Vv.firsts[th.kind] = true;
      const say = {
        hawk: 'A grey hawk, high up and coming in. <kbd>E</kbd> is the sky alarm: everyone hides in the fallen rocks',
        parakeets: 'Small, yellow and noisy: golden parakeets. No danger to anyone. Say nothing',
        fox: 'A fox on the canyon floor. <kbd>Q</kbd> is the ground alarm: everyone takes to the air',
        moco: 'A rock cavy on the ledges. It eats leaves. Say nothing',
      }[th.kind];
      this.later(0.8, () => this.prompt(say, 6500));
    }
  }

  threatUpdate(th, dt, t) {
    const Vv = this.voice, P = this.player;
    th.t += dt;
    const flockC = this.flockCentre();
    if (th.kind === 'hawk') {
      const A = this.hawk;
      if (A.mode === 'come') {
        const aim = LICK.clone().add(V(Math.sin(th.t * 0.6) * 8, 17, 0));
        const to = aim.clone().sub(A.pos), dh = Math.hypot(to.x, to.z);
        A.vel.lerp(to.normalize().multiplyScalar(8.5), 1 - Math.exp(-1.2 * dt));
        if (dh < 20) { A.mode = 'stoop'; A.t = 0; A.from = A.pos.clone(); audio.screech(this.pan(A.pos).pan, 0.9); }
      } else if (A.mode === 'stoop') {
        A.t += dt;
        const target = (Vv.state === 'hide' ? LICK.clone().add(V(-1, 1.2, 0)) : flockC.clone().add(V(0, 0.5, 0)));
        const to = target.sub(A.pos), d = to.length();
        A.vel.lerp(to.normalize().multiplyScalar(12 + A.t * 10), 1 - Math.exp(-5 * dt));
        if (d < 1.2 || A.t > 2.6) {
          A.mode = 'leave'; A.t = 0; th.mode = 'leave';
          if (Vv.state === 'hide') { ui.hud.alert('Nothing to take. It moves on', false, 1400); this.addScore(300, A.pos.clone(), 'held still'); }
          else { const b = this.takeBird(A.pos); if (b) { A.carry = b; ui.hud.alert(th.called ? 'In the open, the hawk took one' : 'Nobody called. The hawk took one', true, 1800); } }
        }
      } else if (A.mode === 'leave') {
        A.t += dt;
        A.vel.lerp(V(-th.dir * 3, 5, -th.dir * 12), 1 - Math.exp(-1.5 * dt));
        if (A.t > 7) { th.done = true; A.obj.visible = false; A.mode = 'off'; if (A.carry) { A.carry.obj.visible = false; A.carry = null; } }
      }
      A.pos.addScaledVector(A.vel, dt);
      A.pos.y = Math.max(A.pos.y, H(A.pos.x, A.pos.z) + 0.6);
      th.pos.copy(A.pos);
    } else if (th.kind === 'fox') {
      const F = this.fox;
      if (th.mode === 'come') {
        const to = flockC.clone().sub(F.pos).setY(0), d = to.length();
        const sp = d > 18 ? 4.4 : 2.6;
        F.vel.lerp(to.normalize().multiplyScalar(sp), 1 - Math.exp(-3 * dt));
        if (Math.random() < dt * 1.2) audio.rustle(this.pan(F.pos).pan, clamp(1 - this.pan(F.pos).d / 50, 0.1, 0.6));
        if (d < 5) { th.mode = 'pounce'; th.pt = 0; F.vel.copy(to.normalize().multiplyScalar(8)); audio.dash(); }
      } else if (th.mode === 'pounce') {
        th.pt += dt;
        if (th.pt > 0.45) {
          th.mode = 'sniff'; th.pt = 0; F.vel.set(0, 0, 0);
          if (Vv.state === 'up') { ui.hud.alert('Snapping at air. The fox gives up', false, 1400); this.addScore(300, F.pos.clone().add(V(0, 1, 0)), 'all up'); }
          else { this.takeBird(F.pos); ui.hud.alert(th.called ? 'On the ground, the fox caught one' : 'Nobody called. The fox caught one', true, 1800); }
        }
      } else if (th.mode === 'sniff') {
        th.pt += dt;
        if (th.pt > 2) th.mode = 'leave';
      } else if (th.mode === 'leave') {
        F.vel.lerp(V(0, 0, th.dir * 5.5), 1 - Math.exp(-2 * dt));
        th.lt = (th.lt ?? 0) + dt;
        if (th.lt > 11) { th.done = true; F.obj.visible = false; }
      }
      F.pos.addScaledVector(F.vel, dt); F.pos.y = H(F.pos.x, F.pos.z);
      const hs = Math.hypot(F.vel.x, F.vel.z);
      if (hs > 0.2) F.yaw = angleDamp(F.yaw, Math.atan2(-F.vel.x, -F.vel.z), 6, dt);
      F.ph += hs * dt * 2.6;
      quadPose(F.bones, F.ph, Math.min(1, hs / 4), t, { crouch: th.mode === 'come' && hs < 3 ? 0.6 : 0.15 });
      F.obj.position.copy(F.pos); F.obj.rotation.y = F.yaw;
      th.pos.copy(F.pos);
    } else if (th.kind === 'parakeets') {
      const dur = th.from.distanceTo(th.to) / 11, k = th.t / dur;
      th.pos.copy(th.from).lerp(th.to, k);
      const dir = th.to.clone().sub(th.from).normalize(), yaw = Math.atan2(-dir.x, -dir.z);
      this.parakeets.forEach((q, i) => {
        q.pos.copy(th.pos).add(q.off).add(V(0, Math.sin(t * 3 + i) * 0.4, 0));
        q.flapPh += dt * 32; q.obj.position.copy(q.pos); q.obj.rotation.set(0, yaw, Math.sin(t * 2 + i) * 0.2, 'YXZ');
        wingPose(q.wings, q.holder.rotation.x, { open: 1, ph: q.flapPh, amp: 0.9 });
      });
      if (th.seen && Math.random() < dt * 1.3) { const p = this.pan(th.pos); audio.chatter(p.pan, clamp(1.1 - p.d / 70, 0.15, 0.8)); }
      if (k >= 1) { th.done = true; this.parakeets.forEach(q => q.obj.visible = false); }
    } else {
      const M = this.moco, k = clamp((th.t - 1) / 9, 0, 1);
      M.hop += dt * (k > 0 && k < 1 ? 3.2 : 0);
      th.pos.copy(th.from).lerp(th.to, ease.io(k)); th.pos.y = H(th.pos.x, th.pos.z);
      M.pos.copy(th.pos);
      M.obj.position.copy(M.pos).add(V(0, Math.abs(Math.sin(M.hop * Math.PI)) * 0.12, 0));
      M.yaw = Math.atan2(-(th.to.x - th.from.x), -(th.to.z - th.from.z)); M.obj.rotation.y = M.yaw;
      if (th.t > 13) { th.done = true; M.obj.visible = false; }
    }
    if (!th.seen && (th.kind === 'moco' ? th.t > 0.6 : th.pos.distanceTo(P.pos) < (th.kind === 'fox' ? 56 : 72))) this.notice(th);
    if (th.done && (th.kind === 'parakeets' || th.kind === 'moco') && !th.falsed) this.addScore(250, null, 'kept quiet');
  }

  takeBird(at) {
    const Vv = this.voice;
    const b = this.flock.filter(b => !b.gone).sort((a, c) => a.pos.distanceTo(at) - c.pos.distanceTo(at))[0];
    if (!b) return null;
    b.gone = true; b.mode = 'gone';
    this.feathers.emit(b.pos.clone().add(V(0, 0.3, 0)), 26, 2.2, 1.6, 0.12);
    audio.hurt(); this.shake(0.35); this.breakCombo();
    this.engine.grade.uniforms.uHurt.value = 0.6;
    Vv.lost++; this.updateHud();
    if (Vv.lost >= 3) this.later(1.6, () => { if (this.state === 'play') this.onFail?.('Three of the flock are gone. Watch every direction, and match the call to the danger: sky means hide, ground means fly.', 'The flock is smaller'); });
    else this.later(0.4, () => b.obj.visible = !!this.hawk.carry && this.hawk.carry === b);
    return b;
  }

  flockCentre() {
    const c = V(); let n = 0;
    for (const b of this.flock) if (!b.gone && b.obj.visible) { c.add(b.pos); n++; }
    return n ? c.divideScalar(n) : (this.chapter === 2 ? LICK.clone() : this.player.pos.clone());
  }

  simulate(dt, t) {
    const P = this.player;
    this.clock = (this.clock ?? 0) + dt;
    P.hurtT = Math.max(0, P.hurtT - dt);
    if (P.mode === 'fly') this.flyPlayer(dt, t);
    else if (P.mode === 'land') { if (this.stepLand(P, dt)) this.onLanded(P.land.pc); }
    else if (P.mode === 'perch') { P.yaw = angleDamp(P.yaw, this.camYaw + (this.chapter === 2 ? 0 : 0), this.chapter === 2 ? 5 : 3, dt); P.fly = damp(P.fly, 0, 8, dt); }
    this.poseMacaw(P, dt, t);
    if (this.chapter === 0) this.flockUpdate(dt, t);
    else if (this.chapter === 1) this.duetUpdate(dt, t);
    else this.watchUpdate(dt, t);

    if (this.state !== 'play') return;
    if (this.chapter < 2) ui.hud.vital(P.hp, 'Strength');
    if (P.hp <= 0) this.onFail?.('Too many knocks against the rock. Fly it again with a little more room to spare.', 'Grounded');
  }

  flyPlayer(dt, t) {
    const P = this.player;
    P.pitch = damp(P.pitch, P.pitchT, 3, dt);
    const vs = P.flare ? 4 : clamp(9 - P.pitch * 10, 5, 17);
    P.speed = damp(P.speed, vs, P.flare ? 2.2 : P.speed > vs ? 0.6 : 0.4, dt);
    P.lift = damp(P.lift, 0, 1.6, dt);
    const vy = P.speed * Math.sin(P.pitch) + P.lift - 0.75 - (P.flare ? 0.8 : 0);
    const h = P.speed * Math.cos(P.pitch);
    const yawRate = wrap(P.yaw - (P.prevYaw ?? P.yaw)) / Math.max(dt, 1e-4); P.prevYaw = P.yaw;
    P.roll = damp(P.roll, clamp(yawRate * 0.45, -1, 1), 5, dt);
    P.vel.set(-Math.sin(P.yaw) * h, vy, -Math.cos(P.yaw) * h);
    P.pos.addScaledVector(P.vel, dt);
    P.fly = damp(P.fly, 1, 6, dt);
    this.collideFly(P);
    // the canyon is the world: turn back before the plateau runs out
    const off = P.pos.x - cx(P.pos.z), lim = halfW(P.pos.z) + 55;
    if (Math.abs(off) > lim || P.pos.z > ZN - 10 || P.pos.z < ZS + 15) {
      const tz = clamp(P.pos.z, ZS + 40, ZN - 40), want = Math.atan2(-(cx(tz) - P.pos.x), -(tz - P.pos.z));
      P.yaw = angleDamp(P.yaw, want, 1.6, dt);
      if (!this._edgeT || this.clock > this._edgeT) { this._edgeT = this.clock + 6; ui.hud.toast('Back toward the canyon'); }
    }
    const g = H(P.pos.x, P.pos.z);
    if (P.pos.y > g + 46 || P.pos.y > 78) { P.pitchT = Math.min(P.pitchT, -0.15); P.lift = 0; }
  }

  collideFly(P) {
    const p = P.pos, g = H(p.x, p.z);
    if (p.y < g + 0.7) {
      if (P.hurtT <= 0 && (P.vel.y < -4 || P.speed > 11)) this.hurt(0.14);
      p.y = g + 0.7; P.pitchT = Math.max(P.pitchT, 0.35); P.pitch = Math.max(P.pitch, 0.15); P.lift = Math.max(P.lift, 2.4); P.speed = Math.max(4.5, P.speed * 0.8);
      if (Math.random() < 0.5) this.dust.emit(p.clone(), 8, 1.4, 0.8, 0.2);
    }
    const fwd = fwdOf(P.yaw);
    const push = (x, z, rr, hit) => {
      const dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz);
      if (d >= rr || d === 0) return;
      const n = V(dx / d, 0, dz / d);
      p.x = x + n.x * rr; p.z = z + n.z * rr;
      const into = -fwd.dot(n);
      if (into > 0.2) {
        P.yaw = Math.atan2(-(fwd.x + n.x * into * 1.2), -(fwd.z + n.z * into * 1.2));
        if (hit && P.hurtT <= 0 && P.speed > 7) this.hurt(0.08 + into * 0.06);
        P.speed = Math.max(4, P.speed * (1 - into * 0.25));
      }
    };
    for (const T of TOWERS) if (p.y < T.top + 0.6 && p.y > T.y0) push(T.x, T.z, T.r * (1.12 - 0.2 * (p.y - T.y0) / T.h) + 0.5, true);
    for (const pl of this.palms) if (p.y < pl.top - 0.4) push(pl.x, pl.z, 0.75, false);
  }

  hurt(k) {
    const P = this.player;
    P.hp = Math.max(0, P.hp - k); P.hurtT = 0.9; this.breakCombo();
    this.shake(0.45); this.hitstop(70);
    this.engine.grade.uniforms.uHurt.value = 0.6;
    audio.hurt();
    this.feathers.emit(P.pos.clone(), 12, 1.6, 1.6, 0.1);
  }

  onLanded(pc) {
    audio.grab();
    this.dust.emit(pc.p.clone(), 5, 0.8, 0.6, 0.12);
    this.camYaw = this.player.yaw;
    if (this.chapter === 0 && this.leader.landed && pc.kind === 'palm') this.chapterDone('With the flock at the palms', 1);
    else if (this.chapter === 1 && this.duet.done && pc.kind === 'nest') this.chapterDone('A nest for two', 2);
    else if (this.state === 'play' && !this.toldPerch) { this.toldPerch = true; this.prompt('<kbd>W</kbd> or <kbd>Space</kbd> to fly on', 2500); }
  }

  // ---------- chapter I: the flock ----------
  flockGo() {
    if (this.leader.go) return;
    this.leader.go = true;
    this.flock.forEach((b, i) => this.later(0.15 + i * 0.22, () => { b.mode = 'fly'; b.fly = 0.4; b.flapK = 1; b.vel.set(1.5, 2, -2); if (i % 3 === 0) this.squawk(b, 0.9); audio.flap(0.4); }));
  }

  flockUpdate(dt, t) {
    const P = this.player, L = this.leader;
    this.flockC = this.flockCentre();
    if (L.go && !L.done) {
      const d = P.pos.distanceTo(this.flockC);
      const lp = this.route.getPointAt(L.u), T = this.route.getTangentAt(L.u);
      const ahead = P.pos.clone().sub(lp).dot(T);
      let sp = 8.3;
      if (P.mode !== 'fly') sp = 6; else if (d > 15) sp = 6.2; else if (ahead > 3) sp = 10.8;
      if (L.slowT > 0) { L.slowT -= dt; sp = Math.min(sp, 5.8); }
      L.speed = damp(L.speed, sp, 2, dt);
      L.u = Math.min(1, L.u + L.speed * dt / this.routeLen);
      if (L.u > 0.43 && !this.hawkDone) this.hawkAttack();
      if (L.u >= 1) this.flockLand();
    }
    this.tight = damp(this.tight, this.hawk.mode === 'stoop' || this.hawk.mode === 'warn' ? 0.4 : 1, 2, dt);
    const lp = this.route.getPointAt(Math.min(1, L.u)), T = this.route.getTangentAt(Math.min(1, L.u)), Rt = V(-T.z, 0, T.x).normalize();
    for (const b of this.flock) {
      if (b.mode === 'fly') {
        const o = b.off, k = this.tight;
        const wob = V(nz.n2(t * 0.25, b.idx * 7) * 1.4, nz.n2(t * 0.3, b.idx * 7 + 3) * 0.8, nz.n2(t * 0.2 + 9, b.idx * 5) * 1.2);
        const target = lp.clone().addScaledVector(Rt, (o.x + wob.x) * k).add(V(0, (o.y + wob.y) * k, 0)).addScaledVector(T, -(o.z + wob.z) * k);
        const want = T.clone().multiplyScalar(L.speed).add(target.sub(b.pos).multiplyScalar(1.4).clampLength(0, 5));
        this.flyBird(b, want, dt, t);
      } else if (b.mode === 'land') this.stepLand(b, dt);
      else if (b.mode === 'perch') { b.look = Math.sin(t * 0.7 + b.seed) * 0.15; b.turn = Math.sin(t * 0.4 + b.seed * 2) * 0.4; }
      this.poseMacaw(b, dt, t);
    }
    if (L.go && !L.done && Math.random() < dt * 0.9) { const b = this.flock[(Math.random() * 8) | 0]; if (b.mode === 'fly') this.squawk(b, 0.55); }
    // the hawk dives at whoever is out on their own
    this.hawkUpdate(dt, t);

    if (this.state !== 'play') return;
    if (L.go && !L.done) {
      const d = P.pos.distanceTo(this.flockC);
      if (d > 20) { this.lost = Math.min(1, this.lost + dt / 7); if (!this._warned) { this._warned = true; ui.hud.alert('You are falling behind', true, 1400); } }
      else { this.lost = Math.max(0, this.lost - dt / 2.5); if (this.lost <= 0) this._warned = false; }
      if (d < 9 && P.mode === 'fly') { this.inFlockT += dt; if (this.inFlockT > 2.5) { this.inFlockT = 0; this.addScore(80, null, 'in the flock'); } }
      ui.hud.meter2(this.lost > 0.02 ? 1 - this.lost : null, 'The flock');
      this.spark.goTo(this.flockC.clone().add(V(0, 2.5, 0)));
      if (this.lost >= 1) this.onFail?.('You lost the flock. A macaw alone is the easiest meal in the canyon: keep them close, and call if you fall behind.', 'Alone');
    } else if (L.landed) {
      const pc = this.perches.filter(p => p.kind === 'palm' && !this.flock.some(b => b.perch === p)).sort((a, b) => a.p.distanceTo(P.pos) - b.p.distanceTo(P.pos))[0];
      if (pc) this.spark.goTo(pc.p.clone().add(V(0, 1.2, 0)));
      ui.hud.meter2(null);
    } else this.spark.goTo(this.flockC.clone().add(V(0, 2, 0)));
  }

  flyBird(b, want, dt, t) {
    b.vel.lerp(want, 1 - Math.exp(-2.6 * dt));
    b.pos.addScaledVector(b.vel, dt);
    const g = H(b.pos.x, b.pos.z); if (b.pos.y < g + 2) { b.pos.y = damp(b.pos.y, g + 2, 6, dt); b.vel.y = Math.max(b.vel.y, 0); }
    const hs = Math.hypot(b.vel.x, b.vel.z);
    const yaw = hs > 0.3 ? Math.atan2(-b.vel.x, -b.vel.z) : b.yaw;
    const yr = wrap(yaw - b.yaw) / Math.max(dt, 1e-4);
    b.yaw = angleDamp(b.yaw, yaw, 5, dt);
    b.roll = damp(b.roll, clamp(yr * 0.3, -0.9, 0.9), 4, dt);
    b.pitch = damp(b.pitch, clamp(Math.atan2(b.vel.y, hs) * 0.8, -0.6, 0.5), 4, dt);
    b.fly = damp(b.fly, 1, 4, dt);
    // macaws flap almost all the time, in shallow quick beats, with short glides
    b.t += dt;
    if (b.vel.y > 0.6 || hs < 7 || ((b.t + b.seed) % 2.4) < 1.6) b.flapK = 1;
  }

  hawkAttack() {
    this.hawkDone = true;
    const P = this.player, A = this.hawk;
    const s = this.flock[2];
    this.squawk(s, 1); audio.alarmSky(this.pan(s.pos).pan, 0.8);
    ui.hud.alert('Hawk!', true, 1600);
    this.prompt('A hawk is diving. Get into the middle of the flock!', 4000);
    A.mode = 'warn'; A.t = 0; A.obj.visible = true;
    A.pos.copy(P.pos).addScaledVector(fwdOf(P.yaw), -26).addScaledVector(rightOf(P.yaw), 10).add(V(0, 20, 0));
    A.vel.copy(fwdOf(P.yaw)).multiplyScalar(9);
    audio.screech(0.4, 0.8);
  }

  hawkUpdate(dt, t) {
    const A = this.hawk;
    if (A.mode === 'off' || !A.obj.visible) return;
    if (this.chapter === 0) {
      const P = this.player;
      A.t += dt;
      if (A.mode === 'warn') {
        A.vel.lerp(P.vel.clone().add(V(0, -1, 0)), 1 - Math.exp(-2 * dt));
        if (A.t > 2.4) { A.mode = 'stoop'; A.t = 0; audio.screech(this.pan(A.pos).pan, 1); }
      } else if (A.mode === 'stoop') {
        const to = P.pos.clone().addScaledVector(P.vel, 0.25).sub(A.pos), d = to.length();
        A.vel.lerp(to.normalize().multiplyScalar(14 + A.t * 10), 1 - Math.exp(-5 * dt));
        if (d < 1.6 || A.t > 2.2) {
          A.mode = 'leave'; A.t = 0;
          if (P.pos.distanceTo(this.flockC) < 7.5) { ui.hud.alert('It missed. Safety in numbers', false, 1600); this.addScore(900, P.pos.clone().add(V(0, 1, 0)), 'safe in the flock'); audio.whoosh(); }
          else { this.hurt(0.35); ui.hud.alert('Caught out on your own', true, 1600); }
        }
      } else if (A.mode === 'leave') {
        A.vel.lerp(V(A.vel.x, 6, A.vel.z).setLength(13), 1 - Math.exp(-1.5 * dt));
        if (A.t > 6) { A.obj.visible = false; A.mode = 'off'; }
      }
      A.pos.addScaledVector(A.vel, dt);
    }
    const hs = Math.hypot(A.vel.x, A.vel.z);
    if (hs > 0.3) A.yaw = angleDamp(A.yaw, Math.atan2(-A.vel.x, -A.vel.z), 4, dt);
    A.pitch = damp(A.pitch, clamp(Math.atan2(A.vel.y, hs), -1.2, 0.6), 4, dt);
    const stoop = A.mode === 'stoop' ? 1 : 0;
    A.flapPh += dt * (A.mode === 'leave' ? 9 : 3);
    A.obj.position.copy(A.pos); A.obj.rotation.set(A.pitch, A.yaw, Math.sin(t * 0.7) * 0.15 * (1 - stoop), 'YXZ');
    wingPose(A.wings, A.holder.rotation.x, { open: 1 - stoop * 0.45, ph: A.flapPh, amp: A.mode === 'leave' ? 0.6 : 0.15, strike: stoop });
    if (A.carry) { A.carry.obj.visible = true; A.carry.pos.copy(A.pos).add(V(0, -0.5, 0)); A.carry.fly = 0.5; A.carry.obj.position.copy(A.carry.pos); }
  }

  flockLand() {
    const L = this.leader;
    L.done = true;
    const palms = this.perches.filter(p => p.kind === 'palm').sort((a, b) => a.p.distanceTo(this.flockC) - b.p.distanceTo(this.flockC));
    this.flock.forEach((b, i) => this.later(i * 0.3, () => { this.landBird(b, palms[i + 1]); if (i % 2) this.squawk(b, 0.7); }));
    this.later(2.8, () => {
      L.landed = true;
      ui.hud.obj('Land on a palm with the flock');
      this.prompt('Fly close to a palm and press <kbd>Space</kbd> to land with them', 5000);
    });
  }

  // ---------- chapter II: the pair ----------
  loopU(p) {
    let best = 0, bd = 1e9;
    for (let i = 0; i < 200; i++) { const d = this.loop.getPointAt(i / 200).distanceTo(p); if (d < bd) { bd = d; best = i / 200; } }
    return best;
  }
  duetGo() {
    const D = this.duet;
    if (D.go) return;
    D.go = true;
    this.mate.mode = 'fly'; this.mate.fly = 0.4; this.mate.flapK = 1; this.mate.vel.set(0, 2, -3);
    this.squawk(this.mate, 1); audio.flap(0.6);
  }

  duetUpdate(dt, t) {
    const P = this.player, M = this.mate, D = this.duet;
    const right = rightOf(M.yaw), fwd = fwdOf(M.yaw);
    const rel = P.pos.clone().sub(M.pos);
    const side = rel.dot(right);
    if (Math.abs(side) > 1) D.side = Math.sign(side);
    const slot = M.pos.clone().addScaledVector(right, D.side * 2.3).addScaledVector(fwd, -0.5);
    const slotD = P.pos.distanceTo(slot), dist = rel.length();
    D.slotD = slotD;
    if (M.mode === 'fly' && !D.done) {
      const ahead = rel.dot(fwd);
      let sp = 8.6;
      if (D.ev && D.ev.kind !== 'flap') sp = 8.6;
      else if (P.mode !== 'fly') sp = 6;
      else if (slotD > 7 && ahead < -3) sp = 6.6;
      else if (ahead > 3.5) sp = 10.8;
      D.speed = damp(D.speed, sp, 2, dt);
      D.u = (D.u + D.speed * dt / this.loopLen) % 1;
      D.alt = damp(D.alt, D.altT, D.ev ? 1.1 : 0.35, dt);
      const target = this.loop.getPointAt(D.u).add(V(0, D.alt, 0)), T = this.loop.getTangentAt(D.u);
      this.flyBird(M, T.multiplyScalar(D.speed).add(target.sub(M.pos).multiplyScalar(1.8).clampLength(0, 5)), dt, t);
      this.duetMoves(dt, t, slotD, dist);
    } else if (M.mode === 'nest') {
      const N = M.nestPath; N.t += dt / N.dur;
      const k = Math.min(1, N.t), e = ease.io(k);
      const a = N.from.clone().lerp(N.mid, e), b = N.mid.clone().lerp(N.to, e), p = a.lerp(b, e);
      this.flyBird(M, p.sub(M.pos).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 14), dt, t);
      if (N.t >= 1) { this.landBird(M, N.pc); }
    } else if (M.mode === 'land') { if (this.stepLand(M, dt)) { D.landed = true; this.squawk(M, 1); } }
    else if (M.mode === 'perch') { M.turn = D.landed ? clamp(wrap(Math.atan2(-(P.pos.x - M.pos.x), -(P.pos.z - M.pos.z)) - M.yaw), -1.2, 1.2) : Math.sin(t * 0.5) * 0.4; }
    this.poseMacaw(M, dt, t);

    if (this.state !== 'play') return;
    if (D.done) { this.spark.goTo(NEST.clone().add(V(-1, 1.5, 0.5))); ui.hud.meter2(null); return; }
    this.spark.goTo(M.pos.clone().add(V(0, 1.6, 0)));
    ui.hud.meter2(D.go ? clamp(1 - (slotD - 2) / 10, 0, 1) : null, 'At its wingtip');
    if (D.go && P.mode === 'fly' && slotD < 3.4) { D.close = (D.close ?? 0) + dt; if (D.close > 3) { D.close = 0; this.addScore(60, null, 'wing to wing'); } }
    if (D.go && dist > 30) {
      D.drift += dt;
      if (D.drift > 1 && !D.warned) { D.warned = true; ui.hud.alert('Your mate is pulling away', true, 1400); }
      if (D.drift > 7) this.onFail?.('Your mate flew on without you. A pair stays wing to wing: keep it right beside you.', 'Flown apart');
    } else { D.drift = Math.max(0, D.drift - dt * 2); if (D.drift <= 0) D.warned = false; }
  }

  duetMoves(dt, t, slotD, dist) {
    const D = this.duet, M = this.mate, P = this.player;
    const du = m => { let d = m.u - D.u; if (d < -0.5) d += 1; if (d > 0.5) d -= 1; return d * this.loopLen; };
    if (!D.ev) {
      D.gap -= dt;
      if (D.gap < -1.5) D.altT = 0;
      let m = this.moves[D.next], ahead = du(m);
      // a rest between moves; anything that comes up during it is let go
      if (D.gap > 0 && ahead < 17) { D.next = (D.next + 1) % this.moves.length; m = null; }
      // nothing coming up on the route: it makes a move of its own, up or down
      else if (D.gap <= 0 && (ahead > 45 || ahead <= 0)) {
        const kinds = ['climb', 'dive', 'flap', D.alt > 1 ? 'dive' : 'climb'];
        const kind = kinds[D.spont++ % kinds.length];
        m = { u: (D.u + 16 / this.loopLen) % 1, kind, own: true };
        ahead = 16;
      }
      if (m && ahead < 17 && ahead > 0) {
        if (m.own && m.kind === 'climb') D.altT = 7; else if (m.own && m.kind === 'dive') D.altT = -6;
        D.ev = { m, kind: m.kind, inT: 0, totT: 0, beats: [], hits: 0, t: 0 };
        this.squawk(M, 1.1); M.flapK = 1;
        if (!D.firsts[m.kind]) {
          D.firsts[m.kind] = true;
          const say = { left: 'It called and looked left. Turn left with it', right: 'It called and looked right. Turn right with it', climb: 'Head up: it is about to climb. Climb with it', dive: 'Head down: it is about to dive. Go down with it', flap: 'It wants to flap together. Press <kbd>W</kbd> on each of its wingbeats' }[m.kind];
          this.prompt(say, 4200);
        }
        if (m.kind === 'flap') D.ev.beats = [1.0, 1.75, 2.5].map(x => ({ at: x, hit: false, done: false }));
      } else if (m && (ahead <= 0 || ahead > this.loopLen * 0.6)) D.next = (D.next + 1) % this.moves.length;
      M.turn = damp(M.turn, 0, 3, dt); M.look = damp(M.look, 0, 3, dt);
      return;
    }
    const E = D.ev;
    E.t += dt;
    const ahead = du(E.m);
    // the tell: the head goes the way the body is about to
    const tell = { left: [0, 0.9], right: [0, -0.9], climb: [-0.5, 0], dive: [0.45, 0], flap: [0, 0] }[E.kind];
    M.look = damp(M.look, tell[0], 5, dt); M.turn = damp(M.turn, tell[1], 5, dt);
    if (E.kind === 'flap') {
      for (const b of E.beats) {
        if (!b.done && E.t >= b.at) { b.done = true; M.flapK = 1.4; M.wingBeat = 0.3; audio.flap(1.0); }
        if (!b.hit && this.wPress !== undefined && Math.abs(this.wPress - (this.clock - E.t + b.at)) < 0.22 && E.t > b.at - 0.25) { b.hit = true; E.hits++; this.addScore(80, M.pos.clone().add(V(0, 0.8, 0)), 'beat'); audio.chime(700 + E.hits * 120); }
      }
      if (E.t > 3.1) this.endMove(E.hits >= 2 && dist < 9, E.hits / 3);
      return;
    }
    if (ahead < 10) { E.totT += dt; if (slotD < 3.4 && P.mode === 'fly') E.inT += dt; }
    if (ahead < -12) this.endMove(E.totT > 0 && E.inT / E.totT >= 0.6, E.inT / Math.max(E.totT, 1e-3));
  }

  endMove(ok, frac) {
    const D = this.duet, M = this.mate;
    if (!D.ev.m.own) D.next = (D.next + 1) % this.moves.length;
    D.ev = null; D.gap = 5 + Math.random() * 2.5;
    if (ok) {
      D.matched++;
      this.addScore(400 + Math.round(300 * clamp(frac, 0, 1)), M.pos.clone().add(V(0, 1, 0)), 'in step');
      ui.hud.alert(D.matched >= 8 ? 'Perfectly matched' : 'In step', false, 1100);
      audio.chime(587 + D.matched * 60); this.later(0.25, () => this.squawk(M, 0.8));
      this.feathers.emit(M.pos.clone().add(V(0, 0.4, 0)), 6, 1, 1.2, 0.06, '#ffd860');
    } else { ui.hud.alert('Out of step', true, 900); this.breakCombo(); }
    this.updateHud();
    if (D.matched >= 8 && !D.done) this.later(1.2, () => this.toNest());
  }

  toNest() {
    const D = this.duet, M = this.mate;
    D.done = true; this.updateHud();
    const pc = this.perches.filter(p => p.kind === 'nest')[1];
    M.mode = 'nest';
    M.nestPath = { from: M.pos.clone(), mid: M.pos.clone().lerp(pc.p, 0.5).add(V(-8, 6, 0)), to: pc.p.clone().add(V(-1.6, 0.6, 0)), t: 0, dur: clamp(M.pos.distanceTo(pc.p) / 10, 2.5, 7), pc };
    this.squawk(M, 1);
    this.prompt('It has found a hole in the cliff. Land beside it with <kbd>Space</kbd>', 6000);
  }

  // ---------- chapter III: the watch ----------
  watchUpdate(dt, t) {
    const P = this.player, Vv = this.voice;
    const danger = Vv.threats.filter(th => !th.done && (th.kind === 'hawk' || th.kind === 'fox'));
    Vv.stateT += dt;
    if ((Vv.state === 'hide' || Vv.state === 'up') && !danger.some(th => th.mode !== 'leave') && Vv.stateT > 1.5) this.backToEating();
    if (Vv.state === 'pause' && Vv.stateT > 3.5) Vv.state = 'eat';
    if (Vv.state === 'eat' && this.state === 'play') Vv.clay = Math.min(1, Vv.clay + dt / 105);
    for (const th of Vv.threats) if (!th.done) this.threatUpdate(th, dt, t);
    const was = Vv.threats.length;
    Vv.threats = Vv.threats.filter(th => !th.done);
    if (was && !Vv.threats.length && this.state === 'play') this.later(2.2 + Math.random() * 2.5, () => { if (!this.voice.threats.length) this.nextThreat(); });
    if (!Vv.threats.some(th => th.kind === 'hawk')) this.hawkUpdate(dt, t);
    else this.hawkUpdate(dt, t);
    // the nearest moving thing draws every head in the flock
    const seen = Vv.threats.filter(th => th.seen).sort((a, b) => a.pos.distanceTo(LICK) - b.pos.distanceTo(LICK))[0];
    this.flock.forEach((b, i) => {
      if (b.gone && !(this.hawk.carry === b)) { b.obj.visible = false; return; }
      if (b.gone) return;
      if (b.mode === 'circle') {
        b.ang += dt * 0.9;
        const want = LICK.clone().add(V(-6 + Math.cos(b.ang) * 7, 11 + Math.sin(t + i) * 1.5, Math.sin(b.ang) * 9));
        this.flyBird(b, want.sub(b.pos).multiplyScalar(1.6).clampLength(0, 9), dt, t);
      } else if (b.mode === 'land') { if (this.stepLand(b, dt)) this.stand(b, b.home); }
      else if (b.mode === 'perch') this.stand(b, b.home);
      else {
        const home = b.mode === 'hide' ? this.hideSpots[i] : b.home;
        const to = home.clone().sub(b.pos); to.y = 0;
        if (to.length() > 0.05) { b.pos.addScaledVector(to, 1 - Math.exp(-(b.mode === 'hide' ? 5 : 2) * dt)); b.pos.y = H(b.pos.x, b.pos.z) + 0.02; }
        b.fly = damp(b.fly, 0, 6, dt); b.ground = 1;
        const eating = Vv.state === 'eat' && b.mode === 'ground';
        b.eatT -= dt;
        if (eating && b.eatT < 0) b.eatT = 0.8 + Math.random() * 2.4;
        b.peck = damp(b.peck, b.mode === 'hide' ? 0.6 : eating ? (b.eatT < 0.6 ? 0.4 + Math.abs(Math.sin(t * 9 + i)) * 0.6 : 0.2) : 0, 8, dt);
        let turn = 0, look = 0;
        if (seen && !eating) { const d = seen.pos.clone().sub(b.pos); turn = clamp(wrap(Math.atan2(-d.x, -d.z) - b.yaw), -1.3, 1.3); look = clamp(-Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.8, 0.5); }
        else if (seen && seen.pos.distanceTo(LICK) < 45 && i % 3 === 0) { const d = seen.pos.clone().sub(b.pos); turn = clamp(wrap(Math.atan2(-d.x, -d.z) - b.yaw), -1.3, 1.3); }
        b.turn = damp(b.turn, turn, 6, dt); b.look = damp(b.look, look, 6, dt);
      }
      this.poseMacaw(b, dt, t);
    });
    this.spark.goTo(P.pos.clone().add(V(-0.8, 1.4, 0.6)));
    if (this.state !== 'play') return;
    ui.hud.vital(Vv.trust, 'Trust');
    ui.hud.meter2(Vv.clay, 'Clay');
    if (Vv.clay >= 1 && !danger.length) this.finale();
  }

  backToEating() {
    const Vv = this.voice;
    Vv.state = 'eat'; Vv.stateT = 0;
    this.flock.forEach(b => {
      if (b.gone) return;
      if (b.mode === 'circle') this.landBird(b, { p: b.home.clone().add(V(0, 0.1 * b.len - 0.02, 0)), yaw: b.yaw, kind: 'ground' });
      else b.mode = 'ground';
    });
  }

  chapterDone(text, next) {
    this.state = 'cine';
    ui.hud.alert(text, false, 1800); audio.chime(587);
    this.later(1.8, async () => { await ui.fade(true); await this.start(next); ui.fade(false); });
  }

  async finale() {
    if (this.state !== 'play') return;
    this.state = 'final';
    ui.cine(true); ui.hud.prompt(null); ui.hud.meter2(null);
    const Vv = this.voice;
    this.addScore(Math.max(0, Math.round((340 - this.elapsed) * 8)) + Math.round(Vv.trust * 1500) + (8 - Vv.lost) * 300, this.player.pos.clone().add(V(0, 1, 0)), 'the whole flock');
    audio.swell();
    this.finaleT = 0;
    // everyone goes up together, calling
    this.setFlock('up');
    this.flock.forEach((b, i) => this.later(0.3 + i * 0.25, () => !b.gone && this.squawk(b, 0.8)));
    this.later(2.4, async () => {
      await ui.card('', 'Voice', 'Sky, ground, here, safe. Four sounds, and the flock can talk about the world. Your body did not change today. What you can say did.');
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
    let want, look, fov = 60;
    if (this.state === 'final' && this.chapter === 2) {
      this.finaleT += dt;
      const a = this.camYaw + this.finaleT * 0.12;
      want = LICK.clone().add(V(-14 * Math.cos(a) - 6, 6 + this.finaleT * 0.5, 14 * Math.sin(a)));
      look = LICK.clone().add(V(-5, 7, 0));
    } else if (this.chapter === 2) {
      const pivot = P.pos.clone().add(V(0, 0.45, 0));
      const dir = V(-Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), -Math.cos(this.camYaw) * Math.cos(this.camPitch));
      const z = this.zoom;
      want = pivot.clone().addScaledVector(dir, -lerp(2.1, 0.9, z)).addScaledVector(rightOf(this.camYaw), lerp(0.7, 0.25, z)).add(V(0, lerp(0.7, 0.3, z), 0));
      look = pivot.clone().addScaledVector(dir, 30);
      fov = lerp(46, 20, z);
      this.camera.position.lerp(want, 1 - Math.exp(-12 * dt));
      this.camLook.lerp(look, 1 - Math.exp(-16 * dt));
      this.camera.lookAt(this.camLook);
      if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
      return;
    } else if (P.mode === 'fly' || P.mode === 'land') {
      this.camYawF = angleDamp(this.camYawF ?? P.yaw, P.yaw, 3.5, dt);
      const dist = 4.2 + clamp(P.speed - 8, 0, 8) * 0.14;
      const back = V(Math.sin(this.camYawF), 0, Math.cos(this.camYawF));
      want = P.pos.clone().addScaledVector(back, dist).add(V(0, 1.25 - P.pitch * 1.6, 0));
      look = P.pos.clone().addScaledVector(back, -5).add(V(0, P.pitch * 3, 0));
      this.camYaw = this.camYawF;
      fov = 60 + clamp(P.speed - 7, 0, 9) * 1.1;
    } else {
      this.camYawF = this.camYaw;
      const pitch = 0.22 + this.camPitch, dist = 2.8;
      want = P.pos.clone().add(V(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch) + 0.15, Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(dist));
      look = P.pos.clone().add(V(-Math.sin(this.camYaw) * 2.5, 0.3, -Math.cos(this.camYaw) * 2.5));
    }
    want.y = Math.max(want.y, H(want.x, want.z) + 0.6);
    for (const T of TOWERS) { const dx = want.x - T.x, dz = want.z - T.z, d = Math.hypot(dx, dz), rr = T.r * 1.15 + 0.6; if (d < rr && want.y < T.top + 0.5) { want.x = T.x + dx / d * rr; want.z = T.z + dz / d * rr; } }
    this.camera.position.lerp(want, 1 - Math.exp(-(P.mode === 'fly' ? 5 : 7) * dt));
    this.camLook.lerp(look, 1 - Math.exp(-8 * dt));
    this.camera.lookAt(this.camLook);
    this.nearU.value = clamp(this.camera.position.distanceTo(P.pos) - 0.6, 0.8, 3.2);
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }
  attract(dt, t) {
    const u = (t * 0.008) % 1, p = this.route.getPointAt(u), T = this.route.getTangentAt(u);
    this.camera.position.copy(p).add(V(0, 4, 0)).addScaledVector(T, -8);
    this.camera.lookAt(p.clone().addScaledVector(T, 20));
  }
}

// ---------- code-made wings ----------
// Each wing is an arm and a hand, drawn flat (x out from the body, y forward)
// and laid on the ground plane. A painted feather texture runs shoulder to tip.
const WINGS = {
  macaw: { arm: 0.26, hand: 0.4, chord: 0.27, fingers: 0, top: ['#2f62c4', '#4a86dc', '#18307c', '#0d1a44'], under: ['#3a3c40', '#5e5a34', '#1c1d22'] },
  hawk: { arm: 0.34, hand: 0.42, chord: 0.36, fingers: 5, top: ['#8e959b', '#a8aeb2', '#3a3d41', '#25272a'], under: ['#e6e3dc', '#bfbab0', '#4a4c50'], bars: true },
  parakeet: { arm: 0.26, hand: 0.36, chord: 0.24, fingers: 0, top: ['#f2c63a', '#ffd95a', '#3c8a3a', '#2a6a2c'], under: ['#e8c040', '#d8b030', '#5a7a30'] },
};
const wingCache = {};
function wingParts(kind) {
  if (wingCache[kind]) return wingCache[kind];
  const W = WINGS[kind], c = W.chord;
  const arm = new THREE.Shape();
  arm.moveTo(0, c * 0.3); arm.bezierCurveTo(W.arm * 0.4, c * 0.42, W.arm * 0.8, c * 0.4, W.arm, c * 0.36);
  arm.lineTo(W.arm, -c * 0.62); arm.bezierCurveTo(W.arm * 0.6, -c * 0.7, W.arm * 0.3, -c * 0.7, 0, -c * 0.6); arm.closePath();
  const hand = new THREE.Shape();
  hand.moveTo(0, c * 0.36);
  if (!W.fingers) {
    // long and pointed, the leading edge swept back to the tip
    hand.bezierCurveTo(W.hand * 0.35, c * 0.36, W.hand * 0.75, c * 0.15, W.hand, -c * 0.3);
    hand.quadraticCurveTo(W.hand * 0.82, -c * 0.42, W.hand * 0.66, -c * 0.5);
    for (let i = 0; i < 5; i++) { const x = W.hand * (0.6 - i * 0.12); hand.lineTo(x + 0.02, -c * 0.64); hand.lineTo(x - 0.01, -c * 0.56); }
    hand.lineTo(0, -c * 0.62);
  } else {
    // broad and fingered, a soaring wing
    hand.bezierCurveTo(W.hand * 0.4, c * 0.38, W.hand * 0.75, c * 0.28, W.hand * 0.96, c * 0.1);
    const tips = [[1, -0.05], [0.98, -0.28], [0.9, -0.48], [0.78, -0.62], [0.62, -0.7]];
    tips.forEach(([x, y]) => { hand.quadraticCurveTo(W.hand * (x + 0.04), c * (y + 0.1), W.hand * x, c * y); hand.lineTo(W.hand * (x - 0.08), c * (y + 0.12)); });
    hand.lineTo(0, -c * 0.66);
  }
  hand.closePath();
  const mk = (s, u0, u1, width) => {
    const g = new THREE.ShapeGeometry(s, 10);
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, u0 + (u1 - u0) * clamp(p.getX(i) / width, 0, 1), clamp((p.getY(i) + c * 0.72) / (c * 1.16), 0, 1));
    g.rotateX(-Math.PI / 2);
    return g;
  };
  const split = W.arm / (W.arm + W.hand);
  wingCache[kind] = { arm: mk(arm, 0, split, W.arm), hand: mk(hand, split, 1, W.hand), top: featherTexture(W, false, split), under: featherTexture(W, true, split) };
  return wingCache[kind];
}
function featherTexture(W, under, split) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  const g = cv.getContext('2d');
  const pal = under ? W.under : W.top;
  const base = g.createLinearGradient(0, 0, 256, 0);
  base.addColorStop(0, pal[0]); base.addColorStop(split, pal[1] ?? pal[0]); base.addColorStop(1, pal[2]);
  g.fillStyle = base; g.fillRect(0, 0, 256, 128);
  // flight feathers along the trailing edge, darker toward the tip
  for (let i = 0; i < 26; i++) {
    const x = i / 25 * 256, tip = i / 25;
    g.fillStyle = under ? `rgba(0,0,0,${0.08 + tip * 0.2})` : (pal[3] ? pal[3] : '#000');
    g.globalAlpha = under ? 1 : 0.18 + tip * 0.55;
    g.beginPath(); g.moveTo(x - 4, 0); g.lineTo(x + 6, 0); g.lineTo(x + 3, 70); g.lineTo(x - 3, 70); g.closePath(); g.fill();
  }
  g.globalAlpha = 1;
  // coverts: rows of short rounded feathers along the leading edge
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 22; i++) {
      const x = i * 12 + (row % 2) * 6, y = 74 + row * 16;
      if (x / 256 > split + 0.12 - row * 0.05) continue;
      g.fillStyle = row === 2 ? (pal[1] ?? pal[0]) : pal[0];
      g.globalAlpha = 0.55;
      g.beginPath(); g.ellipse(x, y, 7, 10, 0, 0, Math.PI * 2); g.fill();
    }
  }
  g.globalAlpha = 1;
  if (W.bars) { g.fillStyle = 'rgba(40,42,46,0.35)'; for (let x = 8; x < 256; x += 18) g.fillRect(x, 0, 5, 70); }
  g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1;
  for (let i = 0; i < 40; i++) { const x = i / 39 * 256; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 2, 68); g.stroke(); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function makeWings(kind, len, tint) {
  const parts = wingParts(kind), W = WINGS[kind];
  const topMat = new THREE.MeshStandardMaterial({ map: parts.top, roughness: 0.62, side: THREE.FrontSide });
  const botMat = new THREE.MeshStandardMaterial({ map: parts.under, roughness: 0.8, side: THREE.BackSide });
  if (tint) topMat.color.set('#ffffff').lerp(new THREE.Color(tint).offsetHSL(0, 0, 0.35), 0.2);
  addRim(topMat, '#ffe8c8', 0.1); addRim(botMat, '#ffe8c8', 0.08);
  const group = new THREE.Group();
  const side = s => {
    const arm = new THREE.Group(), hand = new THREE.Group();
    arm.add(new THREE.Mesh(parts.arm, topMat), new THREE.Mesh(parts.arm, botMat));
    hand.add(new THREE.Mesh(parts.hand, topMat), new THREE.Mesh(parts.hand, botMat));
    hand.position.x = W.arm; arm.add(hand);
    arm.position.x = s * 0.06; arm.scale.set(s, 1, 1);
    arm.traverse(m => { if (m.isMesh) m.castShadow = true; });
    group.add(arm);
    return { arm, hand, s };
  };
  const L = side(-1), R = side(1);
  group.scale.setScalar(len);
  group.visible = false;
  return { group, L, R, len, shoulder: V(0, 0.28, -0.05) };
}
// open 0..1 folded to spread, ph flap phase, amp flap size, flare braking, strike swept back
function wingPose(w, hx, o) {
  const open = o.open ?? 0;
  w.group.visible = open > 0.04;
  if (!w.group.visible) return;
  w.group.position.copy(w.shoulder).multiplyScalar(w.len).applyAxisAngle(V(1, 0, 0), hx);
  const ph = o.ph ?? 0, amp = o.amp ?? 0, flare = o.flare ?? 0, strike = o.strike ?? 0;
  for (const S of [w.L, w.R]) {
    const up = Math.sin(ph) * amp * 0.8 + 0.1 + strike * 0.35;
    S.arm.rotation.set(-flare * 0.4, S.s * (strike * 0.7 - flare * 0.12), S.s * up, 'XYZ');
    S.hand.rotation.set(0, S.s * (-0.3 * (1 - open) + strike * 0.6 + Math.cos(ph) * amp * 0.2), S.s * (Math.sin(ph - 0.7) * amp * 0.5), 'XYZ');
    S.arm.scale.x = S.s * (0.25 + 0.75 * open);
  }
}

// mandacaru: a ribbed green column with arms that bend up like candelabra
function cactusGeometry(R, arms) {
  const parts = [];
  const col = (r, h) => {
    const g = new THREE.CylinderGeometry(r * 0.85, r, h, 12, 6);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)), k = 1 + Math.cos(a * 6) * 0.1; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
    return g;
  };
  const h = 3 + R() * 1.6;
  const main = col(0.26, h); main.translate(0, h / 2, 0); parts.push(main);
  const top = new THREE.SphereGeometry(0.22, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2); top.translate(0, h, 0); parts.push(top);
  for (let i = 0; i < arms; i++) {
    const a = i / arms * Math.PI * 2 + R(), y = h * (0.35 + R() * 0.3), out = 0.5 + R() * 0.3, up = 0.9 + R() * 1.1;
    const elbow = col(0.17, out); elbow.rotateZ(Math.PI / 2); elbow.translate(out / 2, 0, 0); elbow.rotateY(a); elbow.translate(0, y, 0); parts.push(elbow);
    const arm = col(0.17, up); arm.translate(out, y + up / 2, 0); arm.rotateY(a); parts.push(arm);
    const cap = new THREE.SphereGeometry(0.15, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2); cap.translate(out, y + up, 0); cap.rotateY(a); parts.push(cap);
  }
  const g = mergeGeometries(parts.map(p => p.toNonIndexed()));
  const p = g.attributes.position, c = new Float32Array(p.count * 3), cc = new THREE.Color();
  for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)); cc.set('#4f7046').lerp(new THREE.Color('#8aa070'), Math.max(0, Math.cos(a * 6)) * 0.35 + p.getY(i) * 0.03); c.set([cc.r, cc.g, cc.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}
function ringTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  g.strokeStyle = '#fff'; g.lineWidth = 6; g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 2; g.globalAlpha = 0.5; g.beginPath(); g.arc(64, 64, 40, 0, Math.PI * 2); g.stroke();
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
