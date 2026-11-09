/**
 * checkin 云函数：打卡 / 取消打卡 / 补卡
 *
 * 关键实现要点（项目书 §5、§6）：
 * 1. 用数据库事务，保证 checkins 与 habits.streak 一致；
 * 2. _id 采用 `habitId_date` 拼接（方案 B），天然去重，不会出现重复记录；
 * 3. 补卡只允许昨天（今天直接打卡），补昨天的卡可以续上 streak；
 * 4. streak 永远在云端重算，不做「+1/-1」这种增量维护，避免误差累积。
 *
 * action:
 *   - do      { habitId, date?, count?, remark? }
 *   - cancel  { habitId, date? }
 */

const {
  cloud, DB, CODE, ok, fail, handle, today, addDays, calcStreak, rateLimit,
  isTargetDay, normalizeFrequency, weekProgress, needCheckin, streakUnit
} = require('common');

// 打卡限流：单用户 1 分钟最多 30 次（多次数习惯一天也就点十几次）
const CHECKIN_LIMIT = 30;

const docId = (habitId, date) => `${habitId}_${date}`;

/**
 * streak 回溯窗口（天）。
 * 之前这里直接 .limit(365) 且不排序，命中上限时取到的是最旧的 365 条，
 * 最近的打卡被丢弃 → 老用户 streak 会被算成 0。改成按日期范围查询。
 */
const STREAK_WINDOW = 400;

/**
 * 业务错误：用于在事务内部中断流程并原样透出错误码。
 * ⚠️ 不要在事务里 return fail()，那会被外层 ok() 包成 code=0 的成功响应。
 */
class BizError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BizError';
    this.code = code;
  }
}

