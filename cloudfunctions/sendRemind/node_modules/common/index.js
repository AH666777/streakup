/**
 * Streakup 云函数公共层
 *
 * 设计约束（来自项目书「开发要求」硬约束章节）：
 * 1. 日期统一使用 "YYYY-MM-DD" 字符串，跨云函数传递禁止使用 Date 对象；
 * 2. 时区必须显式指定 Asia/Shanghai（云函数默认 UTC，否则打卡日期会差一天）；
 * 3. 所有云函数统一返回体 { code, msg, data }；
 * 4. streak 只允许在云函数维护，客户端永远不自行计算。
 */

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const TZ = 'Asia/Shanghai';
const DB = {
  habits: 'habits',
  checkins: 'checkins',
  groups: 'groups',
  groupMembers: 'group_members',
  templates: 'templates',
  members: 'members'
};

/** 业务错误码 */
const CODE = {
  OK: 0,
  PARAM_INVALID: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  LIMIT_EXCEEDED: 429, // 免费额度用尽（前端会弹会员引导）
  RATE_LIMITED: 430,   // 操作太频繁（自定义码，刻意与 429 区分，避免误弹会员引导）
  SERVER_ERROR: 500
};

/**
 * 免费版习惯上限 —— 全项目唯一来源。
 * 之前 habit.js / checkVip.js / 前端 config / app.js / mine.js 各写一份，
 * 改一次要同步 5~6 个文件，现在统一从 common 导出。
 */
const FREE_HABIT_LIMIT = 3;

/* ------------------------------------------------------------------ *
 * 响应封装
 * ------------------------------------------------------------------ */

function ok(data = null, msg = 'ok') {
  return { code: CODE.OK, msg, data };
}

function fail(code = CODE.SERVER_ERROR, msg = '服务器开小差了') {
  return { code, msg, data: null };
}

/* ------------------------------------------------------------------ *
 * 日志：结构化 JSON + 请求 ID
 * ⚠️ 只记录定位所需信息，绝不写入 openid / 令牌 / 用户数据
 * ------------------------------------------------------------------ */

function log(level, reqId, msg, extra) {
  const line = Object.assign({
    t: new Date().toISOString(),
    level,
    reqId,
    msg
  }, extra || {});
  // eslint-disable-next-line no-console
  (level === 'error' ? console.error : console.log)(JSON.stringify(line));
}

/* ------------------------------------------------------------------ *
 * 限流：进程内滑动计数
 *
 * 云函数容器会复用，进程内计数已能挡住绝大部分脚本刷接口。
 * ⚠️ 这不是强限流：多容器并发时配额会成倍放宽。
 *    要做到严格限制需接入云开发风控或 Redis，这里先解决"完全没限流"的问题。
 * ------------------------------------------------------------------ */

const buckets = new Map();

/**
 * @param {string} key 维度 key，如 `checkin:<openid>`
 * @param {number} limit 窗口内允许的次数
 * @param {number} windowMs 窗口长度
 * @returns {boolean} true = 放行
 */
function rateLimit(key, limit = 30, windowMs = 60 * 1000) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now > b.resetAt) {
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  b.count += 1;

  // 防止 Map 无限增长：条目过多时清理已过期窗口
  if (buckets.size > 2000) {
    buckets.forEach((v, k) => { if (now > v.resetAt) buckets.delete(k); });
  }
  return b.count <= limit;
}

/**
 * 把 handler 包装成统一响应体，并兜底捕获异常。
 * @param {(ctx:{openid:string, event:object, reqId:string}) => Promise<object>} handler
 */
