import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeNoise, rng } from '../core/util.js';

const nz = makeNoise(11);

function paint(geo, fn) {
  const p = geo.attributes.position, c = new Float32Array(p.count * 3), col = new THREE.Color();
  for (let i = 0; i < p.count; i++) { fn(col, p.getX(i), p.getY(i), p.getZ(i)); c.set([col.r, col.g, col.b], i * 3); }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}
const strip = g => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) n.deleteAttribute(k); return n; };

// Staghorn-style branching coral built from tapered segments.
export function branchCoral(seed = 1, base = new THREE.Color('#d9775a'), tip = new THREE.Color('#f4d1b0')) {
  const r = rng(seed), parts = [];
  const grow = (pos, dir, len, rad, depth) => {
    const end = pos.clone().addScaledVector(dir, len);
    const g = new THREE.CylinderGeometry(rad * 0.72, rad, len, 6, 1, false);
    g.translate(0, len / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    g.applyQuaternion(q); g.translate(pos.x, pos.y, pos.z);
    const d0 = depth;
    paint(g, (c, x, y) => c.copy(base).lerp(tip, Math.min(1, (y / 2.6) * 0.8 + (4 - d0) * 0.05)));
    parts.push(g);
    const cap = new THREE.SphereGeometry(rad * 0.72, 6, 3); cap.translate(end.x, end.y, end.z);
    paint(cap, c => c.copy(tip)); parts.push(cap);
    if (depth <= 0) return;
    const n = 2 + (r() < 0.4 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const nd = dir.clone().add(new THREE.Vector3((r() - 0.5) * 1.3, 0.35 + r() * 0.5, (r() - 0.5) * 1.3)).normalize();
      grow(end, nd, len * (0.62 + r() * 0.2), rad * 0.7, depth - 1);
    }
  };
  for (let k = 0; k < 3; k++) grow(new THREE.Vector3((r() - .5) * .5, 0, (r() - .5) * .5), new THREE.Vector3((r() - 0.5) * 0.6, 1, (r() - 0.5) * 0.6).normalize(), 0.9 + r() * 0.4, 0.17, 3);
  return mergeGeometries(parts.map(strip));
}

// Brain coral: a squashed dome with folded ridges.
export function brainCoral(seed = 2, a = new THREE.Color('#c9a25a'), b = new THREE.Color('#8a6a3a')) {
  const g = new THREE.IcosahedronGeometry(1, 5);
  const p = g.attributes.position, v = new THREE.Vector3();
  const o = seed * 3.1;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const ridge = Math.abs(nz.n3(v.x * 4 + o, v.y * 4, v.z * 4));
    const k = 1 + (1 - ridge) * 0.07 + nz.n3(v.x * 1.4 + o, v.y, v.z * 1.4) * 0.08;
    v.multiplyScalar(k); v.y = Math.max(v.y * 0.62, -0.05);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  paint(g, (c, x, y, z) => { const r = Math.abs(nz.n3(x * 4 + o, y / 0.62 * 4, z * 4)); c.copy(b).lerp(a, Math.min(1, r * 2.2)); });
  return strip(g);
}

// Plate coral on a short stalk, layered.
export function plateCoral(seed = 3, col = new THREE.Color('#7f6aa0')) {
  const r = rng(seed), parts = [];
  const stalk = new THREE.CylinderGeometry(0.12, 0.22, 0.8, 7); stalk.translate(0, 0.4, 0);
  paint(stalk, c => c.copy(col).multiplyScalar(0.6)); parts.push(stalk);
  for (let i = 0; i < 3; i++) {
    const g = new THREE.CylinderGeometry(1, 0.85, 0.09, 22, 1);
    const pa = g.attributes.position;
    for (let j = 0; j < pa.count; j++) { const x = pa.getX(j), z = pa.getZ(j), a = Math.atan2(z, x); const k = 1 + Math.sin(a * 5 + i) * 0.08 + nz.n2(x * 2 + seed, z * 2) * 0.1; pa.setX(j, x * k); pa.setZ(j, z * k); pa.setY(j, pa.getY(j) + (x * x + z * z) * 0.06); }
    const s = 0.9 - i * 0.22; g.scale(s, 1, s); g.translate((r() - .5) * .3, 0.8 + i * 0.32, (r() - .5) * .3);
    g.computeVertexNormals();
    paint(g, (c, x, y, z) => c.copy(col).lerp(new THREE.Color('#e9dcc6'), Math.min(0.6, Math.sqrt(x * x + z * z) * 0.35)));
    parts.push(g);
  }
  return mergeGeometries(parts.map(strip));
}

// A cluster of tube sponges, open at the top.
export function tubeSponge(seed = 4, col = new THREE.Color('#b9583f')) {
  const r = rng(seed), parts = [];
  const n = 3 + (r() * 3 | 0);
  for (let i = 0; i < n; i++) {
    const h = 0.9 + r() * 1.6, rad = 0.16 + r() * 0.12;
    const g = new THREE.CylinderGeometry(rad * 1.15, rad * 0.8, h, 10, 4, true);
    const pa = g.attributes.position;
    for (let j = 0; j < pa.count; j++) { const y = pa.getY(j); const k = 1 + Math.sin(y * 5 + i) * 0.06; pa.setX(j, pa.getX(j) * k); pa.setZ(j, pa.getZ(j) * k); }
    g.computeVertexNormals();
    const a = r() * Math.PI * 2, d = 0.15 + r() * 0.3;
    g.rotateZ((r() - .5) * .35); g.rotateX((r() - .5) * .35);
    g.translate(Math.cos(a) * d, h / 2, Math.sin(a) * d);
    paint(g, (c, x, y) => c.copy(col).multiplyScalar(0.55 + Math.min(1, y / h) * 0.6));
    parts.push(g);
    const inner = new THREE.CircleGeometry(rad * 1.05, 10); inner.rotateX(-Math.PI / 2); inner.translate(Math.cos(a) * d, h - 0.06, Math.sin(a) * d);
    paint(inner, c => c.copy(col).multiplyScalar(0.25)); parts.push(inner);
  }
  return mergeGeometries(parts.map(strip));
}

// Sea fan: a lattice painted on a curved sheet.
let fanTex;
export function fanTexture() {
  if (fanTex) return fanTex;
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  g.strokeStyle = '#fff'; g.lineCap = 'round';
  const r = rng(9);
  const br = (x, y, a, len, w, d) => {
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
    if (d > 0) { br(x2, y2, a - 0.35 - r() * 0.3, len * 0.78, w * 0.72, d - 1); br(x2, y2, a + 0.35 + r() * 0.3, len * 0.78, w * 0.72, d - 1); }
  };
  br(128, 250, -Math.PI / 2, 52, 7, 6);
  g.globalAlpha = 0.5; g.lineWidth = 1;
  for (let i = 0; i < 26; i++) { g.beginPath(); g.arc(128, 300, 60 + i * 9, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); }
  fanTex = new THREE.CanvasTexture(cv); fanTex.colorSpace = THREE.SRGBColorSpace;
  return fanTex;
}
export function fanGeometry() {
  const g = new THREE.PlaneGeometry(2.4, 2.4, 8, 8);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setZ(i, x * x * 0.12); }
  g.translate(0, 1.2, 0); g.computeVertexNormals();
  return g;
}

