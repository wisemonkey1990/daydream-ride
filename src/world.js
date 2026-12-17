import * as THREE from 'three';
import { rng, toon, basic, glowSprite, lerp, gradient, patchRim, brushTexture } from './util.js';
import { BIOMES, blendAt, paramsAt, makeParams } from './biomes.js';

export const CHUNK = 40;
export const LANE = 2.0;
export const ROAD_HALF = 3.3;

// 道路中线的横向偏移（蜿蜒）
export const roadX = (d) => 14 * Math.sin(d * 0.0045) + 6 * Math.sin(d * 0.011 + 1.3);
export const roadDX = (d) => 14 * 0.0045 * Math.cos(d * 0.0045) + 6 * 0.011 * Math.cos(d * 0.011 + 1.3);
export const yawAt = (d) => -Math.atan(roadDX(d));

/* ---------- 实例化装饰 ---------- */
const G = {};
function geos() {
  if (G.cyl) return G;
  G.cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 10).translate(0, 0.5, 0);
  G.box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  G.sph = new THREE.SphereGeometry(0.5, 12, 10).translate(0, 0.5, 0);
  G.cone = new THREE.ConeGeometry(0.5, 1, 10).translate(0, 0.5, 0);
  G.pyr = new THREE.ConeGeometry(0.7071, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0);
  return G;
}
const instMats = {};
function instMat(basicMat) {
  const k = basicMat ? 'b' : 't';
  if (!instMats[k]) instMats[k] = basicMat ? new THREE.MeshBasicMaterial({ color: 0xffffff }) : patchRim(new THREE.MeshToonMaterial({ color: 0xffffff, map: brushTexture(), gradientMap: gradient() }), 0.22);
  return instMats[k];
}

const instOutlineMat = new THREE.MeshBasicMaterial({ color: 0x1d1428, side: THREE.BackSide });
instOutlineMat.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader.replace(
    '#include <project_vertex>',
    `#include <project_vertex>
     vec3 nn = normalize(normalMatrix * mat3(instanceMatrix) * normal);
     float fo = 1.0 - smoothstep(26.0, 115.0, gl_Position.w);
     gl_Position.xy += normalize(nn.xy + 1e-5) * 0.0042 * fo * gl_Position.w;`
  );
};

class Inst {
  constructor() {
    this.map = new Map();
  }
  // kind: cyl/box/sph/cone/pyr，后缀 B 表示发光(无光照)
  put(kind, x, y, z, sx, sy, sz, color, ry = 0, rx = 0, rz = 0) {
    if (!this.map.has(kind)) this.map.set(kind, []);
    this.map.get(kind).push([x, y, z, sx, sy, sz, color, ry, rx, rz]);
  }
  build(group) {
    const g = geos();
    const dummy = new THREE.Object3D();
    dummy.rotation.order = 'YXZ';
    const col = new THREE.Color();
    for (const [kind, list] of this.map) {
      const isB = kind.endsWith('B');
      const mesh = new THREE.InstancedMesh(g[isB ? kind.slice(0, -1) : kind], instMat(isB), list.length);
      list.forEach((a, i) => {
        dummy.position.set(a[0], a[1], a[2]);
        dummy.scale.set(a[3], a[4], a[5]);
        dummy.rotation.set(a[8], a[7], a[9]);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, col.set(a[6]));
        if (isB) col.multiplyScalar(1.6);
        if (isB) mesh.setColorAt(i, col);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.frustumCulled = false;
      mesh.castShadow = !isB;
      mesh.receiveShadow = !isB;
      group.add(mesh);
      if (!isB && list.length) {
        const ol = new THREE.InstancedMesh(g[kind], instOutlineMat, list.length);
        ol.instanceMatrix = mesh.instanceMatrix;
        ol.frustumCulled = false;
        group.add(ol);
      }
    }
  }
}

/* ---------- 程序化纹理 ---------- */
function blotchTexture(seed, base, spread, n, rmin, rmax) {
  const r = rng(seed);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = `rgb(${base},${base},${base})`;
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < n; i++) {
    const x = r() * 256, y = r() * 256, rad = rmin + r() * (rmax - rmin);
    const v = Math.round(base + (r() - 0.5) * 2 * spread);
    for (const ox of [-256, 0, 256])
      for (const oy of [-256, 0, 256]) {
        const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
        gr.addColorStop(0, `rgba(${v},${v},${v},0.5)`);
        gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
        g.fillStyle = gr;
        g.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
      }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const groundTex = blotchTexture(11, 232, 26, 260, 6, 26);
const roadTex = blotchTexture(23, 238, 14, 180, 3, 12);

/* ---------- 路面/地面条带 ---------- */
function ribbon(d0, d1, offsets, y, colorFn, material, step = 4, uvScale = 0) {
  const n = Math.ceil((d1 - d0) / step);
  const m = offsets.length;
  const pos = [], col = [], nor = [], idx = [], uvs = [];
  const tmp = new THREE.Color();
  for (let i = 0; i <= n; i++) {
    const d = d0 + ((d1 - d0) * i) / n;
    const cx = roadX(d);
    for (let j = 0; j < m; j++) {
      pos.push(cx + offsets[j], y, -d);
      colorFn(d, offsets[j], tmp);
      col.push(tmp.r, tmp.g, tmp.b);
      nor.push(0, 1, 0);
      uvs.push((cx + offsets[j]) * uvScale, d * uvScale);
    }
  }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m - 1; j++) {
      const a = i * m + j, b = a + 1, c = a + m, e = c + 1;
      idx.push(a, b, c, b, e, c);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  return mesh;
}
export const groundMat = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, map: groundTex, gradientMap: gradient() });
export const roadMat = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, map: roadTex, gradientMap: gradient(), emissive: 0x000000 });
const edgeMat = new THREE.MeshBasicMaterial({ vertexColors: true });

/* ---------- 可复用的小模型 ---------- */
const sphGeo = new THREE.SphereGeometry(0.5, 14, 10);
const orbGeo = new THREE.SphereGeometry(0.22, 12, 10);
const orbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd45a).multiplyScalar(1.7) });
const wingGeo = new THREE.PlaneGeometry(0.8, 0.62).rotateX(-Math.PI / 2).translate(0.4, 0, 0);
const cylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const coneGeo = new THREE.ConeGeometry(0.5, 1, 10);

export function makeOrb() {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(orbGeo, orbMat));
  g.add(glowSprite(0xffc23a, 1.3, 0.8));
  g.userData.y = 0.95;
  return g;
}

export function makeButterfly() {
  const g = new THREE.Group();
  const wm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x4cc9ff).multiplyScalar(1.6), side: THREE.DoubleSide });
  const l = new THREE.Mesh(wingGeo, wm);
  const r = new THREE.Mesh(wingGeo, wm);
  r.scale.x = -1;
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 5).rotateX(Math.PI / 2), basic(0x113355));
  g.add(l, r, body, glowSprite(0x6fe3ff, 1.8, 0.9));
  g.userData = { l, r, y: 1.5 };
  return g;
}

