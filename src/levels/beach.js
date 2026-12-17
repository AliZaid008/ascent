import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, turtleRig, turtlePose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addSway, addCaustics, shared, glowTexture, ease } from '../core/util.js';
import { Motes, Bursts, skyDome, waterDome, waterSurface, godRays } from '../world/underwater.js';
import { rockGeometry } from '../world/coral.js';
import { Spark } from '../world/spark.js';

export const meta = {
  id: 'turtle', num: 6, name: 'Sea Turtle', place: 'The Beach', move: 'Sense the field', gift: 'Bearing',
  text: 'Hatch under the sand, run the beach to the surf before the gulls, then cross open ocean by feeling the earth itself.',
  blurb: 'Small, slow and late. Keep your rhythm.',
  par: 300, scoreFor3: 23000,
  controls: [['W / S', 'Crawl or swim, back off'], ['Mouse', 'Steer (click to lock)'], ['A+D', 'Turn without the mouse'], ['Space', 'Power stroke, on the beat'], ['E', 'Help a sibling'], ['C (hold)', 'Dive under a wave'], ['Q (hold)', 'Sense the field'], ['E / C', 'Rise and sink at sea']],
  grade: { lift: [0.0, 0.01, 0.03], gain: [1.0, 1.0, 1.03], sat: 1.05, contrast: 1.08, vignette: 0.4, warp: 0, bloom: [0.55, 0.6, 0.85], exposure: 1.0, tilt: 0.45 },
};

const nz = makeNoise(61);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ni = g => g.index ? g.toNonIndexed() : g;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

const SEA = 0;
const NEST = { x: 0, z: 62 };
const MAT = { x: 4, z: -122 };                       // the big raft of sargassum past the breakers
const MARKS = [V(-18, -12, -178), V(26, -19, -256), V(-8, -9, -334)];
const BURROWS = [[6, 55], [-7, 50], [9, 43], [-2, 36], [-11, 27], [7, 19], [-4, 10]];
const LOGS = [[1, 50, 0.4], [8, 31, -0.3], [-9, 15, 0.15], [3, 6, 1.2]];
const WRACK = [[2, 55], [-10, 40], [12, 50], [-3, 24], [10, 12], [-14, 9], [0, 18], [6, 38]];
const STUCK = [{ x: -6, z: 44, kind: 'flip' }, { x: 8, z: 27, kind: 'net' }, { x: -12, z: 17, kind: 'lights' }];

// dunes behind, a long gentle beach, the surf shelf, then the drop to open water
export function H(x, z) {
  let h = z > 0 ? z * 0.045 + sstep(78, 104, z) * 5.5 + nz.fbm(x * 0.03, z * 0.03, 3) * sstep(70, 98, z) * 3.2 : Math.max(z * 0.075, -7.5);
  h -= sstep(-104, -150, z) * 40;
  // keep the surf floor under water a few metres out, so no sandbars poke through between waves
  h -= sstep(0, -4, z) * 0.32;
  h += nz.n2(x * 0.05, z * 0.05) * (z > -20 ? 0.28 : 0.6);
  h += Math.sin(x * 0.9 + z * 0.35 + nz.n2(x * 0.1, z * 0.1) * 3) * 0.025 * sstep(-40, -4, z);
  h -= 0.35 * Math.exp(-((x - NEST.x) ** 2 + (z - NEST.z) ** 2) / 2);
  h += sstep(70, 112, Math.abs(x)) * 10 * sstep(-70, 20, z);
  h += sstep(-130, -170, z) * nz.fbm(x * 0.012, z * 0.012, 3) * 10;
  return h;
}

