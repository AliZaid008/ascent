import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { settings } from './settings.js';

// Final grade: runs after tone mapping, in display space.
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.035 },
    uAberr: { value: 0.0015 },
    uWarp: { value: 0.0 },
    uLift: { value: new THREE.Vector3(0, 0, 0) },
    uGain: { value: new THREE.Vector3(1, 1, 1) },
    uSat: { value: 1.05 },
    uContrast: { value: 1.04 },
    uFlash: { value: 0 },
    uFlashCol: { value: new THREE.Color(1, 0.95, 0.85) },
    uHurt: { value: 0 },
    uTilt: { value: 0 },
    uFocus: { value: 0.46 },
  },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uTime, uVignette, uGrain, uAberr, uWarp, uSat, uContrast, uFlash, uHurt, uTilt, uFocus;
    uniform vec2 uRes; uniform vec3 uLift, uGain, uFlashCol; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      if (uWarp > 0.0) {
        uv.x += sin(uv.y * 18.0 + uTime * 1.3) * uWarp;
        uv.y += cos(uv.x * 14.0 + uTime * 1.1) * uWarp * 0.7;
      }
      vec2 d = uv - 0.5;
      float r2 = dot(d, d);
      vec2 off = d * r2 * uAberr * 8.0;
      vec3 c;
      c.r = texture2D(tDiffuse, uv + off).r;
      c.g = texture2D(tDiffuse, uv).g;
      c.b = texture2D(tDiffuse, uv - off).b;
      // tilt-shift: a sharp band across the frame and soft above and below it, the look of a macro lens
      if (uTilt > 0.0) {
        float b = smoothstep(0.08, 0.42, abs(uv.y - uFocus)) * uTilt;
        if (b > 0.02) {
          vec2 px = vec2(uRes.y / uRes.x, 1.0) * b * 0.014;
          vec3 acc = c; float wsum = 1.0;
          for (int i = 0; i < 12; i++) {
            float a = float(i) * 2.39996;
            float rr = sqrt((float(i) + 0.5) / 12.0);
            vec2 o = vec2(cos(a), sin(a)) * rr * px;
            vec3 s = texture2D(tDiffuse, uv + o).rgb;
            float w = 1.0 + dot(s, vec3(0.3)) * 1.5; // brighter taps weigh more, so highlights bloom into discs
            acc += s * w; wsum += w;
          }
          c = acc / wsum;
        }
      }
      c = c * uGain + uLift * (1.0 - c);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSat);
      c = (c - 0.5) * uContrast + 0.5;
      float v = smoothstep(0.85, 0.2, sqrt(r2) * 1.05);
      c *= mix(1.0 - uVignette, 1.0, v);
      c = mix(c, c * vec3(1.0, 0.35, 0.3) + vec3(0.12, 0.0, 0.0), uHurt * (1.0 - v * 0.7));
      c += (hash(uv * uRes + fract(uTime) * 100.0) - 0.5) * uGrain;
      c = mix(c, uFlashCol, uFlash);
      gl_FragColor = vec4(max(c, 0.0), 1.0);
    }`,
};

export class Engine {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.clock = new THREE.Clock();
    this.time = 0;
    this.view = null; // { scene, camera, update(dt,t) }
    this.fpsSamples = [];
    this.autoChecked = false;
    this.listeners = new Set();
    this._build();
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  get quality() {
    const q = settings.get('quality');
    return q === 'auto' ? (this.autoLow ? 'low' : 'high') : q;
  }

  _build() {
    const q = this.quality;
    this.dpr = q === 'high' ? Math.min(devicePixelRatio, 1.6) : Math.min(devicePixelRatio, 1) * 0.8;
    this.renderer.setPixelRatio(this.dpr);
    const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: q === 'high' ? 4 : 0 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
    this.composer.addPass(this.renderPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.45, 0.6, 0.86);
    this.bloom.enabled = q === 'high';
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.renderer.shadowMap.enabled = q === 'high';
  }

  rebuild() {
    this.composer.dispose?.();
    this._build();
    this.resize();
    if (this.view) this.setView(this.view);
    this.listeners.forEach(f => f('quality'));
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.grade.uniforms.uRes.value.set(w * this.dpr, h * this.dpr);
    if (this.view?.camera) { this.view.camera.aspect = w / h; this.view.camera.updateProjectionMatrix(); }
  }

  setView(view) {
    this.view = view;
    this.renderPass.scene = view.scene;
    this.renderPass.camera = view.camera;
    view.camera.aspect = innerWidth / innerHeight;
    view.camera.updateProjectionMatrix();
    const g = view.grade || {};
    const u = this.grade.uniforms;
    u.uLift.value.fromArray(g.lift || [0, 0, 0]);
    u.uGain.value.fromArray(g.gain || [1, 1, 1]);
    u.uSat.value = g.sat ?? 1.05;
    u.uContrast.value = g.contrast ?? 1.04;
    u.uVignette.value = g.vignette ?? 0.32;
    u.uWarp.value = g.warp ?? 0;
    u.uTilt.value = g.tilt ?? 0;
    u.uFocus.value = g.focus ?? 0.46;
    if (g.bloom) { this.bloom.strength = g.bloom[0]; this.bloom.radius = g.bloom[1]; this.bloom.threshold = g.bloom[2]; }
    this.renderer.toneMappingExposure = g.exposure ?? 1;
  }

  start() {
    const loop = () => {
      requestAnimationFrame(loop);
      const dt = Math.min(this.clock.getDelta(), 1 / 20);
      this.time += dt;
      this.grade.uniforms.uTime.value = this.time;
      if (this.view) {
        this.view.update?.(dt, this.time);
        this.composer.render(dt);
      }
      this._watchFps(dt);
    };
    loop();
  }

  // Auto quality: if the first few seconds of play run slowly, drop to low.
  _watchFps(dt) {
    if (settings.get('quality') !== 'auto' || this.autoLow || !this.view?.measure) return;
    this.fpsSamples.push(dt);
    if (this.fpsSamples.length > 150) {
      const avg = this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length;
      this.fpsSamples.length = 0;
      if (avg > 1 / 38) { this.autoLow = true; this.rebuild(); this.listeners.forEach(f => f('autolow')); }
    }
  }
}
