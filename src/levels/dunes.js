import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, lizardRig, lizardPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addSway, addNearFade, addGroundDetail, shared, glowTexture } from '../core/util.js';
import { Motes, Bursts } from '../world/underwater.js';
import { rockGeometry } from '../world/coral.js';
import { Spark } from '../world/spark.js';

export const meta = {
  id: 'lizard', num: 2, name: 'Lizard', place: 'The Dunes', move: 'Camouflage', gift: 'Camouflage',
  text: 'Wake cold in a crack of rock, warm up in the first sun, hunt, cross the open dunes under a hawk, then climb the mesa before night.',
  blurb: 'Heat is life and the sky has eyes. Stay still when it counts.',
  par: 300, scoreFor3: 16000,
  controls: [['W / S', 'Run, back off'], ['Mouse', 'Steer (click to lock)'], ['A+D', 'Turn without the mouse'], ['F / Click', 'Tongue'], ['Shift', 'Sprint'], ['Space', 'Hop'], ['C (hold)', 'Camouflage']],
  grade: { lift: [0.03, 0.01, 0.0], gain: [1.04, 1.0, 0.95], sat: 1.22, contrast: 1.1, vignette: 0.34, warp: 0.0, bloom: [0.45, 0.6, 0.86], exposure: 1.0 },
};

const nz = makeNoise(31);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// outcrops: shade, shelter from the hawk, landmarks. [x, z, radius, height]
const ROCKS = [
  [-9, 176, 7, 6], [9, 179, 6, 7], [12, 150, 6, 2.2],
  [-24, 128, 6, 5], [26, 118, 5, 6], [-6, 92, 6, 6], [22, 70, 7, 7], [-26, 52, 6, 6], [4, 30, 6, 5],
  [-20, 6, 7, 7], [24, -14, 6, 6], [-4, -38, 6, 5], [-30, -60, 7, 7], [18, -76, 6, 6], [-8, -98, 6, 5],
  [48, 40, 9, 9], [-52, 10, 10, 10], [54, -50, 9, 8], [-56, -90, 8, 8], [46, 140, 9, 9], [-50, 150, 9, 8],
];
const BASK = new THREE.Vector3(12, 0, 150);
const MESA_Z = -126;
const STEPS = 8, STEP_Z = 9.2, RISER = 8.4;
const rampX = k => (k % 2 ? 1 : -1) * (26 + (k * 7) % 9);

export function H(x, z) {
  let h = 1.5 + nz.fbm(x * 0.007, z * 0.007, 4) * 5;
  // wind-shaped dune ridges
  const d = x * 0.55 + z * 0.83 + nz.n2(x * 0.012, z * 0.012) * 18;
  const ridge = Math.pow(1 - Math.abs(Math.sin(d * 0.05)), 2.2);
  h += ridge * 4.5 * (0.6 + 0.4 * nz.n2(x * 0.02 + 7, z * 0.02));
  // keep the play strip gentler, walls of dune at the sides
  h += sstep(70, 120, Math.abs(x)) * 18 * (0.7 + 0.3 * nz.n2(x * 0.03, z * 0.03));
  // outcrops with flat tops and steep sides
  for (const [rx, rz, r, rh] of ROCKS) {
    const dd = Math.hypot(x - rx, z - rz) / r;
    if (dd < 1.4) h = Math.max(h, h * 0.3 + rh * sstep(1.25, 0.8, dd + nz.n2(x * 0.3, z * 0.3) * 0.12) + 1);
  }
  // the crevice the lizard wakes in
  h += sstep(195, 182, z) * 0 + sstep(186, 196, z) * 14;
  // mesa: terraced wall rising to the south. Each step is a cliff except for one
  // ramp, and the ramps alternate sides, so the way up is a switchback
  const edge = MESA_Z + Math.sin(x * 0.05) * 5 + nz.n2(x * 0.04, 3) * 3;
  const u = clamp((edge - z) / (STEPS * STEP_Z), 0, 1);
  const f = u * STEPS, step = Math.floor(f), fr = f - step;
  const rx = rampX(step), ramp = sstep(11, 4, Math.abs(x - rx));
  const lo = lerp(0.84, 0.12, ramp);
  const rise = lerp(sstep(lo, 0.985, fr), clamp((fr - lo) / (0.985 - lo), 0, 1), ramp);
  const terr = (step + rise) / STEPS;
  h = Math.max(h, terr * STEPS * RISER + (u > 0 ? nz.n2(x * 0.2, z * 0.2) * 0.4 : 0));
  return h;
}


