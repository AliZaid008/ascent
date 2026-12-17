import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, armadilloRig, armadilloPose, quadRig, quadPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addSway, addGroundDetail, shared, glowTexture, ease } from '../core/util.js';
import { Motes, Bursts, skyDome } from '../world/underwater.js';
import { rockGeometry } from '../world/coral.js';
import { Spark } from '../world/spark.js';

export const meta = {
  id: 'armadillo', num: 5, name: 'Armadillo', place: 'The Scrub', move: 'Dig and roll', gift: 'Shell',
  text: 'Dig for grubs under dry scrub, tunnel out of a fire line and roll into a ball when something bigger comes sniffing.',
  blurb: 'Keep your nose down and your armour on.',
  par: 330, scoreFor3: 26000,
  controls: [['W / S', 'Walk, back off'], ['Mouse', 'Steer (click to lock)'], ['A+D', 'Turn without the mouse'], ['Shift', 'Trot'], ['Q', 'Sniff'], ['F (hold)', 'Dig'], ['C (hold)', 'Burrow'], ['Space (hold)', 'Roll into a ball']],
  grade: { lift: [0.025, 0.012, 0.0], gain: [1.04, 1.0, 0.94], sat: 1.02, contrast: 1.1, vignette: 0.38, warp: 0, bloom: [0.5, 0.65, 0.84], exposure: 1.0, tilt: 0.5 },
};

const nz = makeNoise(53);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// the creek runs east to west and stops the fire; north of it two ridges stand
// between the bank and the burrow, each with one low saddle
export const creekZ = x => -142 + Math.sin(x * 0.045) * 5 + Math.sin(x * 0.013 + 1) * 4;
const WATER = -1.3;
const RIDGES = [{ z: -192, sx: -12, h: 7.5 }, { z: -230, sx: 18, h: 8 }];
const BURROW = { x: 6, z: -266 };
const START = { x: 0, z: 88 };
const MOUNDS = [[-17, 50, 2.6], [21, 40, 3.0], [-2, 18, 2.4]];
// bare red earth: nothing to burn there
const BARE = [[-26, 4, 5], [14, -18, 4.5], [-8, -46, 5.5], [24, -64, 4], [-20, -86, 5], [6, -108, 4.5], [30, -30, 3.5], [-38, -60, 4]];
// tall grass on the ridges, where something lying low can't be seen
const COVER = [[-22, -176, 5], [10, -182, 4.5], [-4, -206, 5], [26, -214, 4], [-16, -222, 4.5], [8, -246, 5], [-24, -252, 4], [30, -250, 4]];
export const WAYS = [[0, -158], [RIDGES[0].sx, RIDGES[0].z], [RIDGES[1].sx, RIDGES[1].z], [BURROW.x, BURROW.z]];

export function H(x, z) {
  let h = nz.fbm(x * 0.017, z * 0.017, 4) * 3.0 + nz.n2(x * 0.09, z * 0.09) * 0.3;
  // the ridges, with a saddle cut through each
  for (const r of RIDGES) {
    const dz = z - r.z - Math.sin(x * 0.05) * 3;
    const saddle = 1 - 0.62 * Math.exp(-((x - r.sx) ** 2) / 200);
    h += r.h * Math.exp(-(dz * dz) / 220) * saddle;
  }
  // a shallow bowl for the burrow
  h -= 2 * Math.exp(-((x - BURROW.x) ** 2 + (z - BURROW.z) ** 2) / 300);
  // the creek valley
  const dc = Math.abs(z - creekZ(x));
  h = lerp(-2.3, h, sstep(3.5, 15, dc));
  // the land rises at the edges so the scrub feels enclosed
  h += sstep(70, 100, Math.abs(x)) * 14 + sstep(100, 125, z) * 14 + sstep(-285, -305, z) * 14;
  return h;
}

// ---------- the fire ----------
// a grid of cells over the middle of the map. Each cell has fuel, a burn timer
// and ember heat; the state goes to a texture the grass and ground read from.
const FX0 = -60, FZ0 = -140, CELL = 1.5, FW = 80, FH = 120;
class Fire {
  constructor() {
    this.fuel = new Float32Array(FW * FH); this.burn = new Float32Array(FW * FH);
    this.burnt = new Uint8Array(FW * FH); this.heat = new Float32Array(FW * FH);
    this.data = new Uint8Array(FW * FH * 4);
    this.tex = new THREE.DataTexture(this.data, FW, FH, THREE.RGBAFormat);
    this.tex.magFilter = this.tex.minFilter = THREE.LinearFilter; this.tex.needsUpdate = true;
    this.list = [];
    this.wind = V(0, 0, 1);
    this.acc = 0;
    for (let j = 0; j < FH; j++) for (let i = 0; i < FW; i++) {
      const x = FX0 + (i + 0.5) * CELL, z = FZ0 + (j + 0.5) * CELL;
      this.fuel[j * FW + i] = fuelAt(x, z);
    }
  }
  reset() { this.burn.fill(0); this.burnt.fill(0); this.heat.fill(0); this.list = []; this.write(); }
  idx(x, z) { const i = Math.floor((x - FX0) / CELL), j = Math.floor((z - FZ0) / CELL); return i < 0 || j < 0 || i >= FW || j >= FH ? -1 : j * FW + i; }
  ignite(k, t = 3.5) { if (k < 0 || this.burnt[k] || this.burn[k] > 0 || this.fuel[k] <= 0) return false; this.burn[k] = t * (0.8 + Math.random() * 0.4); this.list.push(k); return true; }
  igniteAt(x, z) { return this.ignite(this.idx(x, z)); }
  line(x0, z0, x1, z1) { const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / CELL); for (let s = 0; s <= n; s++) this.igniteAt(lerp(x0, x1, s / n), lerp(z0, z1, s / n)); }
  step(dt) {
    const W = this.wind, next = [];
    for (const k of this.list) {
      const i = k % FW, j = (k / FW) | 0;
      this.burn[k] -= dt;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= FW || jj >= FH) continue;
        const n = jj * FW + ii; if (this.burnt[n] || this.burn[n] > 0 || this.fuel[n] <= 0) continue;
        const l = Math.hypot(di, dj), w = (di * W.x + dj * W.z) / l;
        const rate = 0.42 * this.fuel[n] * (w > 0 ? 1 + w * 2.4 : Math.max(0.06, 1 + w * 0.95)) / l;
        if (Math.random() < 1 - Math.exp(-rate * dt)) { this.burn[n] = 3.5 * (0.8 + Math.random() * 0.4); next.push(n); }
      }
      if (this.burn[k] <= 0) { this.burn[k] = 0; this.burnt[k] = 1; this.heat[k] = 1; }
      else next.push(k);
    }
    this.list = next;
    for (let k = 0; k < this.heat.length; k++) if (this.heat[k] > 0) this.heat[k] = Math.max(0, this.heat[k] - dt * 0.09);
    this.write();
  }
  write() {
    const d = this.data;
    for (let k = 0; k < FW * FH; k++) {
      const b = this.burn[k];
      d[k * 4] = this.burnt[k] ? 255 : b > 0 ? 120 : 0;
      d[k * 4 + 1] = b > 0 ? Math.min(255, 90 + b * 50) : 0;
      d[k * 4 + 2] = this.heat[k] * 255;
      d[k * 4 + 3] = 255;
    }
    this.tex.needsUpdate = true;
  }
  // 0 cool, 1 standing in flames
  hotAt(x, z) {
    const k = this.idx(x, z); if (k < 0) return 0;
    let h = this.burn[k] > 0 ? 1 : 0;
    const i = k % FW, j = (k / FW) | 0;
    for (let dj = -1; dj <= 1 && h < 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= FW || jj >= FH) continue;
      if (this.burn[jj * FW + ii] > 0) h = Math.max(h, 0.5);
    }
    return h;
  }
  emberAt(x, z) { const k = this.idx(x, z); return k < 0 ? 0 : this.heat[k]; }
  burntAt(x, z) { const k = this.idx(x, z); return k >= 0 && this.burnt[k] === 1; }
}

function fuelAt(x, z) {
  if (z < creekZ(x) + 7) return 0;
  for (const [bx, bz, r] of BARE) if (Math.hypot(x - bx, z - bz) < r) return 0;
  for (const [mx, mz] of MOUNDS) if (Math.hypot(x - mx, z - mz) < 2.5) return 0;
  return 0.75 + nz.n2(x * 0.08 + 7, z * 0.08) * 0.35;
}
const isBare = (x, z) => BARE.some(([bx, bz, r]) => Math.hypot(x - bx, z - bz) < r);

// grass and ground both read the fire texture: burnt cells go to charcoal,
// burning ones glow, hot embers flicker in the ash
function addBurn(mat, fu, grass) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    Object.assign(sh.uniforms, fu);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uFire; uniform vec2 uFireMin, uFireSize; varying vec3 vFire; varying vec3 vWP2;\nvec3 fireAt(vec2 xz){ vec2 u = (xz - uFireMin) / uFireSize; if (u.x < 0.0 || u.y < 0.0 || u.x > 1.0 || u.y > 1.0) return vec3(0.0); return texture2D(uFire, u).rgb; }')
      .replace('#include <begin_vertex>', grass ? `#include <begin_vertex>
        { vec3 ip = vec3(0.0);
          #ifdef USE_INSTANCING
            ip = instanceMatrix[3].xyz;
          #endif
          vFire = fireAt(ip.xz);
          float gone = max(vFire.r, vFire.g * 0.8);
          transformed.y *= mix(1.0, 0.08, gone);
          transformed.xz *= mix(1.0, 0.6, gone); }` : `#include <begin_vertex>
        vFire = vec3(0.0);`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vWP2 = (modelMatrix * vec4(transformed, 1.0)).xyz;
        ${grass ? '' : 'vFire = fireAt(vWP2.xz);'}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; varying vec3 vFire; varying vec3 vWP2;\nfloat hb(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hb(i), hb(i + vec2(1.0, 0.0)), f.x), mix(hb(i + vec2(0.0, 1.0)), hb(i + vec2(1.0, 1.0)), f.x), f.y); }')
      .replace('#include <color_fragment>', `#include <color_fragment>
        { float ch = smoothstep(0.3, 0.9, vFire.r);
          vec3 ash = mix(vec3(0.075, 0.065, 0.06), vec3(0.2, 0.19, 0.18), hb(floor(vWP2.xz * 3.0)) * 0.6);
          ${grass ? '' : `{ vec2 q = vWP2.xz; float d1 = vn(q * 1.3), d2 = vn(q * 4.7), d3 = vn(q * 0.35);
            diffuseColor.rgb *= 0.78 + d1 * 0.22 + d2 * 0.14 + (d3 - 0.5) * 0.2;
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.82, 0.9, 0.7), smoothstep(0.55, 0.8, d1) * 0.5); }`}
          diffuseColor.rgb = mix(diffuseColor.rgb, ash, ch * ${grass ? '1.0' : '0.92'}); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float fl = vFire.g;
          vec2 c = floor(vWP2.xz * 5.0);
          float sp = step(0.84, hb(c)) * (0.55 + 0.45 * sin(uTime * (3.0 + hb(c + 2.0) * 5.0) + hb(c + 5.0) * 30.0));
          totalEmissiveRadiance += vec3(1.0, 0.36, 0.06) * (fl * ${grass ? '2.2' : '1.3'} + vFire.b * vFire.b * sp * 2.4); }`);
  };
  const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|burn' + (grass ? 1 : 0);
  return mat;
}

