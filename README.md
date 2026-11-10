# 日帧 · StreakUp

> 打卡自律小程序 · 微信原生小程序 + 微信云开发
>
> 核心差异点：**可视化连续天数（GitHub 风格热力图）+ 社交监督（第二版）**

---

## 一、这个项目是什么

一个帮助用户坚持习惯的打卡工具。用户创建习惯（如「早起」「喝水」），每天打卡，小程序用**热力图**把坚持的轨迹画出来，用**连续天数（streak）**给正向反馈。

产品上刻意与"打卡类 App"拉开距离的两点：

1. **可视化连续天数** —— Canvas 2D 一次绘制 53 周 / 371 格的热力图，而不是列表式流水账
2. **跨用户监督** —— 小组 + 排行榜（第二版，`dailyJob` 已预留快照逻辑）

技术形态：**原生小程序**（非 uni-app）+ **微信云开发**，无自建服务器。

---

## 二、快速开始

### 路径 A：Mock 模式（推荐首次接触，30 秒跑起来）

不需要云环境、不需要建数据库，无需部署任何云函数。

1. 打开微信开发者工具 → **导入项目**
2. 目录选择**本仓库根目录**（`streakup`，不是 `miniprogram/`）
3. AppID 选「测试号」
4. 直接点「编译」

此时 `miniprogram/config/index.js` 里 `USE_MOCK: true`，全部数据保存在本地 Storage，并自动生成一份「用了 365 天」的种子数据 —— 热力图有深浅、趋势图有起伏，适合验收 UI。

Mock 模式下的种子数据：3 个习惯（早起 / 喝水 / 健身），覆盖 daily / 多次数 / 自定义星期三种频次，正好等于免费额度上限。

### 路径 B：真实云端模式

按顺序做完这 8 步（可先跑 `node tools/check-release-ready.js` 看还差哪几项）：

| # | 操作 | 位置 |
|---|---|---|
| 1 | 填入真实 **AppID**（已完成） | 根 `project.config.json` 的 `appid` |
| 2 | 开通云开发，新建环境并记下环境 ID | 工具栏 → 云开发 |
| 3 | 上传 `initDb` 并在云端执行一次，自动建 5 个集合；索引手动建 | 见 [`database/README.md`](./database/README.md) |
| 4 | 各云函数目录执行 `npm install` | 见下方说明 |
| 5 | 上传并部署云函数（云端安装依赖） | 逐个子目录右键上传 |
| 6 | 定时触发器**随 config.json 自动创建**，无需手点 | `dailyJob` / `sendRemind` 目录下的 `config.json` |
| 7 | 申请订阅消息模板，ID 填入**两处**（前端 + 云端） | 见下方说明 |
| 8 | 把 `USE_MOCK` 置为 `false` | `miniprogram/config/index.js` |

**云函数部署清单**：

| 云函数 | 需要部署 | 定时触发器 | 触发时机 |
|---|---|---|---|
| `common` | ❌ **不要单独部署** | ❌ | — |
| `initDb` | ✅（执行一次即可） | ❌ | 控制台手动执行，幂等 |
| `habit` | ✅ | ❌ | — |
| `checkin` | ✅ | ❌ | — |
| `getHeatmap` | ✅ | ❌ | — |
| `getStats` | ✅ | ❌ | — |
| `checkVip` | ✅ | ❌ | — |
| `dailyJob` | ✅ | ✅ 已配置 | 每天 00:05 |
| `sendRemind` | ✅ | ✅ 已配置 | 每 1 分钟 |

> ⚠️ **`common` 是公共层，不要单独部署，也不要在 `package.json` 里写 `file:../common`。**
> npm 的 `file:` 依赖会装成**记录绝对路径的软链接**：项目目录一改名就集体断链，
> 而且软链接指向函数目录之外，微信云函数只打包函数自身目录 —— 服务器上
> `require('common')` 必然 `MODULE_NOT_FOUND`，冷启动直接 500。
> 现在改由 `node tools/sync-common.js` 把 `common` 落成 `node_modules/common/` 里的**真实副本**。
> 上传前仍需在各云函数目录执行 `npm install`（装 `wx-server-sdk`），
> 但**装完必须再跑一次 `sync-common.js`**，防止 npm 清理掉未被声明的 `node_modules/common`。

