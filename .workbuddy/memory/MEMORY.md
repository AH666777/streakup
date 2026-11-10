# StreakUp 项目长期记忆

## 身份与路径
- 项目根目录：`.../独立开发项目/streakup`（2026-10-15 由 `Daily self-check` 改名）
- 品牌名 **StreakUp**，配置里的 `projectname` 也是 `streakup`
- 主线技术栈：**原生微信小程序**（`miniprogram/`）+ **微信云开发**（`cloudfunctions/`）
- `daily-self-check-app/` 是并行 uni-app 实现，云函数已与主线分叉，**待用户决定去留**

## 用户偏好 / 约定
- **目录命名**：全小写、无空格、与 App 名一致（用户明确说带空格"不好管理"）
- 注释写中文，且要写清「为什么这么写」，尤其是踩过的坑
- 交付偏好：先要结果/完成度，再决定下一步；不喜欢被追问过多细节

## 架构决策（不要推翻）
- 适配器模式隔离 Mock 与云端（`utils/adapter/`），页面只认 `utils/api.js`
- 统一返回体 `{ code, msg, data }`，`code !== 0` 即失败
- `checkins._id = ${habitId}_${date}`，天然幂等去重
- streak **只在云端重算**，客户端不自行计算
- 日期统一 `"YYYY-MM-DD"` 字符串，云端强制 Asia/Shanghai
- **排期模型只有一个抽象：配额池（segment）**（2026-11-03）
  把一周切成 `all` / `workday` / `restday` 若干独立计数的池，
  `daily`/`weekly`/`custom` 三种频次共用同一套「已完成 / 本周目标」算法。
  四个函数是唯一口径：`isTargetDay`（属不属于今天）、`needCheckin`（还该不该打）、
  `quotaOf`（本周目标）、`weekProgress`（本周进度）。**业务代码不许自己 `if (done < times)`。**
  `frequency = { type, scope, times, split, workdayTimes, restdayTimes, days }`，
  旧数据由 `normalizeFrequency` 补全。
- **weekly 的 streak 单位是「周」**，`streakUnit()` 给出单位；把它当天数用会得到
  「连续 12」这种既不是天也不是周的数字

## 关键教训
- **新版开发者工具 2.0.x 编译器不支持目录式 require**（2026-10-16 真机调试时发现）：
  `require('./adapter')` 在 1.x 会自动解析到 `adapter/index.js`，2.0.x 只按字面找
  `utils/adapter.js` 文件，直接报 `module 'utils/adapter.js' is not defined`。
  引目录必须写全 `./adapter/index.js`（Node 两种都认，写全路径两头兼容）。
  修复点：`miniprogram/utils/api.js:10`
- **静态审查查不出类型用错**：必须用 `wx` 内存替身在 Node 里真跑 Mock 适配器
  （2026-10-15 靠这招发现了 Mock 层 18 处把查询构造器当数组用）
- **不要在事务里 `return fail()`**：会被外层 `ok()` 包成 `code=0` 的成功响应，
  应抛自定义 `BizError` 再在事务外透出
- **不要自造云函数 API**：`bulkWrite` 只认标准操作符，Mock 里"贴心实现"会让本地假通过
- Mock 与云端的业务规则必须同步改，改一处要改另一处
- **凡涉及日期/星期，必须用 `common` 的工具函数，禁止在函数里内联重算**
  （2026-10-16 发现 `getStats` 内联 `new Date(dateStr+'T00:00:00+08:00').getUTCDay()`
  → 拿到前一天 → 统计区间整体偏移一天，400/400 天全错）
- **「工作日 / 休息日」判定只能有一处裁决点 `dayKind(dateStr)`**（2026-11-10 补节假日时确立）：
  任何"今天算工作日还是休息日"都走它，因为它会先查 `HOLIDAYS` 表（法定假=休息、调休补班=上班）
  再回落周末规则。**禁止在别处用 `weekday >= 6` 自行判定日期类型** —— 一旦散落多处，
  节假日逻辑只在一处生效，调休那天整体错一天。新增/改年份的节假日只需更新 `HOLIDAYS`。
