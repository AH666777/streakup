/**
 * habit 云函数：习惯 CRUD（新建 / 编辑 / 归档 / 列表 / 详情 / 删除）
 *
 * action:
 *   - list    列表（含今日打卡状态）；event.archived=true 时只返回已归档习惯
 *   - create  新建
 *   - update  编辑
 *   - archive 归档（archived=true，不物理删除，保护历史统计）
 *   - restore 恢复已归档习惯（同样要过免费额度校验）
 *   - remove  物理删除（仅归档状态下可用，同时清理 checkins）
 *   - detail  单个习惯详情
 */

const {
  cloud, DB, CODE, ok, fail, handle, checkVip, today, addDays,
  isTargetDay, normalizeFrequency, weekProgress, needCheckin, streakUnit, weekStartOf,
  calcStreak, FREE_HABIT_LIMIT, rateLimit
} = require('common');

// 创建习惯限流：单用户 1 分钟最多 10 次（正常用户远远用不到）
const CREATE_LIMIT = 10;

// streak 回溯窗口，与 checkin 云函数保持一致（400 天）
const STREAK_WINDOW = 400;

function sanitize(input = {}) {
  const name = String(input.name || '').trim().slice(0, 20);
  const icon = String(input.icon || '✅').slice(0, 8);
  const color = /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#2BA471';
  // 归一化收敛到 common，端上 / Mock / 云端三处共用一套规则
  const frequency = normalizeFrequency(input.frequency);
  const targetCount = Math.min(Math.max(parseInt(input.targetCount, 10) || 1, 1), 99);
  const remindAt = /^\d{2}:\d{2}$/.test(input.remindAt || '') ? input.remindAt : '';
  return { name, icon, color, frequency, targetCount, remindAt };
}

async function countActiveHabits(openid) {
  const res = await cloud.database().collection(DB.habits)
    .where({ _openid: openid, archived: false })
    .count();
  return res.total;
}

/** 一次查询今日打卡记录，返回 { habitId: doc } */
async function todayCheckinMap(openid, dateStr) {
  const res = await cloud.database().collection(DB.checkins)
    .where({ _openid: openid, date: dateStr })
    .limit(100)
    .get();
  const map = {};
  res.data.forEach((d) => { map[d.habitId] = d; });
  return map;
}

/** 本周（周一至今天）每个习惯的打卡日期，用于算配额进度 */
async function weekDatesMap(db, openid, dateStr) {
  const _ = db.command;
  const res = await db.collection(DB.checkins)
    .where({ _openid: openid, date: _.gte(weekStartOf(dateStr)).and(_.lte(dateStr)) })
    .limit(1000)
    .get();
  const map = {};
  res.data.forEach((d) => { (map[d.habitId] = map[d.habitId] || []).push(d.date); });
  return map;
}

/** 列表 / 详情 / 打卡共用的一份「本周配额进度」 */
function weekFields(frequency, dateStr, dates) {
  const p = weekProgress(frequency, dateStr, dates);
  return {
    targetToday: isTargetDay(frequency, dateStr),
    needCheckin: needCheckin(frequency, dateStr, dates),
    weekStart: p.weekStart,
    weekEnd: p.weekEnd,
    weekDone: p.doneTotal,
    weekTotal: p.total,
    weekRemaining: p.remaining,
    weekMet: p.met,
    weekQuota: p.quota,
    weekCapped: p.capped,
    weekSegment: p.segment,
    weekSegmentDone: p.segmentDone,
    weekSegmentQuota: p.segmentQuota,
    streakUnit: streakUnit(frequency)
  };
}

