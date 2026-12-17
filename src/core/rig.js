import * as THREE from 'three';

// The land animals come as single static meshes. This gives them a skeleton:
// bones are placed by hand per species, and every vertex is bound to the bone
// the species' classifier picks for it, optionally blended with its parent.
//
// spec = {
//   bones: [{ name, parent, at: [x, y, z] }],   // model space, parents first
//   pick(p, mat) -> name | [[name, w], [name, w]] // p in model space, mat is the part's material name
// }
export function autoRig(root, spec) {
  const srcs = [];
  root.traverse(o => { if (o.isMesh && !o.isSkinnedMesh) srcs.push(o); });
  if (!srcs.length) throw new Error('autoRig: no mesh');

  const index = {}, bones = {};
  spec.bones.forEach((b, i) => {
    const bone = new THREE.Bone(); bone.name = b.name;
    bone.userData.at = new THREE.Vector3(...b.at);
    index[b.name] = i; bones[b.name] = bone;
  });
  spec.bones.forEach(b => {
    const bone = bones[b.name];
    if (b.parent) { bones[b.parent].add(bone); bone.position.copy(bone.userData.at).sub(bones[b.parent].userData.at); }
    else bone.position.copy(bone.userData.at);
    bone.userData.rest = bone.position.clone();
  });
  const list = spec.bones.map(b => bones[b.name]);

  // every part of the model shares one skeleton; the first one carries the bones
  let first = null;
  const p = new THREE.Vector3();
  srcs[0].updateMatrix();
  const toFirst = srcs[0].matrix.clone().invert();
  for (const src of srcs) {
    const geo = src.geometry.clone();
    const pos = geo.attributes.position;
    // parts can carry their own offset, weights are picked in the model's space
    src.updateMatrix();
    const si = new Uint16Array(pos.count * 4), sw = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(src.matrix).applyMatrix4(toFirst);
      let r = spec.pick(p, src.material?.name || '');
      if (typeof r === 'string') r = [[r, 1]];
      let tot = 0; r.forEach(x => tot += x[1]);
      r.slice(0, 4).forEach(([n, w], k) => { si[i * 4 + k] = index[n] ?? 0; sw[i * 4 + k] = w / tot; });
    }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    const mesh = new THREE.SkinnedMesh(geo, src.material);
    mesh.castShadow = src.castShadow; mesh.frustumCulled = false;
    mesh.position.copy(src.position); mesh.quaternion.copy(src.quaternion); mesh.scale.copy(src.scale);
    src.parent.add(mesh);
    src.parent.remove(src);
    if (!first) { first = mesh; spec.bones.filter(b => !b.parent).forEach(b => mesh.add(bones[b.name])); }
    mesh.userData.part = true;
    mesh.__bindLater = true;
  }
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(list);
  root.traverse(o => { if (o.__bindLater) { delete o.__bindLater; o.bind(skeleton, o.matrixWorld); } });
  return { mesh: first, bones };
}

// soft split between two bones along one axis, for joints that shouldn't crease
export function blend(a, b, t) {
  t = Math.min(1, Math.max(0, t));
  return t <= 0 ? a : t >= 1 ? b : [[a, 1 - t], [b, t]];
}

// ---------- species ----------