---

## 三、目录结构

```
streakup/
├── project.config.json             项目配置（appid / miniprogramRoot / cloudfunctionRoot）
├── README.md                       本文件
├── database/README.md              集合 / 权限 / 索引 / 触发器 配置说明
├── 代码检查报告.md                  第一~三轮：静态审查 + 运行时验证 + 技术债清理
├── 代码检查报告-第四轮复检.md        第四轮：静态交叉校验 + 云端/端侧双实现对拍
│
├── miniprogram/                    小程序前端
│   ├── app.js                      启动、全局错误捕获、主题引擎、发布闸门、会员缓存
│   ├── app.json                    页面注册、tabBar、全局组件、导航栏标题
│   ├── app.wxss                    设计变量（含深色主题）+ 通用卡片/按钮/表单样式
│   ├── project.config.json         小程序侧编译配置（基础库 2.30.0）
│   ├── sitemap.json                索引规则（本项目全页面 disallow）
│   │
│   ├── config/index.js             ⚙️ 核心开关 USE_MOCK + 免费额度常量 + Mock 种子配置
│   │
│   ├── pages/
│   │   ├── index/                  首页：今日待打卡 + 进度环 + 连续天数概览
│   │   ├── habit-detail/           详情：热力图 + 当前/最长连续 + 打卡/补卡 + 编辑/归档/删除
│   │   ├── habit-edit/             新建 / 编辑：图标、主题色、三种频次、目标次数、提醒时间
│   │   ├── stats/                  统计：本周柱状图 + 区间趋势折线 + 习惯排行
│   │   └── mine/                   我的：会员状态、主题外观、导出、清缓存、隐私、关于
│   │
│   ├── components/
│   │   ├── checkin-button/         打卡按钮（防抖双锁 + 水波动画 + loading 态）
│   │   ├── progress-ring/          完成进度环（Canvas 2D）
│   │   ├── heatmap/                热力图（Canvas 2D，一次绘制 371 格）
│   │   └── empty-tip/              空状态组件（避免出现空白页，审核项）
│   │
│   └── utils/
│       ├── api.js                  🔌 唯一对外调用入口，页面只认它
│       ├── adapter/
│       │   ├── index.js            适配器路由：按 USE_MOCK 决定走本地还是云端
│       │   ├── mock.js             Mock 实现（模拟 5 个业务云函数）
│       │   └── cloud.js            云端实现（wx.cloud.callFunction 封装）
│       ├── date.js                 日期工具（客户端唯一实现）+ 服务端时基校准
│       ├── errors.js               错误码 → 用户文案映射
│       ├── habit.js                习惯文案（freqText / tint）
│       ├── cache.js                本地缓存（含热力图局部更新）
│       └── mock/
│           ├── storage.js          用 Storage 模拟云数据库（Query/Doc/Collection/bulkWrite/事务）
│           ├── seed.js             种子数据生成（统计值由打卡记录反算）
│           ├── selftest.js         ✅ Mock 层自检（109 项断言）
│           └── streak.js           转发壳 → utils/date.js（两份实现已合并）
│
├── cloudfunctions/                 云函数后端
│   ├── common/index.js             🔒 公共层：鉴权、响应封装、限流、时区/日期、streak、排期与配额、会员
│   ├── common/selftest.js          ✅ 云端公共层自检（81 项断言）
│   ├── habit/index.js              习惯 CRUD（list / create / update / archive / remove / detail）
│   ├── checkin/index.js            打卡 / 取消 / 补卡（事务 + streak 重算）
│   ├── getHeatmap/index.js         热力图数据（仅返回日期数组，控制返回体积）
│   ├── getStats/index.js           统计看板数据
│   ├── checkVip/index.js           会员状态查询
│   ├── initDb/index.js             一次性建集合（幂等，控制台手动执行）
│   ├── dailyJob/index.js           定时：断签 streak 归零 + 小组排行榜快照
│   ├── dailyJob/config.json        定时触发器 `0 5 0 * * * *`（每天 00:05）
│   ├── sendRemind/index.js         定时：订阅消息提醒
│   └── sendRemind/config.json      定时触发器 `0 * * * * * *`（每分钟）
│
├── tools/                          校验工具（全部不需要云环境 / GUI）
│   ├── check-require-paths.js      require 路径检查（防目录式引用炸编译）
│   ├── check-frequency-parity.js   排期双实现对拍（1919 项）
│   ├── check-habit-edit-form.js    编辑页表单行为（Page 替身驱动）
│   ├── check-ui-behaviors.js       Canvas 深色配色 / 版本号 / CSV 行序 / 订阅授权
│   ├── check-wxml-data.js          模板引用了 data 里不存在的字段
│   ├── check-release-ready.js      上线就绪清单（Mock / 模板 ID / 触发器 / 副本）
│   ├── smoke-cloud.js              云函数运行时冒烟（内存 DB 替身）
│   └── sync-common.js              common 副本同步 / 漂移检测（--check）
│
├── database/README.md              云数据库集合与索引说明
├── assets/icon/                    小程序头像（1024×1024）
└── daily-self-check-app/           ⚠️ 并行 uni-app 实现（与主线已分叉，去留待定）
```