/** 障碍物：高度约 1.1，贴地 */
export function makeObstacle(biome) {
  const g = new THREE.Group();
  g.userData.h = 1.15;
  if (biome === 0) {
    // 花盆矮墙
    const b = new THREE.Mesh(boxGeo, toon(0xc8553d));
    b.scale.set(1.6, 0.8, 0.9);
    b.position.y = 0.4;
    const bush = new THREE.Mesh(sphGeo, toon(0x3f9e3a));
    bush.scale.set(1.5, 0.9, 0.9);
    bush.position.y = 1.0;
    g.add(b, bush);
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(sphGeo, toon([0xff6b8b, 0xffd23f, 0xffffff, 0xff9f43][i]));
      f.scale.setScalar(0.28);
      f.position.set(-0.5 + i * 0.33, 1.3, 0.1);
      g.add(f);
    }
  } else if (biome === 1) {
    // 水母
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.7, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9ad5).multiplyScalar(1.8), transparent: true, opacity: 0.85 })
    );
    dome.position.y = 0.7;
    g.add(dome, glowSprite(0xff7ac8, 2.2, 0.55));
    g.children[1].position.y = 0.9;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const t = new THREE.Mesh(cylGeo, basic(0xffc2e8));
      t.scale.set(0.05, 0.9, 0.05);
      t.position.set(Math.cos(a) * 0.4, 0.3, Math.sin(a) * 0.4);
      g.add(t);
    }
    g.userData.bob = true;
  } else if (biome === 2) {
    // 乌云团
    const m = toon(0x9d8fc9);
    [[0, 0.55, 0, 1.2], [-0.7, 0.4, 0.1, 0.9], [0.7, 0.4, -0.1, 0.95], [0.1, 0.95, 0, 0.85]].forEach(([x, y, z, s]) => {
      const c = new THREE.Mesh(sphGeo, m);
      c.scale.setScalar(s);
      c.position.set(x, y, z);
      g.add(c);
    });
  } else if (biome === 3) {
    // 冰晶
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7fe6ff).multiplyScalar(2.0) });
    [[0, 1.2, 0.45], [-0.5, 0.8, 0.32], [0.5, 0.9, 0.34]].forEach(([x, h, w], i) => {
      const c = new THREE.Mesh(coneGeo, m);
      c.scale.set(w * 1.6, h, w * 1.6);
      c.position.set(x, h / 2, 0);
      c.rotation.z = (i - 1) * 0.15;
      g.add(c);
    });
    g.add(glowSprite(0x5fd7ff, 2.4, 0.5));
    g.children[3].position.y = 0.6;
  } else {
    // 酒桶堆
    const wood = toon(0x8a4b2d);
    const band = toon(0x2f2a2a);
    [[-0.45, 0], [0.45, 0]].forEach(([x]) => {
      const b = new THREE.Mesh(cylGeo, wood);
      b.scale.set(0.8, 1.0, 0.8);
      b.position.set(x, 0.5, 0);
      const r1 = new THREE.Mesh(cylGeo, band);
      r1.scale.set(0.84, 0.08, 0.84);
      r1.position.set(x, 0.25, 0);
      const r2 = r1.clone();
      r2.position.y = 0.78;
      g.add(b, r1, r2);
    });
    const top = new THREE.Mesh(cylGeo, toon(0xb4643c));
    top.scale.set(0.8, 0.8, 0.8);
    top.position.set(0, 1.0, 0);
    top.rotation.z = Math.PI / 2;
    g.add(top);
  }
  return g;
}

/* ---------- 主题区装饰 ---------- */
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const sgn = (r) => (r() < 0.5 ? -1 : 1);

function torii(I, d, scale = 1) {
  const cx = roadX(d), yaw = yawAt(d);
  const lx = Math.cos(yaw), lz = -Math.sin(yaw);
  const red = '#c8321e', dark = '#2a1a1a';
  const half = 4.9 * scale;
  for (const s of [-1, 1]) {
    I.put('cyl', cx + lx * half * s, 0, -d + lz * half * s, 0.55 * scale, 7 * scale, 0.55 * scale, red);
  }
  I.put('box', cx - lx * 0.0 - 0, 6.9 * scale, -d, 13.4 * scale, 0.5 * scale, 1.2 * scale, dark, yaw);
  I.put('box', cx, 7.4 * scale, -d, 14.6 * scale, 0.35 * scale, 1.5 * scale, red, yaw);
  I.put('box', cx, 5.7 * scale, -d, 10.6 * scale, 0.35 * scale, 0.5 * scale, red, yaw);
  I.put('box', cx, 6.2 * scale, -d, 0.8 * scale, 0.7 * scale, 0.4 * scale, dark, yaw);
}

