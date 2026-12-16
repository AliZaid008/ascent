import * as THREE from 'three';
import { glowTexture, shared } from '../core/util.js';

// The guiding light that runs through all six forms.
export class Spark {
  constructor(scene, opts = {}) {
    this.group = new THREE.Group();
    this.color = new THREE.Color(opts.color || '#ffd9a0');
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(this.color).multiplyScalar(6), toneMapped: true }));
    this.group.add(core);
    const sm = new THREE.SpriteMaterial({ map: glowTexture(), color: this.color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6, fog: false });
    this.halo = new THREE.Sprite(sm); this.halo.scale.setScalar(3.2); this.group.add(this.halo);
    const sm2 = sm.clone(); sm2.opacity = 0.12;
    this.wide = new THREE.Sprite(sm2); this.wide.scale.setScalar(14); this.group.add(this.wide);
    if (opts.light !== false) { this.light = new THREE.PointLight(this.color, 30, 22, 1.6); this.group.add(this.light); }
    // trail
    this.trailN = 40;
    this.trail = Array.from({ length: this.trailN }, () => new THREE.Vector3());
    const tg = new THREE.BufferGeometry();
    this.tpos = new Float32Array(this.trailN * 3);
    const ta = new Float32Array(this.trailN); for (let i = 0; i < this.trailN; i++) ta[i] = 1 - i / this.trailN;
    tg.setAttribute('position', new THREE.BufferAttribute(this.tpos, 3));
    tg.setAttribute('aA', new THREE.BufferAttribute(ta, 1));
    const tm = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uMap: { value: glowTexture() }, uC: { value: this.color } },
      vertexShader: `attribute float aA; varying float vA; void main(){ vA = aA; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = 260.0 * aA / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D uMap; uniform vec3 uC; varying float vA; void main(){ float a = texture2D(uMap, gl_PointCoord).a * vA * 0.5; gl_FragColor = vec4(uC * a, a); }`,
    });
    this.trailPts = new THREE.Points(tg, tm); this.trailPts.frustumCulled = false;
    scene.add(this.group); scene.add(this.trailPts);
    this.target = new THREE.Vector3();
    this.pos = this.group.position;
    this.speed = opts.speed || 6;
    this.t = 0;
  }
  place(p) { this.pos.copy(p); this.target.copy(p); this.trail.forEach(t => t.copy(p)); }
  goTo(p) { this.target.copy(p); }
  update(dt) {
    this.t += dt;
    const d = this.target.clone().sub(this.pos);
    const len = d.length();
    if (len > 0.01) this.pos.addScaledVector(d, Math.min(1, dt * this.speed / Math.max(1, len) * 1.4));
    const bob = Math.sin(this.t * 2.2) * 0.25;
    this.group.children[0].position.y = bob;
    this.halo.position.y = bob;
    const pulse = 1 + Math.sin(this.t * 3.1) * 0.12;
    this.halo.scale.setScalar(3.2 * pulse);
    // trail follows with delay
    this.trail[0].copy(this.pos).y += bob;
    for (let i = this.trailN - 1; i > 0; i--) this.trail[i].lerp(this.trail[i - 1], Math.min(1, dt * 22));
    this.trail.forEach((p, i) => this.tpos.set([p.x, p.y, p.z], i * 3));
    this.trailPts.geometry.attributes.position.needsUpdate = true;
  }
  set visible(v) { this.group.visible = v; this.trailPts.visible = v; }
}
