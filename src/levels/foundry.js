import * as THREE from 'three';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { settings } from '../core/settings.js';
import { instance } from '../core/assets.js';
import { clamp, lerp, damp, angleDamp, shared, glowTexture } from '../core/util.js';
import { skyDome, Motes, Bursts } from '../world/underwater.js';
import { Spark } from '../world/spark.js';
import { hack } from '../world/hack.js';
import { concreteTex, panelTex, hazardTex, blueprintTex, envMap, lightShaft, lightPool, workLamp, setLamp, moltenMaterial, visionFan, cableMaterial, scanRing, hologram, worldUV } from '../world/factory.js';

export const meta = {
  id: 'robot', num: 5, name: 'Robot', place: 'The Foundry', move: 'Hack', gift: 'Logic',
  text: 'Boot up alone in a dark foundry, bring the power back, slip past the sentries on the line, and find the drawing office where you were made.',
  blurb: 'Every lock is a question with one right answer.',
  par: 420, scoreFor3: 14000,
  controls: [['W A S D', 'Walk'], ['Mouse', 'Look (click to lock)'], ['E', 'Hack a terminal'], ['F', 'Scan'], ['Shift', 'Thruster dash'], ['C (hold)', 'Cloak'], ['Space', 'Jump']],
  grade: { lift: [0.012, 0.008, 0.004], gain: [1.05, 1.0, 0.94], sat: 1.08, contrast: 1.12, vignette: 0.42, warp: 0.0, bloom: [0.55, 0.55, 0.82], exposure: 1.05 },
};

const UP = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
const cTmp = new THREE.Color();
const CLOAK_EDGE = new THREE.Color(0.35, 0.18, 0.05), ALARM = new THREE.Color(1, 0.36, 0.28), DAWN_FOG = new THREE.Color(0.32, 0.27, 0.22);
const R_PLAYER = 0.45, STEP = 0.55, TALL = 1.75;

// patrol routes: [points], loop?
const SENTRIES = [
  { ch: 1, model: 'George', path: [[-8, -58], [10, -58], [10, -78], [-8, -78]], loop: true },
  { ch: 1, model: 'Mike', path: [[-20, -68], [-20, -94], [2, -94]], loop: false },
  { ch: 1, model: 'Mike', path: [[9, -115], [15, -115], [15, -124], [9, -124]], loop: true, speed: 1.2 },
  { ch: 1, model: 'George', path: [[-20, -150], [14, -150]], loop: false },
  { ch: 1, model: 'Mike', path: [[-12, -141], [-12, -168], [8, -168]], loop: false },
  { ch: 2, model: 'George', path: [[-6, -186], [10, -186], [10, -198], [-6, -198]], loop: true, speed: 1.4 },
];

const LOGS = [
  { ch: 1, at: [23, 0, -60], text: 'Night shift note. L-7 sorted nine hundred casings and stacked them by colour. Nobody asked it to. — Sami' },
  { ch: 1, at: [7, 0, -124], text: 'Swapped L-7\'s left knee servo. Painted a small star on its panel so I can tell it from the others. — Mira' },
  { ch: 1, at: [-23, 0, -166], text: 'The line stops for the holiday. Someone put the units on standby before you go home.' },
  { ch: 2, at: [-20, 0, -192], text: 'Test 41. L-7 refused to lift the cracked ladle and pointed at the crack. Good. That is the whole point.' },
  { ch: 2, at: [19, 6, -233], text: 'If you ever read this, L-7: we were tired, and we were proud of you.' },
];

