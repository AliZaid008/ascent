import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, blend, frogRig, frogPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addSway, shared, glowTexture, ease } from '../core/util.js';
import { Motes, Bursts, skyDome } from '../world/underwater.js';
import { rockGeometry } from '../world/coral.js';
import { visionFan } from '../world/factory.js';
import { Spark } from '../world/spark.js';

export const meta = {
  id: 'frog', num: 3, name: 'Frog', place: 'The Marsh', move: 'Leap', gift: 'Leap',
  text: 'Born in water, grown on land. Leap lily to lily, catch flies mid-air and lead the chorus at dusk.',
  blurb: 'Every jump is a promise. Land it.',
  par: 360, scoreFor3: 60000,
  controls: [['W / S', 'Hop, back off'], ['Mouse', 'Aim (click to lock)'], ['A+D', 'Turn without the mouse'], ['Space (hold)', 'Crouch, release to leap'], ['F / Click', 'Tongue'], ['C (hold)', 'Dive under'], ['Q', 'Call']],
  grade: { lift: [0.015, 0.02, 0.01], gain: [1.02, 1.01, 0.96], sat: 1.14, contrast: 1.08, vignette: 0.4, warp: 0, bloom: [0.5, 0.7, 0.84], exposure: 1.0, tilt: 0.55 },
};

const nz = makeNoise(41);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const G = 22;                 // gravity
const AREA = 110;             // the baked depth map covers -AREA..AREA

// the willow island in the north of the pond, the log you wake on, the stones the chorus sings from
const ISLAND = { x: -5, z: -15, r: 4.6 };
const LOG = { x: 0, z: 30.5 };
const BLOOMS = [[5, 20], [-11, 13], [13, 7], [-17, -2], [9, -6], [16, -12]];
const STONES = [{ x: -21, z: 7, r: 1.7, h: 0.7 }, { x: 8, z: -24, r: 1.8, h: 0.75 }, { x: 22, z: 9, r: 1.7, h: 0.7 }];
const MOON_ROCK = { x: 1, z: -2, r: 2.2, h: 0.95 };
// reed clumps in the east shallows the heron hunts; a frog inside one can't be seen
const CLUMPS = [[30, -6, 2.2], [36, 7, 2.0], [44, -2, 2.4], [40, -15, 2.0], [50, 9, 2.2], [55, -9, 2.0], [33, 17, 1.8], [47, 20, 2.0], [58, 4, 1.8], [28, 5, 1.6]];
// mayfly swarms over the shallows
const SWARMS = [[33, 0], [41, 10], [46, -9], [52, 2], [38, -18], [55, 16]];

function shoreR(a) { return 27 + nz.n2(Math.cos(a) * 1.3, Math.sin(a) * 1.3) * 5 + Math.sin(a * 3 + 1) * 1.5; }

export function H(x, z) {
  const a = Math.atan2(z, x), d = Math.hypot(x, z), R = shoreR(a);
  // pond basin
  let h = lerp(-3.1, -0.35, sstep(0, R, d)) ;
  h = d < R ? h + nz.n2(x * 0.08, z * 0.08) * 0.35 : 0.25 + (d - R) * 0.05 + nz.fbm(x * 0.03, z * 0.03, 3) * 1.4;
  h = Math.min(h, d < R + 2 ? lerp(-0.35, 0.3, sstep(R - 1, R + 2, d)) + nz.n2(x * 0.2, z * 0.2) * 0.1 : h);
  // the shallows to the east, a wide flat of mud, water and reeds with a few deeper channels
  const east = sstep(20, 30, x) * sstep(72, 62, x) * sstep(34, 24, Math.abs(z));
  if (east > 0) {
    let s = -0.22 + nz.fbm(x * 0.06, z * 0.06, 3) * 0.5;
    const ch = Math.abs(Math.sin(x * 0.11 + nz.n2(x * 0.03, z * 0.03) * 3) * 6 - z * 0.6) ;
    s -= sstep(2.5, 0, ch) * 0.7;
    for (const [cx, cz, r] of CLUMPS) s = Math.max(s, 0.05 * sstep(r * 1.4, r * 0.5, Math.hypot(x - cx, z - cz)) - 0.1);
    h = lerp(h, s, east);
  }
  // hills ring the marsh
  h += sstep(70, 110, d) * 14 * (0.6 + 0.4 * nz.n2(x * 0.02, z * 0.02));
  // the island
  const di = Math.hypot(x - ISLAND.x, z - ISLAND.z);
  if (di < ISLAND.r + 2) h = Math.max(h, lerp(-0.6, 0.5, sstep(ISLAND.r + 1.5, ISLAND.r - 1.5, di)) + nz.n2(x * 0.4, z * 0.4) * 0.08);
  return h;
}

