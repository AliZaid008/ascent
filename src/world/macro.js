import * as THREE from 'three';
import { shared, clamp } from '../core/util.js';

// Scenery at the size of an ant: soil, grass blades taller than trees, leaves you can
// walk on, dew drops the size of a house.

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function tex(c, rep = 1) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 4; return t; }

// crumbly soil: grains of every size, a few pale bits of sand and dark humus
export function soilTex(seed = 3) {
  const [c, g] = canvas(512, 512);
  let s = seed; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
  g.fillStyle = '#6b4a33'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 9000; i++) {
    const x = R() * 512, y = R() * 512, r = Math.pow(R(), 3) * 7 + 0.6;
    const l = 22 + R() * 30, h = 18 + R() * 16;
    g.fillStyle = `hsla(${h},${30 + R() * 25}%,${l}%,${0.35 + R() * 0.5})`;
    g.beginPath(); g.ellipse(x, y, r, r * (0.6 + R() * 0.4), R() * 3, 0, 6.3); g.fill();
    if (r > 3) { g.fillStyle = 'rgba(255,235,200,.12)'; g.beginPath(); g.ellipse(x - r * 0.25, y - r * 0.3, r * 0.5, r * 0.3, 0, 0, 6.3); g.fill(); }
  }
  for (let i = 0; i < 600; i++) { g.fillStyle = `rgba(235,215,170,${0.3 + R() * 0.4})`; g.fillRect(R() * 512, R() * 512, 1.4, 1.4); }
  return tex(c, 1);
}

// leaf blade: u runs across, v along. Midrib, paired side veins, a darker edge
export function leafTex(base = '#3f8a2c', light = '#9ccf5a', seed = 1) {
  const [c, g] = canvas(256, 512);
  const gr = g.createLinearGradient(0, 0, 256, 0);
  gr.addColorStop(0, '#2b5e1f'); gr.addColorStop(0.18, base); gr.addColorStop(0.5, light); gr.addColorStop(0.82, base); gr.addColorStop(1, '#2b5e1f');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 512);
  let s = seed; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${R() > 0.5 ? '255,255,210' : '20,50,10'},${R() * 0.07})`; g.fillRect(R() * 256, R() * 512, 2, 2); }
  g.strokeStyle = 'rgba(220,245,170,.85)'; g.lineWidth = 7; g.beginPath(); g.moveTo(128, 512); g.lineTo(128, 0); g.stroke();
  g.lineWidth = 2.2;
  for (let y = 500; y > 10; y -= 34 + R() * 10) {
    for (const sx of [-1, 1]) {
      g.strokeStyle = 'rgba(210,240,160,.5)';
      g.beginPath(); g.moveTo(128, y); g.quadraticCurveTo(128 + sx * 60, y - 30, 128 + sx * 122, y - 70 - R() * 20); g.stroke();
      g.strokeStyle = 'rgba(200,235,150,.18)'; g.lineWidth = 1;
      for (let k = 0; k < 4; k++) { const t = 0.3 + k * 0.17; g.beginPath(); g.moveTo(128 + sx * 120 * t, y - 40 * t); g.lineTo(128 + sx * (120 * t + 18), y - 40 * t + 16); g.stroke(); }
      g.lineWidth = 2.2;
    }
  }
  return tex(c);
}

// dry fallen leaf, curled and brown
export function dryLeafTex(seed = 7) {
  const [c, g] = canvas(256, 512);
  let s = seed; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const gr = g.createLinearGradient(0, 0, 256, 0);
  gr.addColorStop(0, '#5a3a1e'); gr.addColorStop(0.5, '#b47a3e'); gr.addColorStop(1, '#5a3a1e');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(${60 + R() * 40},${30 + R() * 20},10,${0.15 + R() * 0.25})`; g.beginPath(); g.ellipse(R() * 256, R() * 512, 4 + R() * 22, 3 + R() * 14, R() * 3, 0, 6.3); g.fill(); }
  g.strokeStyle = 'rgba(235,190,120,.6)'; g.lineWidth = 6; g.beginPath(); g.moveTo(128, 512); g.lineTo(128, 0); g.stroke();
  g.lineWidth = 2;
  for (let y = 490; y > 20; y -= 44) for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(128, y); g.quadraticCurveTo(128 + sx * 70, y - 30, 128 + sx * 120, y - 80); g.stroke(); }
  return tex(c);
}

