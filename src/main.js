import * as THREE from 'three';
import { clamp, lerp, glowSprite, glowTex, rng } from './util.js';
import { BIOMES, blendAt, paramsAt, makeParams } from './biomes.js';
import { World, roadX, yawAt, LANE, CHUNK, roadMat } from './world.js';
import { makePlayer } from './player.js';
import { makeCreature, CREATURES } from './creatures.js';
import { audio } from './audio.js';
import { settings, saveSettings, resetSettings } from './settings.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';

const $ = (id) => document.getElementById(id);
const canvas = $('c');
const isMobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

/* ---------- 渲染器/场景 ---------- */
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isMobile, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xffffff, 40, 220);
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 900);

const hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.castShadow = true;
sun.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 90 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.06;
sun.shadow.radius = 3;
scene.add(sun, sun.target);

// 后期：泛光 + 调色(饱和度/暗角) + 色调映射
const composer = new EffectComposer(
  renderer,
  new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: isMobile ? 0 : 4 })
);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, 512, 512);
gtao.output = GTAOPass.OUTPUT.Default;
gtao.blendIntensity = 0.85;
gtao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 10 });
gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 12 });
const gtaoHide = [];
{ const orig = gtao.render.bind(gtao);
  gtao.render = (...a) => {
    gtaoHide.length = 0;
    scene.traverse((o) => { if (o.visible && (o.isSprite || o === sky || o.userData.noAO)) { o.visible = false; gtaoHide.push(o); } });
    orig(...a);
    gtaoHide.forEach((o) => (o.visible = true));
  };
}
composer.addPass(gtao);
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.45, 1.05);
composer.addPass(bloom);
// 绘画滤镜：广义 Kuwahara（四象限取最平滑区域的均值），把画面压成色块、保留边缘
const PaintShader = {
  uniforms: { tDiffuse: { value: null }, res: { value: new THREE.Vector2(800, 600) }, R: { value: 2 }, step: { value: 1.2 }, amount: { value: 0.9 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 res; uniform int R; uniform float step; uniform float amount; varying vec2 vUv;
    void main(){
      vec2 px = step / res;
      vec3 m0 = vec3(0.), m1 = vec3(0.), m2 = vec3(0.), m3 = vec3(0.);
      vec3 s0 = vec3(0.), s1 = vec3(0.), s2 = vec3(0.), s3 = vec3(0.);
      float n = 0.;
      for (int j = -3; j <= 0; j++) for (int i = -3; i <= 0; i++) {
        if (i < -R || j < -R) continue;
        vec3 c;
        c = texture2D(tDiffuse, vUv + vec2(float(i), float(j)) * px).rgb; m0 += c; s0 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(float(-i), float(j)) * px).rgb; m1 += c; s1 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(float(i), float(-j)) * px).rgb; m2 += c; s2 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(float(-i), float(-j)) * px).rgb; m3 += c; s3 += c * c;
        n += 1.;
      }
      m0 /= n; m1 /= n; m2 /= n; m3 /= n;
      s0 = abs(s0 / n - m0 * m0); s1 = abs(s1 / n - m1 * m1); s2 = abs(s2 / n - m2 * m2); s3 = abs(s3 / n - m3 * m3);
      float v0 = s0.r + s0.g + s0.b, v1 = s1.r + s1.g + s1.b, v2 = s2.r + s2.g + s2.b, v3 = s3.r + s3.g + s3.b;
      vec3 best = m0; float mv = v0;
      if (v1 < mv) { mv = v1; best = m1; }
      if (v2 < mv) { mv = v2; best = m2; }
      if (v3 < mv) { mv = v3; best = m3; }
      vec4 orig = texture2D(tDiffuse, vUv);
      gl_FragColor = vec4(mix(orig.rgb, best, amount), orig.a);
    }`
};
const paintPass = new ShaderPass(PaintShader);
composer.addPass(paintPass);
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, sat: { value: 1.14 }, vig: { value: 0.32 }, res: { value: new THREE.Vector2(800, 600) }, grain: { value: 0.035 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float sat; uniform float vig; uniform vec2 res; uniform float grain; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, sat);
      float d = distance(vUv, vec2(0.5));
      c.rgb *= 1.0 - vig * smoothstep(0.32, 0.85, d);
      vec2 gp = floor(vUv * res / 1.6);
      float gn = hash(gp) * 0.6 + hash(floor(gp / 3.0) + 7.0) * 0.4;
      c.rgb *= 1.0 + (gn - 0.5) * grain;
      gl_FragColor = c;
    }`
};
const gradePass = new ShaderPass(GradeShader);
composer.addPass(gradePass);
composer.addPass(new OutputPass());