export class Beach extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'surf'; this.musicRoot = 92; this.timers = []; this.crests = []; }

  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    const S = this.scene;
    this.hi = hi;
    this.fogLin = new THREE.Fog('#1b2440', 30, 200);
    this.fogExp = new THREE.FogExp2('#0f5f74', 0.02);
    S.fog = this.fogLin;
    this.sky = skyDome('#0b1430', '#3a4a72'); this.sky.visible = true; S.add(this.sky);
    this.dome = waterDome('#9fdbe0', '#1d7186', '#04202f'); this.dome.visible = false; S.add(this.dome);
    this.hemi = new THREE.HemisphereLight('#6f82b8', '#2a2620', 0.8); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#c3d0ff', 1.3); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -18; c.right = 18; c.top = 18; c.bottom = -18; c.near = 1; c.far = 200; this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.03;
    }

    // stars, only seen at night
    {
      const n = 1400, p = new Float32Array(n * 3), R = rng(4);
      for (let i = 0; i < n; i++) { const a = R() * 6.28, y = 0.06 + Math.pow(R(), 0.7) * 0.94, r = Math.sqrt(1 - y * y); p.set([Math.cos(a) * r * 800, y * 800, Math.sin(a) * r * 800], i * 3); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      this.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: '#dfe6ff', size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8, depthWrite: false }));
      this.stars.renderOrder = -9; this.stars.frustumCulled = false; S.add(this.stars);
    }

    // sand: dry and pale up top, dark and glossy where the water reaches, green-grey under the surf
    const ground = (x0, x1, z0, z1, sx, sz) => {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0, sx, sz); g.rotateX(-Math.PI / 2); g.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, H(p.getX(i), p.getZ(i)));
      g.computeVertexNormals();
      const col = new Float32Array(p.count * 3), c = new THREE.Color();
      const dry = new THREE.Color('#d8c49c'), dry2 = new THREE.Color('#cbb48a'), wet = new THREE.Color('#9e8a66'), sub = new THREE.Color('#a39577'), deep = new THREE.Color('#6f6a58'), dune = new THREE.Color('#b9a77c'), wrack = new THREE.Color('#8e7c5c');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const n = nz.n2(x * 0.08, z * 0.08) * 0.5 + 0.5;
        c.copy(dry).lerp(dry2, n * 0.8);
        c.lerp(dune, sstep(76, 96, z) * 0.6);
        c.lerp(wrack, sstep(0.25, 0, Math.abs(z - 4.5 - nz.n2(x * 0.07, 3) * 2.5)) * 0.45);
        c.lerp(wet, sstep(3.5, 0.6, y));
        c.lerp(sub, sstep(-0.2, -2, y)); c.lerp(deep, sstep(-8, -30, y)); c.multiplyScalar(1 - sstep(-20, -50, y) * 0.45);
        c.multiplyScalar(0.93 + nz.n2(x * 0.7, z * 0.7) * 0.06);
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const m = new THREE.Mesh(g, addCaustics(addRipples(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 })), { strength: 0.6, surface: SEA, maxY: SEA + 0.2 }));
      m.receiveShadow = true; S.add(m); return m;
    };
    this.sand = ground(-130, 130, -150, 150, hi ? 200 : 120, hi ? 260 : 150);
    this.floor = ground(-140, 140, -460, -140, 50, 70);
    progress(0.15);

    // the sea seen from above: rolling crests that steepen and break on the shelf
    this.ocean = makeOcean(hi);
    S.add(this.ocean);
    this.uwSurface = waterSurface(SEA); this.uwSurface.visible = false; S.add(this.uwSurface);
    progress(0.25);

    const R = rng(13);
    const D = new THREE.Object3D();
    const place = (im, list, set) => { list.forEach((p, i) => { D.position.set(p.x, p.y ?? H(p.x, p.z), p.z); D.rotation.set(0, p.r ?? R() * 6.28, 0); D.scale.setScalar(p.s ?? 1); set?.(D, p, i); D.updateMatrix(); im.setMatrixAt(i, D.matrix); if (p.c) im.setColorAt(i, p.c); }); im.count = list.length; im.instanceMatrix.needsUpdate = true; return im; };

    // dune grass and sea oats on the back of the beach
    const grass = [];
    for (let g = 0; grass.length < (hi ? 2600 : 1300) && g < 20000; g++) {
      const x = (R() - 0.5) * 220, z = 78 + R() * 66;
      if (R() > sstep(80, 96, z)) continue;
      grass.push({ x, z, y: H(x, z) - 0.05, s: 0.8 + R() * 0.9, c: new THREE.Color().setHSL(0.17 + R() * 0.05, 0.3, 0.42 + R() * 0.12) });
    }
    this.grass = place(new THREE.InstancedMesh(tuftGeometry(), addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), 0.16, 1.4, 1), grass.length), grass);
    this.grass.receiveShadow = true; S.add(this.grass);

    // the hotel behind the dunes: the wrong light
    this.hotel = new THREE.Group();
    const winTex = windowTexture();
    for (let i = 0; i < 4; i++) {
      const w = 22 + R() * 10, h = 12 + R() * 14;
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, 12), [0, 1, 2, 3, 4, 5].map(f => f === 5 ? new THREE.MeshStandardMaterial({ color: '#2a2a34', emissive: '#ffd08a', emissiveMap: winTex, emissiveIntensity: 1.5, map: winTex, roughness: 0.9 }) : new THREE.MeshStandardMaterial({ color: '#23232c', roughness: 0.95 })));
      box.material[5].map.repeat.set(w / 8, h / 6);
      box.position.set(-60 + i * 38 + (R() - 0.5) * 8, H(0, 138) + h / 2 - 1, 138 + R() * 8);
      box.rotation.y = Math.PI; this.hotel.add(box);
    }
    const lamp = new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffc27a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55, fog: false });
    for (let i = 0; i < 9; i++) { const s = new THREE.Sprite(lamp); s.position.set(-70 + i * 17, H(0, 112) + 3.5, 112 + (i % 2) * 3); s.scale.setScalar(7); this.hotel.add(s); }
    const haze = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#d69a5c', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.35, fog: false }));
    haze.position.set(0, 22, 150); haze.scale.set(260, 60, 1); this.hotel.add(haze);
    S.add(this.hotel);
    progress(0.32);

    // cover: bleached driftwood you can't crawl through, piles of wrack you can hide in
    this.cover = [];
    const logMat = addRim(new THREE.MeshStandardMaterial({ color: '#b3ab9e', roughness: 0.9, flatShading: true }), '#c9d4ff', 0.35);
    LOGS.forEach(([x, z, r], i) => {
      const m = new THREE.Mesh(logGeometry(i), logMat); m.position.set(x, H(x, z) + 0.12, z); m.rotation.y = r; m.castShadow = hi; m.receiveShadow = true; S.add(m);
      this.cover.push({ x, z, r: 1.6, log: { a: r, len: 1.7 } });
    });
    const wrackMat = new THREE.MeshStandardMaterial({ color: '#463f25', roughness: 1, flatShading: true });
    const wrackGeo = [rockGeometry(3, 1), rockGeometry(8, 1)];
    WRACK.forEach(([x, z], i) => {
      const m = new THREE.Mesh(wrackGeo[i % 2], wrackMat); m.scale.set(1.3, 0.22, 1.0); m.position.set(x, H(x, z) - 0.05, z); m.rotation.y = R() * 6; m.receiveShadow = true; m.castShadow = hi; S.add(m);
      this.cover.push({ x, z, r: 1.15 });
    });
    // burrows
    const holeMat = new THREE.MeshBasicMaterial({ color: '#2a2218' });
    this.burrows = BURROWS.map(([x, z]) => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(0.22, 10), holeMat); m.rotation.x = -Math.PI / 2; m.position.set(x, H(x, z) + 0.02, z); S.add(m);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.07, 5, 12), new THREE.MeshStandardMaterial({ color: '#cdb78f', roughness: 1 })); rim.rotation.x = -Math.PI / 2; rim.scale.z = 0.5; rim.position.copy(m.position); S.add(rim);
      return { x, z };
    });
    // tyre ruts and a scrap of net where siblings get stuck
    const rut = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 30), new THREE.MeshBasicMaterial({ color: '#8e7a58', transparent: true, opacity: 0.45, depthWrite: false }));
    rut.rotation.set(-Math.PI / 2, 0, 1.25); rut.position.set(-6, H(-6, 44) + 0.03, 44); S.add(rut);
    const rut2 = rut.clone(); rut2.position.x -= 2; rut2.position.z += 0.8; S.add(rut2);
    this.net = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4, 6, 6), new THREE.MeshBasicMaterial({ color: '#d1c7a4', wireframe: true, transparent: true, opacity: 0.7 }));
    this.net.rotation.x = -Math.PI / 2 + 0.2; this.net.position.set(STUCK[1].x, H(STUCK[1].x, STUCK[1].z) + 0.12, STUCK[1].z); S.add(this.net);
    progress(0.4);

    // the turtle
    const tOpts = { groundY: 0, roughness: 0.48, clearcoat: hi ? 0.5 : 0.25, material: m => addRim(m, '#e8f3ff', 0.55) };
    const A = await instance('tartaruga_verde', { ...tOpts, length: 0.5 });
    const rig = autoRig(A.root, turtleRig);
    A.root.traverse(o => { if (o.isMesh) o.castShadow = true; });
    const pobj = new THREE.Group(), holder = new THREE.Group(); holder.add(A.obj); pobj.add(holder); S.add(pobj);
    this.player = { obj: pobj, holder, bones: rig.bones, pos: V(), vel: V(), yaw: Math.PI, pitch: 0, roll: 0, ph: 0, hp: 1, energy: 1, air: 1, breath: 1, size: 1,
      surge: 0, cool: 1, strokeK: 0, slow: 0, dive: 0, tumble: 0, up: V(0, 1, 0), dig: 0 };

    // siblings
    this.sibs = [];
    for (let i = 0; i < 6; i++) {
      const s = await instance('tartaruga_verde', { ...tOpts, length: 0.46, shadow: hi });
      const r = autoRig(s.root, turtleRig);
      const o = new THREE.Group(); o.add(s.obj); S.add(o);
      this.sibs.push({ obj: o, bones: r.bones, pos: V(), yaw: Math.PI, ph: Math.random() * 6, speed: 1.0 + Math.random() * 0.5, state: 'off', t: 0, kind: null, flipK: 0 });
    }
    progress(0.5);

    // ghost crabs
    this.crabs = [];
    for (let i = 0; i < BURROWS.length; i++) {
      const c = await instance('caranguejo_amarelo', { length: 0.62, groundY: 0, roughness: 0.6, clearcoat: 0.3, shadow: hi, material: m => { m.color.lerp(new THREE.Color('#e6d7b4'), 0.65); addRim(m, '#ffffff', 0.25); } });
      S.add(c.obj); c.obj.visible = false;
      const [x, z] = BURROWS[i];
      this.crabs.push({ obj: c.obj, home: V(x, 0, z), pos: V(x, 0, z), vel: V(), mode: 'in', t: 0, cd: 0, face: 0, peek: 0 });
    }
    progress(0.56);

    // terns, with wings of their own
    this.terns = [];
    const wingGeo = wingGeometry();
    const wingMat = new THREE.MeshStandardMaterial({ color: '#e8ebee', roughness: 0.7, side: THREE.DoubleSide });
    const tipMat = new THREE.MeshStandardMaterial({ color: '#2b2d33', roughness: 0.7, side: THREE.DoubleSide });
    for (let i = 0; i < 2; i++) {
      const b = await instance('garajau_real', { length: 0.95, roughness: 0.6, clearcoat: 0.2, shadow: false, material: m => addRim(m, '#ffffff', 0.25) });
      const g = new THREE.Group(); g.add(b.obj);
      const wings = [1, -1].map(s => {
        const w = new THREE.Group(); const m = new THREE.Mesh(wingGeo, wingMat); m.scale.x = s;
        const tip = new THREE.Mesh(wingGeo, tipMat); tip.scale.set(s * 0.4, 1, 0.6); tip.position.x = s * 0.8; tip.position.z = 0.05; m.add(tip);
        w.add(m); w.position.set(s * 0.05, 0.16, -0.06); g.add(w); return w;
      });
      S.add(g); g.visible = false;
      this.terns.push({ obj: g, wings, pos: V(), a: i * 3.1, mode: 'circle', t: 0, flap: Math.random() * 6, target: V(), from: V() });
    }
    // the shadow it throws on the sand before it dives
    const sh = birdShape();
    this.shadow = new THREE.Mesh(new THREE.ShapeGeometry(sh), new THREE.MeshBasicMaterial({ color: '#05070c', transparent: true, opacity: 0, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.renderOrder = 2; S.add(this.shadow);
    progress(0.62);

    // sargassum: little floating clumps past the breakers and one big raft
    const sargMat = addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }), 0.05, 1.1, 0.3);
    const sargGeo = sargassumGeometry(1), bigGeo = sargassumGeometry(4.5);
    this.clumps = [];
    const clumpAt = [[-8, -54], [9, -60], [-2, -68], [12, -76], [-10, -80], [3, -86], [-14, -64], [16, -90], [-6, -95], [8, -102], [-3, -110], [14, -108]];
    clumpAt.forEach(([x, z]) => { const m = new THREE.Mesh(sargGeo, sargMat); m.position.set(x, 0, z); m.rotation.y = R() * 6; S.add(m); this.clumps.push({ m, x, z, r: 2.2, ch: 1 }); });
    this.mat = new THREE.Mesh(bigGeo, sargMat); this.mat.position.set(MAT.x, 0, MAT.z); S.add(this.mat);
    // patches out at sea for the crossing
    const seaAt = [[-6, -146], [-22, -168], [4, -196], [20, -222], [30, -248], [12, -276], [-10, -302], [-2, -322], [-20, -238]];
    seaAt.forEach(([x, z]) => { const m = new THREE.Mesh(sargassumGeometry(2.2), sargMat); m.position.set(x, 0, z); m.rotation.y = R() * 6; m.visible = false; S.add(m); this.clumps.push({ m, x, z, r: 3.6, ch: 2 }); });
    progress(0.68);

    // jacks hunting past the surf line
    this.jacks = [];
    for (let i = 0; i < 4; i++) {
      const f = await instance('Fish2', { smooth: true, roughness: 0.35, clearcoat: 0.6, length: 1.25, shadow: false, material: m => addRim(m, '#dff4ff', 0.4) });
      f.actions.Swim?.play(); f.mixer.update(Math.random());
      S.add(f.obj); f.obj.visible = false;
      const home = V(-12 + i * 8, -1.2, -55 - i * 14);
      this.jacks.push({ ...f, home, pos: home.clone(), vel: V(), mode: 'patrol', t: Math.random() * 6, cd: 0, yaw: 0 });
    }
    // the tiger shark of the open water
    const sk = await instance('Shark', { smooth: true, roughness: 0.5, clearcoat: 0.4, length: 4.2, material: m => addRim(m, '#cfe9ff', 0.3) });
    sk.actions.Swim?.play(); S.add(sk.obj); sk.obj.visible = false;
    this.shark = { ...sk, pos: V(), vel: V(0, 0, -1), mode: 'off', t: 0, aware: 0, yaw: 0, dodged: 0, wp: 0 };
    progress(0.78);

    // food and the thing that looks like food
    const jellyMat = jellyMaterial();
    this.jellyMat = jellyMat;
    const bell = jellyGeometry();
    const bagMat = new THREE.MeshStandardMaterial({ color: '#eef2f4', roughness: 0.35, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
    this.bagMat = bagMat;
    const bagGeo = bagGeometry();
    this.food = [];
    const R2 = rng(31);
    for (let i = 0; i < (hi ? 40 : 30); i++) {
      const z = -135 - R2() * 205, x = -30 + R2() * 60 + Math.sin(z * 0.02) * 10, y = -3 - R2() * 16;
      const bag = i % 3 === 2;
      const m = new THREE.Mesh(bag ? bagGeo : bell, bag ? bagMat : jellyMat);
      m.scale.setScalar(bag ? 0.9 : 0.55 + R2() * 0.3); m.position.set(x, y, z); m.visible = false; S.add(m);
      this.food.push({ m, base: V(x, y, z), bag, alive: true, seed: R2() * 10 });
    }

    // field nodes: where the line in the earth tilts, a ring you can only feel
    const nodeMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uTime: shared.uTime, uA: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform float uTime, uA; varying vec2 vUv; void main(){ float s = 0.5 + 0.5*sin(vUv.x*40.0 - uTime*3.0); float e = smoothstep(0.0, 0.5, vUv.y) * smoothstep(1.0, 0.5, vUv.y); vec3 c = mix(vec3(0.95,0.82,0.55), vec3(1.0,0.95,0.85), s); float a = e * (0.35 + 0.65*s) * uA; gl_FragColor = vec4(c*a, a); }`,
    });
    this.nodes = MARKS.map(p => {
      const g = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.12, 8, 64), nodeMat.clone()); ring.material.uniforms.uTime = shared.uTime; g.add(ring);
      const ring2 = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.05, 6, 64), ring.material); g.add(ring2);
      g.position.copy(p); g.visible = false; S.add(g);
      return { g, ring, ring2, p, hit: false };
    });
    // the field itself, as streaks that run toward the next node
    const nS = 90;
    this.streakN = nS;
    this.streakPos = new Float32Array(nS * 6);
    this.streakSeed = Array.from({ length: nS }, () => ({ p: V(), life: Math.random(), spd: 0.6 + Math.random() * 0.6 }));
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(this.streakPos, 3));
    this.streaks = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: '#f1dca8', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.streaks.frustumCulled = false; S.add(this.streaks);
    this.rays = godRays(hi ? 34 : 16, { x0: -60, x1: 60, z0: -360, z1: -110 }, SEA); this.rays.visible = false; S.add(this.rays);
    progress(0.86);

    // particles
    this.sandFx = new Bursts(400, '#d8c49c', false); this.sandFx.gravity = 7; S.add(this.sandFx.points);
    this.spray = new Bursts(500, '#f4f8f8', false); this.spray.gravity = 9; S.add(this.spray.points);
    this.bubbles = new Bursts(400, '#e8fbff', true); S.add(this.bubbles.points);
    this.glow = new Bursts(300, '#ffe1a8', true); S.add(this.glow.points);
    this.motes = new Motes(hi ? 220 : 110, 30, '#e8f0ff', 0.05); S.add(this.motes.points);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color: '#fff2d0', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2; S.add(this.ring);
    this.spark = new Spark(S, { color: '#ffe2b0' });
    if (this.spark.light) { this.spark.light.intensity = 7; this.spark.light.distance = 14; }
    this.camLook = V(); this.camYaw = 0; this.camPitch = 0;
    this.camera.far = 1200; this.camera.updateProjectionMatrix();
    progress(1);
  }

  abilityList() {
    const a = [{ id: 'stroke', key: 'Space', name: 'Stroke' }];
    if (this.chapter === 0) a.push({ id: 'help', key: 'E', name: 'Help' });
    if (this.chapter >= 1) a.push({ id: 'dive', key: 'C', name: 'Dive' });
    if (this.chapter >= 2) a.push({ id: 'sense', key: 'Q', name: 'Sense' });
    return a;
  }
  later(sec, fn) { this.timers.push({ t: sec, fn, ch: this.chapter }); }
  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  // ---------- light ----------
  setMood(kind) {
    this.mood = kind;
    const cfg = {
      night: { sun: [0.15, 0.34, -1], light: [-0.5, 0.6, 0.45], col: '#aebfff', int: 1.0, hemi: ['#5a6ca2', '#2b2a33', 0.62], fog: ['#141c33', 25, 190], zen: '#070d22', hor: '#2c3a62', exp: 1.0, sh: '#24637a', dp: '#0c2338', sky: '#2d3d66', sc: '#dfe8ff' },
      dawn: { sun: [0.3, 0.13, -1], light: [0.7, 0.35, -0.5], col: '#ffbf8e', int: 2.1, hemi: ['#c8b6cc', '#5a4a40', 0.95], fog: ['#d9b4a2', 70, 320], zen: '#5b7db0', hor: '#f2c29c', exp: 1.0, sh: '#3fa59d', dp: '#14506e', sky: '#8fa6c4', sc: '#fff0d8' },
      sea: { sun: [0.25, 0.9, -0.3], col: '#fff0d0', int: 2.6, hemi: ['#a8ecf0', '#123a48', 0.9], fog: ['#cfe2e4', 60, 400], zen: '#4d97c2', hor: '#e4eee9', exp: 1.0, sh: '#2f9aa8', dp: '#135a72', sky: '#cfe6e4', sc: '#ffffff' },
    }[kind];
    this.sunDir = V(...cfg.sun).normalize();
    // where the light comes from on the ground; the moon sits over the sea, but lighting
    // the beach from straight ahead would leave everything you look at in silhouette
    this.lightDir = V(...(cfg.light || cfg.sun)).normalize();
    this.sun.color.set(cfg.col); this.sun.intensity = cfg.int; this.sunBase = cfg.int;
    this.hemi.color.set(cfg.hemi[0]); this.hemi.groundColor.set(cfg.hemi[1]); this.hemi.intensity = cfg.hemi[2]; this.hemiBase = cfg.hemi[2];
    this.fogLin.color.set(cfg.fog[0]); this.fogLin.near = cfg.fog[1]; this.fogLin.far = cfg.fog[2];
    const su = this.sky.material.uniforms; su.uZen.value.set(cfg.zen); su.uHor.value.set(cfg.hor); su.uSun.value.copy(this.sunDir);
    const ou = this.ocean.material.uniforms; ou.uShallow.value.set(cfg.sh); ou.uDeep.value.set(cfg.dp); ou.uSky.value.set(cfg.sky); ou.uHor.value.set(cfg.hor); ou.uSunDir.value.copy(this.sunDir); ou.uSunCol.value.set(cfg.sc);
    this.engine.renderer.toneMappingExposure = cfg.exp;
    this.stars.visible = kind === 'night';
    this.hotel.visible = kind === 'night';
    audio.night = kind === 'night';
    this.motes.mat.uniforms.uColor.value.set(kind === 'night' ? '#cfdcff' : '#fff4dc');
  }

  // what the camera is in: open air over the beach, or the water of the crossing
  setWorld(under) {
    this.scene.fog = under ? this.fogExp : this.fogLin;
    this.sky.visible = !under; this.dome.visible = under;
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    this.timers = [];
    const P = this.player;
    Object.assign(P, { hp: 1, energy: 1, air: 1, breath: 1, surge: 0, cool: 1, strokeK: 0, slow: 0, dive: 0, tumble: 0, dig: 0, size: 1, pitch: 0, roll: 0 });
    P.vel.set(0, 0, 0);
    this.state = 'cine';
    ui.hud.clear(); ui.hud.meter2(null);
    this.crests = []; this.waveT = 2; this.setIdx = 0; this.inSet = 0;
    this.helped = 0; this.dodges = 0; this.lastHide = null; this.cleanDives = 0; this.strokes = 0;
    this.sibs.forEach(s => { s.state = 'off'; s.obj.visible = false; });
    this.crabs.forEach(c => { c.mode = 'in'; c.obj.visible = false; c.pos.copy(c.home); c.cd = 0; c.peek = 0; });
    this.terns.forEach(b => { b.obj.visible = false; b.mode = 'circle'; b.t = 0; });
    this.shadow.material.opacity = 0; this.diveT = 9;
    this.jacks.forEach(j => { j.obj.visible = false; j.pos.copy(j.home); j.mode = 'patrol'; j.cd = 0; });
    Object.assign(this.shark, { mode: 'off', aware: 0, dodged: 0, t: 0 }); this.shark.obj.visible = false;
    this.food.forEach(f => { f.alive = true; f.m.visible = chapter === 2; f.m.position.copy(f.base); });
    this.nodes.forEach(n => { n.hit = false; n.g.visible = false; });
    this.nodeIdx = 0; this.eaten = 0; this.sense = 0;
    this.clumps.forEach(c => c.m.visible = c.ch === chapter);
    this.mat.visible = chapter < 2;
    this.ocean.visible = chapter < 2;
    this.uwSurface.visible = chapter === 2; this.rays.visible = chapter === 2;
    this.sand.visible = true; this.floor.visible = true;
    this.engine.grade.uniforms.uSat.value = meta.grade.sat;
    P.holder.scale.setScalar(1);
    this.setWorld(false);
    if (chapter === 0) {
      this.setMood('night');
      P.pos.set(NEST.x, H(NEST.x, NEST.z) - 0.25, NEST.z); P.yaw = Math.PI * 0; this.camYaw = 0; P.dig = 1;
      this.sibs.forEach((s, i) => {
        const st = STUCK[i - 3];
        s.kind = st ? st.kind : null; s.flipK = st?.kind === 'flip' ? 1 : 0;
        if (st) { s.pos.set(st.x, 0, st.z); s.state = 'stuck'; s.yaw = st.kind === 'lights' ? 0.3 : Math.PI - 0.2; s.wrong = st.kind === 'lights'; }
        else { const a = i * 2.1; s.pos.set(NEST.x + Math.cos(a) * 0.7, 0, NEST.z + Math.sin(a) * 0.7); s.state = 'nest'; s.t = 1.5 + i * 0.9; s.yaw = 0; }
        s.obj.visible = true; s.obj.position.set(s.pos.x, H(s.pos.x, s.pos.z) - (s.state === 'nest' ? 0.3 : 0), s.pos.z);
      });
      this.net.visible = true;
      this.terns.forEach(b => b.obj.visible = true);
      this.spark.place(V(0, H(0, 55) + 1.6, 55));
      this.digs = 0;
      ui.hud.chapter('I · The Run');
      await ui.card('I', 'The Run', 'Night, and the sand is finally cool. Dig out, then run for the sea. Everything on this beach is hungry.');
      ui.hud.obj('Dig your way out of the nest');
      this.prompt('Press <kbd>Space</kbd> to push up through the sand', 7000);
      this.state = 'dig';
      ui.hud.abilities(this.abilityList());
      this.updateHud();
      return;
    } else if (chapter === 1) {
      this.setMood('dawn');
      P.pos.set(0, 0, -3); P.yaw = 0; this.camYaw = 0;
      this.spark.place(V(MAT.x, 1.6, -24));
      this.net.visible = false;
      ui.hud.chapter('II · The Surf');
      await ui.card('II', 'The Surf', 'Dawn. The sea throws you back with every wave. Go under the breakers, not through them.');
      ui.hud.alert('You can dive now', false, 2400); audio.chime(587);
      ui.hud.obj('Swim out past the breakers to the sargassum');
      this.prompt('Hold <kbd>C</kbd> just as a wave breaks over you · <kbd>Space</kbd> on the beat to swim hard', 8000);
      this.waveT = 2.5;
    } else {
      this.setMood('sea');
      this.setWorld(true);
      P.pos.set(MAT.x, -2.5, MAT.z - 6); P.yaw = 0; this.camYaw = 0; this.camPitch = -0.1; P.size = 1.4;
      P.holder.scale.setScalar(1.6);
      this.ocean.visible = false;
      this.spark.place(V(MAT.x, -2, MAT.z - 14));
      this.net.visible = false;
      ui.hud.chapter('III · Open Ocean');
      await ui.card('III', 'Open Ocean', 'Months on the raft. Now the sea is wide and blue in every direction, but there is a line in the earth you can feel.');
      ui.hud.alert('You learned to sense the field', false, 2400); audio.chime(523);
      ui.hud.obj('Follow the field to the first node');
      this.prompt('Hold <kbd>Q</kbd> to feel the field · surface to breathe · jellies are food, plastic is not', 8000);
    }
    P.pos.y = chapter === 2 ? P.pos.y : this.waveH(P.pos.x, P.pos.z).h;
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  updateHud() {
    const P = this.player;
    if (this.chapter === 0) ui.hud.ticks(clamp(Math.floor((NEST.z - P.pos.z) / NEST.z * 6), 0, 6), 6);
    else if (this.chapter === 1) ui.hud.ticks(clamp(Math.floor(-P.pos.z / -MAT.z * 6), 0, 6), 6);
    else ui.hud.ticks(this.nodeIdx, 3);
  }

  // ---------- waves ----------
  spawnWave() {
    // waves come in sets of three, each set a little bigger than the last
    const ch = this.chapter;
    const a0 = ch === 1 ? [0.9, 1.15, 1.35][this.setIdx % 3] + this.inSet * 0.12 : 0.55 + Math.random() * 0.2;
    this.crests.push({ z: -78, a0, A: 0, brk: 0, seed: Math.random() * 6, passed: false });
    if (this.crests.length > 6) this.crests.shift();
    this.inSet++;
    if (this.inSet >= 3) { this.inSet = 0; this.setIdx++; this.waveT = ch === 1 ? 6.5 : 5; } else this.waveT = ch === 1 ? 3.6 : 4.5;
  }
  wavesUpdate(dt) {
    if (this.chapter > 1) return;
    this.waveT -= dt; if (this.waveT <= 0) this.spawnWave();
    for (const c of this.crests) {
      c.z += 6.2 * dt;
      const shoal = sstep(-78, -36, c.z);
      c.A = c.a0 * (0.45 + 0.75 * shoal) * sstep(2, -16, c.z);
      c.brk = sstep(-42, -32, c.z) * sstep(1, -4, c.z);
    }
    this.crests = this.crests.filter(c => c.z < 2);
    const u = this.ocean.material.uniforms.uCrest.value;
    for (let i = 0; i < 6; i++) { const c = this.crests[i]; if (c) u[i].set(c.z, c.A, c.brk); else u[i].set(-999, 0, 0); }
    u.forEach((v, i) => { const c = this.crests[i]; if (c) v.w = c.seed; });
    // white water thrown off the lip of a breaking crest, near where you are
    const P = this.player;
    for (const c of this.crests) {
      if (c.brk < 0.5 || c.A < 0.4 || Math.abs(c.z - P.pos.z) > 35) continue;
      for (let i = 0; i < 2; i++) {
        const x = P.pos.x + (Math.random() - 0.5) * 40;
        const bend = Math.sin(x * 0.04 + c.seed) * 1.2 + Math.sin(x * 0.011 + c.seed * 2) * 2.5;
        this.spray.emit(V(x, c.A * 0.9, c.z + bend + 0.4), 1, 1.6, 0.9, 0.16 + c.A * 0.12, undefined, 0.6, V(0, 1.4, 1.8));
      }
    }
  }
  // same sum as the ocean shader
  waveH(x, z) {
    const t = shared.uTime.value;
    let h = Math.sin(z * 0.21 + t * 1.1 + Math.sin(x * 0.05) * 1.5) * 0.12 + Math.sin(x * 0.13 + z * 0.07 - t * 0.8) * 0.07;
    let foam = 0, front = null;
    for (const c of this.crests) {
      const bend = Math.sin(x * 0.04 + c.seed) * 1.2 + Math.sin(x * 0.011 + c.seed * 2) * 2.5;
      const dz = z - (c.z + bend);
      const prof = dz > 0 ? Math.exp(-dz * dz / lerp(6, 0.9, c.brk)) : Math.exp(-dz * dz / 14);
      h += c.A * prof;
      foam += c.brk * sstep(-5, 0, dz) * sstep(1.4, 0, dz) * c.A;
      if (c.brk > 0.4 && c.A > 0.45 && dz > -1.2 && dz < 2.5) front = { c, dz };
    }
    const d = SEA - H(x, z);
    h *= sstep(-0.2, 0.7, d);
    return { h, foam, front };
  }

  // ---------- the beat ----------
  // a stroke lands best once the flippers have come forward again, about
  // every 0.75 seconds; too early and you flounder
  beat(dt) {
    const P = this.player;
    const was = P.cool;
    P.cool += dt;
    const win0 = 0.55, win1 = 0.95;
    if (was < win0 && P.cool >= win0) audio.hover();
    const inWin = P.cool >= win0 && P.cool <= win1;
    ui.hud.ability('stroke', clamp(P.cool / win0, 0, 1), inWin);
    this._inWin = inWin;
  }
  stroke(power, dir) {
    const P = this.player;
    const win0 = 0.55, win1 = 0.95;
    let q;
    if (P.cool < win0) { q = 'early'; P.surge += power * 0.15; P.slow = 0.35; this.breakCombo(); this.pop(P.pos.clone().add(V(0, 0.6, 0)), 'off beat'); audio.thud(); }
    else if (P.cool <= win1) {
      q = 'perfect'; P.surge += power; this.strokes++;
      if (this.strokes % 8 === 0) { this.score += 40; this.hudScore(); }
      this.ring.material.opacity = 0.5; this.ringT = 0;
    } else { q = 'late'; P.surge += power * 0.6; }
    P.surge = Math.min(P.surge, power * 1.35);
    P.cool = 0; P.strokeK = 1;
    return q;
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    for (const tm of this.timers) { tm.t -= dt; if (tm.t <= 0 && tm.ch === this.chapter) tm.fn(); }
    this.timers = this.timers.filter(tm => tm.t > 0 && tm.ch === this.chapter);
    this.ocean.material.uniforms.uTime.value = t;
    this.wavesUpdate(dt);
    if (this.state === 'dig') this.digUpdate(dt, t);
    if (this.state === 'play') { if (this.chapter === 2) this.swimControl(dt, t); else this.control(dt, t); }
    if (['play', 'cine', 'dig', 'final'].includes(this.state)) this.simulate(dt, t);
    if (this.state === 'attract') this.attract(dt, t); else this.updateCamera(dt);
    if (this.chapter === 0) { this.sibsUpdate(dt, t); this.crabsUpdate(dt, t); this.ternsUpdate(dt, t); }
    if (this.chapter === 1) this.jacksUpdate(dt, t);
    if (this.chapter === 2) { this.seaUpdate(dt, t); this.sharkUpdate(dt, t); }
    this.clumps.forEach(c => { if (c.m.visible) { c.m.position.y = this.chapter === 2 ? SEA - 0.1 : this.waveH(c.x, c.z).h - 0.05; } });
    if (this.mat.visible) this.mat.position.y = this.waveH(MAT.x, MAT.z).h - 0.05;
    this.spark.update(dt);
    this.sandFx.update(dt, 0, 2.4); this.spray.update(dt, 0, 1.4); this.bubbles.update(dt, 1.6, 1.4); this.glow.update(dt, 0.6, 1.2);
    this.motes.update(this.camera);
    if (this.ringT !== undefined && this.ringT < 1) {
      this.ringT += dt / 0.5; const P = this.player;
      this.ring.position.set(P.pos.x, (this.chapter === 0 ? H(P.pos.x, P.pos.z) : P.pos.y) + 0.06, P.pos.z);
      this.ring.scale.setScalar(0.3 + ease.out(this.ringT) * 1.6 * P.size); this.ring.material.opacity = (1 - this.ringT) * 0.45;
    } else this.ring.material.opacity = 0;
    const P = this.player;
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).addScaledVector(this.lightDir, 80); }
    else { this.sun.target.position.set(0, 0, 0); this.sun.position.copy(this.lightDir).multiplyScalar(100); }
    this.sky.position.copy(this.camera.position); this.dome.position.copy(this.camera.position); this.stars.position.copy(this.camera.position);
    const u = this.engine.grade.uniforms;
    u.uHurt.value = damp(u.uHurt.value, 0, 3, dt);
    const pp = P.pos.clone().add(V(0, 0.2, 0)).project(this.camera);
    u.uFocus.value = damp(u.uFocus.value, clamp(pp.y * 0.5 + 0.5, 0.25, 0.75), 6, dt);
    if (this.chapter === 2) this.atmosphere(dt);
    else audio.surfUnder(this.camera.position.y < this.waveH(this.camera.position.x, this.camera.position.z).h ? 1 : 0);
  }

  // the nest: a few shoves through the sand, and your brothers and sisters come up around you
  digUpdate(dt, t) {
    const P = this.player;
    if (input.hit('Space') || input.hit('KeyW')) {
      this.digs++;
      audio.dig(); this.shake(0.12);
      this.sandFx.emit(V(P.pos.x, H(P.pos.x, P.pos.z) + 0.1, P.pos.z), 14, 2.4, 0.8, 0.22);
      P.strokeK = 1;
      if (this.digs >= 6) {
        this.state = 'play';
        P.dig = 0;
        audio.swell(); this.addScore(300, P.pos.clone().add(V(0, 0.6, 0)), 'out');
        this.sandFx.emit(V(P.pos.x, H(P.pos.x, P.pos.z) + 0.15, P.pos.z), 40, 3.4, 1, 0.26);
        ui.hud.obj('Reach the sea · siblings helped 0/3');
        this.prompt('Hold <kbd>W</kbd> to crawl · tap <kbd>Space</kbd> on the beat for a power stroke · the sea is the bright line', 8000);
        this.later(14, () => this.prompt('Three of your siblings are in trouble on the way down. Crawl up to one and press <kbd>E</kbd>', 6000));
      }
    }
    P.dig = Math.max(0, 1 - this.digs / 6);
  }

  control(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.4, 0.8);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 2.0 * dt;
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const dir = V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    this.beat(dt);
    const water = this.chapter === 1;
    if (input.hit('Space') && P.tumble <= 0) {
      const q = this.stroke(water ? 2.1 : 2.2, dir);
      if (water) { this.spray.emit(P.pos.clone().add(V(0, 0.1, 0)), q === 'perfect' ? 14 : 6, 2.6, 0.6, 0.18); audio.splash(); }
      else { this.sandFx.emit(P.pos.clone().add(V(0, 0.05, 0)).addScaledVector(dir, -0.25), q === 'perfect' ? 12 : 5, 2.2, 0.6, 0.18, undefined, 0.6, dir.clone().multiplyScalar(-2).add(V(0, 1.5, 0))); audio.dig(); }
    }
    P.surge *= Math.exp(-(water ? 1.6 : 2.3) * dt);
    P.slow = Math.max(0, P.slow - dt);
    const base = (water ? 1.25 : 0.95) * (P.slow > 0 ? 0.4 : 1) * (water ? 1 - P.dive * 0.3 : 1);
    const speed = fwd > 0 ? base * fwd + P.surge : fwd < 0 ? base * 0.4 * fwd : P.surge * 0.8;
    const want = dir.clone().multiplyScalar(speed);
    if (P.tumble > 0) { P.tumble -= dt; want.set(0, 0, 6 * P.tumble); }
    P.vel.x = damp(P.vel.x, want.x, P.tumble > 0 ? 3 : 8, dt); P.vel.z = damp(P.vel.z, want.z, P.tumble > 0 ? 3 : 8, dt);
    this._fwd = fwd;
    // diving under a wave
    if (water) {
      const wantDive = input.down('KeyC') && P.breath > 0.02 && P.tumble <= 0;
      if (wantDive && P.dive < 0.05 && input.hit('KeyC')) { this.bubbles.emit(P.pos.clone(), 10, 1.6, 0.8, 0.2); audio.bubble(0.08); }
      P.dive = clamp(P.dive + (wantDive ? 4 : -2.6) * dt, 0, 1);
      P.breath = clamp(P.breath + (P.dive > 0.5 ? -dt / 2.6 : dt * 0.7), 0, 1);
      ui.hud.ability('dive', P.breath, P.dive > 0.5);
      ui.hud.meter2(P.breath < 0.99 ? P.breath : null, 'Breath');
    }
    // helping a sibling
    if (this.chapter === 0) {
      const s = this.sibs.find(s => s.state === 'stuck' && Math.hypot(s.pos.x - P.pos.x, s.pos.z - P.pos.z) < 1.3);
      if (s) {
        this.prompt(s.kind === 'flip' ? '<kbd>E</kbd> flip your sister back over' : s.kind === 'net' ? '<kbd>E</kbd> pull your brother out of the net' : '<kbd>E</kbd> turn your brother toward the sea');
        this._nearSib = true;
        if (input.hit('KeyE')) this.helpSib(s);
      } else if (this._nearSib) { this._nearSib = false; ui.hud.prompt(null); }
    }
    // the lights pull the wrong way
    if (this.chapter === 0 && P.vel.z > 0.6) { this._wrongT = (this._wrongT || 0) + dt; if (this._wrongT > 2.2 && !this._lightsMsg) { this._lightsMsg = true; ui.hud.toast('Those lights are not the sea. Turn toward the bright line on the water.', 3000); } }
    else this._wrongT = 0;
  }

  helpSib(s) {
    s.state = 'freed'; s.t = 0;
    this.helped++;
    audio.chime(659 + this.helped * 60);
    this.addScore(400, s.pos.clone().add(V(0, 0.8, 0)), s.kind === 'flip' ? 'righted' : s.kind === 'net' ? 'freed' : 'turned');
    this.glow.emit(V(s.pos.x, H(s.pos.x, s.pos.z) + 0.3, s.pos.z), 20, 1.6, 1, 0.25);
    if (s.kind === 'net') { this.net.visible = false; }
    ui.hud.obj(`Reach the sea · siblings helped ${this.helped}/3`);
    ui.hud.prompt(null);
  }

  simulate(dt, t) {
    const P = this.player;
    if (this.chapter === 2) return this.swimSim(dt, t);
    P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
    const sp = Math.hypot(P.vel.x, P.vel.z);
    if (this.chapter === 0) {
      // logs block, wrack hides
      for (const c of this.cover) {
        if (!c.log) continue;
        const ax = Math.cos(c.log.a), az = -Math.sin(c.log.a);
        const dx = P.pos.x - c.x, dz = P.pos.z - c.z;
        const along = clamp(dx * ax + dz * az, -c.log.len, c.log.len);
        const qx = c.x + ax * along, qz = c.z + az * along, d = Math.hypot(P.pos.x - qx, P.pos.z - qz), r = 0.48;
        if (d < r && d > 1e-4) { P.pos.x = qx + (P.pos.x - qx) / d * r; P.pos.z = qz + (P.pos.z - qz) / d * r; }
      }
      P.pos.x = clamp(P.pos.x, -40, 40); P.pos.z = Math.min(P.pos.z, 76);
      const g = H(P.pos.x, P.pos.z);
      P.pos.y = this.state === 'dig' ? g - 0.25 * P.dig : g;
      const e = 0.3, gx = (H(P.pos.x + e, P.pos.z) - H(P.pos.x - e, P.pos.z)) / (2 * e), gz = (H(P.pos.x, P.pos.z + e) - H(P.pos.x, P.pos.z - e)) / (2 * e);
      P.up.lerp(V(-gx, 1, -gz).normalize(), 1 - Math.exp(-10 * dt)).normalize();
      if (sp > 0.2) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 9, dt);
      // little flipper tracks
      if (sp > 0.6 && Math.random() < dt * 6) this.sandFx.emit(P.pos.clone().add(V(0, 0.03, 0)), 1, 0.6, 0.4, 0.12);
      if (this.state === 'play' && P.pos.z < 0.3 && this.waveH(P.pos.x, P.pos.z).h > H(P.pos.x, P.pos.z) - 0.05) this.reachSea();
    } else {
      // on the water
      const w = this.waveH(P.pos.x, P.pos.z);
      if (this.state === 'play' && w.front) this.waveHit(w.front);
      // the backwash runs toward the beach all through the surf zone
      if (this.state === 'play') P.pos.z += 0.75 * sstep(-50, -20, P.pos.z) * dt;
      // a passing crest lifts you and pushes you shoreward a little
      if (w.front && P.dive < 0.5) P.vel.z += w.front.c.A * 2.5 * dt;
      P.pos.x = clamp(P.pos.x, -40, 40); P.pos.z = clamp(P.pos.z, MAT.z - 4, 0.5);
      const floor = H(P.pos.x, P.pos.z) + 0.12;
      P.pos.y = Math.max(floor, w.h - 0.06 - P.dive * 1.5);
      const e = 0.5, w1 = this.waveH(P.pos.x, P.pos.z - e).h, w2 = this.waveH(P.pos.x, P.pos.z + e).h;
      P.up.lerp(V(0, 1, (w1 - w2) * 0.6).normalize(), 1 - Math.exp(-6 * dt)).normalize();
      if (sp > 0.3 && P.tumble <= 0) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 6, dt);
      if (P.tumble > 0) P.roll += dt * 9; else P.roll = damp(P.roll % (Math.PI * 2), 0, 6, dt);
      if (P.dive > 0.5 && Math.random() < dt * 8) this.bubbles.emit(P.pos.clone(), 1, 0.6, 0.8, 0.12);
      if (sp > 2 && P.dive < 0.3 && Math.random() < dt * 10) this.spray.emit(P.pos.clone().add(V(0, 0.05, 0)), 1, 1, 0.4, 0.12);
      if (this.state === 'play') {
        this.clumpHidden = this.clumps.some(c => c.ch === 1 && Math.hypot(c.x - P.pos.x, c.z - P.pos.z) < c.r);
        if (P.pos.z < MAT.z + 5 && Math.abs(P.pos.x - MAT.x) < 15) this.reachMat();
      }
    }
    this.pose(dt, t, sp);
    if (this.state !== 'play') return;
    P.hp = Math.min(1, P.hp + dt * 0.012);
    ui.hud.vital(P.hp, 'Vitality');
    this.updateHud();
    if (P.hp <= 0) return this.chapter === 0 ? this.onFail?.('The beach got you. Hide under the wrack when a shadow falls, and keep away from the burrows.', 'Taken') : this.onFail?.('The surf beat you back. Dive under each wave just as it breaks, and stay away from the jacks.', 'Lost');
  }

  pose(dt, t, sp) {
    const P = this.player;
    P.strokeK = Math.max(0, P.strokeK - dt * 2.6);
    const water = this.chapter >= 1;
    P.ph += (water ? 2.2 + sp * 1.3 : sp * 7 + (this.state === 'dig' ? 0 : 0)) * dt;
    turtlePose(P.bones, t, { ph: P.ph, crawl: water ? 0 : clamp(sp / 1.6, 0, 1) + P.dig * 0.6, swim: water ? clamp(0.4 + sp / 4, 0, 1) : 0, stroke: P.strokeK, look: water ? -0.15 : 0.1, pitch: this.chapter === 2 ? 0 : 0 });
    const fwd = V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    if (this.chapter === 2) {
      fwd.set(-Math.sin(P.yaw) * Math.cos(P.pitch), Math.sin(P.pitch), -Math.cos(P.yaw) * Math.cos(P.pitch));
      const right = V().crossVectors(fwd, V(0, 1, 0)).normalize(), up = V().crossVectors(right, fwd).normalize();
      P.obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, fwd.clone().negate()));
      P.obj.rotateZ(P.roll);
    } else {
      const right = V().crossVectors(fwd, P.up).normalize();
      const f2 = V().crossVectors(P.up, right).normalize();
      P.obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, P.up, f2.negate()));
      if (P.roll) P.obj.rotateZ(P.roll);
    }
    P.obj.position.copy(P.pos);
  }

  hurt(k, from, push = 4) {
    const P = this.player;
    P.hp -= k; this.breakCombo();
    if (from) { const a = P.pos.clone().sub(from).setY(0).normalize(); P.vel.addScaledVector(a, push); }
    this.shake(0.5); this.hitstop(90);
    this.engine.grade.uniforms.uHurt.value = 0.7;
    audio.hurt();
  }

  // ---------- chapter I: the beach ----------
  sibsUpdate(dt, t) {
    for (const s of this.sibs) {
      if (!s.obj.visible) continue;
      let sp = 0;
      if (s.state === 'nest') { s.t -= dt; if (s.t <= 0 && this.state !== 'dig') { s.state = 'run'; this.sandFx.emit(V(s.pos.x, H(s.pos.x, s.pos.z), s.pos.z), 10, 2, 0.7, 0.2); } }
      else if (s.state === 'run' || s.state === 'freed') {
        // crawl downhill toward the water, wobbling
        s.t += dt;
        const target = Math.PI + Math.sin(s.t * 0.7 + s.ph) * 0.35;
        s.yaw = angleDamp(s.yaw, s.state === 'freed' && s.t < 0.8 ? s.yaw : target, 2.5, dt);
        sp = s.speed * (0.7 + 0.3 * Math.sin(s.t * 3 + s.ph));
        if (s.state === 'freed' && s.t < 0.8) sp = 0;
        s.pos.x += -Math.sin(s.yaw) * sp * dt; s.pos.z += -Math.cos(s.yaw) * sp * dt;
        if (s.pos.z < -0.5) { s.state = 'gone'; this.spray.emit(V(s.pos.x, 0.1, s.pos.z), 8, 1.6, 0.6, 0.15); }
      } else if (s.state === 'stuck' && s.kind === 'lights') {
        // heading up the beach toward the hotel, slowly
        s.t += dt; sp = 0.4; s.yaw = angleDamp(s.yaw, 0.3 + Math.sin(s.t * 0.5) * 0.2, 2, dt);
        s.pos.x += -Math.sin(s.yaw) * sp * dt; s.pos.z += -Math.cos(s.yaw) * sp * dt; s.pos.z = Math.min(s.pos.z, STUCK[2].z + 5);
      }
      if (s.state === 'gone') { s.obj.visible = false; continue; }
      s.flipK = damp(s.flipK, s.state === 'stuck' && s.kind === 'flip' ? 1 : 0, 5, dt);
      s.ph += (sp * 7 + (s.state === 'stuck' ? 6 : 0)) * dt;
      turtlePose(s.bones, t + s.ph, { ph: s.ph, crawl: s.state === 'stuck' ? 0.8 : clamp(sp / 1.2, 0, 1) });
      const y = H(s.pos.x, s.pos.z) - (s.state === 'nest' ? 0.3 : 0) + s.flipK * 0.12;
      s.obj.position.set(s.pos.x, y, s.pos.z);
      s.obj.rotation.set(0, s.yaw, s.flipK * Math.PI);
      if (s.kind === 'net' && s.state === 'stuck') s.obj.rotation.z = Math.sin(t * 6) * 0.15;
    }
  }

  crabsUpdate(dt, t) {
    const P = this.player;
    const playing = this.state === 'play';
    for (const c of this.crabs) {
      const toP = V(P.pos.x - c.pos.x, 0, P.pos.z - c.pos.z), d = toP.length();
      c.cd = Math.max(0, c.cd - dt);
      if (c.mode === 'in') {
        c.obj.visible = false;
        if (playing && d < 9 && c.cd <= 0) { c.mode = 'peek'; c.t = 0; c.obj.visible = true; audio.creak(); }
      } else if (c.mode === 'peek') {
        c.t += dt; c.peek = Math.min(1, c.t / 0.5);
        if (c.t > 0.9) { c.mode = 'chase'; c.t = 0; }
      } else if (c.mode === 'chase') {
        c.t += dt;
        const v = toP.clone().normalize().multiplyScalar(3.1);
        c.vel.lerp(v, 1 - Math.exp(-4 * dt));
        if (d < 0.55 && playing) {
          this.hurt(0.2, c.pos, 5);
          this.pop(P.pos.clone().add(V(0, 0.6, 0)), 'pinched');
          c.mode = 'home'; c.cd = 5;
        }
        if (c.t > 4 || d > 13 || P.hidden) c.mode = 'home';
        if (d > 2.5 && c.t > 1.5 && this._escaped !== c) { /* still running */ }
      } else if (c.mode === 'home') {
        const h = V(c.home.x - c.pos.x, 0, c.home.z - c.pos.z), hd = h.length();
        c.vel.lerp(h.normalize().multiplyScalar(3.4), 1 - Math.exp(-4 * dt));
        if (hd < 0.3) { c.mode = 'in'; c.cd = Math.max(c.cd, 3); c.vel.set(0, 0, 0); if (d < 5 && playing) this.addScore(150, c.pos.clone().add(V(0, 0.6, 0)), 'outran'); }
      }
      if (!c.obj.visible) continue;
      c.pos.addScaledVector(c.vel, dt);
      const sp = c.vel.length();
      // crabs run sideways, so the body faces across the way it goes
      if (sp > 0.2) c.face = angleDamp(c.face, Math.atan2(c.vel.x, c.vel.z) + Math.PI / 2, 10, dt);
      else c.face = angleDamp(c.face, Math.atan2(toP.x, toP.z) + Math.PI, 6, dt);
      const sink = c.mode === 'peek' ? (1 - c.peek) * 0.25 : 0;
      c.obj.position.set(c.pos.x, H(c.pos.x, c.pos.z) - sink + Math.abs(Math.sin(t * 30)) * 0.02 * clamp(sp, 0, 1), c.pos.z);
      c.obj.rotation.set(0, c.face, Math.sin(t * 40) * 0.05 * clamp(sp, 0, 1));
    }
  }

  ternsUpdate(dt, t) {
    const P = this.player;
    P.hidden = this.cover.some(c => !c.log && Math.hypot(c.x - P.pos.x, c.z - P.pos.z) < c.r) || this.cover.some(c => c.log && Math.hypot(c.x - P.pos.x, c.z - P.pos.z) < 1.2);
    if (this.state === 'play') this.diveT -= dt;
    for (const [i, b] of this.terns.entries()) {
      b.flap += dt * (b.mode === 'dive' ? 0 : 9);
      if (b.mode === 'circle') {
        b.a += dt * (0.35 + i * 0.08);
        const c = V(P.pos.x, 0, P.pos.z + 2);
        b.pos.set(c.x + Math.cos(b.a) * (9 + i * 4), 11 + i * 3 + Math.sin(b.a * 2) * 1.2, c.z + Math.sin(b.a) * (9 + i * 4));
        const tan = V(-Math.sin(b.a), 0, Math.cos(b.a));
        b.obj.rotation.set(0, Math.atan2(-tan.x, -tan.z) + Math.PI, -0.35);
        if (i === 0 && this.diveT <= 0 && this.state === 'play' && P.pos.z > 2) {
          b.mode = 'mark'; b.t = 0; b.target.set(P.pos.x + (Math.random() - 0.5) * 3, 0, P.pos.z - 2 + (Math.random() - 0.5) * 2);
          audio.gull(); ui.hud.alert('A shadow', true, 1200);
        }
      } else if (b.mode === 'mark') {
        // the shadow slides after you while the bird lines up overhead
        b.t += dt;
        const k = b.t / 2.6;
        const follow = b.t < 2.0 ? 2.3 : 0.4;
        b.target.x = damp(b.target.x, P.pos.x, follow, dt); b.target.z = damp(b.target.z, P.pos.z, follow, dt);
        b.pos.lerp(V(b.target.x, 9 - k * 2, b.target.z + 2), 1 - Math.exp(-3 * dt));
        b.obj.rotation.set(0.2, Math.PI, Math.sin(t * 2) * 0.1);
        this.shadow.position.set(b.target.x, H(b.target.x, b.target.z) + 0.04, b.target.z);
        this.shadow.scale.setScalar(2.4 - k * 1.2);
        this.shadow.material.opacity = Math.min(0.55, k * 0.7);
        if (b.t >= 2.6) { b.mode = 'dive'; b.t = 0; b.from.copy(b.pos); audio.whoosh(); }
      } else if (b.mode === 'dive') {
        b.t += dt;
        const k = Math.min(1, b.t / 0.35);
        const at = V(b.target.x, H(b.target.x, b.target.z) + 0.2, b.target.z);
        b.pos.lerpVectors(b.from, at, ease.io(k));
        b.obj.rotation.set(1.2, Math.PI, 0);
        if (k >= 1) {
          const d = Math.hypot(P.pos.x - b.target.x, P.pos.z - b.target.z);
          if (P.hidden) {
            // hiding pays once per stretch of beach, so sitting in one pile earns nothing
            const fresh = !this.lastHide || Math.hypot(P.pos.x - this.lastHide.x, P.pos.z - this.lastHide.z) > 5;
            if (fresh) { this.dodges++; this.addScore(350, P.pos.clone().add(V(0, 0.7, 0)), 'hidden'); audio.chime(880); }
            this.lastHide = { x: P.pos.x, z: P.pos.z };
          }
          else if (d < 1.1) { this.hurt(0.3, at, 3); this.pop(P.pos.clone().add(V(0, 0.7, 0)), 'snatched at'); }
          else if (!this.lastHide || Math.hypot(P.pos.x - this.lastHide.x, P.pos.z - this.lastHide.z) > 3) { this.dodges++; this.addScore(300, P.pos.clone().add(V(0, 0.7, 0)), 'dodged'); this.lastHide = { x: P.pos.x, z: P.pos.z }; }
          this.sandFx.emit(at, 20, 3, 0.7, 0.22);
          b.mode = 'up'; b.t = 0; this.shadow.material.opacity = 0;
          this.diveT = 7 + Math.random() * 4;
        }
      } else if (b.mode === 'up') {
        b.t += dt;
        b.pos.y += dt * 9; b.pos.z += dt * 3;
        b.obj.rotation.set(-0.6, Math.PI, 0);
        if (b.t > 1.4) { b.mode = 'circle'; b.a = Math.atan2(b.pos.z - P.pos.z - 2, b.pos.x - P.pos.x); }
      }
      if (b.mode !== 'mark') this.shadow.material.opacity = b.mode === 'dive' ? this.shadow.material.opacity : (i === 0 ? 0 : this.shadow.material.opacity);
      b.obj.position.copy(b.pos);
      const fold = b.mode === 'dive' ? 0.15 : 1;
      b.wings.forEach((w, s) => { w.scale.set(fold, 1, 1); w.rotation.z = (s ? -1 : 1) * Math.sin(b.flap) * 0.6 * fold; });
    }
  }

  async reachSea() {
    if (this.state !== 'play') return;
    this.state = 'cine';
    const P = this.player;
    audio.splash(); this.spray.emit(P.pos.clone().add(V(0, 0.1, 0)), 40, 3, 0.9, 0.22);
    this.addScore(1200, P.pos.clone().add(V(0, 0.8, 0)), 'the sea');
    if (this.helped) this.addScore(this.helped * 300, P.pos.clone().add(V(0, 1.1, 0)), `${this.helped} siblings safe`);
    ui.hud.alert('The sea', false, 1800); audio.swell();
    this.later(1.6, async () => { await ui.fade(true); this.start(1); ui.fade(false); });
  }

  // ---------- chapter II: the surf ----------
  waveHit(f) {
    const P = this.player, c = f.c;
    if (c.passed) return;
    // only judge when the front reaches you
    if (f.dz > 0.4) return;
    c.passed = true;
    if (P.dive > 0.55) {
      this.cleanDives++;
      this.addScore(250 + Math.round(c.A * 150), P.pos.clone().add(V(0, 0.8, 0)), 'clean dive');
      this.bubbles.emit(P.pos.clone(), 24, 2.4, 1, 0.22);
      audio.bubble(0.1);
    } else {
      P.tumble = 0.9; P.surge = 0;
      this.hurt(0.08 + c.A * 0.05, null);
      this.pop(P.pos.clone().add(V(0, 0.8, 0)), 'tumbled');
      this.spray.emit(P.pos.clone().add(V(0, 0.3, 0)), 50, 4, 1, 0.3);
      audio.splash(); audio.whoosh();
    }
  }

  jacksUpdate(dt, t) {
    const P = this.player, playing = this.state === 'play';
    const active = P.pos.z < -40;
    for (const j of this.jacks) {
      j.obj.visible = active || j.mode !== 'patrol';
      if (!j.obj.visible) continue;
      j.t += dt; j.cd = Math.max(0, j.cd - dt);
      const toP = P.pos.clone().sub(j.pos), d = toP.length();
      let want;
      if (j.mode === 'patrol') {
        want = j.home.clone().add(V(Math.cos(j.t * 0.6) * 5, Math.sin(j.t * 1.3) * 0.3, Math.sin(j.t * 0.6) * 4)).sub(j.pos).multiplyScalar(0.8);
        if (playing && d < 11 && j.cd <= 0 && !this.clumpHidden) { j.mode = 'stalk'; j.t = 0; }
      } else if (j.mode === 'stalk') {
        want = toP.clone().normalize().multiplyScalar(3.2);
        if (d < 4.5) { j.mode = 'wind'; j.t = 0; audio.growl(0.04); }
        if (this.clumpHidden || d > 16) { j.mode = 'patrol'; j.cd = 3; }
      } else if (j.mode === 'wind') {
        want = toP.clone().normalize().multiplyScalar(-1);
        if (j.t > 0.5) { j.mode = 'lunge'; j.t = 0; j.dir = toP.clone().normalize(); j.struck = false; j.perfect = this.player.cool < 0.5; audio.dash(); }
      } else if (j.mode === 'lunge') {
        want = j.dir.clone().multiplyScalar(13);
        if (!j.struck && d < 0.9) {
          j.struck = true;
          if (P.dive > 0.5 && P.pos.y < j.pos.y - 0.5) { /* under it */ }
          else { this.hurt(0.25, j.pos, 5); this.pop(P.pos.clone().add(V(0, 0.8, 0)), 'bitten'); }
        }
        if (j.t > 0.6) { if (!j.struck && playing) { this.dodges++; this.addScore(250, P.pos.clone().add(V(0, 0.8, 0)), 'outswum'); } j.mode = 'patrol'; j.cd = 3.5; }
      }
      j.vel.lerp(want, 1 - Math.exp(-(j.mode === 'lunge' ? 10 : 3) * dt));
      j.pos.addScaledVector(j.vel, dt);
      j.pos.y = clamp(j.pos.y, H(j.pos.x, j.pos.z) + 0.4, -0.5);
      if (j.vel.lengthSq() > 0.05) j.yaw = angleDamp(j.yaw, Math.atan2(j.vel.x, j.vel.z), 8, dt);
      j.obj.position.copy(j.pos); j.obj.rotation.set(0, j.yaw, 0);
      j.mixer.update(dt * (j.mode === 'lunge' ? 3 : 1.2));
    }
  }

  async reachMat() {
    if (this.state !== 'play') return;
    this.state = 'cine';
    const P = this.player;
    this.addScore(1500, P.pos.clone().add(V(0, 0.8, 0)), 'the raft');
    if (this.cleanDives) this.addScore(this.cleanDives * 100, P.pos.clone().add(V(0, 1.1, 0)), `${this.cleanDives} clean dives`);
    ui.hud.alert('Safe in the sargassum', false, 2000); audio.swell();
    this.later(2, async () => { await ui.fade(true); this.start(2); ui.fade(false); });
  }

  // ---------- chapter III: open ocean ----------
  swimControl(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -1.1, 0.9);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 1.8 * dt;
    const vert = input.axis(['KeyC', 'ControlLeft'], ['KeyE']);
    if (vert) this.camPitch = damp(this.camPitch, vert * 0.55, 2.5, dt);
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const dir = V(-Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), -Math.cos(this.camYaw) * Math.cos(this.camPitch));
    this.beat(dt);
    // sensing: hold Q. You slow down and feel instead of swim
    const wantSense = input.down('KeyQ');
    if (wantSense && this.sense < 0.05) { audio.scan(); }
    this.sense = clamp(this.sense + (wantSense ? 3 : -2.2) * dt, 0, 1);
    ui.hud.ability('sense', 1, this.sense > 0.5);
    if (input.hit('Space') && this.sense < 0.5) {
      const q = this.stroke(2.8, dir);
      this.bubbles.emit(P.pos.clone(), q === 'perfect' ? 18 : 8, 2.4, 0.8, 0.18);
      if (q === 'perfect') audio.dash();
      this.dodgeCheck?.(q);
    }
    P.surge *= Math.exp(-1.4 * dt);
    P.slow = Math.max(0, P.slow - dt);
    const base = 2.3 * (P.slow > 0 ? 0.45 : 1) * (1 - this.sense * 0.6);
    const speed = (fwd > 0 ? base * fwd : fwd < 0 ? base * 0.35 * fwd : 0) + P.surge;
    P.vel.lerp(dir.clone().multiplyScalar(speed), 1 - Math.exp(-3 * dt));
    if (fwd === 0 && P.surge < 0.3) P.vel.multiplyScalar(Math.exp(-0.8 * dt));
    this._fwd = fwd;
  }

  swimSim(dt, t) {
    const P = this.player;
    P.pos.addScaledVector(P.vel, dt);
    P.pos.x = clamp(P.pos.x, -70, 70); P.pos.z = clamp(P.pos.z, -380, MAT.z + 6);
    P.pos.y = clamp(P.pos.y, H(P.pos.x, P.pos.z) + 1, SEA - 0.3);
    const sp = P.vel.length();
    if (sp > 0.4) { P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 5, dt); P.pitch = damp(P.pitch, Math.asin(clamp(P.vel.y / sp, -1, 1)) * 0.8, 5, dt); }
    P.roll = damp(P.roll, 0, 4, dt);
    this.pose(dt, t, sp);
    if (P.strokeK > 0.9 && sp > 3) this.bubbles.emit(P.pos.clone(), 2, 1, 0.6, 0.12);
    if (this.state !== 'play') return;
    // breathe at the surface
    const atSurface = P.pos.y > SEA - 0.9;
    if (atSurface) {
      if (P.air < 0.96 && !this._breathing) { this._breathing = true; audio.blow(); this.spray.emit(V(P.pos.x, SEA + 0.2, P.pos.z), 14, 2.4, 0.7, 0.18, undefined, 1, V(0, 3, 0)); }
      P.air = Math.min(1, P.air + dt * 0.5);
    } else {
      this._breathing = false;
      P.air = Math.max(0, P.air - dt / 45);
      if (P.air < 0.2 && !this._airMsg) { this._airMsg = true; ui.hud.alert('Air. Go up', true, 1600); }
      if (P.air > 0.3) this._airMsg = false;
      if (P.air <= 0) P.hp -= dt * 0.15;
    }
    P.energy = Math.max(0, P.energy - dt / 120);
    if (P.energy <= 0) P.hp -= dt * 0.03;
    ui.hud.meter2(this.sense > 0.3 ? this.bearing : P.air, this.sense > 0.3 ? 'Bearing' : P.air < 0.25 ? 'Air · surface now' : 'Air');
    P.hp = Math.min(1, P.hp + dt * 0.01);
    ui.hud.vital(P.hp, P.energy < 0.2 ? 'Vitality · hungry' : 'Vitality');
    this.updateHud();
    if (P.hp <= 0) return this.onFail?.(P.air <= 0 ? 'You ran out of air. A turtle breathes at the surface.' : 'The open sea is hard on the small. Eat jellies, not plastic, and hide under the sargassum when the shark comes.', P.air <= 0 ? 'Drowned' : 'Lost at sea');
  }

  seaUpdate(dt, t) {
    const P = this.player;
    const node = this.nodes[this.nodeIdx];
    const sk = this.sense;
    // the field points at the next node
    const fieldDir = node ? node.p.clone().sub(P.pos).normalize() : V(0, 0, -1);
    const head = P.vel.lengthSq() > 0.1 ? P.vel.clone().normalize() : V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    this.bearing = clamp(head.dot(fieldDir) * 0.5 + 0.5, 0, 1);
    this.streaks.material.opacity = sk * 0.55;
    if (sk > 0.01) {
      for (let i = 0; i < this.streakN; i++) {
        const s = this.streakSeed[i];
        s.life += dt * s.spd * 0.7;
        if (s.life >= 1 || s.p.distanceToSquared(P.pos) > 500) { s.life = 0; s.p.copy(P.pos).add(V((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 30)); }
        // lines curve gently, like iron filings round a magnet
        const bend = V(Math.sin(s.p.z * 0.05 + t * 0.3) * 0.25, Math.cos(s.p.x * 0.06) * 0.15, 0);
        const d = fieldDir.clone().add(bend).normalize();
        s.p.addScaledVector(d, dt * 6 * s.spd);
        const len = 1.6 + Math.sin(s.life * Math.PI) * 1.8;
        this.streakPos.set([s.p.x, s.p.y, s.p.z, s.p.x - d.x * len, s.p.y - d.y * len, s.p.z - d.z * len], i * 6);
      }
      this.streaks.geometry.attributes.position.needsUpdate = true;
    }
    this.engine.grade.uniforms.uSat.value = lerp(meta.grade.sat, 0.6, sk);
    // the nodes show when you feel for them, or when you're on top of one
    for (const [i, n] of this.nodes.entries()) {
      const d = n.p.distanceTo(P.pos);
      const vis = i === this.nodeIdx ? Math.max(sk * sstep(90, 30, d), sstep(14, 6, d)) : 0;
      n.g.visible = vis > 0.01; n.ring.material.uniforms.uA.value = vis;
      n.g.lookAt(P.pos); n.ring.rotation.z = t * 0.3; n.ring2.rotation.z = -t * 0.2;
      n.g.scale.setScalar(1 + Math.sin(t * 2) * 0.03);
      if (i === this.nodeIdx && d < 4.2 && this.state === 'play') this.hitNode(n);
    }
    if (node) this.spark.goTo(sk > 0.4 ? P.pos.clone().addScaledVector(fieldDir, 6) : P.pos.clone().add(V(1.6, 1.2, -1.5)));
    // jellies drift and pulse; plastic drifts too, and looks the same until you sense
    this.jellyMat.uniforms.uSense.value = sk;
    this.bagMat.color.set('#eef2f4').lerp(new THREE.Color('#7d8288'), sk); this.bagMat.opacity = 0.5 + sk * 0.35;
    for (const f of this.food) {
      if (!f.alive) continue;
      f.m.position.copy(f.base).add(V(Math.sin(t * 0.3 + f.seed) * 1.2, Math.sin(t * 0.5 + f.seed) * 0.6, Math.cos(t * 0.25 + f.seed) * 1.2));
      if (f.bag) f.m.rotation.set(Math.sin(t * 0.7 + f.seed) * 0.4, t * 0.2 + f.seed, Math.cos(t * 0.5 + f.seed) * 0.3);
      if (this.state === 'play' && f.m.position.distanceTo(P.pos) < 1.1) {
        f.alive = false; f.m.visible = false;
        if (f.bag) { this.hurt(0.3, null); P.energy = Math.max(0, P.energy - 0.1); ui.hud.alert('Plastic. It looked like food', true, 2200); }
        else { this.eaten++; P.energy = Math.min(1, P.energy + 0.3); audio.eat(this.eaten); this.addScore(150, f.m.position.clone(), 'jelly'); this.glow.emit(f.m.position.clone(), 12, 1.2, 0.8, 0.2); }
      }
    }
    P.hiddenSea = this.clumps.some(c => c.ch === 2 && Math.hypot(c.x - P.pos.x, c.z - P.pos.z) < c.r && P.pos.y > -3.5) || P.pos.y < -32;
  }

  hitNode(n) {
    n.hit = true;
    this.nodeIdx++;
    audio.chime(523 + this.nodeIdx * 90); audio.swell();
    this.addScore(800 + Math.round(this.bearing * 200), n.p.clone(), 'node');
    this.glow.emit(n.p.clone(), 40, 4, 1.2, 0.3);
    this.shake(0.3);
    if (this.nodeIdx === 1) {
      ui.hud.obj('Follow the field to the second node');
      this.later(2, () => { this.sharkIn(); });
    } else if (this.nodeIdx === 2) ui.hud.obj('One more node. Home is that way');
    else this.finale();
    this.updateHud();
  }

  sharkIn() {
    const S = this.shark, P = this.player;
    S.mode = 'patrol'; S.obj.visible = true; S.aware = 0; S.t = 0;
    S.pos.copy(P.pos).add(V(24, -6, -30)); S.vel.set(-1, 0, 0);
    ui.hud.alert('Tiger shark', true, 2400); audio.alert(); this.shake(0.4);
    this.prompt('Hide under the sargassum near the surface, or go deep · a power stroke on the beat dodges its lunge', 7000);
  }

  sharkUpdate(dt, t) {
    const S = this.shark, P = this.player;
    if (S.mode === 'off') return;
    S.t += dt;
    const toP = P.pos.clone().sub(S.pos), d = toP.length();
    const sees = d < 26 && !P.hiddenSea && this.state === 'play';
    S.aware = clamp(S.aware + (sees ? (1 - d / 30) * 1.2 : -0.5) * dt, 0, 1);
    ui.hud.meter2(null);
    let want;
    if (S.mode === 'patrol') {
      // circle ahead of you on the route
      const c = P.pos.clone().add(V(0, -3, -14));
      const a = S.t * 0.35;
      want = c.add(V(Math.cos(a) * 18, Math.sin(a * 0.7) * 3, Math.sin(a) * 12)).sub(S.pos).normalize().multiplyScalar(4);
      if (S.aware > 0.6) { S.mode = 'hunt'; S.t = 0; audio.growl(0.06); ui.hud.alert('It has seen you', true, 1400); }
    } else if (S.mode === 'hunt') {
      want = toP.clone().normalize().multiplyScalar(7.5);
      if (d < 6.5) { S.mode = 'wind'; S.t = 0; this.dodgeArmed = true; }
      if (S.aware < 0.2) { S.mode = 'patrol'; S.t = 0; this.addScore(400, P.pos.clone().add(V(0, 1, 0)), 'lost it'); }
    } else if (S.mode === 'wind') {
      // a short flex before the lunge: this is the moment to stroke
      want = toP.clone().normalize().multiplyScalar(-1.5);
      if (S.t > 0.6) { S.mode = 'lunge'; S.t = 0; S.dir = toP.clone().normalize(); S.struck = false; audio.dash(); }
    } else if (S.mode === 'lunge') {
      want = S.dir.clone().multiplyScalar(17);
      if (!S.struck && d < 1.8) {
        S.struck = true;
        if (this._dodgedAt && performance.now() - this._dodgedAt < 900) { S.dodged++; this.dodges++; this.addScore(600, P.pos.clone().add(V(0, 1, 0)), 'dodged'); audio.chime(880); }
        else { this.hurt(0.4, S.pos, 6); this.pop(P.pos.clone().add(V(0, 1, 0)), 'bitten'); }
      }
      if (S.t > 0.7) {
        if (!S.struck && this.state === 'play') { S.dodged++; this.dodges++; this.addScore(500, P.pos.clone().add(V(0, 1, 0)), 'dodged'); }
        S.mode = S.dodged >= 3 ? 'leave' : 'hunt'; S.t = 0;
        if (S.mode === 'leave') { ui.hud.toast('It gave up on you', 2000); this.addScore(800, P.pos.clone().add(V(0, 1, 0)), 'survived'); }
      }
    } else if (S.mode === 'leave') {
      want = V(1, -0.4, 0.3).normalize().multiplyScalar(9);
      if (S.t > 6) { S.mode = this.nodeIdx < 2 ? 'patrol' : 'off'; S.dodged = 0; S.aware = 0; if (S.mode === 'off') S.obj.visible = false; else S.pos.copy(P.pos).add(V(-30, -8, -40)); }
    }
    if (want) S.vel.lerp(want, 1 - Math.exp(-(S.mode === 'lunge' ? 8 : 2) * dt));
    S.pos.addScaledVector(S.vel, dt);
    S.pos.y = clamp(S.pos.y, H(S.pos.x, S.pos.z) + 2, SEA - 1);
    if (S.vel.lengthSq() > 0.05) S.yaw = angleDamp(S.yaw, Math.atan2(S.vel.x, S.vel.z), 4, dt);
    S.obj.position.copy(S.pos); S.obj.rotation.set(0, S.yaw, S.mode === 'wind' ? Math.sin(S.t * 30) * 0.08 : 0);
    S.mixer.update(dt * (S.mode === 'lunge' ? 3 : S.mode === 'hunt' ? 1.8 : 1));
  }
  dodgeCheck(q) { if (q === 'perfect' && (this.shark.mode === 'wind' || this.shark.mode === 'lunge')) this._dodgedAt = performance.now(); }

  // light dies away with depth; above the surface it's open sky
  atmosphere(dt) {
    const cy = this.camera.position.y;
    const above = cy > SEA + 0.05;
    const depth = clamp(-cy / 55, 0, 1);
    this.setWorld(!above);
    const f = this.fogExp;
    if (above) { this.scene.fog = this.fogLin; }
    else {
      const dk = Math.pow(depth, 0.75);
      const c = new THREE.Color().setRGB(lerp(0.06, 0.004, dk), lerp(0.36, 0.03, dk), lerp(0.46, 0.06, dk));
      f.color.lerp(c, 1 - Math.exp(-4 * dt));
      f.density = damp(f.density, lerp(0.016, 0.05, depth), 3, dt);
    }
    // the open-water backdrop meets the fog at the horizon and sinks into it with depth
    const du = this.dome.material.uniforms, fade = Math.min(1, depth * 1.15);
    this._domeBase ??= [du.uTop.value.clone(), du.uBot.value.clone()];
    du.uHor.value.copy(f.color);
    du.uTop.value.lerpColors(this._domeBase[0], f.color, fade * 0.9);
    du.uBot.value.lerpColors(this._domeBase[1], f.color, 0.5 + fade * 0.5);
    const lit = 1 - depth * 0.85;
    this.sun.intensity = this.sunBase * lit; this.hemi.intensity = this.hemiBase * Math.max(0.08, lit);
    this.rays.visible = !above && depth < 0.6;
    const su = this.uwSurface.material.uniforms;
    su.uAbove.value = above ? 1 : 0;
    su.uDeep.value.set(above ? '#135a72' : '#2a8f9c');
    su.uBright.value.set(above ? '#cfe6e4' : '#e9fbf4');
    audio.surfUnder(above ? 0 : 1);
  }

  async finale() {
    if (this.state !== 'play') return;
    this.state = 'final';
    ui.cine(true); ui.hud.prompt(null); ui.hud.meter2(null);
    this.addScore(2000, this.player.pos.clone().add(V(0, 1, 0)), 'home bearing');
    if (this.dodges) this.addScore(this.dodges * 80, this.player.pos.clone().add(V(0, 1.4, 0)), 'nerve');
    this.shark.mode = 'off'; this.shark.obj.visible = false;
    audio.swell();
    this.finaleT = 0;
    this.later(2.5, async () => {
      await ui.fade(true);
      // years later, at night, the same beach
      const P = this.player;
      this.chapter = 3;
      this.setMood('night');
      this.setWorld(false);
      this.ocean.visible = true; this.uwSurface.visible = false; this.rays.visible = false; this.streaks.material.opacity = 0;
      this.food.forEach(f => f.m.visible = false); this.nodes.forEach(n => n.g.visible = false);
      this.clumps.forEach(c => c.m.visible = false); this.mat.visible = false;
      this.engine.grade.uniforms.uSat.value = meta.grade.sat;
      this.sun.intensity = this.sunBase; this.hemi.intensity = this.hemiBase;
      P.holder.scale.setScalar(4.4); P.size = 4;
      P.pos.set(2, 0, -3); P.yaw = 0; P.pitch = 0; P.roll = 0; P.vel.set(0, 0, 0);
      this.camYaw = 0.9; this.finaleT = 0;
      this.spark.place(V(2, 2.5, 6));
      audio.surfUnder(0);
      ui.fade(false);
      await ui.card('', 'Thirty Years Later', 'She came back to the beach she left, steered the whole way by the line in the earth she first felt as a hatchling.');
      this.later(5.5, async () => {
        await ui.fade(true, true);
        ui.cine(false);
        this.state = 'done';
        this.onComplete?.();
      });
    });
  }

  finaleSim(dt, t) {
    const P = this.player;
    this.finaleT += dt;
    const sp = P.pos.z < 14 ? 0.6 : 0;
    P.pos.z += sp * dt;
    P.pos.y = Math.max(H(P.pos.x, P.pos.z), this.waveH(P.pos.x, P.pos.z).h - 0.25);
    P.up.set(0, 1, 0);
    P.ph += sp * 2.2 * dt;
    turtlePose(P.bones, t, { ph: P.ph * 3, crawl: P.pos.y > 0.05 ? 0.9 : 0, swim: P.pos.y > 0.05 ? 0 : 0.5 });
    P.obj.quaternion.setFromAxisAngle(V(0, 1, 0), Math.PI);
    P.obj.position.copy(P.pos);
    if (Math.random() < dt * 6 && P.pos.y > 0) this.sandFx.emit(P.pos.clone().add(V(0, 0.1, 0)), 2, 1, 0.6, 0.2);
  }

  // ---------- camera ----------
  updateCamera(dt) {
    const P = this.player;
    if (this.state === 'final' && this.chapter === 3) {
      this.finaleSim(dt, shared.uTime.value);
      this.camYaw += dt * 0.12;
      const k = Math.min(1, this.finaleT / 8);
      const dist = 7 + k * 6;
      const want = P.pos.clone().add(V(Math.sin(this.camYaw) * dist, 1.8 + k * 3, Math.cos(this.camYaw) * dist));
      want.y = Math.max(want.y, H(want.x, want.z) + 0.6);
      this.camera.position.lerp(want, 1 - Math.exp(-2 * dt));
      this.camLook.lerp(P.pos.clone().add(V(0, 0.8, 0)), 1 - Math.exp(-4 * dt));
      this.camera.lookAt(this.camLook);
      return;
    }
    if (this.chapter === 2) {
      const dist = 3.6 + (P.surge > 4 ? 1 : 0);
      const off = V(Math.sin(this.camYaw) * Math.cos(this.camPitch), -Math.sin(this.camPitch) + 0.35, Math.cos(this.camYaw) * Math.cos(this.camPitch)).multiplyScalar(dist);
      const want = P.pos.clone().add(off);
      want.y = Math.max(want.y, H(want.x, want.z) + 1.2);
      // don't sit right on the surface line, it flickers
      if (Math.abs(want.y - SEA) < 0.25) want.y = SEA + (want.y > SEA ? 0.25 : -0.25);
      this.camera.position.lerp(want, 1 - Math.exp(-6 * dt));
      const look = P.pos.clone().add(P.vel.clone().multiplyScalar(0.12)).add(V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).multiplyScalar(2)); look.y += 0.4;
      this.camLook.lerp(look, 1 - Math.exp(-9 * dt));
      this.camera.lookAt(this.camLook);
      const fov = 60 + clamp(P.vel.length() - 5, 0, 8) * 0.9;
      if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
      return;
    }
    const water = this.chapter === 1;
    let dist = (water ? 2.7 : 2.3) + (this.state === 'dig' ? 1.2 : 0), pitch = (water ? 0.3 : 0.34) + this.camPitch;
    if (this.state === 'dig') pitch = 0.55;
    const off = V(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(dist);
    const want = P.pos.clone().add(off).add(V(0, 0.2, 0));
    if (water) want.y = Math.max(want.y, this.waveH(want.x, want.z).h + 0.7, P.pos.y + 0.6);
    const mx = (want.x + P.pos.x) / 2, mz = (want.z + P.pos.z) / 2;
    want.y = Math.max(want.y, H(want.x, want.z) + 0.35, H(mx, mz) + 0.4);
    this.camera.position.lerp(want, 1 - Math.exp(-7 * dt));
    const look = P.pos.clone().add(V(-Math.sin(this.camYaw) * 1.6, 0.25, -Math.cos(this.camYaw) * 1.6));
    const B = this.terns[0];
    if (this.chapter === 0 && B.mode === 'mark') look.lerp(V(B.target.x, H(B.target.x, B.target.z), B.target.z), 0.25);
    this.camLook.lerp(look, 1 - Math.exp(-9 * dt));
    this.camera.lookAt(this.camLook);
    const sp = Math.hypot(P.vel.x, P.vel.z);
    const fov = 60 + clamp(sp - (water ? 4 : 2.5), 0, 6) * 1.2;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }

  attract(dt, t) {
    const a = t * 0.04;
    this.camera.position.set(Math.sin(a) * 18, 4 + Math.sin(t * 0.2), 30 + Math.cos(a) * 18);
    this.camera.lookAt(0, 0.5, 10);
  }
}

// ---------- the sea surface from above ----------
function makeOcean(hi) {
  // rows are close together where the waves break and far apart out to sea
  const xs = [], zs = [];
  for (let x = -220; x <= 220; x += hi ? 2 : 3) xs.push(x);
  for (let z = 6; z > -60; z -= hi ? 0.45 : 0.7) zs.push(z);
  for (let z = -60; z > -130; z -= hi ? 1.2 : 1.8) zs.push(z);
  for (let z = -130; z >= -460; z -= 8) zs.push(z);
  const nx = xs.length, nzr = zs.length;
  const pos = new Float32Array(nx * nzr * 3), depth = new Float32Array(nx * nzr);
  for (let j = 0; j < nzr; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; pos.set([xs[i], SEA, zs[j]], k * 3); depth[k] = SEA - H(xs[i], zs[j]);
  }
  const idx = [];
  for (let j = 0; j < nzr - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
  g.setIndex(idx);
  const m = new THREE.ShaderMaterial({
    transparent: true, fog: true, depthWrite: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uCrest: { value: Array.from({ length: 6 }, () => new THREE.Vector4(-999, 0, 0, 0)) },
      uShallow: { value: new THREE.Color('#24637a') }, uDeep: { value: new THREE.Color('#0c2338') }, uSky: { value: new THREE.Color('#2d3d66') }, uHor: { value: new THREE.Color('#3c4c78') },
      uSunDir: { value: new THREE.Vector3(0, 0.3, -1) }, uSunCol: { value: new THREE.Color('#dfe8ff') },
    }]),
    vertexShader: `#include <fog_pars_vertex>
      uniform float uTime; uniform vec4 uCrest[6];
      attribute float aDepth;
      varying vec3 vW; varying float vDepth; varying float vFoam; varying vec3 vN; varying float vThick;
      float wave(vec2 p, float dep, out float foam) {
        float h = sin(p.y*0.21 + uTime*1.1 + sin(p.x*0.05)*1.5)*0.12 + sin(p.x*0.13 + p.y*0.07 - uTime*0.8)*0.07 + sin(p.x*0.41 - p.y*0.33 + uTime*1.7)*0.025;
        foam = 0.0;
        for (int i = 0; i < 6; i++) {
          vec4 c = uCrest[i];
          if (c.y <= 0.0) continue;
          float bend = sin(p.x*0.04 + c.w)*1.2 + sin(p.x*0.011 + c.w*2.0)*2.5;
          float dz = p.y - (c.x + bend);
          float prof = dz > 0.0 ? exp(-dz*dz / mix(6.0, 0.9, c.z)) : exp(-dz*dz / 14.0);
          h += c.y * prof;
          foam += c.z * smoothstep(-5.0, 0.0, dz) * smoothstep(1.4, 0.0, dz) * c.y;
          foam += c.z * smoothstep(-14.0, -2.0, dz) * smoothstep(0.0, -5.0, dz) * 0.2 * c.y;
        }
        return h * smoothstep(-0.2, 0.7, dep);
      }
      void main(){
        vec3 p = position; float f;
        float h = wave(p.xz, aDepth, f);
        float e = 0.35, f2;
        float hx = wave(p.xz + vec2(e, 0.0), aDepth, f2), hz = wave(p.xz + vec2(0.0, e), aDepth, f2);
        vN = normalize(vec3(h - hx, e, h - hz));
        p.y += h;
        vFoam = f; vDepth = aDepth; vThick = aDepth + h;
        vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
        vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `#include <fog_pars_fragment>
      uniform float uTime; uniform vec3 uShallow, uDeep, uSky, uHor, uSunDir, uSunCol;
      varying vec3 vW; varying float vDepth; varying float vFoam; varying vec3 vN; varying float vThick;
      float hs(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(hs(i), hs(i+vec2(1,0)), f.x), mix(hs(i+vec2(0,1)), hs(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec3 v = normalize(cameraPosition - vW);
        vec3 n = normalize(vN + vec3(ns(vW.xz*1.7 + uTime*0.6) - 0.5, 0.0, ns(vW.zx*1.9 - uTime*0.5) - 0.5) * 0.18);
        float fr = 0.03 + 0.97 * pow(1.0 - max(dot(n, v), 0.0), 4.0);
        vec3 water = mix(uShallow, uDeep, smoothstep(0.5, 7.0, vDepth));
        vec3 r = reflect(-v, n);
        vec3 sky = mix(uHor, uSky, smoothstep(0.0, 0.5, r.y));
        vec3 c = mix(water, sky, min(fr, 0.55));
        float sd = max(dot(r, normalize(uSunDir)), 0.0);
        c += uSunCol * (pow(sd, 260.0) * 2.4 + pow(sd, 24.0) * 0.18);
        // foam: the white water of a breaking crest, and lace where it runs up the sand
        float lace = ns(vW.xz * vec2(1.3, 2.2) + vec2(0.0, uTime * 0.6)) * 0.6 + ns(vW.xz * 4.0 - uTime * 0.3) * 0.4;
        // the swash is a band that runs up and slides back, with clear water behind it, not a sheet of white
        float swash = smoothstep(0.15, 0.85, sin(uTime * 1.1 + vW.x * 0.08 + vDepth * 9.0));
        float shore = smoothstep(0.3, 0.02, vDepth) * (0.3 + 0.7 * swash);
        float foam = clamp(vFoam * 1.3 + shore, 0.0, 1.0);
        // broken into streaks and patches by the lace, so a wave leaves a pattern on the water and not a white sheet
        foam = smoothstep(0.45, 0.9, foam * (0.2 + lace * 1.15));
        vec3 foamC = mix(uSky * 0.5 + vec3(0.5), vec3(0.9), 0.6) + uSunCol * 0.06;
        c = mix(c, foamC, foam * 0.9);
        float a = mix(0.45, 0.96, smoothstep(0.0, 2.2, vDepth));
        a = max(a, foam);
        // water a few millimetres thick over the sand thins out to nothing instead of ending in a hard line
        a *= smoothstep(-0.04, 0.16, vThick);
        gl_FragColor = vec4(c, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false; mesh.renderOrder = 1;
  return mesh;
}

// ---------- shapes ----------
// fine wind ripples and grain in the sand, drawn in the shader so they cost nothing
function addRipples(mat) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRipW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRipW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vRipW; uniform float uSwT;
      float rh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      float rn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(rh(i), rh(i+vec2(1,0)), f.x), mix(rh(i+vec2(0,1)), rh(i+vec2(1,1)), f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      { vec2 p = vRipW.xz; float w = rn(p * 0.35) * 6.0;
        float rip = sin(p.x * 5.0 + p.y * 1.4 + w) * 0.5 + 0.5;
        float dry = smoothstep(0.6, 2.5, vRipW.y);
        float grain = rn(p * 23.0);
        diffuseColor.rgb *= 1.0 - (rip * 0.09 * dry) + (grain - 0.5) * 0.07;
        // where the sand only just breaks the surface: darker wet sand and a ragged rim of froth,
        // so the line where the sea meets a shoal is never a clean cut
        float t = uSwT, y = vRipW.y;
        float lace = rn(p * vec2(1.3, 2.2) + vec2(0.0, t * 0.6)) * 0.6 + rn(p * 4.0 - t * 0.3) * 0.4;
        float rim = smoothstep(0.14, 0.0, y) * smoothstep(-0.08, 0.0, y);
        diffuseColor.rgb *= 1.0 - 0.22 * smoothstep(0.35, 0.0, y) * smoothstep(-0.3, 0.0, y);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.93, 0.9), smoothstep(0.45, 0.85, lace * rim * 1.3) * 0.65); }`);
    sh.uniforms.uSwT = shared.uTime;
  };
  { const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|ripples'; }
  return mat;
}

function tuftGeometry() {
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const g = new THREE.PlaneGeometry(0.05, 0.75, 1, 3); g.translate(0, 0.37, 0);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) { const y = p.getY(k); p.setX(k, p.getX(k) * (1 - y / 0.8)); p.setZ(k, y * y * 0.35); }
    g.rotateY(i / 7 * Math.PI * 2 + Math.random() * 0.4); g.rotateX((Math.random() - 0.5) * 0.3);
    const col = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k++) { const s = 0.55 + p.getY(k) * 0.6; col.set([s, s, s], k * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g);
  }
  return mergeGeometries(parts);
}

