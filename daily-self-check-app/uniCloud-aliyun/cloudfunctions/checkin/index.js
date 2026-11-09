/**
 * checkin 云函数：打卡 / 取消打卡 / 补卡
 *
 * 实现要点（项目书 §5、§6）：
 * 1. _id = `${habitId}_${date}`（方案 B），天然去重，重复打卡是更新同一文档；
 * 2. 补卡只允许昨天（今天直接打卡），补昨天的卡可以续上 streak；
 * 3. streak 永远由 checkins 全量重算，绝不做「+1/-1」增量，避免误差累积；
 * 4. uniCloud 无事务 → 「幂等 + 顺序写」，安全性论证见 common/index.js 顶部注释。
 *
 * action:
 *   - do      { habitId, date?, count?, remark? }
 *   - cancel  { habitId, date? }
 */

const {
  store, CODE, ok, fail, handle, today, addDays, calcStreak
} = require('common');

const docId = (habitId, date) => `${habitId}_${date}`;

/** 回溯上限：与 common.calcStreak 的 365 天保持一致 */
const HISTORY_LIMIT = 365;

/**
 * 依据 checkins 全量重算 habit 的统计字段并写回。
 * 这是 streak 的唯一写入口 —— 所有改动都落在这里，避免多处算出不同结果。
 */
async function syncHabitStats(uid, habit, dateStr) {
  const rows = await store.findWhere('checkins', { uid, habitId: habit._id }, { limit: HISTORY_LIMIT });
  const dates = rows.map((d) => d.date);
  const sorted = dates.slice().sort();
  const streak = calcStreak(sorted, habit.frequency, dateStr);
  const total = rows.reduce((s, d) => s + (d.count || 0), 0);

  await store.updateDoc('habits', habit._id, {
    streak,
    maxStreak: Math.max(habit.maxStreak || 0, streak),
    totalCount: total,
    lastCheckDate: sorted.length ? sorted[sorted.length - 1] : '',
    updatedAt: Date.now()
  });

  return { streak, total, lastCheckDate: sorted.length ? sorted[sorted.length - 1] : '' };
}

exports.main = handle(async ({ uid, event }) => {
  const dateStr = today();
  const { habitId, action } = event;

  if (!habitId) return fail(CODE.PARAM_INVALID, '缺少 habitId');

  // 目标日期：默认今天；补卡只允许昨天
  let target = event.date || dateStr;
  if (action === 'do' && target !== dateStr) {
    if (target !== addDays(dateStr, -1)) {
      return fail(CODE.PARAM_INVALID, '只能补卡昨天');
    }
  }
  if (action === 'cancel' && target !== dateStr) {
    return fail(CODE.FORBIDDEN, '仅支持取消今天的打卡');
  }
  if (action !== 'do' && action !== 'cancel') {
    return fail(CODE.PARAM_INVALID, `未知 action: ${action}`);
  }

  const habits = await store.findWhere('habits', { _id: habitId, uid, archived: false }, { limit: 1 });
  if (!habits.length) return fail(CODE.NOT_FOUND, '习惯不存在或已归档');
  const habit = habits[0];

  const id = docId(habitId, target);
  const existing = await store.getDoc('checkins', id);

  /* ---------------- 打卡 ---------------- */
  if (action === 'do') {
    const inc = Math.min(Math.max(parseInt(event.count, 10) || 1, 1), 20);
    const newCount = existing ? (existing.count || 0) + inc : inc;
    const remark = event.remark !== undefined
      ? String(event.remark).slice(0, 100)
      : (existing ? (existing.remark || '') : '');

    if (existing) {
      await store.updateDoc('checkins', id, {
        count: newCount,
        remark,
        updatedAt: Date.now()
      });
    } else {
      // 显式指定 _id：uniCloud 会沿用它，这是「一天一条」的去重基础
      await store.addDoc('checkins', {
        _id: id,
        uid,
        habitId,
        date: target,
        count: newCount,
        remark,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
    }

    const stats = await syncHabitStats(uid, habit, dateStr);

    return ok({
      date: target,
      count: newCount,
      streak: stats.streak,
      totalCount: stats.total,
      targetCount: habit.targetCount || 1,
      done: newCount >= (habit.targetCount || 1)
    });
  }

  /* ---------------- 取消打卡 ---------------- */
  // 走到这里 action 必为 'cancel'（上面已拦截其他值）
  if (!existing) return fail(CODE.NOT_FOUND, '今天还没有打卡记录');
  await store.removeDoc('checkins', id);

  const stats = await syncHabitStats(uid, habit, dateStr);

  return ok({
    date: target,
    count: 0,
    streak: stats.streak,
    totalCount: stats.total,
    targetCount: habit.targetCount || 1,
    done: false
  });
});

/** 导出内部函数供自测使用（uniCloud 不会自动调用 _test 之外的命名） */
exports._test = { docId, syncHabitStats, HISTORY_LIMIT };
