# 白日梦骑行 · Daydream Ride

一款治愈系 3D 无尽骑行网页游戏：沿着一条蜿蜒的小路，穿过五个梦境，追蝴蝶加速，躲开障碍，超过巨大的神兽。

在线试玩：<https://ride.lightos.wiki>

## 玩法
- 五个场景按距离循环，每 700 米切换并平滑过渡：夏日田园 → 碧波水下 → 云上浮岛 → 星夜灯笼湖 → 暮色灯笼街
- 追逐发光的蓝色蝴蝶获得加速；撞到障碍扣一颗心，三颗心用完结束
- 每个场景有一只巨型生物，在限定时间内超过它可获得额外分数

## 操作
| 平台 | 换道 | 跳跃 |
|---|---|---|
| 键盘 | `←` `→` / `A` `D` | `空格` / `↑` / `W` |
| 触屏 / 鼠标 | 点击屏幕左 35% / 右 35% | 点击中间 30%，或上滑 |

其他：`Esc` / `P` 打开设置并暂停，`C` 切换 360° 自由视角（拖动旋转、滚轮或双指缩放），`R` 复位视角，`M` 静音。

## 技术
- [Three.js](https://threejs.org/) + [Vite](https://vite.dev/)，无外部模型文件，人物、自行车和场景物件全部为程序化建模
- 后期：泛光、GTAO 环境遮蔽、Kuwahara 绘画滤镜、纸张颗粒；画质分低/中/高三档，帧率过低时自动降档
- 音效与背景音乐用 WebAudio 合成，无音频文件
- 环绕场景的手绘全景背景图（`public/backdrops/`）由 AI 生成

## 本地运行
```bash
npm install
npm run dev      # 开发
npm run build    # 构建到 dist/
npm run preview  # 预览构建结果
```

开发调试参数（仅 localhost 生效）：`?d=<米数>` 直接跳到某段距离，`?orbit=1&yaw=&pitch=&dist=` 设置自由视角。

## 部署
这是纯静态站点，`npm run build` 后把 `dist/` 部署到任意静态托管即可（Cloudflare Workers 静态资源 / Pages、Nginx 等）。

Cloudflare Workers 静态资源的 `wrangler.jsonc` 最小示例（本仓库不包含该文件，请按自己的账号和域名创建）：

```jsonc
{
  "name": "your-worker-name",
  "compatibility_date": "2026-12-17",
  "assets": { "directory": "./dist", "not_found_handling": "single-page-application" }
}
```