// calango (kit-fauna): head toward -z, body centre slightly off x=0, tail curls to -x
const LZ = 0.02;
export const lizardRig = {
  bones: [
    { name: 'hips', at: [LZ, 0.035, -0.25] },
    { name: 'chest', parent: 'hips', at: [LZ, 0.04, -0.38] },
    { name: 'head', parent: 'chest', at: [LZ, 0.045, -0.45] },
    { name: 'tail1', parent: 'hips', at: [LZ, 0.025, -0.15] },
    { name: 'tail2', parent: 'tail1', at: [0.01, 0.015, 0.0] },
    { name: 'tail3', parent: 'tail2', at: [-0.01, 0.01, 0.15] },
    { name: 'tail4', parent: 'tail3', at: [-0.04, 0.005, 0.3] },
    { name: 'flL', parent: 'chest', at: [LZ + 0.03, 0.03, -0.42] },
    { name: 'flR', parent: 'chest', at: [LZ - 0.03, 0.03, -0.42] },
    { name: 'blL', parent: 'hips', at: [LZ + 0.03, 0.03, -0.25] },
    { name: 'blR', parent: 'hips', at: [LZ - 0.03, 0.03, -0.25] },
  ],
  pick(p) {
    const dx = p.x - LZ, side = dx > 0 ? 'L' : 'R';
    if (Math.abs(dx) > 0.03 && p.z > -0.49 && p.z < -0.36 && p.y < 0.055) return 'fl' + side;
    if (Math.abs(dx) > 0.03 && p.z > -0.33 && p.z < -0.18 && p.y < 0.055) return 'bl' + side;
    if (p.z < -0.455) return 'head';
    if (p.z < -0.4) return blend('chest', 'head', (-0.4 - p.z) / 0.055);
    if (p.z < -0.3) return blend('hips', 'chest', (-0.3 - p.z) / 0.1);
    if (p.z < -0.15) return blend('tail1', 'hips', (-0.15 - p.z) / 0.1);
    if (p.z < 0.0) return blend('tail2', 'tail1', -p.z / 0.15);
    if (p.z < 0.15) return blend('tail3', 'tail2', (0.15 - p.z) / 0.15);
    return blend('tail4', 'tail3', (0.3 - p.z) / 0.15);
  },
};

// macaco-prego (kit-fauna): head toward -z, standing on all fours, tail behind
export const monkeyRig = {
  bones: [
    { name: 'hips', at: [0, 0.26, 0.05] },
    { name: 'spine', parent: 'hips', at: [0, 0.28, -0.12] },
    { name: 'chest', parent: 'spine', at: [0, 0.3, -0.3] },
    { name: 'head', parent: 'chest', at: [0, 0.31, -0.39] },
    { name: 'armL', parent: 'chest', at: [0.06, 0.26, -0.32] },
    { name: 'foreL', parent: 'armL', at: [0.06, 0.12, -0.32] },
    { name: 'armR', parent: 'chest', at: [-0.06, 0.26, -0.32] },
    { name: 'foreR', parent: 'armR', at: [-0.06, 0.12, -0.32] },
    { name: 'legL', parent: 'hips', at: [0.06, 0.22, 0.06] },
    { name: 'shinL', parent: 'legL', at: [0.06, 0.1, 0.06] },
    { name: 'legR', parent: 'hips', at: [-0.06, 0.22, 0.06] },
    { name: 'shinR', parent: 'legR', at: [-0.06, 0.1, 0.06] },
    { name: 'tail1', parent: 'hips', at: [0, 0.27, 0.17] },
    { name: 'tail2', parent: 'tail1', at: [0, 0.26, 0.3] },
    { name: 'tail3', parent: 'tail2', at: [0, 0.18, 0.4] },
  ],
  pick(p) {
    const side = p.x > 0 ? 'L' : 'R';
    if (p.z < -0.37 && p.y > 0.22) return 'head';
    if (p.z > -0.38 && p.z < -0.24 && p.y < 0.24) return p.y < 0.13 ? blend('fore' + side, 'arm' + side, (p.y - 0.1) / 0.06) : 'arm' + side;
    if (p.z > -0.03 && p.z < 0.16 && p.y < 0.22) return p.y < 0.11 ? blend('shin' + side, 'leg' + side, (p.y - 0.08) / 0.06) : 'leg' + side;
    if (p.z > 0.17) return p.z < 0.3 ? blend('tail1', 'tail2', (p.z - 0.22) / 0.08) : p.z < 0.38 ? 'tail2' : 'tail3';
    if (p.z < -0.24) return blend('spine', 'chest', (-0.18 - p.z) / 0.1);
    return blend('hips', 'spine', (-p.z + 0.02) / 0.14);
  },
};

// ---------- procedural motion ----------
const S = Math.sin, C = Math.cos;

