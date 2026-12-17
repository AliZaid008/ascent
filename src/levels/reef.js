import * as THREE from 'three';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { settings } from '../core/settings.js';
import { instance } from '../core/assets.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addCaustics, addSway, addRim, shared, glowTexture } from '../core/util.js';
import { waterDome, waterSurface, godRays, Motes, Bursts } from '../world/underwater.js';
import { branchCoral, brainCoral, plateCoral, tubeSponge, fanTexture, fanGeometry, rockGeometry, kelpGeometry } from '../world/coral.js';
import { Spark } from '../world/spark.js';

export const meta = {
  id: 'fish', num: 1, name: 'Fish', place: 'The Reef', move: 'Dash', gift: 'Dash',
  text: 'Hatch in a coral nursery, grow strong on plankton, slip past a hunting shark to save your brood, then ride the great current to the shallows.',
  blurb: 'Speed and nerve. Everything here wants to eat you, so learn to burst away.',
  par: 260, scoreFor3: 14000,
  controls: [['W', 'Swim forward'], ['Mouse', 'Steer (click to lock)'], ['A+D', 'Turn without the mouse'], ['Space', 'Rise'], ['C', 'Sink'], ['Shift', 'Dash']],
  grade: { lift: [0.0, 0.015, 0.03], gain: [1.0, 1.02, 1.03], sat: 1.28, contrast: 1.12, vignette: 0.38, warp: 0.0012, bloom: [0.55, 0.65, 0.82], exposure: 1.05 },
};

const SURF = 30;
const nz = makeNoise(4);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const canyonX = z => 20 * Math.sin(z * 0.022 + 2.2) + 10 * Math.sin(z * 0.07 + 1.3) * sstep(-128, -150, z);

// The whole reef as one height function.
export function H(x, z) {
  let h = -3 + nz.fbm(x * 0.011, z * 0.011, 4) * 4 + nz.fbm(x * 0.06, z * 0.06, 2) * 0.8;
  const ax = Math.abs(x);
  // nursery walls and back wall
  h += sstep(34, 52, ax) * sstep(24, 36, z) * 20;
  h += sstep(106, 124, z) * 24;
  // ridge closing the nursery, with a gap at the mouth
  h += sstep(22, 30, z) * sstep(42, 34, z) * sstep(6, 13, ax) * 15;
  // outer reef walls
  h += sstep(80, 104, ax) * 26;
  // reef mounds in the open water
  h += Math.max(0, nz.n2(x * 0.03 + 9, z * 0.03)) * 7 * sstep(30, 10, z) * sstep(-140, -110, z);
  // canyon south of the open reef
  const k = sstep(-112, -138, z);
  const dx = Math.abs(x - canyonX(z));
  h = lerp(h, -4 + nz.fbm(x * 0.05, z * 0.05, 2) * 1.5 + sstep(9, 24, dx) * (28 + nz.n2(x * 0.08, z * 0.08) * 4), k);
  // shore rising out of the water
  h += sstep(-250, -310, z) * 40;
  return h;
}

function canyonPath() {
  const pts = [];
  for (let z = -128; z >= -262; z -= 3) pts.push(new THREE.Vector3(canyonX(z), Math.min(SURF - 4, Math.max(H(canyonX(z), z) + 7, 8 + (z < -215 ? (-215 - z) * 0.35 : 0))), z));
  return new THREE.CatmullRomCurve3(pts);
}

const PLANKTON = [[0, 8, 96], [8, 6, 88], [16, 9, 80], [10, 13, 72], [-2, 6, 70], [-14, 9, 78], [-24, 7, 86], [-28, 12, 70], [-20, 5, 60],
  [-10, 14, 56], [2, 7, 52], [14, 5, 58], [24, 10, 62], [30, 6, 50], [20, 15, 44], [6, 18, 64], [-6, 20, 84], [-30, 16, 52], [28, 18, 82], [0, 11, 42]];
const FRY = [[-38, 4, 0], [36, 6, -14], [-14, 3, -38], [58, 5, -52], [-60, 6, -50], [8, 12, -70], [44, 4, -96], [-30, 5, -92]];
const KELP = [[-38, 2, 11], [36, -14, 12], [-14, -40, 10], [58, -54, 10], [-62, -48, 9], [10, -72, 9], [44, -98, 10], [-30, -94, 10], [12, -10, 7]];
const GROTTO = new THREE.Vector3(-46, 0, -116);
const BACKWASH = [0.3, 0.55, 0.78];
const SHARK_PATH = [[-50, 10, -10], [0, 12, -25], [50, 10, -20], [55, 9, -70], [10, 11, -100], [-40, 9, -80], [-55, 12, -40]];

export class Reef extends Level {
  constructor(engine) { super(engine, meta); }

  async build(progress = () => {}) {
    const q = this.engine.quality, hi = q === 'high';
    const S = this.scene;
    S.fog = new THREE.FogExp2('#0f5f74', 0.0135);
    S.add(waterDome());
    this.surface = waterSurface(SURF); S.add(this.surface);

    const hemi = new THREE.HemisphereLight('#a8ecf0', '#123a48', 0.85); S.add(hemi);
    const sun = new THREE.DirectionalLight('#fff0d0', 2.8); sun.position.set(30, 80, -20); S.add(sun);
    if (hi) {
      sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
      const c = sun.shadow.camera; c.left = -60; c.right = 60; c.top = 60; c.bottom = -60; c.near = 1; c.far = 200; sun.shadow.bias = -0.0008;
      S.add(sun.target);
    }
    this.sun = sun;

    // terrain
    const segX = hi ? 200 : 110, segZ = hi ? 360 : 190;
    const tg = new THREE.PlaneGeometry(240, 430, segX, segZ); tg.rotateX(-Math.PI / 2); tg.translate(0, 0, -85);
    const tp = tg.attributes.position, cols = new Float32Array(tp.count * 3);
    const sand = new THREE.Color('#c7ad7e'), wet = new THREE.Color('#8f7a58'), rock = new THREE.Color('#4f5c5a'), moss = new THREE.Color('#5d7a43'), col = new THREE.Color();
    for (let i = 0; i < tp.count; i++) {
      const x = tp.getX(i), z = tp.getZ(i), h = H(x, z);
      tp.setY(i, h);
      const sl = Math.abs(H(x + 1, z) - H(x - 1, z)) + Math.abs(H(x, z + 1) - H(x, z - 1));
      col.copy(sand).lerp(wet, clamp(nz.n2(x * 0.08, z * 0.08) * 0.5 + 0.4, 0, 1));
      col.lerp(moss, clamp(nz.n2(x * 0.03 + 50, z * 0.03) * 1.2, 0, 0.55));
      col.lerp(rock, sstep(0.9, 2.2, sl));
      cols.set([col.r, col.g, col.b], i * 3);
    }
    tg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    tg.computeVertexNormals();
    const tmat = addCaustics(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), { strength: 0.55, surface: SURF });
    const terrain = new THREE.Mesh(tg, tmat); terrain.receiveShadow = true; S.add(terrain);
    progress(0.35);

