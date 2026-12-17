import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Level } from '../core/level.js';
import { ui, $ } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, monkeyRig, monkeyPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addSway, addNearFade, shared, glowTexture } from '../core/util.js';
import { Motes, Bursts, godRays } from '../world/underwater.js';
import { rockGeometry } from '../world/coral.js';
import { Spark } from '../world/spark.js';

export const meta = {
  id: 'monkey', num: 3, name: 'Monkey', place: 'The Canopy', move: 'Swing', gift: 'Tools',
  text: 'Learn to swing through the roof of the rainforest, crack the nuts nothing else can open, then cross the canopy ahead of a storm.',
  blurb: 'Momentum is everything. So is a good rock.',
  par: 330, scoreFor3: 18000,
  controls: [['W / S', 'Walk · pump the swing'], ['Mouse', 'Look and steer'], ['Space (hold)', 'Jump, grab a vine, let go to fly'], ['Shift', 'Run'], ['Click (hold)', 'Lift the stone, let go to strike'], ['F', 'Shake a palm · hook a vine']],
  grade: { lift: [0.0, 0.015, 0.02], gain: [0.99, 1.03, 0.96], sat: 1.24, contrast: 1.1, vignette: 0.38, warp: 0.0, bloom: [0.5, 0.6, 0.84], exposure: 1.02 },
};

const nz = makeNoise(53);
const G = 24, GH = 22;           // gravity in the air, gravity on a vine
const CHEST = 0.5;               // feet to chest
const UP = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

export function floorH(x, z) {
  let h = nz.fbm(x * 0.03, z * 0.03, 3) * 2.2 + nz.n2(x * 0.12, z * 0.12) * 0.35;
  return h;
}

// ---------- the route through the trees ----------
// Gaps between perches. Short gaps are a jump, mid gaps one vine, long gaps two.
const GAPS1 = [14, 20, 22, 18, 24, 34, 20, 22, 26, 36, 22, 24, 20, 30];
const GAPS3 = [22, 26, 34, 22, 30, 38, 24, 28, 36, 26];
const BRITTLE3 = new Set([3, 5, 7, 9]);
const SNAG3 = new Set([1, 4, 7]);   // gap index whose vine is caught up in the branches

function buildCourse() {
  const R = rng(11);
  const nodes = [];
  const add = (x, z, y, o = {}) => { nodes.push({ i: nodes.length, x, z, y, ...o }); };
  let x = 0, z = 0;
  add(0, 0, 26, { big: true, ch: 0 });
  GAPS1.forEach((g, i) => {
    z -= g; x = clamp(x + (R() - .5) * 18, -16, 16);
    const last = i === GAPS1.length - 1;
    add(last ? 0 : x, z, last ? 27 : 26 + Math.sin(i * 0.9) * 3 + (R() - .5) * 2, { ch: 0, fig: last, big: last });
  });
  const figI = nodes.length - 1;
  x = 0;
  GAPS3.forEach((g, i) => {
    z -= g; x = clamp(x + (R() - .5) * 20, -18, 18);
    const last = i === GAPS3.length - 1;
    add(last ? 0 : x, z, last ? 34 : 28 + i * 0.5 + Math.sin(i * 1.3) * 2.5, { ch: 2, brittle: BRITTLE3.has(i + 1) && !last, top: last, big: last });
  });
  // the connectors
  const vines = [];
  for (let k = 0; k < nodes.length - 1; k++) {
    const a = nodes[k], b = nodes[k + 1];
    const g = Math.hypot(b.x - a.x, b.z - a.z);
    const ch = k < figI ? 0 : 2;
    const top = Math.max(a.y, b.y);
    // ropes hang to just under the lower of the two perches, so an uphill gap can still be caught from a jump
    const low = Math.min(a.y, b.y) - 0.8;
    const at = (f, L, h) => vines.push({ gap: k, ch, A: new THREE.Vector3(lerp(a.x, b.x, f), top + h, lerp(a.z, b.z, f)), L: Math.max(L, top + h - low), snag: ch === 2 && SNAG3.has(k - figI) && f > 0.3 && f < 0.7 });
    if (g <= 15) at(0.5, 9.5, 9.5);
    else if (g <= 28) at(0.5, 10.5, 10);
    else { at(0.36, 9.5, 9.6); at(0.68, 9.5, 9.6); }
  }
  return { nodes, vines, figI };
}

