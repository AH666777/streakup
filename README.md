# 日帧 · StreakUp

> 习惯打卡工具：微信小程序 + 网站端双形态，核心是「把坚持画成一张热力图」。
>
> 中文名 **日帧** —— 一天一格，一帧一帧把日子存下来。

---

## 1. 项目状态

| 形态 | 状态 | 入口 |
|---|---|---|
| 微信小程序 | 代码完成度较高，仍处 Mock 模式，**未做真机 + 云端联调** | 微信开发者工具导入仓库根目录 |
| 网站端 | v0.1 演示版已上线，游客可浏览全部功能，写操作需登录 | [在线演示](https://streakup-web.app.workbuddy.host/?sharecode=YG7FM7Y7BQ) |
| 真实后端 | 尚未接入网站端；小程序云函数已实现 | 见 `cloudfunctions/` |

当前仓库是**可直接 clone 运行/审阅**的状态，但正式上线仍有若干平台侧操作需要完成，见 [上线待办](#8-上线待办)。

---

## 2. 核心功能

| 能力 | 小程序 | 网站端 | 说明 |
|---|---|---|---|
| 今日待打卡 / 进度环 | ✅ | ✅ | 网站端写操作走登录门禁 |
| 打卡 / 取消 / 补卡 | ✅ | ✅ | 服务端拒绝未来日期与重复补卡，仅昨天可补 |
| 每周 N 次 / 仅工作日 / 仅休息日 / 自定义星期 | ✅ | ✅ | 统一「配额池」模型，双端算法同源 |
| 法定节假日 / 调休感知 | ✅ | ✅ | 内置 2026/2027 表，工作日判定单点裁决 |
| 热力图 / 趋势图 / 统计看板 | ✅ | ✅ | 小程序 Canvas 2D 手绘，网站端 SVG + CSS |
| 归档 / 恢复 / 彻底删除 | ✅ | ✅ | 恢复复用免费额度校验 |
| 深色 / 浅色 / 跟随系统 | ✅ | ✅ | 主题偏好本地持久化 |
| 数据导出 CSV | ✅ | ✅ | 网站端需登录后导出 |
| 微信登录 | ✅（`OPENID`） | ⚠️ 需企业主体资质 | 网站端目前只提供入口和明确提示 |
| 手机号登录 | — | ⚠️ 演示态 | `localStorage` + 前端校验，**不可用于生产** |
| 订阅消息提醒 | ⚠️ 代码就绪，等模板 ID | — | 小程序专属能力 |
| 会员支付 / 小组排行榜 / 模板市场 | ❌ | ❌ | 规划中，`dailyJob` 已预留排行榜快照 |

---

## 3. 技术架构

```mermaid
flowchart LR
  MP[miniprogram 小程序] --> API[utils/api.js]
  API --> ADAPTER[adapter/index.js]
  ADAPTER --> MOCK[mock 本地适配器]
  ADAPTER --> CLOUD[wx.cloud.callFunction]
  CLOUD --> CF[cloudfunctions/*]
  CF --> COMMON[common/index.js 公共层]

  WEB[website 网站端] --> STORE[core/store.js 数据层]
  STORE --> SCHEDULE[core/schedule.js 排期算法]
  STORE --> AUTH[core/auth.js 认证 provider]
  WEB --> GATE[core/gate.js 登录门禁]

  SCHEDULE -. 由 miniprogram/utils/date.js 自动生成 .-> MP
```

关键设计：

- **适配器隔离**：页面只认 `utils/api.js`，Mock 与云端实现可替换。
- **统一返回体**：`{ code, msg, data }`，`code !== 0` 即失败。
- **排期唯一抽象**：把一周切成 `all / workday / restday` 配额池；`isTargetDay / needCheckin / quotaOf / weekProgress` 是唯一口径。
- **streak 只在云端重算**：客户端只读，不做 `+1 / -1` 增量维护。
- **日期统一 `YYYY-MM-DD` 字符串**：客户端必须调用 `dateUtil.setServerDate()` 校准服务端日期。
- **网站端认证可替换**：页面只调 `core/auth.js`；演示 provider 可整体换成短信 / CloudBase / 自建后端。

---

## 4. 目录结构

```text
streakup/
├── project.config.json              微信开发者工具项目配置
├── miniprogram/                     小程序前端
│   ├── pages/                       今日 / 详情 / 编辑 / 统计 / 我的 / 归档
│   ├── components/                  打卡按钮 / 进度环 / 热力图 / 空状态
│   ├── utils/api.js                 唯一对外调用入口
│   ├── utils/adapter/               Mock / 云端适配器
│   ├── utils/date.js                客户端排期与日期算法
│   └── utils/mock/                  Storage 替身、种子数据、Mock 自检
├── cloudfunctions/                  云函数后端
│   ├── common/index.js              鉴权、限流、日期、streak、排期、配额
│   ├── habit/ checkin/ getHeatmap/ getStats/ checkVip/ initDb/
│   ├── dailyJob/                    每日断签归零 + 排行榜快照
│   └── sendRemind/                  订阅消息提醒
├── website/                         Vite + Vue 3 网站端
│   ├── src/core/                    store / auth / gate / schedule / display
│   ├── src/views/                   6 个业务页面
│   ├── src/components/              ProgressRing / Heatmap / LoginSheet / Toast
│   ├── selftest.js                  数据层 + 认证服务自检
│   └── ssrcheck.js                  8 个入口真渲染检查
├── tools/                           静态检查 / 对拍 / 冒烟 / 同步工具
├── database/README.md               云数据库集合、索引、权限
├── assets/icon/                     小程序头像资源
└── daily-self-check-app/             ⚠️ 历史 uni-app 并行实现，已分叉、不再维护
```

**不进入仓库的内容**：`node_modules/`、`website/dist/`、`project.private.config.json`、`.env*`、`.workbuddy/`、`.wbapp_*.genie`、构建缓存与覆盖率报告，以及 `docs/`、各轮代码审查报告、uniCloud 手册等非交付文档——这些文件均保留在本地工作区。

---

## 5. 快速开始

### 5.1 小程序 Mock 模式（推荐首次接触）

1. 打开微信开发者工具 → **导入项目**；
2. 目录选择**仓库根目录** `streakup/`，不是 `miniprogram/`；
3. AppID 选「测试号」；
4. 直接编译。

`miniprogram/config/index.js` 当前 `USE_MOCK: true`，数据存在本地 Storage，并自动生成 365 天种子数据（3 个习惯、630 条打卡），热力图与趋势图开箱即有层次。

### 5.2 网站端本地运行

```bash
cd website
npm install
npm run dev      # http://127.0.0.1:5180
npm run build    # 产物在 website/dist
```

网站端当前为演示态：手机号登录只保存在本机浏览器，不发短信、不上传数据。微信登录按钮会明确提示需企业主体资质。

### 5.3 小程序真实云端模式

按顺序完成：

1. 根 `project.config.json` 已填真实 AppID；
2. 开通云开发，创建环境；
3. 上传并执行 `initDb`（幂等），建立 5 个集合；手动创建索引，详见 [`database/README.md`](./database/README.md)；
4. 各云函数目录执行 `npm install`，随后**必须**运行 `node tools/sync-common.js`；
5. 上传部署 `habit / checkin / getHeatmap / getStats / checkVip / dailyJob / sendRemind / initDb`；
6. `dailyJob` 与 `sendRemind` 的定时触发器随 `config.json` 自动创建；
7. 申请订阅模板 ID，填入 `cloudfunctions/sendRemind/config.js` 与 `miniprogram/config/index.js` 两处；
8. 将 `miniprogram/config/index.js` 的 `USE_MOCK` 改为 `false`；
9. 运行 `node tools/check-release-ready.js` 检查阻塞项。

> `cloudfunctions/common` 是公共层，**不要单独部署**。各云函数里的 `node_modules/common/` 是真实副本而非软链接；改源后必须同步，否则云端会加载旧代码。

---

## 6. 验证与自检

```bash
# 小程序 Mock 层：115 项
node miniprogram/utils/mock/selftest.js

# 云端公共层：89 项
node cloudfunctions/common/selftest.js

# 改过 cloudfunctions/common 后必跑
node tools/sync-common.js
node tools/sync-common.js --check

# 双实现对拍：1919 项
node tools/check-frequency-parity.js

# 云函数运行时冒烟：72 项
node tools/smoke-cloud.js

# 表单 / WXML / require / UI / 上线就绪
node tools/check-habit-edit-form.js
node tools/check-wxml-data.js
node tools/check-require-paths.js
node tools/check-ui-behaviors.js
node tools/check-release-ready.js

# 网站端：58 项自检 + 8 个入口真渲染
node website/selftest.js
node website/ssrcheck.js
```

所有检查均不需要真机或云环境：Mock 层用 `wx` 内存替身，云端冒烟用内存数据库替身，网站端用 Vite SSR 真渲染。

### 已固化的检查工具

| 工具 | 解决的问题 |
|---|---|
| `sync-common.js --check` | `common` 源与部署副本漂移，避免云端冷启动 `MODULE_NOT_FOUND` |
| `check-require-paths.js` | 开发者工具 2.0.x 不支持目录式 `require` |
| `check-frequency-parity.js` | 两份排期实现「各自自测都过、结果却不同」 |
| `smoke-cloud.js` | `db.command` 用法、字段名、事务写法等部署路径问题 |
| `check-wxml-data.js` | 模板引用了 `data` 里不存在的字段导致静默空白 |
| `check-release-ready.js` | Mock 开关、模板 ID 不一致、隐私授权、触发器缺失等静默阻塞项 |

---

## 7. 开发约定

不要推翻以下规则，它们都对应实际踩过的坑：

1. 日期统一 `YYYY-MM-DD` 字符串，禁用 `toISOString()`。
2. 服务端日期为权威；客户端凡接口返回日期，必须 `setServerDate()` 校准。
3. 日期 / 星期 / 工作日判定只用 `common` 提供的工具函数；`dayKind()` 是工作日/休息日唯一裁决点。
4. `streak` 只在云端重算；`weekly` 的 streak 单位是**周**。
5. `checkins._id = ${habitId}_${date}`，天然幂等。
6. 打卡事务内不能 `return fail()`，要抛自定义 `BizError` 在事务外透出。
7. `429` = 免费额度用尽；`430` = 限流。不要复用。
8. Mock 与云端的业务规则必须同步改。
9. 改完 `cloudfunctions/common` 必跑 `node tools/sync-common.js`。
10. 「该不该打卡」与「本周达标没有」是两个问题；配额池是唯一抽象。
11. 两个维度并存时必须求交，避免「仅休息日 + 周一三五」这种空交集习惯。
12. 新断言必须做反向验证：退回旧实现时断言必须报红。

详细事故记录保留在本地工作区的 `代码检查报告.md`、`代码检查报告-第四轮复检.md` 与 `代码审查报告-第五轮.md`，按本仓库约定不上传。

---

## 8. 上线待办

### 小程序

- [x] AppID 已填入根 `project.config.json`
- [ ] ICP 备案（微信后台提交，约 1~2 周）
- [ ] 隐私保护指引在微信后台提交审核
- [ ] 申请订阅消息模板 ID，并填入前后端两处
- [ ] 联调期若改过 `MINIPROGRAM_STATE`，上传正式版前改回 `formal`
- [ ] 云数据库集合、权限、索引创建完成
- [ ] `USE_MOCK` 改为 `false`
- [ ] 服务类目与实际功能相符（建议：工具 → 效率）
- [ ] **真机 + 云端联调**：重点验收统计页、热力图色阶、跨零点打卡、断签归零、订阅消息

### 网站端

- [x] 演示版已构建并发布
- [ ] 接真实认证 provider（短信 / CloudBase / 自建后端）
- [ ] 按 uid 隔离用户数据，替换 `core/store.js`
- [ ] 服务端日期校准，避免跨时区差一天
- [ ] 绑定正式域名 / 部署到稳定托管环境

> 当前自检覆盖的是源码与替身路径，**不能替代真机验收**。前三轮 7 个 P0 中有 5 个在 Mock 模式下测不出来。

---

## 9. 安全说明

- 仓库**不包含 AppSecret、Token、密码或口令明文**；AppID 属于公开信息。
- 微信登录依赖 `OPENID`，不依赖 AppSecret。
- `VIP_DEBUG_KEY` 相关历史后门主线已移除；如需调试，只能走环境变量，绝不写进代码。
- 网站端演示验证码在前端校验，仅用于交互演示，**绝不可用于生产**。
- 上传前请再次运行敏感信息扫描；若新增环境变量，使用 `.env.example` 写占位值，真实值放平台配置。

---

## 10. 文档索引

| 文档 | 内容 |
|---|---|
| [`website/README.md`](./website/README.md) | 网站端启动、登录门禁、认证 provider 与替换点 |
| [`database/README.md`](./database/README.md) | 集合、权限、索引、触发器配置 |

本仓库只收录代码与 README；设计文档、开发书与各轮审查报告保留在本地工作区，不随仓库上传。

`daily-self-check-app/` 是历史 uni-app 并行实现，云函数已与主线分叉，**不建议基于它继续开发**。

---

## 11. 仓库信息

- 远程仓库：<https://github.com/AH666777/streakup>
- 默认分支：`main`
- 仓库内容仅限代码、README 与工程配置；审查报告、设计文档与本地工作区数据不上传。

许可证尚未指定。如需开源，请补充 `LICENSE`（MIT / Apache-2.0 等）并在此处更新状态。

---

## 12. 贡献建议

1. 从 `master` 切出分支，命名如 `fix/streak-week-unit`；
2. 修改排期算法时，必须同时改 `miniprogram/utils/date.js` 与 `cloudfunctions/common/index.js`，跑对拍后重新生成 `website/src/core/schedule.js`；
3. 修改 `common` 后必跑 `sync-common.js`；
4. 提交前至少运行 Mock 自检、common 自检、对拍、网站端自检与 SSR 检查；
5. PR 描述请写清：改了什么、为什么、跑过哪些检查、是否影响线上数据。

---

*日帧 · StreakUp —— 把日子一帧一帧存下来。*
