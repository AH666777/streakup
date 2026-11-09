/**
 * getHeatmap 云函数：返回近 N 天的打卡日期 + 每日次数，端上 Canvas 一次绘制。
 * 不返回明细记录，避免超过云函数 1MB 返回上限（项目书 §0.3）。
 *
 * event: { habitId?, days? }
 */

const {
  cloud, DB, CODE, ok, handle, today, addDays
} = require('common');

const _ = cloud.database().command;

/** 单次最多返回的打卡记录数（730 天 × 多习惯场景下的保护上限） */
const MAX_ROWS = 3000;
const PAGE_SIZE = 1000; // 云函数端单次 get 的上限

exports.main = handle(async ({ openid, event }) => {
  const days = Math.min(Math.max(parseInt(event.days, 10) || 365, 30), 730);
  const habitId = event.habitId || '';

  const end = today();
  const start = addDays(end, -(days - 1));

  const where = { _openid: openid, date: _.gte(start).and(_.lte(end)) };
  if (habitId) where.habitId = habitId;

  // 分页读取：单次 .limit(3000) 在云函数端根本取不到这么多，
  // 且没有 skip 就无从发现「被截断了」，更早的记录会被静默丢掉。
  const rows = [];
  for (let skip = 0; skip < MAX_ROWS; skip += PAGE_SIZE) {
    const page = await cloud.database()
      .collection(DB.checkins)
      .where(where)
      .orderBy('date', 'asc')
      .skip(skip)
      .limit(PAGE_SIZE)
      .get();
    rows.push(...page.data);
    if (page.data.length < PAGE_SIZE) break;
  }

  /* ⚠️ 必须返回每日次数，否则热力图色阶永远失效：
   * checkins 的主键是 habitId_date，同一天只有一条记录，次数存在 count 字段。
   * 只返回 dates 的话组件算出的 count 恒为 1，365 个格子全是同一个颜色。
   * dates 去重（多习惯聚合时同一天会命中多条），counts 按天累加。 */
  const dateSet = new Set();
  const counts = {};
  rows.forEach((c) => {
    dateSet.add(c.date);
    counts[c.date] = (counts[c.date] || 0) + (Number(c.count) || 1);
  });
  const dates = [...dateSet].sort();

  return ok({
    // 365 个日期 + 365 个数字约 10KB，远低于 1MB 上限
    dates,
    counts,
    start,
    end,
    days,
    // 命中上限说明还有更早的记录没取到，端上可据此提示
    truncated: rows.length >= MAX_ROWS
  });
});