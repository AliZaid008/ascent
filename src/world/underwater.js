import * as THREE from 'three';
import { shared, glowTexture, rng } from '../core/util.js';

// Sky dome seen from under water: bright window overhead, deep blue below.
export function waterDome(top = '#9fe3e6', horizon = '#1f7f8f', bottom = '#06263a') {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTop: { value: new THREE.Color(top) }, uHor: { value: new THREE.Color(horizon) }, uBot: { value: new THREE.Color(bottom) }, uTime: shared.uTime },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.9999; }`,
    fragmentShader: `uniform vec3 uTop, uHor, uBot; uniform float uTime; varying vec3 vDir;
      void main(){ float y = vDir.y;
        vec3 c = y > 0.0 ? mix(uHor, uTop, pow(smoothstep(0.0, 1.0, y), 1.4)) : mix(uHor, uBot, pow(smoothstep(0.0, -0.8, y), 0.8));
        float sun = pow(max(dot(vDir, normalize(vec3(0.25, 1.0, -0.3))), 0.0), 40.0);
        c += vec3(1.0, 0.95, 0.8) * sun * 0.7;
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), m);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

// Open sky for the moments you are above the water: hazy horizon, sun, a band of cloud.
export function skyDome(zenith = '#4d97c2', horizon = '#e4eee9', sunDir = new THREE.Vector3(0.25, 0.5, -0.8)) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uZen: { value: new THREE.Color(zenith) }, uHor: { value: new THREE.Color(horizon) }, uSun: { value: sunDir.clone().normalize() }, uTime: shared.uTime },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.9999; }`,
    fragmentShader: `uniform vec3 uZen, uHor, uSun; uniform float uTime; varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n(p); p *= 2.03; a *= 0.5; } return s; }
      void main(){
        float y = max(vDir.y, 0.0);
        vec3 c = mix(uHor, uZen, pow(y, 0.55));
        float sd = max(dot(vDir, uSun), 0.0);
        c += vec3(1.0, 0.86, 0.62) * (pow(sd, 6.0) * 0.25 + pow(sd, 90.0) * 0.6) + vec3(1.0, 0.97, 0.9) * smoothstep(0.9985, 0.9993, sd) * 2.0;
        vec2 cp = vDir.xz / (vDir.y + 0.12) * 1.6 + vec2(uTime * 0.01, 0.0);
        float cl = smoothstep(0.52, 0.85, fbm(cp)) * smoothstep(0.0, 0.12, vDir.y) * (1.0 - smoothstep(0.35, 0.8, vDir.y));
        vec3 cloudC = mix(vec3(0.96, 0.95, 0.92), vec3(1.0, 0.9, 0.75), pow(sd, 4.0));
        c = mix(c, cloudC, cl * 0.85);
        c = mix(c, uHor * 0.92, smoothstep(0.02, -0.06, vDir.y));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(880, 32, 16), m);
  mesh.renderOrder = -10; mesh.frustumCulled = false; mesh.visible = false;
  return mesh;
}

// The water surface seen from below: rippled, bright, with Snell's window brightness.
export function waterSurface(y = 30, size = 1400) {
  const m = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uAbove: { value: 0 }, uDeep: { value: new THREE.Color('#2a8f9c') }, uBright: { value: new THREE.Color('#e9fbf4') } }]),
    vertexShader: `#include <fog_pars_vertex>
      varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader: `#include <fog_pars_fragment>
      uniform float uTime, uAbove; uniform vec3 uDeep, uBright; varying vec3 vW;
      float w(vec2 p){ return sin(p.x*0.21+uTime*0.9)*0.5 + sin(p.y*0.17-uTime*0.7)*0.5 + sin((p.x+p.y)*0.37+uTime*1.3)*0.25 + sin((p.x-p.y)*0.53-uTime*1.1)*0.18; }
      void main(){
        vec2 p = vW.xz;
        float e = 0.6;
        vec3 n = normalize(vec3(w(p+vec2(e,0.0))-w(p-vec2(e,0.0)), 2.2, w(p+vec2(0.0,e))-w(p-vec2(0.0,e))));
        vec3 v = normalize(cameraPosition - vW);
        float window = pow(clamp(dot(n, v), 0.0, 1.0), 2.4);
        float spark = pow(max(0.0, w(p * 2.3) - 0.9), 3.0) * 1.6;
        // from above, the water reflects more of the sky the flatter you look across it
        float k = mix(window, pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0), uAbove);
        vec3 c = mix(uDeep, uBright, k) + spark;
        gl_FragColor = vec4(c, mix(0.92, 0.97, uAbove));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  m.uniforms.uTime = shared.uTime;
  const g = new THREE.PlaneGeometry(size, size, 1, 1); g.rotateX(Math.PI / 2);
  const mesh = new THREE.Mesh(g, m); mesh.position.y = y;
  return mesh;
}

