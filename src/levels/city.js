import * as THREE from 'three';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { settings } from '../core/settings.js';
import { instance } from '../core/assets.js';
import { Body, dress } from '../core/human.js';
import { clamp, lerp, damp, angleDamp, shared, glowTexture, rng } from '../core/util.js';
import { skyDome, Motes, Bursts } from '../world/underwater.js';
import { Spark } from '../world/spark.js';
import { hack } from '../world/hack.js';
import { lightPool, scanRing } from '../world/factory.js';
import { brickTex, plasterTex, pavingTex, latticeTex, woodTex, shutterTex, signTex, dialTex, waterMaterial, facadeMat, palm, bulbString, wire, Lanterns, skyEnv, cityCanvas } from '../world/city.js';

export const meta = {
  id: 'human', num: 6, name: 'Human', place: 'The City', move: 'Cooperate', gift: 'Understanding',
  text: 'The morning after the flood. Find the people the water trapped, get them across the canal together, and bring the light back to the old quarter.',
  blurb: 'Nothing here can be done alone.',
  par: 480, scoreFor3: 15000,
  controls: [['W A S D', 'Walk'], ['Mouse', 'Look (click to lock)'], ['F', 'Listen'], ['C (hold)', 'Calm, move gently'], ['E', 'Use, help, lift'], ['Q', 'Ask someone to help'], ['Shift', 'Dash'], ['Space', 'Jump']],
  grade: { lift: [0.014, 0.01, 0.006], gain: [1.04, 1.0, 0.95], sat: 1.06, contrast: 1.08, vignette: 0.36, warp: 0.0, bloom: [0.35, 0.5, 0.86], exposure: 1.0 },
};

const GRADES = {
  morning: meta.grade,
  noon: { lift: [0.01, 0.01, 0.012], gain: [1.02, 1.0, 0.97], sat: 1.04, contrast: 1.1, vignette: 0.3, bloom: [0.25, 0.4, 0.9], exposure: 1.0 },
  dusk: { lift: [0.02, 0.012, 0.03], gain: [1.06, 0.96, 0.92], sat: 1.08, contrast: 1.1, vignette: 0.42, bloom: [0.6, 0.6, 0.78], exposure: 1.05 },
};
const MOODS = {
  morning: { zen: '#7fa3c2', hor: '#f0cfa6', sun: new THREE.Vector3(-0.42, 0.34, -0.84), sunC: '#ffc58e', sunI: 3.0, hemiS: '#cfdbe6', hemiG: '#6b5a44', hemi: 0.9, fog: '#cdb79a', fogD: 0.011, envK: 0.9 },
  noon: { zen: '#5f93c4', hor: '#e6e1d6', sun: new THREE.Vector3(0.35, 0.82, -0.45), sunC: '#fff0da', sunI: 3.6, hemiS: '#d6e4f0', hemiG: '#7a6a52', hemi: 1.0, fog: '#cfc8ba', fogD: 0.0065, envK: 1.0 },
  dusk: { zen: '#26365a', hor: '#f29a62', sun: new THREE.Vector3(0.12, 0.1, -1), sunC: '#ff8a4a', sunI: 1.8, hemiS: '#6a6f99', hemiG: '#3a2a26', hemi: 0.55, fog: '#5d4a54', fogD: 0.0105, envK: 0.55 },
  night: { zen: '#0f1730', hor: '#3c2c3e', sun: new THREE.Vector3(0.12, 0.08, -1), sunC: '#ff8a4a', sunI: 0.15, hemiS: '#3a4466', hemiG: '#241a18', hemi: 0.42, fog: '#211b26', fogD: 0.0095, envK: 0.35 },
};

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmp3 = new THREE.Vector3();
const cTmp = new THREE.Color();
const R_PLAYER = 0.42, STEP = 0.55, TALL = 1.75;
const CANAL = [-123.6, -86.4]; // z range with no ground
const BEAM_LEN = 12;

const PHOTOS = [
  { ch: 0, at: [-2.6, 0.32, -33], text: 'A wedding photo from 1974, curling at the edges. Someone will want this back.' },
  { ch: 0, at: [2.2, 0.32, -71], text: 'A school report card. Top marks in drawing.' },
  { ch: 1, at: [2.4, 0.05, -103.5], text: 'A postcard of the river, signed "see you at the bridge".' },
  { ch: 2, at: [-11, 0.05, -138], text: 'A child\'s drawing of the clock tower, all lit up.' },
  { ch: 2, at: [2.8, 18.05, -157.4], text: 'Someone carved names into the beam up here. Dozens of them, over a hundred years.' },
];

