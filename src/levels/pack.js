import * as THREE from 'three';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, quadRig, quadPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addSway, addNearFade, addGroundDetail, shared, glowTexture } from '../core/util.js';
import { Motes, Bursts, skyDome } from '../world/underwater.js';
import { Spark } from '../world/spark.js';
import { trunkGeometry, leafClump, palmTree } from './canopy.js';

export const meta = {
  id: 'dog', num: 12, name: 'Bush Dog', place: 'The Pack', move: 'Pack call', gift: 'Pack',
  text: 'Hunt as one. Read your pack, call the plays, and share every kill with the pups back at the den.',
  blurb: 'Alone you are small. Together you are a pack.',
  par: 330, scoreFor3: 24000,
  controls: [['W / S', 'Run, back off'], ['Mouse', 'Steer (click to lock)'], ['A+D', 'Turn without the mouse'], ['Shift', 'Sprint'], ['E', 'Whistle, send a dog to a burrow'], ['Q', 'Spread the pack, or close it up'], ['Space', 'Lunge']],
  grade: { lift: [0.01, 0.008, 0.0], gain: [1.03, 1.0, 0.94], sat: 1.04, contrast: 1.1, vignette: 0.44, warp: 0, bloom: [0.5, 0.6, 0.85], exposure: 1.0, tilt: 0.5 },
};

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const nz = makeNoise(41);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const AREA = 85;
const LEN = 1.0;
const DEN = V(0, 0, 0);
const LOST = [V(-38, 0, 24), V(36, 0, 30), V(44, 0, -24), V(-26, 0, -44)];
const PATCHES = [{ x: -32, z: -6, r: 8 }, { x: 10, z: -36, r: 7.5 }, { x: 32, z: 10, r: 8 }];
const COLORS = ['#c97a34', '#b86a2c', '#d08840', '#a8622a'];

// the creek bends round the den to the north
const creekZ = x => 22 + Math.sin(x * 0.045) * 7 + Math.sin(x * 0.11 + 1) * 2;
export function H(x, z) {
  let h = nz.fbm(x * 0.02, z * 0.02, 3) * 1.6 + nz.n2(x * 0.08, z * 0.08) * 0.15;
  const dc = Math.abs(z - creekZ(x));
  h = lerp(-0.9, h, sstep(1.5, 7, dc));
  // the den sits in a low bank
  h += sstep(9, 2, Math.hypot(x - DEN.x, z - DEN.z)) * 0.6;
  for (const p of PATCHES) h = lerp(h, h * 0.4 + 0.1, sstep(p.r + 4, p.r - 2, Math.hypot(x - p.x, z - p.z)));
  return h;
}
const inPatch = (x, z, pad = 0) => PATCHES.find(p => Math.hypot(x - p.x, z - p.z) < p.r + pad);

const dogRig = quadRig({ hips: [0.26, 0.26], chest: [0.26, -0.12], neck: [0.29, -0.28], head: [0.3, -0.36], tail: [0.27, 0.37], tail2: [0.22, 0.45], legX: 0.06, belly: 0.2, knee: 0.1, front: -0.18, back: 0.31, headCut: -0.3, neckCut: -0.24, tailCut: 0.36 });
const pumaRig = quadRig({ hips: [0.3, 0.12], chest: [0.32, -0.2], neck: [0.34, -0.33], head: [0.35, -0.42], tail: [0.28, 0.22], tail2: [0.12, 0.36], legX: 0.05, belly: 0.22, knee: 0.13, front: -0.28, back: 0.15, headCut: -0.37, neckCut: -0.3, tailCut: 0.22 });