// sprawling lizard run. ph advances with distance travelled, k is 0 (still) to 1 (full run)
export function lizardPose(b, ph, k, t, opts = {}) {
  const w = S(ph);
  b.hips.rotation.set(0, w * 0.22 * k, 0);
  b.chest.rotation.set(0, -w * 0.3 * k, 0);
  b.head.rotation.set(-(opts.look ?? 0) + S(t * 1.7) * 0.03 * (1 - k), w * 0.22 * k + (opts.turn ?? 0) * 0.4, 0);
  const idle = (1 - k) * 0.15;
  ['tail1', 'tail2', 'tail3', 'tail4'].forEach((n, i) => b[n].rotation.set(0, S(ph - i * 0.9) * 0.28 * k + S(t * 0.9 - i * 0.7) * idle - (opts.turn ?? 0) * 0.25, 0));
  const leg = (n, sgn, phase) => {
    const s = S(phase), c = C(phase);
    b[n].rotation.set(0, s * 0.75 * k * sgn, Math.max(0, c) * 0.55 * k * sgn);
  };
  leg('flL', 1, ph); leg('blR', -1, ph); leg('flR', -1, ph + Math.PI); leg('blL', 1, ph + Math.PI);
}

// four-legged monkey walk, or the hanging and swinging pose when opts.hang > 0
export function monkeyPose(b, ph, k, t, opts = {}) {
  const hang = opts.hang ?? 0, reach = opts.reach ?? 0;
  const s = S(ph), c = C(ph);
  b.hips.rotation.set(S(ph * 2) * 0.03 * k, 0, 0);
  b.spine.rotation.set(-hang * 0.15, s * 0.06 * k, 0);
  b.chest.rotation.set(0, -s * 0.08 * k, 0);
  b.head.rotation.set((opts.look ?? 0) + hang * 0.6, (opts.turn ?? 0) * 0.5 + S(t * 0.7) * 0.1 * (1 - k), 0);
  const walkArm = side => { const p = side === 'L' ? ph : ph + Math.PI; return [S(p) * 0.6 * k, Math.max(0, -S(p)) * 0.6 * k]; };
  for (const side of ['L', 'R']) {
    const [a0, f0] = walkArm(side);
    // hanging: arm straight overhead; one arm can reach forward for the next grip
    const up = side === 'L' ? 1 : 1 - reach * 0.6;
    const ha = 2.6 * up + (side === 'R' ? reach * 0.5 : 0);
    b['arm' + side].rotation.set(a0 * (1 - hang) + ha * hang, 0, (side === 'L' ? -1 : 1) * 0.15 * hang);
    b['fore' + side].rotation.set(f0 * (1 - hang) - 0.2 * hang, 0, 0);
    const p = side === 'L' ? ph + Math.PI : ph;
    b['leg' + side].rotation.set(S(p) * 0.55 * k * (1 - hang) + hang * (0.5 + S(t * 3 + (side === 'L' ? 0 : 1)) * 0.15 + (opts.swing ?? 0) * 0.5), 0, 0);
    b['shin' + side].rotation.set(-Math.max(0, S(p)) * 0.6 * k * (1 - hang) - hang * 0.4, 0, 0);
  }
  b.tail1.rotation.set(0.2 + hang * 0.8, S(t * 1.3) * 0.2, 0);
  b.tail2.rotation.set(-0.2 + hang * 0.3, S(t * 1.3 - 0.8) * 0.25, 0);
  b.tail3.rotation.set(0.3, S(t * 1.3 - 1.6) * 0.3, 0);
}

// saúva (kit-fauna): head toward -z, six legs from the thorax. The leaf it ships
// with is its own primitive and is hidden in game; carried leaves are separate.
const HIPS = { 1: [-0.09, -0.14], 2: [0.03, 0.035], 3: [0.17, 0.25] }; // leg n: [hip z, foot z]
export const antRig = {
  bones: [
    { name: 'thorax', at: [0, 0.2, -0.02] },
    { name: 'head', parent: 'thorax', at: [0, 0.22, -0.15] },
    { name: 'gaster', parent: 'thorax', at: [0, 0.2, 0.12] },
    ...[1, 2, 3].flatMap(n => [
      { name: 'l' + n, parent: 'thorax', at: [0.13, 0.2, HIPS[n][0]] },
      { name: 'r' + n, parent: 'thorax', at: [-0.13, 0.2, HIPS[n][0]] },
    ]),
  ],
  pick(p) {
    const ax = Math.abs(p.x);
    if (p.y < 0.23 && (ax > 0.18 || (ax > 0.1 && p.z > -0.15))) {
      // nearest of the three legs on this side, measured to the hip-to-foot segment
      let best = 1, bd = Infinity;
      for (const n of [1, 2, 3]) {
        const [hz, fz] = HIPS[n];
        const t = Math.min(1, Math.max(0, (ax - 0.13) / 0.17));
        const z = hz + (fz - hz) * t, y = 0.2 - 0.2 * t;
        const d = (p.z - z) ** 2 + (p.y - y) ** 2 * 0.3;
        if (d < bd) { bd = d; best = n; }
      }
      return (p.x > 0 ? 'l' : 'r') + best;
    }
    if (p.z < -0.11) return p.z < -0.15 ? 'head' : blend('thorax', 'head', (-0.11 - p.z) / 0.04);
    if (p.z > 0.1) return blend('thorax', 'gaster', (p.z - 0.1) / 0.06);
    return 'thorax';
  },
};