function logGeometry(seed) {
  const R = rng(seed + 7);
  const g = new THREE.CylinderGeometry(0.2, 0.28, 3.4, 9, 8); g.rotateZ(Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setY(i, p.getY(i) * (1 + Math.sin(x * 3 + seed) * 0.12) + Math.sin(x * 1.3) * 0.05); p.setZ(i, p.getZ(i) * (1 + Math.cos(x * 2.4 + seed) * 0.1)); }
  const br = new THREE.CylinderGeometry(0.05, 0.1, 0.9, 6); br.translate(0, 0.45, 0); br.rotateZ(-0.9 + R() * 0.3); br.translate(0.8, 0.1, 0);
  const g2 = mergeGeometries([ni(g), ni(br)]);
  g2.computeVertexNormals();
  return g2;
}

function wingGeometry() {
  const s = new THREE.Shape();
  s.moveTo(0, 0.08); s.quadraticCurveTo(0.5, 0.12, 1.0, -0.02); s.lineTo(0.95, -0.08); s.quadraticCurveTo(0.45, -0.16, 0, -0.14); s.closePath();
  const g = new THREE.ShapeGeometry(s); g.rotateX(-Math.PI / 2);
  return g;
}

function birdShape() {
  const s = new THREE.Shape();
  s.moveTo(0, -0.45); s.quadraticCurveTo(0.12, -0.1, 0.9, 0.05); s.lineTo(0.85, 0.15); s.quadraticCurveTo(0.2, 0.1, 0.06, 0.35); s.lineTo(0, 0.5);
  s.lineTo(-0.06, 0.35); s.quadraticCurveTo(-0.2, 0.1, -0.85, 0.15); s.lineTo(-0.9, 0.05); s.quadraticCurveTo(-0.12, -0.1, 0, -0.45);
  return s;
}

