import * as THREE from 'three';

// Seeded random so a world comes out the same every time.
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// 2D/3D simplex noise (Gustavson's layout).
const grad3 = [[1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],[1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],[0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]];
export function makeNoise(seed = 7) {
  const r = rng(seed), p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; }
  const perm = new Uint8Array(512), pm12 = new Uint8Array(512);
  for (let i = 0; i < 512; i++) { perm[i] = p[i & 255]; pm12[i] = perm[i] % 12; }
  const F2 = 0.5 * (Math.sqrt(3) - 1), G2 = (3 - Math.sqrt(3)) / 6;
  function n2(xin, yin) {
    let n0 = 0, n1 = 0, n2 = 0;
    const s = (xin + yin) * F2, i = Math.floor(xin + s), j = Math.floor(yin + s), t = (i + j) * G2;
    const x0 = xin - (i - t), y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0, j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let t0 = 0.5 - x0 * x0 - y0 * y0; if (t0 > 0) { const g = grad3[pm12[ii + perm[jj]]]; t0 *= t0; n0 = t0 * t0 * (g[0] * x0 + g[1] * y0); }
    let t1 = 0.5 - x1 * x1 - y1 * y1; if (t1 > 0) { const g = grad3[pm12[ii + i1 + perm[jj + j1]]]; t1 *= t1; n1 = t1 * t1 * (g[0] * x1 + g[1] * y1); }
    let t2 = 0.5 - x2 * x2 - y2 * y2; if (t2 > 0) { const g = grad3[pm12[ii + 1 + perm[jj + 1]]]; t2 *= t2; n2 = t2 * t2 * (g[0] * x2 + g[1] * y2); }
    return 70 * (n0 + n1 + n2);
  }
  function n3(x, y, z) { return (n2(x + z * 0.71, y - z * 0.37) + n2(y + 31.7, z + x * 0.53)) * 0.5; }
  function fbm(x, y, oct = 4, lac = 2, gain = 0.5) { let a = 1, f = 1, s = 0, n = 0; for (let i = 0; i < oct; i++) { s += a * n2(x * f, y * f); n += a; a *= gain; f *= lac; } return s / n; }
  return { n2, n3, fbm };
}

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = t => t * t * (3 - 2 * t);
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
export const ease = { out: t => 1 - Math.pow(1 - t, 3), io: t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2, outBack: t => 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2) };
export function dampV(v, target, k, dt) { return v.lerp(target, 1 - Math.exp(-k * dt)); }
export function angleDamp(a, b, k, dt) { let d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; return a + d * (1 - Math.exp(-k * dt)); }

// Shared uniform clock for every custom shader.
export const shared = { uTime: { value: 0 } };

// Adds a soft rim light to any standard/physical material, the stylised edge glow
// that keeps characters readable against busy backgrounds.
export function addRim(mat, color = 0xfff1d6, strength = 0.6, power = 2.6) {
  const prev = mat.onBeforeCompile;
  mat.userData.rim = { value: new THREE.Color(color).multiplyScalar(strength) };
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uRim = mat.userData.rim;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float f = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), ${power.toFixed(2)}); totalEmissiveRadiance += uRim * f; }`);
  };
  { const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|rim' + power; }
  return mat;
}

// Dissolves the parts of a surface that come right up against the camera (a trunk behind you,
// a leaf in your face) with a screen-door dither, so they never fill the view. Shadows are untouched.
export function addNearFade(mat, near = 2.2) {
  // near is metres, or a { value } the level moves each frame (say, to just short of the player)
  const u = typeof near === 'number' ? { value: near } : near;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uNearFade = u;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNearFade;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      { float nd = length(vViewPosition), nk = smoothstep(uNearFade * 0.72, uNearFade, nd);
        if (nk < 1.0) { vec2 q = floor(mod(gl_FragCoord.xy, 4.0)); float b = mod(q.x * 4.0 + q.y * 11.0 + q.x * q.y * 3.0, 16.0) / 16.0; if (b + 0.03 > nk) discard; } }`);
  };
  { const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|near'; }
  return mat;
}