const decor = [
  // 0 夏日田园
  (I, r, d0, m) => {
    for (let p = 0; p < 4; p++) {
      const dc = d0 + r() * CHUNK, oc = sgn(r) * (5 + r() * 10);
      for (let k = 0; k < 7; k++) {
        const d = dc + (r() - 0.5) * 7, off = oc + (r() - 0.5) * 4.5;
        const h = 1.2 + r() * 0.8, x = roadX(d) + off;
        I.put('cyl', x, 0, -d, 0.07, h, 0.07, '#3f8f2f');
        I.put('cyl', x, h - 0.04, -d + 0.05, 0.6, 0.09, 0.6, pick(r, ['#ffd21f', '#ffc400', '#ffdc3a']), 0, 1.15);
        I.put('cyl', x, h - 0.05, -d + 0.1, 0.28, 0.12, 0.28, '#5a3418', 0, 1.15);
        for (let j = 0; j < 12; j++) {
          const bj = (j / 12) * Math.PI * 2, e2y = -0.913, e2z = 0.408;
          I.put('sph', x + Math.cos(bj) * 0.31, h - 0.11 + Math.sin(bj) * 0.31 * e2y, -d + 0.05 + Math.sin(bj) * 0.31 * e2z, 0.17, 0.09, 0.3, j % 2 ? '#ffd21f' : '#ffb800', 0, 1.15, bj);
        }
      }
    }
    for (let k = 0; k < 4; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (8 + r() * 24), x = roadX(d) + off;
      const s = 0.8 + r() * 0.8, blossom = r() < 0.22;
      const greens = blossom ? ['#f6a8c4', '#ff9fbd', '#ffc2d6', '#ee8fb0'] : ['#2f8f3a', '#3f9e3a', '#4fb046', '#5cc04a', '#79d058'];
      I.put('cone', x, 0, -d, 0.75 * s, 3.2 * s, 0.75 * s, '#6b4226', r() * 3, 0, (r() - 0.5) * 0.08);
      I.put('cone', x + 0.3 * s, 1.6 * s, -d, 0.22 * s, 1.1 * s, 0.22 * s, '#6b4226', 0, 0, -0.9);
      const nb = 7;
      for (let q = 0; q < nb; q++) {
        const ang = (q / nb) * Math.PI * 2 + r(), rr = 0.9 * s * (q === 0 ? 0 : 1), hy = (2.1 + (q % 3) * 0.55 + (q === 0 ? 0.9 : 0)) * s;
        const sz = (2.5 + r() * 0.9) * s;
        const col = hy > 3 * s ? greens[Math.min(greens.length - 1, 3 + (q % 2))] : greens[q % 3];
        I.put('sph', x + Math.cos(ang) * rr, hy - sz * 0.3, -d + Math.sin(ang) * rr, sz, sz * 0.85, sz, col);
      }
      if (blossom) for (let q = 0; q < 8; q++) I.put('sph', x + (r() - 0.5) * 7 * s, r() * 0.08, -d + (r() - 0.5) * 7 * s, 0.35, 0.05, 0.35, '#ffd0e0');
    }
    for (let k = 0; k < 6; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (5.4 + r() * 12), x = roadX(d) + off, bs = 0.7 + r() * 0.9;
      for (let q = 0; q < 3; q++) I.put('sph', x + (q - 1) * 0.55 * bs, 0, -d + (r() - 0.5) * 0.4, 1.1 * bs, 0.85 * bs, 1.0 * bs, pick(r, ['#3a9a3a', '#4fb046', '#2f8a3a']));
      if (r() < 0.5) for (let q = 0; q < 4; q++) I.put('sph', x + (r() - 0.5) * 1.4 * bs, 0.5 * bs + r() * 0.4, -d - 0.45 * bs, 0.2, 0.2, 0.2, pick(r, ['#ff6b8b', '#ffffff', '#ffd23f']));
    }
    for (let d = d0; d < d0 + CHUNK; d += 4) {
      const x = roadX(d), yaw = yawAt(d);
      for (const s of [-1, 1]) {
        if (s > 0 && ((d / 4) | 0) % 5 === 0) continue;
        I.put('box', x + s * 5.4, 0, -d, 0.12, 0.95, 0.12, '#a87a4f');
        I.put('box', x + s * 5.4, 0.62, -d - 2, 0.06, 0.1, 4.1, '#c49a6c', yaw);
      }
    }
    for (let k = 0; k < 7; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (4.6 + r() * 3), x = roadX(d) + off;
      I.put('sph', x, 0, -d, 0.35, 0.3, 0.35, pick(r, ['#ff6b8b', '#ffffff', '#ffb02e', '#b46bff']));
    }
    if (r() < 0.4) {
      const s = sgn(r), d = d0 + r() * CHUNK, x = roadX(d) + s * (15 + r() * 8), yaw = yawAt(d);
      I.put('box', x, 0, -d, 5, 3, 5, '#f4e9d4', yaw);
      I.put('pyr', x, 3, -d, 6.8, 2.2, 6.8, '#c9503a', yaw);
      I.put('box', x, 0, -d + 2.5, 1, 1.8, 0.1, '#6b4a30', yaw);
    }
    if (r() < 0.16) {
      const s = sgn(r), d = d0 + r() * CHUNK, x = roadX(d) + s * (20 + r() * 8);
      I.put('cone', x, 0, -d, 4, 7, 4, '#f7f0e2');
      I.put('cone', x, 7, -d, 4.6, 1.8, 4.6, '#c9503a');
      for (let b = 0; b < 4; b++) I.put('box', x, 7.2, -d + 2.2, 0.4, 5.2, 0.1, '#ffffff', 0, 0, (b * Math.PI) / 2 + 0.4);
    }
    for (let k = 0; k < 170; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (3.8 + Math.pow(r(), 1.5) * 16), x = roadX(d) + off;
      const h = 0.35 + r() * 0.55;
      I.put('cone', x, 0, -d, 0.22, h, 0.22, pick(r, ['#8fd86a', '#6fc255', '#a6e27a', '#5aae48']), r() * 3, 0, (r() - 0.5) * 0.4);
    }
    const dh = d0 + r() * CHUNK;
    I.put('sph', roadX(dh) + sgn(r) * (70 + r() * 50), -8, -dh, 70, 26, 60, pick(r, ['#7bc56a', '#6bb85d', '#89cf74']));
  },
  // 1 水下
  (I, r, d0, m, chunk) => {
    for (let k = 0; k < 9; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (5.5 + r() * 24), x = roadX(d) + off;
      const h = 1.5 + r() * 5, pad = 1.4 + r() * 1.3;
      I.put('cyl', x, 0, -d, 0.1, h, 0.1, '#3d9b5b');
      I.put('cyl', x, h, -d, pad, 0.09, pad, '#3fae5a');
      if (r() < 0.6) {
        const c = pick(r, ['#ff7fb8', '#ff9ccb', '#ffb3d6']);
        I.put('cone', x, h + 0.05, -d, 0.8, 0.9, 0.8, c);
        I.put('cone', x + 0.25, h + 0.05, -d, 0.6, 0.7, 0.6, c, 0, 0, -0.5);
        I.put('cone', x - 0.25, h + 0.05, -d, 0.6, 0.7, 0.6, c, 0, 0, 0.5);
      }
    }
    for (let k = 0; k < 10; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (5 + r() * 28), x = roadX(d) + off;
      I.put('cyl', x, 0, -d, 0.28, 3 + r() * 5, 0.28, pick(r, ['#2f8f5a', '#3aa56a', '#2a7d55']), 0, 0, (r() - 0.5) * 0.3);
    }
    for (let k = 0; k < 5; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (6 + r() * 25), x = roadX(d) + off;
      const s = 1 + r() * 2.2;
      I.put('sph', x, 0, -d, s * 1.3, s, s, pick(r, ['#6fa6a6', '#5b9494', '#7fb8b0']));
      if (r() < 0.5) I.put('cone', x + s, 0, -d, 0.7, 1.4 + r(), 0.7, pick(r, ['#ff8a6b', '#ff6b8b']));
    }
    for (let k = 0; k < 6; k++) {
      const d = d0 + r() * CHUNK, s = sgn(r), off = s * (6 + r() * 20);
      chunk.movers.push(makeSmallFish(roadX(d) + off, 1.2 + r() * 5, -d, r() * 6, r));
      chunk.group.add(chunk.movers[chunk.movers.length - 1].obj);
    }
    const dh = d0 + r() * CHUNK;
    I.put('sph', roadX(dh) + sgn(r) * (60 + r() * 40), -6, -dh, 50, 20, 40, '#1b9a9c');
  },
  // 2 云上
  (I, r, d0, m, chunk) => {
    for (let k = 0; k < 2; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (14 + r() * 34), x = roadX(d) + off;
      const y = 1 + r() * 14, w = 5 + r() * 7;
      I.put('cone', x, y, -d, w, w * 0.9, w, pick(r, ['#8c7c92', '#7e6f86', '#9a8aa0']), 0, Math.PI);
      I.put('cyl', x, y, -d, w, 0.5, w, pick(r, ['#8fd36e', '#7ccb62']));
      if (r() < 0.8) {
        I.put('cyl', x, y + 0.5, -d, 0.35, 1.6, 0.35, '#7a4a2a');
        I.put('sph', x, y + 1.5, -d, 2.2, 2.0, 2.2, pick(r, ['#ffb7d5', '#ff9ec8', '#4bab3d']));
      }
      if (r() < 0.3) {
        I.put('box', x + w * 0.2, y + 0.5, -d, 2.2, 1.4, 2.2, '#f7efe1');
        I.put('pyr', x + w * 0.2, y + 1.9, -d, 3.0, 1.2, 3.0, '#e0584a');
      }
    }
    for (let k = 0; k < 7; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (8 + r() * 55), x = roadX(d) + off;
      const s = 4 + r() * 8, y = -8 + r() * 9;
      I.put('sph', x, y, -d, s * 1.6, s * 0.7, s, pick(r, ['#ffffff', '#fff4fa', '#ffe9f5']));
      I.put('sph', x + s * 0.6, y + 0.3, -d + 1, s, s * 0.6, s * 0.8, '#ffffff');
    }
    for (let k = 0; k < 5; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (5 + r() * 7), x = roadX(d) + off;
      I.put('sph', x, 0, -d, 2.2, 0.8, 1.8, '#ffffff');
    }
    if (r() < 0.25) {
      const s = sgn(r), d = d0 + r() * CHUNK, x = roadX(d) + s * (18 + r() * 14), y = 6 + r() * 6;
      I.put('sph', x, y, -d, 3.4, 4, 3.4, pick(r, ['#ff6b6b', '#ffa94d', '#74c0fc']));
      I.put('box', x, y - 1.4, -d, 1, 0.8, 1, '#8a5a35');
    }
  },
  // 3 星夜湖
  (I, r, d0, m, chunk) => {
    for (let d = d0; d < d0 + CHUNK; d += 8) {
      const x = roadX(d), yaw = yawAt(d);
      for (const s of [-1, 1]) {
        I.put('cyl', x + s * 4.4, 0, -d, 0.18, 2.4, 0.18, '#1e2650');
        I.put('sphB', x + s * 4.4, 2.3, -d, 0.55, 0.65, 0.55, '#ffd27a');
        I.put('box', x + s * 4.4, 0.95, -d - 4, 0.08, 0.1, 8, '#3a4690', yaw);
      }
    }
    for (let k = 0; k < 12; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (6 + r() * 36), x = roadX(d) + off;
      I.put('boxB', x, 0.05, -d, 0.7, 0.5, 0.7, pick(r, ['#ffb35a', '#ff8f6b', '#ffd27a']), r() * 3);
    }
    for (let k = 0; k < 3; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (10 + r() * 40), x = roadX(d) + off;
      const s = 1.5 + r() * 3;
      I.put('sph', x, -0.6, -d, s * 1.6, s * 0.8, s, '#0a1238');
    }
    const dh = d0 + r() * CHUNK;
    I.put('cone', roadX(dh) + sgn(r) * (90 + r() * 70), -6, -dh, 90, 55 + r() * 30, 90, '#0b1445');
    if (Math.floor(d0 / CHUNK) % 5 === 0) torii(I, d0 + 20);
  },
  // 4 灯笼街
  (I, r, d0, m, chunk) => {
    const wall = ['#9a5f58', '#8a566a', '#7c5a7e', '#a8705a', '#8f6a52'];
    for (const s of [-1, 1]) {
      for (let k = 0; k < 2; k++) {
        const d = d0 + k * 20 + 10, x = roadX(d), yaw = yawAt(d);
        const lx = Math.cos(yaw), lz = -Math.sin(yaw);
        const w = 9, off = (o) => x + lx * s * o, offz = (o) => -d + lz * s * o;
        const tall = r() < 0.55, wc = pick(r, wall);
        const h1 = 3.5, h2 = tall ? 3.1 : 0;
        I.put('box', off(5.4 + w / 2), 0, offz(5.4 + w / 2), w, h1, 17, wc, yaw);
        // 木柱与腰线
        for (let q = 0; q < 6; q++) {
          const dd = d - 7.5 + q * 3, xx = roadX(dd) + lx * s * 5.36, zz = -dd + lz * s * 5.36;
          I.put('box', xx, 0, zz, 0.28, h1, 0.28, '#2d1c1e', yaw);
          if (tall) I.put('box', xx, h1 + 0.2, zz, 0.22, h2, 0.22, '#2d1c1e', yaw);
        }
        // 下层挑檐
        I.put('box', off(5.4 + w / 2 - 0.2), h1, offz(5.4 + w / 2 - 0.2), w + 2.2, 0.26, 18.4, '#2b1f2b', yaw);
        I.put('box', off(5.4 - 0.4), h1 + 0.2, offz(5.4 - 0.4), 0.8, 0.12, 18.6, '#3b2a38', yaw);
        let topY = h1 + 0.26;
        if (tall) {
          I.put('box', off(5.4 + w / 2 + 0.7), topY, offz(5.4 + w / 2 + 0.7), w - 1.4, h2, 15.6, pick(r, wall), yaw);
          I.put('box', off(5.4 + w / 2 + 0.2), topY + h2, offz(5.4 + w / 2 + 0.2), w, 0.24, 17.2, '#2b1f2b', yaw);
          topY += h2 + 0.24;
          // 阳台栏杆
          for (let q = 0; q < 9; q++) {
            const dd = d - 7.2 + q * 1.8, xx = roadX(dd) + lx * s * 5.1, zz = -dd + lz * s * 5.1;
            I.put('box', xx, h1 + 0.3, zz, 0.07, 0.8, 0.07, '#2d1c1e', yaw);
          }
          I.put('box', off(5.1), h1 + 1.0, offz(5.1), 0.1, 0.08, 16.2, '#2d1c1e', yaw);
        }
        // 瓦屋顶（四坡）+ 屋脊
        I.put('pyr', off(5.4 + w / 2 + 0.4), topY, offz(5.4 + w / 2 + 0.4), w + 3.4, 2.6, 20.4, pick(r, ['#2a2433', '#33283a', '#2c2a40']), yaw);
        I.put('box', off(5.4 + w / 2 + 0.4), topY + 2.55, offz(5.4 + w / 2 + 0.4), 0.5, 0.22, 12, '#463650', yaw);
        // 格子窗（发光）+ 竖棂
        for (let q = 0; q < 3; q++) {
          const dd = d - 5.2 + q * 5.2, xx = roadX(dd) + lx * s * 5.34, zz = -dd + lz * s * 5.34;
          const glow = r() < 0.9 ? '#ffb84a' : '#ffe08a';
          I.put('boxB', xx, 0.8, zz, 0.1, 1.6, 2.4, glow, yaw);
          for (let b = -1; b <= 1; b++) I.put('box', xx + lx * s * -0.04, 0.8, zz + b * 0.8, 0.06, 1.6, 0.06, '#2d1c1e', yaw);
          if (tall) {
            I.put('boxB', xx, h1 + 0.6, zz, 0.1, 1.5, 2.2, glow, yaw);
            for (let b = -1; b <= 1; b++) I.put('box', xx + lx * s * -0.04, h1 + 0.6, zz + b * 0.75, 0.06, 1.5, 0.06, '#2d1c1e', yaw);
          }
        }
        // 屋檐灯笼
        for (let q = 0; q < 5; q++) {
          const dd = d - 7 + q * 3.5, xx = roadX(dd) + lx * s * 4.9, zz = -dd + lz * s * 4.9;
          I.put('sphB', xx, h1 - 0.85, zz, 0.55, 0.7, 0.55, q % 2 ? '#ff5a3c' : '#ffb347');
        }
      }
    }
    for (let d = d0 + 2.5; d < d0 + CHUNK; d += 5) {
      const x = roadX(d);
      for (const s of [-1, 1]) {
        I.put('cyl', x + s * 4.6, 5.1, -d, 0.02, 0.5, 0.02, '#2a1a1a');
        I.put('sphB', x + s * 4.6, 4.5, -d, 0.75, 0.9, 0.75, ((d / 5) | 0) % 2 ? '#ff4b3a' : '#ff8a3a');
      }
    }
    for (let d = d0 + 5; d < d0 + CHUNK; d += 14) {
      const x = roadX(d);
      for (const s of [-1, 1]) {
        I.put('cyl', x + s * 3.9, 0, -d, 0.16, 1.6, 0.16, '#2a1a1a');
        I.put('sphB', x + s * 3.9, 1.5, -d, 0.5, 0.55, 0.5, '#ffd27a');
      }
    }
    for (let d = d0 + 6; d < d0 + CHUNK; d += 13) {
      const x = roadX(d), yaw = yawAt(d), lx = Math.cos(yaw), lz = -Math.sin(yaw);
      for (let q = 0; q <= 8; q++) {
        const t = q / 8, off = -4.6 + t * 9.2, y = 5.3 - 0.9 * Math.sin(Math.PI * t);
        I.put('sphB', x + lx * off, y - 0.35, -d + lz * off, 0.34, 0.42, 0.34, (q + ((d / 13) | 0)) % 2 ? '#ff5a3c' : '#ffb347');
      }
    }
    if (Math.floor(d0 / CHUNK) % 6 === 0) torii(I, d0 + 8, 0.9);
    const dh = d0 + r() * CHUNK;
    I.put('sph', roadX(dh) + sgn(r) * (90 + r() * 40), -10, -dh, 80, 30, 50, '#8a5a78');
  }
];