- **定时云函数要校验调用来源**：`dailyJob`/`sendRemind` 没走 `handle()`，
  客户端可 `callFunction` 直接触发。判据：定时触发时 `OPENID` 为空。
  ✅ **已于 2026-11-09 核实两个函数都已有 `if (OPENID) return fail(403)`**，此条不再是待办
- **`sanitize()` 会补默认值，所以它永远不能直接当 update 的入参**（2026-11-09 体检）：
  `Object.assign({}, sanitize(event), ...)` 看起来是部分更新，实际是全量覆盖 ——
  只传 `{id, name}` 一个调用就会把 frequency 重置成「每天」、targetCount 变 1、
  icon 变 ✅。正确写法是 `sanitize(Object.assign({}, oldDoc, event))`。
  **凡是「校验 + 补默认值」的函数，用在 update 上都要先拿旧值打底。**
- **改了排期必须重算 streak**（2026-11-09 体检）：streak 是「按该排期下的目标日
  逐日累积」的派生值，换排期后旧值不再成立。`habit.update` 原来只更新 frequency，
  streak 会一直错到用户下次打卡。凡「派生字段 + 可变的源字段」，源变则派生必须重算。
- **CSS 变量只向后代继承，页面根元素的背景切不了深色**（2026-11-09 体检）：
  `--page-bg` 的深色值定义在 `.theme-dark` 上，而 `.theme-dark` 挂在页面根 view 上，
  `page` 元素取到的永远是浅色值。`wx.setBackgroundColor` 只管窗口背景，不改
  page 元素的 CSS 背景。必须给 `.page` 自己加 `background: var(--page-bg)`。
- **`calcStreak` 遇到非目标日必须"跳过"而非"中断"**（2026-11-03 第五轮）：
  原实现 `else break` → 自定义星期习惯（如周一/三/五）streak 恒为 1，
  周日显示 0。`common` 与 `utils/date.js` 两份都要改。`isBroken` 同源同病
  → 已修（11-03 晚）：`isBroken` 判据改为「**上一个应打卡日是否漏了**」，
  新增 `prevTargetDay()`，并必须传 `frequency`（dailyJob 调用处漏传过）
- **`cloudfunctions/common` 是真实副本，不是软链接**（2026-11-03 晚，P0）：
  - 根因：`package.json` 写 `"common": "file:../common"`，npm 装成软链接且记录**绝对路径**；
    项目 10-15 改名后 7 个云函数全部断链，指向已不存在的 `Daily self-check/...`
  - 即使链接正确也没用：软链接指向函数目录**之外**，微信云函数只打包函数自身目录
  - 后果：`require('common')` → `MODULE_NOT_FOUND`，云函数冷启动即 500
  - **五轮 72 条自检全绿也没抓到**，因为自检全走 `require('./index')`
  - 所以：**改完 `common` 必须 `node tools/sync-common.js`**，`--check` 查漂移
- **测试跑的是源码，线上跑的是打包产物**：两者必须被同等对待。
  凡是"部署路径"上的依赖（node_modules 副本、路径大小写、软链接、文件是否被一起打包）
  都不会被源码级自检发现
- **测试的盲区决定了缺陷能活多久**：`weekdaySeries.length === 7`（验形状）、
  `isTargetDay(...) !== undefined`（恒真）这类断言等于没测；Mock 与云端"同错"
  时，双实现对拍也抓不到。写断言要断言**具体数值**，不是长度/类型
- **新断言必须做"退回旧实现"的反向验证**（2026-11-03 晚）：把修复临时改回去，
  新断言必须失败；不失败就说明它又是恒真断言
