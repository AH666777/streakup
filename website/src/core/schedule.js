/**
 * 排期核心算法 —— 由 miniprogram/utils/date.js 自动转换而来（逐字同构）。
 *
 * ⚠️ 本文件是 date.js 的 ESM 版本，算法一行未改，含 2026/2027 节假日表。
 *    修改规则：先改 date.js 与 cloudfunctions/common/index.js 并保持对拍通过，
 *    再重新生成本文件。禁止在此处单独改算法，否则网站端与小程序端会漂移。
 *
 * Website 侧只用它做「展示计算」（今日是否适用、本周进度、streak 文案），
 * 真实写入操作在接入云端后仍以云函数为准。
 */

/**
 * 日期 / streak 工具（客户端侧唯一实现）
 *
 * ⚠️ 重要约束（项目书 §7.1）：日期统一使用 "YYYY-MM-DD" 字符串。
 * 客户端的 toISOString() 是 UTC，会导致日期差一天，
 * 因此这里手动按本地时间拼接，绝不使用 toISOString()。
 *
 * ⚠️ 本文件同时是「客户端日期工具」与「Mock 层 streak 工具」的合并结果
 *    （原先 utils/date.js 与 utils/mock/streak.js 各写一份，逻辑重复）。
 *    utils/mock/streak.js 现在只是一个转发壳，保留它是为了不改调用方。
 *
 * ⚠️ 云端还有一份实现（cloudfunctions/common/index.js），它强制 Asia/Shanghai。
 *    云函数部署时只打包自身目录，无法反向 require 小程序代码，所以这份重复
 *    是物理限制导致的、无法消除；两边靠 selftest 跑同一批用例防漂移。
 */

const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

/** 服务端日期缓存：云端是权威时基（Asia/Shanghai），客户端只是镜像 */
let serverDate = '';
let serverDateAt = 0;
const SERVER_DATE_TTL = 6 * 3600 * 1000; // 6 小时，超时后退回本地日期

function pad(n) {
  return n < 10 ? `0${n}` : `${n}`;
}

/** Date -> "YYYY-MM-DD"（按设备本地时区） */
function format(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * 由云端返回的日期校准本地时基。
 * 云端统一 Asia/Shanghai，客户端用设备时区 —— 海外 / 手动改时区的用户
 * 两边会差一天，打卡日与补卡日都会错位。凡是接口有返回日期就调用一次。
 */
function setServerDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return;
  serverDate = dateStr;
  serverDateAt = Date.now();
}

/**
 * 今天。优先用服务端日期；本地已跨过零点时以本地为准往前走。
 * @returns {string} "YYYY-MM-DD"
 */
/**
 * 时基裁决（纯函数）。抽出来是为了让自检能直接覆盖边界，
 * today() 只负责取设备本地日期，不再把「策略」和「取时间」揉在一起。
 *
 * 服务端是权威：本地最多只能比服务端前进 1 天（正常跨零点）。
 * 领先 2 天以上 = 设备时间被调快 / 时区远超上海，必须钉回服务端日期，
 * 否则打卡会落到云端「未来」被 400 拒绝，用户只看到「按钮点了没反应」。
 * 注意 diffDays(a, b) 返回 a - b，别把参数顺序写反。
 */
function resolveToday(local, server, fresh) {
  if (!server || !fresh) return local;
  const ahead = diffDays(local, server);
  // 服务端日期比本地早一周以上：不可能是时区差（最多差 1 天），
  // 只可能是接口返回了陈旧/伪造值。此时服务端不再可信，回落本地，
  // 否则用户会被永久锁死在过去某一天。
  if (ahead > 7) return local;
  // 领先 2~7 天：设备时间被调快 / 时区远超上海，钉回服务端日期
  if (ahead > 1) return server;
  // 字符串比较对 YYYY-MM-DD 有效；本地翻篇后采用本地的新日期，但不许倒退
  return local > server ? local : server;
}

function today() {
  const local = format(new Date());
  const fresh = Boolean(serverDate) && Date.now() - serverDateAt <= SERVER_DATE_TTL;
  return resolveToday(local, serverDate, fresh);
}