// Light coming through thin things (grass, leaves, the ant's own legs). The sun's
// direction in view space is shared through `uniforms.uSunV`, updated each frame.
export function addBacklight(mat, uniforms, strength = 0.8) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uSunV = uniforms.uSunV; sh.uniforms.uBackK = uniforms.uBackK;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunV; uniform float uBackK;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 vd = normalize(-vViewPosition);
          float f = pow(clamp(dot(-vd, uSunV), 0.0, 1.0), 3.0);
          float rim = pow(max(1.0 - abs(dot(normalize(normal), vd)), 0.0), 2.0);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 1.05, 0.7) * (f * 1.6 + rim * f * 1.2) * uBackK * ${strength.toFixed(2)}; }`);
  };
  { const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|back' + strength; }
  return mat;
}

// a single grass blade, 1 tall: a tapering ribbon with a fold down the middle and a lean
export function bladeGeometry(segs = 10) {
  const pos = [], col = [], idx = [], uv = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = 0.045 * (1 - Math.pow(t, 1.6)) + 0.002;
    const lean = t * t * 0.32, y = t * (1 - t * 0.08);
    for (const s of [-1, 0, 1]) {
      pos.push(s * w, y, lean + (s === 0 ? -0.012 * (1 - t) : 0));
      uv.push((s + 1) / 2, t);
      const k = 0.35 + t * 0.65;
      col.push(0.2 * k + 0.08 * t, 0.36 * k + 0.12 * t, 0.1 * k);
    }
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 3;
    idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// A leaf you can walk on. Local frame: `a` runs from the stem end (0) to the tip (len),
// `c` runs across. Height above the base comes from `rise(a)` plus a shallow cup.
// Cuts are half-discs removed from the blade, shown by discarding fragments.
export class Leaf {
  constructor({ base, yaw = 0, len = 14, wid = 8, rise = a => 0, cup = 0.5, shape = 'heart', tex, color = '#ffffff', hi = true, sun, backK = 0.7, dry = false }) {
    this.base = base.clone(); this.yaw = yaw; this.len = len; this.wid = wid; this.rise = rise; this.cup = cup; this.shape = shape;
    this.cos = Math.cos(yaw); this.sin = Math.sin(yaw);
    this.cuts = []; // [ { a, c, r } ] in local units
    this.cutU = { value: Array.from({ length: 8 }, () => new THREE.Vector3(0, 0, -1)) };
    const nu = hi ? 22 : 12, nv = hi ? 40 : 22;
    const geo = new THREE.PlaneGeometry(1, 1, nu, nv);
    const p = geo.attributes.position, uvA = geo.attributes.uv;
    const loc = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      const u = uvA.getX(i), v = uvA.getY(i);
      const a = v * len, half = this.half(a), c = (u * 2 - 1) * half;
      const w = this.toWorld(a, c);
      p.setXYZ(i, w.x, w.y, w.z);
      loc[i * 2] = a; loc[i * 2 + 1] = c;
    }
    geo.setAttribute('aLoc', new THREE.BufferAttribute(loc, 2));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ map: tex, color, roughness: dry ? 0.85 : 0.5, side: THREE.DoubleSide });
    if (sun) addBacklight(mat, sun, backK);
    const cutU = this.cutU;
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, r) => {
      prev?.call(mat, sh, r);
      sh.uniforms.uCuts = cutU;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aLoc; varying vec2 vLoc;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLoc = aLoc;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uCuts[8]; varying vec2 vLoc;')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          for (int i = 0; i < 8; i++) { vec3 k = uCuts[i]; if (k.z > 0.0) { vec2 d = vLoc - k.xy; if (dot(d, d) < k.z * k.z) discard; } }`);
    };
    { const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|leafcut'; }
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.castShadow = hi; this.mesh.receiveShadow = hi;
  }
  // half width at a
  half(a) {
    const t = clamp(a / this.len, 0, 1);
    if (this.shape === 'blade') return this.wid * 0.5 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15)), 0.6) * (1 - t * 0.3) + 0.05;
    // heart-ish: narrow at the stem, widest past the middle, rounded tip with a notch
    return this.wid * 0.5 * (Math.sin(Math.PI * Math.pow(t, 0.7)) * (1 - 0.15 * t) + 0.04) * (t > 0.94 ? 0.9 : 1);
  }
  heightAt(a, c) {
    const half = Math.max(0.01, this.half(a));
    const q = c / half;
    return this.rise(a) + q * q * this.cup * Math.min(1, half / 3);
  }
  toWorld(a, c, out = new THREE.Vector3()) {
    const y = this.heightAt(a, c);
    return out.set(this.base.x + this.cos * c - this.sin * a, this.base.y + y, this.base.z - this.sin * c - this.cos * a);
  }
  toLocal(x, z) {
    const dx = x - this.base.x, dz = z - this.base.z;
    // inverse of toWorld: x = bx + cos*c - sin*a, z = bz - sin*c - cos*a
    const c = this.cos * dx - this.sin * dz;
    const a = -this.sin * dx - this.cos * dz;
    return [a, c];
  }
  // surface height at world x,z or null when off the leaf (and not inside a cut)
  surface(x, z) {
    const [a, c] = this.toLocal(x, z);
    if (a < 0 || a > this.len) return null;
    if (Math.abs(c) > this.half(a)) return null;
    for (const k of this.cuts) if ((a - k.a) ** 2 + (c - k.c) ** 2 < k.r * k.r) return null;
    return this.base.y + this.heightAt(a, c);
  }
  addCut(a, c, r) {
    if (this.cuts.length >= 8) this.cuts.shift();
    this.cuts.push({ a, c, r });
    this.cutU.value.forEach((v, i) => { const k = this.cuts[i]; if (k) v.set(k.a, k.c, k.r); else v.set(0, 0, -1); });
  }
  clearCuts(keep = 0) { this.cuts.length = keep; this.cutU.value.forEach((v, i) => { const k = this.cuts[i]; if (k) v.set(k.a, k.c, k.r); else v.set(0, 0, -1); }); }
}

