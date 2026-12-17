import * as THREE from 'three';
import { instance } from '../core/assets.js';
import { audio } from '../core/audio.js';
import { glowTexture } from '../core/util.js';

// The change between two forms: the old body comes apart into sparks, gets pulled
// into the Spark, and a new body is built back out of the same light.

const MODELS = {
  fish: { name: 'Fish3', rotY: Math.PI / 2 },
  ant: { name: 'sauva_preta' },
  frog: { name: 'perereca_macaco_granulosa' },
  lizard: { name: 'calango_vanzoi' },
  armadillo: { name: 'tatu_bola' },
  turtle: { name: 'tartaruga_verde' },
  owl: { name: 'murucututu', hide: 'madeira' },
  rat: { name: 'rato_do_mato_lamia' },
  otter: { name: 'ariranha' },
  jaguar: { name: 'onca_pintada' },
  dog: { name: 'cachorro_vinagre' },
  monkey: { name: 'macaco_prego' },
  parrot: { name: 'arara_azul_de_lear', hide: 'madeira' },
  dolphin: { name: 'Dolphin', rotY: Math.PI / 2 },
};
const N = 5000;
const SIZE = 2.6;
const SPARK = new THREE.Color('#ffd9a0');

// stand-ins for forms that have no model yet
function figure(kind) {
  const g = new THREE.Group();
  const mat = new THREE.MeshPhysicalMaterial({ color: kind === 'robot' ? '#b9bec4' : '#c99f86', roughness: kind === 'robot' ? 0.3 : 0.6, metalness: kind === 'robot' ? 0.35 : 0, clearcoat: 0.4 });
  const add = (geo, x, y, z, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.z = rz; g.add(m); };
  if (kind === 'robot') {
    add(new THREE.BoxGeometry(0.62, 0.78, 0.36), 0, 1.25, 0);
    add(new THREE.BoxGeometry(0.4, 0.34, 0.34), 0, 1.86, 0);
    add(new THREE.BoxGeometry(0.16, 0.7, 0.16), -0.44, 1.2, 0, 0.08);
    add(new THREE.BoxGeometry(0.16, 0.7, 0.16), 0.44, 1.2, 0, -0.08);
    add(new THREE.BoxGeometry(0.2, 0.82, 0.2), -0.17, 0.42, 0);
    add(new THREE.BoxGeometry(0.2, 0.82, 0.2), 0.17, 0.42, 0);
  } else {
    add(new THREE.CapsuleGeometry(0.24, 0.5, 6, 12), 0, 1.25, 0);
    add(new THREE.SphereGeometry(0.17, 16, 12), 0, 1.82, 0);
    add(new THREE.CapsuleGeometry(0.07, 0.55, 4, 8), -0.34, 1.18, 0, 0.12);
    add(new THREE.CapsuleGeometry(0.07, 0.55, 4, 8), 0.34, 1.18, 0, -0.12);
    add(new THREE.CapsuleGeometry(0.09, 0.7, 4, 8), -0.12, 0.45, 0);
    add(new THREE.CapsuleGeometry(0.09, 0.7, 4, 8), 0.12, 0.45, 0);
  }
  const box = new THREE.Box3().setFromObject(g);
  const k = SIZE / Math.max(...box.getSize(new THREE.Vector3()).toArray());
  const c = box.getCenter(new THREE.Vector3());
  g.children.forEach(m => { m.position.sub(c).multiplyScalar(k); m.scale.setScalar(k); });
  const pivot = new THREE.Group(); pivot.add(g);
  return { obj: pivot, mixer: null, actions: {} };
}

async function body(id) {
  const m = MODELS[id];
  if (!m) return figure(id);
  const b = await instance(m.name, { length: SIZE, rotY: m.rotY, shadow: false });
  // perches and branches that come with some models are not part of the animal
  if (m.hide) b.obj.traverse(o => { if (o.isMesh && o.material?.name?.includes(m.hide)) o.visible = false; });
  return b;
}