// lobo-guará (kit-fauna): tall and narrow, legs almost under the spine
const wolfRig = quadRig({
  hips: [0.55, 0.3], chest: [0.57, -0.08], neck: [0.62, -0.24], head: [0.68, -0.34],
  tail: [0.5, 0.42], tail2: [0.38, 0.47],
  legX: 0.045, belly: 0.45, knee: 0.22, front: -0.1, back: 0.34, backLean: 0.02,
  headCut: -0.3, neckCut: -0.18, tailCut: 0.42,
});

export class Scrub extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'scrub'; this.musicRoot = 104; this.timers = []; }

  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    const S = this.scene;
    this.hi = hi;
    S.fog = new THREE.Fog('#e9d6b8', 40, 260);
    this.sky = skyDome('#6fa8d6', '#f3dcb8'); this.sky.visible = true; S.add(this.sky);
    this.hemi = new THREE.HemisphereLight('#fff0d6', '#8a6a4a', 1.0); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffe3b5', 2.6); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -26; c.right = 26; c.top = 26; c.bottom = -26; c.near = 1; c.far = 200; this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.03;
    }
    this.fire = new Fire();
    this.fu = { uFire: { value: this.fire.tex }, uFireMin: { value: new THREE.Vector2(FX0, FZ0) }, uFireSize: { value: new THREE.Vector2(FW * CELL, FH * CELL) }, uTime: shared.uTime };

    // ground: laterite red where it's bare, straw where the grass is thick, grey stone on the ridges
    const sx = hi ? 150 : 90, sz = hi ? 300 : 180;
    const tg = new THREE.PlaneGeometry(200, 410, sx, sz); tg.rotateX(-Math.PI / 2); tg.translate(0, 0, -95);
    const tp = tg.attributes.position;
    for (let i = 0; i < tp.count; i++) tp.setY(i, H(tp.getX(i), tp.getZ(i)));
    tg.computeVertexNormals();
    const col = new Float32Array(tp.count * 3), c = new THREE.Color();
    const straw = new THREE.Color('#a08f62'), straw2 = new THREE.Color('#b9a274'), dry = new THREE.Color('#8b8a5f'), red = new THREE.Color('#a4563a'), red2 = new THREE.Color('#bf6d45'), stone = new THREE.Color('#8d7564'), mud = new THREE.Color('#5d4a36'), green = new THREE.Color('#7b8350');
    for (let i = 0; i < tp.count; i++) {
      const x = tp.getX(i), y = tp.getY(i), z = tp.getZ(i), ny = tg.attributes.normal.getY(i);
      const n = nz.n2(x * 0.06, z * 0.06) * 0.5 + 0.5;
      c.copy(straw).lerp(straw2, n * 0.7).lerp(dry, sstep(0.45, 0.75, nz.n2(x * 0.018 + 9, z * 0.018)) * 0.6);
      const bare = BARE.reduce((m, [bx, bz, r]) => Math.max(m, sstep(r + 1.2, r - 0.8, Math.hypot(x - bx, z - bz))), 0);
      const path = sstep(0.62, 0.8, nz.n2(x * 0.03 + 3, z * 0.03));
      c.lerp(red.clone().lerp(red2, n), Math.max(bare, path * 0.55));
      const dc = Math.abs(z - creekZ(x));
      c.lerp(green, sstep(16, 6, dc) * 0.6); c.lerp(mud, sstep(5, 2.5, dc));
      if (z < -150) c.lerp(stone, sstep(0.95, 0.8, ny) * 0.7 + sstep(3, 6, y) * 0.25);
      c.multiplyScalar(0.9 + nz.n2(x * 0.4, z * 0.4) * 0.08);
      col.set([c.r, c.g, c.b], i * 3);
    }
    tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const tmat = addGroundDetail(addBurn(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), this.fu, false), { strength: 0.2, stones: 0.5 });
    this.terrain = new THREE.Mesh(tg, tmat); this.terrain.receiveShadow = true; S.add(this.terrain);
    progress(0.2);

    // the creek
    const wg = new THREE.PlaneGeometry(200, 16, 120, 1); wg.rotateX(-Math.PI / 2);
    const wp = wg.attributes.position; for (let i = 0; i < wp.count; i++) wp.setZ(i, wp.getZ(i) + creekZ(wp.getX(i)));
    this.water = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: '#3d5c58', roughness: 0.12, metalness: 0.2, transparent: true, opacity: 0.86 }));
    this.water.position.y = WATER; S.add(this.water);

    const R = rng(11);
    const D = new THREE.Object3D();
    const place = (im, list, set) => { list.forEach((p, i) => { D.position.set(p.x, p.y ?? H(p.x, p.z), p.z); D.rotation.set(0, p.r ?? R() * 6.28, 0); D.scale.setScalar(p.s ?? 1); set?.(D, p, i); D.updateMatrix(); im.setMatrixAt(i, D.matrix); if (p.c) im.setColorAt(i, p.c); }); im.count = list.length; im.instanceMatrix.needsUpdate = true; return im; };

    // grass tussocks: thick on the plain, thinner on the ridges, none on bare earth
    const gGeo = tussockGeometry();
    const gMat = addSway(addBurn(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), this.fu, true), 0.14, 1.5, 1);
    const tufts = [];
    const nT = hi ? 7000 : 3600;
    for (let g = 0; tufts.length < nT && g < nT * 6; g++) {
      const x = (R() - 0.5) * 150, z = 105 - R() * 390;
      if (isBare(x, z) || Math.abs(z - creekZ(x)) < 4 || Math.hypot(x - BURROW.x, z - BURROW.z) < 4) continue;
      if (MOUNDS.some(([mx, mz]) => Math.hypot(x - mx, z - mz) < 2.6)) continue;
      const near = Math.abs(x) < 40 ? 1 : 0.25; if (R() > near) continue;
      const cover = COVER.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r);
      const s = (cover ? 1.8 : 1.1) + R() * 0.9;
      tufts.push({ x, z, y: H(x, z) - 0.05, s, c: new THREE.Color().setHSL(0.11 + R() * 0.03 - (Math.abs(z - creekZ(x)) < 10 ? 0.03 : 0), 0.42 + R() * 0.12, 0.5 + R() * 0.12) });
    }
    // extra tall clumps where the cover is
    for (const [cx, cz, r] of COVER) for (let k = 0; k < (hi ? 70 : 40); k++) { const a = R() * 6.28, d = Math.sqrt(R()) * r; const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d; tufts.push({ x, z, y: H(x, z) - 0.05, s: 1.7 + R() * 0.8, c: new THREE.Color().setHSL(0.12, 0.45, 0.52 + R() * 0.1) }); }
    this.grass = place(new THREE.InstancedMesh(gGeo, gMat, tufts.length), tufts); this.grass.receiveShadow = true; S.add(this.grass);
    progress(0.35);

    // twisted cerrado trees
    this.trees = [];
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#5b4636', roughness: 0.95, flatShading: true });
    const leafMat = addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true }), 0.05, 0.8, 0.3);
    for (let v = 0; v < 3; v++) {
      const { trunk, crown } = treeGeometry(v);
      const list = [];
      for (let g = 0; list.length < (hi ? 18 : 12) && g < 400; g++) {
        const x = (R() - 0.5) * 140, z = 100 - R() * 380;
        if (Math.abs(x) < 6 && z > 60) continue;
        if (Math.abs(z - creekZ(x)) < 9 || isBare(x, z) || MOUNDS.some(([mx, mz]) => Math.hypot(x - mx, z - mz) < 6)) continue;
        if (Math.hypot(x - BURROW.x, z - BURROW.z) < 10 || this.trees.some(t => Math.hypot(t.x - x, t.z - z) < 9)) continue;
        const s = 0.85 + R() * 0.5;
        list.push({ x, z, s, y: H(x, z) - 0.2, c: new THREE.Color().setHSL(0.2 + R() * 0.06, 0.35, 0.42 + R() * 0.1) }); this.trees.push({ x, z, r: 0.45 * s });
      }
      const ti = place(new THREE.InstancedMesh(trunk, trunkMat, list.length), list); ti.castShadow = hi; S.add(ti);
      const ci = place(new THREE.InstancedMesh(crown, leafMat, list.length), list); ci.castShadow = hi; S.add(ci);
    }
    // stones on the ridges and by the creek
    const rockMat = new THREE.MeshStandardMaterial({ color: '#8a7465', roughness: 0.92, flatShading: true });
    [rockGeometry(4, 1), rockGeometry(9, 1)].forEach((g, gi) => {
      const list = [];
      for (let k = 0; k < (hi ? 70 : 40); k++) {
        const x = (R() - 0.5) * 120, z = -150 - R() * 130;
        if (Math.hypot(x - BURROW.x, z - BURROW.z) < 7) continue;
        list.push({ x, z, y: H(x, z) - 0.25, s: 0.4 + Math.pow(R(), 3) * 1.8, c: new THREE.Color().setHSL(0.06, 0.15, 0.4 + R() * 0.15) });
      }
      const im = place(new THREE.InstancedMesh(g, rockMat, list.length), list, (o, p) => o.scale.set(p.s, p.s * 0.6, p.s * 0.9));
      im.castShadow = hi; S.add(im);
    });
    progress(0.45);

    // termite mounds
    this.mounds = MOUNDS.map(([x, z, h], i) => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(moundGeometry(i, h), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }));
      m.castShadow = hi; m.receiveShadow = true; g.add(m);
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.55, 12), new THREE.MeshBasicMaterial({ color: '#1a0f0a' }));
      hole.position.set(0, 0.6, 1.05); hole.rotation.x = -0.3; hole.visible = false; g.add(hole);
      g.position.set(x, H(x, z) - 0.1, z); g.rotation.y = R() * 6.28;
      S.add(g);
      return { g, m, hole, x, z, h, prog: 0, open: false, left: 0, done: false };
    });
    // termites crawling out of an opened mound
    const tg2 = new THREE.BufferGeometry(); this.termPos = new Float32Array(80 * 3); tg2.setAttribute('position', new THREE.BufferAttribute(this.termPos, 3));
    this.termites = new THREE.Points(tg2, new THREE.PointsMaterial({ color: '#2b1a10', size: 0.07, sizeAttenuation: true }));
    this.termites.frustumCulled = false; this.termites.visible = false; S.add(this.termites);
    this.termSeeds = Array.from({ length: 80 }, () => ({ a: Math.random() * 6.28, r: 0.6 + Math.random() * 1.8, s: 0.3 + Math.random() * 0.8 }));

    // grub spots: a little heap of turned soil, and the grub inside
    const heapGeo = new THREE.SphereGeometry(0.32, 9, 6, 0, Math.PI * 2, 0, Math.PI / 2); heapGeo.scale(1, 0.32, 1);
    const heapMat = new THREE.MeshStandardMaterial({ color: '#7a4a32', roughness: 1, flatShading: true });
    const grubGeo = grubGeometry();
    const grubMat = new THREE.MeshPhysicalMaterial({ color: '#f3e2c2', roughness: 0.35, clearcoat: 1, sheen: 0.5, sheenColor: new THREE.Color('#fff4dd') });
    const goldMat = new THREE.MeshPhysicalMaterial({ color: '#f3b84a', roughness: 0.25, clearcoat: 1, emissive: '#6a3c00', emissiveIntensity: 0.4 });
    const SPOTS = [];
    const R2 = rng(23);
    for (let g = 0; SPOTS.length < 18 && g < 500; g++) {
      const x = (R2() - 0.5) * 70, z = 78 - R2() * 62;
      if (SPOTS.some(s => Math.hypot(s.x - x, s.z - z) < 7) || MOUNDS.some(([mx, mz]) => Math.hypot(x - mx, z - mz) < 4) || Math.hypot(x - START.x, z - START.z) < 6) continue;
      if (this.trees.some(t => Math.hypot(t.x - x, t.z - z) < 2)) continue;
      SPOTS.push({ x, z, gold: SPOTS.length % 6 === 5 });
    }
    this.spots = SPOTS.map(s => {
      const heap = new THREE.Mesh(heapGeo, heapMat); heap.position.set(s.x, H(s.x, s.z) - 0.04, s.z); heap.rotation.y = R2() * 6; heap.receiveShadow = true; S.add(heap);
      const grub = new THREE.Mesh(grubGeo, s.gold ? goldMat : grubMat); grub.visible = false; grub.castShadow = hi; S.add(grub);
      return { ...s, heap, grub, found: false, scent: 0, prog: 0, popT: -1 };
    });
    progress(0.55);

    // the armadillo
    const A = await instance('tatu_bola', { length: 0.95, groundY: 0, roughness: 0.62, clearcoat: hi ? 0.35 : 0.15, material: m => addRim(m, '#fff0d4', 0.28) });
    const rig = autoRig(A.root, armadilloRig);
    A.root.traverse(o => { if (o.isMesh) o.castShadow = true; });
    const roll = new THREE.Group(), body = new THREE.Group();
    this.ballR = 0.31;
    roll.position.y = this.ballR; body.position.y = -this.ballR; body.add(A.obj); roll.add(body);
    const pobj = new THREE.Group(); pobj.add(roll); S.add(pobj);
    this.player = { obj: pobj, roll, bones: rig.bones, pos: V(), vel: V(), yaw: 0, ph: 0, hp: 1, energy: 0.5, breath: 1, shell: 1, up: V(0, 1, 0),
      state: 'walk', under: 0, ball: 0, dig: 0, sniffT: 0, sniffK: 0, rollA: 0, stam: 1 };
    // the lump of soil that moves over you when you tunnel
    const lump = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.45, 1.3), new THREE.MeshStandardMaterial({ color: '#6a4330', roughness: 1, flatShading: true }));
    lump.visible = false; lump.castShadow = hi; S.add(lump); this.lump = lump;
    progress(0.68);

    // the maned wolf
    const W = await instance('lobo_guara', { length: 1.95, groundY: 0, roughness: 0.75, clearcoat: 0.1, material: m => addRim(m, '#ffc79a', 0.3) });
    const wr = autoRig(W.root, wolfRig);
    W.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
    S.add(W.obj);
    this.wolf = { obj: W.obj, bones: wr.bones, pos: V(), vel: V(), yaw: 0, ph: 0, mode: 'off', t: 0, scent: 0, crouch: 0, pounce: 0, sniff: 0, way: 0, defl: 0, leapFrom: V(), leapTo: V(), y: 0 };
    W.obj.visible = false;
    this.wolfMark = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.05, 40), new THREE.MeshBasicMaterial({ color: '#ff6b3d', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    this.wolfMark.rotation.x = -Math.PI / 2; S.add(this.wolfMark);
    progress(0.78);

    // fire: one billboard flame per burning cell
    const fGeo = new THREE.PlaneGeometry(1, 1); fGeo.translate(0, 0.5, 0);
    this.flames = new THREE.InstancedMesh(fGeo, flameMaterial(), 1100);
    const seeds = new Float32Array(1100); for (let i = 0; i < 1100; i++) seeds[i] = Math.random();
    this.flames.geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    this.flames.count = 0; this.flames.frustumCulled = false; S.add(this.flames);
    this.fireLight = new THREE.PointLight('#ff7a2e', 0, 30, 1.6); S.add(this.fireLight);
    this.smoke = new Bursts(hi ? 500 : 260, '#5a524c', false); S.add(this.smoke.points);
    this.embers = new Bursts(400, '#ffb04a', true); this.embers.gravity = -0.6; S.add(this.embers.points);

    // the sniff: a ring of scent rolling out over the ground
    this.sniffRing = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 64), new THREE.MeshBasicMaterial({ color: '#ffd28a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    this.sniffRing.rotation.x = -Math.PI / 2; S.add(this.sniffRing);

    // the burrow at the end
    const bg = new THREE.Group();
    const dirt = new THREE.Mesh(new THREE.SphereGeometry(1.6, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.2, 0.45, 1), new THREE.MeshStandardMaterial({ color: '#8a5236', roughness: 1, flatShading: true }));
    const mouth = new THREE.Mesh(new THREE.CircleGeometry(0.5, 14), new THREE.MeshBasicMaterial({ color: '#140c08' }));
    mouth.position.set(0, 0.35, -1.25); mouth.rotation.x = -0.5; mouth.rotation.y = Math.PI;
    bg.add(dirt, mouth); bg.position.set(BURROW.x, H(BURROW.x, BURROW.z) - 0.1, BURROW.z + 1.2); S.add(bg);

    this.dust = new Bursts(500, '#b48c64', false); this.dust.gravity = 6; S.add(this.dust.points);
    this.glow = new Bursts(400, '#ffd08a', true); S.add(this.glow.points);
    this.scentFx = new Bursts(300, '#ffcf7a', true); S.add(this.scentFx.points);
    this.motes = new Motes(hi ? 240 : 120, 30, '#fff1c8', 0.06); this.motes.mat.uniforms.uDrift.value.set(0.5, 0.1, 0.2); S.add(this.motes.points);
    this.spark = new Spark(S, { color: '#ffd9a0' });
    this.camLook = V(); this.camYaw = 0; this.camPitch = 0;
    progress(1);
  }

  abilityList() {
    const a = [{ id: 'sniff', key: 'Q', name: 'Sniff' }, { id: 'dig', key: 'F', name: 'Dig' }];
    if (this.chapter >= 1) a.push({ id: 'burrow', key: 'C', name: 'Burrow' });
    if (this.chapter >= 2) a.push({ id: 'ball', key: 'Space', name: 'Shell' });
    return a;
  }
  later(sec, fn) { this.timers.push({ t: sec, fn, ch: this.chapter }); }
  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  // ---------- light ----------
  setMood(kind) {
    this.mood = kind;
    const cfg = {
      morning: { sun: [0.55, 0.45, 0.4], col: '#ffe6c2', int: 2.3, hemi: ['#d8e4ee', '#7a5e44', 0.95], fog: ['#d6d4c8', 50, 280], zen: '#5f97c8', hor: '#e6dcc6', exp: 0.95 },
      fire: { sun: [-0.35, 0.42, 0.55], col: '#ffb36b', int: 2.1, hemi: ['#ffc79a', '#5a3a2a', 0.9], fog: ['#b58b6c', 22, 160], zen: '#8a7f7c', hor: '#e4a674', exp: 1.0 },
      dusk: { sun: [-0.7, 0.1, -0.7], col: '#ff9a5c', int: 1.7, hemi: ['#8fa2da', '#3a2e34', 0.8], fog: ['#606592', 28, 190], zen: '#1d2a5a', hor: '#ec8f60', exp: 1.12 },
    }[kind];
    this.sunDir = V(...cfg.sun).normalize();
    this.sun.color.set(cfg.col); this.sun.intensity = cfg.int;
    this.hemi.color.set(cfg.hemi[0]); this.hemi.groundColor.set(cfg.hemi[1]); this.hemi.intensity = cfg.hemi[2];
    this.scene.fog.color.set(cfg.fog[0]); this.scene.fog.near = cfg.fog[1]; this.scene.fog.far = cfg.fog[2];
    this.fogBase = cfg.fog;
    const su = this.sky.material.uniforms; su.uZen.value.set(cfg.zen); su.uHor.value.set(cfg.hor); su.uSun.value.copy(this.sunDir);
    this.engine.renderer.toneMappingExposure = cfg.exp;
    audio.night = kind === 'dusk';
    this.motes.mat.uniforms.uColor.value.set(kind === 'dusk' ? '#c9e7ff' : kind === 'fire' ? '#ffb46a' : '#fff1c8');
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    this.timers = [];
    const P = this.player, Wf = this.wolf;
    Object.assign(P, { hp: 1, energy: 0.5, breath: 1, shell: 1, state: 'walk', under: 0, ball: 0, dig: 0, sniffT: 0, sniffK: 0, rollA: 0, stam: 1, closeCall: false });
    P.vel.set(0, 0, 0);
    this.state = 'cine';
    ui.hud.clear(); ui.hud.meter2(null);
    this.spots.forEach(s => { s.found = false; s.scent = 0; s.prog = 0; s.popT = -1; s.grub.visible = false; s.heap.visible = chapter === 0; s.heap.scale.setScalar(1); });
    this.mounds.forEach(m => { m.prog = 0; m.open = false; m.left = 0; m.done = false; m.hole.visible = false; m.m.scale.set(1, 1, 1); });
    this.termites.visible = false; this.feast = null;
    this.grubs = 0; this.waveT = 0; this.waves = 0; this.spotT = 2; this.wayIdx = 1;
    Wf.obj.visible = false; Wf.mode = 'off'; Wf.scent = 0; Wf.defl = 0; Wf.way = 0; Wf.t = 0;
    this.wolfMark.material.opacity = 0;
    this.flames.count = 0; this.fireLight.intensity = 0; audio.fireLevel(0);
    if (chapter === 0) {
      this.fire.reset(); this.fire.wind.set(0, 0, 1);
      this.setMood('morning');
      P.pos.set(START.x, 0, START.z); P.yaw = 0; this.camYaw = 0;
      this.spark.place(V(0, H(0, 66) + 2.2, 66));
      ui.hud.chapter('I · Grubs');
      await ui.card('I', 'Grubs', 'Morning in the scrub. You are hungry and the grubs are under your feet. Smell them out, dig them up.');
      ui.hud.obj('Sniff out and dig up 10 grubs');
      this.prompt('<kbd>Q</kbd> sniff · walk to the glow · hold <kbd>F</kbd> to dig', 7000);
    } else if (chapter === 1) {
      this.fire.reset(); this.fire.wind.set(0, 0, 1);
      this.setMood('fire');
      P.pos.set(0, 0, 34); P.yaw = 0; this.camYaw = 0; P.energy = 1;
      this.spark.place(V(0, H(0, 10) + 2.4, 10));
      ui.hud.chapter('II · Fire Line');
      await ui.card('II', 'Fire Line', 'Dry season. The wind smells of smoke and the creek is a long way north. You will not outrun this.');
      ui.hud.alert('You can burrow now', false, 2400); audio.chime(587);
      ui.hud.obj('Reach the creek in the north');
      this.prompt('When the flames reach you, hold <kbd>C</kbd> to dig in and let the fire pass over · bare red earth does not burn', 8000);
      this.later(3.5, () => { this.fire.line(-58, -4, 58, -4); this.waves = 1; ui.hud.alert('Fire', true, 1600); audio.alert(); });
    } else {
      // the fire is out; what burned stays burned
      for (const k of this.fire.list) { this.fire.burn[k] = 0; this.fire.burnt[k] = 1; }
      this.fire.list = []; this.fire.heat.fill(0); this.fire.write();
      this.setMood('dusk');
      P.pos.set(WAYS[0][0], 0, WAYS[0][1]); P.yaw = 0; this.camYaw = 0; P.energy = 1;
      this.spark.place(V(WAYS[1][0], H(WAYS[1][0], WAYS[1][1]) + 2.6, WAYS[1][1]));
      ui.hud.chapter('III · The Sniffer');
      await ui.card('III', 'The Sniffer', 'Dusk on the far bank. Home is over two ridges, and the maned wolf hunts by nose. The ground here is too hard to dig.');
      ui.hud.alert('You learned Shell', false, 2400); audio.chime(523);
      ui.hud.obj('Get home over the ridges');
      this.placeWolfAhead();
      this.prompt('Hold <kbd>Space</kbd> to roll into a ball: nothing can bite through it · roll downhill to fly', 8000);
    }
    P.pos.y = H(P.pos.x, P.pos.z);
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  updateHud() {
    const P = this.player;
    if (this.chapter === 0) ui.hud.ticks(Math.min(10, this.grubs), 10);
    else if (this.chapter === 1) ui.hud.ticks(clamp(Math.floor((34 - P.pos.z) / (34 + 136) * 6), 0, 6), 6);
    else ui.hud.ticks(this.wayIdx - 1, 3);
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    for (const tm of this.timers) { tm.t -= dt; if (tm.t <= 0 && tm.ch === this.chapter) tm.fn(); }
    this.timers = this.timers.filter(tm => tm.t > 0 && tm.ch === this.chapter);
    if (this.state === 'play') this.control(dt, t);
    if (this.state === 'play' || this.state === 'cine' || this.state === 'final') this.simulate(dt, t);
    if (this.state === 'attract') this.attract(dt, t); else this.updateCamera(dt);
    if (this.chapter === 0) { this.spotsUpdate(dt, t); this.moundsUpdate(dt, t); }
    if (this.chapter === 1) this.fireUpdate(dt, t);
    if (this.chapter === 2) this.wolfUpdate(dt, t);
    this.spark.update(dt);
    this.dust.update(dt, 0, 2.2); this.glow.update(dt, 0.6, 1.2); this.scentFx.update(dt, 0.5, 1.4);
    this.smoke.update(dt, 1.1, 0.6); this.embers.update(dt, 1.2, 0.8);
    this.motes.update(this.camera);
    const P = this.player;
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).addScaledVector(this.sunDir, 80); }
    else this.sun.position.copy(this.sunDir).multiplyScalar(100);
    this.sky.position.copy(this.camera.position);
    const u = this.engine.grade.uniforms;
    const pp = P.pos.clone().add(V(0, 0.3, 0)).project(this.camera);
    u.uFocus.value = damp(u.uFocus.value, clamp(pp.y * 0.5 + 0.5, 0.25, 0.75), 6, dt);
    this._underK = damp(this._underK || 0, P.under > 0.5 ? 1 : 0, 6, dt);
    u.uSat.value = lerp(meta.grade.sat, 0.55, this._underK);
    u.uVignette.value = lerp(meta.grade.vignette, 0.75, this._underK);
  }

  control(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.45, 0.9);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 2.1 * dt;
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const dir = V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    this._fwd = fwd; this._dir = dir;
    // burrow
    const hard = this.chapter === 2 || P.pos.y < WATER + 0.1;
    const wantUnder = this.chapter >= 1 && input.down('KeyC') && P.breath > 0.02 && P.ball < 0.2;
    if (wantUnder && hard && input.hit('KeyC')) { ui.hud.toast(this.chapter === 2 ? 'Too hard to dig here' : 'Not in water', 1400); audio.thud(); }
    const goDown = wantUnder && !hard;
    if (goDown && P.under < 0.05) { audio.dig(); this.dust.emit(P.pos.clone().add(V(0, 0.2, 0)), 24, 3, 0.8, 0.4); }
    P.under = clamp(P.under + (goDown ? 1.8 : -2.6) * dt, 0, 1);
    if (P.under > 0 && !goDown && P.under < 0.5 && P._wasUnder) { P._wasUnder = false; this.surfaced(); }
    if (P.under > 0.9) P._wasUnder = true;
    // shell
    const wantBall = this.chapter >= 2 && input.down('Space') && P.shell > 0.02 && P.under < 0.05;
    if (wantBall && P.ball < 0.05) { audio.roll(); P.ballAt = t; }
    P.ball = clamp(P.ball + (wantBall ? 7 : -4) * dt, 0, 1);
    P.shell = clamp(P.shell + (P.ball > 0.5 ? -0.09 : 0.12) * dt, 0, 1);
    // dig
    const wantDig = input.down('KeyF') && P.ball < 0.1 && P.under < 0.1;
    P.dig = damp(P.dig, wantDig ? 1 : 0, 12, dt);
    // sniff
    P.sniffT = Math.max(0, P.sniffT - dt);
    if (input.hit('KeyQ') && P.sniffT <= 0 && P.under < 0.1) this.sniff();
    // walking
    const trot = input.any('ShiftLeft', 'ShiftRight') && P.stam > 0.05 && fwd > 0 && P.under < 0.1;
    P.stam = clamp(P.stam + (trot ? -0.25 : 0.18) * dt, 0, 1);
    let speed = P.under > 0.5 ? 3.4 : trot ? 6.6 : 4.0;
    if (P.dig > 0.3) speed *= 0.1;
    if (P.pos.y < WATER - 0.05) speed *= 0.55;
    if (P.ball > 0.5) {
      // a ball is pushed, not walked
      P.vel.addScaledVector(dir, fwd * 3 * dt);
    } else {
      const want = dir.clone().multiplyScalar(fwd * speed);
      P.vel.x = damp(P.vel.x, want.x, 9, dt); P.vel.z = damp(P.vel.z, want.z, 9, dt);
    }
    ui.hud.ability('sniff', 1 - P.sniffT / 2.2, false);
    ui.hud.ability('dig', 1, P.dig > 0.5);
    if (this.chapter >= 1) ui.hud.ability('burrow', P.breath, P.under > 0.5);
    if (this.chapter >= 2) ui.hud.ability('ball', P.shell, P.ball > 0.5);
  }

  sniff() {
    const P = this.player;
    P.sniffT = 2.2; P.sniffK = 1; this.ringT = 0;
    audio.sniff();
    if (this.chapter !== 0) return;
    let far = null, fd = Infinity;
    for (const s of this.spots) {
      if (s.found) continue;
      const d = Math.hypot(s.x - P.pos.x, s.z - P.pos.z);
      if (d < 24) s.scent = 1;
      else if (d < fd) { fd = d; far = s; }
    }
    // nothing close: a thread of scent drifts off toward the nearest one
    if (far && !this.spots.some(s => !s.found && s.scent > 0.5)) {
      const to = V(far.x - P.pos.x, 0, far.z - P.pos.z).normalize();
      for (let i = 0; i < 14; i++) this.later(i * 0.05, () => this.scentFx.emit(P.pos.clone().add(V(0, 0.4, 0)).addScaledVector(to, 1 + i * 0.6), 2, 0.3, 1.6, 0.35, undefined, 0.5, to.clone().multiplyScalar(2.5)));
    }
  }

  surfaced() {
    const P = this.player;
    audio.dig(); this.dust.emit(P.pos.clone().add(V(0, 0.2, 0)), 30, 3.5, 0.9, 0.45);
    if (P.closeCall && this.chapter === 1) { this.addScore(300, P.pos.clone().add(V(0, 1, 0)), 'close call'); P.closeCall = false; }
  }

  simulate(dt, t) {
    const P = this.player;
    const e = 0.35;
    const gx = (H(P.pos.x + e, P.pos.z) - H(P.pos.x - e, P.pos.z)) / (2 * e), gz = (H(P.pos.x, P.pos.z + e) - H(P.pos.x, P.pos.z - e)) / (2 * e);
    if (P.ball > 0.5) {
      // rolling: the slope does the work, the grass slows you a little
      P.vel.x -= gx * 15 * dt; P.vel.z -= gz * 15 * dt;
      const f = Math.exp(-0.45 * dt); P.vel.x *= f; P.vel.z *= f;
      const sp = Math.hypot(P.vel.x, P.vel.z); if (sp > 17) { P.vel.x *= 17 / sp; P.vel.z *= 17 / sp; }
    }
    P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
    // trees and mounds push you out
    for (const tr of this.trees) {
      const dx = P.pos.x - tr.x, dz = P.pos.z - tr.z, d = Math.hypot(dx, dz), r = tr.r + 0.35;
      if (d < r && d > 1e-4) { P.pos.x = tr.x + dx / d * r; P.pos.z = tr.z + dz / d * r; if (P.ball > 0.5) this.bounce(dx / d, dz / d); }
    }
    for (const m of this.mounds) {
      const dx = P.pos.x - m.x, dz = P.pos.z - m.z, d = Math.hypot(dx, dz), r = 1.55;
      if (d < r && d > 1e-4) { P.pos.x = m.x + dx / d * r; P.pos.z = m.z + dz / d * r; if (P.ball > 0.5) this.bounce(dx / d, dz / d); }
    }
    P.pos.x = clamp(P.pos.x, -68, 68); P.pos.z = clamp(P.pos.z, -284, 100);
    const g = H(P.pos.x, P.pos.z);
    P.pos.y = Math.max(g, WATER - 0.28);
    const n = V(-gx, 1, -gz).normalize();
    P.up.lerp(P.ball > 0.5 ? V(0, 1, 0) : n, 1 - Math.exp(-10 * dt)).normalize();
    const sp = Math.hypot(P.vel.x, P.vel.z);
    if (sp > 0.3) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), P.ball > 0.5 ? 6 : 11, dt);
    // breath underground
    if (P.under > 0.5) {
      P.breath = Math.max(0, P.breath - dt / 10);
      if (P.breath <= 0 && !this._airMsg) { this._airMsg = true; ui.hud.alert('Out of air', true, 1300); audio.hurt(); }
    } else { P.breath = Math.min(1, P.breath + dt * 0.3); if (P.breath > 0.3) this._airMsg = false; }
    if (this.chapter === 1) ui.hud.meter2(P.breath < 0.999 || P.under > 0.1 ? P.breath : null, 'Air');
    if (this.chapter === 2) ui.hud.meter2(P.shell < 0.999 || P.ball > 0.1 ? P.shell : null, 'Shell');
    // pose
    P.ph += sp * dt * 5.5;
    const k = P.ball > 0.5 ? 0 : clamp(sp / 4, 0, 1.2);
    P.sniffK = Math.max(0, P.sniffK - dt * 1.4);
    armadilloPose(P.bones, P.ph, k, t, { ball: P.ball, dig: P.dig, sniff: P.sniffK });
    const fwd = V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    const right = V().crossVectors(fwd, P.up).normalize();
    const f2 = V().crossVectors(P.up, right).normalize();
    P.obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, P.up, f2.negate()));
    P.obj.position.copy(P.pos).addScaledVector(P.up, -P.under * 0.7);
    if (P.ball > 0.5) P.rollA -= sp / this.ballR * dt;
    else { const r = P.rollA % (Math.PI * 2); P.rollA = damp(r, Math.abs(r) > Math.PI ? Math.sign(r) * Math.PI * 2 : 0, 10, dt); }
    P.roll.rotation.x = P.rollA;
    P.obj.visible = P.under < 0.55;
    // tunnelling shows as a lump of soil moving over you
    this.lump.visible = P.under > 0.4;
    if (this.lump.visible) {
      this.lump.position.set(P.pos.x, g - 0.02 + Math.sin(t * 18) * 0.015, P.pos.z); this.lump.rotation.y = P.yaw;
      this.lump.scale.setScalar(0.8 + P.under * 0.3);
      if (sp > 0.5 && Math.random() < dt * 14) this.dust.emit(P.pos.clone().add(V(0, 0.15, 0)), 2, 1.6, 0.6, 0.3);
    }
    if (P.dig > 0.4 && Math.random() < dt * 22) { this.dust.emit(P.pos.clone().addScaledVector(fwd, 0.45).add(V(0, 0.1, 0)), 2, 2.6, 0.6, 0.3, undefined, 0.6, fwd.clone().multiplyScalar(-2.5).add(V(0, 2.5, 0))); if (Math.random() < 0.35) audio.dig(); }
    if (P.ball > 0.5 && sp > 4 && Math.random() < dt * 10) this.dust.emit(P.pos.clone().add(V(0, 0.1, 0)), 1, 1, 0.5, 0.35);
    // sniff ring
    if (this.ringT !== undefined && this.ringT < 1) {
      this.ringT += dt / 0.9;
      const r = ease.out(this.ringT) * 24;
      this.sniffRing.position.set(P.pos.x, P.pos.y + 0.3, P.pos.z); this.sniffRing.scale.setScalar(Math.max(0.01, r));
      this.sniffRing.material.opacity = (1 - this.ringT) * 0.55;
    } else this.sniffRing.material.opacity = 0;
    if (this.state !== 'play') return;
    // energy and health
    if (this.chapter === 0) {
      P.energy = Math.max(0, P.energy - dt * 0.009);
      ui.hud.meter2(P.energy, P.energy < 0.15 ? 'Energy · starving' : 'Energy');
      if (P.energy <= 0) { P.hp -= dt * 0.04; if (!this._hungry) { this._hungry = true; ui.hud.alert('Starving. Eat something', true, 1800); } } else this._hungry = false;
    }
    P.hp = Math.min(1, P.hp + dt * 0.01);
    ui.hud.vital(P.hp, 'Vitality');
    this.updateHud();
    if (P.hp <= 0) return this.chapter === 1 ? this.onFail?.('The fire caught you. Dig in before it arrives, keep digging through it, and come up on the black ground behind.', 'Burned') : this.chapter === 2 ? this.onFail?.('The wolf got you. Curl up just before it lands.', 'Caught') : this.onFail?.('Too weak to go on. Grubs first, then the mound.', 'Starved');
    if (this.chapter === 2) this.ch3Logic(dt, t);
  }

  bounce(nx, nz) {
    const P = this.player, d = P.vel.x * nx + P.vel.z * nz;
    if (d < 0) { P.vel.x -= 1.6 * d * nx; P.vel.z -= 1.6 * d * nz; if (-d > 3) { audio.thud(); this.shake(Math.min(0.4, -d * 0.04)); } }
  }

  hurt(k, from) {
    const P = this.player;
    P.hp -= k; this.breakCombo();
    if (from) { const a = P.pos.clone().sub(from).setY(0).normalize(); P.vel.addScaledVector(a, 6); }
    this.shake(0.6); this.hitstop(90);
    this.engine.grade.uniforms.uHurt.value = 0.7;
    audio.hurt();
  }

  // ---------- chapter I: grubs and termites ----------
  spotsUpdate(dt, t) {
    const P = this.player, fwd = V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    const snout = P.pos.clone().addScaledVector(fwd, 0.45);
    let near = null;
    for (const s of this.spots) {
      if (s.found) {
        if (s.popT >= 0) {
          s.popT += dt;
          const k = clamp(s.popT / 0.45, 0, 1);
          s.grub.position.set(s.x, H(s.x, s.z) + Math.sin(k * Math.PI) * 0.7 + 0.05, s.z);
          s.grub.rotation.set(Math.sin(t * 20) * 0.4, t * 3, Math.sin(t * 13) * 0.5);
          if (k >= 1) { s.popT = -1; s.grub.visible = false; this.eatGrub(s); }
        }
        continue;
      }
      s.scent = Math.max(0, s.scent - dt * 0.11);
      if (s.scent > 0 && Math.random() < dt * 10 * s.scent) this.scentFx.emit(V(s.x, H(s.x, s.z) + 0.15, s.z), 1, 0.25, 1.8, 0.45 * (0.5 + s.scent), undefined, 0.8, V(0, 0.9, 0));
      const d = Math.hypot(s.x - snout.x, s.z - snout.z);
      if (d < 1.25 && (!near || d < near.d)) near = { s, d };
    }
    if (P.dig > 0.5 && this.state === 'play') {
      if (near) {
        const s = near.s;
        s.prog += dt / 0.75;
        s.heap.scale.set(1 + s.prog * 0.5, 1 - s.prog * 0.6, 1 + s.prog * 0.5);
        if (s.prog >= 1) {
          s.found = true; s.popT = 0; s.grub.visible = true; s.heap.visible = false;
          this.dust.emit(V(s.x, H(s.x, s.z) + 0.2, s.z), 26, 3.5, 0.8, 0.4);
          audio.grab(); this.shake(0.12);
        }
        this._dryT = 0;
      } else if (!this.mounds.some(m => Math.hypot(m.x - P.pos.x, m.z - P.pos.z) < 2.6)) {
        this._dryT = (this._dryT || 0) + dt;
        if (this._dryT > 1.1 && !this._dryMsg) { this._dryMsg = true; ui.hud.toast('Nothing here. Sniff first', 1800); }
      }
    } else if (near && near.s.prog > 0 && P.dig < 0.2) near.s.prog = Math.max(0, near.s.prog - dt * 0.5);
    if (!P.dig) this._dryT = 0;
    // the light drifts to the nearest grub you have smelled, or toward the next patch
    let best = null, bd = Infinity;
    for (const s of this.spots) if (!s.found) { const d = Math.hypot(s.x - P.pos.x, s.z - P.pos.z) * (s.scent > 0.1 ? 0.5 : 1); if (d < bd) { bd = d; best = s; } }
    if (this.grubs >= 10) { const m = this.nearestMound(); if (m) this.spark.goTo(V(m.x, H(m.x, m.z) + m.h + 1.4, m.z)); }
    else if (best) this.spark.goTo(V(best.x, H(best.x, best.z) + 2.2, best.z));
  }

  eatGrub(s) {
    const P = this.player;
    this.grubs++;
    const pts = s.gold ? 700 : 250;
    this.addScore(pts, V(s.x, H(s.x, s.z) + 1, s.z), s.gold ? 'fat grub' : 'grub');
    P.energy = Math.min(1, P.energy + (s.gold ? 0.3 : 0.14)); P.hp = Math.min(1, P.hp + 0.05);
    audio.eat(this.grubs);
    this.glow.emit(V(s.x, H(s.x, s.z) + 0.4, s.z), 16, 2.2, 0.6, 0.35, s.gold ? new THREE.Color('#ffcf5a') : undefined);
    this.hitstop(40);
    this.updateHud();
    if (this.grubs === 10) {
      ui.hud.alert('Ten grubs', false, 1800); audio.chime(660);
      ui.hud.obj('Break into a termite mound and feast');
      this.prompt('Hold <kbd>F</kbd> at the foot of a mound to dig through the crust', 6000);
    }
  }

  nearestMound() { const P = this.player; let b = null, bd = Infinity; for (const m of this.mounds) if (!m.done) { const d = Math.hypot(m.x - P.pos.x, m.z - P.pos.z); if (d < bd) { bd = d; b = m; } } return b; }

  moundsUpdate(dt, t) {
    const P = this.player;
    for (const m of this.mounds) {
      const d = Math.hypot(m.x - P.pos.x, m.z - P.pos.z);
      if (!m.open) {
        if (d < 2.5 && P.dig > 0.5 && this.state === 'play') {
          m.prog += dt / 2.4;
          m.m.position.x = Math.sin(t * 60) * 0.02 * m.prog;
          if (Math.random() < dt * 4) audio.crack();
          if (m.prog >= 1) this.openMound(m);
        } else m.m.position.x = 0;
        continue;
      }
      if (m.done) continue;
      // the feast: termites keep coming while you hold your nose in the hole, and the soldiers bite
      if (d < 2.7 && P.dig > 0.5 && this.state === 'play') {
        this.feastT = (this.feastT || 0) + dt;
        while (this.feastT > 0.09 && m.left > 0) {
          this.feastT -= 0.09; m.left--;
          this.addScore(40, null, null); P.energy = Math.min(1, P.energy + 0.012);
          if (m.left % 5 === 0) audio.eat(30 - m.left);
        }
        P.hp -= dt * 0.035;
        if (Math.random() < dt * 1.5) { this.engine.grade.uniforms.uHurt.value = 0.3; ui.hud.toast('Soldiers bite', 700); }
        if (m.left <= 0) {
          m.done = true; this.termites.visible = false;
          this.addScore(1200, V(m.x, H(m.x, m.z) + 2, m.z), 'termite feast');
          if (this.grubs >= 10) this.finishCh0();
          else { ui.hud.toast('Full of termites. The grubs are still out there', 2200); }
        }
      }
    }
    // crawling termites
    if (this.feast && !this.feast.done) {
      const m = this.feast, base = H(m.x, m.z);
      const share = m.left / 30;
      this.termSeeds.forEach((s, i) => {
        const a = s.a + t * s.s * (i % 2 ? 1 : -1), r = s.r * (0.6 + 0.4 * Math.sin(t * 0.7 + i));
        this.termPos.set([m.x + Math.cos(a) * r, base + 0.06 + (i / 80 > share ? -5 : 0), m.z + Math.sin(a) * r], i * 3);
      });
      this.termites.geometry.attributes.position.needsUpdate = true;
    }
  }

  openMound(m) {
    m.open = true; m.left = 30; this.feast = m;
    m.hole.visible = true; m.m.scale.set(1, 0.94, 1);
    const top = V(m.x, H(m.x, m.z) + 1, m.z);
    this.dust.emit(top, 60, 6, 1.2, 0.6, new THREE.Color('#9a5a3a'));
    audio.crack(); audio.thud(); this.shake(0.5); this.hitstop(80);
    this.addScore(800, top.clone().add(V(0, 1.5, 0)), 'broke in');
    this.termites.visible = true;
    ui.hud.toast('Termites! Keep digging to eat', 1800);
  }

  async finishCh0() {
    this.state = 'cine';
    ui.hud.toast('Fed. The wind smells of smoke.', 2200);
    audio.swell();
    this.later(2.2, () => { this.state = 'play'; this.complete(1); });
  }

  // ---------- chapter II: the fire line ----------
  fireUpdate(dt, t) {
    const F = this.fire, P = this.player;
    F.acc += dt;
    if (F.acc > 0.1) { F.step(F.acc); F.acc = 0; }
    // flames
    const o = this._fo || (this._fo = new THREE.Object3D());
    let n = 0, nearD = Infinity, nx = 0, nzz = 0;
    const list = F.list;
    for (let q = 0; q < list.length && n < 1100; q++) {
      const k = list[q], i = k % FW, j = (k / FW) | 0;
      const x = FX0 + (i + 0.5) * CELL, z = FZ0 + (j + 0.5) * CELL;
      const life = F.burn[k];
      const s = clamp(life, 0, 1) * clamp((4.3 - life) * 1.6, 0.25, 1) * (0.7 + F.fuel[k] * 0.9);
      o.position.set(x + Math.sin(k) * 0.4, H(x, z) - 0.1, z + Math.cos(k * 1.7) * 0.4);
      o.scale.set(1.5 * s + 0.2, 2.2 * s + 0.3, 1); o.updateMatrix();
      this.flames.setMatrixAt(n++, o.matrix);
      const d = Math.hypot(x - P.pos.x, z - P.pos.z);
      if (d < nearD) { nearD = d; nx = x; nzz = z; }
      if (d < 45 && Math.random() < dt * 0.9) this.smoke.emit(V(x, H(x, z) + 1.2, z), 1, 0.8, 4.5, 2.2 + Math.random() * 1.5, undefined, 1.2, V(F.wind.x * 1.5, 1.6, F.wind.z * 1.5));
      if (d < 30 && Math.random() < dt * 0.6) this.embers.emit(V(x, H(x, z) + 0.8, z), 1, 1.5, 1.8, 0.08, undefined, 0.6, V(F.wind.x * 2, 2.5, F.wind.z * 2));
    }
    this.flames.count = n; this.flames.instanceMatrix.needsUpdate = true;
    const near = list.length ? clamp(1 - (nearD - 3) / 35, 0, 1) : 0;
    this._fireNear = damp(this._fireNear || 0, near, 3, dt);
    if (list.length) { this.fireLight.position.set(nx, H(nx, nzz) + 2, nzz); this.fireLight.intensity = damp(this.fireLight.intensity, 10 * this._fireNear * (0.85 + Math.random() * 0.3), 12, dt); }
    else this.fireLight.intensity = damp(this.fireLight.intensity, 0, 3, dt);
    audio.fireLevel(this._fireNear * (P.under > 0.5 ? 0.45 : 1));
    this.scene.fog.far = lerp(this.fogBase[2], 75, this._fireNear * 0.8);
    this.engine.grade.uniforms.uWarp.value = 0.0025 * this._fireNear;
    if (this.state !== 'play') return;
    // the heat
    if (P.under < 0.5) {
      const h = F.hotAt(P.pos.x, P.pos.z), em = F.emberAt ? F.emberAt(P.pos.x, P.pos.z) : 0;
      if (h > 0 || em > 0.3) {
        P.hp -= (h * 0.42 + em * 0.04) * dt;
        this.engine.grade.uniforms.uHurt.value = Math.max(this.engine.grade.uniforms.uHurt.value, h * 0.6);
        if (h > 0.5 && !this._burnMsg) { this._burnMsg = true; ui.hud.alert('Too hot! Dig in', true, 1200); audio.hurt(); this.breakCombo(); }
      } else this._burnMsg = false;
    } else if (F.hotAt(P.pos.x, P.pos.z) > 0.5) {
      if (!P.closeCall) { P.closeCall = true; }
      if (Math.random() < dt * 3) this.shake(0.08);
    }
    // sparks carried ahead on the wind start small new fires near you
    this.spotT -= dt;
    if (this.spotT <= 0 && list.length && nearD < 40) {
      this.spotT = 2.4 + Math.random() * 1.8;
      const a = Math.random() * 6.28, r = 9 + Math.random() * 9;
      if (F.igniteAt(P.pos.x + Math.cos(a) * r, P.pos.z + Math.sin(a) * r)) audio.crack();
    }
    // the wind turns
    if (this.waves === 1 && P.pos.z < -32) {
      this.waves = 2; F.wind.set(-1, 0, 0.25).normalize();
      F.line(56, -36, 56, -128);
      ui.hud.alert('The wind turned', true, 1800); audio.alert(); this.shake(0.2);
    }
    if (this.waves === 2 && P.pos.z < -98) {
      this.waves = 3; F.wind.set(0, 0, 1);
      for (let x = -58; x <= 58; x += 1.4) F.igniteAt(x, creekZ(x) + 9);
      ui.hud.alert('Fire between you and the water', true, 1800); audio.alert();
    }
    const ways = [[0, -30], [0, -70], [0, -112], [P.pos.x, creekZ(P.pos.x)]];
    const wi = P.pos.z > -25 ? 0 : P.pos.z > -65 ? 1 : P.pos.z > -105 ? 2 : 3;
    this.spark.goTo(V(ways[wi][0], H(ways[wi][0], ways[wi][1]) + 2.6, ways[wi][1]));
    this.updateHud();
    if (P.pos.z < creekZ(P.pos.x) + 3 && P.under < 0.5) {
      this.dust.emit(P.pos.clone(), 20, 3, 0.6, 0.3, new THREE.Color('#bcd3d6'));
      audio.splash(); this.addScore(1500, P.pos.clone().add(V(0, 1, 0)), 'the creek');
      this.addScore(Math.round(P.hp * 1000), P.pos.clone().add(V(0, 1.6, 0)), 'unburnt');
      ui.hud.toast('Safe in the water', 1800);
      this.state = 'cine';
      this.later(2, () => { this.state = 'play'; this.complete(2); });
    }
  }

  // ---------- chapter III: the wolf ----------
  ch3Logic(dt, t) {
    const P = this.player;
    const w = WAYS[this.wayIdx];
    if (!w) return;
    const d = Math.hypot(w[0] - P.pos.x, w[1] - P.pos.z);
    if (this.wayIdx < WAYS.length - 1 && d < 7) {
      this.wayIdx++;
      this.addScore(600, P.pos.clone().add(V(0, 1, 0)), 'over the ridge');
      audio.chime(587 + this.wayIdx * 80);
      const nw = WAYS[this.wayIdx];
      this.spark.goTo(V(nw[0], H(nw[0], nw[1]) + 2.6, nw[1]));
      if (this.wolf.mode === 'give' || this.wolf.mode === 'gone') this.placeWolfAhead();
      this.updateHud();
    } else if (this.wayIdx === WAYS.length - 1 && d < 2.6) this.finale();
    // a ball rolling fast down a slope is worth something
    if (P.ball > 0.5) { const sp = Math.hypot(P.vel.x, P.vel.z); if (sp > 9) { this._rollPts = (this._rollPts || 0) + sp * dt * 6; if (this._rollPts > 100) { this._rollPts -= 100; this.addScore(100, null, null); } } }
  }

  placeWolfAhead() {
    const W = this.wolf, w = WAYS[Math.min(WAYS.length - 1, this.wayIdx)];
    W.pos.set(w[0] + (Math.random() < 0.5 ? -14 : 14), 0, w[1] + 6);
    W.mode = 'roam'; W.t = 0; W.scent = 0; W.defl = 0; W.way = 0; W.obj.visible = true;
  }

  wolfUpdate(dt, t) {
    const W = this.wolf, P = this.player;
    if (W.mode === 'off') return;
    W.t += dt;
    const to = V(P.pos.x - W.pos.x, 0, P.pos.z - W.pos.z), dist = to.length();
    to.normalize();
    let speed = 0, k = 0, face = null, crouch = 0, sniff = 0, pounce = 0, lift = 0;
    const play = this.state === 'play';
    const moving = Math.hypot(P.vel.x, P.vel.z) > 1;
    // the wind blows north, so the wolf smells you when it is north of you
    const wind = V(0, 0, -1);
    const down = -to.x * wind.x - to.z * wind.z;
    const cover = COVER.some(([cx, cz, r]) => Math.hypot(P.pos.x - cx, P.pos.z - cz) < r);
    if (play && (W.mode === 'roam' || W.mode === 'sniff')) {
      let gain = 0;
      if (dist < 34 && down > 0.2) gain += (1 - dist / 34) * 1.7;
      if (dist < 16 && !cover && moving) gain += P.ball > 0.5 ? 0.5 : 1.2;
      W.scent = clamp(W.scent + (gain - 0.15) * dt, 0, 1.2);
      if (W.scent >= 1) { W.mode = 'track'; W.t = 0; audio.growl(0.7); ui.hud.alert('It has your scent', true, 1500); }
    }
    switch (W.mode) {
      case 'roam': {
        const base = WAYS[Math.min(WAYS.length - 1, this.wayIdx)];
        const pts = [[base[0] - 12, base[1] + 4], [base[0] + 12, base[1] + 2], [base[0] + 4, base[1] - 8]];
        const p = pts[W.way % 3], d = Math.hypot(p[0] - W.pos.x, p[1] - W.pos.z);
        face = V(p[0] - W.pos.x, 0, p[1] - W.pos.z).normalize(); speed = 2.4; k = 0.6;
        if (d < 1.5) { W.way++; W.mode = 'sniff'; W.t = 0; }
        break;
      }
      case 'sniff': sniff = 1; if (W.t > 2.2) { W.mode = 'roam'; W.t = 0; } if (W.t > 0.3 && W.t < 0.35) audio.sniff(); break;
      case 'track':
        face = to; speed = 7; k = 1.6;
        if (dist < 7) { W.mode = 'stalk'; W.t = 0; }
        if (dist > 45) { W.mode = 'roam'; W.scent = 0.3; }
        if (Math.random() < dt * 0.6) audio.growl(0.4);
        break;
      case 'stalk':
        face = to; crouch = 1; speed = dist > 4 ? Math.max(2.2, Math.hypot(P.vel.x, P.vel.z) + 0.6) : 0; k = speed ? 0.45 : 0;
        if (W.t > 1.4 || dist < 4.2) { W.mode = 'windup'; W.t = 0; W.leapTo.copy(P.pos).addScaledVector(P.vel, 0.45); audio.growl(1); }
        break;
      case 'windup':
        face = to; crouch = 1; pounce = W.t / 0.55 * 0.3;
        W.leapTo.copy(P.pos).addScaledVector(P.vel, 0.55);
        this.wolfMark.position.set(W.leapTo.x, H(W.leapTo.x, W.leapTo.z) + 0.05, W.leapTo.z);
        this.wolfMark.material.opacity = 0.35 + 0.4 * Math.sin(W.t * 30) ** 2;
        if (W.t > (W._quick ? 0.25 : 0.55)) { W._quick = false; W.mode = 'leap'; W.t = 0; W.leapFrom.copy(W.pos); audio.whoosh(); }
        break;
      case 'leap': {
        const u = clamp(W.t / 0.6, 0, 1);
        W.pos.lerpVectors(W.leapFrom, W.leapTo, u); lift = Math.sin(u * Math.PI) * 1.4; pounce = 1;
        face = V(W.leapTo.x - W.leapFrom.x, 0, W.leapTo.z - W.leapFrom.z).normalize();
        if (u >= 1) { this.wolfMark.material.opacity = 0; this.wolfLand(t); }
        break;
      }
      case 'stagger': k = 0.3; speed = -1.2; face = to; if (W.t > 2.2) { W.mode = W.defl >= 2 ? 'give' : 'paw'; W.t = 0; if (W.mode === 'give') { ui.hud.toast('It gave up on you', 2000); this.addScore(1000, W.pos.clone().add(V(0, 1.5, 0)), 'not worth it'); } } break;
      case 'recover': face = to; if (W.t > 1.2) { W.mode = 'stalk'; W.t = 0; } break;
      case 'paw':
        face = to; sniff = 0.6;
        if (dist > 1.5) { speed = 2.5; k = 0.5; } else if (P.ball > 0.5) { P.vel.addScaledVector(to, 2.5 * dt); if (Math.random() < dt * 2) audio.thud(); }
        if (P.ball < 0.3 && dist < 2.6 && W.t > 0.3) { W.mode = 'windup'; W._quick = true; W.t = 0; W.leapTo.copy(P.pos); }
        else if (W.t > 3.5) { W.mode = 'stalk'; W.t = 0; }
        break;
      case 'give': face = to.clone().negate(); speed = 3; k = 0.7; if (W.t > 10) { W.obj.visible = false; W.mode = 'gone'; } break;
      case 'gone': break;
      case 'miss': face = to; if (W.t > 0.9) { W.mode = 'stalk'; W.t = 0; } break;
    }
    if (W.mode === 'gone') return;
    if (face) { W.yaw = angleDamp(W.yaw, Math.atan2(-face.x, -face.z), 6, dt); }
    if (speed && W.mode !== 'leap') { const fw = V(-Math.sin(W.yaw), 0, -Math.cos(W.yaw)); W.pos.addScaledVector(fw, speed * dt); }
    // keep off trees
    for (const tr of this.trees) { const dx = W.pos.x - tr.x, dz = W.pos.z - tr.z, d = Math.hypot(dx, dz), r = tr.r + 0.5; if (d < r && d > 1e-4) { W.pos.x = tr.x + dx / d * r; W.pos.z = tr.z + dz / d * r; } }
    W.crouch = damp(W.crouch, crouch, 8, dt); W.sniff = damp(W.sniff, sniff, 5, dt); W.pounce = damp(W.pounce, pounce, 14, dt);
    W.ph += Math.abs(speed) * dt * 2.6;
    W.k = damp(W.k || 0, k, 6, dt);
    quadPose(W.bones, W.ph, W.k, t, { crouch: W.crouch, sniff: W.sniff, pounce: W.pounce });
    W.pos.y = Math.max(H(W.pos.x, W.pos.z), WATER - 0.3);
    W.obj.position.set(W.pos.x, W.pos.y + lift - W.crouch * 0.12, W.pos.z);
    W.obj.rotation.y = W.yaw;
  }

  wolfLand(t) {
    const W = this.wolf, P = this.player;
    const d = Math.hypot(P.pos.x - W.pos.x, P.pos.z - W.pos.z);
    this.dust.emit(W.pos.clone().add(V(0, 0.2, 0)), 16, 2.5, 0.6, 0.4);
    W.t = 0;
    if (d > 1.5) { W.mode = 'miss'; audio.thud(); return; }
    if (P.ball > 0.5) {
      const perfect = t - (P.ballAt || -9) < 0.35;
      W.defl++; W.mode = 'stagger';
      const away = V(P.pos.x - W.pos.x, 0, P.pos.z - W.pos.z).normalize();
      P.vel.addScaledVector(away, 7);
      audio.crack(); audio.thud(); this.shake(0.5); this.hitstop(perfect ? 140 : 80);
      this.glow.emit(P.pos.clone().add(V(0, 0.4, 0)), perfect ? 30 : 14, 4, 0.5, 0.3);
      this.addScore(500, P.pos.clone().add(V(0, 1.2, 0)), 'shell');
      if (perfect) { this.addScore(700, P.pos.clone().add(V(0, 1.8, 0)), 'perfect curl'); ui.hud.toast('Perfect', 900); }
    } else {
      W.mode = 'recover';
      this.hurt(0.34, W.pos);
      ui.hud.alert('Bitten. Curl up before it lands', true, 1500);
    }
  }

  async finale() {
    if (this.state !== 'play') return;
    this.state = 'final';
    ui.cine(true); ui.hud.prompt(null); ui.hud.meter2(null);
    this.wolf.mode = this.wolf.mode === 'gone' ? 'gone' : 'give';
    this.wayIdx = WAYS.length; this.updateHud();
    this.addScore(2000, this.player.pos.clone().add(V(0, 1, 0)), 'home');
    audio.swell(); audio.dig();
    this.finaleT = 0;
    const P = this.player;
    P.vel.set(0, 0, 0);
    const go = () => { if (this.state !== 'final') return; P.under = Math.min(1, P.under + 0.02); P.dig = 1; if (P.under < 1) requestAnimationFrame(go); };
    this.later(1.2, go);
    this.later(6, async () => {
      await ui.fade(true, true);
      ui.cine(false);
      this.state = 'done';
      this.onComplete?.();
    });
  }

  async complete(next) {
    if (this.state !== 'play') return;
    this.state = 'cine';
    await ui.fade(true);
    this.start(next);
    ui.fade(false);
  }

  // ---------- camera ----------
  updateCamera(dt) {
    const P = this.player;
    let dist = 3.2 + P.ball * 0.8 + P.under * 1.4, pitch = 0.36 + this.camPitch + P.under * 0.2;
    let look = P.pos.clone().add(V(-Math.sin(this.camYaw) * 1.3, 0.3, -Math.cos(this.camYaw) * 1.3));
    if (this.state === 'final') {
      this.finaleT = (this.finaleT || 0) + dt;
      dist = 4 + this.finaleT * 2.4; pitch = 0.35 + this.finaleT * 0.06;
      this.camYaw += dt * 0.15;
      look = P.pos.clone().add(V(0, 0.4 + this.finaleT * 0.3, 0));
    }
    const off = V(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(dist);
    const want = P.pos.clone().add(off).add(V(0, 0.3, 0));
    const mx = (want.x + P.pos.x) / 2, mz = (want.z + P.pos.z) / 2;
    want.y = Math.max(want.y, H(want.x, want.z) + 0.45, H(mx, mz) + 0.55 + (P.under > 0.5 ? 0.3 : 0));
    this.camera.position.lerp(want, 1 - Math.exp(-7 * dt));
    const W = this.wolf;
    if (this.chapter === 2 && W.obj.visible && ['stalk', 'windup', 'leap', 'paw'].includes(W.mode)) look.lerp(W.pos.clone().add(V(0, 0.6, 0)), 0.3);
    this.camLook.lerp(look, 1 - Math.exp(-9 * dt));
    this.camera.lookAt(this.camLook);
    const sp = Math.hypot(P.vel.x, P.vel.z);
    const fov = 60 + clamp(sp - 6, 0, 10) * 0.9;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }

  attract(dt, t) {
    const a = t * 0.04;
    this.camera.position.set(Math.sin(a) * 22, H(Math.sin(a) * 22, 40 + Math.cos(a) * 22) + 4 + Math.sin(t * 0.2), 40 + Math.cos(a) * 22);
    this.camera.lookAt(0, H(0, 40) + 1, 40);
  }
}

