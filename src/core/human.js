import * as THREE from 'three';

// Procedural motion for the rigged people (Quaternius modular rig, T-pose, facing +Z).
// Every rotation here is given in the model's own rest frame: +Z forward, +X the
// character's left, +Y up. set() turns that into the bone's local rotation, so a
// bend reads the same whatever axes the exporter gave each bone.

const NAMES = ['Hips', 'Abdomen', 'Torso', 'Chest', 'Neck', 'Head',
  'UpperArmL', 'LowerArmL', 'HandL', 'UpperArmR', 'LowerArmR', 'HandR',
  'UpperLegL', 'LowerLegL', 'FootL', 'UpperLegR', 'LowerLegR', 'FootR'];

const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const rx = a => new THREE.Quaternion().setFromAxisAngle(X, a);
const tmpQ = (axis, a, out) => out.setFromAxisAngle(axis, a);

export class Body {
  constructor(inst) {
    this.root = inst.root;
    this.b = {};
    const rootInv = inst.root.getWorldQuaternion(new THREE.Quaternion()).invert();
    inst.root.updateMatrixWorld(true);
    inst.root.traverse(o => {
      if (!o.isBone || !NAMES.includes(o.name) || this.b[o.name]) return;
      const pw = o.parent.getWorldQuaternion(new THREE.Quaternion()).premultiply(rootInv);
      this.b[o.name] = { bone: o, rest: o.quaternion.clone(), pw, pwi: pw.clone().invert(), restPos: o.position.clone() };
    });
    this.hipsY = this.b.Hips?.restPos.y ?? 0;
    // how far the hips sit above the floor, in the hips' parent units
    const hw = new THREE.Vector3(); this.b.Hips.bone.getWorldPosition(hw);
    const fw = new THREE.Vector3(); this.b.FootL.bone.getWorldPosition(fw);
    this.legLen = Math.max(0.01, hw.y - fw.y);
    const s = new THREE.Vector3(); this.b.Hips.bone.parent.getWorldScale(s);
    this.unit = 1 / (s.y || 1);
    this.ph = Math.random() * 6;
  }

  // rotation q, expressed in the model's rest frame, applied to one bone
  set(name, q) {
    const e = this.b[name]; if (!e) return;
    e.bone.quaternion.copy(e.pwi).multiply(q).multiply(e.pw).multiply(e.rest);
  }