function handle(handler) {
  return async (event) => {
    const ctx = cloud.getWXContext();
    const openid = ctx.OPENID;
    // 请求 ID 贯穿日志与响应，用户报障时凭它可以串起整条链路
    const reqId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    try {
      // ⚠️ 这里曾经是 `!openid && event.__needAuth !== false`，
      //    把是否鉴权的决定权交给了客户端入参（攻击者可塞 __needAuth:false 绕过）。
      //    全项目没有任何匿名入口用到它，已删除；需要免鉴权时另写 handlePublic()，
      //    不要在同一条路径上开后门。
      if (!openid) {
        return Object.assign(fail(CODE.UNAUTHORIZED, '未获取到用户身份'), { requestId: reqId });
      }
      const res = await handler({ openid, event: event || {}, ctx, reqId });
      return Object.assign({ code: CODE.OK, msg: 'ok', requestId: reqId }, res);
    } catch (err) {
      log('error', reqId, 'handler failed', {
        action: event && event.action,
        err: (err && err.message) || String(err)
      });
      return Object.assign(
        fail(CODE.SERVER_ERROR, '服务器开小差了'),
        { requestId: reqId }
      );
    }
  };
}

/* ------------------------------------------------------------------ *
 * 日期 / 时区工具（全部以 Asia/Shanghai 为准）
 * ------------------------------------------------------------------ */

/** 取上海时区下的日期各字段（不能用 toISOString，那是 UTC） */
function shanghaiNow(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return { date: fmt.format(now) };
}

function today(now = new Date()) {
  return shanghaiNow(now).date;
}

/** "2025-03-15" -> Date（按上海时区 00:00:00 构造） */
function parseDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0) + 8 * 3600 * 1000);
}

