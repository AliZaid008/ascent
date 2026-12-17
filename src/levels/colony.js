import * as THREE from 'three';
import { Level } from '../core/level.js';
import { ui } from '../core/ui.js';
import { audio } from '../core/audio.js';
import { input } from '../core/input.js';
import { instance } from '../core/assets.js';
import { autoRig, antRig, antPose } from '../core/rig.js';
import { makeNoise, rng, clamp, lerp, damp, angleDamp, addRim, addSway, shared, glowTexture, ease } from '../core/util.js';
import { Motes, Bursts, skyDome } from '../world/underwater.js';
import { rockGeometry } from '../world/coral.js';
import { lightShaft } from '../world/factory.js';
import { skyEnv } from '../world/city.js';
import { Spark } from '../world/spark.js';
import { soilTex, leafTex, dryLeafTex, addBacklight, bladeGeometry, Leaf, pieceGeometry, dewMaterial, TrailDots } from '../world/macro.js';

export const meta = {
  id: 'ant', num: 2, name: 'Ant', place: 'The Colony', move: 'Scent trail', gift: 'Trail',
  text: 'One ant is nothing, ten thousand are a mind. Cut leaves, lay the trail the others follow, and get the column home through a storm.',
  blurb: 'Nobody leads. Everyone follows the scent.',
  par: 300, scoreFor3: 17000,
  controls: [['W / S', 'Walk, back up'], ['Mouse', 'Steer (click to lock)'], ['A+D', 'Turn without the mouse'], ['Shift', 'Run'], ['F (hold)', 'Smell'], ['E', 'Cut, pick up, drop'], ['Q', 'Call the column']],
  grade: { lift: [0.02, 0.015, 0.0], gain: [1.03, 1.0, 0.92], sat: 1.12, contrast: 1.08, vignette: 0.42, warp: 0, bloom: [0.55, 0.7, 0.82], exposure: 1.0, tilt: 1 },
};

const nz = makeNoise(17);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const STEP = 0.95;          // how high an ant can step onto a surface in one go
const INSIDE = 1000;        // the nest interior sits off to the side of the meadow

// the old trail from the nest to the clover, and the crossing points on it
const TRAIL = [[0, -5], [3, -16], [7, -28], [5, -40], [0, -50], [-2, -59], [-5, -70], [-4, -80], [-6, -90], [-9, -100], [-11, -106]];
const RIV = { z: -59, half: 4.2, depth: 2.6 };       // the gully the storm fills
const TWIG = { z: -85, x0: -34, x1: 26, r: 1.45 };
const CLOVER = V(-11, 0, -106);
// pebbles are part of the ground so ants walk over them: [x, z, r, h]
const PEBBLES = [[14, -22, 4, 2.6], [-12, -36, 5, 3.4], [16, -66, 6, 4.2], [-20, -62, 4, 2.2], [11, -100, 5, 3], [-26, -96, 6, 4.4], [24, -10, 5, 3.2], [-18, -14, 4.5, 2.8], [30, -48, 7, 5], [-34, -40, 6, 4]];

function Hout(x, z) {
  let h = nz.fbm(x * 0.03, z * 0.03, 4) * 2.2 + nz.n2(x * 0.16, z * 0.16) * 0.35;
  // the mound of dug-out soil around the entrance, and the crater inside it
  const r = Math.hypot(x, z);
  h += 3.4 * Math.exp(-(((r - 9) / 4.2) ** 2)) - 1.6 * sstep(5, 0, r);
  // the gully
  const zc = RIV.z + Math.sin(x * 0.06) * 2.4;
  h -= RIV.depth * sstep(RIV.half, RIV.half - 2.4, Math.abs(z - zc));
  for (const [px, pz, pr, ph] of PEBBLES) {
    const d = Math.hypot(x - px, z - pz) / pr;
    if (d < 1.15) h = Math.max(h, h + ph * Math.sqrt(Math.max(0, 1 - d * d)) * (1 + nz.n2(x * 0.5, z * 0.5) * 0.06));
  }
  // walls of tall grass beyond the play area
  h += sstep(70, 110, Math.abs(x)) * 6 + sstep(30, 60, z) * 6 + sstep(-150, -175, z) * 6;
  return h;
}

// inside: a domed chamber with the fungus garden heaped in the middle, a tunnel east to the refuse pit
const GARDEN_R = 13;
function Hin(x, z) {
  const lx = x - INSIDE, r = Math.hypot(lx, z);
  let h = nz.n2(lx * 0.2, z * 0.2) * 0.3;
  h += 5.2 * Math.exp(-((r / GARDEN_R) ** 2) * 1.6) * (1 + nz.fbm(lx * 0.25, z * 0.25, 3) * 0.25);
  h += sstep(26, 36, r) * 9 * (1 - sstep(4, 2, Math.abs(z)) * sstep(20, 30, lx)); // walls, open where the tunnel leaves
  if (lx > 30) h = nz.n2(lx * 0.2, z * 0.2) * 0.3 + sstep(2.6, 4, Math.abs(z)) * 6 - sstep(40, 46, lx) * 3;
  return h;
}
const H = (x, z) => x > INSIDE / 2 ? Hin(x, z) : Hout(x, z);

export class Colony extends Level {
  static meta = meta;
  constructor(engine) { super(engine, meta); this.grade = { ...meta.grade }; this.ambience = 'wind'; this.musicRoot = 98; }