// a carried leaf piece: half a disc with the cut edge along the bottom
export function pieceGeometry(r = 1) {
  const sh = new THREE.Shape();
  sh.moveTo(-r, 0);
  for (let i = 0; i <= 24; i++) { const a = Math.PI - (i / 24) * Math.PI; sh.lineTo(Math.cos(a) * r * (1 + Math.sin(i * 1.7) * 0.03), Math.sin(a) * r); }
  sh.lineTo(-r, 0);
  const g = new THREE.ShapeGeometry(sh, 6);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); p.setZ(i, -(x * x) * 0.12 - y * 0.08); }
  // uvs so the leaf texture shows veins across the piece
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (2 * r) + 0.5, p.getY(i) / (2 * r) * 0.6 + 0.2);
  g.computeVertexNormals();
  return g;
}

// round water drop: clear, bright, a little squashed where it sits
export function dewMaterial(hi, env) {
  // no transmission: it costs a second render of the whole scene, too much for laptops without a GPU
  if (hi) return new THREE.MeshPhysicalMaterial({ color: '#e4f4f7', roughness: 0.02, metalness: 0.05, envMap: env, envMapIntensity: 2.2, transparent: true, opacity: 0.4, clearcoat: 1, clearcoatRoughness: 0.02, iridescence: 0.25, depthWrite: false });
  return new THREE.MeshPhysicalMaterial({ color: '#cfe9ef', roughness: 0.05, metalness: 0.1, envMap: env, envMapIntensity: 1.6, transparent: true, opacity: 0.45, clearcoat: 1, depthWrite: false });
}

// a scent trail drawn as small glowing points on the ground; `level` fades it in and out
export class TrailDots {
  constructor(max, color = '#ffb347') {
    this.max = max; this.n = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3); this.age = new Float32Array(max).fill(-1);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aAge', new THREE.BufferAttribute(this.age, 1));
    g.setDrawRange(0, 0);
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uC: { value: new THREE.Color(color) }, uK: { value: 0.25 }, uTime: shared.uTime, uMap: { value: null } },
      vertexShader: `attribute float aAge; uniform float uTime; varying float vA;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float fresh = aAge < 0.0 ? 0.0 : 1.0;
          vA = fresh * (0.55 + 0.45 * sin(uTime * 3.0 - aAge * 0.6));
          gl_PointSize = 120.0 / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uC; uniform float uK; varying float vA;
        void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(d)) * vA * uK; gl_FragColor = vec4(uC * a, a); }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false;
  }
  clear() { this.n = 0; this.geo.setDrawRange(0, 0); }
  add(p, id = this.n) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pos.set([p.x, p.y + 0.06, p.z], i * 3); this.age[i] = id;
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.aAge.needsUpdate = true;
    this.geo.setDrawRange(0, this.n);
  }
}