/* ---------- 各主题区的追加细节（与田园同级的密度） ---------- */
const extras = [
  null,
  // 1 水下：珊瑚、海草、海星、贝壳、石拱门
  (I, r, d0, chunk) => {
    const corals = ['#ff7a8a', '#ff9ab0', '#ffb36b', '#c78bff', '#ff6f91'];
    for (let k = 0; k < 8; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (4.6 + r() * 20), x = roadX(d) + off, s = 0.7 + r() * 1.2, c = pick(r, corals);
      for (let j = 0; j < 6; j++) {
        const a = (j - 2.5) * 0.3, h = (1.0 + r() * 1.1) * s;
        I.put('cone', x + (j - 2.5) * 0.18 * s, 0, -d, 0.3 * s, h, 0.3 * s, c, 0, 0, a);
        I.put('sph', x + (j - 2.5) * 0.18 * s + Math.sin(-a) * h * 0.95, h * 0.96, -d, 0.26 * s, 0.26 * s, 0.26 * s, '#ffe0c8');
      }
      if (r() < 0.5) I.put('sph', x + 1.1 * s, 0, -d + 0.4, 0.9 * s, 0.6 * s, 0.9 * s, pick(r, ['#e58fa8', '#d98cc0', '#f0a77a']));
    }
    for (let k = 0; k < 140; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (3.8 + Math.pow(r(), 1.4) * 15), x = roadX(d) + off;
      I.put('cone', x, 0, -d, 0.12, 0.5 + r() * 1.1, 0.12, pick(r, ['#3fbf78', '#2fa86a', '#58d08a']), r() * 3, 0, (r() - 0.5) * 0.5);
    }
    for (let k = 0; k < 3; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (4.5 + r() * 12), x = roadX(d) + off;
      I.put('sph', x, 0, -d, 0.32, 0.08, 0.32, '#ff8a4d');
      for (let j = 0; j < 5; j++) I.put('cone', x, 0.02, -d, 0.16, 0.42, 0.16, '#ff8a4d', (j / 5) * Math.PI * 2, 0, Math.PI / 2);
    }
    for (let k = 0; k < 3; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (4.6 + r() * 10), x = roadX(d) + off;
      I.put('sph', x, 0, -d, 0.9, 0.38, 0.8, '#f4d8e6');
      I.put('sph', x, 0.28, -d, 0.9, 0.3, 0.8, '#f9c9dd', 0, 0.3);
      if (r() < 0.6) I.put('sphB', x, 0.1, -d, 0.2, 0.2, 0.2, '#ffffff');
    }
    if (Math.floor(d0 / CHUNK) % 4 === 1) {
      const d = d0 + 20, x = roadX(d);
      for (const s of [-1, 1]) {
        I.put('sph', x + s * 7.4, 0, -d, 2.6, 6.5, 2.4, '#6c9f9f');
        I.put('sph', x + s * 6.2, 4.2, -d, 2.0, 2.4, 2.1, '#79b0aa');
      }
      I.put('sph', x, 5.2, -d, 15, 2.4, 2.8, '#6c9f9f');
      for (let q = 0; q < 8; q++) I.put('sph', x + (q - 3.5) * 1.8, 6.8, -d, 0.9, 0.8, 0.9, pick(r, ['#ff7a8a', '#3fbf78', '#ffb36b']));
    }
  },
  // 2 云上：带瀑布的浮岛、彩虹、风车
  (I, r, d0, chunk) => {
    for (let k = 0; k < 2; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (16 + r() * 36), x = roadX(d) + off, y = 2 + r() * 11, w = 5 + r() * 6;
      I.put('cone', x, y - w * 0.55, -d, w * 0.95, w * 0.55, w * 0.95, '#8d7d96', 0, Math.PI);
      I.put('cone', x + 0.4, y - w * 1.0, -d, w * 0.55, w * 0.55, w * 0.55, '#7b6c86', 0, Math.PI);
      I.put('cyl', x, y - 0.1, -d, w, 0.35, w, '#7fd16a');
      I.put('cyl', x, y + 0.2, -d, w * 0.92, 0.18, w * 0.92, '#98e07a');
      if (r() < 0.6) {
        I.put('box', x + w * 0.42, y - w * 1.0, -d + 0.3, 0.8, w * 1.05 + 8, 0.2, '#e8fbff');
        I.put('sphB', x + w * 0.42, y - w * 1.0 - 8, -d + 0.3, 2.6, 1.0, 2.6, '#ffffff');
      }
      const nt = 1 + ((r() * 3) | 0);
      for (let q = 0; q < nt; q++) {
        const tx = x + (r() - 0.5) * w * 0.55, tz = -d + (r() - 0.5) * w * 0.55, ts = 0.7 + r() * 0.7, pink = r() < 0.5;
        I.put('cone', tx, y + 0.3, tz, 0.3 * ts, 1.8 * ts, 0.3 * ts, '#7a4a2a');
        for (let b = 0; b < 4; b++) I.put('sph', tx + Math.cos(b * 1.6) * 0.5 * ts, y + (1.5 + (b % 2) * 0.5) * ts, tz + Math.sin(b * 1.6) * 0.5 * ts, 1.5 * ts, 1.3 * ts, 1.5 * ts, pink ? pick(r, ['#ffb7d5', '#ff9ec8']) : pick(r, ['#4bab3d', '#5cc04a']));
      }
      if (r() < 0.4) {
        I.put('box', x - w * 0.2, y + 0.3, -d, 1.8, 1.3, 1.8, '#f7efe1');
        I.put('pyr', x - w * 0.2, y + 1.6, -d, 2.7, 1.1, 2.7, '#e0584a');
      }
      if (r() < 0.25) {
        I.put('cone', x + w * 0.1, y + 0.3, -d, 1.1, 3.2, 1.1, '#f7f0e2');
        I.put('cone', x + w * 0.1, y + 3.5, -d, 1.3, 0.8, 1.3, '#c9503a');
      }
    }
    if (Math.floor(d0 / CHUNK) % 5 === 2) {
      const d = d0 + 18, x = roadX(d), cols = ['#ff5a5a', '#ff9f43', '#ffe14d', '#6fd16a', '#4cc9ff', '#6a7bff', '#b06bff'];
      cols.forEach((c, i) => {
        const R = 26 + i * 0.85;
        for (let q = 0; q <= 90; q++) {
          const t = (q / 90) * Math.PI;
          I.put('sphB', x + Math.cos(t) * R, Math.sin(t) * R * 0.75 - 3, -d - 40, 1.25, 1.25, 1.25, c);
        }
      });
    }
  },
  // 3 星夜湖：石灯笼、荷花、小船、宝塔、芦苇
  (I, r, d0, chunk) => {
    for (let d = d0 + 4; d < d0 + CHUNK; d += 16) {
      const x = roadX(d);
      for (const s of [-1, 1]) {
        const lx = x + s * 6.2;
        I.put('cyl', lx, 0, -d, 0.55, 0.28, 0.55, '#3a4170');
        I.put('cyl', lx, 0.28, -d, 0.26, 1.2, 0.26, '#4a5288');
        I.put('cyl', lx, 1.45, -d, 0.7, 0.14, 0.7, '#3a4170');
        I.put('boxB', lx, 1.6, -d, 0.5, 0.5, 0.5, '#ffd27a');
        I.put('pyr', lx, 2.1, -d, 0.95, 0.5, 0.95, '#2a3160');
      }
    }
    for (let k = 0; k < 14; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (5.5 + r() * 24), x = roadX(d) + off, s = 0.9 + r() * 1.1;
      I.put('cyl', x, 0.03, -d, 1.5 * s, 0.05, 1.5 * s, '#17705e');
      if (r() < 0.55) {
        for (let j = 0; j < 5; j++) I.put('cone', x, 0.06, -d, 0.35 * s, 0.4 * s, 0.35 * s, j % 2 ? '#ff9ad0' : '#ffc2e6', (j / 5) * 6.28, 0, 0.7);
        I.put('sphB', x, 0.2 * s, -d, 0.22 * s, 0.22 * s, 0.22 * s, '#ffe49a');
      }
    }
    for (let k = 0; k < 40; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (3.9 + r() * 6), x = roadX(d) + off, h = 1.2 + r() * 1.4;
      I.put('cyl', x, 0, -d, 0.03, h, 0.03, '#2a5a4a', 0, 0, (r() - 0.5) * 0.3);
      if (r() < 0.5) I.put('cyl', x, h - 0.2, -d, 0.09, 0.32, 0.09, '#6b4a30');
    }
    if (r() < 0.45) {
      const d = d0 + r() * CHUNK, x = roadX(d) + sgn(r) * (12 + r() * 18), yaw = yawAt(d);
      I.put('box', x, 0.0, -d, 1.6, 0.5, 4.4, '#7a2a2a', yaw);
      I.put('box', x, 0.4, -d, 1.4, 0.16, 4.2, '#a43a34', yaw);
      I.put('cyl', x, 0.5, -d - 1.2, 0.07, 1.6, 0.07, '#2a1a1a');
      I.put('sphB', x, 1.9, -d - 1.2, 0.5, 0.6, 0.5, '#ff7a3a');
    }
    if (Math.floor(d0 / CHUNK) % 5 === 3) {
      const d = d0 + 12, x = roadX(d) + 38 * (Math.floor(d0 / CHUNK) % 2 ? 1 : -1);
      for (let f = 0; f < 5; f++) {
        const w = 8 - f * 1.2, y = f * 3.3;
        I.put('box', x, y, -d, w * 0.7, 2.4, w * 0.7, '#2a1f44');
        I.put('boxB', x, y + 0.9, -d + w * 0.35, w * 0.3, 0.7, 0.06, '#ffc866');
        I.put('pyr', x, y + 2.4, -d, w * 1.5, 1.2, w * 1.5, '#16122c');
      }
      I.put('cyl', x, 16.6, -d, 0.18, 3, 0.18, '#16122c');
    }
    for (let k = 0; k < 4; k++) {
      const d = d0 + r() * CHUNK, off = sgn(r) * (26 + r() * 40), x = roadX(d) + off;
      for (let q = 0; q < 4; q++) I.put('cone', x, 0, -d + (q - 1.5) * 4, 3.6 - q * 0.3, 11 + r() * 8, 3.6, '#0d1648');
    }
  },
  // 4 灯笼街：遮阳棚、暖帘、幡旗、自动贩卖机、盆栽
  (I, r, d0, chunk) => {
    for (const s of [-1, 1]) {
      for (let d = d0 + 3; d < d0 + CHUNK; d += 10) {
        const yaw = yawAt(d), x = roadX(d) + s * 5.05;
        const c = ((d / 10) | 0) % 2 ? '#d9433a' : '#2b4a8c';
        I.put('box', x - s * 0.1, 2.5, -d, 1.5, 0.12, 3.6, c, yaw, 0, s * 0.35);
        for (let q = 0; q < 5; q++) I.put('box', x - s * 0.1, 2.52, -d - 1.5 + q * 0.75, 1.52, 0.125, 0.37, '#f4ead2', yaw, 0, s * 0.35);
        I.put('box', x + s * 0.45, 0.2, -d, 0.12, 2.3, 3.0, '#241a1e', yaw);
        for (let q = 0; q < 3; q++) I.put('box', x + s * 0.2, 1.0, -d - 1 + q * 1.0, 0.06, 1.2, 0.6, pick(r, ['#2b3c7a', '#b0302a', '#f1e8d4']), yaw);
      }
    }
    for (let d = d0 + 4; d < d0 + CHUNK; d += 9) {
      const x = roadX(d), yaw = yawAt(d);
      for (const s of [-1, 1]) {
        if (r() < 0.55) {
          I.put('cyl', x + s * 4.1, 0, -d, 0.07, 3.2, 0.07, '#2a1a1a');
          I.put('box', x + s * 4.1, 1.2, -d, 0.04, 1.9, 0.6, pick(r, ['#d9433a', '#f1e8d4', '#2b4a8c']), yaw);
        }
      }
    }
    for (let d = d0 + 8; d < d0 + CHUNK; d += 20) {
      if (r() < 0.65) {
        const x = roadX(d) + sgn(r) * 4.5, yaw = yawAt(d);
        I.put('box', x, 0, -d, 0.85, 1.85, 0.75, pick(r, ['#d9433a', '#2f7de0', '#3fae6a']), yaw);
        I.put('boxB', x, 0.7, -d - 0.39, 0.7, 0.9, 0.04, '#fff1b8', yaw);
        I.put('sphB', x, 1.9, -d, 0.4, 0.15, 0.4, '#ffe9a8');
      }
    }
    for (let k = 0; k < 9; k++) {
      const d = d0 + r() * CHUNK, x = roadX(d) + sgn(r) * (3.9 + r() * 0.5), ps = 0.7 + r() * 0.6;
      I.put('cyl', x, 0, -d, 0.5 * ps, 0.55 * ps, 0.5 * ps, '#a0502f');
      I.put('sph', x, 0.4 * ps, -d, 0.7 * ps, 0.7 * ps, 0.7 * ps, pick(r, ['#3f9e50', '#58b860']));
      if (r() < 0.5) I.put('sph', x + 0.1, 0.95 * ps, -d, 0.22, 0.22, 0.22, pick(r, ['#ff6b8b', '#ffd23f']));
    }
    for (let d = d0 + 6; d < d0 + CHUNK; d += 14) {
      const x = roadX(d);
      for (const s of [-1, 1]) {
        I.put('cyl', x + s * 3.7, 0, -d, 0.5, 0.25, 0.5, '#4a3a44');
        I.put('cyl', x + s * 3.7, 0.25, -d, 0.22, 0.9, 0.22, '#5a4a54');
        I.put('boxB', x + s * 3.7, 1.15, -d, 0.45, 0.45, 0.45, '#ffc866');
        I.put('pyr', x + s * 3.7, 1.6, -d, 0.85, 0.45, 0.85, '#2a1f26');
      }
    }
  }
];
for (let i = 1; i < decor.length; i++) {
  const base = decor[i], ex = extras[i];
  decor[i] = (I, r, d0, m, chunk) => {
    base(I, r, d0, m, chunk);
    ex(I, r, d0, chunk);
  };
}