// Spread points over the surface, weighted by triangle area. Skinned meshes are
// read in their current pose so the points match what is on screen.
function sample(obj, n) {
  obj.updateMatrixWorld(true);
  const tris = [];
  let total = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  obj.traverse(o => {
    if (!o.isMesh || !o.visible) return;
    if (o.isSkinnedMesh) o.skeleton.update();
    const g = o.geometry, idx = g.index, cnt = idx ? idx.count : g.attributes.position.count;
    const vi = i => idx ? idx.getX(i) : i;
    for (let i = 0; i + 2 < cnt; i += 3) {
      const p = [vi(i), vi(i + 1), vi(i + 2)].map(k => o.getVertexPosition(k, new THREE.Vector3()).applyMatrix4(o.matrixWorld));
      a.subVectors(p[1], p[0]); b.subVectors(p[2], p[0]);
      const area = c.crossVectors(a, b).length() / 2;
      if (area <= 0) continue;
      total += area;
      tris.push({ p, cum: total });
    }
  });
  const out = new Float32Array(n * 3);
  if (!tris.length) return out;
  for (let i = 0; i < n; i++) {
    const r = Math.random() * total;
    let lo = 0, hi = tris.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tris[mid].cum < r) lo = mid + 1; else hi = mid; }
    const [p0, p1, p2] = tris[lo].p;
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    a.copy(p0).addScaledVector(b.subVectors(p1, p0), u).addScaledVector(c.subVectors(p2, p0), v);
    out.set([a.x, a.y, a.z], i * 3);
  }
  return out;
}

function cloud(points, collapse) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(points, 3));
  const r = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) {
    const d = new THREE.Vector3().randomDirection();
    r.set([d.x, d.y, d.z, Math.random()], i * 4);
  }
  g.setAttribute('aR', new THREE.BufferAttribute(r, 4));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uK: { value: 0 }, uA: { value: 0 }, uMap: { value: glowTexture() }, uC: { value: SPARK.clone() }, uPx: { value: 1 } },
    vertexShader: `
      attribute vec4 aR; uniform float uK, uPx; varying float vA;
      mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
      void main(){
        float k = clamp(uK * 1.35 - aR.w * 0.35, 0.0, 1.0);
        vec3 p;
        ${collapse ? `
          float e = k * k * (3.0 - 2.0 * k);
          p = position * (1.0 - e);
          p.xz = rot(e * e * (5.0 + aR.w * 6.0)) * p.xz;
          p += aR.xyz * sin(e * 3.14159) * 0.6;
          vA = 1.0 - smoothstep(0.85, 1.0, e) * 0.6;
        ` : `
          float e = 1.0 - pow(1.0 - k, 3.0);
          p = position * e + aR.xyz * sin(e * 3.14159) * (1.4 + aR.w * 1.4);
          p.xz = rot((1.0 - e) * -4.0) * p.xz;
          vA = 0.4 + e * 0.6;
        `}
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = uPx * (40.0 + aR.w * 60.0) / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D uMap; uniform vec3 uC; uniform float uA; varying float vA;
      void main(){ float a = texture2D(uMap, gl_PointCoord).a * vA * uA; gl_FragColor = vec4(uC * a * 1.6, a); }`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return pts;
}