export class Dunes extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'wind'; this.musicRoot = 92; }

  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    const S = this.scene;
    this.hi = hi;
    S.fog = new THREE.Fog('#f0c9a0', 60, 420);

    // sky
    this.sky = skyDome(); S.add(this.sky);
    S.add(farMesas());

    this.hemi = new THREE.HemisphereLight('#ffe7c4', '#8a5a52', 1.0); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff0d8', 3.0); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -30; c.right = 30; c.top = 30; c.bottom = -30; c.near = 1; c.far = 200; this.sun.shadow.bias = -0.0006;
    }

    // terrain: colours are re-baked whenever the sun moves so shade is visible and readable
    const sx = hi ? 230 : 130, sz = hi ? 320 : 180;
    const tg = new THREE.PlaneGeometry(300, 440, sx, sz); tg.rotateX(-Math.PI / 2); tg.translate(0, 0, -20);
    const tp = tg.attributes.position;
    for (let i = 0; i < tp.count; i++) tp.setY(i, H(tp.getX(i), tp.getZ(i)));
    tg.computeVertexNormals();
    tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(tp.count * 3), 3));
    this.tgeo = tg;
    const tmat = addGroundDetail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: false }), { strength: 0.16, stones: 0.35 });
    addSandSparkle(tmat);
    this.terrain = new THREE.Mesh(tg, tmat); this.terrain.receiveShadow = true; S.add(this.terrain);
    progress(0.3);

    // rocks and plants
    const R = rng(5);
    this.nearU = { value: 2 }; // plants and rocks between you and the camera dissolve
    const rockMat = addNearFade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }), this.nearU);
    const rockGeos = [rockGeometry(3, 1), rockGeometry(8, 1), rockGeometry(13, 1)];
    const rockCols = ['#b4583a', '#c9774c', '#9b4a35', '#d89a6a'].map(c => new THREE.Color(c));
    const scatter = (geo, mat, n, pick, setup) => {
      const im = new THREE.InstancedMesh(geo, mat, n); const o = new THREE.Object3D(); let k = 0, guard = 0;
      while (k < n && guard++ < n * 40) {
        const p = pick(R); if (!p) continue;
        o.position.set(p.x, H(p.x, p.z) - 0.2, p.z); o.rotation.set(0, R() * 6.28, 0); o.scale.setScalar(1);
        setup(o, R, p);
        o.updateMatrix(); im.setMatrixAt(k, o.matrix); if (p.color) im.setColorAt(k, p.color); k++;
      }
      im.count = k; im.castShadow = hi; im.receiveShadow = true; S.add(im); return im;
    };
    rockGeos.forEach(g => {
      const n = Math.round((hi ? 110 : 60) / 3);
      scatter(g, rockMat, n, R => { const x = (R() - .5) * 240, z = -140 + R() * 320; if (Math.abs(x) < 6 && z > 100) return null; return { x, z, color: rockCols[(R() * 4) | 0].clone().offsetHSL(0, 0, (R() - .5) * 0.08) }; },
        (o, R) => { const s = 0.4 + Math.pow(R(), 3) * 2.6; o.scale.set(s * (0.8 + R() * 0.5), s * (0.5 + R() * 0.5), s); o.rotation.x = (R() - .5) * 0.4; });
    });
    // boulders on the outcrops so they read as rock, not sand
    const ob = [];
    ROCKS.forEach(([x, z, r, h]) => { for (let i = 0; i < 4; i++) { const a = R() * 6.28, rr = r * (0.55 + R() * 0.35); ob.push({ x: x + Math.cos(a) * rr, z: z + Math.sin(a) * rr, s: 1.2 + R() * 1.8 }); } });
    rockGeos.forEach((g, gi) => {
      const list = ob.filter((_, i) => i % 3 === gi);
      const im = new THREE.InstancedMesh(g, rockMat, list.length); const o = new THREE.Object3D();
      list.forEach((b, i) => { o.position.set(b.x, H(b.x, b.z) - 0.5, b.z); o.rotation.set(R(), R() * 6, R()); o.scale.set(b.s, b.s * 0.8, b.s); o.updateMatrix(); im.setMatrixAt(i, o.matrix); im.setColorAt(i, rockCols[i % 4]); });
      im.castShadow = hi; S.add(im);
    });
    progress(0.45);

    const agave = agaveGeometry();
    const agaveMat = addNearFade(addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }), 0.05, 0.9, 0.6), this.nearU);
    this.bushes = [];
    scatter(agave, agaveMat, hi ? 140 : 80, R => {
      const x = (R() - .5) * 220, z = -120 + R() * 300;
      if (H(x, z) > 9 || (Math.abs(x) < 5 && z > 160)) return null;
      return { x, z, color: new THREE.Color().setHSL(0.24 + R() * 0.12, 0.35, 0.42 + R() * 0.12) };
    }, (o, R, p) => { const s = 0.7 + R() * 0.9; o.scale.setScalar(s); this.bushes.push({ x: p.x, z: p.z, r: 1.3 * s }); });
    const cactus = cactusGeometry();
    scatter(cactus, addNearFade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), this.nearU), hi ? 30 : 18, R => {
      const x = (R() - .5) * 200, z = -110 + R() * 270;
      if (H(x, z) > 8) return null;
      return { x, z, color: new THREE.Color().setHSL(0.3, 0.32, 0.36 + R() * 0.1) };
    }, (o, R, p) => { const s = 1.4 + R() * 1.6; o.scale.setScalar(s); this.bushes.push({ x: p.x, z: p.z, r: 0.9 * s }); });
    const grass = grassGeometry();
    scatter(grass, addNearFade(addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), 0.12, 1.6, 1), this.nearU), hi ? 700 : 260, R => {
      const x = (R() - .5) * 240, z = -125 + R() * 320; if (H(x, z) > 10) return null;
      if (Math.abs(x) < 4 && z > 170) return null; return { x, z, color: new THREE.Color().setHSL(0.09 + R() * 0.04, 0.5, 0.36 + R() * 0.1) };
    }, (o, R) => o.scale.setScalar(0.6 + R() * 0.8));
    progress(0.6);

    // the lizard
    const L = await instance('calango_vanzoi', { length: 1.45, roughness: 0.5, clearcoat: 0.5, material: m => addRim(m, '#fff1d0', 0.35) });
    const rig = autoRig(L.root, lizardRig);
    L.root.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
    this.player = { obj: L.obj, bones: rig.bones, mats: L.obj.userData.mats, base: L.obj.userData.mats.map(m => m.color.clone()),
      pos: new THREE.Vector3(), vel: new THREE.Vector3(), vy: 0, air: false, yaw: 0, ph: 0, hp: 1, heat: 0.5, stam: 1, grip: 1, camo: 0, camoT: 1, tongueT: 0, up: new THREE.Vector3(0, 1, 0) };
    S.add(L.obj);
    // tongue
    this.tongue = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.03, 1, 6), new THREE.MeshStandardMaterial({ color: '#e8607a', roughness: 0.4 }));
    this.tongue.geometry.translate(0, 0.5, 0); this.tongue.geometry.rotateX(-Math.PI / 2); this.tongue.visible = false; S.add(this.tongue);
    progress(0.72);

    // bugs
    this.bugs = [];
    const bugGeo = mergeGeometries([new THREE.SphereGeometry(0.11, 8, 6).scale(0.8, 0.6, 1.3), new THREE.SphereGeometry(0.07, 6, 5).translate(0, 0.02, -0.15)]);
    const bugMat = new THREE.MeshStandardMaterial({ color: '#4c5a2a', roughness: 0.5 });
    const goldMat = new THREE.MeshPhysicalMaterial({ color: '#f2b438', metalness: 0.8, roughness: 0.25, emissive: '#7a4a00', emissiveIntensity: 0.6 });
    const glintMat = new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffe6a6', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.8, fog: false });
    const addBug = (kind, x, z) => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(bugGeo, kind === 'gold' ? goldMat : bugMat); m.castShadow = hi; g.add(m);
      const gl = new THREE.Sprite(glintMat); gl.scale.setScalar(kind === 'gold' ? 1.4 : 0.8); gl.position.y = 0.35; g.add(gl);
      S.add(g);
      const b = { kind, g, glint: gl, home: new THREE.Vector3(x, 0, z), pos: new THREE.Vector3(x, H(x, z), z), vel: new THREE.Vector3(), alive: true, hopT: 0, ch: kind === 'gold' ? 1 : 0, seed: Math.random() * 10 };
      this.bugs.push(b); return b;
    };
    [[4, 140], [18, 136], [26, 152], [-4, 128], [8, 122], [-14, 144], [30, 132], [-10, 112], [16, 106], [2, 160], [-20, 158], [24, 164]].forEach(([x, z]) => addBug('cricket', x, z));
    [[-36, 64], [34, 10], [-12, -20], [40, -64], [-34, -30]].forEach(([x, z]) => addBug('gold', x, z));
    [[-6, 40], [12, -2], [-18, -72], [8, -88], [30, 90], [-30, 90]].forEach(([x, z]) => { const b = addBug('cricket', x, z); b.ch = 1; });
    progress(0.8);

    // the hawk
    this.hawk = makeHawk(); S.add(this.hawk.g);
    this.hawkShadow = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({ color: '#2a1a24', transparent: true, opacity: 0.35, depthWrite: false }));
    this.hawkShadow.rotation.x = -Math.PI / 2; this.hawkShadow.scale.set(3.4, 1.4, 1); S.add(this.hawkShadow);
    this.hawkMark = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 32), new THREE.MeshBasicMaterial({ color: '#ff5d47', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    this.hawkMark.rotation.x = -Math.PI / 2; S.add(this.hawkMark);

    // the snake on the mesa
    this.snake = makeSnake(); S.add(this.snake.mesh);
    // falling rocks
    this.falling = [];
    const fr = rockGeometry(21, 1);
    for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(fr, new THREE.MeshStandardMaterial({ color: '#a24e34', roughness: 0.9, flatShading: true })); m.castShadow = hi; m.visible = false; S.add(m); this.falling.push({ m, pos: new THREE.Vector3(), vel: new THREE.Vector3(), on: false, s: 1 }); }
    this.dropT = 0;

    this.dust = new Motes(hi ? 220 : 120, 34, '#ffe0b0', 0.07); this.dust.mat.uniforms.uDrift.value.set(1.4, 0.05, 0.4); S.add(this.dust.points);
    this.fx = new Bursts(500, '#e9c597', false); this.fx.gravity = 2.5; S.add(this.fx.points);
    this.glow = new Bursts(300, '#ffe1a0', true); S.add(this.glow.points);
    this.spark = new Spark(S, { color: '#ffd9a0' });
    this.camLook = new THREE.Vector3(); this.camYaw = 0; this.camPitch = 0;
    progress(1);
  }

  abilityList() {
    const a = [{ id: 'sprint', key: 'Shift', name: 'Sprint' }, { id: 'tongue', key: 'F', name: 'Tongue' }];
    if (this.camoUnlocked) a.push({ id: 'camo', key: 'C', name: 'Camouflage' });
    return a;
  }

  // ---------- light and shade ----------
  setSun(kind) {
    this.sunKind = kind;
    const cfg = {
      dawn: { dir: [0.86, 0.26, 0.2], col: '#ffc98f', int: 2.4, hemi: ['#ffd9b8', '#6e4c63', 0.9], fog: '#e9b9a0', top: '#7fa9c8', hor: '#f6c39a', heat: 0.035, shade: '#7a6a9a' },
      noon: { dir: [0.42, 0.78, 0.46], col: '#fff1d6', int: 2.7, hemi: ['#ffeed6', '#9a6a4a', 1.05], fog: '#f4d5b0', top: '#3f8fd2', hor: '#f3dcc0', heat: 0.024, shade: '#8a78a8' },
      dusk: { dir: [-0.72, 0.3, 0.62], col: '#ffbe86', int: 2.2, hemi: ['#a9b2d8', '#4a3a66', 0.8], fog: '#d39a86', top: '#3c4f86', hor: '#ff9a6a', heat: 0.012, shade: '#4e4a86', sat: 1.12 },
    }[kind];
    this.sunCfg = cfg;
    this.sunDir = new THREE.Vector3(...cfg.dir).normalize();
    this.sun.color.set(cfg.col); this.sun.intensity = cfg.int;
    this.hemi.color.set(cfg.hemi[0]); this.hemi.groundColor.set(cfg.hemi[1]); this.hemi.intensity = cfg.hemi[2];
    this.scene.fog.color.set(cfg.fog);
    // orange light on orange rock turns to one flat colour, so the evening is graded down
    this.engine.grade.uniforms.uSat.value = cfg.sat ?? meta.grade.sat;
    this.sky.material.uniforms.uTop.value.set(cfg.top); this.sky.material.uniforms.uHor.value.set(cfg.hor); this.sky.material.uniforms.uSun.value.copy(this.sunDir);
    this.bake(cfg.shade);
  }
  bake(shadeHex) {
    const g = this.tgeo, p = g.attributes.position, n = g.attributes.normal, col = g.attributes.color;
    const sand = new THREE.Color('#d99f66'), sand2 = new THREE.Color('#ecc28a'), rock = new THREE.Color('#b85d3e'), rock2 = new THREE.Color('#d4875a'), pale = new THREE.Color('#e8cfa6'), dark = new THREE.Color('#6e3a30'), shade = new THREE.Color(shadeHex), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ny = n.getY(i);
      c.copy(sand).lerp(sand2, clamp(nz.n2(x * 0.05, z * 0.05) * 0.5 + 0.5, 0, 1) * 0.6);
      // wind ripples and a little darkening in the troughs
      const rip = Math.sin((x * 0.55 + z * 0.83) * 1.6 + nz.n2(x * 0.1, z * 0.1) * 4);
      c.multiplyScalar(0.94 + 0.06 * rip - (1 - ny) * 0.18);
      const steep = sstep(0.93, 0.7, ny);
      // bedding: the cliffs show layers of pale sandstone, rust and dark mudstone, not one shade of red
      const yb = y + nz.n2(x * 0.04, z * 0.04) * 1.4;
      const strata = 0.5 + 0.5 * Math.sin(yb * 1.7);
      const band = 0.5 + 0.5 * Math.sin(yb * 0.62 + 1.3);
      const wall = rock.clone().lerp(rock2, strata).lerp(pale, sstep(0.72, 0.92, band) * 0.75).lerp(dark, sstep(0.3, 0.08, band) * 0.6);
      c.lerp(wall, steep);
      if (z < MESA_Z + 6 && ny > 0.9 && y > 4) c.lerp(new THREE.Color('#c98a5e'), 0.5);
      if (this.shadedAt(x, y, z)) c.lerp(shade, 0.48);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }
  shadedAt(x, y, z) {
    const d = this.sunDir; const step = 1.6;
    for (let i = 1; i < 16; i++) {
      const px = x + d.x * i * step, pz = z + d.z * i * step, py = y + 0.3 + d.y * i * step;
      if (H(px, pz) > py) return true;
    }
    return false;
  }
  inShade(p) {
    if (this.shadedAt(p.x, p.y, p.z)) return true;
    return this.bushes.some(b => Math.hypot(p.x - b.x, p.z - b.z) < b.r);
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    const P = this.player;
    Object.assign(P, { hp: 1, vy: 0, air: false, stam: 1, grip: 1, camo: 0, camoT: 1, tongueT: 0 });
    P.vel.set(0, 0, 0);
    this.state = 'cine';
    ui.hud.clear();
    this.bugs.forEach(b => { b.alive = b.ch === chapter; b.g.visible = b.alive; b.pos.set(b.home.x, H(b.home.x, b.home.z), b.home.z); });
    this.caught = 0; this.gold = 0;
    this.hawkReset(chapter === 1 ? 'circle' : 'away');
    this.snake.mesh.visible = chapter === 2; this.snake.state = 'coil'; this.snake.t = 0;
    this.falling.forEach(f => { f.on = false; f.m.visible = false; });
    if (chapter === 0) {
      this.setSun('dawn');
      P.pos.set(0, 0, 182); P.yaw = 0; P.heat = 0.1; this.camYaw = 0;
      this.camoUnlocked = false; this.warm = false;
      this.spark.place(new THREE.Vector3(BASK.x, H(BASK.x, BASK.z) + 2.5, BASK.z));
      ui.hud.chapter('I · Cold Blood');
      await ui.card('I', 'Cold Blood', 'Night left you too cold to run. Find the first sun, then hunt.');
      ui.hud.obj('Warm up on the sunlit rock');
      this.prompt('<kbd>W</kbd> run · <kbd>Mouse</kbd> steer · stand in sunlight to warm up', 6000);
    } else if (chapter === 1) {
      this.setSun('noon');
      P.pos.set(0, 0, 104); P.yaw = 0; P.heat = 0.5; this.camYaw = 0;
      this.camoUnlocked = true;
      this.spark.place(new THREE.Vector3(0, H(0, MESA_Z + 8) + 2.5, MESA_Z + 8));
      ui.hud.chapter('II · Open Sky');
      await ui.card('II', 'Open Sky', 'Midday. The sand burns and a hawk rides the heat. Cross to the mesa.');
      ui.hud.alert('You learned Camouflage', false, 2600); audio.chime(587);
      ui.hud.obj('Cross the dunes to the mesa. Gold beetles are worth the risk');
      this.prompt('Hold <kbd>C</kbd> and keep still to vanish · rock shade hides you too', 6500);
    } else {
      this.setSun('dusk');
      P.pos.set(6, 0, MESA_Z + 10); P.yaw = 0; P.heat = 0.55; this.camYaw = 0;
      this.camoUnlocked = true;
      const top = new THREE.Vector3(0, 0, MESA_Z - STEPS * STEP_Z - 6); top.y = H(top.x, top.z) + 2;
      this.spark.place(new THREE.Vector3(6, H(6, MESA_Z - 4) + 3, MESA_Z - 4));
      this.topGoal = top; this._lvl = undefined;
      const sx = rampX(3) - Math.sign(rampX(3)) * 2, sz = MESA_Z + Math.sin(sx * 0.05) * 5 - 3 * STEP_Z - 3.5; this.snake.home = new THREE.Vector3(sx, H(sx, sz), sz);
      ui.hud.chapter('III · The Mesa');
      await ui.card('III', 'The Mesa', 'Sunset. Climb before the cold comes back. Find the ramps; your grip will not last on the cliffs unless you sprint.');
      ui.hud.obj('Climb to the top of the mesa');
      this.prompt('Follow the light to each ramp · cliffs drain your grip · <kbd>Shift</kbd> to scramble straight up', 6500);
    }
    P.pos.y = H(P.pos.x, P.pos.z);
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  updateHud() {
    const P = this.player;
    if (this.chapter === 0) ui.hud.ticks(this.caught, 8);
    else if (this.chapter === 1) ui.hud.ticks(this.gold, 5);
    else ui.hud.ticks(clamp(Math.floor((P.pos.y + 0.5) / RISER), 0, STEPS), STEPS);
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    if (this.state === 'play') this.control(dt, t);
    else if (this.state === 'attract') this.attract(dt, t);
    if (this.state === 'play' || this.state === 'cine' || this.state === 'climbout') this.simulate(dt, t);
    if (this.state !== 'attract') this.updateCamera(dt);
    this.bugsUpdate(dt, t);
    this.hawkUpdate(dt, t);
    if (this.chapter === 2) { this.snakeUpdate(dt, t); this.rocksUpdate(dt); }
    this.spark.update(dt);
    this.fx.update(dt, 0, 2); this.glow.update(dt, 0.6, 1.2);
    this.dust.update(this.camera);
    const P = this.player;
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).addScaledVector(this.sunDir, 80); }
    else this.sun.position.copy(this.sunDir).multiplyScalar(100);
    this.sky.position.copy(this.camera.position);
    // heat shimmer when the sand is hot
    const u = this.engine.grade.uniforms;
    u.uWarp.value = damp(u.uWarp.value, this.sunKind === 'noon' ? 0.0016 : 0.0004, 1, dt);
  }

  control(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.5, 0.9);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 2.1 * dt;
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const sprint = input.any('ShiftLeft', 'ShiftRight') && P.stam > 0.05 && fwd > 0;
    const cold = sstep(0.32, 0.12, P.heat);
    let speed = (sprint ? 12.5 : 6.5) * (1 - cold * 0.62);
    const steep = 1 - P.up.y;
    if (steep > 0.3) speed *= steep > 0.6 ? 0.5 : 0.75;
    // camouflage: hold still
    const wantCamo = this.camoUnlocked && input.down('KeyC') && P.camoT > 0.02;
    if (wantCamo) speed *= 0.15;
    P.camo = damp(P.camo, wantCamo ? 1 : 0, wantCamo ? 5 : 8, dt);
    P.camoT = clamp(P.camoT + (wantCamo ? -0.16 : 0.09) * dt, 0, 1);
    if (this.camoUnlocked) ui.hud.ability('camo', P.camoT, false);
    P.stam = clamp(P.stam + (sprint ? -0.32 : 0.2) * dt, 0, 1);
    ui.hud.ability('sprint', P.stam, false);
    const dir = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const want = dir.multiplyScalar(fwd * speed);
    P.vel.x = damp(P.vel.x, want.x, P.air ? 2 : 10, dt); P.vel.z = damp(P.vel.z, want.z, P.air ? 2 : 10, dt);
    if (input.hit('Space') && !P.air && cold < 0.5) { P.vy = 6.2; P.air = true; audio.step(); this.fx.emit(P.pos, 10, 2, 0.6, 0.5); }
    // tongue
    P.tongueT = Math.max(0, P.tongueT - dt);
    if ((input.hit('KeyF') || input.mouse.clicked) && P.tongueT <= 0) this.flick();
    ui.hud.ability('tongue', 1 - P.tongueT / 0.45, false);
  }

  flick() {
    const P = this.player;
    P.tongueT = 0.45; this.tongueShow = 0.16;
    const head = P.pos.clone().add(new THREE.Vector3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw)).multiplyScalar(0.62)).add(new THREE.Vector3(0, 0.12, 0));
    let best = null, bd = 3.4;
    for (const b of this.bugs) {
      if (!b.alive) continue;
      const to = b.pos.clone().sub(head); const d = to.length();
      const f = to.setY(0).normalize().dot(new THREE.Vector3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw)));
      if (d < bd && f > 0.45) { bd = d; best = b; }
    }
    this.tongueTarget = best ? best.pos.clone() : head.clone().add(new THREE.Vector3(-Math.sin(P.yaw), 0.05, -Math.cos(P.yaw)).multiplyScalar(2.6));
    audio.grab();
    if (best) {
      best.alive = false; best.g.visible = false;
      this.glow.emit(best.pos, 18, 2.5, 0.6, 0.35, best.kind === 'gold' ? new THREE.Color('#ffcf5a') : undefined);
      if (best.kind === 'gold') { this.gold++; this.addScore(900, best.pos, 'gold beetle'); audio.chime(700); }
      else { this.caught++; this.addScore(300, best.pos, 'snap'); audio.eat(this.caught); }
      P.stam = 1; P.hp = Math.min(1, P.hp + 0.08);
      this.hitstop(50); this.shake(0.1);
      this.updateHud();
    }
  }

  simulate(dt, t) {
    const P = this.player;
    // move with ground following
    const nx = P.pos.x + P.vel.x * dt, nzp = P.pos.z + P.vel.z * dt;
    P.pos.x = clamp(nx, -100, 100); P.pos.z = clamp(nzp, MESA_Z - STEPS * STEP_Z - 14, 192);
    const g = H(P.pos.x, P.pos.z);
    if (P.air) {
      P.vy -= 20 * dt; P.pos.y += P.vy * dt;
      if (P.pos.y <= g) { P.pos.y = g; P.air = false; P.vy = 0; this.fx.emit(P.pos, 6, 1.5, 0.5, 0.4); }
    } else P.pos.y = g;
    // surface normal
    const e = 0.4;
    const n = new THREE.Vector3(H(P.pos.x - e, P.pos.z) - H(P.pos.x + e, P.pos.z), 2 * e, H(P.pos.x, P.pos.z - e) - H(P.pos.x, P.pos.z + e)).normalize();
    P.up.lerp(n, 1 - Math.exp(-12 * dt)).normalize();
    const sp = Math.hypot(P.vel.x, P.vel.z);
    if (sp > 0.3) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 12, dt);
    // grip on walls
    const steep = 1 - n.y;
    if (this.state === 'play') {
      if (steep > 0.5 && !P.air) {
        P.grip = clamp(P.grip - dt * (steep > 0.6 ? 0.5 : 0.18) * (sp > 0.5 ? 1 : 0.6), 0, 1);
        if (P.grip <= 0) { // slide off the wall
          const down = new THREE.Vector3(n.x, 0, n.z).normalize().multiplyScalar(9);
          P.vel.x = down.x; P.vel.z = down.z;
          if (!this._slideMsg) { this._slideMsg = true; ui.hud.alert('Lost your grip', true, 1200); audio.hurt(); this.shake(0.3); }
        }
      } else if (!P.air) { P.grip = clamp(P.grip + dt * 0.6, 0, 1); this._slideMsg = false; }
    }
    // heat
    if (this.state === 'play') {
      const sunny = !this.inShade(P.pos);
      this._sunny = sunny;
      let gain = sunny ? this.sunCfg.heat * (1 + sp * 0.03) : this.sunKind === 'dusk' ? -0.02 : -0.075;
      if (this.chapter === 0 && sunny && Math.hypot(P.pos.x - BASK.x, P.pos.z - BASK.z) < 7) gain *= 3.5;
      if (P.camo > 0.5) gain *= 0.6;
      if (this.sunKind !== 'noon' && gain > 0) gain *= sstep(0.8, 0.6, P.heat); // morning and evening sun warms but never cooks
      P.heat = clamp(P.heat + gain * dt, 0, 1);
      if (P.heat > 0.86) { P.hp -= dt * 0.05; this.engine.grade.uniforms.uHurt.value = Math.max(this.engine.grade.uniforms.uHurt.value, 0.25); if (!this._hotMsg) { this._hotMsg = true; ui.hud.alert('Overheating. Get into shade', true, 2000); } }
      else this._hotMsg = false;
      if (this.chapter === 2 && P.heat < 0.2) { P.heat = 0.2; }
      P.hp = Math.min(1, P.hp + dt * 0.012);
      ui.hud.vital(P.hp, 'Vitality');
      ui.hud.meter2(P.heat, P.heat > 0.86 ? 'Body heat · too hot' : P.heat < 0.3 ? 'Body heat · too cold' : 'Body heat');
      if (P.hp <= 0) return this.onFail?.(P.heat > 0.86 ? 'The sun cooked you. Shade is everywhere a rock is.' : 'The desert won this round. Back to the start of the chapter.');
      this.chapterLogic(dt, t);
    }
    // pose
    P.ph += sp * dt * 2.6;
    const k = clamp(sp / 6.5, 0, 1);
    lizardPose(P.bones, P.ph, k, t, { turn: 0 });
    // orient on the surface
    const fwd = new THREE.Vector3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    const right = new THREE.Vector3().crossVectors(fwd, P.up).normalize();
    const f2 = new THREE.Vector3().crossVectors(P.up, right).normalize();
    const m = new THREE.Matrix4().makeBasis(right, P.up, f2.negate());
    P.obj.quaternion.setFromRotationMatrix(m);
    P.obj.position.copy(P.pos).addScaledVector(P.up, 0.04);
    // camouflage tint
    const ground = new THREE.Color(this.sunKind === 'dusk' ? '#c9866a' : '#e6b47c');
    P.mats.forEach((mat, i) => mat.color.copy(P.base[i]).lerp(ground, P.camo * 0.85));
    // tongue visual
    if (this.tongueShow > 0) {
      this.tongueShow -= dt;
      const head = P.pos.clone().addScaledVector(fwd, 0.6).add(new THREE.Vector3(0, 0.1, 0));
      const to = this.tongueTarget.clone().sub(head);
      const k2 = Math.sin(clamp(1 - this.tongueShow / 0.16, 0, 1) * Math.PI);
      this.tongue.visible = true; this.tongue.position.copy(head); this.tongue.lookAt(this.tongueTarget); this.tongue.scale.set(1, 1, to.length() * k2);
    } else this.tongue.visible = false;
    // footstep dust
    if (sp > 4 && !P.air && Math.random() < dt * 8) { this.fx.emit(P.pos, 2, 1, 0.5, 0.35); }
  }

  chapterLogic(dt, t) {
    const P = this.player;
    if (this.chapter === 0) {
      if (!this.warm) {
        if (P.heat >= 0.5) { this.warm = true; ui.hud.toast('Warm blood. Now you can hunt.'); audio.chime(523); ui.hud.obj('Catch 8 crickets with your tongue'); this.prompt('<kbd>F</kbd> or click to flick your tongue · crickets hop when you get close', 6000); this.spark.goTo(new THREE.Vector3(BASK.x, H(BASK.x, BASK.z) + 6, BASK.z)); }
        else if (this._sunny) this.prompt('Warming… stay in the sun', 0);
      } else if (this.caught >= 8 && !this.leaving) {
        this.leaving = true; ui.hud.obj('Follow the light into the open dunes');
        this.spark.goTo(new THREE.Vector3(0, H(0, 100) + 2.5, 100));
      }
      if (this.leaving && P.pos.z < 104) { this.leaving = false; this.complete(1); }
      if (this.warm && this.caught < 8) {
        const left = this.bugs.filter(b => b.alive);
        if (left.length) { const nb = left.reduce((a, b) => (a.pos.distanceTo(P.pos) < b.pos.distanceTo(P.pos) ? a : b)); if (P.pos.distanceTo(this.spark.target) < 6) this.spark.goTo(nb.pos.clone().add(new THREE.Vector3(0, 2.2, 0))); }
      }
    } else if (this.chapter === 1) {
      if (P.pos.z < MESA_Z + 10) this.complete(2);
      // the light hops from shade to shade ahead of you
      if (!this._nextShade || P.pos.distanceTo(this._nextShade) < 7) {
        const ahead = ROCKS.filter(r => r[1] < P.pos.z - 10 && Math.abs(r[0]) < 40).sort((a, b) => b[1] - a[1])[0];
        this._nextShade = ahead ? new THREE.Vector3(ahead[0] + this.sunDir.x * -ahead[2], 0, ahead[1] - this.sunDir.z * ahead[2]) : new THREE.Vector3(0, 0, MESA_Z + 8);
        this._nextShade.y = H(this._nextShade.x, this._nextShade.z);
        this.spark.goTo(this._nextShade.clone().add(new THREE.Vector3(0, 3, 0)));
      }
    } else {
      this.updateHud();
      ui.hud.meter2(P.grip, 'Grip');
      if (P.pos.y > (STEPS - 0.5) * RISER && P.pos.distanceTo(this.topGoal) < 16 && this.state === 'play') this.finish();
      // the light waits at the top of the next ramp
      let lvl = clamp(Math.floor((P.pos.y + 0.6) / RISER), 0, STEPS);
      // only drop back a level after a real fall, so the light doesn't flicker between ramps
      if (this._lvl !== undefined && lvl < this._lvl && P.pos.y > this._lvl * RISER - 3) lvl = this._lvl;
      if (this._lvl !== lvl) {
        this._lvl = lvl;
        if (lvl >= STEPS - 1 && lvl === STEPS) this.spark.goTo(this.topGoal.clone().add(new THREE.Vector3(0, 2, 0)));
        else { const x = rampX(lvl), z = MESA_Z + Math.sin(x * 0.05) * 5 - (lvl + 1) * STEP_Z - 3; this.spark.goTo(new THREE.Vector3(x, H(x, z) + 2.5, z)); }
      }
    }
  }

  // ---------- bugs ----------
  bugsUpdate(dt, t) {
    const P = this.player;
    for (const b of this.bugs) {
      if (!b.alive) continue;
      const d = b.pos.distanceTo(P.pos);
      b.hopT -= dt;
      if (b.vel.y !== 0 || b.air) {
        b.vel.y -= 14 * dt; b.pos.addScaledVector(b.vel, dt);
        const g = H(b.pos.x, b.pos.z);
        if (b.pos.y <= g) { b.pos.y = g; b.vel.set(0, 0, 0); b.air = false; }
      } else if (d < 3.6 && b.hopT <= 0 && this.state === 'play') {
        const away = b.pos.clone().sub(P.pos).setY(0).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - .5) * 1.4);
        b.vel.copy(away.multiplyScalar(b.kind === 'gold' ? 7 : 5)).setY(4.5); b.air = true; b.hopT = b.kind === 'gold' ? 0.8 : 1.4;
        if (Math.random() < 0.5) audio.insect();
      } else b.pos.y = H(b.pos.x, b.pos.z);
      // keep them near home
      if (b.pos.distanceTo(b.home) > 14 && !b.air) { b.vel.copy(b.home.clone().sub(b.pos).setY(0).normalize().multiplyScalar(4)).setY(4); b.air = true; }
      b.g.position.copy(b.pos); b.g.position.y += 0.08;
      b.g.rotation.y = Math.atan2(b.vel.x, b.vel.z) || b.g.rotation.y;
      b.glint.material.opacity = 0.5 + 0.4 * Math.sin(t * 5 + b.seed);
    }
  }

  // ---------- hawk ----------
  hawkReset(mode) {
    const H0 = this.hawk; H0.mode = mode; H0.aware = 0; H0.t = 0; H0.cool = 6; H0.a = 0;
    H0.pos = new THREE.Vector3(0, 46, this.player.pos.z - 30);
    H0.g.visible = mode !== 'away'; this.hawkShadow.visible = H0.g.visible;
  }
  hawkUpdate(dt, t) {
    const K = this.hawk, P = this.player;
    if (K.mode === 'away') { this.hawkMark.material.opacity = 0; return; }
    K.t += dt; K.cool = Math.max(0, K.cool - dt);
    const hidden = P.camo > 0.7 || this.inShade(P.pos);
    let target, speed = 16;
    if (K.mode === 'circle') {
      K.a += dt * 0.35;
      const c = P.pos.clone().add(new THREE.Vector3(0, 0, -8));
      target = c.add(new THREE.Vector3(Math.cos(K.a) * 30, 0, Math.sin(K.a) * 30)); target.y = 44 + Math.sin(t * 0.4) * 4;
      const horiz = Math.hypot(K.pos.x - P.pos.x, K.pos.z - P.pos.z);
      const moving = Math.hypot(P.vel.x, P.vel.z) > 1;
      if (this.state === 'play' && !hidden && horiz < 46 && K.cool <= 0) K.aware = clamp(K.aware + dt * (moving ? (sprintingFast(P) ? 0.17 : 0.12) : 0.04), 0, 1);
      else K.aware = clamp(K.aware - dt * 0.3, 0, 1);
      if (K.aware >= 1) { K.mode = 'lock'; K.t = 0; K.mark = P.pos.clone(); audio.alert(); this.screech(); ui.hud.alert('The hawk has seen you', true, 1500); this.shake(0.3); }
      if (this.chapter === 1) ui.hud.meter2 && (this._hawkAw = K.aware);
    } else if (K.mode === 'lock') {
      target = K.mark.clone().add(new THREE.Vector3(0, 40, 0)); speed = 10;
      K.mark.lerp(P.pos, 1 - Math.exp(-3 * dt));
      if (K.t > 1.3) { K.mode = 'dive'; K.t = 0; K.mark.copy(P.pos); audio.whoosh(); }
    } else if (K.mode === 'dive') {
      // commits to where you were, with a little correction
      K.mark.lerp(P.pos, 1 - Math.exp(-0.9 * dt));
      target = K.mark.clone().add(new THREE.Vector3(0, 0.4, 0)); speed = 40;
      if (K.pos.distanceTo(target) < 1.6 || K.t > 3) {
        const d = K.pos.distanceTo(P.pos);
        if (d < 2.4 && !hidden) {
          this.hurt(0.34, new THREE.Vector3((Math.random() - .5) * 8, 0, (Math.random() - .5) * 8));
          ui.hud.alert('Talons', true, 1000);
        } else { this.addScore(500, P.pos, 'dodged'); audio.whoosh(); }
        this.fx.emit(K.mark, 40, 7, 0.9, 0.8);
        this.shake(0.6);
        K.mode = 'climb'; K.t = 0; K.aware = 0; K.cool = this.chapter === 1 ? 5 : 9;
      }
    } else { // climb
      target = P.pos.clone().add(new THREE.Vector3(Math.cos(K.a) * 30, 46, Math.sin(K.a) * 30)); speed = 18;
      if (K.t > 3) K.mode = 'circle';
    }
    const to = target.clone().sub(K.pos); const dl = to.length();
    const v = to.setLength(Math.min(dl / dt, speed));
    K.vel = (K.vel || new THREE.Vector3()).lerp(v, 1 - Math.exp(-(K.mode === 'dive' ? 6 : 1.6) * dt));
    K.pos.addScaledVector(K.vel, dt);
    K.g.position.copy(K.pos);
    if (K.vel.lengthSq() > 0.01) { K.g.rotation.order = 'YXZ'; K.g.rotation.y = Math.atan2(K.vel.x, K.vel.z); K.g.rotation.x = -Math.atan2(K.vel.y, Math.hypot(K.vel.x, K.vel.z)) * 0.8; K.g.rotation.z = Math.sin(t * 0.5) * 0.25; }
    const flap = K.mode === 'dive' ? -0.9 : K.mode === 'climb' ? Math.sin(t * 9) * 0.7 : Math.sin(t * 2.2) * 0.12 + 0.05;
    K.wl.rotation.z = flap; K.wr.rotation.z = -flap;
    // shadow on the sand
    const sx = K.pos.x - this.sunDir.x / this.sunDir.y * (K.pos.y - P.pos.y), sz = K.pos.z - this.sunDir.z / this.sunDir.y * (K.pos.y - P.pos.y);
    this.hawkShadow.position.set(sx, H(sx, sz) + 0.06, sz); this.hawkShadow.rotation.z = -K.g.rotation.y;
    const lowness = clamp(1 - (K.pos.y - P.pos.y) / 50, 0.2, 1);
    this.hawkShadow.material.opacity = 0.18 + lowness * 0.25;
    this.hawkMark.material.opacity = K.mode === 'lock' || K.mode === 'dive' ? 0.55 + Math.sin(t * 20) * 0.25 : 0;
    if (K.mark) { this.hawkMark.position.set(K.mark.x, H(K.mark.x, K.mark.z) + 0.08, K.mark.z); this.hawkMark.scale.setScalar(K.mode === 'dive' ? 1.6 : 2.4); }
    if (this.chapter === 1 && this.state === 'play' && K.mode === 'circle') ui.hud.alert && (K.aware > 0.6 && !this._awMsg ? (this._awMsg = true, this.prompt('It is watching. Stop and hold <kbd>C</kbd>, or get to shade', 2500)) : K.aware < 0.2 && (this._awMsg = false));
  }
  screech() { audio.bird(); setTimeout(() => audio.bird(), 120); }

  // ---------- the mesa ----------
  snakeUpdate(dt, t) {
    const Sn = this.snake, P = this.player;
    if (!Sn.home) return;
    Sn.t += dt;
    const d = Math.hypot(P.pos.x - Sn.home.x, P.pos.z - Sn.home.z), dy = Math.abs(P.pos.y - Sn.home.y);
    const head = Sn.home.clone();
    let reach = 0;
    if (Sn.state === 'coil') {
      if (d < 5 && dy < 3 && P.camo < 0.7 && this.state === 'play') { Sn.state = 'rattle'; Sn.t = 0; Sn.aim = P.pos.clone(); ui.hud.alert('Snake! Keep moving', true, 900); audio.insect(); audio.insect(); }
    } else if (Sn.state === 'rattle') {
      if (Sn.t > 0.55) { Sn.state = 'strike'; Sn.t = 0; Sn.aim.lerp(P.pos, 0.3); audio.whoosh(); }
    } else if (Sn.state === 'strike') {
      reach = Math.sin(clamp(Sn.t / 0.35, 0, 1) * Math.PI);
      if (Sn.t > 0.15 && Sn.t < 0.25 && P.pos.distanceTo(Sn.aim) < 1.5 && !Sn.hit) { Sn.hit = true; this.hurt(0.22, P.pos.clone().sub(Sn.home).setY(0).setLength(10)); ui.hud.alert('Bitten', true, 900); }
      if (Sn.t > 0.35) { Sn.state = 'cool'; Sn.t = 0; Sn.hit = false; }
    } else if (Sn.t > 3.5) Sn.state = 'coil';
    const aim = Sn.aim || P.pos;
    poseSnake(Sn, head, aim, reach, t, Sn.state === 'rattle');
  }
  rocksUpdate(dt) {
    const P = this.player;
    if (this.state !== 'play') return;
    this.dropT -= dt;
    if (this.dropT <= 0 && P.pos.y > 2 && P.pos.y < (STEPS - 1) * RISER) {
      this.dropT = 3.4 + Math.random() * 2.4;
      const f = this.falling.find(f => !f.on);
      if (f) { const x = P.pos.x + (Math.random() - .5) * 16, z = P.pos.z - 2 * STEP_Z - 4; f.pos.set(x, H(x, z) + 2, z); f.vel.set((Math.random() - .5) * 2, 0, 9); f.on = true; f.m.visible = true; f.s = 0.8 + Math.random() * 0.8; f.m.scale.setScalar(f.s); f.warned = false; }
    }
    for (const f of this.falling) {
      if (!f.on) continue;
      f.vel.y -= 26 * dt; f.pos.addScaledVector(f.vel, dt);
      const g = H(f.pos.x, f.pos.z) + f.s * 0.7;
      if (f.pos.y < g) { f.pos.y = g; f.vel.y = Math.abs(f.vel.y) * 0.45 + 2; f.vel.z = Math.max(f.vel.z, 7); this.fx.emit(f.pos, 8, 3, 0.7, 0.6, new THREE.Color('#c98a5e')); if (f.pos.distanceTo(P.pos) < 18) { this.shake(0.08); audio.step(); } }
      f.m.position.copy(f.pos); f.m.rotation.x += dt * 6;
      if (!f.warned && f.pos.z > P.pos.z - 16 && f.pos.z < P.pos.z) { f.warned = true; ui.hud.alert('Falling rock', true, 800); }
      if (f.pos.distanceTo(P.pos) < f.s + 0.6) { this.hurt(0.16, new THREE.Vector3(0, 0, 1.5)); P.grip = Math.max(0, P.grip - 0.3); f.on = false; f.m.visible = false; }
      if (f.pos.z > MESA_Z + 25 || f.pos.z > P.pos.z + 30) { f.on = false; f.m.visible = false; }
    }
  }

  hurt(amount, push) {
    const P = this.player;
    P.hp -= amount; this.breakCombo();
    P.vel.add(push); P.vy = push.length() > 4 ? 3 : 1.2; P.air = true;
    this.shake(0.8); this.hitstop(110);
    this.engine.grade.uniforms.uHurt.value = 0.7;
    audio.hurt();
    this.fx.emit(P.pos, 20, 4, 0.7, 0.5, new THREE.Color('#ff9f8a'));
    if (P.hp <= 0) this.onFail?.('Something bigger got you. Back to the start of the chapter.');
  }

  async finish() {
    this.state = 'climbout';
    ui.cine(true); ui.hud.prompt(null);
    this.addScore(1500, this.player.pos, 'summit');
    audio.swell();
    this.player.vel.set(0, 0, -1.5);
    const t0 = performance.now();
    await new Promise(r => { const s = () => { const k = (performance.now() - t0) / 3200; this.camYaw = lerp(this.camYaw, Math.atan2(-this.sunDir.x, -this.sunDir.z) + Math.PI, 0.02); if (k < 1) requestAnimationFrame(s); else r(); }; s(); });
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

  // ---------- camera ----------
  updateCamera(dt) {
    const P = this.player;
    const dist = 2.35 + (P.camo > 0.5 ? 1.2 : 0) + (this.state === 'climbout' ? 6 : 0);
    const pitch = 0.3 + this.camPitch;
    const off = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(dist);
    const want = P.pos.clone().add(off).add(new THREE.Vector3(0, 0.35, 0));
    want.y = Math.max(want.y, H(want.x, want.z) + 0.9);
    this.camera.position.lerp(want, 1 - Math.exp(-8 * dt));
    this.nearU.value = clamp(this.camera.position.distanceTo(P.pos) - 0.6, 0.8, 3.2);
    const look = P.pos.clone().add(new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).multiplyScalar(1.6)).add(new THREE.Vector3(0, 0.35, 0));
    if (this.hawk.mode === 'lock' || this.hawk.mode === 'dive') look.lerp(this.hawk.pos, 0.12);
    this.camLook.lerp(look, 1 - Math.exp(-10 * dt));
    this.camera.lookAt(this.camLook);
    const fov = 62 + clamp(Math.hypot(P.vel.x, P.vel.z) - 7, 0, 6) * 1.2;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }

  attract(dt, t) {
    const a = t * 0.04;
    this.camera.position.set(Math.sin(a) * 14, 4 + Math.sin(t * 0.2), 150 + Math.cos(a) * 14);
    this.camera.lookAt(BASK.x, 2, BASK.z);
  }
}