  // ---------- world ----------
  async build(progress = () => {}) {
    const hi = this.engine.quality === 'high';
    this.hi = hi;
    const S = this.scene;
    this.sunU = { uSunV: { value: V(0, 0, -1) }, uBackK: { value: 1 } };
    S.fog = new THREE.Fog('#d9c7a0', 30, 230);
    this.grade.tilt = hi ? 1 : 0.7;

    this.out = new THREE.Group(); S.add(this.out);
    this.inn = new THREE.Group(); S.add(this.inn);

    this.sky = skyDome('#6d9cc4', '#f3dcb4', V(0.7, 0.3, -0.4)); this.sky.visible = true; this.out.add(this.sky);
    this.hemi = new THREE.HemisphereLight('#ffe9c8', '#4a3424', 1.0); S.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffe0b0', 3.2); S.add(this.sun); S.add(this.sun.target);
    if (hi) {
      this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera; c.left = -26; c.right = 26; c.top = 26; c.bottom = -26; c.near = 1; c.far = 180; this.sun.shadow.bias = -0.0008; this.sun.shadow.normalBias = 0.04;
    }
    this.env = skyEnv(this.engine.renderer, '#7aa6c9', '#f2dcb4', '#5a4030', V(0.7, 0.3, -0.4), '#ffe2b0', 5);
    S.environment = this.env;
    progress(0.1);

    // ground
    const soil = soilTex(5);
    const tg = new THREE.PlaneGeometry(240, 240, hi ? 200 : 150, hi ? 200 : 150); tg.rotateX(-Math.PI / 2); tg.translate(0, 0, -60);
    const tp = tg.attributes.position, col = new Float32Array(tp.count * 3);
    const cA = new THREE.Color('#8a6446'), cB = new THREE.Color('#5c3d28'), cWet = new THREE.Color('#3e2a1c'), cMound = new THREE.Color('#b08458'), c = new THREE.Color();
    for (let i = 0; i < tp.count; i++) {
      const x = tp.getX(i), z = tp.getZ(i), y = Hout(x, z); tp.setY(i, y);
      c.copy(cA).lerp(cB, clamp(nz.n2(x * 0.05, z * 0.05) * 0.5 + 0.5, 0, 1));
      const r = Math.hypot(x, z); c.lerp(cMound, Math.exp(-(((r - 9) / 4) ** 2)) * 0.7);
      const zc = RIV.z + Math.sin(x * 0.06) * 2.4; c.lerp(cWet, sstep(RIV.half + 1, RIV.half - 1.5, Math.abs(z - zc)) * 0.8);
      col.set([c.r, c.g, c.b], i * 3);
    }
    tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    tg.computeVertexNormals();
    soil.repeat.set(22, 22);
    const ground = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ map: soil, vertexColors: true, roughness: 0.95 }));
    ground.receiveShadow = hi; this.out.add(ground);
    progress(0.2);

    const R = rng(11);
    // pebbles sitting on their bumps, crumbs and pellets everywhere
    const peb = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, flatShading: true, envMapIntensity: 0.6 });
    const pebGeos = [rockGeometry(4, 2), rockGeometry(9, 2), rockGeometry(15, 2)];
    pebGeos.forEach(g => { const cc = new Float32Array(g.attributes.position.count * 3).fill(1); g.setAttribute('color', new THREE.BufferAttribute(cc, 3)); });
    PEBBLES.forEach(([x, z, r, h], i) => {
      const m = new THREE.Mesh(pebGeos[i % 3], peb.clone());
      m.material.color.setHSL(0.07 + R() * 0.05, 0.12 + R() * 0.2, 0.42 + R() * 0.2);
      m.position.set(x, Hout(x, z) - h * 0.55, z); m.scale.set(r * 1.02, h * 1.1, r * 1.02); m.rotation.y = R() * 6;
      m.castShadow = hi; m.receiveShadow = hi; this.out.add(m);
    });
    const crumbGeo = rockGeometry(21, 1);
    const crumbs = new THREE.InstancedMesh(crumbGeo, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, flatShading: true }), hi ? 1100 : 700);
    { const o = new THREE.Object3D(); const cc = new THREE.Color();
      for (let i = 0; i < crumbs.count; i++) {
        let x, z;
        if (i < crumbs.count * 0.3) { const a = R() * 6.28, rr = 4 + Math.pow(R(), 0.7) * 12; x = Math.cos(a) * rr; z = Math.sin(a) * rr; } // pellets on the mound
        else { x = (R() - 0.5) * 200; z = 40 - R() * 210; }
        const s = i < crumbs.count * 0.3 ? 0.12 + R() * 0.14 : 0.06 + Math.pow(R(), 3) * 0.7;
        o.position.set(x, Hout(x, z) + s * 0.2, z); o.rotation.set(R() * 3, R() * 3, R() * 3); o.scale.set(s, s * (0.6 + R() * 0.5), s); o.updateMatrix();
        crumbs.setMatrixAt(i, o.matrix); crumbs.setColorAt(i, cc.setHSL(0.05 + R() * 0.04, 0.35 + R() * 0.2, i < crumbs.count * 0.3 ? 0.3 + R() * 0.12 : 0.2 + R() * 0.2));
      } }
    crumbs.castShadow = hi; crumbs.receiveShadow = hi; this.out.add(crumbs);
    // the entrance: a hole into the dark
    const hole = new THREE.Mesh(new THREE.CircleGeometry(2.6, 40), new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, alphaMap: holeAlpha(), depthWrite: false }));
    hole.rotation.x = -Math.PI / 2; hole.position.set(0, Hout(0, 0) + 0.08, 0); this.out.add(hole);
    progress(0.3);

    // grass: a forest of blades, kept off the trail so the way stays open
    const blade = bladeGeometry(hi ? 10 : 6);
    const gMat = addBacklight(addSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, side: THREE.DoubleSide, envMapIntensity: 0.5 }), 0.5, 0.9, 1), this.sunU, 0.9);
    this.gMat = gMat;
    const nb = hi ? 1000 : 650;
    const grass = new THREE.InstancedMesh(blade, gMat, nb);
    this.blades = [];
    const trailD = (x, z) => { let m = 1e9; for (let i = 0; i < TRAIL.length - 1; i++) m = Math.min(m, segDist(x, z, TRAIL[i], TRAIL[i + 1])); return m; };
    this.trailD = trailD;
    { const o = new THREE.Object3D(); const cc = new THREE.Color(); let k = 0, guard = 0;
      while (k < nb && guard++ < nb * 30) {
        const x = (R() - 0.5) * 210, z = 50 - R() * 220;
        const td = trailD(x, z);
        if (td < 4.5 || Math.hypot(x, z) < 15 || (Math.abs(x - 34) < 26 && Math.abs(z + 34) < 10)) continue;
        if (PEBBLES.some(([px, pz, pr]) => Math.hypot(x - px, z - pz) < pr)) continue;
        if (td < 12 && R() < 0.5) continue;
        const hgt = 18 + Math.pow(R(), 1.5) * 50;
        o.position.set(x, Hout(x, z) - 0.4, z); o.rotation.set((R() - 0.5) * 0.1, R() * 6.28, (R() - 0.5) * 0.12);
        o.scale.set(hgt * (0.7 + R() * 0.6), hgt, hgt); o.updateMatrix();
        grass.setMatrixAt(k, o.matrix); grass.setColorAt(k, cc.setHSL(0.2 + R() * 0.1, 0.3 + R() * 0.25, 0.75 + R() * 0.5));
        this.blades.push({ x, z, r: hgt * 0.035 + 0.4 });
        k++;
      }
      grass.count = k; }
    grass.castShadow = hi; grass.receiveShadow = hi; this.out.add(grass);
    this.bladeGrid = grid(this.blades, 8);
    progress(0.42);

    // leaves: the clover the colony cuts, dry leaves to shelter under
    this.surfaces = [];
    const green = leafTex('#3e8a2a', '#9fd45a', 3), green2 = leafTex('#357a26', '#8cc24e', 9), dry = dryLeafTex(4);
    const cgY = Hout(CLOVER.x, CLOVER.z);
    this.ramp = new Leaf({ base: V(CLOVER.x, cgY - 0.05, CLOVER.z), yaw: 0.2, len: 17, wid: 12, rise: a => 7 * Math.pow(sstep(0, 17, a), 0.85), cup: 0.7, tex: green, hi, sun: this.sunU, backK: 0.9 });
    this.out.add(this.ramp.mesh); this.surfaces.push(this.ramp);
    // the rest of the plant: a stem and two leaflets held up high
    const stemMat = addBacklight(new THREE.MeshStandardMaterial({ color: '#5e9a3a', roughness: 0.5 }), this.sunU, 0.7);
    const stemTop = V(CLOVER.x - 5, cgY + 15, CLOVER.z - 7);
    const stem = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(CLOVER.x - 2, cgY - 1, CLOVER.z - 2), V(CLOVER.x - 3, cgY + 7, CLOVER.z - 4), stemTop]), 20, 0.55, 8), stemMat);
    stem.castShadow = hi; this.out.add(stem);
    this.clovers = [];
    [[-0.9, green2], [1.6, green]].forEach(([yaw, t], i) => {
      const lf = new Leaf({ base: stemTop.clone(), yaw, len: 13, wid: 11, rise: a => 1.2 * Math.sin(a / 13 * 2.4) - a * 0.08, cup: 0.9, tex: t, hi, sun: this.sunU, backK: 1 });
      this.out.add(lf.mesh); this.clovers.push(lf);
    });
    // old bites in the clover, cut by the colony before you
    this.ramp.addCut(15.4, -3.3, 1.7); this.clovers[0].addCut(9, 4.6, 1.8); this.clovers[1].addCut(7, -4.4, 1.7); this.clovers[1].addCut(11, 3.6, 1.5);
    // dry leaves arched over the trail: shelter from the rain later on
    this.shelters = [];
    [[V(-12, 0, -31), 1.4, 22, 13], [V(10, 0, -75), 1.9, 24, 14], [V(-18, 0, -95), 1.3, 20, 12], [V(14, 0, -2), 2.4, 18, 11]].forEach(([b, yaw, len, wid]) => {
      b.y = Hout(b.x, b.z) - 0.3;
      const lf = new Leaf({ base: b, yaw, len, wid, rise: a => 4.2 * Math.sin(Math.PI * a / len) + 0.2, cup: -0.8, tex: dry, hi, dry: true, shape: 'blade', sun: this.sunU, backK: 0.4 });
      this.out.add(lf.mesh); this.surfaces.push(lf);
      const mid = lf.toWorld(len / 2, 0); this.shelters.push({ x: mid.x, z: mid.z, r: Math.min(len, wid) * 0.45 });
    });
    // the twig across the trail
    const twigY = Hout(-4, TWIG.z) + 0.55;
    const twigCurve = new THREE.LineCurve3(V(TWIG.x0, twigY, TWIG.z), V(TWIG.x1, twigY, TWIG.z));
    const bark = barkTex();
    const twig = new THREE.Mesh(new THREE.TubeGeometry(twigCurve, 40, TWIG.r, 14), new THREE.MeshStandardMaterial({ map: bark, color: '#a38160', roughness: 0.85 }));
    twig.castShadow = hi; twig.receiveShadow = hi; this.out.add(twig);
    this.surfaces.push({ surface: (x, z) => {
      if (x < TWIG.x0 || x > TWIG.x1) return null;
      const dz = z - TWIG.z; if (Math.abs(dz) >= TWIG.r) return null;
      return twigY + Math.sqrt(TWIG.r * TWIG.r - dz * dz);
    } });
    // a mushroom on the way home, and tall flowers far off for depth
    const mush = mushroom(hi); mush.position.set(-24, Hout(-24, -48) - 0.3, -48); this.out.add(mush);
    this.shelters.push({ x: -24, z: -48, r: 8 });
    this.colliders = [{ x: -24, z: -48, r: 1.6 }, { x: CLOVER.x - 2, z: CLOVER.z - 2, r: 0.9 }];
    [[-60, -140, 110, 0.15], [58, -120, 95, 0.6], [-70, -10, 120, 0.4], [44, 28, 90, 0.9], [0, -160, 130, 0.1]].forEach(([x, z, h, hue], i) => {
      const f = flower(h, i, hue, hi, this.sunU); f.position.set(x, Hout(x, z) - 1, z); this.out.add(f);
    });
    progress(0.55);

    // dew: drops on the ground and on the clover
    const dew = dewMaterial(hi, this.env);
    const dg = new THREE.SphereGeometry(1, hi ? 28 : 16, hi ? 18 : 10); dg.scale(1, 0.82, 1);
    [[4, -12, 1.4], [-7, -44, 2.2], [9, -52, 1.2], [-1, -94, 1.6], [12, -90, 2.6], [-20, -24, 1.8], [20, -38, 1.5], [-3, -66, 1.1]].forEach(([x, z, r]) => {
      const m = new THREE.Mesh(dg, dew); m.position.set(x, Hout(x, z) + r * 0.7, z); m.scale.setScalar(r); this.out.add(m);
      this.colliders.push({ x, z, r: r * 0.95 });
    });
    [[this.ramp, 6, 2.2, 0.8], [this.clovers[0], 5, -2, 0.9], [this.clovers[1], 9, 1, 1.1]].forEach(([lf, a, cc, r]) => {
      const m = new THREE.Mesh(dg, dew); m.position.copy(lf.toWorld(a, cc)).y += r * 0.7; m.scale.setScalar(r); this.out.add(m);
    });
    progress(0.62);

    // scent: the old trail (shows when you smell), your fresh trail, nectar beads
    this.oldTrail = new TrailDots(400, '#ffc46b'); this.out.add(this.oldTrail.points);
    const pts = polyline(TRAIL, 1.4);
    pts.forEach((p, i) => this.oldTrail.add(V(p[0], Hout(p[0], p[1]), p[1]), i));
    this.newTrail = new TrailDots(900, '#ffd27a'); this.out.add(this.newTrail.points); this.newTrail.mat.uniforms.uK.value = 0.6;
    const beadMat = new THREE.MeshPhysicalMaterial({ color: '#ffb52e', roughness: 0.08, transparent: true, opacity: 0.9, emissive: '#7a3d00', emissiveIntensity: 0.6, clearcoat: 1, envMap: this.env });
    const glint = new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffcf6a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7, fog: false });
    this.beads = [];
    [[-14, -10, 0], [15, -40, 0], [-17, -70, 0], [19, -92, 0], [-23, -104, 0], [8, -34, 1], [-15, -52, 1], [6, -80, 1], [-6, -18, 1]].forEach(([x, z, ch]) => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 12), beadMat); g.add(m);
      const s = new THREE.Sprite(glint); s.scale.setScalar(2.4); g.add(s);
      g.position.set(x, Hout(x, z) + 0.45, z); this.out.add(g);
      this.beads.push({ g, ch, x, z, alive: true });
    });
    progress(0.68);

    // ---------- the nest inside ----------
    this.buildInside(hi, soil);
    progress(0.78);

    // ---------- ants ----------
    const mkAnt = async (len, tone, hero = false) => {
      const A = await instance('sauva_preta', { length: len, groundY: 0, roughness: 0.32, clearcoat: hero ? 1 : 0.5, sheen: hero ? 0.4 : 0, shadow: hi && hero, material: m => {
        if (m.name === 'preto') { m.color.set(tone); m.sheenColor.set('#d8955a'); addRim(m, '#ffdcae', 0.45); }
        if (m.name === 'grafite') { m.color.set('#3b2216'); addBacklight(m, this.sunU, 0.6); }
        if (m.name === 'verde') m.visible = false;   // the model comes carrying a leaf; ours is separate
      } });
      const rig = autoRig(A.root, antRig);
      return { obj: A.obj, bones: rig.bones, mats: A.obj.userData.mats };
    };
    const pGeo = pieceGeometry(1);
    this.pieceGeo = pGeo;
    const pieceMat = addBacklight(new THREE.MeshStandardMaterial({ map: green, roughness: 0.5, side: THREE.DoubleSide }), this.sunU, 1.1);
    this.pieceMat = pieceMat;
    const mkPiece = (k = 1.25) => { const p = new THREE.Mesh(pGeo, pieceMat); p.scale.setScalar(k); p.castShadow = hi; return p; };

    const PA = await mkAnt(1, '#4a2416', true);
    this.player = { ...PA, pos: V(), vel: V(), vy: 0, air: false, yaw: 0, ph: 0, hp: 1, stam: 1, scent: 1, up: V(0, 1, 0), carry: null, stun: 0 };
    S.add(PA.obj);
    // the leaf piece you carry, held up over your back like a sail
    this.myPiece = mkPiece(0.8);
    this.myPiece.position.set(0, 0.28, -0.12); this.myPiece.rotation.set(-0.15, 0, 0);
    this.player.bones.head.add(this.myPiece); this.myPiece.visible = false;
    // what you carry inside: a clump of mould
    this.clump = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 2), new THREE.MeshStandardMaterial({ color: '#9aa49a', roughness: 1, emissive: '#1d261d' }));
    this.clump.position.set(0, 0.05, -0.55); this.player.bones.head.add(this.clump); this.clump.visible = false;
    progress(0.86);

    this.workers = [];
    const NW = 14;
    for (let i = 0; i < NW; i++) {
      const W = await mkAnt(0.92 + (i % 3) * 0.05, ['#4a2416', '#3a1c12', '#55301e'][i % 3]);
      const piece = mkPiece(0.75); piece.position.set(0, 0.28, -0.12); piece.rotation.set(-0.2, 0, 0); W.bones.head.add(piece);
      S.add(W.obj);
      this.workers.push({ ...W, piece, i, pos: V(), yaw: 0, ph: Math.random() * 6, speed: 0, s: 0, state: 'loop', lost: false, seed: Math.random() * 100, up: V(0, 1, 0), target: V(), flee: V(), wait: 0 });
    }
    // the queen
    const Q = await mkAnt(3.4, '#5a2c18', true);
    Q.bones.gaster.scale.set(1.9, 1.7, 2.6);
    this.queen = Q; S.add(Q.obj);
    Q.obj.position.set(INSIDE - 2, Hin(INSIDE - 2, 22) + 0.1, 22); Q.obj.rotation.y = Math.PI;
    progress(0.93);

    // weather and particles
    this.pollen = new Motes(hi ? 360 : 180, 40, '#fff0c2', 0.09); this.pollen.mat.uniforms.uDrift.value.set(0.6, 0.12, -0.3); S.add(this.pollen.points);
    this.fx = new Bursts(600, '#e9d3b0', false); this.fx.gravity = 6; S.add(this.fx.points);
    this.glow = new Bursts(400, '#ffd48a', true); S.add(this.glow.points);
    this.splash = new Bursts(600, '#e9f3f6', true); this.splash.gravity = 14; S.add(this.splash.points);
    this.rain = rainStreaks(hi ? 1400 : 700); this.rain.visible = false; S.add(this.rain);
    this.drops = [];
    const dropGeo = new THREE.SphereGeometry(0.7, 14, 10); dropGeo.scale(1, 1.6, 1);
    const ringGeo = new THREE.RingGeometry(0.75, 1, 40); ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(dropGeo, dewMaterial(false, this.env)); m.visible = false; S.add(m);
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#1b2a33', transparent: true, opacity: 0, depthWrite: false }));
      ring.visible = false; S.add(ring);
      this.drops.push({ m, ring, on: false, t: 0, pos: V() });
    }
    this.water = gullyWater(); this.water.visible = false; this.out.add(this.water);
    this.bridgeSurf = { on: false, a: V(), b: V(), surface: (x, z) => {
      const B = this.bridgeSurf; if (!B.on) return null;
      const dx = B.b.x - B.a.x, dz = B.b.z - B.a.z, L2 = dx * dx + dz * dz;
      const t = ((x - B.a.x) * dx + (z - B.a.z) * dz) / L2; if (t < 0 || t > 1) return null;
      const px = B.a.x + dx * t, pz = B.a.z + dz * t; if (Math.hypot(x - px, z - pz) > 1.3) return null;
      return lerp(B.a.y, B.b.y, t) - Math.sin(Math.PI * t) * 0.9 + 0.3;
    } };
    this.surfaces.push(this.bridgeSurf);
    this.wind = { t: 0, on: 0, dir: V(1, 0, 0), k: 0 };
    this.spark = new Spark(S, { color: '#ffd9a0' });
    this.camLook = V(); this.camYaw = 0; this.camPitch = 0; this.camDist = 3.4;
    progress(1);
  }

  buildInside(hi, soil) {
    const G = this.inn;
    // floor with the garden heaped in the middle
    const floor = new THREE.PlaneGeometry(90, 76, hi ? 220 : 130, hi ? 190 : 110); floor.rotateX(-Math.PI / 2); floor.translate(6, 0, 0);
    const p = floor.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
    const soilC = new THREE.Color('#a77a52'), gardC = new THREE.Color('#fff4dc'), gardC2 = new THREE.Color('#e2cfa4');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) + INSIDE, z = p.getZ(i), y = Hin(x, z);
      p.setX(i, x); p.setY(i, y);
      const r = Math.hypot(x - INSIDE, z);
      const k = sstep(GARDEN_R + 1, GARDEN_R - 3, r);
      c.copy(soilC).lerp(gardC2, k).lerp(gardC, k * clamp(nz.n2(x * 0.6, z * 0.6) * 0.5 + 0.6, 0, 1));
      col.set([c.r, c.g, c.b], i * 3);
    }
    floor.setAttribute('color', new THREE.BufferAttribute(col, 3));
    floor.computeVertexNormals();
    const fm = new THREE.MeshStandardMaterial({ map: soil, vertexColors: true, roughness: 0.95 });
    const fl = new THREE.Mesh(floor, fm); fl.receiveShadow = hi; G.add(fl);
    // spongy lumps of fungus on the garden
    const lump = new THREE.SphereGeometry(1, hi ? 22 : 14, hi ? 16 : 10);
    { const lp = lump.attributes.position; for (let i = 0; i < lp.count; i++) { const v = V(lp.getX(i), lp.getY(i), lp.getZ(i)); v.multiplyScalar(1 + nz.n3(v.x * 3, v.y * 3, v.z * 3) * 0.18); lp.setXYZ(i, v.x, v.y, v.z); } lump.computeVertexNormals(); }
    const fungus = addRim(new THREE.MeshStandardMaterial({ color: '#f2e8d2', roughness: 0.95, emissive: '#3a2c1a', emissiveIntensity: 0.6 }), '#fff2d6', 0.35);
    const R = rng(4), nl = hi ? 520 : 260;
    const lumps = new THREE.InstancedMesh(lump, fungus, nl); const o = new THREE.Object3D(); const cc = new THREE.Color();
    this.lumps = [];
    for (let i = 0; i < nl; i++) {
      const a = R() * 6.28, r = Math.sqrt(R()) * (GARDEN_R - 1.5);
      const x = INSIDE + Math.cos(a) * r, z = Math.sin(a) * r, s = 0.25 + R() * 0.6 * (1 - r / GARDEN_R * 0.5);
      o.position.set(x, Hin(x, z) - s * 0.35, z); o.scale.set(s, s * 0.7, s); o.rotation.set(R(), R(), R()); o.updateMatrix();
      lumps.setMatrixAt(i, o.matrix); lumps.setColorAt(i, cc.setHSL(0.11, 0.25 + R() * 0.2, 0.75 + R() * 0.15));
    }
    lumps.castShadow = hi; lumps.receiveShadow = hi; G.add(lumps);
    // the dome over everything, roots pushing through
    const dome = new THREE.SphereGeometry(38, hi ? 64 : 36, hi ? 32 : 18, 0, Math.PI * 2, 0, Math.PI * 0.55);
    const dp = dome.attributes.position;
    for (let i = 0; i < dp.count; i++) { const v = V(dp.getX(i), dp.getY(i), dp.getZ(i)); v.multiplyScalar(1 + nz.n3(v.x * 0.08, v.y * 0.08, v.z * 0.08) * 0.12); v.y *= 0.62; dp.setXYZ(i, v.x, v.y - 1, v.z); }
    dome.computeVertexNormals();
    const domeM = new THREE.MeshStandardMaterial({ map: soil, color: '#9a8270', roughness: 1, side: THREE.BackSide });
    const dm = new THREE.Mesh(dome, domeM); dm.position.set(INSIDE, 0, 0); G.add(dm);
    const tun = new THREE.CylinderGeometry(4.2, 4.2, 18, 20, 8, true); tun.rotateZ(Math.PI / 2);
    const tm = new THREE.Mesh(tun, new THREE.MeshStandardMaterial({ map: soil, color: '#7a5a42', roughness: 1, side: THREE.BackSide })); tm.position.set(INSIDE + 38, 2, 0); G.add(tm);
    const rootMat = new THREE.MeshStandardMaterial({ color: '#b98d63', roughness: 0.8 });
    for (let i = 0; i < 9; i++) {
      const a = R() * 6.28, r = 6 + R() * 20, x = INSIDE + Math.cos(a) * r, z = Math.sin(a) * r;
      const top = 23 - (r / 38) ** 2 * 18;
      const curve = new THREE.CatmullRomCurve3([V(x, top + 2, z), V(x + R() * 2 - 1, top - 3 - R() * 3, z + R() * 2 - 1), V(x + R() * 3 - 1.5, top - 6 - R() * 6, z + R() * 3 - 1.5)]);
      G.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.25 + R() * 0.3, 6), rootMat));
    }
    // light falling in from the entrance shaft, and the refuse pit at the end of the tunnel
    const shaft = lightShaft(5, 5, 32, '#ffd9a0', 0.16); shaft.position.set(INSIDE + 8, 24, -6); shaft.rotation.set(-Math.PI / 2 + 0.25, 0, 0.15); G.add(shaft);
    this.innLight = new THREE.SpotLight('#ffcf94', 900, 60, 0.6, 0.7, 1.6); this.innLight.position.set(INSIDE + 8, 24, -6); this.innLight.target.position.set(INSIDE, 0, 2);
    G.add(this.innLight); G.add(this.innLight.target);
    if (hi) { this.innLight.castShadow = true; this.innLight.shadow.mapSize.set(1024, 1024); }
    this.innFill = new THREE.PointLight('#ffd9b4', 220, 70, 1.1); this.innFill.position.set(INSIDE, 6, 0); G.add(this.innFill);
    this.pit = V(INSIDE + 42, Hin(INSIDE + 42, 0), 0);
    const pitM = new THREE.Mesh(new THREE.CircleGeometry(3.2, 32), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, alphaMap: holeAlpha(), depthWrite: false }));
    pitM.rotation.x = -Math.PI / 2; pitM.position.copy(this.pit).y += 0.06; G.add(pitM);
    const junk = new THREE.InstancedMesh(rockGeometry(30, 1), new THREE.MeshStandardMaterial({ color: '#7d7a66', roughness: 1, flatShading: true }), 40);
    for (let i = 0; i < 40; i++) { const a = R() * 6.28, r = 3 + R() * 3; o.position.set(this.pit.x - 2 + Math.cos(a) * r * 0.6, 0, Math.sin(a) * r * 0.6); o.position.y = Hin(o.position.x, o.position.z); o.scale.setScalar(0.3 + R() * 0.5); o.rotation.set(R(), R(), R()); o.updateMatrix(); junk.setMatrixAt(i, o.matrix); }
    G.add(junk);
    this.spores = new Motes(hi ? 260 : 140, 30, '#fff6dc', 0.07); this.spores.mat.uniforms.uDrift.value.set(0.05, 0.12, 0.02); G.add(this.spores.points);
    // mould patches
    this.molds = [];
    const fuzz = new THREE.IcosahedronGeometry(1, 2);
    const moldMat = new THREE.MeshStandardMaterial({ color: '#8f9a86', roughness: 1, emissive: '#2a3324', emissiveIntensity: 1, transparent: true, opacity: 0.95 });
    const moldGlow = new THREE.SpriteMaterial({ map: glowTexture(), color: '#b8ff9a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: false });
    for (let i = 0; i < 10; i++) {
      const g = new THREE.Group();
      for (let k = 0; k < 6; k++) { const m = new THREE.Mesh(fuzz, moldMat); m.position.set((Math.random() - .5) * 1.4, Math.random() * 0.3, (Math.random() - .5) * 1.4); m.scale.setScalar(0.35 + Math.random() * 0.4); g.add(m); }
      const s = new THREE.Sprite(moldGlow.clone()); s.scale.setScalar(4.5); s.position.y = 0.6; g.add(s);
      g.visible = false; G.add(g);
      this.molds.push({ g, glow: s, on: false, grow: 0, pos: V() });
    }
    G.visible = false;
  }

  abilityList() {
    const a = [{ id: 'run', key: 'Shift', name: 'Run' }, { id: 'smell', key: 'F', name: 'Smell' }];
    if (this.chapter >= 1) a.push({ id: 'call', key: 'Q', name: 'Call' });
    return a;
  }

  // ---------- chapters ----------
  async start(chapter = 0) {
    this.chapter = chapter;
    const P = this.player;
    Object.assign(P, { hp: 1, vy: 0, air: false, stam: 1, scent: 1, carry: null, stun: 0 });
    P.vel.set(0, 0, 0);
    this.state = 'cine';
    ui.hud.clear();
    this.myPiece.visible = false; this.clump.visible = false;
    this.newTrail.clear(); this.lead = []; this.leadLen = 0;
    this.drops.forEach(d => { d.on = false; d.m.visible = false; d.ring.visible = false; });
    this.bridgeSurf.on = false; this.bridgeT = 0; this.bridge = null;
    this.cut = null; this.cine = null; this.timers = [];
    this.wind.on = 0; this.wind.t = 4;
    this.beads.forEach(b => { b.alive = b.ch === chapter; b.g.visible = b.alive; });
    const outside = chapter < 2;
    this.out.visible = outside; this.inn.visible = !outside;
    this.sun.visible = outside; this.pollen.points.visible = outside;
    this.rain.visible = chapter === 1; this.water.visible = chapter === 1;
    this.queen.obj.visible = !outside;
    this.flash = 0;
    if (chapter === 0) {
      this.setMood('morning');
      audio.ambience('wind');
      P.pos.set(0, 0, -6); P.yaw = 0; this.camYaw = 0;
      this.phase = 'find';
      this.workers.forEach((w, i) => this.workerLoop(w, i));
      this.spark.place(V(CLOVER.x - 4, Hout(CLOVER.x, CLOVER.z) + 10, CLOVER.z - 10)); this.spark.visible = true;
      ui.hud.chapter('I · The Trail');
      await ui.card('I', 'The Trail', 'Dawn at the colony. The clover by the twig is fresh again. Find it, cut a piece and bring it home.');
      ui.hud.obj('Find the clover. Hold F to smell the old trail');
      this.prompt('<kbd>W</kbd> walk · <kbd>Mouse</kbd> steer · hold <kbd>F</kbd> to smell the trail', 6500);
    } else if (chapter === 1) {
      this.setMood('storm');
      audio.ambience('storm');
      const start = polyline(TRAIL, 1)[polyline(TRAIL, 1).length - 3];
      P.pos.set(start[0] + 1, 0, start[1] + 2); P.yaw = Math.PI; this.camYaw = Math.PI;
      P.carry = 'leaf'; this.myPiece.visible = true;
      this.phase = 'lead';
      this.waterY = Hout(0, RIV.z) - RIV.depth + 0.4;
      // the column, loaded and waiting at the clover
      this.workers.forEach((w, i) => {
        const a = (i / this.workers.length) * 6.28;
        w.pos.set(P.pos.x + Math.cos(a) * (2 + (i % 3)), 0, P.pos.z + 3 + Math.sin(a) * 2 + i * 0.3);
        w.pos.y = this.groundAt(w.pos.x, w.pos.z, 99);
        w.state = i < 12 ? 'follow' : 'off'; w.lost = false; w.piece.visible = true; w.obj.visible = i < 12; w.home = false;
      });
      for (let k = 0; k < 6; k++) this.recordLead(V(P.pos.x, 0, P.pos.z + 6 - k));
      this.spark.place(V(2, Hout(0, -8) + 8, -8));
      ui.hud.chapter('II · The Storm');
      await ui.card('II', 'The Storm', 'Rain is coming and twelve of your sisters are out at the clover. Lead them home. They follow your scent.');
      ui.hud.alert('You learned Call', false, 2400); audio.chime(587);
      ui.hud.obj('Lead the column home');
      this.prompt('They follow your trail · watch for drop shadows · <kbd>Q</kbd> calls stragglers back', 6500);
    } else {
      this.setMood('inside');
      audio.ambience('hum');
      P.pos.set(INSIDE - 20, 0, -8); P.yaw = -Math.PI / 2; this.camYaw = -Math.PI / 2 + 0.3;
      this.phase = 'mould';
      this.molds.forEach(m => { m.on = false; m.g.visible = false; });
      this.spawned = 0; this.cleared = 0; this.moldT = 0; this.MOLDS = 7;
      for (let k = 0; k < 2; k++) this.spawnMold();
      this.workers.forEach((w, i) => { w.state = 'tend'; w.obj.visible = i < 10; w.piece.visible = false; w.pos.set(INSIDE + (Math.random() - .5) * 18, 0, (Math.random() - .5) * 18); w.pos.y = Hin(w.pos.x, w.pos.z); w.target.copy(w.pos); });
      this.spark.place(V(INSIDE + 8, 20, -6));
      ui.hud.chapter('III · The Garden');
      await ui.card('III', 'The Garden', 'Underground, the leaves become a garden of fungus that feeds everyone. Something grey is growing in it.');
      ui.hud.obj('Find the mould and carry it to the refuse pit');
      this.prompt('Hold <kbd>F</kbd> to smell the mould · <kbd>E</kbd> bites it free · the pit is down the east tunnel', 7000);
    }
    P.pos.y = this.groundAt(P.pos.x, P.pos.z, 99);
    ui.hud.abilities(this.abilityList());
    this.updateHud();
    this.state = 'play';
  }

  setMood(kind) {
    const u = this.engine.grade.uniforms;
    const M = {
      morning: { sun: [0.72, 0.32, -0.45], col: '#ffd9a6', int: 3.4, hemi: ['#ffe8c4', '#4a3222', 1.0], fog: '#dfc9a0', fogN: 30, fogF: 220, zen: '#6d9cc4', hor: '#f3d9ac', grade: { lift: [0.02, 0.015, 0], gain: [1.04, 1.0, 0.9], sat: 1.14 }, back: 1 },
      storm: { sun: [0.2, 0.6, -0.3], col: '#b9c6cc', int: 1.2, hemi: ['#9fb0b8', '#2e2a26', 1.1], fog: '#6f7a78', fogN: 14, fogF: 130, zen: '#46545c', hor: '#7d8a88', grade: { lift: [0.0, 0.01, 0.02], gain: [0.95, 1.0, 1.04], sat: 0.85 }, back: 0.25 },
      inside: { sun: [0.2, 1, 0.1], col: '#000000', int: 0, hemi: ['#c4ad96', '#2e231b', 1.4], fog: '#2c2119', fogN: 22, fogF: 95, zen: '#000', hor: '#000', grade: { lift: [0.015, 0.012, 0.01], gain: [1.02, 1.0, 0.96], sat: 0.92 }, back: 0 },
    }[kind];
    this.mood = kind; this.M = M;
    this.sunDir = V(...M.sun).normalize();
    this.sun.color.set(M.col); this.sun.intensity = M.int;
    this.hemi.color.set(M.hemi[0]); this.hemi.groundColor.set(M.hemi[1]); this.hemi.intensity = M.hemi[2];
    this.scene.fog.color.set(M.fog); this.scene.fog.near = M.fogN; this.scene.fog.far = M.fogF;
    this.sky.material.uniforms.uZen.value.set(M.zen); this.sky.material.uniforms.uHor.value.set(M.hor); this.sky.material.uniforms.uSun.value.copy(this.sunDir);
    this.sunU.uBackK.value = M.back;
    this.scene.environment = kind === 'inside' ? null : this.env;
    u.uLift.value.fromArray(M.grade.lift); u.uGain.value.fromArray(M.grade.gain); u.uSat.value = M.grade.sat;
    this.baseSat = M.grade.sat;
  }

  prompt(html, ms) { ui.hud.prompt(html); clearTimeout(this._pt); if (ms) this._pt = setTimeout(() => ui.hud.prompt(null), ms); }
  later(sec, fn) { this.timers.push({ t: sec, fn, ch: this.chapter }); }

  updateHud() {
    if (this.chapter === 0) ui.hud.ticks(this.phase === 'find' ? 0 : this.phase === 'cut' ? 1 : this.phase === 'home' ? 2 : 3, 3);
    else if (this.chapter === 1) ui.hud.ticks(this.workers.filter(w => w.state === 'follow' && !w.lost).length, 12);
    else ui.hud.ticks(this.cleared, this.MOLDS);
  }

  // ---------- ground ----------
  groundAt(x, z, y) {
    let h = H(x, z);
    if (x < INSIDE / 2) for (const s of this.surfaces) { const v = s.surface(x, z); if (v !== null && v <= y + STEP && v > h) h = v; }
    return h;
  }
  waterAt(x, z) {
    if (this.chapter !== 1 || x > INSIDE / 2) return 0;
    return Math.max(0, this.waterY - Hout(x, z));
  }
  sheltered(x, z) { return this.shelters.some(s => Math.hypot(x - s.x, z - s.z) < s.r); }

  // ---------- frame ----------
  tick(dt, t) {
    shared.uTime.value = t;
    for (const tm of this.timers) if (this.state === 'play' && tm.ch === this.chapter && (tm.t -= dt) <= 0 && !tm.done) { tm.done = true; tm.fn(); }
    this.timers = this.timers.filter(tm => !tm.done);
    if (this.state === 'play') this.control(dt, t);
    if (this.state === 'play' || this.state === 'cine' || this.state === 'finale') this.simulate(dt, t);
    this.workersUpdate(dt, t);
    if (this.chapter === 1) this.weather(dt, t);
    if (this.chapter === 2) this.garden(dt, t);
    if (this.cine) this.cine(dt, t); else this.updateCamera(dt);
    this.spark.update(dt);
    this.fx.update(dt, 0, 2); this.glow.update(dt, 0.5, 1.2); this.splash.update(dt, 0, 1.2);
    this.pollen.update(this.camera); this.spores.update(this.camera);
    const P = this.player;
    if (this.sun.castShadow) { this.sun.target.position.copy(P.pos); this.sun.position.copy(P.pos).addScaledVector(this.sunDir, 80); }
    else this.sun.position.copy(this.sunDir).multiplyScalar(100);
    this.sky.position.copy(this.camera.position);
    this.sunU.uSunV.value.copy(this.sunDir).transformDirection(this.camera.matrixWorldInverse);
    // keep the sharp band of the macro lens on the ant
    const u = this.engine.grade.uniforms;
    const pp = P.pos.clone().add(V(0, 0.4, 0)).project(this.camera);
    u.uFocus.value = damp(u.uFocus.value, clamp(pp.y * 0.5 + 0.5, 0.25, 0.75), 6, dt);
    // smelling washes out colour so the scent stands out
    const smell = this.smelling ? 1 : 0;
    this.smellK = damp(this.smellK || 0, smell, 6, dt);
    u.uSat.value = lerp(this.baseSat ?? 1.1, 0.35, this.smellK);
    this.oldTrail.mat.uniforms.uK.value = lerp(this.chapter === 0 ? 0.07 : 0, 1.3, this.smellK);
    this.newTrail.mat.uniforms.uK.value = lerp(0.55, 1.4, this.smellK);
    this.molds.forEach(m => { m.glow.material.opacity = m.on ? this.smellK * 0.9 + 0.08 : 0; });
    this.flash = Math.max(0, (this.flash || 0) - dt * 3);
    u.uFlash.value = this.flash * 0.6;
    this.beads.forEach((b, i) => { if (b.alive) { b.g.position.y = H(b.x, b.z) + 0.5 + Math.sin(t * 2 + i) * 0.12; } });
  }

  control(dt, t) {
    const P = this.player;
    this.camYaw -= input.mouse.dx * 0.0024;
    this.camPitch = clamp(this.camPitch - input.mouse.dy * 0.002, -0.35, 0.8);
    this.camYaw += input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * 2.1 * dt;
    // smell
    this.smelling = input.down('KeyF') && P.scent > 0.02;
    P.scent = clamp(P.scent + (this.smelling ? -0.12 : 0.18) * dt, 0, 1);
    ui.hud.ability('smell', P.scent, false);
    if (input.hit('KeyF')) audio.whoosh?.();
    if (this.cut) return this.cutting(dt, t);
    const fwd = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const run = input.any('ShiftLeft', 'ShiftRight') && P.stam > 0.05 && fwd > 0;
    let speed = run ? 9 : 5.2;
    if (P.carry === 'leaf') speed *= 0.72;
    if (this.smelling) speed *= 0.7;
    if (P.stun > 0) speed = 0;
    P.stam = clamp(P.stam + (run ? -0.28 : 0.22) * dt, 0, 1);
    ui.hud.ability('run', P.stam, false);
    const dir = V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const want = dir.multiplyScalar(fwd * speed);
    // gusts push the leaf you carry
    if (P.carry === 'leaf' && this.wind.k > 0.01) want.addScaledVector(this.wind.dir, this.wind.k * 4.2);
    P.vel.x = damp(P.vel.x, want.x, 10, dt); P.vel.z = damp(P.vel.z, want.z, 10, dt);
    // call the column
    if (this.chapter >= 1) {
      this.callT = Math.max(0, (this.callT || 0) - dt);
      ui.hud.ability('call', 1 - this.callT / 2.5, false);
      if (input.hit('KeyQ') && this.callT <= 0) this.call();
    }
    if (input.hit('KeyE')) this.act();
  }

  act() {
    const P = this.player;
    if (this.chapter === 0 && this.phase === 'cut' && this.cutSpot && P.pos.distanceTo(this.cutSpot) < 2.6) return this.beginCut();
    if (this.chapter === 2) {
      if (!P.carry) {
        const m = this.molds.find(m => m.on && Math.hypot(m.pos.x - P.pos.x, m.pos.z - P.pos.z) < 2.6);
        if (m) {
          m.on = false; m.g.visible = false; P.carry = 'mould'; this.clump.visible = true;
          audio.crack(); this.fx.emit(m.pos, 16, 3, 0.8, 0.5, new THREE.Color('#a7b39a')); this.hitstop(50);
          ui.hud.obj('Take it down the east tunnel to the pit');
          this.addScore(Math.round(300 + 300 * (1 - m.grow)), m.pos, 'bitten off');
          return;
        }
      } else if (P.carry === 'mould' && P.pos.distanceTo(this.pit) < 5) return this.dropMould();
    }
    audio.beep(330);
  }

  call() {
    const P = this.player;
    this.callT = 2.5;
    audio.chime(392); audio.insect();
    this.glow.emit(P.pos.clone().add(V(0, 0.5, 0)), 26, 6, 0.8, 0.6, new THREE.Color('#ffd27a'));
    let back = 0;
    this.workers.forEach(w => { if (w.state === 'follow' && w.lost && w.pos.distanceTo(P.pos) < 16) { w.lost = false; back++; } });
    if (back) { this.addScore(150 * back, P.pos, back > 1 ? `${back} back in line` : 'back in line'); this.updateHud(); }
    if (this.chapter === 1 && this.phase === 'bridge' && this.atBank()) this.buildBridge();
  }

  simulate(dt, t) {
    const P = this.player;
    if (P.stun > 0) P.stun -= dt;
    if (!this.cut) {
      const ox = P.pos.x, oz = P.pos.z;
      let nx = P.pos.x + P.vel.x * dt, nz2 = P.pos.z + P.vel.z * dt;
      // bump off blades, stems and drops
      const push = (x, z, r) => { const dx = nx - x, dz = nz2 - z, d = Math.hypot(dx, dz); if (d < r + 0.45 && d > 1e-4) { const k = (r + 0.45 - d) / d; nx += dx * k; nz2 += dz * k; } };
      if (nx < INSIDE / 2) {
        for (const b of near(this.bladeGrid, nx, nz2, 8)) push(b.x, b.z, b.r);
        for (const c of this.colliders) push(c.x, c.z, c.r);
        nx = clamp(nx, -95, 95); nz2 = clamp(nz2, -165, 40);
        // deep water stops you
        if (this.waterAt(nx, nz2) > 0.3 && this.groundAt(nx, nz2, P.pos.y) < this.waterY - 0.1) {
          nx = ox; nz2 = oz; P.vel.multiplyScalar(-0.3);
          if (!this._wetMsg) { this._wetMsg = true; ui.hud.alert('Too deep to cross alone', true, 1600); audio.splash(); this.later(2, () => this._wetMsg = false); }
        }
      } else {
        // inside: stay in the chamber or the tunnel
        const lx = nx - INSIDE, r = Math.hypot(lx, nz2);
        const inTunnel = lx > 26 && lx < 45 && Math.abs(nz2) < 2.6;
        if (!inTunnel && r > 31) { nx = INSIDE + lx / r * 31; nz2 = nz2 / r * 31; }
        if (inTunnel) nx = Math.min(nx, INSIDE + 45);
        for (const w of this.workers) if (w.obj.visible) { const dx = nx - w.pos.x, dz = nz2 - w.pos.z, d = Math.hypot(dx, dz); if (d < 0.8 && d > 1e-4) { nx += dx / d * (0.8 - d) * 0.5; nz2 += dz / d * (0.8 - d) * 0.5; } }
        const qx = this.queen.obj.position.x, qz = this.queen.obj.position.z;
        { const dx = nx - qx, dz = nz2 - qz, d = Math.hypot(dx, dz); if (d < 3.4) { nx = qx + dx / d * 3.4; nz2 = qz + dz / d * 3.4; } }
      }
      P.pos.x = nx; P.pos.z = nz2;
      const g = this.groundAt(P.pos.x, P.pos.z, P.pos.y);
      if (P.pos.y > g + 0.15) { P.vy -= 30 * dt; P.pos.y = Math.max(g, P.pos.y + P.vy * dt); P.air = P.pos.y > g; }
      else { P.pos.y = g; P.vy = 0; P.air = false; }
    }
    // align with the surface
    const e = 0.35, y0 = P.pos.y;
    const n = V(this.groundAt(P.pos.x - e, P.pos.z, y0) - this.groundAt(P.pos.x + e, P.pos.z, y0), 2 * e, this.groundAt(P.pos.x, P.pos.z - e, y0) - this.groundAt(P.pos.x, P.pos.z + e, y0)).normalize();
    P.up.lerp(n, 1 - Math.exp(-14 * dt)).normalize();
    const sp = Math.hypot(P.vel.x, P.vel.z);
    if (sp > 0.3 && !this.cut) P.yaw = angleDamp(P.yaw, Math.atan2(-P.vel.x, -P.vel.z), 10, dt);
    P.ph += (this.cut ? 2.2 : sp) * dt * 3.2;
    antPose(P.bones, P.ph, clamp((this.cut ? 0.5 : sp) / 5, 0, 1), t, { bite: this.cut ? 0.6 + Math.sin(t * 22) * 0.3 : P.carry === 'mould' ? 0.4 : 0, raise: P.carry === 'leaf' ? 0.15 : 0 });
    orient(P.obj, P.pos, P.up, P.yaw, 0.02);
    // lay your trail as you walk home with something
    if (this.layTrail && this.state === 'play' && sp > 0.5) this.recordLead(P.pos, true);
    if (this.chapter === 1 && this.state === 'play' && sp > 0.5) this.recordLead(P.pos, false);
    if (this.state !== 'play') return;
    // nectar
    for (const b of this.beads) if (b.alive && Math.hypot(b.x - P.pos.x, b.z - P.pos.z) < 1.4) {
      b.alive = false; b.g.visible = false; P.stam = 1; P.hp = Math.min(1, P.hp + 0.2);
      this.glow.emit(b.g.position, 22, 3, 0.7, 0.5, new THREE.Color('#ffc65a'));
      this.addScore(400, b.g.position, 'nectar'); audio.eat(3); this.hitstop(40);
    }
    ui.hud.vital(P.hp, 'Vitality');
    this.chapterLogic(dt, t);
  }

  recordLead(p, draw) {
    const last = this.lead[this.lead.length - 1];
    if (last && last.distanceTo(p) < 0.7) return;
    if (last) this.leadLen += last.distanceTo(p);
    const q = p.clone(); q.d = this.leadLen;
    this.lead.push(q);
    if (this.lead.length > 2000) this.lead.shift();
    if (draw || this.chapter === 1) this.newTrail.add(q, this.lead.length);
  }
  // point on your trail at distance d from its start
  leadAt(d, out) {
    const L = this.lead; if (!L.length) return out.copy(this.player.pos);
    if (d <= L[0].d) return out.copy(L[0]);
    let lo = 0, hi = L.length - 1;
    if (d >= L[hi].d) return out.copy(L[hi]);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L[m].d < d) lo = m; else hi = m; }
    const a = L[lo], b = L[hi], k = (d - a.d) / Math.max(1e-4, b.d - a.d);
    return out.copy(a).lerp(b, k);
  }

  chapterLogic(dt, t) {
    const P = this.player;
    if (this.chapter === 0) {
      if (this.phase === 'find' && Math.hypot(P.pos.x - CLOVER.x, P.pos.z - CLOVER.z) < 9) {
        this.phase = 'cut';
        const a = 11.5, cc = this.ramp.half(a) - 0.3;
        this.cutSpot = this.ramp.toWorld(a - 1.8, cc);
        this.cutMark = this.cutMark || cutMarker(); this.out.add(this.cutMark);
        this.placeArc(a, cc);
        this.addScore(600, P.pos, 'found it'); audio.chime(523);
        ui.hud.obj('Climb the leaf and cut a piece at the marked edge');
        this.prompt('Walk up the leaf · <kbd>E</kbd> at the marked edge to start cutting', 6000);
        this.spark.goTo(this.cutSpot.clone().add(V(0, 4, 0)));
        this.updateHud();
      }
      if (this.phase === 'cut' && this.cutMark) this.cutMark.visible = true;
      if (this.phase === 'home') {
        this.windUpdate(dt, t);
        if (Math.hypot(P.pos.x, P.pos.z) < 4) this.deliver();
      }
    } else if (this.chapter === 1) this.leadLogic(dt, t);
    else if (this.phase === 'queen' && P.pos.distanceTo(this.queen.obj.position) < 6.5) this.finale();
  }

  // ---------- cutting ----------
  placeArc(a0, c0) {
    this.arc = { a0, c0, r: 1.8 };
    const pts = [];
    for (let i = 0; i <= 24; i++) { const th = Math.PI * i / 24; pts.push(this.ramp.toWorld(a0 - 1.8 * Math.cos(th), c0 - 1.8 * Math.sin(th)).add(V(0, 0.08, 0))); }
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    if (this.arcLine) this.out.remove(this.arcLine);
    this.arcLine = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffe2a0', map: glowTexture(), size: 0.5, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.out.add(this.arcLine);
    this.cutMark.position.copy(this.ramp.toWorld(a0 - 1.8, c0)).y += 0.1;
  }
  beginCut() {
    this.cut = { u: 0, e: 0, err: 0, n: 0, drift: Math.random() * 6 };
    this.cutMark.visible = false;
    this.phase = 'cutting';
    ui.hud.obj('Keep the cut on the line');
    this.prompt('<kbd>A</kbd> <kbd>D</kbd> or <kbd>Mouse</kbd> steer the jaws · veins pull you off the line', 0);
    this.cutTrace = [];
    if (this.cutLine) this.out.remove(this.cutLine);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(1200 * 3), 3)); lg.setDrawRange(0, 0);
    this.cutLine = new THREE.Points(lg, new THREE.PointsMaterial({ color: '#1c3310', size: 0.32, transparent: true, opacity: 0.85, depthWrite: false })); this.cutLine.frustumCulled = false;
    this.out.add(this.cutLine);
    audio.grab();
  }
  cutting(dt, t) {
    const C = this.cut, A = this.arc, P = this.player;
    C.u += dt * 0.19;
    const steer = input.axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) + clamp(input.mouse.dx * 0.03, -1.5, 1.5);
    const drift = Math.sin(C.u * 11 + C.drift) * 0.9 + Math.sin(C.u * 23 + C.drift * 2) * 0.4;
    C.e = clamp(C.e + (drift - steer * 2.2) * dt * 0.9, -1.2, 1.2);
    C.err += Math.abs(C.e); C.n++;
    const th = Math.PI * Math.min(1, C.u);
    const r = A.r + C.e * 0.7;
    const at = this.ramp.toWorld(A.a0 - r * Math.cos(th), A.c0 - r * Math.sin(th));
    if (this.cutTrace.length < 1200) {
      const n = this.cutTrace.push(at.clone().add(V(0, 0.07, 0)));
      const pa = this.cutLine.geometry.attributes.position; pa.setXYZ(n - 1, at.x, at.y + 0.07, at.z); pa.needsUpdate = true;
      this.cutLine.geometry.setDrawRange(0, n);
    }
    // the ant stands behind its jaws, facing along the cut
    const tan = this.ramp.toWorld(A.a0 - r * Math.cos(th + 0.1), A.c0 - r * Math.sin(th + 0.1)).sub(at).setY(0).normalize();
    P.yaw = Math.atan2(-tan.x, -tan.z);
    const back = at.clone().addScaledVector(tan, -0.55);
    P.pos.set(back.x, this.groundAt(back.x, back.z, at.y + 1), back.z);
    P.vel.set(0, 0, 0);
    if (Math.random() < dt * 10) this.fx.emit(at, 1, 1, 0.4, 0.18, new THREE.Color('#7fbf4a'));
    if (Math.random() < dt * 3) audio.insect();
    ui.hud.meter2(1 - clamp(C.err / Math.max(1, C.n) / 0.8, 0, 1), 'Cut accuracy');
    if (C.u >= 1) {
      const acc = 1 - clamp(C.err / C.n / 0.8, 0, 1);
      this.cut = null;
      this.ramp.addCut(A.a0, A.c0, A.r + 0.15);
      this.out.remove(this.arcLine); this.out.remove(this.cutLine); this.arcLine = null;
      P.carry = 'leaf'; this.myPiece.visible = true;
      audio.crack(); this.shake(0.25); this.hitstop(80);
      this.glow.emit(at, 30, 4, 0.8, 0.5, new THREE.Color('#c8f08a'));
      this.addScore(Math.round(600 + 1800 * acc), P.pos, acc > 0.85 ? 'clean cut' : acc > 0.6 ? 'good cut' : 'ragged cut');
      ui.hud.meter2(null);
      this.phase = 'home'; this.layTrail = true; this.lead = []; this.leadLen = 0;
      ui.hud.obj('Carry it home. You lay a fresh trail as you go');
      this.prompt('The leaf catches the wind · lean into gusts · your scent marks the way for the others', 6500);
      this.spark.goTo(V(0, Hout(0, 0) + 8, 0));
      this.updateHud();
    }
  }

  windUpdate(dt, t) {
    const W = this.wind;
    W.t -= dt;
    if (W.t <= 0) {
      if (W.on) { W.on = 0; W.t = 3.5 + Math.random() * 3; }
      else {
        W.on = 1; W.t = 2.2 + Math.random();
        const a = this.player.yaw + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
        W.dir.set(-Math.sin(a), 0, -Math.cos(a));
        audio.whoosh(); ui.hud.alert('Gust', true, 900);
      }
    }
    W.k = damp(W.k, W.on, W.on ? 3 : 2, dt);
    this.pollen.mat.uniforms.uDrift.value.set(0.6 + W.dir.x * W.k * 14, 0.12, -0.3 + W.dir.z * W.k * 14);
    if (W.k > 0.3 && Math.random() < dt * 30) this.fx.emit(this.player.pos.clone().addScaledVector(W.dir, -4).add(V((Math.random() - .5) * 6, 0.5 + Math.random() * 2, (Math.random() - .5) * 6)), 1, 1, 0.8, 0.25, new THREE.Color('#e8d8b0'), 1, W.dir.clone().multiplyScalar(14));
  }

  async deliver() {
    if (this.phase !== 'home') return;
    this.phase = 'done';
    const P = this.player;
    this.state = 'cine';
    this.layTrail = false;
    this.wind.k = 0;
    this.addScore(1500, P.pos, 'delivered'); audio.chime(659);
    this.myPiece.visible = false; P.carry = null;
    ui.hud.obj('The colony found your trail');
    // the sisters pick up your trail and stream out to the clover
    let route = this.lead.slice().reverse().map(p => p.clone());
    if (route.length < 2) route = TRAIL.map(([x, z]) => V(x, 0, z));
    let recruited = 0;
    this.workers.forEach((w, i) => {
      if (i >= 12) return;
      w.state = 'route'; w.route = route; w.s = -i * 2.4 - 2; w.piece.visible = false;
      w.pos.set(0, Hout(0, 0), 0); w.obj.visible = true; recruited++;
    });
    this.cine = this.cineRecruit.bind(this); this.cineT = 0;
    ui.cine(true);
    await wait(5200);
    ui.cine(false);
    this.addScore(100 * recruited, P.pos, `${recruited} sisters on your trail`);
    ui.hud.toast(`${recruited} sisters followed your scent to the clover`);
    this.cine = null;
    this.later(0.1, () => this.complete(1));
    this.state = 'play';
  }
  cineRecruit(dt) {
    this.cineT += dt;
    const k = ease.io(clamp(this.cineT / 5, 0, 1));
    const P = this.player;
    const from = V(8, Hout(8, 10) + 6, 10), to = V(-2, 18, -40);
    this.camera.position.copy(from).lerp(to, k);
    const lead = this.workers[Math.min(11, Math.floor(this.cineT * 1.5))]?.pos ?? P.pos;
    this.camLook.lerp(lead, 1 - Math.exp(-3 * dt));
    this.camera.lookAt(this.camLook);
  }

  // ---------- storm ----------
  weather(dt, t) {
    const P = this.player;
    // the gully fills
    if (this.state === 'play') this.waterY = Math.min(Hout(0, RIV.z) + 0.2, this.waterY + dt * 0.02);
    this.water.position.y = this.waterY;
    this.rain.position.copy(this.camera.position);
    this.rain.material.uniforms.uTime.value = t;
    if (Math.random() < dt * 0.06) { this.flash = 1; this.later(0.4 + Math.random(), () => audio.thunder()); }
    if (this.state !== 'play') return;
    // heavy drops: a shadow, then the hit
    this.dropT = (this.dropT || 0) - dt;
    if (this.dropT <= 0) {
      this.dropT = 0.35 + Math.random() * 0.4;
      const d = this.drops.find(d => !d.on);
      const followers = this.workers.filter(w => w.state === 'follow' && !w.lost && w.obj.visible);
      const near = Math.random() < 0.7 || !followers.length ? P.pos : followers[(Math.random() * followers.length) | 0].pos;
      const x = near.x + (Math.random() - .5) * 9 + P.vel.x * 0.6, z = near.z + (Math.random() - .5) * 9 + P.vel.z * 0.6;
      if (d && !this.sheltered(x, z)) {
        d.on = true; d.t = 0; d.pos.set(x, this.groundAt(x, z, 99), z);
        d.ring.visible = true; d.ring.position.copy(d.pos).y += 0.05; d.m.visible = true;
      }
    }
    for (const d of this.drops) {
      if (!d.on) continue;
      d.t += dt;
      const T = 0.95;
      d.ring.material.opacity = clamp(d.t / T, 0, 1) * 0.55;
      d.ring.scale.setScalar(lerp(2.6, 1.6, d.t / T));
      d.m.position.set(d.pos.x, d.pos.y + lerp(36, 0.4, ease.out(Math.pow(clamp(d.t / T, 0, 1), 1.6))) , d.pos.z);
      if (d.t >= T) {
        d.on = false; d.m.visible = false; d.ring.visible = false;
        this.splash.emit(d.pos.clone().add(V(0, 0.4, 0)), 34, 7, 0.55, 0.5, undefined, 1, V(0, 5, 0));
        audio.splash();
        const dd = Math.hypot(P.pos.x - d.pos.x, P.pos.z - d.pos.z);
        if (dd < 1.9 && P.stun <= 0 && !this.sheltered(P.pos.x, P.pos.z)) {
          P.hp -= 0.28; P.stun = 0.7; this.shake(0.6); this.hitstop(90);
          const away = V(P.pos.x - d.pos.x, 0, P.pos.z - d.pos.z).normalize().multiplyScalar(7);
          P.vel.copy(away); this.breakCombo();
          this.engine.grade.uniforms.uHurt.value = 0.6; audio.hurt();
          ui.hud.alert('Hit by a drop', true, 1200);
          if (P.hp <= 0) return this.onFail?.('The rain flattened you. Watch the shadows and keep under cover when you can.');
        } else if (dd < 4.5) this.shake(0.15);
        for (const w of this.workers) if (w.state === 'follow' && !w.lost && Math.hypot(w.pos.x - d.pos.x, w.pos.z - d.pos.z) < 2.4) {
          w.lost = true; w.flee.set(w.pos.x - d.pos.x, 0, w.pos.z - d.pos.z).normalize(); w.wait = 1.5 + Math.random();
          ui.hud.alert('A sister was knocked off the trail', true, 1400);
          this.updateHud();
        }
      }
    }
    this.engine.grade.uniforms.uHurt.value = damp(this.engine.grade.uniforms.uHurt.value, 0, 3, dt);
  }

  atBank() {
    const P = this.player;
    const zc = RIV.z + Math.sin(P.pos.x * 0.06) * 2.4;
    return P.pos.z < zc - RIV.half + 2.5 && P.pos.z > zc - RIV.half - 5 && Math.abs(P.pos.x - (-2)) < 9;
  }
  leadLogic(dt, t) {
    const P = this.player;
    const following = this.workers.filter(w => w.state === 'follow' && !w.lost && w.obj.visible);
    if (this.phase === 'lead' && P.pos.z > RIV.z - RIV.half - 9) {
      this.phase = 'bridge';
      ui.hud.obj('The gully has flooded. Gather the column, then call them to build a bridge');
      this.prompt('Bring at least seven sisters to the edge · <kbd>Q</kbd> to make a living bridge', 7000);
      audio.chime(440);
    }
    if (this.phase === 'bridge') {
      const nearN = following.filter(w => w.pos.distanceTo(P.pos) < 12).length;
      ui.hud.meter2(Math.min(1, nearN / 7), `At the edge · ${nearN} of 7`);
    }
    if (this.phase === 'cross' && P.pos.z > this.bridge.far.z + 2) {
      this.phase = 'home';
      ui.hud.meter2(null);
      this.addScore(1000, P.pos, 'across');
      ui.hud.obj('Get everyone home to the nest');
      this.later(9, () => this.releaseBridge());
    }
    if (this.phase === 'home' && Math.hypot(P.pos.x, P.pos.z) < 5) this.homeStorm();
  }
  buildBridge() {
    const P = this.player;
    const following = this.workers.filter(w => w.state === 'follow' && !w.lost && w.obj.visible);
    const nearW = following.filter(w => w.pos.distanceTo(P.pos) < 12);
    if (nearW.length < 7) { ui.hud.alert(`Only ${nearW.length} here. Bring at least 7`, true, 1600); return; }
    const x = -2, zc = RIV.z + Math.sin(x * 0.06) * 2.4;
    const near = V(x, 0, zc - RIV.half - 0.4), far = V(x + 0.6, 0, zc + RIV.half + 0.4);
    near.y = Hout(near.x, near.z); far.y = Hout(far.x, far.z);
    this.bridge = { near, far, ants: nearW.slice(0, 9) };
    this.bridge.ants.forEach((w, i) => { w.state = 'bridge'; w.bi = i; w.piece.visible = false; });
    this.bridgeT = 0;
    this.phase = 'building';
    ui.hud.obj('Hold on. They are linking up');
    audio.chime(523);
    this.later(2.4, () => {
      this.bridgeSurf.a.copy(near); this.bridgeSurf.b.copy(far); this.bridgeSurf.on = true;
      this.phase = 'cross'; this.addScore(800, near, 'living bridge'); audio.chime(659); this.shake(0.15);
      ui.hud.obj('Cross the living bridge');
    });
  }
  releaseBridge() {
    if (!this.bridge) return;
    this.bridgeSurf.on = false;
    this.bridge.ants.forEach(w => { w.state = 'follow'; w.lost = false; w.piece.visible = true; w.pos.copy(this.bridge.far).add(V((Math.random() - .5) * 3, 0, 4 + Math.random() * 2)); w.pos.y = Hout(w.pos.x, w.pos.z); });
    // they are behind you now, on your trail
  }
  async homeStorm() {
    if (this.phase !== 'home') return;
    this.phase = 'done';
    const saved = this.workers.filter(w => w.state === 'follow' && !w.lost && w.obj.visible && w.pos.distanceTo(this.player.pos) < 30).length + (this.bridge && this.bridgeSurf.on ? this.bridge.ants.length : 0);
    this.addScore(400 * saved, this.player.pos, `${saved} home`);
    ui.hud.toast(saved >= 10 ? 'The whole column made it home.' : `${saved} of 12 made it home.`);
    audio.chime(659);
    this.myPiece.visible = false; this.player.carry = null;
    this.later(1.2, () => this.complete(2));
  }

  // ---------- garden ----------
  spawnMold() {
    if (this.spawned >= this.MOLDS) return;
    const m = this.molds.find(m => !m.on); if (!m) return;
    const a = Math.random() * 6.28, r = 3 + Math.random() * (GARDEN_R - 5);
    m.pos.set(INSIDE + Math.cos(a) * r, 0, Math.sin(a) * r); m.pos.y = Hin(m.pos.x, m.pos.z);
    m.on = true; m.grow = 0; m.g.visible = true; m.g.position.copy(m.pos);
    this.spawned++;
  }
  garden(dt, t) {
    const active = this.molds.filter(m => m.on);
    for (const m of active) {
      if (this.state === 'play') m.grow = Math.min(1, m.grow + dt / 70);
      const s = 0.6 + m.grow * 1.1 + Math.sin(t * 2 + m.pos.x) * 0.04;
      m.g.scale.setScalar(s);
      if (m.grow >= 1 && this.state === 'play') {
        m.grow = 0.45;
        if (active.length < 3) { this.MOLDS++; this.spawned = Math.min(this.spawned, this.MOLDS - 1); this.spawnMold(); ui.hud.alert('The mould spread', true, 1500); audio.hurt(); this.updateHud(); }
      }
    }
    if (this.state !== 'play' || this.phase !== 'mould') return;
    this.moldT += dt;
    if (this.moldT > 18 && this.spawned < this.MOLDS) { this.moldT = 0; this.spawnMold(); }
    if (this.MOLDS > 10) return this.onFail?.('The mould took the garden. Get to each patch before it spreads.');
  }
  dropMould() {
    const P = this.player;
    P.carry = null; this.clump.visible = false;
    this.cleared++;
    audio.thud(); this.fx.emit(this.pit.clone().add(V(0, 0.4, 0)), 18, 3, 0.8, 0.5, new THREE.Color('#8f9a86'));
    this.addScore(500, P.pos, 'in the pit');
    this.updateHud();
    const left = this.molds.filter(m => m.on).length;
    if (this.cleared >= this.MOLDS && !left) {
      this.phase = 'queen';
      ui.hud.obj('The garden is clean. Go to the queen');
      audio.chime(587);
      this.spark.goTo(this.queen.obj.position.clone().add(V(0, 7, 0)));
    } else ui.hud.obj(left ? `Find the next patch of mould · ${left} growing` : 'Wait for the next patch, smell for it');
  }

  async finale() {
    if (this.phase !== 'queen') return;
    this.phase = 'end';
    this.state = 'finale';
    ui.cine(true); ui.hud.prompt(null);
    this.addScore(2000, this.player.pos, 'the colony');
    audio.swell();
    // everyone gathers round the queen
    const q = this.queen.obj.position;
    this.workers.forEach((w, i) => { w.state = 'gather'; w.obj.visible = true; const a = (i / this.workers.length) * 6.28; w.target.set(q.x + Math.cos(a) * 6.5, 0, q.z + Math.sin(a) * 6.5); });
    this.cine = (dt) => {
      this.cineT += dt;
      const a = 0.6 + this.cineT * 0.12;
      this.camera.position.set(q.x + Math.sin(a) * 14, q.y + 6 + this.cineT * 0.4, q.z + Math.cos(a) * 14);
      this.camLook.lerp(q.clone().add(V(0, 1.5, 0)), 1 - Math.exp(-3 * dt));
      this.camera.lookAt(this.camLook);
    };
    this.cineT = 0;
    this.spark.goTo(q.clone().add(V(0, 3, 0)));
    await wait(2600);
    ui.hud.toast('One ant is nothing. Together they are a mind.', 4200);
    await wait(2600);
    this.spark.goTo(V(INSIDE + 8, 30, -6));
    await wait(2000);
    await ui.fade(true, true);
    ui.cine(false);
    this.cine = null;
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

  // ---------- the other ants ----------
  workerLoop(w, i) {
    // ambient traffic on the far trail to the east, coming and going with leaves
    w.state = 'loop'; w.obj.visible = true; w.lost = false;
    w.route = EAST; w.s = i * 7.3; w.dirSign = i % 2 ? 1 : -1; w.piece.visible = w.dirSign < 0;
  }
  workersUpdate(dt, t) {
    const P = this.player;
    const tmp = V();
    this.workers.forEach((w, i) => {
      if (!w.obj.visible) return;
      let mv = 0;
      if (w.state === 'loop') {
        const L = routeLen(w.route);
        w.s = (w.s + dt * 4.2 * w.dirSign + L) % L;
        routeAt(w.route, w.s, tmp); tmp.x += Math.sin(w.seed + t * 0.4) * 0.6;
        mv = this.stepTo(w, tmp, 99, dt, true);
      } else if (w.state === 'route') {
        w.s += dt * 6;
        const L = routeLen(w.route);
        if (w.s < 0) { w.obj.visible = w.s > -1 ? true : true; routeAt(w.route, 0, tmp); }
        else routeAt(w.route, Math.min(w.s, L), tmp);
        mv = this.stepTo(w, tmp, 99, dt, true);
      } else if (w.state === 'follow') {
        if (w.lost) {
          w.wait -= dt;
          tmp.copy(w.pos).addScaledVector(w.flee, w.wait > 0 ? 3 : 0.4);
          tmp.x += Math.sin(t + w.seed) * 0.5; tmp.z += Math.cos(t * 0.8 + w.seed) * 0.5;
          mv = this.stepTo(w, tmp, w.wait > 0 ? 5 : 1, dt);
          if (w.wait < -0.5 && w.pos.distanceTo(P.pos) < 3.5) { w.lost = false; this.addScore(100, w.pos, 'back in line'); this.updateHud(); }
        } else {
          const rank = this.workers.filter(o => o.state === 'follow' && !o.lost && o.obj.visible && o.i < w.i).length;
          this.leadAt(this.leadLen - 1.8 - rank * 1.5, tmp);
          tmp.x += Math.sin(w.seed + t * 1.3) * 0.3;
          const d = tmp.distanceTo(w.pos);
          mv = this.stepTo(w, tmp, d > 5 ? 8.5 : d > 1 ? 6 : 2, dt);
        }
      } else if (w.state === 'bridge') {
        const B = this.bridge; const k = (w.bi + 0.5) / B.ants.length;
        tmp.copy(B.near).lerp(B.far, k); tmp.y = lerp(B.near.y, B.far.y, k) - Math.sin(Math.PI * k) * 0.9;
        w.pos.lerp(tmp, 1 - Math.exp(-3 * dt));
        w.yaw = Math.atan2(-(B.far.x - B.near.x), -(B.far.z - B.near.z)) + Math.sin(t * 2 + w.bi) * 0.1;
        w.up.set(0, 1, 0);
        mv = 0.5;
      } else if (w.state === 'tend' || w.state === 'gather') {
        if (w.state === 'tend' && (w.pos.distanceTo(w.target) < 0.8 || (w.wait -= dt) < -6)) {
          w.wait = 0; const a = Math.random() * 6.28, r = Math.random() * (GARDEN_R - 2);
          w.target.set(INSIDE + Math.cos(a) * r, 0, Math.sin(a) * r);
        }
        mv = this.stepTo(w, w.target, w.state === 'gather' ? 4 : 2.2, dt);
      }
      w.ph += mv * dt * 3.2;
      antPose(w.bones, w.ph, clamp(mv / 5, 0, 1), t + w.seed, { raise: w.piece.visible ? 0.15 : 0 });
      orient(w.obj, w.pos, w.up, w.yaw, 0.02);
    });
  }
  stepTo(w, target, speed, dt, loose = false) {
    const dx = target.x - w.pos.x, dz = target.z - w.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.05) return 0;
    const sp = Math.min(speed, d / dt * 0.5);
    let nx = w.pos.x + dx / d * sp * dt, nz2 = w.pos.z + dz / d * sp * dt;
    // keep a little space between ants
    if (!loose) for (const o of this.workers) if (o !== w && o.obj.visible) { const ex = nx - o.pos.x, ez = nz2 - o.pos.z, e = Math.hypot(ex, ez); if (e < 0.9 && e > 1e-4) { nx += ex / e * (0.9 - e) * 0.3; nz2 += ez / e * (0.9 - e) * 0.3; } }
    if (this.waterAt(nx, nz2) > 0.3 && this.groundAt(nx, nz2, w.pos.y) < this.waterY - 0.1 && w.state !== 'bridge') { nx = w.pos.x; nz2 = w.pos.z; }
    w.pos.x = nx; w.pos.z = nz2;
    w.pos.y = this.groundAt(nx, nz2, w.pos.y + 0.5);
    w.yaw = angleDamp(w.yaw, Math.atan2(-dx, -dz), 8, dt);
    const e = 0.35, y0 = w.pos.y;
    w.up.lerp(V(this.groundAt(nx - e, nz2, y0) - this.groundAt(nx + e, nz2, y0), 2 * e, this.groundAt(nx, nz2 - e, y0) - this.groundAt(nx, nz2 + e, y0)).normalize(), 1 - Math.exp(-10 * dt)).normalize();
    return sp;
  }

  // ---------- camera ----------
  updateCamera(dt) {
    const P = this.player;
    const carrying = P.carry === 'leaf';
    this.camDist = damp(this.camDist, this.cut ? 4.2 : carrying ? 4 : 2.8, 3, dt);
    const pitch = (this.cut ? 0.75 : carrying ? 0.42 : 0.28) + this.camPitch;
    const off = V(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).multiplyScalar(this.camDist);
    const want = P.pos.clone().add(off).add(V(0, 0.4, 0));
    want.y = Math.max(want.y, this.groundAt(want.x, want.z, want.y) + 0.7);
    if (this.chapter === 2) want.y = Math.min(want.y, 18);
    this.camera.position.lerp(want, 1 - Math.exp(-9 * dt));
    const look = P.pos.clone().add(V(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).multiplyScalar(1.4)).add(V(0, carrying ? 0.9 : 0.4, 0));
    this.camLook.lerp(look, 1 - Math.exp(-10 * dt));
    this.camera.lookAt(this.camLook);
    const fov = 58 + clamp(Math.hypot(P.vel.x, P.vel.z) - 6, 0, 4) * 1.5;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix(); }
  }
}