// alternating tripod walk: front and back legs of one side step with the middle leg of the other
export function antPose(b, ph, k, t, opts = {}) {
  const idle = 1 - k;
  b.thorax.rotation.set(S(ph * 2) * 0.03 * k, 0, S(ph) * 0.04 * k);
  b.head.rotation.set((opts.bite ?? 0) * 0.35 + (opts.look ?? 0) + S(t * 2.3) * 0.04 * idle, S(t * 1.1) * 0.12 * idle + (opts.turn ?? 0) * 0.3, 0);
  b.gaster.rotation.set(-0.05 + S(ph * 2 + 1) * 0.05 * k + (opts.raise ?? 0) * 0.5, S(ph) * 0.06 * k, 0);
  for (const n of [1, 2, 3]) for (const side of ['l', 'r']) {
    const set = (n === 2) === (side === 'l') ? 0 : Math.PI;
    const p = ph + set, sg = side === 'l' ? 1 : -1;
    const swing = S(p) * 0.42 * k, lift = Math.max(0, C(p)) * 0.38 * k;
    const tw = S(t * 3 + n + (side === 'l' ? 0 : 2)) * 0.03 * idle;
    b[side + n].rotation.set(0, sg * (swing + tw), sg * lift);
  }
}

// perereca-macaco (kit-fauna): head toward -z, sitting with the hind legs folded
// along the body. Thighs run from the rump forward to the knee, the long feet
// lie flat beside the belly.
export const frogRig = {
  bones: [
    { name: 'body', at: [0, 0.24, 0.12] },
    { name: 'chest', parent: 'body', at: [0, 0.28, -0.14] },
    { name: 'head', parent: 'chest', at: [0, 0.32, -0.26] },
    ...['L', 'R'].flatMap(s => {
      const x = s === 'L' ? 1 : -1;
      return [
        { name: 'arm' + s, parent: 'chest', at: [0.18 * x, 0.18, -0.1] },
        { name: 'fore' + s, parent: 'arm' + s, at: [0.2 * x, 0.07, -0.27] },
        { name: 'thigh' + s, parent: 'body', at: [0.15 * x, 0.2, 0.3] },
        { name: 'shin' + s, parent: 'thigh' + s, at: [0.3 * x, 0.12, -0.08] },
      ];
    }),
  ],
  // the folded legs overlap each other, so the material helps: thighs are the
  // orange pieces under the flank stripe, arms and shins the thin green ones
  pick(p, mat) {
    const ax = Math.abs(p.x), s = p.x > 0 ? 'L' : 'R';
    const orange = mat.includes('abobora'), green = mat.includes('verde');
    if (orange && p.y < 0.04 && p.z < -0.3) return 'fore' + s;
    if (orange && p.y < 0.04) return 'shin' + s;
    if (green && p.y < 0.2 && ax > 0.12 && ax < 0.27 && p.z < 0) return p.y > 0.11 ? 'arm' + s : blend('fore' + s, 'arm' + s, (p.y - 0.06) / 0.05);
    if (green && p.y < 0.17 && ax > 0.1 && (ax >= 0.27 || p.z >= 0)) return 'shin' + s;
    if (orange && ax > 0.08 && (p.y < 0.2 || (p.z > 0.25 && ax < 0.17))) return ax < 0.17 && p.z > 0.25 ? blend('body', 'thigh' + s, (ax - 0.08) / 0.09) : 'thigh' + s;
    if (p.z < -0.2) return blend('chest', 'head', (-0.2 - p.z) / 0.06);
    if (p.z < 0.02) return blend('body', 'chest', (0.02 - p.z) / 0.14);
    return 'body';
  },
};

