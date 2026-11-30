# 日帧 · 网站端（v0.1 演示版）

功能与微信小程序一致；**游客可浏览全部页面与演示数据，写操作才要求登录**。

## 启动

```bash
cd website
npm install
npm run dev      # http://127.0.0.1:5180
npm run build    # 产物在 website/dist
```

## 当前状态

| 能力 | 状态 | 说明 |
|---|---|---|
| 今日 / 统计 / 我的 / 详情 / 编辑 / 归档 6 个页面 | ✅ | 与小程序 1:1 对齐 |
| 配额池排期（每周 N 次 / 工作日·休息日分区 / 自定义星期） | ✅ | 算法直接由 `date.js` 转成 ESM，**逐字一致** |
| 法定节假日 / 调休感知 | ✅ | 随算法一起移植，2026/2027 表 |
| 热力图 / 进度环 / 趋势图 | ✅ | 深浅主题双配色 |
| 深浅主题 / 跟随系统 | ✅ | 存本机 |
| 游客浏览 | ✅ | 不登录可看全部界面与演示数据 |
| 登录入口 / 登录态展示 | ✅ | 顶栏常驻「登录」，登录后显示脱敏手机号和「退出」 |
| 手机号登录 | ⚠️ 演示态 | 独立 `core/auth.js` provider；表单校验、错误提示、倒计时、提交态完整，**不发短信、不上传** |
| 微信登录 | ❌ | 入口可用，点击后明确提示需企业主体资质，不会静默失败 |
| 数据持久化 | ⚠️ 本机 | `localStorage`，换设备不同步；接云端后解决 |

## 登录门禁怎么工作

不是"不登录啥也看不到"，而是：

- **读操作**（看列表、看统计、看热力图、看详情、切主题）——游客直接可用；
- **写操作**（打卡、取消、新建、编辑、归档、恢复、删除、导出 CSV）——触发 `App.vue` 的 `requireLogin(fn, hint)`；
- 未登录时弹登录框，登录后**自动续做刚才那一步**，不丢失用户意图；
- 顶栏「登录」和「我的」页按钮走 `openLogin(hint)`，只打开弹窗、不携带待办动作，登录成功后不会假提示「已继续刚才的操作」；
- 顶栏显示「演示模式」徽章，登录后切换为脱敏手机号 + 退出按钮。

演示数据是一年的种子记录（3 个习惯、600+ 条打卡），由 `src/core/seed.js` 生成，让热力图和趋势图有真实层次。

## 目录与替换点

```
website/
├── src/
│   ├── core/
│   │   ├── schedule.js   ← 由 miniprogram/utils/date.js 自动生成，勿手改
│   │   ├── seed.js       ← 演示数据；接云端后不再使用
│   │   ├── store.js      ← 本地数据层；接云端时替换这里
│   │   ├── gate.js       ← 登录门禁状态机；close/success/open 三条出口都有断言
│   │   ├── auth.js       ← 登录流程 + provider 抽象；接真实认证只换 provider
│   │   ├── display.js    ← 文案
│   │   └── palette.js    ← 主题调色板
│   ├── components/       ← 进度环 / 热力图 / 登录弹窗 / Toast
│   └── views/            ← 6 个业务页面
└── selftest.js           ← Node 里真跑数据层 + 门禁 + 认证服务，58 项断言
```

**接入真实后端的唯一替换点**：`src/core/store.js` 的每个方法体改成 `callFunction('habit'/'checkin'/...)`，页面组件无需改动。这与小程序 `utils/adapter` 的替换思路一致——业务规则只在云函数一份。

**接入真实认证**：页面只调用 `core/auth.js` 的 `requestCode / loginWithPhone / loginWithWechat / logout`。演示 provider 已实现完整交互；有后端后调用 `configureAuthProvider(createHttpProvider({ baseUrl: 'https://...' }))`，或传入自定义 provider（实现 `sendCode` / `login` / `loginByWechat`），弹窗和顶栏登录态都无需修改。注意：演示验证码在前端校验，绝不可用于生产。

`src/core/schedule.js` 是生成物。改排期算法的正确顺序：改 `miniprogram/utils/date.js` + `cloudfunctions/common/index.js` → 跑 `tools/check-frequency-parity.js` 对拍 → 重新生成本文件。禁止只改网站端这一份。

## 视觉设计

- 全局设计系统在 `src/styles/global.css`：柔和氛围光 + 分层阴影 + 卡片内高光 + 克制的入场动效，
  深浅主题各一套变量；`prefers-reduced-motion` 下动效自动关闭。
- 今日页 Hero 是视觉焦点：按时段问候 + 欢迎标语「把日子一帧一帧存下来」+ 随完成度变化的文案；
  进场动画分层错落（标题 / 标语 / 数据格 / 进度环），只动 `opacity` 与 `transform`，一次性播放，不循环。
- 按钮与表单有 hover / active / focus-visible / disabled / 提交中反馈；窄屏隐藏次要文字，保证导航和登录入口不挤压。
- 进度环与 16 周趋势图共用 `core/palette.js` 的渐变调色板；追求「耐看」而非「花哨」。

## 自检

```bash
node website/selftest.js    # 58 项：演示数据 / 游客读 / 登录 / 打卡边界 / 改排期重算 / 归档恢复 / 免费额度 / 节假日 / 门禁 / 认证 provider
node website/ssrcheck.js    # 8 个入口真渲染（6 页 + 登录弹窗 + 应用外壳），断言关键文案都在
```

反向验证（把实现改回旧版，断言必须报红）：
- 数据层 4 项：去掉 `streakUnit`、未来日期拦截、create 额度校验、restore 额度校验——全部报红。
- 渲染层 3 项：改错今日页标题、我的页状态、统计页标题——全部报红。
- 门禁层 2 项：`close()` 去掉关弹窗、去掉清待办——全部报红。
  （曾经的 bug：`onLoginClose` 只清 `pendingAction` 忘了关 `loginOpen`，「再逛逛」点了没反应。）
- 新增入口 3 项：`open()` 错带待办动作、手机号校验文案改成泛化提示、首屏删掉欢迎标语——分别让 selftest / ssrcheck 报红。

**断言必须查专属文案而非「是否抛错」**：未来日期被「只能补卡昨天」兜底，只查抛错是恒真断言——这是反向验证抓出来的。

## 已知限制

1. **微信登录需企业主体资质**（个人开放平台账号无法认证，无法申请网站应用扫码登录）——详见 `docs/网站端开发书.md` 第二章。
2. **演示登录不安全**：验证码在前端校验，仅用于交互演示，绝不可用于生产。
3. **本机数据**：localStorage 清除后演示数据会按种子重新生成；接云端前不跨设备同步。
4. **提醒/支付未做**：小程序订阅消息与微信支付无法直接迁移到网站，见开发书 5.2。