export class Canopy extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = meta.grade; this.ambience = 'jungle'; this.musicRoot = 104; }

  async build(progress = () => {}) {
    this.nearU = { value: 2 }; // leaves and bark between you and the camera dissolve
    const hi = this.engine.quality === 'high';
    this.hi = hi;
    const S = this.scene;
    S.fog = new THREE.Fog('#a9c7a8', 40, 330);
    S.background = new THREE.Color('#a9c7a8');
    const C = this.course = buildCourse();
    this.nodes = C.nodes;
    const R = rng(7);

    this.sky = skyDome(); S.add(this.sky);
    this.hemi = new THREE.HemisphereLight('#e9f4d8', '#3a4a2a', 1.15); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff1d2', 2.6); S.add(this.sun); S.add(this.sun.target);
    this.sunDir = new THREE.Vector3(0.35, 0.82, 0.45).normalize();
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -24; c.right = 24; c.top = 24; c.bottom = -24; c.near = 1; c.far = 160; this.sun.shadow.bias = -0.0005;
    }

    // forest floor
    const fg = new THREE.PlaneGeometry(320, 760, hi ? 120 : 64, hi ? 280 : 150); fg.rotateX(-Math.PI / 2); fg.translate(0, 0, -310);
    const fp = fg.attributes.position, fcol = new Float32Array(fp.count * 3), c = new THREE.Color();
    for (let i = 0; i < fp.count; i++) {
      const x = fp.getX(i), z = fp.getZ(i), y = floorH(x, z); fp.setY(i, y);
      c.set('#3b4a26').lerp(new THREE.Color('#6a5434'), clamp(nz.n2(x * 0.05, z * 0.05) * 0.6 + 0.4, 0, 1) * 0.7).multiplyScalar(0.8 + y * 0.08);
      fcol.set([c.r, c.g, c.b], i * 3);
    }
    fg.setAttribute('color', new THREE.BufferAttribute(fcol, 3)); fg.computeVertexNormals();
    const floor = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })); floor.receiveShadow = true; S.add(floor);
    progress(0.15);

    // materials
    const bark = addNearFade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), this.nearU);
    const leafMat = addNearFade(addRim(addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }), 0.18, 0.7, 0.5), '#e9ffb8', 0.25), this.nearU);

    // trees: one trunk per perch, plus a forest around and below the route
    const trunkGeo = trunkGeometry();
    const trunks = [], crowns = [];
    this.trunks = [];
    const plat = this.platforms = [];
    const nodeTree = (n, k) => {
      const prev = this.nodes[k - 1], next = this.nodes[k + 1];
      const dirN = next ? tmp.set(next.x - n.x, 0, next.z - n.z).normalize().clone() : new THREE.Vector3(0, 0, -1);
      const dirP = prev ? new THREE.Vector3(prev.x - n.x, 0, prev.z - n.z).normalize() : dirN.clone().negate();
      const side = new THREE.Vector3(-dirN.z, 0, dirN.x).multiplyScalar(k % 2 ? 1 : -1);
      const r = n.big ? 2.6 : 1.3 + R() * 0.5;
      const off = r + 1.7;
      const tx = n.x + side.x * off, tz = n.z + side.z * off;
      trunks.push({ x: tx, z: tz, y0: floorH(tx, tz) - 1, h: n.y + (n.big ? 20 : 13) - floorH(tx, tz), r, col: n.brittle ? '#7d6e5e' : null });
      this.trunks.push({ x: tx, z: tz, r: r + 0.2 });
      const len = n.big ? 7 : 4.6;
      const P = new THREE.Vector3(n.x, n.y, n.z);
      plat.push({ a: P.clone().addScaledVector(dirP, len), b: P.clone(), hw: n.big ? 2.2 : 1.25, node: k, brittle: !!n.brittle, alive: true });
      plat.push({ a: P.clone(), b: P.clone().addScaledVector(dirN, len), hw: n.big ? 2.2 : 1.25, node: k, brittle: !!n.brittle, alive: true });
      if (n.big) { // a wide crossing bough so the big trees read as a place to stand
        plat.push({ a: P.clone(), b: P.clone().addScaledVector(side, -6.5), hw: 1.6, node: k, alive: true });
      }
      // crown above the perch
      const cy = n.y + (n.big ? 17 : 11);
      const nc = n.big ? 16 : 8;
      for (let j = 0; j < nc; j++) {
        const a = R() * 6.28, rr = (n.big ? 9 : 5.5) * Math.sqrt(R());
        crowns.push({ x: tx + Math.cos(a) * rr, y: cy + (R() - .3) * 4, z: tz + Math.sin(a) * rr, s: (n.big ? 4.6 : 3.4) * (0.7 + R() * 0.6) });
      }
      // leaf tufts at the bough tips
      // kept to the side so they never sit in the line of a jump
      [dirP, dirN].forEach(d => crowns.push({ x: n.x + d.x * len * 0.7 - side.x * 2.2, y: n.y - 0.4, z: n.z + d.z * len * 0.7 - side.z * 2.2, s: 1.1 + R() * 0.4 }));
    };
    this.nodes.forEach(nodeTree);
    // the surrounding forest
    const lane = (x, z) => {
      let best = 1e9; const N = this.nodes;
      for (let k = 0; k < N.length - 1; k++) {
        const a = N[k], b = N[k + 1], dx = b.x - a.x, dz = b.z - a.z;
        const u = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1);
        best = Math.min(best, Math.hypot(a.x + dx * u - x, a.z + dz * u - z));
      }
      return best;
    };
    const nForest = hi ? 260 : 150;
    const figN = this.nodes[C.figI];
    for (let i = 0; i < nForest; i++) {
      const x = (R() - .5) * 300, z = 40 - R() * 720;
      const d = lane(x, z);
      if (d < 11 || Math.hypot(x - figN.x, z - (figN.z - 24)) < 38) continue;
      const tall = d > 30 ? 22 + R() * 22 : 8 + R() * 10;   // lower layer under the route, tall walls further out
      const r = 0.9 + R() * 1.4;
      trunks.push({ x, z, y0: floorH(x, z) - 1, h: tall + 6, r });
      const n = 4 + (R() * 5 | 0);
      for (let j = 0; j < n; j++) { const a = R() * 6.28, rr = 5 * Math.sqrt(R()); crowns.push({ x: x + Math.cos(a) * rr, y: tall + 2 + (R() - .3) * 4, z: z + Math.sin(a) * rr, s: 3 + R() * 3 }); }
    }
    // trunks
    const tim = new THREE.InstancedMesh(trunkGeo, bark, trunks.length), o = new THREE.Object3D();
    trunks.forEach((t, i) => {
      o.position.set(t.x, t.y0, t.z); o.rotation.set(0, R() * 6.28, 0); o.scale.set(t.r, t.h, t.r); o.updateMatrix(); tim.setMatrixAt(i, o.matrix);
      tim.setColorAt(i, new THREE.Color(t.col ? '#d9cfc2' : '#f2e8dc').offsetHSL(0, 0, (R() - .5) * 0.08));
    });
    tim.castShadow = hi; tim.receiveShadow = true; S.add(tim);
    // crowns
    const leafGeo = leafClump();
    const cim = new THREE.InstancedMesh(leafGeo, leafMat, crowns.length);
    crowns.forEach((q, i) => {
      o.position.set(q.x, q.y, q.z); o.rotation.set(R() * 0.4, R() * 6.28, R() * 0.4); o.scale.set(q.s, q.s * (0.6 + R() * 0.25), q.s); o.updateMatrix(); cim.setMatrixAt(i, o.matrix);
      cim.setColorAt(i, new THREE.Color().setHSL(0.24 + R() * 0.08, 0.5 + R() * 0.15, 0.32 + R() * 0.1));
    });
    cim.castShadow = hi; cim.receiveShadow = hi; S.add(cim);
    progress(0.35);

    // boughs you stand on
    const boughGeo = new THREE.CylinderGeometry(0.62, 0.8, 1, 14, 1, true); boughGeo.rotateX(Math.PI / 2); boughGeo.translate(0, 0, 0.5);
    const bp = boughGeo.attributes.position, bcol = new Float32Array(bp.count * 3), bc = new THREE.Color();
    for (let i = 0; i < bp.count; i++) { const a = Math.atan2(bp.getY(i), bp.getX(i)); bc.set('#7a6350').lerp(new THREE.Color('#9a8266'), clamp(0.5 + Math.sin(a * 7 + bp.getZ(i) * 9) * 0.3, 0, 1)); if (bp.getY(i) > 0.55) bc.lerp(new THREE.Color('#6d8a3e'), 0.4); bcol.set([bc.r, bc.g, bc.b], i * 3); }
    boughGeo.setAttribute('color', new THREE.BufferAttribute(bcol, 3));
    const bim = new THREE.InstancedMesh(boughGeo, bark, plat.length);
    plat.forEach((p, i) => {
      const d = tmp.copy(p.b).sub(p.a); const L = d.length();
      o.position.copy(p.a).y -= 0.62; o.lookAt(tmp2.copy(p.b).setY(p.b.y - 0.62)); o.scale.set(p.hw / 1.25 * (p.hw > 2 ? 1.1 : 1), p.hw > 2 ? 1.1 : 1, L + 0.6);
      o.position.addScaledVector(d.normalize(), -0.3);
      o.updateMatrix(); bim.setMatrixAt(i, o.matrix);
      bim.setColorAt(i, new THREE.Color(p.brittle ? '#d8cbb8' : '#ffffff'));
      p.mesh = i; p.mat = o.matrix.clone();
    });
    bim.castShadow = hi; bim.receiveShadow = true; S.add(bim);
    this.boughs = bim;
    // moss on top so the walking line reads from above
    const mossGeo = new THREE.BoxGeometry(1, 0.08, 1); mossGeo.translate(0, 0, 0.5);
    const mim = new THREE.InstancedMesh(mossGeo, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1 }), plat.length);
    plat.forEach((p, i) => {
      const d = tmp.copy(p.b).sub(p.a); o.position.copy(p.a).y += 0.01; o.lookAt(tmp2.copy(p.b).setY(p.b.y + 0.01)); o.scale.set(p.hw * 0.4, 1, d.length()); o.updateMatrix(); mim.setMatrixAt(i, o.matrix);
      mim.setColorAt(i, new THREE.Color(p.brittle ? '#a3957a' : '#5f7a38')); p.mossMat = o.matrix.clone();
    });
    mim.receiveShadow = true; S.add(mim); this.moss = mim;
    progress(0.45);

    // hanging decor vines that are only scenery
    const dvg = new THREE.CylinderGeometry(0.05, 0.05, 1, 4, 1, true); dvg.translate(0, -0.5, 0);
    const dvm = addNearFade(addSway(new THREE.MeshStandardMaterial({ color: '#4d6a2c', roughness: 0.9 }), 0.25, 0.8, 0.3), this.nearU);
    const nd = hi ? 260 : 140;
    const dvi = new THREE.InstancedMesh(dvg, dvm, nd);
    for (let i = 0; i < nd; i++) {
      const q = crowns[(R() * crowns.length) | 0];
      o.position.set(q.x + (R() - .5) * q.s, q.y - q.s * 0.3, q.z + (R() - .5) * q.s); o.rotation.set(0, 0, 0); o.scale.set(1, 4 + R() * 12, 1); o.updateMatrix(); dvi.setMatrixAt(i, o.matrix);
    }
    S.add(dvi);

    // swing vines
    this.vines = C.vines.map((v, i) => {
      const rope = new Rope(14, v.A, v.snag ? 2.2 : v.L, hi);
      S.add(rope.mesh);
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.7, 7, 5), leafMat); leaf.position.copy(v.A).y += 0.4; leaf.scale.set(1.6, 0.8, 1.6); S.add(leaf);
      return { ...v, i, rope, len: v.snag ? 2.2 : v.L, out: !v.snag };
    });
    progress(0.55);

    // ferns and roots on the floor
    const fern = fernGeometry();
    const fernMat = addNearFade(addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), 0.08, 1.2, 0.6), this.nearU);
    const nf = hi ? 900 : 420;
    const fim = new THREE.InstancedMesh(fern, fernMat, nf);
    let k = 0;
    for (let i = 0; i < nf * 2 && k < nf; i++) {
      const near = i % 2 === 0;
      const x = near ? (R() - .5) * 90 : (R() - .5) * 300, z = near ? -335 - (R() - .3) * 70 : 40 - R() * 720;
      const dc = Math.hypot(x - this.nodes[C.figI].x, z - (this.nodes[C.figI].z - 24));
      if (dc < 13) continue; // keep the clearing open so the camera can see the work
      o.position.set(x, floorH(x, z), z); o.rotation.set(0, R() * 6.28, 0); o.scale.setScalar(dc < 22 ? 0.5 + R() * 0.6 : 0.8 + R() * 1.4); o.updateMatrix(); fim.setMatrixAt(k, o.matrix);
      fim.setColorAt(k, new THREE.Color().setHSL(0.25 + R() * 0.06, 0.45, 0.28 + R() * 0.12)); k++;
    }
    fim.count = k; fim.receiveShadow = true; S.add(fim);

    // the clearing where the nuts are
    this.buildClearing(R, hi);
    progress(0.65);

    // the monkey
    const M = await instance('macaco_prego', { length: 1.45, roughness: 0.75, sheen: 0.6, clearcoat: 0.1, material: m => addRim(m, '#fff3dc', 0.4) });
    const rig = autoRig(M.root, monkeyRig);
    M.root.traverse(q => { if (q.isMesh) q.castShadow = true; });
    S.add(M.obj);
    M.obj.updateMatrixWorld(true);
    const footOff = -new THREE.Box3().setFromObject(M.obj, true).min.y;
    this.player = { footOff, obj: M.obj, bones: rig.bones, pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: 0, ph: 0, hp: 1,
      mode: 'stand', plat: null, vine: null, ropeLen: 0, hangK: 0, stam: 1, carry: [], climbY: 0, palm: null, faceDir: new THREE.Vector3(0, 0, -1), lastSafe: new THREE.Vector3(), jumpT: 0 };
    this.handL = new THREE.Vector3(); this.handR = new THREE.Vector3();
    progress(0.8);

    // the thief
    const T = await instance('mico_leao_dourado', { length: 0.75, roughness: 0.6, sheen: 0.8, material: m => addRim(m, '#ffe2a0', 0.5) });
    S.add(T.obj);
    this.thief = { obj: T.obj, pos: new THREE.Vector3(0, 0, -400), state: 'away', t: 0, nut: null, home: new THREE.Vector3() };
    T.obj.visible = false;

    // fruit
    this.buildFruit(R);

    // effects and the guide
    this.blob = new THREE.Mesh(new THREE.CircleGeometry(0.55, 20), new THREE.MeshBasicMaterial({ color: '#0d140a', transparent: true, opacity: 0.38, depthWrite: false }));
    this.blob.rotation.x = -Math.PI / 2; this.blob.renderOrder = 2; S.add(this.blob);
    this.arc = new Arc(48); S.add(this.arc.points);
    this.reach = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.05, 6, 28), new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
    S.add(this.reach);
    this.pollen = new Motes(hi ? 260 : 140, 30, '#fff3c4', 0.06); this.pollen.mat.uniforms.uDrift.value.set(0.3, 0.1, 0.2); S.add(this.pollen.points);
    this.fx = new Bursts(500, '#b9a47a', false); this.fx.gravity = 9; S.add(this.fx.points);
    this.glow = new Bursts(300, '#ffd98a', true); S.add(this.glow.points);
    this.leaves = new Bursts(300, '#7fae4a', false); this.leaves.gravity = 1.2; S.add(this.leaves.points);
    this.rays = godRays(hi ? 40 : 22, { x0: -60, x1: 60, z0: -660, z1: 20 }, 70, '#fff2c8'); S.add(this.rays);
    this.rain = rainLines(hi ? 2600 : 1300); this.rain.visible = false; S.add(this.rain);
    this.spark = new Spark(S, { color: '#ffd9a0' });
    this.camLook = new THREE.Vector3(); this.camYaw = 0; this.camPitch = 0;
    this.strikeEl = strikeMeter();
    progress(1);
  }

  buildClearing(R, hi) {
    const S = this.scene;
    const fig = this.nodes[this.course.figI];
    const c = this.clearing = new THREE.Vector3(fig.x, 0, fig.z - 24);
    // the anvil: a flat stone with a worn dip, and the hammer stone
    this.anvilPos = new THREE.Vector3(c.x + 4, 0, c.z - 4); this.anvilPos.y = floorH(this.anvilPos.x, this.anvilPos.z) + 0.55;
    const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
    const anvil = new THREE.Mesh(rockGeometry(4, 1), rockMat); anvil.scale.set(1.6, 0.55, 1.3); anvil.position.copy(this.anvilPos).y -= 0.35;
    tintGeo(anvil.geometry, '#8a8576', '#a39f8e'); anvil.castShadow = hi; anvil.receiveShadow = true; S.add(anvil);
    this.stone = new THREE.Mesh(rockGeometry(9, 1), rockMat.clone()); this.stone.scale.setScalar(0.32); tintGeo(this.stone.geometry, '#6d6a62', '#8d897c'); this.stone.castShadow = hi; S.add(this.stone);
    this.stoneHome = this.anvilPos.clone().add(new THREE.Vector3(0.9, 0.15, 0.3));
    this.stone.position.copy(this.stoneHome);
    // shell pieces scattered around the anvil from older meals
    const shell = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 5, 4, 0, Math.PI), new THREE.MeshStandardMaterial({ color: '#5a3d24', roughness: 0.8, side: THREE.DoubleSide }), 40);
    const o = new THREE.Object3D();
    for (let i = 0; i < 40; i++) { const a = R() * 6.28, r = 1 + R() * 2.5; o.position.set(this.anvilPos.x + Math.cos(a) * r, 0, this.anvilPos.z + Math.sin(a) * r); o.position.y = floorH(o.position.x, o.position.z) + 0.02; o.rotation.set(R() * 3, R() * 6, R() * 3); o.updateMatrix(); shell.setMatrixAt(i, o.matrix); }
    S.add(shell);
    // palms that hold nuts at the top
    this.palms = [];
    const palmSpots = [[-14, 6, 2], [16, -10, 2], [-8, -22, 1], [20, 12, 0]];
    palmSpots.forEach(([dx, dz, n], i) => {
      const x = c.x + dx, z = c.z + dz, y0 = floorH(x, z);
      const h = 9 + i * 0.8;
      const g = palmTree(h, R); g.position.set(x, y0, z); S.add(g);
      const top = new THREE.Vector3(x + 0.9, y0 + h, z);
      this.palms.push({ x, z, y0, h, top, nuts: n, group: g });
      this.trunks.push({ x, z, r: 0.6 });
    });
    // a fallen log to frame the clearing
    const log = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 18, 10), new THREE.MeshStandardMaterial({ color: '#5e4a36', roughness: 1 }));
    log.rotation.set(0, 0.25, Math.PI / 2); log.position.set(c.x - 17, floorH(c.x - 17, c.z + 2) + 0.7, c.z + 2); log.castShadow = hi; log.receiveShadow = true; S.add(log);
    // nuts
    this.nuts = [];
    const nutGeo = nutGeometry(), nutMat = new THREE.MeshStandardMaterial({ color: '#6b4528', roughness: 0.55 });
    const nutGlow = new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffcf7a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55, fog: false });
    const addNut = (pos, palm) => {
      const m = new THREE.Mesh(nutGeo, nutMat); m.castShadow = hi; S.add(m);
      const gl = new THREE.Sprite(nutGlow); gl.scale.setScalar(0.9); m.add(gl);
      const nut = { m, gl, pos: pos.clone(), vel: new THREE.Vector3(), state: palm ? 'palm' : 'ground', palm, home: pos.clone() };
      this.nuts.push(nut); return nut;
    };
    [[-6, 8], [9, 4], [-2, -14]].forEach(([dx, dz]) => { const x = c.x + dx, z = c.z + dz; addNut(new THREE.Vector3(x, floorH(x, z) + 0.12, z)); });
    this.palms.forEach(p => { for (let j = 0; j < p.nuts; j++) addNut(p.top.clone().add(new THREE.Vector3(Math.cos(j * 2.4) * 0.5, -0.6, Math.sin(j * 2.4) * 0.5)), p); });
  }

  buildFruit(R) {
    const S = this.scene;
    const geo = new THREE.SphereGeometry(0.24, 12, 9); geo.scale(1, 1.15, 1);
    const mat = new THREE.MeshStandardMaterial({ color: '#d1532f', roughness: 0.4, emissive: '#5a1408', emissiveIntensity: 0.5 });
    const gold = new THREE.MeshPhysicalMaterial({ color: '#ffbf3a', roughness: 0.3, emissive: '#8a4a00', emissiveIntensity: 0.8, clearcoat: 1 });
    const gm = new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffcf8a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7, fog: false });
    this.fruit = [];
    const add = (p, ch, rare) => {
      const m = new THREE.Mesh(geo, rare ? gold : mat); m.position.copy(p); S.add(m);
      const g = new THREE.Sprite(gm); g.scale.setScalar(rare ? 2.2 : 1.3); m.add(g);
      this.fruit.push({ m, pos: p.clone(), ch, rare, alive: true, seed: R() * 6 });
    };
    // along the best line of each swing, and a rare one at the top of the long arcs
    for (const v of this.vines) {
      const a = this.nodes[v.gap], b = this.nodes[v.gap + 1];
      const d = tmp.set(b.x - a.x, 0, b.z - a.z).normalize().clone();
      [-0.35, 0.45].forEach(f => add(v.A.clone().addScaledVector(d, Math.sin(f) * v.L * 1.05).add(new THREE.Vector3(0, -Math.cos(f) * v.L * 1.05 + 0.2, 0)), v.ch, false));
      if (R() < 0.45) add(v.A.clone().addScaledVector(d, v.L * 0.86).add(new THREE.Vector3(0, -v.L * 0.42, 0)), v.ch, true);
    }
  }

  abilityList() {
    const a = [{ id: 'swing', key: 'Space', name: 'Swing' }];
    if (this.chapter >= 1) a.push({ id: 'stone', key: 'Click', name: 'Stone' });
    if (this.chapter >= 2) a.push({ id: 'hook', key: 'F', name: 'Hook' });
    return a;
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    const P = this.player;
    Object.assign(P, { hp: 1, mode: 'air', plat: null, vine: null, hangK: 0, stam: 1, carry: [], palm: null, jumpT: 0 });
    P.vel.set(0, 0, 0);
    this.state = 'cine';
    ui.hud.clear();
    this._sparkPlaced = false; this._fruitN = 0; this.onAnvil = null; this.slamT = 0;
    this.best = 0; this.cracked = 0; this.crack = 0; this.lift = 0; this.lifting = false;
    this.fruit.forEach(f => { f.alive = f.ch === chapter; f.m.visible = f.alive; });
    this.platforms.forEach(p => { if (p.brittle) this.restoreBough(p); });
    this.storm(chapter === 2);
    this.thief.state = 'away'; this.thief.obj.visible = false; this.thiefCool = 0; this.thiefSeen = false;
    this.gust = { t: 6, warn: 0, on: 0, dir: 1 }; this.boltT = 5;
    this.strikeEl.classList.remove('on');
    if (chapter === 0) {
      const n = this.nodes[0];
      this.spawn(new THREE.Vector3(n.x, n.y, n.z + 3));
      this.sparkTo(1);
      ui.hud.chapter('I · First Swing');
      await ui.card('I', 'First Swing', 'The troop has moved on to the great fig. Follow them across the roof of the forest. The ground is a long way down.');
      ui.hud.obj('Swing to the great fig tree');
      this.prompt('Hold <kbd>Space</kbd> to jump and catch the vine · let go to fly · <kbd>W</kbd> pumps the swing', 7000);
    } else if (chapter === 1) {
      const c = this.clearing;
      this.spawn(new THREE.Vector3(c.x - 2, floorH(c.x - 2, c.z + 10), c.z + 10));
      P.yaw = 0; this.camYaw = 0;
      this.nuts.forEach(n => { n.pos.copy(n.home); n.vel.set(0, 0, 0); n.state = n.palm ? 'palm' : 'ground'; n.m.visible = true; n.gl.visible = true; });
      this.palms.forEach(p => p.shaken = false);
      this.stone.position.copy(this.stoneHome);
      this.spark.place(this.anvilPos.clone().add(new THREE.Vector3(0, 2.4, 0)));
      ui.hud.chapter('II · Hard Shells');
      await ui.card('II', 'Hard Shells', 'Palm nuts are too hard for teeth. The old ones crack them with a stone on a flat rock. Your turn.');
      ui.hud.alert('You learned to use a stone', false, 2400); audio.chime(587);
      ui.hud.obj('Crack 6 palm nuts on the anvil stone');
      this.prompt('Pick up nuts by walking over them · some are still up in the palms: climb with <kbd>W</kbd>, shake with <kbd>F</kbd>', 7500);
    } else {
      const n = this.nodes[this.course.figI];
      this.spawn(new THREE.Vector3(n.x, n.y, n.z - 2));
      this.best = this.course.figI;
      this.sparkTo(this.course.figI + 1);
      ui.hud.chapter('III · The Storm Line');
      await ui.card('III', 'The Storm Line', 'A storm is coming over the forest. Cross to the tallest tree before it breaks. Some branches are dead, and some vines are caught up out of reach.');
      ui.hud.alert('You kept a hooked stick', false, 2400); audio.chime(659);
      ui.hud.obj('Reach the giant tree before the storm');
      this.prompt('Pale branches snap: keep moving · press <kbd>F</kbd> to hook a tangled vine down', 7500);
    }
    ui.hud.abilities(this.abilityList());
    this.scored = this.best; this.player.safeNode = undefined;
    this.vines.forEach(v => { if (v.snag) { v.out = false; v.len = 2.2; v.rope.setLength(2.2); } });
    this.updateHud();
    this.state = 'play';
  }

  spawn(p) {
    const P = this.player;
    P.pos.copy(p).y += CHEST; P.vel.set(0, 0, 0); P.vine = null; P.hangK = 0; P.mode = 'air';
    if (P.lastSafe !== p) P.lastSafe.copy(p);
    const under = this.platformUnder(P.pos, p.y + 0.1, p.y - 0.1);
    P.plat = under ? under.p : null;
    this.land(true);
    this.camera.position.copy(P.pos).add(new THREE.Vector3(Math.sin(this.camYaw) * 4.4, 1.9, Math.cos(this.camYaw) * 4.4));
    this.camLook.copy(P.pos).add(new THREE.Vector3(-Math.sin(this.camYaw) * 1.6, 0.3, -Math.cos(this.camYaw) * 1.6)); this.camera.lookAt(this.camLook);
  }

  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }

  updateHud() {
    if (this.chapter === 0) ui.hud.ticks(this.best, this.course.figI);
    else if (this.chapter === 1) ui.hud.ticks(this.cracked, 6);
    else ui.hud.ticks(this.best - this.course.figI, this.nodes.length - 1 - this.course.figI);
  }

  sparkTo(k) {
    const n = this.nodes[Math.min(k, this.nodes.length - 1)];
    const p = new THREE.Vector3(n.x, n.y + 2.6, n.z);
    if (!this._sparkPlaced) { this.spark.place(p); this._sparkPlaced = true; } else this.spark.goTo(p);
  }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    if (this.state === 'play') this.control(dt, t);
    else if (this.state === 'attract') this.attract(dt, t);
    if (this.state === 'play' || this.state === 'cine' || this.state === 'finale') this.simulate(dt, t);
    if (this.state !== 'attract') this.updateCamera(dt, t);
    this.vinesUpdate(dt, t);
    this.fruitUpdate(dt, t);
    if (this.chapter === 1) { this.nutsUpdate(dt, t); this.thiefUpdate(dt, t); }
    if (this.chapter === 2) this.weather(dt, t);
    this.spark.update(dt);
    this.fx.update(dt, 0, 1.5); this.glow.update(dt, 0.6, 1.2); this.leaves.update(dt, 0.3, 0.6);
    this.pollen.update(this.camera);
    const P = this.player;
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).addScaledVector(this.sunDir, 70); }
    else this.sun.position.copy(this.sunDir).multiplyScalar(100);
    this.sky.position.copy(this.camera.position);
    if (this.rain.visible) { this.rain.material.uniforms.uCam.value.copy(this.camera.position); this.rain.material.uniforms.uWind.value = this.gust.on > 0 ? this.gust.dir * 9 : 2; }
  }

  control(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.55, 0.8);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 2.1 * dt;
    const fwdIn = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const camF = tmp.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).clone();
    const hold = input.down('Space');
    P.jumpT = Math.max(0, P.jumpT - dt);
    this.hookT = Math.max(0, (this.hookT || 0) - dt);

    if (P.mode === 'stand') {
      if (this.chapter === 1 && this.atAnvil()) { this.anvilControl(dt, fwdIn, camF); if (this.lifting) return; }
      const run = input.any('ShiftLeft', 'ShiftRight') && P.stam > 0.05 && fwdIn > 0;
      const speed = (run ? 9 : 5.2) * (P.carry.length ? 0.85 : 1);
      P.stam = clamp(P.stam + (run ? -0.25 : 0.3) * dt, 0, 1);
      const want = camF.clone().multiplyScalar(fwdIn * speed);
      P.vel.x = damp(P.vel.x, want.x, 10, dt); P.vel.z = damp(P.vel.z, want.z, 10, dt);
      if (input.hit('Space')) {
        const f = Math.max(fwdIn > 0 ? 8 : 0, Math.hypot(P.vel.x, P.vel.z));
        const dir = fwdIn > 0 ? camF : tmp2.set(P.vel.x, 0, P.vel.z).normalize();
        P.vel.x = dir.x * f; P.vel.z = dir.z * f; P.vel.y = 8.6; P.mode = 'air'; P.plat = null; P.jumpT = 0.12;
        audio.grab(); this.leaves.emit(tmp2.copy(P.pos).y -= CHEST, 6, 2, 0.8, 0.35);
      }
      // palm climbing
      if (this.chapter === 1 && fwdIn > 0) {
        const pm = this.palms.find(p => !p.shaken && Math.hypot(p.x - P.pos.x, p.z - P.pos.z) < 1.5);
        if (pm) { P.mode = 'climb'; P.palm = pm; P.vel.set(0, 0, 0); audio.grab(); }
      }
    } else if (P.mode === 'hang') {
      // pump: push along the arc in the direction you face
      const n = tmp2.copy(P.pos).sub(P.vine.A).normalize();
      const tan = camF.clone().addScaledVector(n, -camF.dot(n));
      if (tan.lengthSq() > 1e-4) tan.normalize();
      P.vel.addScaledVector(tan, fwdIn * 13 * dt);
      if (!hold) this.release();
    } else if (P.mode === 'air') {
      const air = camF.clone().multiplyScalar(fwdIn * 6 * dt);
      const hs = Math.hypot(P.vel.x + air.x, P.vel.z + air.z);
      if (hs < 13 || fwdIn < 0) { P.vel.x += air.x; P.vel.z += air.z; }
      if (hold && P.jumpT <= 0.06) this.tryGrab();
    } else if (P.mode === 'climb') {
      const pm = P.palm;
      P.climbY = clamp((P.climbY || 0) + fwdIn * 3.2 * dt, 0, pm.h - 1.6);
      if (fwdIn < 0 && P.climbY <= 0) { P.mode = 'stand'; P.palm = null; }
      if (input.hit('KeyF') && P.climbY > pm.h - 2.2) this.shakePalm(pm);
      if (input.hit('Space')) { P.mode = 'air'; P.vel.set(-camF.x * 3, 5, -camF.z * 3); P.vel.x = camF.x * 4; P.vel.z = camF.z * 4; P.palm = null; P.jumpT = 0.12; }
      if (P.climbY > pm.h - 2.2 && !pm.shaken) this.prompt('Press <kbd>F</kbd> to shake the nuts loose', 0);
    }
    // the hook
    if (this.chapter === 2 && input.hit('KeyF') && this.hookT <= 0) this.hook();
    if (this.chapter === 2) ui.hud.ability('hook', 1 - this.hookT / 0.8, this.snagInView());
    ui.hud.ability('swing', P.mode === 'hang' ? 1 : this.vineInReach ? 1 : 0.35, !!this.vineInReach && P.mode !== 'hang');
  }

  // closest vine to the chest within reach
  findVine(range) {
    const P = this.player;
    let best = null, bd = range, bp = null;
    for (const v of this.vines) {
      if (!v.out || v.ch !== this.chapter || (this._lastVine === v && this._regrab > 0)) continue;
      const end = v.rope.end;
      const q = closestOnSeg(P.pos, v.A, end, tmp);
      const d = q.distanceTo(P.pos);
      if (d < bd) { bd = d; best = v; bp = q.clone(); }
    }
    return best ? { v: best, at: bp, d: bd } : null;
  }

  tryGrab() {
    const P = this.player;
    const f = this.findVine(2.5);
    if (!f) return;
    P.vine = f.v; P.mode = 'hang';
    P.ropeLen = clamp(f.v.A.distanceTo(P.pos), 2.5, f.v.len + 0.7);
    // keep all the speed and turn it along the arc: falling into a vine is how you get fast
    const n = tmp.copy(P.pos).sub(f.v.A).normalize();
    const sp = P.vel.length();
    P.vel.addScaledVector(n, -P.vel.dot(n));
    if (P.vel.lengthSq() > 0.01) P.vel.setLength(Math.max(P.vel.length(), sp * 0.92));
    audio.grab(); audio.creak();
    this.leaves.emit(f.at, 10, 3, 0.9, 0.4);
    this.shake(0.08);
    if (!this._taughtPump && this.chapter === 0) { this._taughtPump = true; this.prompt('Hold <kbd>W</kbd> on the forward swing to go higher · let go of <kbd>Space</kbd> to fly', 5000); }
  }

  release() {
    const P = this.player;
    const v = P.vine;
    P.mode = 'air'; P.vine = null; this._lastVine = v; this._regrab = 0.5;
    P.vel.y += 1.8; P.vel.multiplyScalar(1.05);
    const hs = Math.hypot(P.vel.x, P.vel.z);
    if (P.vel.y > 3 && hs > 8.5) { this.addScore(120, P.pos, 'clean release'); audio.whoosh(); this.glow.emit(P.pos, 10, 2, 0.5, 0.3); }
    else audio.whoosh();
  }

  hook() {
    const P = this.player;
    const v = this.snagInView(true);
    if (!v) return;
    this.hookT = 0.8;
    v.out = true; v.unfurl = 0;
    audio.grab(); audio.creak();
    this.leaves.emit(v.A, 26, 4, 1.2, 0.45);
    this.addScore(200, v.A.clone().add(new THREE.Vector3(0, -2, 0)), 'hooked');
    this.shake(0.12);
  }
  snagInView(get) {
    const P = this.player;
    const camF = tmp.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    for (const v of this.vines) {
      if (v.out || v.ch !== 2) continue;
      const d = tmp2.copy(v.A).sub(P.pos); const dist = d.length();
      if (dist < 30 && d.setY(0).normalize().dot(camF) > 0.5) return get ? v : true;
    }
    return get ? null : false;
  }

  shakePalm(pm) {
    if (pm.shaken) return;
    pm.shaken = true;
    this.shake(0.25); audio.creak();
    this.leaves.emit(pm.top, 30, 4, 1.4, 0.5);
    this.nuts.filter(n => n.palm === pm && n.state === 'palm').forEach((n, i) => { n.state = 'fall'; n.vel.set((Math.random() - .5) * 3, 1, (Math.random() - .5) * 3); });
    this.prompt(null);
    ui.hud.prompt(null);
  }

  // ---------- the anvil ----------
  atAnvil() {
    const P = this.player;
    return Math.hypot(P.pos.x - this.anvilPos.x, P.pos.z - this.anvilPos.z) < 2.3;
  }
  anvilControl(dt, fwdIn, camF) {
    const P = this.player;
    const have = P.carry.length > 0 || this.onAnvil;
    if (!have) { if (!this._noNutMsg) { this._noNutMsg = true; this.prompt('Bring a nut to the stone', 2500); } return; }
    this._noNutMsg = false;
    if (!this.onAnvil) { this.onAnvil = P.carry.shift(); this.onAnvil.state = 'anvil'; this.crack = 0; audio.thud(); this.updateCarry(); }
    this.strikeEl.classList.add('on');
    const down = input.mouse.down || input.down('KeyE');
    if (down && !this.lifting && fwdIn === 0) { this.lifting = true; this.lift = 0; audio.grab(); }
    if (this.lifting) {
      P.vel.set(0, 0, 0);
      this.lift += dt * 1.15;
      if (this.lift > 1.08) { // held too long, the stone is too heavy
        this.lifting = false; this.lift = 0; this.breakCombo(); audio.thud();
        ui.hud.alert('Too heavy, try again', true, 900); this.shake(0.15);
      } else if (!down) this.strike();
    }
    const el = this.strikeEl;
    el.querySelector('.fill').style.transform = `scaleX(${clamp(this.lift, 0, 1)})`;
    el.classList.toggle('hot', this.lift >= 0.7 && this.lift <= 0.92);
    el.querySelector('.crack i').style.transform = `scaleX(${clamp(this.crack, 0, 1)})`;
  }
  strike() {
    const v = this.lift;
    this.lifting = false; this.lift = 0; this.slamT = 0.16;
    const clean = v >= 0.7 && v <= 0.92;
    const gain = clean ? 0.56 : v >= 0.4 ? 0.26 : 0.08;
    this.crack += gain;
    const at = this.anvilPos.clone().add(new THREE.Vector3(0, 0.25, 0));
    this.shake(clean ? 0.45 : 0.2); this.hitstop(clean ? 90 : 40);
    audio.crack();
    this.fx.emit(at, clean ? 18 : 8, clean ? 4 : 2, 0.5, 0.3, new THREE.Color('#d8cfb8'));
    if (clean) { this.addScore(150, at, 'clean hit'); this.engine.grade.uniforms.uFlash.value = 0.12; }
    else this.breakCombo();
    if (this.crack >= 1) {
      const nut = this.onAnvil; this.onAnvil = null; nut.state = 'eaten'; nut.m.visible = false;
      this.cracked++;
      this.player.hp = Math.min(1, this.player.hp + 0.1);
      this.fx.emit(at, 28, 5, 0.9, 0.4, new THREE.Color('#6b4528'));
      this.glow.emit(at, 24, 3, 0.8, 0.4, new THREE.Color('#fff1c0'));
      this.addScore(800, at, 'cracked'); audio.eat(this.cracked);
      this.updateHud(); this.crack = 0;
      if (this.cracked === 1) { this.thiefCool = 4; }
      if (this.cracked >= 6) { this.strikeEl.classList.remove('on'); this.celebrate(); }
      else if (this.player.carry.length === 0) this.prompt(`${6 - this.cracked} to go. Find another nut`, 2600);
    }
  }
  async celebrate() {
    this.state = 'cine';
    ui.hud.alert('Six nuts. You fed yourself', false, 2200); audio.chime(523); audio.hoot();
    await new Promise(r => setTimeout(r, 2400));
    this.state = 'play';
    this.complete(2);
  }

  updateCarry() { this.player.carry.forEach((n, i) => { n.state = 'carried'; n.slot = i; }); }

  // ---------- simulation ----------
  simulate(dt, t) {
    const P = this.player;
    this._regrab = Math.max(0, (this._regrab || 0) - dt);
    const wind = this.chapter === 2 && this.gust.on > 0 ? this.gust.dir * 8 : 0;
    if (P.mode === 'hang') {
      const A = P.vine.A;
      P.vel.y -= GH * dt; P.vel.x += wind * dt;
      P.vel.multiplyScalar(1 - 0.08 * dt);
      P.pos.addScaledVector(P.vel, dt);
      const d = tmp.copy(P.pos).sub(A), L = d.length();
      if (L > P.ropeLen) {
        d.multiplyScalar(1 / L);
        P.pos.copy(A).addScaledVector(d, P.ropeLen);
        const vr = P.vel.dot(d); if (vr > 0) P.vel.addScaledVector(d, -vr);
      }
      if (Math.random() < dt * 0.6) audio.creak();
    } else if (P.mode === 'air') {
      P.vel.y -= G * dt; P.vel.x += wind * dt * 0.8;
      const prevFeet = P.pos.y - CHEST;
      P.pos.addScaledVector(P.vel, dt);
      this.collideTrunks();
      if (P.vel.y <= 0) {
        const hit = this.platformUnder(P.pos, prevFeet, P.pos.y - CHEST);
        if (hit) { P.pos.y = hit.y + CHEST; P.plat = hit.p; this.land(); }
        else if (this.chapter === 1) {
          const g = floorH(P.pos.x, P.pos.z);
          if (P.pos.y - CHEST <= g) { P.pos.y = g + CHEST; P.plat = null; this.land(); }
        }
      }
      if (this.chapter !== 1 && P.pos.y < floorH(P.pos.x, P.pos.z) + 5 && this.state === 'play') this.fell();
    } else if (P.mode === 'stand') {
      P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
      if (this.chapter === 1) {
        P.pos.y = floorH(P.pos.x, P.pos.z) + CHEST;
        const c = this.clearing; const dx = P.pos.x - c.x, dz = P.pos.z - c.z, r = Math.hypot(dx, dz);
        if (r > 34) { P.pos.x = c.x + dx / r * 34; P.pos.z = c.z + dz / r * 34; }
        this.collideTrunks();
      } else this.walkBough(dt);
      if (P.plat?.brittle && P.plat.alive) {
        P.plat.creak = (P.plat.creak || 0) + dt;
        if (P.plat.creak > 0.25 && !P.plat.warned) { P.plat.warned = true; audio.creak(); ui.hud.alert('Dead branch', true, 900); }
        if (Math.random() < dt * 10) this.fx.emit(tmp.copy(P.pos).setY(P.pos.y - CHEST), 2, 1.5, 0.5, 0.3, new THREE.Color('#a3907a'));
        if (P.plat.creak > 1.15) this.snap(P.plat);
      }
    } else if (P.mode === 'climb') {
      const pm = P.palm;
      P.pos.set(pm.x + Math.sin(P.yaw) * 0.55, pm.y0 + 0.6 + P.climbY, pm.z + Math.cos(P.yaw) * 0.55);
      P.vel.set(0, 0, 0);
    }
    // fruit
    if (this.state === 'play') {
      for (const f of this.fruit) {
        if (!f.alive || f.pos.distanceToSquared(P.pos) > 2.2) continue;
        f.alive = false; f.m.visible = false;
        this.glow.emit(f.pos, f.rare ? 26 : 14, 2.5, 0.6, 0.35, f.rare ? new THREE.Color('#ffd34a') : new THREE.Color('#ff8a5a'));
        this.addScore(f.rare ? 700 : 180, f.pos, f.rare ? 'golden fig' : 'fig');
        audio.eat(++this._fruitN); P.hp = Math.min(1, P.hp + 0.03);
        if (f.rare) { audio.chime(784); this.hitstop(40); }
      }
      this.chapterLogic(dt, t);
      P.hp = Math.min(1, P.hp + dt * 0.006);
      ui.hud.vital(P.hp, 'Vitality');
      if (this.chapter === 1) ui.hud.meter2(Math.min(1, (P.carry.length + (this.onAnvil ? 1 : 0)) / 2), P.carry.length ? `Carrying ${P.carry.length} nut${P.carry.length > 1 ? 's' : ''}` : 'Hands free');
      else ui.hud.meter2(P.mode === 'hang' ? clamp(P.vel.length() / 18, 0, 1) : clamp(Math.hypot(P.vel.x, P.vel.z) / 18, 0, 1), P.mode === 'hang' ? 'Swing speed' : 'Speed');
    }
    this.pose(dt, t);
    this.updateArc();
  }

  platformUnder(pos, prevFeet, feet) {
    let best = null;
    for (const p of this.platforms) {
      if (!p.alive) continue;
      const s = segInfo(pos, p);
      if (s.lat > p.hw + 0.45 || s.u < -0.08 || s.u > 1.08) continue;
      if (prevFeet >= s.y - 0.15 && feet <= s.y + 0.05) { if (!best || s.y > best.y) best = { p, y: s.y }; }
    }
    return best;
  }

  walkBough(dt) {
    const P = this.player;
    let p = P.plat;
    let s = p ? segInfo(P.pos, p) : null;
    if (!p || !p.alive || s.u < -0.1 || s.u > 1.1) {
      // step onto a joining bough if there is one at this height
      let found = null;
      for (const q of this.platforms) {
        if (!q.alive) continue;
        const sq = segInfo(P.pos, q);
        if (sq.u >= -0.05 && sq.u <= 1.05 && sq.lat <= q.hw && Math.abs(sq.y - (P.pos.y - CHEST)) < 0.7) { found = q; s = sq; break; }
      }
      if (!found) { P.mode = 'air'; P.plat = null; P.vel.y = 0; return; }
      P.plat = p = found;
    }
    // keep the feet on the bough: you can walk off the ends, not the sides
    const keep = p.hw * 0.6;
    if (s.lat > keep) P.pos.addScaledVector(s.side, -(s.lat - keep));
    P.pos.y = s.y + CHEST;
  }

  collideTrunks() {
    const P = this.player;
    for (const t of this.trunks) {
      const dx = P.pos.x - t.x, dz = P.pos.z - t.z, d = Math.hypot(dx, dz);
      if (d < t.r + 0.35 && d > 0.001) { const k = (t.r + 0.35) / d; P.pos.x = t.x + dx * k; P.pos.z = t.z + dz * k; }
    }
  }

  land(silent) {
    const P = this.player;
    const impact = -P.vel.y;
    P.mode = 'stand'; P.vel.y = 0;
    P.vel.x *= 0.35; P.vel.z *= 0.35;
    if (!silent) {
      audio.step(); if (impact > 12) { audio.thud(); this.shake(0.15); }
      this.leaves.emit(tmp.copy(P.pos).setY(P.pos.y - CHEST), 8, 2.5, 0.7, 0.35);
    }
    if (P.plat) {
      const k = P.plat.node, pl = P.plat;
      // settle onto the bough: landing tolerance is looser than walking, so pull the feet back on
      const si = segInfo(P.pos, pl), keep = pl.hw * 0.6;
            if (si.lat > keep) P.pos.addScaledVector(si.side, -(si.lat - keep));
      if (!pl.brittle) { P.safeNode = k; const uc = clamp(si.u, 0.2, 0.8); P.lastSafe.set(lerp(pl.a.x, pl.b.x, uc), lerp(pl.a.y, pl.b.y, uc), lerp(pl.a.z, pl.b.z, uc)); }
      if (k > this.best && this.state === 'play') {
        const jumped = k - this.best;
        this.best = k;
        if (k > (this.scored ?? -1)) { this.addScore(250 * Math.min(jumped, k - (this.scored ?? -1)), P.pos, jumped > 1 ? 'skipped a tree' : 'landed'); this.scored = k; }
        this.sparkTo(k + 1);
        this.updateHud();
      }
    }
  }

  async fell() {
    if (this.state !== 'play') return;
    const P = this.player;
    this.state = 'cine';
    audio.hurt(); this.shake(0.4); this.breakCombo();
    ui.hud.alert('Fell', true, 1200);
    P.hp -= this.chapter === 2 ? 0.15 : 0.2;
    await ui.fade(true);
    if (P.hp <= 0) { ui.fade(false); return this.onFail?.('Too many falls. Swing again from the start of the chapter.'); }
    this.platforms.forEach(p => { if (p.brittle) this.restoreBough(p); });
    this.spawn(P.lastSafe);
    // after a fall the guide light points on from where you are again
    if (P.safeNode !== undefined && P.safeNode < this.best) { this.best = P.safeNode; this.sparkTo(this.best + 1); this.updateHud(); }
    this.state = 'play';
    ui.fade(false);
  }

  snap(p) {
    p.alive = false;
    audio.crack(); audio.thud(); this.shake(0.35);
    const pos = tmp.copy(p.a).lerp(p.b, 0.5);
    this.fx.emit(pos, 30, 4, 1.0, 0.45, new THREE.Color('#a3907a'));
    this.leaves.emit(pos, 20, 3, 1.2, 0.4);
    const z = new THREE.Matrix4().makeScale(0, 0, 0);
    this.boughs.setMatrixAt(p.mesh, z); this.moss.setMatrixAt(p.mesh, z);
    this.boughs.instanceMatrix.needsUpdate = true; this.moss.instanceMatrix.needsUpdate = true;
    // the sibling bough at the same perch goes too
    this.platforms.filter(q => q.node === p.node && q.alive && q.brittle).forEach(q => this.snap(q));
  }
  restoreBough(p) {
    if (p.alive && !p.creak) return;
    p.alive = true; p.creak = 0; p.warned = false;
    if (p.mat) { this.boughs.setMatrixAt(p.mesh, p.mat); this.boughs.instanceMatrix.needsUpdate = true; }
    if (p.mossMat) { this.moss.setMatrixAt(p.mesh, p.mossMat); this.moss.instanceMatrix.needsUpdate = true; }
  }

  chapterLogic(dt, t) {
    const P = this.player;
    if (this.chapter === 0) {
      if (P.mode === 'stand' && P.plat && this.nodes[P.plat.node].fig) this.complete(1);
      if (!this._hintLong && this.best >= 5 && P.mode === 'stand') { this._hintLong = true; this.prompt('Long gaps have two vines: let go at the top and catch the next one', 5500); }
    } else if (this.chapter === 1) {
      // picking up nuts
      for (const n of this.nuts) {
        if (n.state !== 'ground' || P.carry.length >= 2 || P.mode !== 'stand') continue;
        if (Math.hypot(n.pos.x - P.pos.x, n.pos.z - P.pos.z) < 1.0) {
          P.carry.push(n); this.updateCarry(); audio.grab(); this.glow.emit(n.pos, 8, 1.5, 0.4, 0.3);
          if (!this._carryHint) { this._carryHint = true; this.prompt('Take it to the flat stone where the light is', 4000); }
        }
      }
      if (this.thief.state === 'flee' && P.pos.distanceTo(this.thief.pos) < 1.4) this.catchThief();
    } else {
      if (P.mode === 'stand' && P.plat && this.nodes[P.plat.node].top && this.state === 'play') this.finish();
      if (!this._hintSnag && this.snagInView() && P.mode === 'stand') { this._hintSnag = true; this.prompt('That vine is caught up high. Face it and press <kbd>F</kbd> to hook it down', 5000); }
    }
  }

  // ---------- nuts and the thief ----------
  nutsUpdate(dt, t) {
    const P = this.player;
    for (const n of this.nuts) {
      if (n.state === 'fall') {
        n.vel.y -= G * dt; n.pos.addScaledVector(n.vel, dt);
        const g = floorH(n.pos.x, n.pos.z) + 0.12;
        if (n.pos.y <= g) {
          n.pos.y = g;
          if (n.vel.y < -4) { n.vel.y *= -0.35; n.vel.x *= 0.6; n.vel.z *= 0.6; audio.thud(); this.fx.emit(n.pos, 6, 1.5, 0.5, 0.3); }
          else { n.vel.set(0, 0, 0); n.state = 'ground'; }
        }
      } else if (n.state === 'carried') {
        const h = n.slot ? this.handR : this.handL;
        n.pos.lerp(h, 1 - Math.exp(-30 * dt));
      } else if (n.state === 'anvil') {
        n.pos.lerp(tmp.copy(this.anvilPos).y += 0.18, 1 - Math.exp(-14 * dt));
      } else if (n.state === 'stolen') {
        n.pos.copy(this.thief.pos).y += 0.45;
      }
      n.m.position.copy(n.pos);
      n.gl.visible = n.state === 'ground' || n.state === 'palm';
      if (n.state === 'anvil') { const k = 1 + Math.sin(t * 40) * 0.02 * this.crack; n.m.scale.setScalar(k); } else n.m.scale.setScalar(1);
    }
    // the stone
    if (this.lifting || this.slamT > 0) {
      this.slamT = Math.max(0, (this.slamT || 0) - dt);
      const top = tmp.copy(this.handL).lerp(this.handR, 0.5);
      if (this.slamT > 0) top.lerp(tmp2.copy(this.anvilPos).y += 0.45, 1 - this.slamT / 0.16);
      this.stone.position.lerp(top, 1 - Math.exp(-40 * dt));
    } else this.stone.position.lerp(this.stoneHome, 1 - Math.exp(-6 * dt));
  }

  thiefUpdate(dt, t) {
    const T = this.thief, P = this.player;
    this.thiefCool -= dt;
    const free = this.nuts.filter(n => n.state === 'ground');
    if (T.state === 'away' && this.cracked >= 1 && this.thiefCool <= 0 && free.length) {
      // appear at the edge of the clearing and go for a nut
      const c = this.clearing, a = Math.random() * 6.28;
      T.pos.set(c.x + Math.cos(a) * 28, 0, c.z + Math.sin(a) * 28); T.pos.y = floorH(T.pos.x, T.pos.z);
      T.home.copy(T.pos);
      T.target = free.sort((a, b) => a.pos.distanceTo(P.pos) - b.pos.distanceTo(P.pos)).pop();
      T.state = 'go'; T.t = 0; T.obj.visible = true; audio.squeak();
      if (!this.thiefSeen) { this.thiefSeen = true; ui.hud.alert('A thief', true, 1600); this.prompt('A tamarin is after your nuts. Catch it to get the nut back', 4500); }
    }
    let goal = null, speed = 0;
    if (T.state === 'go') {
      if (!T.target || T.target.state !== 'ground') { T.state = 'leave'; }
      else { goal = T.target.pos; speed = 7.5; if (T.pos.distanceTo(goal) < 0.6) { T.nut = T.target; T.nut.state = 'stolen'; T.state = 'flee'; T.t = 0; audio.squeak(); } }
    } else if (T.state === 'flee') {
      T.t += dt;
      // run away from the monkey, along the clearing
      const away = tmp.copy(T.pos).sub(P.pos).setY(0).normalize();
      const c = this.clearing; const toC = tmp2.set(c.x - T.pos.x, 0, c.z - T.pos.z);
      if (toC.length() > 22) away.addScaledVector(toC.normalize(), 1.2).normalize();
      goal = tmp2.copy(T.pos).addScaledVector(away, 4); speed = 6.4;
      if (T.t > 9) this.dropStolen('left it behind');
    } else if (T.state === 'leave') {
      goal = T.home; speed = 8;
      if (T.pos.distanceTo(T.home) < 1) { T.state = 'away'; T.obj.visible = false; this.thiefCool = 16; }
    }
    if (goal) {
      const d = tmp.copy(goal).sub(T.pos).setY(0);
      if (d.length() > 0.05) { d.normalize(); T.pos.addScaledVector(d, speed * dt); T.yaw = Math.atan2(-d.x, -d.z); }
      T.pos.y = floorH(T.pos.x, T.pos.z);
      T.obj.position.copy(T.pos); T.obj.position.y += 0.35 + Math.abs(Math.sin(t * 14)) * 0.18;
      T.obj.rotation.set(Math.sin(t * 14) * 0.15, T.yaw || 0, 0);
    }
  }
  dropStolen(why) {
    const T = this.thief;
    if (T.nut) { T.nut.state = 'ground'; T.nut.pos.y = floorH(T.nut.pos.x, T.nut.pos.z) + 0.12; T.nut = null; }
    T.state = 'leave';
  }
  catchThief() {
    this.dropStolen();
    audio.squeak(); audio.grab(); this.shake(0.2);
    this.addScore(500, this.thief.pos, 'caught the thief');
    this.glow.emit(this.thief.pos, 16, 3, 0.6, 0.35);
    this.thiefCool = 18;
  }

  // ---------- weather ----------
  storm(on) {
    this.rain.visible = on;
    this.scene.fog.color.set(on ? '#5f716a' : '#a9c7a8'); this.scene.background.set(on ? '#5f716a' : '#a9c7a8');
    this.scene.fog.near = on ? 25 : 40; this.scene.fog.far = on ? 220 : 330;
    this.hemi.color.set(on ? '#b8c8c4' : '#e9f4d8'); this.hemi.intensity = on ? 0.9 : 1.15;
    this.sun.intensity = on ? 0.9 : 2.6; this.sun.color.set(on ? '#c9d4e6' : '#fff1d2');
    this.rays.visible = !on;
    this.sky.material.uniforms.uTop.value.set(on ? '#3e4c55' : '#5f9fc8'); this.sky.material.uniforms.uHor.value.set(on ? '#6c7d77' : '#c9dfc0');
    const u = this.engine.grade.uniforms; u.uSat.value = on ? 1.0 : meta.grade.sat;
    audio.ambience(on ? 'storm' : 'jungle');
  }
  weather(dt, t) {
    if (this.state !== 'play') return;
    const g = this.gust;
    if (g.on > 0) { g.on -= dt; if (Math.random() < dt * 30) this.leaves.emit(tmp.copy(this.player.pos).add(new THREE.Vector3(-g.dir * 8, 2 + Math.random() * 3, (Math.random() - .5) * 10)), 1, 1, 1.2, 0.3); }
    else if (g.warn > 0) { g.warn -= dt; if (g.warn <= 0) { g.on = 2.6; audio.whoosh(); audio.whoosh(); } }
    else { g.t -= dt; if (g.t <= 0) { g.dir = Math.random() < 0.5 ? -1 : 1; g.warn = 1.4; g.t = 8 + Math.random() * 5; ui.hud.alert(g.dir > 0 ? 'Gust from the left' : 'Gust from the right', true, 1300); } }
    // gusts move leaves on the boughs too
    if (g.on > 0 && this.player.mode === 'stand') this.player.pos.x += g.dir * 1.2 * dt;
    // lightning
    this.boltT -= dt;
    const u = this.engine.grade.uniforms;
    if (this.boltT <= 0) {
      this.boltT = 7 + Math.random() * 7;
      u.uFlash.value = 0.55; this.hemi.intensity = 3.5;
      setTimeout(() => audio.thunder(), 300 + Math.random() * 900);
    }
    this.hemi.intensity = damp(this.hemi.intensity, 0.9, 6, dt);
  }

  // ---------- vines, fruit, aim ----------
  vinesUpdate(dt, t) {
    const P = this.player;
    for (const v of this.vines) {
      if (v.ch !== this.chapter && this.state !== 'attract') { v.rope.mesh.visible = false; continue; }
      v.rope.mesh.visible = true;
      if (v.out && v.len < v.L) { v.len = Math.min(v.L, v.len + dt * 16); v.rope.setLength(v.len); }
      const held = P.vine === v;
      const near = held || v.rope.end.distanceToSquared(P.pos) < 900 || this.camera.position.distanceToSquared(v.A) < 1600;
      if (!near) continue;
      const pin = held ? (P.obj.visible ? this.handL : P.pos) : null;
      v.rope.step(dt, t, pin, this.chapter === 2 && this.gust.on > 0 ? this.gust.dir * 6 : 0);
    }
    // the vine you would catch now
    const P2 = this.player;
    const f = (P2.mode === 'air' || P2.mode === 'stand') && this.state === 'play' ? this.findVine(P2.mode === 'stand' ? 6 : 4.5) : null;
    this.vineInReach = f && f.d < 2.5 && P2.mode === 'air';
    const m = this.reach.material;
    if (f) { this.reach.position.copy(f.at); this.reach.lookAt(this.camera.position); this.reach.scale.setScalar(this.vineInReach ? 1.1 + Math.sin(t * 14) * 0.08 : 0.8); }
    m.opacity = damp(m.opacity, f ? (this.vineInReach ? 0.95 : 0.35) : 0, 12, dt);
  }

  fruitUpdate(dt, t) {
    for (const f of this.fruit) {
      if (!f.alive) continue;
      f.m.position.copy(f.pos).y += Math.sin(t * 1.6 + f.seed) * 0.08;
      f.m.rotation.y = t * 0.8 + f.seed;
    }
  }

  // where you would fly if you let go now
  updateArc() {
    const P = this.player;
    const on = P.mode === 'hang' && this.state === 'play';
    this.arc.points.visible = on;
    if (!on) return;
    const p = tmp.copy(P.pos), v = tmp2.copy(P.vel).multiplyScalar(1.05); v.y += 1.8;
    const wind = this.chapter === 2 && this.gust.on > 0 ? this.gust.dir * 8 * 0.8 : 0;
    let hit = null, n = 0; const dt = 0.045;
    let prev = p.y - CHEST;
    for (let i = 0; i < this.arc.n; i++) {
      v.y -= G * dt; v.x += wind * dt; p.addScaledVector(v, dt);
      this.arc.set(i, p);
      n = i + 1;
      if (v.y <= 0) { const h = this.platformUnder(p, prev, p.y - CHEST); if (h) { hit = h; break; } }
      prev = p.y - CHEST;
    }
    this.arc.show(n, !!hit);
  }

  // ---------- the body ----------
  pose(dt, t) {
    const P = this.player;
    const hanging = P.mode === 'hang' || P.mode === 'climb';
    P.hangK = damp(P.hangK, hanging ? 1 : this.lifting ? 0.6 : 0, hanging ? 14 : 8, dt);
    const sp = Math.hypot(P.vel.x, P.vel.z);
    if (P.mode === 'stand' && sp > 0.3) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 12, dt);
    if (P.mode === 'air' && sp > 2) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 6, dt);
    if (P.mode === 'climb') P.yaw = Math.atan2(P.pos.x - P.palm.x, P.pos.z - P.palm.z);
    if (P.mode === 'hang') { const camF = tmp.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)); P.yaw = angleDamp(P.yaw, Math.atan2(-camF.x, -camF.z), 5, dt); }
    if (this.chapter === 1 && this.atAnvil() && (this.lifting || this.onAnvil)) { const d = tmp.copy(this.anvilPos).sub(P.pos); P.yaw = angleDamp(P.yaw, Math.atan2(-d.x, -d.z), 10, dt); }
    P.ph += (P.mode === 'stand' ? sp : P.mode === 'climb' ? 3 : 0) * dt * 2.2;
    const k = P.mode === 'stand' ? clamp(sp / 5, 0, 1) : 0;
    const swing = P.mode === 'hang' ? clamp(P.vel.dot(tmp.set(-Math.sin(P.yaw), 0, -Math.cos(P.yaw))) / 10, -1, 1) : P.mode === 'air' ? 0.6 : 0;
    const lift = this.lifting ? this.lift : this.slamT > 0 ? -0.3 : 0;
    monkeyPose(P.bones, P.ph, k, t, { hang: P.hangK, reach: P.mode === 'hang' ? 0.3 : P.mode === 'air' && P.vel.y < 0 ? 0.8 : 0, swing, look: lift * -0.4 });
    // body orientation: level when walking, up the rope when hanging
    const qWalk = new THREE.Quaternion().setFromEuler(new THREE.Euler(P.mode === 'air' ? clamp(-P.vel.y * 0.03, -0.4, 0.4) : 0, P.yaw, 0, 'YXZ'));
    let q = qWalk;
    if (P.hangK > 0.01) {
      let up;
      if (P.mode === 'hang') up = tmp.copy(P.vine.A).sub(P.pos).normalize();
      else up = UP.clone();
      const face = tmp2.set(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
      const z = up.clone().negate();                          // head along the rope
      const y = face.clone().addScaledVector(up, -face.dot(up)).negate().normalize(); // back away from where we go
      const x = new THREE.Vector3().crossVectors(y, z).normalize();
      const qh = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      const pitch = this.lifting && P.mode === 'stand' ? 0.55 : 1;
      q = qWalk.clone().slerp(qh, P.hangK * pitch);
    }
    P.obj.quaternion.copy(q);
    // feet at the position when standing; when hanging the chest hangs under the hands
    if (P.mode === 'hang') P.obj.position.copy(P.pos).addScaledVector(tmp.copy(P.vine.A).sub(P.pos).normalize(), -0.15);
    else P.obj.position.copy(P.pos).y -= CHEST * (1 - P.hangK * 0.6) - P.footOff * (1 - P.hangK);
    P.obj.updateMatrixWorld(true);
    const b = P.bones;
    const hand = (arm, fore, out) => { const a = arm.getWorldPosition(tmp), f = fore.getWorldPosition(tmp2); return out.copy(f).multiplyScalar(2).sub(a); };
    hand(b.armL, b.foreL, this.handL); hand(b.armR, b.foreR, this.handR);
    // blob shadow on whatever is below
    let below = this.chapter === 1 ? floorH(P.pos.x, P.pos.z) : -1e9;
    for (const p of this.platforms) { if (!p.alive) continue; const s = segInfo(P.pos, p); if (s.lat < p.hw && s.u > -0.05 && s.u < 1.05 && s.y < P.pos.y && s.y > below) below = s.y; }
    if (below < -1e8) below = floorH(P.pos.x, P.pos.z);
    const h = P.pos.y - CHEST - below;
    this.blob.position.set(P.pos.x, below + 0.06, P.pos.z);
    this.blob.scale.setScalar(clamp(1 - h * 0.03, 0.35, 1));
    this.blob.material.opacity = clamp(0.42 - h * 0.012, 0.08, 0.42);
  }

  // ---------- endings ----------
  async complete(next) {
    if (this.state !== 'play') return;
    this.state = 'cine';
    if (next === 1) { ui.hud.alert('The great fig', false, 1800); audio.chime(523); this.addScore(1200, this.player.pos, 'made it'); await new Promise(r => setTimeout(r, 1400)); }
    await ui.fade(true);
    await this.start(next);
    ui.fade(false);
  }

  async finish() {
    this.state = 'finale';
    ui.cine(true); ui.hud.prompt(null);
    this.addScore(2000, this.player.pos, 'the giant tree');
    audio.swell(); audio.hoot();
    // the storm passes over and the evening light comes through
    this.rain.visible = false;
    const u = this.engine.grade.uniforms;
    const t0 = performance.now();
    this.player.vel.set(0, 0, 0);
    await new Promise(r => {
      const s = () => {
        const k = clamp((performance.now() - t0) / 4200, 0, 1);
        this.scene.fog.color.lerpColors(new THREE.Color('#5f716a'), new THREE.Color('#e6b98a'), k); this.scene.background.copy(this.scene.fog.color);
        this.sun.intensity = lerp(0.9, 2.8, k); this.sun.color.lerpColors(new THREE.Color('#c9d4e6'), new THREE.Color('#ffc08a'), k);
        this.sky.material.uniforms.uTop.value.lerpColors(new THREE.Color('#3e4c55'), new THREE.Color('#6d8fc0'), k);
        this.sky.material.uniforms.uHor.value.lerpColors(new THREE.Color('#6c7d77'), new THREE.Color('#ffb880'), k);
        u.uSat.value = lerp(1.0, 1.2, k);
        this.camYaw += 0.0025;
        if (k < 1) requestAnimationFrame(s); else r();
      };
      s();
    });
    await ui.fade(true, true);
    ui.cine(false);
    this.state = 'done';
    this.onComplete?.();
  }

  // ---------- camera ----------
  updateCamera(dt, t) {
    const P = this.player;
    const anvil = this.chapter === 1 && this.atAnvil() && (this.lifting || this.onAnvil) && P.mode === 'stand';
    const dist = anvil ? 3.4 : P.mode === 'hang' ? 6.2 : P.mode === 'air' ? 6.6 : P.mode === 'climb' ? 5.5 : 4.4;
    this._dist = damp(this._dist || dist, dist + (this.state === 'finale' ? 9 : 0), 3, dt);
    const pitch = (anvil ? 0.2 : 0.3) + this.camPitch + (this.state === 'finale' ? 0.1 : 0);
    const off = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(this._dist);
    const want = P.pos.clone().add(off).add(new THREE.Vector3(0, 0.6, 0));
    if (this.chapter === 1) want.y = Math.max(want.y, floorH(want.x, want.z) + 1.5);
    // pull in when a trunk is between the camera and the monkey
    const px = P.pos.x, pz = P.pos.z, dx = want.x - px, dz = want.z - pz, dl = Math.hypot(dx, dz) || 1;
    let near = 1;
    for (const tr of this.trunks) {
      const ox = tr.x - px, oz = tr.z - pz; if (ox * ox + oz * oz > 200) continue;
      const along = (ox * dx + oz * dz) / dl; if (along < 0) continue;
      const perp = Math.abs(ox * dz - oz * dx) / dl, rr = tr.r + 0.5;
      if (perp < rr) { const hit = (along - Math.sqrt(rr * rr - perp * perp)) / dl; if (hit < near) near = Math.max(0.25, hit); }
    }
    if (near < 1) { want.x = px + dx * near; want.z = pz + dz * near; }
    this.camera.position.lerp(want, 1 - Math.exp(-(P.mode === 'hang' ? 6 : 8) * dt));
    const ahead = P.mode === 'hang' || P.mode === 'air' ? 3 : 1.6;
    const look = P.pos.clone().add(new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).multiplyScalar(ahead)).add(new THREE.Vector3(0, P.mode === 'hang' ? -0.4 : 0.3, 0));
    this.camLook.lerp(look, 1 - Math.exp(-10 * dt));
    this.camera.lookAt(this.camLook);
    this.nearU.value = clamp(this.camera.position.distanceTo(P.pos) - 0.9, 0.8, 3.8);
    const fov = 62 + clamp(P.vel.length() - 8, 0, 10) * 1.0;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }

  attract(dt, t) {
    const a = t * 0.05, n = this.nodes[3];
    this.camera.position.set(n.x + Math.sin(a) * 18, n.y + 4 + Math.sin(t * 0.2), n.z + Math.cos(a) * 18);
    this.camera.lookAt(n.x, n.y, n.z);
  }

  dispose() { this.strikeEl.remove(); super.dispose(); }
}