// Projects animated sunlight caustics onto surfaces that face up.
export function addCaustics(mat, opts = {}) {
  const prev = mat.onBeforeCompile;
  const strength = opts.strength ?? 0.6, scale = opts.scale ?? 0.32, surface = opts.surface ?? 40, maxY = opts.maxY;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uTime = shared.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWNorm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vec4 wp4 = modelMatrix * vec4(transformed,1.0);\n#ifdef USE_INSTANCING\n wp4 = modelMatrix * instanceMatrix * vec4(transformed,1.0);\n vWNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);\n#else\n vWNorm = normalize(mat3(modelMatrix) * objectNormal);\n#endif\n vWPos = wp4.xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; varying vec3 vWPos; varying vec3 vWNorm;
        float cau(vec2 p, float t){
          vec2 i = p; float c = 1.0; float inten = 0.0045;
          for (int n = 0; n < 4; n++) {
            float tt = t * (1.0 - (3.5 / float(n + 1)));
            i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
            c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
          }
          c /= 4.0; c = 1.17 - pow(max(c, 0.0), 1.4);
          return min(pow(abs(c), 8.0), 1.4);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float up = clamp(vWNorm.y * 0.8 + 0.2, 0.0, 1.0);
          float depthFade = clamp(1.0 - (${surface.toFixed(1)} - vWPos.y) / 90.0, 0.15, 1.0);
          vec2 cp = vWPos.xz * ${scale.toFixed(3)};
          float c = cau(cp, uTime * 0.55) ;
          float c2 = cau(cp * 1.31 + 3.7, uTime * 0.47);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(0.75, 0.95, 1.0) * (c * 0.7 + c2 * 0.5) * up * depthFade * ${strength.toFixed(2)}${maxY === undefined ? '' : ` * smoothstep(${maxY.toFixed(2)}, ${(maxY - 0.4).toFixed(2)}, vWPos.y)`}; }`);
  };
  { const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|cau' + strength + scale + (maxY ?? ''); }
  return mat;
}

// Breaks up big flat ground with world-space mottling, grit and small stones, so a coarse
// vertex-coloured terrain still has something to look at up close. Fades out with distance.
export function addGroundDetail(mat, opts = {}) {
  const prev = mat.onBeforeCompile;
  const strength = opts.strength ?? 0.22, stones = opts.stones ?? 0.5, scale = opts.scale ?? 1;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGPos; varying float vGUp;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vGPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vGUp = normalize(mat3(modelMatrix) * objectNormal).y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vGPos; varying float vGUp;
        float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float gNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { vec2 gp = vGPos.xz * ${scale.toFixed(3)};
          float dist = length(vViewPosition), near = 1.0 - smoothstep(18.0, 55.0, dist);
          float m = gNoise(gp * 0.35) * 0.55 + gNoise(gp * 1.1 + 7.3) * 0.45;
          float grit = gNoise(gp * 7.0 + 2.1) - 0.5;
          float up = smoothstep(0.55, 0.9, vGUp);
          // small stones: cells with a dark speck and a lit top edge
          vec2 cell = floor(gp * 2.2), fc = fract(gp * 2.2) - 0.5;
          float pick = step(1.0 - ${stones.toFixed(2)} * 0.35, gHash(cell + 4.0));
          vec2 off = vec2(gHash(cell + 1.7), gHash(cell + 9.1)) - 0.5;
          float rr = 0.05 + pow(gHash(cell + 3.3), 2.0) * 0.2;
          float st = pick * (1.0 - smoothstep(rr * 0.7, rr, length(fc - off * 0.5))) * up * near;
          diffuseColor.rgb *= 1.0 + (m - 0.5) * ${(2 * strength).toFixed(3)} + grit * ${(0.5 * strength).toFixed(3)} * near;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * (gHash(cell + 6.2) > 0.6 ? 1.14 : 0.74), st); }`);
  };
  { const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|gd' + strength + stones + scale; }
  return mat;
}

// Wind or current sway for plants, driven by height within the mesh.
export function addSway(mat, amp = 0.4, freq = 1.2, heightScale = 1) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uTime = shared.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        { float h = max(position.y, 0.0) * ${heightScale.toFixed(3)};
          vec3 ip = vec3(0.0);
          #ifdef USE_INSTANCING
            ip = instanceMatrix[3].xyz;
          #endif
          float ph = ip.x * 0.37 + ip.z * 0.23;
          transformed.x += sin(uTime * ${freq.toFixed(2)} + ph + h * 0.9) * ${amp.toFixed(3)} * h * h * 0.12;
          transformed.z += cos(uTime * ${(freq * 0.8).toFixed(2)} + ph * 1.3 + h * 0.7) * ${amp.toFixed(3)} * h * h * 0.09; }`);
  };
  { const pk = mat.customProgramCacheKey.bind(mat); mat.customProgramCacheKey = () => pk() + '|sway' + amp + freq + heightScale; }
  return mat;
}

// Both caustics and rim on one material need their hooks chained; these helpers chain.
export function soft(geo) { geo.computeVertexNormals(); return geo; }

// A radial gradient sprite texture for glows and particles.
let _glow;
export function glowTexture() {
  if (_glow) return _glow;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,255,255,.65)'); gr.addColorStop(0.45, 'rgba(255,255,255,.14)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  _glow = new THREE.CanvasTexture(c); _glow.colorSpace = THREE.SRGBColorSpace;
  return _glow;
}

export function fmtTime(s) { s = Math.max(0, s | 0); return String((s / 60) | 0).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