// 天空渐变球
const skyMat = new THREE.ShaderMaterial({
  uniforms: { top: { value: new THREE.Color() }, bot: { value: new THREE.Color() } },
  vertexShader: 'varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: 'uniform vec3 top; uniform vec3 bot; varying float h; void main(){ float t = smoothstep(-0.05,0.55,h); gl_FragColor = vec4(mix(bot,top,t),1.0);\n#include <colorspace_fragment>\n}',
  side: THREE.BackSide, depthWrite: false, fog: false
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(450, 24, 16), skyMat);
sky.renderOrder = -10;
sky.frustumCulled = false;
scene.add(sky);

// 星星 + 月亮
const starPos = [];
for (let i = 0; i < 500; i++) {
  const a = Math.random() * Math.PI * 2, e = Math.random() * 1.3 + 0.05, r = 420;
  starPos.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 2.4, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
stars.frustumCulled = false;
scene.add(stars);
const moon = glowSprite(0xfff3c8, 90, 1);
moon.material = moon.material.clone();
moon.material.fog = false;
const moonCore = glowSprite(0xfffbe8, 38, 1);
moonCore.material = moonCore.material.clone();
moonCore.material.color.multiplyScalar(2.6);
moonCore.material.fog = false;
scene.add(moon, moonCore);

// 太阳光晕
const sunHalo = glowSprite(0xffffff, 170, 1);
sunHalo.material = sunHalo.material.clone();
sunHalo.material.fog = false;
const sunCore = glowSprite(0xffffff, 70, 1);
sunCore.material = sunCore.material.clone();
sunCore.material.fog = false;
scene.add(sunHalo, sunCore);

// 云（公告板）
function cloudTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 26; i++) {
    const x = 40 + Math.random() * 176, y = 50 + Math.random() * 40 - Math.abs(x - 128) * 0.12, r = 22 + Math.random() * 30;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const cloudMat = new THREE.SpriteMaterial({ map: cloudTexture(), transparent: true, depthWrite: false, fog: false, opacity: 0 });
const clouds = [];
for (let i = 0; i < 16; i++) {
  const s = new THREE.Sprite(cloudMat);
  const w = 120 + Math.random() * 160;
  s.scale.set(w, w * 0.4, 1);
  s.userData = { x: (Math.random() - 0.5) * 900, y: 55 + Math.random() * 110, z: -(160 + Math.random() * 280), sp: 1 + Math.random() * 2 };
  scene.add(s);
  clouds.push(s);
}

// 水下光柱
function shaftTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 256;
  const g = c.getContext('2d');
  const im = g.createImageData(64, 256);
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 64; x++) {
      const h = Math.sin((x / 63) * Math.PI), v = Math.pow(1 - y / 255, 1.3);
      const a = Math.pow(h, 1.6) * v;
      const i = (y * 64 + x) * 4;
      im.data[i] = im.data[i + 1] = im.data[i + 2] = 255;
      im.data[i + 3] = a * 255;
    }
  g.putImageData(im, 0, 0);
  return new THREE.CanvasTexture(c);
}
const shaftMat = new THREE.MeshBasicMaterial({ map: shaftTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, opacity: 0, color: 0xc8ffff });
const shafts = [];
for (let i = 0; i < 10; i++) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(6 + Math.random() * 10, 60), shaftMat);
  m.userData = { z: -Math.random() * 160, x: (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 30), k: Math.random() * 6 };
  m.rotation.z = 0.28;
  m.frustumCulled = false;
  scene.add(m);
  shafts.push(m);
}

// 焦散/水面闪光（世界锁定的两层滚动贴图）
function causticTexture() {
  const N = 256, c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d'), im = g.createImageData(N, N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N, T2 = Math.PI * 2;
      const a = Math.sin(T2 * (2 * u + 0.35 * Math.sin(T2 * 3 * v)));
      const b = Math.sin(T2 * (3 * v + 0.35 * Math.sin(T2 * 2 * u + 1)));
      const c2 = Math.sin(T2 * (3 * u + 2 * v + 0.3 * Math.sin(T2 * 2 * v)));
      const val = Math.min(1, (Math.pow(1 - Math.abs(a), 12) + Math.pow(1 - Math.abs(b), 12) + Math.pow(1 - Math.abs(c2), 14)) * 0.8);
      const i = (y * N + x) * 4;
      im.data[i] = im.data[i + 1] = im.data[i + 2] = val * 255;
      im.data[i + 3] = 255;
    }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
const caTex = causticTexture();
const caustics = [0, 1].map((k) => {
  const tex = caTex.clone();
  tex.needsUpdate = true;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(k ? 9 : 14, k ? 14 : 22);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(140, 220).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, fog: true })
  );
  m.frustumCulled = false;
  m.renderOrder = 2;
  scene.add(m);
  return m;
});

// 远景山脊/天际线（三层，随相机移动，颜色向雾色渐隐）
function makeRidge(seed, R, hs) {
  const r = rng(seed), N = 120, ph = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];
  const pos = [], aTop = [], aA = [], aB = [], idx = [];
  const blk = [];
  for (let i = 0; i <= N / 3 + 1; i++) blk.push(0.3 + 0.7 * r());
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2, c = Math.cos(a) * R, s2 = Math.sin(a) * R;
    const sm = 0.5 + 0.5 * (0.5 * Math.sin(a * 3 + ph[0]) + 0.3 * Math.sin(a * 7 + ph[1]) + 0.2 * Math.sin(a * 13 + ph[2]));
    const st = blk[Math.floor(i / 3) % blk.length] * (0.8 + 0.2 * Math.sin(a * 5 + ph[3]));
    pos.push(c, 0, s2, c, 0, s2);
    aTop.push(0, 1); aA.push(sm * hs, sm * hs); aB.push(st * hs, st * hs);
    if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aTop', new THREE.Float32BufferAttribute(aTop, 1));
  g.setAttribute('aA', new THREE.Float32BufferAttribute(aA, 1));
  g.setAttribute('aB', new THREE.Float32BufferAttribute(aB, 1));
  g.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color() }, uH: { value: 40 }, uStep: { value: 0 } },
    vertexShader: 'attribute float aTop; attribute float aA; attribute float aB; uniform float uH; uniform float uStep; void main(){ vec3 p = position; p.y = aTop > 0.5 ? mix(aA, aB, uStep) * uH - 6.0 : -80.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
    fragmentShader: 'uniform vec3 uCol; void main(){ gl_FragColor = vec4(uCol, 1.0);\n#include <colorspace_fragment>\n}',
    side: THREE.DoubleSide, depthWrite: false, fog: false
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -9;
  scene.add(mesh);
  return mesh;
}
const ridges = [
  { mesh: makeRidge(7, 430, 1.0), hk: 1.0, mix: 0.3 },
  { mesh: makeRidge(19, 400, 1.0), hk: 0.72, mix: 0.6 },
  { mesh: makeRidge(31, 372, 1.0), hk: 0.5, mix: 0.85 }
];