---

## 四、⚠️ 改代码前必读：九条硬约束

这些是踩过坑之后定下的规则，**不要推翻**：

### 1. 日期统一 `"YYYY-MM-DD"` 字符串，全程禁用 `toISOString()`

`toISOString()` 返回 UTC，跨零点会差一天。客户端按设备本地时间手动拼接，云端显式指定 `Asia/Shanghai`。

### 2. 时区基准以云端为准

云端强制 `Asia/Shanghai`，客户端是设备时区。**任何返回日期的接口，前端都必须调用 `dateUtil.setServerDate()` 校准**（服务端日期带 6 小时 TTL，本地翻篇后自动跟进）。

已校准的接口：`habit.list` / `habit.detail` / `getStats` / `checkVip`。**新增接口时别忘。**

### 3. 凡涉及日期 / 星期，必须用 `common` 的工具函数

云端 `common` 已提供 `parseDate` / `addDays` / `diffDays` / `today` / `dayKind` / `weekStartOf` /
`isTargetDay` / `needCheckin` / `quotaOf` / `weekProgress`，端侧对应 `utils/date.js`。

> 🔴 **这条是本项目最新踩的坑**：`getStats` 曾在函数内**内联重写**了一遍星期推导
> （`new Date(dateStr + 'T00:00:00+08:00').getUTCDay()`），因为传入的是上海时区的绝对时刻，
> `getUTCDay()` 取到的是**前一天**，导致整张统计图的数据偏移一天，且 400 天全部算错。
> 详见 `代码检查报告-第四轮复检.md` 的 P1-A。**不要在函数里内联日期计算。**

### 3.1 配额与适用日判定同理，不许在业务函数里自己算

`needCheckin` / `quotaOf` / `weekProgress` 是「今天该不该打、本周还差几次」的唯一口径。
历史上 `frequency.times` 只存在于表单和存储里、从未参与任何计算，
于是「每周 3 次」被当成「每天都要」，完成率被系统性低估到 43%。

> 判断「今天要不要打卡」= `needCheckin(frequency, date, 本周日期列表)`，
> **不要**写成 `isTargetDay(...)`，更不要自己 `if (done < times)`。

### 4. `streak` 只在云端重算，客户端只读

不做「+1 / -1」增量维护，避免误差累积。客户端拿到 `streak` 后只负责展示。

### 5. `checkins._id = ${habitId}_${date}`

复合主键天然幂等去重，同一习惯同一天不可能出现两条记录。重复打卡走 `update` 而非 `add`。

### 6. 打卡必须用事务，且事务内**不能 `return fail()`**

