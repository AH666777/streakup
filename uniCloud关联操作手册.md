# HBuilderX 关联 uniCloud 云服务空间 · 完整步骤

> 目标：把 `daily-self-check-app/uniCloud-aliyun/` 里的云函数和数据库，部署到 DCloud 云服务空间。
> 全程约 15-25 分钟。

---

## ⚠️ 开始前：你的截图有两处错误，必须先改

### 错误 1：HBuilderX 打开的是错误的目录

截图里左侧展开的是 `streakup`（根目录），顶层面板显示的 `cloudfunctions` / `miniprogram` / `project.config.json` —— **这些全是原生工程的东西，跟 uni-app 无关。**

原生工程的云函数用的是 `wx-server-sdk`，上传到 uniCloud 会直接报错。

**正确做法：**
1. HBuilderX 菜单 **文件 → 关闭所有项目**（或 `Ctrl + Alt + W` 关闭标签）
2. 菜单 **文件 → 打开目录**
3. 选到 **`streakup\daily-self-check-app`**（注意最后一级是 `daily-self-check-app`）
4. 打开后，左侧应该能看到这样的结构：

```
daily-self-check-app
├── App.vue
├── manifest.json
├── pages.json
├── components/
├── pages/
├── utils/
├── uniCloud-aliyun/       ← 关键：云函数和数据库都在这里
│   ├── cloudfunctions/
│   └── database/
```

**判断是否打开对了**：项目根目录必须能直接看到 `manifest.json`。如果看到的是 `cloudfunctions` 和 `project.config.json`，就是错的。

### 错误 2：根目录的 `cloudfunctions/` 会被误上传

原生工程（根目录）的 `cloudfunctions/` 里是 `wx-server-sdk` 代码。打开正确的工程后，HBuilderX 右键菜单里就不会再出现它了。如果还看得见，说明还是没切换成功。

---

## 第 1 步：注册 / 登录 DCloud 账号

菜单 **工具 → 登录账号**（快捷键 `Shift + Alt + Q`）

- 没账号 → 点「立即注册」，用邮箱注册，**需要邮箱验证**
- 有账号 → 输入账号密码

登录成功后左下角状态栏会显示你的昵称。

---

## 第 2 步：新建 uniCloud 服务空间

菜单 **云 → uniCloud → 创建服务空间**

弹窗里会让你选择服务商：

|选项 | 说明 | 建议 |
|---|---|---|
| **阿里云** | 最成熟，免费额度足够个人项目 | ✅ **选这个** |
| 腾讯云 | 也可用 | 目录会是 `uniCloud-tcb`，代码要改 provider |

> 你的项目目录叫 `uniCloud-aliyun`，所以**必须选阿里云**，否则目录名和服务商不匹配会报错。

填完点创建，免费开通（需要实名认证，未认证也能先用免费额度）。

---

## 第 3 步：把项目关联到服务空间

1. 在左侧项目树里**右键 `uniCloud-aliyun` 文件夹**
2. 选 **「关联云服务空间」**
3. 下拉框里选中你刚创建的空间，点确定

**成功标志**：文件夹图标上会多一个「云」的角标，展开后子文件夹也会显示云图标；
运行项目时底部控制台出现「已连接云端云函数环境，服务空间id为 env-xxxx」。

### ⚠️ 找不到这些菜单项？三个原因按顺序排查

**HBuilderX 顶部没有「云」菜单。** 全部 uniCloud 操作入口都在**项目树的右键菜单**里，
不要去菜单栏找。

| 现象 | 原因 | 解决 |
|---|---|---|
| 右键菜单里没有任何 uniCloud 相关项 | **当前激活的是另一个项目** | 左侧树里点一下 `daily-self-check-app`，让它高亮。同一窗口开了多个项目时，只有激活的项目才有这些菜单 |
| 右键菜单里没有任何 uniCloud 相关项 | 没登录 DCloud 账号 | 工具 → 登录账号（`Shift+Alt+Q`）。未登录时所有云相关菜单消失 |
| 有「关联云服务空间」但项目树看不到该文件夹 | 打开的目录层级不对 | 根目录必须能直接看到 `manifest.json` |

---

## 第 4 步：上传数据库 Schema（必须最先做）

云函数要用集合，集合不存在会直接报错。**顺序不能颠倒：先建集合，再传云函数。**

> ⭐ **更省事的做法**：第 3 步关联成功后，右键 `uniCloud-aliyun` → **「初始化向导」**，
> 它会一步步引导你上传云函数和数据库 schema，比手动点不容易漏。
> 下面的第 4-7 步是「不用向导、手动做」时的等价操作。

在 `uniCloud-aliyun/database/` 下有 5 个文件，**全选，右键 → 上传 DB Schema**：

- `streakup-habits.schema.json`
- `streakup-checkins.schema.json`
- `streakup-members.schema.json`
- `streakup-groups.schema.json`
- `streakup-group-members.schema.json`

上传后打开菜单 **云 → uniCloud → web 控制台 → 云数据库**，应该能看到这 5 个集合。

---

## 第 5 步：上传索引

同样在 `database/` 目录，右键 **`indexList.json` → 上传索引**

这一步很容易漏。**没有索引，数据量上来后热力图和统计会明显变慢**，而且超过 100 条记录后查询可能直接报错。

---

## 第 6 步：上传公共模块（最容易漏、报错最迷惑）

右键 `uniCloud-aliyun/cloudfunctions/common` → **上传公共模块**

不传这一步的话，7 个云函数全部会报 `Cannot find module 'common'`。

---

## 第 7 步：上传 7 个云函数

在 `uniCloud-aliyun/cloudfunctions/` 下，**全选 7 个文件夹**，右键 → **上传所有云函数**：

