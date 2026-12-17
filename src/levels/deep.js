import * as THREE from 'three';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { settings } from '../core/settings.js';
import { instance } from '../core/assets.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addCaustics, addRim, shared, glowTexture } from '../core/util.js';
import { waterDome, skyDome, waterSurface, godRays, Motes, Bursts } from '../world/underwater.js';
import { rockGeometry, branchCoral, brainCoral, kelpGeometry } from '../world/coral.js';
import { addSway } from '../core/util.js';
import { Spark } from '../world/spark.js';

export const meta = {
  id: 'dolphin', num: 4, name: 'Dolphin', place: 'The Deep', move: 'Echolocation', gift: 'Echo',
  text: 'Back to the sea with a bigger brain. Navigate black water by sound alone, guide your pod and watch your breath.',
  blurb: 'You breathe air but live in the dark. Listen before you swim.',
  par: 330, scoreFor3: 17000,
  controls: [['W', 'Swim forward'], ['Mouse', 'Steer (click to lock)'], ['A+D', 'Turn without the mouse'], ['Space', 'Rise · spin in the air'], ['C', 'Dive'], ['Shift', 'Dash (kept from the fish)'], ['F', 'Echolocation · or right click']],
  grade: { lift: [0.0, 0.01, 0.025], gain: [0.98, 1.02, 1.05], sat: 1.12, contrast: 1.1, vignette: 0.42, warp: 0.0012, bloom: [0.6, 0.7, 0.8], exposure: 1.05 },
};

const SURF = 0;
const AIR = 36;          // seconds of breath when full
const PING_SPEED = 48, PING_RANGE = 80;
const nz = makeNoise(11);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// the trench snakes south from the lagoon's drop-off
const tx = z => 16 * Math.sin(z * 0.017 + 0.8) + 7 * Math.sin(z * 0.05);

export function H(x, z) {
  let lag = -17 + nz.fbm(x * 0.02, z * 0.02, 4) * 3 + nz.fbm(x * 0.08, z * 0.08, 2) * 0.7;
  lag += sstep(55, 85, Math.abs(x)) * 12 + sstep(105, 135, z) * 13;
  const dx = Math.abs(x - tx(z));
  const trench = -74 + nz.fbm(x * 0.04, z * 0.04, 3) * 4 + sstep(9, 26, dx) * (46 + nz.n2(x * 0.06, z * 0.06) * 6);
  let h = lerp(lag, trench, sstep(-38, -70, z));
  const bay = -32 + nz.fbm(x * 0.03, z * 0.03, 3) * 5 + sstep(55, 85, Math.abs(x - tx(z))) * 16;
  return lerp(h, bay, sstep(-212, -246, z));
}

// the passage through the bay in the last chapter, out past the trawler
function bayPath() {
  // weaves across the bay so the net has room to chase; it breaks the surface three times so you can breathe
  const pts = [];
  for (let i = 0; i <= 18; i++) {
    const z = -232 - i * 12, side = i < 2 ? 0 : Math.sin((i - 1) * 0.95) * 36;
    const y = i === 0 ? -24 : i === 5 || i === 10 || i === 15 ? -0.5 : i === 18 ? -2 : -10 - Math.abs(Math.sin(i * 1.7)) * 13;
    pts.push(new THREE.Vector3(tx(z) + side, y, z));
  }
  return new THREE.CatmullRomCurve3(pts, false, 'centripetal');
}

const GATES = 12;
const HOPS = [[0, 2.6, 56], [-20, 3, 40], [12, 3.2, 30], [-8, 3.4, 14], [22, 3.6, 4]];
const BALL0 = new THREE.Vector3(-4, -12, -8);
const CALVES = [[17, -64, -104], [-15, -68, -162], [13, -62, -216]];
const NETS = [[0, -58, -80, 0.3], [-6, -64, -118, -0.5], [6, -52, -132, 0.9], [-2, -66, -165, 0.1], [8, -60, -182, -0.7], [-6, -50, -210, 0.4], [3, -40, -105, 1.2], [-4, -44, -156, -1.0]];
const POD_HOME = new THREE.Vector3(0, -1.6, -48);

// Echolocation: every surface that uses these materials lights up as the click
// passes over it and keeps a fading after-image, so you can read the dark.
const SONAR = { uPing: { value: [new THREE.Vector4(0, 0, 0, -99), new THREE.Vector4(0, 0, 0, -99)] }, uSonC: { value: new THREE.Color('#cfe4ff') } };
function addSonar(mat, k = 1) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uPing = SONAR.uPing; sh.uniforms.uSonC = SONAR.uSonC; sh.uniforms.uNow = shared.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSonW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 sw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            sw = instanceMatrix * sw;
          #endif
          vSonW = (modelMatrix * sw).xyz; }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSonW; uniform vec4 uPing[2]; uniform vec3 uSonC; uniform float uNow;')
      .replace('#include <fog_fragment>', `#include <fog_fragment>
        { float son = 0.0;
          for (int i = 0; i < 2; i++) {
            vec4 P = uPing[i]; float age = uNow - P.w;
            if (age < 0.0 || age > 7.0) continue;
            float d = distance(vSonW, P.xyz);
            if (d > ${PING_RANGE.toFixed(1)}) continue;
            float r = age * ${PING_SPEED.toFixed(1)};
            float band = exp(-pow((d - r) / 2.0, 2.0)) * step(r, ${(PING_RANGE + 2).toFixed(1)});
            float passed = age - d / ${PING_SPEED.toFixed(1)};
            float linger = passed > 0.0 ? exp(-passed * 0.75) : 0.0;
            son += (band * 2.4 + linger * 0.55) * (1.0 - d / ${PING_RANGE.toFixed(1)});
          }
          gl_FragColor.rgb += uSonC * son * ${k.toFixed(2)}; }`);
  };
  { const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|sonar' + k; }
  return mat;
}

function netTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 2;
  for (let i = 0; i <= 256; i += 32) {
    g.beginPath(); g.moveTo(i + Math.random() * 4, 0); g.lineTo(i - 10 + Math.random() * 6, 256); g.stroke();
    g.beginPath(); g.moveTo(0, i + Math.random() * 4); g.lineTo(256, i + 6 + Math.random() * 6); g.stroke();
  }
  // torn holes
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(Math.random() * 256, Math.random() * 256, 12 + Math.random() * 18, 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// a little silver fish for the bait ball, built once and instanced
function baitFish() {
  const body = new THREE.SphereGeometry(0.16, 8, 6); body.scale(0.45, 0.7, 1.6);
  const tail = new THREE.ConeGeometry(0.14, 0.22, 4); tail.rotateX(-Math.PI / 2); tail.scale(0.3, 1, 1); tail.translate(0, 0, -0.32);
  const g = new THREE.BufferGeometry();
  const merge = [body, tail].map(x => x.toNonIndexed());
  const pos = new Float32Array(merge.reduce((n, x) => n + x.attributes.position.count * 3, 0));
  let o = 0; merge.forEach(x => { pos.set(x.attributes.position.array, o); o += x.attributes.position.array.length; });
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.computeVertexNormals();
  return g;
}

export class Deep extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'water'; this.musicRoot = 87; }

  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    const S = this.scene;
    S.fog = new THREE.FogExp2('#14627a', 0.012);
    this.dome = waterDome('#a8e2ea', '#1d6f86', '#041a28'); S.add(this.dome);
    this.sky = skyDome(); S.add(this.sky);
    this.surface = waterSurface(SURF); S.add(this.surface);
    this.hemi = new THREE.HemisphereLight('#bfeaf0', '#0f3040', 0.9); S.add(this.hemi);
    const sun = new THREE.DirectionalLight('#fff0d4', 2.6); sun.position.set(30, 80, -20); S.add(sun);
    if (hi) {
      sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
      const c = sun.shadow.camera; c.left = -50; c.right = 50; c.top = 50; c.bottom = -50; c.near = 1; c.far = 220; sun.shadow.bias = -0.0008;
      S.add(sun.target);
    }
    this.sun = sun;

    // sea floor: lagoon, the trench and the bay beyond
    const segX = hi ? 170 : 90, segZ = hi ? 420 : 210;
    const tg = new THREE.PlaneGeometry(220, 600, segX, segZ); tg.rotateX(-Math.PI / 2); tg.translate(0, 0, -170);
    const tp = tg.attributes.position, cols = new Float32Array(tp.count * 3);
    const sand = new THREE.Color('#c6b088'), deep = new THREE.Color('#3e4a52'), rock = new THREE.Color('#545b58'), silt = new THREE.Color('#6b6a55'), col = new THREE.Color();
    for (let i = 0; i < tp.count; i++) {
      const x = tp.getX(i), z = tp.getZ(i), h = H(x, z);
      tp.setY(i, h);
      const sl = Math.abs(H(x + 1, z) - H(x - 1, z)) + Math.abs(H(x, z + 1) - H(x, z - 1));
      col.copy(sand).lerp(silt, clamp(nz.n2(x * 0.07, z * 0.07) * 0.6 + 0.3, 0, 1));
      col.lerp(deep, sstep(-30, -60, h));
      col.lerp(rock, sstep(1.2, 3, sl));
      cols.set([col.r, col.g, col.b], i * 3);
    }
    tg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    tg.computeVertexNormals();
    const tmat = addSonar(addCaustics(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), { strength: 0.5, surface: SURF + 30 }), 0.9);
    const terrain = new THREE.Mesh(tg, tmat); terrain.receiveShadow = true; S.add(terrain);
    progress(0.3);

    const R = rng(44);
    const placeAll = (geos, count, test, opts = {}) => {
      const mat = opts.mat || addSonar(addCaustics(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), { strength: 0.45, surface: SURF + 30 }), opts.son ?? 1);
      geos.forEach(geo => {
        const n = Math.round(count / geos.length * (hi ? 1 : 0.6));
        const im = new THREE.InstancedMesh(geo, mat, n), d = new THREE.Object3D();
        let k = 0, guard = 0;
        while (k < n && guard++ < n * 40) {
          const x = (R() - .5) * 200, z = 120 - R() * 580;
          if (!test(x, z)) continue;
          const s = (opts.s0 ?? 1) + R() * (opts.s1 ?? 1);
          d.position.set(x, H(x, z) - 0.2, z); d.rotation.set((R() - .5) * 0.3, R() * 6.28, (R() - .5) * 0.3); d.scale.setScalar(s);
          if (opts.squash) d.scale.y *= opts.squash;
          d.updateMatrix(); im.setMatrixAt(k, d.matrix);
          im.setColorAt(k, opts.tint ? opts.tint(R) : new THREE.Color().setHSL(0.04 + R() * 0.1, 0.55, 0.55));
          k++;
        }
        im.count = k; im.castShadow = hi; im.receiveShadow = true; S.add(im);
      });
    };
    const lagoon = (x, z) => z > -36 && H(x, z) < -8;
    const inTrench = (x, z) => z < -50 && z > -225;
    const rocks = [0, 1, 2].map(i => rockGeometry(120 + i, hi ? 3 : 2));
    placeAll(rocks, 110, (x, z) => lagoon(x, z) && Math.random() < 0.6, { s0: 1, s1: 3, tint: r => new THREE.Color().setScalar(0.7 + r() * 0.3) });
    placeAll([0, 1].map(i => branchCoral(140 + i, new THREE.Color('#d8875c'), new THREE.Color('#f3dcc0'))), 120, lagoon);
    placeAll([brainCoral(150)], 50, lagoon, { s0: 0.8, s1: 1.4 });
    // trench walls are lined with boulders; these are what the clicks paint
    placeAll(rocks, 260, (x, z) => inTrench(x, z) && Math.abs(x - tx(z)) > 8 && Math.abs(x - tx(z)) < 30, { s0: 2, s1: 6, tint: r => new THREE.Color().setScalar(0.5 + r() * 0.3), son: 1.2 });
    progress(0.42);

    // kelp in the lagoon
    const kmat = addSway(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6, emissive: '#2c3a12', emissiveIntensity: 0.35 }), 0.5, 0.8, 0.35);
    addCaustics(kmat, { strength: 0.35, surface: SURF + 30 });
    const kelp = new THREE.InstancedMesh(kelpGeometry(13, hi ? 20 : 12), kmat, hi ? 140 : 70), d0 = new THREE.Object3D();
    let ki = 0;
    while (ki < kelp.count) { const x = (R() - .5) * 120, z = 110 - R() * 140; if (Math.abs(x) < 24) continue; d0.position.set(x, H(x, z) - 0.3, z); d0.rotation.y = R() * 6.28; d0.scale.set(1, 0.7 + R() * 0.5, 1); d0.updateMatrix(); kelp.setMatrixAt(ki++, d0.matrix); }
    kelp.castShadow = hi; S.add(kelp);

    // the bay: a corridor of stone pillars along the escape route
    this.path = bayPath(); this.pathLen = this.path.getLength();
    const pillarMat = addSonar(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), 1.4);
    const pg = rockGeometry(170, hi ? 3 : 2);
    const nP = hi ? 240 : 180, pil = new THREE.InstancedMesh(pg, pillarMat, nP);
    for (let i = 0; i < nP; i++) {
      const t = i / nP, p = this.path.getPointAt(t), tan = this.path.getTangentAt(t);
      const side = new THREE.Vector3(-tan.z, 0, tan.x).normalize().multiplyScalar((i % 2 ? 1 : -1) * (11 + R() * 7));
      const x = p.x + side.x, z = p.z + side.z, y = H(x, z);
      d0.position.set(x, y, z); d0.rotation.set(R() * 0.4, R() * 6.28, R() * 0.4);
      d0.scale.set(2.5 + R() * 2.5, (p.y - y) * (0.9 + R() * 0.7) + 6, 2.5 + R() * 2.5); d0.updateMatrix(); pil.setMatrixAt(i, d0.matrix);
      pil.setColorAt(i, new THREE.Color().setScalar(0.45 + R() * 0.25));
    }
    pil.castShadow = hi; S.add(pil);
    progress(0.5);

    // gates: rings of stone the pod has to thread
    const gateMat = addSonar(new THREE.MeshStandardMaterial({ color: '#7c7468', roughness: 0.85, emissive: '#3a2a18', emissiveIntensity: 0.25 }), 1.8);
    this.gates = [];
    for (let i = 0; i < GATES; i++) {
      const t = 0.07 + i * 0.075, p = this.path.getPointAt(t), tan = this.path.getTangentAt(t);
      const tor = new THREE.TorusGeometry(3.4, 0.7, 8, 22);
      const pa = tor.attributes.position;
      for (let k = 0; k < pa.count; k++) { const v = new THREE.Vector3().fromBufferAttribute(pa, k); v.multiplyScalar(1 + nz.n3(v.x * 0.9 + i, v.y * 0.9, v.z * 0.9) * 0.18); pa.setXYZ(k, v.x, v.y, v.z); }
      tor.computeVertexNormals();
      const m = new THREE.Mesh(tor, gateMat);
      const off = new THREE.Vector3(-tan.z, 0, tan.x).normalize().multiplyScalar((i % 2 ? 1 : -1) * (2 + R() * 2.5));
      m.position.copy(p).add(off); m.position.y = Math.min(m.position.y + (R() - .5) * 3, SURF - 4);
      m.lookAt(m.position.clone().add(tan)); m.castShadow = hi;
      S.add(m); this.gates.push({ mesh: m, hit: false, t });
    }

    // ghost nets drifting in the trench
    const ntex = netTexture();
    const netMat = addSonar(new THREE.MeshStandardMaterial({ color: '#8f9a92', alphaMap: ntex, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.9, opacity: 0.85 }), 2.4);
    this.nets = NETS.map(([x, y, z, rot]) => {
      const w = 11, h = 8;
      const g = new THREE.PlaneGeometry(w, h, 10, 6);
      const pa = g.attributes.position;
      for (let k = 0; k < pa.count; k++) pa.setZ(k, Math.sin(pa.getX(k) * 0.7) * 0.6 + Math.sin(pa.getY(k) * 0.9) * 0.4);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, netMat);
      const px = tx(z) + x;
      m.position.set(px, Math.max(y, H(px, z) + h / 2 + 1), z); m.rotation.y = rot;
      S.add(m);
      return { mesh: m, w, h, cd: 0, seed: R() * 10, base: m.position.clone() };
    });
    progress(0.56);

    // the trawler's net for the last chapter: a curtain that sweeps the bay
    const curtain = new THREE.PlaneGeometry(46, 34, 16, 12);
    const tn = ntex.clone(); tn.repeat.set(5, 4); tn.needsUpdate = true;
    this.trawlNet = new THREE.Mesh(curtain, addSonar(new THREE.MeshStandardMaterial({ color: '#a9a49a', alphaMap: tn, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.9 }), 2));
    S.add(this.trawlNet);
    // the trawler's hull, seen as a dark shape against the surface
    const hull = new THREE.Group();
    const hm = new THREE.MeshStandardMaterial({ color: '#1e1d1b', roughness: 0.8 });
    const hb = new THREE.Mesh(new THREE.CylinderGeometry(4, 2.4, 26, 10, 1), hm); hb.rotation.x = Math.PI / 2; hb.scale.set(1, 1, 0.55); hull.add(hb);
    const keel = new THREE.Mesh(new THREE.BoxGeometry(0.6, 2.2, 22), hm); keel.position.y = -2; hull.add(keel);
    const prop = new THREE.Mesh(new THREE.TorusGeometry(1, 0.3, 6, 12), hm); prop.position.set(0, -1.2, 13); hull.add(prop);
    this.hull = hull; S.add(hull);
    this.cables = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: '#333' }));
    this.cables.frustumCulled = false; S.add(this.cables);

    // light and particles
    this.rays = godRays(hi ? 40 : 20, { x0: -70, x1: 70, z0: -60, z1: 110 }, SURF); S.add(this.rays);
    this.motes = new Motes(hi ? 1500 : 650, 36); S.add(this.motes.points);
    this.bubbles = new Bursts(900, '#e8fbff'); S.add(this.bubbles.points);
    this.fx = new Bursts(700, '#ffd9a0'); S.add(this.fx.points);
    this.spray = new Bursts(500, '#ffffff'); this.spray.gravity = 18; S.add(this.spray.points);

    // the click itself, a shell of sound you can watch go out
    this.shell = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uA: { value: 0 }, uC: SONAR.uSonC },
      vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uA; uniform vec3 uC; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(max(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0), 7.0); gl_FragColor = vec4(uC * f * uA, f * uA); }`,
    }));
    this.shell.visible = false; this.shell.frustumCulled = false; S.add(this.shell);
    progress(0.62);

    // bait ball
    const bf = baitFish();
    const bm = addRim(new THREE.MeshStandardMaterial({ color: '#c8d2d8', metalness: 0.45, roughness: 0.28 }), '#eaf6ff', 0.7);
    const nB = hi ? 220 : 130;
    this.ball = { mesh: new THREE.InstancedMesh(bf, bm, nB), pos: BALL0.clone(), vel: new THREE.Vector3(), fish: [], fed: false };
    for (let i = 0; i < nB; i++) this.ball.fish.push({ r: 1.6 + Math.random() * 3, a: Math.random() * 6.28, s: (0.9 + Math.random() * 0.8) * (Math.random() < 0.5 ? -1 : 1), tilt: (Math.random() - .5) * 2.4, ph: Math.random() * 6.28, scat: new THREE.Vector3() });
    this.ball.mesh.frustumCulled = false; S.add(this.ball.mesh);

    // creatures
    const dOpts = { smooth: true, clearcoat: 0.8, roughness: 0.32, material: m => addRim(m, '#dff1ff', 0.45) };
    const player = await instance('Dolphin', { ...dOpts, length: 2.3 });
    player.actions.Swim?.play();
    this.player = { ...player, pos: new THREE.Vector3(0, -5, 84), vel: new THREE.Vector3(), yaw: Math.PI, pitch: 0, roll: 0, air: 1, inAir: false, spin: 0, dashT: 0, dashCd: 0, pingCd: 0, tangle: 0 };
    S.add(player.obj);
    progress(0.7);

    this.pod = [];
    for (let i = 0; i < 5; i++) {
      const d = await instance('Dolphin', { ...dOpts, length: i === 0 ? 2.6 : 2.0 + Math.random() * 0.4, shadow: false });
      d.actions.Swim?.play(); d.mixer.update(Math.random());
      S.add(d.obj);
      this.pod.push({ ...d, pos: new THREE.Vector3(i * 3 - 6, -4, 90 + i), vel: new THREE.Vector3(), yaw: Math.PI, inAir: false, vy: 0, t: Math.random() * 10, hopCd: 2 + Math.random() * 6 });
    }
    this.calves = [];
    for (let i = 0; i < CALVES.length; i++) {
      const d = await instance('Dolphin', { ...dOpts, length: 1.3, shadow: false });
      d.actions.Swim?.play(); d.mixer.update(Math.random());
      const [ox, y, z] = CALVES[i]; const x = tx(z) + ox;
      const home = new THREE.Vector3(x, Math.max(y, H(x, z) + 3), z);
      const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffd9a0', blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true, fog: false, opacity: 0 }));
      marker.scale.setScalar(5); S.add(marker);
      S.add(d.obj);
      this.calves.push({ ...d, home, pos: home.clone(), vel: new THREE.Vector3(), state: 'lost', heard: 0, marker, t: Math.random() * 10, idx: i });
    }
    progress(0.8);

    const whale = await instance('Whale', { smooth: true, roughness: 0.6, clearcoat: 0.3, length: 22, shadow: hi });
    whale.actions[Object.keys(whale.actions)[0]]?.play();
    this.whale = { ...whale, a: 0 };
    S.add(whale.obj);
    this.rays2 = [];
    for (let i = 0; i < 3; i++) {
      const m = await instance('Manta_ray', { smooth: true, roughness: 0.5, length: 4 + i, shadow: false });
      m.actions[Object.keys(m.actions)[0]]?.play();
      S.add(m.obj); this.rays2.push({ ...m, a: i * 2.1, r: 30 + i * 9, h: -9 - i * 2 });
    }
    progress(0.92);

    this.spark = new Spark(S, { light: true });
    this.spark.place(new THREE.Vector3(0, -2, 70));

    this.camYaw = 0; this.camPitch = -0.1;
    this.camera.position.set(0, -3, 92);
    this.camLook = new THREE.Vector3(0, -4, 80);
    this.camera.far = 900; this.camera.updateProjectionMatrix();
    this.pings = [];
    progress(1);
  }

  abilityList() { return [{ id: 'dash', key: 'Shift', name: 'Dash' }, { id: 'echo', key: 'F', name: 'Echo' }]; }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    const P = this.player;
    P.air = 1; P.vel.set(0, 0, 0); P.dashT = 0; P.dashCd = 0; P.pingCd = 0; P.inAir = false; P.tangle = 0;
    this.state = 'cine';
    ui.hud.clear();
    SONAR.uPing.value.forEach(v => v.w = -99);
    this.gates.forEach(g => { g.hit = false; g.mesh.visible = chapter === 2; g.mesh.scale.setScalar(1); });
    this.nets.forEach(n => n.mesh.visible = chapter === 1);
    this.trawlNet.visible = this.hull.visible = this.cables.visible = chapter === 2;
    this.ball.mesh.visible = chapter === 0;
    this.calves.forEach(c => { c.obj.visible = chapter === 1; c.marker.material.opacity = 0; });
    this.whale.obj.visible = chapter === 0;
    this.rays2.forEach(r => r.obj.visible = chapter === 0);
    if (chapter === 0) {
      P.pos.set(0, -5, 84); P.yaw = Math.PI; this.camYaw = 0;
      this.hops = 0; this.phase = 'hops';
      Object.assign(this.ball, { fed: false, feedT: 0 }); this.ball.pos.copy(BALL0); this.ball.vel.set(0, 0, 0);
      this.pod.forEach((d, i) => d.pos.set(i * 3 - 6, -4, 90 + i));
      this.spark.place(new THREE.Vector3(...HOPS[0]));
      ui.hud.chapter('I · The Pod');
      await ui.card('I', 'The Pod', 'Born to the open sea, and every breath is taken at the surface. Keep up with your family.');
      ui.hud.obj('Leap through the light above the water');
      this.prompt('<kbd>W</kbd> swim · <kbd>Space</kbd> rise · hit the surface fast to leap · <kbd>Space</kbd> in the air to spin', 7000);
    } else if (chapter === 1) {
      P.pos.set(tx(-46), -4, -46); P.yaw = Math.PI; this.camYaw = 0;
      this.pod.forEach((d, i) => d.pos.copy(POD_HOME).add(new THREE.Vector3(i * 2 - 4, 0, i)));
      this.calves.forEach(c => { c.state = 'lost'; c.pos.copy(c.home); c.heard = 0; });
      this.found = 0; this.callT = 2;
      this.spark.place(P.pos.clone().add(new THREE.Vector3(0, -3, -10)));
      ui.hud.chapter('II · The Trench');
      await ui.card('II', 'The Trench', 'Three calves chased a squid into the deep and did not come back up. Down there, eyes are useless.');
      ui.hud.obj('Find the three lost calves and bring them up to breathe');
      this.prompt('<kbd>F</kbd> click to see in the dark · calves answer your clicks · come up for air', 8000);
    } else {
      const p0 = this.path.getPointAt(0);
      P.pos.copy(p0); P.yaw = Math.PI; this.camYaw = 0;
      this.trackT = 0; this.netT = -0.1; this.gatesHit = 0; this.netWarned = false;
      this.pod.forEach((d, i) => d.pos.copy(p0).add(new THREE.Vector3(0, 0, 4 + i * 3)));
      this.spark.place(this.path.getPointAt(0.05));
      ui.hud.chapter('III · The Net');
      await ui.card('III', 'The Net', 'A trawler is sweeping the bay and the water is thick with silt. Lead your pod out through the stones.');
      audio.alert(); this.shake(0.4);
      ui.hud.obj('Lead the pod through the stone gates to open sea');
      this.prompt('Click often, the gates only show when you hear them', 6000);
    }
    this.updateHud();
    ui.hud.abilities(this.abilityList());
    this.state = 'play';
  }

  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  updateHud() {
    if (this.chapter === 0) { ui.hud.ticks(this.hops + (this.ball.fed ? 1 : 0), HOPS.length + 1); ui.hud.meter2(null); }
    if (this.chapter === 1) { ui.hud.ticks(this.found, 3); ui.hud.meter2(null); }
    if (this.chapter === 2) ui.hud.ticks(this.gatesHit, GATES);
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    this.now = t;
    if (this.state === 'play') this.control(dt, t);
    if (this.state === 'play' || this.state === 'cine' || this.state === 'leap') this.simulate(dt, t);
    this.ambient(dt, t);
    this.updateCamera(dt);
    this.motes.update(this.camera);
    if (this.sun.castShadow) { this.sun.target.position.copy(this.player.pos); this.sun.position.copy(this.player.pos).add(new THREE.Vector3(30, 80, -20)); }
    this.atmosphere(dt);
  }

  // light falls away with depth; the bay is murky whatever the depth
  atmosphere(dt) {
    const cy = this.camera.position.y;
    const above = cy > SURF + 0.05;
    const depth = clamp(-cy / 55, 0, 1);
    const murk = this.chapter === 2 ? 1 : 0;
    const f = this.scene.fog;
    if (above) { f.color.set('#cfe2e4'); f.density = damp(f.density, 0.0019, 6, dt); }
    else {
      const dk = Math.pow(depth, 0.75);
      const c = new THREE.Color().setRGB(lerp(0.06, 0.0009, dk), lerp(0.36, 0.006, dk), lerp(0.46, 0.013, dk));
      if (murk) c.setRGB(0.05, 0.1, 0.1);
      f.color.lerp(c, 1 - Math.exp(-4 * dt));
      f.density = damp(f.density, murk ? 0.062 : lerp(0.012, 0.066, depth), 3, dt);
    }
    // the open-water backdrop sinks into the fog colour as you go down
    const du = this.dome.material.uniforms, fade = Math.max(depth * 1.15, murk * 0.85);
    this._domeBase ??= [du.uTop.value.clone(), du.uHor.value.clone(), du.uBot.value.clone()];
    du.uTop.value.lerpColors(this._domeBase[0], f.color, Math.min(1, fade * 0.9));
    du.uHor.value.lerpColors(this._domeBase[1], f.color, Math.min(1, fade));
    du.uBot.value.lerpColors(this._domeBase[2], f.color, Math.min(1, fade));
    const lit = murk ? 0.35 : 1 - depth * 0.92;
    this.sun.intensity = 2.6 * lit; this.hemi.intensity = 0.9 * Math.max(0.035, lit);
    this.rays.visible = !murk && depth < 0.6;
    const su = this.surface.material.uniforms;
    this.sky.visible = above; this.dome.visible = !above; su.uAbove.value = above ? 1 : 0;
    su.uDeep.value.set(above ? '#135a72' : murk ? '#3b5452' : '#2a8f9c');
    su.uBright.value.set(above ? '#cfe6e4' : murk ? '#9fb2a8' : '#e9fbf4');
  }

  control(dt, t) {
    const P = this.player;
    const ml = settings.get('mouselook') === 'on';
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -1.1, 0.95);
    const turn = input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']);
    this.camYaw += turn * 1.8 * dt;
    if (!ml || !input.locked) this.camPitch = damp(this.camPitch, input.axis(['KeyC', 'ControlLeft'], ['Space']) * 0.4 - 0.06, 2, dt);
    // echolocation
    P.pingCd = Math.max(0, P.pingCd - dt);
    if ((input.hit('KeyF') || input.hit('Mouse2') || input.hit('KeyQ')) && P.pingCd <= 0 && !P.inAir) this.ping(t);
    ui.hud.ability('echo', 1 - P.pingCd / 1.1);
    if (P.inAir) {
      // in the air you can only spin
      if (input.down('Space')) P.spin += dt * 11;
      return;
    }
    if (P.tangle > 0) {
      // struggle free: any movement key shakes the net loose faster
      if (input.hit('KeyW') || input.hit('KeyA') || input.hit('KeyD') || input.hit('Space') || input.hit('ShiftLeft')) { P.tangle -= 0.12; this.shake(0.12); audio.creak?.(); }
      return;
    }
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const vert = input.axis(['KeyC', 'ControlLeft'], ['Space']);
    const dir = new THREE.Vector3(-Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), -Math.cos(this.camYaw) * Math.cos(this.camPitch));
    const base = 10.5;
    const acc = new THREE.Vector3().addScaledVector(dir, fwd * base * 2.4);
    acc.y += vert * base * 1.5;
    P.dashCd = Math.max(0, P.dashCd - dt);
    if ((input.hit('ShiftLeft') || input.hit('ShiftRight') || input.hit('KeyE')) && P.dashCd <= 0) {
      P.dashT = 0.45; P.dashCd = 1.8;
      const d = fwd !== 0 || vert !== 0 ? dir : new THREE.Vector3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
      P.vel.addScaledVector(d.normalize(), 24);
      audio.dash(); this.shake(0.3);
      this.bubbles.emit(P.pos, 26, 5, 1.2, 0.35);
      ui.hud.ability('dash', 0, true);
    }
    ui.hud.ability('dash', 1 - P.dashCd / 1.8);
    P.vel.addScaledVector(acc, dt);
    // calves can't keep up with a full-speed adult
    const towing = this.chapter === 1 && this.calves.some(c => c.state === 'follow');
    const maxV = P.dashT > 0 ? (towing ? 14 : 30) : towing ? 6.5 : base;
    const sp = P.vel.length();
    if (sp > maxV) P.vel.multiplyScalar(lerp(1, maxV / sp, P.dashT > 0 ? 0.04 : 0.12));
    P.vel.multiplyScalar(Math.exp(-(fwd || vert ? 1.0 : 1.7) * dt));
    P.dashT = Math.max(0, P.dashT - dt);
    if (ml && !input.locked && input.mouse.clicked && this.engine.canvas) this.engine.canvas.requestPointerLock?.();
  }

  ping(t) {
    const P = this.player;
    P.pingCd = 1.1;
    const pv = SONAR.uPing.value;
    pv[1].copy(pv[0]);
    pv[0].set(P.pos.x, P.pos.y, P.pos.z, t);
    this.pings.push({ at: P.pos.clone(), t0: t, done: new Set() });
    if (this.pings.length > 3) this.pings.shift();
    audio.clicks();
    ui.hud.ability('echo', 0, true);
    this.shell.visible = true; this.shell.position.copy(P.pos); this.shellT0 = t;
  }

  // what the click touches as it spreads
  sonarTick(t) {
    for (const p of this.pings) {
      const r = (t - p.t0) * PING_SPEED;
      if (r > PING_RANGE + 5) continue;
      if (this.chapter === 1) this.calves.forEach(c => {
        if (c.state !== 'lost' || p.done.has(c)) return;
        if (c.pos.distanceTo(p.at) < r) {
          p.done.add(c);
          c.heard = 4.5;
          // the reply comes back a moment later
          setTimeout(() => { if (this.state === 'play') audio.whistle(1500 + c.idx * 220, c.pos.distanceTo(this.player.pos) > 30); }, 260);
          if (!this.spark.calf || this.spark.calf.state !== 'lost') this.spark.calf = c;
        }
      });
      if (this.chapter === 2) this.gates.forEach(g => {
        if (g.hit || p.done.has(g)) return;
        if (g.mesh.position.distanceTo(p.at) < r) { p.done.add(g); g.heardT = t; }
      });
    }
    const age = t - (this.shellT0 ?? -99);
    if (this.shell.visible) {
      const r = age * PING_SPEED;
      this.shell.scale.setScalar(Math.max(0.1, r));
      this.shell.material.uniforms.uA.value = Math.pow(clamp(1 - r / PING_RANGE, 0, 1), 1.5) * 0.45;
      if (r > PING_RANGE) this.shell.visible = false;
    }
  }

  simulate(dt, t) {
    const P = this.player;
    if (this.chapter === 2 && this.state === 'play') {
      // the bay keeps you on the route between the stones
      const tN = this.nearestT(P.pos);
      const c = this.path.getPointAt(tN);
      const off = P.pos.clone().sub(c);
      if (Math.hypot(off.x, off.z) > 11) { const h = new THREE.Vector3(off.x, 0, off.z).setLength(11); P.pos.x = c.x + h.x; P.pos.z = c.z + h.z; }
      if (Math.abs(off.y) > 9) P.pos.y = c.y + Math.sign(off.y) * 9;
      this.trackT = Math.max(this.trackT, tN);
    }
    if (P.inAir) {
      P.vel.y -= 18 * dt;
      P.vel.x *= Math.exp(-0.3 * dt); P.vel.z *= Math.exp(-0.3 * dt);
      P.pos.addScaledVector(P.vel, dt);
      if (P.pos.y < SURF && P.vel.y < 0) this.splashDown();
    } else {
      if (P.tangle > 0) { P.vel.multiplyScalar(Math.exp(-6 * dt)); P.tangle -= dt * 0.25; if (P.tangle <= 0) { ui.hud.alert('Free', false, 900); audio.grab(); } }
      P.pos.addScaledVector(P.vel, dt);
      // breaking the surface fast enough throws you into the air
      if (P.pos.y > SURF - 0.4 && P.vel.y > 3.2 && P.vel.length() > 8.5 && this.state === 'play') this.launch();
      else P.pos.y = Math.min(P.pos.y, SURF - 0.35);
    }
    const floor = H(P.pos.x, P.pos.z) + 1.1;
    if (P.pos.y < floor) { P.pos.y = floor; P.vel.y = Math.max(0, P.vel.y); }
    P.pos.x = clamp(P.pos.x, -95, 95); P.pos.z = clamp(P.pos.z, this.chapter === 0 ? -48 : -462, this.chapter === 1 ? -40 : 112);
    if (this.chapter === 1) P.pos.z = Math.max(P.pos.z, -224);

    // breath
    const atSurface = P.pos.y > SURF - 1.3 || P.inAir;
    if (this.state === 'play') {
      if (atSurface) {
        if (P.air < 0.97 && !this._breathing) { this._breathing = true; audio.blow(); this.spray.emit(P.pos.clone().setY(SURF + 0.3), 18, 3, 0.8, 0.35, undefined, 1, new THREE.Vector3(0, 5, 0)); }
        P.air = Math.min(1, P.air + dt * 0.7);
      } else {
        this._breathing = false;
        P.air -= dt / AIR * (1 + clamp(-P.pos.y / 70, 0, 1) * 0.8);
        if (P.air < 0.25) { this.engine.grade.uniforms.uHurt.value = Math.max(this.engine.grade.uniforms.uHurt.value, (0.25 - P.air) * 1.2); if (!this._airWarn) { this._airWarn = true; ui.hud.alert('Air is running out. Head up!', true, 2200); audio.alert(); } }
        else this._airWarn = false;
        if (P.air <= 0) { P.air = 0; this.onFail?.('You ran out of air. Every breath is taken at the surface.'); }
      }
    }
    ui.hud.vital(P.air, 'Breath');

    // orientation
    const sp = P.vel.length();
    if (sp > 0.4) {
      const yaw = Math.atan2(-P.vel.x, -P.vel.z);
      const dyaw = angleDamp(P.yaw, yaw, P.inAir ? 2 : 6, dt) - P.yaw;
      P.yaw += dyaw;
      P.pitch = damp(P.pitch, Math.atan2(P.vel.y, Math.hypot(P.vel.x, P.vel.z)) * 0.9, P.inAir ? 9 : 5, dt);
      P.roll = damp(P.roll, clamp(-dyaw / dt * 0.12, -0.7, 0.7), 5, dt);
    }
    P.obj.position.copy(P.pos);
    P.obj.rotation.set(0, 0, 0);
    P.obj.rotateY(P.yaw); P.obj.rotateX(P.pitch); P.obj.rotateZ(P.roll + P.spin);
    P.mixer.timeScale = P.inAir ? 0.4 : 0.6 + sp * 0.12;
    P.mixer.update(dt);
    if (!P.inAir && sp > 7 && Math.random() < sp * dt * 0.7) this.bubbles.emit(P.pos, 1, 0.6, 1.4, 0.25);
    if (!P.inAir && P.spin) P.spin = damp(P.spin, Math.round(P.spin / 6.283) * 6.283, 8, dt);

    this.sonarTick(t);
    if (this.chapter === 0) this.ch1(dt, t);
    else if (this.chapter === 1) this.ch2(dt, t);
    else this.ch3(dt, t);
    this.podTick(dt, t);
    this.spark.update(dt);
    this.bubbles.update(dt, 2.2, 1.2);
    this.fx.update(dt, 0.4, 2);
    this.spray.update(dt, 0, 0.4);
  }

  launch() {
    const P = this.player;
    P.inAir = true; P.spin = 0; P.airT0 = this.now;
    P.vel.y = clamp(P.vel.y * 1.2, 9.5, 14);
    const hs = Math.hypot(P.vel.x, P.vel.z); if (hs > 17) { P.vel.x *= 17 / hs; P.vel.z *= 17 / hs; }
    audio.splash(); this.shake(0.25);
    this.spray.emit(P.pos.clone().setY(SURF), 40, 7, 1, 0.45, undefined, 2, new THREE.Vector3(0, 5, 0));
    P.air = 1;
  }

  splashDown() {
    const P = this.player;
    P.inAir = false;
    const turns = Math.floor((Math.abs(P.spin) + 0.6) / 6.283);
    audio.splash(); this.shake(0.3);
    this.spray.emit(P.pos.clone().setY(SURF), 50, 8, 1.1, 0.5, undefined, 2.5, new THREE.Vector3(0, 6, 0));
    this.bubbles.emit(P.pos.clone().setY(SURF - 1), 40, 4, 1.2, 0.4);
    if (this.state === 'play') this.addScore(150 + turns * 200, P.pos.clone().setY(SURF + 1), turns ? `${turns > 1 ? turns + '× ' : ''}spin` : 'leap');
    P.spin = P.spin % 6.283;
    P.vel.y = Math.min(P.vel.y, -4);
  }

  // ---------- chapter I: leaps, then herd the bait ball ----------
  ch1(dt, t) {
    const P = this.player, B = this.ball;
    if (this.phase === 'hops') {
      const h = new THREE.Vector3(...HOPS[this.hops]);
      this.spark.goTo(h);
      if (P.inAir && P.pos.distanceTo(this.spark.pos) < 4.2 && this.spark.pos.distanceTo(h) < 1.5 && this.state === 'play') {
        this.hops++; this.updateHud();
        audio.chime(523 + this.hops * 60); this.hitstop(90);
        this.fx.emit(this.spark.pos, 40, 6, 1, 0.5);
        this.addScore(300, this.spark.pos, 'through the light');
        if (this.hops >= HOPS.length) {
          this.phase = 'ball';
          ui.hud.alert('The pod has found a school of fish', false, 2600);
          ui.hud.obj('Swim under the bait ball and drive it up to the surface');
          this.prompt('Stay <b>below</b> the school to push it up · the pod keeps it from scattering', 6500);
          audio.whistle(1300);
        }
      }
    }
    // the ball of fish swirls; it only rises when something is underneath it
    if (!B.fed) {
      const toP = P.pos.clone().sub(B.pos);
      const hd = Math.hypot(toP.x, toP.z);
      const below = toP.y < -1.5 && hd < 6.5;
      if (this.phase === 'ball' && hd < 10 && !P.inAir) {
        const away = new THREE.Vector3(-toP.x, 0, -toP.z).normalize().multiplyScalar((1 - hd / 10) * (below ? 2 : 6));
        B.vel.addScaledVector(away, dt);
      }
      if (this.phase === 'ball' && below) B.vel.y += (2.6 + Math.max(0, -toP.y - 1.5) * 0.2) * dt;
      else B.vel.y -= 1.4 * dt;
      B.vel.multiplyScalar(Math.exp(-1.4 * dt));
      B.pos.addScaledVector(B.vel, dt);
      B.pos.y = clamp(B.pos.y, BALL0.y - 1, SURF - 1.5);
      const off = new THREE.Vector3(B.pos.x - BALL0.x, 0, B.pos.z - BALL0.z);
      if (off.length() > 13) { off.setLength(13); B.pos.x = BALL0.x + off.x; B.pos.z = BALL0.z + off.z; B.vel.x *= -0.4; B.vel.z *= -0.4; }
      if (this.phase === 'ball') {
        this.spark.goTo(B.pos.clone().add(new THREE.Vector3(0, -6, 0)));
        ui.hud.meter2(clamp((B.pos.y - BALL0.y) / (SURF - 3.5 - BALL0.y), 0, 1), 'School raised');
        if (B.pos.y > SURF - 3.5 && this.state === 'play') {
          B.fed = true; B.feedT = 0; this.updateHud(); ui.hud.meter2(null);
          this.addScore(1500, B.pos, 'feast'); audio.chime(392); this.shake(0.4); this.hitstop(120);
          this.fx.emit(B.pos, 70, 9, 1.2, 0.5, new THREE.Color('#eaf6ff'));
          ui.hud.alert('The pod feeds', false, 2400);
          ui.hud.obj('Follow the pod to the edge of the deep');
          audio.whistle(1500); setTimeout(() => audio.whistle(1800), 300);
          this.phase = 'travel';
        }
      }
    } else {
      B.feedT += dt;
    }
    this.ballTick(dt, t);
    if (this.phase === 'travel') {
      this.spark.goTo(new THREE.Vector3(tx(-44), -5, -44));
      if (P.pos.z < -40 && this.state === 'play') { this.addScore(500, P.pos, 'to the edge'); this.complete(1); }
    }
  }

  ballTick(dt, t) {
    const B = this.ball, d = this._d ??= new THREE.Object3D();
    const scatter = B.fed ? Math.min(1, B.feedT * 0.6) : 0;
    B.fish.forEach((f, i) => {
      f.a += f.s * dt * (1.2 + scatter * 2);
      const r = f.r * (1 + Math.sin(t * 0.7 + f.ph) * 0.12);
      const p = new THREE.Vector3(Math.cos(f.a) * r, Math.sin(f.a) * r * Math.sin(f.tilt) * 0.7, Math.sin(f.a) * r * Math.cos(f.tilt));
      if (scatter) { if (!f.scat.lengthSq()) f.scat.copy(p).normalize().multiplyScalar(14 + Math.random() * 10); p.addScaledVector(f.scat, scatter); }
      d.position.copy(B.pos).add(p);
      const tan = new THREE.Vector3(-Math.sin(f.a), Math.cos(f.a) * Math.sin(f.tilt) * 0.7, Math.cos(f.a) * Math.cos(f.tilt)).multiplyScalar(Math.sign(f.s));
      d.lookAt(d.position.clone().add(tan));
      d.scale.setScalar(scatter > 0.95 ? 0.001 : 1);
      d.updateMatrix(); B.mesh.setMatrixAt(i, d.matrix);
    });
    B.mesh.instanceMatrix.needsUpdate = true;
    if (scatter >= 1) B.mesh.visible = false;
  }

  // ---------- chapter II: find the calves in the dark ----------
  ch2(dt, t) {
    const P = this.player;
    this.callT -= dt;
    if (this.callT <= 0) {
      // a faint call from somewhere below, to remind you they're down there
      this.callT = 9 + Math.random() * 5;
      const lost = this.calves.filter(c => c.state === 'lost');
      if (lost.length) audio.whistle(1500 + lost[0].idx * 220, true);
    }
    this.calves.forEach((c, i) => {
      c.t += dt;
      c.heard = Math.max(0, c.heard - dt);
      c.marker.position.copy(c.pos).y += 1.5;
      c.marker.material.opacity = c.state === 'lost' ? clamp(c.heard / 4.5, 0, 1) * (0.6 + Math.sin(t * 8) * 0.2) : 0;
      if (c.state === 'lost') {
        const tgt = c.home.clone().add(new THREE.Vector3(Math.sin(c.t * 0.7 + i) * 1.4, Math.sin(c.t * 1.1) * 0.5, Math.cos(c.t * 0.6 + i) * 1.4));
        c.vel.lerp(tgt.sub(c.pos).multiplyScalar(1.1), 1 - Math.exp(-3 * dt));
        if (c.pos.distanceTo(P.pos) < 4.5 && this.state === 'play') {
          c.state = 'follow'; this.addScore(500, c.pos, 'found');
          audio.whistle(1700 + i * 200); this.fx.emit(c.pos, 30, 4, 0.9, 0.4, new THREE.Color('#ffe2b8'));
          ui.hud.toast('Calf found. Take it up to breathe.');
          if (this.spark.calf === c) this.spark.calf = null;
        }
      } else if (c.state === 'follow') {
        const a = c.t * 1.5 + i * 2.1;
        const slot = P.pos.clone().add(new THREE.Vector3(Math.sin(P.yaw) * 3 + Math.cos(a) * 1.2, Math.sin(a * 1.2) * 0.8 - 0.5, Math.cos(P.yaw) * 3 + Math.sin(a) * 1.2));
        c.vel.lerp(slot.sub(c.pos).multiplyScalar(3), 1 - Math.exp(-4 * dt));
        if (c.pos.y > SURF - 3 && this.state === 'play') {
          c.state = 'safe'; this.found++; this.updateHud();
          this.addScore(800, c.pos, 'safe'); audio.chime(587 + this.found * 50); audio.blow();
          this.spray.emit(c.pos.clone().setY(SURF + 0.2), 20, 3, 0.8, 0.35, undefined, 1, new THREE.Vector3(0, 4, 0));
          ui.hud.toast(`${this.found} of 3 calves safe with the pod`);
        }
      } else {
        const tgt = POD_HOME.clone().add(new THREE.Vector3(Math.sin(c.t + i * 2) * 4, Math.sin(c.t * 1.4) * 0.4, Math.cos(c.t * 0.8 + i * 2) * 4));
        c.vel.lerp(tgt.sub(c.pos).multiplyScalar(0.8), 1 - Math.exp(-2 * dt));
      }
      c.pos.addScaledVector(c.vel, dt);
      c.pos.y = Math.min(Math.max(c.pos.y, H(c.pos.x, c.pos.z) + 0.8), SURF - 0.5);
      c.obj.position.copy(c.pos);
      if (c.vel.lengthSq() > 0.05) { c.obj.rotation.set(0, 0, 0); c.obj.rotateY(Math.atan2(-c.vel.x, -c.vel.z)); c.obj.rotateX(clamp(Math.atan2(c.vel.y, Math.hypot(c.vel.x, c.vel.z)), -0.8, 0.8)); }
      c.mixer.update(dt * (1 + c.vel.length() * 0.2));
    });
    // the Spark only knows where a calf is once you've heard it
    const lead = this.spark.calf?.state === 'lost' ? this.spark.calf : null;
    const carrying = this.calves.some(c => c.state === 'follow');
    if (carrying) this.spark.goTo(P.pos.clone().setY(SURF - 1.5).add(new THREE.Vector3(0, 0, -3)));
    else if (lead) this.spark.goTo(lead.pos.clone().add(new THREE.Vector3(0, 2.5, 0)));
    else this.spark.goTo(P.pos.clone().add(new THREE.Vector3(-Math.sin(P.yaw) * 5, 1.5, -Math.cos(P.yaw) * 5)));
    if (carrying && P.pos.y < -20 && !this._carryTip) { this._carryTip = true; this.prompt('Calves need air too · head for the surface', 4000); }

    // ghost nets
    this.nets.forEach(n => {
      n.cd = Math.max(0, n.cd - dt);
      n.mesh.position.copy(n.base); n.mesh.position.y += Math.sin(t * 0.4 + n.seed) * 0.6;
      n.mesh.rotation.z = Math.sin(t * 0.3 + n.seed) * 0.05;
      if (n.cd > 0 || P.tangle > 0 || this.state !== 'play') return;
      const lp = n.mesh.worldToLocal(P.pos.clone());
      if (Math.abs(lp.x) < n.w / 2 && Math.abs(lp.y) < n.h / 2 && Math.abs(lp.z) < 1.2) {
        n.cd = 3; P.tangle = 1; P.air -= 0.08; this.breakCombo();
        this.shake(0.6); this.hitstop(100); audio.hurt();
        this.engine.grade.uniforms.uHurt.value = 0.5;
        ui.hud.alert('Caught in an old net. Thrash to break free!', true, 2000);
      }
    });
    if (this.found >= 3 && this.state === 'play') { this.addScore(1000, P.pos, 'all home'); this.complete(2); }
  }

  // ---------- chapter III: lead the pod out of the bay ----------
  ch3(dt, t) {
    const P = this.player;
    const tt = this.trackT;
    this.gates.forEach((g, i) => {
      if (g.hit) { g.mesh.scale.multiplyScalar(1 + dt * 0.4); return; }
      g.mesh.rotation.z += dt * 0.15;
      if (g.mesh.position.distanceTo(P.pos) < 4.2) {
        g.hit = true; this.gatesHit++; this.updateHud();
        P.vel.addScaledVector(this.path.getTangentAt(tt), 7);
        audio.chime(523 + this.gatesHit * 35); this.shake(0.2);
        this.bubbles.emit(g.mesh.position, 40, 5, 1.2, 0.4);
        this.addScore(400, g.mesh.position, 'gate');
      }
    });
    this.spark.goTo(this.path.getPointAt(Math.min(1, tt + 0.05)));
    // the net comes on behind you; dawdle and it closes the gap fast
    const gap = tt - this.netT;
    this.netT += (gap > 0.14 ? 12 : 8.6) / this.pathLen * dt;
    const nt = clamp(this.netT, 0, 1);
    const np = this.path.getPointAt(nt), ntan = this.path.getTangentAt(nt);
    if (this.netT < 0) np.addScaledVector(ntan, this.netT * 180);
    this.trawlNet.position.copy(np); this.trawlNet.position.y = Math.min(np.y, SURF - 17);
    this.trawlNet.lookAt(this.trawlNet.position.clone().add(ntan));
    const pa = this.trawlNet.geometry.attributes.position;
    for (let k = 0; k < pa.count; k++) { const x = pa.getX(k), y = pa.getY(k); pa.setZ(k, -Math.pow(1 - Math.abs(x) / 23, 0.5) * 6 + Math.sin(t * 1.5 + x * 0.3 + y * 0.2) * 0.5); }
    pa.needsUpdate = true;
    this.hull.position.copy(this.trawlNet.position).addScaledVector(ntan, -40).setY(SURF - 0.6);
    this.hull.lookAt(this.hull.position.clone().sub(new THREE.Vector3(ntan.x, 0, ntan.z)));
    const cp = this.cables.geometry.attributes.position;
    const top = this.trawlNet.position.clone().setY(this.trawlNet.position.y + 17);
    const right = new THREE.Vector3(-ntan.z, 0, ntan.x).normalize();
    [top.clone().addScaledVector(right, -20), this.hull.position, top.clone().addScaledVector(right, 20), this.hull.position].forEach((v, i) => cp.setXYZ(i, v.x, v.y, v.z));
    cp.needsUpdate = true;
    ui.hud.meter2(clamp(1 - gap / 0.18, 0, 1), 'Net closing');
    if (gap < 0.06 && !this.netWarned) { this.netWarned = true; ui.hud.alert('The net is right behind you', true, 1800); audio.alert(); }
    if (gap > 0.1) this.netWarned = false;
    if (this.state === 'play' && gap < 0.012) {
      this.netT -= 0.07; P.air -= 0.3; P.tangle = 0.6; this.breakCombo();
      this.shake(0.8); this.hitstop(120); audio.hurt();
      this.engine.grade.uniforms.uHurt.value = 0.6;
      ui.hud.alert('Snagged by the net. Keep going!', true, 1500);
    }
    if (tt > 0.975 && this.state === 'play') this.leap();
  }

  nearestT(p) {
    if (!this._samples) { this._samples = []; for (let i = 0; i <= 400; i++) this._samples.push(this.path.getPointAt(i / 400)); }
    let best = 0, bd = 1e9; const from = Math.max(0, Math.round((this.trackT ?? 0) * 400) - 25);
    for (let i = from; i < Math.min(401, from + 70); i++) { const d = this._samples[i].distanceToSquared(p); if (d < bd) { bd = d; best = i; } }
    return best / 400;
  }

  async leap() {
    this.state = 'leap';
    const P = this.player;
    ui.cine(true); ui.hud.prompt(null); ui.hud.meter2(null);
    audio.swell();
    this.addScore(1200, P.pos, 'free');
    const start = P.pos.clone(), dir = this.path.getTangentAt(1).setY(0).normalize();
    const t0 = performance.now();
    await new Promise(res => {
      const step = () => {
        const k = (performance.now() - t0) / 2800;
        P.vel.copy(dir).multiplyScalar(12); P.vel.y = Math.cos(Math.min(k, 1) * Math.PI) * 10;
        P.pos.copy(start).addScaledVector(dir, k * 26); P.pos.y = SURF + Math.sin(Math.min(k, 1) * Math.PI) * 6;
        P.spin = k * 6.283;
        this.pod.forEach((d, i) => { d.pos.copy(start).addScaledVector(dir, k * 26 - 4 - i * 3).add(new THREE.Vector3((i % 2 ? 1 : -1) * (2 + i), 0, 0)); d.pos.y = SURF + Math.sin(clamp(k * 1.1 - i * 0.08, 0, 1) * Math.PI) * (4 - i * 0.4); });
        if (k > 0.1 && !this._splashed) { this._splashed = true; audio.splash(); this.spray.emit(start.clone().setY(SURF), 60, 8, 1.2, 0.5, undefined, 3, new THREE.Vector3(0, 6, 0)); }
        if (k < 1) requestAnimationFrame(step); else res();
      };
      step();
    });
    this._splashed = false;
    await ui.fade(true, true);
    ui.cine(false);
    this.state = 'done';
    this.onComplete?.();
  }

  async complete(next) {
    if (this.state !== 'play') return;
    this.state = 'cine';
    await ui.fade(true);
    this.start(next);
    ui.fade(false);
  }

  // the rest of the family: close by in the lagoon, waiting at the surface over
  // the trench, and in single file behind you in the bay
  podTick(dt, t) {
    const P = this.player;
    this.pod.forEach((d, i) => {
      d.t += dt;
      let tgt;
      if (this.state === 'leap') { /* driven by the leap */ }
      else if (this.chapter === 0 && this.phase === 'ball' && !this.ball.fed) {
        const a = d.t * 0.9 + i * 1.256;
        tgt = this.ball.pos.clone().add(new THREE.Vector3(Math.cos(a) * 8, Math.sin(a * 1.7) * 2, Math.sin(a) * 8));
      } else if (this.chapter === 0) {
        const a = d.t * 0.5 + i;
        tgt = P.pos.clone().add(new THREE.Vector3((i - 2) * 4 + Math.sin(a) * 1.5, -1 + Math.sin(a * 1.3), 4 + (i % 2) * 3 + Math.cos(a) * 1.5));
        tgt.y = Math.min(tgt.y, SURF - 1);
      } else if (this.chapter === 1) {
        const a = d.t * 0.35 + i * 1.256;
        tgt = POD_HOME.clone().add(new THREE.Vector3(Math.cos(a) * 7, Math.sin(a * 2) * 0.6, Math.sin(a) * 7));
      } else {
        const back = this.path.getPointAt(clamp(this.trackT - 0.012 * (i + 1), 0, 1));
        tgt = back.add(new THREE.Vector3(Math.sin(d.t + i) * 1.5, Math.cos(d.t * 1.3 + i) * 1, 0));
      }
      if (tgt) {
        // the odd playful leap when they're near the top
        d.hopCd -= dt;
        if (!d.inAir && d.hopCd <= 0 && d.pos.y > SURF - 2.5 && this.chapter !== 1) { d.inAir = true; d.vy = 8 + Math.random() * 3; d.hopCd = 5 + Math.random() * 8; }
        if (d.inAir) {
          d.vy -= 24 * dt; d.pos.y += d.vy * dt; d.pos.x += d.vel.x * dt; d.pos.z += d.vel.z * dt;
          if (d.pos.y < SURF && d.vy < 0) { d.inAir = false; this.spray.emit(d.pos.clone().setY(SURF), 20, 5, 0.9, 0.35, undefined, 1.5, new THREE.Vector3(0, 4, 0)); }
        } else {
          const k = this.chapter === 2 ? 3 : 1.6;
          d.vel.lerp(tgt.sub(d.pos).multiplyScalar(k), 1 - Math.exp(-2.5 * dt));
          if (d.vel.length() > 16) d.vel.setLength(16);
          d.pos.addScaledVector(d.vel, dt);
          d.pos.y = Math.min(d.pos.y, SURF - 0.4);
        }
        d.pos.y = Math.max(d.pos.y, H(d.pos.x, d.pos.z) + 1);
      }
      d.obj.position.copy(d.pos);
      const v = d.inAir ? new THREE.Vector3(d.vel.x, d.vy, d.vel.z) : d.vel;
      if (v.lengthSq() > 0.05) { d.yaw = angleDamp(d.yaw, Math.atan2(-v.x, -v.z), 5, dt); d.obj.rotation.set(0, 0, 0); d.obj.rotateY(d.yaw); d.obj.rotateX(clamp(Math.atan2(v.y, Math.hypot(v.x, v.z)), -1, 1)); }
      d.mixer.update(dt * (0.7 + d.vel.length() * 0.1));
    });
  }

  // ---------- camera ----------
  updateCamera(dt) {
    const P = this.player;
    if (this.state === 'leap') {
      this.camera.position.lerp(P.pos.clone().add(new THREE.Vector3(9, 1.5, 10)), 1 - Math.exp(-1.5 * dt));
      this.camera.lookAt(P.pos);
      return;
    }
    const dist = 6.2 + (P.dashT > 0 ? 2 : 0) + (P.inAir ? 2.5 : 0);
    // in the air, level the camera out so the leap is framed against the horizon
    this.airCam = damp(this.airCam ?? 0, P.inAir ? 1 : 0, P.inAir ? 6 : 3, dt);
    const pitch = lerp(this.camPitch, clamp(this.camPitch, -0.3, 0.05), this.airCam);
    const off = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(pitch), -Math.sin(pitch) + 0.38, Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(dist);
    const want = P.pos.clone().add(off);
    want.y = Math.max(want.y, H(want.x, want.z) + 1.5);
    // stay on one side of the surface unless you're in the air
    if (!P.inAir && this.state !== 'leap') want.y = Math.min(want.y, SURF - 0.4);
    this.camera.position.lerp(want, 1 - Math.exp(-7 * dt));
    const look = P.pos.clone().add(P.vel.clone().multiplyScalar(0.1)).add(new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).multiplyScalar(2.5)); look.y += 0.6;
    this.camLook.lerp(look, 1 - Math.exp(-10 * dt));
    this.camera.lookAt(this.camLook);
    const fov = 60 + clamp(P.vel.length() - 9, 0, 20) * 0.7;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }

  ambient(dt, t) {
    const w = this.whale;
    if (w.obj.visible) {
      w.a += dt * 0.025;
      const p = new THREE.Vector3(-48 + Math.sin(w.a) * 12, -11, 70 - w.a * 30 % 200);
      w.obj.position.copy(p); w.obj.rotation.y = Math.PI + Math.cos(w.a) * 0.3;
      w.mixer?.update(dt * 0.6);
    }
    this.rays2.forEach(r => {
      if (!r.obj.visible) return;
      r.a += dt * 0.08;
      const p = new THREE.Vector3(Math.cos(r.a) * r.r + 10, r.h + Math.sin(r.a * 2), Math.sin(r.a) * r.r + 30);
      const prev = r.obj.position.clone(); r.obj.position.copy(p);
      const v = p.clone().sub(prev); if (v.lengthSq() > 1e-6) r.obj.rotation.y = Math.atan2(v.x, v.z);
      r.mixer?.update(dt);
    });
  }
}