/* ---------- 小鱼（水下装饰活物） ---------- */
function finShape(pts) {
  const sh = new THREE.Shape();
  pts.forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y)));
  return new THREE.ShapeGeometry(sh);
}
// 垂直面(YZ)内的鳍：shape 的 x→z 方向，y→y 方向
const tailGeo = finShape([[0, 0], [1.0, 0.95], [0.78, 0.0], [1.0, -0.95]]).rotateY(-Math.PI / 2);
const dorsalGeo = finShape([[0, 0], [0.2, 0.9], [1.4, 0.35], [1.6, 0]]).rotateY(-Math.PI / 2);
// 水平面(XZ)内的胸鳍
const pectGeo = finShape([[0, 0], [0.9, 0.35], [0.55, -0.15], [0.1, -0.5]]).rotateX(-Math.PI / 2);

export function makeFishModel(body, fin, belly) {
  const g = new THREE.Group();
  const bodyM = toon(body), finM = toon(fin, { side: THREE.DoubleSide, transparent: true, opacity: 0.82 });
  const seg = (x, y, z, sx, sy, sz, m) => {
    const s = new THREE.Mesh(sphGeo, m);
    s.scale.set(sx, sy, sz);
    s.position.set(x, y, z);
    g.add(s);
    return s;
  };
  seg(0, 0, -0.9, 0.95, 0.9, 1.5, bodyM); // 头
  seg(0, 0, 0.0, 1.05, 1.0, 1.7, bodyM); // 躯干
  seg(0, 0, 1.0, 0.7, 0.7, 1.5, bodyM); // 尾柄
  seg(0, 0, 1.7, 0.4, 0.45, 1.0, bodyM);
  if (belly) {
    const bm = toon(belly);
    seg(0, -0.18, -0.2, 0.92, 0.6, 1.9, bm);
    // 锦鲤斑纹
    seg(0.0, 0.5, -0.4, 0.55, 0.22, 0.7, bm);
    seg(0.22, 0.46, 0.7, 0.42, 0.2, 0.55, toon('#e8392b'));
  }
  const tail = new THREE.Group();
  tail.position.z = 2.0;
  const t = new THREE.Mesh(tailGeo, finM);
  t.scale.set(1, 1.15, 1.35);
  tail.add(t);
  g.add(tail);
  const dorsal = new THREE.Mesh(dorsalGeo, finM);
  dorsal.position.set(0, 0.9, -0.6);
  g.add(dorsal);
  for (const s of [-1, 1]) {
    const p = new THREE.Mesh(pectGeo, finM);
    p.position.set(0.62 * s, -0.3, -0.5);
    p.scale.set(s, 1, 1);
    p.rotation.y = s * -0.5;
    p.rotation.z = s * 0.35;
    g.add(p);
    const e = new THREE.Mesh(sphGeo, basic(0x111111));
    e.scale.setScalar(0.17);
    e.position.set(0.5 * s, 0.22, -1.55);
    g.add(e);
    const w = new THREE.Mesh(cylGeo, toon(fin));
    w.scale.set(0.05, 0.55, 0.05);
    w.rotation.x = 1.3;
    w.position.set(0.28 * s, -0.25, -2.0);
    g.add(w);
  }
  g.userData.tail = tail;
  return g;
}