// ---------- pieces ----------
const sprintingFast = P => Math.hypot(P.vel.x, P.vel.z) > 9;

function skyDome() {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTop: { value: new THREE.Color('#4f8fd0') }, uHor: { value: new THREE.Color('#f6d0a8') }, uSun: { value: new THREE.Vector3(0.3, 0.9, 0.3) } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.9999; }`,
    fragmentShader: `uniform vec3 uTop, uHor, uSun; varying vec3 vDir;
      void main(){ vec3 d = normalize(vDir); float y = max(d.y, 0.0);
        vec3 c = mix(uHor, uTop, pow(y, 0.55));
        float s = max(dot(d, normalize(uSun)), 0.0);
        c += vec3(1.0, 0.8, 0.55) * pow(s, 6.0) * 0.35 + vec3(1.0, 0.95, 0.85) * smoothstep(0.9975, 0.999, s) * 2.0;
        c = mix(c, uHor * 0.92, smoothstep(0.0, -0.2, d.y));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), m); mesh.renderOrder = -10; mesh.frustumCulled = false;
  return mesh;
}

// a ring of distant mesas so the horizon is never empty
function farMesas() {
  const n = 220, pos = [], col = [], idx = [];
  const noise = makeNoise(77);
  for (let i = 0; i <= n; i++) {
    const a = i / n * Math.PI * 2, r = 520;
    let h = 30 + noise.fbm(Math.cos(a) * 3, Math.sin(a) * 3, 3) * 60;
    h = Math.floor(h / 14) * 14 + 14 * sstep(0.6, 1, (h / 14) % 1);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    pos.push(x, -10, z, x, h, z);
    col.push(0.82, 0.55, 0.45, 0.93, 0.68, 0.55);
    if (i < n) { const b = i * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: true, side: THREE.DoubleSide }));
  m.onBeforeRender = (r, s, cam) => { m.position.set(cam.position.x, 0, cam.position.z); };
  return m;
}