```js
// ❌ 错误：返回值会被外层 ok() 包成 code=0 的成功响应
if (!existing) return fail(CODE.NOT_FOUND, '...');

// ✅ 正确：抛自定义错误，在事务外原样透出
throw new BizError(CODE.NOT_FOUND, '...');
```

### 7. 业务错误码 430 = 限流，**不要复用 429**

- `429` = 免费额度用尽 → 前端弹会员引导
- `430` = 操作太频繁 → 只提示稍后再试

复用 429 会让用户手速快一点就看到付费弹窗。限流调用必须放在**任何数据库操作之前**。

### 8. Mock 与云端的业务规则必须同步改

改一处要改另一处（免费额度、去重、streak 重算、补卡规则、限流）。两边行为漂移是本项目最隐蔽的 bug 来源。

### 9. 改完 `cloudfunctions/common` 必须 `node tools/sync-common.js`

各云函数里的 `node_modules/common` 是**真实副本**，不是软链接。改源不同步 = 云端跑的还是旧代码，而且自检照样全绿（自检读的是源，部署读的是副本）。

🔴 **这条是本项目踩过最贵的一个坑**：项目改名后，7 个云函数的 `common` 软链接全部断链，指向已不存在的 `Daily self-check/...`。两套自检一共 72 条断言全绿，但云端一部署就会 `MODULE_NOT_FOUND` —— 因为没有任何一条测试走过 `require('common')` 这条真实路径。

---

## 五、验证与自检

### 一键自检

```bash
# Mock 层：业务规则、幂等、边界、排期与配额、统计区间、归档恢复、时基（109 项断言）
node miniprogram/utils/mock/selftest.js

# 云端公共层：日期/时区/streak/断签/配额（81 项断言）
node cloudfunctions/common/selftest.js

# 🔴 改过 cloudfunctions/common 之后必须跑：把 common 同步进各云函数
node tools/sync-common.js
node tools/sync-common.js --check   # 只检测漂移，有漂移退出码 1

# 双实现对拍：同一批输入直接比对 common 与 utils/date.js 的输出（1919 项）
node tools/check-frequency-parity.js

# 云端运行时冒烟：内存 DB 真跑 habit/checkin/getStats/update/initDb（68 项）
node tools/smoke-cloud.js

# 编辑页表单行为：用 Page 替身驱动 onScope / onWeekday / validate（12 项）
node tools/check-habit-edit-form.js

# UI 行为：Canvas 深色配色 / 版本号 / CSV 行序 / 订阅授权 / 官方隐私授权（35 项）
node tools/check-ui-behaviors.js

# WXML 引用了 data 里不存在的字段（10 个模板）
node tools/check-wxml-data.js

# require 路径：专抓"目录式 require"和写错的路径
node tools/check-require-paths.js

# 上线就绪清单：Mock 开关 / 模板 ID 两侧一致 / 触发器 / common 副本 / 软链接回归
node tools/check-release-ready.js

# 全量语法检查
for f in $(find miniprogram cloudfunctions -name "*.js" -not -path "*/node_modules/*"); do
  node --check "$f" || echo "FAIL: $f"
done
```

以上都不需要真机或云环境（Mock 层用 `wx` 内存替身，
云端冒烟用内存数据库替身，编辑页用 `Page` 替身）。

### 为什么需要 `sync-common.js`

`cloudfunctions/common` 是 7 个云函数共用的公共层，但它**不能靠 `npm` 的 `file:../common` 软链接**：

1. 软链接记录安装时的绝对路径，项目目录一改名就集体断链（2026-10-15 改名后踩到，7 个云函数全部指向不存在的 `Daily self-check/...`）；
2. 就算链接是好的，软链接指向函数目录**之外**，微信云函数只打包函数自身目录 —— 服务器上目标文件根本不存在。

所以副本必须是**真实文件**。`sync-common.js` 负责把它们落成副本，`--check` 负责防止「改了源、忘了同步」。

### 已固化的检查工具