/** "YYYY-MM-DD" -> Date（本地时区 00:00） */
function parse(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(dateStr, n) {
  const d = parse(dateStr);
  if (!d) return null;
  d.setDate(d.getDate() + n);
  return format(d);
}

function diffDays(a, b) {
  const da = parse(a);
  const db2 = parse(b);
  if (!da || !db2) return 0;
  return Math.round((da - db2) / 86400000);
}

/** 星期几，0=周日 */
function weekday(dateStr) {
  const d = parse(dateStr);
  return d ? d.getDay() : 0;
}

/* ------------------------------------------------------------------ *
 * 频次 / 排期工具
 *
 * ⚠️ 本段与 cloudfunctions/common/index.js 的「频次 / 排期」段**逐行同构**，
 *    只有时区实现不同（这里用设备本地时区，云端强制 Asia/Shanghai）。
 *    改任何一边都必须同步另一边，并跑 `node tools/check-frequency-parity.js`
 *    对拍 —— 两侧各自跑自己的用例是抓不到实现漂移的。
 *
 * 数据模型见 common 的注释：核心是把一周切成若干「配额池」，
 * daily / weekly / custom 三种频次共用同一套进度算法。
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

/** 周一=1 … 周日=7 */
function isoWeekday(dateStr) {
  const w = weekday(dateStr);
  return w === 0 ? 7 : w;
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

/** 所在周（周一为起点）的周一日期 */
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

function isSplit(frequency) {
  return typeOf(frequency) === 'weekly'
    && scopeOf(frequency) === 'all'
    && !!(frequency && frequency.split);
}

function segmentOf(frequency, dateStr) {
  const scope = scopeOf(frequency);
  if (scope !== 'all') return scope;
  return isSplit(frequency) ? dayKind(dateStr) : SEG_ALL;
}

/**
 * 该习惯在 dateStr 当天是否是「适用日」。
 * ⚠️ 只判日期类型与自定义星期，不含配额——「今天还必须打吗」用 needCheckin()。
 */
function isTargetDay(frequency, dateStr) {
  const scope = scopeOf(frequency);
  if (scope !== 'all' && dayKind(dateStr) !== scope) return false;

  if (typeOf(frequency) === 'custom') {
    const days = (frequency.days || []).map(Number);
    if (!days.length) return true;
    return days.indexOf(isoWeekday(dateStr)) > -1;
  }
  return true;
}

function countSegmentDays(frequency, weekStart, seg) {
  let n = 0;
  for (let i = 0; i < 7; i += 1) {
    const d = addDays(weekStart, i);
    if (!isTargetDay(frequency, d)) continue;
    if (segmentOf(frequency, d) === seg) n += 1;
  }
  return n;
}

/** 某一周各配额池的目标次数；daily / custom 的目标 = 该池当周的适用天数 */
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

/** 某一周的预算与实际完成（range 用于统计首尾不满一周的区间） */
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
 * ⚠️ 只统计 <= dateStr 的打卡：设备时区错乱写进的"未来记录"会让今天被提前判成已完成。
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
 * 今天是否还「需要」打卡：适用日 + 今天所在配额池未达标。
 * 每周 N 次提前完成后就不该再算进「今日待打卡」的分母。
 */
function needCheckin(frequency, dateStr, dates) {
  if (!isTargetDay(frequency, dateStr)) return false;
  const p = weekProgress(frequency, dateStr, dates);
  return p.segmentQuota > 0 && p.segmentDone < p.segmentQuota;
}

/**
 * 依据打卡日期集合计算当前连续长度。
 * daily / custom 按「天」（非目标日跳过，不中断）；weekly 按「周」（达成周配额的连续周数）。
 * @param {string[]} sortedDates "YYYY-MM-DD" 数组（无需预先排序，内部用 Set）
 */
function calcStreak(sortedDates, frequency, todayStr) {
  if (!sortedDates || !sortedDates.length) return 0;
  const set = new Set(sortedDates);
  if (typeOf(frequency) === 'weekly') return calcWeekStreak(set, frequency, todayStr);

  let cursor = set.has(todayStr) ? todayStr : addDays(todayStr, -1);
  let streak = 0;
  // 最多回溯 365 天，避免死循环（每轮固定前进一天，跳过日也计数）
  for (let i = 0; i < 365; i += 1) {
    // ⚠️ 非目标日必须「跳过」而不是「中断」，与云端 common 保持同一语义。
    //    原先 `else break` 会让「每周一三五」这类习惯的 streak 恒为 1、周日归零。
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

/** 连续达成周配额的周数（最多回溯 104 周） */
function calcWeekStreak(set, frequency, todayStr) {
  let w = weekStartOf(todayStr);
  // 本周还没达标不算断：从上周开始数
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

/** 从 dateStr 前一天起往回找最近的目标日（最多找满一个周期 7 天），找不到返回 null */
function prevTargetDay(frequency, dateStr) {
  let d = addDays(dateStr, -1);
  for (let i = 0; i < 7; i += 1) {
    if (isTargetDay(frequency, d)) return d;
    d = addDays(d, -1);
  }
  return null;
}

/**
 * dailyJob 用：lastCheckDate 是否已构成断签。
 * 判据是「上一个应打卡日有没有漏」，不是「昨天有没有打」——
 * 自定义频次在非目标日本来就没有记录，按「昨天」判定会误清零。
 * weekly 按周判定：只有整周（上周及本周）都没有记录才算断。
 */
function isBroken(lastCheckDate, nowDateStr, frequency) {
  if (!lastCheckDate) return true;
  if (typeOf(frequency) === 'weekly') {
    return lastCheckDate < addDays(weekStartOf(nowDateStr), -7);
  }
  const prev = prevTargetDay(frequency || { type: 'daily' }, nowDateStr);
  if (!prev) return false;
  return lastCheckDate < prev;
}

/** 频次归一化：写入前与读取旧数据时都走这里，补全 scope / split 等字段 */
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

export {
WEEK_LABELS,
  format, setServerDate, resolveToday, today, parse, addDays, diffDays, weekday,
  dayKind, weekStartOf, isoWeekday, segmentOf, quotaOf, quotaTotal,
  weekBudget, weekProgress, needCheckin,
  isTargetDay, calcStreak, streakUnit, prevTargetDay, isBroken,
  normalizeFrequency

};
