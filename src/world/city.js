import * as THREE from 'three';
import { rng, glowTexture, shared } from '../core/util.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// The river quarter: yellow brick, lime plaster, teak bay windows, wet stone,
// a slow canal and the palms along it. Everything is painted here at load time.

const canvas = (w, h, draw, srgb = true) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
};
const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

// Baghdad yellow brick, laid in long thin courses. One tile = 2 m.
export function brickTex(seed = 3, warm = 0) {
  return canvas(512, 512, (g, w, h) => {
    const R = rng(seed);
    g.fillStyle = hsl(38 + warm, 30, 66); g.fillRect(0, 0, w, h);
    const rows = 32, rh = h / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 32;
      for (let x = -off; x < w; x += 64) {
        const l = 52 + R() * 14 - (R() < 0.06 ? 14 : 0), s = 34 + R() * 16, hh = 33 + warm + R() * 8;
        g.fillStyle = hsl(hh, s, l); g.fillRect(x + 1.5, r * rh + 1.5, 61, rh - 3);
        // a darker face on some, a chipped corner on others
        if (R() < 0.3) { g.fillStyle = 'rgba(80,50,25,.12)'; g.fillRect(x + 1.5, r * rh + 1.5, 61, rh - 3); }
        if (R() < 0.12) { g.fillStyle = hsl(38, 25, 72); g.fillRect(x + 1.5 + R() * 50, r * rh + 1.5, 8, 4); }
      }
    }
    // soot and water runs
    for (let i = 0; i < 40; i++) {
      const x = R() * w, y = R() * h; const gr = g.createLinearGradient(0, y, 0, y + 80 + R() * 160);
      gr.addColorStop(0, 'rgba(60,40,25,.13)'); gr.addColorStop(1, 'rgba(60,40,25,0)');
      g.fillStyle = gr; g.fillRect(x, y, 4 + R() * 14, 240);
    }
  });
}

// Lime plaster over brick, sun-bleached, patched, with brick showing where it fell. One tile = 4 m.
export function plasterTex(base = '#d7c19a', seed = 5) {
  return canvas(512, 512, (g, w, h) => {
    const R = rng(seed);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const x = R() * w, y = R() * h, r = 30 + R() * 120;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, R() < 0.5 ? 'rgba(255,248,230,.10)' : 'rgba(90,60,35,.09)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 7000; i++) { g.fillStyle = R() < 0.5 ? 'rgba(70,50,30,.18)' : 'rgba(255,250,235,.16)'; g.fillRect(R() * w, R() * h, 1.5, 1.5); }
    // bald patches showing the brick under the plaster
    for (let i = 0; i < 3; i++) {
      const x = R() * w, y = R() * h, rw = 22 + R() * 40, rh = 14 + R() * 20;
      const pts = []; for (let a = 0; a < 6.28; a += 0.45) { const k = 0.65 + R() * 0.45; pts.push([x + Math.cos(a) * rw * k, y + Math.sin(a) * rh * k]); }
      const path = () => { g.beginPath(); pts.forEach(([px, py], j) => j ? g.lineTo(px, py) : g.moveTo(px, py)); g.closePath(); };
      // the plaster lip casts a soft edge
      g.save(); path(); g.lineWidth = 5; g.strokeStyle = 'rgba(255,248,232,.35)'; g.stroke(); g.restore();
      g.save(); path(); g.clip();
      g.fillStyle = '#b38c62'; g.fillRect(x - rw, y - rh, rw * 2, rh * 2);
      // brick courses with staggered joints, mortar a little darker than the brick
      for (let yy = y - rh, row = 0; yy < y + rh; yy += 9, row++) {
        g.fillStyle = 'rgba(120,85,52,.55)'; g.fillRect(x - rw, yy, rw * 2, 1.4);
        for (let xx = x - rw + (row % 2) * 14; xx < x + rw; xx += 28) g.fillRect(xx, yy, 1.4, 9);
        for (let xx = x - rw; xx < x + rw; xx += 7) { g.fillStyle = `rgba(${R() < 0.5 ? '90,60,35' : '220,190,150'},${0.06 + R() * 0.08})`; g.fillRect(xx, yy + 1.4, 7, 7.6); }
      }
      g.fillStyle = 'rgba(70,45,25,.18)'; g.fillRect(x - rw, y - rh, rw * 2, 4);
      g.restore();
      g.save(); path(); g.lineWidth = 1.2; g.strokeStyle = 'rgba(70,48,28,.45)'; g.stroke(); g.restore();
    }
    // hairline cracks
    g.strokeStyle = 'rgba(70,50,30,.35)'; g.lineWidth = 1;
    for (let i = 0; i < 14; i++) { let x = R() * w, y = R() * h; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 7; k++) { x += (R() - 0.5) * 34; y += R() * 26; g.lineTo(x, y); } g.stroke(); }
  });
}