export class Pack extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'scrub'; this.musicRoot = 98; this.timers = []; }

  async build(progress = () => {}) {
    this.nearU = { value: 2 }; // grass and scrub between you and the camera dissolve
    const hi = this.engine.quality === 'high';
    this.hi = hi;
    const S = this.scene, R = rng(5);
    this.fogLin = new THREE.Fog('#c8c4ae', 10, 90); S.fog = this.fogLin;
    this.hemi = new THREE.HemisphereLight('#e6e8d8', '#4a4028', 0.9); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffe0b0', 2.6); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -25; c.right = 25; c.top = 25; c.bottom = -25; c.near = 1; c.far = 200;
      this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.04;
    }
    this.fill = new THREE.PointLight('#c0d0ff', 0, 12, 1.5); S.add(this.fill);
    this.sky = skyDome('#8eb0c4', '#efe6cc'); this.sky.visible = true; S.add(this.sky);

    // ---------- ground ----------
    {
      const g = new THREE.PlaneGeometry(AREA * 2, AREA * 2, hi ? 220 : 160, hi ? 220 : 160); g.rotateX(-Math.PI / 2);
      const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
      const dry = new THREE.Color('#8a7a48'), green = new THREE.Color('#6c7a34'), red = new THREE.Color('#8a5232'), mud = new THREE.Color('#4a3a26'), lawn = new THREE.Color('#7e8c3c');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), h = H(x, z);
        p.setY(i, h);
        c.copy(dry).lerp(green, clamp(nz.n2(x * 0.05, z * 0.05) * 0.8 + 0.4, 0, 1));
        c.lerp(red, clamp(nz.n2(x * 0.13 + 7, z * 0.13) * 0.7, 0, 0.45));
        if (h < -0.2) c.lerp(mud, sstep(-0.2, -0.6, h));
        const pt = inPatch(x, z, 2); if (pt) c.lerp(lawn, sstep(pt.r + 2, pt.r - 2, Math.hypot(x - pt.x, z - pt.z)) * 0.8);
        const dd = Math.hypot(x - DEN.x, z - DEN.z); if (dd < 5) c.lerp(red, sstep(5, 2.5, dd) * 0.4);
        c.multiplyScalar(0.86 + nz.n2(x * 0.7, z * 0.7) * 0.14);
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
      const ground = new THREE.Mesh(g, addGroundDetail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), { strength: 0.2, stones: 0.3 })); ground.receiveShadow = true; S.add(ground);
      // the creek
      const wg = new THREE.PlaneGeometry(AREA * 2, 22, 120, 1); wg.rotateX(-Math.PI / 2);
      const wp = wg.attributes.position; for (let i = 0; i < wp.count; i++) wp.setZ(i, wp.getZ(i) + creekZ(wp.getX(i)));
      this.water = new THREE.Mesh(wg, new THREE.MeshPhysicalMaterial({ color: '#3c4a3a', roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.82, clearcoat: 1 }));
      this.water.position.y = -0.35; this.water.renderOrder = 2; S.add(this.water);
    }
    progress(0.15);

    // ---------- tall grass: the whole hunt happens half hidden ----------
    const D = new THREE.Object3D(), tint = new THREE.Color();
    {
      const tuft = tuftGeometry(hi ? 11 : 8);
      const gm = addNearFade(addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), 0.18, 1.3, 0.7), this.nearU);
      const n = hi ? 17000 : 10000;
      const grass = new THREE.InstancedMesh(tuft, gm, n);
      let k = 0;
      for (let tries = 0; k < n && tries < n * 4; tries++) {
        const x = (R() - 0.5) * 140, z = (R() - 0.5) * 140, y = H(x, z);
        if (y < -0.3 || inPatch(x, z, -1) || Math.hypot(x - DEN.x, z - DEN.z) < 3.2) continue;
        const near = inPatch(x, z, 3);
        const s = near ? 0.55 : 0.85 + R() * 0.6;
        D.position.set(x, y, z); D.rotation.set(0, R() * 6.28, 0); D.scale.set(1 + R() * 0.4, s * (0.9 + nz.n2(x * 0.06, z * 0.06) * 0.4), 1 + R() * 0.4); D.updateMatrix();
        grass.setMatrixAt(k, D.matrix); grass.setColorAt(k, tint.setHSL(0.13 + R() * 0.05, 0.45, 0.48 + R() * 0.25)); k++;
      }
      grass.count = k; grass.receiveShadow = true; S.add(grass);
      // short grazed grass on the clearings
      const lawn = new THREE.InstancedMesh(tuftGeometry(5), gm, hi ? 3000 : 1800);
      let kl = 0;
      for (let tries = 0; kl < lawn.count && tries < 20000; tries++) {
        const p = PATCHES[(R() * 3) | 0], a = R() * 6.28, d = Math.sqrt(R()) * (p.r + 1);
        const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
        D.position.set(x, H(x, z), z); D.rotation.set(0, R() * 6, 0); D.scale.set(0.8, 0.18 + R() * 0.12, 0.8); D.updateMatrix();
        lawn.setMatrixAt(kl, D.matrix); lawn.setColorAt(kl, tint.setHSL(0.2 + R() * 0.04, 0.42, 0.42 + R() * 0.2)); kl++;
      }
      lawn.count = kl; S.add(lawn);
    }
    progress(0.3);

    // ---------- twisted savanna trees, buriti palms on the creek, termite mounds ----------
    this.trunks = [];
    {
      const barkM = addNearFade(new THREE.MeshStandardMaterial({ color: '#4e4234', roughness: 0.95 }), this.nearU);
      const leafM = addNearFade(addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), 0.12, 0.6, 0.05), this.nearU);
      for (let i = 0; i < (hi ? 46 : 30); i++) {
        const x = (R() - 0.5) * AREA * 1.8, z = (R() - 0.5) * AREA * 1.8;
        if (inPatch(x, z, 4) || Math.hypot(x, z) < 9 || Math.abs(z - creekZ(x)) < 6) continue;
        const t = new THREE.Group(); t.position.set(x, H(x, z), z);
        let p = V(0, 0, 0), dir = V((R() - 0.5) * 0.5, 1, (R() - 0.5) * 0.5).normalize();
        const pts = [p.clone()];
        for (let s = 0; s < 4; s++) { dir.add(V((R() - 0.5) * 0.8, 0, (R() - 0.5) * 0.8)).normalize(); p = p.clone().addScaledVector(dir, 1.1 + R() * 0.6); pts.push(p); }
        const trunk = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.2, 7), barkM); trunk.castShadow = hi; t.add(trunk);
        for (let j = 0; j < 4; j++) { const l = new THREE.Mesh(leafClump(), leafM); l.position.copy(p).add(V((R() - 0.5) * 2.6, R() * 0.8, (R() - 0.5) * 2.6)); l.scale.set(2 + R(), 1.1, 2 + R()); l.castShadow = hi; t.add(l); }
        t.traverse(o => { if (o.isMesh && o.material === leafM) { o.geometry = o.geometry.clone(); const c = o.geometry.attributes.color; if (c) { const h = 0.2 + R() * 0.07; for (let q = 0; q < c.count; q++) { tint.setHSL(h, 0.36, 0.38 + R() * 0.15); c.setXYZ(q, tint.r, tint.g, tint.b); } } } });
        S.add(t); this.trunks.push({ x, z, r: 0.35 });
      }
      for (let i = 0; i < 26; i++) {
        const x = (R() - 0.5) * AREA * 1.8, z = creekZ(x) + (R() - 0.5) * 10;
        const pt = palmTree(9 + R() * 6, R); pt.position.set(x, H(x, z) - 0.1, z); pt.rotation.y = R() * 6; S.add(pt); this.trunks.push({ x, z, r: 0.4 });
      }
      const moundM = new THREE.MeshStandardMaterial({ color: '#9a5a36', roughness: 1, flatShading: true });
      for (let i = 0; i < 22; i++) {
        const x = (R() - 0.5) * AREA * 1.7, z = (R() - 0.5) * AREA * 1.7;
        if (inPatch(x, z, 2) || Math.hypot(x, z) < 8 || Math.abs(z - creekZ(x)) < 5) continue;
        const h = 0.8 + R() * 1.6, g = new THREE.ConeGeometry(0.6 + R() * 0.4, h, 7, 3); g.translate(0, h / 2, 0);
        const gp = g.attributes.position; for (let q = 0; q < gp.count; q++) gp.setX(q, gp.getX(q) * (1 + (R() - 0.5) * 0.25));
        g.computeVertexNormals();
        const m = new THREE.Mesh(g, moundM); m.position.set(x, H(x, z) - 0.1, z); m.castShadow = hi; S.add(m); this.trunks.push({ x, z, r: 0.7 });
      }
      // the den: an old armadillo burrow dug into the bank
      {
        const bg = new THREE.SphereGeometry(2.4, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2);
        const bp = bg.attributes.position, bc = new Float32Array(bp.count * 3), c0 = new THREE.Color('#8a5232'), c1 = new THREE.Color('#6a4a2a');
        for (let q = 0; q < bp.count; q++) {
          const x = bp.getX(q), y = bp.getY(q), z = bp.getZ(q), w = 1 + nz.n3(x * 1.3, y * 1.3, z * 1.3) * 0.22;
          bp.setXYZ(q, x * w, y * w, z * w);
          const c = c0.clone().lerp(c1, clamp(y / 1.6 + nz.n2(x * 2, z * 2) * 0.4, 0, 1)); bc.set([c.r, c.g, c.b], q * 3);
        }
        bg.setAttribute('color', new THREE.BufferAttribute(bc, 3)); bg.computeVertexNormals();
        const bank = new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
        bank.scale.set(1.5, 0.42, 1.1); bank.position.set(DEN.x, H(DEN.x, DEN.z) - 0.25, DEN.z + 2.4); bank.castShadow = bank.receiveShadow = true; S.add(bank);
        const hole = new THREE.Mesh(new THREE.CircleGeometry(0.42, 18), new THREE.MeshBasicMaterial({ color: '#120c08' }));
        hole.position.set(DEN.x, H(DEN.x, DEN.z) + 0.26, DEN.z + 0.3); hole.scale.y = 0.62; hole.rotation.x = -0.35; S.add(hole);
        this.trunks.push({ x: DEN.x, z: DEN.z + 2.4, r: 2.4 });
      }
      // burrow mouths round the clearings
      this.burrows = [];
      const bm = new THREE.MeshBasicMaterial({ color: '#1a120a' }), rim = new THREE.MeshStandardMaterial({ color: '#7a5032', roughness: 1 });
      PATCHES.forEach((p, pi) => {
        for (let j = 0; j < 3; j++) {
          const a = j * 2.1 + pi * 0.8 + R() * 0.4, x = p.x + Math.cos(a) * (p.r + 0.5), z = p.z + Math.sin(a) * (p.r + 0.5);
          const y = H(x, z);
          const m = new THREE.Mesh(new THREE.CircleGeometry(0.22, 12).rotateX(-Math.PI / 2), bm); m.position.set(x, y + 0.03, z); S.add(m);
          const r = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.1, 5, 12).rotateX(Math.PI / 2), rim); r.position.set(x, y + 0.02, z); r.scale.y = 0.6; S.add(r);
          const ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.6, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffe6b0', transparent: true, opacity: 0, depthWrite: false }));
          ring.position.set(x, y + 0.06, z); ring.renderOrder = 4; S.add(ring);
          this.burrows.push({ pos: V(x, y, z), patch: pi, held: null, ring });
        }
      });
    }
    progress(0.45);

    // ---------- the pack ----------
    const makeDog = async (len, color) => {
      const A = await instance('cachorro_vinagre', { length: len, groundY: 0, roughness: 0.75, sheen: 0.4, material: m => {
        if (m.name === 'ruivo' && color) m.color.set(color);
        if (m.name === 'olho') { m.emissive = new THREE.Color('#2a1a08'); }
        addRim(m, '#ffeccc', 0.25);
      } });
      const r = autoRig(A.root, dogRig);
      A.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      const holder = new THREE.Group(); holder.add(A.obj);
      const obj = new THREE.Group(); obj.add(holder); S.add(obj);
      const ping = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffe2a8', transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false }));
      ping.position.y = 1.4; obj.add(ping);
      return { obj, holder, bones: r.bones, ping, len, pos: V(), vel: V(), yaw: 0, ph: Math.random() * 6, mode: 'follow', t: 0, k: 0, pingT: 0, sit: 0 };
    };
    const P = await makeDog(LEN, '#d4823a');
    this.player = Object.assign(P, { hp: 1, lunge: 0, cool: 0, sprint: false, stam: 1 });
    this.dogs = [];
    for (let i = 0; i < 4; i++) { const d = await makeDog(LEN * (0.92 + i * 0.03), COLORS[i]); d.idx = i; d.whistleF = 2100 + i * 180; this.dogs.push(d); }
    this.pups = [];
    for (let i = 0; i < 2; i++) { const d = await makeDog(0.55, '#a06a3a'); this.pups.push(d); }
    progress(0.65);
    this.cavies = [];
    for (let i = 0; i < 12; i++) {
      const A = await instance('prea', { length: 0.34, groundY: 0, roughness: 0.8, material: m => addRim(m, '#fff0d8', 0.3) });
      A.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      const obj = new THREE.Group(); obj.add(A.obj); S.add(obj); obj.visible = false;
      this.cavies.push({ obj, body: A.obj, pos: V(), vel: V(), yaw: 0, mode: 'off', t: 0, patch: i % 3, hop: Math.random() * 6 });
    }
    {
      const A = await instance('onca_parda', { length: 2.2, groundY: 0, roughness: 0.7, sheen: 0.3, material: m => {
        if (m.name === 'olho') { m.color.set('#d8c070'); m.emissive = new THREE.Color('#e0c060'); m.emissiveIntensity = 0; this.pumaEye = m; }
        addRim(m, '#ffe8cc', 0.25);
      } });
      const r = autoRig(A.root, pumaRig);
      A.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      // the kit's puma is built long and low; stand it up so it reads as a big cat over the grass
      const holder = new THREE.Group(); holder.add(A.obj); holder.scale.set(1.2, 1.55, 1);
      const obj = new THREE.Group(); obj.add(holder); S.add(obj); obj.visible = false;
      this.puma = { obj, holder, bones: r.bones, pos: V(), vel: V(), yaw: 0, ph: 0, mode: 'off', nerve: 1, swipe: 0, t: 0, wave: 0, crouch: 0.6 };
    }
    progress(0.82);

    this.dust = new Bursts(hi ? 400 : 240, '#d8c8a0', false); this.dust.gravity = 2; S.add(this.dust.points);
    this.motes = new Motes(hi ? 360 : 200, 14, '#fff4d8', 0.04); S.add(this.motes.points);
    this.spark = new Spark(S, { color: '#ffe0a8', light: false }); this.spark.group.scale.setScalar(0.45);
    this.camLook = V(); this.camYaw = 0; this.camPitch = 0.12; this.spread = false;
    progress(1);
  }

  abilityList() {
    if (this.chapter === 0) return [{ id: 'call', key: 'E', name: 'Whistle' }];
    return [{ id: 'call', key: 'E', name: this.chapter === 1 ? 'Hold burrow' : 'Rally' }, { id: 'spread', key: 'Q', name: 'Spread' }, { id: 'lunge', key: 'Space', name: 'Lunge' }];
  }
  later(sec, fn) { this.timers.push({ t: sec, fn, ch: this.chapter }); }
  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  setMood(kind) {
    this.mood = kind;
    const cfg = {
      morning: { sun: [-0.7, 0.35, 0.3], col: '#ffd6a0', int: 2.4, hemi: ['#e2e2d0', '#4a4028', 0.9], fog: ['#d2ccb2', 8, 70], zen: '#86a8bc', hor: '#f2e4c4', exp: 1.02 },
      day: { sun: [0.3, 0.9, 0.2], col: '#fff2d8', int: 3.0, hemi: ['#dfe8ea', '#52482c', 1.0], fog: ['#cdd2c0', 26, 120], zen: '#5e98c4', hor: '#e8ead8', exp: 0.98 },
      dusk: { sun: [0.9, 0.16, -0.3], col: '#ff9858', int: 2.2, hemi: ['#b8a2b0', '#2c2418', 0.7], fog: ['#a88670', 16, 100], zen: '#4a568a', hor: '#f0a070', exp: 1.04 },
      night: { sun: [-0.3, 0.75, 0.4], col: '#a8bce8', int: 0.9, hemi: ['#6274a0', '#1a1814', 0.6], fog: ['#1c2234', 10, 70], zen: '#0c1430', hor: '#2a3654', exp: 1.1 },
    }[kind];
    this.sunDir = V(...cfg.sun).normalize();
    this.sun.color.set(cfg.col); this.sun.intensity = cfg.int;
    this.hemi.color.set(cfg.hemi[0]); this.hemi.groundColor.set(cfg.hemi[1]); this.hemi.intensity = cfg.hemi[2];
    this.fogLin.color.set(cfg.fog[0]); this.fogLin.near = cfg.fog[1]; this.fogLin.far = cfg.fog[2];
    const su = this.sky.material.uniforms; su.uZen.value.set(cfg.zen); su.uHor.value.set(cfg.hor); su.uSun.value.copy(this.sunDir);
    this.engine.renderer.toneMappingExposure = cfg.exp;
    this.water.material.color.set(kind === 'night' ? '#141c24' : kind === 'dusk' ? '#4a3a34' : '#3c4a3a');
    audio.night = kind === 'night';
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    this.timers = [];
    const P = this.player;
    Object.assign(P, { hp: 1, lunge: 0, cool: 0, stam: 1 });
    P.vel.set(0, 0, 0);
    this.state = 'cine';
    ui.hud.clear(); ui.hud.meter2(null);
    this.found = 0; this.caught = 0; this.calls = 0; this.spread = false;
    this.burrows.forEach(b => { b.held = null; b.ring.material.opacity = 0; });
    this.cavies.forEach(c => { c.obj.visible = false; c.mode = 'off'; });
    this.puma.obj.visible = false; this.puma.mode = 'off';
    P.pos.set(DEN.x + 1.5, 0, DEN.z - 3); P.pos.y = H(P.pos.x, P.pos.z); P.yaw = 0; this.camYaw = 0;
    this.pups.forEach((d, i) => { d.pos.set(DEN.x - 0.6 + i * 1.2, 0, DEN.z - 0.6); d.pos.y = H(d.pos.x, d.pos.z); d.yaw = Math.PI + (i - 0.5) * 0.6; d.mode = 'pup'; });
    this.dogs.forEach((d, i) => { d.mode = 'follow'; d.hurt = 0; d.pos.set(P.pos.x + (i - 1.5) * 1.2, 0, P.pos.z + 2 + (i % 2)); d.pos.y = H(d.pos.x, d.pos.z); d.yaw = P.yaw; d.obj.visible = true; d.ping.material.opacity = 0; });
    if (chapter === 0) {
      this.setMood('morning');
      this.dogs.forEach((d, i) => { d.mode = 'lost'; d.home = LOST[i].clone(); d.pos.copy(LOST[i]); d.pos.y = H(d.pos.x, d.pos.z); d.t = 6 + i * 4; });
      ui.hud.chapter('I · Contact');
      await ui.card('I', 'Contact', 'The storm broke the pack up in the night. The grass is taller than you are and you will not see your family until you are on top of them. Call, listen, and bring everyone home.');
      ui.hud.obj('Find the pack · 0 of 4');
      this.prompt('<kbd>E</kbd> whistles · each answer tells you where they are', 7000);
      this.later(10, () => this.prompt('Listen for which side the answer comes from', 5000));
    } else if (chapter === 1) {
      this.setMood('day');
      this.cavies.forEach((c, i) => this.spawnCavy(c, i % 3));
      ui.hud.chapter('II · The Drive');
      await ui.card('II', 'The Drive', 'Cavies graze the clearings and every one of them is two jumps from a burrow. One dog cannot catch them. A pack can: shut the burrows, then come in from the grass together.');
      ui.hud.obj('Catch six cavies');
      this.prompt('Look at a burrow and press <kbd>E</kbd> to send a dog to block it', 7500);
      this.later(9, () => this.prompt('<kbd>Q</kbd> spreads the pack wide before you go in', 5500));
      this.later(1, () => this.spark.goTo(V(PATCHES[0].x, 2, PATCHES[0].z)));
    } else {
      this.setMood('dusk');
      this.dogs.forEach((d, i) => { d.pos.set(DEN.x - 2 + i * 1.3, 0, DEN.z - 3.5); d.pos.y = H(d.pos.x, d.pos.z); });
      this.puma.wave = 0;
      ui.hud.chapter('III · The Den');
      await ui.card('III', 'The Den', 'Dusk. The pups are fed and outside the burrow, and something big is coming through the grass. A puma could kill any one of you. It will not face all of you.');
      ui.hud.obj('Keep the puma away from the pups');
      this.prompt('<kbd>E</kbd> rallies the pack to you · face it together', 7000);
      this.later(3, () => this.pumaWave());
    }
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  updateHud() {
    if (this.chapter === 0) ui.hud.ticks(this.found, 4);
    else if (this.chapter === 1) ui.hud.ticks(this.caught, 6);
    else ui.hud.ticks(this.puma.wave - (this.puma.mode === 'gone' ? 0 : 1), 3);
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    for (const tm of this.timers) { tm.t -= dt; if (tm.t <= 0 && tm.ch === this.chapter) tm.fn(); }
    this.timers = this.timers.filter(tm => tm.t > 0 && tm.ch === this.chapter);
    if (this.state === 'play') this.control(dt, t);
    if (['play', 'cine', 'final'].includes(this.state)) this.simulate(dt, t);
    if (this.state === 'attract') this.attract(dt, t); else this.updateCamera(dt);
    this.spark.update(dt); this.dust.update(dt, 0, 1.5); this.motes.update(this.camera);
    const P = this.player;
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).addScaledVector(this.sunDir, 80); }
    else { this.sun.target.position.set(0, 0, 0); this.sun.position.copy(this.sunDir).multiplyScalar(100); }
    this.sky.position.copy(this.camera.position);
    this.fill.position.copy(P.pos).add(V(0, 2.5, 0)); this.fill.intensity = this.mood === 'night' ? 5 : 0;
    const u = this.engine.grade.uniforms;
    u.uHurt.value = Math.max(0, u.uHurt.value - dt * 1.4);
    const pp = P.pos.clone().add(V(0, 0.4, 0)).project(this.camera);
    u.uFocus.value = damp(u.uFocus.value, clamp(pp.y * 0.5 + 0.5, 0.25, 0.75), 6, dt);
  }

  control(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.3, 0.9);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 2.1 * dt;
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const dir = V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const sprint = input.any('ShiftLeft', 'ShiftRight') && fwd > 0 && P.stam > 0.05;
    P.stam = clamp(P.stam + (sprint ? -0.16 : 0.22) * dt, 0, 1);
    const wet = H(P.pos.x, P.pos.z) < -0.3 ? 0.55 : 1;
    const speed = (sprint ? 8.2 : 4.2) * wet;
    const want = dir.multiplyScalar(fwd > 0 ? speed * fwd : fwd * 1.5);
    if (P.lunge > 0) { P.lunge -= dt; }
    else { P.vel.x = damp(P.vel.x, want.x, 9, dt); P.vel.z = damp(P.vel.z, want.z, 9, dt); }
    P.sprint = sprint;
    P.cool = Math.max(0, P.cool - dt);
    ui.hud.ability('call', 1 - P.cool / 1.2, false);
    if (input.hit('KeyE') && P.cool <= 0) this.call();
    if (input.hit('KeyQ') && this.chapter > 0) { this.spread = !this.spread; ui.hud.alert(this.spread ? 'Spread out' : 'Close up', false, 900); audio.yip(0, 0.8); }
    if (this.chapter > 0) ui.hud.ability('spread', 1, this.spread);
    if (input.hit('Space') && P.lunge <= 0 && this.chapter > 0) {
      P.lunge = 0.28; P.vel.copy(V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw)).multiplyScalar(10)); audio.dash();
      this.dust.emit(P.pos.clone().add(V(0, 0.1, 0)), 6, 1.5, 0.5, 0.12);
    }
  }

  call() {
    const P = this.player;
    P.cool = 1.2; this.calls++;
    audio.dogWhistle(0, 1, 2500);
    if (this.chapter === 0) {
      for (const d of this.dogs) {
        if (d.mode !== 'lost') continue;
        const dist = d.pos.distanceTo(P.pos);
        if (dist > 80) continue;
        this.later(0.35 + dist * 0.012 + Math.random() * 0.2, () => this.answer(d));
      }
      return;
    }
    if (this.chapter === 1) {
      // by a burrow: send the closest free dog to sit on it
      const b = this.aimB;
      if (b) {
        const d = this.dogs.filter(d => d.mode === 'follow' || d.mode === 'chase').sort((a, c) => a.pos.distanceTo(b.pos) - c.pos.distanceTo(b.pos))[0];
        if (d) { d.mode = 'hold'; d.burrow = b; b.held = d; audio.yip(0, 1); this.addScore(100, b.pos.clone().add(V(0, 0.8, 0)), 'held'); return; }
        ui.hud.alert('Every dog is busy', true, 1100); return;
      }
      if (this.burrows.some(b => !b.held && b.pos.distanceTo(P.pos) < 18)) {
        if (!this.toldAim) { this.toldAim = true; this.prompt('Turn until a burrow ring lights up, then <kbd>E</kbd>', 4000); }
      }
    }
    // anywhere else: everyone back to me
    let n = 0;
    // dogs sitting on burrows stay put; they come back on their own when you leave the clearing
    for (const d of this.dogs) { if (d.mode !== 'hurt' && d.mode !== 'hold') { d.mode = 'follow'; n++; this.later(0.2 + Math.random() * 0.4, () => audio.yip(0, 0.6)); } }
    if (this.chapter === 1 && n) ui.hud.alert('Pack, to me', false, 900);
    if (this.chapter === 2) { this.spread = false; ui.hud.alert('Pack, to me', false, 900); }
  }

  // a lost dog whistles back: you hear which side, and the grass shivers where it is
  answer(d) {
    if (d.mode !== 'lost') return;
    const P = this.player, to = d.pos.clone().sub(P.pos), dist = to.length();
    const right = V(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
    const pan = clamp(to.clone().normalize().dot(right) * 1.2, -1, 1);
    audio.dogWhistle(pan, clamp(1.2 - dist / 70, 0.15, 1), d.whistleF);
    d.pingT = 1.6;
    this.dust.emit(d.pos.clone().add(V(0, 0.6, 0)), 8, 1.2, 0.8, 0.12, '#e8dcb0', 0.8, V(0, 1, 0));
  }

  simulate(dt, t) {
    const P = this.player;
    // move the player
    P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
    this.collide(P.pos, 0.35);
    P.pos.x = clamp(P.pos.x, -62, 62); P.pos.z = clamp(P.pos.z, -62, 62);
    const g = H(P.pos.x, P.pos.z);
    P.pos.y = damp(P.pos.y, Math.max(g, -0.62), 14, dt);
    const hs = Math.hypot(P.vel.x, P.vel.z);
    if (hs > 0.3) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 10, dt);
    this.poseDog(P, dt, t, hs);
    if (hs > 2 && Math.random() < dt * hs * 0.8) audio.rustle((Math.random() - 0.5) * 0.4, 0.35);
    if (g < -0.3 && hs > 1 && Math.random() < dt * 6) this.dust.emit(V(P.pos.x, -0.3, P.pos.z), 3, 1.4, 0.4, 0.1, '#e8f0f0', 0.5, V(0, 1, 0));

    for (const d of this.dogs) this.dogUpdate(d, dt, t);
    for (const d of this.pups) { d.t += dt; const wob = Math.sin(d.t * 1.3 + d.ph) * 0.4; d.yaw += wob * dt; d.vel.set(0, 0, 0); this.poseDog(d, dt, t, 0); }
    if (this.chapter === 1) this.cavyUpdate(dt, t);
    if (this.chapter === 2) this.pumaUpdate(dt, t);
    this.aimB = this.chapter === 1 ? this.aimBurrow() : null;
    this.burrows.forEach(b => { b.ring.material.opacity = damp(b.ring.material.opacity, this.chapter === 1 ? (b.held ? 0.5 : b === this.aimB ? 0.8 : b.pos.distanceTo(P.pos) < 18 ? 0.14 : 0.0) : 0, 8, dt); b.ring.material.color.set(b.held ? '#ffd890' : '#ffffff'); });

    if (this.state !== 'play') return;
    ui.hud.vital(P.hp, 'Strength');
    if (this.chapter === 0) {
      ui.hud.meter2(null);
      if (this.found >= 4) {
        const dd = Math.hypot(P.pos.x - DEN.x, P.pos.z - DEN.z);
        this.spark.goTo(DEN.clone().add(V(0, 2, 0)));
        if (dd < 5 && this.dogs.every(d => d.pos.distanceTo(DEN) < 10)) this.chapterDone('The pack is home', 1);
      } else this.spark.goTo(P.pos.clone().add(V(0, 3, 0)));
    } else if (this.chapter === 1) {
      ui.hud.meter2(P.stam, 'Wind');
      const left = this.cavies.filter(c => c.mode === 'graze').map(c => PATCHES[c.patch]);
      if (left.length) { const p = left.sort((a, b) => Math.hypot(a.x - P.pos.x, a.z - P.pos.z) - Math.hypot(b.x - P.pos.x, b.z - P.pos.z))[0]; this.spark.goTo(V(p.x, 2.2, p.z)); }
    } else {
      ui.hud.meter2(this.puma.mode === 'come' || this.puma.mode === 'back' ? this.puma.nerve / this.puma.nerve0 : null, 'Puma’s nerve');
    }
    if (P.hp <= 0) this.onFail?.('You faced the puma alone. A bush dog is brave only in company: rally the pack first.', 'Alone');
  }

  // the open burrow you are looking at, close enough to send a dog to
  aimBurrow() {
    const P = this.player, fwd = V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    let best = null, bs = 0;
    for (const b of this.burrows) {
      if (b.held) continue;
      const to = b.pos.clone().sub(P.pos).setY(0), d = to.length();
      if (d > 18) continue;
      const score = d < 3 ? 2 : to.normalize().dot(fwd) - d * 0.004;
      if (score > 0.93 && score > bs) { bs = score; best = b; }
    }
    return best;
  }

  collide(p, r) {
    for (const tr of this.trunks) { const dx = p.x - tr.x, dz = p.z - tr.z, d = Math.hypot(dx, dz), m = tr.r + r; if (d < m && d > 0) { p.x = tr.x + dx / d * m; p.z = tr.z + dz / d * m; } }
  }

  // where each dog runs when it is with you
  slot(d) {
    const P = this.player, i = d.idx;
    const fwd = V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw)), right = V(-fwd.z, 0, fwd.x);
    if (this.chapter === 2 && this.puma.mode === 'come' || this.puma.mode === 'back') {
      // close on the puma in a ring, leaving your side of it open
      const pu = this.puma.pos, toMe = P.pos.clone().sub(pu).setY(0).normalize();
      if (pu.distanceTo(P.pos) < 11 && d.mode === 'follow') {
        const a = Math.atan2(toMe.z, toMe.x) + (i + 1) * (Math.PI * 2 / 5);
        return V(pu.x + Math.cos(a) * 3.4, 0, pu.z + Math.sin(a) * 3.4);
      }
    }
    if (this.spread) {
      const a = [-1.2, -0.5, 0.5, 1.2][i];
      return P.pos.clone().addScaledVector(fwd, Math.cos(a) * 7).addScaledVector(right, Math.sin(a) * 9);
    }
    const off = [[-0.9, 1.6], [0.9, 1.8], [-1.3, 3.2], [1.2, 3.4]][i];
    return P.pos.clone().addScaledVector(right, off[0]).addScaledVector(fwd, -off[1]);
  }

  dogUpdate(d, dt, t) {
    const P = this.player;
    d.t += dt;
    d.pingT = Math.max(0, d.pingT - dt);
    d.ping.material.opacity = d.pingT > 0 ? Math.sin(d.pingT / 1.6 * Math.PI) * 0.9 : 0;
    d.ping.scale.setScalar(0.6 + (1.6 - d.pingT) * 1.2);
    let goal = null, speed = 0;
    if (d.mode === 'lost') {
      // nosing about where it ended up, and whistling now and then on its own
      if (d.t > 14 + d.idx * 3) { d.t = Math.random() * 4; this.answer(d); }
      const w = d.home.clone().add(V(Math.sin(t * 0.2 + d.idx) * 3, 0, Math.cos(t * 0.17 + d.idx * 2) * 3));
      goal = w; speed = 0.8;
      if (d.pos.distanceTo(P.pos) < 3.2 && this.state === 'play') {
        d.mode = 'follow'; this.found++;
        audio.yip(0, 1); this.later(0.25, () => audio.yip(0, 0.8));
        this.addScore(Math.max(400, 1200 - this.calls * 40), d.pos.clone().add(V(0, 1, 0)), 'found');
        this.updateHud();
        if (this.found < 4) ui.hud.obj(`Find the pack · ${this.found} of 4`);
        else { ui.hud.obj('Bring the pack home'); ui.hud.alert('All together', false, 1500); audio.chime(587); this.prompt('Lead them back to the den', 4000); }
      }
    } else if (d.mode === 'follow') {
      goal = this.slot(d);
      const far = goal.distanceTo(d.pos);
      speed = far > 6 ? 8.6 : far > 1.5 ? 4.8 : Math.hypot(P.vel.x, P.vel.z);
      // in the drive they go for any cavy that breaks near them
      if (this.chapter === 1) {
        const c = this.cavies.find(c => c.mode === 'flee' && c.pos.distanceTo(d.pos) < 6 && !this.dogs.some(o => o !== d && o.prey === c));
        if (c) { d.mode = 'chase'; d.prey = c; d.t = 0; }
      }
    } else if (d.mode === 'chase') {
      const c = d.prey; goal = c.pos.clone().addScaledVector(c.vel, 0.25); speed = 6.4;
      if (c.mode !== 'flee' || d.t > 4 || c.pos.distanceTo(d.pos) > 11) { d.mode = 'follow'; d.prey = null; }
      else if (c.pos.distanceTo(d.pos) < 0.7) { this.catchCavy(c, d); d.mode = 'follow'; d.prey = null; }
    } else if (d.mode === 'hold') {
      goal = d.burrow.pos.clone(); speed = 7;
      if (d.burrow.pos.distanceTo(P.pos) > 26) { d.burrow.held = null; d.burrow = null; d.mode = 'follow'; goal = this.slot(d); }
      if (d.burrow && d.pos.distanceTo(goal) < 0.4) { speed = 0; d.yaw = angleDamp(d.yaw, Math.atan2(-(PATCHES[d.burrow.patch].x - d.pos.x), -(PATCHES[d.burrow.patch].z - d.pos.z)), 5, dt); }
    } else if (d.mode === 'hurt') {
      goal = DEN.clone().add(V(d.idx - 1.5, 0, -2)); speed = 6;
      d.hurt -= dt; if (d.hurt <= 0) d.mode = 'follow';
    }
    if (goal) {
      const v = goal.sub(d.pos).setY(0); const dist = v.length();
      const want = dist > 0.25 ? v.normalize().multiplyScalar(Math.min(speed, dist * 3)) : V();
      d.vel.x = damp(d.vel.x, want.x, 7, dt); d.vel.z = damp(d.vel.z, want.z, 7, dt);
    }
    d.pos.x += d.vel.x * dt; d.pos.z += d.vel.z * dt;
    this.collide(d.pos, 0.3);
    // dogs don't pile into one another
    for (const o of this.dogs) if (o !== d) { const dx = d.pos.x - o.pos.x, dz = d.pos.z - o.pos.z, dd = Math.hypot(dx, dz); if (dd < 0.8 && dd > 0) { d.pos.x += dx / dd * (0.8 - dd) * 0.5; d.pos.z += dz / dd * (0.8 - dd) * 0.5; } }
    d.pos.y = damp(d.pos.y, Math.max(H(d.pos.x, d.pos.z), -0.62), 12, dt);
    const hs = Math.hypot(d.vel.x, d.vel.z);
    if (hs > 0.3) d.yaw = angleDamp(d.yaw, Math.atan2(-d.vel.x, -d.vel.z), 8, dt);
    else if (d.mode === 'follow') d.yaw = angleDamp(d.yaw, P.yaw, 2, dt);
    d.sit = damp(d.sit, d.mode === 'hold' && hs < 0.3 ? 1 : 0, 5, dt);
    this.poseDog(d, dt, t, hs);
  }

  poseDog(d, dt, t, hs) {
    d.ph += hs * dt * 3.4 / (d.len * 0.55);
    quadPose(d.bones, d.ph, hs / (d.len * 2.4), t, { crouch: d.sit * 0.6 + (d === this.player && d.lunge > 0 ? 0.4 : 0), pounce: d === this.player && d.lunge > 0 ? 1 : 0 });
    d.obj.position.copy(d.pos); d.obj.rotation.y = d.yaw;
    d.holder.rotation.x = damp(d.holder.rotation.x, H(d.pos.x, d.pos.z) < -0.4 ? -0.08 : 0, 6, dt);
  }

  // ---------- chapter II: cavies ----------
  spawnCavy(c, pi) {
    const p = PATCHES[pi]; c.patch = pi;
    const a = Math.random() * 6.28, r = Math.random() * (p.r - 2);
    c.pos.set(p.x + Math.cos(a) * r, 0, p.z + Math.sin(a) * r); c.pos.y = H(c.pos.x, c.pos.z);
    c.mode = 'graze'; c.t = Math.random() * 3; c.yaw = Math.random() * 6.28; c.obj.visible = true; c.vel.set(0, 0, 0);
  }
  cavyUpdate(dt, t) {
    const P = this.player;
    const hunters = [P, ...this.dogs.filter(d => d.mode !== 'hold')];
    for (const c of this.cavies) {
      if (c.mode === 'off' || c.mode === 'dead') continue;
      c.t += dt;
      if (c.mode === 'hidden') { if (c.t > 16) this.spawnCavy(c, c.patch); continue; }
      // a sprinting dog is seen from far off; one walking low in the grass gets much closer
      const near = hunters.reduce((m, h) => Math.min(m, h.pos.distanceTo(c.pos) / (h === P ? (P.sprint ? 1.45 : 1) : h.mode === 'chase' ? 1.3 : 1)), 99);
      if (c.mode === 'graze') {
        if (Math.random() < dt * 0.4) c.yaw += (Math.random() - 0.5) * 2;
        const p = PATCHES[c.patch], home = V(p.x - c.pos.x, 0, p.z - c.pos.z);
        if (home.length() > p.r - 1.5) c.yaw = Math.atan2(-home.x, -home.z);
        c.vel.set(-Math.sin(c.yaw), 0, -Math.cos(c.yaw)).multiplyScalar(Math.sin(c.t * 2) > 0.6 ? 0.8 : 0);
        if (near < 5.5) { c.mode = 'flee'; c.t = 0; audio.squeak(); this.later(Math.random() * 0.3, () => audio.squeak()); }
      } else if (c.mode === 'flee') {
        // the nearest open burrow that isn't past a dog; if all are shut, run from whatever is closest
        const open = this.burrows.filter(b => b.patch === c.patch && !(b.held && b.held.pos.distanceTo(b.pos) < 1.2)).sort((a, b) => a.pos.distanceTo(c.pos) - b.pos.distanceTo(c.pos));
        const threat = hunters.slice().sort((a, b) => a.pos.distanceTo(c.pos) - b.pos.distanceTo(c.pos))[0];
        const away = c.pos.clone().sub(threat.pos).setY(0).normalize();
        let dir;
        const b = open.find(b => b.pos.clone().sub(c.pos).setY(0).normalize().dot(away) > -0.5);
        if (b) dir = b.pos.clone().sub(c.pos).setY(0).normalize().lerp(away, 0.2).normalize();
        else { dir = away.applyAxisAngle(V(0, 1, 0), Math.sin(c.t * 4 + c.hop) * 0.9); const p = PATCHES[c.patch], back = V(p.x - c.pos.x, 0, p.z - c.pos.z); if (back.length() > p.r + 1) dir.lerp(back.normalize(), 0.7).normalize(); }
        const sp = 5.8;
        c.vel.lerp(dir.multiplyScalar(sp), 1 - Math.exp(-8 * dt));
        if (b && b.pos.distanceTo(c.pos) < 0.45) { c.mode = 'hidden'; c.t = 0; c.obj.visible = false; this.dust.emit(b.pos.clone().add(V(0, 0.1, 0)), 5, 1, 0.4, 0.1); if (near < 10) ui.hud.alert('Down the burrow', true, 900); this.breakCombo(); continue; }
        if (near > 16 && c.t > 3) { c.mode = 'graze'; c.t = 0; }
        if (P.pos.distanceTo(c.pos) < (P.lunge > 0 ? 1.0 : 0.65)) { this.catchCavy(c, P); continue; }
      }
      c.pos.addScaledVector(c.vel, dt); this.collide(c.pos, 0.15);
      c.pos.y = H(c.pos.x, c.pos.z);
      const hs = Math.hypot(c.vel.x, c.vel.z);
      if (hs > 0.2) c.yaw = angleDamp(c.yaw, Math.atan2(-c.vel.x, -c.vel.z), 12, dt);
      c.hop += dt * (6 + hs * 4);
      c.obj.position.copy(c.pos); c.obj.position.y += Math.abs(Math.sin(c.hop)) * Math.min(hs, 3) * 0.03; c.obj.rotation.y = c.yaw;
      c.body.rotation.x = hs > 0.5 ? Math.sin(c.hop) * 0.12 : Math.sin(t * 3 + c.hop) * 0.05;
    }
  }
  catchCavy(c, who) {
    if (c.mode === 'dead') return;
    c.mode = 'dead'; c.obj.visible = false;
    this.caught++; this.updateHud();
    const mine = who === this.player;
    this.addScore(mine ? 900 : 1100, c.pos.clone().add(V(0, 0.8, 0)), mine ? 'caught' : 'the pack');
    audio.snap(0.6); audio.yip(0, 0.7); this.shake(0.2); this.hitstop(60);
    this.dust.emit(c.pos.clone().add(V(0, 0.2, 0)), 10, 1.8, 0.5, 0.12);
    if (this.caught >= 6 && this.state === 'play') this.chapterDone('Enough for the whole den', 2);
    else if (this.caught === 1) this.prompt('Cavies caught by the pack count too', 3500);
  }

  // ---------- chapter III: the puma ----------
  pumaWave() {
    const U = this.puma;
    U.wave++;
    const a = [-0.6, 2.4, 1.0][U.wave - 1] ?? Math.random() * 6;
    U.pos.set(DEN.x + Math.cos(a) * 42, 0, DEN.z + Math.sin(a) * 42); U.pos.y = H(U.pos.x, U.pos.z);
    U.obj.visible = true; U.mode = 'come'; U.nerve0 = 0.8 + U.wave * 0.3; U.nerve = U.nerve0; U.t = 0; U.side = Math.random() < 0.5 ? 1 : -1;
    if (U.wave === 2) this.setMood('night');
    if (this.pumaEye) this.pumaEye.emissiveIntensity = this.mood === 'night' ? 2.6 : 1.4;
    ui.hud.alert(U.wave === 1 ? 'Something in the grass' : 'It is coming back', true, 2000);
    audio.growl(0.1);
    this.updateHud();
  }
  pumaUpdate(dt, t) {
    const U = this.puma, P = this.player;
    if (!U.obj.visible) return;
    U.t += dt; U.swipe = Math.max(0, U.swipe - dt);
    const toDen = DEN.clone().sub(U.pos).setY(0); const dDen = toDen.length(); toDen.normalize();
    const close = (p, r) => p.distanceTo(U.pos) < r;
    const mob = this.dogs.filter(d => d.mode === 'follow' && close(d.pos, 5)).length + (close(P.pos, 5) ? 1 : 0);
    let want = V();
    if (U.mode === 'come' || U.mode === 'back') {
      if (mob >= 3 && close(P.pos, 5.5)) {
        // facing all of you it gives ground
        U.mode = 'back';
        U.nerve -= dt * 0.12 * (mob - 1.5);
        want = toDen.clone().multiplyScalar(-1.6);
        if (Math.random() < dt * 4) audio.yip((Math.random() - 0.5) * 0.6, 0.7);
        if (Math.random() < dt * 0.8) { audio.hiss(0.1); this.shake(0.1); }
        U.crouch = damp(U.crouch, 1, 4, dt);
        if (U.nerve <= 0) this.pumaBreaks();
      } else {
        U.mode = 'come';
        U.crouch = damp(U.crouch, 0.6, 3, dt);
        // it stalks in, swinging wide round whoever is in the way
        const side = V(-toDen.z, 0, toDen.x).multiplyScalar(U.side * (0.6 + Math.sin(U.t * 0.4) * 0.5));
        const pause = Math.sin(U.t * 0.7) > 0.75;
        want = toDen.clone().add(side).normalize().multiplyScalar(pause ? 0 : dDen > 12 ? 2.4 : 1.6);
        if (close(P.pos, 4)) want.addScaledVector(U.pos.clone().sub(P.pos).setY(0).normalize(), 1.2);
        // anyone alone in reach gets a swipe
        if (U.swipe <= 0) {
          const lone = this.dogs.find(d => d.mode === 'follow' && close(d.pos, 2.2));
          if (lone) { lone.mode = 'hurt'; lone.hurt = 7; U.swipe = 1.8; audio.growl(0.2); audio.yip(0, 1); this.shake(0.3); ui.hud.alert('A dog is hurt', true, 1300); this.breakCombo(); }
          else if (close(P.pos, 2.2)) { P.hp -= 0.34; U.swipe = 1.8; audio.growl(0.22); audio.hurt(); this.engine.grade.uniforms.uHurt.value = 0.8; this.shake(0.5); P.vel.addScaledVector(P.pos.clone().sub(U.pos).setY(0).normalize(), 8); P.lunge = 0.25; }
        }
        if (dDen < 4 && this.state === 'play') return this.onFail?.('The puma reached the den. Meet it out in the grass, all of you together, before it gets close.', 'The den');
      }
    } else if (U.mode === 'flee') {
      want = toDen.clone().multiplyScalar(-7);
      if (dDen > 50) {
        U.obj.visible = false; U.mode = 'gone'; this.updateHud();
        if (U.wave >= 3) return this.finale();
        this.later(10, () => this.pumaWave());
      }
    }
    U.vel.x = damp(U.vel.x, want.x, 4, dt); U.vel.z = damp(U.vel.z, want.z, 4, dt);
    U.pos.addScaledVector(U.vel, dt); this.collide(U.pos, 0.5);
    U.pos.y = Math.max(H(U.pos.x, U.pos.z), -0.62);
    const hs = Math.hypot(U.vel.x, U.vel.z);
    // it keeps its eyes on you while it backs off
    const look = U.mode === 'back' ? Math.atan2(-(P.pos.x - U.pos.x), -(P.pos.z - U.pos.z)) : hs > 0.2 ? Math.atan2(-U.vel.x, -U.vel.z) : U.yaw;
    U.yaw = angleDamp(U.yaw, look, 4, dt);
    U.ph += hs * dt * 2.2;
    quadPose(U.bones, U.ph, hs / 3, t, { crouch: U.crouch });
    U.obj.position.copy(U.pos); U.obj.rotation.y = U.yaw;
    this.spark.goTo(U.pos.clone().add(V(0, 2.4, 0)));
  }
  pumaBreaks() {
    const U = this.puma;
    U.mode = 'flee';
    audio.growl(0.25); audio.whoosh();
    this.addScore(2500 + this.dogs.filter(d => d.mode !== 'hurt').length * 300, U.pos.clone().add(V(0, 1.6, 0)), 'driven off');
    ui.hud.alert(U.wave >= 3 ? 'It is gone for good' : 'It backs off', false, 1600);
    this.dogs.forEach((d, i) => this.later(0.1 + i * 0.15, () => audio.yip((i - 1.5) * 0.4, 1)));
    this.updateHud();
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
    this.addScore(Math.max(0, Math.round((330 - this.elapsed) * 8)), this.player.pos.clone().add(V(0, 1.2, 0)), 'time to spare');
    audio.swell();
    this.finaleT = 0;
    this.dogs.forEach(d => { d.mode = 'follow'; });
    this.later(2.4, async () => {
      await ui.card('', 'Pack', 'Not one of you could have stood up to it. Together you never had to fight. The pack is the animal; each of you is only part of it.');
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
    let dist = 3.6, pitch = 0.3 + this.camPitch, lift = 0.6;
    if (this.chapter === 2 && this.puma.obj.visible && this.puma.pos.distanceTo(P.pos) < 12) { dist = 5.2; pitch += 0.1; }
    if (this.spread && this.chapter === 1) { dist = 4.6; pitch += 0.08; }
    if (this.state === 'final') { this.finaleT += dt; dist = 5 + this.finaleT * 0.4; this.camYaw += dt * 0.12; }
    const off = V(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(dist);
    const want = P.pos.clone().add(off).add(V(0, lift, 0));
    this.collide(want, 0.9);
    want.y = Math.max(want.y, H(want.x, want.z) + 0.8);
    this.camera.position.lerp(want, 1 - Math.exp(-7 * dt));
    const look = P.pos.clone().add(V(-Math.sin(this.camYaw) * 2.2, 0.5, -Math.cos(this.camYaw) * 2.2));
    this.camLook.lerp(look, 1 - Math.exp(-10 * dt));
    this.camera.lookAt(this.camLook);
    this.nearU.value = clamp(this.camera.position.distanceTo(P.pos) - 0.6, 0.8, 3.2);
    const fov = 60 + (P.sprint ? 7 : 0) + (P.lunge > 0 ? 6 : 0);
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 5, dt); this.camera.updateProjectionMatrix(); }
  }
  attract(dt, t) {
    const a = t * 0.05;
    this.camera.position.set(Math.sin(a) * 14, 2.2, Math.cos(a) * 14 - 4);
    this.camera.lookAt(0, 0.6, 0);
  }
}

// a clump of grass blades, bent outward, darker at the root
function tuftGeometry(n) {
  const pos = [], col = [], idx = [];
  for (let b = 0; b < n; b++) {
    const a = (b / n) * Math.PI * 2 + Math.random() * 0.6, lean = 0.15 + Math.random() * 0.35, h = 0.7 + Math.random() * 0.6, w = 0.022 + Math.random() * 0.014;
    const ox = Math.cos(a) * (0.05 + Math.random() * 0.12), oz = Math.sin(a) * (0.05 + Math.random() * 0.12), dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
    const base = pos.length / 3;
    for (let s = 0; s <= 3; s++) {
      const f = s / 3, ww = w * (1 - f * 0.9), bend = lean * f * f;
      const x = ox + dx * bend, z = oz + dz * bend, y = h * f;
      pos.push(x - px * ww, y, z - pz * ww, x + px * ww, y, z + pz * ww);
      const c = 0.45 + f * 0.55; col.push(c, c, c, c, c, c);
    }
    for (let s = 0; s < 3; s++) { const i = base + s * 2; idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
