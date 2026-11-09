/**
 * getHeatmap 云函数：返回近 N 天的打卡日期数组，端上 Canvas 一次绘制。
 *
 * 不返回明细记录，避免超过云函数返回体积上限（项目书 §0.3）：
 * 365 个日期字符串约 5KB，远低于上限。
 *
 * event: { habitId?, days? }
 */

const {
  store, cmd, ok, handle, today, addDays
} = require('common');

exports.main = handle(async ({ uid, event }) => {
  const days = Math.min(Math.max(parseInt(event.days, 10) || 365, 30), 730);
  const habitId = event.habitId || '';

  const end = today();
  const start = addDays(end, -(days - 1));

  const where = { uid, date: cmd().gte(start) };
  if (habitId) where.habitId = habitId;

  const rows = await store.findWhere('checkins', where, { limit: 1000 });

  return ok({
    dates: rows.map((d) => d.date),
    start,
    end,
    days
  });
});