// Worn stone pavers in rough courses. One tile = 3 m.
export function pavingTex(seed = 9) {
  return canvas(512, 512, (g, w, h) => {
    const R = rng(seed);
    g.fillStyle = '#4d463d'; g.fillRect(0, 0, w, h);
    const rows = 9, rh = h / rows;
    for (let r = 0; r < rows; r++) {
      let x = -R() * 60;
      while (x < w) {
        const bw = 44 + R() * 50;
        const l = 44 + R() * 16;
        g.fillStyle = hsl(32 + R() * 10, 10 + R() * 10, l);
        const pad = 3;
        g.beginPath(); g.roundRect(x + pad, r * rh + pad, bw - pad * 2, rh - pad * 2, 7); g.fill();
        const gr = g.createLinearGradient(0, r * rh, 0, r * rh + rh);
        gr.addColorStop(0, 'rgba(255,245,225,.10)'); gr.addColorStop(1, 'rgba(0,0,0,.14)');
        g.fillStyle = gr; g.beginPath(); g.roundRect(x + pad, r * rh + pad, bw - pad * 2, rh - pad * 2, 7); g.fill();
        x += bw;
      }
    }
    for (let i = 0; i < 6000; i++) { g.fillStyle = R() < 0.5 ? 'rgba(20,16,12,.25)' : 'rgba(230,220,200,.12)'; g.fillRect(R() * w, R() * h, 1.6, 1.6); }
    // silt left by the water
    for (let i = 0; i < 18; i++) { const x = R() * w, y = R() * h, r = 30 + R() * 80; const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(110,90,60,.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
  });
}

// Teak lattice for the bay windows (shanasheel). One tile = 1 m.
export function latticeTex() {
  return canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#1b120b'; g.fillRect(0, 0, w, h);
    const wood = '#6a4426', hi = '#8a5c34';
    g.strokeStyle = wood; g.lineWidth = 7;
    const n = 6, s = w / n;
    for (let i = 0; i <= n; i++) {
      g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * s); g.lineTo(w, i * s); g.stroke();
    }
    g.lineWidth = 4;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const cx = (i + 0.5) * s, cy = (j + 0.5) * s, r = s * 0.36;
      g.beginPath(); g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy); g.closePath(); g.stroke();
    }
    g.strokeStyle = hi; g.lineWidth = 1.5;
    for (let i = 0; i <= n; i++) { g.beginPath(); g.moveTo(i * s - 2, 0); g.lineTo(i * s - 2, h); g.stroke(); }
    g.lineWidth = 14; g.strokeStyle = '#4a2d18'; g.strokeRect(0, 0, w, h);
  });
}

// Planks, for doors, carts and scaffold boards. One tile = 2 m.
export function woodTex(base = '#7a5634', seed = 4) {
  return canvas(256, 512, (g, w, h) => {
    const R = rng(seed);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    const n = 5, pw = w / n;
    for (let i = 0; i < n; i++) {
      g.fillStyle = `rgba(${R() < 0.5 ? '255,230,200' : '40,24,10'},${0.05 + R() * 0.08})`; g.fillRect(i * pw, 0, pw, h);
      g.strokeStyle = 'rgba(40,24,10,.25)'; g.lineWidth = 1;
      for (let k = 0; k < 9; k++) { const x = i * pw + R() * pw; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + (R() - .5) * 10, h * 0.3, x + (R() - .5) * 10, h * 0.7, x + (R() - .5) * 6, h); g.stroke(); }
      g.fillStyle = 'rgba(20,12,6,.7)'; g.fillRect(i * pw, 0, 2, h);
    }
  });
}

