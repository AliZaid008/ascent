import * as THREE from 'three';
import { rng, glowTexture, shared } from '../core/util.js';

// Building blocks for the foundry: painted textures, light shafts,
// lamps that can be switched on, molten metal and a reflection map.

const canvas = (w, h, draw) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
};

function speckle(g, w, h, n, R, cols, size = 2) {
  for (let i = 0; i < n; i++) { g.fillStyle = cols[(R() * cols.length) | 0]; const s = R() * size + 0.5; g.fillRect(R() * w, R() * h, s, s); }
}

// poured concrete with slab seams, scuffs and oil stains. One tile = 4 m.
export function concreteTex() {
  return canvas(512, 512, (g, w, h) => {
    const R = rng(11);
    g.fillStyle = '#8b857b'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      const x = R() * w, y = R() * h, r = 60 + R() * 140;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      const dark = R() < 0.5;
      gr.addColorStop(0, dark ? 'rgba(40,36,32,0.07)' : 'rgba(190,182,168,0.06)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    speckle(g, w, h, 9000, R, ['rgba(60,56,50,.35)', 'rgba(170,164,150,.3)', 'rgba(30,28,26,.25)'], 2);
    // oil
    for (let i = 0; i < 5; i++) {
      const x = R() * w, y = R() * h, r = 14 + R() * 40;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(22,20,18,.22)'); gr.addColorStop(0.7, 'rgba(22,20,18,.08)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, r, r * (0.5 + R() * 0.5), R() * 3, 0, 7); g.fill();
    }
    // scuffs from carts
    g.strokeStyle = 'rgba(40,36,30,.12)'; g.lineWidth = 3;
    for (let i = 0; i < 26; i++) { g.beginPath(); const x = R() * w, y = R() * h; g.moveTo(x, y); g.lineTo(x + (R() - .5) * 140, y + (R() - .5) * 30); g.stroke(); }
    // seams
    g.strokeStyle = 'rgba(30,28,25,.75)'; g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, w - 3, h - 3);
    g.strokeStyle = 'rgba(200,192,178,.18)'; g.lineWidth = 1; g.strokeRect(4, 4, w - 8, h - 8);
  });
}

// ribbed steel cladding, slightly weathered. One tile = 3 m.
export function panelTex(base = '#5b666d') {
  return canvas(512, 512, (g, w, h) => {
    const R = rng(23);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 32) {
      const gr = g.createLinearGradient(x, 0, x + 32, 0);
      gr.addColorStop(0, 'rgba(255,255,255,.07)'); gr.addColorStop(0.45, 'rgba(255,255,255,0)'); gr.addColorStop(0.55, 'rgba(0,0,0,.12)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x, 0, 32, h);
    }
    // grime runs down from the bolts
    for (let i = 0; i < 60; i++) { const x = R() * w, y = R() * h * 0.6; const gr = g.createLinearGradient(0, y, 0, y + 60 + R() * 140); gr.addColorStop(0, 'rgba(40,34,28,.22)'); gr.addColorStop(1, 'rgba(40,34,28,0)'); g.fillStyle = gr; g.fillRect(x, y, 3 + R() * 6, 200); }
    g.fillStyle = 'rgba(20,22,24,.8)'; g.fillRect(0, h / 2 - 3, w, 6);
    g.fillStyle = 'rgba(210,215,215,.4)';
    for (let x = 16; x < w; x += 64) { g.beginPath(); g.arc(x, h / 2 - 12, 3, 0, 7); g.fill(); g.beginPath(); g.arc(x, h / 2 + 12, 3, 0, 7); g.fill(); }
    speckle(g, w, h, 3000, R, ['rgba(120,80,50,.18)', 'rgba(30,30,30,.2)'], 2);
  });
}

export function hazardTex() {
  return canvas(256, 64, (g, w, h) => {
    g.fillStyle = '#e8a81f'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1b1a18';
    for (let x = -h; x < w + h; x += 48) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 24, h); g.lineTo(x + 24 + h, 0); g.lineTo(x + h, 0); g.fill(); }
    const R = rng(4); speckle(g, w, h, 900, R, ['rgba(60,50,40,.35)', 'rgba(255,240,200,.15)'], 2);
  });
}