function addDays(dateStr, n) {
  const d = parseDate(dateStr);
  if (!d) return null;
  d.setUTCDate(d.getUTCDate() + n);
  // 反向用 UTC 取值，避免再次经过本地时区偏移
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function diffDays(a, b) {
  const da = parseDate(a);
  const db = parseDate(b);
  if (!da || !db) return 0;
  return Math.round((da - db) / 86400000);
}

/** "08:00" -> 距离目标日期该时刻的毫秒偏移（用于定时触发器判断） */
function minutesOfDay(timeStr) {
  if (!/^\d{2}:\d{2}$/.test(timeStr || '')) return null;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

/* ------------------------------------------------------------------ *
 * 频次 / 排期工具
 *
 * ── 数据模型（frequency）──────────────────────────────────────────
 *   type          'daily' | 'weekly' | 'custom'
 *   scope         'all' | 'workday' | 'restday'   —— 适用日期类型
 *   times         number    type=weekly 且不分区的「每周目标次数」
 *   split         boolean   type=weekly 且 scope=all 时，工作日/休息日分别设目标
 *   workdayTimes  number    split 时工作日的每周目标（≤5）
 *   restdayTimes  number    split 时休息日的每周目标（≤2）
 *   days          number[]  type=custom，1=周一 … 7=周日
 *
 * ── 核心抽象：配额池（segment）────────────────────────────────────
 * 把「一周」切成若干独立计数的池：
 *   scope=workday      → 只有一个池 workday
 *   scope=restday      → 只有一个池 restday
 *   scope=all 不分区    → 只有一个池 all（整周共用一个目标）
 *   scope=all 分区      → workday / restday 两个池，各自独立计数
 *
 * 这样三种频次都能用同一套进度算法表达：
 *   本周已完成 / 本周目标（池内超额不虚增），
 * 也就不用再为「每周 3 次」写一条特殊分支 —— 这正是之前 P1-D 的成因：
 * frequency.times 只存在于表单和存储里，从未参与任何计算。
 * ------------------------------------------------------------------ */

const SCOPES = ['all', 'workday', 'restday'];
const SEG_ALL = 'all';

function toInt(value, dft) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : dft;
}

function clamp(value, lo, hi) {
  return Math.min(Math.max(value, lo), hi);
}

/** 周一=1 … 周日=7（与 frequency.days 的约定一致） */
function isoWeekday(dateStr) {
  const d = parseDate(dateStr);
  if (!d) return 1;
  const js = d.getUTCDay();
  return js === 0 ? 7 : js;
}

/**
 * 法定节假日表（每年底更新；官方发布后替换此表）。
 * 键为 'YYYY-MM-DD'，值：
 *   'holiday' = 法定休息（即便原本是工作日也放假）
 *   'workday' = 调休补班（即便原本是周末也要上班）
 * 未登记的日期回落「周六日为休息、其余为工作日」的常规规则。
 * 数据来源：国务院办公厅 2026（2025-11-04）、2027（2026-11-05）放假安排通知。
 */
const HOLIDAYS = {
  '2026-01-01': 'holiday',
  '2026-01-02': 'holiday',
  '2026-01-03': 'holiday',
  '2026-02-14': 'workday',
  '2026-02-15': 'holiday',
  '2026-02-16': 'holiday',
  '2026-02-17': 'holiday',
  '2026-02-18': 'holiday',
  '2026-02-19': 'holiday',
  '2026-02-20': 'holiday',
  '2026-02-21': 'holiday',
  '2026-02-22': 'holiday',
  '2026-02-23': 'holiday',
  '2026-02-28': 'workday',
  '2026-04-04': 'holiday',
  '2026-04-05': 'holiday',
  '2026-04-06': 'holiday',
  '2026-05-01': 'holiday',
  '2026-05-02': 'holiday',
  '2026-05-03': 'holiday',
  '2026-05-04': 'holiday',
  '2026-05-05': 'holiday',
  '2026-05-09': 'workday',
  '2026-06-19': 'holiday',
  '2026-06-20': 'holiday',
  '2026-06-21': 'holiday',
  '2026-09-20': 'workday',
  '2026-09-25': 'holiday',
  '2026-09-26': 'holiday',
  '2026-09-27': 'holiday',
  '2026-10-01': 'holiday',
  '2026-10-02': 'holiday',
  '2026-10-03': 'holiday',
  '2026-10-04': 'holiday',
  '2026-10-05': 'holiday',
  '2026-10-06': 'holiday',
  '2026-10-07': 'holiday',
  '2026-10-10': 'workday',
  '2027-01-01': 'holiday',
  '2027-01-02': 'holiday',
  '2027-01-03': 'holiday',
  '2027-01-31': 'workday',
  '2027-02-05': 'holiday',
  '2027-02-06': 'holiday',
  '2027-02-07': 'holiday',
  '2027-02-08': 'holiday',
  '2027-02-09': 'holiday',
  '2027-02-10': 'holiday',
  '2027-02-11': 'holiday',
  '2027-02-12': 'holiday',
  '2027-02-13': 'holiday',
  '2027-02-14': 'workday',
  '2027-04-03': 'holiday',
  '2027-04-04': 'holiday',
  '2027-04-05': 'holiday',
  '2027-05-01': 'holiday',
  '2027-05-02': 'holiday',
  '2027-05-03': 'holiday',
  '2027-05-04': 'holiday',
  '2027-05-05': 'holiday',
  '2027-05-08': 'workday',
  '2027-06-09': 'holiday',
  '2027-09-15': 'holiday',
  '2027-09-26': 'workday',
  '2027-10-01': 'holiday',
  '2027-10-02': 'holiday',
  '2027-10-03': 'holiday',
  '2027-10-04': 'holiday',
  '2027-10-05': 'holiday',
  '2027-10-06': 'holiday',
  '2027-10-07': 'holiday',
  '2027-10-09': 'workday',
};

/**
 * 日期类型：先查法定节假日表，命中则直接返回；否则按周末判定。
 * 这是「工作日 / 休息日」判定的唯一裁决点 —— isTargetDay、segmentOf、
 * quotaOf（经 countSegmentDays）都依赖它，改这一处全链路即获得节假日感知。
 * ⚠️ weekly 的配额走显式字段（workdayTimes / restdayTimes），不依赖天数，
 *    所以节假日不会动 weekly 的「每周 N 次」目标，只影响 daily / 分区习惯的按天计数。
 * ⚠️ custom（按星期约定）在 isTargetDay 中先行 return，不经过本判定，故不受节假日影响。
 */
function dayKind(dateStr) {
  const tag = HOLIDAYS[dateStr];
  if (tag === 'holiday') return 'restday';
  if (tag === 'workday') return 'workday';
  return isoWeekday(dateStr) >= 6 ? 'restday' : 'workday';
}

/** 所在周（周一为起点）的周一日期；与统计页「本周从周一起」口径一致 */
function weekStartOf(dateStr) {
  return addDays(dateStr, -(isoWeekday(dateStr) - 1));
}

function typeOf(frequency) {
  const t = frequency && frequency.type;
  return t === 'weekly' || t === 'custom' ? t : 'daily';
}

function scopeOf(frequency) {
  const s = frequency && frequency.scope;
  return SCOPES.indexOf(s) > -1 ? s : 'all';
}

/** 是否按工作日/休息日分开配置目标（只有 weekly + scope=all 才有意义） */
function isSplit(frequency) {
  return typeOf(frequency) === 'weekly'
    && scopeOf(frequency) === 'all'
    && !!(frequency && frequency.split);
}

/** 该日期落在哪个配额池 */
function segmentOf(frequency, dateStr) {
  const scope = scopeOf(frequency);
  if (scope !== 'all') return scope;
  return isSplit(frequency) ? dayKind(dateStr) : SEG_ALL;
}

/**
 * 该习惯在 dateStr 是否是「适用日」。
 * ⚠️ 只判日期类型与自定义星期，不含配额——「今天还必须打吗」用 needCheckin()。
 */
function isTargetDay(frequency, dateStr) {
  const scope = scopeOf(frequency);
  if (scope !== 'all' && dayKind(dateStr) !== scope) return false;

  if (typeOf(frequency) === 'custom') {
    const days = (frequency.days || []).map(Number); // 1=周一 … 7=周日
    if (!days.length) return true;
    return days.indexOf(isoWeekday(dateStr)) > -1;
  }
  return true;
}

/** 某个池在某一周里有几天是适用日 */
function countSegmentDays(frequency, weekStart, seg) {
  let n = 0;
  for (let i = 0; i < 7; i += 1) {
    const d = addDays(weekStart, i);
    if (!isTargetDay(frequency, d)) continue;
    if (segmentOf(frequency, d) === seg) n += 1;
  }
  return n;
}

/**
 * 某一周各配额池的目标次数。
 * daily / custom 的目标就是「该池当周的适用天数」，
 * 所以「每天」「每周一三五」不需要单独字段，天然自洽。
 */
function quotaOf(frequency, weekStart) {
  const w = weekStartOf(weekStart);
  const type = typeOf(frequency);
  const scope = scopeOf(frequency);
  const q = { all: 0, workday: 0, restday: 0 };

  if (type === 'weekly') {
    const legacy = clamp(toInt(frequency.times, 3), 1, 7);
    if (scope === 'workday') {
      q.workday = clamp(toInt(frequency.workdayTimes, legacy), 0, 5);
    } else if (scope === 'restday') {
      q.restday = clamp(toInt(frequency.restdayTimes, legacy), 0, 2);
    } else if (isSplit(frequency)) {
      q.workday = clamp(toInt(frequency.workdayTimes, 3), 0, 5);
      q.restday = clamp(toInt(frequency.restdayTimes, 1), 0, 2);
    } else {
      q.all = legacy;
    }
    return q;
  }

  if (scope === 'workday') q.workday = countSegmentDays(frequency, w, 'workday');
  else if (scope === 'restday') q.restday = countSegmentDays(frequency, w, 'restday');
  else q.all = countSegmentDays(frequency, w, 'all');
  return q;
}

function quotaTotal(quota) {
  return (quota.all || 0) + (quota.workday || 0) + (quota.restday || 0);
}

/**
 * 某一周的预算与实际完成。
 * @param {object} frequency
 * @param {string} weekStart 该周周一
 * @param {Iterable<string>} dates 打卡日期集合
 * @param {{from?:string,to?:string}} [range] 只统计区间内的日期（用于首尾不满一周的统计）
 * @returns {{weekStart:string,weekEnd:string,quota:object,done:object,capped:object,
 *            total:number,should:number,doneTotal:number,met:boolean}}
 *
 * should 与 total 在「整周」时相等（且为整数）；
 * 传入 range 时 should 会按适用天数比例折算，可能带小数。
 */
function weekBudget(frequency, weekStart, dates, range) {
  const w = weekStartOf(weekStart);
  const quota = quotaOf(frequency, w);
  const set = dates instanceof Set ? dates : new Set(dates || []);
  const from = range && range.from;
  const to = range && range.to;

  const segs = {
    all: { applicable: 0, inRange: 0, done: 0 },
    workday: { applicable: 0, inRange: 0, done: 0 },
    restday: { applicable: 0, inRange: 0, done: 0 }
  };

  for (let i = 0; i < 7; i += 1) {
    const d = addDays(w, i);
    if (!isTargetDay(frequency, d)) continue;
    const s = segs[segmentOf(frequency, d)];
    s.applicable += 1;
    if (from && d < from) continue;
    if (to && d > to) continue;
    s.inRange += 1;
    if (set.has(d)) s.done += 1;
  }

  const done = { all: segs.all.done, workday: segs.workday.done, restday: segs.restday.done };
  const capped = { all: 0, workday: 0, restday: 0 };
  let should = 0;
  let doneTotal = 0;

  ['all', 'workday', 'restday'].forEach((key) => {
    const q = quota[key] || 0;
    if (!q) return;
    const frac = segs[key].applicable ? segs[key].inRange / segs[key].applicable : 0;
    const target = q * frac;
    // 池内超额不虚增：一天打 3 次不等于完成 3 天的配额
    const c = Math.min(done[key], target);
    capped[key] = c;
    should += target;
    doneTotal += c;
  });

  const total = quotaTotal(quota);
  return {
    weekStart: w,
    weekEnd: addDays(w, 6),
    quota,
    done,
    capped,
    total,
    should,
    doneTotal,
    met: total > 0 && doneTotal >= total - 1e-9
  };
}

/**
 * 本周进度（含今天所在池的剩余次数）。
 * 列表、详情、打卡响应都用它，避免端上各自算一遍配额。
 *
 * ⚠️ 只统计 <= dateStr 的打卡：补卡只允许昨天，正常不会有未来记录，
 *    但设备时区错乱可能写进"明天"的记录，那会让今天被提前判成「不需要打卡」。
 */
function weekProgress(frequency, dateStr, dates) {
  const all = dates instanceof Set ? dates : new Set(dates || []);
  const upto = new Set();
  all.forEach((d) => { if (d <= dateStr) upto.add(d); });

  const b = weekBudget(frequency, weekStartOf(dateStr), upto);
  const seg = segmentOf(frequency, dateStr);
  const q = b.quota[seg] || 0;
  const d = b.done[seg] || 0;
  return {
    weekStart: b.weekStart,
    weekEnd: b.weekEnd,
    quota: b.quota,
    done: b.done,
    capped: b.capped,
    total: b.total,
    doneTotal: b.doneTotal,
    remaining: Math.max(b.total - b.doneTotal, 0),
    met: b.met,
    segment: seg,
    segmentQuota: q,
    segmentDone: Math.min(d, q),
    segmentRemaining: Math.max(q - d, 0)
  };
}

/**
 * 今天是否还「需要」打卡。
 * isTargetDay 只回答「今天属不属于该习惯」；
 * needCheckin 还要看今天所在池是否已经达标——每周 N 次提前完成后，
 * 就不该再出现在「今日待打卡」的分母里，也不该继续提醒。
 */
function needCheckin(frequency, dateStr, dates) {
  if (!isTargetDay(frequency, dateStr)) return false;
  const p = weekProgress(frequency, dateStr, dates);
  return p.segmentQuota > 0 && p.segmentDone < p.segmentQuota;
}

/* ------------------------------------------------------------------ *
 * streak 计算（唯一权威实现）
 * ------------------------------------------------------------------ */

/**
 * 依据「打卡日期集合」+ frequency 计算当前连续长度。
 *
 * 单位随频次而变（返回值同时给出单位，端上据此显示「天 / 周」）：
 *  - daily / custom：连续命中目标日的天数（非目标日跳过，不中断）
 *  - weekly：连续「达成周配额」的周数。用「天」衡量按周打卡的习惯没有意义，
 *    配额是 3 次却天天显示「连续 1 天」正是之前 P1-D 的表象。
 *
 * @param {string[]} sortedDates 打卡日期（无需预排序，内部转 Set）
 * @param {object} frequency
 * @param {string} todayStr 今天
 */
function calcStreak(sortedDates, frequency, todayStr) {
  if (!sortedDates || !sortedDates.length) return 0;
  const set = new Set(sortedDates);
  if (typeOf(frequency) === 'weekly') return calcWeekStreak(set, frequency, todayStr);

  // 锚点：今天没打卡时从昨天开始算，避免「今天还没打就断签」
  let cursor = set.has(todayStr) ? todayStr : addDays(todayStr, -1);
  let streak = 0;
  // 最多回溯 365 天，避免死循环（每轮固定前进一天，跳过日也计数）
  for (let i = 0; i < 365; i += 1) {
    // ⚠️ 非目标日必须「跳过」，不能「中断」。
    //    原先这里是 `else break`，于是「每周一三五」这类自定义频次的习惯
    //    只要今天不是目标日就当场停下 —— 周一/三/五全打卡也只显示连续 1 天，
    //    到周日更是直接归零，等于把「按周打卡」判成「必须天天打卡」。
    if (!isTargetDay(frequency, cursor)) {
      cursor = addDays(cursor, -1);
      continue;
    }
    if (!set.has(cursor)) break;
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

/** 连续达成周配额的周数（最多回溯 104 周 ≈ 2 年） */
function calcWeekStreak(set, frequency, todayStr) {
  let w = weekStartOf(todayStr);
  // 本周还没达标不算断：从上周开始数，与「今天还没打卡不算断」同一口径
  if (!weekBudget(frequency, w, set).met) w = addDays(w, -7);
  let streak = 0;
  for (let i = 0; i < 104; i += 1) {
    if (!weekBudget(frequency, w, set).met) break;
    streak += 1;
    w = addDays(w, -7);
  }
  return streak;
}

/** streak 的计量单位：weekly 按周，其余按天 */
function streakUnit(frequency) {
  return typeOf(frequency) === 'weekly' ? 'week' : 'day';
}

/**
 * 从 dateStr 的前一天起往回找「最近的目标日」（最多找满一个周期 7 天）。
 * 找不到（frequency 数据异常）返回 null。
 */
function prevTargetDay(frequency, dateStr) {
  let d = addDays(dateStr, -1);
  for (let i = 0; i < 7; i += 1) {
    if (isTargetDay(frequency, d)) return d;
    d = addDays(d, -1);
  }
  return null;
}

/**
 * dailyJob 用：判断习惯相对 nowDateStr 是否算「断签」。
 *
 * 判据不是「昨天 / 今天有没有打卡」，而是「上一个应打卡日有没有漏」：
 *  - dailyJob 在 00:05 跑，今天才刚开始，不能因为今天还没打卡就判死；
 *  - 自定义频次（如每周一三五）在周二、周日这些天本来就该没有记录，
 *    拿「昨天」当基准会把人误判成断签、把 streak 清零。
 *
 * weekly 频次按「周」判定：只有整周（上周及本周）都没有任何记录才算断。
 * 精确的「上周有没有达标」需要全量记录，交给下次打卡时的 calcStreak 重算；
 * 这里只需保证不会把还在坚持的人误清零。
 *
 * @param {string} lastCheckDate 最近一次打卡日期
 * @param {string} nowDateStr 今天
 * @param {object} [frequency] 习惯频次；缺省按每日处理
 */
function isBroken(lastCheckDate, nowDateStr, frequency) {
  if (!lastCheckDate) return true;
  if (typeOf(frequency) === 'weekly') {
    return lastCheckDate < addDays(weekStartOf(nowDateStr), -7);
  }
  const prev = prevTargetDay(frequency || { type: 'daily' }, nowDateStr);
  if (!prev) return false; // 频次数据异常时不误杀
  return lastCheckDate < prev;
}

/**
 * 频次归一化 —— 写入前与读取旧数据时都走这里，避免端上各写一份。
 * 旧数据只有 { type:'weekly', times:3 }，没有 scope/split，这里补成全量结构，
 * 使上层逻辑不必到处判空。
 */
function normalizeFrequency(freq = {}) {
  const type = ['daily', 'weekly', 'custom'].includes(freq.type) ? freq.type : 'daily';
  const scope = SCOPES.indexOf(freq.scope) > -1 ? freq.scope : 'all';

  if (type === 'weekly') {
    const legacy = clamp(toInt(freq.times, 3), 1, 7);
    const out = { type, scope };
    if (scope === 'all' && freq.split) {
      out.split = true;
      out.workdayTimes = clamp(toInt(freq.workdayTimes, 3), 0, 5);
      out.restdayTimes = clamp(toInt(freq.restdayTimes, 1), 0, 2);
      // times 只作为「本周合计」的派生值保留，读取方请用 quotaOf
      out.times = out.workdayTimes + out.restdayTimes;
    } else if (scope === 'workday') {
      out.workdayTimes = clamp(toInt(freq.workdayTimes, legacy), 0, 5);
      out.times = out.workdayTimes;
    } else if (scope === 'restday') {
      out.restdayTimes = clamp(toInt(freq.restdayTimes, legacy), 0, 2);
      out.times = out.restdayTimes;
    } else {
      out.times = legacy;
    }
    return out;
  }

  if (type === 'custom') {
    // 星期必须与该习惯的适用日期类型求交。
    // 否则「仅休息日 + 周一三五」这种交集为空的组合会造出一个死习惯：
    // 一周七天 isTargetDay 全为 false → 本周目标恒为 0 → 打卡按钮永远点不动，
    // 而界面上完全看不出原因。求交后 days 为空表示「该段内每一天」，
    // 与 isTargetDay 对空 days 的处理一致。
    const bound = scope === 'workday' ? [1, 5] : (scope === 'restday' ? [6, 7] : [1, 7]);
    const days = (Array.isArray(freq.days) ? freq.days : [])
      .map(Number)
      .filter((d) => d >= bound[0] && d <= bound[1]);
    return { type, scope, days: [...new Set(days)].sort((a, b) => a - b) };
  }

  return { type: 'daily', scope };
}

/* ------------------------------------------------------------------ *
 * 会员校验（项目书 §5：入口统一走 checkVip）
 * ------------------------------------------------------------------ */

/**
 * @returns {Promise<{isVip:boolean, vipType:string, vipExpireAt:string}>}
 */
async function checkVip(openid) {
  try {
    const res = await cloud.database().collection(DB.members)
      .where({ _openid: openid })
      .limit(1)
      .get();
    if (!res.data.length) return { isVip: false, vipType: 'none', vipExpireAt: '' };
    const m = res.data[0];
    const notExpired = !m.vipExpireAt || m.vipExpireAt > today();
    return {
      isVip: notExpired && m.vipType !== 'none',
      vipType: m.vipType || 'none',
      vipExpireAt: m.vipExpireAt || ''
    };
  } catch (e) {
    console.warn('[checkVip] 查询失败，按非会员处理', e);
    return { isVip: false, vipType: 'none', vipExpireAt: '' };
  }
}

module.exports = {
  cloud,
  DB,
  CODE,
  TZ,
  FREE_HABIT_LIMIT,
  ok,
  fail,
  handle,
  log,
  rateLimit,
  checkVip,
  today,
  shanghaiNow,
  parseDate,
  addDays,
  diffDays,
  minutesOfDay,
  dayKind,
  weekStartOf,
  isoWeekday,
  segmentOf,
  quotaOf,
  quotaTotal,
  weekBudget,
  weekProgress,
  needCheckin,
  isTargetDay,
  calcStreak,
  streakUnit,
  prevTargetDay,
  isBroken,
  normalizeFrequency
};