// A roll-down shop shutter, painted once, rusting since.
export function shutterTex(paint = '#4f6b5a') {
  return canvas(256, 256, (g, w, h) => {
    const R = rng(17);
    g.fillStyle = paint; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) {
      const gr = g.createLinearGradient(0, y, 0, y + 8);
      gr.addColorStop(0, 'rgba(255,255,255,.14)'); gr.addColorStop(0.5, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.28)');
      g.fillStyle = gr; g.fillRect(0, y, w, 8);
    }
    for (let i = 0; i < 26; i++) { const x = R() * w, y = R() * h; const gr = g.createLinearGradient(0, y, 0, y + 30 + R() * 70); gr.addColorStop(0, 'rgba(120,60,25,.55)'); gr.addColorStop(1, 'rgba(120,60,25,0)'); g.fillStyle = gr; g.fillRect(x, y, 2 + R() * 5, 100); }
  });
}

// Painted shop sign with Arabic lettering.
export function signTex(text, bg = '#1f3a34', fg = '#efe2c2') {
  return canvas(512, 128, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.globalAlpha = 0.5; g.lineWidth = 3; g.strokeRect(8, 8, w - 16, h - 16); g.globalAlpha = 1;
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl';
    g.font = '600 74px "Noto Naskh Arabic","Amiri","Traditional Arabic","Arabic Typesetting","Segoe UI","Tahoma",serif';
    g.fillText(text, w / 2, h / 2 + 4);
    // sun fade
    const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, 'rgba(255,240,210,.18)'); gr.addColorStop(1, 'rgba(0,0,0,.12)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
}

// Clock dial with Eastern Arabic numerals.
export function dialTex() {
  return canvas(512, 512, (g, w, h) => {
    const c = w / 2;
    g.fillStyle = '#efe6d0'; g.beginPath(); g.arc(c, c, c - 6, 0, 7); g.fill();
    g.strokeStyle = '#2a2018'; g.lineWidth = 14; g.stroke();
    g.lineWidth = 3; g.beginPath(); g.arc(c, c, c - 40, 0, 7); g.stroke();
    const nums = ['١٢', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩', '١٠', '١١'];
    g.fillStyle = '#2a2018'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '600 54px "Noto Naskh Arabic","Amiri","Traditional Arabic","Segoe UI",serif';
    nums.forEach((n, i) => { const a = i / 12 * Math.PI * 2 - Math.PI / 2; g.fillText(n, c + Math.cos(a) * (c - 82), c + Math.sin(a) * (c - 82)); });
    for (let i = 0; i < 60; i++) { const a = i / 60 * Math.PI * 2; const r0 = c - (i % 5 ? 30 : 38); g.lineWidth = i % 5 ? 2 : 5; g.beginPath(); g.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0); g.lineTo(c + Math.cos(a) * (c - 22), c + Math.sin(a) * (c - 22)); g.stroke(); }
  });
}

// Ripple normals for the canal and the flood.
export function rippleNormal() {
  return canvas(256, 256, (g, w, h) => {
    const img = g.createImageData(w, h);
    const H = new Float32Array(w * h);
    const R = rng(29);
    const waves = Array.from({ length: 14 }, () => ({ kx: Math.round((R() - .5) * 10), ky: Math.round((R() - .5) * 10) || 1, p: R() * 6.28, a: 0.4 + R() }));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0; for (const W of waves) v += Math.sin((W.kx * x / w + W.ky * y / h) * Math.PI * 2 + W.p) * W.a / Math.hypot(W.kx, W.ky);
      H[y * w + x] = v;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = H[y * w + (x + 1) % w] - H[y * w + (x - 1 + w) % w];
      const dy = H[((y + 1) % h) * w + x] - H[((y - 1 + h) % h) * w + x];
      const n = new THREE.Vector3(-dx * 6, -dy * 6, 1).normalize();
      const i = (y * w + x) * 4;
      img.data[i] = (n.x * 0.5 + 0.5) * 255; img.data[i + 1] = (n.y * 0.5 + 0.5) * 255; img.data[i + 2] = (n.z * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, false);
}

export function waterMaterial(color = '#4b5640', opacity = 0.9) {
  const n = rippleNormal();
  n.repeat.set(10, 10);
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.06, metalness: 0.15, transparent: true, opacity, normalMap: n, normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 1.2 });
  m.userData.flow = n;
  return m;
}

// Walls take their texture by world position (so any box size works), and keep
// the dark line where the flood stood against them.
export function facadeMat(map, scale, opts = {}) {
  const m = new THREE.MeshStandardMaterial({ map, roughness: opts.roughness ?? 0.9, metalness: 0 });
  const flood = m.userData.flood = { value: opts.flood ?? 1.15 };
  m.onBeforeCompile = sh => {
    sh.uniforms.uWS = { value: scale }; sh.uniforms.uFlood = flood;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        mat4 wm = modelMatrix;
        #ifdef USE_INSTANCING
          wm = modelMatrix * instanceMatrix;
        #endif
        vWp = (wm * vec4(transformed, 1.0)).xyz; vWn = normalize(mat3(wm) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uWS, uFlood; varying vec3 vWp; varying vec3 vWn;')
      .replace('#include <map_fragment>', `
        vec3 an = abs(vWn);
        vec2 wuv = an.y > max(an.x, an.z) ? vWp.xz : (an.x > an.z ? vWp.zy : vWp.xy);
        vec4 tx = texture2D(map, wuv * uWS);
        diffuseColor *= tx;
        if (an.y < 0.5) {
          float wob = sin(vWp.x * 1.7 + vWp.z * 2.3) * 0.04 + sin(vWp.x * 5.1 - vWp.z * 3.7) * 0.02;
          float wet = smoothstep(uFlood + 0.05 + wob, uFlood - 0.08 + wob, vWp.y);
          float line = smoothstep(0.06, 0.0, abs(vWp.y - uFlood - wob)) * 0.35;
          diffuseColor.rgb *= mix(1.0, 0.62, wet) * (1.0 - line);
          diffuseColor.rgb *= mix(0.82, 1.0, smoothstep(0.0, 1.4, vWp.y - max(uFlood, 0.0) * 0.0));
        }`);
  };
  m.customProgramCacheKey = () => 'facade' + scale;
  return m;
}

// A date palm: a ringed, gently bent trunk and a crown of drooping fronds.
const frondTexCache = {};
function frondTex() {
  if (frondTexCache.t) return frondTexCache.t;
  frondTexCache.t = canvas(128, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = '#6b5a2e'; g.lineWidth = 5; g.beginPath(); g.moveTo(w / 2, h); g.lineTo(w / 2, 0); g.stroke();
    for (let y = 8; y < h - 10; y += 7) {
      const k = Math.sin((y / h) * Math.PI) * 0.9 + 0.1, L = (w / 2 - 4) * k;
      g.strokeStyle = `hsl(${72 + (y % 21)}, ${34 + (y % 13)}%, ${26 + (y % 17) * 0.6}%)`; g.lineWidth = 3;
      g.beginPath(); g.moveTo(w / 2, y); g.lineTo(w / 2 - L, y - 22 * k); g.stroke();
      g.beginPath(); g.moveTo(w / 2, y); g.lineTo(w / 2 + L, y - 22 * k); g.stroke();
    }
  });
  return frondTexCache.t;
}
let trunkMat = null, frondMat = null;
export function palm(height = 9, seed = 1, hi = true) {
  const R = rng(seed);
  if (!trunkMat) {
    const t = canvas(128, 256, (g, w, h) => {
      g.fillStyle = '#6b5640'; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 16) { g.fillStyle = 'rgba(30,20,12,.45)'; g.fillRect(0, y, w, 4); g.fillStyle = 'rgba(200,170,120,.12)'; g.fillRect(0, y + 5, w, 5); for (let x = 0; x < w; x += 12) { g.fillStyle = 'rgba(30,20,12,.25)'; g.fillRect(x + (y % 32 ? 6 : 0), y, 3, 14); } }
    });
    t.repeat.set(2, 6);
    trunkMat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.95 });
    frondMat = new THREE.MeshStandardMaterial({ map: frondTex(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.8, color: '#c8d2a0' });
  }
  const g = new THREE.Group();
  const bend = new THREE.Vector3((R() - 0.5) * 1.6, 0, (R() - 0.5) * 1.6);
  const curve = new THREE.CatmullRomCurve3([0, 0.33, 0.66, 1].map(k => new THREE.Vector3(bend.x * k * k, height * k, bend.z * k * k)));
  const trunk = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.24, 8, false), trunkMat);
  trunk.castShadow = hi; g.add(trunk);
  const top = curve.getPoint(1);
  const n = hi ? 16 : 10;
  const parts = [];
  const o = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    const geo = new THREE.PlaneGeometry(1.0, 3.6, 1, 6); geo.translate(0, 1.8, 0);
    const p = geo.attributes.position;
    for (let k = 0; k < p.count; k++) { const y = p.getY(k); p.setZ(k, -Math.pow(y / 3.6, 2) * 1.6); }
    const a = (i / n) * Math.PI * 2 + R() * 0.3, droop = i % 2 ? 0.5 + R() * 0.5 : 0.95 + R() * 0.4;
    o.position.copy(top); o.rotation.set(0, a, 0, 'YXZ'); o.rotateX(-droop); o.updateMatrix();
    geo.applyMatrix4(o.matrix);
    parts.push(geo);
  }
  const crown = new THREE.Mesh(mergeGeometries(parts), frondMat);
  crown.geometry.computeVertexNormals();
  crown.castShadow = hi; g.add(crown);
  return g;
}