// Rock: a lumpy, flattened stone.
export function rockGeometry(seed = 5, detail = 3) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = nz.n3(v.x * 1.3 + seed, v.y * 1.3, v.z * 1.3) * 0.32 + nz.n3(v.x * 3.4, v.y * 3.4 + seed, v.z * 3.4) * 0.1;
    v.multiplyScalar(1 + n); v.y *= 0.62;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  paint(g, (c, x, y) => c.setRGB(0.42, 0.4, 0.36).lerp(new THREE.Color('#7b7a6a'), THREE.MathUtils.clamp(y * 0.8 + 0.4, 0, 1)));
  return strip(g);
}

// Kelp ribbon: a long twisted strip, base at y=0.
export function kelpGeometry(height = 16, segs = 22) {
  const g = new THREE.PlaneGeometry(0.7, height, 2, segs);
  g.translate(0, height / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), x = p.getX(i), t = y / height;
    const w = 0.35 + Math.sin(t * Math.PI) * 0.9;
    const a = y * 0.45;
    p.setX(i, Math.cos(a) * x * w + Math.sin(y * 0.3) * 0.4);
    p.setZ(i, Math.sin(a) * x * w);
  }
  g.computeVertexNormals();
  paint(g, (c, x, y) => c.set('#5b6b2c').lerp(new THREE.Color('#b59a3e'), Math.min(1, y / height * 1.2)));
  return g;
}