export class Marsh extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'marsh'; this.musicRoot = 98; this.timers = []; this._s = {}; this.leapC = 0; }

  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    this.hi = hi;
    const S = this.scene;
    S.fog = new THREE.Fog('#d9dcd2', 18, 140);

    this.sky = skyDome(); this.sky.visible = true; S.add(this.sky);
    this.hemi = new THREE.HemisphereLight('#e8eef0', '#5a6a48', 1.1); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffd8a8', 2.2); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -18; c.right = 18; c.top = 18; c.bottom = -18; c.near = 1; c.far = 160; this.sun.shadow.bias = -0.0005;
    }

    // ground
    const seg = hi ? 220 : 130;
    const tg = new THREE.PlaneGeometry(240, 240, seg, seg); tg.rotateX(-Math.PI / 2);
    const tp = tg.attributes.position, col = new Float32Array(tp.count * 3), c = new THREE.Color();
    const mudDeep = new THREE.Color('#2e3526'), mud = new THREE.Color('#463c2a'), wet = new THREE.Color('#3c3e28'), grass = new THREE.Color('#5f7b36'), grass2 = new THREE.Color('#86973f'), moss = new THREE.Color('#3f5a2a');
    for (let i = 0; i < tp.count; i++) {
      const x = tp.getX(i), z = tp.getZ(i), h = H(x, z); tp.setY(i, h);
      if (h < -0.4) c.copy(mud).lerp(mudDeep, sstep(-0.4, -2.6, h));
      else if (h < 0.12) c.copy(wet).lerp(mud, nz.n2(x * 0.3, z * 0.3) * 0.5 + 0.3).lerp(mudDeep, sstep(0.02, -0.35, h) * 0.5);
      else c.copy(grass).lerp(grass2, clamp(nz.n2(x * 0.05, z * 0.05) * 0.7 + 0.4, 0, 1)).lerp(moss, sstep(0.5, 0.9, nz.n2(x * 0.18 + 4, z * 0.18)) * 0.6);
      c.multiplyScalar(0.92 + nz.n2(x * 1.3, z * 1.3) * 0.08);
      col.set([c.r, c.g, c.b], i * 3);
    }
    tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    tg.computeVertexNormals();
    this.ground = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
    this.ground.receiveShadow = true; S.add(this.ground);
    progress(0.2);

    // water
    this.water = makeWater(hi); S.add(this.water);
    this.wu = this.water.material.uniforms;
    this.ripN = 0;
    progress(0.3);

    const R = rng(9);
    // lily pads
    this.pads = [];
    const padMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.45, clearcoat: hi ? 0.7 : 0, clearcoatRoughness: 0.3, side: THREE.DoubleSide });
    const padGeo = padGeometry();
    const addPad = (x, z, r, kind) => {
      for (const p of this.pads) if (Math.hypot(p.x - x, p.z - z) < p.r + r + 0.4) return null;
      if (H(x, z) > -0.3) return null;
      const pad = { x, z, r, kind, y: 0.05, base: 0.05, vy: 0, sink: 0, down: 0, rot: R() * 6.28, i: this.pads.length };
      this.pads.push(pad); return pad;
    };
    BLOOMS.forEach(([x, z]) => addPad(x, z, 1.35, 'bloom'));
    STONES.forEach(s => { /* keep the water around the stones clear of pads */ s.keep = true; });
    let guard = 0;
    while (this.pads.length < (hi ? 96 : 78) && guard++ < 6000) {
      const a = R() * 6.28, d = Math.sqrt(R()) * 31, x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (Math.hypot(x - ISLAND.x, z - ISLAND.z) < ISLAND.r + 1.5) continue;
      if ([...STONES, MOON_ROCK].some(s => Math.hypot(x - s.x, z - s.z) < s.r + 1.2)) continue;
      addPad(x, z, 0.7 + R() * 0.8, R() < 0.16 ? 'soft' : 'pad');
    }
    // a few in the shallows too
    for (let i = 0; i < 26; i++) addPad(26 + R() * 34, -26 + R() * 50, 0.6 + R() * 0.6, 'pad');
    this.padMesh = new THREE.InstancedMesh(padGeo, padMat, this.pads.length);
    this.padMesh.receiveShadow = true; this.padMesh.castShadow = false;
    const softC = new THREE.Color('#b9a659'), padC = new THREE.Color('#ffffff');
    this.pads.forEach((p, i) => this.padMesh.setColorAt(i, p.kind === 'soft' ? softC : padC.clone().offsetHSL((R() - 0.5) * 0.04, 0, (R() - 0.5) * 0.08)));
    S.add(this.padMesh);
    this.updatePads(0, true);

    // the water lilies
    const flowerGeo = flowerGeometry();
    const flowerMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.5, sheen: hi ? 0.6 : 0, sheenColor: new THREE.Color('#ffe3f0'), emissive: '#ffd0e0', emissiveIntensity: 0 });
    this.blooms = this.pads.filter(p => p.kind === 'bloom').map(p => {
      const m = new THREE.Mesh(flowerGeo, flowerMat.clone()); m.castShadow = hi; S.add(m);
      p.flower = m; p.visited = false; return p;
    });
    // decorative closed buds
    const budGeo = new THREE.SphereGeometry(0.1, 8, 6).scale(1, 1.6, 1).translate(0, 0.22, 0);
    const buds = new THREE.InstancedMesh(budGeo, new THREE.MeshStandardMaterial({ color: '#e7b9c7', emissive: '#5a2a3a', roughness: 0.6 }), 24);
    { const o = new THREE.Object3D(); let k = 0; for (const p of this.pads) { if (k >= 24) break; if (p.kind !== 'pad' || R() > 0.3) continue; p.bud = k; o.position.set(p.x + 0.3, 0.02, p.z - 0.2); o.updateMatrix(); buds.setMatrixAt(k++, o.matrix); } buds.count = k; }
    S.add(buds);
    progress(0.42);

    // reeds, cattails and grass
    const reedGeo = reedGeometry();
    const reedMat = addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), 0.16, 1.3, 0.8);
    const reedSpots = [];
    for (let i = 0; i < (hi ? 900 : 520); i++) {
      const a = R() * 6.28, rr = shoreR(a) + (R() - 0.35) * 5, x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      if (Math.hypot(x - LOG.x, z - LOG.z) < 4) continue;
      reedSpots.push([x, z, 0.7 + R() * 0.8]);
    }
    for (const [cx, cz, r] of CLUMPS) for (let i = 0; i < 26; i++) { const a = R() * 6.28, d = Math.sqrt(R()) * r; reedSpots.push([cx + Math.cos(a) * d, cz + Math.sin(a) * d, 0.9 + R() * 0.7]); }
    for (let i = 0; i < 80; i++) { const x = 24 + R() * 44, z = -30 + R() * 60; if (H(x, z) > -0.25 && Math.hypot(x - 25, z - 1) > 5) reedSpots.push([x, z, 0.5 + R() * 0.6]); }
    const island = []; for (let i = 0; i < 60; i++) { const a = R() * 6.28, d = ISLAND.r + (R() - 0.3) * 1.6; island.push([ISLAND.x + Math.cos(a) * d, ISLAND.z + Math.sin(a) * d, 0.6 + R() * 0.5]); }
    reedSpots.push(...island);
    this.reeds = new THREE.InstancedMesh(reedGeo, reedMat, reedSpots.length);
    { const o = new THREE.Object3D(); reedSpots.forEach(([x, z, s], i) => { o.position.set(x, Math.max(H(x, z), -0.6), z); o.rotation.set((R() - .5) * 0.15, R() * 6.28, (R() - .5) * 0.15); o.scale.set(s, s * (0.8 + R() * 0.5), s); o.updateMatrix(); this.reeds.setMatrixAt(i, o.matrix); this.reeds.setColorAt(i, new THREE.Color().setHSL(0.17 + R() * 0.07, 0.42, 0.32 + R() * 0.14)); }); }
    this.reeds.castShadow = hi; S.add(this.reeds);
    const cat = cattailGeometry();
    const cats = new THREE.InstancedMesh(cat, addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), 0.1, 1.1, 0.5), hi ? 160 : 90);
    { const o = new THREE.Object3D(); let k = 0; while (k < cats.count) { const sp = reedSpots[(R() * reedSpots.length) | 0]; o.position.set(sp[0] + (R() - .5), Math.max(H(sp[0], sp[1]), -0.6), sp[1] + (R() - .5)); o.rotation.set((R() - .5) * 0.1, R() * 6, 0); o.scale.setScalar(0.8 + R() * 0.6); o.updateMatrix(); cats.setMatrixAt(k++, o.matrix); } }
    cats.castShadow = hi; S.add(cats);
    const tuft = tuftGeometry();
    const tufts = new THREE.InstancedMesh(tuft, addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), 0.12, 1.6, 1), hi ? 1400 : 700);
    { const o = new THREE.Object3D(); let k = 0, g = 0; while (k < tufts.count && g++ < 20000) { const a = R() * 6.28, d = 27 + R() * 50, x = Math.cos(a) * d, z = Math.sin(a) * d; const h = H(x, z); if (h < 0.1 || h > 6) continue; o.position.set(x, h - 0.05, z); o.rotation.set(0, R() * 6, 0); o.scale.setScalar(0.6 + R() * 0.9); o.updateMatrix(); tufts.setMatrixAt(k, o.matrix); tufts.setColorAt(k, new THREE.Color().setHSL(0.2 + R() * 0.06, 0.45, 0.3 + R() * 0.12)); k++; } tufts.count = k; }
    S.add(tufts);
    progress(0.55);

    // stones, the log, the willow and the far tree line
    const rockMat = new THREE.MeshStandardMaterial({ color: '#7d7a6c', roughness: 0.85, flatShading: true });
    const mossRock = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
    this.solids = [];
    [...STONES, MOON_ROCK].forEach((s, i) => {
      const g = rockGeometry(30 + i, 2);
      // flatten the top into a ledge a frog can sit on
      const gp = g.attributes.position; for (let k = 0; k < gp.count; k++) gp.setY(k, Math.min(gp.getY(k), 0.42 + nz.n2(gp.getX(k) * 3, gp.getZ(k) * 3) * 0.03));
      g.computeVertexNormals(); paintMoss(g);
      const sy = (s.h + 1) / 1.04;
      const m = new THREE.Mesh(g, mossRock); m.scale.set(s.r * 1.15, sy, s.r * 1.15); m.position.set(s.x, s.h - 0.42 * sy, s.z); m.castShadow = hi; m.receiveShadow = true; S.add(m);
      this.solids.push({ x: s.x, z: s.z, r: s.r * 0.85, top: s.h });
    });
    for (let i = 0; i < 26; i++) {
      const a = R() * 6.28, d = shoreR(a) + 1 + R() * 6, x = Math.cos(a) * d, z = Math.sin(a) * d;
      const m = new THREE.Mesh(rockGeometry(50 + i, 1), rockMat); const s = 0.4 + R() * 1.1; m.scale.set(s, s * 0.6, s); m.position.set(x, H(x, z) - 0.1, z); m.rotation.y = R() * 6; m.castShadow = hi; S.add(m);
    }
    const log = logGeometry(); const logM = new THREE.Mesh(log, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
    logM.position.set(LOG.x, H(LOG.x, LOG.z) + 0.35, LOG.z); logM.rotation.y = 0.25; logM.castShadow = hi; logM.receiveShadow = true; S.add(logM);
    this.logTop = logM.position.y + 0.42;
    this.solids.push({ x: LOG.x, z: LOG.z, r: 1.4, top: this.logTop, log: true });
    this.willow = willow(hi); this.willow.position.set(ISLAND.x + 0.6, H(ISLAND.x + 0.6, ISLAND.z), ISLAND.z - 0.4); S.add(this.willow);
    S.add(treeLine(hi));
    progress(0.65);

    // the frog
    const F = await instance('perereca_macaco_granulosa', { length: 0.75, groundY: 0, roughness: 0.38, clearcoat: hi ? 1 : 0.5, material: m => addRim(m, '#f3ffe0', 0.32) });
    const rig = autoRig(F.root, frogRig);
    F.root.traverse(o => { if (o.isMesh) o.castShadow = true; });
    const sac = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), new THREE.MeshPhysicalMaterial({ color: '#f3e3b8', roughness: 0.3, transmission: 0, emissive: '#ffcf87', emissiveIntensity: 0, sheen: 0.5 }));
    sac.position.set(0, -0.19, -0.12); sac.scale.setScalar(0.01); rig.bones.head.add(sac);
    this.player = { obj: F.obj, bones: rig.bones, sac, pos: V(), vel: V(), vy: 0, yaw: 0, state: 'land', pad: null, charge: 0, hopT: 0, hp: 1, breath: 1, under: 0, tongueT: 0, swim: 0, ext: 0, land: 0, sacK: 0, airT: 0 };
    S.add(F.obj);
    this.tongue = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.026, 1, 6), new THREE.MeshStandardMaterial({ color: '#e9748a', roughness: 0.35 }));
    this.tongue.geometry.translate(0, 0.5, 0); this.tongue.geometry.rotateX(Math.PI / 2); this.tongue.visible = false; S.add(this.tongue);
    progress(0.72);

    // the leap preview: a dotted arc and a ring where you will land
    const n = 26;
    this.arc = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)),
      new THREE.PointsMaterial({ map: glowTexture(), size: 0.26, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: '#fff3d6', opacity: 0.85 }));
    this.arc.frustumCulled = false; this.arc.visible = false; S.add(this.arc);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 40), new THREE.MeshBasicMaterial({ color: '#fff3d6', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2; this.ring.visible = false; this.ring.renderOrder = 4; S.add(this.ring);

    // the catfish, the heron, the snake
    const fish = await instance('surubim_do_iguacu', { length: 2.3, roughness: 0.6, clearcoat: 0.6, shadow: false });
    this.fish = { obj: fish.obj, pos: V(0, -1.6, -4), yaw: 0, mode: 'patrol', t: 0, a: 0, cool: 0 };
    S.add(fish.obj);
    const heron = await instance('soco_boi_escuro', { length: 2.9, groundY: 0, roughness: 0.6, clearcoat: 0.2, material: m => addRim(m, '#ffe2b8', 0.3) });
    const hr = autoRig(heron.root, heronRig);
    heron.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
    this.heron = { obj: heron.obj, bones: hr.bones, pos: V(48, 0, 0), yaw: 0, mode: 'walk', wp: 0, t: 0, look: 0, alarm: 0, strikeT: 0, ph: 0 };
    S.add(heron.obj);
    this.fan = visionFan(10, 0.62); this.fan.material.uniforms.uC.value.set('#ffe6b0'); this.fan.material.uniforms.uK.value = 0.16; S.add(this.fan);
    this.snake = await makeSnake(hi); S.add(this.snake.obj);
    progress(0.82);

    // dragonflies, mayflies, fireflies
    this.dragons = [];
    for (let i = 0; i < 5; i++) {
      const d = await instance(i % 2 ? 'libelula_rosea' : 'libelula_januaria', { length: 0.95, roughness: 0.4, clearcoat: 0.8, shadow: false, material: m => { if (m.name.includes('vidro')) m.visible = false; } });
      const wings = dragonWings(); d.obj.add(wings);
      S.add(d.obj);
      this.dragons.push({ obj: d.obj, wings, home: V(), pos: V(), alive: true, t: R() * 10, seed: R() * 10 });
    }
    this.flies = [];
    const flyGeo = mergeGeometries([new THREE.SphereGeometry(0.035, 6, 4).scale(1, 1, 2.4), new THREE.PlaneGeometry(0.16, 0.05).rotateX(-Math.PI / 2).translate(0, 0.02, 0.01)]);
    this.flyMesh = new THREE.InstancedMesh(flyGeo, new THREE.MeshStandardMaterial({ color: '#f4e6c2', emissive: '#ffd890', emissiveIntensity: 0.6, side: THREE.DoubleSide, roughness: 0.6 }), SWARMS.length * 13);
    this.flyMesh.frustumCulled = false; S.add(this.flyMesh);
    SWARMS.forEach(([x, z], si) => { for (let i = 0; i < 13; i++) this.flies.push({ c: V(x, 0, z), pos: V(x, 1, z), alive: true, t: 0, a: R() * 6.28, h: 0.5 + R() * 2.2, r: 0.6 + R() * 2.2, sp: 0.6 + R() * 1.2, seed: R() * 10, si }); });
    this.flyGlow = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.flies.length * 3), 3)),
      new THREE.PointsMaterial({ map: glowTexture(), size: 0.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: '#ffdca0', opacity: 0.7 }));
    this.flyGlow.frustumCulled = false; S.add(this.flyGlow);

    // the chorus: neighbours from other species who join in when you call well
    this.chorus = [];
    const kinds = ['sapinho_verde_de_barriga_vermelha', 'perereca_de_bromelia', 'ra_faustoi', 'perereca_de_capacete'];
    for (let i = 0; i < (hi ? 18 : 14); i++) {
      const k = await instance(kinds[i % kinds.length], { length: 0.55 + R() * 0.15, groundY: 0, roughness: 0.4, clearcoat: hi ? 0.8 : 0.3, shadow: hi });
      const sacC = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), new THREE.MeshStandardMaterial({ color: '#f1dfae', emissive: '#ffbf6a', emissiveIntensity: 0 }));
      sacC.position.set(0, 0.08, -0.22); sacC.scale.setScalar(0.01); k.obj.add(sacC);
      k.obj.visible = false; S.add(k.obj);
      this.chorus.push({ obj: k.obj, sac: sacC, on: false, k: 0, pitch: 150 + i * 23 % 140, seat: null, born: 0 });
    }
    progress(0.9);

    this.mist = new Motes(hi ? 300 : 160, 36, '#f4f2ea', 0.16); this.mist.mat.uniforms.uDrift.value.set(0.3, 0.02, -0.15); S.add(this.mist.points);
    this.flyers = new Motes(hi ? 220 : 120, 30, '#ffe7a0', 0.08); this.flyers.mat.uniforms.uDrift.value.set(0.1, 0.06, 0.05); S.add(this.flyers.points);
    this.splashFx = new Bursts(700, '#eef6f2', true); this.splashFx.gravity = 12; S.add(this.splashFx.points);
    this.glow = new Bursts(400, '#ffe0a0', true); S.add(this.glow.points);
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#dfe8ff', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    this.moon.scale.setScalar(60); this.moon.visible = false; S.add(this.moon);
    this.moonDisc = new THREE.Mesh(new THREE.CircleGeometry(9, 40), new THREE.MeshBasicMaterial({ color: '#f2f4ff', fog: false })); this.moonDisc.visible = false; S.add(this.moonDisc);

    // the beat ring that sits on the water around a calling stone
    this.beat = makeBeatRing(); this.beat.group.visible = false; S.add(this.beat.group);

    this.spark = new Spark(S, { color: '#fff0c4' });
    this.camLook = V(); this.camYaw = 0; this.camPitch = 0;
    progress(1);
  }

  abilityList() {
    const a = [{ id: 'leap', key: 'Space', name: 'Leap' }, { id: 'tongue', key: 'F', name: 'Tongue' }];
    if (this.chapter >= 1) a.push({ id: 'dive', key: 'C', name: 'Dive' });
    if (this.chapter >= 2) a.push({ id: 'call', key: 'Q', name: 'Call' });
    return a;
  }

  later(sec, fn) { this.timers.push({ t: sec, fn, ch: this.chapter }); }
  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  // ---------- light ----------
  setMood(kind) {
    this.mood = kind;
    const cfg = {
      dawn: { sun: [0.62, 0.2, -0.45], col: '#ffd7a6', int: 2.3, hemi: ['#e9eef0', '#5e6c4a', 1.15], fog: ['#d8ddd3', 16, 130], zen: '#8db6cf', hor: '#f1dcc6', shallow: '#6d8a6c', deep: '#1d3a37', exp: 1.0 },
      dusk: { sun: [-0.8, 0.13, 0.25], col: '#ffae63', int: 2.7, hemi: ['#ffcda2', '#4d4a36', 0.95], fog: ['#e3a77f', 30, 190], zen: '#5d7aa8', hor: '#ffb070', shallow: '#5e6a48', deep: '#262a24', exp: 1.0 },
      night: { sun: [0.28, 0.42, -0.86], col: '#a9c2ff', int: 0.75, hemi: ['#5d78ad', '#1a1f24', 0.62], fog: ['#16213a', 22, 130], zen: '#08122b', hor: '#22355a', shallow: '#25404a', deep: '#081318', exp: 1.18 },
    }[kind];
    this.sunDir = V(...cfg.sun).normalize();
    this.sun.color.set(cfg.col); this.sun.intensity = cfg.int;
    this.hemi.color.set(cfg.hemi[0]); this.hemi.groundColor.set(cfg.hemi[1]); this.hemi.intensity = cfg.hemi[2];
    this.scene.fog.color.set(cfg.fog[0]); this.scene.fog.near = cfg.fog[1]; this.scene.fog.far = cfg.fog[2];
    const su = this.sky.material.uniforms; su.uZen.value.set(cfg.zen); su.uHor.value.set(cfg.hor); su.uSun.value.copy(this.sunDir);
    this.wu.uZen.value.set(cfg.zen); this.wu.uHor.value.set(cfg.hor); this.wu.uSun.value.copy(this.sunDir); this.wu.uSunC.value.set(cfg.col);
    this.wu.uShallow.value.set(cfg.shallow); this.wu.uDeep.value.set(cfg.deep); this.wu.uNight.value = kind === 'night' ? 1 : 0;
    this.engine.renderer.toneMappingExposure = cfg.exp;
    const night = kind === 'night';
    audio.night = night;
    this.moon.visible = this.moonDisc.visible = night;
    this.mist.points.visible = kind === 'dawn';
    this.flyers.points.visible = night;
    this.flyers.mat.uniforms.uColor?.value?.set?.(night ? '#d8ff9a' : '#ffe7a0');
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    this.timers = [];
    const P = this.player;
    Object.assign(P, { hp: 1, vy: 0, charge: 0, hopT: 0, breath: 1, under: 0, tongueT: 0, ext: 0, land: 0, pad: null, state: 'land' });
    P.vel.set(0, 0, 0);
    this.state = 'cine';
    ui.hud.clear(); ui.hud.meter2(null);
    this.flies.forEach(f => { f.alive = false; }); this.hatch = new Set();
    this.dragons.forEach((d, i) => { d.alive = chapter < 2; d.obj.visible = d.alive; d.home.set(Math.cos(i * 1.3) * 14, 1.4, Math.sin(i * 1.3) * 14 + (chapter === 1 ? 0 : 0)); if (chapter === 1) d.home.set(30 + i * 6, 1.4, -10 + i * 5); });
    this.heron.obj.visible = chapter === 1; this.fan.visible = chapter === 1;
    this.heron.alarm = 0; this.heron.mode = 'walk'; this.heron.goal = null; this.heron.pos.set(50, 0, 2); this.heron.wp = 0;
    this.fish.obj.visible = chapter === 0; this.fish.mode = 'patrol';
    this.snake.obj.visible = false; this.snake.mode = 'off';
    this.chorus.forEach(c => { c.on = false; c.obj.visible = false; });
    this.beat.group.visible = false; this.calling = null;
    this.pads.forEach(p => { p.sink = 0; p.down = 0; });
    this.blooms.forEach(p => { p.visited = false; p.flower.material.emissiveIntensity = 0; p.flower.scale.setScalar(1); });
    this.caught = 0; this.bloomsDone = 0; this.stoneIdx = 0; this.danger = 0;
    if (chapter === 0) {
      this.setMood('dawn');
      this.placeOnLog(); this.camYaw = 0.25;
      this.spark.place(V(BLOOMS[0][0], 2.4, BLOOMS[0][1]));
      ui.hud.chapter('I · Lily Road');
      await ui.card('I', 'Lily Road', 'Mist on the pond. Six water lilies opened in the night. Visit every one, then reach the willow.');
      ui.hud.obj('Land on all six water lilies');
      this.prompt('Hold <kbd>Space</kbd> to crouch, aim with the <kbd>Mouse</kbd>, let go to leap · the ring shows where you land', 7000);
    } else if (chapter === 1) {
      this.setMood('dusk');
      P.pos.set(25, 0, 1); P.yaw = -Math.PI / 2; this.camYaw = -Math.PI / 2 + 0.25;
      this.spark.place(V(SWARMS[0][0], 3, SWARMS[0][1]));
      this.hatch = new Set(); this.moveHatch(true);
      ui.hud.chapter('II · The Hatch');
      await ui.card('II', 'The Hatch', 'Late sun over the shallows and the mayflies are rising. Eat. Something tall is hunting too.');
      ui.hud.alert('You can dive now', false, 2400); audio.chime(587);
      ui.hud.obj('Eat 40 mayflies. Catches in mid-air count double');
      this.prompt('<kbd>F</kbd> or click for the tongue · hide in reeds or hold <kbd>C</kbd> in deep water when the heron looks your way', 7000);
    } else {
      this.setMood('night');
      this.placeOnLog(); this.camYaw = 0.25;
      this.stoneIdx = 0;
      const s = STONES[0]; this.spark.place(V(s.x, s.h + 2.2, s.z));
      ui.hud.chapter('III · The Chorus');
      await ui.card('III', 'The Chorus', 'Night. The pond will sing if someone starts it. Call from the three stones, in the gaps between the others.');
      ui.hud.alert('You can call now', false, 2400); audio.chime(523);
      ui.hud.obj('Reach the first calling stone');
      this.prompt('Follow the light across the pads', 5000);
    }
    this.surfaceAt(P.pos.x, P.pos.z, this._s);
    if (P.state !== 'water') P.pos.y = this._s.y;
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  placeOnLog() { const P = this.player; P.pos.set(LOG.x, this.logTop, LOG.z - 0.3); P.yaw = 0; P.state = 'land'; }

  updateHud() {
    if (this.chapter === 0) ui.hud.ticks(this.bloomsDone, 6);
    else if (this.chapter === 1) ui.hud.ticks(Math.min(40, this.caught), 40);
    else ui.hud.ticks(this.stoneIdx, 4);
  }

  // ---------- the world under your feet ----------
  // what you would stand on at x, z: a pad, a stone, the log, mud, or water
  surfaceAt(x, z, out = {}) {
    for (const s of this.solids) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (s.log) { const lx = (x - s.x) * Math.cos(0.25) - (z - s.z) * Math.sin(0.25), lz = (x - s.x) * Math.sin(0.25) + (z - s.z) * Math.cos(0.25); if (Math.abs(lx) < 0.45 && Math.abs(lz) < 2.6) { out.y = this.logTop; out.kind = 'land'; out.pad = null; out.solid = s; return out; } continue; }
      if (d < s.r) { out.y = s.top; out.kind = 'land'; out.pad = null; out.solid = s; return out; }
    }
    for (const p of this.pads) {
      if (p.y < -0.08) continue;
      const dx = x - p.x, dz = z - p.z;
      if (dx * dx + dz * dz < p.r * p.r * 0.96) { out.y = p.y + 0.03; out.kind = 'pad'; out.pad = p; out.solid = null; return out; }
    }
    const g = H(x, z);
    out.pad = null; out.solid = null;
    if (g > 0.02) { out.y = g; out.kind = 'land'; }
    else if (g > -0.3) { out.y = Math.max(g, -0.1); out.kind = 'wade'; }
    else { out.y = 0; out.kind = 'water'; }
    return out;
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    this.wu.uT.value = t;
    for (const tm of this.timers) { tm.t -= dt; if (tm.t <= 0 && tm.ch === this.chapter) tm.fn(); }
    this.timers = this.timers.filter(tm => tm.t > 0 && tm.ch === this.chapter);
    if (this.state === 'play') this.control(dt, t);
    if (this.state === 'play' || this.state === 'cine' || this.state === 'final') this.simulate(dt, t);
    if (this.state === 'attract') this.attract(dt, t); else this.updateCamera(dt);
    this.updatePads(dt);
    this.bloomsUpdate(dt, t);
    if (this.chapter === 0) this.fishUpdate(dt, t);
    if (this.chapter === 1) { this.fliesUpdate(dt, t); this.heronUpdate(dt, t); }
    if (this.chapter < 2) this.dragonsUpdate(dt, t);
    if (this.chapter === 2) { this.chorusUpdate(dt, t); this.snakeUpdate(dt, t); }
    this.spark.update(dt);
    this.splashFx.update(dt, 0, 1.4); this.glow.update(dt, 0.5, 1.2);
    this.mist.update(this.camera); this.flyers.update(this.camera);
    const P = this.player;
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).addScaledVector(this.sunDir, 70); }
    else this.sun.position.copy(this.sunDir).multiplyScalar(100);
    this.sky.position.copy(this.camera.position);
    this.moon.position.copy(this.camera.position).addScaledVector(this.sunDir, 400);
    this.moonDisc.position.copy(this.camera.position).addScaledVector(this.sunDir, 420); this.moonDisc.lookAt(this.camera.position);
    const u = this.engine.grade.uniforms;
    const pp = P.pos.clone().add(V(0, 0.3, 0)).project(this.camera);
    u.uFocus.value = damp(u.uFocus.value, clamp(pp.y * 0.5 + 0.5, 0.25, 0.75), 6, dt);
    const under = P.under > 0.5 ? 1 : 0;
    this._underK = damp(this._underK || 0, under, 6, dt);
    u.uSat.value = lerp(meta.grade.sat, 0.7, this._underK);
  }

  control(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.35, 0.8);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 2.1 * dt;
    if (this.calling) return this.callControl(dt, t);
    const aim = V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const grounded = P.state !== 'air';
    const inWater = P.state === 'water';
    // dive
    const wantDive = this.chapter >= 1 && inWater && input.down('KeyC') && P.breath > 0.02;
    P.under = damp(P.under, wantDive ? 1 : 0, 5, dt);
    P.breath = clamp(P.breath + (wantDive ? -0.12 : 0.2) * dt, 0, 1);
    if (this.chapter >= 1) { ui.hud.ability('dive', P.breath, false); if (P.under > 0.3 || P.breath < 1) ui.hud.meter2(P.breath, 'Breath'); else if (this.chapter === 1) ui.hud.meter2(null); }
    // charge a leap
    const maxC = inWater ? 0.55 : 1;
    if (grounded && input.down('Space') && P.under < 0.3) {
      P.charge = Math.min(maxC, P.charge + dt / 0.75);
      if (!this._chargeSnd && P.charge > 0.25) { this._chargeSnd = true; audio.creak(); }
    }
    if (grounded && P.charge > 0 && !input.down('Space')) { this.leap(aim, P.charge); P.charge = 0; this._chargeSnd = false; return; }
    else if (!grounded) P.charge = 0;
    ui.hud.ability('leap', P.charge > 0 ? P.charge / maxC : 1, P.charge >= maxC * 0.99);
    // little hops and paddling
    if (grounded && P.charge === 0) {
      if (inWater) {
        const sp = (wantDive ? 1.8 : 2.6) * fwd;
        P.vel.x = damp(P.vel.x, aim.x * sp, 3, dt); P.vel.z = damp(P.vel.z, aim.z * sp, 3, dt);
        if (Math.abs(fwd) > 0.1) P.swim += dt * 7;
      } else {
        P.vel.x = damp(P.vel.x, 0, 14, dt); P.vel.z = damp(P.vel.z, 0, 14, dt);
        P.hopT -= dt;
        if (Math.abs(fwd) > 0.1 && P.hopT <= 0) { this.hop(aim.clone().multiplyScalar(Math.sign(fwd))); }
      }
    }
    if (grounded && P.charge > 0) { P.vel.x = damp(P.vel.x, 0, 12, dt); P.vel.z = damp(P.vel.z, 0, 12, dt); P.yaw = angleDamp(P.yaw, this.camYaw, 14, dt); }
    // tongue
    P.tongueT = Math.max(0, P.tongueT - dt);
    if ((input.hit('KeyF') || input.mouse.clicked) && P.tongueT <= 0 && P.under < 0.5) this.flick();
    ui.hud.ability('tongue', 1 - P.tongueT / 0.4, false);
    if (this.chapter === 2) ui.hud.ability('call', 1, false);
    if (this.chapter === 2 && input.hit('KeyQ')) { audio.croak(210, 0, 0.05, 5); P.sacK = 1; }
  }

  hop(dir) {
    const P = this.player;
    P.vel.copy(dir).multiplyScalar(3.1); P.vy = 3.6; P.state = 'air'; P.hopT = 0.36; P.airT = 0; P.pad = null; P.yaw = Math.atan2(-dir.x, -dir.z);
    P.small = true;
    audio.step();
  }

  leap(dir, c) {
    const P = this.player;
    const h = 2.4 + 9.8 * c, vy = 4 + 4.6 * c;
    P.vel.copy(dir).multiplyScalar(h); P.vy = vy; P.state = 'air'; P.airT = 0; P.small = false; P.yaw = this.camYaw;
    if (P.pad) { P.pad.vy -= 1.4 * (0.4 + c); this.ripple(P.pad.x, P.pad.z, 0.5); }
    else if (this._s.kind === 'water' || this._s.kind === 'wade') { this.ripple(P.pos.x, P.pos.z, 0.8); this.splashFx.emit(P.pos, 14, 2.5, 0.6, 0.25); audio.splash(); }
    P.pad = null;
    audio.dash();
    this.shake(0.05 + c * 0.1);
    if (c > 0.9) this.hitstop(30);
    this.leapC = c;
  }

  // ballistic landing point for the preview
  predict(dir, c, outPts) {
    const P = this.player;
    const h = 2.4 + 9.8 * c, vy0 = 4 + 4.6 * c;
    const p = P.pos.clone(), v = dir.clone().multiplyScalar(h); let vy = vy0;
    const s = {}; const step = 1 / 40;
    for (let i = 0; i < 120; i++) {
      p.addScaledVector(v, step); vy -= G * step; p.y += vy * step;
      if (outPts && i % 2 === 0 && outPts.length < 26) outPts.push(p.clone());
      this.surfaceAt(p.x, p.z, s);
      if (vy < 0 && p.y <= s.y) { p.y = s.y; return { p, s }; }
    }
    return { p, s };
  }

  flick() {
    const P = this.player;
    P.tongueT = 0.4; this.tongueShow = 0.15;
    const fwd = V(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    const head = P.pos.clone().addScaledVector(fwd, 0.32).add(V(0, 0.2, 0));
    let best = null, bd = 2.8, kind = null;
    const consider = (pos, k, ref) => {
      const to = pos.clone().sub(head); const d = to.length();
      const f = to.normalize().dot(this.aimDir());
      if (d < bd && f > 0.25) { bd = d; best = ref; kind = k; }
    };
    if (this.chapter === 1) for (const f of this.flies) if (f.alive) consider(f.pos, 'fly', f);
    for (const d of this.dragons) if (d.alive && d.obj.visible) consider(d.pos, 'dragon', d);
    this.tongueTarget = best ? (kind === 'fly' ? best.pos : best.pos).clone() : head.clone().addScaledVector(this.aimDir(), 2.2);
    audio.grab();
    if (!best) return;
    const air = P.state === 'air';
    if (kind === 'fly') {
      best.alive = false; best.t = 7 + Math.random() * 4;
      this.caught += air ? 2 : 1;
      this.addScore(air ? 400 : 160, best.pos, air ? 'air snap' : 'snap');
      audio.eat(this.caught);
    } else {
      best.alive = false; best.obj.visible = false;
      this.addScore(700, best.pos, 'dragonfly'); audio.chime(740);
      P.hp = Math.min(1, P.hp + 0.2);
    }
    this.glow.emit(best.pos, 14, 2, 0.5, 0.3);
    this.hitstop(air ? 70 : 40); this.shake(0.06);
    this.updateHud();
  }
  aimDir() { const P = this.player; return V(-Math.sin(P.yaw), 0.18, -Math.cos(P.yaw)).normalize(); }

  simulate(dt, t) {
    const P = this.player;
    const s = this._s || (this._s = {});
    if (P.state === 'air') {
      P.airT += dt;
      P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
      P.vy -= G * dt; P.pos.y += P.vy * dt;
      this.surfaceAt(P.pos.x, P.pos.z, s);
      if (P.vy < 0 && P.pos.y <= s.y) this.landOn(s);
    } else {
      // ride whatever you stand on; the water carries you gently
      P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
      this.surfaceAt(P.pos.x, P.pos.z, s);
      if (s.kind === 'water') {
        if (P.state !== 'water') { P.state = 'water'; this.splashAt(P.pos, 0.6); }
        P.pos.y = damp(P.pos.y, -0.14 - P.under * 0.55 + Math.sin(t * 2) * 0.02, 8, dt);
      } else {
        // climbing out of the water onto a pad or a bank
        if (P.state === 'water' && s.y > 0.4) { P.pos.x -= P.vel.x * dt; P.pos.z -= P.vel.z * dt; this.surfaceAt(P.pos.x, P.pos.z, s); }
        else { P.state = s.kind === 'wade' ? 'wade' : 'land'; P.pad = s.pad; P.pos.y = s.y; }
        if (P.state === 'water') P.pos.y = damp(P.pos.y, -0.14, 8, dt);
      }
    }
    P.pos.x = clamp(P.pos.x, -75, 75); P.pos.z = clamp(P.pos.z, -60, 60);
    if (P.pad && P.pad.kind === 'soft' && P.state !== 'air') {
      P.pad.sink += dt;
      if (P.pad.sink > 0.15 && !P.pad.warned) { P.pad.warned = true; audio.creak(); }
    }
    // pose
    P.ext = damp(P.ext, P.state === 'air' && P.vy > -2 && !P.small ? 1 : P.state === 'air' ? 0.35 : 0, P.state === 'air' ? 14 : 9, dt);
    P.land = damp(P.land, P.state === 'air' && P.vy < 0 ? 1 : 0, 8, dt);
    P.sacK = damp(P.sacK, 0, 5, dt);
    P.sac.scale.setScalar(0.01 + P.sacK * 1.1);
    P.sac.material.emissiveIntensity = P.sacK * (this.mood === 'night' ? 1.4 : 0.3);
    frogPose(P.bones, t, { crouch: P.charge, ext: P.ext, land: P.land, water: P.state === 'water' ? 1 : 0, swim: P.swim, look: P.state === 'air' ? clamp(-P.vy * 0.04, -0.3, 0.3) : 0 });
    P.obj.position.copy(P.pos);
    const tilt = P.state === 'air' ? clamp(-P.vy * 0.05, -0.5, 0.5) : 0;
    P.obj.rotation.set(tilt, P.yaw, 0, 'YXZ');
    // tongue
    if (this.tongueShow > 0) {
      this.tongueShow -= dt;
      const head = P.pos.clone().add(V(-Math.sin(P.yaw) * 0.32, 0.18, -Math.cos(P.yaw) * 0.32));
      const k = Math.sin(clamp(1 - this.tongueShow / 0.15, 0, 1) * Math.PI);
      this.tongue.visible = true; this.tongue.position.copy(head); this.tongue.lookAt(this.tongueTarget); this.tongue.scale.set(1, 1, head.distanceTo(this.tongueTarget) * k);
    } else this.tongue.visible = false;
    // leap preview
    const showArc = this.state === 'play' && P.charge > 0.04;
    this.arc.visible = this.ring.visible = showArc;
    if (showArc) {
      const pts = []; const r = this.predict(V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)), P.charge, pts);
      const a = this.arc.geometry.attributes.position;
      for (let i = 0; i < 26; i++) { const q = pts[Math.min(i, pts.length - 1)] || P.pos; a.setXYZ(i, q.x, q.y + 0.1, q.z); }
      a.needsUpdate = true;
      this.ring.position.set(r.p.x, r.p.y + 0.04, r.p.z);
      const good = r.s.kind !== 'water';
      this.ring.material.color.set(r.s.pad?.kind === 'bloom' && !r.s.pad.visited ? '#ffd0e4' : good ? '#fff3d6' : '#9fd6ff');
      const sc = r.s.pad ? r.s.pad.r * 0.9 : 0.8; this.ring.scale.setScalar(sc + Math.sin(t * 8) * 0.03);
    }
    if (this.state === 'play') {
      ui.hud.vital(P.hp, 'Vitality');
      P.hp = Math.min(1, P.hp + dt * 0.01);
      if (P.breath <= 0 && P.under > 0.3) { P.hp -= dt * 0.2; }
      if (P.hp <= 0) return this.onFail?.(this.chapter === 1 ? 'The heron was faster. Hide in the reeds or dive when it looks your way.' : 'The pond swallowed you this time. Back to the start of the chapter.');
      this.chapterLogic(dt, t);
    }
  }

  landOn(s) {
    const P = this.player;
    P.pos.y = s.y;
    const hard = clamp(-P.vy / 12, 0, 1);
    if (s.kind === 'water') {
      P.state = 'water'; P.vel.multiplyScalar(0.25); P.vy = 0;
      this.splashAt(P.pos, 0.6 + hard);
      audio.splash();
    } else {
      P.state = s.kind === 'wade' ? 'wade' : 'land'; P.pad = s.pad; P.vel.multiplyScalar(0); P.vy = 0;
      if (s.kind === 'wade') { this.splashAt(P.pos, 0.35); audio.splash(); }
      else audio.thud();
      if (s.pad) {
        s.pad.vy -= 1.2 * (0.3 + hard); this.ripple(s.pad.x, s.pad.z, 0.5 + hard * 0.4);
        // a clean landing near the middle of a pad, from a real leap
        const d = Math.hypot(P.pos.x - s.pad.x, P.pos.z - s.pad.z) / s.pad.r;
        if (!P.small && this.state === 'play') {
          if (d < 0.38) { this.addScore(150, P.pos.clone().add(V(0, 0.6, 0)), 'dead centre'); audio.chime(880); this.glow.emit(P.pos, 10, 1.2, 0.5, 0.3); }
          else if (this.leapC > 0.6) this.addScore(60, P.pos.clone().add(V(0, 0.6, 0)), 'leap');
        }
        if (s.pad.kind === 'bloom' && !s.pad.visited && this.chapter === 0) this.visitBloom(s.pad);
      }
      this.shake(0.03 + hard * 0.12);
    }
    if (!P.small && hard > 0.6) this.hitstop(25);
  }

  splashAt(p, k) { this.splashFx.emit(V(p.x, 0.05, p.z), Math.round(10 + k * 16), 1.5 + k * 2.5, 0.6, 0.22, undefined, 0.6, V(0, 1, 0)); this.ripple(p.x, p.z, k); }
  ripple(x, z, amp) { const r = this.wu.uRip.value[this.ripN++ % 8]; r.set(x, z, shared.uTime.value, amp); }

  chapterLogic(dt, t) {
    const P = this.player;
    if (this.chapter === 0) {
      if (this.bloomsDone >= 6 && Math.hypot(P.pos.x - ISLAND.x, P.pos.z - ISLAND.z) < ISLAND.r && P.state === 'land') this.finishCh0();
    } else if (this.chapter === 1) {
      if (this.caught >= 40) this.finishCh1();
      // the hatch moves: two swarms are up at a time, and they die down and rise elsewhere
      this.hatchT -= dt;
      const left = this.flies.filter(f => f.alive).length;
      if (this.hatchT <= 0 || left < 4) this.moveHatch();
    } else if (!this.calling && this.stoneIdx < 3) {
      const st = STONES[this.stoneIdx];
      if (P.state === 'land' && this._s.solid && this._s.solid.x === st.x) this.beginCall(this.stoneIdx);
    } else if (!this.calling && this.stoneIdx === 3) {
      if (P.state === 'land' && this._s.solid && this._s.solid.x === MOON_ROCK.x) this.finale();
    }
  }

  moveHatch(first) {
    const P = this.player;
    // pick two swarms, preferring ones away from where the frog is now
    const order = SWARMS.map((w, i) => ({ i, d: Math.hypot(w[0] - P.pos.x, w[1] - P.pos.z) + Math.random() * 8 }))
      .filter(o => first || !this.hatch.has(o.i)).sort((a, b) => first ? a.d - b.d : b.d - a.d);
    const pick = first ? [order[0].i, order[1].i] : [order[0].i, order[Math.min(order.length - 1, 2)].i];
    this.hatch = new Set(pick);
    this.flies.forEach(f => { f.alive = this.hatch.has(f.si) && this.caught < 40; f.flee = 0; });
    this.hatchT = 26;
    const near = pick.reduce((a, b) => Math.hypot(SWARMS[a][0] - P.pos.x, SWARMS[a][1] - P.pos.z) < Math.hypot(SWARMS[b][0] - P.pos.x, SWARMS[b][1] - P.pos.z) ? a : b);
    this.spark.goTo(V(SWARMS[near][0], 3.4, SWARMS[near][1]));
    if (!first) { ui.hud.toast('The hatch is rising somewhere else'); audio.insect?.(); }
  }

  visitBloom(p) {
    p.visited = true; this.bloomsDone++;
    p.flower.material.emissiveIntensity = 0.8;
    this.addScore(500, p.flower.position.clone().add(V(0, 0.8, 0)), 'water lily');
    audio.chime(523 * Math.pow(2, this.bloomsDone / 12 * 2));
    this.glow.emit(V(p.x, 0.5, p.z), 30, 2.5, 0.9, 0.4, new THREE.Color('#ffc4dd'));
    this.updateHud();
    const left = this.blooms.filter(b => !b.visited);
    if (left.length) {
      const P = this.player;
      const nb = left.reduce((a, b) => (Math.hypot(a.x - P.pos.x, a.z - P.pos.z) < Math.hypot(b.x - P.pos.x, b.z - P.pos.z) ? a : b));
      this.spark.goTo(V(nb.x, 2.4, nb.z));
      ui.hud.toast(`${6 - left.length} of 6`);
    } else {
      ui.hud.obj('Leap to the willow island');
      this.spark.goTo(V(ISLAND.x, 3, ISLAND.z));
      ui.hud.toast('All six. Now the willow.');
    }
  }

  async finishCh0() {
    this.state = 'cine';
    this.addScore(1000, this.player.pos.clone().add(V(0, 1, 0)), 'willow');
    audio.swell();
    this.later(1.6, () => { this.state = 'play'; this.complete(1); });
  }

  async finishCh1() {
    if (this._ch1done) return; this._ch1done = true;
    this.state = 'cine';
    ui.hud.toast('Full. The sun is going down.');
    this.addScore(800, this.player.pos.clone().add(V(0, 1, 0)), 'the hatch');
    this.heron.mode = 'leave';
    audio.swell();
    this.later(2.2, () => { this._ch1done = false; this.state = 'play'; this.complete(2); });
  }

  async complete(next) {
    if (this.state !== 'play') return;
    this.state = 'cine';
    await ui.fade(true);
    this.start(next);
    ui.fade(false);
  }

  // ---------- pads and flowers ----------
  updatePads(dt, all) {
    const o = this._po || (this._po = new THREE.Object3D());
    const on = this.player?.pad;
    for (const p of this.pads) {
      // springy bob, and soft pads give way under you
      const target = p.base - (p.sink > 0.9 ? Math.min(0.5, (p.sink - 0.9) * 0.8) : 0);
      if (p.sink > 0.9 && p !== on) p.sink += dt; // keeps going down for a moment after you leave
      if (p.sink > 3.6) { p.sink = 0; p.warned = false; }
      if (p.sink > 0 && p !== on && p.sink < 0.9) p.sink = Math.max(0, p.sink - dt);
      p.vy += ((target - p.y) * 60 - p.vy * 6) * dt;
      p.y += p.vy * dt;
      o.position.set(p.x, p.y, p.z); o.rotation.set(0, p.rot, 0); o.scale.set(p.r, 1, p.r); o.updateMatrix();
      this.padMesh.setMatrixAt(p.i, o.matrix);
      if (p.flower) p.flower.position.set(p.x + p.r * 0.35, p.y, p.z - p.r * 0.2);
    }
    this.padMesh.instanceMatrix.needsUpdate = true;
    if (on && on.y < -0.08 && this.player.state !== 'air') { this.player.state = 'water'; this.player.pad = null; this.splashAt(this.player.pos, 0.5); audio.splash(); ui.hud.alert('That pad was rotten', true, 1400); }
  }
  bloomsUpdate(dt, t) {
    this.blooms.forEach((b, i) => {
      const open = b.visited ? 1.18 : 1 + Math.sin(t * 1.5 + i) * 0.03;
      b.flower.scale.setScalar(damp(b.flower.scale.x, open, 4, dt));
      b.flower.rotation.y = t * 0.1 + i;
      b.flower.material.emissiveIntensity = damp(b.flower.material.emissiveIntensity, this.mood === 'night' ? 0.6 : b.visited ? 0.2 : 0, 2, dt);
    });
  }

  // ---------- creatures ----------
  fishUpdate(dt, t) {
    const F = this.fish, P = this.player;
    F.cool -= dt;
    const inDeep = P.state === 'water' && H(P.pos.x, P.pos.z) < -1;
    const d = Math.hypot(P.pos.x - F.pos.x, P.pos.z - F.pos.z);
    let target, speed;
    if (inDeep && d < 11 && F.cool <= 0 && this.state === 'play') {
      if (F.mode !== 'chase') { F.mode = 'chase'; ui.hud.alert('Something big is under you', true, 1500); audio.alert(); }
      target = P.pos; speed = 4.2;
    } else {
      F.mode = 'patrol'; F.a += dt * 0.12;
      target = V(Math.cos(F.a) * 13, 0, Math.sin(F.a) * 11 + 2); speed = 2;
    }
    const want = Math.atan2(-(target.x - F.pos.x), -(target.z - F.pos.z));
    F.yaw = angleDamp(F.yaw, want, 2.5, dt);
    F.pos.x -= Math.sin(F.yaw) * speed * dt; F.pos.z -= Math.cos(F.yaw) * speed * dt;
    F.pos.y = damp(F.pos.y, F.mode === 'chase' ? -0.55 : Math.max(H(F.pos.x, F.pos.z) + 0.5, -1.8), 2, dt);
    if (H(F.pos.x, F.pos.z) > -0.9) { F.yaw += dt * 2; }
    F.obj.position.copy(F.pos); F.obj.rotation.set(0, F.yaw + Math.sin(t * 3) * 0.08, 0);
    if (F.mode === 'chase' && d < 1.1) {
      F.cool = 4; F.mode = 'patrol';
      this.hurt(0.34);
      P.vy = 6.5; P.state = 'air'; P.small = true; P.airT = 0; P.vel.set(Math.sin(F.yaw) * -2, 0, Math.cos(F.yaw) * -2);
      this.splashAt(P.pos, 1.4); audio.splash();
    }
  }

  hurt(k) {
    const P = this.player;
    P.hp -= k; this.breakCombo();
    this.engine.grade.uniforms.uHurt.value = 0.8;
    audio.hurt(); this.shake(0.4); this.hitstop(60);
  }

  dragonsUpdate(dt, t) {
    this.dragons.forEach((d, i) => {
      if (!d.alive) return;
      d.t += dt;
      const a = d.t * 0.35 + d.seed;
      // darting flight: smooth loops with sudden short dashes
      const dash = Math.pow(Math.max(0, Math.sin(d.t * 0.9 + d.seed)), 18) * 3;
      d.pos.set(d.home.x + Math.cos(a) * 5 + Math.sin(a * 2.3) * 2 + dash, d.home.y + Math.sin(d.t * 1.7) * 0.4, d.home.z + Math.sin(a) * 5);
      d.obj.position.copy(d.pos);
      const v = V(-Math.sin(a) * 5, 0, Math.cos(a) * 5);
      d.obj.rotation.set(0, Math.atan2(-v.x, -v.z), Math.sin(d.t * 3) * 0.1);
      d.wings.children.forEach((w, k) => { w.rotation.z = (k % 2 ? -1 : 1) * Math.sin(t * 60 + k) * 0.5; });
    });
  }

  fliesUpdate(dt, t) {
    const o = this._fo || (this._fo = new THREE.Object3D());
    const gp = this.flyGlow.geometry.attributes.position;
    const P = this.player;
    this.flies.forEach((f, i) => {
      if (!f.alive) { f.t -= dt; if (f.t <= 0 && this.caught < 40 && this.hatch.has(f.si)) { f.alive = true; f.flee = 0; } o.position.set(0, -50, 0); o.updateMatrix(); this.flyMesh.setMatrixAt(i, o.matrix); gp.setXYZ(i, 0, -50, 0); return; }
      f.a += dt * f.sp;
      // the swarm rises and falls; flies near a frog scatter upward
      const close = Math.hypot(f.pos.x - P.pos.x, f.pos.z - P.pos.z) < 1.8 && P.state !== 'air';
      f.flee = damp(f.flee || 0, close ? 1 : 0, close ? 3 : 0.6, dt);
      const near = f.flee * 1.6;
      f.pos.set(f.c.x + Math.cos(f.a) * f.r, f.h + Math.sin(t * 1.3 + f.seed) * 0.35 + near + Math.sin(f.a * 3) * 0.2, f.c.z + Math.sin(f.a * 1.3) * f.r);
      o.position.copy(f.pos); o.rotation.set(0, -f.a, Math.sin(t * 30 + i) * 0.4); o.updateMatrix();
      this.flyMesh.setMatrixAt(i, o.matrix);
      gp.setXYZ(i, f.pos.x, f.pos.y, f.pos.z);
    });
    this.flyMesh.instanceMatrix.needsUpdate = true; gp.needsUpdate = true;
    this.flyMesh.visible = this.flyGlow.visible = true;
  }

  hidden() {
    const P = this.player;
    if (P.under > 0.6) return true;
    return CLUMPS.some(([x, z, r]) => Math.hypot(P.pos.x - x, P.pos.z - z) < r * 0.85) && P.state !== 'air';
  }

  heronUpdate(dt, t) {
    const Hn = this.heron, P = this.player;
    Hn.t += dt;
    let speed = 0;
    // it hunts where the frogs feed: every stop is somewhere around a live swarm
    if (!Hn.goal || Hn.goalFor !== Hn.wp) {
      const live = [...(this.hatch || [])]; const si = live.length ? live[(Math.random() * live.length) | 0] : 0;
      const a = Math.random() * 6.28, r = 4 + Math.random() * 3;
      Hn.goal = [SWARMS[si][0] + Math.cos(a) * r, SWARMS[si][1] + Math.sin(a) * r]; Hn.goalFor = Hn.wp;
    }
    if (Hn.mode === 'walk') {
      const w = Hn.goal; const to = V(w[0] - Hn.pos.x, 0, w[1] - Hn.pos.z);
      if (to.length() < 0.6) { Hn.mode = 'watch'; Hn.t = 0; }
      else { speed = 1.3; Hn.yaw = angleDamp(Hn.yaw, Math.atan2(-to.x, -to.z), 3, dt); }
    } else if (Hn.mode === 'watch') {
      // stands still and sweeps its head
      Hn.look = Math.sin(Hn.t * 0.8) * 0.9;
      if (Hn.t > 4.5) { Hn.mode = 'walk'; Hn.wp++; Hn.look = 0; }
    } else if (Hn.mode === 'stalk') {
      const to = V(P.pos.x - Hn.pos.x, 0, P.pos.z - Hn.pos.z);
      Hn.yaw = angleDamp(Hn.yaw, Math.atan2(-to.x, -to.z), 5, dt); Hn.look = damp(Hn.look, 0, 5, dt);
      speed = 2.6;
      if (this.hidden()) { Hn.alarm -= dt * 0.5; if (Hn.alarm < 0.4) { Hn.mode = 'watch'; Hn.t = 0; ui.hud.toast('It lost you'); } }
      else if (to.length() < 1.9 && Hn.strikeT <= 0) { Hn.strikeT = 0.45; audio.whoosh(); }
    } else if (Hn.mode === 'leave') { speed = 2; Hn.yaw = angleDamp(Hn.yaw, Math.PI * 0.5, 1, dt); }
    Hn.pos.x -= Math.sin(Hn.yaw) * speed * dt; Hn.pos.z -= Math.cos(Hn.yaw) * speed * dt;
    Hn.pos.y = Math.max(H(Hn.pos.x, Hn.pos.z), -0.4);
    // strike
    if (Hn.strikeT > 0) {
      Hn.strikeT -= dt;
      if (Hn.strikeT <= 0.2 && !Hn.hit) {
        Hn.hit = true;
        const d = Math.hypot(P.pos.x - Hn.pos.x, P.pos.z - Hn.pos.z);
        if (d < 2.3 && !this.hidden()) { this.hurt(0.3); Hn.grace = 5; P.vy = 5; P.state = 'air'; P.small = true; P.airT = 0; P.vel.set(Math.sign(P.pos.x - Hn.pos.x) * 3, 0, Math.sign(P.pos.z - Hn.pos.z) * 3); Hn.alarm = 0.3; Hn.mode = 'watch'; Hn.t = 0; }
        else this.splashAt(V(Hn.pos.x - Math.sin(Hn.yaw) * 1.6, 0, Hn.pos.z - Math.cos(Hn.yaw) * 1.6), 0.6);
      }
    } else Hn.hit = false;
    // can it see you?
    if (this.state === 'play' && Hn.mode !== 'leave') {
      const to = V(P.pos.x - Hn.pos.x, 0, P.pos.z - Hn.pos.z); const d = to.length();
      const gaze = Hn.yaw + Hn.look;
      const fwd = V(-Math.sin(gaze), 0, -Math.cos(gaze));
      const inCone = d < 10 && to.normalize().dot(fwd) > Math.cos(0.62);
      const moving = P.state === 'air' || Math.hypot(P.vel.x, P.vel.z) > 0.4;
      Hn.grace = Math.max(0, (Hn.grace || 0) - dt);
      if (inCone && !this.hidden() && Hn.grace <= 0) Hn.alarm += dt * (moving ? 1.3 : d < 4.5 ? 0.45 : 0);
      else Hn.alarm -= dt * 0.25;
      Hn.alarm = clamp(Hn.alarm, 0, 1.2);
      if (Hn.alarm >= 1 && Hn.mode !== 'stalk') { Hn.mode = 'stalk'; ui.hud.alert('The heron has seen you', true, 1600); audio.alert(); }
      if (this.chapter === 1 && P.under < 0.3) ui.hud.meter2(Hn.alarm > 0.05 ? clamp(Hn.alarm, 0, 1) : null, Hn.mode === 'stalk' ? 'Seen · hide or dive' : 'Heron');
      this.engine.grade.uniforms.uHurt.value = Math.max(this.engine.grade.uniforms.uHurt.value, Hn.mode === 'stalk' ? 0.15 : 0);
    }
    // pose: walking legs, neck strike, head sweep
    Hn.ph += speed * dt * 3;
    heronPose(Hn.bones, Hn.ph, clamp(speed / 1.3, 0, 1), t, { look: Hn.look, strike: Hn.strikeT > 0 ? Math.sin((0.45 - Hn.strikeT) / 0.45 * Math.PI) : 0, alert: Hn.mode === 'stalk' ? 1 : 0 });
    Hn.obj.position.copy(Hn.pos); Hn.obj.rotation.y = Hn.yaw;
    this.fan.position.set(Hn.pos.x, 0.03, Hn.pos.z); this.fan.rotation.y = Hn.yaw + Hn.look;
    this.fan.material.uniforms.uC.value.set(Hn.mode === 'stalk' ? '#ff8a6a' : '#ffe6b0');
    if (Hn.mode === 'walk' && Math.random() < dt * 1.5) this.ripple(Hn.pos.x, Hn.pos.z, 0.3);
  }

  // ---------- the chorus ----------
  beginCall(i) {
    const st = STONES[i], P = this.player;
    this.calling = { i, t: -1.2, beat: [0.66, 0.58, 0.52][i], need: [10, 12, 14][i], got: 0, bars: [], used: new Set(), last: -1 };
    P.pos.set(st.x, st.h, st.z); P.vel.set(0, 0, 0);
    this.beat.group.visible = true; this.beat.group.position.set(st.x, 0.04, st.z); this.beat.group.scale.setScalar((st.r * 1.15 + 1.3) / 2.6);
    this.danger = 0;
    ui.hud.obj(`Call in the gaps · ${this.calling.need} good calls`);
    this.prompt('Press <kbd>Q</kbd> as the light passes a <b>pale</b> mark · the dark marks belong to the others', 6000);
    audio.chime(440);
    this.spark.goTo(V(st.x, st.h + 3.5, st.z));
    // the neighbours who already sit here
    this.seatChorus(i, 3);
  }

  seatChorus(i, n) {
    const st = STONES[i];
    let k = 0;
    for (const c of this.chorus) {
      if (k >= n) break;
      if (c.on) continue;
      const a = (this.chorus.indexOf(c) * 2.4) + i, r = st.r + 1.2 + (k % 2) * 0.8;
      const x = st.x + Math.cos(a) * r, z = st.z + Math.sin(a) * r;
      const s = this.surfaceAt(x, z, {});
      c.on = true; c.obj.visible = true; c.obj.position.set(x, s.kind === 'water' ? -0.08 : s.y, z); c.obj.rotation.y = Math.atan2(-(st.x - x), -(st.z - z)); c.born = 1; c.stone = i;
      k++;
    }
  }

  // eight beats round the ring; the others own some of them
  newBar(c) {
    const own = [3, 4, 4][c.i] + (Math.random() < 0.4 ? 1 : 0);
    const bar = new Array(8).fill(false);
    let k = 0; while (k < own) { const j = (Math.random() * 8) | 0; if (!bar[j]) { bar[j] = true; k++; } }
    return bar;
  }

  callControl(dt, t) {
    const c = this.calling, P = this.player;
    c.t += dt;
    const b = c.t / c.beat;
    const barIdx = Math.floor(b / 8);
    while (c.bars.length <= barIdx + 1) c.bars.push(this.newBar(c));
    const bar = c.bars[Math.max(0, barIdx)];
    // the neighbours call on their beats
    const cur = Math.floor(b);
    if (cur !== c.last && c.t >= 0) {
      c.last = cur;
      const prev = cur - 1, pb = c.bars[Math.floor(prev / 8)];
      // an open beat that went by without a call
      if (prev >= 0 && pb && !pb[((prev % 8) + 8) % 8] && !c.used.has(prev)) { this.danger = Math.min(1, this.danger + 0.05); }
      if (bar[cur % 8]) {
        const singers = this.chorus.filter(x => x.on && x.stone === c.i);
        const who = singers[cur % Math.max(1, singers.length)];
        if (who) { who.k = 1; audio.croak(who.pitch, 0, 0.035, 3); }
      } else audio.beep(1320);
    }
    // your call
    if (input.hit('KeyQ') && c.t >= -0.2) {
      P.sacK = 1;
      const nearest = Math.round(b), off = (b - nearest) * c.beat;
      const nb = c.bars[Math.floor(nearest / 8)] || bar;
      const slot = ((nearest % 8) + 8) % 8;
      if (Math.abs(off) < 0.15 && !nb[slot] && !c.used.has(nearest)) {
        c.used.add(nearest); c.got++;
        const perfect = Math.abs(off) < 0.06;
        audio.croak(240 + c.got * 6, 0, 0.06, 5);
        this.addScore(perfect ? 260 : 150, P.pos.clone().add(V(0, 0.9, 0)), perfect ? 'perfect' : 'call');
        this.beat.flash(slot, perfect ? '#fff4c8' : '#ffe0a0');
        this.danger = Math.max(0, this.danger - 0.12);
        if (c.got % 2 === 0) this.seatChorus(c.i, 1);
        ui.hud.obj(`Call in the gaps · ${c.need - c.got} left`);
        if (c.got >= c.need) return this.endCall();
      } else {
        audio.croak(150, 0, 0.05, 2);
        this.beat.flash(slot, '#ff7a5a');
        this.danger = Math.min(1, this.danger + (nb[slot] ? 0.3 : 0.18));
        this.breakCombo();
        ui.hud.toast(nb[slot] ? 'Clash. That beat was taken' : 'Off the beat');
      }
    }
    this.danger = Math.max(0, this.danger - dt * 0.03);
    ui.hud.meter2(this.danger, this.danger > 0.6 ? 'Something heard you · steady' : 'Noise');
    if (this.danger >= 0.97 && this.snake.mode === 'off') this.snakeStrike();
    this.beat.update(b, bar, c.bars[barIdx + 1], dt);
    // stay put on the stone, facing out over the water
    P.vel.set(0, 0, 0); P.charge = 0;
    P.yaw = angleDamp(P.yaw, this.camYaw, 4, dt);
    ui.hud.ability('call', 1, false);
  }

  endCall() {
    const c = this.calling;
    this.calling = null;
    this.beat.group.visible = false;
    this.stoneIdx = c.i + 1;
    this.addScore(900, this.player.pos.clone().add(V(0, 1, 0)), 'chorus');
    audio.chime(392 + c.i * 98); ui.hud.meter2(null);
    this.chorus.filter(x => x.on && x.stone === c.i).forEach((x, k) => this.later(k * 0.12, () => { x.k = 1; audio.croak(x.pitch, 0, 0.03, 3); }));
    this.updateHud();
    if (this.stoneIdx < 3) {
      const s = STONES[this.stoneIdx];
      ui.hud.obj('Reach the next calling stone'); ui.hud.toast(`${this.stoneIdx} of 3 stones singing`);
      this.spark.goTo(V(s.x, s.h + 2.4, s.z));
    } else {
      ui.hud.obj('Leap to the moon rock and lead them all');
      ui.hud.toast('The whole pond is listening');
      this.spark.goTo(V(MOON_ROCK.x, MOON_ROCK.h + 2.6, MOON_ROCK.z));
    }
  }

  chorusUpdate(dt, t) {
    this.chorus.forEach(c => {
      if (!c.on) return;
      c.k = damp(c.k, 0, 6, dt);
      c.born = damp(c.born, 0, 3, dt);
      c.sac.scale.setScalar(0.01 + c.k * 1.15);
      c.sac.material.emissiveIntensity = c.k * 1.6;
      c.obj.scale.setScalar(1 + c.k * 0.04 - c.born * 0.6);
    });
    // fireflies drift over the pads at night
    if (Math.random() < dt * 0.6) { const p = this.pads[(Math.random() * this.pads.length) | 0]; this.glow.emit(V(p.x, 0.6 + Math.random(), p.z), 1, 0.3, 2.5, 0.35, new THREE.Color('#d8ff9a')); }
  }

  snakeStrike() {
    const c = this.calling, st = STONES[c ? c.i : 0];
    const a = Math.random() * 6.28;
    this.snake.mode = 'come'; this.snake.obj.visible = true; this.snake.t = 0;
    this.snake.pos.set(st.x + Math.cos(a) * 9, -0.05, st.z + Math.sin(a) * 9);
    ui.hud.alert('A water snake is coming', true, 1600); audio.alert();
  }
  snakeUpdate(dt, t) {
    const S = this.snake, P = this.player;
    if (S.mode === 'off') return;
    S.t += dt;
    S.uPh.value += dt * (S.mode === 'come' ? 9 : 6);
    if (S.mode === 'come') {
      const to = V(P.pos.x - S.pos.x, 0, P.pos.z - S.pos.z); const d = to.length();
      S.yaw = angleDamp(S.yaw, Math.atan2(-to.x, -to.z), 4, dt);
      const sp = 3.4;
      S.pos.x -= Math.sin(S.yaw) * sp * dt; S.pos.z -= Math.cos(S.yaw) * sp * dt;
      if (Math.random() < dt * 6) this.ripple(S.pos.x, S.pos.z, 0.25);
      // calming down by calling well makes it lose interest
      if (this.danger < 0.5) { S.mode = 'go'; ui.hud.toast('It turned away'); }
      if (d < 1.6) {
        this.hurt(0.35);
        if (this.calling) { this.calling.got = Math.max(0, this.calling.got - 3); ui.hud.obj(`Call in the gaps · ${this.calling.need - this.calling.got} left`); }
        this.danger = 0.3; S.mode = 'go';
      }
    } else if (S.mode === 'go') {
      S.yaw = angleDamp(S.yaw, S.yaw + 0.5, 1, dt);
      S.pos.x -= Math.sin(S.yaw) * 3 * dt; S.pos.z -= Math.cos(S.yaw) * 3 * dt;
      if (S.t > 6) { S.mode = 'off'; S.obj.visible = false; }
    }
    S.obj.position.copy(S.pos); S.obj.rotation.y = S.yaw;
  }

  async finale() {
    this.state = 'final';
    ui.cine(true); ui.hud.prompt(null); ui.hud.meter2(null);
    this.stoneIdx = 4; this.updateHud();
    this.addScore(2000, this.player.pos.clone().add(V(0, 1, 0)), 'the chorus');
    // everyone sits up and sings, in a wave that rolls around the pond
    this.chorus.forEach((c, i) => {
      if (!c.on) { const a = i * 0.7, r = 6 + (i % 3) * 3; const x = MOON_ROCK.x + Math.cos(a) * r, z = MOON_ROCK.z + Math.sin(a) * r; const s = this.surfaceAt(x, z, {}); c.on = true; c.obj.visible = true; c.born = 1; c.obj.position.set(x, s.kind === 'water' ? -0.08 : s.y, z); c.obj.rotation.y = Math.atan2(x - MOON_ROCK.x, z - MOON_ROCK.z) + Math.PI; }
    });
    const sing = k => this.chorus.forEach((c, i) => this.later(k + i * 0.09, () => { c.k = 1; audio.croak(c.pitch, 0, 0.03, 3); }));
    for (let k = 0; k < 4; k++) { sing(k * 2.2); this.later(k * 2.2 + 0.05, () => { this.player.sacK = 1; audio.croak(230, 0, 0.06, 5); }); }
    audio.swell();
    this.finaleT = 0;
    this.later(9, async () => {
      await ui.fade(true, true);
      ui.cine(false);
      this.state = 'done';
      this.onComplete?.();
    });
  }

  // ---------- camera ----------
  updateCamera(dt) {
    const P = this.player;
    let dist = 3.2 + P.charge * 0.6 + (P.state === 'air' && !P.small ? 0.8 : 0), pitch = 0.32 + this.camPitch;
    let look = P.pos.clone().add(V(-Math.sin(this.camYaw) * 1.4, 0.3, -Math.cos(this.camYaw) * 1.4));
    if (this.calling) { dist = 5; pitch = 0.42 + this.camPitch * 0.5; }
    if (this.state === 'final') {
      this.finaleT = (this.finaleT || 0) + dt;
      dist = 5 + this.finaleT * 2.2; pitch = 0.3 + this.finaleT * 0.05;
      this.camYaw += dt * 0.12;
      look = P.pos.clone().add(V(0, 0.5 + this.finaleT * 0.2, 0));
    }
    const off = V(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(dist);
    const want = P.pos.clone().add(off).add(V(0, 0.3, 0));
    want.y = Math.max(want.y, H(want.x, want.z) + 0.5, 0.35);
    this.camera.position.lerp(want, 1 - Math.exp(-7 * dt));
    if (this.chapter === 1 && this.heron.mode === 'stalk') look.lerp(this.heron.pos.clone().add(V(0, 1.5, 0)), 0.15);
    this.camLook.lerp(look, 1 - Math.exp(-9 * dt));
    this.camera.lookAt(this.camLook);
    const fov = 60 - P.charge * 6 + (P.state === 'air' && !P.small ? clamp(Math.hypot(P.vel.x, P.vel.z) - 5, 0, 7) : 0);
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 5, dt); this.camera.updateProjectionMatrix(); }
  }

  attract(dt, t) {
    const a = t * 0.05;
    this.camera.position.set(Math.sin(a) * 18, 3 + Math.sin(t * 0.2) * 0.6, Math.cos(a) * 18);
    this.camera.lookAt(0, 0, 0);
  }
}