export class City extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'city'; this.musicRoot = 92; }

  // ---------- world ----------
  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    this.hi = hi;
    const S = this.scene;
    const r = this.engine.renderer;
    S.fog = new THREE.FogExp2('#cdb79a', 0.011);
    this.envs = {};
    for (const k of Object.keys(MOODS)) { const M = MOODS[k]; this.envs[k] = skyEnv(r, M.zen, M.hor, M.hemiG, M.sun, M.sunC, k === 'noon' ? 8 : 5); }
    S.environment = this.envs.morning;
    this.cols = [];
    this.climbs = [];

    const brick = facadeMat(brickTex(3), 0.5);
    const brick2 = facadeMat(brickTex(8, -7), 0.5);
    const plasters = ['#dcc59d', '#c79c6f', '#b8c0b4', '#e2d3b4', '#c6a385', '#a9b6bd'].map((c, i) => facadeMat(plasterTex(c, 5 + i * 3), 0.25));
    const stone = facadeMat(plasterTex('#a99b85', 41), 0.33);
    const paving = facadeMat(pavingTex(), 1 / 3, { roughness: 0.62, flood: -20 });
    const wood = new THREE.MeshStandardMaterial({ map: woodTex(), roughness: 0.8 });
    const darkWood = new THREE.MeshStandardMaterial({ map: woodTex('#4a3220', 9), roughness: 0.75 });
    const iron = new THREE.MeshStandardMaterial({ color: '#2a2724', roughness: 0.55, metalness: 0.7 });
    const cable = new THREE.MeshBasicMaterial({ color: '#171513' });
    this.mats = { brick, brick2, plasters, stone, paving, wood, darkWood, iron };
    this.flood = { y: 0.3, want: 0.3 };
    this.facades = [brick, brick2, stone, ...plasters];

    const box = (x0, x1, y0, y1, z0, z1, mat, o = {}) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat);
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      m.castShadow = o.cast ?? hi; m.receiveShadow = true;
      S.add(m);
      if (o.solid !== false) this.cols.push({ x0, x1, y0, y1, z0, z1, on: o.on ?? true, mesh: m });
      return m;
    };
    this.box = box;

    // ground: the quarter, the canal bed, the far bank
    const ground = (x0, x1, z0, z1, y, mat) => { const g = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), mat); g.rotation.x = -Math.PI / 2; g.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); g.receiveShadow = true; S.add(g); return g; };
    ground(-160, 160, -86.4, 8, 0, paving);
    ground(-160, 160, -260, -123.6, 0, paving);
    ground(-160, 160, -123.6, -86.4, -3, new THREE.MeshStandardMaterial({ color: '#3a3226', roughness: 1 }));
    // canal walls and the island
    box(-160, 160, -3.2, 0, -86.4, -86, stone, { solid: false });
    box(-160, 160, -3.2, 0, -124, -123.6, stone, { solid: false });
    box(-160, 160, -0.02, 0.18, -86.6, -86.1, stone, { solid: false });
    box(-160, 160, -0.02, 0.18, -123.9, -123.4, stone, { solid: false });
    box(-5, 5, -3.2, 0, -108, -96, stone);
    box(-5.2, 5.2, -0.02, 0.12, -108.2, -95.8, stone, { solid: false });

    // water: the flood in the lane and the canal
    this.floodMat = waterMaterial('#6a5a3c', 0.84);
    this.floodMat.userData.flow.repeat.set(6, 30);
    this.floodWater = ground(-5.2, 17.2, -80, 7, 0.3, this.floodMat);
    this.floodWater.receiveShadow = false;
    this.canalMat = waterMaterial('#3f4b39', 0.93);
    this.canalMat.userData.flow.repeat.set(60, 8);
    this.canal = ground(-160, 160, -123.6, -86.4, -0.25, this.canalMat);
    this.canal.receiveShadow = false;
    this.canalY = -0.25;
    progress(0.15);

    // ---------- buildings ----------
    this.win = []; this.bays = []; this.shops = [];
    const R = rng(17);
    const block = (x0, x1, z0, z1, h, mat, faces = [], o = {}) => {
      box(x0, x1, 0, h, z0, z1, mat, { solid: o.solid });
      box(x0 - 0.18, x1 + 0.18, h - 0.42, h - 0.12, z0 - 0.18, z1 + 0.18, stone, { solid: false, cast: false });
      box(x0 - 0.06, x1 + 0.06, h - 0.12, h + 0.5, z0 - 0.06, z1 + 0.06, mat, { solid: false });
      for (const f of faces) {
        const F = f === '+x' ? { axis: 'x', at: x1, n: 1, a: z0, b: z1 } : f === '-x' ? { axis: 'x', at: x0, n: -1, a: z0, b: z1 } : f === '+z' ? { axis: 'z', at: z1, n: 1, a: x0, b: x1 } : { axis: 'z', at: z0, n: -1, a: x0, b: x1 };
        this.dressFace(F, h, o);
      }
    };
    this.at = (F, s, y, off) => F.axis === 'x' ? new THREE.Vector3(F.at + F.n * off, y, s) : new THREE.Vector3(s, y, F.at + F.n * off);
    this.rotFor = F => F.axis === 'x' ? (F.n > 0 ? Math.PI / 2 : -Math.PI / 2) : (F.n > 0 ? 0 : Math.PI);
    this.R = R;

    // the lane, west side
    block(-16, -5, -14, 7, 9, plasters[0], ['+x'], { shops: [[-2, 'مخبز الرافدين']] });
    block(-16, -5, -30, -14, 11.5, brick, ['+x'], { bays: true, shops: [[-22, 'عطارة']] });
    block(-16, -5, -41.5, -30, 8, plasters[1], ['+x'], { shops: [[-35.5, 'حلاقة']] });
    // Hassan's shop: a deep box with its shutter jammed
    box(-16, -9, 0, 10, -56, -41.5, plasters[3]);
    box(-9, -5, 0, 10, -56, -46.5, plasters[3]);
    box(-9, -5, 2.9, 10, -46.5, -41.5, plasters[3], { solid: false });
    box(-9.1, -4.9, 9.58, 9.88, -56.2, -41.3, stone, { solid: false, cast: false });
    this.dressFace({ axis: 'x', at: -5, n: 1, a: -56, b: -41.5 }, 10, { skipGround: true });
    this.dressFace({ axis: 'x', at: -5, n: 1, a: -56, b: -46.5 }, 2.9, { onlyGround: true, shops: [[-51, 'خياط']] });
    block(-34, -5, -80, -56, 9.5, brick2, ['+x', '-z'], { bays: true });
    // the lane, east side
    block(5, 16, -14, 7, 10, brick, ['-x'], { shops: [[-4, 'صيدلية دجلة']] });
    block(5, 16, -26, -14, 8, plasters[2], ['-x'], { skipBand: [-26.5, -21.5] });
    block(5, 16, -40, -26, 11, plasters[4], ['-x'], { bays: true, shops: [[-33, 'قرطاسية']] });
    block(5, 17, -58, -40, 9, brick2, ['-x', '-z']);
    block(5, 9, -70, -66, 7, plasters[5], ['-x', '+z']);
    block(5, 34, -80, -70, 10, plasters[3], ['-x', '-z', '+z'], { skipFace: f => f === '+z' ? [5, 9] : null });
    block(17, 26, -70, -58, 8, plasters[0], ['-x']);
    // courtyard gate
    box(4.5, 5.5, 3.5, 4.6, -66.4, -57.6, stone, { solid: false });
    box(4.4, 5.6, 4.6, 7, -66.4, -57.6, plasters[5], { solid: false });
    // the dead end behind the start: a wall of flood wreckage
    box(-5, 5, 0, 2.2, 6.2, 7.6, darkWood);
    for (let i = 0; i < 9; i++) { const m = box(-4.6 + R() * 9, -4.6 + R() * 9 + 1.6, 1.8 + R() * 1.2, 2.2 + R() * 1.6, 5.4 + R(), 6.6 + R(), i % 2 ? wood : darkWood, { solid: false }); m.rotation.z = (R() - 0.5) * 0.6; m.rotation.y = (R() - 0.5) * 0.6; }

    // quay frontage, west and east of the lane
    for (let x = -34; x > -150; x -= 14 + ((R() * 8) | 0)) { const w = 12 + R() * 6; block(x - w, x, -80, -64, 8 + R() * 8, [brick, brick2, ...plasters][(R() * 8) | 0], ['-z'], { bays: R() < 0.5, solid: false }); }
    for (let x = 34; x < 150; x += 14 + ((R() * 8) | 0)) { const w = 12 + R() * 6; block(x, x + w, -80, -64, 8 + R() * 8, [brick, brick2, ...plasters][(R() * 8) | 0], ['-z'], { bays: R() < 0.5, solid: false }); }
    // quay ends
    box(-16.6, -16, 0, 1.1, -86, -80, iron); box(16, 16.6, 0, 1.1, -86, -80, iron);
    progress(0.3);

    // far bank: the square and the houses round it
    block(-40, -16, -176, -127, 12, brick, ['+x', '+z'], { bays: true, shops: [[-134, 'مقهى الشط'], [-150, 'كهربائيات حسن']] });
    block(16, 40, -176, -127, 11, plasters[1], ['-x', '+z'], { bays: true, shops: [[-140, 'مطعم'], [-160, 'فرن']] });
    block(-40, 40, -196, -176, 13, plasters[4], ['+z'], { bays: true });
    for (let x = -40; x > -150; x -= 14 + ((R() * 8) | 0)) { const w = 12 + R() * 6; block(x - w, x, -150, -127, 8 + R() * 9, [brick, brick2, ...plasters][(R() * 8) | 0], ['+z'], { bays: R() < 0.5, solid: false }); }
    for (let x = 40; x < 150; x += 14 + ((R() * 8) | 0)) { const w = 12 + R() * 6; block(x, x + w, -150, -127, 8 + R() * 9, [brick, brick2, ...plasters][(R() * 8) | 0], ['+z'], { bays: R() < 0.5, solid: false }); }
    // the clock tower
    this.buildTower();
    // far skyline: a dome, two minarets and an old bridge down the canal
    const silMat = new THREE.MeshStandardMaterial({ color: '#b9a88e', roughness: 0.9 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(14, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#4f8a8a', roughness: 0.35, metalness: 0.3 }));
    dome.position.set(-70, 22, -250); dome.scale.y = 1.25; S.add(dome);
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(14.5, 15, 22, 32), silMat); drum.position.set(-70, 11, -250); S.add(drum);
    [[-92, -246], [-48, -254], [70, -280]].forEach(([x, z], i) => {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.1, 48 - i * 8, 12), silMat); t.position.set(x, 24 - i * 4, z); S.add(t);
      const b = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 1.4, 12), silMat); b.position.set(x, 36 - i * 6, z); S.add(b);
      const c = new THREE.Mesh(new THREE.ConeGeometry(1.7, 5, 12), dome.material); c.position.set(x, 50.5 - i * 8, z); S.add(c);
    });
    for (let k = 0; k < 4; k++) {
      const arch = new THREE.Mesh(new THREE.TorusGeometry(5.5, 1.2, 8, 20, Math.PI), stone); arch.position.set(-62, -1, -95 - k * 9); arch.rotation.y = Math.PI / 2; S.add(arch);
    }
    box(-63.5, -60.5, 4.2, 5.4, -130, -80, stone, { solid: false });
    progress(0.45);

    // windows, bay windows and night glow, all instanced
    this.buildWindows();

    // wires slung across the lane, the way they really are
    for (const z of [-6, -11, -19, -27, -36, -44, -52, -61, -73]) {
      for (let k = 0; k < 2 + ((R() * 3) | 0); k++) {
        const a = new THREE.Vector3(-5, 6.5 + R() * 2.5, z + (R() - 0.5) * 2), b = new THREE.Vector3(5, 6.5 + R() * 2.5, z + (R() - 0.5) * 2);
        S.add(wire(a, b, 0.6 + R() * 0.8, cable));
      }
    }
    // laundry in the courtyard
    this.laundry = [];
    const cloths = ['#c94f3d', '#e8e0cf', '#3f6f9a', '#d8b04a', '#6f8f5a'];
    for (let i = 0; i < 2; i++) {
      const z = -61 - i * 4.5, a = new THREE.Vector3(5.2, 4.2, z), b = new THREE.Vector3(16.8, 4.4, z);
      S.add(wire(a, b, 0.5, cable));
      for (let k = 0; k < 6; k++) {
        const x = 6.5 + k * 1.7 + R() * 0.5, sag = Math.sin(((x - 5.2) / 11.6) * Math.PI) * 0.25;
        const cl = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9 + R() * 0.5), new THREE.MeshStandardMaterial({ color: cloths[(R() * 5) | 0], roughness: 0.9, side: THREE.DoubleSide }));
        cl.geometry.translate(0, -cl.geometry.parameters.height / 2, 0);
        cl.position.set(x, 4.25 - sag, z); cl.castShadow = hi; S.add(cl); this.laundry.push(cl);
      }
    }
    // palms along both banks, in the courtyard and in the square
    const palmAt = (x, z, h, s) => { const p = palm(h, s, hi); p.position.set(x, 0, z); S.add(p); return p; };
    for (let x = -150; x <= 150; x += 11) { if (Math.abs(x) > 18) { palmAt(x + R() * 2, -84.2, 8 + R() * 4, x + 3); palmAt(x + R() * 2, -125.8, 8 + R() * 4, x + 11); } }
    palmAt(11, -64.5, 9.5, 2);
    [[-12, -131], [12, -132], [-13, -166], [13, -167]].forEach(([x, z], i) => palmAt(x, z, 10 + i * 0.6, 40 + i));
    // bollards on the quay
    for (let x = -14; x <= 14; x += 3.5) { if (Math.abs(x) < 2) continue; const b = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.6, 10), iron); b.position.set(x, 0.3, -85.6); b.castShadow = hi; S.add(b); }
    progress(0.55);

    // ---------- props for the three chapters ----------
    // Noor's balcony and the crates below it
    box(3.4, 5, 3.0, 3.3, -26, -22, stone);
    for (let k = 0; k < 9; k++) box(3.42, 3.5, 3.3, 4.25, -25.9 + k * 0.48, -25.82 + k * 0.48, iron, { solid: false, cast: false });
    box(3.42, 3.5, 4.2, 4.28, -26, -21.9, iron, { solid: false, cast: false });
    box(3.4, 5, 3.3, 4.28, -26.08, -26, iron, { solid: false, cast: false });
    const doorN = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 2.3), darkWood); doorN.position.set(4.98, 4.45, -24); doorN.rotation.y = -Math.PI / 2; S.add(doorN);
    const crate = (x, z, y0, s = 1.1) => box(x - 0.7, x + 0.7, y0, y0 + s, z - 0.7, z + 0.7, wood);
    crate(2.5, -19.5, 0); crate(3.6, -21, 0); crate(3.6, -21, 1.1);
    crate(-3.4, -9, 0); crate(-3.6, -60, 0); crate(3.8, -45, 0);
    // the cart with the crowbar
    box(2.6, 4.4, 0.55, 0.85, -53, -51, wood);
    for (const [x, z] of [[2.7, -52.9], [2.7, -51.1], [4.3, -52.9], [4.3, -51.1]]) { const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.08, 14), darkWood); wh.rotation.x = Math.PI / 2; wh.position.set(x, 0.32, z); S.add(wh); }
    this.crowbar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 1.0), new THREE.MeshStandardMaterial({ color: '#8b2d22', roughness: 0.4, metalness: 0.6 }));
    this.crowbar.castShadow = hi; S.add(this.crowbar);
    // Hassan's shutter
    const shTex = shutterTex('#4f6b5a'); shTex.repeat.set(2, 1.4);
    this.shutter = new THREE.Mesh(new THREE.PlaneGeometry(5, 2.8), new THREE.MeshStandardMaterial({ map: shTex, roughness: 0.6, metalness: 0.4, side: THREE.DoubleSide }));
    this.shutter.geometry.translate(0, -1.4, 0);
    this.shutter.position.set(-4.92, 2.8, -44); this.shutter.rotation.y = Math.PI / 2; this.shutter.castShadow = hi; S.add(this.shutter);
    box(-5.3, -4.9, 2.8, 3.3, -46.7, -41.3, iron, { solid: false });
    this.shutterCol = box(-5.15, -4.95, 0, 2.8, -46.5, -41.5, iron, { solid: true }); this.shutterCol.visible = false;
    this.shutterCol = this.cols[this.cols.length - 1];
    this.addSign({ axis: 'x', at: -5, n: 1 }, -44, 3.45, 'كهربائيات', '#28323f');
    // inside the shop: shelves, a dim bulb
    box(-8.8, -8.4, 0, 2.6, -46.3, -41.7, darkWood, { solid: false });
    const shopLight = new THREE.PointLight('#ffb870', 0, 7, 2); shopLight.position.set(-7, 2.4, -44); S.add(shopLight); this.shopLight = shopLight;
    // Saleem's pump house in the courtyard
    box(13.6, 16.6, 0, 2.6, -65, -61, stone);
    box(13.5, 16.7, 2.6, 2.85, -65.1, -60.9, darkWood, { solid: false });
    this.pumpCab = box(14.2, 15.4, 0.2, 1.6, -60.9, -60.5, iron);
    const pumpScr = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.5), new THREE.MeshBasicMaterial({ color: '#2b3a30' }));
    pumpScr.position.set(14.8, 1.1, -60.48); S.add(pumpScr); this.pumpScr = pumpScr;
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 3, 12), iron); pipe.rotation.z = Math.PI / 2; pipe.position.set(12.1, 0.4, -63); S.add(pipe);

    // the beam
    this.beam = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, BEAM_LEN), darkWood);
    this.beam.castShadow = hi; S.add(this.beam);
    this.beamCol = { x0: 0, x1: 0, y0: -1, y1: 0.25, z0: 0, z1: 0, on: false };
    this.cols.push(this.beamCol);
    // sluice gates at the island's east end
    this.gates = [];
    for (const [z0, z1] of [[-96, -86.4], [-123.6, -108]]) {
      const g = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.6, z0 - z1), new THREE.MeshStandardMaterial({ color: '#3b4a4a', roughness: 0.5, metalness: 0.6 }));
      g.position.set(5.2, -1.4, (z0 + z1) / 2); g.castShadow = hi; S.add(g);
      box(4.95, 5.45, -3, 2.4, z0 - 0.25, z0 + 0.25, stone, { solid: false }); box(4.95, 5.45, -3, 2.4, z1 - 0.25, z1 + 0.25, stone, { solid: false });
      box(4.98, 5.42, 2.4, 2.62, z1 - 0.3, z0 + 0.3, iron, { solid: false });
      this.gates.push(g);
    }
    this.wheels = [];
    for (const [x, z, id] of [[3.6, -97.6, 'A'], [3.6, -106.4, 'B']]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 1.1, 10), iron); post.position.set(x, 0.55, z); S.add(post);
      const w = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.05, 8, 24), new THREE.MeshStandardMaterial({ color: '#8b2d22', roughness: 0.45, metalness: 0.5 }));
      for (let k = 0; k < 3; k++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.04, 0.04), w.material); sp.rotation.z = k * Math.PI / 3; w.add(sp); }
      w.position.set(x, 1.15, z); w.rotation.x = -Math.PI / 2; S.add(w);
      this.wheels.push({ id, at: new THREE.Vector3(x, 0, z), w, manned: null });
    }
    // stepping stones of the old ford
    this.stones = [[0.8, -110.2], [-0.6, -113.0], [0.7, -115.9], [-0.3, -118.8]].map(([x, z], i) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.05, 2.5, 14), stone); m.position.set(x, -1.75, z); m.rotation.y = i; m.castShadow = hi; m.receiveShadow = true; S.add(m);
      const c = { x0: x - 0.78, x1: x + 0.78, y0: -3, y1: -0.5, z0: z - 0.78, z1: z + 0.78, on: false, mesh: m };
      this.cols.push(c); return c;
    });
    progress(0.62);

    // ---------- lights ----------
    this.sunDir = MOODS.morning.sun.clone().normalize();
    this.hemi = new THREE.HemisphereLight('#cfdbe6', '#6b5a44', 0.9); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffc58e', 3); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -40; c.right = 40; c.top = 40; c.bottom = -40; c.near = 1; c.far = 200; this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.05;
    }
    this.sky = skyDome('#7fa3c2', '#f0cfa6', this.sunDir); this.sky.visible = true; S.add(this.sky);
    // the square's lights, off until the end
    this.lampPosts = [];
    const lampHead = new THREE.MeshBasicMaterial({ color: '#2a2016' });
    for (const [x, z] of [[-14, -128], [14, -128], [-14, -146], [14, -146], [-14, -168], [14, -168], [-7, -126], [7, -126]]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 4.2, 8), iron); post.position.set(x, 2.1, z); S.add(post);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 10), lampHead.clone()); head.position.set(x, 4.35, z); S.add(head);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffc27a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
      glow.scale.setScalar(3.4); glow.position.copy(head.position); S.add(glow);
      const pool = lightPool(5, '#ffb35c', 0.55); pool.position.set(x, 0.04, z); pool.material.opacity = 0; S.add(pool);
      this.lampPosts.push({ head, glow, pool, d: Math.hypot(x, z + 160), k: 0 });
    }
    this.squareLights = (hi ? [[-8, -140], [8, -140], [0, -150]] : [[0, -142]]).map(([x, z]) => { const p = new THREE.PointLight('#ffb36a', 0, 30, 1.5); p.position.set(x, 6, z); S.add(p); return p; });
    // bulb strings from the tower to the houses
    const bulbs = [];
    const from = [[-4, 11, -158], [4, 11, -158], [-4, 11, -162], [4, 11, -162], [0, 11, -156]];
    const to = [[-16, 7, -138], [16, 7, -138], [-16, 7.5, -170], [16, 7.5, -170], [0, 7, -127]];
    from.forEach((a, i) => bulbString(new THREE.Vector3(...a), new THREE.Vector3(...to[i]), 2.2, 22).forEach(p => bulbs.push(p)));
    for (let i = 0; i < from.length; i++) S.add(wire(new THREE.Vector3(...from[i]), new THREE.Vector3(...to[i]), 4.4, cable, 0.01));
    this.bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.075, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffffff' }), bulbs.length);
    const o3 = new THREE.Object3D();
    bulbs.forEach((p, i) => { o3.position.copy(p); o3.updateMatrix(); this.bulbs.setMatrixAt(i, o3.matrix); this.bulbs.setColorAt(i, cTmp.set('#2a2218')); });
    this.bulbPts = bulbs; S.add(this.bulbs);
    progress(0.68);

    // ---------- people ----------
    this.people = [];
    this.player = await this.person('MakerA', 11, { name: 'you', shirt: '#2f4b6e', pants: '#2b2a28' });
    Object.assign(this.player, { vel: new THREE.Vector3(), vy: 0, air: false, dashT: 0, dashCd: 0, listenCd: 0, calm: 0, peak: 0, climb: null });
    progress(0.74);
    this.noor = await this.person('MakerB', 21, { name: 'Noor', h: 1.22, shirt: '#b5523a' });
    this.hassan = await this.person('MakerA', 7, { name: 'Hassan', h: 1.7, hair: '#c9c3b8', shirt: '#6d6a5e' });
    this.saleem = await this.person('MakerA', 3, { name: 'Saleem', h: 1.8, shirt: '#3f6b5a' });
    this.helpers = [this.noor, this.hassan, this.saleem];
    progress(0.82);
    this.families = [];
    const nf = hi ? 7 : 3;
    for (let i = 0; i < nf; i++) this.families.push(await this.person(i % 2 ? 'MakerB' : 'MakerA', 50 + i * 7, { name: 'family', h: [1.72, 1.6, 1.3, 1.78, 1.65, 1.2, 1.7][i] }));
    progress(0.9);

    // listening markers and collectibles
    this.marks = new Map();
    for (const p of [...this.helpers]) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.markTex(), color: '#fff2d8', depthTest: false, depthWrite: false, transparent: true, opacity: 0 }));
      s.scale.set(0.9, 0.9, 1); s.renderOrder = 10; S.add(s); this.marks.set(p, s);
    }
    this.breakerMark = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.markTex(true), color: '#ffd28a', depthTest: false, depthWrite: false, transparent: true, opacity: 0 }));
    this.breakerMark.scale.set(0.9, 0.9, 1); this.breakerMark.renderOrder = 10; this.breakerMark.position.set(0, 20.2, -163.4); S.add(this.breakerMark);
    this.photos = PHOTOS.map(d => {
      const g = new THREE.Group();
      const card = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.26), new THREE.MeshStandardMaterial({ color: '#efe3c8', roughness: 0.7, side: THREE.DoubleSide, emissive: '#ffcf8a', emissiveIntensity: 0.5 }));
      card.rotation.x = -Math.PI / 2; g.add(card);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffd59a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 }));
      halo.scale.setScalar(1.3); halo.position.y = 0.15; g.add(halo);
      g.position.set(...d.at); S.add(g);
      return { ...d, g, taken: false };
    });

    this.motes = new Motes(hi ? 220 : 90, 30, '#fff1d8', 0.05); this.motes.mat.uniforms.uDrift.value.set(0.15, 0.04, 0.05); S.add(this.motes.points);
    this.fx = new Bursts(600, '#e9dcc0', false); this.fx.gravity = 9; S.add(this.fx.points);
    this.glowFx = new Bursts(300, '#ffc070', true); S.add(this.glowFx.points);
    this.ring = scanRing(); S.add(this.ring);
    this.lanterns = new Lanterns(S, hi ? 46 : 22);
    this.spark = new Spark(S, { color: '#ffe2b0' });
    this.camLook = new THREE.Vector3(); this.camYaw = 0; this.camPitch = 0; this.camDist = 4.4;
    progress(1);
  }

  // a person: a rigged body we pose by hand
  async person(model, seed, o = {}) {
    const h = await instance(model, { length: o.h || 1.74, rotY: Math.PI, groundY: 0, roughness: 0.62, clearcoat: 0.04, sheen: 0.25, shadow: this.hi });
    dress(h.obj.userData.mats, seed);
    for (const m of h.obj.userData.mats) {
      const n = (m.name || '').toLowerCase();
      if (o.shirt && (n === 'green' || n.startsWith('lightgreen'))) m.color.set(o.shirt).multiplyScalar(n === 'green' ? 1 : 1.3);
      if (o.pants && n.startsWith('brown') && !n.includes('2')) m.color.set(o.pants);
      if (o.hair && (n.includes('hair') || n.includes('eyebrow'))) m.color.set(o.hair);
    }
    this.scene.add(h.obj);
    const p = { name: o.name, obj: h.obj, body: new Body(h), pos: new THREE.Vector3(), yaw: 0, sp: 0, pose: {}, follow: -1, job: null, h: o.h || 1.74 };
    this.people.push(p);
    return p;
  }

  markTex(bolt) {
    return cityCanvas(128, 128, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 60); gr.addColorStop(0, 'rgba(255,240,210,.55)'); gr.addColorStop(1, 'rgba(255,240,210,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#fff'; g.lineWidth = 6; g.lineCap = 'round';
      if (bolt) { g.beginPath(); g.moveTo(70, 26); g.lineTo(50, 66); g.lineTo(72, 64); g.lineTo(56, 104); g.stroke(); return; }
      [14, 30, 46].forEach((r, i) => { g.globalAlpha = 1 - i * 0.25; g.beginPath(); g.arc(64, 64, r, -0.8, 0.8); g.stroke(); g.beginPath(); g.arc(64, 64, r, Math.PI - 0.8, Math.PI + 0.8); g.stroke(); });
      g.globalAlpha = 1; g.fillStyle = '#fff'; g.beginPath(); g.arc(64, 64, 7, 0, 7); g.fill();
    });
  }

  // windows, shops and bay windows along one face of a block
  dressFace(F, h, o = {}) {
    const R = this.R;
    const a = Math.min(F.a, F.b), b = Math.max(F.a, F.b);
    const skip = o.skipFace?.(F.axis + F.n);
    const inSkip = s => (skip && s > skip[0] - 1 && s < skip[1] + 1) || (o.skipBand && s > o.skipBand[0] && s < o.skipBand[1]);
    if (!o.onlyGround) {
      for (let y = 3.6, fl = 0; y + 1.9 < h - 0.4; y += 3.2, fl++) {
        for (let s = a + 1.7; s < b - 1.4; s += 2.9) {
          if (inSkip(s) || R() < 0.08) continue;
          if (o.bays && fl < 2 && R() < 0.22 && s + 1.4 < b - 1) { this.bays.push({ F, s: s + 0.6, y: y - 0.2 }); s += 1.4; continue; }
          this.win.push({ F, s, y });
        }
      }
    }
    if (o.skipGround) return;
    const shops = o.shops || [];
    for (const [s, text] of shops) if (s > a && s < b) this.addShop(F, s, text);
    for (let s = a + 2.2; s < b - 1.5; s += 4.2) {
      if (inSkip(s) || shops.some(([q]) => Math.abs(q - s) < 3.4)) continue;
      if (R() < 0.55) this.addDoor(F, s);
    }
  }

  addDoor(F, s) {
    const S = this.scene, rot = this.rotFor(F);
    const d = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 2.4), this.R() < 0.5 ? this.mats.darkWood : this.mats.wood);
    d.position.copy(this.at(F, s, 1.2, 0.03)); d.rotation.y = rot; S.add(d);
    const fr = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.25, 0.18), this.mats.stone); fr.position.copy(this.at(F, s, 2.52, 0.06)); fr.rotation.y = rot; S.add(fr);
    const st = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.16, 0.45), this.mats.stone); st.position.copy(this.at(F, s, 0.08, 0.2)); st.rotation.y = rot; st.receiveShadow = true; S.add(st);
  }

  addShop(F, s, text) {
    const S = this.scene, rot = this.rotFor(F);
    const tex = shutterTex(['#4f6b5a', '#6b4a3a', '#3f5566', '#7a6a3a'][(this.R() * 4) | 0]); tex.repeat.set(2, 1.4);
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.6), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0.35 }));
    sh.position.copy(this.at(F, s, 1.3, 0.03)); sh.rotation.y = rot; S.add(sh);
    const hb = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.4, 0.35), this.mats.iron); hb.position.copy(this.at(F, s, 2.8, 0.16)); hb.rotation.y = rot; S.add(hb);
    this.addSign(F, s, 3.45, text);
  }

  addSign(F, s, y, text, bg) {
    const cols = ['#1f3a34', '#5a2a22', '#24344a', '#3a2c1c', '#2d3d2a'];
    const sg = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.8, 0.08), [this.mats.iron, this.mats.iron, this.mats.iron, this.mats.iron,
      new THREE.MeshStandardMaterial({ map: signTex(text, bg || cols[(this.R() * cols.length) | 0]), roughness: 0.7 }), this.mats.iron]);
    sg.position.copy(this.at(F, s, y, 0.08)); sg.rotation.y = this.rotFor(F); this.scene.add(sg);
  }

  buildWindows() {
    const S = this.scene, hi = this.hi;
    const frameTex = cityCanvas(128, 192, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = '#e8dcc4'; g.fillRect(0, 0, w, h);
      g.clearRect(16, 30, w - 32, h - 46);
      g.fillStyle = '#e8dcc4'; g.fillRect(w / 2 - 4, 30, 8, h - 46); g.fillRect(16, 84, w - 32, 7);
      // a pointed arch at the head, the local way
      g.fillStyle = '#e8dcc4'; g.beginPath(); g.moveTo(0, 0); g.lineTo(w, 0); g.lineTo(w, 30); g.quadraticCurveTo(w / 2, -6, 0, 30); g.fill();
      g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.moveTo(16, 31); g.quadraticCurveTo(w / 2, 4, w - 16, 31); g.fill(); g.globalCompositeOperation = 'source-over';
    });
    const glowTex = cityCanvas(64, 96, (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#ffe2b0'); gr.addColorStop(1, '#ff9a4a');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(120,40,20,.55)'; g.fillRect(0, 0, 14, h); g.fillRect(w - 18, 0, 18, h);
    });
    const n = this.win.length;
    const glass = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.0, 1.6), new THREE.MeshStandardMaterial({ color: '#1d2428', roughness: 0.08, metalness: 0.85 }), n);
    const frame = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.25, 2.0), new THREE.MeshStandardMaterial({ map: frameTex, alphaTest: 0.5, roughness: 0.85 }), n);
    const sill = new THREE.InstancedMesh(new THREE.BoxGeometry(1.45, 0.12, 0.28), this.mats.stone, n);
    const glowM = new THREE.MeshBasicMaterial({ map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: true });
    const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.0, 1.6), glowM, n);
    const o = new THREE.Object3D();
    this.winGlow = []; const tower = new THREE.Vector3(0, 0, -160);
    this.win.forEach((W, i) => {
      const rot = this.rotFor(W.F);
      o.rotation.set(0, rot, 0);
      o.position.copy(this.at(W.F, W.s, W.y, 0.02)); o.updateMatrix(); glass.setMatrixAt(i, o.matrix);
      o.position.copy(this.at(W.F, W.s, W.y + 0.12, 0.05)); o.updateMatrix(); frame.setMatrixAt(i, o.matrix);
      o.position.copy(this.at(W.F, W.s, W.y - 0.86, 0.12)); o.updateMatrix(); sill.setMatrixAt(i, o.matrix);
      o.position.copy(this.at(W.F, W.s, W.y, 0.035)); o.updateMatrix(); glow.setMatrixAt(i, o.matrix);
      const p = this.at(W.F, W.s, W.y, 0);
      const lit = this.R() < 0.72 ? 0.45 + this.R() * 0.75 : 0;
      this.winGlow.push({ k: lit, d: p.distanceTo(tower) });
      glow.setColorAt(i, cTmp.setScalar(0));
    });
    frame.castShadow = false; sill.castShadow = hi; sill.receiveShadow = true;
    S.add(glass, frame, sill, glow);
    this.glowMesh = glow;
    // bay windows
    const nb = this.bays.length;
    const lt = latticeTex(); lt.repeat.set(2.4, 2.2);
    const bay = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 2.3, 0.85), new THREE.MeshStandardMaterial({ map: lt, roughness: 0.7 }), nb);
    const cap = new THREE.InstancedMesh(new THREE.BoxGeometry(2.9, 0.22, 1.1), this.mats.darkWood, nb);
    const base = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.62, 0.3, 0.45, 4, 1), this.mats.darkWood, nb);
    this.bays.forEach((B, i) => {
      o.rotation.set(0, this.rotFor(B.F), 0);
      o.position.copy(this.at(B.F, B.s, B.y, 0.42)); o.updateMatrix(); bay.setMatrixAt(i, o.matrix);
      o.position.copy(this.at(B.F, B.s, B.y + 1.25, 0.5)); o.updateMatrix(); cap.setMatrixAt(i, o.matrix);
      o.position.copy(this.at(B.F, B.s, B.y - 1.36, 0.42)); o.rotation.set(0, this.rotFor(B.F) + Math.PI / 4, 0); o.scale.set(1.6, 1, 0.6); o.updateMatrix(); base.setMatrixAt(i, o.matrix); o.scale.set(1, 1, 1);
    });
    bay.castShadow = cap.castShadow = hi; bay.receiveShadow = true;
    S.add(bay, cap, base);
  }

  buildTower() {
    const S = this.scene, box = this.box, M = this.mats, hi = this.hi;
    box(-4, 4, 0, 18, -164, -156, M.brick);
    for (const y of [6, 12]) box(-4.2, 4.2, y, y + 0.35, -164.2, -155.8, M.stone, { solid: false });
    box(-4.3, 4.3, 0, 0.6, -164.3, -155.7, M.stone, { solid: false });
    const door = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 3.2), M.darkWood); door.position.set(0, 1.6, -155.97); S.add(door);
    // balcony at 8 m, with a hatch where the ladder comes up
    box(-4, -0.8, 7.6, 8, -156, -154, M.stone); box(0.8, 4, 7.6, 8, -156, -154, M.stone); box(-0.8, 0.8, 7.6, 8, -155, -154, M.stone);
    box(-4, -0.8, 8, 9.05, -154.15, -154, M.iron); box(0.8, 4, 8, 9.05, -154.15, -154, M.iron);
    box(-4.1, -3.95, 8, 9.05, -156, -154, M.iron);
    // ladder: the bottom rungs are gone
    for (const x of [-0.36, 0.36]) box(x - 0.04, x + 0.04, 2.1, 8.9, -155.98, -155.9, M.iron, { solid: false, cast: false });
    for (let y = 2.35; y < 8; y += 0.38) box(-0.36, 0.36, y, y + 0.04, -155.97, -155.91, M.iron, { solid: false, cast: false });
    for (let k = 0; k < 4; k++) { const rg = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.04, 0.04), M.iron); rg.position.set(-0.6 + k * 0.5, 0.03, -154.6 + (k % 2) * 0.4); rg.rotation.y = k * 0.7; S.add(rg); }
    this.climbs.push({ id: 'ladder', axis: 'z', wall: -156, n: 1, a0: -0.75, a1: 0.75, y0: 2.0, y1: 8.0, step: new THREE.Vector3(0, 0, 0.95) });
    // scaffold up the east side
    this.scaf = [[5.6, -155.4, 8.9], [7.0, -157.6, 9.8], [6.6, -160.2, 10.7], [5.2, -162.4, 11.6]];
    for (const [x, z, top] of this.scaf) {
      box(x - 0.75, x + 0.75, top - 0.12, top, z - 0.75, z + 0.75, M.wood);
      for (const [dx, dz] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, top - 0.12, 6), M.iron); p.position.set(x + dx, (top - 0.12) / 2, z + dz); S.add(p);
      }
    }
    // drain pipe on the east face up to the top
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 7, 10), M.iron); pipe.position.set(4.12, 15, -162.4); S.add(pipe);
    for (let y = 12; y < 18; y += 1.1) { const c = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.3), M.iron); c.position.set(4.1, y, -162.4); S.add(c); }
    this.climbs.push({ id: 'pipe', axis: 'x', wall: 4, n: 1, a0: -163.2, a1: -161.6, y0: 11.3, y1: 18.0, step: new THREE.Vector3(-0.95, 0, 0) });
    // the open room on top: corner piers, a waist-high wall, the roof
    for (const [x, z] of [[-3.6, -156.4], [3.6, -156.4], [-3.6, -163.6], [3.6, -163.6]]) box(x - 0.4, x + 0.4, 18, 22, z - 0.4, z + 0.4, M.brick);
    box(-3.2, 3.2, 18, 19.1, -156.4, -156); box(-3.2, 3.2, 18, 19.1, -164, -163.6);
    box(-4, -3.6, 18, 19.1, -163.2, -156.8);
    box(3.6, 4, 18, 19.1, -161.4, -156.8); box(3.6, 4, 18, 19.1, -163.2, -163.4);
    box(-4.4, 4.4, 22, 22.6, -164.4, -155.6, M.stone, { solid: false });
    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.6, 3.4, 4), M.darkWood); roof.position.set(0, 24.3, -160); roof.rotation.y = Math.PI / 4; S.add(roof);
    const fin = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), new THREE.MeshStandardMaterial({ color: '#c9a24a', metalness: 0.9, roughness: 0.3 })); fin.position.set(0, 26.2, -160); S.add(fin);
    function blockFn() {}
    // clock faces
    this.dialMat = new THREE.MeshStandardMaterial({ map: dialTex(), roughness: 0.6, emissive: '#ffd9a0', emissiveIntensity: 0, emissiveMap: null });
    this.hands = [];
    for (const [x, z, ry] of [[0, -155.95, 0], [0, -164.05, Math.PI], [4.05, -160, Math.PI / 2], [-4.05, -160, -Math.PI / 2]]) {
      const d = new THREE.Mesh(new THREE.CircleGeometry(1.6, 40), this.dialMat); d.position.set(x, 14.6, z); d.rotation.y = ry; S.add(d);
      const g = new THREE.Group(); g.position.copy(d.position); g.rotation.y = ry; S.add(g);
      const hh = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.85, 0.03), M.iron); hh.geometry.translate(0, 0.38, 0.03); g.add(hh);
      const mh = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.3, 0.03), M.iron); mh.geometry.translate(0, 0.6, 0.05); g.add(mh);
      hh.rotation.z = -2.1; mh.rotation.z = -4.4;
      this.hands.push({ hh, mh });
    }
    // the breaker cabinet up top
    this.breaker = box(-0.55, 0.55, 18, 19.7, -163.6, -163.25, M.iron);
    this.breakerLamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: '#3a1810' })); this.breakerLamp.position.set(0.35, 19.4, -163.22); S.add(this.breakerLamp);
    this.towerLight = new THREE.PointLight('#ffd09a', 0, 26, 1.6); this.towerLight.position.set(0, 20, -160); S.add(this.towerLight);
    blockFn();
  }

  abilityList() {
    const a = [{ id: 'listen', key: 'F', name: 'Listen' }, { id: 'calm', key: 'C', name: 'Calm' }, { id: 'dash', key: 'Shift', name: 'Dash' }, { id: 'use', key: 'E', name: 'Use' }];
    if (this.chapter > 0) a.push({ id: 'ask', key: 'Q', name: 'Ask' });
    return a;
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter; this.timers = [];
    const P = this.player;
    this.state = 'cine';
    ui.hud.clear();
    hack.abort();
    this.hacking = null; this.eCd = 0;
    Object.assign(P, { vy: 0, air: false, dashT: 0, dashCd: 0, listenCd: 0, calm: 0, climb: null, holding: null });
    P.vel.set(0, 0, 0);
    this.carry = null; this.beamLaid = chapter >= 2; this.drained = chapter >= 2; this.turning = 0; this.pry = 0;
    this.listened = false; this.leaving = false; this.finaleT = null; this.lightsOn = false; this.topReached = false; this.onBalcony = false;
    this.falls = this.falls || 0;
    this.crossed = chapter >= 2; this.stones.forEach(c => { c.done = false; });
    for (const k of ['_scared', '_calmSaid', '_night', '_cheer', '_lant', '_sparkGo', '_end', '_dashHint', '_airDash', '_ladderSaid', '_layPrompt', '_useLabel']) this[k] = false;
    this.helped = { noor: chapter > 0, hassan: chapter > 0, saleem: chapter > 0 };
    this.photos.forEach(f => { f.g.visible = f.ch === chapter && !f.taken; });
    this.wheels.forEach(w => { w.manned = null; });
    this.boostBy = null;
    this.people.forEach(p => { p.follow = -1; p.job = null; p.wave = 0; p.cheer = 0; p.obj.visible = true; p.calmT = 0; });
    this.player.follow = -1;

    // world state for where the story is
    this.flood.y = this.flood.want = chapter === 0 ? 0.3 : -0.3;
    this.floodWater.visible = chapter === 0;
    this.facades.forEach(m => m.userData.flood.value = 1.15);
    this.shutterOpen = chapter > 0; this.shutterCol.on = chapter === 0; this.shutter.scale.y = chapter === 0 ? 1 : 0.08;
    this.shopLight.intensity = 0;
    this.crowbar.visible = chapter === 0; this.crowbar.position.set(3.5, 0.9, -52); this.crowbar.rotation.set(0, 0.4, 0);
    this.pumpScr.material.color.set(chapter === 0 ? '#2b3a30' : '#7cff9a');
    this.canalY = chapter >= 2 ? -1.5 : -0.25; this.canalWant = this.canalY;
    this.gates.forEach(g => { g.position.y = chapter >= 2 ? 1.6 : -1.4; });
    this.stones.forEach(c => { c.on = chapter >= 2; });
    this.setBeam(chapter >= 2 ? 'laid' : 'rest');
    this.lampPosts.forEach(L => { L.k = 0; this.applyLampPost(L); });
    this.squareLights.forEach(l => l.intensity = 0);
    this.winGlow.forEach((w, i) => { w.cur = 0; this.glowMesh.setColorAt(i, cTmp.setScalar(0)); }); this.glowMesh.instanceColor.needsUpdate = true;
    this.bulbPts.forEach((p, i) => this.bulbs.setColorAt(i, cTmp.set('#2a2218'))); this.bulbs.instanceColor.needsUpdate = true;
    this.dialMat.emissiveIntensity = 0; this.towerLight.intensity = 0; this.breakerLamp.material.color.set('#3a1810');
    this.breakerMark.material.opacity = 0;
    this.spark.visible = true;
    this.trail = [];

    if (chapter === 0) {
      this.setMood('morning');
      this.helped = { noor: false, hassan: false, saleem: false };
      this.place(this.noor, 4.3, 3.3, -24.4, Math.PI / 2);
      this.place(this.hassan, -7.2, 0, -44, -Math.PI / 2);
      this.place(this.saleem, 13.4, 0, -61.6, Math.PI * 0.8);
      this.families.forEach((f, i) => this.place(f, -9 + i * 3, 0, -128 - (i % 2) * 1.6, 0));
      this.noor.fear = 0; this.noor.trust = 0;
      P.pos.set(0, 0, 2); P.yaw = 0; this.camYaw = 0; this.camPitch = 0.02;
      this.checkpoint = { pos: new THREE.Vector3(0, 0, 2), yaw: 0 };
      this.spark.place(new THREE.Vector3(0, 3, -6));
      ui.hud.chapter('I · Listen');
      await ui.card('I', 'Listen', 'The river came over the wall in the night. The water is going down. Some people are still where it left them.');
      ui.hud.obj('Listen for anyone who needs help');
      this.prompt('<kbd>F</kbd> listen · <kbd>W A S D</kbd> walk · <kbd>Mouse</kbd> look', 7000);
    } else if (chapter === 1) {
      this.setMood('noon');
      this.helpers.forEach((h, i) => { h.follow = i; });
      this.families.forEach((f, i) => { this.place(f, -7 + i * 2.4, 0, -126.6 - (i % 2) * 1.4, 0); f.wave = 1; });
      P.pos.set(0, 0, -81); P.yaw = 0; this.camYaw = 0; this.camPitch = 0.08;
      this.checkpoint = { pos: P.pos.clone(), yaw: 0 };
      this.spark.place(new THREE.Vector3(6, 2.4, -83));
      ui.hud.chapter('II · Together');
      await ui.card('II', 'Together', 'Their families are stuck on the far bank. The bridge went with the flood. You have three pairs of hands and a long beam.');
      ui.hud.obj('Lift the beam together');
      this.prompt('The beam is too long for one person · <kbd>E</kbd> by the beam to lift it with everyone', 7000);
    } else {
      this.setMood('dusk');
      this.helpers.forEach((h, i) => { h.follow = i; });
      this.families.forEach((f, i) => { const a = i / this.families.length * Math.PI * 1.4 + 0.9; this.place(f, Math.cos(a) * 9, 0, -146 + Math.sin(a) * 7, Math.atan2(-Math.cos(a), Math.sin(a))); });
      P.pos.set(0, 0, -127); P.yaw = 0; this.camYaw = 0; this.camPitch = 0.1;
      this.checkpoint = { pos: P.pos.clone(), yaw: 0 };
      this.spark.place(new THREE.Vector3(0, 4, -140));
      ui.hud.chapter('III · Light');
      await ui.card('III', 'Light', 'Everyone is across, but the power never came back. The breaker for the quarter is at the top of the clock tower.');
      ui.hud.obj('Get to the top of the clock tower');
      this.prompt('The ladder starts at the tower\'s front', 6000);
    }
    this.resetTrail();
    P.pos.y = this.groundAt(P.pos.x, P.pos.z, P.pos.y + 1);
    P.obj.position.copy(P.pos); P.obj.rotation.y = P.yaw;
    this.camera.position.copy(P.pos).add(new THREE.Vector3(Math.sin(this.camYaw) * 4.4, 2.4, Math.cos(this.camYaw) * 4.4));
    this.camLook.copy(P.pos).add(new THREE.Vector3(0, 1.5, 0));
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  later(s, fn) { this.timers.push({ s, fn, ch: this.chapter }); }

  place(p, x, y, z, yaw) { p.pos.set(x, y, z); p.yaw = yaw; p.obj.position.copy(p.pos); p.obj.rotation.y = yaw; p.sp = 0; }

  resetTrail() {
    const P = this.player;
    this.trail = [];
    const back = new THREE.Vector3(Math.sin(P.yaw), 0, Math.cos(P.yaw));
    for (let i = 0; i < 60; i++) this.trail.push(P.pos.clone().addScaledVector(back, i * 0.25));
    for (const h of this.people) if (h.follow >= 0 && !h.job) { const q = this.trail[Math.min(59, (h.follow + 1) * 6)]; h.pos.copy(q); h.pos.y = this.groundAt(q.x, q.z, q.y + 0.5); h.yaw = P.yaw; }
  }

  setGrade(g) {
    const u = this.engine.grade.uniforms;
    u.uLift.value.fromArray(g.lift); u.uGain.value.fromArray(g.gain); u.uSat.value = g.sat; u.uContrast.value = g.contrast; u.uVignette.value = g.vignette;
    if (g.bloom) { this.engine.bloom.strength = g.bloom[0]; this.engine.bloom.radius = g.bloom[1]; this.engine.bloom.threshold = g.bloom[2]; }
    this.engine.renderer.toneMappingExposure = g.exposure;
  }

  setMood(kind) {
    const M = MOODS[kind]; this.mood = kind;
    this.sunDir.copy(M.sun).normalize();
    this.sun.color.set(M.sunC); this.sun.intensity = this.hi ? M.sunI : M.sunI * 0.8;
    this.hemi.color.set(M.hemiS); this.hemi.groundColor.set(M.hemiG); this.hemi.intensity = M.hemi;
    this.scene.fog.color.set(M.fog); this.scene.fog.density = M.fogD;
    const u = this.sky.material.uniforms; u.uZen.value.set(M.zen); u.uHor.value.set(M.hor); u.uSun.value.copy(this.sunDir);
    this.scene.environment = this.envs[kind]; this.scene.environmentIntensity = M.envK;
    audio.night = kind === 'night' || kind === 'dusk';
    if (GRADES[kind]) this.setGrade(GRADES[kind]);
  }

  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  updateHud() {
    const withYou = this.people.filter(p => p.follow >= 0 || p.job).length;
    ui.hud.vital(this.chapter === 0 ? withYou / 3 : 1, withYou ? `With you · ${withYou}` : 'Alone');
    if (this.chapter === 0) ui.hud.ticks(Object.values(this.helped).filter(Boolean).length, 3);
    else if (this.chapter === 1) ui.hud.ticks((this.beamLaid ? 1 : 0) + (this.drained ? 1 : 0) + (this.crossed ? 1 : 0), 3);
    else ui.hud.ticks((this.onBalcony ? 1 : 0) + (this.topReached ? 1 : 0) + (this.lightsOn ? 1 : 0), 3);
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    const P = this.player;
    if (this.state === 'play') for (let i = this.timers.length - 1; i >= 0; i--) { const T = this.timers[i]; if ((T.s -= dt) <= 0) { this.timers.splice(i, 1); if (T.ch === this.chapter) T.fn(); } }
    const hu = this.engine.grade.uniforms.uHurt; hu.value = damp(hu.value, 0, 2.5, dt);
    if (this.state === 'play') this.control(dt, t);
    if (this.state === 'play' || this.state === 'cine' || this.state === 'finale') this.simulate(dt, t);
    this.peopleUpdate(dt, t);
    this.updateCamera(dt, t);
    this.worldUpdate(dt, t);
    this.listenUpdate(dt);
    this.spark.update(dt);
    this.fx.update(dt, 0, 1.2);
    this.glowFx.update(dt, 0.6, 0.8);
    this.lanterns.update(dt);
    this.motes.update(this.camera);
    if (this.sun.castShadow) { this.sun.target.position.set(P.pos.x, P.pos.y, P.pos.z - 8); this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 90); }
    else this.sun.position.copy(this.sunDir).multiplyScalar(100);
    this.sky.position.copy(this.camera.position);
    this.photos.forEach((f, i) => { if (f.g.visible) { f.g.rotation.y = t * 0.4 + i; f.g.position.y = f.at[1] + (f.ch === 0 ? this.flood.y - 0.3 : 0) + Math.sin(t * 1.6 + i) * 0.03; } });
  }

  control(dt, t) {
    const P = this.player;
    if (this.hacking) { P.vel.x = damp(P.vel.x, 0, 12, dt); P.vel.z = damp(P.vel.z, 0, 12, dt); return; }
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.5, 0.85);
    if (settings.get('mouselook') === 'on' && !input.locked && input.mouse.clicked && this.engine.canvas) this.engine.canvas.requestPointerLock?.();
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const side = input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    const f = tmp.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const r = tmp2.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
    const want = new THREE.Vector3().addScaledVector(f, fwd).addScaledVector(r, side);
    if (want.lengthSq() > 1) want.normalize();

    // listen
    P.listenCd = Math.max(0, P.listenCd - dt);
    if ((input.hit('KeyF') || input.hit('Mouse2')) && P.listenCd <= 0) this.listen();
    ui.hud.ability('listen', 1 - P.listenCd / 3, false);

    // climbing takes over the controls
    if (P.climb) { this.climbControl(dt, fwd); ui.hud.ability('calm', 0.15, false); return; }

    // carrying the beam: forward, back and turn, slowly
    if (this.carry === 'gathering' || this.carry === 'laying') { P.vel.set(0, 0, 0); return; }
    if (this.carry === 'up') {
      const turn = -side * 0.75 * dt;
      const nyaw = P.yaw + turn;
      const sp = fwd * 1.7;
      const npos = tmp3.copy(P.pos).add(new THREE.Vector3(-Math.sin(nyaw), 0, -Math.cos(nyaw)).multiplyScalar(sp * dt));
      npos.x = clamp(npos.x, -14.5, 14.5); npos.z = clamp(npos.z, -85.7, -80.6);
      const front = new THREE.Vector3(-Math.sin(nyaw), 0, -Math.cos(nyaw)).multiplyScalar(BEAM_LEN + 0.4).add(npos);
      if (front.z < -80.3 && Math.abs(front.x) < 16 && !(front.z > -86.4 && (front.x < -15.6 || front.x > 15.6))) { P.yaw = nyaw; P.pos.x = npos.x; P.pos.z = npos.z; }
      P.vel.set(0, 0, 0); P.moveK = Math.abs(fwd) * 0.7 + Math.abs(side) * 0.3;
      this.camYaw = angleDamp(this.camYaw, P.yaw, 1.6, dt);
      const ok = this.canLay();
      if (ok && !this._layPrompt) { this._layPrompt = true; this.prompt('<kbd>E</kbd> lay the beam across', 0); }
      else if (!ok && this._layPrompt) { this._layPrompt = false; this.prompt('<kbd>W</kbd> <kbd>S</kbd> walk · <kbd>A</kbd> <kbd>D</kbd> turn · line it up with the island', 0); }
      if (ok && input.hit('KeyE')) this.layBeam();
      return;
    }

    // calm: crouch low and move gently
    const wantCalm = input.down('KeyC');
    P.calm = damp(P.calm, wantCalm ? 1 : 0, 8, dt);
    ui.hud.ability('calm', wantCalm ? 1 : 0.6, false);
    let speed = wantCalm ? 1.4 : 4.6;
    if (P.holding === 'crowbar') speed *= 0.9;
    if (this.wading()) speed *= 0.72;
    // dash
    P.dashCd = Math.max(0, P.dashCd - dt);
    if ((input.hit('ShiftLeft') || input.hit('ShiftRight')) && P.dashCd <= 0 && !wantCalm) {
      const d = want.lengthSq() > 0.01 ? want.clone().normalize() : new THREE.Vector3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
      P.vel.x = d.x * 13.5; P.vel.z = d.z * 13.5; P.dashT = 0.24; P.dashCd = 1.1;
      audio.dash(); this.shake(0.08);
      this.fx.emit(tmp.copy(P.pos).add(new THREE.Vector3(0, 0.3, 0)), 12, 2.4, 0.5, 0.35, new THREE.Color('#cbbd9e'), 1, d.clone().multiplyScalar(-3));
      if (P.air && this.chapter === 1 && P.pos.z < -116) this._airDash = true;
    }
    ui.hud.ability('dash', 1 - P.dashCd / 1.1, false);
    P.dashT = Math.max(0, P.dashT - dt);
    if (P.dashT <= 0) {
      P.vel.x = damp(P.vel.x, want.x * speed, P.air ? 2.5 : 11, dt);
      P.vel.z = damp(P.vel.z, want.z * speed, P.air ? 2.5 : 11, dt);
    }
    // jump, or a boost from a friend's hands
    if (input.hit('Space') && !P.air) {
      if (this.boostReady()) this.boost();
      else { P.vy = 6.7; P.air = true; P.peak = P.pos.y; audio.grab(); }
    }
    // grab a climb if you walk into one
    if (fwd > 0.3 || P.air) for (const C of this.climbs) if (this.inClimb(C, P.pos, want)) { this.startClimb(C); return; }

    // ask
    if (this.chapter > 0) {
      const spot = this.askSpot();
      ui.hud.ability('ask', spot ? 1 : 0.15, false);
      if (spot && input.hit('KeyQ')) this.ask(spot);
    }

    // use
    this.eCd = Math.max(0, this.eCd - dt);
    const use = this.nearUse();
    ui.hud.ability('use', use ? 1 : 0.12, false);
    if (use && use.label !== this._useLabel) { this._useLabel = use.label; this.prompt(use.label, 0); }
    else if (!use && this._useLabel) { this._useLabel = null; ui.hud.prompt(null); }
    if (use && this.eCd <= 0) {
      if (use.hold) { if (input.down('KeyE')) use.fn(dt); else use.release?.(dt); }
      else if (input.hit('KeyE')) { this.eCd = 0.35; use.fn(); }
    }
  }

  wading() { const P = this.player; return this.chapter === 0 && this.flood.y > 0 && P.pos.y < this.flood.y - 0.05 && P.pos.z > -80; }

  // what E does here, if anything
  nearUse() {
    const P = this.player, d2 = (x, z) => Math.hypot(P.pos.x - x, P.pos.z - z);
    if (this.chapter === 0) {
      if (this.crowbar.visible && !P.holding && d2(3.5, -52) < 2.4) return { label: '<kbd>E</kbd> take the crowbar', fn: () => this.takeCrowbar() };
      if (!this.helped.hassan && !this.shutterOpen && d2(-4.5, -44) < 2.2) {
        if (P.holding === 'crowbar') return { label: '<kbd>E</kbd> hold to lever the shutter up', hold: true, fn: dt => this.prying(dt), release: dt => { this.pry = Math.max(0, this.pry - dt * 0.6); ui.hud.meter2(this.pry, 'Lever'); } };
        return { label: 'The shutter is jammed. Something to lever it with?', fn: () => { audio.thud(); this.shake(0.1); this.say('Hassan', 'The shutter won\'t move from in here. There\'s a cart up the lane, try that.'); } };
      }
      if (!this.helped.saleem && d2(14.8, -60.2) < 2.0) return { label: '<kbd>E</kbd> work the pump controls', fn: () => this.startHack('pump') };
    } else if (this.chapter === 1) {
      if (!this.beamLaid && !this.carry && P.pos.z < -81.6 && P.pos.z > -85.6 && P.pos.x > 0.8 && P.pos.x < 15) return { label: '<kbd>E</kbd> lift the beam together', fn: () => this.liftBeam() };
      const B = this.wheels[1];
      if (this.beamLaid && !this.drained && d2(B.at.x, B.at.z) < 1.7) {
        if (this.wheels[0].manned) return { label: '<kbd>E</kbd> hold to turn the wheel together', hold: true, fn: dt => this.turnWheels(dt), release: dt => { this.turning = Math.max(0, this.turning - dt * 0.5); ui.hud.meter2(this.turning, 'Sluice'); } };
        return { label: 'This wheel only turns with the other one. <kbd>Q</kbd> ask someone to take it', fn: () => { audio.thud(); this.say('Saleem', 'Both gates are chained together. One of us on each wheel.'); } };
      }
    } else {
      if (this.topReached && !this.lightsOn && d2(0, -163) < 1.9 && P.pos.y > 17) return { label: '<kbd>E</kbd> open the breaker', fn: () => this.startHack('breaker') };
    }
    return null;
  }

  // where Q sends someone
  askSpot() {
    const P = this.player;
    if (this.chapter === 1 && this.beamLaid && !this.drained && !this.wheels[0].manned) {
      const A = this.wheels[0];
      if (P.pos.z < -95 && P.pos.distanceTo(A.at) < 12) return { id: 'wheelA', at: A.at.clone().add(new THREE.Vector3(-0.7, 0, 0)), face: -Math.PI / 2, label: 'the other wheel' };
    }
    if (this.chapter === 2 && !this.boostBy && P.pos.distanceTo(tmp.set(0, 0, -154.6)) < 7 && P.pos.y < 1) return { id: 'boost', at: new THREE.Vector3(0, 0, -154.7), face: 0, label: 'a boost' };
    return null;
  }

  ask(spot) {
    const P = this.player;
    const free = this.helpers.filter(h => h.follow >= 0 && !h.job);
    if (!free.length) return;
    const pick = spot.id === 'boost' ? (free.find(h => h === this.saleem) || free[0]) : (free.find(h => h === this.hassan) || free[0]);
    pick.job = { ...spot, arrived: false };
    audio.voice(pick === this.noor ? 520 : 240);
    if (spot.id === 'wheelA') { this.wheels[0].manned = pick; this.say(pick.name, 'I\'ve got this one. Say when.'); ui.hud.obj('Turn the sluice wheels together'); }
    else { this.boostBy = pick; this.say(pick.name, 'Step up. I\'ll lift you to the rungs.'); this.prompt('Stand by ' + pick.name + ' and press <kbd>Space</kbd>', 5000); }
    this.addScore(200, tmp.copy(pick.pos).add(new THREE.Vector3(0, 2.2, 0)), 'asked');
    this.updateHud();
  }

  boostReady() {
    const b = this.boostBy; if (!b || !b.job?.arrived) return false;
    return this.player.pos.distanceTo(b.pos) < 1.6 && this.player.pos.y < 0.5;
  }
  boost() {
    const P = this.player;
    P.vy = 9.6; P.air = true; P.peak = P.pos.y; P.boosting = true;
    P.vel.set(0, 0, 0); P.pos.x = clamp(P.pos.x, -0.35, 0.35); P.pos.z = -155.45;
    audio.grab(); audio.dash(); this.shake(0.1);
    this.addScore(300, tmp.copy(P.pos).add(new THREE.Vector3(0, 2, 0)), 'together');
  }

  inClimb(C, p, want) {
    const a = C.axis === 'z' ? p.x : p.z, d = C.axis === 'z' ? (p.z - C.wall) * C.n : (p.x - C.wall) * C.n;
    if (a < C.a0 || a > C.a1 || d < 0 || d > 0.95 || p.y < C.y0 - 0.3 || p.y > C.y1 - 0.4) return false;
    if (this.player.boosting && C.id === 'ladder') return p.y > C.y0 - 0.1;
    const toward = C.axis === 'z' ? -want.z * C.n : -want.x * C.n;
    return toward > 0.4 && p.y >= C.y0 - 0.3;
  }
  startClimb(C) {
    const P = this.player;
    P.climb = C; P.air = false; P.vy = 0; P.vel.set(0, 0, 0); P.boosting = false;
    P.yaw = C.axis === 'z' ? (C.n > 0 ? 0 : Math.PI) : (C.n > 0 ? Math.PI / 2 : -Math.PI / 2);
    audio.grab();
    if (C.id === 'ladder' && !this._ladderSaid) { this._ladderSaid = true; this.prompt('<kbd>W</kbd> climb · <kbd>S</kbd> down', 3000); }
  }
  climbControl(dt, fwd) {
    const P = this.player, C = P.climb;
    const v = fwd * 2.1;
    P.climbV = v;
    P.pos.y += v * dt;
    if (C.axis === 'z') { P.pos.z = C.wall + C.n * 0.44; P.pos.x = clamp(P.pos.x, C.a0 + 0.3, C.a1 - 0.3); }
    else { P.pos.x = C.wall + C.n * 0.44; P.pos.z = clamp(P.pos.z, C.a0 + 0.3, C.a1 - 0.3); }
    if (P.pos.y < C.y0 - 0.25) { P.climb = null; P.air = true; P.vy = 0; P.peak = P.pos.y; return; }
    if (P.pos.y >= C.y1) {
      P.pos.y = C.y1; P.pos.add(C.step); P.climb = null; P.air = false; audio.step();
      this.onClimbTop(C);
    }
    if (input.hit('Space')) { P.climb = null; P.air = true; P.vy = 3; P.peak = P.pos.y; P.vel.set(C.axis === 'x' ? C.n * 2.5 : 0, 0, C.axis === 'z' ? C.n * 2.5 : 0); }
    P._step = (P._step || 0) + Math.abs(v) * dt;
    if (P._step > 0.5) { P._step = 0; audio.servo(); }
  }
  onClimbTop(C) {
    if (C.id === 'ladder' && !this.onBalcony) {
      this.onBalcony = true; this.checkpoint = { pos: new THREE.Vector3(0, 8, -154.6), yaw: 0 };
      this.addScore(600, this.player.pos.clone().add(new THREE.Vector3(0, 2, 0)), 'up');
      audio.chime(587);
      this.say('Noor', 'Don\'t look down! Actually, do. We can see you!');
      ui.hud.obj('Up the scaffold to the top'); this.updateHud();
      this.prompt('Jump across the scaffold boards on the east side', 5000);
    }
    if (C.id === 'pipe' && !this.topReached) {
      this.topReached = true; this.checkpoint = { pos: new THREE.Vector3(1.5, 18, -160), yaw: 0 };
      this.addScore(800, this.player.pos.clone().add(new THREE.Vector3(0, 2, 0)), 'top');
      audio.chime(659);
      ui.hud.obj('Find the breaker in the dark'); this.updateHud();
      this.prompt('It\'s dark up here. <kbd>F</kbd> listen for the hum', 6000);
    }
  }

  takeCrowbar() {
    const P = this.player;
    P.holding = 'crowbar'; audio.grab();
    this.addScore(250, tmp.set(3.5, 1.6, -52), 'crowbar');
    ui.hud.obj('Lever open the jammed shutter');
    this.say('Hassan', 'Is someone out there? The shutter, the bottom edge. Put your weight on it.');
  }
  prying(dt) {
    this.pry = Math.min(1, this.pry + dt / 2.2);
    ui.hud.meter2(this.pry, 'Lever');
    this.shake(0.01);
    this._creak = (this._creak || 0) + dt;
    if (this._creak > 0.45) { this._creak = 0; audio.creak(); }
    if (this.pry >= 1) {
      this.shutterOpen = true; this.shutterCol.on = false; this.player.holding = null; this.crowbar.visible = false;
      ui.hud.meter2(null); audio.clank(1); audio.thud(); this.shake(0.3); this.hitstop(70);
      this.fx.emit(tmp.set(-4.8, 0.4, -44), 30, 3, 0.8, 0.4, new THREE.Color('#9c8d72'), 4);
      this.shopLight.intensity = 2.5;
      this.later(0.9, () => this.help(this.hassan, 'Hassan', 'Two days I\'ve been sitting on that counter. My radio died this morning. Thank you, really.'));
    }
  }

  async startHack(id) {
    const P = this.player;
    const cfg = id === 'pump' ? { kind: 'gates', inputs: 3, outputs: 2, seed: 13, title: 'Pump controller', step: 'Saleem\'s pump' }
      : { kind: 'route', w: 6, h: 6, sinks: 3, seed: 52, title: 'Quarter breaker', step: 'Three feeders' };
    this.hacking = { id }; this._useLabel = null; ui.hud.prompt(null);
    document.exitPointerLock?.();
    audio.servo();
    const t0 = this.elapsed;
    const ok = await hack.open(cfg);
    this.hacking = null; this.eCd = 0.45;
    if (!ok || this.state !== 'play') return;
    const bonus = Math.max(0, Math.round(700 - (this.elapsed - t0) * 12));
    if (id === 'pump') {
      this.addScore(1000 + bonus, tmp.set(14.8, 2.4, -60.4), bonus > 300 ? 'quick thinking' : 'fixed');
      this.pumpScr.material.color.set('#7cff9a');
      audio.powerUp(); setTimeout(() => audio.drain(), 600);
      this.flood.want = -0.3; this.drainT = 0;
      this.help(this.saleem, 'Saleem', 'Listen to it go! Twenty years I\'ve kept that pump, and I couldn\'t read its own panel.');
    } else {
      this.addScore(2000 + bonus, tmp.set(0, 20, -163), 'power');
      this.lights();
    }
  }

  help(p, name, line) {
    const key = name.toLowerCase();
    if (this.helped[key]) return;
    this.helped[key] = true; ui.hud.prompt(null); this._useLabel = null;
    p.follow = this.helpers.filter(h => h.follow >= 0).length;
    p.wave = 0;
    audio.chime(523 + Object.values(this.helped).filter(Boolean).length * 70);
    this.addScore(1500, tmp.copy(p.pos).add(new THREE.Vector3(0, p.h + 0.6, 0)), 'helped');
    this.hitstop(50);
    this.say(name, line);
    const n = Object.values(this.helped).filter(Boolean).length;
    ui.hud.alert(`${name} is with you`, false, 1800);
    if (n === 3) {
      ui.hud.obj('Down to the canal, all of you');
      this.leaving = true;
    } else ui.hud.obj(`Help the people you heard: ${n} / 3`);
    this.updateHud();
  }

  say(name, line, ms = 4600) { ui.hud.toast(`${name}: ${line}`, ms); audio.voice(name === 'Noor' ? 540 : name === 'Saleem' ? 220 : 260); }

  listen() {
    const P = this.player;
    P.listenCd = 3;
    this.listenT = 0; this.listenFrom = P.pos.clone();
    this.ring.position.set(P.pos.x, P.pos.y + 0.06, P.pos.z); this.ring.visible = true;
    audio.ping(); audio.whistle(1100, true);
    if (this.chapter === 0 && !this.listened) {
      this.listened = true;
      this.later(0.7, () => this.say('You hear', 'A child crying somewhere above. Knocking behind metal. A man swearing at a machine.', 6000));
      this.later(0.9, () => { const n = Object.values(this.helped).filter(Boolean).length; if (n < 3) ui.hud.obj(`Help the people you heard: ${n} / 3`); });
    }
    if (this.chapter === 2 && this.topReached && !this.lightsOn) this.later(0.6, () => this.say('You hear', 'A low electric hum, by the back wall.'));
  }
  listenUpdate(dt) {
    for (const [p, s] of this.marks) {
      const show = this.chapter === 0 && !this.helped[p.name.toLowerCase()];
      s.userData.k = Math.max(0, (s.userData.k || 0) - dt * 0.18);
      s.material.opacity = show ? clamp(s.userData.k, 0, 1) * (0.7 + 0.3 * Math.sin(shared.uTime.value * 5)) : 0;
      s.position.copy(p.pos).add(tmp.set(0, p.h + 0.65, 0));
    }
    const bm = this.breakerMark; bm.userData.k = Math.max(0, (bm.userData.k || 0) - dt * 0.12);
    bm.material.opacity = this.chapter === 2 && this.topReached && !this.lightsOn ? clamp(bm.userData.k, 0, 1) : 0;
    if (this.listenT === undefined || this.listenT === null) return;
    this.listenT += dt;
    const R = this.listenT * 30, u = this.ring.material.uniforms;
    u.uR.value = R; u.uK.value = clamp(1.5 - this.listenT, 0, 1) * 0.8;
    for (const [p, s] of this.marks) if (p.pos.distanceTo(this.listenFrom) < R) s.userData.k = Math.max(s.userData.k, 6);
    if (bm.position.distanceTo(this.listenFrom) < R + 3) bm.userData.k = Math.max(bm.userData.k, 8);
    if (this.listenT > 1.6) { this.ring.visible = false; this.listenT = null; }
  }

  // ---------- the beam ----------
  setBeam(mode) {
    const b = this.beam;
    this.beamMode = mode;
    if (mode === 'rest') { b.position.set(8, 0.17, -83.6); b.rotation.set(0, Math.PI / 2, 0); this.beamCol.on = false; }
    else if (mode === 'laid') {
      b.position.set(this.beamX ?? 0, 0.08, -91); b.rotation.set(0, 0, 0);
      const x = this.beamX ?? 0;
      Object.assign(this.beamCol, { x0: x - 0.5, x1: x + 0.5, y0: -1, y1: 0.25, z0: -97.2, z1: -84.8, on: true });
    }
  }
  liftBeam() {
    const P = this.player;
    this.carry = 'gathering'; this.carryT = 0;
    const westEnd = P.pos.x < 8;
    // you take one end, they spread along the rest
    this.carryEnd = westEnd ? new THREE.Vector3(1.6, 0, -83.6) : new THREE.Vector3(14.4, 0, -83.6);
    this.carryYaw = westEnd ? -Math.PI / 2 : Math.PI / 2;
    const dir = new THREE.Vector3(-Math.sin(this.carryYaw), 0, -Math.cos(this.carryYaw));
    this.helpers.forEach((h, i) => { h.job = { id: 'beam', k: 3.8 + i * 3.9, at: this.carryEnd.clone().addScaledVector(dir, 3.8 + i * 3.9).add(new THREE.Vector3(0, 0, i % 2 ? 0.5 : -0.5)), face: this.carryYaw, arrived: false }; });
    this.say('Hassan', 'On three. Lift with your legs, not your back, young man.');
    audio.voice(260);
    ui.hud.obj('Line up the beam with the island');
  }
  canLay() {
    const P = this.player, f = new THREE.Vector3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    const front = P.pos.clone().addScaledVector(f, BEAM_LEN + 0.4);
    return front.z < -95.6 && Math.abs(front.x) < 3.6 && Math.abs(P.pos.x) < 3.6 && P.pos.z < -84.4;
  }
  async layBeam() {
    const P = this.player;
    this.carry = 'laying'; this._layPrompt = false; ui.hud.prompt(null);
    const f = new THREE.Vector3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    const front = P.pos.clone().addScaledVector(f, BEAM_LEN + 0.4);
    this.beamX = clamp((P.pos.x + front.x) / 2, -3, 3);
    audio.creak(); this.shake(0.15);
    await new Promise(r => setTimeout(r, 500));
    this.setBeam('laid'); audio.thud(); audio.clank(0.6); audio.splash(); this.shake(0.35); this.hitstop(80);
    this.fx.emit(tmp.set(this.beamX, 0.1, -96.8), 40, 3.5, 0.9, 0.4, new THREE.Color('#d6dccf'), 3);
    this.carry = null; this.beamLaid = true;
    this.helpers.forEach(h => { h.job = null; });
    this.resetTrail();
    this.addScore(1200, tmp.set(this.beamX, 1.5, -91), 'bridge');
    this.checkpoint = { pos: new THREE.Vector3(this.beamX, 0, -84), yaw: 0 };
    this.say('Saleem', 'Steady across. Then the sluice, the stones of the old ford are under there somewhere.');
    ui.hud.obj('Cross to the island');
    this.updateHud();
  }
  turnWheels(dt) {
    this.turning = Math.min(1, this.turning + dt / 3);
    ui.hud.meter2(this.turning, 'Sluice');
    this.wheels.forEach(w => { w.w.rotation.z += dt * 2.2; });
    this.gates.forEach(g => { g.position.y = lerp(-1.4, 1.6, this.turning); });
    this._creak = (this._creak || 0) + dt;
    if (this._creak > 0.5) { this._creak = 0; audio.creak(); }
    if (this.turning >= 1) {
      this.drained = true; this.canalWant = -1.5; ui.hud.meter2(null);
      audio.drain(); audio.thud(); this.shake(0.3); this.hitstop(60);
      this.addScore(1000, tmp.set(3.6, 2, -102), 'together');
      this.wheels[0].manned.job = null; this.wheels[0].manned = null;
      this.resetTrail();
      this.checkpoint = { pos: new THREE.Vector3(0, 0, -106.8), yaw: 0 };
      this.later(2.6, () => { this.say('Noor', 'Look, stones! There\'s a path in the water!'); ui.hud.obj('Cross the old ford to the far bank'); });
      this.updateHud();
    }
  }

  // ---------- the end ----------
  async lights() {
    this.lightsOn = true; this.updateHud();
    this.state = 'finale'; this.finaleT = 0;
    ui.cine(true); ui.hud.prompt(null);
    this.breakerLamp.material.color.set('#6dff8a');
    ui.hud.obj('The lights are back');
    audio.powerUp(); audio.clank(0.8);
    this.spark.goTo(new THREE.Vector3(0, 21, -160));
  }
  finaleUpdate(dt) {
    const T = this.finaleT += dt;
    // the light spreads out from the tower
    const reach = Math.max(0, T - 1.2) * 16;
    let dirty = false;
    this.winGlow.forEach((w, i) => { const k = clamp((reach - w.d) / 6, 0, 1) * w.k; if (k > 0 && w.cur !== k) { w.cur = k; this.glowMesh.setColorAt(i, cTmp.setRGB(k * 1.4, k * 1.1, k * 0.8)); dirty = true; } });
    if (dirty) this.glowMesh.instanceColor.needsUpdate = true;
    let bd = false;
    this.bulbPts.forEach((p, i) => { const d = Math.hypot(p.x, p.z + 160); const k = clamp((reach - d) / 3, 0, 1); if (k > 0) { this.bulbs.setColorAt(i, cTmp.set(i % 3 ? '#ffc070' : '#ffe3b0').multiplyScalar(1 + k * 3)); bd = true; } });
    if (bd) this.bulbs.instanceColor.needsUpdate = true;
    this.lampPosts.forEach(L => { L.k = clamp((reach - L.d) / 4, 0, 1); this.applyLampPost(L); });
    this.squareLights.forEach(l => l.intensity = damp(l.intensity, reach > 10 ? (this.hi ? 60 : 90) : 0, 2, dt));
    this.dialMat.emissiveIntensity = damp(this.dialMat.emissiveIntensity, T > 1 ? 1.4 : 0, 2, dt);
    this.towerLight.intensity = damp(this.towerLight.intensity, T > 1 ? 40 : 0, 2, dt);
    if (T > 0.8 && !this._night) { this._night = true; this.setMood('night'); }
    if (T > 2.4 && !this._cheer) {
      this._cheer = true; audio.cheer(); audio.swell();
      this.people.forEach(p => { if (p !== this.player) p.cheer = 1; });
      this.say('Noor', 'You did it! The whole street, look!', 4000);
    }
    if (T > 4.5 && !this._lant) { this._lant = true; this.lanterns.launch(new THREE.Vector3(0, 1.6, -142), 16); }
    if (T > 6 && !this._sparkGo) {
      this._sparkGo = true;
      this.spark.goTo(new THREE.Vector3(30, 90, -320)); this.spark.speed = 10;
      ui.hud.toast('Nobody here climbed alone.', 5200);
    }
    if (T > 12.5 && !this._end) { this._end = true; this.finish(); }
  }
  applyLampPost(L) {
    L.head.material.color.set('#2a2016').lerp(cTmp.set('#ffd9a0').multiplyScalar(3), L.k);
    L.glow.material.opacity = 0.8 * L.k; L.pool.material.opacity = L.k;
  }
  async finish() {
    const clean = this.falls === 0;
    this.addScore(clean ? 2500 : 1500, this.player.pos, clean ? 'sure-footed' : 'together');
    await new Promise(r => setTimeout(r, 900));
    await ui.fade(true, true);
    ui.cine(false);
    this.state = 'done';
    this.onComplete?.();
  }
  async complete(next) {
    if (this.state !== 'play') return;
    this.state = 'cine';
    await ui.fade(true);
    await this.start(next);
    ui.fade(false);
  }

  // ---------- movement ----------
  groundAt(x, z, y) {
    let g = z < CANAL[1] && z > CANAL[0] ? -3 : 0;
    for (const c of this.cols) {
      if (!c.on || x < c.x0 - 0.05 || x > c.x1 + 0.05 || z < c.z0 - 0.05 || z > c.z1 + 0.05) continue;
      if (c.y1 <= y + STEP && c.y1 > g) g = c.y1;
    }
    return g;
  }
  pushOut(p) {
    for (const c of this.cols) {
      if (!c.on || c.y1 <= p.y + STEP || c.y0 >= p.y + TALL) continue;
      const nx = clamp(p.x, c.x0, c.x1), nz = clamp(p.z, c.z0, c.z1);
      const dx = p.x - nx, dz = p.z - nz; const d2 = dx * dx + dz * dz;
      if (d2 >= R_PLAYER * R_PLAYER) continue;
      if (d2 < 1e-8) {
        const opts = [[c.x0 - R_PLAYER - p.x, 0], [c.x1 + R_PLAYER - p.x, 0], [0, c.z0 - R_PLAYER - p.z], [0, c.z1 + R_PLAYER - p.z]];
        opts.sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]));
        p.x += opts[0][0]; p.z += opts[0][1]; continue;
      }
      const d = Math.sqrt(d2), k = (R_PLAYER - d) / d;
      p.x += dx * k; p.z += dz * k;
    }
  }

  simulate(dt, t) {
    const P = this.player;
    if (this.state === 'finale') this.finaleUpdate(dt);
    if (!P.climb && this.carry !== 'up' && this.carry !== 'laying') {
      const oz = P.pos.z, inC = z => z < CANAL[1] && z > CANAL[0];
      for (let s = 0; s < 2; s++) { const h = dt / 2; P.pos.x += P.vel.x * h; P.pos.z += P.vel.z * h; this.pushOut(P.pos); }
      // the canal walls: no stepping up out of the water
      if (inC(oz) && !inC(P.pos.z) && P.pos.y < -STEP) { P.pos.z = oz; P.vel.z = 0; }
      P.pos.x = clamp(P.pos.x, -15.5, 15.5); P.pos.z = clamp(P.pos.z, -171.5, 5.5);
      const g = this.groundAt(P.pos.x, P.pos.z, P.pos.y);
      if (P.air || P.pos.y > g + 0.05) {
        if (!P.air) { P.air = true; P.peak = P.pos.y; }
        P.vy -= 17 * dt; P.pos.y += P.vy * dt; P.peak = Math.max(P.peak, P.pos.y);
        // the canal takes you
        if (P.pos.z < CANAL[1] && P.pos.z > CANAL[0] && P.pos.y < this.canalY - 0.5) return this.fall('water');
        if (P.pos.y <= g) {
          const drop = P.peak - g;
          P.pos.y = g; P.air = false; P.vy = 0; P.boosting = false;
          if (drop > 4.6 && this.state === 'play') return this.fall('height');
          if (this.state === 'play') { audio.step(); this.fx.emit(P.pos, 6, 1.2, 0.4, 0.35, new THREE.Color('#bcae92')); }
          if (this.chapter === 1 && this.drained) this.stoneLanding();
        }
      } else { P.pos.y = damp(P.pos.y, g, 30, dt); P.vy = 0; }
      const sp = Math.hypot(P.vel.x, P.vel.z);
      if (sp > 0.4) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 12, dt);
      P.moveK = sp;
    }
    if (this.hacking) P.yaw = angleDamp(P.yaw, Math.PI, 8, dt);
    // a trail for the others to follow
    const last = this.trail[0];
    if (!last || last.distanceToSquared(P.pos) > 0.0625) { this.trail.unshift(P.pos.clone()); if (this.trail.length > 80) this.trail.pop(); }
    // steps and splashes
    const sp = P.climb || this.carry === 'up' ? 0 : Math.hypot(P.vel.x, P.vel.z);
    P._fs = (P._fs || 0) + sp * dt;
    if (P._fs > 1.5 && !P.air) {
      P._fs = 0;
      if (this.wading()) { audio.splash(); this.fx.emit(tmp.set(P.pos.x, this.flood.y, P.pos.z), 10, 1.8, 0.6, 0.3, new THREE.Color('#d9d2bd'), 1, tmp2.set(0, 1.5, 0)); }
      else if (P.calm < 0.5) audio.step();
    }
    if (this.state === 'play') this.chapterLogic(dt, t);
  }

  stoneLanding() {
    const P = this.player;
    this.stones.forEach((c, i) => {
      if (c.done || P.pos.y < -0.6 || P.pos.y > -0.4) return;
      if (P.pos.x > c.x0 - 0.1 && P.pos.x < c.x1 + 0.1 && P.pos.z > c.z0 - 0.1 && P.pos.z < c.z1 + 0.1) { c.done = true; this.addScore(150, P.pos.clone().add(tmp.set(0, 1.6, 0)), 'stone'); audio.eat(i); }
    });
  }

  async fall(kind) {
    if (this.state !== 'play') return;
    const P = this.player;
    this.state = 'cine'; this.falls++;
    if (kind === 'water') { audio.splash(); audio.splash(); this.fx.emit(tmp.set(P.pos.x, this.canalY, P.pos.z), 50, 4, 1, 0.5, new THREE.Color('#e4eadf'), 2, tmp2.set(0, 3, 0)); }
    else { audio.hurt(); this.engine.grade.uniforms.uHurt.value = 0.6; }
    this.shake(0.4); this.breakCombo();
    ui.hud.toast(kind === 'water' ? 'The current\'s too strong to swim. Back to the bank.' : 'Too far to fall. Back to the last safe spot.', 2800);
    await new Promise(r => setTimeout(r, 500));
    await ui.fade(true);
    P.pos.copy(this.checkpoint.pos); P.yaw = this.checkpoint.yaw; P.vel.set(0, 0, 0); P.vy = 0; P.air = false; P.climb = null;
    this.camYaw = P.yaw;
    this.resetTrail();
    ui.fade(false);
    this.state = 'play';
  }

  chapterLogic(dt, t) {
    const P = this.player;
    // the light points at the next thing to do
    let goal = null;
    if (this.chapter === 0) {
      if (!this.listened) goal = new THREE.Vector3(0, 3.2, P.pos.z - 7);
      else if (this.leaving) goal = new THREE.Vector3(0, 3, -83);
      else {
        const open = [];
        if (!this.helped.noor) open.push(new THREE.Vector3(3, 4.8, -21));
        if (!this.helped.hassan) open.push(P.holding || !this.crowbar.visible ? new THREE.Vector3(-3.6, 2.6, -44) : new THREE.Vector3(3.5, 2.4, -52));
        if (!this.helped.saleem) open.push(P.pos.x > 5 ? new THREE.Vector3(14.8, 2.6, -60) : new THREE.Vector3(3, 3, -62));
        goal = open.reduce((a, b) => (a.distanceTo(P.pos) < b.distanceTo(P.pos) ? a : b));
      }
      this.noorLogic(dt);
      // the water goes
      if (this.flood.want < this.flood.y) {
        this.flood.y = Math.max(this.flood.want, this.flood.y - dt * 0.07);
        this.floodWater.position.y = this.flood.y;
        if (this.flood.y <= -0.25) this.floodWater.visible = false;
      }
      if (this.leaving && P.pos.z < -79) { this.leaving = false; this.complete(1); }
    } else if (this.chapter === 1) {
      if (!this.beamLaid) goal = this.carry === 'up' ? new THREE.Vector3(0, 2.4, -96) : new THREE.Vector3(this.carryEnd ? this.carryEnd.x : 6, 2.2, -83.6);
      else if (!this.drained) goal = this.wheels[0].manned ? new THREE.Vector3(3.6, 2.4, -106.4) : new THREE.Vector3(3.6, 2.6, -97.6);
      else if (!this.crossed) {
        const next = this.stones.find(c => !c.done);
        goal = next ? new THREE.Vector3((next.x0 + next.x1) / 2, 1.4, (next.z0 + next.z1) / 2) : new THREE.Vector3(0, 2, -126);
        if (!this._dashHint && P.pos.z < -118 && P.pos.y > -0.6) { this._dashHint = true; this.prompt('Long gap · <kbd>Space</kbd> then <kbd>Shift</kbd> in the air', 5000); }
      }
      if (this.carry === 'gathering') {
        this.carryT += dt;
        const P2 = this.player;
        P2.pos.x = damp(P2.pos.x, this.carryEnd.x, 4, dt); P2.pos.z = damp(P2.pos.z, this.carryEnd.z, 4, dt); P2.yaw = angleDamp(P2.yaw, this.carryYaw, 6, dt);
        if (this.carryT > 1.6) { this.carry = 'up'; audio.grab(); this.prompt('<kbd>W</kbd> <kbd>S</kbd> walk · <kbd>A</kbd> <kbd>D</kbd> turn · line it up with the island', 0); }
      }
      if (this.canalWant < this.canalY) { this.canalY = Math.max(this.canalWant, this.canalY - dt * 0.22); }
      this.stones.forEach(c => { c.on = this.canalY < -0.9; });
      if (this.drained && !this.crossed && P.pos.z < -124 && P.pos.y > -0.1) {
        this.crossed = true; this.updateHud();
        audio.cheer(); this.families.forEach(f => { f.cheer = 1; });
        this.addScore(800, P.pos.clone().add(tmp.set(0, 2, 0)), this._airDash ? 'flying' : 'across');
        this.say('Hassan', 'Ha! Look at that. Somebody fetch me a chair.');
        this.helpers.forEach(h => { const q = P.pos; h.pos.set(q.x + (Math.random() - 0.5) * 3, 0, -125.5 - Math.random()); });
        this.resetTrail();
        this.later(3.2, () => { if (this.chapter === 1) this.complete(2); });
      }
    } else {
      if (!this.boostBy) goal = new THREE.Vector3(0, 2.6, -153);
      else if (!this.onBalcony) goal = new THREE.Vector3(0, 5, -154.4);
      else if (!this.topReached) {
        const next = this.scaf.find(([x, z, top]) => P.pos.y < top - 0.2);
        goal = next ? new THREE.Vector3(next[0], next[2] + 1.6, next[1]) : new THREE.Vector3(4.6, 18.5, -162.4);
      } else if (!this.lightsOn) goal = new THREE.Vector3(0, 20.4, -162.6);
      // people gather under the tower while you climb
      if (P.pos.y > 1.5) this.helpers.forEach((h, i) => { if (h.follow >= 0 && !h.job) h.job = { id: 'watch', at: new THREE.Vector3(-2.6 + i * 2.6, 0, -151.5 + (i % 2) * 0.6), face: 0, arrived: false }; });
      else this.helpers.forEach(h => { if (h.job?.id === 'watch') h.job = null; });
    }
    if (goal) this.spark.goTo(goal);
    // keepsakes
    for (const f of this.photos) {
      if (!f.g.visible) continue;
      if (P.pos.distanceTo(f.g.position) < 1.5) {
        f.taken = true; f.g.visible = false;
        this.addScore(400, f.g.position.clone().add(tmp.set(0, 1.2, 0)), 'keepsake');
        ui.hud.toast(f.text, 6000); audio.chime(880);
        this.glowFx.emit(f.g.position, 20, 1.6, 0.9, 0.4);
      }
    }
    // people you're carrying the work with
    ui.hud.meter2(this.chapter === 0 && P.pos.distanceTo(this.noor.pos) < 6 && !this.helped.noor ? this.noor.trust : this.pry > 0 && !this.shutterOpen ? this.pry : this.turning > 0 && !this.drained ? this.turning : null, this.pry > 0 && !this.shutterOpen ? 'Lever' : this.turning > 0 && !this.drained ? 'Sluice' : 'Trust');
  }

  noorLogic(dt) {
    if (this.helped.noor) return;
    const P = this.player, N = this.noor;
    const d = P.pos.distanceTo(N.pos);
    const sp = Math.hypot(P.vel.x, P.vel.z);
    if (d < 5 && sp > 2.2 && P.pos.y > 1) {
      N.fear = Math.min(1, N.fear + dt * 1.6);
      if (!this._scared) { this._scared = true; this.say('Noor', 'Go away! You\'ll knock me off!'); this.prompt('She\'s frightened · hold <kbd>C</kbd> and move gently', 5000); }
    } else N.fear = Math.max(0, N.fear - dt * 0.5);
    if (d < 2.7 && P.calm > 0.6 && N.fear < 0.5) {
      N.trust = Math.min(1, N.trust + dt / 1.6);
      if (!this._calmSaid) { this._calmSaid = true; this.say('You', 'It\'s alright. I\'m Ali\'s friend from the bakery. Your mum is across the canal.'); }
    } else N.trust = Math.max(0, N.trust - dt * 0.25);
    if (N.trust >= 1) {
      this.addScore(500, tmp.copy(N.pos).add(new THREE.Vector3(0, 2, 0)), 'gently');
      this.help(N, 'Noor', 'The stairs fell in. I waited and waited. Can I hold your sleeve?');
    }
  }

  // ---------- the others ----------
  peopleUpdate(dt, t) {
    const P = this.player;
    // you
    const crouch = P.calm * 0.9;
    let pose = { t, move: clamp((P.moveK || 0) / 2.3, 0, 2), crouch, lean: 0 };
    if (P.climb) pose = { t, climb: 1, climbRate: Math.abs(P.climbV || 0) / 2 };
    else if (this.carry === 'up' || this.carry === 'gathering' || this.carry === 'laying') pose = { t, move: clamp(P.moveK || 0, 0, 1), carry: 1 };
    else if (P.air) pose = { t, move: 0.35, crouch: P.vy > 0 ? 0.35 : 0.1 };
    else if (this.hacking || (this.pry > 0 && !this.shutterOpen)) pose = { t, reach: 1, crouch: 0.35 };
    else if (this.turning > 0 && !this.drained && input.down('KeyE')) pose = { t, reach: 1, crouch: 0.2, lean: 0.2 };
    else if (this.state === 'finale' && this.finaleT > 2.4) pose = { t, wave: 1 };
    P.body.pose(dt, pose);
    P.obj.position.copy(P.pos); P.obj.rotation.y = P.yaw;
    // crowbar in hand, or on the cart
    if (P.holding === 'crowbar') {
      const hb = P.body.b.HandR?.bone;
      if (hb) { hb.getWorldPosition(tmp); this.crowbar.position.copy(tmp); this.crowbar.rotation.set(0.9, P.yaw, 0); }
    }
    // the beam rides on everyone's hands
    if (this.carry === 'up' || this.carry === 'gathering') {
      const f = tmp.set(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
      const lift = this.carry === 'up' ? 1.05 + Math.sin(t * 5) * 0.02 : lerp(0.17, 1.05, clamp(this.carryT - 0.9, 0, 0.7) / 0.7);
      this.beam.position.copy(P.pos).addScaledVector(f, BEAM_LEN / 2 + 0.35); this.beam.position.y = P.pos.y + lift;
      this.beam.rotation.set(0, P.yaw, 0);
      if (this.carry === 'up') this.helpers.forEach((h, i) => {
        if (h.job?.id !== 'beam') return;
        // carriers stay on the quay: where the beam runs out over the water they bunch up behind you
        let k = h.job.k; const side = tmp2.set(Math.cos(P.yaw), 0, -Math.sin(P.yaw));
        if (f.z < -0.05) k = Math.min(k, Math.max(0.9, (P.pos.z + 85.9) / -f.z));
        const crowd = k < h.job.k ? (i - 1) * 0.75 : (i % 2 ? 0.48 : -0.48);
        h.job.at.copy(P.pos).addScaledVector(f, k + (k < h.job.k ? i * 0.2 : 0)).addScaledVector(side, crowd); h.job.face = P.yaw;
      });
    }
    // trail followers and people with a job
    for (const h of this.people) {
      if (h === P) continue;
      let target = null, face = null, speedCap = 6.5;
      if (h.job) { target = h.job.at; face = h.job.face; speedCap = h.job.id === 'beam' && this.carry === 'up' ? 9 : 3.2; }
      else if (h.follow >= 0 && this.trail.length) {
        const k = Math.min(this.trail.length - 1, (h.follow + 1) * 6);
        target = this.trail[k];
        if (P.pos.distanceTo(h.pos) < 1.4 + h.follow * 1.2 && P.moveK < 0.5) target = null;
      }
      const prev = tmp3.copy(h.pos);
      if (target) {
        const dx = target.x - h.pos.x, dz = target.z - h.pos.z, d = Math.hypot(dx, dz);
        if (h.job && h.job.id !== 'beam' && h.job.id !== 'watch' && d > 0.12) { const s = Math.min(d, speedCap * dt); h.pos.x += dx / d * s; h.pos.z += dz / d * s; }
        else if (d > 0.05) { const k = 1 - Math.exp(-(h.job ? 10 : 6) * dt); h.pos.x += dx * k; h.pos.z += dz * k; }
        if (h.job && d < 0.3 && !h.job.arrived) { h.job.arrived = true; if (h.job.id === 'boost') this.prompt('Stand by ' + h.name + ' and press <kbd>Space</kbd>', 4000); }
        const gy = h.job || !this.trail.length ? this.groundAt(h.pos.x, h.pos.z, h.pos.y + 0.6) : target.y;
        h.pos.y = h.job ? damp(h.pos.y, gy, 12, dt) : damp(h.pos.y, gy, 14, dt);
      }
      const v = prev.distanceTo(h.pos) / Math.max(dt, 1e-4);
      h.sp = damp(h.sp, v, 8, dt);
      if (h.sp > 0.4) h.yaw = angleDamp(h.yaw, Math.atan2(-(h.pos.x - prev.x), -(h.pos.z - prev.z)), 8, dt);
      else if (face !== null && h.job?.arrived) h.yaw = angleDamp(h.yaw, face, 6, dt);
      else if (h.follow >= 0) h.yaw = angleDamp(h.yaw, Math.atan2(-(P.pos.x - h.pos.x), -(P.pos.z - h.pos.z)), 2, dt);
      let s = { t, move: clamp(h.sp / 2.3, 0, 2), turn: 0 };
      if (h.job?.id === 'beam' && (this.carry === 'up' || this.carry === 'gathering')) s = { t, move: clamp(h.sp / 2, 0, 1), carry: this.carryT > 0.8 || this.carry === 'up' ? 1 : 0 };
      else if (h.job?.id === 'wheelA' && h.job.arrived) s = { t, reach: 1, crouch: 0.2, lean: 0.2 };
      else if (h.job?.id === 'boost' && h.job.arrived) s = { t, crouch: 1, carry: 1 };
      else if (h.cheer) s = { t, wave: 1, move: 0, nod: Math.sin(t * 8 + h.body.ph) * 0.1 };
      else if (h.wave) s = { t, wave: 0.5 + 0.5 * Math.max(0, Math.sin(t * 0.9 + h.body.ph)) };
      else if (h === this.noor && !this.helped?.noor && this.chapter === 0) s = { t, crouch: 0.55 + h.fear * 0.3, turn: Math.sin(t * 0.7) * 0.3 };
      else if (h === this.hassan && !this.helped?.hassan && this.chapter === 0) s = { t, lean: 0.25, nod: -0.2 };
      else if (h === this.saleem && !this.helped?.saleem && this.chapter === 0) s = { t, reach: 0.6 + 0.4 * Math.sin(t * 1.3), lean: 0.3 };
      // Noor edges back toward the door when she's scared
      if (h === this.noor && this.chapter === 0 && !this.helped.noor) { h.pos.x = damp(h.pos.x, 4.3 + h.fear * 0.35, 3, dt); h.yaw = angleDamp(h.yaw, Math.PI / 2, 3, dt); }
      if (h.cheer && h.cheer > 0) { const hop = Math.max(0, Math.sin(t * 7 + h.body.ph * 3)) * 0.18; h.obj.position.set(h.pos.x, h.pos.y + hop, h.pos.z); }
      else h.obj.position.copy(h.pos);
      h.body.pose(dt, s);
      h.obj.rotation.y = h.yaw;
    }
  }

  worldUpdate(dt, t) {
    // water drifts
    const fm = this.floodMat.userData.flow; fm.offset.x += dt * 0.004; fm.offset.y -= dt * 0.012;
    const cm = this.canalMat.userData.flow; cm.offset.x += dt * (this.drained && this.canalY > -1.45 ? 0.05 : 0.02); cm.offset.y += dt * 0.003;
    this.canal.position.y = this.canalY;
    // flood line stays on the walls where the water stood
    if (this.chapter === 0 && this.flood.y < 0.3) this.facades.forEach(m => { m.userData.flood.value = 1.15; });
    // shutter rolls up
    this.shutter.scale.y = damp(this.shutter.scale.y, this.shutterOpen ? 0.08 : 1, 3, dt);
    // laundry in the breeze
    this.laundry.forEach((c, i) => { c.rotation.x = Math.sin(t * 1.7 + i) * 0.18 + 0.1; c.rotation.y = Math.sin(t * 0.9 + i * 2) * 0.15; });
    // gates drift to where the wheels left them
    if (this.chapter >= 1 && this.drained && this.turning === 0) this.gates.forEach(g => { g.position.y = damp(g.position.y, 1.6, 2, dt); });
    // splash where the sluice lets the water out
    if (this.chapter === 1 && this.drained && this.canalY > -1.45 && Math.random() < 0.5) this.fx.emit(tmp.set(6, this.canalY + 0.2, -91 - Math.random() * 3), 3, 2.5, 0.8, 0.4, new THREE.Color('#e6ece2'), 2, tmp2.set(3, 1, 0));
    // the stones show once the water's down
    this.stones.forEach(c => { c.mesh.visible = this.canalY < -0.4 || this.chapter >= 2; });
    // clock hands stopped at the moment the power went
    if (this.lightsOn) this.hands.forEach(h => { h.mh.rotation.z -= dt * 0.6; h.hh.rotation.z -= dt * 0.05; });
  }

  // ---------- camera ----------
  updateCamera(dt, t) {
    const P = this.player;
    if (this.state === 'finale') {
      const k = clamp(this.finaleT / 7, 0, 1), e = k * k * (3 - 2 * k);
      const ang = -0.6 + e * 1.3;
      const want = tmp.set(Math.sin(ang) * lerp(6, 26, e), lerp(21, 16, e), -160 + Math.cos(ang) * lerp(6, 26, e));
      this.camera.position.lerp(want, 1 - Math.exp(-1.5 * dt));
      this.camLook.lerp(tmp2.set(0, lerp(18, 6, e), lerp(-160, -142, e)), 1 - Math.exp(-1.5 * dt));
      this.camera.lookAt(this.camLook);
      return;
    }
    const carrying = this.carry === 'up' || this.carry === 'gathering';
    const dist = this.camDist + (carrying ? 3.6 : 0) + (P.climb ? 0.8 : 0) - P.calm * 0.6;
    const pitch = 0.28 + this.camPitch + (carrying ? 0.2 : 0) + (P.climb ? -0.12 : 0);
    const look = tmp2.copy(P.pos).add(new THREE.Vector3(0, 1.45 - P.calm * 0.4, 0));
    const off = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch));
    let k = 1;
    for (let i = 1; i <= 12; i++) {
      const f = i / 12; const p = tmp.copy(look).addScaledVector(off, dist * f);
      if (this.colliderAt(p)) { k = Math.max(0.22, (i - 1.5) / 12); break; }
    }
    const want = tmp.copy(look).addScaledVector(off, dist * k);
    if (want.y < 0.35 && !(want.z < CANAL[1] && want.z > CANAL[0])) want.y = 0.35;
    this.camera.position.lerp(want, 1 - Math.exp(-10 * dt));
    const fwd = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    this.camLook.lerp(look.clone().addScaledVector(fwd, 1.2), 1 - Math.exp(-12 * dt));
    this.camera.lookAt(this.camLook);
    const fov = 60 + clamp(Math.hypot(P.vel.x, P.vel.z) - 6, 0, 8) * 0.9;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 5, dt); this.camera.updateProjectionMatrix(); }
  }
  colliderAt(p) {
    for (const c of this.cols) if (c.on && c.y1 > 1.2 && p.x > c.x0 - 0.2 && p.x < c.x1 + 0.2 && p.z > c.z0 - 0.2 && p.z < c.z1 + 0.2 && p.y > c.y0 && p.y < c.y1 + 0.2) return true;
    return false;
  }
}