- **「该不该打卡」和「本周期达标没有」是两个问题**（2026-11-03 调研）：
  any_days（周期内一次）型习惯不存在"目标日"概念，`isTargetDay` 对它恒真是错的。
  本项目 `weekly.times` 就卡在这里（P1-D）。自定义星期（all_days）才能用 isTargetDay
- **两个独立维度并存时，必须问「交集是否可能为空」**（2026-11-03 复查轮）：
  日期类型（workday/restday/all）× 自定义星期（days）看似正交，实则「仅休息日 + 周一三五」
  交集为空 → 一周七天全不适用 → 本周目标恒 0 → 习惯**永远打不上卡**，
  而且没有任何报错，界面只表现为「按钮点不动」。空交集不报错，只静默生产不可用对象。
  修法：`normalizeFrequency` 强制求交；裁空语义 = 「该段内每一天」，永不退化成空集。
  UI 同步置灰 + `validate()` 兜底。
- **小程序对「模板引用了不存在的 data 字段」完全静默**（2026-11-03 复查轮）：
  不报错、不警告，只把那一块渲染成空白。字段名打错一个字母 = 「这段怎么没出来」，
  极易被误判成样式问题。已固化为 `tools/check-wxml-data.js`。
  注意 `item.xxx` 这类深层引用噪声太大（循环变量、端上现算字段），不做硬断言。
- **对外部项目的调研结论要看它的「限制」章节**：功能列表人人都会写，
  已知问题才暴露真实取舍与踩坑

## 覆盖率怎么测（2026-11-03 新增）
```
NODE_V8_COVERAGE=$TEMP/cov node miniprogram/utils/mock/selftest.js
```
V8 coverage 的 script 节点**没有 endOffset**：文件总长取所有 range 的 max endOffset；
覆盖率 = 1 - (count===0 区间并集) / 总长。顶层 range count=1 不代表全文件覆盖。
基线（第五轮）：全项目 ≈20.2%；date.js 92%、common 66.3%、云函数/页面/组件为 0。

## 验证命令
```
node miniprogram/utils/mock/selftest.js    # 115 项（含节假日感知）
node cloudfunctions/common/selftest.js     # 89 项（含节假日感知）
node tools/sync-common.js                  # 🔴 改过 common 必跑（否则云端用旧副本）
node tools/sync-common.js --check          # 漂移检测，有漂移退出码 1
node tools/check-require-paths.js          # require 路径检查（41 处）
node tools/check-frequency-parity.js       # 双实现对拍：16 频次 × 21 天 = 1919 项
node tools/smoke-cloud.js                  # 云端冒烟：内存 DB 真跑 habit/checkin/getStats/update（72 项）
node tools/check-habit-edit-form.js        # 编辑页表单行为：Page 替身驱动（12 项）
node tools/check-wxml-data.js              # 模板引用了 data 里不存在的字段（9 模板）
```
另可比对云函数导入符号 vs common 导出（改 common 后必跑，防止漏导出）：
解构名与 `module.exports` 键逐一比对。

**双实现对拍（2026-10-16 新增，能抓现有机制的盲区）**：
同一输入直接比对 `cloudfunctions/common` 与 `miniprogram/utils/date.js` 的输出。
两侧"各自跑同一批用例"是不够的 —— 用例由各自实现判定，测不出结果不同。
P1-A 就是靠这个抓到的。**2026-11-03 已固化成 `tools/check-frequency-parity.js`。**

**云端冒烟（2026-11-03 新增）**：`tools/smoke-cloud.js` 用内存数据库替身顶掉
wx-server-sdk，真跑云函数。源码级测试永远覆盖不到 `db.command` 用法、字段名、
事务写法 —— 那是部署路径。**替身不认识的操作必须抛错，不许"帮个忙"。**

## 时基约定（重要）
云端强制 Asia/Shanghai，客户端用设备时区 —— 会差一天。
**任何接口只要返回日期，前端就要 `dateUtil.setServerDate()` 校准。**
已有：habit.list/detail、getStats、checkVip。新增接口时别忘。

