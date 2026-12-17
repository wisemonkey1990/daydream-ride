import * as THREE from 'three';
import { smooth } from './util.js';

export const LAP = 700; // 每个主题区长度(米)
const C = (h) => new THREE.Color(h);

export const BIOMES = [
  {
    name: '夏日田园', sub: '追着蝴蝶穿过向日葵田',
    skyTop: C('#2f97ff'), skyBot: C('#bfe6ff'), fog: C('#c4e4f2'), fogN: 50, fogF: 260,
    ground: C('#79c458'), ground2: C('#62ae47'), road: C('#c9ccd4'), edge: C('#ffffff'),
    hemiSky: C('#ffffff'), hemiGround: C('#7cc65a'), hemiI: 1.0, dir: C('#fff1d0'), dirI: 1.2,
    night: 0, moon: 0, pcolor: C('#ffffff'), prise: -0.4, psize: 0.35, bloom: 0.2, caustic: 0, shafts: 0, clouds: 1, sunI: 0.9, ridgeH: 30, ridgeStep: 0, ridgeA: C('#6fae7a')
  },
  {
    name: '碧波水下', sub: '水下也有自行车道？',
    skyTop: C('#0a8fa6'), skyBot: C('#45dccf'), fog: C('#1fb7bd'), fogN: 14, fogF: 150,
    ground: C('#d9cc98'), ground2: C('#c4b87c'), road: C('#a7e4ea'), edge: C('#a6fbff'),
    hemiSky: C('#b0ffff'), hemiGround: C('#2b9a9a'), hemiI: 1.05, dir: C('#d8ffff'), dirI: 1.0,
    night: 0, moon: 0, pcolor: C('#d8ffff'), prise: 1.6, psize: 0.6, bloom: 0.32, caustic: 0.4, shafts: 1, clouds: 0, sunI: 0, ridgeH: 38, ridgeStep: 0, ridgeA: C('#1d8f94')

  },
  {
    name: '云上浮岛', sub: '飘在云海之上',
    skyTop: C('#a98cf0'), skyBot: C('#ffe0f0'), fog: C('#ffd8ec'), fogN: 50, fogF: 250,
    ground: C('#fff0f7'), ground2: C('#ffdcec'), road: C('#fffaff'), edge: C('#ffb6e1'),
    hemiSky: C('#ffffff'), hemiGround: C('#f6bfdf'), hemiI: 1.05, dir: C('#ffe4ec'), dirI: 1.1,
    night: 0, moon: 0, pcolor: C('#ffd0f0'), prise: 0.5, psize: 0.5, bloom: 0.3, caustic: 0, shafts: 0, clouds: 1, sunI: 0.5, ridgeH: 16, ridgeStep: 0, ridgeA: C('#e6b8e0')
  },
  {
    name: '星夜灯笼湖', sub: '月光下，灯笼飘向夜空',
    skyTop: C('#040a2a'), skyBot: C('#2d3d96'), fog: C('#18246b'), fogN: 35, fogF: 210,
    ground: C('#132a66'), ground2: C('#1d3a82'), road: C('#6272c0'), edge: C('#9be3ff'),
    hemiSky: C('#8a98ff'), hemiGround: C('#101c50'), hemiI: 0.95, dir: C('#b8c8ff'), dirI: 0.7,
    night: 1, moon: 1, pcolor: C('#ffb35a'), prise: 1.4, psize: 0.9, bloom: 0.6, caustic: 0.1, shafts: 0, clouds: 0, sunI: 0, ridgeH: 80, ridgeStep: 0, ridgeA: C('#0f1a58')

  },
  {
    name: '暮色灯笼街', sub: '夜市亮起来了',
    skyTop: C('#2a2166'), skyBot: C('#ff9560'), fog: C('#b8657e'), fogN: 30, fogF: 200,
    ground: C('#4a3d62'), ground2: C('#3b3150'), road: C('#7d6c92'), edge: C('#ffcf8a'),
    hemiSky: C('#ffb6a0'), hemiGround: C('#2f2547'), hemiI: 0.95, dir: C('#ff9a66'), dirI: 1.1,
    night: 0.35, moon: 0, pcolor: C('#ffe08a'), prise: 0.3, psize: 0.45, bloom: 0.38, caustic: 0, shafts: 0, clouds: 0.35, sunI: 1, ridgeH: 46, ridgeStep: 1, ridgeA: C('#2a1e44')
  }
];

const colorKeys = ['skyTop', 'skyBot', 'fog', 'ground', 'ground2', 'road', 'edge', 'hemiSky', 'hemiGround', 'dir', 'pcolor', 'ridgeA'];
const numKeys = ['fogN', 'fogF', 'hemiI', 'dirI', 'night', 'moon', 'prise', 'psize', 'bloom', 'caustic', 'shafts', 'clouds', 'sunI', 'ridgeH', 'ridgeStep'];

export function makeParams() {
  const o = {};
  colorKeys.forEach((k) => (o[k] = new THREE.Color()));
  numKeys.forEach((k) => (o[k] = 0));
  return o;
}

export function blendAt(d) {
  d = Math.max(d, 0);
  const lap = Math.floor(d / LAP);
  const t = (d - lap * LAP) / LAP;
  return { lap, i: lap % BIOMES.length, j: (lap + 1) % BIOMES.length, k: smooth(0.86, 1, t), t };
}

export function paramsAt(d, out) {
  const b = blendAt(d);
  const A = BIOMES[b.i], B = BIOMES[b.j];
  for (const k of colorKeys) out[k].copy(A[k]).lerp(B[k], b.k);
  for (const k of numKeys) out[k] = A[k] + (B[k] - A[k]) * b.k;
  return out;
}