function sargassumGeometry(r) {
  // a loose raft of little gas-filled bladders and fronds, flat on the water
  const R = rng(Math.round(r * 10));
  const parts = [], c = new THREE.Color();
  const n = Math.round(30 * r * r * 0.4 + 18);
  for (let i = 0; i < n; i++) {
    const a = R() * 6.28, d = Math.sqrt(R()) * r;
    const g = new THREE.IcosahedronGeometry(0.12 + R() * 0.22, 0);
    g.scale(1.6, 0.45, 1); g.rotateY(R() * 6); g.translate(Math.cos(a) * d, (R() - 0.5) * 0.12, Math.sin(a) * d);
    const col = new Float32Array(g.attributes.position.count * 3);
    c.setHSL(0.1 + R() * 0.04, 0.55, 0.32 + R() * 0.12);
    for (let k = 0; k < col.length / 3; k++) col.set([c.r, c.g, c.b], k * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(ni(g));
  }
  const out = mergeGeometries(parts.map(p => { p.deleteAttribute('uv'); return p; }));
  out.computeVertexNormals();
  return out;
}

function jellyGeometry() {
  const prof = [];
  for (let i = 0; i <= 10; i++) { const t = i / 10; prof.push(new THREE.Vector2(Math.sin(t * Math.PI * 0.5) * 1.0, Math.cos(t * Math.PI * 0.5) * 0.8)); }
  const bell = new THREE.LatheGeometry(prof, 18);
  const parts = [ni(bell)];
  for (let i = 0; i < 8; i++) { const g = new THREE.PlaneGeometry(0.06, 2.2, 1, 8); g.translate(0, -1.1, 0); const a = i / 8 * Math.PI * 2; g.rotateY(a); g.translate(Math.cos(a) * 0.5, 0.05, Math.sin(a) * 0.5); parts.push(ni(g)); }
  return mergeGeometries(parts.map(p => { p.deleteAttribute('uv'); p.deleteAttribute('normal'); return p; }));
}

function jellyMaterial() {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uSense: { value: 0 } }]),
    vertexShader: `#include <fog_pars_vertex>
      uniform float uTime; varying float vY; varying float vF;
      void main(){ vec3 p = position; float ph = modelMatrix[3].x*0.3 + modelMatrix[3].z*0.2;
        float pulse = sin(uTime*2.2 + ph); if (p.y > -0.05) { p.xz *= 1.0 + pulse*0.12*(1.0-p.y); p.y *= 1.0 - pulse*0.1; }
        else { p.x += sin(uTime*2.0 + p.y*1.6 + ph)*0.1*(-p.y); p.z += cos(uTime*1.7 + p.y*1.3 + ph)*0.1*(-p.y); }
        vY = p.y; vF = 0.5 + 0.5 * sin(p.x * 3.0 + p.z * 2.0);
        vec4 mvPosition = modelViewMatrix * vec4(p,1.0); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `#include <fog_pars_fragment>
      uniform float uSense; varying float vY; varying float vF;
      void main(){ float a = vY < -0.05 ? 0.22 : 0.32 + vF * 0.25;
        vec3 c = mix(vec3(0.85, 0.88, 0.92), vec3(1.0, 0.62, 0.78), 0.35 + uSense * 0.65) * (0.6 + uSense * 0.9);
        gl_FragColor = vec4(c * a, a);
        #include <fog_fragment>
      }`,
  });
  mat.uniforms.uTime = shared.uTime;
  return mat;
}

function bagGeometry() {
  // a supermarket bag, half open, with its two handles
  const prof = [];
  for (let i = 0; i <= 10; i++) { const t = i / 10; prof.push(new THREE.Vector2(0.15 + Math.sin(t * Math.PI) * 0.55, 0.6 - t * 1.4)); }
  const g = new THREE.LatheGeometry(prof, 14);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); const w = Math.sin(x * 6 + y * 4) * 0.06 + Math.sin(z * 7) * 0.05; p.setXYZ(i, x * 1.15 + w, y + Math.sin(x * 5) * 0.05, z * 0.55 + w); }
  const h1 = new THREE.TorusGeometry(0.18, 0.03, 4, 10, Math.PI); h1.translate(0.3, 0.6, 0);
  const h2 = h1.clone(); h2.translate(-0.6, 0, 0);
  const out = mergeGeometries([ni(g), ni(h1), ni(h2)].map(q => { q.deleteAttribute('uv'); return q; }));
  out.computeVertexNormals();
  return out;
}

function windowTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, 64, 64);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    if (Math.random() < 0.35) continue;
    const w = 0.6 + Math.random() * 0.4;
    x.fillStyle = `rgba(255, ${200 + Math.random() * 40 | 0}, ${120 + Math.random() * 60 | 0}, ${w})`;
    x.fillRect(i * 16 + 3, j * 16 + 4, 10, 8);
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