// ---------- shapes ----------
function tussockGeometry() {
  // a tuft of crossed blades, darker at the base
  const parts = [];
  const R = rng(5);
  for (let b = 0; b < 9; b++) {
    const h = 0.45 + R() * 0.45, w = 0.06 + R() * 0.04;
    const g = new THREE.PlaneGeometry(w, h, 1, 3); g.translate(0, h / 2, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i) / h; p.setX(i, p.getX(i) * (1 - y * 0.85)); p.setZ(i, y * y * (0.12 + R() * 0.15)); }
    g.rotateY(b / 9 * Math.PI * 2 + R() * 0.4);
    g.rotateX(-0.12 + R() * 0.1); g.rotateZ(-0.15 + R() * 0.3);
    const c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const y = clamp(p.getY(i) / 0.8, 0, 1); const v = 0.5 + y * 0.55; c[i * 3] = v; c[i * 3 + 1] = v * 0.96; c[i * 3 + 2] = v * 0.86; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    parts.push(g.toNonIndexed ? g : g);
  }
  const g = mergeGeometries(parts.map(p => p.index ? p.toNonIndexed() : p));
  g.computeVertexNormals();
  return g;
}

function treeGeometry(v) {
  const R = rng(31 + v * 7);
  const wood = [], leaves = [];
  const branch = (from, dir, len, rad, depth) => {
    const pts = [from.clone()];
    let p = from.clone(), d = dir.clone();
    for (let s = 0; s < 4; s++) { d.add(V((R() - 0.5) * 0.6, (R() - 0.3) * 0.3, (R() - 0.5) * 0.6)).normalize(); p = p.clone().addScaledVector(d, len / 4); pts.push(p); }
    wood.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 6, rad, 5, false));
    if (depth > 0) for (let b = 0; b < 2; b++) branch(p, d.clone().add(V((R() - 0.5) * 1.4, 0.4, (R() - 0.5) * 1.4)).normalize(), len * 0.6, rad * 0.6, depth - 1);
    else {
      const c = new THREE.IcosahedronGeometry(0.7 + R() * 0.5, 1); c.scale(1.3, 0.55, 1.3); c.translate(p.x, p.y + 0.15, p.z);
      const pa = c.attributes.position, col = new Float32Array(pa.count * 3);
      for (let i = 0; i < pa.count; i++) { const y = (pa.getY(i) - p.y) + 0.5; const s = 0.7 + clamp(y, 0, 1) * 0.45; col[i * 3] = s; col[i * 3 + 1] = s; col[i * 3 + 2] = s * 0.9; }
      c.setAttribute('color', new THREE.BufferAttribute(col, 3));
      leaves.push(c);
    }
  };
  branch(V(0, 0, 0), V((R() - 0.5) * 0.5, 1, (R() - 0.5) * 0.5).normalize(), 2.2 + v * 0.4, 0.16, 2);
  const trunk = mergeGeometries(wood.map(g => g.toNonIndexed()));
  const crown = mergeGeometries(leaves.map(g => g.index ? g.toNonIndexed() : g));
  trunk.computeVertexNormals(); crown.computeVertexNormals();
  return { trunk, crown };
}