// sit, crouch, leap and swim. o.crouch 0..1 (loading a jump), o.ext 0..1 (legs
// thrown out behind), o.swim is a kick phase while o.water > 0
export function frogPose(b, t, o = {}) {
  const crouch = o.crouch ?? 0, ext = o.ext ?? 0, water = o.water ?? 0, kick = S(o.swim ?? 0);
  const breathe = S(t * 2.4) * 0.015 * (1 - ext);
  b.body.rotation.set(crouch * 0.18 - ext * 0.25 + water * 0.2, 0, 0);
  b.body.position.y = b.body.userData.rest.y - crouch * 0.05 + breathe;
  b.chest.rotation.set(-crouch * 0.12 + ext * 0.12 + breathe, 0, 0);
  b.head.rotation.set((o.look ?? 0) - ext * 0.1, (o.turn ?? 0) * 0.4, 0);
  for (const s of ['L', 'R']) {
    const sg = s === 'L' ? 1 : -1;
    const k = water > 0 ? (s === 'L' ? kick : kick) : 0;
    const legOut = Math.max(ext, water * (0.5 + 0.5 * k));
    // the whole folded leg swings down and back from the hip; the long foot
    // then trails behind like a real frog's at full stretch
    b['thigh' + s].rotation.set(-legOut * 2.1, sg * legOut * 0.18, 0);
    b['shin' + s].rotation.set(0, 0, 0);
    // arms reach forward to land, tuck back on take-off
    const reach = (o.land ?? 0) - ext * 0.6 + water * 0.4;
    b['arm' + s].rotation.set(-reach * 0.7 + crouch * 0.25, sg * reach * 0.15, 0);
    b['fore' + s].rotation.set(reach * 0.3, 0, 0);
  }
}

// tatu-bola (kit-fauna): head toward -z, a domed shell over four short legs.
// The legs hide inside the shell, so they are picked by material and height.
export const armadilloRig = {
  bones: [
    { name: 'body', at: [0, 0.33, 0.04] },
    { name: 'head', parent: 'body', at: [0, 0.3, -0.27] },
    { name: 'tail', parent: 'body', at: [0, 0.14, 0.4] },
    { name: 'flL', parent: 'body', at: [0.15, 0.24, -0.15] },
    { name: 'flR', parent: 'body', at: [-0.15, 0.24, -0.15] },
    { name: 'blL', parent: 'body', at: [0.16, 0.24, 0.22] },
    { name: 'blR', parent: 'body', at: [-0.16, 0.24, 0.22] },
  ],
  pick(p, mat) {
    const ax = Math.abs(p.x), s = p.x > 0 ? 'L' : 'R';
    const shell = mat.includes('casco');
    if (mat.includes('focinho') || mat.includes('olho') || mat.includes('cinza')) return 'head';
    if (!shell && p.z < -0.27) return 'head';
    if (!shell && p.z < -0.22 && p.y > 0.26) return blend('body', 'head', (-0.22 - p.z) / 0.05);
    if (p.y < 0.3 && ax > 0.06 && (!shell || p.y < 0.07)) {
      const leg = (p.z < 0.04 ? 'fl' : 'bl') + s;
      return p.y < 0.2 ? leg : blend(leg, 'body', (p.y - 0.2) / 0.1);
    }
    if (shell && p.z > 0.41) return blend('body', 'tail', (p.z - 0.41) / 0.04);
    return 'body';
  },
};

