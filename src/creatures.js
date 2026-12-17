import { makeFishModel } from './world.js';
import { glowSprite } from './util.js';

// 每个主题区一只可以追逐的巨型生物（体长约 scale*4 米）
export const CREATURES = [
  { name: '彩鲤旗', body: '#ff5a4d', fin: '#ffffff', belly: '#fff2e0', off: 11, y: 7, scale: 4.2, glow: 0xffd0c0 },
  { name: '巨型锦鲤', body: '#ff9040', fin: '#ffe0b8', belly: '#fff6ea', off: 8.5, y: 3.4, scale: 5.0, glow: 0xffc890 },
  { name: '云鲸', body: '#ffffff', fin: '#d9c8ff', belly: '#ffe6f2', off: 12, y: 6, scale: 5.0, glow: 0xffe0f4 },
  { name: '星光鲤', body: '#4f8cff', fin: '#b8f0ff', belly: '#d8f4ff', off: 10, y: 5, scale: 4.4, glow: 0x7fd0ff },
  { name: '灯笼鲤', body: '#e63b2e', fin: '#ffcf6b', belly: '#ffd98a', off: 0, y: 12, scale: 4.4, glow: 0xffa040 }
];

export function makeCreature(i) {
  const c = CREATURES[i];
  const g = makeFishModel(c.body, c.fin, c.belly);
  g.scale.setScalar(c.scale);
  if (c.glow) g.add(glowSprite(c.glow, 3.2, 0.45));
  g.traverse((o) => {
    if (o.isMesh) o.castShadow = false;
  });
  return g;
}