// ---------- pieces ----------

function makeWater(hi) {
  // a baked depth map lets the water go clear over mud and dark over the deep
  const N = 256, data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -AREA + (i + 0.5) / N * AREA * 2, z = -AREA + (j + 0.5) / N * AREA * 2;
    const d = clamp(-H(x, z) / 3.2, 0, 1);
    data.set([d * 255, 0, 0, 255], (j * N + i) * 4);
  }
  const tex = new THREE.DataTexture(data, N, N); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const u = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uT: { value: 0 }, uDepth: { value: null }, uArea: { value: AREA },
    uShallow: { value: new THREE.Color('#6d8a6c') }, uDeep: { value: new THREE.Color('#1d3a37') },
    uZen: { value: new THREE.Color('#8db6cf') }, uHor: { value: new THREE.Color('#f1dcc6') },
    uSun: { value: V(0.6, 0.2, -0.4).normalize() }, uSunC: { value: new THREE.Color('#ffd7a6') }, uNight: { value: 0 },
    uRip: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -100, 0)) },
  }]);
  u.uDepth.value = tex;
  const m = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, fog: true, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4,
    vertexShader: `varying vec3 vW; varying float vFogDepth;
      void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vec4 mv = viewMatrix * w; vFogDepth = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uT, uArea, uNight; uniform sampler2D uDepth; uniform vec3 uShallow, uDeep, uZen, uHor, uSun, uSunC; uniform vec4 uRip[8];
      uniform vec3 fogColor; uniform float fogNear, fogFar; varying vec3 vW; varying float vFogDepth;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec2 uv = (vW.xz + uArea) / (2.0 * uArea);
        float depth = texture2D(uDepth, uv).r * 3.2;
        // gentle wind ripples plus the rings that splashes leave
        vec2 p = vW.xz;
        float e = 0.15;
        float a0 = n(p * 1.3 + uT * vec2(0.3, 0.2)) + n(p * 3.1 - uT * vec2(0.2, 0.5)) * 0.5;
        float ax = n((p + vec2(e, 0.0)) * 1.3 + uT * vec2(0.3, 0.2)) + n((p + vec2(e, 0.0)) * 3.1 - uT * vec2(0.2, 0.5)) * 0.5;
        float az = n((p + vec2(0.0, e)) * 1.3 + uT * vec2(0.3, 0.2)) + n((p + vec2(0.0, e)) * 3.1 - uT * vec2(0.2, 0.5)) * 0.5;
        vec2 g = vec2(ax - a0, az - a0) / e * 0.05;
        for (int i = 0; i < 8; i++) {
          vec4 r = uRip[i]; float age = uT - r.z; if (age < 0.0 || age > 4.0) continue;
          vec2 dv = p - r.xy; float d = length(dv) + 1e-4;
          float front = d - age * 1.7;
          float env = exp(-front * front * 2.5) * exp(-age * 1.2) * r.w;
          g += dv / d * cos(d * 10.0 - age * 9.0) * env * 0.9;
        }
        vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
        vec3 Vd = normalize(cameraPosition - vW);
        float fr = 0.03 + 0.97 * pow(1.0 - max(dot(N, Vd), 0.0), 5.0);
        vec3 R = reflect(-Vd, N);
        vec3 sky = mix(uHor, uZen, clamp(R.y * 1.6, 0.0, 1.0));
        vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 2.2, depth));
        float sp = pow(max(dot(R, uSun), 0.0), mix(220.0, 90.0, uNight));
        // moonlight lays a long broken path on the water
        float path = uNight * pow(max(dot(R, uSun), 0.0), 18.0) * (0.4 + 0.6 * n(p * 4.0 + uT));
        vec3 c = mix(body, sky, fr * 0.9);
        c += uSunC * (sp * 3.0 + path * 0.6);
        // a pale wet edge where the water meets the mud
        c = mix(c, uHor * 0.9 + 0.08, smoothstep(0.08, 0.0, depth) * 0.35);
        float alpha = clamp(mix(0.62, 0.95, smoothstep(0.0, 1.0, depth)) + fr * 0.4, 0.0, 1.0);
        float fogF = smoothstep(fogNear, fogFar, vFogDepth);
        c = mix(c, fogColor, fogF);
        gl_FragColor = vec4(c, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const g = new THREE.PlaneGeometry(AREA * 2, AREA * 2, 1, 1); g.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 2;
  return mesh;
}

function padGeometry() {
  // a disc with a notch, a little cupped, with veins running out from the middle
  const g = new THREE.CircleGeometry(1, 30, 0.2, Math.PI * 2 - 0.4);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, c = new Float32Array(p.count * 3);
  const base = new THREE.Color('#3f7a32'), light = new THREE.Color('#79a845'), rim = new THREE.Color('#5d3a2a'), col = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z), a = Math.atan2(z, x);
    p.setY(i, r * r * 0.05);
    const vein = Math.pow(Math.abs(Math.cos(a * 7)), 30) * (1 - r) * 0.35;
    col.copy(base).lerp(light, (1 - r) * 0.55 + vein).lerp(rim, sstep(0.9, 1, r) * 0.5);
    c.set([col.r, col.g, col.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}

function flowerGeometry() {
  const parts = [];
  const petal = (len, wid, tilt, a, color) => {
    const g = new THREE.SphereGeometry(1, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    g.scale(wid, 0.06, len); g.translate(0, 0, len * 0.9); g.rotateX(-tilt); g.rotateY(a);
    const c = new Float32Array(g.attributes.position.count * 3); const col = new THREE.Color(color);
    for (let i = 0; i < g.attributes.position.count; i++) { const z = g.attributes.position.getZ(i), x = g.attributes.position.getX(i); const k = clamp(Math.hypot(x, z) / (len * 1.8), 0, 1); const cc = col.clone().lerp(new THREE.Color('#ffffff'), 1 - k); c.set([cc.r, cc.g, cc.b], i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    parts.push(g.toNonIndexed());
  };
  for (let i = 0; i < 9; i++) petal(0.3, 0.1, 0.25, i / 9 * Math.PI * 2, '#f0a9c4');
  for (let i = 0; i < 8; i++) petal(0.24, 0.085, 0.75, (i + 0.5) / 8 * Math.PI * 2, '#f6c3d6');
  for (let i = 0; i < 6; i++) petal(0.16, 0.07, 1.15, i / 6 * Math.PI * 2, '#fbe0ea');
  const center = new THREE.CylinderGeometry(0.07, 0.09, 0.1, 10).translate(0, 0.08, 0);
  const cc = new Float32Array(center.attributes.position.count * 3); for (let i = 0; i < cc.length; i += 3) cc.set([1, 0.78, 0.25], i);
  center.setAttribute('color', new THREE.BufferAttribute(cc, 3));
  parts.push(center.toNonIndexed());
  parts.forEach(g => { g.deleteAttribute('uv'); });
  const g = mergeGeometries(parts); g.computeVertexNormals(); g.translate(0, 0.04, 0);
  return g;
}

function reedGeometry() {
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const h = 1.6 + (i % 3) * 0.7, g = new THREE.PlaneGeometry(0.06, h, 1, 4); g.translate(0, h / 2, 0);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) { const y = p.getY(k) / h; p.setX(k, p.getX(k) * (1 - y * 0.85) + y * y * 0.25 * Math.cos(i)); p.setZ(k, y * y * 0.25 * Math.sin(i)); }
    g.rotateY(i * 1.05); g.translate(Math.cos(i * 2.1) * 0.12, 0, Math.sin(i * 2.1) * 0.12);
    parts.push(g);
  }
  const g = mergeGeometries(parts);
  const c = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < g.attributes.position.count; i++) { const k = 0.55 + clamp(g.attributes.position.getY(i) / 3, 0, 1) * 0.6; c.set([k * 1.05, k, k * 0.7], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}

function cattailGeometry() {
  const stem = new THREE.CylinderGeometry(0.02, 0.03, 2.4, 5).translate(0, 1.2, 0);
  const head = new THREE.CapsuleGeometry(0.075, 0.34, 3, 8).translate(0, 2.2, 0);
  const tip = new THREE.CylinderGeometry(0.004, 0.01, 0.25, 4).translate(0, 2.55, 0);
  const paint = (g, col) => { const c = new Float32Array(g.attributes.position.count * 3); const cc = new THREE.Color(col); for (let i = 0; i < c.length; i += 3) c.set([cc.r, cc.g, cc.b], i); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
  return mergeGeometries([paint(stem, '#6f7d3a'), paint(head, '#5c3a22'), paint(tip, '#7a7a4a')]);
}

function tuftGeometry() {
  const parts = [];
  for (let i = 0; i < 7; i++) { const g = new THREE.PlaneGeometry(0.05, 0.45 + (i % 3) * 0.15, 1, 2); g.translate(0, 0.25, 0); g.rotateZ((i - 3) * 0.18); g.rotateY(i * 0.9); parts.push(g); }
  const g = mergeGeometries(parts);
  const c = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < g.attributes.position.count; i++) { const k = 0.6 + g.attributes.position.getY(i) * 0.7; c.set([k, k, k * 0.85], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

function logGeometry() {
  const g = new THREE.CylinderGeometry(0.42, 0.48, 5.4, 12, 6); g.rotateX(Math.PI / 2);
  const p = g.attributes.position, c = new Float32Array(p.count * 3), col = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = 1 + nz.n2(z * 2, Math.atan2(y, x) * 2) * 0.08; p.setX(i, x * r); p.setY(i, y * r);
    col.set('#5b4630').lerp(new THREE.Color('#3f5a2a'), sstep(0.1, 0.4, y) * 0.6 * (0.5 + nz.n2(z, x * 3)));
    col.multiplyScalar(0.8 + Math.abs(Math.sin(Math.atan2(y, x) * 9)) * 0.2);
    c.set([col.r, col.g, col.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.computeVertexNormals();
  return g;
}

function paintMoss(g) {
  const p = g.attributes.position, n = g.attributes.normal, c = new Float32Array(p.count * 3), col = new THREE.Color();
  for (let i = 0; i < p.count; i++) { col.set('#6f6c60').lerp(new THREE.Color('#4d5a32'), sstep(0.5, 0.9, n.getY(i)) * 0.6); col.multiplyScalar(0.85 + nz.n2(p.getX(i) * 3, p.getZ(i) * 3) * 0.15); c.set([col.r, col.g, col.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
}

function willow(hi) {
  const grp = new THREE.Group();
  const trunk = new THREE.CylinderGeometry(0.35, 0.7, 5, 9, 5); trunk.translate(0, 2.5, 0);
  const tp = trunk.attributes.position; for (let i = 0; i < tp.count; i++) { const y = tp.getY(i); tp.setX(i, tp.getX(i) + Math.sin(y * 0.6) * 0.4); }
  trunk.computeVertexNormals();
  const tm = new THREE.Mesh(trunk, new THREE.MeshStandardMaterial({ color: '#4d3d2c', roughness: 0.95 })); tm.castShadow = hi; grp.add(tm);
  // the crown: a few dark masses and a curtain of hanging strands
  const crownMat = new THREE.MeshStandardMaterial({ color: '#567a35', roughness: 0.85, flatShading: true });
  for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1.7 + (i % 3) * 0.4, 1), crownMat); m.position.set(Math.cos(i) * 1.6, 5 + Math.sin(i * 2) * 0.6, Math.sin(i) * 1.6); m.scale.y = 0.65; m.castShadow = hi; grp.add(m); }
  const strand = new THREE.PlaneGeometry(0.16, 3.4, 1, 6); strand.translate(0, -1.7, 0);
  const sc = new Float32Array(strand.attributes.position.count * 3);
  for (let i = 0; i < strand.attributes.position.count; i++) { const k = 1 + strand.attributes.position.getY(i) / 3.4; sc.set([0.45 + k * 0.25, 0.62 + k * 0.2, 0.25], i * 3); }
  strand.setAttribute('color', new THREE.BufferAttribute(sc, 3));
  const sm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
  sm.onBeforeCompile = sh => {
    sh.uniforms.uTime = shared.uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', `#include <begin_vertex>
      { float k = -position.y; vec3 ip = instanceMatrix[3].xyz; transformed.x += sin(uTime * 1.1 + ip.x + ip.z) * k * k * 0.05; transformed.z += cos(uTime * 0.9 + ip.z) * k * k * 0.04; }`);
  };
  const n = hi ? 220 : 130;
  const im = new THREE.InstancedMesh(strand, sm, n); const o = new THREE.Object3D(); const R = rng(4);
  for (let i = 0; i < n; i++) { const a = R() * 6.28, r = 1.2 + R() * 2.6; o.position.set(Math.cos(a) * r, 5.2 + R() * 0.8 - r * 0.25, Math.sin(a) * r); o.rotation.set(0, R() * 6, 0); o.scale.set(1, 0.6 + R() * 0.8, 1); o.updateMatrix(); im.setMatrixAt(i, o.matrix); }
  im.castShadow = hi; grp.add(im);
  return grp;
}

function treeLine(hi) {
  const parts = []; const R = rng(12);
  const n = hi ? 160 : 100;
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2 + R() * 0.03, d = 72 + R() * 26, x = Math.cos(a) * d, z = Math.sin(a) * d, y = H(x, z);
    const h = 7 + R() * 9;
    const crown = new THREE.IcosahedronGeometry(1, 1); crown.scale(2.4 + R() * 2, h * 0.5, 2.4 + R() * 2); crown.translate(x, y + h * 0.6, z);
    const trunk = new THREE.CylinderGeometry(0.25, 0.4, h * 0.5, 5); trunk.translate(x, y + h * 0.25, z);
    const col = new THREE.Color().setHSL(0.22 + R() * 0.08, 0.35, 0.18 + R() * 0.1);
    for (const [g, cc] of [[crown, col], [trunk, new THREE.Color('#3c3228')]]) { const c = new Float32Array(g.attributes.position.count * 3); for (let k = 0; k < c.length; k += 3) c.set([cc.r, cc.g, cc.b], k); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); parts.push(g.index ? g.toNonIndexed() : g); }
  }
  const g = mergeGeometries(parts); g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }));
}

function dragonWings() {
  const g = new THREE.Group();
  const geo = new THREE.PlaneGeometry(0.55, 0.11).translate(0.3, 0, 0).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshPhysicalMaterial({ color: '#e8f4ff', transparent: true, opacity: 0.35, roughness: 0.1, iridescence: 0.8, side: THREE.DoubleSide, depthWrite: false });
  for (let i = 0; i < 4; i++) { const w = new THREE.Mesh(geo, mat); w.position.set(0, 0.11, -0.25 + (i >> 1) * 0.12); w.rotation.y = i % 2 ? Math.PI : 0; g.add(w); }
  return g;
}

// the heron (soco-boi): head toward -z, standing; legs below the body, a long folded neck
const heronRig = {
  bones: [
    { name: 'body', at: [0, 0.55, 0.1] },
    { name: 'neck', parent: 'body', at: [0, 0.74, -0.08] },
    { name: 'head', parent: 'neck', at: [0, 0.9, -0.16] },
    { name: 'legL', parent: 'body', at: [0.06, 0.4, 0.05] },
    { name: 'legR', parent: 'body', at: [-0.06, 0.4, 0.05] },
  ],
  pick(p) {
    if (p.y < 0.36) return p.x > 0 ? 'legL' : 'legR';
    if (p.y > 0.84 && p.z < -0.05) return 'head';
    if (p.y > 0.7 && p.z < 0.05) return blend('body', 'neck', (p.y - 0.7) / 0.08);
    return 'body';
  },
};
function heronPose(b, ph, k, t, o) {
  const s = Math.sin(ph);
  b.legL.rotation.x = s * 0.45 * k; b.legR.rotation.x = -s * 0.45 * k;
  b.body.rotation.set(Math.sin(ph * 2) * 0.02 * k + (o.alert ?? 0) * 0.08, 0, 0);
  // strike: the neck shoots forward and down
  const st = o.strike ?? 0;
  b.neck.rotation.set(-0.15 + st * 1.1 - (o.alert ?? 0) * 0.15, (o.look ?? 0) * 0.5, 0);
  b.head.rotation.set(st * 0.4 + Math.sin(t * 1.3) * 0.03, (o.look ?? 0) * 0.5, 0);
}

async function makeSnake(hi) {
  const s = await instance('cobra_dagua_grande_do_tocantins', { length: 3, groundY: -0.08, roughness: 0.4, clearcoat: hi ? 0.9 : 0.3, shadow: false });
  const uPh = { value: 0 };
  // the model lies in an S; straighten it, then let a travelling wave run down the body
  s.root.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry.clone(); const p = g.attributes.position;
    const bins = 40, sum = new Float32Array(bins), cnt = new Float32Array(bins);
    let z0 = Infinity, z1 = -Infinity; for (let i = 0; i < p.count; i++) { z0 = Math.min(z0, p.getZ(i)); z1 = Math.max(z1, p.getZ(i)); }
    const bin = z => clamp(Math.floor((z - z0) / (z1 - z0 + 1e-6) * bins), 0, bins - 1);
    for (let i = 0; i < p.count; i++) { const b = bin(p.getZ(i)); sum[b] += p.getX(i); cnt[b]++; }
    for (let i = 0; i < p.count; i++) { const b = bin(p.getZ(i)); p.setX(i, p.getX(i) - (cnt[b] ? sum[b] / cnt[b] : 0)); }
    g.computeVertexNormals(); o.geometry = g;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach(m => {
      m.onBeforeCompile = sh => {
        sh.uniforms.uPh = uPh;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uPh;').replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.x += sin(transformed.z * 9.0 + uPh) * 0.07 * smoothstep(-0.5, -0.3, transformed.z);`);
      };
      m.needsUpdate = true;
    });
  });
  s.obj.visible = false;
  return { obj: s.obj, pos: V(), yaw: 0, mode: 'off', t: 0, uPh };
}