function agaveGeometry() {
  const parts = [];
  for (let i = 0; i < 11; i++) {
    const g = new THREE.ConeGeometry(0.13, 1.4 + (i % 3) * 0.35, 3, 1); g.translate(0, 0.7, 0);
    g.rotateZ(0.45 + (i % 4) * 0.2); g.rotateY(i / 11 * Math.PI * 2 + i * 0.3);
    parts.push(g);
  }
  const g = mergeGeometries(parts.map(p => p.toNonIndexed()));
  const c = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < g.attributes.position.count; i++) { const y = g.attributes.position.getY(i); const k = 0.6 + y * 0.35; c.set([k, k, k * 0.9], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}
function cactusGeometry() {
  const parts = [new THREE.CylinderGeometry(0.28, 0.32, 2.6, 8).translate(0, 1.3, 0), new THREE.SphereGeometry(0.28, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 2.6, 0)];
  const arm = (side, y, h) => {
    parts.push(new THREE.CylinderGeometry(0.17, 0.17, 0.7, 7).rotateZ(Math.PI / 2).translate(side * 0.55, y, 0));
    parts.push(new THREE.CylinderGeometry(0.17, 0.17, h, 7).translate(side * 0.85, y + h / 2, 0));
    parts.push(new THREE.SphereGeometry(0.17, 7, 5, 0, Math.PI * 2, 0, Math.PI / 2).translate(side * 0.85, y + h, 0));
  };
  arm(1, 1.1, 0.9); arm(-1, 1.5, 0.7);
  const g = mergeGeometries(parts.map(p => p.toNonIndexed()));
  const c = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < g.attributes.position.count; i++) { const a = Math.atan2(g.attributes.position.getZ(i), g.attributes.position.getX(i)); const k = 0.85 + 0.15 * Math.cos(a * 8); c.set([k, k, k], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
function grassGeometry() {
  const parts = [];
  for (let i = 0; i < 7; i++) { const g = new THREE.PlaneGeometry(0.05, 0.7 + (i % 3) * 0.2, 1, 2); g.translate(0, 0.35, 0); g.rotateZ((i - 3) * 0.16); g.rotateY(i * 0.9); parts.push(g); }
  const g = mergeGeometries(parts);
  const c = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < g.attributes.position.count; i++) { const k = 0.55 + g.attributes.position.getY(i) * 0.6; c.set([k, k, k], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

function makeHawk() {
  const g = new THREE.Group();
  const brown = new THREE.MeshStandardMaterial({ color: '#6b4630', roughness: 0.8, flatShading: true });
  const light = new THREE.MeshStandardMaterial({ color: '#d9b58a', roughness: 0.8, flatShading: true });
  const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.6, 1).scale(0.7, 0.6, 1.8), brown); g.add(body);
  const belly = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 1).scale(0.6, 0.4, 1.4).translate(0, -0.15, 0.1), light); g.add(belly);
  const head = new THREE.Mesh(new THREE.OctahedronGeometry(0.35, 1).translate(0, 0.1, 1.1), light); g.add(head);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.3, 4).rotateX(Math.PI / 2).translate(0, 0.02, 1.45), new THREE.MeshStandardMaterial({ color: '#e0b030' })); g.add(beak);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.2, 3).rotateX(-Math.PI / 2).scale(1, 0.15, 1).translate(0, 0, -1.4), brown); g.add(tail);
  const wingGeo = () => { const s = new THREE.Shape(); s.moveTo(0, 0.5); s.lineTo(1.8, 0.4); s.lineTo(3.4, -0.1); s.lineTo(2.4, -0.5); s.lineTo(1.2, -0.7); s.lineTo(0, -0.5); const geo = new THREE.ShapeGeometry(s); geo.rotateX(-Math.PI / 2); return geo; };
  const wl = new THREE.Group(), wr = new THREE.Group();
  const wmat = new THREE.MeshStandardMaterial({ color: '#7a5238', roughness: 0.8, side: THREE.DoubleSide, flatShading: true });
  const a = new THREE.Mesh(wingGeo(), wmat); wl.add(a);
  const b = new THREE.Mesh(wingGeo(), wmat); b.scale.x = -1; wr.add(b);
  wl.position.set(0.3, 0.1, 0.1); wr.position.set(-0.3, 0.1, 0.1);
  g.add(wl, wr);
  g.scale.setScalar(1.3);
  g.traverse(o => { if (o.isMesh) o.castShadow = false; });
  return { g, wl, wr };
}