// ---------- pieces ----------
const wait = ms => new Promise(r => setTimeout(r, ms));
function segDist(x, z, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz;
  const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / L2, 0, 1);
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}
// evenly spaced points along a polyline
function polyline(pts, step) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], L = Math.hypot(bx - ax, bz - az);
    for (let s = 0; s < L; s += step) out.push([ax + (bx - ax) * s / L, az + (bz - az) * s / L]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}
// a looping trail for the ambient traffic: out east and back
const EAST = (() => {
  const P = [[2, -4], [10, -12], [22, -20], [34, -30], [46, -36], [58, -40], [46, -44], [34, -38], [22, -26], [10, -16], [2, -4]];
  return P.map(([x, z]) => V(x, 0, z));
})();
function routeLen(R) { if (R._len) return R._len; let L = 0; for (let i = 1; i < R.length; i++) L += R[i].distanceTo(R[i - 1]); R._len = L; return L; }
function routeAt(R, s, out) {
  for (let i = 1; i < R.length; i++) { const L = R[i].distanceTo(R[i - 1]); if (s <= L) return out.copy(R[i - 1]).lerp(R[i], s / Math.max(1e-4, L)); s -= L; }
  return out.copy(R[R.length - 1]);
}
function grid(items, cell) { const g = new Map(); g.cell = cell; for (const it of items) { const k = Math.floor(it.x / cell) + ',' + Math.floor(it.z / cell); if (!g.has(k)) g.set(k, []); g.get(k).push(it); } return g; }
function near(g, x, z) {
  const out = [], cx = Math.floor(x / g.cell), cz = Math.floor(z / g.cell);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const l = g.get((cx + i) + ',' + (cz + j)); if (l) out.push(...l); }
  return out;
}
function orient(obj, pos, up, yaw, lift) {
  const fwd = V(-Math.sin(yaw), 0, -Math.cos(yaw));
  const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
  const f2 = new THREE.Vector3().crossVectors(up, right).normalize();
  obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, f2.negate()));
  obj.position.copy(pos).addScaledVector(up, lift);
}
let _hole;
function holeAlpha() {
  if (_hole) return _hole;
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 10, 64, 64, 64); gr.addColorStop(0, '#fff'); gr.addColorStop(0.55, '#eee'); gr.addColorStop(1, '#000');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  _hole = new THREE.CanvasTexture(c); return _hole;
}
function barkTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 512; const g = c.getContext('2d');
  g.fillStyle = '#8d6a4c'; g.fillRect(0, 0, 128, 512);
  for (let i = 0; i < 160; i++) { g.strokeStyle = `rgba(${40 + Math.random() * 40},${25 + Math.random() * 20},15,${0.3 + Math.random() * 0.4})`; g.lineWidth = 1 + Math.random() * 3; const x = Math.random() * 128; g.beginPath(); g.moveTo(x, Math.random() * 512); g.lineTo(x + (Math.random() - .5) * 8, Math.random() * 512); g.stroke(); }
  for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(200,170,130,.25)'; g.fillRect(Math.random() * 128, Math.random() * 512, 6 + Math.random() * 10, 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 8); return t;
}
function cutMarker() {
  const g = new THREE.Group();
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffe0a0', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9, fog: false }));
  s.scale.setScalar(2.6); s.position.y = 0.4; g.add(s);
  return g;
}
function mushroom(hi) {
  const g = new THREE.Group();
  const stalkPts = []; for (let i = 0; i <= 10; i++) { const t = i / 10; stalkPts.push(new THREE.Vector2(1.6 - t * 0.5 + Math.sin(t * 3) * 0.1, t * 9)); }
  const stalk = new THREE.Mesh(new THREE.LatheGeometry(stalkPts, 24), new THREE.MeshStandardMaterial({ color: '#efe2c8', roughness: 0.7 }));
  const capPts = []; for (let i = 0; i <= 16; i++) { const t = i / 16; capPts.push(new THREE.Vector2(Math.sin(t * Math.PI * 0.5) * 8.5, 9 + Math.cos(t * Math.PI * 0.5) * 3.2 - t * t * 0.8)); }
  capPts.push(new THREE.Vector2(1.4, 8.6));
  const cap = new THREE.Mesh(new THREE.LatheGeometry(capPts, 40), new THREE.MeshStandardMaterial({ color: '#b2552f', roughness: 0.55, side: THREE.DoubleSide }));
  const gills = new THREE.Mesh(new THREE.CircleGeometry(8.2, 48), new THREE.MeshStandardMaterial({ color: '#d9b994', roughness: 0.9, side: THREE.DoubleSide }));
  gills.rotation.x = Math.PI / 2; gills.position.y = 8.55;
  [stalk, cap, gills].forEach(m => { m.castShadow = hi; m.receiveShadow = hi; g.add(m); });
  return g;
}
function flower(h, seed, hue, hi, sunU) {
  const R = rng(seed + 40);
  const g = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3([V(0, 0, 0), V(R() * 4 - 2, h * 0.4, R() * 4 - 2), V(R() * 6 - 3, h, R() * 6 - 3)]);
  const stem = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.8, 8), addBacklight(new THREE.MeshStandardMaterial({ color: '#4f8a34', roughness: 0.6 }), sunU, 0.6));
  g.add(stem);
  const top = curve.getPoint(1);
  const head = new THREE.Group(); head.position.copy(top); head.rotation.set(0.5 + R() * 0.4, R() * 6, 0);
  const petalG = new THREE.SphereGeometry(1, 12, 6); petalG.scale(2.4, 0.25, 9); petalG.translate(0, 0, 9);
  const pm = addBacklight(new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(hue, hue > 0.5 ? 0.15 : 0.7, 0.85), roughness: 0.6, side: THREE.DoubleSide }), sunU, 1);
  for (let i = 0; i < 16; i++) { const p = new THREE.Mesh(petalG, pm); p.rotation.y = i / 16 * 6.28; p.rotation.x = -0.12; head.add(p); }
  const disc = new THREE.Mesh(new THREE.SphereGeometry(4, 20, 10), new THREE.MeshStandardMaterial({ color: '#e0a21e', roughness: 0.8 })); disc.scale.y = 0.45; head.add(disc);
  g.add(head);
  return g;
}
// rain streaks around the camera, in a shader so they cost nothing
function rainStreaks(n) {
  const g = new THREE.BufferGeometry();
  const p = new Float32Array(n * 2 * 3), s = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const x = (Math.random() - .5) * 40, y = Math.random() * 30, z = (Math.random() - .5) * 40, r = Math.random();
    p.set([x, y, z, x, y, z], i * 6); s[i * 2] = r; s[i * 2 + 1] = r + 10;
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aS', new THREE.BufferAttribute(s, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `attribute float aS; uniform float uTime; varying float vA;
      void main(){ float seed = fract(aS); float tail = step(5.0, aS);
        vec3 q = position; q.y = mod(q.y - uTime * (26.0 + seed * 10.0), 30.0) - 8.0 + tail * 1.6;
        q.x += tail * 0.3;
        vA = 0.18 + seed * 0.22; vA *= 1.0 - tail * 0.8;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(q, 1.0); }`,
    fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(vec3(0.85, 0.9, 0.95), vA); }`,
  });
  const l = new THREE.LineSegments(g, m); l.frustumCulled = false;
  return l;
}
// brown water filling the gully
function gullyWater() {
  const geo = new THREE.PlaneGeometry(220, RIV.half * 2 + 3, 80, 6); geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + RIV.z + Math.sin(p.getX(i) * 0.06) * 2.4);
  const m = new THREE.MeshPhysicalMaterial({ color: '#6b5236', roughness: 0.15, metalness: 0, transparent: true, opacity: 0.82, clearcoat: 1 });
  m.onBeforeCompile = sh => {
    sh.uniforms.uTime = shared.uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', `#include <begin_vertex>
      transformed.y += sin(position.x * 0.8 - uTime * 5.0) * 0.07 + sin(position.z * 1.7 + uTime * 3.0) * 0.05;`);
  };
  return new THREE.Mesh(geo, m);
}
