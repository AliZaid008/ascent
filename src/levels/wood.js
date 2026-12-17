import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, owlRig, owlPose, quadRig, quadPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addNearFade, shared, glowTexture, ease } from '../core/util.js';
import { Bursts } from '../world/underwater.js';
import { rockGeometry } from '../world/coral.js';
import { Spark } from '../world/spark.js';

export const meta = {
  id: 'owl', num: 7, name: 'Owl', place: 'The Night Wood', move: 'Silent flight', gift: 'Hearing',
  text: 'Fly without a sound. Hunt by ear alone in the dark wood, and keep the nest fed through a long winter night.',
  blurb: 'The quieter you are, the more you hear.',
  par: 330, scoreFor3: 30000,
  controls: [['W', 'Flap (loud)'], ['Mouse', 'Steer (click to lock)'], ['A / D', 'Bank left and right'], ['S', 'Flare and slow down'], ['C (hold)', 'Dive'], ['E', 'Land on a perch, or take off'], ['Space', 'Strike with your talons'], ['Q (hold)', 'Listen']],
  grade: { lift: [0.01, 0.015, 0.04], gain: [0.98, 1.0, 1.05], sat: 0.92, contrast: 1.1, vignette: 0.45, warp: 0, bloom: [0.5, 0.55, 0.8], exposure: 1.0, tilt: 0.4 },
};

const nz = makeNoise(77);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const ni = g => g.index ? g.toNonIndexed() : g;

const CLEAR = { x: 0, z: -80, r: 40 };                // the hunting meadow
const GLADES = [{ x: -54, z: 18, r: 15 }, { x: 52, z: 42, r: 15 }];
// the big bare oaks. Each has one long limb to land on: a is the way it points, y its height
const OAKS = [
  { x: 0, z: 86, h: 11, a: Math.PI, y: 6.2, len: 3.4, nest: true },
  { x: 13, z: 66, h: 10, a: -2.2, y: 7.2, len: 4.2 },
  { x: -9, z: 47, h: 11, a: 2.5, y: 8.0, len: 4.4 },
  { x: 10, z: 28, h: 10, a: -2.9, y: 6.8, len: 4.2 },
  { x: -6, z: 8, h: 12, a: 2.9, y: 8.4, len: 4.4 },
  { x: 8, z: -16, h: 10, a: -2.6, y: 7.0, len: 4.2 },
  { x: -1, z: -38, h: 12, a: Math.PI, y: 8.2, len: 4.6 },     // the hunting oak at the meadow's edge
  { x: 30, z: -104, h: 10, a: -0.9, y: 6.6, len: 4.0 },
  { x: -31, z: -100, h: 11, a: 0.8, y: 7.2, len: 4.2 },
  { x: -44, z: 34, h: 10, a: 1.9, y: 6.8, len: 4.0 },
  { x: 40, z: 22, h: 11, a: -1.6, y: 7.4, len: 4.2 },
  { x: 28, z: 64, h: 10, a: -2.0, y: 6.6, len: 4.0 },
  { x: -30, z: 68, h: 11, a: 1.4, y: 7.2, len: 4.2 },
  { x: 42, z: -44, h: 10, a: -1.2, y: 6.6, len: 4.0 },
  { x: -44, z: -46, h: 11, a: 1.2, y: 7.0, len: 4.2 },
];
const ROUTE = [1, 2, 3, 10, 4, 5, 6];                   // first flight, oak to oak, by way of the moth glade
const MOTH_OAK = 10, MOTHS_NEEDED = 8, FOX_LIMIT = 6;
const ROOST = { x: 1, z: -3 };                         // the crows sleep in the spruces between oaks 4 and 5
const FENCE_Z = -74;

// rolling ground, a flat meadow, the wood rising into hills all round the edge
export function H(x, z) {
  let h = nz.fbm(x * 0.011, z * 0.011, 4) * 9 + nz.n2(x * 0.05, z * 0.05) * 0.5;
  const dc = Math.hypot(x - CLEAR.x, (z - CLEAR.z) * 0.85);
  h = lerp(h, -1 + nz.n2(x * 0.03, z * 0.03) * 0.6, sstep(CLEAR.r + 18, CLEAR.r - 6, dc));
  for (const g of GLADES) { const d = Math.hypot(x - g.x, z - g.z); h = lerp(h, nz.fbm(g.x * 0.011, g.z * 0.011, 4) * 9 - 0.3, sstep(g.r + 10, g.r - 4, d) * 0.7); }
  h += sstep(150, 210, Math.max(Math.abs(x), Math.abs(z))) * 28;
  return h;
}

// the limb's landing spot for an oak
function perchOf(o) {
  const d = o.len * 0.74;
  return V(o.x + Math.sin(o.a) * d, H(o.x, o.z) + o.y + 0.16, o.z + Math.cos(o.a) * d);
}
function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / l, 0, 1);
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

