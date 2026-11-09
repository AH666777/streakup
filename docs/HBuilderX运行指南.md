# HBuilderX 运行指南（uni-app 工程）

> 回答「怎么看到效果」和「怎么连云」两个问题。
> 当前状态：**P1 + P2 已完成，Mock 数据可跑，不需连云即可看到界面。**

---

## 一、先纠正两处操作

### 1. 打开的工程不对

你截图里 HBuilderX 打开的是 `streakup` 根目录（左侧能看到 `miniprogram/`、`cloudfunctions/`），
但 uni-app 工程在 **`daily-self-check-app/` 子目录**。

**根目录不是 uni-app 工程**（没有 `manifest.json`），HBuilderX 无法正确编译。

### 2. 顶部标签页是别的项目

截图顶部是 `yqsss-uniapp > dist/build/mp-weixin`，那是另一个工程，不是本项目。建议关掉避免混淆。

### 正确打开方式

HBuilderX → 文件 → 打开目录 → 选 **`Daily-self-check/daily-self-check-app`**

识别成功的标志：左侧文件树里能看到 `pages/`、`manifest.json`、`pages.json`、`App.vue`、`uni.scss`。

---

## 二、现在不需要连云（重要）

`config/index.js` 里`USE_MOCK = true`，当前**走本地 Mock 数据，不请求云开发**。

所以：
- **不需要**微信 AppID
- **不需要**开通云环境
- **不需要**部署任何云函数
- 直接运行就能看到完整界面 + 一年历史数据

Mock 数据实测（见下方测试输出）：
- 早起：连续 30 天，累计 315 次
- 健身：连续 1 天
- 热力图：314 天记录
- 本周柱状图：75/50/75/75/100/2/2%（周末凹陷，符合真实场景）

---

## 三、怎么运行（两条路）

### 路线 A：先看 H5 网站端（最快，30 秒）

HBuilderX 里打开 `daily-self-check-app` 后：

1. 菜单 **运行 → 运行到浏览器 → Chrome**
2. 浏览器自动打开 `http://localhost:8080`

你会看到：4 个习惯卡片、进度环、🔥连续天数、点击打卡、详情页热力图、统计图表。

> 这就是「网站端」，同一份代码编译出来的，不需要额外写。

### 路线 B：看微信小程序端

1. 菜单 **运行 → 运行到小程序模拟器 → 微信开发者工具**
2. 会自动打开微信开发者工具（需先装）

小程序端与 H5 端界面完全相同，区别在渲染器和 API 能力（触感反馈、订阅消息）。

> 若提示 AppID 为空，选「测试号」即可跑通界面。

---

## 四、跑通后怎么连云（上架前再做）

uni-app 的云是 **uniCloud**，不是微信云开发 —— 这点和原生工程不同。

| | 原生工程（已不用） | uni-app（当前） |
|---|---|---|
| 后端 | 微信云开发 | **uniCloud** |
| 在哪连 | 微信开发者工具 | **HBuilderX** |
| 云函数位置 | `cloudfunctions/` | `uniCloud-aliyun/cloudfunctions/` |

### 连云步骤

```
1. HBuilderX 右上角登录 → 开通uniCloud 服务空间（阿里云版）
   ⚠️ 需先在支付宝/微信完成实名认证，免费但要等审核

2. 关联服务空间：
   菜单 项目 → 关联云服务空间 → 选你的空间
   （或manifest.json → uniCloud 配置）

3. 填真实 AppID：
   manifest.json → mp-weixin.appid 改成真实 AppID
   （测试号无法开通uniCloud）

4. 建数据库集合（参考 database/README.md）：
   uniCloud 控制台 → 云数据库 → 建集合
   streakup-habits / streakup-checkins / streakup-members

5. 把 cloudfunctions/ 里的 8 个云函数改成 uniCloud 版
   （当前 P3 未开始，是下一个阶段的工作）

6. config/index.js → USE_MOCK 改false
```

### ⚠️ 重要提醒

**第 6 步（USE_MOCK: false）绝对不能忘**，否则线上会用本地假数据。
验收清单里有对应自检项。

---

## 五、当前还没做的：P3 / P4

| 阶段 | 内容 | 状态 |
|---|---|---|
| P1 | 骨架 + 逻辑层 | ✅ 53/53 测试通过 |
| P2 | 4 组件 + 5 页面 | ✅ 27/27 测试通过 |
| **P3** | **uniCloud 云函数（8 个）** | ⬜ **下一个阶段** |
| P4 | Canvas 专项 + 双端真机验证 + 删原生工程 | ⬜ |

所以现在**界面能跑但数据是本地假数据**，点打卡会真实生效（存在本地 Storage），
但换设备/清缓存就没了。要真正上线必须做 P3。

### P3 的已知技术点

**uniCloud 没有事务 API** —— 原生 `checkin` 云函数靠事务保证一致性。
需改用「幂等 + 顺序写」替代（`_id = habitId_date` 天然去重，风险可控）。
这是 P3 唯一的不确定点，需实测确认。

---

## 六、常见问题

**Q：编译报「找不到模块 @/...」**
A：HBuilderX 右键项目 →「重新安装依赖」

**Q：热力图不显示**
A：热力图需要先拿到容器宽度才能绘制。若为空，先点进详情页（`onShow` 会触发重绘）。
刷新仍不显示 → 检查 `dates` 是否有值（Mock 模式下应有 314 条）。

**Q：H5 端摸热力图没反应**
A：H5 用鼠标，鼠标移动会显示提示（已加`mousemove` 监听）。
注意：H5 端热力图触摸用的是 `boundingClientRect` 换算坐标，
小程序端优先用 `touches[0].x/y`，两套逻辑都已实现。

**Q：Canvas 在 H5 端不清晰**
A：原生的 `canvas type="2d"` 能手动设 dpr，`uni.createCanvasContext` 不能。
这是跨端取舍，若发现 H5 端模糊，可考虑仅在 H5 端用 DOM 元素替代热力图。

---

*文档结束*