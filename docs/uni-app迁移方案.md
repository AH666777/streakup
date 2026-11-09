# uni-app 迁移方案与执行清单

> **决策已锁定**（2026-10-09）
> - 技术路线：**uni-app 一套工程吃H5 + 微信小程序两端**
> - 前端 IDE：**HBuilderX**（发布小程序与 H5）
> - 后端：**uniCloud**
> - 原生工程：迁移验证通过后**删除**（设 4 条验收门槛）

---

## 一、为什么要迁移

原生微信小程序工程**没有 HBuilderX 发布路径**。HBuilderX 只能编译 uni-app 工程。
既然要用 HBuilderX 上架小程序，就必须有一份 uni-app 工程；而既然要做 H5，uni-app 本身就能同时产出两端，一份代码两用最省。

---

## 二、资产盘点（决定迁移代价）

| 层 | 行数 | 迁移方式 | 说明 |
|-|-|-|-|
| **逻辑层** | 1310 | **零改动平移** | 纯 JS，无小程序 API |
| **模板层** | 427 | 重写 | wxml/wxss → .vue |
| 样式层 | ~700 | 大部分平移 | rpx 单位两端通用 |

结论：**约 70% 的代码直接搬**，重写集中在模板层。这个比例让迁移是划算的。

### 零改动平移清单（直接复制，不改一行）

