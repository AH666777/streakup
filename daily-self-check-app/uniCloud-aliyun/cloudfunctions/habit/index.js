/**
 * habit 云函数：习惯 CRUD（列表 / 详情 / 新建 / 编辑 / 归档 / 删除）
 *
 * action:
 *   - list    列表（含今日打卡状态，端上一次拿全，首页免多次请求）
 *   - detail  单个习惯详情
 *   - create  新建
 *   - update  编辑
 *   - archive 归档（archived=true，不物理删除，保护历史统计）
 *   - remove  物理删除（仅归档后可用，同时清理 checkins）
 */

const {
  store, CODE, ok, fail, handle, checkVip, today, isTargetDay
} = require('common');

const FREE_HABIT_LIMIT = 3; // 项目书 §1.3：免费用户最多 3 个习惯

/** 输入清洗 + 字段裁剪，防止端上塞入超长文本或非法枚举 */
function sanitize(input = {}) {
  const name = String(input.name || '').trim().slice(0, 20);
  const icon = String(input.icon || '✅').slice(0, 8);
  const color = /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#2BA471';
  const frequency = normalizeFrequency(input.frequency);
  const targetCount = Math.min(Math.max(parseInt(input.targetCount, 10) || 1, 1), 99);
  const remindAt = /^\d{2}:\d{2}$/.test(input.remindAt || '') ? input.remindAt : '';
  return { name, icon, color, frequency, targetCount, remindAt };
}

function normalizeFrequency(freq = {}) {
  const type = ['daily', 'weekly', 'custom'].includes(freq.type) ? freq.type : 'daily';
  if (type === 'weekly') {
    return { type: 'weekly', times: Math.min(Math.max(parseInt(freq.times, 10) || 3, 1), 7) };
  }
  if (type === 'custom') {
    const days = (Array.isArray(freq.days) ? freq.days : [])
      .map(Number)
      .filter((d) => d >= 1 && d <= 7);
    return { type: 'custom', days: [...new Set(days)].sort() };
  }
  return { type: 'daily' };
}

function countActiveHabits(uid) {
  return store.countWhere('habits', { uid, archived: false });
}

/** 一次查询今日打卡记录，返回 { habitId: doc } */
async function todayCheckinMap(uid, dateStr) {
  const rows = await store.findWhere('checkins', { uid, date: dateStr }, { limit: 100 });
  const map = {};
  rows.forEach((d) => { map[d.habitId] = d; });
  return map;
}

exports.main = handle(async ({ uid, event }) => {
  const dateStr = today();

  switch (event.action) {
    case 'list': {
      const list0 = await store.findWhere('habits', { uid, archived: false },
        { orderBy: { field: 'sort', order: 'asc' }, limit: 100 });
      const checkinMap = await todayCheckinMap(uid, dateStr);
      const list = list0.map((h) => {
        const c = checkinMap[h._id];
        return Object.assign({}, h, {
          todayCount: c ? c.count : 0,
          todayDone: !!c && c.count >= (h.targetCount || 1),
          needCheckin: isTargetDay(h.frequency, dateStr)
        });
      });
      return ok({ list, date: dateStr, serverTime: dateStr });
    }

    case 'detail': {
      const { id } = event;
      if (!id) return fail(CODE.PARAM_INVALID, '缺少习惯 id');
      const rows = await store.findWhere('habits', { _id: id, uid }, { limit: 1 });
      if (!rows.length) return fail(CODE.NOT_FOUND, '习惯不存在');
      return ok({ habit: rows[0], date: dateStr });
    }

    case 'create': {
      const p = sanitize(event);
      if (!p.name) return fail(CODE.PARAM_INVALID, '习惯名称不能为空');

      const vip = await checkVip(uid);
      if (!vip.isVip && (await countActiveHabits(uid)) >= FREE_HABIT_LIMIT) {
        return fail(CODE.LIMIT_EXCEEDED, `免费版最多创建 ${FREE_HABIT_LIMIT} 个习惯，开通会员解锁无限习惯`);
      }

      const now = Date.now();
      const doc = Object.assign({}, p, {
        uid,
        streak: 0,
        maxStreak: 0,
        totalCount: 0,
        lastCheckDate: '',
        archived: false,
        sort: now, // 项目书 §7.3：用 sort 字段排序，避免端上排序
        createdAt: now,
        updatedAt: now
      });
      const id = await store.addDoc('habits', doc);
      return ok({ id });
    }

    case 'update': {
      const { id } = event;
      if (!id) return fail(CODE.PARAM_INVALID, '缺少习惯 id');
      const p = sanitize(event);
      if (!p.name) return fail(CODE.PARAM_INVALID, '习惯名称不能为空');
      // 带 uid 条件，防止改到别人的习惯
      const n = await store.updateWhere('habits', { _id: id, uid },
        Object.assign({}, p, { updatedAt: Date.now() }));
      if (!n) return fail(CODE.NOT_FOUND, '习惯不存在');
      return ok({ id });
    }

    case 'archive': {
      const { id } = event;
      if (!id) return fail(CODE.PARAM_INVALID, '缺少习惯 id');
      const n = await store.updateWhere('habits', { _id: id, uid },
        { archived: true, updatedAt: Date.now() });
      if (!n) return fail(CODE.NOT_FOUND, '习惯不存在');
      return ok({ id });
    }

    case 'remove': {
      const { id } = event;
      if (!id) return fail(CODE.PARAM_INVALID, '缺少习惯 id');
      const rows = await store.findWhere('habits', { _id: id, uid }, { limit: 1 });
      if (!rows.length) return fail(CODE.NOT_FOUND, '习惯不存在');

      // 默认要求先归档；未归档需显式 force（端上已做二次确认）
      if (!rows[0].archived && event.force !== true) {
        return fail(CODE.FORBIDDEN, '请先归档再删除，或使用强制删除');
      }
      // 先删打卡记录，再删习惯：即使中途失败，最多留孤儿记录，不会有孤立习惯
      await store.removeWhere('checkins', { uid, habitId: id });
      await store.removeDoc('habits', id);
      return ok({ id });
    }

    default:
      return fail(CODE.PARAM_INVALID, `未知 action: ${event.action}`);
  }
});