  // s: { move 0..2 (stand, walk, run), crouch, carry, climb, wave, reach, lean, turn, t }
  pose(dt, s) {
    const move = s.move || 0;
    const rate = move < 1 ? 5.2 * move : lerp(5.2, 9.6, move - 1);
    this.ph += dt * (s.climb ? 4.2 * (s.climbRate ?? 1) : rate);
    const ph = this.ph, t = s.t || 0;
    const walk = Math.min(1, move), run = Math.max(0, move - 1);
    const crouch = s.crouch || 0, carry = s.carry || 0, climb = s.climb || 0, wave = s.wave || 0;
    const sw = Math.sin(ph), cw = Math.cos(ph);
    const breathe = Math.sin(t * 1.7 + this.ph * 0.1) * 0.02 * (1 - walk);

    // legs
    const stride = (0.42 + 0.28 * run) * walk * (1 - climb);
    const kneeLift = (0.35 + 0.65 * run) * walk;
    const legs = side => {
      const p = side ? ph : ph + Math.PI;
      const thigh = Math.sin(p) * stride + crouch * 0.95 + climb * (0.6 + 0.5 * Math.max(0, Math.sin(p)));
      const knee = Math.max(0, Math.sin(p + 1.2)) * (0.5 + 0.9 * run) * walk * (1 - climb) + kneeLift * 0.12 + crouch * 1.7 + climb * (0.9 + 0.7 * Math.max(0, Math.sin(p)));
      const n = side ? 'L' : 'R';
      this.set('UpperLeg' + n, tmpQ(X, -thigh, qa));
      this.set('LowerLeg' + n, tmpQ(X, knee, qb));
      this.set('Foot' + n, tmpQ(X, -(knee - thigh) * 0.55 * (1 - climb), qc));
    };
    legs(true); legs(false);

    // spine
    const lean = (s.lean || 0) + run * 0.16 + crouch * 0.38 + carry * -0.06 + climb * 0.08;
    const twist = -sw * (0.08 + 0.1 * run) * walk * (1 - carry) * (1 - climb);
    qa.setFromAxisAngle(X, lean * 0.4 + breathe); this.set('Abdomen', qa);
    qa.setFromAxisAngle(X, lean * 0.6).multiply(tmpQ(Y, twist, qb)); this.set('Chest', qa);
    const look = s.turn || 0;
    qa.setFromAxisAngle(Y, look * 0.6).multiply(tmpQ(X, -lean * 0.5 - climb * 0.35 + (s.nod || 0), qb)); this.set('Head', qa);

    // arms: bring the T-pose down, then swing, carry, climb or wave
    const arms = side => {
      const k = side ? 1 : -1, n = side ? 'L' : 'R';
      const p = side ? ph + Math.PI : ph;
      const down = 1.25 - 0.1 * run;
      const swing = Math.sin(p) * (0.35 + 0.45 * run) * walk * (1 - carry) * (1 - climb);
      let elbow = 0.2 + 0.25 * walk + 1.0 * run;
      // carry: both arms forward and up, elbows soft
      let fwd = swing * (1 - carry) + carry * 1.15;
      let lift = down * (1 - carry * 0.25);
      elbow = lerp(elbow, 0.55, carry);
      // climb: hands reach up in turn
      const reach = climb * (2.6 + 0.35 * Math.sin(p));
      fwd = lerp(fwd, 0.2, climb); lift = lerp(lift, 1.25 - reach, climb); elbow = lerp(elbow, 0.5 - 0.4 * Math.sin(p), climb);
      // wave with the right hand, reach with the left
      if (!side && wave) { lift = lerp(lift, -1.25, wave); fwd = lerp(fwd, 0.2, wave); elbow = lerp(elbow, 0.6 + 0.35 * Math.sin(t * 9), wave); }
      if (side && s.reach) { fwd = lerp(fwd, 1.4, s.reach); lift = lerp(lift, 1.0, s.reach); elbow = lerp(elbow, 0.15, s.reach); }
      qa.setFromAxisAngle(X, -fwd).multiply(tmpQ(Z, -k * lift, qb));
      this.set('UpperArm' + n, qa);
      this.set('LowerArm' + n, tmpQ(Y, -k * elbow, qc));
    };
    arms(true); arms(false);

    // hips: bob with each step, sink when crouched
    const H = this.b.Hips;
    const bob = (Math.abs(cw) * (0.025 + 0.04 * run) * walk - 0.01 * walk) * this.unit;
    H.bone.position.y = H.restPos.y - crouch * 0.32 * this.unit + bob + climb * 0.0;
    H.bone.quaternion.copy(H.rest);
    const hq = tmpQ(Y, sw * 0.12 * walk * (1 - climb), qa);
    this.set('Hips', hq);
  }
}

// Fresh colours for a person, so a crowd built from two models doesn't look cloned.
const SHIRTS = ['#3f6b5a', '#7c3f2f', '#2f4f73', '#8a6d2a', '#5b4a6b', '#6c7a3a', '#9a5434', '#3c5c66', '#a6823e', '#7a2f3f'];
const PANTS = ['#2d2a26', '#3b3f45', '#4a3a2c', '#2c3a4a', '#5a5146'];
const HAIR = ['#1d1410', '#3a2616', '#5b3a1f', '#8a6436', '#2a2320', '#b8a48a'];
const SKIN = ['#c48a63', '#a8704c', '#e0b08a', '#7d5136', '#d39b73'];
export function dress(mats, seed) {
  let s = seed * 9301 + 49297;
  const R = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const shirt = SHIRTS[(R() * SHIRTS.length) | 0], pants = PANTS[(R() * PANTS.length) | 0], hair = HAIR[(R() * HAIR.length) | 0], skin = SKIN[(R() * SKIN.length) | 0];
  for (const m of mats) {
    const n = (m.name || '').toLowerCase();
    if (n.includes('skin')) m.color.set(skin);
    else if (n.includes('hair') || n.includes('eyebrow')) m.color.set(hair);
    else if (n === 'green' || n.startsWith('lightgreen')) m.color.set(shirt).multiplyScalar(n === 'green' ? 1 : 1.35);
    else if (n.startsWith('brown') && !n.includes('2')) m.color.set(pants);
    else if (n === 'white') m.color.set(shirt).lerp(new THREE.Color('#e8e0d0'), 0.6);
  }
}

function lerp(a, b, t) { return a + (b - a) * t; }