| 文件 | 行数 | 为什么能零改动 |
|-|-|-|
| `utils/mock/streak.js` | 93 | 纯日期算法，零平台依赖 |
| `utils/mock/storage.js` | 292 | 只用 `wx.setStorageSync` → 需改这1 行 |
| `utils/mock/seed.js` | 162 | 只依赖 storage + config |
| `utils/adapter/mock.js` | 445 | 只依赖 mock/* |
| `utils/adapter/index.js` | 43 | 纯路由|
| `utils/adapter/cloud.js` | 48 | 需改（`wx.cloud` → uniCloud） |
| `utils/api.js` | 79 | 需改（require 路径 + adapter 契约） |
| `utils/cache.js` | 49 | 需改（`wx.*StorageSync` → `uni.*`） |
| `utils/date.js` | 62 | 零改动 |
| `config/index.js` | 37 | 零改动 |

### 重写清单

| 文件 | 原行数 | 改动要点 |
|-|-|-|
| `pages/index/index.*` | wxml73 + js260 | 模板语法 |
| `pages/habit-detail/habit-detail.*` | wxml77 + js300 | 模板 + 热力图触摸 |
| `pages/habit-edit/habit-edit.*` | wxml109 + js230 | 模板 + picker |
| `pages/stats/stats.*` | wxml75 + js180 | 模板 + Canvas |
| `pages/mine/mine.*` | wxml42 + js150 | 模板 |
| `components/checkin-button/*` | 13 + 120 | 模板 |
| `components/heatmap/*` | 18 + 280 | **Canvas 2D 差异最大** |
| `components/progress-ring/*` | 12 + 110 | Canvas |
| `components/empty-tip/*` | 8 + 25 | 模板 |

---

## 三、平台 API 对照表（迁移最容易踩的坑）

| 能力 | 原生小程序 | uni-app 跨端写法 | 难度 |
|-|-|-|-|
| Storage | `wx.setStorageSync` | `uni.setStorageSync` | ✅ 简单 |
| 生命周期 | `onLoad` / `onShow` | Vue3 `onLoad` / `onShow`（uni-app 生命周期） | ✅ |
| 事件 | `bindtap="fn"` | `@click="fn"` | ✅ |
| 条件渲染 | `wx:if` / `wx:elif` / `wx:else` | `v-if` / `v-else-if` / `v-else` | ✅ |
| 列表 | `wx:for` / `wx:key` | `v-for` / `:key` | ✅ |
| 触感 | `wx.vibrateShort` | `uni.vibrateShort`（小程序端） | ✅ |
| 请求后端 | `wx.cloud.callFunction` | `uniCloud.callFunction` | ⚠️ 后端改写 |
| Canvas 2D | `canvas type="2d"` + `SelectorQuery.node` | **两端写法不同**，见下 | ❌ 最难 |
| 订阅消息 | `wx.requestSubscribeMessage` | 小程序端条件编译 | ⚠️ H5 无此能力 |

### Canvas 是最大的坑

原生的 `canvas type="2d"` 在 H5 端**不能照搬**。uni-app 提供两种方式：

| 方式 | 小程序端 | H5 端 | 适用 |
|-|-|-|-|
| `uni.createCanvasContext(canvasId)` | ✅ | ✅ | **推荐**，两端统一 |
| `canvas type="2d"`（SelectorQuery） | ✅ | ⚠️ 兼容性差 | 仅小程序端可用 |

**结论**：热力图 / 进度环 / 趋势图全部改用 `uni.createCanvasContext` + `CanvasContext`。 
代价：失去 `dpr` 手动缩放优势（改用 `canvas` 节点的 `width/height` 属性 + uni 自动处理），需重新验证清晰度。

###热力图触摸的额外注意

`createCanvasContext` 拿不到 `node`，所以 `touches[0].x/y` 在 H5 端可能为 `undefined`，必须用 `uni.createSelectorQuery().select('.canvas').boundingClientRect()` 算相对坐标。
**这是迁移中最容易出 bug 的一处**，需专门验证。

---

## 四、目录结构（新建工程）

```
streakup/                 ← 原生工程（迁移验收前保留）
└── daily-self-check-app/          ← 新建 uni-app 工程
    ├── package.json
    ├── manifest.json             ← uni-app 配置（HBuilderX 必需）
    ├── pages.json                ← 路由 + tabBar（替代 app.json）
    ├── main.js
    ├── App.vue
    ├── uni.scss                   ← 全局样式（rpx 可用）
    ├── pages/
    │   ├── index/index.vue
    │   ├── habit-detail/habit-detail.vue
    │   ├── habit-edit/habit-edit.vue
    │   ├── stats/stats.vue
    │   └── mine/mine.vue
    ├── components/
    │   ├── checkin-button/checkin-button.vue
    │   ├── heatmap/heatmap.vue
    │   ├── progress-ring/progress-ring.vue
    │   └── empty-tip/empty-tip.vue
    ├── utils/← 逻辑层平移进来
    │   ├── api.js  cache.js  date.js
    │   ├── mock/{storage,seed,streak}.js
    │   └── adapter/{index,mock,unicloud}.js
    ├── config/index.js
    └── uniCloud-aliyun/cloudfunctions/   ← 云函数（替代 cloudfunctions/）
        ├── habit/
        ├── checkin/
        └── ...
```

---

## 五、uniCloud 后端改写要点

现有 8 个云函数需从 `wx-server-sdk` 改为 `uniCloud`。业务逻辑可平移，改动集中在：

| 改动点 | 原生 wx-server-sdk | uni-app |
|-|-|-|
| 初始化 | `cloud.init({env: DYNAMIC_CURRENT_ENV})` | `uniCloud.init({provider:'aliyun'})` |
| 数据库 | `cloud.database().collection()` | `uniCloud.database().collection()` |
| 事务 | `db.runTransaction()` | uniCloud 无事务 API ⚠️ |
| 定时触发 | 云开发控制台配触发器 | `uniCloud` 云函数配置 + `uniCloud-timer` |
| OpenID | `cloud.getWXContext().OPENID` | `context.OPENID` |

**⚠️ 事务是个真问题**：uniCloud 目前没有等价于 `wx.cloud` 的事务 API。
现有 `checkin` 云函数靠事务保证 `checkins` 与 `habits` 一致性。方案：
- 方案 1：改用uniCloud 的 `db.startTransaction()`（若当前版本支持，需实测）
- 方案 2：用「幂等 + 顺序写」替代事务（`_id = habitId_date` 天然去重，风险可控）
- 方案 3：小程序端保留 `wx.cloud`，H5 端走 uniCloud（违背"一套吃两端"，但最稳）

**待实测后决定**，这是迁移中唯一的技术不确定点。

---

## 六、执行顺序（分 4 阶段，每阶段可验证）

| 阶段 | 内容 | 验收标准 |
|---|---|---|
| **P1** | 建uni-app 骨架 +平移逻辑层 | Mock 能出种子数据，`api.js` 在H5 跑通 |
| **P2** | 重写 4 个组件 + 5 个页面 | H5 端全部页面可视化，交互正常 |
| **P3** | 建 uniCloud 云函数 + 双端联调 | 小程序端能读写云数据 |
| **P4** | Canvas 专项 + 真机验证 + 删原生工程 | 4 条删除门槛全过 |

### 删除原生工程的 4 条门槛

1. ✅ H5 端跑通全部页面
2. ✅ 小程序端在微信开发者工具正常编译预览
3. ✅ 打卡 / 补卡 / 取消 / 热力图 / 统计手动验过
4. ✅ 日期逻辑自测脚本通过（防"差一天"bug）

**这 4 条全过再删。** 期间原生工程原封不动，作为参照。

---

## 七、当前进度

- [x] 决策锁定
- [x] 资产盘点与迁移清单
- [ ] P1：建 uni-app 骨架 + 平移逻辑层
- [ ] P2：重写组件与页面
- [ ] P3：uniCloud 云函数
- [ ] P4：Canvas 专项 + 验证 + 删原生

---

*文档结束*