function makeSnake() {
  const N = 26, sides = 7, r0 = 0.14;
  const pos = new Float32Array(N * sides * 3), idx = [];
  for (let i = 0; i < N - 1; i++) for (let j = 0; j < sides; j++) { const a = i * sides + j, b = i * sides + (j + 1) % sides, c = (i + 1) * sides + j, d = (i + 1) * sides + (j + 1) % sides; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx);
  const col = new Float32Array(N * sides * 3);
  for (let i = 0; i < N; i++) for (let j = 0; j < sides; j++) { const band = (i % 4 < 2) ? 1 : 0.6; col.set([0.55 * band + 0.2, 0.45 * band + 0.12, 0.25 * band + 0.08], (i * sides + j) * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, flatShading: true }));
  mesh.frustumCulled = false; mesh.castShadow = true;
  return { mesh, N, sides, r0, state: 'coil', t: 0 };
}
function poseSnake(Sn, home, aim, reach, t, rattle) {
  const { N, sides, r0 } = Sn, pos = Sn.mesh.geometry.attributes.position;
  const spine = [];
  const dir = aim.clone().sub(home).setY(0).normalize();
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1);
    // coil on the ledge, the front third rises and lunges
    const a = u * Math.PI * 3.2 + t * 0.3, rr = 0.9 * (1 - u * 0.5);
    let p = home.clone().add(new THREE.Vector3(Math.cos(a) * rr, 0.15, Math.sin(a) * rr));
    if (u > 0.62) {
      const k = (u - 0.62) / 0.38;
      const base = home.clone().add(new THREE.Vector3(0, 0.15, 0));
      const lift = base.clone().add(new THREE.Vector3(0, k * 0.9 + (rattle ? Math.sin(t * 40) * 0.03 : 0), 0)).addScaledVector(dir, k * (0.4 + reach * 3.2));
      p.lerp(lift, Math.min(1, k * 1.5));
    }
    spine.push(p);
  }
  for (let i = 0; i < N; i++) {
    const p = spine[i], nx = spine[Math.min(N - 1, i + 1)].clone().sub(spine[Math.max(0, i - 1)]).normalize();
    const side = new THREE.Vector3().crossVectors(nx, new THREE.Vector3(0, 1, 0)).normalize(), up = new THREE.Vector3().crossVectors(side, nx).normalize();
    const r = r0 * (i === N - 1 ? 1.5 : i < 4 ? (i + 1) / 5 : 1) * (i > N - 4 ? 1.3 : 1);
    for (let j = 0; j < sides; j++) {
      const a = j / sides * Math.PI * 2;
      const v = p.clone().addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r * 0.8);
      pos.setXYZ(i * sides + j, v.x, v.y, v.z);
    }
  }
  pos.needsUpdate = true; Sn.mesh.geometry.computeVertexNormals();
}

// tiny glints in the sand that catch the sun
function addSandSparkle(mat) {
  mat.onBeforeCompile = s => {
    s.uniforms.uTime = shared.uTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; uniform float uTime;\nfloat h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }')
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        vec2 g = vWP.xz * 14.0, cell = floor(g);
        float r = h21(cell);
        float dot_ = smoothstep(0.16, 0.02, length(fract(g) - 0.5 - (vec2(h21(cell + 3.1), h21(cell + 7.7)) - 0.5) * 0.5));
        float tw = step(0.97, r) * dot_ * pow(max(0.0, sin(uTime * 1.5 + r * 60.0 + dot(normalize(cameraPosition - vWP).xz, vec2(7.0)))), 10.0);
        gl_FragColor.rgb += vec3(1.0, 0.93, 0.78) * tw * 0.6 * smoothstep(25.0, 3.0, length(cameraPosition - vWP));`);
  };
  mat.customProgramCacheKey = () => 'sand';
}