| 工具 | 抓什么 | 价值 |
|---|---|---|
| `tools/sync-common.js --check` | `common` 副本与服务端源是否一致 | 防止部署到旧副本（云端 500） |
| `tools/check-require-paths.js` | 目录式 require、路径写错 | 编译期才爆、且只在开发者工具 2.0.x 上爆的问题 |
| `tools/check-frequency-parity.js` | 两份排期实现输出不一致 | 两侧各自自测都过、结果却不同的漂移 |
| `tools/smoke-cloud.js` | 云函数运行时错误（`db.command` 用法、字段名、事务） | 源码级测试覆盖不到部署路径 |
| `tools/check-habit-edit-form.js` | 切换适用日期后表单状态错乱、能提交出「不可执行」的习惯 | 页面编排逻辑既非纯函数也点不到，最容易被漏测 |
| `tools/check-ui-behaviors.js` | Canvas 没换深色配色、版本号取成微信客户端版本、CSV 行序漂移、隐私授权走错通道 | 用 Component / Page / App 替身真跑 `draw()` 与事件，断言具体颜色、行序与授权状态 |
| `tools/check-wxml-data.js` | 模板引用了 `data` 里不存在的字段 | 小程序对此静默：不报错，只渲染成空白 |
| `tools/check-release-ready.js` | `USE_MOCK`、模板 ID 前后端不一致、`MINIPROGRAM_STATE` 忘改回 formal、官方隐私授权缺失、触发器缺失、`file:../common` 回归 | 上线阻塞项散在各处且全都「静默不工作」，收成一条可执行清单 |

### 仍建议补充的检查（尚未固化）

| 检查 | 价值 |
|---|---|
| **WXML ↔ JS 交叉校验**：事件绑定是否有实现、组件是否注册 | 静态可查，但历次都跳过 |
| **云函数导入符号 vs `common` 导出**：改完 `common` 必跑 | 防止漏导出导致部署后报错 |

### 手动验收清单

| # | 操作 | 预期 |
|---|---|---|
| 1 | 首页 → 右下角 ＋ | 打开新建页，可选图标 / 颜色 / 频次 / 目标次数 / 提醒时间 |
| 2 | 创建「每天 1 次」习惯 | 首页出现卡片，显示 🔥 连续 0 天 |
| 3 | 点「打卡」 | 触感振动 + 水波动画 + Toast「已达成 · 连续 1 天」，进度环百分比上涨 |
| 4 | 连续点 10 次打卡 | 只记录 1 次（防抖生效），按钮变「已完成」 |
| 5 | 点「已完成」按钮 | 弹出操作菜单（取消打卡 / 编辑 / 详情） |
| 6 | 点卡片左侧区域 | 进详情页；点右侧按钮**不会**误跳转 |
| 7 | 详情页「补一张」 | 只在对「昨天是目标日且未打卡」时出现，补卡可续上 streak |
| 8 | 详情页热力图 | 触摸任意格子底部显示日期与次数 |
| 9 | Tab「统计」 | 本周柱状图 + 趋势折线；切换 7 / 30 / 56 天选中态正确 |
| 10 | 创建第 4 个习惯 | 弹出「已达免费上限」（会员钩子） |
| 11 | 「我的」→ 主题外观 → 深色 | 导航栏 + 页面 + 卡片同步切换，无残留白块 |
| 12 | （云端）跨零点或改系统日期后跑 `dailyJob` | 断签习惯 `streak` 归零 |

---

## 六、接口契约

### 统一返回体

```json
{ "code": 0, "msg": "ok", "data": { }, "requestId": "lq3k9x7f" }
```

`code !== 0` 即失败，`api.js` 会抛出带 `code` / `message` / `requestId` 的错误。

### 错误码表