// trundle, scratch at the ground, sniff, and curl into a ball. o.ball 0..1,
// o.dig 0..1, o.sniff 0..1
export function armadilloPose(b, ph, k, t, o = {}) {
  const ball = o.ball ?? 0, dig = o.dig ?? 0, sniff = o.sniff ?? 0, open = 1 - ball;
  const bob = Math.abs(S(ph)) * 0.012 * k;
  b.body.position.y = b.body.userData.rest.y + bob * open;
  b.body.rotation.set(dig * 0.18 * open, 0, S(ph) * 0.05 * k * open);
  // head tucks down and in under the front band
  b.head.rotation.set((-0.3 * dig + sniff * (S(t * 14) * 0.08 - 0.15) + (o.look ?? 0)) * open + ball * 1.5, (o.turn ?? 0) * 0.35 * open, 0);
  b.head.position.set(0, b.head.userData.rest.y - ball * 0.08, b.head.userData.rest.z + ball * 0.08);
  b.tail.rotation.set(-ball * 1.3 + S(t * 2) * 0.05 * open, S(ph * 0.5) * 0.2 * k * open, 0);
  const tuck = Math.max(0.02, 1 - ball);
  for (const s of ['L', 'R']) {
    const sg = s === 'L' ? 0 : Math.PI;
    const scratch = S(t * 22 + (s === 'L' ? 0 : 1.7));
    b['fl' + s].rotation.set(S(ph + sg) * 0.6 * k * open - dig * (0.7 + scratch * 0.5), 0, 0);
    b['bl' + s].rotation.set(S(ph + sg + Math.PI) * 0.6 * k * open + dig * 0.15, 0, 0);
    b['fl' + s].scale.setScalar(tuck); b['bl' + s].scale.setScalar(tuck);
  }
}

// A four-legged body plan for the kit's mammals, head toward -z. d gives the
// joints in model space: hips/chest/neck/head/tail as [y, z], legs as x, the
// belly line, knee height and the z of front and back legs.
export function quadRig(d) {
  const bones = [
    { name: 'hips', at: [0, d.hips[0], d.hips[1]] },
    { name: 'chest', parent: 'hips', at: [0, d.chest[0], d.chest[1]] },
    { name: 'neck', parent: 'chest', at: [0, d.neck[0], d.neck[1]] },
    { name: 'head', parent: 'neck', at: [0, d.head[0], d.head[1]] },
    { name: 'tail', parent: 'hips', at: [0, d.tail[0], d.tail[1]] },
    { name: 'tail2', parent: 'tail', at: [0, d.tail2[0], d.tail2[1]] },
  ];
  for (const [s, x] of [['L', d.legX], ['R', -d.legX]]) {
    bones.push({ name: 'arm' + s, parent: 'chest', at: [x, d.belly, d.front] });
    bones.push({ name: 'fore' + s, parent: 'arm' + s, at: [x, d.knee, d.front + (d.frontLean ?? 0)] });
    bones.push({ name: 'thigh' + s, parent: 'hips', at: [x, d.belly, d.back] });
    bones.push({ name: 'shin' + s, parent: 'thigh' + s, at: [x, d.knee, d.back + (d.backLean ?? 0)] });
  }
  const mid = (d.front + d.back) / 2;
  return {
    bones,
    pick(p, mat) {
      const s = p.x > 0 ? 'L' : 'R', ax = Math.abs(p.x);
      if (d.pick) { const r = d.pick(p, mat, s); if (r) return r; }
      if (p.z > d.tailCut && ax < (d.tailX ?? 1)) return p.z > d.tail2[1] ? blend('tail', 'tail2', (p.z - d.tail2[1]) / 0.06 + 0.5) : 'tail';
      if (p.z < d.headCut) return blend('neck', 'head', (d.headCut - p.z) / 0.04);
      if (p.y < d.belly && ax > (d.legX0 ?? 0)) {
        const front = p.z < mid;
        const up = front ? 'arm' + s : 'thigh' + s, lo = front ? 'fore' + s : 'shin' + s;
        if (p.y > d.belly - 0.04) return blend(up, front ? 'chest' : 'hips', (p.y - d.belly + 0.04) / 0.04);
        return blend(lo, up, (p.y - d.knee + 0.03) / 0.06);
      }
      if (p.z < d.neckCut) return blend('chest', 'neck', (d.neckCut - p.z) / 0.06);
      return blend('hips', 'chest', (d.hips[1] - p.z) / (d.hips[1] - d.chest[1]));
    },
  };
}