function makeSmallFish(x, y, z, phase, r) {
  const c = pick(r, [['#ff9a3d', '#ffd8a0'], ['#ff7a9a', '#ffd0dc'], ['#ffd23f', '#fff1b0'], ['#6fb8ff', '#d8f0ff']]);
  const obj = makeFishModel(c[0], c[1]);
  obj.scale.setScalar(0.45 + r() * 0.3);
  obj.position.set(x, y, z);
  const ud = obj.userData;
  return {
    obj,
    update(t) {
      obj.position.y = y + Math.sin(t * 1.3 + phase) * 0.3;
      obj.position.z = z - Math.sin(t * 0.4 + phase) * 6;
      obj.rotation.y = Math.cos(t * 0.4 + phase) > 0 ? Math.PI : 0;
      ud.tail.rotation.y = Math.sin(t * 8 + phase) * 0.5;
    }
  };
}

/* ---------- 粒子/ 天空等由 main 负责；这里负责地块 ---------- */
export class World {
  constructor(scene) {
    this.scene = scene;
    this.chunks = new Map();
    this.seed = 1;
    this.prevDouble = false;
    this.tmpP = makeParams();
    this.reset();
  }
  reset() {
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    this.seed = (Math.random() * 1e9) | 0;
    this.prevDouble = false;
  }
  disposeChunk(c) {
    this.scene.remove(c.group);
    c.group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      else if (o.isMesh && o.userData.ownGeo) o.geometry.dispose();
    });
  }
  update(d) {
    const ci = Math.floor(d / CHUNK);
    for (let i = ci - 3; i <= ci + 8; i++) if (!this.chunks.has(i)) this.chunks.set(i, this.build(i));
    for (const [i, c] of this.chunks) if (i < ci - 3) {
      this.disposeChunk(c);
      this.chunks.delete(i);
    }
  }
  near(d) {
    const ci = Math.floor(d / CHUNK);
    return [this.chunks.get(ci - 1), this.chunks.get(ci), this.chunks.get(ci + 1)].filter(Boolean);
  }
  build(i) {
    const d0 = i * CHUNK, d1 = d0 + CHUNK;
    const r = rng(this.seed + i * 9973);
    const group = new THREE.Group();
    const chunk = { i, group, items: [], movers: [] };
    const bi = blendAt(d0 + CHUNK / 2);
    const biome = bi.i;
    // 地面
    const tmpP = this.tmpP;
    const gm = ribbon(
      d0, d1, [-110, -45, -16, -6, 6, 16, 45, 110], 0,
      (d, off, out) => {
        paramsAt(d, tmpP);
        const n = Math.sin(d * 0.35 + off * 0.21) * 0.5 + Math.sin(off * 0.6 + d * 0.11) * 0.5;
        out.copy(tmpP.ground).lerp(tmpP.ground2, (n + 1) * 0.5);
      },
      groundMat, 6, 1 / 10
    );
    gm.receiveShadow = true;
    gm.userData.ownGeo = true;
    group.add(gm);
    const rm = ribbon(
      d0, d1, [-ROAD_HALF, 0, ROAD_HALF], 0.03,
      (d, off, out) => {
        paramsAt(d, tmpP);
        out.copy(tmpP.road);
      },
      roadMat, 4, 1 / 5
    );
    rm.receiveShadow = true;
    rm.userData.ownGeo = true;
    group.add(rm);
    for (const s of [-1, 1]) {
      const em = ribbon(
        d0, d1, [s * ROAD_HALF - 0.2, s * ROAD_HALF + 0.2], 0.06,
        (d, off, out) => {
          paramsAt(d, tmpP);
          out.copy(tmpP.edge).multiplyScalar(1.1);
        },
        edgeMat
      );
      em.userData.ownGeo = true;
      group.add(em);
    }
    // 车道虚线 + 装饰
    const I = new Inst();
    for (let d = d0; d < d1; d += 4) {
      const x = roadX(d + 1), yaw = yawAt(d + 1);
      for (const s of [-1, 1]) I.put('box', x + s * (LANE / 2), 0.04, -(d + 1) - 0.9, 0.1, 0.02, 1.8, '#ffffff', yaw);
    }
    decor[biome](I, r, d0, null, chunk);
    I.build(group);

    // 物件
    this.populate(chunk, r, d0, biome, bi);
    this.scene.add(group);
    return chunk;
  }
  populate(chunk, r, d0, biome, bi) {
    const add = (type, mesh, d, lane, extra = {}) => {
      mesh.position.set(roadX(d) + lane * LANE, 0, -d);
      mesh.rotation.y = yawAt(d);
      chunk.group.add(mesh);
      const it = { type, mesh, d, lane, ...extra };
      chunk.items.push(it);
      return it;
    };
    const pObs = Math.min(0.28 + d0 / 7000, 0.5);
    for (let row = 0; row < 4; row++) {
      const d = d0 + row * 10 + 5;
      const u = r();
      if (d < 90) {
        if (u < 0.5) this.orbLine(add, d, Math.floor(r() * 3) - 1);
        continue;
      }
      if (u < pObs) {
        const lanes = [-1, 0, 1];
        const two = !this.prevDouble && d > 700 && r() < 0.3;
        const first = lanes.splice(Math.floor(r() * 3), 1)[0];
        const blocked = [first];
        if (two) blocked.push(lanes.splice(Math.floor(r() * 2), 1)[0]);
        this.prevDouble = two;
        for (const ln of blocked) {
          const m = makeObstacle(biome);
          add('obstacle', m, d, ln, { h: m.userData.h, bob: m.userData.bob });
        }
      } else {
        this.prevDouble = false;
        if (u < pObs + 0.32) this.orbLine(add, d, Math.floor(r() * 3) - 1);
      }
    }
    const pBut = bi.t > 0.2 && bi.t < 0.8 ? 0.75 : 0.32;
    if (d0 > 30 && r() < pBut) {
      const lane = Math.floor(r() * 3) - 1;
      const start = d0 + 3 + r() * 6;
      for (let k = 0; k < 4; k++) {
        const m = makeButterfly();
        add('butterfly', m, start + k * 5.5, lane, { phase: r() * 6 });
      }
    }
  }
  orbLine(add, d, lane) {
    for (let k = -1; k <= 1; k++) add('orb', makeOrb(), d + k * 2.6, lane, { phase: k });
  }
  animate(t, dt, d) {
    for (const c of this.chunks.values()) {
      if (c.i * CHUNK > d + 260 || c.i * CHUNK < d - 90) continue;
      for (const m of c.movers) m.update(t);
      for (const it of c.items) {
        if (it.dead) continue;
        const m = it.mesh;
        if (it.type === 'orb') m.children[0].position.y = m.children[1].position.y = 0.95 + Math.sin(t * 3 + it.phase) * 0.12;
        else if (it.type === 'butterfly') {
          const u = m.userData, f = Math.sin(t * 22 + it.phase) * 0.9;
          u.l.rotation.z = 0.95 + f * 0.5;
          u.r.rotation.z = -(0.95 + f * 0.5);
          m.position.y = 1.5 + Math.sin(t * 2.2 + it.phase) * 0.25;
          m.rotation.z = Math.sin(t * 1.5 + it.phase) * 0.15;
        } else if (it.bob) m.position.y = 0.45 + Math.sin(t * 2 + it.d) * 0.18;
      }
    }
  }
}
