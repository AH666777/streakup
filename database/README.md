# 数据库集合与索引配置

> **最快的方式**：上传 `cloudfunctions/initDb` 并在云函数控制台执行一次（参数 `{}`），
> 会自动创建下面 5 个 MVP 集合，且可反复执行（已存在的报 `exists`，不会报错）。
> **索引仍需在此之后手动创建** —— 服务端 SDK 没有 `createIndex`。
> 随时可用 `node tools/check-release-ready.js` 查看上线项状态。

## 集合清单

| 集合名 | 用途 | initDb 创建 | 备注 |
|-|-|-|-|
| `habits` | 习惯主体 | ✅ | |
| `checkins` | 打卡记录 | ✅ | |
| `members` | 会员信息 | ✅ | |
| `groups` | 打卡小组 | ✅ | `dailyJob` 会写 `rankSnapshot`，不建会报错 |
| `group_members` | 小组成员 | ✅ | 第二版才用，但索引要建 |
| `templates` | 习惯模板 | ❌ | **第二版预留，当前代码无人引用**，MVP 不必建 |

## 权限设置

MVP 阶段全部设为 **「仅创建者可读写」**（自定义安全规则）：

```json
{
  "read": "auth.openid == doc._openid",
  "write": "auth.openid == doc._openid"
}
```

> ⚠️ 全部走云函数读写，所以客户端权限设为「仅创建者可读写」即可满足安全要求。
> `checkins._id` 为 `habitId_date` 拼接，创建时若 `_openid` 字段缺失会导致校验失败，
> 因此务必确认云函数 `checkin` 已写入 `_openid`（见 `cloudfunctions/checkin/index.js`）。

## 索引配置（重要，影响性能）

### `habits`
| 字段 | 索引类型 |
|-|-|
| `_openid` + `archived` + `sort` | 组合索引（升序） |
| `_openid` | 单字段 |

### `checkins`
| 字段 | 索引类型 |
|-|-|
| `habitId` + `date` | 组合索引（唯一不强制，靠 `_id` 去重） |
| `_openid` + `date` | 组合索引 |
| `date` | 单字段（`getHeatmap` / `getStats` 范围查询用） |

### `habits`（提醒相关，第二版补充）

| 字段 | 索引类型 | 用途 |
|-|-|-|
| `remindAt` | 单字段 | `sendRemind` 每分钟把「到点判断」下推成 `remindAt in [...]` 查询；**没有这个索引会退化成全表扫描** |
| `archived` + `remindAt` | 组合索引 | 与上面的查询条件完全匹配，推荐优先建这个 |

> ⚠️ `sendRemind` 每分钟触发一次。之前的实现是先拉 500 条再在内存过滤，
> 习惯数增长后会变成每分钟一次全表扫描，已改为数据库侧过滤，**必须配套建索引**。

### `group_members`
| 字段 | 索引类型 |
|-|-|
| `groupId` | 单字段 |

## `_id` 约定（去重关键）

`checkins._id = ${habitId}_${date}`，例如 `x8f3a..._2025-03-15`。

这是项目书 §4.2 推荐的**方案 B**：天然去重，重复打卡走 `update` 而非 `add`，
彻底避免「同一习惯同一天出现多条记录」。

## 定时触发器配置（已文件化）

| 云函数 | 配置文件 | cron（7 段） | 触发时机 |
|-|-|-|-|
| `dailyJob` | `cloudfunctions/dailyJob/config.json` | `0 5 0 * * * *` | 每天 00:05 |
| `sendRemind` | `cloudfunctions/sendRemind/config.json` | `0 * * * * * *` | 每 1 分钟 |

> 微信云开发的 `timer` 触发器使用 **Asia/Shanghai（UTC+8）**，cron 为 7 段
> 「秒 分 时 日 月 周 年」，最小粒度 1 分钟，**秒位必须为 0**。
> 配置文件随云函数一起上传即可自动创建触发器，不需要再去控制台手点。
> `tools/check-release-ready.js` 会校验文件存在、7 段格式与秒位。

## 订阅消息模板

需填 **两处，且必须一致**：

| 位置 | 字段 |
|-|-|
| `cloudfunctions/sendRemind/config.js` | `DEFAULT_TEMPLATE_ID` |
| `miniprogram/config/index.js` | `REMIND_TEMPLATE_ID` |

两侧目录互相不可见，无法共享文件，所以靠 `tools/check-release-ready.js` 校验一致性。
字段需为「事项 / 事项 / 时间 / 短语」四字段，若实际模板不同需同步修改
`sendRemind/index.js` 中的 `data` 对象。

> 留空时前端不会请求授权、云端 `sendRemind` 会早退 —— 提醒功能静默不可用，
> 不会有任何报错。这是上线前最容易漏的一项。