// eight marks round a calling stone; a light runs round them in time
function makeBeatRing() {
  const group = new THREE.Group();
  const R = 2.6, marks = [];
  const geo = new THREE.CircleGeometry(0.2, 20); geo.rotateX(-Math.PI / 2);
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#fff3d6', transparent: true, opacity: 0.9, depthWrite: false, fog: false }));
    m.position.set(Math.sin(a) * R, 0, -Math.cos(a) * R); m.renderOrder = 5; group.add(m);
    marks.push({ m, flash: 0, col: new THREE.Color() });
  }
  const track = new THREE.Mesh(new THREE.RingGeometry(R - 0.02, R + 0.02, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#fff3d6', transparent: true, opacity: 0.25, depthWrite: false, fog: false }));
  track.renderOrder = 4; group.add(track);
  const dot = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#fff6dc', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
  dot.scale.setScalar(1.1); group.add(dot);
  const open = new THREE.Color('#fff3d6'), taken = new THREE.Color('#4a3a2a'), nextTaken = new THREE.Color('#8a6a4a');
  return {
    group,
    flash(i, color) { marks[i].flash = 1; marks[i].col.set(color); },
    update(b, bar, next, dt) {
      const a = (b / 8) * Math.PI * 2;
      dot.position.set(Math.sin(a) * R, 0.15, -Math.cos(a) * R);
      const slot = ((Math.floor(b) % 8) + 8) % 8;
      marks.forEach((k, i) => {
        // marks already passed in this bar show the next bar's pattern, so you can read ahead
        const useNext = i < slot && next;
        const own = (useNext ? next : bar)[i];
        const c = (own ? (useNext ? nextTaken : taken) : open).clone();
        k.flash = Math.max(0, k.flash - dt * 3);
        c.lerp(k.col, k.flash);
        k.m.material.color.copy(c);
        const near = Math.abs(((b - i + 4) % 8 + 8) % 8 - 4);
        k.m.scale.setScalar(own ? 0.8 : 1 + Math.max(0, 0.5 - near) * 0.8 + k.flash * 0.6);
      });
    },
  };
}