| code | 含义 | 前端行为 |
|---|---|---|
| `0` | 成功 | — |
| `400` | 参数不合法 | 直接展示服务端文案 |
| `401` | 未获取到用户身份 | 提示重新进入 |
| `403` | 不允许的操作 | 直接展示服务端文案 |
| `404` | 记录不存在 / 无权限 | 直接展示服务端文案 |
| `429` | 免费额度用尽 | **弹会员引导**（`habit-edit.js`） |
| `430` | 操作太频繁（自定义码） | 提示稍后再试，**不弹会员引导** |
| `500` | 服务端异常 | 统一兜底文案，不外泄内部信息 |

### 关键数据结构

```js
// habits
{ _id, _openid, name, icon, color, frequency, targetCount, remindAt,
  streak, maxStreak, totalCount, lastCheckDate, archived, sort, createdAt, updatedAt }

// frequency：排期 + 配额（新模型，旧数据由 normalizeFrequency 自动补全）
{
  type:  'daily' | 'weekly' | 'custom',
  scope: 'all' | 'workday' | 'restday',   // 适用日期类型
  times: 3,                                // weekly 单一配额（每天有几天要打）
  split: true,                             // weekly + scope=all 时，工作日/休息日分开设目标
  workdayTimes: 3, restdayTimes: 1,        // 分区配额（split=true 时生效）
  days: [1, 3, 5]                          // custom，1=周一 … 7=周日
}

// checkins   _id = `${habitId}_${date}`
{ _id, _openid, habitId, date, count, remark, createdAt, updatedAt }
```

**排期模型的唯一抽象是「配额池」（segment）。** 把一周切成若干独立计数的池：

| 配置 | 池 | 本周目标 |
|---|---|---|
| `daily` + `scope=all` | `all` | 7（该池适用天数） |
| `daily` + `scope=workday` | `workday` | 5 |
| `daily` + `scope=restday` | `restday` | 2 |
| `custom days=[1,3,5]` | `all` | 3 |
| `weekly times=3` | `all` | 3 |
| `weekly split` | `workday` / `restday` | 3 / 1（分别计数） |

由此得到的四个派生概念，全部由 `common` 计算，端上不自己算：

- `isTargetDay()` —— 今天**属不属于**这个习惯（只看日期类型与自定义星期）
- `needCheckin()` —— 今天**是否还需要**打卡（还要求今天所在池没达标）
- `weekProgress()` —— 本周已完成 / 目标、所在池剩余次数
- `calcStreak()` —— `daily`/`custom` 按天、`weekly` 按周（`streakUnit` 给出单位）

> ⚠️ `weekly` 的 streak 单位是**周**，不是天。配额 3 次却显示「连续 1 天」正是
> 旧模型把「按周打卡」当成「必须天天打卡」的症状。

> ⚠️ **`custom` 的 `days` 必须与 `scope` 求交**（`normalizeFrequency` 已强制）。
> 「仅休息日 + 周一三五」交集为空 → 一周七天全不适用 → 本周目标恒为 0 →
> 习惯**永远打不上卡**，而界面上只表现为「按钮点不动」。
> 求交后 `days=[]` 的语义是「该段内每一天」，绝不会退化成空集。
> UI 侧同步做了两道：不在适用段内的星期置灰且点不动；`validate()` 兜底报错。

### 限流配置（云端 `common.rateLimit`）

| 维度 | 配额 |
|---|---|
| `checkin:<openid>` | 30 次 / 分钟 |
| `habit:create:<openid>` | 10 次 / 分钟 |
| `vip:<openid>` | 60 次 / 分钟 |

> 说明：当前是**进程内滑动计数**，容器复用时有效，多容器并发时配额会成倍放宽。
> 要做到严格限制需接入云开发风控或 Redis。

---

## 七、功能状态

