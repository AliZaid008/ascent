import * as THREE from 'three';
import { ui, $ } from './ui.js';
import { audio } from './audio.js';
import { input } from './input.js';
import { fmtTime } from './util.js';

const v = new THREE.Vector3();

// Shared machinery for every playable form: timer, score and combo,
// camera shake, hit-stop, checkpoints and floating score pops.
export class Level {
  constructor(engine, meta) {
    this.engine = engine;
    this.meta = meta;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 1500);
    this.state = 'loading';
    this.elapsed = 0;
    this.score = 0;
    this.combo = 1; this.comboT = 0;
    this.shakeAmt = 0; this.stopT = 0;
    this.chapter = 0;
    this.measure = false;
    this.camShake = new THREE.Vector3();
  }

  get playing() { return this.state === 'play'; }

  addScore(pts, at, label) {
    const gained = Math.round(pts * this.combo);
    this.score += gained;
    this.comboT = 3.2;
    this.combo = Math.min(8, this.combo + 0.5);
    this.pop(at, `+${gained}${label ? ' ' + label : ''}`, this.combo >= 2);
    this.hudScore(true);
  }
  breakCombo() { if (this.combo > 1) { this.combo = 1; this.hudScore(); } }

  hudScore(bump) {
    const s = $('hud-score'); if (!s) return;
    s.textContent = this.score.toLocaleString('en-US');
    const c = $('hud-combo');
    c.textContent = this.combo >= 1.5 ? `×${this.combo.toFixed(1)}` : '';
    if (bump) { s.classList.remove('bump'); void s.offsetWidth; s.classList.add('bump'); }
  }

  pop(at, text, hot) {
    if (!at) return;
    v.copy(at).project(this.camera);
    if (v.z > 1) return;
    const el = document.createElement('div');
    el.className = 'pop' + (hot ? ' hot' : '');
    el.textContent = text;
    el.style.left = ((v.x * 0.5 + 0.5) * innerWidth) + 'px';
    el.style.top = ((-v.y * 0.5 + 0.5) * innerHeight) + 'px';
    $('pops').appendChild(el);
    setTimeout(() => el.remove(), 1100);
  }

  shake(a) { this.shakeAmt = Math.min(1.4, this.shakeAmt + a); }
  hitstop(ms) { this.stopT = Math.max(this.stopT, ms / 1000); }

  // called by the engine every frame
  update(dt, t) {
    if (this.stopT > 0) { this.stopT -= dt; dt *= 0.06; }
    if (this.state === 'play') {
      this.elapsed += dt;
      ui.hud.time(fmtTime(this.elapsed));
      if (this.comboT > 0) { this.comboT -= dt; if (this.comboT <= 0) this.breakCombo(); }
      if (input.hit('Escape') || input.hit('KeyP')) this.onPause?.();
    }
    this.tick(dt, t);
    // camera shake applied after the level placed its camera
    if (this.shakeAmt > 0.001) {
      const s = this.shakeAmt * this.shakeAmt;
      this.camShake.set((Math.random() - .5) * s, (Math.random() - .5) * s, (Math.random() - .5) * s).multiplyScalar(0.6);
      this.camera.position.add(this.camShake);
      this.shakeAmt = Math.max(0, this.shakeAmt - dt * 2.2);
    }
    input.endFrame();
  }

  tick() {}

  stars() {
    const { par, scoreFor3 } = this.meta;
    let s = 1;
    if (this.elapsed <= par * 1.25 || this.score >= scoreFor3 * 0.6) s = 2;
    if (this.elapsed <= par && this.score >= scoreFor3) s = 3;
    return s;
  }

  dispose() {
    this.scene.traverse(o => { o.geometry?.dispose?.(); const m = o.material; (Array.isArray(m) ? m : [m]).forEach(x => x?.dispose?.()); });
  }
}