export class Wood extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'snow'; this.musicRoot = 82; this.timers = []; }

  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    const S = this.scene;
    this.hi = hi;
    this.fog = new THREE.Fog('#1a2646', 30, 220);
    S.fog = this.fog;
    this.sky = nightSky(this.fog.color); S.add(this.sky);
    this.hemi = new THREE.HemisphereLight('#6d83bf', '#2c3040', 0.7); S.add(this.hemi);
    this.moon = new THREE.DirectionalLight('#c4d2ff', 1.5); S.add(this.moon); S.add(this.moon.target);
    if (hi) {
      this.moon.castShadow = true; this.moon.shadow.mapSize.set(2048, 2048);
      const c = this.moon.shadow.camera; c.left = -30; c.right = 30; c.top = 30; c.bottom = -30; c.near = 1; c.far = 220; this.moon.shadow.bias = -0.0005; this.moon.shadow.normalBias = 0.04;
    }
    // the moon itself, and the stars
    this.moonDisc = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTexture(), color: '#ffffff', transparent: true, depthWrite: false, fog: false }));
    this.moonDisc.scale.setScalar(46); this.moonDisc.renderOrder = -8; S.add(this.moonDisc);
    this.moonHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#8fa3d8', blending: THREE.AdditiveBlending, transparent: true, opacity: 0.45, depthWrite: false, fog: false }));
    this.moonHalo.scale.setScalar(300); this.moonHalo.renderOrder = -9; S.add(this.moonHalo);
    {
      const n = 1600, p = new Float32Array(n * 3), R = rng(5);
      for (let i = 0; i < n; i++) { const a = R() * 6.28, y = 0.08 + Math.pow(R(), 0.6) * 0.92, r = Math.sqrt(1 - y * y); p.set([Math.cos(a) * r * 800, y * 800, Math.sin(a) * r * 800], i * 3); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      this.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: '#e4eaff', size: 1.5, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85, depthWrite: false }));
      this.stars.renderOrder = -9; this.stars.frustumCulled = false; S.add(this.stars);
    }

    // snow on the ground, with the glitter you only see when the moon catches it
    {
      const g = new THREE.PlaneGeometry(440, 440, hi ? 190 : 120, hi ? 190 : 120); g.rotateX(-Math.PI / 2);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, H(p.getX(i), p.getZ(i)));
      g.computeVertexNormals();
      const col = new Float32Array(p.count * 3), c = new THREE.Color();
      const snow = new THREE.Color('#e3eaf5'), blue = new THREE.Color('#b9c6dd'), drift = new THREE.Color('#f2f5fb'), mud = new THREE.Color('#6d6a6a');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        const n = nz.n2(x * 0.06, z * 0.06) * 0.5 + 0.5;
        c.copy(snow).lerp(blue, n * 0.6).lerp(drift, sstep(0.6, 0.9, nz.n2(x * 0.02 + 9, z * 0.02)) * 0.6);
        c.lerp(mud, sstep(0.78, 0.92, nz.n2(x * 0.11, z * 0.11)) * 0.25);
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      this.snowMat = snowMaterial();
      this.ground = new THREE.Mesh(g, this.snowMat); this.ground.receiveShadow = true; S.add(this.ground);
    }
    progress(0.12);

    const R = rng(21);
    // the oaks
    this.perches = [];
    const barkMat = addNearFade(addRim(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }), '#c9d6ff', 0.3), 2.6);
    OAKS.forEach((o, i) => {
      const geo = oakGeometry(i * 7 + 3, o);
      const m = new THREE.Mesh(geo, barkMat); m.position.set(o.x, H(o.x, o.z), o.z); m.castShadow = hi; m.receiveShadow = true; S.add(m);
      o.mesh = m;
      this.perches.push({ p: perchOf(o), yaw: o.a + Math.PI, oak: i, kind: 'limb', ring: null });
    });
    // the nest hole in the first oak, facing down the wood
    {
      const o = OAKS[0], y = H(o.x, o.z) + o.y + 1.15;
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.62, 18), new THREE.MeshBasicMaterial({ color: '#0d0907' }));
      hole.scale.y = 1.35; hole.position.set(o.x, y, o.z - 0.86); hole.rotation.y = Math.PI; S.add(hole);
      const lip = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.16, 6, 18), new THREE.MeshStandardMaterial({ color: '#5b4a3e', roughness: 1, flatShading: true }));
      lip.scale.y = 1.35; lip.position.copy(hole.position); lip.position.z -= 0.04; S.add(lip);
      this.holeAt = hole.position.clone();
    }
    progress(0.25);

    // spruces, two shapes, everywhere the meadow, the glades and the first-flight route are not
    this.spruces = [];
    {
      const geos = [spruceGeometry(3), spruceGeometry(11)];
      const list = [[], []];
      const routePts = [OAKS[0], ...ROUTE.map(i => OAKS[i])];
      const free = (x, z, pad) => {
        if (Math.hypot(x - CLEAR.x, (z - CLEAR.z) * 0.85) < CLEAR.r + 3 + pad) return false;
        for (const g of GLADES) if (Math.hypot(x - g.x, z - g.z) < g.r + 2 + pad) return false;
        for (const o of OAKS) if (Math.hypot(x - o.x, z - o.z) < 7 + pad) return false;
        if (Math.hypot(x - OAKS[0].x, z - OAKS[0].z + 12) < 13 + pad) return false;   // open air in front of the nest
        for (let k = 0; k < routePts.length - 1; k++) if (segDist(x, z, routePts[k].x, routePts[k].z, routePts[k + 1].x, routePts[k + 1].z) < 5.5 + pad) return false;
        for (const t of this.spruces) if ((t.x - x) ** 2 + (t.z - z) ** 2 < (t.r * 0.9 + 1.2) ** 2) return false;
        return true;
      };
      // the roost: three tall ones beside the route
      [[ROOST.x - 9, ROOST.z + 1, 24], [ROOST.x + 9.5, ROOST.z - 2, 23], [ROOST.x - 2, ROOST.z - 10, 22]].forEach(([x, z, h]) => this.spruces.push({ x, z, h, r: h * 0.27, v: 0, roost: true }));
      const want = hi ? 900 : 520;
      for (let k = 0; this.spruces.length < want && k < 30000; k++) {
        const x = (R() - 0.5) * 380, z = (R() - 0.5) * 380;
        const h = 11 + R() * 14 + sstep(120, 190, Math.max(Math.abs(x), Math.abs(z))) * 6;
        if (!free(x, z, 0)) continue;
        this.spruces.push({ x, z, h, r: h * 0.27, v: R() < 0.5 ? 0 : 1 });
      }
      const D = new THREE.Object3D();
      this.spruces.forEach(t => { t.y = H(t.x, t.z) - 0.3; list[t.v].push(t); });
      this.spruceMesh = list.map((L, v) => {
        const im = new THREE.InstancedMesh(geos[v], addRim(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }), '#bcd0ff', 0.25), L.length);
        const c = new THREE.Color();
        L.forEach((t, i) => { D.position.set(t.x, t.y, t.z); D.rotation.set(0, R() * 6.28, 0); D.scale.set(t.h * (0.9 + R() * 0.2), t.h, t.h * (0.9 + R() * 0.2)); D.updateMatrix(); im.setMatrixAt(i, D.matrix); im.setColorAt(i, c.setHSL(0.45 + R() * 0.1, 0.12, 0.78 + R() * 0.2)); });
        im.castShadow = hi; im.receiveShadow = true; S.add(im); return im;
      });
      // a coarse grid so a flying owl only tests the trees around it
      this.grid = new Map();
      this.spruces.forEach(t => { const k = `${Math.floor(t.x / 12)},${Math.floor(t.z / 12)}`; if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(t); });
    }
    progress(0.4);

    // the meadow: a fence line to hunt from, stumps, rocks under snow
    {
      const post = new THREE.BoxGeometry(0.26, 1.9, 0.26), cap = new THREE.BoxGeometry(0.34, 0.12, 0.34);
      const wood = new THREE.MeshStandardMaterial({ color: '#4c4038', roughness: 1, flatShading: true });
      const snowCap = new THREE.MeshStandardMaterial({ color: '#eef2fa', roughness: 0.8 });
      const posts = [];
      for (let x = -32; x <= 32; x += 6.4) {
        const z = FENCE_Z + Math.sin(x * 0.12) * 2.5, y = H(x, z);
        const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.set((R() - 0.5) * 0.1, R() * 0.4, (R() - 0.5) * 0.12);
        const m = new THREE.Mesh(post, wood); m.position.y = 0.95; m.castShadow = hi; g.add(m);
        const s = new THREE.Mesh(cap, snowCap); s.position.y = 1.95; g.add(s);
        S.add(g); posts.push(g);
        this.perches.push({ p: V(x, y + 2.02, z), yaw: 0, kind: 'post', ring: null });
      }
      for (let i = 0; i < posts.length - 1; i++) {
        const a = posts[i].position, b = posts[i + 1].position;
        for (const hgt of [0.7, 1.4]) {
          const len = a.distanceTo(b);
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, len), wood);
          rail.position.copy(a).lerp(b, 0.5); rail.position.y += hgt - (i % 3 === 1 && hgt > 1 ? 0.3 : 0);
          rail.lookAt(b.x, rail.position.y + (b.y - a.y) * 0.5, b.z); if (i % 4 === 2 && hgt > 1) rail.rotation.z = 0.25;
          S.add(rail);
        }
      }
      const stumpGeo = new THREE.CylinderGeometry(0.55, 0.7, 0.9, 9), stumpTop = new THREE.CylinderGeometry(0.6, 0.58, 0.14, 9);
      [[-16, -96], [18, -62], [-22, -58], [10, -112], [26, -84], [-12, -84]].forEach(([x, z]) => {
        const y = H(x, z);
        const m = new THREE.Mesh(stumpGeo, wood); m.position.set(x, y + 0.4, z); m.castShadow = hi; S.add(m);
        const s = new THREE.Mesh(stumpTop, snowCap); s.position.set(x, y + 0.9, z); S.add(s);
        this.perches.push({ p: V(x, y + 0.98, z), yaw: R() * 6, kind: 'stump', ring: null });
      });
      const rockMat = new THREE.MeshStandardMaterial({ color: '#5a5b63', roughness: 0.95, flatShading: true });
      const rockSnow = new THREE.MeshStandardMaterial({ color: '#e9eef7', roughness: 0.85, flatShading: true });
      for (let i = 0; i < 40; i++) {
        const a = R() * 6.28, d = 20 + R() * 160, x = Math.cos(a) * d, z = Math.sin(a) * d;
        const s = 0.8 + R() * 2.2, y = H(x, z);
        const m = new THREE.Mesh(rockGeometry(i, 1), rockMat); m.scale.set(s, s * 0.6, s * 0.9); m.position.set(x, y - s * 0.15, z); m.rotation.y = R() * 6; m.receiveShadow = true; S.add(m);
        const c = new THREE.Mesh(rockGeometry(i, 1), rockSnow); c.scale.set(s * 0.92, s * 0.28, s * 0.84); c.position.set(x, y + s * 0.2, z); c.rotation.y = m.rotation.y; S.add(c);
      }
    }
    // landing rings: a faint mark over every perch, bright on the one you are heading for
    {
      const ringGeo = new THREE.TorusGeometry(0.55, 0.035, 6, 32); ringGeo.rotateX(Math.PI / 2);
      this.perchMat = new THREE.MeshBasicMaterial({ color: '#ffe2a8', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      for (const pc of this.perches) { pc.ring = new THREE.Mesh(ringGeo, this.perchMat.clone()); pc.ring.position.copy(pc.p).add(V(0, 0.05, 0)); S.add(pc.ring); }
    }
    progress(0.5);

    // the owl
    const makeOwl = (len, tint, k, shadow = true) => owlActor(S, len, tint, k, shadow);
    const me = await makeOwl(1, null, 0);
    this.player = { ...me, pos: V(), vel: V(), yaw: 0, pitch: 0, roll: 0, speed: 0, lift: 0, mode: 'perch', perch: null, hp: 1, noise: 0, flapT: 0, flapPh: 0, flapAmp: 0,
      fly: 0, talons: 0, turn: 0, look: 0, carrying: false, strike: null, land: null, lunge: 0, pitchT: 0, groundT: 0, hurtT: 0 };
    // what it carries home
    {
      const v = await instance('rato_do_mato_lamia', { length: 0.42, roughness: 0.8, shadow: false, material: m => { m.color.lerp(new THREE.Color('#6e5a48'), 0.6); } });
      this.prey = v.obj; this.prey.visible = false; me.obj.add(this.prey);
    }
    progress(0.58);
    // its parent, who leads the first flight
    this.parent = { ...(await makeOwl(1.3, '#5b4434', 0.15)), pos: V(), yaw: 0, from: V(), to: V(), t: 1, dur: 1, flapPh: 0 };
    // the owlets in the nest, still mostly down
    this.owlets = [];
    for (let i = 0; i < 2; i++) {
      const o = await makeOwl(0.55, '#e6dccb', 0.75, false);
      o.wings.group.visible = false;
      this.owlets.push({ ...o, beg: 0, fed: 0, seed: i * 2.3 });
    }
    // the eagle-owl, twice your size
    this.eagle = { ...(await makeOwl(2.1, '#6c6458', 0.55)), pos: V(0, 30, 0), vel: V(), yaw: 0, mode: 'off', t: 0, flapPh: 0, cd: 0, aim: V(), from: V(), center: V() };
    progress(0.66);

    // crows asleep in the roost
    this.crows = [];
    {
      const roostTrees = this.spruces.filter(t => t.roost);
      for (let i = 0; i < 9; i++) {
        const t = roostTrees[i % 3];
        const c = await instance('anambe_de_asa_branca', { length: 0.62, roughness: 0.6, clearcoat: 0.3, shadow: false, material: m => { if (m.name === 'madeira') m.visible = false; else if (!m.name.includes('olho')) m.color.lerp(new THREE.Color(m.name === 'branco' ? '#2b2e38' : '#15161c'), 0.85); addRim(m, '#9fb3ff', 0.35); } });
        c.root.traverse(o => { if (o.isMesh && o.material.name === 'madeira') o.visible = false; });
        const g = new THREE.Group(); g.add(c.obj);
        const wings = [1, -1].map(s => {
          const w = new THREE.Group(); const m = new THREE.Mesh(crowWingGeo(), crowWingMat()); m.scale.x = s; w.add(m); w.position.set(s * 0.05, 0.1, 0); g.add(w); return w;
        });
        const a = i * 2.4 + R(), hh = 0.45 + (i / 9) * 0.4;
        const home = V(t.x + Math.cos(a) * t.r * (1 - hh) * 0.95, t.y + t.h * hh, t.z + Math.sin(a) * t.r * (1 - hh) * 0.95);
        g.position.copy(home); g.rotation.y = a + Math.PI / 2; S.add(g);
        wings.forEach(w => w.visible = false);
        this.crows.push({ obj: g, wings, home, pos: home.clone(), vel: V(), mode: 'sleep', t: R() * 5, flap: R() * 6, peck: 0, a: R() * 6 });
      }
    }
    // the fox in the meadow
    {
      const f = await instance('raposa_do_campo', { length: 1.25, groundY: 0, roughness: 0.8, sheen: 0.5, shadow: hi, material: m => addRim(m, '#dfe7ff', 0.35) });
      const rig = autoRig(f.root, foxRig);
      S.add(f.obj); f.obj.visible = false;
      this.fox = { obj: f.obj, bones: rig.bones, pos: V(CLEAR.x + 30, 0, CLEAR.z), yaw: 0, ph: 0, k: 0, mode: 'off', t: 0, target: null, hop: 0, from: V(), eatT: 0, look: 0 };
    }
    progress(0.75);

    // moths for the first flight
    this.moths = [];
    {
      const geo = mothGeometry(), mat = new THREE.MeshStandardMaterial({ color: '#ece4cf', emissive: '#7d7158', emissiveIntensity: 0.4, roughness: 0.7, side: THREE.DoubleSide });
      const glowMat = new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffe9bd', blending: THREE.AdditiveBlending, transparent: true, opacity: 0.35, depthWrite: false });
      const routePts = ROUTE.map(i => perchOf(OAKS[i]));
      const add = (home, seg, glade) => {
        const g = new THREE.Group(); const m = new THREE.Mesh(geo, mat); g.add(m);
        const s = new THREE.Sprite(glowMat); s.scale.setScalar(0.9); g.add(s);
        g.position.copy(home); S.add(g);
        this.moths.push({ obj: g, wing: m, home, pos: home.clone(), seed: R() * 10, alive: true, seg, glade, wide: glade ? 2.6 : 1.4 });
      };
      let prev = perchOf(OAKS[0]);
      routePts.forEach((p, k) => {
        for (let j = 0; j < 2; j++) add(prev.clone().lerp(p, 0.3 + j * 0.35).add(V((R() - 0.5) * 4, -0.5 + R() * 2.5, (R() - 0.5) * 4)), k, false);
        prev = p;
      });
      // the hatch: a cloud of them over the glade by the moth oak
      const G = GLADES[1];
      for (let j = 0; j < 16; j++) { const a = R() * 6.28, d = Math.sqrt(R()) * G.r * 0.8; add(V(G.x + Math.cos(a) * d, H(G.x, G.z) + 2.5 + R() * 6, G.z + Math.sin(a) * d), -1, true); }
    }
    // hearing: sound rings on the snow and the mark where you think it is
    {
      const ringMat = () => new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: false, fog: false,
        uniforms: { uA: { value: 0 }, uC: { value: new THREE.Color('#ffd78a') } },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform float uA; uniform vec3 uC; varying vec2 vUv; void main(){ float r = length(vUv - 0.5) * 2.0; float ring = smoothstep(0.8, 0.9, r) * smoothstep(1.0, 0.93, r); float edge = smoothstep(0.7, 0.86, r) * smoothstep(1.0, 0.95, r); vec3 c = mix(vec3(0.12, 0.06, 0.02), uC, ring / max(edge, 0.001)); gl_FragColor = vec4(c, max(ring, edge * 0.45) * uA); }`,
      });
      const pg = new THREE.PlaneGeometry(2, 2); pg.rotateX(-Math.PI / 2);
      this.ripples = Array.from({ length: 18 }, () => { const m = new THREE.Mesh(pg, ringMat()); m.visible = false; m.renderOrder = 3; S.add(m); return { m, t: 1, r: 1 }; });
      this.mark = new THREE.Group();
      const mk = new THREE.Mesh(pg, ringMat()); mk.material.uniforms.uC.value.set('#ff9d2e'); this.mark.add(mk);
      const tick = new THREE.BoxGeometry(0.06, 0.02, 0.5);
      for (let i = 0; i < 4; i++) { const t = new THREE.Mesh(tick, new THREE.MeshBasicMaterial({ color: '#ffc45e', transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false })); t.userData.a = i * Math.PI / 2; this.mark.add(t); }
      this.mark.visible = false; this.mark.renderOrder = 4; S.add(this.mark);
      this.markRing = mk;
    }
    // particles and weather
    this.snowFx = new Bursts(500, '#f2f6ff', false); this.snowFx.gravity = 5; S.add(this.snowFx.points);
    this.puffs = new Bursts(200, '#e8eefc', false); this.puffs.gravity = 0.4; S.add(this.puffs.points);
    this.feathers = new Bursts(120, '#8a6a4e', false); this.feathers.gravity = 1.2; S.add(this.feathers.points);
    this.fall = new Snowfall(hi ? 5000 : 2600); S.add(this.fall.points);
    this.spark = new Spark(S, { color: '#ffe2b0' });
    if (this.spark.light) { this.spark.light.intensity = 9; this.spark.light.distance = 16; }
    this.camLook = V(); this.camYaw = 0; this.camPitch = 0.2; this.camDist = 4;
    this.camera.far = 1400; this.camera.updateProjectionMatrix();
    this.voles = [];
    this.wind = V();
    progress(1);
  }

  abilityList() {
    const a = [{ id: 'strike', key: 'Space', name: this.chapter === 0 ? 'Snatch' : 'Strike' }, { id: 'perch', key: 'E', name: 'Perch' }];
    if (this.chapter >= 1) a.push({ id: 'listen', key: 'Q', name: 'Listen' });
    return a;
  }
  later(sec, fn) { this.timers.push({ t: sec, fn, ch: this.chapter }); }
  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  // ---------- light and weather ----------
  setMood(kind) {
    this.mood = kind;
    const cfg = {
      night: { moon: [-0.35, 0.42, -0.84], light: [0.45, 0.75, 0.5], col: '#c4d2ff', int: 1.25, hemi: ['#6880bf', '#262a3a', 0.62], fog: ['#172240', 30, 230], zen: '#050a1b', hor: '#243458', exp: 0.92, snow: 0.18, wind: [0.6, 0, 0.2], glint: 1 },
      clear: { moon: [0.25, 0.5, -0.83], light: [-0.4, 0.8, 0.45], col: '#c9d5ff', int: 1.35, hemi: ['#6a80c0', '#262b3c', 0.6], fog: ['#1a2648', 40, 260], zen: '#050a1c', hor: '#273862', exp: 0.92, snow: 0, wind: [0.2, 0, 0], glint: 1.4 },
      storm: { moon: [0.2, 0.5, -0.84], light: [0.3, 0.8, 0.5], col: '#b7c3df', int: 0.95, hemi: ['#7d8aa8', '#3a3f4c', 1.0], fog: ['#3b4762', 8, 78], zen: '#2a344c', hor: '#4a5874', exp: 1.0, snow: 1, wind: [5, -0.4, 1.5], glint: 0.2 },
      dawn: { moon: [-0.6, 0.12, -0.78], light: [-0.7, 0.35, -0.5], col: '#ffc79a', int: 2.0, hemi: ['#c7b8d2', '#5a5060', 1.0], fog: ['#c8b2b6', 50, 280], zen: '#4f6c9e', hor: '#f0b892', exp: 1.0, snow: 0.05, wind: [0.4, 0, 0], glint: 1.1 },
    }[kind];
    this.moonDir = V(...cfg.moon).normalize();
    this.lightDir = V(...cfg.light).normalize();
    this.moon.color.set(cfg.col); this.moon.intensity = cfg.int; this.moonBase = cfg.int;
    this.hemi.color.set(cfg.hemi[0]); this.hemi.groundColor.set(cfg.hemi[1]); this.hemi.intensity = cfg.hemi[2]; this.hemiBase = cfg.hemi[2];
    this.fog.color.set(cfg.fog[0]); this.fog.near = cfg.fog[1]; this.fog.far = cfg.fog[2];
    const su = this.sky.material.uniforms; su.uZen.value.set(cfg.zen); su.uHor.value.set(cfg.hor); su.uMoon.value.copy(this.moonDir);
    su.uMoonK.value = kind === 'storm' ? 0.15 : kind === 'dawn' ? 0 : 1; su.uDawn.value = kind === 'dawn' ? 1 : 0; su.uCloud.value = kind === 'storm' ? 1 : kind === 'night' ? 0.35 : 0.15;
    this.engine.renderer.toneMappingExposure = cfg.exp;
    this.stars.visible = kind === 'night' || kind === 'clear';
    this.moonDisc.visible = this.moonHalo.visible = kind !== 'storm' && kind !== 'dawn';
    this.fall.set(cfg.snow, V(...cfg.wind));
    this.windBase = V(...cfg.wind);
    this.snowMat.userData.uGlint.value = cfg.glint;
    audio.night = kind !== 'dawn';
    audio.windLevel(kind === 'storm' ? 1 : kind === 'night' ? 0.25 : 0.1);
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    this.timers = [];
    const P = this.player;
    Object.assign(P, { hp: 1, noise: 0, speed: 0, lift: 0, pitch: 0, pitchT: 0, roll: 0, fly: 0, talons: 0, carrying: false, strike: null, land: null, lunge: 0, mode: 'perch', groundT: 0, hurtT: 0 });
    this.prey.visible = false;
    this.state = 'cine';
    ui.hud.clear(); ui.hud.meter2(null);
    this.listenK = 0; this.lockTick = 0; this.voles = []; this.caught = 0; this.fed = 0; this.lostToFox = 0; this.hunger = 1; this.perfectPass = true;
    this.mob = 0; this.mobT = 0; this.roostWoke = false; this.reached = 0; this.mothsEaten = 0; this.mothHunt = false; this.perchStrikes = 0; this.dodged = 0;
    this.crows.forEach(c => { c.mode = 'sleep'; c.pos.copy(c.home); c.obj.position.copy(c.home); c.obj.visible = chapter === 0; c.wings.forEach(w => w.visible = false); });
    this.moths.forEach(m => { m.alive = chapter === 0; m.obj.visible = chapter === 0; });
    Object.assign(this.fox, { mode: 'off', t: 0, target: null, eatT: 0 }); this.fox.obj.visible = false;
    Object.assign(this.eagle, { mode: 'off', t: 0, cd: 0 }); this.eagle.obj.visible = false;
    this.owlets.forEach((o, i) => { o.obj.visible = chapter === 2; o.beg = 0; o.fed = 0; });
    this.parent.obj.visible = chapter === 0;
    this.mark.visible = false;
    this.engine.grade.uniforms.uSat.value = meta.grade.sat;
    this.wind.set(0, 0, 0);
    if (chapter === 0) {
      this.setMood('night');
      this.target = 0;                                // index into ROUTE
      this.perchOn(this.perches[0], true);
      P.yaw = 0; this.camYaw = 0.85;
      this.parentTo(this.perches[ROUTE[0]], true);
      this.spark.place(this.perches[ROUTE[0]].p.clone().add(V(0, 2.4, 0)));
      ui.hud.chapter('I · First Flight');
      await ui.card('I', 'First Flight', 'Eight weeks old and the nest is too small. Your mother is calling from the next oak. Go to her, and do it quietly.');
      ui.hud.obj('Follow your mother from oak to oak');
      this.prompt('<kbd>E</kbd> to drop off the branch · <kbd>W</kbd> to flap · <kbd>A</kbd> <kbd>D</kbd> or the mouse to turn', 9000);
    } else if (chapter === 1) {
      this.setMood('clear');
      this.perchOn(this.perches[6], true);
      P.yaw = 0; this.camYaw = 0.85;
      this.spawnVoles(8, CLEAR, 1);
      this.spark.place(V(CLEAR.x, H(CLEAR.x, CLEAR.z) + 6, CLEAR.z + 10));
      ui.hud.chapter('II · Hunt by Ear');
      await ui.card('II', 'Hunt by Ear', 'First snow on the meadow. You can\'t see a thing under it, and you don\'t need to.');
      ui.hud.alert('You can listen now', false, 2400); audio.chime(523);
      ui.hud.obj('Catch five voles under the snow');
      this.prompt('Hold <kbd>Q</kbd> to listen. Sit still on a perch and you hear twice as well', 9000);
      this.later(14, () => { this.fox.mode = 'trot'; this.fox.obj.visible = true; this.fox.pos.set(CLEAR.x + 34, 0, CLEAR.z - 12); this.fox.t = 0; });
    } else {
      this.setMood('storm');
      this.perchOn(this.perches[0], true);
      P.yaw = 0; this.camYaw = 0.85;
      this.spawnVoles(4, CLEAR, 2); this.spawnVoles(3, GLADES[0], 2); this.spawnVoles(3, GLADES[1], 2);
      this.placeOwlets();
      this.eagle.mode = 'patrol'; this.eagle.obj.visible = true; this.eagle.pos.set(0, 28, 0); this.eagle.t = 0; this.eagle.cd = 22;
      this.spark.place(V(GLADES[0].x, H(GLADES[0].x, GLADES[0].z) + 6, GLADES[0].z));
      ui.hud.chapter('III · The Long Night');
      await ui.card('III', 'The Long Night', 'Deep winter, and two owlets of your own. A storm is coming in and it won\'t stop until morning. They have to eat.');
      ui.hud.obj('Bring three voles back to the nest');
      this.prompt('The owlets call for you. Hold <kbd>Q</kbd> to hear them through the storm', 9000);
    }
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  updateHud() {
    if (this.chapter === 0) ui.hud.ticks(this.reached, ROUTE.length);
    else if (this.chapter === 1) ui.hud.ticks(this.caught, 5);
    else ui.hud.ticks(this.fed, 3);
    ui.hud.vital(this.player.hp, 'Strength');
  }

  spawnVoles(n, area, ch) {
    const R = Math.random;
    for (let i = 0; i < n; i++) {
      let x, z, k = 0;
      do { const a = R() * 6.28, d = Math.sqrt(R()) * area.r * 0.85; x = area.x + Math.cos(a) * d; z = area.z + Math.sin(a) * d; } while (k++ < 20 && Math.abs(z - FENCE_Z) < 2);
      this.voles.push({ pos: V(x, H(x, z), z), dir: R() * 6.28, rT: 0.5 + R() * 1.5, lock: 0, est: V(x, 0, z), err: 4, frozen: 0, alive: true, area, deep: 0, spd: 0.25 + R() * 0.25 });
    }
  }

  placeOwlets() {
    const o = OAKS[0], base = this.holeAt;
    this.owlets.forEach((w, i) => {
      w.obj.position.set(base.x + (i ? 0.28 : -0.28), base.y - 0.62, base.z - 0.1);
      w.obj.rotation.y = 0; w.holder.rotation.x = 0;
    });
  }

  // ---------- perches ----------
  perchOn(pc, snap) {
    const P = this.player;
    P.mode = 'perch'; P.perch = pc; P.speed = 0; P.lift = 0; P.pitch = 0; P.pitchT = 0; P.roll = 0; P.strike = null; P.land = null;
    P.pos.copy(pc.p).add(V(0, 0.5, 0));
    if (snap) { P.fly = 0; P.yaw = pc.yaw; }
    P.vel.set(0, 0, 0);
  }
  takeOff(push = 6) {
    const P = this.player;
    const fromGround = P.mode === 'ground' || P.mode === 'mantle';
    P.mode = 'fly'; P.perch = null; P.speed = push; P.lift = fromGround ? 4.5 : 2.2; P.pitch = fromGround ? 0.25 : -0.1; P.pitchT = fromGround ? 0.3 : 0;
    if (fromGround) { P.pos.y = H(P.pos.x, P.pos.z) + 0.9; this.snowFx.emit(P.pos.clone().add(V(0, -0.4, 0)), 16, 1.6, 0.8, 0.25); }
    this.flapBeat(0.8);
  }
  // the closest perch ahead of you, within reach
  perchNear(range = 7) {
    const P = this.player;
    const fwd = V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    let best = null, bd = 1e9;
    for (const pc of this.perches) {
      if (pc === P.perch) continue;
      const d = pc.p.distanceTo(P.pos);
      if (d > range) continue;
      const dir = pc.p.clone().sub(P.pos).setY(0);
      const ahead = dir.length() < 1.5 ? 1 : dir.normalize().dot(fwd);
      if (ahead < -0.1) continue;
      const score = d - ahead * 2;
      if (score < bd) { bd = score; best = pc; }
    }
    return best;
  }
  landOn(pc) {
    const P = this.player;
    P.mode = 'land';
    P.land = { pc, from: P.pos.clone(), t: 0, dur: clamp(P.pos.distanceTo(pc.p) / 8, 0.45, 0.9), yaw0: P.yaw };
    audio.flap(0.5);
  }
  flapBeat(v = 1) {
    const P = this.player;
    P.speed = Math.min(13.5, P.speed + 1.25 * v);
    P.lift = Math.min(4, P.lift + 2.4 * v);
    P.noise = Math.min(1, P.noise + 0.2 * v);
    P.flapK = 1;
    audio.flap(v);
    this.puffs.emit(P.pos.clone().add(V(0, -0.3, 0)), 3, 0.8, 0.6, 0.25, undefined, 1.5);
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    for (const tm of this.timers) { tm.t -= dt; if (tm.t <= 0 && tm.ch === this.chapter) tm.fn(); }
    this.timers = this.timers.filter(tm => tm.t > 0 && tm.ch === this.chapter);
    const P = this.player;
    this.weather(dt, t);
    if (this.state === 'play') this.control(dt, t);
    if (['play', 'cine', 'final'].includes(this.state)) this.simulate(dt, t);
    this.listen(dt, t);
    if (this.chapter === 0) { this.parentUpdate(dt, t); this.crowsUpdate(dt, t); this.mothsUpdate(dt, t); }
    if (this.chapter === 1) this.foxUpdate(dt, t);
    if (this.chapter === 2) { this.nestUpdate(dt, t); this.eagleUpdate(dt, t); }
    this.perchRings(dt, t);
    this.ripplesUpdate(dt);
    if (this.state === 'attract') this.attract(dt, t); else this.updateCamera(dt);
    this.spark.update(dt);
    this.snowFx.update(dt, 0, 2.2); this.puffs.update(dt, 0, 2.5); this.feathers.update(dt, 0, 1.8);
    this.fall.update(this.camera, dt);
    // light follows the owl so its shadow stays sharp
    if (this.moon.castShadow) { this.moon.target.position.copy(P.pos); this.moon.position.copy(P.pos).addScaledVector(this.lightDir, 100); }
    else { this.moon.target.position.set(0, 0, 0); this.moon.position.copy(this.lightDir).multiplyScalar(100); }
    const cp = this.camera.position;
    this.sky.position.copy(cp); this.stars.position.copy(cp);
    this.moonDisc.position.copy(cp).addScaledVector(this.moonDir, 700); this.moonHalo.position.copy(cp).addScaledVector(this.moonDir, 720);
    const u = this.engine.grade.uniforms;
    u.uHurt.value = damp(u.uHurt.value, 0, 3, dt);
    const pp = P.pos.clone().project(this.camera);
    u.uFocus.value = damp(u.uFocus.value, clamp(pp.y * 0.5 + 0.5, 0.25, 0.75), 6, dt);
    // noise fades on its own; a glide is silent
    P.noise = Math.max(0, P.noise - dt * 0.45);
    if (this.state === 'play') {
      if (this.chapter < 2) ui.hud.meter2(P.noise, 'Noise');
      if (this.chapter === 2) ui.hud.meter2(this.hunger, 'Owlets');
    }
  }

  weather(dt, t) {
    if (this.mood !== 'storm') { this.wind.copy(this.windBase || V()).multiplyScalar(0.2); return; }
    this.gustT = (this.gustT ?? 6) - dt;
    if (this.gustT <= 0) { this.gustT = 7 + Math.random() * 6; this.gust = 1; if (this.state === 'play') audio.windLevel(1.4); }
    this.gust = Math.max(0, (this.gust ?? 0) - dt * 0.45);
    if (this.gust < 0.4 && this.gust > 0.38) audio.windLevel(1);
    const k = 0.55 + Math.sin(t * 0.31) * 0.25 + this.gust * 0.9;
    this.wind.copy(this.windBase).multiplyScalar(k);
    this.fall.setWind(this.wind);
  }

  control(dt, t) {
    const P = this.player;
    const mdx = input.mouse.dx, mdy = input.mouse.dy;
    const turn = input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']);
    if (P.mode === 'perch' || P.mode === 'ground') {
      this.camYaw += turn * 1.8 * dt - mdx * 0.003;
      this.camPitch = clamp(this.camPitch + mdy * 0.002, -0.25, 0.8);
      const diff = wrap(this.camYaw - P.yaw);
      if (Math.abs(diff) > 2.1) P.yaw += Math.sign(diff) * (Math.abs(diff) - 2.1);
      P.turn = clamp(diff, -2.4, 2.4);
      if (P.mode === 'ground' && P.groundT > 0) { P.groundT -= dt; return; }
      const lockV = this.lockV;
      if (input.hit('Space') && this.chapter >= 1 && lockV && lockV.lock >= 0.6 && !P.carrying) { this.strike(lockV); return; }
      if (input.hit('KeyE') || input.hit('KeyW') || input.hit('Space')) {
        P.yaw = this.camYaw;
        this.takeOff(P.mode === 'ground' ? 4 : 6.5);
        if (P.mode === 'fly' && this.chapter === 0 && !this.toldFlap) { this.toldFlap = true; this.prompt('Hold <kbd>W</kbd> to keep flapping · <kbd>C</kbd> to dive · <kbd>S</kbd> to slow down · <kbd>E</kbd> near a branch to land', 9000); }
      }
      return;
    }
    if (P.mode !== 'fly') return;
    P.yaw += turn * 1.55 * dt - mdx * 0.0024;
    if (Math.abs(mdy) > 0.5) { P.pitchT = clamp(P.pitchT - mdy * 0.0018, -0.85, 0.42); P.mouseT = 0.6; }
    P.mouseT = Math.max(0, (P.mouseT ?? 0) - dt);
    if (input.down('KeyC')) P.pitchT = damp(P.pitchT, -0.7, 4, dt);
    else if (P.mouseT <= 0) P.pitchT = damp(P.pitchT, 0, 1.2, dt);
    P.flare = input.down('KeyS');
    P.flapT = (P.flapT ?? 0) - dt;
    if (input.down('KeyW') && P.flapT <= 0) { this.flapBeat(1); P.flapT = 0.34; }
    if (input.hit('Space')) {
      if (this.chapter === 0) { if (P.lunge <= 0) { P.lunge = 0.45; P.speed += 3.5; audio.whoosh(); } }
      else if (this.lockV && this.lockV.lock >= 0.6 && !P.carrying) this.strike(this.lockV);
      else if (!P.carrying) this.prompt(this.listenHint(), 2600);
    }
    const near = this.perchNear(7.5);
    this.nearPerch = near;
    const low = P.pos.y - H(P.pos.x, P.pos.z);
    if (input.hit('KeyE')) {
      if (near) this.landOn(near);
      else if (low < 5 && this.chapter >= 1) this.landOn(this.snowSpot());
      else this.prompt(this.chapter >= 1 ? 'No branch in reach. Get low to land on the snow, or close to a branch' : 'No branch in reach. Fly close to one and press <kbd>E</kbd>', 2200);
    }
    else if (P.flare && near && near.p.distanceTo(P.pos) < 2.6) this.landOn(near);
    else if (P.flare && low < 1.6 && P.speed < 5 && this.chapter >= 1) this.landOn(this.snowSpot());
  }
  // a patch of snow just ahead to settle on
  snowSpot() {
    const P = this.player;
    const x = P.pos.x - Math.sin(P.yaw) * 1.5, z = P.pos.z - Math.cos(P.yaw) * 1.5;
    return { p: V(x, H(x, z) - 0.08, z), yaw: P.yaw, kind: 'snow' };
  }
  listenHint() { return this.lockV ? 'Not sure enough yet. Keep listening' : 'Nothing heard yet. Hold <kbd>Q</kbd> and listen'; }

  simulate(dt, t) {
    const P = this.player;
    P.hurtT = Math.max(0, P.hurtT - dt);
    if (P.mode === 'fly') {
      P.pitch = damp(P.pitch, P.pitchT, 3, dt);
      const vs = P.flare ? 3.2 : clamp(8.6 - P.pitch * 10, 4.5, 16);
      P.speed = damp(P.speed, vs, P.flare ? 2.4 : P.speed > vs ? 0.7 : 0.35, dt);
      if (P.lunge > 0) { P.lunge -= dt; P.talons = 1; }
      P.lift = damp(P.lift, 0, 2.0, dt);
      const vy = P.speed * Math.sin(P.pitch) + P.lift - 0.8 - (P.flare ? 1.0 : 0);
      const h = P.speed * Math.cos(P.pitch);
      const prevYaw = P.prevYaw ?? P.yaw;
      const yawRate = wrap(P.yaw - prevYaw) / Math.max(dt, 1e-4); P.prevYaw = P.yaw;
      P.roll = damp(P.roll, clamp(yawRate * 0.42, -0.95, 0.95), 5, dt);
      P.vel.set(-Math.sin(P.yaw) * h, vy, -Math.cos(P.yaw) * h);
      P.pos.addScaledVector(P.vel, dt).addScaledVector(this.wind, dt * 0.5);
      this.collide(dt);
      // the world ends in hills; turn back toward the wood
      const r = Math.hypot(P.pos.x, P.pos.z);
      if (r > 170) { const want = Math.atan2(P.pos.x, P.pos.z); P.yaw = angleDamp(P.yaw, want, 1.5, dt); if (!this._edgeT || t > this._edgeT) { this._edgeT = t + 6; ui.hud.toast('Too far from the wood. Turning back'); } }
      const g = H(P.pos.x, P.pos.z);
      if (P.pos.y > g + 46) { P.pitchT = Math.min(P.pitchT, -0.1); P.lift = 0; }
    } else if (P.mode === 'land') {
      const L = P.land; L.t += dt / L.dur;
      const k = ease.io(Math.min(1, L.t)), to = L.pc.p.clone().add(V(0, 0.5, 0));
      const mid = L.from.clone().lerp(to, 0.6).add(V(0, L.pc.kind === 'snow' ? 0.2 : 0.7, 0));
      const a = L.from.clone().lerp(mid, k), b = mid.clone().lerp(to, k);
      P.pos.copy(a.lerp(b, k));
      P.pitch = damp(P.pitch, 0.35, 6, dt); P.roll = damp(P.roll, 0, 6, dt);
      if (L.t >= 1) {
        this.perchOn(L.pc); audio.grab(); this.puffs.emit(P.pos.clone().add(V(0, -0.4, 0)), 6, 1.2, 0.7, 0.3, undefined, 1.5);
        if (L.pc.kind === 'snow') { P.mode = 'ground'; P.perch = null; P.groundT = 0; P.yaw = L.yaw0; this.camYaw = P.yaw; this.snowFx.emit(P.pos.clone().add(V(0, -0.4, 0)), 12, 1.2, 0.7, 0.22); }
        else this.onPerch(L.pc);
      }
    } else if (P.mode === 'strike') {
      const s = P.strike; s.t += dt / s.dur;
      const k = Math.min(1, s.t), e = k * k * (1.6 - 0.6 * k);
      const p = bez(s.from, s.c1, s.c2, s.to, e), p2 = bez(s.from, s.c1, s.c2, s.to, Math.min(1, e + 0.02));
      const dir = p2.sub(p);
      P.pos.copy(p);
      if (dir.lengthSq() > 1e-6) { P.yaw = Math.atan2(-dir.x, -dir.z); P.pitch = damp(P.pitch, Math.atan2(dir.y, Math.hypot(dir.x, dir.z)) * 0.8, 8, dt); }
      P.talons = sstep(0.45, 0.85, k); P.roll = damp(P.roll, 0, 6, dt);
      if (s.t >= 1) this.plunge();
    } else if (P.mode === 'mantle' || P.mode === 'ground') {
      P.pos.y = damp(P.pos.y, H(P.pos.x, P.pos.z) + 0.42, 8, dt);
      P.pitch = damp(P.pitch, 0, 6, dt); P.roll = damp(P.roll, 0, 6, dt);
      if (P.mode === 'mantle') { P.mantleT -= dt; if (P.mantleT <= 0) this.afterCatch(); }
    }
    this.pose(dt, t);
    if (this.state === 'play' && P.hp <= 0) { this.state = 'fail'; this.onFail?.('Too many hits. Rest a moment and fly it again, more carefully.', 'Grounded'); }
  }

  // trees and ground
  collide(dt) {
    const P = this.player, p = P.pos;
    const g = H(p.x, p.z);
    if (p.y < g + 0.55) {
      if (P.vel.y < -5.5 || (P.speed > 11 && P.pitch < -0.45)) {
        this.hurt(0.12); p.y = g + 0.7; P.pitchT = 0.3; P.pitch = 0.2; P.lift = 3; P.speed *= 0.5;
        this.snowFx.emit(p.clone(), 30, 3, 1.0, 0.3);
        audio.plunge();
      } else {
        P.mode = 'ground'; P.groundT = 0.4; P.speed = 0; P.lift = 0; p.y = g + 0.42;
        this.snowFx.emit(p.clone().add(V(0, -0.3, 0)), 14, 1.6, 0.8, 0.25); audio.thud();
        this.camYaw = P.yaw;
        if (this.state === 'play') this.prompt('Down in the snow. <kbd>W</kbd> to take off again', 2600);
      }
      return;
    }
    const cx = Math.floor(p.x / 12), cz = Math.floor(p.z / 12);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const cell = this.grid.get(`${cx + i},${cz + j}`); if (!cell) continue;
      for (const tr of cell) {
        const rel = (p.y - tr.y) / tr.h;
        if (rel > 1 || rel < 0) continue;
        const rad = rel < 0.12 ? 0.6 : tr.r * (1 - rel) * 1.02 + 0.3;
        const dx = p.x - tr.x, dz = p.z - tr.z, d = Math.hypot(dx, dz);
        if (d >= rad) continue;
        const n = V(dx, 0, dz).divideScalar(d || 1);
        p.x = tr.x + n.x * rad; p.z = tr.z + n.z * rad;
        // glance off: lose the speed going into the tree, keep the rest
        const fwd = V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
        const into = -fwd.dot(n);
        if (into > 0.2) {
          P.yaw = Math.atan2(-(fwd.x + n.x * into * 1.2), -(fwd.z + n.z * into * 1.2));
          if (P.hurtT <= 0 && P.speed > 6) this.hurt(0.06 + into * 0.05, true);
          P.speed *= 1 - into * 0.5;
          P.noise = Math.min(1, P.noise + 0.5);
          this.snowFx.emit(p.clone().add(V(0, 0.6, 0)), 22, 1.4, 1.3, 0.28);
          if (tr.roost) this.wakeRoost();
        }
      }
    }
    for (const o of OAKS) {
      const dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz);
      if (d < 1.2 && p.y < H(o.x, o.z) + o.h) {
        p.x = o.x + dx / d * 1.2; p.z = o.z + dz / d * 1.2;
        if (P.hurtT <= 0 && P.speed > 6) this.hurt(0.08, true);
        P.speed *= 0.5; P.yaw += Math.PI * 0.4;
      }
    }
  }

  hurt(k, soft) {
    const P = this.player;
    P.hp = Math.max(0, P.hp - k); P.hurtT = 0.8; this.breakCombo();
    this.shake(soft ? 0.35 : 0.6); this.hitstop(soft ? 50 : 90);
    this.engine.grade.uniforms.uHurt.value = soft ? 0.4 : 0.7;
    audio.hurt();
    this.feathers.emit(P.pos.clone(), 10, 1.5, 1.6, 0.2);
    ui.hud.vital(P.hp, 'Strength');
  }

  pose(dt, t) {
    const P = this.player;
    const flying = ['fly', 'strike', 'land'].includes(P.mode);
    const landEnd = P.mode === 'land' ? sstep(0.6, 1, P.land.t) : 0;
    P.fly = damp(P.fly, flying ? 1 - landEnd * 0.8 : P.mode === 'mantle' ? 0.25 : 0, 7, dt);
    if (P.mode !== 'strike' && P.lunge <= 0) P.talons = damp(P.talons, P.mode === 'land' ? landEnd : 0, 6, dt);
    P.flapK = Math.max(0, (P.flapK ?? 0) - dt * 2.4);
    const flare = P.mode === 'land' ? 1 : P.flare && P.mode === 'fly' ? 0.7 : P.mode === 'mantle' ? 1 : 0;
    P.flapPh += dt * (P.flapK > 0 ? 15 : 2.5);
    P.holder.rotation.x = -1.25 * P.fly + flare * 0.45 * P.fly;
    P.obj.rotation.set(flying ? P.pitch * 0.8 : 0, P.yaw, P.roll, 'YXZ');
    P.obj.position.copy(P.pos);
    let turn = P.turn ?? 0;
    if (flying) turn = 0;
    if (this.listenK > 0.3 && this.lockV) { const d = this.lockV.est.clone().sub(P.pos); turn = clamp(wrap(Math.atan2(-d.x, -d.z) - P.yaw), -2.5, 2.5); }
    P.headTurn = angleDamp(P.headTurn ?? 0, turn, 9, dt);
    owlPose(P.bones, t, { fly: P.fly, turn: P.headTurn, talons: P.talons, bank: P.roll, look: this.listenK * -0.25, tilt: this.listenK * Math.sin(t * 1.7) * 0.25 });
    const open = P.mode === 'mantle' ? 1 : sstep(0.35, 0.85, P.fly);
    wingPose(P.wings, { open, ph: P.flapPh, amp: 0.06 + 0.85 * Math.min(1, P.flapK * 1.6), flare, strike: P.mode === 'strike' ? sstep(0.3, 0.8, P.strike.t) : 0, mantle: P.mode === 'mantle' ? 1 : 0 });
    this.prey.visible = P.carrying;
    if (P.carrying) { this.prey.position.set(0, -0.42, -0.05); this.prey.rotation.set(0.2, Math.PI, 0); }
  }

  // ---------- chapter I: first flight ----------
  onPerch(pc) {
    const P = this.player;
    this.camYaw = P.yaw + (pc.kind === 'limb' ? 0.85 : 0);
    if (this.chapter === 0) this.routeCheck();
    if (this.chapter === 2 && pc === this.perches[0] && P.carrying) this.feed();
  }
  // a landing only counts once your mother is there to see it
  routeCheck() {
    const P = this.player;
    if (P.mode !== 'perch' || this.mothHunt) return;
    const want = this.perches[ROUTE[this.target]];
    if (P.perch !== want || this.parent.t < 1 || this.parent.at !== want) return;
    const oak = ROUTE[this.target];
    this.reached++; this.target++;
    this.addScore(300, P.pos.clone().add(V(0, 1, 0)), 'landed');
    this.updateHud();
    if (oak === 5 && !this.roostWoke) {
      this.addScore(1500, P.pos.clone().add(V(0, 1.5, 0)), 'ghost');
      ui.hud.alert('Past the roost without a sound', false, 2600); audio.chime(659);
    }
    if (this.target >= ROUTE.length) { this.endFlight(); return; }
    if (oak === 1) this.prompt('Good. Flapping is loud, gliding is silent. Flap to climb, then glide', 7000);
    if (oak === 3) { this.prompt('She is heading for the glade. Something is hatching there', 5000); ui.hud.obj('Follow your mother to the glade'); }
    if (oak === MOTH_OAK) { this.startMoths(); return; }
    if (oak === 4) { this.prompt('Crows sleep in the tall spruces ahead. Glide through, don\'t flap', 8000); ui.hud.obj('Pass the crow roost in silence'); }
    if (oak === 5) ui.hud.obj('Follow your mother to the meadow');
    this.nextLeg();
  }
  nextLeg() {
    const next = this.perches[ROUTE[this.target]];
    this.later(0.7, () => this.parentTo(next));
    this.spark.goTo(next.p.clone().add(V(0, 2.4, 0)));
  }
  startMoths() {
    this.mothHunt = true; this.mothStart = this.mothsEaten;
    const G = GLADES[1];
    this.spark.goTo(V(G.x, H(G.x, G.z) + 5, G.z));
    ui.hud.alert('A moth hatch', false, 2000); audio.chime(784);
    ui.hud.obj(`Catch ${MOTHS_NEEDED} moths over the glade · ${Math.min(MOTHS_NEEDED, this.mothsEaten)} of ${MOTHS_NEEDED}`);
    this.prompt('Fly through them and <kbd>Space</kbd> to snatch. Your mother waits here', 7000);
    if (this.mothsEaten >= MOTHS_NEEDED) this.endMoths();
  }
  endMoths() {
    this.mothHunt = false;
    ui.hud.alert('Full', false, 1600); audio.hoot();
    this.addScore(800, this.player.pos.clone().add(V(0, 1.4, 0)), 'hatch');
    ui.hud.obj('Follow your mother');
    this.prompt('Back to your mother. She is moving on', 5000);
    this.nextLeg();
  }

  async endFlight() {
    this.state = 'cine';
    ui.hud.prompt(null);
    audio.hoot(); this.later(0.6, () => audio.hoot());
    this.addScore(1000, this.player.pos.clone().add(V(0, 1.4, 0)), 'flight');
        ui.hud.alert('The meadow', false, 2000); audio.swell();
    this.later(2.2, async () => { await ui.fade(true); await this.start(1); ui.fade(false); });
  }

  parentTo(pc, snap) {
    const A = this.parent, o = OAKS[pc.oak];
    A.at = pc;
    const to = V(o.x + Math.sin(o.a) * o.len * 0.36, H(o.x, o.z) + o.y + 0.85, o.z + Math.cos(o.a) * o.len * 0.36);
    if (snap) { A.pos.copy(to); A.t = 1; A.to.copy(to); A.from.copy(to); return; }
    A.from.copy(A.pos); A.to.copy(to); A.t = 0; A.dur = Math.max(1.6, A.from.distanceTo(to) / 7.5);
    audio.flap(0.3);
  }
  parentUpdate(dt, t) {
    const A = this.parent, P = this.player;
    let flying = false;
    if (A.t < 1) {
      A.t = Math.min(1, A.t + dt / A.dur);
      const k = ease.io(A.t);
      const mid = A.from.clone().lerp(A.to, 0.5).add(V(0, 3, 0));
      const p = bez(A.from, A.from.clone().lerp(mid, 0.7), A.to.clone().lerp(mid, 0.7), A.to, k);
      const d = p.clone().sub(A.pos);
      if (d.lengthSq() > 1e-6) A.yaw = Math.atan2(-d.x, -d.z);
      A.pos.copy(p); flying = A.t < 0.92;
      if (A.t >= 1) { audio.hoot(); this.routeCheck(); }
      A.flapPh += dt * 11;
    } else {
      // perched, watching you
      const d = P.pos.clone().sub(A.pos);
      A.yaw = angleDamp(A.yaw, Math.atan2(-d.x, -d.z), 1.5, dt);
      A.callT = (A.callT ?? 3) - dt;
      if (A.callT <= 0) { A.callT = 6 + Math.random() * 3; if (this.state === 'play' && P.mode === 'perch') audio.hoot(); }
    }
    A.fly = damp(A.fly ?? 0, flying ? 1 : 0, 6, dt);
    A.holder.rotation.x = -1.25 * A.fly;
    A.obj.position.copy(A.pos).add(V(0, -0.15 * (1 - A.fly), 0)); A.obj.rotation.set(0, A.yaw, 0);
    owlPose(A.bones, t + 3, { fly: A.fly });
    wingPose(A.wings, { open: sstep(0.3, 0.8, A.fly), ph: A.flapPh, amp: 0.7 * A.fly, flare: sstep(0.8, 1, A.t) });
  }

  mothsUpdate(dt, t) {
    const P = this.player;
    for (const m of this.moths) {
      if (!m.alive) continue;
      const s = m.seed;
      m.pos.set(m.home.x + Math.sin(t * 1.3 + s) * m.wide + Math.sin(t * 3.1 + s * 3) * 0.4, m.home.y + Math.sin(t * 2.3 + s * 2) * 0.6 * m.wide, m.home.z + Math.cos(t * 1.1 + s) * m.wide);
      m.obj.position.copy(m.pos);
      m.obj.rotation.y = t * 0.8 + s;
      m.wing.scale.y = 0.3 + Math.abs(Math.sin(t * 24 + s)) * 0.7;
      const d = m.pos.distanceTo(P.pos);
      if (this.state === 'play' && P.mode === 'fly' && (d < 1.1 || (P.lunge > 0 && d < 2.7))) {
        m.alive = false; m.obj.visible = false; this.mothsEaten++;
        this.addScore(60, m.pos, 'moth');
        if (this.mothHunt) { ui.hud.obj(`Catch ${MOTHS_NEEDED} moths over the glade · ${Math.min(MOTHS_NEEDED, this.mothsEaten)} of ${MOTHS_NEEDED}`); if (this.mothsEaten >= MOTHS_NEEDED) this.endMoths(); }
        audio.eat(this.mothsEaten); this.puffs.emit(m.pos, 8, 1, 0.5, 0.2, new THREE.Color('#fff1cc'));
        if (this.mothsEaten === 1) this.prompt('Moths. <kbd>Space</kbd> to snatch one as you pass', 4000);
      }
    }
  }

  wakeRoost() {
    if (this.roostWoke || this.chapter !== 0) return;
    this.roostWoke = true; this.perfectPass = false;
    this.mobT = 15;
    ui.hud.alert('The crows are awake', true, 2400);
    this.prompt('They will mob you. Get clear of the roost, fast', 5000);
    const P = this.player;
    this.crows.forEach((c, i) => {
      if (i < 5) { c.mode = 'mob'; c.a = i * 1.26; c.t = 0.3 + i * 0.25; c.peck = 2 + i * 0.7; c.wings.forEach(w => w.visible = true); }
      else c.mode = 'caw';
    });
    for (let i = 0; i < 4; i++) setTimeout(() => audio.caw((Math.random() - 0.5) * 1.4), i * 260);
  }
  crowsUpdate(dt, t) {
    const P = this.player;
    // too loud near the roost wakes it
    if (!this.roostWoke && this.state === 'play' && P.noise > 0.35 && Math.hypot(P.pos.x - ROOST.x, P.pos.z - ROOST.z) < 18 && P.pos.y < H(ROOST.x, ROOST.z) + 30) this.wakeRoost();
    if (this.roostWoke && this.mobT > 0) {
      this.mobT -= dt;
      if (Math.hypot(P.pos.x - ROOST.x, P.pos.z - ROOST.z) > 75) this.mobT = Math.min(this.mobT, 0);
      if (this.mobT <= 0) { this.crows.forEach(c => { if (c.mode === 'mob') c.mode = 'home'; }); this.prompt(null); }
    }
    for (const c of this.crows) {
      if (c.mode === 'sleep') { c.obj.rotation.z = Math.sin(t * 0.7 + c.t) * 0.03; continue; }
      if (c.mode === 'caw') { c.t -= dt; if (c.t <= 0) { c.t = 1.5 + Math.random() * 2; if (this.mobT > 0) audio.caw(0, 0.4); } c.obj.rotation.z = Math.sin(t * 9) * 0.05; continue; }
      let target;
      if (c.mode === 'mob') {
        c.a += dt * 2.2; c.peck -= dt;
        target = P.pos.clone().add(V(Math.cos(c.a) * 3.2, 1.2 + Math.sin(c.a * 1.7) * 0.8, Math.sin(c.a) * 3.2));
        if (c.peck <= 0) {
          target = P.pos.clone();
          if (c.pos.distanceTo(P.pos) < 0.9) {
            c.peck = 2.4 + Math.random() * 1.5;
            if (this.state === 'play' && P.mode === 'fly' && P.hurtT <= 0) { this.hurt(0.05, true); P.noise = 1; }
            audio.caw(0, 0.8);
          }
        }
      } else target = c.home;
      const d = target.clone().sub(c.pos), len = d.length();
      const sp = c.mode === 'mob' ? Math.max(9, P.speed + 3) : 7;
      c.vel.lerp(d.multiplyScalar(Math.min(sp, len * 3) / Math.max(len, 1e-3)), 1 - Math.exp(-4 * dt));
      c.pos.addScaledVector(c.vel, dt);
      if (c.mode === 'home' && len < 0.4) { c.mode = 'sleep'; c.pos.copy(c.home); c.wings.forEach(w => w.visible = false); }
      c.obj.position.copy(c.pos);
      if (c.vel.lengthSq() > 0.1) c.obj.rotation.set(0, Math.atan2(-c.vel.x, -c.vel.z), 0);
      c.flap += dt * 16;
      c.wings.forEach((w, s) => { w.rotation.z = (s ? -1 : 1) * Math.sin(c.flap) * 0.8; });
    }
  }

  // ---------- hearing ----------
  listen(dt, t) {
    const P = this.player, u = this.engine.grade.uniforms;
    const can = this.chapter >= 1 && this.state === 'play';
    const want = can && input.down('KeyQ') ? 1 : 0;
    this.listenK = damp(this.listenK, want, want ? 5 : 3, dt);
    const k = this.listenK;
    u.uSat.value = lerp(meta.grade.sat, 0.25, k);
    this.moon.intensity = this.moonBase * (1 - k * 0.45);
    this.hemi.intensity = this.hemiBase * (1 - k * 0.4);
    if (k > 0.5 && !this._heardOnce && can) { this._heardOnce = true; ui.hud.alert('Every sound draws a ring', false, 2000); }
    if (!can && this.chapter < 1) { this.mark.visible = false; return; }
    // how well you can hear depends on what you are doing
    const rate = (P.mode === 'perch' ? 1 : P.mode === 'ground' ? 0.8 : P.mode === 'fly' ? 0.45 : 0.2) * (0.3 + 0.7 * k) * (1 - P.noise * 0.85);
    let best = null, bs = 0;
    for (const v of this.voles) {
      if (!v.alive) continue;
      // voles run in short dashes under the snow
      if (v.frozen > 0) v.frozen -= dt;
      else {
        v.dir += (Math.random() - 0.5) * dt * 3;
        const a = v.area, dx = v.pos.x - a.x, dz = v.pos.z - a.z;
        if (Math.hypot(dx, dz) > a.r * 0.85) v.dir = angleDamp(v.dir, Math.atan2(-dz, -dx), 3, dt);
        const sp = v.spd * (0.5 + Math.max(0, Math.sin(t * 2.2 + v.dir * 3)) * 1.2);
        v.pos.x += Math.cos(v.dir) * sp * dt; v.pos.z += Math.sin(v.dir) * sp * dt; v.pos.y = H(v.pos.x, v.pos.z);
        v.rT -= dt;
        if (v.rT <= 0) {
          v.rT = 0.7 + Math.random() * 0.7;
          const d = v.pos.distanceTo(P.pos);
          if (d < 40) {
            v.lock = Math.min(1, v.lock + 0.17 * rate * (1 - d / 42));
            v.err = lerp(4.5, 0.35, v.lock);
            const a2 = Math.random() * 6.28, r2 = Math.random() * v.err;
            v.est.set(v.pos.x + Math.cos(a2) * r2, v.pos.y, v.pos.z + Math.sin(a2) * r2);
            const rel = v.pos.clone().sub(this.camera.position);
            const right = V(Math.cos(this.camYawFor()), 0, -Math.sin(this.camYawFor()));
            audio.rustle(clamp(rel.normalize().dot(right), -1, 1) * 0.9, (1 - d / 42) * (0.5 + k * 0.7));
            if (k > 0.15) this.ripple(v.est, 0.4 + v.err * 0.6, '#ffb03b', k * (1 - d / 42) * 1.2);
          }
        }
      }
      // too much noise close by and they stop dead
      if (P.noise > 0.45 && v.frozen <= 0 && v.pos.distanceTo(P.pos) < 14) { v.frozen = 3 + Math.random(); v.lock *= 0.6; }
      v.lock = Math.max(0, v.lock - dt * 0.02);
      const s = v.lock * (1.2 - v.pos.distanceTo(P.pos) / 60);
      if (s > bs) { bs = s; best = v; }
    }
    this.lockV = best && best.lock > 0.05 ? best : null;
    const L = this.lockV;
    ui.hud.ability('listen', L ? L.lock : 0, L && L.lock >= 1);
    if (L && !P.carrying && P.mode !== 'strike') {
      this.mark.visible = true;
      this.mark.position.lerp(L.est.clone().add(V(0, 0.08, 0)), this.mark.position.distanceTo(L.est) > 6 ? 1 : 1 - Math.exp(-8 * dt));
      const sc = 0.5 + L.err * 0.7;
      this.mark.scale.setScalar(damp(this.mark.scale.x, sc, 6, dt));
      const sure = L.lock >= 1;
      this.markRing.material.uniforms.uA.value = (0.25 + L.lock * 0.75) * (sure ? 1 + Math.sin(t * 8) * 0.15 : 0.8);
      this.markRing.material.uniforms.uC.value.set(sure ? '#ffe08a' : '#ff9d2e');
      this.mark.children.forEach(c => { if (c.userData.a === undefined) return; const r = 1.15 + (1 - L.lock) * 0.5; c.position.set(Math.cos(c.userData.a) * r, 0, Math.sin(c.userData.a) * r); c.rotation.y = -c.userData.a + Math.PI / 2; c.material.opacity = L.lock * 0.9; });
      this.mark.rotation.y += dt * (sure ? 0.3 : 1.2);
      if (sure && !L.toldSure) { L.toldSure = true; audio.ping(); if (!this.toldStrike) { this.toldStrike = true; this.prompt('Got it. <kbd>Space</kbd> to strike', 4000); } }
      else if (L.lock >= 0.6 && !this.toldHalf && this.chapter === 1) { this.toldHalf = true; this.prompt('Good enough to try. <kbd>Space</kbd> strikes, but the surer you are the better', 4500); }
    } else this.mark.visible = false;
    // the owlets call through the storm
    if (this.chapter === 2 && this.state === 'play') {
      this.owletT = (this.owletT ?? 1) - dt;
      if (this.owletT <= 0) {
        this.owletT = 2.6 + Math.random();
        const d = this.holeAt.distanceTo(P.pos);
        const rel = this.holeAt.clone().sub(this.camera.position).normalize();
        const right = V(Math.cos(this.camYawFor()), 0, -Math.sin(this.camYawFor()));
        audio.owlet(clamp(rel.dot(right), -1, 1) * 0.9, clamp(1.3 - d / 120, 0.25, 1) * (1.4 - this.hunger * 0.6));
        if (k > 0.15) this.ripple(V(this.holeAt.x, this.holeAt.y - 0.8, this.holeAt.z), 2.5, '#bcd8ff', k * 1.4, true);
      }
    }
  }
  camYawFor() { const c = this.camera, d = this.camLook.clone().sub(c.position); return Math.atan2(-d.x, -d.z); }

  ripple(p, r, color, a, upright) {
    const R = this.ripples.find(x => x.t >= 1) || this.ripples[0];
    R.t = 0; R.r = r; R.a = Math.min(1, a); R.m.visible = true;
    R.m.position.copy(p).add(V(0, 0.06, 0));
    R.m.rotation.set(upright ? Math.PI / 2 : 0, 0, 0);
    if (upright) R.m.lookAt(this.camera.position.x, p.y, this.camera.position.z), R.m.rotateX(Math.PI / 2);
    R.m.material.uniforms.uC.value.set(color);
  }
  ripplesUpdate(dt) {
    for (const R of this.ripples) {
      if (R.t >= 1) { R.m.visible = false; continue; }
      R.t = Math.min(1, R.t + dt / 1.3);
      R.m.scale.setScalar(R.r * (0.2 + ease.out(R.t) * 1.4));
      R.m.material.uniforms.uA.value = R.a * (1 - R.t) * (1 - R.t);
    }
  }

  // ---------- the strike ----------
  strike(v) {
    const P = this.player;
    const to = v.est.clone(); to.y = H(to.x, to.z) + 0.35;
    const flat = Math.hypot(to.x - P.pos.x, to.z - P.pos.z);
    if (flat > 28) { this.prompt('Too far to reach. Get closer first', 2400); return; }
    const from = P.pos.clone();
    const dir = to.clone().sub(from); dir.y = 0; dir.normalize();
    const c1 = from.clone().addScaledVector(dir, flat * 0.25).add(V(0, 1.2, 0));
    const c2 = to.clone().addScaledVector(dir, -flat * 0.12).add(V(0, 2.2, 0));
    P.strike = { from, c1, c2, to, t: 0, dur: clamp(flat / 15, 0.55, 1.5), v, lock: v.lock, perched: P.mode === 'perch' || P.mode === 'ground' };
    P.mode = 'strike'; P.perch = null; P.speed = 9;
    audio.whoosh(); this.shake(0.15);
    this.mark.visible = false;
  }
  plunge() {
    const P = this.player, s = P.strike;
    P.pos.copy(s.to);
    P.mode = 'mantle'; P.mantleT = 1.1; P.speed = 0; P.lift = 0;
    audio.plunge(); this.hitstop(80); this.shake(0.45);
    this.snowFx.emit(P.pos.clone(), 60, 3.5, 1.3, 0.32, undefined, 2, V(0, 2.5, 0));
    let hit = null, hd = 1.3;
    for (const v of this.voles) if (v.alive) { const d = Math.hypot(v.pos.x - P.pos.x, v.pos.z - P.pos.z); if (d < hd) { hd = d; hit = v; } }
    if (hit) {
      hit.alive = false;
      const sure = s.lock >= 1;
      this.addScore(sure ? 900 : 600, P.pos.clone().add(V(0, 1.2, 0)), sure ? 'clean strike' : 'strike');
      if (s.perched) this.addScore(300, P.pos.clone().add(V(0, 1.7, 0)), 'from the perch');
      if (this.fox.target === hit && (this.fox.mode === 'listen' || this.fox.mode === 'trot')) { this.addScore(500, P.pos.clone().add(V(0, 2.2, 0)), 'beat the fox'); this.fox.target = null; this.fox.mode = 'trot'; this.fox.t = 0; }
      audio.squeak(); audio.eat(this.caught + this.fed);
      ui.hud.alert(this.chapter === 1 ? `Caught · ${this.caught + 1} of 5` : 'Caught one. Take it home', false, 1800);
      P.caughtNow = true;
    } else {
      this.breakCombo();
      ui.hud.alert('Missed', true, 1400); audio.thud();
      for (const v of this.voles) if (v.alive && v.pos.distanceTo(P.pos) < 10) { v.frozen = 3; v.lock *= 0.3; }
      P.caughtNow = false;
      if (!this.toldMiss) { this.toldMiss = true; this.prompt('Strike before you are sure and you guess. Listen until the ring closes up', 5000); }
    }
  }
  afterCatch() {
    const P = this.player;
    P.mode = 'ground'; P.groundT = 0.2; this.camYaw = P.yaw;
    if (P.caughtNow) {
      if (this.chapter === 1) {
        this.caught++; this.updateHud(); if (this.lostToFox) this.foxObj();
        if (this.caught >= 5) { this.endHunt(); return; }
        const alive = this.voles.filter(v => v.alive).length;
        if (alive < 4) this.spawnVoles(4 - alive + 1, CLEAR, 1);
      } else if (this.chapter === 2) {
        P.carrying = true;
        ui.hud.obj('Take it back to the nest');
        this.prompt('Fly it home and land on the nest branch. Keep low and out of the open', 5000);
      }
    }
    this.prompt(this.chapter === 2 && P.carrying ? null : '<kbd>W</kbd> to take off', 2000);
  }

  endHunt() {
    this.state = 'cine';
    ui.hud.prompt(null);
    if (this.lostToFox === 0) this.addScore(1200, this.player.pos.clone().add(V(0, 1.6, 0)), 'the fox went hungry');
    ui.hud.alert('Five', false, 2000); audio.swell(); audio.hoot();
    this.later(2.6, async () => { await ui.fade(true); await this.start(2); ui.fade(false); });
  }

  // ---------- the fox ----------
  foxUpdate(dt, t) {
    const F = this.fox;
    if (F.mode === 'off') return;
    F.t += dt;
    const alive = this.voles.filter(v => v.alive);
    if (!F.target || !F.target.alive) { F.target = null; if (F.mode !== 'eat' && F.mode !== 'pounce') F.mode = 'trot'; }
    let speed = 0, crouch = 0, sniff = 0, pounce = 0;
    if (F.mode === 'trot') {
      if (!F.target && alive.length) F.target = alive.reduce((a, b) => (a.pos.distanceTo(F.pos) < b.pos.distanceTo(F.pos) ? a : b));
      if (F.target) {
        const d = F.target.pos.clone().sub(F.pos); d.y = 0;
        const len = d.length();
        F.yaw = angleDamp(F.yaw, Math.atan2(-d.x, -d.z), 3, dt);
        speed = len > 2.8 ? 2.6 : 0;
        if (len <= 2.8) { F.mode = 'listen'; F.t = 0; if (!this.toldFox) { this.toldFox = true; ui.hud.alert('A fox is hunting your voles', true, 2400); this.prompt('It listens too. Get the vole before it pounces', 4500); } }
      }
      sniff = 0.4;
    } else if (F.mode === 'listen') {
      crouch = 0.6; F.look = Math.sin(F.t * 3) * 0.3;
      const d = F.target.pos.clone().sub(F.pos); F.yaw = angleDamp(F.yaw, Math.atan2(-d.x, -d.z), 4, dt);
      if (F.t > 2.6) { F.mode = 'pounce'; F.t = 0; F.from.copy(F.pos); F.to = F.target.pos.clone(); audio.whoosh(); }
    } else if (F.mode === 'pounce') {
      const k = Math.min(1, F.t / 0.85);
      F.pos.lerpVectors(F.from, F.to, k); F.hop = Math.sin(k * Math.PI) * 1.8;
      pounce = 1 - k * 0.5; crouch = k > 0.85 ? 1 : 0;
      if (k >= 1) {
        F.hop = 0;
        this.snowFx.emit(F.pos.clone().add(V(0, 0.3, 0)), 30, 2.5, 1, 0.28, undefined, 1.5, V(0, 1.5, 0));
        const v = F.target;
        if (v && v.alive && Math.hypot(v.pos.x - F.pos.x, v.pos.z - F.pos.z) < 1.3 && Math.random() < 0.6) {
          v.alive = false; this.lostToFox++;
          ui.hud.alert(`The fox got one · ${this.lostToFox} of ${FOX_LIMIT}`, true, 1800);
          this.foxObj();
          if (this.lostToFox >= FOX_LIMIT && this.state === 'play') { this.state = 'fail'; this.onFail?.('The fox emptied the meadow first. Strike sooner, and go for the vole it is listening to.', 'Out-hunted'); }
          F.mode = 'eat'; F.t = 0;
          const n = this.voles.filter(x => x.alive).length;
          if (n < 4) this.spawnVoles(5 - n, CLEAR, 1);
        } else { F.mode = 'trot'; F.t = 0; F.target = null; if (v && v.alive) { v.frozen = 2; v.dir += Math.PI; } }
      }
    } else if (F.mode === 'eat') {
      crouch = 0.9; sniff = 1;
      if (F.t > 6) { F.mode = 'trot'; F.t = 0; F.target = null; }
    }
    if (speed > 0) { F.pos.x -= Math.sin(F.yaw) * speed * dt; F.pos.z -= Math.cos(F.yaw) * speed * dt; }
    F.k = damp(F.k, speed / 2.6, 6, dt);
    F.ph += dt * (2 + F.k * 9);
    F.pos.y = H(F.pos.x, F.pos.z);
    F.obj.position.set(F.pos.x, F.pos.y + F.hop, F.pos.z);
    F.obj.rotation.set(F.mode === 'pounce' ? (F.t / 0.85 < 0.5 ? -0.5 : 0.6) : 0, F.yaw, 0);
    quadPose(F.bones, F.ph, F.k, t, { crouch, sniff, pounce });
    if (F.bones.head) F.bones.head.rotation.z = F.look ?? 0;
    if (F.k > 0.3 && Math.random() < dt * 8) this.puffs.emit(F.pos.clone().add(V(0, 0.1, 0)), 1, 0.5, 0.6, 0.18);
  }

  foxObj() { if (this.chapter === 1) ui.hud.obj(`Catch five voles · the fox has ${this.lostToFox}`); }

  // ---------- chapter III: the nest ----------
  nestUpdate(dt, t) {
    const P = this.player;
    if (this.state === 'play') {
      this.hunger = Math.max(0, this.hunger - dt / 85);
      if (this.hunger < 0.3 && !this.toldHungry) { this.toldHungry = true; ui.hud.alert('The owlets are starving', true, 2400); }
      if (this.hunger <= 0) { this.state = 'fail'; this.onFail?.('Two hungry owlets can\'t last a storm. Find the voles faster, and listen for the nest to get home.', 'The nest went hungry'); }
    }
    // the spark points the way: home with food, out to the glades without
    if (P.carrying) this.spark.goTo(this.perches[0].p.clone().add(V(0, 2.4, 0)));
    else {
      const areas = [CLEAR, ...GLADES].filter(a => this.voles.some(v => v.alive && v.area === a));
      if (areas.length) { const a = areas.reduce((x, y) => (Math.hypot(x.x - P.pos.x, x.z - P.pos.z) < Math.hypot(y.x - P.pos.x, y.z - P.pos.z) ? x : y)); this.spark.goTo(V(a.x, H(a.x, a.z) + 7, a.z)); }
    }
    this.owlets.forEach((o, i) => {
      const near = P.pos.distanceTo(this.holeAt) < 30;
      o.beg = damp(o.beg, near || this.hunger < 0.4 ? 1 : 0.2, 3, dt);
      const bob = Math.abs(Math.sin(t * 7 + o.seed)) * 0.06 * o.beg;
      o.obj.position.y = this.holeAt.y - 0.62 + bob + o.fed * 0.1;
      const d = P.pos.clone().sub(o.obj.position);
      owlPose(o.bones, t + o.seed, { turn: clamp(wrap(Math.atan2(-d.x, -d.z)), -1.6, 1.6) * o.beg, tilt: Math.sin(t * 2.3 + o.seed) * 0.35, look: -0.2 * o.beg });
      o.obj.rotation.y = 0;
    });
    const fb = this.perches[0];
    if (P.carrying && P.mode === 'fly' && P.pos.distanceTo(fb.p) < 3.2) this.landOn(fb);
  }
  feed() {
    const P = this.player;
    P.carrying = false; this.fed++;
    this.hunger = Math.min(1, this.hunger + 0.5);
    this.owlets[(this.fed - 1) % 2].fed = Math.min(1, this.owlets[(this.fed - 1) % 2].fed + 0.5);
    this.addScore(1500, P.pos.clone().add(V(0, 1.2, 0)), 'fed');
    if (this.hunger > 0.7 && this.fed > 0) this.addScore(400, P.pos.clone().add(V(0, 1.7, 0)), 'on time');
    audio.owlet(0, 1.3); setTimeout(() => audio.owlet(0.3, 1), 250);
    audio.chime(587);
    this.updateHud();
    if (this.fed >= 3) { this.finale(); return; }
    ui.hud.alert(`Fed · ${this.fed} of 3`, false, 2000);
    ui.hud.obj('Find more voles. Listen in the glades');
    const alive = this.voles.filter(v => v.alive).length;
    if (alive < 5) { this.spawnVoles(2, GLADES[this.fed % 2], 2); this.spawnVoles(2, CLEAR, 2); }
  }

  // ---------- the eagle-owl ----------
  eagleUpdate(dt, t) {
    const E = this.eagle, P = this.player;
    if (E.mode === 'off') return;
    E.t += dt; E.cd -= dt;
    let want, flap = 0.3;
    const exposed = P.mode === 'fly' && P.carrying && this.state === 'play';
    if (E.mode === 'patrol') {
      const a = E.t * 0.16;
      want = V(Math.cos(a) * 55, 30 + Math.sin(E.t * 0.4) * 3, Math.sin(a) * 55 + 10);
      if (exposed && E.cd <= 0 && E.pos.distanceTo(P.pos) < 60) {
        E.mode = 'stalk'; E.t = 0;
        ui.hud.alert('An eagle-owl has seen you', true, 2400); audio.alert();
        if (!this.toldEagle) { this.toldEagle = true; this.prompt('It wants your vole. Land on a branch to hide, or turn hard when it hoots', 6000); }
      }
    } else if (E.mode === 'stalk') {
      want = P.pos.clone().add(V(Math.sin(P.yaw) * 10, 9, Math.cos(P.yaw) * 10));
      flap = 0.8;
      if (!exposed) { E.mode = 'patrol'; E.cd = 8; E.t = 0; if (P.mode === 'perch') ui.hud.alert('Hidden', false, 1400); }
      else if (E.t > 4) {
        E.mode = 'dive'; E.t = 0; E.from.copy(E.pos); E.aim.copy(P.pos).addScaledVector(P.vel, 1.3);
        const rel = E.pos.clone().sub(this.camera.position).normalize();
        audio.bigHoot(clamp(rel.dot(V(Math.cos(this.camYawFor()), 0, -Math.sin(this.camYawFor()))), -1, 1) * 0.8, 1);
        this.engine.grade.uniforms.uFlash.value = 0.15;
      }
    } else if (E.mode === 'dive') {
      const k = Math.min(1, E.t / 1.35);
      E.pos.lerpVectors(E.from, E.aim, ease.io(k));
      flap = 0;
      if (k >= 1) {
        if (P.carrying && P.mode === 'fly' && E.pos.distanceTo(P.pos) < 3.2) {
          P.carrying = false; this.hurt(0.25);
          ui.hud.alert('It took your vole', true, 2200);
          this.feathers.emit(P.pos.clone(), 30, 3, 2, 0.25);
          ui.hud.obj('Find another vole');
          this.spawnVoles(1, [CLEAR, ...GLADES][(Math.random() * 3) | 0], 2);
        } else if (P.carrying) { this.dodged++; this.addScore(600, P.pos.clone().add(V(0, 1.4, 0)), 'dodged'); audio.whoosh(); }
        E.mode = 'recover'; E.t = 0; E.cd = 14;
      }
    } else if (E.mode === 'recover') {
      want = E.pos.clone().add(V(0, 8, 0)).addScaledVector(E.vel.clone().setY(0).normalize(), 10);
      flap = 1;
      if (E.t > 3) { E.mode = 'patrol'; E.t = 0; }
    }
    if (want) {
      const d = want.sub(E.pos), len = d.length();
      const sp = E.mode === 'stalk' ? Math.max(11, P.speed + 2) : 9;
      E.vel.lerp(d.multiplyScalar(Math.min(sp, len * 2) / Math.max(len, 1e-3)), 1 - Math.exp(-2.5 * dt));
      E.pos.addScaledVector(E.vel, dt);
    } else E.vel.copy(E.aim).sub(E.from).multiplyScalar(1 / 1.35);
    E.pos.y = Math.max(E.pos.y, H(E.pos.x, E.pos.z) + 2);
    if (E.vel.lengthSq() > 0.1) E.yaw = angleDamp(E.yaw, Math.atan2(-E.vel.x, -E.vel.z), 3, dt);
    E.flapPh += dt * (3 + flap * 8);
    E.holder.rotation.x = -1.25;
    E.obj.position.copy(E.pos); E.obj.rotation.set(E.mode === 'dive' ? -0.5 : 0, E.yaw, 0, 'YXZ');
    owlPose(E.bones, t, { fly: 1, talons: E.mode === 'dive' ? sstep(0.4, 0.9, E.t / 1.35) : 0 });
    wingPose(E.wings, { open: 1, ph: E.flapPh, amp: 0.1 + flap * 0.6, strike: E.mode === 'dive' ? 0.7 : 0 });
  }

  // ---------- perches ----------
  perchRings(dt, t) {
    const P = this.player;
    let goal = null;
    if (this.chapter === 0 && this.target < ROUTE.length && !this.mothHunt && this.parent.t >= 1) goal = this.perches[ROUTE[this.target]];
    if (this.chapter === 2 && P.carrying) goal = this.perches[0];
    for (const pc of this.perches) {
      const d = pc.p.distanceTo(P.pos);
      let a = 0;
      if (pc === goal) a = 0.75 + Math.sin(t * 4) * 0.2;
      else if (pc === this.nearPerch && P.mode === 'fly') a = 0.6;
      else if (d < 22 && P.mode === 'fly') a = 0.12 * (1 - d / 22);
      if (P.mode === 'perch' && pc === P.perch) a = 0;
      pc.ring.material.opacity = damp(pc.ring.material.opacity, a, 6, dt);
      pc.ring.visible = pc.ring.material.opacity > 0.01;
      if (pc.ring.visible) pc.ring.scale.setScalar(pc === goal ? 1 + Math.sin(t * 4) * 0.08 : 1);
    }
  }

  // ---------- the end ----------
  async finale() {
    if (this.state !== 'play') return;
    this.state = 'final';
    ui.cine(true); ui.hud.prompt(null); ui.hud.meter2(null);
    this.addScore(2000, this.player.pos.clone().add(V(0, 1, 0)), 'the nest is fed');
    if (this.dodged) this.addScore(this.dodged * 150, this.player.pos.clone().add(V(0, 1.4, 0)), 'kept it');
    this.eagle.mode = 'off'; this.eagle.obj.visible = false;
    audio.swell();
    this.later(2.2, async () => {
      await ui.fade(true);
      this.chapter = 3;
      this.setMood('dawn');
      this.voles.forEach(v => v.alive = false); this.mark.visible = false;
      this.owlets.forEach(o => { o.fed = 1; });
      this.perchOn(this.perches[0], true);
      this.player.yaw = Math.PI;
      this.finaleT = 0; this.camYaw = Math.PI * 0.6;
      ui.fade(false);
      await ui.card('', 'Spring', 'By the thaw the owlets flew. The wood had taught all three of you the same thing: the quiet ones hear everything.');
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
    if (this.chapter === 3) {
      this.finaleT = (this.finaleT ?? 0) + dt;
      this.camYaw += dt * 0.1;
      const k = Math.min(1, this.finaleT / 9), dist = 4 + k * 7;
      const c = P.pos.clone().add(V(0, 0.8, 0));
      const want = c.clone().add(V(Math.sin(this.camYaw) * dist, 1 + k * 4, Math.cos(this.camYaw) * dist));
      this.camera.position.lerp(want, 1 - Math.exp(-2 * dt));
      this.camLook.lerp(c, 1 - Math.exp(-4 * dt));
      this.camera.lookAt(this.camLook);
      this.owlets.forEach(o => owlPose(o.bones, shared.uTime.value + o.seed, { tilt: Math.sin(shared.uTime.value + o.seed) * 0.3 }));
      return;
    }
    const flying = ['fly', 'strike', 'land'].includes(P.mode);
    let want, look;
    if (flying) {
      const yaw = P.mode === 'strike' ? angleDamp(this.camYawF ?? P.yaw, P.yaw, 2, dt) : P.yaw;
      this.camYawF = angleDamp(this.camYawF ?? yaw, yaw, 3.5, dt);
      const dist = 4.6 + clamp(P.speed - 8, 0, 8) * 0.12;
      const back = V(Math.sin(this.camYawF), 0, Math.cos(this.camYawF));
      want = P.pos.clone().addScaledVector(back, dist).add(V(0, 1.4 - P.pitch * 1.8, 0));
      look = P.pos.clone().addScaledVector(back, -5).add(V(0, P.pitch * 3, 0));
      if (P.mode === 'strike') look.lerp(P.strike.to, 0.5);
      this.camYaw = this.camYawF;
    } else {
      this.camYawF = this.camYaw;
      // on a limb the trunk is right behind you: sit a little closer and higher, and the bark fades where the camera brushes it
      const onLimb = P.mode === 'perch' && P.perch?.kind === 'limb';
      const dist = P.mode === 'mantle' ? 3 : onLimb ? 3.1 : 3.6, pitch = 0.22 + this.camPitch + (onLimb ? 0.12 : 0);
      want = P.pos.clone().add(V(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch) + 0.2, Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(dist));
      look = P.pos.clone().add(V(-Math.sin(this.camYaw) * 2.5, 0.35, -Math.cos(this.camYaw) * 2.5));
      if (this.listenK > 0.3 && this.lockV) look.lerp(this.lockV.est, 0.15 * this.listenK);
    }
    want.y = Math.max(want.y, H(want.x, want.z) + 0.6);
    this.camera.position.lerp(want, 1 - Math.exp(-(flying ? 5 : 7) * dt));
    this.camLook.lerp(look, 1 - Math.exp(-8 * dt));
    this.camera.lookAt(this.camLook);
    const fov = 60 + (flying ? clamp(P.speed - 7, 0, 9) * 1.1 : 0) - this.listenK * 6;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }

  attract(dt, t) {
    const a = t * 0.03;
    this.camera.position.set(Math.sin(a) * 30, 16, 40 + Math.cos(a) * 30);
    this.camera.lookAt(0, 6, 20);
  }
}

// ---------- small helpers ----------
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
function bez(a, b, c, d, t) {
  const u = 1 - t;
  return V().addScaledVector(a, u * u * u).addScaledVector(b, 3 * u * u * t).addScaledVector(c, 3 * u * t * t).addScaledVector(d, t * t * t);
}

// raposa-do-campo (kit-fauna): low and long, a big brush of a tail
const foxRig = quadRig({
  hips: [0.33, 0.18], chest: [0.35, -0.18], neck: [0.4, -0.3], head: [0.44, -0.38],
  tail: [0.3, 0.26], tail2: [0.24, 0.38],
  legX: 0.04, belly: 0.25, knee: 0.12, front: -0.2, back: 0.18,
  headCut: -0.33, neckCut: -0.26, tailCut: 0.26,
});

// ---------- the night sky ----------
function nightSky(fogColor) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uZen: { value: new THREE.Color('#060b1d') }, uHor: { value: new THREE.Color('#28385f') }, uFog: { value: fogColor },
      uMoon: { value: new THREE.Vector3(0, 0.4, -1).normalize() }, uMoonK: { value: 1 }, uDawn: { value: 0 }, uCloud: { value: 0.3 }, uTime: shared.uTime,
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform vec3 uZen, uHor, uFog, uMoon; uniform float uMoonK, uDawn, uCloud, uTime; varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += n(p) * a; p *= 2.03; a *= 0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir);
        float y = max(d.y, 0.0);
        vec3 col = mix(uHor, uZen, pow(y, 0.55));
        float m = max(dot(d, uMoon), 0.0);
        col += vec3(0.55, 0.62, 0.85) * (pow(m, 12.0) * 0.25 + pow(m, 90.0) * 0.5) * uMoonK;
        // dawn: the warm band low in the east
        col = mix(col, mix(vec3(1.0, 0.72, 0.52), uZen, pow(y, 0.4)), uDawn * (0.55 + 0.45 * pow(m, 3.0)) * (1.0 - y));
        // clouds drawn on a flat ceiling, lit from the moon side
        vec2 cp = d.xz / (d.y + 0.25) * 1.4 + vec2(uTime * 0.012, uTime * 0.004);
        float c = smoothstep(0.42, 0.78, fbm(cp)) * uCloud * smoothstep(0.0, 0.25, d.y);
        vec3 cc = mix(uHor * 1.25, uHor * 0.6 + vec3(0.25, 0.27, 0.32) * uMoonK * pow(m, 4.0), 0.5);
        col = mix(col, cc, c * 0.85);
        // the bottom matches the fog so the hills fade into it
        col = mix(uFog, col, smoothstep(-0.02, 0.18, d.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const s = new THREE.Mesh(new THREE.SphereGeometry(880, 32, 16), m);
  s.renderOrder = -10; s.frustumCulled = false;
  return s;
}

function moonTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 60, 128, 128, 128);
  gr.addColorStop(0, 'rgba(255,255,255,0.0)'); gr.addColorStop(0.75, 'rgba(210,222,255,0.08)'); gr.addColorStop(1, 'rgba(210,222,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  g.beginPath(); g.arc(128, 128, 70, 0, Math.PI * 2); g.fillStyle = '#f3f1e8'; g.fill();
  g.save(); g.clip();
  const R = rng(9);
  for (let i = 0; i < 14; i++) {
    const x = 70 + R() * 116, y = 70 + R() * 116, r = 6 + R() * 22;
    const m = g.createRadialGradient(x, y, 0, x, y, r);
    m.addColorStop(0, 'rgba(150,150,165,0.42)'); m.addColorStop(1, 'rgba(150,150,165,0)');
    g.fillStyle = m; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const sh = g.createRadialGradient(150, 110, 30, 128, 128, 74);
  sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(60,70,110,0.35)');
  g.fillStyle = sh; g.fillRect(0, 0, 256, 256);
  g.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// snow with a sparkle that moves as you do
function snowMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  m.userData.uGlint = { value: 1 };
  m.onBeforeCompile = sh => {
    sh.uniforms.uGlint = m.userData.uGlint;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos; uniform float uGlint;\nfloat gh(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 vd = normalize(cameraPosition - vWPos);
          vec3 cell = floor(vWPos * 22.0);
          float s = gh(cell + floor(vd * 7.0) * 17.0);
          float dist = length(cameraPosition - vWPos);
          float sp = step(0.985, s) * smoothstep(30.0, 3.0, dist);
          totalEmissiveRadiance += vec3(0.85, 0.9, 1.0) * sp * uGlint * 1.6;
        }`);
  };
  return m;
}