```
checkin       checkVip      getHeatmap
getStats      habit         sendRemind
dailyJob
```

> `dailyJob` 和 `sendRemind` 现在可以先传，它们只靠定时触发器运行，不影响功能验证。

---

## 第 8 步：给 sendRemind 安装订阅消息模块

1. 右键 `sendRemind` → **添加公共模块依赖**
2. 搜索并勾选 **`uni-subscribemsg`** → 确定

不装的话 `sendRemind` 会在返回体里报 `code: 501`（代码里已处理，不会让定时任务崩溃，但发不出消息）。

---

## 第 9 步：填 sendRemind 的配置

打开 `uniCloud-aliyun/cloudfunctions/sendRemind/config.js`，填两处：

```js
// 1. DCloud 应用 id
// 获取：浏览器打开 https://dev.dcloud.net.cn/pages/app/list
// 「 uniCloud 服务空间」那一列就是 DCloud_APPID
DCloud_APPID: '你的DCloudAppID',

// 2. 订阅消息模板 id
// 获取：微信公众平台 → 小程序 → 订阅消息 → 我的模板 → 选用模板
// 选和「打卡提醒」语义接近的，把模板 ID 复制过来
DEFAULT_TEMPLATE_ID: 'wb0XXXXXXXXXXXXXXXX',
```

> **开发阶段可以先不填**，`sendRemind` 会返回「未配置模板 ID」的提示，不影响其他功能。上架前必须填。

---

## 第 10 步：给 checkVip 设置环境变量

`checkVip` 云函数的 `activate` 动作需要一个调试口令，代码里读的是 `process.env.VIP_DEBUG_KEY`。

1. 打开菜单 **云 → uniCloud → web 控制台 → 云函数 → checkVip → 环境变量**
2. 新增变量：`VIP_DEBUG_KEY`，值填一串你自己知道的随机字符串

> 这个变量只用于开发期手动开通会员。真接了微信支付后要删掉这个入口。

---

## 第 11 步：配置定时触发器

在 **web 控制台 → 云函数** 里分别设置：

| 云函数 | 触发器 | Cron |
|---|---|---|
| `dailyJob` | 每天 00:05 | `0 5 0 * * *` |
| `sendRemind` | 每分钟 | `0 * * * * *` |

> `dailyJob` 的作用是「昨天没打卡的习惯，streak 归零」。不配也能手动打卡，只是 streak 不会自动断。

---

## 第 12 步：切换到云端模式

改一个文件：`daily-self-check-app/config/index.js`

```js
// 找到这一行
USE_MOCK: true,
        ↓ 改成
USE_MOCK: false,
```

---

## 第 13 步：运行验证

### 路线 A：先验证 H5（最快）

菜单 **运行 → 运行到浏览器 → Chrome**

打开 F12 控制台，看到这两行就说明云端连上了：

```
[StreakUp] 已初始化 uniCloud（aliyun），数据走云端
```

然后：
1. 进「我的」页 → 应显示**免费额度 3 个**（这数据来自 `checkVip` 云函数）
2. 建一个习惯 → 刷新页面 → 习惯还在 → **说明数据真的写进云数据库了**
3. 点打卡 → 看 web 控制台的 `streakup-checkins` 集合，多了一条 `_id` 形如 `xxx_2026-10-09` 的记录

### 路线 B：微信开发者工具

1. 菜单 **运行 → 运行到小程序模拟器 → 微信开发者工具**
2. 微信开发者工具里需要先填 **AppID**：工具栏「详情 → 本地设置 → AppID」填你自己的小程序 appid
   - 没有 appid 就用 `touristappid`，但游客模式**无法调uniCloud 云函数**
3. 控制台同样应看到 `已初始化 uniCloud（aliyun）`

---

## 常见报错对照表

| 报错 | 原因 | 解决 |
|---|---|---|
| `Cannot find module 'common'` | 公共模块没传 | 第 6 步，右键 common → 上传公共模块 |
| `集合不存在` / `collection not exists` | Schema 没上传 | 第 4 步 |
| `request:fail url not in domain list` | 微信开发者工具未勾选「不校验合法域名」 | 微信工具 → 详情 → 本地设置 → 勾上 |
| 调用云函数返回 `code: 404` | 云函数没上传成功 | 第 7 步重传 |
| `未检测到 uniCloud` | 工程没打开对，或没关联服务空间 | 回第 0 / 第 3 步 |
| 页面显示的是本地假数据 | `USE_MOCK` 还是 true | 第 12 步 |
| `streakup-xxx is not authorized` | 集合权限 | schema 里已设 `permission.read: false`，云函数内访问不受影响；若报错请检查是否误勾了「自定义安全规则」 |
| 上传报 `provider 不匹配` | 服务空间选了腾讯云 | 第 2 步改成阿里云 |

---

## 怎么判断这次真的成功

三个条件同时满足才算部署完成：

1. `streakup-habits` 集合里有你新建的习惯
2. `streakup-checkins` 里有 `_id = 习惯id_日期` 的记录
3. **关掉浏览器再打开，习惯和打卡记录都还在**（这条最关键，能排除是不是还在读本地缓存）

---

## 建议的执行顺序

分两段做，别一次全上：

**第一段（今天就能做完）**：第 1 → 2 → 3 → 4 → 5 → 6 → 7 → 12 → 13路线 A
→验证数据落库和打卡全流程

**第二段（上架前）**：第 8 → 9 → 10 → 11 + 微信开发者工具真机验证
→ 订阅消息、定时任务这些第二版功能

这样即使第二段卡住，核心的打卡功能已经能用了。

---

*文档结束*