// ---------- geometry helpers ----------
function segInfo(pos, p) {
  const ax = p.a.x, az = p.a.z, dx = p.b.x - ax, dz = p.b.z - az;
  const L2 = dx * dx + dz * dz;
  const u = ((pos.x - ax) * dx + (pos.z - az) * dz) / L2;
  const uc = clamp(u, 0, 1);
  const cx = ax + dx * uc, cz = az + dz * uc;
  const sx = pos.x - cx, sz = pos.z - cz;
  const lat = Math.hypot(sx, sz);
  const side = new THREE.Vector3(sx, 0, sz); if (lat > 1e-5) side.multiplyScalar(1 / lat);
  return { u, lat, side, y: lerp(p.a.y, p.b.y, uc) };
}

function closestOnSeg(p, a, b, out) {
  const ab = tmp2.copy(b).sub(a); const t = clamp(tmp.copy(p).sub(a).dot(ab) / Math.max(1e-6, ab.lengthSq()), 0, 1);
  return out.copy(a).addScaledVector(ab, t);
}

function tintGeo(g, a, b) {
  const p = g.attributes.position, col = new Float32Array(p.count * 3), ca = new THREE.Color(a), cb = new THREE.Color(b), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { c.copy(ca).lerp(cb, clamp(p.getY(i) * 0.6 + 0.5, 0, 1)); col.set([c.r, c.g, c.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

export function trunkGeometry() {
  // unit trunk: radius 1, height 1, flared buttress roots at the bottom
  const g = new THREE.CylinderGeometry(0.62, 1, 1, 12, 14, false); g.translate(0, 0.5, 0);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    const root = Math.pow(1 - clamp(y / 0.08, 0, 1), 2) * (1 + Math.max(0, Math.sin(a * 5)) * 1.6);
    const ridge = 1 + Math.sin(a * 9 + y * 6) * 0.04;
    const s = (1 + root) * ridge;
    p.setX(i, x * s); p.setZ(i, z * s);
    c.set('#5e4a38').lerp(new THREE.Color('#8a7356'), clamp(0.5 + Math.sin(a * 9 + y * 40) * 0.25 + nz.n2(a * 3, y * 20) * 0.3, 0, 1));
    if (y < 0.15) c.lerp(new THREE.Color('#4a5a2e'), 0.45 * (1 - y / 0.15));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export function leafClump() {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color(), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = nz.n2(v.x * 2.2 + v.z, v.y * 2.2) * 0.22 + nz.n2(v.x * 5, v.z * 5 + v.y) * 0.08;
    v.multiplyScalar(1 + n);
    p.setXYZ(i, v.x, v.y, v.z);
    // light on top, deep green underneath
    const k = clamp(v.y * 0.5 + 0.5, 0, 1);
    c.set('#2c4a1e').lerp(new THREE.Color('#9cc256'), Math.pow(k, 1.4));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export function fernGeometry() {
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const g = new THREE.PlaneGeometry(0.28, 1.1, 1, 4); g.translate(0, 0.55, 0);
    const p = g.attributes.position;
    for (let j = 0; j < p.count; j++) { const y = p.getY(j); p.setZ(j, -y * y * 0.45); p.setX(j, p.getX(j) * (1 - y * 0.6)); }
    g.rotateX(-0.5); g.rotateY(i / 7 * Math.PI * 2);
    parts.push(g);
  }
  const g = mergeGeometries(parts);
  const p = g.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const k = clamp(p.getY(i) / 0.8, 0, 1); col.set([0.5 + k * 0.5, 0.6 + k * 0.4, 0.45 + k * 0.4], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function nutGeometry() {
  const g = new THREE.SphereGeometry(0.17, 10, 8); g.scale(1, 1.25, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)); const s = 1 + Math.sin(a * 3) * 0.06; p.setX(i, p.getX(i) * s); p.setZ(i, p.getZ(i) * s); }
  g.computeVertexNormals();
  return g;
}

export function palmTree(h, R) {
  const grp = new THREE.Group();
  const lean = 0.9;
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, h * 0.6, 0), new THREE.Vector3(lean, h, 0));
  const tg = new THREE.TubeGeometry(curve, 16, 0.34, 8, false);
  const p = tg.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); c.set('#7a6648').lerp(new THREE.Color('#9c8664'), (Math.sin(y * 7) * 0.5 + 0.5) * 0.6); col.set([c.r, c.g, c.b], i * 3); }
  tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const trunk = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })); trunk.castShadow = true; grp.add(trunk);
  const frondMat = addSway(new THREE.MeshStandardMaterial({ color: '#5d8a34', roughness: 0.7, side: THREE.DoubleSide }), 0.2, 1.1, 0.8);
  for (let i = 0; i < 9; i++) {
    const g = new THREE.PlaneGeometry(0.9, 4.6, 1, 8); g.translate(0, 2.3, 0);
    const q = g.attributes.position;
    for (let j = 0; j < q.count; j++) { const y = q.getY(j); q.setZ(j, y * y * 0.11); q.setX(j, q.getX(j) * Math.sin(Math.PI * clamp(y / 4.6, 0, 1) * 0.9 + 0.2)); }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, frondMat);
    m.position.set(lean, h, 0); m.rotation.set(-1.15 + R() * 0.3, i / 9 * Math.PI * 2, 0, 'YXZ'); m.castShadow = true;
    grp.add(m);
  }
  return grp;
}