exports.main = handle(async ({ openid, event }) => {
  const db = cloud.database();
  const dateStr = today();

  switch (event.action) {
    case 'list': {
      // 已归档习惯列表：给「我的 - 已归档习惯」页做恢复 / 彻底删除用。
      // 不计算今日与本周配额 —— 归档习惯不参与任何统计，算了只会误导。
      if (event.archived === true) {
        const arcRes = await db.collection(DB.habits)
          .where({ _openid: openid, archived: true })
          .orderBy('updatedAt', 'desc')
          .limit(100)
          .get();
        const arcList = arcRes.data.map((h) => Object.assign({}, h, {
          frequency: normalizeFrequency(h.frequency)
        }));
        return ok({ list: arcList, date: dateStr, archived: true });
      }

      const res = await db.collection(DB.habits)
        .where({ _openid: openid, archived: false })
        .orderBy('sort', 'asc')
        .limit(100)
        .get();
      const checkinMap = await todayCheckinMap(openid, dateStr);
      const weekMap = await weekDatesMap(db, openid, dateStr);
      const list = res.data.map((h) => {
        const c = checkinMap[h._id];
        const hFreq = normalizeFrequency(h.frequency); // 兼容旧数据的 { type:'weekly', times }
        return Object.assign({}, h, { frequency: hFreq }, {
          todayCount: c ? c.count : 0,
          todayDone: !!c && c.count >= (h.targetCount || 1)
        }, weekFields(hFreq, dateStr, weekMap[h._id] || []));
      });
      return ok({ list, date: dateStr, weekStart: weekStartOf(dateStr), serverTime: dateStr });
    }

    case 'detail': {
      const { id } = event;
      if (!id) return fail(CODE.PARAM_INVALID, '缺少习惯 id');
      const res = await db.collection(DB.habits).where({ _id: id, _openid: openid }).limit(1).get();
      if (!res.data.length) return fail(CODE.NOT_FOUND, '习惯不存在');
      const h = res.data[0];
      const hFreq = normalizeFrequency(h.frequency);

      // 顺带返回今日 / 昨日打卡状态：端上原本要再拉一次 list 接口才能拿到
      const yesterday = addDays(dateStr, -1);
      const cRes = await db.collection(DB.checkins)
        .where({
          habitId: id,
          _openid: openid,
          date: db.command.in([yesterday, dateStr])
        })
        .limit(10)
        .get();
      const byDate = {};
      cRes.data.forEach((d) => { byDate[d.date] = d; });
      const todayRec = byDate[dateStr];
      const yRec = byDate[yesterday];

      const weekMap = await weekDatesMap(db, openid, dateStr);

      return ok(Object.assign({
        habit: Object.assign({}, h, { frequency: hFreq }),
        date: dateStr,
        todayCount: todayRec ? todayRec.count : 0,
        todayDone: !!todayRec && todayRec.count >= (h.targetCount || 1),
        // 昨天已打过卡就不再给补卡入口，避免重复补卡静默累加
        yesterdayDone: !!yRec,
        yesterdayIsTargetDay: isTargetDay(hFreq, yesterday)
      }, weekFields(hFreq, dateStr, weekMap[id] || [])));
    }

    case 'create': {
      if (!rateLimit(`habit:create:${openid}`, CREATE_LIMIT, 60000)) {
        return fail(CODE.RATE_LIMITED, '创建太频繁了，请稍后再试');
      }
      const p = sanitize(event);
      if (!p.name) return fail(CODE.PARAM_INVALID, '习惯名称不能为空');

      const vip = await checkVip(openid);
      if (!vip.isVip && (await countActiveHabits(openid)) >= FREE_HABIT_LIMIT) {
        return fail(CODE.LIMIT_EXCEEDED, `免费版最多创建 ${FREE_HABIT_LIMIT} 个习惯，开通会员解锁无限习惯`);
      }

      const now = Date.now();
      const doc = Object.assign({}, p, {
        _openid: openid,
        streak: 0,
        maxStreak: 0,
        totalCount: 0,
        lastCheckDate: '',
        archived: false,
        sort: now, // 项目书 §7.3：用 sort 字段排序，避免端上排序
        createdAt: now,
        updatedAt: now
      });
      const add = await db.collection(DB.habits).add({ data: doc });
      return ok({ id: add._id });
    }

    case 'update': {
      const { id } = event;
      if (!id) return fail(CODE.PARAM_INVALID, '缺少习惯 id');

      // 必须先读旧文档，两件事都依赖它：
      //  1. sanitize() 会把「没传的字段」填成默认值。若直接用 event，
      //     一个「只改名」的调用会顺带把 frequency 重置成「每天」、
      //     targetCount 重置成 1、icon 重置成 ✅ —— 静默的数据损坏。
      //  2. 排期（frequency）变了必须按新排期重算 streak。
      const oldRes = await db.collection(DB.habits)
        .where({ _id: id, _openid: openid })
        .limit(1)
        .get();
      if (!oldRes.data.length) return fail(CODE.NOT_FOUND, '习惯不存在或无权限');
      const old = oldRes.data[0];

      // 以旧值打底再套 event：未传字段保留原值，传了的照常校验与归一化
      const p = sanitize(Object.assign({}, old, event));
      if (!p.name) return fail(CODE.PARAM_INVALID, '习惯名称不能为空');

      const upd = Object.assign({}, p, { updatedAt: Date.now() });

      /* ---- 排期变更 → 重算 streak ----
       * streak 是「按该排期下的目标日逐日累积」出来的。换了排期之后，
       * 旧值在新排期下已经不成立（每天 → 仅工作日，周末不再算断签；
       * 仅工作日 → 每天，历史周末的空白会变成断签）。
       * 不重算的话这个数字会一直错到用户下次打卡为止。 */
      const freqChanged = JSON.stringify(normalizeFrequency(old.frequency))
        !== JSON.stringify(p.frequency);
      if (freqChanged) {
        const windowStart = addDays(dateStr, -(STREAK_WINDOW - 1));
        const res = await db.collection(DB.checkins)
          .where({ habitId: id, _openid: openid, date: db.command.gte(windowStart) })
          .orderBy('date', 'asc')
          .limit(STREAK_WINDOW)
          .get();
        const dates = res.data.map((d) => d.date);
        const streak = calcStreak(dates, p.frequency, dateStr);
        upd.streak = streak;
        // 与打卡分支同一口径：maxStreak 只增不减，重算不抹掉历史峰值
        upd.maxStreak = Math.max(old.maxStreak || 0, streak);
        upd.lastCheckDate = dates.length ? dates[dates.length - 1] : '';
      }

      const r = await db.collection(DB.habits).where({ _id: id, _openid: openid }).update({ data: upd });
      // 必须校验影响行数：操作他人 / 不存在的习惯时 where 命中 0 行，
      // 不校验就会返回「成功」，端上以为改了其实没改
      if (!r.stats || !r.stats.updated) return fail(CODE.NOT_FOUND, '习惯不存在或无权限');
      return ok({ id, streak: upd.streak !== undefined ? upd.streak : (old.streak || 0) });
    }

    case 'archive': {
      const { id } = event;
      if (!id) return fail(CODE.PARAM_INVALID, '缺少习惯 id');
      const r = await db.collection(DB.habits).where({ _id: id, _openid: openid }).update({
        data: { archived: true, updatedAt: Date.now() }
      });
      if (!r.stats || !r.stats.updated) return fail(CODE.NOT_FOUND, '习惯不存在或无权限');
      return ok({ id });
    }

    case 'restore': {
      const { id } = event;
      if (!id) return fail(CODE.PARAM_INVALID, '缺少习惯 id');
      const res = await db.collection(DB.habits)
        .where({ _id: id, _openid: openid, archived: true })
        .limit(1).get();
      if (!res.data.length) return fail(CODE.NOT_FOUND, '已归档的习惯不存在');

      // 恢复会重新占用免费额度，必须和 create 用同一把尺子。
      // 否则「归档 → 新建 → 恢复」就能免费突破 3 个习惯的上限。
      const vip = await checkVip(openid);
      if (!vip.isVip && (await countActiveHabits(openid)) >= FREE_HABIT_LIMIT) {
        return fail(CODE.LIMIT_EXCEEDED,
          `免费版最多 ${FREE_HABIT_LIMIT} 个习惯，请先归档其他习惯或开通会员`);
      }

      const r = await db.collection(DB.habits)
        .where({ _id: id, _openid: openid, archived: true })
        .update({ data: { archived: false, updatedAt: Date.now() } });
      if (!r.stats || !r.stats.updated) return fail(CODE.NOT_FOUND, '习惯不存在或无权限');
      return ok({ id });
    }

    case 'remove': {
      const { id } = event;
      if (!id) return fail(CODE.PARAM_INVALID, '缺少习惯 id');
      const res = await db.collection(DB.habits).where({ _id: id, _openid: openid }).limit(1).get();
      if (!res.data.length) return fail(CODE.NOT_FOUND, '习惯不存在');
      // 默认要求先归档；已归档可直接删；未归档需显式 force（前端已做二次确认）
      if (!res.data[0].archived && event.force !== true) {
        return fail(CODE.FORBIDDEN, '请先归档再删除，或使用强制删除');
      }
      await db.collection(DB.checkins).where({ habitId: id, _openid: openid }).remove();
      await db.collection(DB.habits).where({ _id: id, _openid: openid }).remove();
      return ok({ id });
    }

    default:
      return fail(CODE.PARAM_INVALID, `未知 action: ${event.action}`);
  }
});