// walk, trot and gallop for quadRig bodies. ph advances with distance, k is
// 0 (still) to 1 (trot), above 1 blends into a bounding gallop.
// o: look (head pitch), turn, crouch 0..1, sniff 0..1, pounce 0..1
export function quadPose(b, ph, k, t, o = {}) {
  const gal = clamp01(k - 1), kk = Math.min(1, k), idle = 1 - kk;
  const crouch = o.crouch ?? 0, sniff = o.sniff ?? 0, pounce = o.pounce ?? 0;
  b.hips.position.y = b.hips.userData.rest.y - crouch * 0.06 + Math.abs(S(ph)) * 0.02 * kk;
  b.hips.rotation.set(S(ph * 2) * 0.05 * gal + pounce * 0.2, S(ph) * 0.06 * kk * (1 - gal), 0);
  b.chest.rotation.set(-S(ph * 2) * 0.08 * gal + crouch * 0.12 + pounce * 0.15, -S(ph) * 0.08 * kk * (1 - gal), 0);
  const nod = S(ph * 2) * 0.06 * kk + S(t * 1.3) * 0.03 * idle;
  b.neck.rotation.set(-sniff * 0.8 - crouch * 0.2 + nod + pounce * 0.15, (o.turn ?? 0) * 0.3, 0);
  b.head.rotation.set((o.look ?? 0) - sniff * (0.2 + S(t * 16) * 0.06), (o.turn ?? 0) * 0.4 + S(t * 0.6) * 0.12 * idle, 0);
  b.tail.rotation.set(0.35 * kk + gal * 0.3 - crouch * 0.4, S(ph * 0.5 + t) * 0.25 * (0.3 + kk), 0);
  b.tail2.rotation.set(0.15 * kk, S(ph * 0.5 + t - 0.8) * 0.3 * (0.3 + kk), 0);
  for (const s of ['L', 'R']) {
    // trot: diagonal pairs; gallop: both front, then both back
    const lr = s === 'L' ? 0 : Math.PI;
    const pf = lerpN(ph + lr, ph + (s === 'L' ? 0 : 0.35), gal), pb = lerpN(ph + lr + Math.PI, ph + Math.PI + (s === 'L' ? 0 : 0.35), gal);
    const amp = 0.5 * kk + 0.35 * gal;
    b['arm' + s].rotation.set(S(pf) * amp - crouch * 0.3 + pounce * 1.2, 0, 0);
    b['fore' + s].rotation.set(-Math.max(0, -C(pf)) * 0.9 * kk - crouch * 0.6 - pounce * 0.2, 0, 0);
    b['thigh' + s].rotation.set(S(pb) * amp + crouch * 0.5 - pounce * 0.9, 0, 0);
    b['shin' + s].rotation.set(Math.max(0, C(pb)) * 0.8 * kk - crouch * 0.8 + pounce * 0.2, 0, 0);
  }
}
const clamp01 = x => Math.min(1, Math.max(0, x));
const lerpN = (a, b, t) => a + (b - a) * t;

// Sea turtle: shell, head and four flippers. The kit model faces -z, front
// flippers reach out to x ±0.5, rear ones sit by the tail.
export const turtleRig = {
  bones: [
    { name: 'body', at: [0, 0.11, 0] },
    { name: 'head', parent: 'body', at: [0, 0.1, -0.23] },
    { name: 'ffL', parent: 'body', at: [0.19, 0.075, -0.13] },
    { name: 'ffR', parent: 'body', at: [-0.19, 0.075, -0.13] },
    { name: 'rfL', parent: 'body', at: [0.1, 0.055, 0.2] },
    { name: 'rfR', parent: 'body', at: [-0.1, 0.055, 0.2] },
  ],
  pick(p, mat) {
    const ax = Math.abs(p.x), s = p.x > 0 ? 'L' : 'R';
    if (mat.includes('casco') || mat.includes('plastrao') || mat.includes('escudo')) return 'body';
    if (mat.includes('olho') || mat.includes('raio')) return 'head';
    if (mat.includes('marrom')) return 'ff' + s;
    if (ax > 0.17 && p.z < 0.1) return ax > 0.24 ? 'ff' + s : blend('body', 'ff' + s, (ax - 0.17) / 0.07);
    if (ax > 0.06 && p.z > 0.15) return p.z > 0.21 ? 'rf' + s : blend('body', 'rf' + s, (p.z - 0.15) / 0.06);
    if (p.z < -0.19) return p.z < -0.25 ? 'head' : blend('body', 'head', (-0.19 - p.z) / 0.06);
    return 'body';
  },
};

