import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { toon, basic, setBar, glowSprite } from './util.js';

/* ---------- 几何体 ---------- */
const taper = new THREE.CylinderGeometry(0.74, 1, 1, 12); // 中心在原点，+y 端更细
const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
const box = new THREE.BoxGeometry(1, 1, 1);
const sph = new THREE.SphereGeometry(0.5, 16, 12);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/* ---------- 描边（倒壳法，屏幕空间恒定宽度） ---------- */
const outlineMat = new THREE.MeshBasicMaterial({ color: 0x23140f, side: THREE.BackSide });
outlineMat.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader.replace(
    '#include <project_vertex>',
    `#include <project_vertex>
     vec3 nn = normalize(normalMatrix * normal);
     gl_Position.xy += normalize(nn.xy + 1e-5) * 0.0055 * gl_Position.w;`
  );
};

/* ---------- 程序化纹理 ---------- */
function strawTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#e9c66f';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 40; i++) {
    g.strokeStyle = i % 2 ? 'rgba(160,110,40,0.35)' : 'rgba(255,235,170,0.5)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, i * 3.2);
    g.lineTo(128, i * 3.2 + (i % 3));
    g.stroke();
  }
  for (let i = 0; i < 24; i++) {
    g.strokeStyle = 'rgba(150,100,30,0.25)';
    g.beginPath();
    g.moveTo(i * 5.4, 0);
    g.lineTo(i * 5.4 + 3, 128);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function denimTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#34497d';
  g.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 64; i += 2) {
    g.fillStyle = i % 4 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
    g.fillRect(i, 0, 1, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------- 两段骨骼 IK ---------- */
const t1 = V(0, 0, 0), t2 = V(0, 0, 0), t3 = V(0, 0, 0);
function ik(H, F, l1, l2, pole, out) {
  const d = t1.subVectors(F, H);
  let dist = d.length();
  dist = Math.max(Math.abs(l1 - l2) + 1e-3, Math.min(l1 + l2 - 1e-3, dist));
  const dir = t2.copy(d).normalize();
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const p = t3.copy(pole);
  p.addScaledVector(dir, -p.dot(dir)).normalize();
  out.copy(H).addScaledVector(dir, a).addScaledVector(p, h);
}

export function makePlayer() {
  const root = new THREE.Group();
  const tilt = new THREE.Group();
  root.add(tilt);

  /* 材质 */
  const teal = toon(0x2a9d94), tealDark = toon(0x1d6f6a);
  const chrome = toon(0xd9dde2), rubber = toon(0x24262b), leather = toon(0x8c5a34);
  const skin = toon(0xf1c6a0), shirt = toon(0xe9e2d2), shirtShade = toon(0xcfc6b2);
  const jeansMat = new THREE.MeshToonMaterial({ color: 0xffffff, map: denimTexture(), gradientMap: toon(0xffffff).gradientMap });
  const hairMat = toon(0x3b2216), scarfMat = new THREE.MeshToonMaterial({ color: 0xe8312f, gradientMap: toon(0xffffff).gradientMap, side: THREE.DoubleSide });
  const strawTex = strawTexture();
  strawTex.repeat.set(2, 2);
  const strawMat = new THREE.MeshToonMaterial({ map: strawTex, gradientMap: toon(0xffffff).gradientMap, side: THREE.DoubleSide });

  const add = (mesh, parent = tilt) => (parent.add(mesh), mesh);
  const bar = (a, b, r, mat, parent = tilt) => {
    const m = new THREE.Mesh(cyl, mat);
    m.scale.x = m.scale.z = r * 2;
    setBar(m, a, b);
    return add(m, parent);
  };
  const limb = (mat, r) => {
    const m = new THREE.Mesh(taper, mat);
    m.scale.x = m.scale.z = r * 2;
    return add(m);
  };
  const ball = (x, y, z, r, mat, parent = tilt) => {
    const m = new THREE.Mesh(sph, mat);
    m.scale.setScalar(r * 2);
    m.position.set(x, y, z);
    return add(m, parent);
  };

  /* ===== 车轮 ===== */
  const R = 0.365;
  const tireGeo = new THREE.TorusGeometry(0.335, 0.034, 10, 40).rotateY(Math.PI / 2);
  const rimGeo = new THREE.TorusGeometry(0.30, 0.009, 6, 40).rotateY(Math.PI / 2);
  function makeWheel(parent, z) {
    const w = new THREE.Group();
    w.position.set(0, R, z);
    w.add(new THREE.Mesh(tireGeo, rubber), new THREE.Mesh(rimGeo, chrome));
    for (let i = 0; i < 8; i++) {
      const sp = new THREE.Mesh(box, chrome);
      sp.scale.set(0.006, 0.6, 0.006);
      sp.rotation.x = (i * Math.PI) / 8;
      sp.userData.noOutline = true;
      w.add(sp);
    }
    const hub = new THREE.Mesh(sph, chrome);
    hub.scale.set(0.07, 0.07, 0.07);
    w.add(hub);
    parent.add(w);
    return w;
  }
  const front = new THREE.Group(); // 转向组，绕车头管竖轴转动
  const FZ = -0.4;
  front.position.set(0, 0, FZ);
  tilt.add(front);
  const wheelF = makeWheel(front, -0.62 - FZ);
  const wheelR = makeWheel(tilt, 0.62);

  const fenderGeo = (arc) => new THREE.TorusGeometry(0.385, 0.012, 6, 24, arc).rotateZ(Math.PI / 2 - arc / 2).rotateY(Math.PI / 2);
  const fF = new THREE.Mesh(fenderGeo(Math.PI * 0.85), teal);
  fF.scale.x = 4.5;
  fF.position.set(0, R, -0.62 - FZ);
  front.add(fF);
  const fR = new THREE.Mesh(fenderGeo(Math.PI * 0.9), teal);
  fR.scale.x = 4.5;
  fR.position.set(0, R, 0.62);
  tilt.add(fR);

  /* ===== 车架 ===== */
  const Rax = V(0, R, 0.62), BB = V(0, 0.32, 0.12), ST = V(0, 0.92, 0.28), HT = V(0, 0.96, -0.4), HB = V(0, 0.84, -0.4), DT = V(0, 0.5, -0.3);
  bar(Rax, BB, 0.02, teal);
  bar(BB, ST, 0.024, teal);
  bar(ST, Rax, 0.016, teal);
  bar(ST, HT, 0.024, teal);
  bar(BB, HB, 0.026, teal);
  bar(V(0, 0.86, 0.1), V(0, 0.9, -0.3), 0.012, tealDark);
  // 前叉(两片) + 车头管
  for (const s of [-1, 1]) {
    bar(V(0.035 * s, 0.9, 0), V(0.04 * s, R, -0.62 - FZ), 0.014, chrome, front);
  }
  bar(V(0, 0.82, 0), V(0, 1.0, 0), 0.02, tealDark, front);
  // 车把
  const barCurve = new THREE.CatmullRomCurve3([
    V(-0.33, 1.1, -0.26 - FZ), V(-0.29, 1.12, -0.4 - FZ), V(-0.15, 1.12, -0.44 - FZ), V(0.15, 1.12, -0.44 - FZ), V(0.29, 1.12, -0.4 - FZ), V(0.33, 1.1, -0.26 - FZ)
  ]);
  front.add(new THREE.Mesh(new THREE.TubeGeometry(barCurve, 28, 0.013, 6), chrome));
  bar(V(0, 1.0, 0), V(0, 1.12, -0.04), 0.016, chrome, front);
  for (const s of [-1, 1]) {
    const g = new THREE.Mesh(cyl, leather);
    g.scale.set(0.034, 0.1, 0.034);
    g.rotation.x = Math.PI / 2;
    g.position.set(0.32 * s, 1.105, -0.29 - FZ);
    front.add(g);
  }
  // 车铃、车灯、前篮
  ball(0.12, 1.16, -0.44 - FZ, 0.03, chrome, front);
  const lamp = new THREE.Mesh(sph, toon(0xffe9a8));
  lamp.scale.set(0.09, 0.09, 0.1);
  lamp.position.set(0, 1.0, -0.5 - FZ);
  const lampGlow = glowSprite(0xffe08a, 0.7, 0.55);
  lampGlow.position.set(0, 1.0, -0.56 - FZ);
  front.add(lamp, lampGlow);
  const basketSide = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.15, 0.2, 14, 1, true), toon(0xcfa66b, { side: THREE.DoubleSide }));
  basketSide.position.set(0, 0.99, -0.72 - FZ);
  const basketBase = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.02, 14), toon(0xb48851));
  basketBase.position.set(0, 0.89, -0.72 - FZ);
  front.add(basketSide, basketBase);
  [[-0.06, 0xff6b8b], [0.05, 0xffd23f], [0.0, 0xffffff], [0.09, 0xff9f43]].forEach(([x, c], i) => {
    const f = ball(x, 1.1 + (i % 2) * 0.03, -0.72 - FZ + (i - 1.5) * 0.04, 0.045, toon(c), front);
    f.userData.noOutline = true;
  });
  bar(V(0, 0.9, 0), V(0, 0.9, -0.32), 0.014, tealDark, front);
  // 鞍座 + 货架 + 睡袋卷
  const seat = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.05, 0.3, 3, 0.02), leather);
  seat.position.set(0, 0.945, 0.3);
  tilt.add(seat);
  const rack = new THREE.Mesh(new RoundedBoxGeometry(0.28, 0.025, 0.42, 2, 0.01), rubber);
  rack.position.set(0, 0.72, 0.7);
  tilt.add(rack);
  for (const s of [-1, 1]) bar(V(0.12 * s, 0.72, 0.84), V(0.04 * s, R + 0.1, 0.62), 0.008, chrome);
  const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.46, 16), toon(0x5d9a4b));
  roll.rotation.z = Math.PI / 2;
  roll.position.set(0, 0.86, 0.72);
  tilt.add(roll);
  for (const x of [-0.12, 0.12]) {
    const st = new THREE.Mesh(new THREE.TorusGeometry(0.113, 0.011, 6, 18), leather);
    st.rotation.y = Math.PI / 2;
    st.position.set(x, 0.86, 0.72);
    st.userData.noOutline = true;
    tilt.add(st);
  }
  // 曲柄/牙盘/踏板
  const ring = new THREE.Mesh(cyl, chrome);
  ring.scale.set(0.2, 0.012, 0.2);
  ring.rotation.z = Math.PI / 2;
  ring.position.set(0.045, 0.32, 0.12);
  tilt.add(ring);
  const cranks = [-1, 1].map((s) => ({ s, crank: bar(V(), V(0, 0.1, 0), 0.012, chrome), pedal: new THREE.Mesh(box, rubber) }));
  cranks.forEach((c) => {
    c.pedal.scale.set(0.09, 0.02, 0.1);
    tilt.add(c.pedal);
  });

  /* ===== 骑手 ===== */
  const HIP = V(0, 0.98, 0.3), SHO = V(0, 1.54, 0.06);
  // 躯干
  const torso = new THREE.Mesh(taper, shirt);
  torso.scale.set(0.27, 1, 0.19);
  setBar(torso, HIP, SHO);
  tilt.add(torso);
  const waist = ball(0, 0.98, 0.3, 0.2, jeansMat);
  waist.scale.set(0.3, 0.24, 0.26);
  const chest = ball(0, 1.5, 0.07, 0.19, shirt);
  chest.scale.set(0.34, 0.24, 0.24);
  // 颈、头
  bar(V(0, 1.58, 0.05), V(0, 1.7, 0.0), 0.045, skin);
  const head = ball(0, 1.78, 0.0, 0.115, skin);
  head.scale.set(0.23, 0.25, 0.23);
  // 头发
  const hairBack = ball(0, 1.77, 0.045, 0.12, hairMat);
  hairBack.scale.set(0.25, 0.27, 0.235);
  const tail = [];
  for (let i = 0; i < 6; i++) {
    const h = ball(0, 1.7, 0.13, 0.05 - i * 0.004, hairMat);
    tail.push(h);
  }
  // 五官 + 刘海
  const eyeM = basic(0x2a1a14), cheekM = toon(0xf59a8c);
  for (const s of [-1, 1]) {
    const e = ball(0.04 * s, 1.785, -0.105, 0.016, eyeM);
    e.scale.set(0.028, 0.04, 0.02);
    const hl = ball(0.045 * s, 1.795, -0.114, 0.006, basic(0xffffff));
    const brow = bar(V(0.062 * s, 1.822, -0.104), V(0.022 * s, 1.828, -0.11), 0.005, hairMat);
    const ch = ball(0.07 * s, 1.752, -0.095, 0.02, cheekM);
    ch.scale.set(0.045, 0.028, 0.02);
    ch.userData.noOutline = true;
    hl.userData.noOutline = true;
  }
  const nose = ball(0, 1.765, -0.118, 0.012, skin);
  nose.userData.noOutline = true;
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.004, 6, 12, Math.PI), toon(0xb5524a));
  mouth.position.set(0, 1.742, -0.108);
  mouth.rotation.z = Math.PI;
  mouth.userData.noOutline = true;
  tilt.add(mouth);
  const bangs = ball(0, 1.83, -0.055, 0.12, hairMat);
  bangs.scale.set(0.245, 0.11, 0.2);
  // 草帽
  const brimProfile = [[0.1, -0.012], [0.28, 0.0], [0.4, 0.028], [0.425, 0.05], [0.41, 0.05], [0.28, 0.02], [0.1, 0.012]].map(([x, y]) => new THREE.Vector2(x, y));
  const brim = new THREE.Mesh(new THREE.LatheGeometry(brimProfile, 36), strawMat);
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.152, 0.17, 0.12, 24, 1, true), strawMat);
  crown.position.y = 0.06;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.152, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2), strawMat);
  dome.position.y = 0.12;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.174, 0.178, 0.04, 24, 1, true), toon(0xc7342d, { side: THREE.DoubleSide }));
  band.position.y = 0.035;
  const hat = new THREE.Group();
  hat.add(brim, crown, dome, band);
  hat.position.set(0, 1.83, -0.02);
  hat.rotation.x = 0.1;
  hat.scale.setScalar(0.74);
  [brim, crown, dome, band, basketSide].forEach((m) => (m.userData.noOutline = true));
  tilt.add(hat);
  // 腿的固定部件
  const legs = [-1, 1].map((s) => {
    const thigh = limb(jeansMat, 0.075), shin = limb(jeansMat, 0.055);
    const knee = ball(0, 0, 0, 0.058, jeansMat);
    const shoe = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.07, 0.24, 3, 0.03), toon(0xd9453a));
    const sole = new THREE.Mesh(new RoundedBoxGeometry(0.105, 0.022, 0.25, 2, 0.01), toon(0xf6f1e6));
    tilt.add(shoe, sole);
    return { s, thigh, shin, knee, shoe, sole, hip: V(0.105 * s, 0.97, 0.3) };
  });
  // 手臂
  const arms = [-1, 1].map((s) => {
    const upper = limb(shirt, 0.052), lower = limb(skin, 0.038);
    const elbow = ball(0, 0, 0, 0.045, shirtShade);
    const hand = ball(0, 0, 0, 0.042, skin);
    const sho = V(0.185 * s, 1.52, 0.06);
    ball(sho.x, sho.y, sho.z, 0.06, shirt);
    return { s, upper, lower, elbow, hand, sho };
  });
  // 斜挎包
  const bag = new THREE.Mesh(new RoundedBoxGeometry(0.27, 0.21, 0.1, 3, 0.035), leather);
  bag.position.set(-0.27, 1.03, 0.28);
  bag.rotation.z = 0.15;
  tilt.add(bag);
  const flap = new THREE.Mesh(new RoundedBoxGeometry(0.27, 0.1, 0.108, 3, 0.03), toon(0x6e4526));
  flap.position.set(-0.27, 1.09, 0.28);
  flap.rotation.z = 0.15;
  tilt.add(flap);
  bar(V(0.14, 1.6, 0.04), V(-0.26, 1.12, 0.26), 0.016, toon(0x6e4526));
  // 围巾（颈圈 + 两条飘带）
  const neck = ball(0, 1.585, 0.04, 0.085, scarfMat);
  neck.scale.set(0.25, 0.13, 0.21);
  neck.userData.noOutline = false;
  const SN = 16;
  function makeRibbon() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SN + 1) * 2 * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((SN + 1) * 2 * 3), 3));
    const idx = [];
    for (let i = 0; i < SN; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, scarfMat);
    m.frustumCulled = false;
    m.userData.noOutline = true;
    tilt.add(m);
    return m;
  }
  const ribbons = [makeRibbon(), makeRibbon()];
  function updateRibbon(m, k, t, speed) {
    const p = m.geometry.attributes.position.array;
    const len = 0.22 + speed * 0.012;
    for (let i = 0; i <= SN; i++) {
      const s = i / SN;
      const wave = Math.sin(t * 11 - s * 8 + k * 2) * 0.05 * s * (1 + speed / 25);
      const x = (k - 0.5) * 0.1 + (k ? 1 : -1) * s * (0.1 + speed * 0.006) + Math.sin(t * 7 - s * 5 + k) * 0.05 * s;
      const y = 1.58 + s * 0.02 + Math.sin(t * 9 - s * 7 + k * 3) * 0.05 * s;
      const z = 0.1 + s * len;
      const hw = 0.038 + s * 0.03;
      p[i * 6] = x - hw;
      p[i * 6 + 1] = y + wave;
      p[i * 6 + 2] = z;
      p[i * 6 + 3] = x + hw;
      p[i * 6 + 4] = y - wave;
      p[i * 6 + 5] = z;
    }
    m.geometry.attributes.position.needsUpdate = true;
    m.geometry.computeVertexNormals();
  }

  // 影子
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.8, 20).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false })
  );
  shadow.scale.set(0.42, 1, 1.05);
  shadow.position.y = 0.08;

  /* 给所有网格加描边 */
  const parts = [];
  const todo = [];
  tilt.traverse((o) => {
    if (o.isMesh) {
      parts.push(o);
      if (!o.userData.noOutline && o.material !== outlineMat) todo.push(o);
    }
  });
  todo.forEach((o) => {
    const ol = new THREE.Mesh(o.geometry, outlineMat);
    ol.userData.noOutline = true;
    o.add(ol);
    parts.push(ol);
  });

  /* ===== 每帧更新 ===== */
  const knee = V(0, 0, 0), elb = V(0, 0, 0), foot = V(0, 0, 0), pole = V(0, 0, 0), grip = V(0, 0, 0), pedalPos = V(0, 0, 0), BBp = V(0, 0.32, 0.12);
  return {
    root, tilt, shadow,
    update(dist, t, speed, steer = 0) {
      const rot = dist / 0.35;
      wheelR.rotation.x = -rot;
      wheelF.rotation.x = -rot;
      front.rotation.y = steer;
      const ph = dist * 1.55;
      // 踏板与腿
      cranks.forEach((c, i) => {
        const a = ph + (c.s > 0 ? 0 : Math.PI);
        pedalPos.set(0.15 * c.s, 0.32 + Math.sin(a) * 0.175, 0.12 + Math.cos(a) * 0.175);
        const start = V(0.07 * c.s, 0.32, 0.12);
        setBar(c.crank, start, pedalPos);
        c.pedal.position.copy(pedalPos);
        const L = legs[i];
        foot.set(pedalPos.x, pedalPos.y + 0.06, pedalPos.z - 0.015);
        pole.set(0.25 * c.s, 0.1, -1);
        ik(L.hip, foot, 0.46, 0.47, pole, knee);
        setBar(L.thigh, L.hip, knee);
        setBar(L.shin, knee, foot);
        L.knee.position.copy(knee);
        L.shoe.position.set(foot.x, foot.y + 0.015, foot.z - 0.03);
        L.shoe.rotation.x = -Math.sin(a) * 0.15;
        L.sole.position.set(foot.x, foot.y - 0.03, foot.z - 0.03);
        L.sole.rotation.x = L.shoe.rotation.x;
      });
      // 手臂握把（随转向）
      const cs = Math.cos(steer), sn = Math.sin(steer);
      arms.forEach((A) => {
        const lx = 0.32 * A.s, lz = -0.29 - FZ;
        grip.set(lx * cs + lz * sn, 1.105, -lx * sn + lz * cs + FZ);
        pole.set(A.s * 0.9, -0.5, 0.35);
        ik(A.sho, grip, 0.3, 0.3, pole, elb);
        setBar(A.upper, A.sho, elb);
        setBar(A.lower, elb, grip);
        A.elbow.position.copy(elb);
        A.hand.position.copy(grip);
      });
      // 头发/围巾
      tail.forEach((h, i) => {
        const k = i + 1;
        h.position.set(Math.sin(t * 8 - i * 0.9) * 0.012 * k * (1 + speed / 20), 1.7 - k * 0.04, 0.12 + k * 0.05 + speed * 0.0015 * k);
      });
      ribbons.forEach((r, k) => updateRibbon(r, k, t, speed));
    },
    flash(on) {
      parts.forEach((p) => (p.visible = on));
      ribbons.forEach((r) => (r.visible = on));
    }
  };
}