// A string of bulbs hung between two points, sagging in the middle.
export function bulbString(a, b, sag, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const k = i / n; const p = a.clone().lerp(b, k); p.y -= Math.sin(k * Math.PI) * sag; pts.push(p); }
  return pts;
}

// A wire between two points, as a thin tube.
export function wire(a, b, sag, mat, r = 0.012) {
  const mid = a.clone().lerp(b, 0.5); mid.y -= sag;
  const c = new THREE.QuadraticBezierCurve3(a, mid, b);
  return new THREE.Mesh(new THREE.TubeGeometry(c, 16, r, 4, false), mat);
}

// Sky lanterns rising from the square at the end.
export class Lanterns {
  constructor(scene, n = 40) {
    this.list = [];
    const body = new THREE.CylinderGeometry(0.22, 0.17, 0.42, 10, 1, true);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb066').multiplyScalar(2.2), side: THREE.DoubleSide, transparent: true, opacity: 0.95 });
    this.mesh = new THREE.InstancedMesh(body, mat, n); this.mesh.frustumCulled = false; this.mesh.count = 0;
    scene.add(this.mesh);
    const gm = new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffb066', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6 });
    this.glows = [];
    for (let i = 0; i < n; i++) { const s = new THREE.Sprite(gm); s.scale.setScalar(1.8); s.visible = false; scene.add(s); this.glows.push(s); }
    this.n = n; this.o = new THREE.Object3D();
  }
  launch(at, spread = 10) {
    for (let i = 0; i < this.n; i++) this.list.push({ p: at.clone().add(new THREE.Vector3((Math.random() - .5) * spread, Math.random() * 0.5, (Math.random() - .5) * spread)), v: 0.9 + Math.random() * 0.8, delay: i * 0.18 + Math.random() * 0.4, ph: Math.random() * 6 });
  }
  update(dt) {
    let k = 0;
    for (const L of this.list) {
      if ((L.delay -= dt) > 0) continue;
      L.p.y += L.v * dt; L.p.x += Math.sin(L.ph + L.p.y * 0.3) * 0.25 * dt + 0.25 * dt;
      this.o.position.copy(L.p); this.o.rotation.y = L.ph + L.p.y * 0.2; this.o.updateMatrix();
      this.mesh.setMatrixAt(k, this.o.matrix);
      const s = this.glows[k]; s.visible = true; s.position.copy(L.p); s.material.opacity = 0.6;
      k++;
    }
    this.mesh.count = k; this.mesh.instanceMatrix.needsUpdate = true;
    for (let i = k; i < this.glows.length; i++) this.glows[i].visible = false;
  }
}

// Soft gradient sky as a reflection map, one per time of day.
export function skyEnv(renderer, zen, hor, ground, sunDir, sunColor, sunK = 6) {
  const s = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { uZ: { value: new THREE.Color(zen) }, uH: { value: new THREE.Color(hor) }, uG: { value: new THREE.Color(ground) }, uS: { value: sunDir.clone().normalize() }, uSC: { value: new THREE.Color(sunColor).multiplyScalar(sunK) } },
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uZ, uH, uG, uS, uSC; varying vec3 vD;
      void main(){ float y = vD.y; vec3 c = y > 0.0 ? mix(uH, uZ, pow(y, 0.5)) : mix(uH, uG, pow(-y, 0.4));
        c += uSC * pow(max(dot(vD, uS), 0.0), 40.0) + uSC * 0.05 * pow(max(dot(vD, uS), 0.0), 4.0);
        gl_FragColor = vec4(c, 1.0); }`,
  });
  s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), mat));
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0.02);
  pm.dispose();
  return rt.texture;
}

export { canvas as cityCanvas, shared as cityShared };