function fadeMats(obj, a) {
  obj.traverse(o => {
    if (!o.isMesh) return;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { m.transparent = a < 1; m.opacity = a; m.depthWrite = a > 0.5; });
  });
  obj.visible = a > 0.001;
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Morph {
  constructor(engine) {
    this.engine = engine;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0b0a0c');
    this.scene.fog = new THREE.FogExp2('#0b0a0c', 0.05);
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200);
    this.grade = { lift: [0.01, 0.008, 0.006], gain: [1.04, 1, 0.95], sat: 0.95, contrast: 1.08, vignette: 0.55, bloom: [0.9, 0.7, 0.55], exposure: 1.05 };
    this.t = 0;
  }

  async build(fromId, toId) {
    const s = this.scene;
    s.add(new THREE.HemisphereLight('#f4e3cf', '#1a1410', 0.5));
    const key = new THREE.DirectionalLight('#ffe8cc', 1.6); key.position.set(3, 5, 4); s.add(key);
    const rim = new THREE.DirectionalLight('#9fb4c8', 1.1); rim.position.set(-4, 2, -5); s.add(rim);
    this.light = new THREE.PointLight(SPARK, 0, 14, 1.4); s.add(this.light);

    // a faint pool of light on the floor, so the body has somewhere to stand
    const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshBasicMaterial({ map: glowTexture(), color: '#3a2c20', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -1.55; s.add(floor);
    this.floor = floor;

    // drifting dust
    const dg = new THREE.BufferGeometry(), dp = new Float32Array(600 * 3);
    for (let i = 0; i < 600; i++) dp.set([(Math.random() - 0.5) * 22, Math.random() * 10 - 3, (Math.random() - 0.5) * 22], i * 3);
    dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.035, color: '#c9ab88', transparent: true, opacity: 0.35, depthWrite: false }));
    s.add(this.dust);

    const [A, B] = await Promise.all([body(fromId), body(toId)]);
    this.A = A; this.B = B;
    for (const x of [A, B]) {
      const act = x.actions && (Object.values(x.actions).find(a => /idle|swim|walk/i.test(a.getClip().name)) || Object.values(x.actions)[0]);
      act?.play();
      x.mixer?.update(0.4);
      s.add(x.obj);
    }
    fadeMats(B.obj, 0);
    this.ptsA = cloud(sample(A.obj, N), true);
    this.ptsB = cloud(sample(B.obj, N), false);
    s.add(this.ptsA, this.ptsB);

    // the Spark itself
    const sm = new THREE.SpriteMaterial({ map: glowTexture(), color: SPARK, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: false });
    this.spark = new THREE.Sprite(sm); s.add(this.spark);
  }

  get length() { return 5.4; }
  skip() { if (this.t < this.length - 0.3) this.t = this.length - 0.3; }

  update(dt) {
    const t = (this.t += dt);
    const px = this.engine.renderer.getPixelRatio() * innerHeight / 720;
    this.ptsA.material.uniforms.uPx.value = this.ptsB.material.uniforms.uPx.value = px;
    this.A.mixer?.update(dt); this.B.mixer?.update(dt);

    // the old body lets go of its shape...
    fadeMats(this.A.obj, 1 - smooth(0.2, 0.9, t));
    this.ptsA.material.uniforms.uA.value = smooth(0.1, 0.7, t) * (1 - smooth(2.05, 2.3, t));
    this.ptsA.material.uniforms.uK.value = smooth(0.7, 2.2, t);
    // ...is swallowed by the light...
    const pull = smooth(1.2, 2.2, t) * (1 - smooth(2.3, 3.2, t));
    this.spark.material.opacity = pull;
    this.spark.scale.setScalar(0.3 + pull * 1.3 + Math.sin(t * 9) * 0.08 * pull);
    this.light.intensity = pull * 40;
    if (!this._flashed && t > 2.2) {
      this._flashed = true;
      if (t < 2.5) audio.chime(330);
    }
    // the flash follows the clock, so a skip or a slow frame never leaves it stuck on
    this.engine.grade.uniforms.uFlash.value = t > 2.2 ? 0.85 * Math.exp(-(t - 2.2) * 3.2) : 0;
    // ...and comes back as the next one
    this.ptsB.material.uniforms.uK.value = smooth(2.25, 4.0, t);
    this.ptsB.material.uniforms.uA.value = smooth(2.2, 2.4, t) * (1 - smooth(4.1, 5.0, t) * 0.92);
    fadeMats(this.B.obj, smooth(3.7, 4.8, t));

    // slow turn and a gentle push in
    const spin = t * 0.35 + 0.6;
    for (const o of [this.A.obj, this.B.obj, this.ptsA, this.ptsB]) o.rotation.y = spin;
    this.B.obj.position.y = this.ptsB.position.y = Math.sin(t * 1.3) * 0.06 * smooth(4, 5, t);
    const d = 7.6 - smooth(0, 5.4, t) * 1.9;
    this.camera.position.set(Math.sin(0.25) * d, 0.9 - smooth(0, 5.4, t) * 0.3, Math.cos(0.25) * d);
    // once it is over, slide the body to the right so the intro text has room
    const side = smooth(this.length, this.length + 1.4, t) * 1.5;
    this.camera.lookAt(-Math.cos(0.25) * side, 0, Math.sin(0.25) * side);
    this.dust.rotation.y = t * 0.02;
    this.floor.material.opacity = 0.5 + pull * 0.5;
  }

  // Runs the change once; resolves when it is over or skipped.
  play(onTitle) {
    audio.swell?.();
    const skip = e => { if (e.type === 'pointerdown' || ['Space', 'Enter', 'Escape'].includes(e.code)) this.skip(); };
    addEventListener('keydown', skip); addEventListener('pointerdown', skip);
    let titled = false;
    return new Promise(r => {
      const tick = () => {
        if (!titled && this.t > 2.4) { titled = true; onTitle?.(); }
        if (this.t >= this.length) { removeEventListener('keydown', skip); removeEventListener('pointerdown', skip); return r(); }
        requestAnimationFrame(tick);
      };
      tick();
    });
  }

  dispose() {
    this.scene.traverse(o => {
      o.geometry?.dispose();
      const m = o.material;
      (Array.isArray(m) ? m : m ? [m] : []).forEach(x => x.dispose());
    });
    this.engine.grade.uniforms.uFlash.value = 0;
  }
}