// Shafts of sunlight slanting down through the water.
export function godRays(count, area, surfaceY, color = '#fff6dd') {
  const group = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uTime: shared.uTime, uColor: { value: new THREE.Color(color) } },
    vertexShader: `varying vec2 vUv; varying float vDist; attribute float aSeed; varying float vSeed;
      void main(){ vUv = uv; vSeed = aSeed;
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position,1.0); vDist = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uTime; uniform vec3 uColor; varying vec2 vUv; varying float vDist; varying float vSeed;
      void main(){
        float edge = smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x);
        float fall = pow(vUv.y, 1.6);
        float flick = 0.55 + 0.45 * sin(uTime * (0.4 + vSeed * 0.5) + vSeed * 40.0 + vUv.x * 3.0);
        float near = smoothstep(2.0, 14.0, vDist) * smoothstep(260.0, 90.0, vDist);
        float a = edge * fall * flick * near * 0.16;
        gl_FragColor = vec4(uColor * a, a);
      }`,
  });
  const geo = new THREE.PlaneGeometry(1, 1, 1, 1); geo.translate(0, -0.5, 0);
  const inst = new THREE.InstancedMesh(geo, mat, count);
  const seeds = new Float32Array(count); const r = rng(77);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    dummy.position.set(area.x0 + r() * (area.x1 - area.x0), surfaceY, area.z0 + r() * (area.z1 - area.z0));
    dummy.rotation.set(0.32, r() * Math.PI, 0.18);
    dummy.scale.set(4 + r() * 10, 50 + r() * 30, 1);
    dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix); seeds[i] = r();
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  inst.frustumCulled = false;
  group.add(inst);
  // rays turn slowly to face the camera on Y
  group.userData.face = cam => { inst.rotation.y = 0; };
  return inst;
}

// Drifting motes ("marine snow") that wrap around the camera.
export class Motes {
  constructor(count, range = 40, color = '#e8f4ee', size = 0.14) {
    this.range = range;
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(count * 3), s = new Float32Array(count);
    for (let i = 0; i < count; i++) { p[i * 3] = (Math.random() - .5) * range * 2; p[i * 3 + 1] = (Math.random() - .5) * range; p[i * 3 + 2] = (Math.random() - .5) * range * 2; s[i] = Math.random(); }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(s, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uTime: shared.uTime, uCam: { value: new THREE.Vector3() }, uRange: { value: range }, uMap: { value: glowTexture() }, uColor: { value: new THREE.Color(color) }, uSize: { value: size * 300 }, uDrift: { value: new THREE.Vector3(0.3, -0.25, 0.1) } },
      vertexShader: `uniform float uTime, uRange, uSize; uniform vec3 uCam, uDrift; attribute float aSeed; varying float vA;
        void main(){
          vec3 p = position + uDrift * uTime * (0.5 + aSeed) + vec3(sin(uTime*0.3+aSeed*30.0), cos(uTime*0.25+aSeed*20.0), 0.0) * 0.6;
          vec3 r = vec3(uRange*2.0, uRange, uRange*2.0);
          p = mod(p - uCam + r*0.5, r) - r*0.5 + uCam;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          vA = smoothstep(uRange*0.9, uRange*0.3, d) * smoothstep(0.5, 3.0, d) * (0.35 + aSeed * 0.65);
          gl_PointSize = uSize * (0.4 + aSeed) / d;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform sampler2D uMap; uniform vec3 uColor; varying float vA;
        void main(){ float a = texture2D(uMap, gl_PointCoord).a * vA; gl_FragColor = vec4(uColor * a, a); }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
  }
  update(cam) { this.mat.uniforms.uCam.value.copy(cam.position); }
}

// Short-lived particle bursts: bubbles, sparks, dust.
export class Bursts {
  constructor(max = 600, color = '#ffffff', additive = true) {
    this.max = max; this.n = 0;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3); this.life = new Float32Array(max); this.size = new Float32Array(max); this.age = new Float32Array(max);
    this.col = new Float32Array(max * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aLife', new THREE.BufferAttribute(this.age, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 3));
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, fog: false,
      uniforms: { uMap: { value: glowTexture() } },
      vertexShader: `attribute float aLife, aSize; attribute vec3 aCol; varying float vA; varying vec3 vC;
        void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); float d = -mv.z;
          // a particle that drifts up against the lens would fill the screen, so it fades out and its size is capped
          vA = aLife * smoothstep(0.35, 1.8, d); vC = aCol; gl_PointSize = min(aSize * 300.0 / max(d, 0.05) * (0.4 + aLife * 0.6), 120.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D uMap; varying float vA; varying vec3 vC; void main(){ float a = texture2D(uMap, gl_PointCoord).a * vA; gl_FragColor = vec4(vC * a, a); }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.defColor = new THREE.Color(color);
    this.gravity = 0;
  }
  emit(p, count, speed = 3, life = 1, size = 0.5, color = this.defColor, spread = 1, dir = null) {
    for (let k = 0; k < count; k++) {
      const i = this.n++ % this.max;
      this.pos[i * 3] = p.x + (Math.random() - .5) * spread * 0.3; this.pos[i * 3 + 1] = p.y + (Math.random() - .5) * spread * 0.3; this.pos[i * 3 + 2] = p.z + (Math.random() - .5) * spread * 0.3;
      let vx = Math.random() - .5, vy = Math.random() - .5, vz = Math.random() - .5; const l = Math.hypot(vx, vy, vz) || 1;
      const sp = speed * (0.4 + Math.random() * 0.8);
      vx = vx / l * sp; vy = vy / l * sp; vz = vz / l * sp;
      if (dir) { vx += dir.x; vy += dir.y; vz += dir.z; }
      this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
      this.life[i] = life * (0.6 + Math.random() * 0.6); this.age[i] = 1; this.size[i] = size * (0.6 + Math.random() * 0.8);
      this.col[i * 3] = color.r; this.col[i * 3 + 1] = color.g; this.col[i * 3 + 2] = color.b;
    }
  }
  update(dt, buoy = 0, drag = 1.6) {
    const n = Math.min(this.n, this.max);
    for (let i = 0; i < n; i++) {
      if (this.age[i] <= 0) continue;
      this.age[i] -= dt / this.life[i];
      if (this.age[i] < 0) this.age[i] = 0;
      const f = Math.exp(-drag * dt);
      this.vel[i * 3] *= f; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * f + (buoy - this.gravity) * dt; this.vel[i * 3 + 2] *= f;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.aLife.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true; this.geo.attributes.aCol.needsUpdate = true;
  }
}