| 功能 | 状态 | 说明 |
|---|---|---|
| 今日打卡列表 | ✅ | 含进度环、连续天数、今日完成数 |
| 打卡 / 取消 / 补卡 | ✅ | 服务端拒绝未来日期与重复补卡，仅昨天可补；改排期会重算 streak |
| 打卡热力图 | ✅ | 服务端返回 counts，5 级色阶与触摸「N 次」提示已接通；深色走统一调色板 |
| 习惯新建 / 编辑 / 归档 / 恢复 / 删除 | ✅ | 含免费额度拦截、改排期重算 streak；归档后可在「我的 - 已归档习惯」恢复或彻底删除 |
| 数据统计看板 | ✅ | 自然周聚合、每点口径一致；时区统一 Asia/Shanghai；深色 Canvas 走统一调色板 |
| 深色 / 浅色 / 跟随系统主题 | ✅ | 含导航栏与窗口背景同步，整页底色跟随 `.page` 变量 |
| 数据导出（CSV → 剪贴板） | ✅ | 会员权益，含 CSV 转义与确定性行序 |
| 打卡提醒（订阅消息） | ⚠️ | 代码就绪，**等模板 ID**；`miniprogramState` 已配置化，联调可切 developer / trial |
| 隐私保护指引 | ✅ | 官方 `wx.requirePrivacyAuthorize` + 老基础库回落；微信后台「隐私保护指引」仍需提交 |
| git 版本控制 | ✅ | 已建仓库、200 文件入库；部署必需的 8 份 `common` 真实副本随仓库走 |
| 会员支付 | ⚠️ | 未接入微信支付，当前为内测意愿收集 |
| 打卡小组 / 排行榜 | ❌ | 第二版，`dailyJob` 已预留快照逻辑 |
| 习惯模板市场 | ❌ | 第二版 |
| 法定节假日 / 调休感知 | ✅ | 内置 2026/2027 官方放假安排，工作日/休息日判定自动随法定假与调休补班调整，无需手动改适用日 |

### 上线前待办（需要你在后台操作）

- [x] **AppID** —— 已填入根 `project.config.json`（`wx7d1b5b894f42080a`）
- [ ] **ICP 备案** —— 微信后台提交，约 1~2 周
- [ ] **隐私保护指引（微信后台）** —— 后台必填；代码侧已接入官方授权 API，但指引未提交审核则授权不生效
- [ ] **订阅消息模板** —— 申请后填入 `cloudfunctions/sendRemind/config.js` 的 `DEFAULT_TEMPLATE_ID` 与 `miniprogram/config/index.js` 的 `REMIND_TEMPLATE_ID`（两处必须一致）
- [ ] **`MINIPROGRAM_STATE` 改回 `formal`** —— 联调期若改成 developer / trial，上传正式版前必须改回（`check-release-ready.js` 会硬校验）
- [ ] **云数据库集合 + 权限 + 索引** —— 上传 `initDb` 执行一次建 5 个集合；索引含 `remindAt` 需手动建
- [x] **定时触发器** —— 已写成 `dailyJob/config.json`（`0 5 0 * * * *`）与 `sendRemind/config.json`（`0 * * * * * *`），上传云函数时自动创建
- [x] **git 版本控制** —— 已 `git init` 并完成基线提交
- [ ] **`USE_MOCK` 置 false** —— 正式版仍为 Mock 时会弹窗告警（`app.js` 的发布闸门）
- [ ] **类目与实际功能相符** —— 建议：工具 → 效率
- [ ] **真机 + 云端联调** —— ⚠️ 见下

> 随时运行 `node tools/check-release-ready.js` 查看上面各项的当前状态。

> ### ⚠️ 关于"真机联调"这件事，值得单独强调
>
> 前三轮累计 7 个 P0 中，有 **5 个是 Mock 模式下测不出来**的；第四轮的 P1-A 同样测不出来。
> 原因：Mock 层与云端是**两套实现**，Mock 用的往往是正确的那一份（或压根没实现该逻辑）。
> 当前自检共 **8 个工具 + 3 个自检脚本**，全部跑在 Mock 层、内存数据库替身与 Node 里，
> **它们通过不代表真机通过**。模板层（分段控件、双滑块、深色 Canvas）仍需目视确认。
>
> 联调时建议优先验收：**统计页（本周柱状图 + 本周完成率）**、热力图色阶、
> 跨零点打卡、断签归零、订阅消息下发。

---

## 八、常见问题

