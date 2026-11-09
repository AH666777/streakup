/**
 * getStats 云函数：总览数据看板
 *  - 汇总：习惯总数、本周完成率、最长连续、累计次数
 *  - 本周每日完成数（周一至周日）
 *  - 近 8 周完成率对比（柱状图数据）
 *
 * event: { range?: 28 | 56 | 84 }（单位：天，必须是 7 的整数倍）
 */

const {
  cloud, DB, ok, handle, today, addDays, weekStartOf, weekBudget, streakUnit
} = require('common');

/**
 * 区间只接受「整周」：折线每个点 = 一个自然周，点数 = range / 7。
 * 之前是 7/30/56 天配「按周聚合」，会出现：
 *   · 7 天只跨 2 个自然周 → 折线只有 2 个点
 *   · 首尾是「半周」，中间是整周 → 分母口径不同，趋势被扭曲
 * 现在起点强制对齐到周一，每个点都是完整周（本周按已过天数折算）。
 */
const RANGE_OPTIONS = [28, 56, 84];
const PAGE_SIZE = 1000;        // 云函数端单次 get 的上限
const MAX_CHECKIN_ROWS = 10000; // 兜底：超过就置 truncated，避免无限翻页

exports.main = handle(async ({ openid, event }) => {
  const db = cloud.database();
  const cmd = db.command;
  const dateStr = today();
  const rangeDays = RANGE_OPTIONS.includes(parseInt(event.range, 10)) ? parseInt(event.range, 10) : 28;
  const weeks = rangeDays / 7;
  const weekStart = weekStartOf(dateStr);
  const start = addDays(weekStart, -(weeks - 1) * 7);

  const habitsRes = await db.collection(DB.habits)
    .where({ _openid: openid, archived: false })
    .limit(100)
    .get();
  const habits = habitsRes.data;

  if (!habits.length) {
    return ok({
      totalHabits: 0,
      totalCheckins: 0,
      maxStreak: 0,
      weekRate: 0,
      rangeRate: 0,
      weekdaySeries: new Array(7).fill(0),
      weekdayLabels: ['一', '二', '三', '四', '五', '六', '日'],
      rangeSeries: [],
      rangeLabels: [],
      rangeWeeks: weeks,
      rangeUnit: 'week',
      topHabits: [],
      // 服务端日期：端上据此校准时基（云端 Asia/Shanghai，客户端是设备时区）
      date: dateStr,
      weekStart
    });
  }

  /* 分页读取。
   * 原来一次 .limit(3000).get() 有两个问题：云函数端单次 get 根本取不到 3000 条，
   * 且无 skip 时「命中上限」也不会被发现 —— 习惯一多，最新记录被静默丢掉，
   * 统计永远只覆盖最旧的一批。 */
  const rows = [];
  for (let skip = 0; skip < MAX_CHECKIN_ROWS; skip += PAGE_SIZE) {
    // 必须给上界 + 显式排序：只有 gte 会把今天之后的补卡数据也算进来；
    // 无 orderBy 时分页顺序不稳定，skip 会漏扫或重复扫描
    const page = await db.collection(DB.checkins)
      .where({ _openid: openid, date: cmd.gte(start).and(cmd.lte(dateStr)) })
      .orderBy('date', 'asc')
      .skip(skip)
      .limit(PAGE_SIZE)
      .get();
    rows.push(...page.data);
    if (page.data.length < PAGE_SIZE) break;
  }
  const truncated = rows.length >= MAX_CHECKIN_ROWS;

  // date -> Set(habitId)；habitId -> Set(date)
  const byDate = {};
  const byHabit = {};
  rows.forEach((c) => {
    (byDate[c.date] = byDate[c.date] || new Set()).add(c.habitId);
    (byHabit[c.habitId] = byHabit[c.habitId] || new Set()).add(c.date);
  });

  /* ---- 本周完成率（配额口径） ----
   * 分母只算「到今天为止」的应完成量（按适用天数比例折算）。
   * 之前是「一天一格」：每个习惯每天都算 1 个应完成，于是
   *   · 每周 3 次的习惯被当成每周 7 次（完成率被系统性低估）
   *   · 仅工作日的习惯在周六日也被计入分母
   * 现在统一走 weekBudget：配额就是配额，池内超额不虚增。 */
  let weekDone = 0;
  let weekShould = 0;
  habits.forEach((h) => {
    const b = weekBudget(h.frequency, weekStart, byHabit[h._id] || [], {
      from: weekStart, to: dateStr
    });
    weekDone += b.doneTotal;
    weekShould += b.should;
  });
  const weekRate = weekShould ? Math.round((weekDone / weekShould) * 100) : 0;

  /* ---- 本周每日打卡数（纯活动量，不参与完成率） ---- */
  const weekdaySeries = new Array(7).fill(0);
  for (let i = 0; i < 7; i += 1) {
    const d = addDays(weekStart, i);
    weekdaySeries[i] = byDate[d] ? byDate[d].size : 0;
  }

  /* ---- 区间完成率：每个自然周一个点，起点已对齐周一 ----
   * 本周这个点用 {from: 周一, to: 今天} 折算，与 weekRate 完全同口径；
   * 历史周都是完整周。这样折线上任意两点可比，也不会出现「半周」拉低曲线。 */
  let rangeDone = 0;
  let rangeShould = 0;
  const rangeSeries = [];
  const rangeLabels = [];
  for (let i = 0; i < weeks; i += 1) {
    const w = addDays(start, i * 7);
    const to = i === weeks - 1 ? dateStr : addDays(w, 6);
    let dDone = 0;
    let dShould = 0;
    habits.forEach((h) => {
      const b = weekBudget(h.frequency, w, byHabit[h._id] || [], { from: w, to });
      dDone += b.doneTotal;
      dShould += b.should;
    });
    rangeDone += dDone;
    rangeShould += dShould;
    rangeSeries.push(dShould ? Math.round((dDone / dShould) * 100) : 0);
    rangeLabels.push(w.slice(5));
  }
  const rangeRate = rangeShould ? Math.round((rangeDone / rangeShould) * 100) : 0;

  const topHabits = habits
    .map((h) => ({
      id: h._id, name: h.name, icon: h.icon, color: h.color,
      streak: h.streak || 0, maxStreak: h.maxStreak || 0, totalCount: h.totalCount || 0,
      streakUnit: streakUnit(h.frequency)
    }))
    .sort((a, b) => b.streak - a.streak)
    .slice(0, 5);

  return ok({
    totalHabits: habits.length,
    totalCheckins: habits.reduce((s, h) => s + (h.totalCount || 0), 0),
    // 只统计「按天」的习惯：weekly 的连续单位是周，混进「最长连续(天)」会得出
    // 「连续 12」这种既不是天也不是周的数字。周频次习惯的连续在下方排行里按周显示。
    maxStreak: habits
      .filter((h) => streakUnit(h.frequency) === 'day')
      .reduce((m, h) => Math.max(m, h.maxStreak || 0, h.streak || 0), 0),
    weekRate,
    rangeRate,
    // 命中读取上限时置 true，便于端上提示"数据量大，统计可能不完整"
    truncated,
    weekdaySeries,
    weekdayLabels: ['一', '二', '三', '四', '五', '六', '日'],
    rangeSeries,
    rangeLabels,
    rangeWeeks: weeks,
    rangeUnit: 'week',
    topHabits,
    date: dateStr,
    weekStart
  });
});