function skyDome() {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTop: { value: new THREE.Color('#5f9fc8') }, uHor: { value: new THREE.Color('#c9dfc0') } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.9999; }`,
    fragmentShader: `uniform vec3 uTop, uHor; varying vec3 vDir; void main(){ float k = smoothstep(-0.05, 0.6, vDir.y); gl_FragColor = vec4(mix(uHor, uTop, k), 1.0); }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(900, 24, 12), m);
}

function rainLines(n) {
  const g = new THREE.BufferGeometry();
  const seed = new Float32Array(n * 2 * 3), end = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { const s = [Math.random(), Math.random(), Math.random()]; seed.set(s, i * 6); seed.set(s, i * 6 + 3); end[i * 2 + 1] = 1; }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime: shared.uTime, uCam: { value: new THREE.Vector3() }, uWind: { value: 2 } },
    vertexShader: `attribute vec3 aSeed; attribute float aEnd; uniform float uTime, uWind; uniform vec3 uCam; varying float vA;
      void main(){
        float span = 46.0;
        vec3 p = uCam + vec3(aSeed.x - 0.5, 0.0, aSeed.z - 0.5) * span;
        p.y = uCam.y + 22.0 - mod(uTime * 30.0 + aSeed.y * span, span);
        p += vec3(uWind * 0.06, 1.1, 0.0) * aEnd;
        vA = 0.25 * (1.0 - aEnd * 0.8);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(vec3(0.82, 0.88, 0.92) * vA, vA); }`,
  });
  const l = new THREE.LineSegments(g, m); l.frustumCulled = false;
  return l;
}