// a cylinder from a to b, tapering ra to rb
function limb(a, b, ra, rb, seg = 6) {
  const d = b.clone().sub(a), len = d.length();
  const g = new THREE.CylinderGeometry(rb, ra, len, seg, 1);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize()));
  g.translate(a.x, a.y, a.z);
  return ni(g);
}
function paintSnow(g, bark, snow, up = 0.45) {
  g.computeVertexNormals();
  const n = g.attributes.normal, col = new Float32Array(n.count * 3), c = new THREE.Color();
  for (let i = 0; i < n.count; i += 3) {
    const ny = (n.getY(i) + n.getY(i + 1) + n.getY(i + 2)) / 3;
    c.copy(ny > up ? snow : bark);
    if (ny <= up) c.offsetHSL(0, 0, (Math.random() - 0.5) * 0.04);
    for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// a big bare winter oak, with one long limb at o.y pointing along o.a
function oakGeometry(seed, o) {
  const R = rng(seed), parts = [];
  const lean = V((R() - 0.5) * 0.6, o.h, (R() - 0.5) * 0.6);
  const top = lean.clone();
  parts.push(limb(V(0, -0.5, 0), top.clone().multiplyScalar(0.62), 0.85, 0.5, 8));
  // roots flaring into the snow
  for (let i = 0; i < 5; i++) { const a = i * 1.26 + R(); parts.push(limb(V(0, 0.9, 0), V(Math.cos(a) * 1.5, -0.2, Math.sin(a) * 1.5), 0.42, 0.1, 5)); }
  const fork = top.clone().multiplyScalar(0.62);
  const grow = (p, dir, len, r, depth) => {
    const e = p.clone().addScaledVector(dir, len);
    parts.push(limb(p, e, r, r * 0.62, depth > 1 ? 6 : 4));
    if (depth <= 0) return;
    const n = depth > 1 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const d2 = dir.clone().add(V((R() - 0.5) * 1.2, 0.2 + R() * 0.5, (R() - 0.5) * 1.2)).normalize();
      grow(e, d2, len * (0.55 + R() * 0.2), r * 0.6, depth - 1);
    }
  };
  for (let i = 0; i < 4; i++) {
    const a = i * 1.57 + R() * 0.8, out = 0.6 + R() * 0.4;
    grow(fork, V(Math.cos(a) * out, 1, Math.sin(a) * out).normalize(), o.h * 0.3, 0.38, 2);
  }
  // the landing limb: level, so you can sit on it
  const dir = V(Math.sin(o.a), 0, Math.cos(o.a));
  const base = V(0, o.y - 0.25, 0), end = base.clone().addScaledVector(dir, o.len).add(V(0, 0.3, 0));
  parts.push(limb(base, end, 0.3, 0.12, 6));
  const twig = end.clone().addScaledVector(dir, 0.9).add(V(0, 0.55, 0));
  parts.push(limb(end, twig, 0.12, 0.04, 4));
  const g = mergeGeometries(parts.map(p => { p.deleteAttribute('uv'); return p; }));
  return paintSnow(g, new THREE.Color('#4a4038'), new THREE.Color('#e9eef7'), 0.5);
}

// a snow-laden spruce, one unit tall
function spruceGeometry(seed) {
  const R = rng(seed), parts = [];
  parts.push(limb(V(0, -0.05, 0), V(0, 0.4, 0), 0.03, 0.02, 5));
  const tiers = 7;
  for (let i = 0; i < tiers; i++) {
    const k = i / (tiers - 1);
    const y0 = 0.1 + k * 0.72, r = lerp(0.27, 0.06, Math.pow(k, 0.9)), h = lerp(0.26, 0.2, k);
    const c = new THREE.ConeGeometry(r, h, 8, 1, true);
    const p = c.attributes.position;
    for (let j = 0; j < p.count; j++) {
      if (p.getY(j) < 0) { const f = 1 + (R() - 0.5) * 0.25; p.setX(j, p.getX(j) * f); p.setZ(j, p.getZ(j) * f); p.setY(j, p.getY(j) - R() * 0.03); }
    }
    c.translate(0, y0 + h / 2, 0); c.rotateY(R() * 6.28);
    parts.push(ni(c));
    // the underside, dark, so you don't see through the skirt
    const u = new THREE.CircleGeometry(r * 0.96, 8); u.rotateX(Math.PI / 2); u.translate(0, y0 + 0.01, 0); parts.push(ni(u));
  }
  const tip = new THREE.ConeGeometry(0.03, 0.12, 5); tip.translate(0, 0.96, 0); parts.push(ni(tip));
  const g = mergeGeometries(parts.map(p => { if (p.attributes.uv) p.deleteAttribute('uv'); return p; }));
  g.computeVertexNormals();
  // needles dark green, snow on the upper half of each tier's top
  const n = g.attributes.normal, pos = g.attributes.position, col = new Float32Array(n.count * 3), cc = new THREE.Color();
  const green = new THREE.Color('#1d3a30'), deep = new THREE.Color('#0f1f1a'), snow = new THREE.Color('#eef3fb'), bark = new THREE.Color('#3b2d25');
  for (let i = 0; i < n.count; i += 3) {
    const ny = (n.getY(i) + n.getY(i + 1) + n.getY(i + 2)) / 3, y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const r = Math.hypot(pos.getX(i), pos.getZ(i));
    if (y < 0.1 && r < 0.05) cc.copy(bark);
    else if (ny < -0.5) cc.copy(deep);
    else if (ny > 0.35 && R() < 0.85) cc.copy(snow).offsetHSL(0, 0, -R() * 0.05);
    else cc.copy(green).offsetHSL(0, 0, (R() - 0.5) * 0.05);
    for (let k = 0; k < 3; k++) col.set([cc.r, cc.g, cc.b], (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// ---------- wings ----------
// The kit's owl sits with its wings folded, so flight gets a pair of its own:
// barred brown on top, pale buff underneath, fingered primaries at the tip.
let _barTex = null;
function barTexture(top) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = top ? '#4f3a2b' : '#d8c6a4'; g.fillRect(0, 0, 64, 256);
  for (let i = 0; i < 9; i++) {
    const y = 10 + i * 28;
    g.fillStyle = top ? 'rgba(160,122,84,0.55)' : 'rgba(92,66,46,0.45)';
    g.fillRect(0, y, 64, top ? 9 : 6);
  }
  g.fillStyle = top ? 'rgba(25,18,14,0.35)' : 'rgba(255,250,240,0.25)'; g.fillRect(0, 0, 64, 18);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function wingShapes() {
  // drawn in x (out from the body) and y (forward is +y), flattened onto the ground plane later
  const inner = new THREE.Shape();
  inner.moveTo(0, 0.08); inner.bezierCurveTo(0.2, 0.13, 0.4, 0.13, 0.52, 0.11);
  inner.lineTo(0.52, -0.3); inner.bezierCurveTo(0.35, -0.36, 0.15, -0.34, 0, -0.26); inner.closePath();
  const outer = new THREE.Shape();
  outer.moveTo(0, 0.11); outer.bezierCurveTo(0.22, 0.12, 0.42, 0.06, 0.6, -0.04);
  // five fingers on the trailing edge
  const tips = [[0.62, -0.1], [0.56, -0.22], [0.47, -0.3], [0.36, -0.34], [0.22, -0.34]];
  let prev = [0.6, -0.04];
  tips.forEach(([x, y], i) => { outer.quadraticCurveTo(x + 0.03, (prev[1] + y) / 2, x, y); const nx = x - 0.05, ny = y + 0.06; outer.lineTo(nx, ny); prev = [nx, ny]; });
  outer.lineTo(0, -0.3); outer.closePath();
  const mk = s => { const g = new THREE.ShapeGeometry(s, 10); g.rotateX(-Math.PI / 2); return g; };
  return { inner: mk(inner), outer: mk(outer) };
}
// an owl with its own bones and code-made wings; the granary borrows it too
export async function owlActor(S, len, tint, k, shadow = true, rim = '#dbe4ff') {
  const A = await instance('murucututu', { length: len, roughness: 0.75, clearcoat: 0.08, sheen: 0.6, shadow, material: m => {
    if (m.name.includes('madeira')) { m.visible = false; return; }
    if (tint && !['olho', 'amarelo_ouro', 'bico_claro'].includes(m.name)) m.color.lerp(new THREE.Color(tint), k);
    if (m.name === 'amarelo_ouro') { m.emissive = new THREE.Color(tint === '#e6dccb' ? '#6b5a20' : '#ffb000'); m.emissiveIntensity = tint === '#e6dccb' ? 0.2 : 0.5; }
    addRim(m, rim, 0.45);
  } });
  const rig = autoRig(A.root, owlRig);
  A.root.traverse(o => { if (o.isMesh && o.material?.name?.includes('madeira')) o.visible = false; });
  const obj = new THREE.Group(), holder = new THREE.Group(); holder.add(A.obj); obj.add(holder); S.add(obj);
  const wings = makeWings(len, tint, k);
  wings.holder = holder; obj.add(wings.group);
  return { obj, holder, bones: rig.bones, wings };
}

function makeWings(len, tint, k) {
  const shapes = wingShapes();
  const topMat = new THREE.MeshStandardMaterial({ map: barTexture(true), roughness: 0.8, side: THREE.FrontSide });
  const botMat = new THREE.MeshStandardMaterial({ map: barTexture(false), roughness: 0.85, side: THREE.BackSide });
  if (tint) { topMat.color.set('#ffffff').lerp(new THREE.Color(tint), k * 0.8); botMat.color.set('#ffffff').lerp(new THREE.Color(tint), k * 0.5); }
  addRim(topMat, '#dbe4ff', 0.35); addRim(botMat, '#dbe4ff', 0.2);
  const group = new THREE.Group();
  const side = s => {
    const arm = new THREE.Group(), hand = new THREE.Group();
    arm.add(new THREE.Mesh(shapes.inner, topMat), new THREE.Mesh(shapes.inner, botMat));
    hand.add(new THREE.Mesh(shapes.outer, topMat), new THREE.Mesh(shapes.outer, botMat));
    hand.position.x = 0.5; arm.add(hand);
    arm.position.x = s * 0.09; arm.scale.set(s, 1, 1);
    arm.children.forEach(m => { if (m.isMesh) m.castShadow = true; });
    group.add(arm);
    return { arm, hand, s };
  };
  const L = side(-1), R = side(1);
  group.scale.setScalar(len);
  group.visible = false;
  return { group, L, R, len, shoulder: V(0, 0.09, -0.02) };
}
// open 0..1 folded to spread, ph flap phase, amp flap size, flare braking, strike swept back, mantle draped down
export function wingPose(w, o) {
  const open = o.open ?? 0;
  w.group.visible = open > 0.04;
  if (!w.group.visible) return;
  const hx = w.holder ? w.holder.rotation.x : -1.25;
  w.group.position.copy(w.shoulder).multiplyScalar(w.len).applyAxisAngle(V(1, 0, 0), hx);
  const ph = o.ph ?? 0, amp = o.amp ?? 0, flare = o.flare ?? 0, strike = o.strike ?? 0, mantle = o.mantle ?? 0;
  for (const S of [w.L, w.R]) {
    const up = Math.sin(ph) * amp * 0.85 + 0.12 - mantle * 0.55 + strike * 0.7;
    S.arm.rotation.set(-flare * 0.45, S.s * (strike * 0.6 - flare * 0.15), S.s * up, 'XYZ');
    S.hand.rotation.set(0, S.s * (-0.25 * (1 - open) + strike * 0.5 + (Math.cos(ph) * amp * 0.25)), S.s * (Math.sin(ph - 0.7) * amp * 0.55 - mantle * 0.3), 'XYZ');
    S.arm.scale.x = S.s * (0.3 + 0.7 * open);
  }
}

function crowWingGeo() {
  if (crowWingGeo.g) return crowWingGeo.g;
  const s = new THREE.Shape();
  s.moveTo(0, 0.04); s.bezierCurveTo(0.12, 0.06, 0.26, 0.02, 0.34, -0.06);
  s.lineTo(0.3, -0.1); s.lineTo(0.27, -0.08); s.lineTo(0.23, -0.12); s.lineTo(0.18, -0.1); s.bezierCurveTo(0.1, -0.12, 0.04, -0.1, 0, -0.08); s.closePath();
  const g = new THREE.ShapeGeometry(s, 6); g.rotateX(-Math.PI / 2);
  crowWingGeo.g = g; return g;
}
function crowWingMat() {
  if (crowWingMat.m) return crowWingMat.m;
  crowWingMat.m = addRim(new THREE.MeshStandardMaterial({ color: '#16171d', roughness: 0.55, side: THREE.DoubleSide }), '#9fb3ff', 0.35);
  return crowWingMat.m;
}
function mothGeometry() {
  const p = new Float32Array([
    0, 0, 0.03, 0.12, 0.07, -0.01, 0.1, 0.02, 0.06,
    0, 0, 0.03, -0.1, 0.02, 0.06, -0.12, 0.07, -0.01,
    0, 0, -0.03, 0.12, 0.07, -0.01, 0, 0, 0.03,
    0, 0, -0.03, 0, 0, 0.03, -0.12, 0.07, -0.01,
  ]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.computeVertexNormals();
  return g;
}

// ---------- falling snow, wrapped round the camera ----------
class Snowfall {
  constructor(count, range = 34) {
    this.range = range; this.off = V(); this.wind = V(); this.amount = 0; this.k = 0;
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(count * 3), s = new Float32Array(count);
    for (let i = 0; i < count; i++) { p[i * 3] = (Math.random() - 0.5) * range * 2; p[i * 3 + 1] = (Math.random() - 0.5) * range; p[i * 3 + 2] = (Math.random() - 0.5) * range * 2; s[i] = Math.random(); }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(s, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uTime: shared.uTime, uCam: { value: V() }, uOff: { value: V() }, uRange: { value: range }, uMap: { value: glowTexture() }, uAmt: { value: 0 } },
      vertexShader: `uniform float uTime, uRange, uAmt; uniform vec3 uCam, uOff; attribute float aSeed; varying float vA;
        void main(){
          vec3 p = position + uOff * (0.75 + aSeed * 0.5) + vec3(sin(uTime * 1.3 + aSeed * 40.0), 0.0, cos(uTime * 1.1 + aSeed * 30.0)) * 0.35;
          vec3 r = vec3(uRange * 2.0, uRange, uRange * 2.0);
          p = mod(p - uCam + r * 0.5, r) - r * 0.5 + uCam;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          vA = smoothstep(uRange * 0.95, uRange * 0.35, d) * smoothstep(0.3, 1.5, d) * step(aSeed, uAmt) * (0.45 + aSeed * 0.55);
          gl_PointSize = (9.0 + aSeed * 16.0) / d * 10.0;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform sampler2D uMap; varying float vA; void main(){ float a = texture2D(uMap, gl_PointCoord).a * vA * 0.9; gl_FragColor = vec4(vec3(0.93, 0.95, 1.0), a); }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }
  set(amount, wind) { this.amount = amount; this.wind.copy(wind); }
  setWind(w) { this.wind.copy(w); }
  update(cam, dt) {
    this.k = damp(this.k, this.amount, 1.5, dt);
    this.mat.uniforms.uAmt.value = this.k;
    this.points.visible = this.k > 0.01;
    const fall = 1.6 + this.k * 1.4;
    this.off.x += this.wind.x * 2 * dt; this.off.y += (this.wind.y - fall) * dt; this.off.z += this.wind.z * 2 * dt;
    this.mat.uniforms.uOff.value.copy(this.off);
    this.mat.uniforms.uCam.value.copy(cam.position);
  }
}
