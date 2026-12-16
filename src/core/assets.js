import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const loader = new GLTFLoader();
const cache = new Map();

export function load(name) {
  if (!cache.has(name)) cache.set(name, loader.loadAsync(`assets/models/${name}.glb`));
  return cache.get(name);
}

// A fresh, independently animatable copy of a loaded model.
export async function instance(name, opts = {}) {
  const gltf = await load(name);
  const root = SkeletonUtils.clone(gltf.scene);
  const mats = new Map();
  root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = opts.shadow ?? true;
    o.receiveShadow = false;
    o.frustumCulled = !o.isSkinnedMesh;
    if (opts.smooth && !o.geometry.userData.smoothed) {
      const g = o.geometry.clone();
      g.deleteAttribute('normal');
      const m = mergeVertices(g, 1e-4);
      m.computeVertexNormals();
      m.userData.smoothed = true;
      o.geometry = m;
    }
    const list = Array.isArray(o.material) ? o.material : [o.material];
    const out = list.map(src => {
      if (mats.has(src)) return mats.get(src);
      const m = new THREE.MeshPhysicalMaterial({
        color: src.color?.clone() ?? new THREE.Color(1, 1, 1),
        map: src.map ?? null,
        roughness: opts.roughness ?? 0.55,
        metalness: opts.metalness ?? 0,
        clearcoat: opts.clearcoat ?? 0.3,
        clearcoatRoughness: 0.35,
        sheen: opts.sheen ?? 0,
        sheenColor: new THREE.Color(1, 1, 1),
        transparent: src.transparent, opacity: src.opacity, side: src.side,
      });
      m.name = src.name;
      if (opts.tint) opts.tint(m);
      if (opts.material) opts.material(m);
      mats.set(src, m);
      return m;
    });
    o.material = Array.isArray(o.material) ? out : out[0];
  });
  // normalise size and orientation
  // skinned meshes have to be measured after skinning, their raw vertices are often in another unit
  root.updateMatrixWorld(true);
  root.traverse(o => { if (o.isSkinnedMesh) { o.skeleton.update(); o.computeBoundingBox(); o.computeBoundingSphere(); } });
  const box = new THREE.Box3().setFromObject(root, true);
  const size = box.getSize(new THREE.Vector3());
  const k = (opts.length ?? 1) / Math.max(size.x, size.y, size.z);
  const pivot = new THREE.Group();
  root.scale.setScalar(k);
  const c = box.getCenter(new THREE.Vector3()).multiplyScalar(k);
  root.position.sub(c);
  if (opts.groundY !== undefined) root.position.y = -box.min.y * k + opts.groundY;
  if (opts.rotY) { const holder = new THREE.Group(); holder.rotation.y = opts.rotY; holder.add(root); pivot.add(holder); }
  else pivot.add(root);
  pivot.userData.mats = [...mats.values()];
  let mixer = null; const actions = {};
  if (gltf.animations.length) {
    mixer = new THREE.AnimationMixer(root);
    for (const clip of gltf.animations) {
      const short = clip.name.split('|').pop();
      actions[short] = mixer.clipAction(clip);
    }
  }
  return { obj: pivot, root, mixer, actions, clips: gltf.animations };
}
