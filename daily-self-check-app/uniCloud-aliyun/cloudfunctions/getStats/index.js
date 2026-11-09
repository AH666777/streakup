/**
 * getStats 云函数：总览数据看板
 *  - 汇总：习惯总数、本周完成率、最长连续、累计次数
 *  - 本周每日完成数（周一至周日）
 *  - 近 N 周完成率对比（柱状图数据）
 *
 * event: { range?: 7 | 30 | 56 }
 */

const {
  store, cmd, ok, handle, today, addDays, isTargetDay
} = require('common');

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

exports.main = handle(async ({ uid, event }) => {
  const dateStr = today();
  const rangeDays = [7, 30, 56].includes(parseInt(event.range, 10)) ? parseInt(event.range, 10) : 7;

  const habits = await store.findWhere('habits', { uid, archived: false }, { limit: 100 });

  if (!habits.length) {
    return ok({
      totalHabits: 0,
      totalCheckins: 0,
      maxStreak: 0,
      weekRate: 0,
      rangeRate: 0,
      weekdaySeries: new Array(7).fill(0),
      weekdayLabels: WEEKDAY_LABELS,
      rangeSeries: [],
      rangeLabels: [],
      topHabits: []
    });
  }

  const start = addDays(dateStr, -(rangeDays - 1));
  const checkins = await store.findWhere('checkins',
    { uid, date: cmd().gte(start) }, { limit: 1000 });

  // date -> Set(habitId)
  const byDate = {};
  checkins.forEach((c) => {
    (byDate[c.date] = byDate[c.date] || new Set()).add(c.habitId);
  });

  const shouldDo = (d) => habits.filter((h) => isTargetDay(h.frequency, d)).length;

  /* ---- 本周（周一为起点） ---- */
  const jsDay = new Date(`${dateStr}T00:00:00+08:00`).getUTCDay(); // 0=周日
  const monday = addDays(dateStr, -(((jsDay + 6) % 7)));
  const weekdaySeries = new Array(7).fill(0);
  let weekDone = 0;
  let weekShould = 0;
  for (let i = 0; i < 7; i += 1) {
    const d = addDays(monday, i);
    const done = (byDate[d] ? byDate[d].size : 0);
    weekdaySeries[i] = done;
    if (d <= dateStr) {
      weekDone += done;
      weekShould += shouldDo(d);
    }
  }
  const weekRate = weekShould ? Math.round((weekDone / weekShould) * 100) : 0;

  /* ---- 区间完成率 ---- */
  let rangeDone = 0;
  let rangeShould = 0;
  const rangeSeries = [];
  const rangeLabels = [];
  const weekBuckets = Math.ceil(rangeDays / 7);
  for (let w = weekBuckets - 1; w >= 0; w -= 1) {
    let dDone = 0;
    let dShould = 0;
    let sample = 0;
    for (let i = 0; i < 7; i += 1) {
      const d = addDays(dateStr, -(w * 7) - (6 - i));
      if (d < start) continue;
      dDone += byDate[d] ? byDate[d].size : 0;
      dShould += shouldDo(d);
      sample += 1;
    }
    if (sample) {
      rangeSeries.push(dShould ? Math.round((dDone / dShould) * 100) : 0);
      rangeLabels.push(addDays(dateStr, -(w * 7) - 6).slice(5));
    }
  }
  Object.keys(byDate).forEach((d) => { rangeDone += byDate[d].size; });
  for (let i = 0; i < rangeDays; i += 1) rangeShould += shouldDo(addDays(start, i));
  const rangeRate = rangeShould ? Math.round((rangeDone / rangeShould) * 100) : 0;

  const topHabits = habits
    .map((h) => ({
      id: h._id, name: h.name, icon: h.icon, color: h.color,
      streak: h.streak || 0, maxStreak: h.maxStreak || 0, totalCount: h.totalCount || 0
    }))
    .sort((a, b) => b.streak - a.streak)
    .slice(0, 5);

  return ok({
    totalHabits: habits.length,
    totalCheckins: habits.reduce((s, h) => s + (h.totalCount || 0), 0),
    maxStreak: habits.reduce((s, h) => s + Math.max(h.maxStreak || 0, h.streak || 0), 0),
    weekRate,
    rangeRate,
    weekdaySeries,
    weekdayLabels: WEEKDAY_LABELS,
    rangeSeries,
    rangeLabels,
    topHabits
  });
});