function moundGeometry(i, h) {
  // a lumpy clay cathedral with a couple of side turrets
  const R = rng(70 + i);
  const n2 = makeNoise(90 + i);
  const prof = [];
  for (let s = 0; s <= 14; s++) { const y = s / 14; prof.push(new THREE.Vector2(Math.max(0.02, 1.35 * Math.pow(1 - y, 0.75) + (s === 14 ? 0 : 0.05)), y * h)); }
  const parts = [new THREE.LatheGeometry(prof, 14)];
  for (let k = 0; k < 2; k++) {
    const a = R() * 6.28, th = h * (0.35 + R() * 0.25);
    const c = new THREE.ConeGeometry(0.45, th, 8, 3); c.translate(Math.cos(a) * 0.9, th / 2, Math.sin(a) * 0.9);
    parts.push(c);
  }
  const g = mergeGeometries(parts.map(p => p.index ? p.toNonIndexed() : p));
  const p = g.attributes.position, col = new Float32Array(p.count * 3);
  const c1 = new THREE.Color('#b0663e'), c2 = new THREE.Color('#d8945e'), tmp = new THREE.Color();
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
    const r = Math.hypot(x, z) || 1, j = n2.n3(x * 2.1, y * 1.6, z * 2.1) * 0.16;
    p.setX(k, x + x / r * j); p.setZ(k, z + z / r * j);
    const band = 0.5 + 0.5 * Math.sin(y * 9 + n2.n2(x * 3, z * 3) * 2);
    tmp.copy(c1).lerp(c2, band * 0.6 + y / h * 0.3);
    col[k * 3] = tmp.r; col[k * 3 + 1] = tmp.g; col[k * 3 + 2] = tmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function grubGeometry() {
  const parts = [];
  for (let s = 0; s < 7; s++) {
    const a = s / 6 * 2.4 - 1.2, r = 0.055 * (1 - Math.abs(s - 2.5) / 6);
    const g = new THREE.SphereGeometry(r, 8, 6); g.translate(Math.sin(a) * 0.12, Math.cos(a) * 0.12 - 0.08, 0);
    parts.push(g.toNonIndexed());
  }
  const g = mergeGeometries(parts); g.computeVertexNormals();
  return g;
}

function flameMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute float aSeed; uniform float uTime; varying vec2 vUv; varying float vSeed;
      void main(){
        vUv = uv; vSeed = aSeed;
        vec3 c = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float sx = length(instanceMatrix[0].xyz), sy = length(instanceMatrix[1].xyz);
        vec3 toCam = cameraPosition - c; toCam.y = 0.0; toCam = normalize(toCam + vec3(1e-4));
        vec3 right = vec3(toCam.z, 0.0, -toCam.x);
        float sway = sin(uTime * 7.0 + aSeed * 30.0) * 0.12 * position.y;
        vec3 wp = c + right * (position.x * sx + sway * sx) + vec3(0.0, position.y * sy * (0.85 + 0.15 * sin(uTime * 11.0 + aSeed * 50.0)), 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; varying vec2 vUv; varying float vSeed;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
      void main(){
        vec2 p = vUv; p.x -= 0.5;
        float t = uTime * 2.6 + vSeed * 10.0;
        float turb = n(vec2(p.x * 4.0 + vSeed * 7.0, p.y * 3.0 - t)) * 0.6 + n(vec2(p.x * 9.0, p.y * 7.0 - t * 1.7)) * 0.4;
        float width = (1.0 - p.y) * 0.42 * (0.7 + 0.3 * turb);
        float shape = smoothstep(width, width * 0.35, abs(p.x + (turb - 0.5) * 0.18 * p.y));
        shape *= smoothstep(0.0, 0.08, p.y) * smoothstep(1.0, 0.45 - turb * 0.3, p.y);
        float core = smoothstep(0.2, 0.9, shape) * (1.0 - p.y);
        vec3 col = mix(vec3(0.55, 0.07, 0.01), vec3(1.0, 0.42, 0.06), shape);
        col = mix(col, vec3(1.0, 0.74, 0.32), core * 0.45);
        float edge = smoothstep(0.0, 0.5, shape);
        gl_FragColor = vec4(col * 1.15, edge * 0.92);
      }`,
  });
}