## 限流约定
- 自定义错误码 **430 = RATE_LIMITED**，不要复用 429（429 = 免费额度，前端见 429 弹会员引导）
- 限流调用必须放在任何数据库操作之前

## 中文命名（已定案 2026-10-16）
**定名「日帧」**（用户拍板）。含义：帧 = 画面的一格，暗合热力图"一天一格"的结构。
候选过程：垒日/续火/日拱/恒格 → 一天一格 → 日课 → 日积 → 用户最终选 **日帧**
（曾考虑「格律」「日迹」，未采纳）。
待同步位置：`app.json` 的 `navigationBarTitleText`、各页面 `navigationBarTitleText`、关于页文案。
slogan 方向（未定）：一日一帧 / 把日子一帧一帧存下来。

## 当前状态（2026-11-09 晚，缺陷收敛轮之后）
- 第五轮 P2/P3 基本收敛；`代码审查报告-第五轮.md` 已追加第十一章修复记录
- **已实现归档恢复**：`habit.list(archived:true)` + `restore`（必须过免费额度）+ 新页面
  `pages/archive/archive` + 「我的」页入口。详情页「可随时恢复」的承诺终于有实现
- **已接入官方隐私授权** `wx.requirePrivacyAuthorize`，老基础库回落自绘弹窗；
  「我的 - 隐私保护指引」改为只展示说明，不覆盖授权状态
- **已建 git**：基线提交 `54d0405`，200 文件。`.gitignore` 用否定规则保留 8 份
  `cloudfunctions/*/node_modules/common` 部署副本，忽略其余约 300MB 可还原依赖
- **新增约定**
  - 云端拒绝 `target > dateStr`；重复补卡由服务端拒绝（前端 `yesterdayDone` 只是提示）
  - `date.js` 的 `resolveToday(local, server, fresh)` 是时基唯一裁决函数：
    领先 2~7 天钉回服务端，>7 天判定服务端数据陈旧并回落本地
  - `sendRemind/config.js` 的 `MINIPROGRAM_STATE` 联调改 developer/trial，上线必须 formal
- 自检：mock **115**、common **89**、云端冒烟 **72**、对拍 **1919**、表单 **12**、
  WXML **10 模板**、UI **35**、require **48**、上线就绪 **8/5/0**、common 漂移 **8 副本**，全绿
- 反向验证累计 **19 项变异全部报红**（16 + 本次节假日 3）；恒真断言与替身形状错误都是靠这轮抓出来的
- **2026-11-10 已实现法定节假日 / 调休感知**（收口上一轮最明确的功能缺口）：
  单点改造 `dayKind`（先查 HOLIDAYS 表再回落周末），双份内联 2026/2027 官方放假安排（72 条，每年底更新）；
  weekly 配额走显式字段不受影响，custom 按星期约定不受影响，daily/分区自动按实际工作日计数
- 剩余阻塞：`USE_MOCK` 仍 true、订阅模板 ID 空、云集合与索引、微信后台隐私指引、真机联调

## AppID 已落地（2026-10-16 晚）
- 真实 AppID：`wx7d1b5b894f42080a`，已写入根 `project.config.json` 与 `miniprogram/project.config.json`（两处都校验过 JSON）
- 顺带把 description 改成「日帧（StreakUp）习惯打卡小程序」
- **注意**：`miniprogram/project.config.json` 是脚手架遗留（其 `miniprogramRoot` 相对路径本身就是错的），
  正常开发只认根配置；已同步 appid 防漂移，可删
- AppSecret 用户未提供（云开发用不到，别主动要）
- 小程序介绍文案已定（A 版 90 字，功能全），用户已注册到微信平台
- **真机 + 云端联调仍未做** —— 72 项自检全在 Mock/Node 层，前三轮 7 个 P0 里 5 个测不出来