// a sheet from the makers' drawing board: the robot, measured and annotated
export function blueprintTex(kind = 0) {
  return canvas(1024, 768, (g, w, h) => {
    g.fillStyle = '#163448'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(190,220,235,.10)'; g.lineWidth = 1;
    for (let x = 0; x < w; x += 24) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    for (let y = 0; y < h; y += 24) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.strokeStyle = 'rgba(225,240,245,.85)'; g.lineWidth = 3; g.strokeRect(30, 30, w - 60, h - 60);
    g.strokeStyle = 'rgba(225,240,245,.9)'; g.lineWidth = 2.5;
    const cx = kind ? 360 : 512, cy = 380;
    // the figure: head, torso, limbs, in front and side view
    const fig = (x, s) => {
      g.strokeRect(x - 34 * s, cy - 230 * s, 68 * s, 56 * s);
      g.beginPath(); g.arc(x - 12 * s, cy - 204 * s, 7 * s, 0, 7); g.arc(x + 12 * s, cy - 204 * s, 7 * s, 0, 7); g.stroke();
      g.strokeRect(x - 56 * s, cy - 160 * s, 112 * s, 130 * s);
      g.beginPath(); g.arc(x, cy - 100 * s, 24 * s, 0, 7); g.stroke();
      g.strokeRect(x - 92 * s, cy - 156 * s, 28 * s, 120 * s); g.strokeRect(x + 64 * s, cy - 156 * s, 28 * s, 120 * s);
      g.strokeRect(x - 46 * s, cy - 22 * s, 34 * s, 150 * s); g.strokeRect(x + 12 * s, cy - 22 * s, 34 * s, 150 * s);
    };
    fig(cx, 1.15);
    if (kind) fig(760, 0.8);
    // dimension lines
    g.setLineDash([8, 6]); g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(cx - 140, cy - 265); g.lineTo(cx - 140, cy + 150); g.stroke();
    g.beginPath(); g.moveTo(cx - 110, cy + 190); g.lineTo(cx + 110, cy + 190); g.stroke();
    g.setLineDash([]);
    g.fillStyle = 'rgba(235,245,250,.95)'; g.font = '600 22px "JetBrains Mono", monospace';
    g.fillText('L-7  ·  GENERAL LINE UNIT  ·  REV 4', 56, 78);
    g.font = '400 18px "JetBrains Mono", monospace';
    g.fillText('H 1.82 m', cx - 230, cy - 40);
    g.fillText('REACH 1.10 m', cx - 60, cy + 222);
    // handwriting from the people who drew it
    g.fillStyle = 'rgba(255,214,140,.95)'; g.font = 'italic 30px Georgia, serif';
    const notes = kind
      ? [['the hands took us three months', 600, 640], ['make it able to say no.  — R.', 560, 150]]
      : [['star on the left panel, so I know it\'s ours  — Mira', 520, 660], ['softer voice please', 690, 210], ['check knee servo again!!', 120, 600]];
    notes.forEach(([s, x, y]) => g.fillText(s, x, y));
    g.strokeStyle = 'rgba(255,214,140,.9)'; g.lineWidth = 2.5;
    g.beginPath(); for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * Math.PI * 4 / 5; const r = 14; g[i ? 'lineTo' : 'moveTo'](cx - 66 + Math.cos(a) * r, cy - 120 + Math.sin(a) * r); } g.closePath(); g.stroke();
  });
}

// Reflections: a small room of warm panels, so steel has something to show.
export function envMap(renderer) {
  const s = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(20, 10, 20), new THREE.MeshBasicMaterial({ color: '#2a2724', side: THREE.BackSide }));
  s.add(room);
  const panel = (c, x, y, z, w, h, ry = 0, rx = 0) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })); m.position.set(x, y, z); m.rotation.set(rx, ry, 0); s.add(m); };
  panel(new THREE.Color('#ffb070').multiplyScalar(3), -9.8, 3, 0, 14, 3, Math.PI / 2);
  panel(new THREE.Color('#ffd9a0').multiplyScalar(1.4), 0, 4.9, 0, 6, 6, 0, Math.PI / 2);
  panel(new THREE.Color('#7f98a8'), 9.8, 2, 0, 16, 5, -Math.PI / 2);
  panel(new THREE.Color('#ff7a2a').multiplyScalar(2), 6, -4, -9.8, 6, 2);
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0.04);
  pm.dispose();
  return rt.texture;
}

