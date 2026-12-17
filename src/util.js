import * as THREE from 'three';

export function rng(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

let grad;
export function gradient() {
  if (!grad) {
    grad = new THREE.DataTexture(new Uint8Array([110, 185, 255]), 3, 1, THREE.RedFormat);
    grad.minFilter = grad.magFilter = THREE.NearestFilter;
    grad.generateMipmaps = false;
    grad.needsUpdate = true;
  }
  return grad;
}

// 给卡通材质加一圈暖色边缘光（手绘插画常见的轮廓补光）
export function patchRim(mat, strength = 0.2) {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float rimK = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.6);
       outgoingLight += vec3(1.0, 0.93, 0.82) * rimK * ${strength.toFixed(2)};
       #include <opaque_fragment>`
    );
  };
  return mat;
}

// 低对比度的笔触纹理：深浅不一的斜向刷痕
let brush;
export function brushTexture() {
  if (!brush) {
    const N = 256, c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d');
    g.fillStyle = 'rgb(236,236,236)';
    g.fillRect(0, 0, N, N);
    const r = rng(77);
    for (let i = 0; i < 520; i++) {
      const x = r() * N, y = r() * N, len = 14 + r() * 38, w = 2 + r() * 6, a = -0.9 + (r() - 0.5) * 0.7;
      const v = Math.round(200 + r() * 55);
      g.strokeStyle = `rgba(${v},${v},${v},0.32)`;
      g.lineWidth = w;
      g.lineCap = 'round';
      for (const ox of [-N, 0, N])
        for (const oy of [-N, 0, N]) {
          g.beginPath();
          g.moveTo(x + ox, y + oy);
          g.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len);
          g.stroke();
        }
    }
    brush = new THREE.CanvasTexture(c);
    brush.wrapS = brush.wrapT = THREE.RepeatWrapping;
    brush.colorSpace = THREE.SRGBColorSpace;
    brush.anisotropy = 4;
  }
  return brush;
}

const matCache = new Map();
export function toon(color, extra = {}) {
  const key = 't' + color + JSON.stringify(extra);
  if (!matCache.has(key)) matCache.set(key, patchRim(new THREE.MeshToonMaterial({ color, gradientMap: gradient(), ...extra })));
  return matCache.get(key);
}
export function basic(color, extra = {}) {
  const key = 'b' + color + JSON.stringify(extra);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshBasicMaterial({ color, ...extra }));
  return matCache.get(key);
}

let glow;
export function glowTex() {
  if (!glow) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    glow = new THREE.CanvasTexture(c);
    glow.colorSpace = THREE.SRGBColorSpace;
  }
  return glow;
}
const spriteCache = new Map();
export function glowSprite(color, scale = 1, opacity = 1) {
  const key = color + opacity;
  if (!spriteCache.has(key))
    spriteCache.set(
      key,
      new THREE.SpriteMaterial({
        map: glowTex(), color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity
      })
    );
  const s = new THREE.Sprite(spriteCache.get(key));
  s.scale.set(scale, scale, 1);
  return s;
}

// 把一根圆柱从 a 摆到 b
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
export function setBar(mesh, a, b) {
  _dir.subVectors(b, a);
  const len = _dir.length();
  mesh.position.copy(a).addScaledVector(_dir, 0.5);
  mesh.scale.y = len;
  mesh.quaternion.setFromUnitVectors(_up, _dir.normalize());
}