exports.main = handle(async ({ openid, event }) => {
  const db = cloud.database();
  const _ = db.command;
  const dateStr = today();
  const { habitId, action } = event;

  if (!habitId) return fail(CODE.PARAM_INVALID, '缺少 habitId');

  // 限流必须在任何数据库操作之前：被刷时连查询都不该发生
  if (!rateLimit(`checkin:${openid}`, CHECKIN_LIMIT, 60000)) {
    return fail(CODE.RATE_LIMITED, '操作太频繁了，请稍后再试');
  }

  // 目标日期：默认今天；补卡只允许昨天
  let target = event.date || dateStr;
  // 云端必须自己挡未来日期：客户端用设备时区，时间被调快 / 时区靠前时
  // 它的「今天」会跑到云端的明天。写进去就是一条任何统计口径都解释不了的
  // 脏记录，且用户完全无从察觉。服务端是时基的唯一权威。
  if (target > dateStr) return fail(CODE.PARAM_INVALID, '不能给未来的日期打卡');
  if (action === 'do' && target !== dateStr) {
    if (target !== addDays(dateStr, -1)) {
      return fail(CODE.PARAM_INVALID, '只能补卡昨天');
    }
  }
  if (action === 'cancel' && target !== dateStr) {
    return fail(CODE.FORBIDDEN, '仅支持取消今天的打卡');
  }

  const habitRes = await db.collection(DB.habits)
    .where({ _id: habitId, _openid: openid, archived: false })
    .limit(1).get();
  if (!habitRes.data.length) return fail(CODE.NOT_FOUND, '习惯不存在或已归档');
  const habit = habitRes.data[0];
  const freq = normalizeFrequency(habit.frequency);

  // 日期类型控制必须落在服务端：端上把按钮置灰只是提示，不是约束。
  // 允许「在非执行日补一刀」会污染统计口径（记录存在但不算配额）。
  if (!isTargetDay(freq, target)) {
    return fail(CODE.PARAM_INVALID, '该日期不在这个习惯的执行范围内');
  }

  const id = docId(habitId, target);

  const windowStart = addDays(dateStr, -(STREAK_WINDOW - 1));

  try {
    const result = await db.runTransaction(async (tx) => {
      const existingRes = await tx.collection(DB.checkins).doc(id).get().catch(() => ({ data: null }));
      const existing = existingRes && existingRes.data ? existingRes.data : null;

      if (action !== 'do' && action !== 'cancel') {
        throw new BizError(CODE.PARAM_INVALID, `未知 action: ${action}`);
      }
      if (action === 'cancel' && !existing) {
        throw new BizError(CODE.NOT_FOUND, '今天还没有打卡记录');
      }
      // 补卡幂等：昨天已打过就拒绝再补。前端靠 yesterdayDone 隐藏入口，
      // 但那是提示不是约束 —— 请求重放 / 前端 bug 都会静默把 count 累加，
      // 而补的是「昨天」，用户事后几乎不可能发现多记了一次。
      if (action === 'do' && target !== dateStr && existing) {
        throw new BizError(CODE.PARAM_INVALID, '昨天已经打过卡，无需重复补卡');
      }

      // 单次打卡增量（1~20），写入分支与返回值共用，避免两处算法漂移
      const inc = Math.min(Math.max(parseInt(event.count, 10) || 1, 1), 20);

      /* ---------------- 打卡 ---------------- */
      if (action === 'do') {
        const newCount = existing ? existing.count + inc : inc;
        // remark 未传时保留原值，避免重复打卡把备注清空
        const remark = event.remark !== undefined
          ? String(event.remark).slice(0, 100)
          : (existing ? existing.remark : '');

        if (existing) {
          await tx.collection(DB.checkins).doc(id).update({
            data: { count: newCount, remark, updatedAt: Date.now() }
          });
        } else {
          await tx.collection(DB.checkins).doc(id).set({
            data: {
              _id: id,
              _openid: openid,
              habitId,
              date: target,
              count: newCount,
              remark,
              createdAt: Date.now(),
              updatedAt: Date.now()
            }
          });
        }
      }

      /* ---------------- 取消打卡 ---------------- */
      if (action === 'cancel') {
        await tx.collection(DB.checkins).doc(id).remove();
      }

      /* ---------------- 重算 streak（窗口内 + 显式排序） ---------------- */
      const allRes = await tx.collection(DB.checkins)
        .where({ habitId, _openid: openid, date: _.gte(windowStart) })
        .orderBy('date', 'asc')
        .limit(STREAK_WINDOW)
        .get();
      const dates = allRes.data.map((d) => d.date);
      const streak = calcStreak(dates, freq, dateStr);

      const lastCheckDate = dates.length ? dates.slice(-1)[0] : (action === 'do' ? target : '');

      // totalCount 用增量维护，避免依赖全量扫描（否则会被 limit 截断）
      const totalInc = action === 'do' ? inc : -(existing ? existing.count || 0 : 0);

      await tx.collection(DB.habits).doc(habitId).update({
        data: {
          streak,
          maxStreak: Math.max(habit.maxStreak || 0, streak),
          totalCount: _.inc(totalInc),
          lastCheckDate,
          updatedAt: Date.now()
        }
      });

      // 本周配额进度：端上据此直接刷新卡片与进度环，不用再拉一次 list
      const p = weekProgress(freq, dateStr, dates);
      const week = {
        weekDone: p.doneTotal,
        weekTotal: p.total,
        weekRemaining: p.remaining,
        weekMet: p.met,
        needCheckin: needCheckin(freq, dateStr, dates),
        streakUnit: streakUnit(freq)
      };

      if (action === 'cancel') {
        return Object.assign({
          count: 0, streak, targetCount: habit.targetCount || 1, done: false
        }, week);
      }
      const count = existing ? existing.count + inc : inc;
      return Object.assign({
        count,
        streak,
        targetCount: habit.targetCount || 1,
        done: count >= (habit.targetCount || 1)
      }, week);
    });

    return ok(Object.assign({ date: target }, result));
  } catch (err) {
    // 业务错误原样透出，不做二次包装
    if (err instanceof BizError) return fail(err.code, err.message);
    console.error('[checkin] transaction failed', err);
    return fail(CODE.SERVER_ERROR, '打卡失败，请重试');
  }
});