// A slanted shaft of evening light from a high window.
export function lightShaft(w, h, len, color = '#ffc58a', strength = 0.08) {
  const geo = new THREE.BoxGeometry(w, h, len); geo.translate(0, 0, -len / 2);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uC: { value: new THREE.Color(color) }, uK: { value: strength }, uLen: { value: len }, uTime: shared.uTime, uOn: { value: 1 } },
    vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position; vN = normalize(normalMatrix*normal); vec4 mv = modelViewMatrix*vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 uC; uniform float uK, uLen, uTime, uOn; varying vec3 vP; varying vec3 vN; varying vec3 vV;
      void main(){
        float along = clamp(-vP.z / uLen, 0.0, 1.0);
        float a = smoothstep(0.0, 0.08, along) * (1.0 - along) * (1.0 - along);
        float edge = pow(abs(dot(vN, vV)), 1.5);
        float dust = 0.75 + 0.25 * sin(vP.z * 0.7 + uTime * 0.4) * sin(vP.x * 1.3 - uTime * 0.3);
        gl_FragColor = vec4(uC * a * edge * dust * uK * uOn, 1.0);
      }`,
  });
  return new THREE.Mesh(geo, mat);
}

// Soft pool of light on the floor (cheaper than a real light, and it can't leak through walls).
export function lightPool(r, color = '#ffb35c', strength = 0.55) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2), new THREE.MeshBasicMaterial({ map: glowTexture(), color: new THREE.Color(color).multiplyScalar(strength), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 1, fog: true }));
  m.rotation.x = -Math.PI / 2; m.renderOrder = 2;
  return m;
}

// Sodium work lamp hanging on a rod: a shade, a bulb that glows when powered.
export function workLamp() {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: '#2c2f30', roughness: 0.5, metalness: 0.7 });
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 3, 6), steel); rod.position.y = 1.5; g.add(rod);
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.42, 20, 1, true), new THREE.MeshStandardMaterial({ color: '#3d4a3f', roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide }));
  g.add(shade);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 8), new THREE.MeshBasicMaterial({ color: '#3a2a18' }));
  bulb.position.y = -0.14; g.add(bulb);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffb35c', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
  glow.scale.setScalar(3.4); glow.position.y = -0.2; g.add(glow);
  g.userData = { bulb, glow, on: 0 };
  return g;
}
export function setLamp(l, k) {
  const u = l.userData; u.on = k;
  u.bulb.material.color.set('#3a2a18').lerp(new THREE.Color('#ffd08a').multiplyScalar(4), k);
  u.glow.material.opacity = 0.75 * k;
}

// Molten metal: a slow, crusted, glowing flow.
export function moltenMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime },
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform float uTime; varying vec2 vUv; varying vec3 vW;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      void main(){
        vec2 p = vW.xz * 0.9 + vec2(0.0, uTime * 0.35);
        float c = n(p) * 0.6 + n(p * 2.3 - uTime * 0.2) * 0.4;
        float crust = smoothstep(0.52, 0.7, c);
        vec3 hot = mix(vec3(4.0, 1.3, 0.25), vec3(5.0, 2.6, 0.7), smoothstep(0.2, 0.5, c));
        vec3 col = mix(hot, vec3(0.12, 0.05, 0.03), crust * 0.85);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// A flat fan on the floor showing where a sentry is looking.
export function visionFan(radius, halfAngle) {
  const geo = new THREE.CircleGeometry(radius, 28, Math.PI / 2 - halfAngle, halfAngle * 2);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uC: { value: new THREE.Color('#ffd27a') }, uR: { value: radius }, uK: { value: 0.22 }, uTime: shared.uTime },
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uC; uniform float uR, uK, uTime; varying vec3 vP;
      void main(){
        float d = length(vP.xz) / uR;
        float a = (1.0 - d) * smoothstep(0.0, 0.06, d);
        float ring = smoothstep(0.03, 0.0, abs(fract(d * 3.0 - uTime * 0.6) - 0.5) - 0.46) * 0.6;
        float edge = smoothstep(0.985, 0.95, d) * smoothstep(0.9, 0.985, d) * 1.2;
        gl_FragColor = vec4(uC * (a + ring * (1.0 - d) + edge) * uK, 1.0);
      }`,
  });
  const m = new THREE.Mesh(geo, mat); m.renderOrder = 3;
  return m;
}