function strikeMeter() {
  const el = document.createElement('div');
  el.className = 'strike';
  el.innerHTML = '<div class="lbl"><span>Hold to lift</span><b>let go in the gold</b></div><div class="track"><div class="win" style="left:70%;width:22%"></div><div class="fill"></div></div><div class="crack"><i></i></div>';
  (document.getElementById('hud') || document.body).appendChild(el);
  return el;
}

// A hanging vine as a chain of points: limp when nobody holds it, pinned to the hands when you do.
class Rope {
  constructor(n, A, len, hi) {
    this.n = n; this.A = A.clone(); this.len = len;
    this.p = Array.from({ length: n }, (_, i) => A.clone().add(new THREE.Vector3(0, -len * i / (n - 1), 0)));
    this.o = this.p.map(q => q.clone());
    this.end = this.p[n - 1];
    const radial = hi ? 6 : 4;
    this.radial = radial;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(n * radial * 3), nor = new Float32Array(n * radial * 3), col = new Float32Array(n * radial * 3);
    const idx = [];
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) { const a = i * radial + j, b = i * radial + (j + 1) % radial, c = a + radial, d = b + radial; idx.push(a, c, b, b, c, d); }
    for (let i = 0; i < n; i++) for (let j = 0; j < radial; j++) { const k = (i * radial + j) * 3; const t = (i % 3) / 3; col.set([0.33 + t * 0.06, 0.42 + t * 0.05, 0.2], k); }
    g.setIndex(idx);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
    this.mesh.frustumCulled = false; this.mesh.castShadow = hi;
    this.rebuild();
  }
  setLength(len) { this.len = len; }
  step(dt, t, pin, wind) {
    const n = this.n, seg = this.len / (n - 1);
    const h = Math.min(dt, 1 / 30);
    for (let i = 1; i < n; i++) {
      const q = this.p[i], o = this.o[i];
      const vx = (q.x - o.x) * 0.985, vy = (q.y - o.y) * 0.985, vz = (q.z - o.z) * 0.985;
      o.copy(q);
      q.x += vx + (wind + Math.sin(t * 0.9 + i * 0.4 + this.A.x) * 0.25) * h * h * 2; q.y += vy - 9.8 * h * h; q.z += vz + Math.cos(t * 0.7 + this.A.z) * 0.2 * h * h * 2;
    }
    let pinIdx = -1;
    if (pin) {
      // the hands hold the vine at the right distance along it
      const d = pin.distanceTo(this.A);
      pinIdx = clamp(Math.round(d / seg), 1, n - 1);
    }
    for (let it = 0; it < 6; it++) {
      this.p[0].copy(this.A);
      if (pinIdx > 0) this.p[pinIdx].copy(pin);
      for (let i = 0; i < n - 1; i++) {
        const fa = i === 0 || i === pinIdx, fb = i + 1 === pinIdx;
        if (fa && fb) continue;
        const a = this.p[i], b = this.p[i + 1];
        const d = tmp.copy(b).sub(a); const L = d.length() || 1e-6;
        const diff = (L - seg) / L;
        const wa = fa ? 0 : fb ? 1 : 0.5, wb = fb ? 0 : fa ? 1 : 0.5;
        a.addScaledVector(d, diff * wa);
        b.addScaledVector(d, -diff * wb);
      }
    }
    this.rebuild();
  }
  rebuild() {
    const g = this.mesh.geometry, pos = g.attributes.position, nor = g.attributes.normal, r = this.radial;
    const tng = new THREE.Vector3(), nA = new THREE.Vector3(), nB = new THREE.Vector3(), q = new THREE.Vector3();
    for (let i = 0; i < this.n; i++) {
      const a = this.p[Math.max(0, i - 1)], b = this.p[Math.min(this.n - 1, i + 1)];
      tng.copy(b).sub(a).normalize();
      nA.set(1, 0, 0); if (Math.abs(tng.x) > 0.9) nA.set(0, 0, 1);
      nB.crossVectors(tng, nA).normalize(); nA.crossVectors(nB, tng).normalize();
      const rad = 0.075 * (1 - i / this.n * 0.4);
      for (let j = 0; j < r; j++) {
        const ang = j / r * Math.PI * 2;
        q.copy(nA).multiplyScalar(Math.cos(ang)).addScaledVector(nB, Math.sin(ang));
        const k = i * r + j;
        nor.setXYZ(k, q.x, q.y, q.z);
        pos.setXYZ(k, this.p[i].x + q.x * rad, this.p[i].y + q.y * rad, this.p[i].z + q.z * rad);
      }
    }
    pos.needsUpdate = true; nor.needsUpdate = true;
  }
}

// dotted flight path while you hang on a vine
class Arc {
  constructor(n) {
    this.n = n;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * 3); this.a = new Float32Array(n);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aA', new THREE.BufferAttribute(this.a, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uMap: { value: glowTexture() }, uC: { value: new THREE.Color('#ffffff') } },
      vertexShader: `attribute float aA; varying float vA; void main(){ vA = aA; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = 70.0 / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D uMap; uniform vec3 uC; varying float vA; void main(){ float a = texture2D(uMap, gl_PointCoord).a * vA; gl_FragColor = vec4(uC * a, a); }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.visible = false;
  }
  set(i, p) { this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z; }
  show(count, good) {
    for (let i = 0; i < this.n; i++) this.a[i] = i < count && i % 2 === 0 ? (good ? 0.9 : 0.35) * (1 - i / this.n * 0.5) : 0;
    this.mat.uniforms.uC.value.set(good ? '#ffc94a' : '#dfe8e0');
    this.points.geometry.attributes.position.needsUpdate = true; this.points.geometry.attributes.aA.needsUpdate = true;
  }
}