**Q：改了 `cloudfunctions/common` 后云函数报错找不到模块？**
跑 `node tools/sync-common.js` 把源同步进 8 个云函数的 `node_modules/common/`，再重新上传。
⚠️ 不要再用 `npm install` 去「重新链接 `file:../common`」—— 那个依赖已从所有 `package.json` 删除，
且 `npm install` 可能清理掉未被声明的 `node_modules/common` 真实副本。用 `sync-common.js --check` 验证。

**Q：统计页在 Mock 下正常，切云端后数字错乱？**
检查是否有函数**内联重写了日期/星期计算**。云端必须用 `common` 的工具函数（P1-A 就是这么来的）。

**Q：提醒功能不生效？**
两处模板 ID 都要填：`cloudfunctions/sendRemind/config.js` 的 `DEFAULT_TEMPLATE_ID` 与
`miniprogram/config/index.js` 的 `REMIND_TEMPLATE_ID`。未填时功能自动跳过，不报错。
开发版 / 体验版联调时把 `sendRemind/config.js` 的 `MINIPROGRAM_STATE` 改成 `developer` / `trial`，
否则消息被版本过滤、一条都收不到；上传正式版前改回 `formal`（`check-release-ready.js` 会硬校验）。

**Q：热力图颜色都一样深？**
已在 P2-A 修复：`getHeatmap` 返回 `dates + counts`，云端 / Mock / 缓存 / 详情页 / 组件全链路带上次数。
若仍全同色，先查 `cache.heatmap` 里是不是残留了不带 `counts` 的旧缓存。

**Q：归档的习惯找不回来了？**
「我的 - 已归档习惯」可列出、恢复或彻底删除。恢复会重新占用免费额度，
额度已满时返回 429（需先归档其他习惯或开通会员）。

**Q：设备时间调快后打卡点不动？**
客户端 `resolveToday()` 以服务端日期为权威（本地最多领先 1 天），云端还会拒绝所有未来日期。
凡是接口返回日期，前端都要 `dateUtil.setServerDate()` 校准，新增接口时别漏。

**Q：`daily-self-check-app/` 是什么？**
并行的 uni-app 实现，云函数已与主线分叉。**去留待定** —— 需你决定保留哪一套，删除前请勿基于它继续开发。

**Q：为什么不用 TDesign / echarts？**
主包体积限制 2MB。TDesign 引入后体积风险高，echarts 更重，因此图表全部手绘（Canvas 2D），UI 为手写组件。

---

## 九、文档索引

| 文档 | 内容 |
|---|---|
| [`database/README.md`](./database/README.md) | 集合、权限、索引、触发器、订阅消息配置 |
| [`代码检查报告.md`](./代码检查报告.md) | 第一~三轮：静态审查 → 运行时验证 → 技术债清理（34/36 完成） |
| [`代码检查报告-第四轮复检.md`](./代码检查报告-第四轮复检.md) | 第四轮：新增 2 个 P1、7 个 P2、10 个 P3 |
| [`docs/打卡自律小程序-开发方案.md`](./docs/打卡自律小程序-开发方案.md) | 原始产品与开发方案（项目书 v1.0） |
| [`docs/前端独立开发方案.md`](./docs/前端独立开发方案.md) | 前端架构设计 |
| [`docs/uni-app迁移方案.md`](./docs/uni-app迁移方案.md) | uni-app 并行方案的背景（已分叉） |
| [`docs/HBuilderX运行指南.md`](./docs/HBuilderX运行指南.md) | uni-app 分支的运行说明 |

---

## 十、目录命名与品牌

- 仓库目录名 `streakup` 与配置里的 `projectname` 保持一致（**全小写、无空格**，便于跨平台与命令行处理）
- 中文显示名已定案为 **日帧**，已同步 `app.json` 导航栏标题、各页面标题、关于页与页脚文案
- 英文标识 **StreakUp** 仅作为副标题与仓库目录名保留，不再作为界面主标题
- slogan 方向（未定）：一日一帧 / 把日子一帧一帧存下来

---

*微信原生小程序 + 云开发 · MVP*