// Animated power cable: a dark line on the floor until current runs through it.
export function cableMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, uOn: { value: 0 }, uReveal: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform float uTime, uOn, uReveal; varying vec2 vUv;
      void main(){
        float pulse = smoothstep(0.75, 1.0, fract(vUv.x * 0.25 - uTime * 0.6));
        vec3 base = vec3(0.07, 0.07, 0.07);
        vec3 lit = vec3(2.2, 1.1, 0.3) * (0.35 + pulse * 1.6);
        vec3 ghost = vec3(1.6, 0.9, 0.35) * 0.55 * (0.4 + 0.6 * pulse);
        vec3 col = mix(base + ghost * uReveal, lit, uOn);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// Floor ring that sweeps out from the robot when it scans.
export function scanRing() {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uR: { value: 0 }, uK: { value: 0 } },
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform float uR, uK; varying vec3 vP;
      void main(){
        float d = length(vP.xy);
        float band = smoothstep(1.4, 0.0, uR - d) * step(d, uR);
        float trail = smoothstep(uR, 0.0, d) * 0.12;
        gl_FragColor = vec4(vec3(1.0, 0.72, 0.32) * (band + trail) * uK, 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.CircleGeometry(48, 64), mat);
  m.rotation.x = -Math.PI / 2; m.renderOrder = 4; m.visible = false;
  return m;
}

// Glowing hologram for the makers: shell-lit, scanlines, slight flicker.
export function hologram(mat) {
  mat.transparent = true; mat.depthWrite = false; mat.blending = THREE.AdditiveBlending;
  const fade = mat.userData.fade = { value: 0 };
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = shared.uTime;
    sh.uniforms.uFade = fade;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vNv;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWp = (modelMatrix * vec4(transformed,1.0)).xyz; vNv = normalize(normalMatrix * objectNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uTime, uFade; varying vec3 vWp; varying vec3 vNv;')
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        float rim = pow(max(1.0 - abs(vNv.z), 0.0), 2.0);
        float scan = 0.6 + 0.4 * sin(vWp.y * 60.0 - uTime * 4.0);
        float flick = 0.9 + 0.1 * sin(uTime * 23.0) * sin(uTime * 7.0);
        vec3 c = vec3(1.0, 0.68, 0.32) * (0.12 + rim * 1.4) * scan * flick;
        gl_FragColor = vec4(c * uFade, 1.0);`);
  };
  return mat;
}

// Map a texture by world position, so one material can cover boxes of any size without stretching.
export function worldUV(mat, scale = 0.25) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uWS = { value: scale };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        mat4 wm = modelMatrix;
        #ifdef USE_INSTANCING
          wm = modelMatrix * instanceMatrix;
        #endif
        vWp = (wm * vec4(transformed, 1.0)).xyz; vWn = normalize(mat3(wm) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uWS; varying vec3 vWp; varying vec3 vWn;')
      .replace('#include <map_fragment>', `
        vec3 an = abs(vWn);
        vec2 wuv = an.y > max(an.x, an.z) ? vWp.xz : (an.x > an.z ? vWp.zy : vWp.xy);
        diffuseColor *= texture2D(map, wuv * uWS);`);
  };
  mat.customProgramCacheKey = () => 'wuv' + scale;
  return mat;
}