export class Foundry extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'foundry'; this.musicRoot = 82; }

  // ---------- world ----------
  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    this.hi = hi;
    const S = this.scene;
    S.background = new THREE.Color('#0c0b0a');
    S.fog = new THREE.FogExp2('#221d19', 0.016);
    S.environment = envMap(this.engine.renderer);
    S.environmentIntensity = 0.55;
    this.cols = [];
    this.doors = [];

    const conc = worldUV(new THREE.MeshStandardMaterial({ map: concreteTex(), roughness: 0.86, metalness: 0 }), 0.25);
    const steel = worldUV(new THREE.MeshStandardMaterial({ map: panelTex('#56626a'), roughness: 0.55, metalness: 0.55 }), 1 / 3);
    const steelWarm = worldUV(new THREE.MeshStandardMaterial({ map: panelTex('#6d5f52'), roughness: 0.6, metalness: 0.45 }), 1 / 3);
    const dark = new THREE.MeshStandardMaterial({ color: '#25292b', roughness: 0.5, metalness: 0.7 });
    const machine = worldUV(new THREE.MeshStandardMaterial({ map: panelTex('#3f5a5c'), roughness: 0.45, metalness: 0.6 }), 0.5);
    const yellowPaint = new THREE.MeshStandardMaterial({ color: '#d39a22', roughness: 0.5, metalness: 0.2 });
    const haz = new THREE.MeshStandardMaterial({ map: hazardTex(), roughness: 0.6, metalness: 0.2 });
    haz.map.repeat.set(2, 1);
    const crateMat = worldUV(new THREE.MeshStandardMaterial({ map: panelTex('#7a5c3c'), roughness: 0.75, metalness: 0.1 }), 0.6);
    this.mats = { conc, steel, steelWarm, dark, machine, yellowPaint, haz, crateMat };

    // box(x0, x1, y0, y1, z0, z1)
    const box = (x0, x1, y0, y1, z0, z1, mat, o = {}) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat);
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      m.castShadow = o.cast ?? hi; m.receiveShadow = true;
      S.add(m);
      if (o.solid !== false) this.cols.push({ x0, x1, y0, y1, z0, z1, on: true, mesh: m });
      return m;
    };
    this.box = box;

    // floor and ceilings
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(70, 300), conc); floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, -100); floor.receiveShadow = true; S.add(floor);
    const ceil = (z0, z1, y, w) => { const c = new THREE.Mesh(new THREE.PlaneGeometry(w, z0 - z1), dark); c.rotation.x = Math.PI / 2; c.position.set(0, y, (z0 + z1) / 2); c.castShadow = hi; S.add(c); return c; };
    ceil(42, -42, 18, 50); ceil(-42, -174, 20, 58); ceil(-174, -244, 22, 58);
    // roof trusses
    const truss = new THREE.BoxGeometry(56, 0.5, 0.5);
    const tr = new THREE.InstancedMesh(truss, dark, 40); const o3 = new THREE.Object3D(); let ti = 0;
    for (let z = 36; z > -240; z -= 8) { o3.position.set(0, z > -42 ? 16.8 : z > -174 ? 18.8 : 20.8, z); o3.updateMatrix(); tr.setMatrixAt(ti++, o3.matrix); }
    tr.count = ti; S.add(tr);

    // hall A walls (x -22..22, z -40..40)
    box(-24, 24, 0, 18, 40, 42, steel);
    box(22, 24, 0, 18, -40, 40, steel);
    this.windows = [];
    const westWall = (x0, x1, z0, z1, h, winY0, winY1) => {
      box(x0, x1, 0, winY0, z0, z1, steel);
      box(x0, x1, winY1, h, z0, z1, steel, { solid: false });
      for (let z = z1; z > z0; z -= 8) {
        box(x0, x1, winY0, winY1, Math.max(z0, z - 2), z, steel, { solid: false });
        if (z - 2 > z0 + 0.5) this.windows.push({ x: x1 - 0.1, y: (winY0 + winY1) / 2, z: z - 5, w: 6, h: winY1 - winY0 });
      }
    };
    westWall(-24, -22, -40, 40, 18, 9, 15);
    // A/B divider with the great door
    box(-24, -6, 0, 18, -44, -40, steelWarm); box(6, 24, 0, 18, -44, -40, steelWarm); box(-6, 6, 8, 18, -44, -40, steelWarm, { solid: false });
    this.greatDoor = this.addDoor(-6, 6, 0, 8, -42.6, -41.4, haz, steelWarm);

    // hall B (x -26..26, z -44..-172)
    westWall(-28, -26, -172, -44, 20, 10, 16);
    box(26, 28, 0, 20, -174, -44, steel);
    box(-28, -26, 0, 20, -44, -40, steel, { solid: false }); box(24, 28, 0, 18, -44, -40, steel, { solid: false });
    // security walls with shutters
    const gateWall = (z, wOpen, h, H) => {
      box(-26, -wOpen, 0, H, z - 2, z, steelWarm); box(wOpen, 26, 0, H, z - 2, z, steelWarm); box(-wOpen, wOpen, h, H, z - 2, z, steelWarm, { solid: false });
      box(-wOpen - 0.4, -wOpen, 0, h, z - 2.2, z + 0.2, yellowPaint, { solid: false }); box(wOpen, wOpen + 0.4, 0, h, z - 2.2, z + 0.2, yellowPaint, { solid: false });
      return this.addDoor(-wOpen, wOpen, 0, h, z - 1.3, z - 0.7, haz, steelWarm);
    };
    this.gates = [gateWall(-98, 4, 6, 20), gateWall(-136, 4, 6, 20), gateWall(-172, 5, 7, 20)];

    // hall A: idle machines and stock left where the shift ended
    [[12, 19, 2.6, 20, 27], [-19, -13, 3.2, -4, 4], [13, 19, 2.2, -24, -16], [-8, -3, 1.4, 8, 12]].forEach(([x0, x1, h, z0, z1]) => this.machineBlock(x0, x1, h, z0, z1));
    [[6, 22, 2], [7.6, 23.2, 1], [-14, 28, 3], [16, 8, 2], [-6, -20, 1], [4, -14, 2]].forEach(([x, z, n]) => {
      for (let k = 0; k < n; k++) this.box(x - 0.7, x + 0.7, k * 1.1, k * 1.1 + 1.1, z - 0.7 + (k % 2) * 0.12, z + 0.7 + (k % 2) * 0.12, crateMat);
    });
    // section 1 cover
    [[-18, -10, 2.4, -66, -62], [6, 14, 3, -76, -70], [-6, -2, 1.6, -86, -82], [16, 22, 3, -92, -86], [-24, -16, 2.8, -54, -48], [14, 20, 2.2, -56, -50]].forEach(([x0, x1, h, z0, z1]) => this.machineBlock(x0, x1, h, z0, z1));
    // section 2: the press corridor and the alcove
    box(-26, -4, 0, 5, -136, -100, machine);
    box(4, 26, 0, 5, -112, -100, machine);
    box(4, 26, 0, 5, -136, -126, machine);
    box(20, 26, 0, 5, -126, -112, machine);
    this.presses = [-106, -114, -122, -130].map((z, i) => this.makePress(z, i));
    // section 3: conveyors and the molten channel
    this.belts = [-146, -162].map((z, i) => this.makeBelt(z, i ? -1 : 1));
    box(18.5, 26, 0, 1.1, -170, -140, dark);
    const molten = new THREE.Mesh(new THREE.PlaneGeometry(6, 28), moltenMaterial()); molten.rotation.x = -Math.PI / 2; molten.position.set(22.25, 1.12, -155); S.add(molten);
    this.moltenLight = new THREE.PointLight('#ff7a2a', hi ? 60 : 40, 26, 1.5); this.moltenLight.position.set(21, 3, -155); S.add(this.moltenLight);
    this.ladle = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.0, 1.8, 18), dark); this.ladle.position.set(22, 9, -150); S.add(this.ladle);
    const pour = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 8, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb040').multiplyScalar(4) }));
    pour.position.set(22.5, 5, -150); pour.visible = false; S.add(pour); this.pour = pour;
    box(-3, 3, 0, 0.4, -159, -153, yellowPaint);

    // hall C (x -26..26, z -176..-240)
    box(-28, -26, 0, 22, -244, -174, steel); box(26, 28, 0, 22, -244, -174, steel);
    box(-26, 26, 0, 6, -240, -206, conc);
    box(-26, -10, 6, 22, -242, -240, steelWarm); box(10, 26, 6, 22, -242, -240, steelWarm); box(-10, 10, 15, 22, -242, -240, steelWarm, { solid: false });
    this.backShutter = this.addDoor(-10, 10, 6, 15, -240.8, -240.2, haz, steelWarm);
    // stairs
    for (const [x0, x1] of [[16, 22], [-22, -16]]) {
      for (let k = 1; k <= 15; k++) box(x0, x1, 0, k * 0.4, -184 - k * 1.466, -184 - (k - 1) * 1.466, conc);
      box(x0 - 0.15, x0, 0, 7, -206, -184, yellowPaint, { solid: false });
    }
    // railing on the mezzanine edge
    [[-26, -22], [-16, 16], [22, 26]].forEach(([a, b]) => { box(a, b, 6, 7.1, -206.2, -206, yellowPaint); box(a, b, 6.5, 6.58, -206.2, -206, dark, { solid: false }); });
    progress(0.3);

    // windows: warm glass and the light coming through them
    this.sunDir = new THREE.Vector3(-0.78, 0.5, 0.26).normalize();
    const travel = this.sunDir.clone().negate();
    const glass = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffc890').multiplyScalar(1.6), fog: false });
    this.glass = glass;
    this.shafts = [];
    for (const w of this.windows) {
      const g = new THREE.Mesh(new THREE.PlaneGeometry(w.w, w.h), glass); g.position.set(w.x, w.y, w.z); g.rotation.y = Math.PI / 2; S.add(g);
      // mullions
      for (let k = -1; k <= 1; k += 2) { const mu = new THREE.Mesh(new THREE.BoxGeometry(0.12, w.h, 0.12), dark); mu.position.set(w.x + 0.05, w.y, w.z + k * w.w / 6); S.add(mu); }
      const mu2 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, w.w), dark); mu2.position.set(w.x + 0.05, w.y, w.z); S.add(mu2);
      const sh = lightShaft(w.w * 0.95, w.h * 0.9, 34, '#ffbe80', 0.1);
      sh.position.set(w.x + 0.2, w.y, w.z); sh.lookAt(tmp.copy(sh.position).sub(travel)); S.add(sh); this.shafts.push(sh);
    }

    // lights
    this.hemi = new THREE.HemisphereLight('#ffd8b0', '#2a2622', 0.3); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffbe80', hi ? 3.2 : 0.9); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -46; c.right = 46; c.top = 46; c.bottom = -46; c.near = 1; c.far = 160; this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.04;
    }
    // lamp rows: in hall A each junction powers two rows
    this.lamps = []; this.pools = [];
    const addLamp = (x, y, z, group, r = 7) => {
      const l = workLamp(); l.position.set(x, y, z); S.add(l);
      const p = lightPool(r, '#ffb35c', 0.5); p.position.set(x, 0.03, z); p.material.opacity = 0; S.add(p);
      this.lamps.push({ l, p, group, k: 0, want: 0, flick: 0 });
    };
    [30, 18, 6, -6, -18, -30].forEach((z, i) => [-10, 0, 10].forEach(x => addLamp(x, 10, z, 'A' + ((i / 2) | 0))));
    for (let z = -52; z > -100; z -= 14) [-13, 13].forEach(x => addLamp(x, 11, z, 'B'));
    [-104, -112, -120, -128].forEach(z => addLamp(0, 8, z - 2, 'B', 5));
    addLamp(14, 4.5, -119, 'B', 4);
    for (let z = -142; z > -172; z -= 12) [-13, 8].forEach(x => addLamp(x, 11, z, 'B'));
    [[-12, -186], [12, -186], [0, -198]].forEach(([x, z]) => addLamp(x, 12, z, 'C'));
    [[-12, -214], [12, -214], [0, -230], [-18, -230], [18, -230]].forEach(([x, z]) => addLamp(x, 10.5, z, 'C', 5));
    this.rowLights = [0, 1, 2].map(i => { const p = new THREE.PointLight('#ffb35c', 0, 30, 1.4); p.position.set(0, 8, 24 - i * 24); S.add(p); return p; });
    progress(0.45);

    // terminals
    this.terms = [];
    this.addTerm('J1', 0, -21.2, 0, 14, 1, 0, { kind: 'route', w: 4, h: 4, sinks: 1, seed: 7, title: 'Junction A', step: '1 / 3' });
    this.addTerm('J2', 0, 21.2, 0, -6, -1, 0, { kind: 'route', w: 5, h: 5, sinks: 1, seed: 12, title: 'Junction B', step: '2 / 3' });
    this.addTerm('J3', 0, -21.2, 0, -30, 1, 0, { kind: 'route', w: 5, h: 5, sinks: 2, seed: 3, title: 'Junction C', step: '3 / 3' });
    this.addTerm('G1', 1, -25.2, 0, -80, 1, 0, { kind: 'gates', inputs: 3, outputs: 2, seed: 5, title: 'Gate one', step: '1 / 3' });
    this.addTerm('G2', 1, 19.2, 0, -119, -1, 0, { kind: 'gates', inputs: 4, outputs: 2, seed: 21, title: 'Gate two', step: '2 / 3' });
    this.addTerm('G3', 1, 0, 0.4, -157, 0, 1, { kind: 'gates', inputs: 4, outputs: 3, seed: 8, title: 'Gate three', step: '3 / 3' });
    this.addTerm('F1', 2, 0, 6, -227, 0, 1, { kind: 'route', w: 6, h: 6, sinks: 3, seed: 31, title: 'Archive', step: '1 / 2' });
    // cables from the junctions to the great door
    this.cables = [];
    const cable = (pts, term) => {
      const path = new THREE.CurvePath();
      for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve3(new THREE.Vector3(pts[i - 1][0], 0.07, pts[i - 1][1]), new THREE.Vector3(pts[i][0], 0.07, pts[i][1])));
      const len = path.getLength();
      const mat = cableMaterial(); mat.uniforms.uLen = { value: len };
      mat.fragmentShader = mat.fragmentShader.replace('uniform float uTime', 'uniform float uLen; uniform float uTime').replace('vUv.x * 0.25', 'vUv.x * uLen * 0.25');
      const m = new THREE.Mesh(new THREE.TubeGeometry(path, Math.ceil(len * 2), 0.07, 6, false), mat); S.add(m);
      this.cables.push({ m, mat, term });
    };
    cable([[-20, 14], [-12, 14], [-12, -36], [-2, -36], [-2, -40]], 'J1');
    cable([[20, -6], [12, -6], [12, -34], [2, -34], [2, -40]], 'J2');
    cable([[-20, -30], [-8, -30], [-8, -38], [0, -38], [0, -40]], 'J3');
    progress(0.55);

    // the robot
    const L = await instance('Leela', { length: 1.8, rotY: Math.PI, groundY: 0, roughness: 0.42, metalness: 0.35, clearcoat: 0.6 });
    L.root.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
    this.player = { obj: L.obj, mixer: L.mixer, actions: L.actions, mats: L.obj.userData.mats, pos: new THREE.Vector3(), vel: new THREE.Vector3(), vy: 0, air: false, yaw: 0,
      dashT: 0, dashCd: 0, cloak: 0, cloakE: 1, scanCd: 0, anim: null, charge: 1 };
    this.player.mats.forEach(m => { m.userData.baseOpacity = m.opacity; m.userData.baseEm = m.emissive.clone(); });
    S.add(L.obj);
    this.playAnim('Idle');
    progress(0.7);

    // sentries
    this.sentries = [];
    for (const def of SENTRIES) {
      const s = await instance(def.model, { length: 2.35, rotY: Math.PI, groundY: 0, roughness: 0.5, metalness: 0.4, clearcoat: 0.4, tint: m => m.color.multiplyScalar(0.72) });
      s.root.traverse(o => { if (o.isMesh) o.castShadow = hi; });
      S.add(s.obj);
      const fan = visionFan(13, 0.5); S.add(fan);
      const eye = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffd27a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 }));
      eye.scale.setScalar(0.9); S.add(eye);
      const w = s.actions.Walk || s.actions.Walk_Holding;
      w?.play();
      const sen = { def, obj: s.obj, mixer: s.mixer, actions: s.actions, walk: w, idle: s.actions.Idle, fan, eye, pos: new THREE.Vector3(), yaw: 0, i: 1, dir: 1, wait: 0, det: 0, look: 0, speed: def.speed || 1.7, path: def.path.map(([x, z]) => new THREE.Vector3(x, 0, z)) };
      this.sentries.push(sen);
    }
    progress(0.8);

    // hall C: a row of switched-off units, the drafting tables, the boards and the people
    this.units = [];
    for (let i = 0; i < 4; i++) {
      const u = await instance(i % 2 ? 'Mike' : 'George', { length: 2.3, rotY: Math.PI, groundY: 0, roughness: 0.55, metalness: 0.35, tint: m => m.color.multiplyScalar(0.55) });
      u.obj.position.set(-23.5, 0, -184 - i * 4.5); u.obj.rotation.y = -Math.PI / 2; S.add(u.obj);
      const a = u.actions.Idle; if (a) { a.play(); a.timeScale = 0.25; a.time = i * 0.7; }
      this.units.push(u);
      box(-26, -25, 0, 4, -186.5 - i * 4.5, -181.5 - i * 4.5, dark, { solid: false });
    }
    const tableTop = new THREE.MeshStandardMaterial({ color: '#d9d2c2', roughness: 0.8 });
    [[-8, -226], [8, -228], [-16, -218]].forEach(([x, z], i) => {
      box(x - 1.6, x + 1.6, 6, 6.9, z - 1, z + 1, dark);
      const top = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.06, 2.2), tableTop); top.position.set(x, 7.05, z); top.rotation.x = -0.32; S.add(top);
      const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.7), new THREE.MeshBasicMaterial({ map: blueprintTex(i % 2), color: '#6f7f88' }));
      sheet.position.set(x, 7.1, z); sheet.rotation.x = -Math.PI / 2 - 0.32; S.add(sheet);
    });
    this.boards = [];
    [[-18, 0], [-13, 1], [13, 1], [18, 0]].forEach(([x, k]) => {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 3.3), new THREE.MeshBasicMaterial({ map: blueprintTex(k), color: new THREE.Color(0.12, 0.12, 0.12), fog: false }));
      b.position.set(x, 10, -239.85); S.add(b); this.boards.push(b);
    });
    this.makers = [];
    const spots = [[-10.2, -224.6, 2.4], [-6.2, -224.4, -2.5], [-8.6, -229.2, 0.3], [-5.6, -228.8, -1.2]];
    for (let i = 0; i < spots.length; i++) {
      const h = await instance(i % 2 ? 'MakerB' : 'MakerA', { length: 1.74 - (i % 2) * 0.06, groundY: 6, shadow: false, material: m => hologram(m) });
      h.obj.position.set(spots[i][0], 0, spots[i][1]); h.obj.rotation.y = spots[i][2]; h.obj.visible = false; S.add(h.obj);
      this.makers.push(h);
    }
    // the city outside the archive
    this.sky = skyDome('#5b82a8', '#ffcf9e', new THREE.Vector3(0.1, 0.12, -1)); S.add(this.sky);
    this.sky.visible = false;
    this.city = this.makeCity(); this.city.visible = false; S.add(this.city);
    this.dawn = new THREE.DirectionalLight('#ffd2a0', 0); this.dawn.position.set(0, 12, -300); this.dawn.target.position.set(0, 0, -200); S.add(this.dawn); S.add(this.dawn.target);
    this.dawnShaft = lightShaft(20, 9, 40, '#ffd9a8', 0.0); this.dawnShaft.position.set(0, 10.5, -240.5); this.dawnShaft.lookAt(0, 13.5, -200); this.dawnShaft.rotateY(Math.PI); S.add(this.dawnShaft);
    progress(0.9);

    // logs
    this.logs = LOGS.map(d => {
      const g = new THREE.Group();
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.22), new THREE.MeshStandardMaterial({ color: '#2a2015', emissive: '#ffb547', emissiveIntensity: 2.2, roughness: 0.3, metalness: 0.4 }));
      core.position.y = 1.1; g.add(core);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffb547', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6 }));
      halo.scale.setScalar(1.6); halo.position.y = 1.1; g.add(halo);
      g.position.set(...d.at); S.add(g);
      return { ...d, g, core, taken: false };
    });

    this.motes = new Motes(hi ? 260 : 120, 30, '#ffd7a8', 0.06); this.motes.mat.uniforms.uDrift.value.set(0.12, 0.05, 0.08); S.add(this.motes.points);
    this.fx = new Bursts(500, '#ffb05a', true); this.fx.gravity = 9; S.add(this.fx.points);
    this.ring = scanRing(); S.add(this.ring);
    this.spark = new Spark(S, { color: '#ffd9a0' });
    this.camLook = new THREE.Vector3(); this.camYaw = 0; this.camPitch = 0; this.camDist = 4.6;
    progress(1);
  }

  machineBlock(x0, x1, h, z0, z1) {
    const { machine, dark, haz } = this.mats;
    this.box(x0, x1, 0, h, z0, z1, machine);
    this.box(x0 - 0.05, x1 + 0.05, h - 0.18, h + 0.02, z0 - 0.05, z1 + 0.05, dark, { solid: false });
    this.box(x0 - 0.02, x1 + 0.02, 0, 0.3, z0 - 0.02, z1 + 0.02, haz, { solid: false, cast: false });
    // pipes on top
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, x1 - x0, 10), dark); pipe.rotation.z = Math.PI / 2; pipe.position.set((x0 + x1) / 2, h + 0.3, (z0 + z1) / 2); pipe.castShadow = this.hi; this.scene.add(pipe);
  }

  addDoor(x0, x1, y0, y1, z0, z1, haz, frame) {
    const m = this.box(x0, x1, y0, y1, z0, z1, frame);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.6, z1 - z0 + 0.04), haz); stripe.position.y = -(y1 - y0) / 2 + 0.3; m.add(stripe);
    const col = this.cols[this.cols.length - 1];
    const d = { m, col, y0: m.position.y, rise: y1 - y0 - 0.4, k: 0, open: false };
    this.doors.push(d);
    return d;
  }

  makePress(z, i) {
    const { dark, haz, machine, yellowPaint } = this.mats;
    const S = this.scene;
    this.box(-4.4, -3.6, 0, 7, z - 2.2, z + 2.2, yellowPaint, { solid: false });
    this.box(3.6, 4.4, 0, 7, z - 2.2, z + 2.2, yellowPaint, { solid: false });
    this.box(-4.4, 4.4, 7, 8, z - 2.2, z + 2.2, dark, { solid: false });
    const head = new THREE.Mesh(new THREE.BoxGeometry(7, 2.6, 3.6), machine); head.castShadow = this.hi; S.add(head);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(7.02, 0.4, 3.62), haz); lip.position.y = -1.1; head.add(lip);
    const ram = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 4, 12), dark); ram.position.y = 3.2; head.add(ram);
    const warn = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ff5d47', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    warn.scale.setScalar(2.4); warn.position.set(0, 6.4, z + 2.4); S.add(warn);
    const mark = lightPool(3.2, '#ff5d47', 0.0); mark.position.set(0, 0.04, z); mark.scale.set(1.1, 0.6, 1); S.add(mark);
    return { z, head, warn, mark, off: i * 0.9, y: 4.8, hit: false, slam: false };
  }

  makeBelt(z, dir) {
    const S = this.scene;
    const { dark } = this.mats;
    this.box(-26, 18.5, 0, 0.42, z - 1.3, z + 1.3, dark);
    const c = document.createElement('canvas'); c.width = 256; c.height = 32; const g = c.getContext('2d');
    g.fillStyle = '#1c1d1d'; g.fillRect(0, 0, 256, 32); g.fillStyle = '#2f3132'; for (let x = 0; x < 256; x += 16) g.fillRect(x, 0, 8, 32);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(44 / 2, 1); t.colorSpace = THREE.SRGBColorSpace;
    const top = new THREE.Mesh(new THREE.PlaneGeometry(44.5, 2.4), new THREE.MeshStandardMaterial({ map: t, roughness: 0.7, metalness: 0.3 }));
    top.rotation.x = -Math.PI / 2; top.position.set(-3.75, 0.43, z); top.receiveShadow = true; S.add(top);
    // crates riding the belt
    const crates = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.1, 1.4), this.mats.crateMat); m.castShadow = this.hi; S.add(m);
      const col = { x0: 0, x1: 0, y0: 0.42, y1: 1.52, z0: z - 0.7, z1: z + 0.7, on: true };
      this.cols.push(col);
      crates.push({ m, col, x: -24 + i * 11.5 });
    }
    return { z, dir, t, crates, speed: 2.2 };
  }

  makeCity() {
    const g = new THREE.Group();
    const R = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(9);
    const mat = new THREE.MeshBasicMaterial({ color: '#3c3e4c', fog: false });
    const far = new THREE.MeshBasicMaterial({ color: '#6f6e78', fog: false });
    const winMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffcf8a').multiplyScalar(1.4), fog: false });
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    for (let i = 0; i < 70; i++) {
      const near = i < 40;
      const b = new THREE.Mesh(geo, near ? mat : far);
      const w = 10 + R() * 22, h = (near ? 14 : 30) + R() * (near ? 50 : 90);
      b.scale.set(w, h, 10 + R() * 20); b.position.set((R() - .5) * (near ? 300 : 600), -12, -320 - R() * 80 - (near ? 0 : 180)); g.add(b);
      if (near) for (let k = 0; k < 6; k++) { const wdw = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.6), winMat); wdw.position.set(b.position.x + (R() - .5) * w * 0.8, -12 + R() * h * 0.9, b.position.z + b.scale.z / 2 + 0.1); if (R() < 0.6) g.add(wdw); }
    }
    return g;
  }

  addTerm(id, ch, x, y, z, fx, fz, cfg) {
    const S = this.scene, { dark, steelWarm, haz } = this.mats;
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = Math.atan2(fx, fz); S.add(g);
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.1, 0.8), steelWarm); body.position.y = 1.05; body.castShadow = this.hi; g.add(body);
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.72, 0.06), dark); bezel.position.set(0, 1.45, 0.42); g.add(bezel);
    const c = document.createElement('canvas'); c.width = 256; c.height = 180;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.62), new THREE.MeshBasicMaterial({ map: tex, color: '#141414' })); scr.position.set(0, 1.45, 0.46); g.add(scr);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 1.4), haz); foot.position.set(0, 0.06, 0.6); g.add(foot);
    const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffb547', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: false }));
    marker.scale.setScalar(2.2); marker.position.y = 2.7; g.add(marker);
    // collider in world space (the cabinet is roughly square from above)
    const hw = Math.abs(fx) > 0.5 ? 0.45 : 0.7, hd = Math.abs(fx) > 0.5 ? 0.7 : 0.45;
    this.cols.push({ x0: x - hw, x1: x + hw, y0: y, y1: y + 2.1, z0: z - hd, z1: z + hd, on: true });
    const T = { id, ch, cfg, g, scr, tex, c, marker, at: new THREE.Vector3(x + fx * 1.25, y, z + fz * 1.25), pos: new THREE.Vector3(x, y, z), solved: false, revealed: 0 };
    this.drawScreen(T, 'locked');
    this.terms.push(T);
    return T;
  }
  drawScreen(T, state) {
    const g = T.c.getContext('2d'), w = 256, h = 180;
    g.fillStyle = state === 'open' ? '#2c2410' : '#0d1517'; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,.04)'; for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
    g.fillStyle = state === 'open' ? '#ffcf7a' : '#ffb547';
    g.font = '700 15px "JetBrains Mono", monospace'; g.fillText(T.cfg.title.toUpperCase(), 16, 32);
    g.font = '400 12px "JetBrains Mono", monospace'; g.fillStyle = 'rgba(243,237,226,.7)';
    g.fillText(T.cfg.kind === 'route' ? 'POWER ROUTING' : 'LOGIC LOCK', 16, 54);
    g.font = '800 34px "Big Shoulders Display", Impact, sans-serif'; g.fillStyle = state === 'open' ? '#ffcf7a' : '#f3ede2';
    g.fillText(state === 'open' ? 'OPEN' : 'LOCKED', 16, 120);
    g.fillStyle = state === 'open' ? '#ffb547' : '#ff5d47'; g.fillRect(16, 140, state === 'open' ? 224 : 60, 8);
    T.tex.needsUpdate = true;
  }

  abilityList() {
    const a = [{ id: 'dash', key: 'Shift', name: 'Dash' }, { id: 'scan', key: 'F', name: 'Scan' }];
    if (this.chapter > 0) a.push({ id: 'cloak', key: 'C', name: 'Cloak' });
    a.push({ id: 'hack', key: 'E', name: 'Hack' });
    return a;
  }

  playAnim(name, fade = 0.22) {
    const P = this.player; if (P.anim === name) return;
    const next = P.actions[name]; if (!next) return;
    const prev = P.actions[P.anim];
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (name === 'Jump') { next.setLoop(THREE.LoopOnce); next.clampWhenFinished = true; }
    prev?.fadeOut(fade);
    P.anim = name;
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    const P = this.player;
    this.state = 'cine';
    ui.hud.clear();
    hack.abort();
    this.hacking = null; this.eCd = 0; this.caughtN = this.caughtN || 0;
    Object.assign(P, { vy: 0, air: false, dashT: 0, dashCd: 0, cloak: 0, cloakE: 1, scanCd: 0 });
    P.vel.set(0, 0, 0);
    this.terms.forEach(T => { T.solved = false; T.revealed = T.ch === chapter && chapter > 0 ? 1 : 0; this.drawScreen(T, 'locked'); });
    this.doors.forEach(d => this.setDoor(d, false, true));
    this.logs.forEach(l => { l.g.visible = l.ch === chapter && !l.taken; });
    this.sentries.forEach(s => this.resetSentry(s));
    this.cables.forEach(c => { c.mat.uniforms.uOn.value = 0; c.mat.uniforms.uReveal.value = 0; });
    this.makers.forEach(m => { m.obj.visible = false; m.obj.userData.mats.forEach(x => x.userData.fade.value = 0); });
    this.boards.forEach(b => b.material.color.setScalar(0.12));
    this.sky.visible = false; this.city.visible = false; this.dawn.intensity = 0; this.dawnShaft.material.uniforms.uK.value = 0;
    this.lamps.forEach(L => { L.want = L.group === 'B' && chapter >= 1 ? 1 : L.group === 'C' && chapter === 2 ? 0.55 : 0; L.k = L.want; this.applyLamp(L); });
    this.rowLights.forEach(l => l.intensity = 0);
    this.revealDone = false; this.leaving = false; this.reached = false;
    this.chCaught = 0;
    if (chapter === 0) {
      this.setMood('dusk');
      P.charge = 0.25;
      P.pos.set(0, 0, 31); P.yaw = 0; this.camYaw = 0; this.camPitch = 0.05;
      this.checkpoint = { pos: new THREE.Vector3(0, 0, 24), yaw: 0 };
      this.spark.place(new THREE.Vector3(0, 3.5, 22));
      this.scanned = false;
      ui.hud.chapter('I · Cold Start');
      await ui.card('I', 'Cold Start', 'Something switched you on and then left. The hall is dark. Find the power.');
      ui.hud.alert('Boot sequence complete', false, 1800); audio.powerUp();
      ui.hud.obj('Scan the dark hall for power junctions');
      this.prompt('<kbd>F</kbd> scan · <kbd>W A S D</kbd> walk · <kbd>Mouse</kbd> look', 7000);
    } else if (chapter === 1) {
      this.setMood('night');
      P.charge = 1;
      this.setDoor(this.greatDoor, true, true);
      P.pos.set(0, 0, -47); P.yaw = 0; this.camYaw = 0; this.camPitch = 0;
      this.checkpoint = { pos: P.pos.clone(), yaw: 0 };
      this.spark.place(new THREE.Vector3(0, 3, -52));
      ui.hud.chapter('II · The Line');
      await ui.card('II', 'The Line', 'The night shift never came back, but the sentries still walk the line. Stay out of their sight.');
      ui.hud.alert('Cloak online', false, 2200); audio.chime(587);
      ui.hud.obj('Open the three security gates');
      this.prompt('Keep out of the lit fans · hold <kbd>C</kbd> to cloak · <kbd>F</kbd> scan shows every terminal', 7000);
    } else {
      this.setMood('archive');
      P.charge = 1;
      this.gates.forEach(d => this.setDoor(d, true, true)); this.setDoor(this.greatDoor, true, true);
      P.pos.set(0, 0, -180); P.yaw = 0; this.camYaw = 0; this.camPitch = 0;
      this.checkpoint = { pos: P.pos.clone(), yaw: 0 };
      this.spark.place(new THREE.Vector3(19, 3, -186));
      this.finalStage = 0;
      ui.hud.chapter('III · The Makers');
      await ui.card('III', 'The Makers', 'Upstairs is where the drawings were made. Find out who made you.');
      ui.hud.obj('Climb to the drawing office');
      this.prompt('The stairs are at both ends · one more sentry walks the floor', 6000);
    }
    P.pos.y = this.groundAt(P.pos.x, P.pos.z, P.pos.y + 1);
    P.obj.position.copy(P.pos); P.obj.rotation.y = P.yaw;
    this.camera.position.copy(P.pos).add(new THREE.Vector3(Math.sin(this.camYaw) * 4.6, 2.4, Math.cos(this.camYaw) * 4.6));
    this.camLook.copy(P.pos).add(new THREE.Vector3(0, 1.5, 0));
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  setMood(kind) {
    this.mood = kind;
    const cfg = {
      dusk: { sun: '#ffb070', sunI: this.hi ? 3.4 : 1.0, hemi: 0.22, glass: '#ffc890', glassK: 1.6, shaft: '#ffbe80', shaftK: 0.11, fog: '#241d18', fogD: 0.016 },
      night: { sun: '#7a96c8', sunI: this.hi ? 1.2 : 0.35, hemi: 0.3, glass: '#5d7aa8', glassK: 0.7, shaft: '#8aa6d8', shaftK: 0.05, fog: '#1b1a1a', fogD: 0.014 },
      archive: { sun: '#9fb2d8', sunI: this.hi ? 0.9 : 0.3, hemi: 0.34, glass: '#8aa0c8', glassK: 0.9, shaft: '#9ab0d8', shaftK: 0.04, fog: '#1d1b1a', fogD: 0.012 },
    }[kind];
    this.sun.color.set(cfg.sun); this.sun.intensity = cfg.sunI;
    this.hemi.intensity = cfg.hemi;
    this.glass.color.set(cfg.glass).multiplyScalar(cfg.glassK);
    this.shafts.forEach(s => { s.material.uniforms.uC.value.set(cfg.shaft); s.material.uniforms.uK.value = cfg.shaftK; });
    this.scene.fog.color.set(cfg.fog); this.scene.fog.density = cfg.fogD;
    this.baseHemi = cfg.hemi;
  }

  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  updateHud() {
    const solved = this.terms.filter(T => T.ch === this.chapter && T.solved).length;
    if (this.chapter === 0) ui.hud.ticks(solved, 3);
    else if (this.chapter === 1) ui.hud.ticks(solved, 3);
    else ui.hud.ticks((this.finalStage || 0) + (this.revealDone ? 1 : 0), 3);
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    const P = this.player;
    const hu = this.engine.grade.uniforms.uHurt; hu.value = damp(hu.value, 0, 2.5, dt);
    if (this.state === 'play') this.control(dt, t);
    if (this.state === 'play' || this.state === 'cine' || this.state === 'reveal' || this.state === 'walkout') this.simulate(dt, t);
    this.updateCamera(dt, t);
    this.machines(dt, t);
    this.sentriesUpdate(dt, t);
    this.lampsUpdate(dt, t);
    this.termsUpdate(dt, t);
    this.doorsUpdate(dt);
    this.scanUpdate(dt);
    P.mixer?.update(dt);
    this.units.forEach(u => u.mixer?.update(dt));
    this.spark.update(dt);
    this.fx.update(dt, 0, 0.6);
    this.motes.update(this.camera);
    if (this.sun.castShadow) { this.sun.target.position.set(P.pos.x, 0, P.pos.z); this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 70); }
    else this.sun.position.copy(this.sunDir).multiplyScalar(100);
    this.sky.position.copy(this.camera.position);
    this.logs.forEach((l, i) => { if (l.g.visible) { l.core.rotation.y = t * 1.6 + i; l.core.position.y = 1.1 + Math.sin(t * 2 + i) * 0.08; } });
  }

  control(dt, t) {
    const P = this.player;
    if (this.hacking) { P.vel.x = damp(P.vel.x, 0, 12, dt); P.vel.z = damp(P.vel.z, 0, 12, dt); return; }
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.45, 0.8);
    const ml = settings.get('mouselook') === 'on';
    if (ml && !input.locked && input.mouse.clicked && this.engine.canvas) this.engine.canvas.requestPointerLock?.();
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const side = input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    const f = tmp.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const r = tmp2.set(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));
    const want = new THREE.Vector3().addScaledVector(f, fwd).addScaledVector(r, side);
    if (want.lengthSq() > 1) want.normalize();
    // cloak
    const wantCloak = this.chapter > 0 && input.down('KeyC') && P.cloakE > 0.03;
    P.cloak = damp(P.cloak, wantCloak ? 1 : 0, wantCloak ? 6 : 9, dt);
    P.cloakE = clamp(P.cloakE + (wantCloak ? -0.2 : 0.1) * dt, 0, 1);
    if (this.chapter > 0) ui.hud.ability('cloak', P.cloakE, false);
    let speed = (wantCloak ? 2.6 : 5.0) * (0.62 + 0.38 * P.charge);
    // thruster dash
    P.dashCd = Math.max(0, P.dashCd - dt);
    if (input.hit('ShiftLeft') || input.hit('ShiftRight')) {
      if (P.dashCd <= 0) {
        const d = want.lengthSq() > 0.01 ? want.clone().normalize() : new THREE.Vector3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
        P.vel.x = d.x * 15; P.vel.z = d.z * 15; P.dashT = 0.22; P.dashCd = 1.1;
        audio.dash(); this.shake(0.12);
        this.fx.emit(tmp.copy(P.pos).add(new THREE.Vector3(0, 0.9, 0)), 16, 3, 0.35, 0.5, new THREE.Color('#ffc070'), 1, d.clone().multiplyScalar(-4));
      }
    }
    ui.hud.ability('dash', 1 - P.dashCd / 1.1, false);
    P.dashT = Math.max(0, P.dashT - dt);
    if (P.dashT <= 0) {
      P.vel.x = damp(P.vel.x, want.x * speed, P.air ? 3 : 12, dt);
      P.vel.z = damp(P.vel.z, want.z * speed, P.air ? 3 : 12, dt);
    }
    if (input.hit('Space') && !P.air) { P.vy = 6.2; P.air = true; audio.servo(); this.playAnim('Jump', 0.1); }
    // scan
    P.scanCd = Math.max(0, P.scanCd - dt);
    if ((input.hit('KeyF') || input.hit('Mouse2')) && P.scanCd <= 0) this.scan();
    ui.hud.ability('scan', 1 - P.scanCd / 2.4, false);
    // hack
    this.eCd = Math.max(0, this.eCd - dt);
    const T = this.nearTerm();
    ui.hud.ability('hack', T ? 1 : 0.12, !!T);
    if (T && !this._nearPrompt) { this._nearPrompt = true; this.prompt(`<kbd>E</kbd> hack · ${T.cfg.title}`, 0); }
    else if (!T && this._nearPrompt) { this._nearPrompt = false; ui.hud.prompt(null); }
    if (T && input.hit('KeyE') && this.eCd <= 0) this.startHack(T);
  }

  nearTerm() {
    const P = this.player;
    for (const T of this.terms) {
      if (T.ch !== this.chapter || T.solved) continue;
      if (this.chapter === 0 && T.revealed <= 0.05) continue;
      if (this.chapter === 2 && this.finalStage >= 2) continue;
      if (Math.hypot(P.pos.x - T.at.x, P.pos.z - T.at.z) < 1.7 && Math.abs(P.pos.y - T.at.y) < 1) return T;
    }
    return null;
  }

  async startHack(T) {
    const P = this.player;
    this.hacking = T; this._nearPrompt = false; ui.hud.prompt(null);
    P.yaw = Math.atan2(T.at.x - T.pos.x, T.at.z - T.pos.z); // face the screen
    document.exitPointerLock?.();
    audio.servo();
    const t0 = this.elapsed;
    let cfg = T.cfg;
    if (T.id === 'F1' && this.finalStage === 1) cfg = { kind: 'gates', inputs: 5, outputs: 3, seed: 44, title: 'Archive', step: '2 / 2' };
    const ok = await hack.open(cfg);
    this.hacking = null; this.eCd = 0.45;
    if (!ok || this.state !== 'play') return;
    const secs = this.elapsed - t0;
    const bonus = Math.max(0, Math.round(700 - secs * 12));
    this.addScore(1000 + bonus, tmp.copy(T.pos).add(new THREE.Vector3(0, 2.4, 0)), bonus > 300 ? 'clean hack' : 'hacked');
    this.hitstop(60); this.shake(0.15);
    if (T.id === 'F1' && this.finalStage === 0) {
      this.finalStage = 1; this.updateHud();
      ui.hud.toast('One more layer. A logic lock.'); audio.chime(659);
      this.prompt('<kbd>E</kbd> again for the second lock', 3500);
      return;
    }
    T.solved = true; this.drawScreen(T, 'open');
    this.onSolved(T);
    this.updateHud();
  }

  onSolved(T) {
    const P = this.player;
    audio.powerUp();
    if (this.chapter === 0) {
      const k = +T.id[1] - 1;
      this.lamps.filter(L => L.group === 'A' + k).forEach((L, i) => setTimeout(() => { L.want = 1; L.flick = 0.6; audio.clank(0.5); }, 300 + i * 160));
      this.rowLights[k].userData.want = 1;
      this.cables.find(c => c.term === T.id).mat.uniforms.uOn.value = 1;
      P.charge = Math.min(1, P.charge + 0.25);
      const n = this.terms.filter(x => x.ch === 0 && x.solved).length;
      ui.hud.alert(`Power ${n} / 3`, false, 1600);
      if (n === 3) {
        this.leaving = true;
        setTimeout(() => { this.setDoor(this.greatDoor, true); audio.thud(); audio.hiss(0.3); this.shake(0.4); }, 900);
        ui.hud.obj('Through the great door');
        this.spark.goTo(new THREE.Vector3(0, 3, -48));
      } else ui.hud.obj(`Restore power: ${n} / 3 junctions`);
    } else if (this.chapter === 1) {
      const k = +T.id[1] - 1;
      setTimeout(() => { this.setDoor(this.gates[k], true); audio.thud(); audio.hiss(0.3); this.shake(0.25); }, 500);
      ui.hud.alert(k === 2 ? 'Last gate open' : `Gate ${k + 1} open`, false, 1600);
      this.checkpoint = { pos: new THREE.Vector3(0, 0, [-102, -140, -176][k]), yaw: 0 };
      if (k === 2) { ui.hud.obj('Into the drawing office'); this.leaving = true; }
      else ui.hud.obj(`Open the security gates: ${k + 1} / 3`);
    } else if (T.id === 'F1') {
      this.finalStage = 2;
      this.reveal();
    }
  }

  scan() {
    const P = this.player;
    P.scanCd = 2.4;
    this.scanT = 0; this.scanFrom = P.pos.clone();
    this.ring.position.set(P.pos.x, P.pos.y + 0.06, P.pos.z); this.ring.visible = true;
    audio.scan();
    if (this.chapter === 0 && !this.scanned) {
      this.scanned = true;
      setTimeout(() => { ui.hud.obj('Restore power: 0 / 3 junctions'); this.prompt('Walk up to a lit junction and press <kbd>E</kbd> to hack it', 6000); }, 900);
    }
  }
  scanUpdate(dt) {
    if (this.scanT === undefined || this.scanT === null) return;
    this.scanT += dt;
    const R = this.scanT * 34, u = this.ring.material.uniforms;
    u.uR.value = R; u.uK.value = clamp(1.6 - this.scanT, 0, 1);
    for (const T of this.terms) if (T.ch === this.chapter && T.pos.distanceTo(this.scanFrom) < R) T.revealed = Math.max(T.revealed, 8);
    for (const c of this.cables) { const T = this.terms.find(x => x.id === c.term); if (T.revealed > 1) c.mat.uniforms.uReveal.value = 1; }
    for (const l of this.logs) if (l.g.visible && l.g.position.distanceTo(this.scanFrom) < R) l.ping = 4;
    if (this.scanT > 1.6) { this.ring.visible = false; this.scanT = null; }
  }

  termsUpdate(dt, t) {
    for (const T of this.terms) {
      if (T.ch !== this.chapter) { T.scr.material.color.setScalar(0.08); T.marker.material.opacity = 0; continue; }
      if (this.chapter === 0) T.revealed = Math.max(this.scanned ? 0.6 : 0, T.revealed - dt);
      else T.revealed = Math.max(0.6, T.revealed - dt);
      const on = T.solved ? 1 : clamp(T.revealed, 0, 1);
      T.scr.material.color.setScalar(0.08 + on * 1.4);
      T.marker.material.opacity = T.solved ? 0 : on * (0.35 + 0.25 * Math.sin(t * 4));
    }
    for (const c of this.cables) {
      const T = this.terms.find(x => x.id === c.term);
      c.mat.uniforms.uReveal.value = damp(c.mat.uniforms.uReveal.value, T.revealed > 1 ? 1 : this.scanned ? 0.25 : 0, 3, dt);
    }
    // logs
    const P = this.player;
    for (const l of this.logs) {
      if (!l.g.visible) continue;
      if (P.pos.distanceTo(l.g.position) < 1.6) {
        l.taken = true; l.g.visible = false;
        this.addScore(500, tmp.copy(l.g.position).add(new THREE.Vector3(0, 1.4, 0)), 'memory');
        ui.hud.toast(l.text, 6500); audio.chime(880);
      }
    }
  }

  // ---------- movement ----------
  groundAt(x, z, y) {
    let g = 0;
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
      let dx = p.x - nx, dz = p.z - nz; const d2 = dx * dx + dz * dz;
      if (d2 >= R_PLAYER * R_PLAYER) continue;
      if (d2 < 1e-8) { // inside: leave by the nearest face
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
    const sub = 2;
    for (let s = 0; s < sub; s++) {
      const h = dt / sub;
      P.pos.x += P.vel.x * h; P.pos.z += P.vel.z * h;
      this.pushOut(P.pos);
    }
    P.pos.x = clamp(P.pos.x, -27, 27); P.pos.z = clamp(P.pos.z, -239.5, 41);
    // conveyors carry you
    for (const B of this.belts) if (!P.air && Math.abs(P.pos.z - B.z) < 1.3 && P.pos.x < 18.5 && P.pos.y > 0.3 && P.pos.y < 0.6) P.pos.x += B.dir * B.speed * dt;
    const g = this.groundAt(P.pos.x, P.pos.z, P.pos.y);
    if (P.air || P.pos.y > g + 0.05) {
      P.air = true; P.vy -= 17 * dt; P.pos.y += P.vy * dt;
      if (P.pos.y <= g) { P.pos.y = g; P.air = false; P.vy = 0; if (this.state === 'play') { audio.step(); this.fx.emit(P.pos, 6, 1.4, 0.4, 0.4, new THREE.Color('#a89c8a')); } }
    } else { P.pos.y = damp(P.pos.y, g, 30, dt); P.vy = 0; }
    const sp = Math.hypot(P.vel.x, P.vel.z);
    if (sp > 0.4 && !this.hacking) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 12, dt);
    else if (this.hacking) P.yaw = angleDamp(P.yaw, Math.atan2(this.hacking.pos.x - this.hacking.at.x, this.hacking.pos.z - this.hacking.at.z), 10, dt);
    P.obj.position.copy(P.pos); P.obj.rotation.y = P.yaw;
    // animation
    if (P.air && P.vy > 0) this.playAnim('Jump', 0.1);
    else if (!P.air) this.playAnim(sp > 3.6 ? 'Run' : sp > 0.5 ? 'Walk' : 'Idle');
    const a = P.actions[P.anim]; if (a && P.anim !== 'Jump') a.timeScale = P.anim === 'Walk' ? clamp(sp / 2.4, 0.6, 1.4) : P.anim === 'Run' ? clamp(sp / 5.2, 0.8, 1.3) : 1;
    // footsteps
    P._step = (P._step || 0) + sp * dt;
    if (P._step > 1.6 && !P.air) { P._step = 0; if (P.cloak < 0.5) audio.step(); }
    // cloak look: dark glass with a warm edge
    const ck = P.cloak;
    P.mats.forEach(m => {
      m.transparent = ck > 0.02; m.opacity = lerp(m.userData.baseOpacity ?? 1, 0.28, ck); m.depthWrite = ck < 0.5;
      m.emissive.copy(m.userData.baseEm).lerp(CLOAK_EDGE, ck * (0.6 + 0.4 * Math.sin(t * 9)));
    });
    // charge visual: dim the bulbs inside the frame at low power
    if (this.state === 'play') {
      ui.hud.vital(P.charge, P.charge < 1 ? 'Charge · low' : 'Charge');
      if (this.chapter > 0) {
        const det = Math.max(0, ...this.sentries.filter(s => s.def.ch === this.chapter).map(s => s.det));
        ui.hud.meter2(det, det > 0.3 ? 'Seen' : 'Hidden');
      } else ui.hud.meter2(null);
      this.chapterLogic(dt, t);
    }
  }

  chapterLogic(dt, t) {
    const P = this.player;
    // the light points at the next thing to do
    let goal = null;
    if (this.leaving) goal = null;
    else if (this.chapter < 2) {
      const open = this.terms.filter(T => T.ch === this.chapter && !T.solved && (this.chapter > 0 || T.revealed > 0.3));
      if (open.length) { const T = open.reduce((a, b) => (a.at.distanceTo(P.pos) < b.at.distanceTo(P.pos) ? a : b)); goal = T.at.clone().add(new THREE.Vector3(0, 2.6, 0)); }
    } else if (!this.revealDone) {
      if (P.pos.y < 5) goal = new THREE.Vector3(P.pos.x < 0 ? -19 : 19, 3 + clamp((-184 - P.pos.z) / 22, 0, 1) * 6, clamp(P.pos.z - 4, -206, -184));
      else goal = this.terms.find(T => T.id === 'F1').at.clone().add(new THREE.Vector3(0, 2.4, 0));
    } else goal = new THREE.Vector3(0, 9.5, -236);
    if (goal) this.spark.goTo(goal);

    if (this.chapter === 0) {
      if (this.leaving && P.pos.z < -46) { this.leaving = false; this.complete(1); }
    } else if (this.chapter === 1) {
      if (this.leaving && P.pos.z < -177) { this.leaving = false; this.complete(2); }
      if (this.leaving) this.spark.goTo(new THREE.Vector3(0, 3, -180));
    } else {
      if (!this.reached && P.pos.y > 5.5) { this.reached = true; ui.hud.obj('Open the archive lock'); audio.chime(523); }
      if (this.state === 'play' && this.revealDone && P.pos.z < -237.5 && Math.abs(P.pos.x) < 9) this.finish();
    }
    // presses
    for (const pr of this.presses) {
      const bottom = pr.y - 1.3;
      if (Math.abs(P.pos.x) < 3.5 && Math.abs(P.pos.z - pr.z) < 1.8 && bottom < P.pos.y + 1.75 && pr.slam) return this.caught('crushed');
    }
  }

  // ---------- machines ----------
  machines(dt, t) {
    for (const pr of this.presses) {
      const T = 3.6, ph = ((t + pr.off) % T + T) % T;
      let y = 4.8, warn = 0;
      if (ph < 1.6) y = 4.8;
      else if (ph < 2.2) { y = 4.8; warn = Math.sin((ph - 1.6) * 30) > 0 ? 1 : 0.2; }
      else if (ph < 2.38) y = lerp(4.8, 1.45, (ph - 2.2) / 0.18);
      else if (ph < 2.9) y = 1.45;
      else y = lerp(1.45, 4.8, (ph - 2.9) / 0.7);
      const slam = ph >= 2.26 && ph < 2.9;
      if (slam && !pr.slam && Math.abs(this.player.pos.z - pr.z) < 30 && this.chapter === 1) { audio.thud(); audio.hiss(0.12); if (Math.abs(this.player.pos.z - pr.z) < 10) this.shake(0.12); }
      pr.slam = slam; pr.y = y;
      pr.head.position.set(0, y, pr.z);
      pr.warn.material.opacity = warn * 0.9;
      pr.mark.material.color.set('#ff5d47').multiplyScalar(0.05 + warn * 0.4 + (slam ? 0.3 : 0));
    }
    for (const B of this.belts) {
      B.t.offset.x -= B.dir * B.speed * dt / 2;
      for (const c of B.crates) {
        c.x += B.dir * B.speed * dt;
        if (c.x > 18) c.x -= 45; if (c.x < -27) c.x += 45;
        c.m.position.set(c.x, 0.42 + 0.55, B.z);
        c.col.x0 = c.x - 0.7; c.col.x1 = c.x + 0.7;
        c.m.visible = true;
      }
    }
    // the ladle pours now and then
    const pp = (t % 11) / 11;
    const pouring = pp > 0.72 && pp < 0.9;
    this.ladle.rotation.z = lerp(this.ladle.rotation.z, pouring ? -0.55 : 0, 1 - Math.exp(-3 * dt));
    this.pour.visible = pouring && this.ladle.rotation.z < -0.35;
    if (this.pour.visible && Math.random() < dt * 30) this.fx.emit(new THREE.Vector3(22.5, 1.3, -150), 3, 5, 0.6, 0.35, new THREE.Color('#ffb040'), 1, new THREE.Vector3(0, 4, 0));
    this.moltenLight.intensity = (this.hi ? 60 : 40) * (0.85 + 0.15 * Math.sin(t * 3.1) * Math.sin(t * 1.7)) * (this.pour.visible ? 1.3 : 1);
  }

  setDoor(d, open, instant) {
    d.open = open;
    if (instant) { d.k = open ? 1 : 0; d.m.position.y = d.y0 + d.rise * d.k; d.col.on = !open; }
  }
  doorsUpdate(dt) {
    for (const d of this.doors) {
      const want = d.open ? 1 : 0;
      if (Math.abs(d.k - want) < 1e-3) continue;
      d.k = clamp(d.k + Math.sign(want - d.k) * dt / 2.4, 0, 1);
      const e = d.k * d.k * (3 - 2 * d.k);
      d.m.position.y = d.y0 + d.rise * e;
      d.col.on = d.k < 0.45;
      if (Math.random() < dt * 6) this.shake(0.02);
    }
  }

  applyLamp(L) {
    setLamp(L.l, L.k);
    L.p.material.opacity = L.k;
  }
  lampsUpdate(dt, t) {
    for (const L of this.lamps) {
      let k = damp(L.k, L.want, 5, dt);
      if (L.flick > 0) { L.flick -= dt; k *= Math.random() < 0.5 ? 0.2 : 1; }
      L.k = k; this.applyLamp(L);
    }
    const lit = this.lamps.filter(L => L.group.startsWith('A')).reduce((s, L) => s + L.k, 0) / 18;
    this.hemi.intensity = this.baseHemi + (this.chapter === 0 ? lit * 0.35 : 0.2);
    this.rowLights.forEach(l => { l.intensity = damp(l.intensity, this.hi && l.userData.want && this.chapter === 0 ? 70 : 0, 3, dt); });
  }

  // ---------- sentries ----------
  resetSentry(s) {
    const on = s.def.ch === this.chapter;
    s.obj.visible = on; s.fan.visible = on; s.eye.visible = on;
    s.pos.copy(s.path[0]); s.i = 1; s.dir = 1; s.wait = 0; s.det = 0;
    const n = s.path[1]; s.yaw = Math.atan2(-(n.x - s.pos.x), -(n.z - s.pos.z));
    this.placeSentry(s);
  }
  placeSentry(s) {
    s.obj.position.copy(s.pos); s.obj.rotation.y = s.yaw;
    s.fan.position.set(s.pos.x, s.pos.y + 0.05, s.pos.z); s.fan.rotation.y = s.yaw;
    s.eye.position.set(s.pos.x - Math.sin(s.yaw) * 0.35, 2.05, s.pos.z - Math.cos(s.yaw) * 0.35);
  }
  sightBlocked(a, b) {
    const dx = b.x - a.x, dz = b.z - a.z;
    for (const c of this.cols) {
      if (!c.on || c.y1 < 1.3 || c.y0 > 1.3) continue;
      let t0 = 0, t1 = 1, ok = true;
      for (const [p, d, lo, hi] of [[a.x, dx, c.x0, c.x1], [a.z, dz, c.z0, c.z1]]) {
        if (Math.abs(d) < 1e-6) { if (p < lo || p > hi) { ok = false; break; } }
        else { let u0 = (lo - p) / d, u1 = (hi - p) / d; if (u0 > u1) [u0, u1] = [u1, u0]; t0 = Math.max(t0, u0); t1 = Math.min(t1, u1); if (t0 > t1) { ok = false; break; } }
      }
      if (ok && t1 > 0.02 && t0 < 0.98) return true;
    }
    return false;
  }
  sentriesUpdate(dt, t) {
    const P = this.player;
    for (const s of this.sentries) {
      if (s.def.ch !== this.chapter) continue;
      s.mixer?.update(dt * (s.look > 0.5 ? 0.3 : 1));
      const active = this.state === 'play';
      // can it see me?
      let seen = false, d = 99;
      if (active) {
        tmp.subVectors(P.pos, s.pos); tmp.y = 0; d = tmp.length();
        const fa = Math.atan2(-tmp.x, -tmp.z);
        let da = Math.abs(((fa - s.yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI);
        const sameLevel = Math.abs(P.pos.y - s.pos.y) < 3;
        if (sameLevel && ((d < 13 && da < 0.5) || d < 2.2) && !this.sightBlocked(s.pos, P.pos)) seen = true;
      }
      if (seen) {
        const moving = Math.hypot(P.vel.x, P.vel.z) > 3.5 ? 1.3 : 1;
        const rate = (1.3 - d / 13 * 0.85) * (P.cloak > 0.6 ? 0.1 : 1) * moving * (this.hacking ? 1.15 : 1) * 0.66;
        s.det = clamp(s.det + rate * dt, 0, 1);
      } else s.det = clamp(s.det - 0.35 * dt, 0, 1);
      s.look = s.det > 0.28 ? 1 : 0;
      if (s.det >= 1 && this.state === 'play') { this.caught('seen'); continue; }
      if (s.look) {
        // stop and turn to stare
        s.yaw = angleDamp(s.yaw, Math.atan2(-(P.pos.x - s.pos.x), -(P.pos.z - s.pos.z)), 2.6, dt);
        if (!s._q) { s._q = true; audio.beep(660); }
      } else {
        s._q = false;
        if (s.wait > 0) { s.wait -= dt; }
        else {
          const tgt = s.path[s.i];
          tmp.subVectors(tgt, s.pos); tmp.y = 0; const dd = tmp.length();
          if (dd < 0.15) {
            s.wait = 1.1;
            if (s.def.loop) s.i = (s.i + 1) % s.path.length;
            else { if (s.i + s.dir >= s.path.length || s.i + s.dir < 0) s.dir *= -1; s.i += s.dir; }
          } else {
            const want = Math.atan2(-tmp.x, -tmp.z);
            s.yaw = angleDamp(s.yaw, want, 4, dt);
            const facing = Math.cos(want - s.yaw);
            if (facing > 0.7) s.pos.addScaledVector(tmp.normalize(), Math.min(dd, s.speed * dt));
          }
        }
      }
      if (s.walk) s.walk.timeScale = s.look || s.wait > 0 ? 0.15 : 1;
      this.placeSentry(s);
      const u = s.fan.material.uniforms;
      u.uC.value.set('#ffd27a').lerp(ALARM, s.det);
      u.uK.value = 0.2 + s.det * 0.45;
      s.eye.material.color.copy(u.uC.value);
      s.eye.material.opacity = 0.7 + 0.3 * Math.sin(t * (4 + s.det * 20));
    }
  }

  async caught(why) {
    if (this.state !== 'play') return;
    this.state = 'cine';
    hack.abort(); this.hacking = null;
    this.caughtN++; this.chCaught++;
    this.breakCombo();
    this.score = Math.max(0, this.score - 250); this.hudScore();
    this.engine.grade.uniforms.uHurt.value = 0.8;
    this.shake(0.6); this.hitstop(140);
    if (why === 'crushed') { audio.clank(1.2); audio.hurt(); ui.hud.alert('Crushed', true, 1400); }
    else { audio.alert(); ui.hud.alert('Spotted', true, 1400); }
    await new Promise(r => setTimeout(r, 900));
    await ui.fade(true);
    const P = this.player;
    P.pos.copy(this.checkpoint.pos); P.pos.y = this.groundAt(P.pos.x, P.pos.z, 1); P.vel.set(0, 0, 0); P.vy = 0; P.air = false; P.yaw = this.checkpoint.yaw; this.camYaw = this.checkpoint.yaw;
    this.sentries.forEach(s => this.resetSentry(s));
    this.camera.position.copy(P.pos).add(new THREE.Vector3(Math.sin(this.camYaw) * 4.6, 2.4, Math.cos(this.camYaw) * 4.6));
    ui.hud.toast(why === 'crushed' ? 'Rebooted. Wait for the press to rise, then dash.' : 'Rebooted at the last gate. Cloak when a fan turns your way.', 4000);
    this.state = 'play';
    ui.fade(false);
  }

  // ---------- the reveal ----------
  async reveal() {
    this.state = 'reveal';
    const P = this.player;
    ui.hud.prompt(null); ui.cine(true);
    ui.hud.obj('');
    audio.swell();
    // the room goes quiet, the drawings come up
    this.lamps.forEach(L => { if (L.group === 'C') L.want = 0.15; });
    const wait = ms => new Promise(r => setTimeout(r, ms));
    this.revealCam = 0;
    await wait(1200);
    for (let i = 0; i < this.boards.length; i++) { this.boards[i].userData.want = 1; audio.clank(0.35); await wait(260); }
    ui.hud.toast('Drawings of me. By hand, in pencil.', 3000); await wait(3000);
    for (let i = 0; i < this.makers.length; i++) { this.makers[i].obj.visible = true; this.makers[i].obj.userData.want = 1; audio.chime(440 + i * 110); await wait(700); }
    ui.hud.toast('Names in the margins. Mira. Sami. R.', 3200); await wait(3200);
    ui.hud.toast('They were people. People built me.', 3400); this.playAnim('Yes'); await wait(3400);
    this.revealDone = true; this.updateHud();
    // the shutter rises on the morning
    this.sky.visible = true; this.city.visible = true;
    this.setDoor(this.backShutter, true); audio.thud(); audio.hiss(0.35);
    this.dawnUp = true;
    await wait(1400);
    ui.cine(false);
    ui.hud.obj('Walk into the light');
    this.state = 'play';
  }

  async finish() {
    this.state = 'walkout';
    ui.cine(true); ui.hud.prompt(null);
    const ghost = this.caughtN === 0;
    this.addScore(ghost ? 2500 : 1500, this.player.pos, ghost ? 'never seen' : 'free');
    audio.swell();
    this.player.vel.set(0, 0, -2.2);
    await new Promise(r => setTimeout(r, 2600));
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

  // ---------- camera ----------
  updateCamera(dt, t) {
    const P = this.player;
    // reveal: look at the boards and the people
    if (this.state === 'reveal') {
      this.revealCam = Math.min(1, (this.revealCam || 0) + dt * 0.25);
      const e = this.revealCam * this.revealCam * (3 - 2 * this.revealCam);
      const want = tmp.set(lerp(P.pos.x + 3, -1, e), lerp(P.pos.y + 2.4, 9.2, e), lerp(P.pos.z + 4, -214, e));
      this.camera.position.lerp(want, 1 - Math.exp(-3 * dt));
      this.camLook.lerp(tmp2.set(-6, 8.4, -232), 1 - Math.exp(-2 * dt));
      this.camera.lookAt(this.camLook);
      this.revealFx(dt);
      return;
    }
    if (this.dawnUp || this.revealDone) this.revealFx(dt);
    const dist = this.camDist + (P.cloak > 0.5 ? 0.6 : 0) + (this.state === 'walkout' ? 3 : 0) + (this.hacking ? -1.4 : 0);
    const pitch = 0.3 + this.camPitch;
    const look = tmp2.copy(P.pos).add(new THREE.Vector3(0, 1.55, 0));
    if (this.hacking) look.lerp(this.hacking.pos.clone().add(new THREE.Vector3(0, 1.4, 0)), 0.35);
    const off = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch));
    // pull in so walls never come between the camera and the robot
    let k = 1;
    for (let i = 1; i <= 12; i++) {
      const f = i / 12; const p = tmp.copy(look).addScaledVector(off, dist * f);
      if (p.y > 17.5 || this.colliderAt(p)) { k = Math.max(0.25, (i - 1.5) / 12); break; }
    }
    const want = tmp.copy(look).addScaledVector(off, dist * k);
    this.camera.position.lerp(want, 1 - Math.exp(-10 * dt));
    const fwd = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    this.camLook.lerp(look.clone().addScaledVector(fwd, 1.2), 1 - Math.exp(-12 * dt));
    this.camera.lookAt(this.camLook);
    const fov = 60 + clamp(Math.hypot(P.vel.x, P.vel.z) - 6, 0, 9) * 0.9;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 5, dt); this.camera.updateProjectionMatrix(); }
  }
  colliderAt(p) {
    for (const c of this.cols) if (c.on && c.y1 > 1.2 && p.x > c.x0 - 0.2 && p.x < c.x1 + 0.2 && p.z > c.z0 - 0.2 && p.z < c.z1 + 0.2 && p.y > c.y0 && p.y < c.y1 + 0.2) return true;
    return false;
  }
  revealFx(dt) {
    this.boards.forEach(b => { if (b.userData.want) b.material.color.lerp(cTmp.setScalar(1.15), 1 - Math.exp(-2.5 * dt)); });
    this.makers.forEach(m => { if (m.obj.userData.want) m.obj.userData.mats.forEach(x => { x.userData.fade.value = damp(x.userData.fade.value, 1, 1.4, dt); }); });
    if (this.dawnUp) {
      this.dawn.intensity = damp(this.dawn.intensity, 2.6, 0.8, dt);
      const u = this.dawnShaft.material.uniforms; u.uK.value = damp(u.uK.value, 0.16, 0.8, dt);
      this.scene.fog.color.lerp(DAWN_FOG, 1 - Math.exp(-0.5 * dt));
      this.hemi.intensity = damp(this.hemi.intensity, 0.7, 0.6, dt);
    }
  }
}