    // reef life
    const R = rng(21);
    const palette = ['#e07a5f', '#d8813f', '#d2a84f', '#9c6fa6', '#b2493f', '#e8d6b8', '#5f9e8c', '#f0a98a'].map(c => new THREE.Color(c));
    // saturated reef hues, the stylised look comes from colour more than detail
    const HUES = [[0.02, 0.85, 0.58], [0.07, 0.9, 0.56], [0.12, 0.85, 0.58], [0.93, 0.7, 0.62], [0.78, 0.55, 0.6], [0.5, 0.6, 0.5], [0.98, 0.75, 0.5]];
    const hue = r => { const h = HUES[(r() * HUES.length) | 0]; return new THREE.Color().setHSL(h[0] + (r() - .5) * 0.03, h[1], h[2] + (r() - .5) * 0.1); };
    const place = (geos, count, area, opts = {}) => {
      geos.forEach((geo, gi) => {
        const m = addCaustics(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: opts.rough ?? 0.75, side: opts.side ?? THREE.FrontSide }), { strength: 0.5, surface: SURF });
        if (opts.sway) addSway(m, opts.sway, 1.1);
        const n = Math.round(count / geos.length * (hi ? 1 : 0.55));
        const im = new THREE.InstancedMesh(geo, m, n);
        const d = new THREE.Object3D();
        let k = 0, guard = 0;
        while (k < n && guard++ < n * 30) {
          const x = area.x0 + R() * (area.x1 - area.x0), z = area.z0 + R() * (area.z1 - area.z0);
          if (opts.avoid && opts.avoid(x, z)) continue;
          const y = H(x, z);
          if (y > (opts.maxY ?? 16)) continue;
          const s = (opts.s0 ?? 0.8) + R() * (opts.s1 ?? 1.2);
          d.position.set(x, y - 0.15, z); d.rotation.set((R() - .5) * 0.25, R() * Math.PI * 2, (R() - .5) * 0.25); d.scale.setScalar(s);
          d.updateMatrix(); im.setMatrixAt(k, d.matrix);
          im.setColorAt(k, opts.tint ? opts.tint(R) : hue(R));
          k++;
        }
        im.count = k; im.castShadow = hi; im.receiveShadow = true;
        S.add(im);
      });
    };
    const path = (x, z) => (z > 30 && Math.abs(x) < 7 && z < 104) || Math.hypot(x - GROTTO.x, z - GROTTO.z) < 12;
    const branches = [0, 1, 2].map(i => branchCoral(30 + i, palette[i], new THREE.Color('#f6dcc0')));
    const brains = [0, 1].map(i => brainCoral(40 + i));
    const plates = [palette[3], palette[6]].map((c, i) => plateCoral(50 + i, c));
    const tubes = [palette[4], palette[1]].map((c, i) => tubeSponge(60 + i, c));
    progress(0.5);
    const nurseryArea = { x0: -40, x1: 40, z0: 36, z1: 112 }, reefArea = { x0: -85, x1: 85, z0: -125, z1: 24 };
    place(branches, 170, nurseryArea, { avoid: path });
    place(brains, 70, nurseryArea, { avoid: path, s0: 0.7, s1: 1.4 });
    place(plates, 60, nurseryArea, { avoid: path, s0: 0.9, s1: 1.1 });
    place(tubes, 60, nurseryArea, { avoid: path });
    place(branches, 170, reefArea, { avoid: path });
    place(brains, 90, reefArea, { avoid: path, s0: 1, s1: 2 });
    place(plates, 80, reefArea, { avoid: path, s0: 1, s1: 1.4 });
    place(tubes, 70, reefArea, { avoid: path, s0: 1, s1: 1.5 });
    // canyon floor gets sparser life
    place([branches[0], brains[0], tubes[1]], 90, { x0: -60, x1: 60, z0: -280, z1: -135 }, { avoid: (x, z) => Math.abs(x - canyonX(z)) > 12 || Math.abs(x - canyonX(z)) < 4, maxY: 12 });

    // sea fans
    const fanMat = addSway(new THREE.MeshStandardMaterial({ map: fanTexture(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.8, color: '#c86a5a' }), 0.35, 0.9, 1.0);
    addCaustics(fanMat, { strength: 0.4, surface: SURF });
    place([fanGeometry()], 70, { x0: -80, x1: 80, z0: -120, z1: 110 }, { avoid: path, tint: r => new THREE.Color().setHSL(0.02 + r() * 0.08, 0.5, 0.55), s0: 0.8, s1: 1.2 });
    S.children[S.children.length - 1].material = fanMat;

    // rocks
    const rocks = [0, 1, 2].map(i => rockGeometry(70 + i, hi ? 3 : 2));
    place(rocks, 140, { x0: -100, x1: 100, z0: -290, z1: 120 }, { s0: 1.5, s1: 5, maxY: 40, tint: r => new THREE.Color().setScalar(0.8 + r() * 0.4) });
    progress(0.6);

    // kelp patches (hiding places)
    const kg = kelpGeometry(hi ? 17 : 15, hi ? 22 : 12);
    const kmat = addSway(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6, emissive: '#2c3a12', emissiveIntensity: 0.4 }), 0.55, 0.8, 0.35);
    addCaustics(kmat, { strength: 0.35, surface: SURF });
    const perPatch = hi ? 26 : 14;
    const kelp = new THREE.InstancedMesh(kg, kmat, KELP.length * perPatch + 40);
    const d = new THREE.Object3D(); let ki = 0;
    for (const [x, z, r] of KELP) for (let i = 0; i < perPatch; i++) {
      const a = R() * Math.PI * 2, rr = Math.sqrt(R()) * r;
      const px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr;
      d.position.set(px, H(px, pz) - 0.3, pz); d.rotation.set(0, R() * 6.28, 0); d.scale.set(1, 0.65 + R() * 0.55, 1); d.updateMatrix(); kelp.setMatrixAt(ki++, d.matrix);
    }
    for (let i = 0; i < 40; i++) { const x = (R() < .5 ? -1 : 1) * (30 + R() * 12), z = 40 + R() * 70; d.position.set(x, H(x, z) - 0.3, z); d.rotation.set(0, R() * 6.28, 0); d.scale.set(1, 0.6 + R() * 0.4, 1); d.updateMatrix(); kelp.setMatrixAt(ki++, d.matrix); }
    kelp.count = ki; kelp.castShadow = hi; S.add(kelp);
    this.kelpPatches = KELP.map(([x, z, r]) => ({ x, z, r: r + 1.5 }));

    // the grotto: an arch of stone where the fry will be safe
    GROTTO.y = H(GROTTO.x, GROTTO.z);
    const archMat = addCaustics(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), { strength: 0.5, surface: SURF });
    const arch = new THREE.Group();
    [[-7, 0, 0, 5, 9, 5], [7, 0, 1, 5, 10, 5], [0, 10, 0, 11, 3.5, 6], [-3, 0, -6, 6, 6, 5], [4, 0, -7, 6, 7, 5]].forEach(([x, y, z, sx, sy, sz], i) => {
      const m = new THREE.Mesh(rockGeometry(90 + i, 3), archMat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = hi; arch.add(m);
    });
    arch.position.copy(GROTTO); arch.rotation.y = 0.6; S.add(arch);
    const grottoGlow = new THREE.PointLight('#ffcf8a', 18, 26, 1.5); grottoGlow.position.copy(GROTTO).add(new THREE.Vector3(0, 4, 0)); S.add(grottoGlow);

    // light and water details
    this.rays = godRays(hi ? 46 : 22, { x0: -80, x1: 80, z0: -280, z1: 115 }, SURF); S.add(this.rays);
    this.motes = new Motes(hi ? 1600 : 700, 38); S.add(this.motes.points);
    this.bubbles = new Bursts(900, '#e8fbff'); S.add(this.bubbles.points);
    this.fx = new Bursts(700, '#ffd9a0'); S.add(this.fx.points);
    progress(0.7);

    // plankton
    this.plankton = PLANKTON.map(([x, y, z]) => {
      const g = new THREE.Group();
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#d7f7a8', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
      sp.scale.setScalar(2.2); g.add(sp);
      const motes = [];
      for (let i = 0; i < 7; i++) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 4), new THREE.MeshBasicMaterial({ color: new THREE.Color('#e9ffc8').multiplyScalar(3) })); g.add(m); motes.push(m); }
      const by = Math.max(y, H(x, z) + 2.5);
      g.position.set(x, by, z); S.add(g);
      return { g, motes, alive: true, seed: Math.random() * 10, base: new THREE.Vector3(x, by, z) };
    });

    // creatures
    const fishOpts = { smooth: true, clearcoat: 0.6, roughness: 0.42, material: m => addRim(m, '#ffe8c8', 0.55) };
    const player = await instance('Fish3', { ...fishOpts, length: 1.6 });
    this.player = { ...player, pos: new THREE.Vector3(0, 8, 102), vel: new THREE.Vector3(), size: 1, yaw: Math.PI, pitch: 0, roll: 0, hp: 1, dashT: 0, dashCd: 0, eaten: 0 };
    player.actions.Swim?.play();
    S.add(player.obj);
    progress(0.8);

    const shark = await instance('Shark', { smooth: true, roughness: 0.5, clearcoat: 0.4, length: 8.5, material: m => addRim(m, '#cfe9ff', 0.35) });
    shark.actions.Swim?.play();
    this.shark = { ...shark, pos: new THREE.Vector3(...SHARK_PATH[0]), vel: new THREE.Vector3(0, 0, 1), wp: 1, mode: 'patrol', aware: 0, lostT: 0, cool: 0, yaw: 0 };
    shark.obj.visible = false;
    S.add(shark.obj);

    this.fry = [];
    for (let i = 0; i < FRY.length; i++) {
      const f = await instance('Fish3', { ...fishOpts, length: 0.5, shadow: false });
      f.actions.Swim?.play(); f.mixer.update(Math.random());
      const [x, y, z] = FRY[i];
      const home = new THREE.Vector3(x, Math.max(y, H(x, z) + 2), z);
      const o = { ...f, home, pos: home.clone(), vel: new THREE.Vector3(), state: 'lost', idx: i, t: Math.random() * 10 };
      f.obj.position.copy(home); f.obj.visible = false; S.add(f.obj);
      this.fry.push(o);
    }
    progress(0.88);

    // ambient schools
    this.schools = [];
    const school = async (model, n, center, radius, len, speed, h) => {
      for (let i = 0; i < (hi ? n : Math.ceil(n / 2)); i++) {
        const f = await instance(model, { smooth: true, roughness: 0.4, clearcoat: 0.5, length: len * (0.85 + Math.random() * 0.3), shadow: false });
        f.actions.Swim?.play(); f.mixer.update(Math.random() * 2); f.mixer.timeScale = 1.4;
        S.add(f.obj);
        this.schools.push({ ...f, center, radius: radius * (0.8 + Math.random() * 0.4), a: Math.random() * 6.28, speed: speed * (0.9 + Math.random() * 0.2), h: h + (Math.random() - .5) * 4, off: new THREE.Vector3((Math.random() - .5) * 5, 0, (Math.random() - .5) * 5) });
      }
    };
    await school('Fish1', 14, new THREE.Vector3(0, 0, -50), 34, 1.6, 0.22, 14);
    await school('Fish2', 6, new THREE.Vector3(0, 0, 74), 20, 1.1, 0.16, 8);
    await school('Fish1', 8, new THREE.Vector3(canyonX(-190), 0, -190), 10, 1.4, 0.3, 12);
    progress(0.95);

    // jellyfish and bubble rings for the current run
    this.path = canyonPath();
    this.jellies = this.makeJellies(hi ? 26 : 16);
    this.rings = [];
    const ringMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uTime: shared.uTime },
      vertexShader: `varying vec3 vN; varying vec3 vV; varying vec2 vUv; varying float vD; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
      // rings further down the canyon line up behind each other, so they fade with distance or they stack into one white blot
      fragmentShader: `uniform float uTime; varying vec3 vN; varying vec3 vV; varying vec2 vUv; varying float vD; void main(){ float f = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.5); float s = 0.6 + 0.4*sin(vUv.x*60.0 + uTime*4.0); float k = smoothstep(60.0, 12.0, vD) * 0.8; vec3 c = vec3(0.75, 0.95, 0.9) * f * s * k; gl_FragColor = vec4(c, f*0.9); }`,
    });
    for (let i = 0; i < 12; i++) {
      const t = 0.08 + i * 0.072;
      const p = this.path.getPointAt(t), tan = this.path.getTangentAt(t);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.16, 10, 48), ringMat);
      ring.position.copy(p).add(new THREE.Vector3((Math.random() - .5) * 8, (Math.random() - .5) * 4, 0));
      ring.lookAt(ring.position.clone().add(tan));
      ring.visible = false; S.add(ring);
      this.rings.push({ mesh: ring, hit: false });
    }

    // the guiding light
    this.spark = new Spark(S, { light: true });
    this.spark.place(new THREE.Vector3(0, 10, 92));

    // camera
    this.camYaw = 0; this.camPitch = -0.12;
    this.camera.position.set(0, 12, 112);
    this.camLook = new THREE.Vector3(0, 8, 96);
    this.camera.far = 900; this.camera.updateProjectionMatrix();
    this.grade = meta.grade;
    progress(1);
  }

  makeJellies(n) {
    const prof = [];
    for (let i = 0; i <= 12; i++) { const t = i / 12; prof.push(new THREE.Vector2(Math.sin(t * Math.PI * 0.5) * 1.1 * (1 - t * 0.1), Math.cos(t * Math.PI * 0.5) * 0.9 - (t > 0.9 ? (t - 0.9) * 2 : 0))); }
    const bell = new THREE.LatheGeometry(prof, 24);
    const tent = [];
    for (let i = 0; i < 10; i++) { const g = new THREE.PlaneGeometry(0.08, 3.4, 1, 12); g.translate(0, -1.7, 0); const a = i / 10 * Math.PI * 2; g.rotateY(a); g.translate(Math.cos(a) * 0.6, 0.05, Math.sin(a) * 0.6); tent.push(g); }
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uC: { value: new THREE.Color('#f2a9c4') } }]),
      vertexShader: `#include <fog_pars_vertex>
        uniform float uTime; varying vec3 vN; varying vec3 vV; varying float vY;
        void main(){ vec3 p = position; float ph = modelMatrix[3].x*0.3 + modelMatrix[3].z*0.2;
          float pulse = sin(uTime*2.4 + ph); if (p.y > -0.05) { p.xz *= 1.0 + pulse*0.12*(1.0-p.y); p.y *= 1.0 - pulse*0.1; }
          else { p.x += sin(uTime*2.0 + p.y*1.6 + ph)*0.25*(-p.y)*0.4; p.z += cos(uTime*1.7 + p.y*1.3 + ph)*0.25*(-p.y)*0.4; }
          vY = p.y; vec4 mvPosition = modelViewMatrix * vec4(p,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mvPosition.xyz); gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `#include <fog_pars_fragment>
        uniform vec3 uC; varying vec3 vN; varying vec3 vV; varying float vY;
        void main(){ float f = pow(max(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0), 1.6); float a = vY < -0.05 ? 0.35 : (0.15 + f*0.8);
          vec3 c = uC * (0.4 + f*1.6) + vec3(1.0,0.9,0.95)*f*0.4; gl_FragColor = vec4(c*a, a);
          #include <fog_fragment>
        }`,
    });
    mat.uniforms.uTime = shared.uTime;
    const R = rng(5), list = [];
    for (let i = 0; i < n; i++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(bell, mat));
      tent.forEach(t => g.add(new THREE.Mesh(t, mat)));
      const t = 0.1 + R() * 0.82;
      const p = this.path.getPointAt(t);
      p.x += (R() - .5) * 14; p.y += (R() - .5) * 8;
      g.position.copy(p); g.scale.setScalar(0.8 + R() * 0.7);
      g.visible = false; this.scene.add(g);
      list.push({ g, base: p.clone(), seed: R() * 10, hitCd: 0 });
    }
    return list;
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    const P = this.player;
    P.hp = 1; P.vel.set(0, 0, 0); P.dashT = 0; P.dashCd = 0;
    this.state = 'cine';
    ui.hud.clear();
    this.hiddenT = 0;
    if (chapter === 0) {
      P.pos.set(0, 8, 104); P.size = 1; P.eaten = 0; this.camYaw = 0;
      this.plankton.forEach(p => { p.alive = true; p.g.visible = true; });
      this.dashUnlocked = false; this.gateCleared = false;
      this.spark.place(new THREE.Vector3(0, 9, 90));
      this.setVisibility(0);
      ui.hud.chapter('I · Hatchling');
      await ui.card('I', 'Hatchling', 'Eat the drifting plankton to grow. Follow the light.');
      ui.hud.obj('Eat plankton to grow');
      this.prompt('<kbd>W</kbd> swim · <kbd>Mouse</kbd> steer · <kbd>Space</kbd> / <kbd>C</kbd> rise and sink', 6000);
    } else if (chapter === 1) {
      P.pos.set(0, 9, 22); P.size = 1.7; this.camYaw = 0; this.dashUnlocked = true;
      this.fry.forEach(f => { f.state = 'lost'; f.pos.copy(f.home); f.obj.visible = true; });
      this.banked = 0;
      Object.assign(this.shark, { mode: 'patrol', aware: 0, wp: 1, cool: 0 });
      this.shark.pos.set(...SHARK_PATH[0]);
      this.spark.place(new THREE.Vector3(GROTTO.x, GROTTO.y + 7, GROTTO.z));
      this.setVisibility(1);
      ui.hud.chapter('II · The Shadow');
      await ui.card('II', 'The Shadow', 'Your brood is scattered across the reef. Something large is hunting it.');
      audio.alert(); this.shake(0.5);
      ui.hud.alert('A shark patrols the reef', true, 2600);
      ui.hud.obj('Gather the lost fry and lead them to the glowing grotto');
      this.prompt('Hide in kelp when its eye is on you · <kbd>Shift</kbd> dash to escape', 6000);
    } else {
      const p0 = this.path.getPointAt(0.0);
      P.pos.copy(p0); P.size = 1.9; this.camYaw = 0;
      this.rings.forEach(r => { r.hit = false; r.mesh.visible = true; r.mesh.scale.setScalar(1); });
      this.jellies.forEach(j => { j.g.visible = true; });
      this.spark.place(this.path.getPointAt(0.05));
      this.ringsHit = 0; this.trackT = 0; this._bwSeen = new Set();
      this.setVisibility(2);
      this.shark.obj.visible = true; this.shark.trackT = -0.12; this.shark.cool = 0; this.shark.mode = 'chase';
      ui.hud.chapter('III · The Current');
      await ui.card('III', 'The Current', 'The shark followed you into the canyon. Ride the current to the shallows and stay ahead of it.');
      ui.hud.obj('Ride the current to the shallows');
      this.prompt('Swim through bubble rings for speed and points', 5000);
    }
    this.updateHudChapter();
    this.state = 'play';
    this.measure = true;
  }

  setVisibility(ch) {
    this.shark.obj.visible = ch === 1;
    this.fry.forEach(f => f.obj.visible = ch === 1);
    this.jellies.forEach(j => j.g.visible = ch === 2);
    this.rings.forEach(r => r.mesh.visible = ch === 2);
    this.plankton.forEach(p => p.g.visible = ch === 0 && p.alive);
  }

  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  updateHudChapter() {
    if (this.chapter === 0) { ui.hud.ticks(Math.min(this.player.eaten, 15), 15); ui.hud.meter2(null); }
    if (this.chapter === 1) { ui.hud.ticks(this.banked, 8); ui.hud.meter2(this.shark.aware, 'Shark awareness'); }
    if (this.chapter === 2) { ui.hud.ticks(this.ringsHit, 12); }
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    const P = this.player;
    if (this.state === 'play') this.control(dt);
    else if (this.state === 'attract') this.attract(dt, t);
    if (this.state === 'play' || this.state === 'cine' || this.state === 'leap') this.simulate(dt, t);
    this.ambient(dt, t);
    if (this.state !== 'attract') this.updateCamera(dt);
    this.motes.update(this.camera);
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).add(new THREE.Vector3(30, 80, -20)); }
    // fog deepens with depth
    const depth = clamp((SURF - this.camera.position.y) / 40, 0, 1);
    this.scene.fog.color.setRGB(lerp(0.05, 0.02, depth), lerp(0.36, 0.2, depth), lerp(0.45, 0.32, depth));
  }

  control(dt) {
    const P = this.player;
    const ml = settings.get('mouselook') === 'on';
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -1.1, 0.9);
    const turn = input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']);
    this.camYaw += turn * 1.9 * dt;
    if (!ml || !input.locked) this.camPitch = damp(this.camPitch, input.axis(['KeyC', 'ControlLeft'], ['Space']) * 0.35 - 0.08, 2, dt);
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const vert = input.axis(['KeyC', 'ControlLeft'], ['Space']);
    const dir = new THREE.Vector3(-Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), -Math.cos(this.camYaw) * Math.cos(this.camPitch));
    const base = 7.5 + (P.size - 1) * 1.6;
    const acc = new THREE.Vector3().addScaledVector(dir, fwd * base * 2.4);
    acc.y += vert * base * 1.6;
    // dash
    P.dashCd = Math.max(0, P.dashCd - dt);
    if (this.dashUnlocked) {
      if ((input.hit('ShiftLeft') || input.hit('ShiftRight') || input.hit('KeyE')) && P.dashCd <= 0) {
        P.dashT = 0.42; P.dashCd = 1.9;
        const d = fwd !== 0 || vert !== 0 ? dir : new THREE.Vector3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
        P.vel.addScaledVector(d.normalize(), 26);
        audio.dash(); this.shake(0.35);
        this.bubbles.emit(P.pos, 26, 5, 1.2, 0.35);
        ui.hud.ability('dash', 0, true);
      }
      ui.hud.ability('dash', 1 - P.dashCd / 1.9);
    }
    P.vel.addScaledVector(acc, dt);
    const maxV = P.dashT > 0 ? 30 : base;
    const sp = P.vel.length();
    if (sp > maxV) P.vel.multiplyScalar(lerp(1, maxV / sp, P.dashT > 0 ? 0.04 : 0.12));
    P.vel.multiplyScalar(Math.exp(-(fwd || vert ? 1.1 : 1.8) * dt));
    P.dashT = Math.max(0, P.dashT - dt);
    if (ml && !input.locked && input.mouse.clicked && this.engine.canvas) this.engine.canvas.requestPointerLock?.();
  }

  simulate(dt, t) {
    const P = this.player;
    // currents
    if (this.chapter === 0) {
      const inGate = Math.abs(P.pos.x) < 9 && P.pos.z < 40 && P.pos.z > 18;
      if (inGate && !this.gateCleared) {
        const strength = this.dashUnlocked ? 13 : 22;
        P.vel.z += strength * dt * 1.6;
        if (Math.random() < 0.6) this.bubbles.emit(new THREE.Vector3((Math.random() - .5) * 14, H(0, 30) + 2 + Math.random() * 12, 20), 1, 1, 2, 0.4, undefined, 1, new THREE.Vector3(0, 0, 14));
      }
      if (!this.gateCleared) P.pos.z = Math.max(P.pos.z, inGate ? 18 : 27);
    }
    if (this.chapter === 1) P.pos.z = Math.max(P.pos.z, -126);
    if (this.chapter === 2 && this.state === 'play') {
      const tN = this.nearestT(P.pos);
      const tan = this.path.getTangentAt(tN);
      P.vel.addScaledVector(tan, 6.5 * dt);
      const c = this.path.getPointAt(tN);
      const off = P.pos.clone().sub(c); off.y *= 0.6;
      // backwash: three stretches where the current turns on you. The edges are calm.
      for (const e of BACKWASH) {
        const d = Math.abs(tN - e);
        if (d > 0.045) continue;
        const lee = sstep(4.5, 8, Math.hypot(off.x, off.z));
        const push = 34 * (1 - lee) * sstep(0.045, 0.02, d) * (P.dashT > 0 ? 0.25 : 1);
        P.vel.addScaledVector(tan, -push * dt);
        if (Math.random() < 0.5) this.bubbles.emit(c.clone().add(new THREE.Vector3((Math.random() - .5) * 6, (Math.random() - .5) * 4, 0)), 1, 1, 1.5, 0.3, undefined, 1, tan.clone().multiplyScalar(-16));
        if (!this._bwSeen?.has(e)) { (this._bwSeen ??= new Set()).add(e); this.prompt('Backwash ahead. Hug the canyon wall, or dash through it', 3200); this.shake(0.15); }
      }
      if (off.length() > 13) P.pos.copy(c).addScaledVector(off.normalize(), 13);
      this.trackT = tN;
    }
    P.pos.addScaledVector(P.vel, dt);
    // terrain and surface
    const floor = H(P.pos.x, P.pos.z) + 0.8 * P.size;
    if (P.pos.y < floor && this.state !== 'leap') { P.pos.y = floor; P.vel.y = Math.max(0, P.vel.y); }
    if (this.state !== 'leap') {
      P.pos.y = Math.min(P.pos.y, SURF - 0.8);
      P.pos.x = clamp(P.pos.x, this.chapter === 0 ? -38 : -92, this.chapter === 0 ? 38 : 92); P.pos.z = clamp(P.pos.z, -296, 112);
    }
    // orientation follows velocity
    const sp = P.vel.length();
    if (sp > 0.4) {
      const yaw = Math.atan2(-P.vel.x, -P.vel.z);
      const dyaw = angleDamp(P.yaw, yaw, 6, dt) - P.yaw;
      P.yaw += dyaw;
      P.pitch = damp(P.pitch, Math.atan2(P.vel.y, Math.hypot(P.vel.x, P.vel.z)) * 0.8, 5, dt);
      P.roll = damp(P.roll, clamp(-dyaw / dt * 0.12, -0.7, 0.7), 5, dt);
    }
    P.obj.position.copy(P.pos);
    P.obj.rotation.set(0, 0, 0);
    P.obj.rotateY(P.yaw + Math.PI); P.obj.rotateX(-P.pitch); P.obj.rotateZ(P.roll);
    P.obj.scale.setScalar(P.size);
    P.mixer.timeScale = 0.7 + sp * 0.16;
    P.mixer.update(dt);
    if (sp > 6 && Math.random() < sp * dt * 0.8) this.bubbles.emit(P.pos, 1, 0.6, 1.4, 0.25);
    P.hp = Math.min(1, P.hp + dt * 0.025);
    ui.hud.vital(P.hp);

    if (this.chapter === 0) this.ch1(dt, t);
    else if (this.chapter === 1) this.ch2(dt, t);
    else this.ch3(dt, t);

    this.spark.update(dt);
    this.bubbles.update(dt, 2.2, 1.2);
    this.fx.update(dt, 0.4, 2);
  }

  ch1(dt, t) {
    const P = this.player;
    let nearest = null, nd = 1e9;
    this.plankton.forEach((p, i) => {
      if (!p.alive) return;
      p.g.position.copy(p.base).add(new THREE.Vector3(Math.sin(t * 0.6 + p.seed) * 0.8, Math.sin(t * 0.9 + p.seed * 2) * 0.6, Math.cos(t * 0.5 + p.seed) * 0.8));
      p.motes.forEach((m, k) => { const a = t * (0.8 + k * 0.13) + k * 0.9 + p.seed; m.position.set(Math.cos(a) * 0.55, Math.sin(a * 1.3) * 0.4, Math.sin(a) * 0.55); });
      const d = p.g.position.distanceTo(P.pos);
      if (d < nd) { nd = d; nearest = p; }
      if (d < 1.6 + P.size * 0.8 && this.state === 'play') {
        p.alive = false; p.g.visible = false;
        P.eaten++; P.size = Math.min(1.7, 1 + P.eaten * 0.045);
        audio.eat(P.eaten); this.fx.emit(p.g.position, 22, 4, 0.9, 0.45, new THREE.Color('#e3ffb5'));
        this.addScore(100, p.g.position);
        this.shake(0.12);
        this.updateHudChapter();
        if (P.eaten === 15 && !this.dashUnlocked) {
          this.dashUnlocked = true;
          ui.hud.abilities([{ id: 'dash', key: 'Shift', name: 'Dash' }]);
          audio.chime(523); this.hitstop(160); this.shake(0.5);
          this.fx.emit(P.pos, 60, 8, 1.2, 0.6, new THREE.Color('#ffd9a0'));
          ui.hud.alert('Dash learned', false, 2600);
          ui.hud.obj('Dash through the outflow at the nursery mouth');
          this.prompt('<kbd>Shift</kbd> dash · it is the only way through the outflow', 6000);
          this.spark.goTo(new THREE.Vector3(0, H(0, 34) + 6, 30));
        }
      }
    });
    if (!this.dashUnlocked && nearest && P.pos.distanceTo(this.spark.target) < 9) this.spark.goTo(nearest.base.clone().add(new THREE.Vector3(0, 1.6, 0)));
    if (this.dashUnlocked && !this.gateCleared && P.pos.z < 19.5) {
      this.gateCleared = true;
      this.addScore(500, P.pos, 'escape');
      audio.whoosh();
      this.complete(1);
    }
  }

  ch2(dt, t) {
    const P = this.player, S = this.shark;
    const hidden = this.isHidden(P.pos);
    // fry
    let following = 0;
    this.fry.forEach((f, i) => {
      f.t += dt;
      if (f.state === 'lost') {
        const tgt = f.home.clone().add(new THREE.Vector3(Math.sin(f.t * 0.8 + i) * 1.6, Math.sin(f.t * 1.3) * 0.6, Math.cos(f.t * 0.7 + i) * 1.6));
        f.vel.lerp(tgt.sub(f.pos).multiplyScalar(1.2), 1 - Math.exp(-3 * dt));
        if (f.pos.distanceTo(P.pos) < 3.4 && this.state === 'play') {
          f.state = 'follow'; audio.eat(i + 3); this.fx.emit(f.pos, 18, 3, 0.8, 0.4, new THREE.Color('#ffc890'));
          this.addScore(250, f.pos, 'fry');
          ui.hud.toast(`Fry found · ${this.fry.filter(x => x.state === 'follow').length} following`);
        }
      } else if (f.state === 'follow') {
        following++;
        const a = f.t * 1.6 + i * 0.8;
        const slot = P.pos.clone().add(new THREE.Vector3(Math.sin(P.yaw) * 2.6 + Math.cos(a) * 1.4, Math.sin(a * 1.3) * 0.9 + 0.3, Math.cos(P.yaw) * 2.6 + Math.sin(a) * 1.4));
        f.vel.lerp(slot.sub(f.pos).multiplyScalar(3.2), 1 - Math.exp(-4 * dt));
        if (Math.hypot(P.pos.x - GROTTO.x, P.pos.z - GROTTO.z) < 10) {
          f.state = 'safe'; this.banked++;
          f.home.copy(GROTTO).add(new THREE.Vector3((Math.random() - .5) * 6, 3 + Math.random() * 4, (Math.random() - .5) * 6));
          audio.chime(660 + this.banked * 40); this.addScore(400, f.pos, 'safe');
          this.updateHudChapter();
        }
      } else {
        const tgt = f.home.clone().add(new THREE.Vector3(Math.sin(f.t + i) * 2, Math.sin(f.t * 1.5) * 0.6, Math.cos(f.t * 0.9 + i) * 2));
        f.vel.lerp(tgt.sub(f.pos).multiplyScalar(1), 1 - Math.exp(-3 * dt));
      }
      f.pos.addScaledVector(f.vel, dt);
      f.pos.y = Math.max(f.pos.y, H(f.pos.x, f.pos.z) + 0.6);
      f.obj.position.copy(f.pos);
      if (f.vel.lengthSq() > 0.05) f.obj.rotation.y = Math.atan2(f.vel.x, f.vel.z);
      f.mixer.update(dt * (1 + f.vel.length() * 0.2));
    });
    if (this.banked >= 8 && this.state === 'play') { this.complete(2); return; }

    // shark brain
    const toP = P.pos.clone().sub(S.pos); const dist = toP.length();
    const fwd = S.vel.clone().normalize();
    const inCone = dist < 36 && fwd.dot(toP.clone().normalize()) > 0.15;
    const sees = inCone && !hidden && this.state === 'play';
    S.cool = Math.max(0, S.cool - dt);
    // every so often it picks up the scent and comes to look
    S.sniff = (S.sniff ?? 12) - dt;
    if (S.mode === 'patrol' && S.sniff <= 0 && S.cool <= 0) {
      S.mode = 'investigate'; S.sniffLeft = 12; S.sniff = 16 + Math.random() * 8;
      S.goal = P.pos.clone().add(new THREE.Vector3((Math.random() - .5) * 16, 2, (Math.random() - .5) * 16));
      audio.alert(); ui.hud.alert('It caught your scent', true, 1800);
    }
    if (S.mode === 'investigate') {
      S.sniffLeft -= dt;
      S.aware = clamp(S.aware + (sees ? (1.6 - dist / 36) * dt * 1.8 : -dt * 0.15), 0, 1);
      if (S.aware >= 1) { S.mode = 'chase'; S.lostT = 0; audio.alert(); ui.hud.alert('It has seen you. Dash or hide!', true); this.shake(0.4); }
      else if (S.sniffLeft <= 0 || S.goal.distanceTo(S.pos) < 5) S.mode = 'patrol';
    } else if (S.mode === 'patrol') {
      S.aware = clamp(S.aware + (sees ? (1.6 - dist / 36) * dt * 1.3 : -dt * 0.3), 0, 1);
      if (S.aware >= 1 && S.cool <= 0) { S.mode = 'chase'; S.lostT = 0; audio.alert(); ui.hud.alert('It has seen you. Dash or hide!', true); this.shake(0.4); }
    } else if (S.mode === 'chase') {
      S.lostT = hidden ? S.lostT + dt : Math.max(0, S.lostT - dt * 0.5);
      if (S.lostT > 1.6 || dist > 48) { S.mode = 'patrol'; S.aware = 0.3; ui.hud.alert('It lost your trail', false, 1800); this.addScore(300, P.pos, 'evaded'); }
      if (dist < 2.4 + P.size * 0.8 && S.cool <= 0) this.bite();
    }
    ui.hud.meter2(S.mode === 'chase' ? 1 : S.aware, S.mode === 'chase' ? 'Hunted' : 'Shark awareness');
    let target, speed;
    if (S.mode === 'chase' && S.cool <= 0) { target = P.pos.clone(); speed = 12.5; }
    else if (S.mode === 'investigate') { target = S.goal.clone(); speed = 9; }
    else {
      const w = SHARK_PATH[S.wp]; target = new THREE.Vector3(w[0], w[1], w[2]); speed = 6;
      if (target.distanceTo(S.pos) < 6) S.wp = (S.wp + 1) % SHARK_PATH.length;
      if (S.cool > 0) { target = S.pos.clone().add(S.vel.clone().setLength(10)); speed = 8; }
    }
    const desired = target.sub(S.pos).setLength(speed);
    S.vel.lerp(desired, 1 - Math.exp(-(S.mode === 'chase' ? 1.8 : 0.9) * dt));
    S.pos.addScaledVector(S.vel, dt);
    S.pos.y = clamp(S.pos.y, H(S.pos.x, S.pos.z) + 2.5, SURF - 3);
    S.obj.position.copy(S.pos);
    S.yaw = angleDamp(S.yaw, Math.atan2(S.vel.x, S.vel.z), 3, dt);
    S.obj.rotation.set(-Math.atan2(S.vel.y, Math.hypot(S.vel.x, S.vel.z)) * 0.6, S.yaw, 0, 'YXZ');
    S.mixer.timeScale = S.mode === 'chase' ? 2.2 : 1; S.mixer.update(dt);
    this.engine.grade.uniforms.uHurt.value = damp(this.engine.grade.uniforms.uHurt.value, S.mode === 'chase' ? 0.18 : 0, 3, dt);
  }

  isHidden(p) {
    if (Math.hypot(p.x - GROTTO.x, p.z - GROTTO.z) < 11) return true;
    return this.kelpPatches.some(k => Math.hypot(p.x - k.x, p.z - k.z) < k.r && p.y < H(p.x, p.z) + 14);
  }

  bite() {
    const P = this.player, S = this.shark;
    S.cool = 3.2; S.mode = 'patrol'; S.aware = 0.2;
    this.hurt(0.38, S.vel.clone().setLength(18));
    audio.hurt();
    const lost = this.fry.filter(f => f.state === 'follow').slice(0, 2);
    lost.forEach(f => { f.state = 'lost'; f.home.copy(P.pos).add(new THREE.Vector3((Math.random() - .5) * 20, 2, (Math.random() - .5) * 20)); f.home.y = Math.max(f.home.y, H(f.home.x, f.home.z) + 2); });
    if (lost.length) ui.hud.toast(`${lost.length} fry scattered. Find them again.`);
  }

  hurt(amount, push) {
    const P = this.player;
    P.hp -= amount; this.breakCombo();
    P.vel.add(push);
    this.shake(0.9); this.hitstop(120);
    this.engine.grade.uniforms.uHurt.value = 0.7;
    this.fx.emit(P.pos, 30, 6, 0.8, 0.4, new THREE.Color('#ff9f8a'));
    if (P.hp <= 0) this.onFail?.('The reef took you this time. The checkpoint is the start of this chapter.');
  }

  ch3(dt, t) {
    const P = this.player;
    this.jellies.forEach(j => {
      j.g.position.copy(j.base).add(new THREE.Vector3(Math.sin(t * 0.3 + j.seed) * 2, Math.sin(t * 0.7 + j.seed) * 1.5, Math.cos(t * 0.25 + j.seed) * 2));
      j.hitCd = Math.max(0, j.hitCd - dt);
      if (j.g.position.distanceTo(P.pos) < 1.8 * j.g.scale.x + P.size * 0.4 && j.hitCd <= 0 && this.state === 'play') {
        j.hitCd = 2; this.hurt(0.1, P.pos.clone().sub(j.g.position).setLength(10)); audio.hurt();
        ui.hud.alert('Stung', true, 900);
      }
    });
    this.rings.forEach((r, i) => {
      if (r.hit) { r.mesh.scale.multiplyScalar(1 + dt * 3); r.mesh.material.opacity = 0; if (r.mesh.scale.x > 3) r.mesh.visible = false; return; }
      r.mesh.rotation.z += dt * 0.5;
      if (r.mesh.position.distanceTo(P.pos) < 3) {
        r.hit = true; this.ringsHit++;
        P.vel.addScaledVector(this.path.getTangentAt(this.trackT ?? 0), 8);
        audio.chime(523 + this.ringsHit * 30); audio.bubble(0.15);
        this.bubbles.emit(r.mesh.position, 40, 6, 1.2, 0.4);
        this.addScore(350, r.mesh.position, 'ring'); this.shake(0.2);
        this.updateHudChapter();
      }
    });
    const tt = this.trackT ?? 0;
    this.spark.goTo(this.path.getPointAt(Math.min(1, tt + 0.06)));
    // the shark chases along the canyon; it closes in fast if you dawdle
    const S = this.shark;
    S.cool = Math.max(0, S.cool - dt);
    const gap = tt - S.trackT;
    const sp = (gap > 0.12 ? 0.05 : 0.034) * (S.cool > 0 ? 0.5 : 1);
    S.trackT = Math.min(tt + 0.01, S.trackT + sp * dt);
    const sp3 = this.path.getPointAt(clamp(S.trackT, 0, 1)), stan = this.path.getTangentAt(clamp(S.trackT, 0, 1));
    if (S.trackT < 0) sp3.addScaledVector(stan, S.trackT * 140);
    const toward = S.trackT > tt - 0.04 ? P.pos : sp3;
    S.pos.lerp(toward, 1 - Math.exp(-2.5 * dt));
    S.vel.copy(stan).multiplyScalar(10);
    S.obj.position.copy(S.pos);
    S.yaw = angleDamp(S.yaw, Math.atan2(stan.x, stan.z), 4, dt);
    S.obj.rotation.set(0, S.yaw, 0);
    S.mixer.timeScale = 2.2; S.mixer.update(dt);
    ui.hud.meter2(clamp(1 - (tt - S.trackT) / 0.15, 0, 1), 'Shark closing');
    if (this.state === 'play' && S.cool <= 0 && S.pos.distanceTo(P.pos) < 2.6 + P.size) {
      S.cool = 2.5; S.trackT -= 0.06;
      this.hurt(0.3, stan.clone().multiplyScalar(14)); audio.hurt();
      ui.hud.alert('Bitten. Keep moving!', true, 1200);
    }
    if (tt > 0.97 && this.state === 'play') this.leap();
  }

  nearestT(p) {
    if (!this._samples) { this._samples = []; for (let i = 0; i <= 300; i++) this._samples.push(this.path.getPointAt(i / 300)); }
    let best = 0, bd = 1e9; const from = Math.max(0, Math.round((this.trackT ?? 0) * 300) - 20);
    for (let i = from; i < Math.min(301, from + 60); i++) { const d = this._samples[i].distanceToSquared(p); if (d < bd) { bd = d; best = i; } }
    return best / 300;
  }

  async leap() {
    this.state = 'leap';
    const P = this.player;
    ui.cine(true); ui.hud.prompt(null);
    audio.swell();
    this.addScore(1000, P.pos, 'free');
    const start = P.pos.clone(), dir = this.path.getTangentAt(1).setY(0).normalize();
    const t0 = performance.now();
    await new Promise(res => {
      const step = () => {
        const k = (performance.now() - t0) / 2600;
        P.vel.set(0, 0, 0);
        P.pos.copy(start).addScaledVector(dir, k * 22); P.pos.y = start.y + Math.sin(Math.min(k, 1) * Math.PI) * 10 + k * 4;
        if (k > 0.25 && !this._splashed) { this._splashed = true; audio.splash(); this.bubbles.emit(P.pos, 80, 8, 1.4, 0.5); }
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

  // follow camera
  updateCamera(dt) {
    const P = this.player;
    if (this.state === 'leap') {
      this.camera.position.lerp(P.pos.clone().add(new THREE.Vector3(10, -2, 12)), 1 - Math.exp(-1.5 * dt));
      this.camera.lookAt(P.pos);
      return;
    }
    const dist = 3.4 + P.size * 1.7 + (P.dashT > 0 ? 2 : 0);
    const off = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(this.camPitch), -Math.sin(this.camPitch) + 0.42, Math.cos(this.camYaw) * Math.cos(this.camPitch)).multiplyScalar(dist);
    const want = P.pos.clone().add(off);
    want.y = Math.max(want.y, H(want.x, want.z) + 1.5);
    want.y = Math.min(want.y, SURF - 0.6);
    this.camera.position.lerp(want, 1 - Math.exp(-7 * dt));
    const look = P.pos.clone().add(P.vel.clone().multiplyScalar(0.12)).add(new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).multiplyScalar(2.5)); look.y += 0.5 * P.size;
    this.camLook.lerp(look, 1 - Math.exp(-10 * dt));
    this.camera.lookAt(this.camLook);
    const fov = 60 + clamp(P.vel.length() - 8, 0, 20) * 0.7;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }

  ambient(dt, t) {
    this.schools.forEach(f => {
      f.a += f.speed * dt;
      const p = f.center.clone().add(new THREE.Vector3(Math.cos(f.a) * f.radius, f.h + Math.sin(f.a * 2) * 1.5, Math.sin(f.a) * f.radius)).add(f.off);
      p.y = Math.max(p.y, H(p.x, p.z) + 2);
      const prev = f.obj.position.clone();
      f.obj.position.copy(p);
      const v = p.clone().sub(prev);
      if (v.lengthSq() > 1e-6) f.obj.rotation.y = Math.atan2(v.x, v.z);
      f.mixer.update(dt);
    });
  }

  // title-screen fly-through
  attract(dt, t) {
    const a = t * 0.05;
    const p = new THREE.Vector3(Math.sin(a) * 26, 11 + Math.sin(t * 0.13) * 3, 66 + Math.cos(a) * 26);
    p.y = Math.max(p.y, H(p.x, p.z) + 4);
    this.camera.position.lerp(p, 1 - Math.exp(-1 * dt));
    this.camera.lookAt(0, 6, 70);
    const P = this.player;
    P.pos.set(Math.sin(t * 0.3) * 8, 9 + Math.sin(t * 0.5), 70 + Math.cos(t * 0.3) * 8);
    P.obj.position.copy(P.pos); P.obj.rotation.set(0, t * 0.3 + Math.PI / 2, 0); P.mixer.update(dt);
    this.spark.goTo(new THREE.Vector3(Math.sin(t * 0.3 + 0.8) * 9, 10.5, 70 + Math.cos(t * 0.3 + 0.8) * 9)); this.spark.update(dt);
    this.plankton.forEach(p => p.g.visible = true);
    this.ch1Visual(t);
  }
  ch1Visual(t) { this.plankton.forEach(p => { p.g.position.copy(p.base); p.motes.forEach((m, k) => { const a = t * (0.8 + k * 0.13) + k * 0.9 + p.seed; m.position.set(Math.cos(a) * 0.55, Math.sin(a * 1.3) * 0.4, Math.sin(a) * 0.55); }); }); }
}