// o.ph flipper phase, o.crawl 0..1 on sand (alternate strokes), o.swim 0..1
// in water (both front flippers beat together), o.stroke 0..1 for a hard pull
export function turtlePose(b, t, o = {}) {
  const ph = o.ph ?? 0, crawl = o.crawl ?? 0, swim = o.swim ?? 0, stroke = o.stroke ?? 0;
  const idle = Math.max(0, 1 - crawl - swim);
  b.body.position.y = b.body.userData.rest.y + Math.abs(S(ph)) * 0.008 * crawl;
  b.body.rotation.set((o.pitch ?? 0) - S(ph * 2) * 0.03 * crawl + S(ph) * 0.04 * swim, 0, S(ph) * 0.07 * crawl + (o.roll ?? 0));
  b.head.rotation.set((o.look ?? 0) + S(t * 1.5) * 0.05 * idle - stroke * 0.12 + C(ph) * 0.05 * swim, (o.turn ?? 0) * 0.4 + S(t * 0.7) * 0.25 * idle, 0);
  const alt = crawl / (crawl + swim + 1e-3);
  for (const s of ['L', 'R']) {
    const sg = s === 'L' ? 1 : -1, p = ph + (s === 'L' ? 0 : Math.PI * alt);
    b['ff' + s].rotation.set(C(ph) * 0.4 * swim, sg * (S(p) * 0.6 * crawl + C(ph) * 0.4 * swim - stroke * 0.95 + idle * 0.12), sg * (Math.max(0, C(p)) * 0.35 * crawl + (S(ph) * 0.6 + 0.12) * swim + stroke * 0.3 - idle * 0.05));
    b['rf' + s].rotation.set(0, sg * (-S(p) * 0.45 * crawl + 0.25 * swim + stroke * 0.2), sg * S(ph + 1) * 0.25 * swim);
  }
}

// Murucututu (kit-fauna): a perched owl, face toward -z, feet on a branch at
// y 0.33. The kit draws the wings folded into the body; the flying wings are
// separate meshes, so the rig only needs the head (which turns a long way),
// the tail and the feet.
export const owlRig = {
  bones: [
    { name: 'body', at: [0, 0.5, 0] },
    { name: 'head', parent: 'body', at: [0, 0.7, -0.03] },
    { name: 'tail', parent: 'body', at: [0, 0.4, 0.1] },
    { name: 'feet', parent: 'body', at: [0, 0.47, -0.1] },
  ],
  pick(p, mat) {
    if (mat.includes('pardo_escuro')) return 'tail';
    if (mat === 'bege' || mat.includes('madeira')) return 'feet';
    if (mat === 'olho' || mat.includes('amarelo') || mat.includes('bico')) return 'head';
    if (p.y > 0.64) return p.y > 0.72 ? 'head' : blend('body', 'head', (p.y - 0.64) / 0.08);
    if (p.z > 0.07 && p.y < 0.42) return 'tail';
    return 'body';
  },
};

// o.fly 0..1 from perched to flying, o.turn head yaw (an owl's goes past 180°),
// o.tilt head roll, o.talons 0..1 feet thrown forward for a strike, o.bob idle
export function owlPose(b, t, o = {}) {
  const fly = o.fly ?? 0, talons = o.talons ?? 0, perch = 1 - fly;
  b.body.rotation.set(0, 0, 0);
  // flying, the whole body is pitched forward by the caller; the head comes back up to look ahead
  b.head.rotation.set(fly * 1.2 + (o.look ?? 0) + S(t * 0.9) * 0.03 * perch, (o.turn ?? 0), (o.tilt ?? 0) + S(t * 0.5) * 0.05 * perch);
  b.head.position.y = b.head.userData.rest.y + S(t * 1.7) * 0.004 * perch;
  b.tail.rotation.set(-0.5 * fly + S(t * 2.3) * 0.04 * fly - talons * 0.3, 0, (o.bank ?? 0) * 0.4);
  b.feet.rotation.set(fly * (-1.1 + talons * 2.1), 0, 0);
  b.feet.position.z = b.feet.userData.rest.z - talons * 0.08;
}