// AI 生成的手绘全景背景：环绕场景，随场景在两张图之间渐变
const BD_NAMES = ['meadow', 'underwater', 'clouds', 'night', 'street'];
const bdTex = [];
const bdBlank = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
bdBlank.needsUpdate = true;
{
  const loader = new THREE.TextureLoader();
  BD_NAMES.forEach((n, i) =>
    loader.load(`/backdrops/${n}.jpg`, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      bdTex[i] = t;
    })
  );
}
const BD_R = 440, BD_H = 470, BD_HORIZON = 0.4;
const bdMat = new THREE.ShaderMaterial({
  uniforms: { tA: { value: bdBlank }, tB: { value: bdBlank }, k: { value: 0 }, ex: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tA; uniform sampler2D tB; uniform float k; uniform float ex; varying vec2 vUv;
    void main(){
      float t = mod(vUv.x * 2.0, 2.0);
      float u = t < 1.0 ? t : 2.0 - t;
      vec3 a = texture2D(tA, vec2(u, vUv.y)).rgb;
      vec3 b = texture2D(tB, vec2(u, vUv.y)).rgb;
      float al = smoothstep(0.0, 0.17, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y));
      gl_FragColor = vec4(mix(a, b, k) * ex, al);
      #include <colorspace_fragment>
    }`,
  side: THREE.BackSide, transparent: true, depthWrite: false, fog: false
});
const backdrop = new THREE.Mesh(new THREE.CylinderGeometry(BD_R, BD_R, BD_H, 72, 1, true), bdMat);
backdrop.rotation.y = Math.PI / 2;
backdrop.frustumCulled = false;
backdrop.renderOrder = -9.5;
backdrop.visible = false;
scene.add(backdrop);
let bdActive = false;

// 漂浮粒子（气泡/花粉/灯笼…）
const NP = 170;
const pArr = new Float32Array(NP * 3);
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
const pMat = new THREE.PointsMaterial({ map: glowTex(), size: 0.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff });
const pts = new THREE.Points(pGeo, pMat);
pts.frustumCulled = false;
scene.add(pts);
function seedParticles(cx, cz) {
  for (let i = 0; i < NP; i++) {
    pArr[i * 3] = cx + (Math.random() - 0.5) * 70;
    pArr[i * 3 + 1] = Math.random() * 22;
    pArr[i * 3 + 2] = cz - Math.random() * 90 + 10;
  }
  pGeo.attributes.position.needsUpdate = true;
}

/* ---------- 世界与角色 ---------- */
const world = new World(scene);
const player = makePlayer();
player.root.scale.setScalar(1.18);
player.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
scene.add(player.root, player.shadow);
const P = makeParams();

/* ---------- 状态 ---------- */
let state = 'menu'; // menu | play | dying | over
let paused = false;
const ORBIT_PITCH = 0.3, ORBIT_DIST = 5.4;
let orbitYaw = 0, orbitPitch = ORBIT_PITCH, orbitDist = ORBIT_DIST, orbitIdle = 0, dragging = false;
const orbitActive = () => settings.orbit;
const orbitInput = () => settings.orbit || state === 'menu' || state === 'over';
let d = 0, px = 0, laneIdx = 0, jy = 0, vy = 0;
let hearts = 3, score = 0, orbs = 0, butterflies = 0, creaturesBeaten = 0;
let boostT = 0, boostK = 0, slowT = 0, slowK = 0, invuln = 0, shake = 0, dyingT = 0;
let T = 0, lastBiome = -1, chase = null, chaseLap = -1;
let best = +localStorage.getItem('dr-best') || 0;
const pops = [];
const baseSpeed = (x) => 13 + Math.min(x / 90, 9);
const camPos = new THREE.Vector3();
let camInit = false;

/* ---------- UI ---------- */
const hud = $('hud'), elDist = $('dist'), elScore = $('score'), elHearts = $('hearts'), elBiome = $('biome');
const boostWrap = $('boostWrap'), boostFill = $('boostBar').firstElementChild;
const chaseEl = $('chase'), chaseLbl = $('chaseLbl'), chaseFill = $('chaseBar').firstElementChild;
const toastEl = $('toast'), speedFx = $('speed'), flashFx = $('flash');
let toastTimer = 0;
function toast(t, s = '', ms = 2600) {
  toastEl.querySelector('.t').textContent = t;
  toastEl.querySelector('.s').textContent = s;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}
const showHearts = () => (elHearts.textContent = '❤️'.repeat(hearts) + '🤍'.repeat(3 - hearts));
$('bestMenu').textContent = best ? `最高分 ${best}` : '';

/* ---------- 流程 ---------- */
function resetRun() {
  world.reset();
  d = location.hostname.endsWith('localhost') ? +new URLSearchParams(location.search).get('d') || 0 : 0; px = 0; laneIdx = 0; jy = 0; vy = 0;
  hearts = 3; score = 0; orbs = 0; butterflies = 0; creaturesBeaten = 0;
  boostT = boostK = slowT = slowK = invuln = shake = dyingT = 0;
  lastBiome = -1; chaseLap = -1;
  clearChase();
  camInit = false;
  showHearts();
}
function startGame() {
  audio.init();
  resetRun();
  state = 'play';
  $('menu').classList.add('hidden');
  $('over').classList.add('hidden');
  hud.style.display = 'block';
  toast(BIOMES[0].name, BIOMES[0].sub);
  lastBiome = 0;
  audio.setBiome(0);
}
function endGame() {
  state = 'dying';
  dyingT = 0;
  audio.over();
}
function showOver() {
  state = 'over';
  const total = Math.floor(score);
  const isNew = total > best;
  if (isNew) {
    best = total;
    localStorage.setItem('dr-best', String(best));
  }
  $('stats').innerHTML = `距离 <b>${Math.floor(d)} m</b><br>得分 <b>${total}</b>${isNew ? ' <span class="best">新纪录！</span>' : ''}<br>光点 ${orbs} · 蝴蝶 ${butterflies} · 超越巨兽 ${creaturesBeaten}<br><span class="best">最高分 ${best}</span>`;
  hud.style.display = 'none';
  $('over').classList.remove('hidden');
}
$('start').onclick = startGame;
$('again').onclick = startGame;
$('mute').onclick = () => ($('mute').textContent = audio.toggle() ? '🔇' : '🔊');
$('mute').textContent = audio.muted ? '🔇' : '🔊';

/* ---------- 输入 ---------- */
function move(dir) {
  if (state !== 'play') return;
  laneIdx = clamp(laneIdx + dir, -1, 1);
}
function jump() {
  if (state === 'menu' || state === 'over') return;
  if (state === 'play' && jy <= 0.001) {
    vy = 10.5;
    audio.jump();
  }
}
addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const k = e.key;
  if (k === 'ArrowLeft' || k === 'a' || k === 'A') move(-1);
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') move(1);
  else if (k === ' ' || k === 'ArrowUp' || k === 'w' || k === 'W') {
    e.preventDefault();
    jump();
  } else if (k === 'Enter' && (state === 'menu' || state === 'over')) startGame();
  else if (k === 'm' || k === 'M') $('mute').click();
  else if (k === 'Escape' || k === 'p' || k === 'P') toggleSettings();
  else if (k === 'c' || k === 'C') toggleOrbit();
  else if (k === 'r' || k === 'R') { orbitYaw = 0; orbitPitch = ORBIT_PITCH; orbitDist = ORBIT_DIST; }
});
let sx = 0, sy = 0, sActive = false, sT = 0, sMoved = 0, lastTapT = 0, laneBeforeTap = 0;
const ptrs = new Map();
let pinch0 = 0, pinchD0 = 0;
canvas.addEventListener('pointerdown', (e) => {
  sx = e.clientX; sy = e.clientY; sActive = true; sT = performance.now(); sMoved = 0;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (orbitInput()) {
    dragging = true;
    orbitIdle = 0;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
      pinchD0 = orbitDist;
    }
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (orbitInput()) {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    sMoved += Math.abs(dx) + Math.abs(dy);
    orbitIdle = 0;
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      orbitDist = clamp(pinchD0 * (pinch0 / Math.max(10, Math.hypot(a.x - b.x, a.y - b.y))), 2.5, 14);
    } else {
      orbitYaw -= dx * 0.009;
      orbitPitch = clamp(orbitPitch + dy * 0.006, -0.05, 1.35);
    }
    return;
  }
  if (!sActive) return;
  const dx = e.clientX - sx, dy = e.clientY - sy;
  if (dy < -50 && Math.abs(dy) > Math.abs(dx) * 1.2) {
    jump();
    sActive = false;
  }
});
function endPtr(e) {
  ptrs.delete(e.pointerId);
  if (!ptrs.size) dragging = false;
}
canvas.addEventListener('pointerup', (e) => {
  endPtr(e);
  const dist = Math.hypot(e.clientX - sx, e.clientY - sy);
  if (sActive && state === 'play' && !paused && dist < 14 && sMoved < 14 && performance.now() - sT < 450) {
    const fx = e.clientX / innerWidth;
    // 左 35% 向左，右 35% 向右，中间 30% 跳跃
    if (fx < 0.35) move(-1);
    else if (fx > 0.65) move(1);
    else jump();
  }
  sActive = false;
});
canvas.addEventListener('pointercancel', endPtr);
canvas.addEventListener('wheel', (e) => {
  if (!orbitInput()) return;
  e.preventDefault();
  orbitDist = clamp(orbitDist * (1 + e.deltaY * 0.001), 2.5, 14);
  orbitIdle = 0;
}, { passive: false });
canvas.addEventListener('dblclick', () => { if (state === 'play') return; orbitYaw = 0; orbitPitch = ORBIT_PITCH; orbitDist = ORBIT_DIST; });

/* ---------- 追逐事件 ---------- */
function clearChase() {
  if (chase) scene.remove(chase.g);
  chase = null;
}
function startChase(b) {
  chaseLap = b.lap;
  const cfg = CREATURES[b.i];
  const g = makeCreature(b.i);
  scene.add(g);
  chase = { g, cfg, cd: d + 26, t: 0, side: b.lap % 2 ? 1 : -1, state: 'run', out: 0 };
  toast(`追上${cfg.name}！`, '靠蝴蝶加速，超过它', 2600);
}
function updateChase(dt) {
  if (!chase) return;
  const c = chase;
  c.t += dt;
  const sp = baseSpeed(d) * (c.state === 'run' ? 1.03 : 1.6);
  c.cd += sp * dt;
  const x = roadX(c.cd) + c.side * c.cfg.off;
  c.g.position.set(x, c.cfg.y + Math.sin(T * 1.2) * 0.4, -c.cd);
  c.g.rotation.y = yawAt(c.cd) + c.side * (c.cfg.off ? 0.55 : 0) + Math.sin(T * 0.9) * 0.08;
  c.g.userData.tail.rotation.y = Math.sin(T * 5) * 0.45;
  const gap = c.cd - d;
  if (c.state === 'run') {
    chaseEl.style.opacity = 1;
    chaseLbl.textContent = `${c.cfg.name}  ${gap > 0 ? '落后 ' + Math.ceil(gap) : '领先 ' + Math.ceil(-gap)} m`;
    chaseFill.style.width = clamp((1 - gap / 70) * 100, 0, 100) + '%';
    if (d > c.cd + 4) {
      c.state = 'won';
      score += 500;
      creaturesBeaten++;
      audio.win();
      toast(`超过了${c.cfg.name}！`, '+500', 2600);
      chaseEl.style.opacity = 0;
    } else if (c.t > 36 || gap > 95) {
      c.state = 'lost';
      toast(`${c.cfg.name}游走了`, '', 2000);
      chaseEl.style.opacity = 0;
    }
  } else {
    c.out += dt;
    if (c.out > 4) clearChase();
  }
}

/* ---------- 碰撞/拾取 ---------- */
function pop(x, y, z, color) {
  const s = glowSprite(color, 1, 1);
  s.material = s.material.clone();
  s.position.set(x, y, z);
  scene.add(s);
  pops.push({ s, t: 0 });
}
function hit() {
  hearts--;
  showHearts();
  invuln = 1.6;
  slowT = 1.0;
  boostT = 0;
  shake = settings.shake ? 0.5 : 0;
  flashFx.style.opacity = settings.shake ? 1 : 0.4;
  audio.hit();
  if (hearts <= 0) endGame();
}
function checkItems() {
  for (const c of world.near(d)) {
    for (const it of c.items) {
      if (it.dead) continue;
      const dd = it.d - d;
      if (dd > 1.5 || dd < -1.3) continue;
      const lat = Math.abs(px - it.lane * LANE);
      if (it.type === 'obstacle') {
        if (dd < 1.0 && dd > -0.8 && lat < 1.0 && jy < it.h - 0.15 && invuln <= 0) hit();
      } else if (lat < 1.4 && Math.abs(dd) < 1.3) {
        it.dead = true;
        it.mesh.visible = false;
        const p = it.mesh.position;
        if (it.type === 'orb') {
          score += 10; orbs++;
          audio.orb();
          pop(p.x, 1, p.z, 0xffc23a);
        } else {
          score += 25; butterflies++;
          boostT = Math.max(boostT, 4);
          audio.butterfly();
          pop(p.x, 1.5, p.z, 0x6fe3ff);
        }
      }
    }
  }
}

/* ---------- 环境（天空/雾/光） ---------- */
function applyEnv(cam) {
  paramsAt(d, P);
  skyMat.uniforms.top.value.copy(P.skyTop);
  skyMat.uniforms.bot.value.copy(P.skyBot);
  scene.fog.color.copy(P.fog);
  scene.fog.near = P.fogN;
  scene.fog.far = P.fogF;
  renderer.setClearColor(P.fog);
  hemi.color.copy(P.hemiSky);
  hemi.groundColor.copy(P.hemiGround);
  hemi.intensity = P.hemiI;
  sun.color.copy(P.dir);
  sun.intensity = P.dirI;
  sky.position.copy(cam.position);
  stars.position.copy(cam.position);
  stars.material.opacity = bdActive ? 0 : P.night;
  moon.position.set(cam.position.x - 120, cam.position.y + 150, cam.position.z - 380);
  moonCore.position.copy(moon.position);
  moon.material.opacity = bdActive ? 0 : P.moon * 0.6;
  moonCore.material.opacity = bdActive ? 0 : P.moon;
  pMat.color.copy(P.pcolor);
  pMat.size = P.psize;
  {
    const b = blendAt(d);
    const ta = bdTex[b.i], tb = bdTex[b.j];
    bdActive = !!(ta && tb);
    backdrop.visible = bdActive;
    if (bdActive) {
      bdMat.uniforms.tA.value = ta;
      bdMat.uniforms.tB.value = tb;
      bdMat.uniforms.k.value = b.k;
      backdrop.position.set(cam.position.x, cam.position.y + BD_H * (0.5 - BD_HORIZON), cam.position.z);
    }
  }
  for (const rg of ridges) {
    const u = rg.mesh.material.uniforms;
    u.uCol.value.copy(P.fog).lerp(P.ridgeA, rg.mix);
    u.uH.value = P.ridgeH * rg.hk;
    u.uStep.value = P.ridgeStep;
    rg.mesh.position.set(cam.position.x, cam.position.y - 10, cam.position.z);
    rg.mesh.visible = !bdActive;
  }

  bloom.strength = P.bloom;
  roadMat.emissive.copy(P.edge).multiplyScalar(0.05);
  // 太阳光晕
  sunHalo.position.set(cam.position.x + 60, cam.position.y + 75, cam.position.z - 380);
  sunCore.position.copy(sunHalo.position);
  sunHalo.material.color.copy(P.dir);
  sunCore.material.color.copy(P.dir).lerp(new THREE.Color(1, 1, 1), 0.5).multiplyScalar(2.6);
  sunHalo.material.opacity = P.sunI * 0.12;
  sunCore.material.opacity = P.sunI * 0.9;
  // 云
  cloudMat.color.copy(P.skyBot).lerp(new THREE.Color(1, 1, 1), 0.85);
  cloudMat.opacity = P.clouds * 0.42;
  for (const c of clouds) {
    const u = c.userData;
    u.x += u.sp * 0.016;
    c.position.set(cam.position.x + u.x, u.y, cam.position.z + u.z);
    c.visible = P.clouds > 0.02;
  }
  // 光柱
  shaftMat.opacity = P.shafts * 0.2;
  for (const m of shafts) {
    const u = m.userData;
    if (-u.z - 0 < -(cam.position.z) - 20 || u.z > cam.position.z + 20) {
      u.z = cam.position.z - 40 - Math.random() * 150;
      u.x = (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 32);
    }
    m.position.set(roadX(-u.z) + u.x, 30, u.z);
    m.visible = P.shafts > 0.02;
    m.rotation.y = Math.sin(T * 0.3 + u.k) * 0.3;
  }
  // 焦散
  caustics.forEach((m, k) => {
    m.visible = P.caustic > 0.02;
    m.material.opacity = P.caustic * (k ? 0.3 : 0.45);
    m.material.color.copy(P.edge).lerp(new THREE.Color(1, 1, 1), 0.5);
    const cx = cam.position.x, cz = cam.position.z - 70;
    m.position.set(cx, 0.045 + k * 0.004, cz);
    const t = m.material.map;
    const rx = t.repeat.x, ry = t.repeat.y;
    t.offset.set(cx / 10 * (rx / 14) * 1 + T * (k ? -0.03 : 0.025), -cz / 10 * 1 + T * (k ? 0.04 : -0.02));
  });
}
function updateParticles(dt, cam) {
  const rise = P.prise;
  for (let i = 0; i < NP; i++) {
    const k = i * 3;
    pArr[k + 1] += rise * dt;
    pArr[k] += Math.sin(T * 0.5 + i) * 0.3 * dt;
    if (pArr[k + 1] > 24) pArr[k + 1] = 0;
    if (pArr[k + 1] < 0) pArr[k + 1] = 24;
    if (pArr[k + 2] > cam.position.z + 14) {
      pArr[k + 2] -= 100;
      pArr[k] = cam.position.x + (Math.random() - 0.5) * 70;
    }
    if (pArr[k] > cam.position.x + 40) pArr[k] -= 80;
    else if (pArr[k] < cam.position.x - 40) pArr[k] += 80;
  }
  pGeo.attributes.position.needsUpdate = true;
}

/* ---------- 主循环 ---------- */
let last = performance.now();
let fpsAcc = 0, fpsN = 0, perfT = 0, perfN = 0, perfWarm = true;
const fpsEl = $('fps');
const _dir = new THREE.Vector3();
function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = (now - last) / 1000;
  last = now;
  fpsAcc += rawDt; fpsN++;
  if (fpsAcc > 0.5) { fpsEl.textContent = Math.round(fpsN / fpsAcc) + ' FPS'; fpsAcc = fpsN = 0; }
  if (paused) { composer.render(0); return; }
  // 自适应画质：持续低帧率时自动降一档（跳过开局预热窗口）
  if (state === 'play') {
    perfT += rawDt; perfN++;
    if (perfT > 4) {
      const f = perfN / perfT;
      perfT = perfN = 0;
      if (perfWarm) perfWarm = false;
      else if (f < 32 && settings.quality !== 'low') {
        settings.quality = settings.quality === 'high' ? 'medium' : 'low';
        saveSettings(); applySettings(); syncSettingsUI();
        toast('已自动降低画质以保证流畅', '可在设置里调回', 2800);
      }
    }
  } else { perfT = perfN = 0; perfWarm = true; }
  const dt = Math.min(rawDt, 0.05);
  T += dt;

  const playing = state === 'play';
  // 速度
  boostT = Math.max(0, boostT - dt);
  slowT = Math.max(0, slowT - dt);
  invuln = Math.max(0, invuln - dt);
  boostK += ((boostT > 0 ? 1 : 0) - boostK) * Math.min(1, dt * 3);
  slowK += ((slowT > 0 ? 1 : 0) - slowK) * Math.min(1, dt * 6);
  let speed;
  if (state === 'menu') speed = 9;
  else if (state === 'play') speed = baseSpeed(d) * (1 + 0.5 * boostK) * (1 - 0.5 * slowK);
  else if (state === 'dying') speed = Math.max(0, 8 * (1 - dyingT / 1.2));
  else speed = 0;
  d += speed * dt;

  // 横移/跳跃
  const targetX = laneIdx * LANE;
  px += (targetX - px) * Math.min(1, dt * 11);
  if (jy > 0 || vy > 0) {
    vy -= 28 * dt;
    jy += vy * dt;
    if (jy <= 0) { jy = 0; vy = 0; }
  }

  world.update(d);
  world.animate(T, dt, d);

  if (playing) {
    checkItems();
    const b = blendAt(d);
    if (b.i !== lastBiome) {
      if (lastBiome >= 0) toast(BIOMES[b.i].name, BIOMES[b.i].sub);
      lastBiome = b.i;
      audio.setBiome(b.i);
    }
    if (!chase && b.lap !== chaseLap && b.t > 0.2 && b.t < 0.5) startChase(b);
    score += speed * dt * 0.1;
  } else if (state === 'dying') {
    dyingT += dt;
    if (dyingT > 1.3) showOver();
  }
  updateChase(dt);

  // 玩家
  const x = roadX(d) + px, yaw = yawAt(d);
  player.root.position.set(x, jy, -d);
  player.root.rotation.y = yaw;
  player.tilt.rotation.z = clamp((px - targetX) * 0.16, -0.4, 0.4) + (state === 'dying' ? dyingT * 0.8 : 0);
  player.tilt.rotation.x = -clamp(vy * 0.015, -0.2, 0.2);
  player.update(d, T, speed, clamp((targetX - px) * 0.25, -0.4, 0.4));
  player.flash(invuln <= 0 || Math.floor(T * 14) % 2 === 0);
  player.shadow.position.set(x, 0.08, -d);
  player.shadow.rotation.y = yaw;
  player.shadow.material.opacity = 0.14 * clamp(1 - jy / 3, 0.3, 1);

  // 相机
  const free = orbitActive();
  if (free && settings.autoCenter && !dragging && state === 'play') {
    orbitIdle += dt;
    if (orbitIdle > 2.5) {
      const k = 1 - Math.exp(-dt * 2.2);
      orbitYaw -= Math.atan2(Math.sin(orbitYaw), Math.cos(orbitYaw)) * k;
      orbitPitch += (ORBIT_PITCH - orbitPitch) * k;
      orbitDist += (ORBIT_DIST - orbitDist) * k;
    }
  }
  const back = (free ? orbitDist : 6.4) + boostK * 0.9;
  const up = free ? 0 : 3.9 + jy * 0.4;
  let want;
  if (free || state === 'menu' || state === 'over') {
    const a = orbitYaw, cp = Math.cos(orbitPitch);
    const lx = Math.sin(a) * cp * back, ly = Math.sin(orbitPitch) * back, lz = Math.cos(a) * cp * back;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    want = new THREE.Vector3(x + lx * cy + lz * sy, 1.15 + jy * 0.6 + ly, -d - lx * sy + lz * cy);
  } else {
    const cx = x - Math.sin(yaw) * back, cz = -d + Math.cos(yaw) * back;
    want = new THREE.Vector3(cx - px * 0.35, up + 0.3, cz);
  }
  if (!camInit) { camPos.copy(want); camInit = true; }
  camPos.lerp(want, 1 - Math.exp(-dt * (free ? 12 : 7)));
  shake = Math.max(0, shake - dt * 1.6);
  camera.position.copy(camPos);
  camera.position.x += (Math.random() - 0.5) * shake * 0.6;
  camera.position.y += (Math.random() - 0.5) * shake * 0.6;
  if (free || state === 'menu' || state === 'over') {
    const lead = Math.max(0, Math.cos(orbitYaw)) * 4;
    camera.lookAt(x - Math.sin(yaw) * lead * 0 + (roadX(d + lead) - roadX(d)), 1.2 + jy * 0.5, -d - lead);
  } else camera.lookAt(roadX(d + 15) + px * 0.5, 0.2 + jy * 0.5, -d - 15);
  const aspect = innerWidth / innerHeight;
  camera.fov = lerp(camera.fov, 54 + boostK * 16 + (aspect < 1 ? 16 : 0), Math.min(1, dt * 4));
  camera.updateProjectionMatrix();

  applyEnv(camera);
  updateParticles(dt, camera);
  {
    const sx = Math.round(x / 0.6) * 0.6, sz = Math.round((-d - 12) / 0.6) * 0.6;
    sun.target.position.set(sx, 0, sz);
    sun.position.set(sx - 14, 26, sz + 12);
  }

  // 特效
  for (let i = pops.length - 1; i >= 0; i--) {
    const p = pops[i];
    p.t += dt;
    p.s.scale.setScalar(1 + p.t * 7);
    p.s.material.opacity = Math.max(0, 1 - p.t / 0.4);
    if (p.t > 0.4) {
      scene.remove(p.s);
      p.s.material.dispose();
      pops.splice(i, 1);
    }
  }

  // HUD
  if (playing || state === 'dying') {
    elDist.textContent = Math.floor(d) + ' m';
    elScore.textContent = '得分 ' + Math.floor(score);
    elBiome.textContent = BIOMES[blendAt(d).i].name;
    boostWrap.style.opacity = boostT > 0 ? 1 : 0;
    boostFill.style.width = (boostT / 4) * 100 + '%';
  }
  speedFx.style.opacity = settings.speedlines ? (boostK * 0.85).toFixed(2) : 0;
  flashFx.style.opacity = Math.max(0, +flashFx.style.opacity - dt * 2.5);
  audio.wind(speed, boostK);
  composer.render(dt);
}

/* ---------- 设置菜单 ---------- */
const setEl = $('settings');
function updatePostRes() {
  const v = new THREE.Vector2();
  renderer.getDrawingBufferSize(v);
  paintPass.uniforms.res.value.copy(v);
  paintPass.uniforms.step.value = Math.max(1, v.y / 720);
  gradePass.uniforms.res.value.copy(v);
}
function applySettings() {
  const mobCap = isMobile ? 1.5 : 2;
  const pr = { low: 1, medium: Math.min(1.25, mobCap), high: mobCap }[settings.quality] || 1;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pr));
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(innerWidth, innerHeight);
  bloom.enabled = settings.bloom && settings.quality !== 'low';
  gtao.enabled = settings.ao && settings.quality === 'high';
  paintPass.enabled = settings.paint && settings.quality !== 'low';
  paintPass.uniforms.R.value = settings.quality === 'high' ? 3 : 2;
  gradePass.uniforms.grain.value = settings.paint ? 0.035 : 0.0;
  updatePostRes();
  const sh = settings.shadows && settings.quality !== 'low';
  sun.castShadow = sh;
  renderer.shadowMap.autoUpdate = sh;
  audio.setVolumes(settings.music, settings.sfx);
  fpsEl.style.display = settings.fps ? 'block' : 'none';
  $('camBtn').classList.toggle('on', settings.orbit);
}
function toggleOrbit() {
  settings.orbit = !settings.orbit;
  orbitYaw = 0; orbitPitch = ORBIT_PITCH; orbitDist = ORBIT_DIST; orbitIdle = 0;
  saveSettings(); applySettings(); syncSettingsUI();
}
function syncSettingsUI() {
  $('sMusic').value = Math.round(settings.music * 100);
  $('sSfx').value = Math.round(settings.sfx * 100);
  $('vMusic').textContent = Math.round(settings.music * 100);
  $('vSfx').textContent = Math.round(settings.sfx * 100);
  $('sPaint').checked = settings.paint;
  $('sAo').checked = settings.ao;
  $('sBloom').checked = settings.bloom;
  $('sShadows').checked = settings.shadows;
  $('sShake').checked = settings.shake;
  $('sSpeed').checked = settings.speedlines;
  $('sFps').checked = settings.fps;
  $('sOrbit').checked = settings.orbit;
  $('sCenter').checked = settings.autoCenter;
  document.querySelectorAll('#sQuality button').forEach((b) => b.classList.toggle('on', b.dataset.v === settings.quality));
}
let setReturn = 'play';
function openSettings() {
  if (!setEl.classList.contains('hidden')) return;
  syncSettingsUI();
  if (state === 'play') { paused = true; setReturn = 'play'; } else setReturn = state;
  setEl.classList.remove('hidden');
}
function closeSettings() {
  setEl.classList.add('hidden');
  paused = false;
  last = performance.now();
  saveSettings();
}
function toggleSettings() {
  if (setEl.classList.contains('hidden')) {
    if (state === 'dying') return;
    openSettings();
  } else closeSettings();
}
const bind = (id, key, fn) => $(id).addEventListener('input', () => { fn(); saveSettings(); applySettings(); syncSettingsUI(); });
bind('sMusic', 'music', () => (settings.music = $('sMusic').value / 100));
bind('sSfx', 'sfx', () => { settings.sfx = $('sSfx').value / 100; audio.orb(); });
bind('sPaint', 'paint', () => (settings.paint = $('sPaint').checked));
bind('sAo', 'ao', () => (settings.ao = $('sAo').checked));
bind('sBloom', 'bloom', () => (settings.bloom = $('sBloom').checked));
bind('sShadows', 'shadows', () => (settings.shadows = $('sShadows').checked));
bind('sShake', 'shake', () => (settings.shake = $('sShake').checked));
bind('sSpeed', 'speedlines', () => (settings.speedlines = $('sSpeed').checked));
bind('sFps', 'fps', () => (settings.fps = $('sFps').checked));
bind('sOrbit', 'orbit', () => { settings.orbit = $('sOrbit').checked; orbitYaw = 0; orbitPitch = ORBIT_PITCH; orbitDist = ORBIT_DIST; });
bind('sCenter', 'autoCenter', () => (settings.autoCenter = $('sCenter').checked));
$('camBtn').onclick = toggleOrbit;
document.querySelectorAll('#sQuality button').forEach((b) => (b.onclick = () => { settings.quality = b.dataset.v; saveSettings(); applySettings(); syncSettingsUI(); }));
$('sReset').onclick = () => { resetSettings(); applySettings(); syncSettingsUI(); };
$('sClose').onclick = closeSettings;
$('gear').onclick = () => { audio.init(); toggleSettings(); };
$('menuSettings').onclick = openSettings;
setEl.addEventListener('pointerdown', (e) => e.stopPropagation());

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  updatePostRes();
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
applySettings();
seedParticles(0, 0);
resetRun();
requestAnimationFrame(frame);

// 方便调试
if (location.hostname.endsWith('localhost')) {
  const q = new URLSearchParams(location.search);
  if (q.has('yaw')) orbitYaw = +q.get('yaw');
  if (q.has('pitch')) orbitPitch = +q.get('pitch');
  if (q.has('dist')) orbitDist = +q.get('dist');
  if (q.has('orbit')) settings.orbit = true;
}
window.__game = { get state() { return state; }, get d() { return d; }, get hearts() { return hearts; }, start: startGame, setD(v) { d = v; world.reset(); } };
