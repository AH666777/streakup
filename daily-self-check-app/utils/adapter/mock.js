/**
 * Mock 适配器：用本地 Storage 模拟 7 个云函数的全部业务逻辑
 *
 * 签名与云端完全一致，因此 api.js 转发到本文件后，页面代码零改动。
 *
 * ⚠️ 业务规则（免费额度、去重、 streak 重算、限昨天补卡）必须与云端一致，
 *    改规则时两边同步。
 */

import config from '../../config/index.js';
import mockdb from '../mock/storage.js';
import seed from '../mock/seed.js';
import D from '../mock/streak.js';

const CODE = {
  OK: 0,
  PARAM_INVALID: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  LIMIT_EXCEEDED: 429,
  SERVER_ERROR: 500
};

const FREE_HABIT_LIMIT = 3;

const ok = (data = null, msg = 'ok') => ({ code: CODE.OK, msg, data });
const fail = (code = CODE.SERVER_ERROR, msg = '服务器开小差了') => ({ code, msg, data: null });

/** 模拟网络延迟，让 loading 状态能被看到（避免误判"没请求"） */
function delay(data, ms = 180) {
  return new Promise((resolve) => {
    setTimeout(() => resolve(data), ms);
  });
}

/* ------------------------------------------------------------------ *
 * 公共逻辑
 * ------------------------------------------------------------------ */

async function checkVip() {
  const rows = mockdb.rawCollection('members').filter((m) => m.uid === seed.MOCK_UID);
  if (!rows.length) return { isVip: false, vipType: 'none', vipExpireAt: '' };
  const m = rows[0];
  const notExpired = !m.vipExpireAt || m.vipExpireAt > D.today();
  return { isVip: notExpired && m.vipType !== 'none', vipType: m.vipType || 'none', vipExpireAt: m.vipExpireAt || '' };
}

async function habitCount() {
  return mockdb.rawCollection('habits').filter((h) => h.uid === seed.MOCK_UID && !h.archived).length;
}

/** 由打卡记录重算并回写 habit 的统计字段（与云端 checkin 事务内逻辑一致） */
function syncHabitStats(habitId, dateStr) {
  const list = mockdb.rawCollection('habits');
  const h = list.find((x) => x._id === habitId);
  if (!h) return { streak: 0, count: 0, total: 0 };
  const records = mockdb.rawCollection('checkins').filter((c) => c.habitId === habitId);
  const dates = records.map((c) => c.date);
  const streak = D.calcStreak(dates, h.frequency, dateStr);
  const total = records.reduce((s, c) => s + (c.count || 0), 0);
  h.streak = streak;
  h.maxStreak = Math.max(h.maxStreak || 0, streak);
  h.totalCount = total;
  h.lastCheckDate = dates.length ? dates.sort().slice(-1)[0] : '';
  h.updatedAt = Date.now();
  mockdb.save();
  return { streak, count: records.length, total };
}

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
    const days = (Array.isArray(freq.days) ? freq.days : []).map(Number).filter((d) => d >= 1 && d <= 7);
    return { type: 'custom', days: [...new Set(days)].sort() };
  }
  return { type: 'daily' };
}

/* ------------------------------------------------------------------ *
 * habit 云函数
 * ------------------------------------------------------------------ */

async function habit(event) {
  seed.ensureSeed();
  const db = mockdb;
  const dateStr = D.today();

  switch (event.action) {
    case 'list': {
      const rows = db.rawCollection('habits')
        .filter((h) => h.uid === seed.MOCK_UID && !h.archived)
        .sort((a, b) => (a.sort || 0) - (b.sort || 0))
        .slice(0, 100);

      const todayMap = {};
      db.rawCollection('checkins')
        .filter((c) => c.uid === seed.MOCK_UID && c.date === dateStr)
        .forEach((c) => { todayMap[c.habitId] = c; });

      const list = rows.map((h) => {
        const c = todayMap[h._id];
        return Object.assign({}, h, {
          todayCount: c ? c.count : 0,
          todayDone: !!c && c.count >= (h.targetCount || 1),
          needCheckin: D.isTargetDay(h.frequency, dateStr)
        });
      });
      return delay(ok({ list, date: dateStr, serverTime: dateStr }));
    }

    case 'detail': {
      const { id } = event;
      if (!id) return delay(fail(CODE.PARAM_INVALID, '缺少习惯 id'));
      const h = db.rawCollection('habits').find((x) => x._id === id && x.uid === seed.MOCK_UID);
      if (!h) return delay(fail(CODE.NOT_FOUND, '习惯不存在'));
      return delay(ok({ habit: Object.assign({}, h), date: dateStr }));
    }

    case 'create': {
      const p = sanitize(event);
      if (!p.name) return delay(fail(CODE.PARAM_INVALID, '习惯名称不能为空'));

      const vip = await checkVip();
      const active = await habitCount();
      if (!vip.isVip && active >= FREE_HABIT_LIMIT) {
        return delay(fail(CODE.LIMIT_EXCEEDED, `免费版最多创建 ${FREE_HABIT_LIMIT} 个习惯，开通会员解锁无限习惯`));
      }

      const now = Date.now();
      const doc = Object.assign({}, p, {
        uid: seed.MOCK_UID,
        streak: 0, maxStreak: 0, totalCount: 0,
        lastCheckDate: '',
        archived: false,
        sort: now,
        createdAt: now,
        updatedAt: now
      });
      const id = mockdb.mockId();
      doc._id = id;
      db.rawCollection('habits').push(doc);
      db.save();
      return delay(ok({ id }));
    }

    case 'update': {
      const { id } = event;
      if (!id) return delay(fail(CODE.PARAM_INVALID, '缺少习惯 id'));
      const p = sanitize(event);
      if (!p.name) return delay(fail(CODE.PARAM_INVALID, '习惯名称不能为空'));
      const h = db.rawCollection('habits').find((x) => x._id === id && x.uid === seed.MOCK_UID);
      if (!h) return delay(fail(CODE.NOT_FOUND, '习惯不存在'));
      Object.assign(h, p, { updatedAt: Date.now() });
      db.save();
      return delay(ok({ id }));
    }

    case 'archive': {
      const { id } = event;
      const h = db.rawCollection('habits').find((x) => x._id === id && x.uid === seed.MOCK_UID);
      if (!h) return delay(fail(CODE.NOT_FOUND, '习惯不存在'));
      h.archived = true;
      h.updatedAt = Date.now();
      db.save();
      return delay(ok({ id }));
    }

    case 'remove': {
      const { id } = event;
      const list = db.rawCollection('habits');
      const h = list.find((x) => x._id === id && x.uid === seed.MOCK_UID);
      if (!h) return delay(fail(CODE.NOT_FOUND, '习惯不存在'));
      if (!h.archived && event.force !== true) {
        return delay(fail(CODE.FORBIDDEN, '请先归档再删除，或使用强制删除'));
      }
      const d = db.load();
      d.collections.checkins = d.collections.checkins.filter((c) => c.habitId !== id);
      d.collections.habits = list.filter((x) => x._id !== id);
      db.save();
      return delay(ok({ id }));
    }

    default:
      return delay(fail(CODE.PARAM_INVALID, `未知 action: ${event.action}`));
  }
}

/* ------------------------------------------------------------------ *
 * checkin 云函数
 * ------------------------------------------------------------------ */

async function checkin(event) {
  seed.ensureSeed();
  const db = mockdb;
  const dateStr = D.today();
  const { habitId, action } = event;
  if (!habitId) return delay(fail(CODE.PARAM_INVALID, '缺少 habitId'));

  let target = event.date || dateStr;
  if (action === 'do' && target !== dateStr) {
    if (target !== D.addDays(dateStr, -1)) {
      return delay(fail(CODE.PARAM_INVALID, '只能补卡昨天'));
    }
  }
  if (action === 'cancel' && target !== dateStr) {
    return delay(fail(CODE.FORBIDDEN, '仅支持取消今天的打卡'));
  }

  const h = db.rawCollection('habits').find((x) => x._id === habitId && x.uid === seed.MOCK_UID && !x.archived);
  if (!h) return delay(fail(CODE.NOT_FOUND, '习惯不存在或已归档'));

  const docId = `${habitId}_${target}`;

  // 用 runTransaction 包一层，与云端事务语义对齐（含失败回滚）
  return delay(mockdb.runTransaction(async (tx) => {
    // 注意：tx.collection() 返回的是查询构造器，不支持 find/push；
    // 事务内需要按数组操作时，走 tx.rawCollection()
    const records = tx.rawCollection('checkins');
    const existing = records.find((c) => c._id === docId);

    if (action === 'do') {
      const inc = Math.min(Math.max(parseInt(event.count, 10) || 1, 1), 20);
      const newCount = existing ? existing.count + inc : inc;
      if (existing) {
        existing.count = newCount;
        if (event.remark !== undefined) existing.remark = String(event.remark).slice(0, 100);
        existing.updatedAt = Date.now();
      } else {
        records.push({
          _id: docId,
          uid: seed.MOCK_UID,
          habitId,
          date: target,
          count: newCount,
          remark: event.remark !== undefined ? String(event.remark).slice(0, 100) : '',
          createdAt: Date.now(),
          updatedAt: Date.now()
        });
      }
      mockdb.save();
      const s = syncHabitStats(habitId, dateStr);
      return ok({
        date: target, count: newCount, streak: s.streak,
        targetCount: h.targetCount || 1, done: newCount >= (h.targetCount || 1)
      });
    }

    if (action === 'cancel') {
      if (!existing) return fail(CODE.NOT_FOUND, '今天还没有打卡记录');
      const d = db.load();
      d.collections.checkins = d.collections.checkins.filter((c) => c._id !== docId);
      db.save();
      const s = syncHabitStats(habitId, dateStr);
      return ok({
        date: target, count: 0, streak: s.streak,
        targetCount: h.targetCount || 1, done: false
      });
    }

    return fail(CODE.PARAM_INVALID, `未知 action: ${action}`);
  }));
}

/* ------------------------------------------------------------------ *
 * getHeatmap / getStats 云函数
 * ------------------------------------------------------------------ */

async function getHeatmap(event) {
  seed.ensureSeed();
  const days = Math.min(Math.max(parseInt(event.days, 10) || 365, 30), 730);
  const habitId = event.habitId || '';
  const end = D.today();
  const start = D.addDays(end, -(days - 1));

  const dates = mockdb.rawCollection('checkins')
    .filter((c) => c.uid === seed.MOCK_UID
      && c.date >= start && c.date <= end
      && (!habitId || c.habitId === habitId))
    .map((c) => c.date);

  return delay(ok({ dates, start, end, days }), 120);
}

async function getStats(event) {
  seed.ensureSeed();
  const db = mockdb;
  const dateStr = D.today();
  const rangeDays = [7, 30, 56].includes(parseInt(event.range, 10)) ? parseInt(event.range, 10) : 7;

  const habits = db.rawCollection('habits')
    .filter((h) => h.uid === seed.MOCK_UID && !h.archived)
    .slice(0, 100);

  if (!habits.length) {
    return delay(ok({
      totalHabits: 0, totalCheckins: 0, maxStreak: 0, weekRate: 0, rangeRate: 0,
      weekdaySeries: new Array(7).fill(0),
      weekdayLabels: ['一', '二', '三', '四', '五', '六', '日'],
      rangeSeries: [], rangeLabels: [], topHabits: []
    }));
  }

  const start = D.addDays(dateStr, -(rangeDays - 1));
  const byDate = {};
  db.rawCollection('checkins')
    .filter((c) => c.uid === seed.MOCK_UID && c.date >= start && c.date <= dateStr)
    .forEach((c) => { (byDate[c.date] = byDate[c.date] || new Set()).add(c.habitId); });

  const shouldDo = (d) => habits.filter((h) => D.isTargetDay(h.frequency, d)).length;

  /* 本周（周一起） */
  const jsDay = D.weekday(dateStr);
  const monday = D.addDays(dateStr, -(((jsDay + 6) % 7)));
  const weekdaySeries = new Array(7).fill(0);
  let weekDone = 0;
  let weekShould = 0;
  for (let i = 0; i < 7; i += 1) {
    const d = D.addDays(monday, i);
    const done = byDate[d] ? byDate[d].size : 0;
    weekdaySeries[i] = done;
    if (d <= dateStr) { weekDone += done; weekShould += shouldDo(d); }
  }
  const weekRate = weekShould ? Math.round((weekDone / weekShould) * 100) : 0;

  /* 区间 */
  let rangeDone = 0;
  let rangeShould = 0;
  const rangeSeries = [];
  const rangeLabels = [];
  const weekBuckets = Math.ceil(rangeDays / 7);
  for (let w = weekBuckets - 1; w >= 0; w -= 1) {
    let dDone = 0; let dShould = 0; let sample = 0;
    for (let i = 0; i < 7; i += 1) {
      const d = D.addDays(dateStr, -(w * 7) - (6 - i));
      if (d < start) continue;
      dDone += byDate[d] ? byDate[d].size : 0;
      dShould += shouldDo(d);
      sample += 1;
    }
    if (sample) {
      rangeSeries.push(dShould ? Math.round((dDone / dShould) * 100) : 0);
      rangeLabels.push(D.addDays(dateStr, -(w * 7) - 6).slice(5));
    }
  }
  Object.keys(byDate).forEach((d) => { rangeDone += byDate[d].size; });
  for (let i = 0; i < rangeDays; i += 1) rangeShould += shouldDo(D.addDays(start, i));
  const rangeRate = rangeShould ? Math.round((rangeDone / rangeShould) * 100) : 0;

  const topHabits = habits
    .map((h) => ({
      id: h._id, name: h.name, icon: h.icon, color: h.color,
      streak: h.streak || 0, maxStreak: h.maxStreak || 0, totalCount: h.totalCount || 0
    }))
    .sort((a, b) => b.streak - a.streak)
    .slice(0, 5);

  return delay(ok({
    totalHabits: habits.length,
    totalCheckins: habits.reduce((s, h) => s + (h.totalCount || 0), 0),
    maxStreak: habits.reduce((s, h) => s + Math.max(h.maxStreak || 0, h.streak || 0), 0),
    weekRate, rangeRate,
    weekdaySeries,
    weekdayLabels: ['一', '二', '三', '四', '五', '六', '日'],
    rangeSeries, rangeLabels, topHabits
  }));
}

/* ------------------------------------------------------------------ *
 * checkVip 云函数
 * ------------------------------------------------------------------ */

async function checkVipFn(event) {
  seed.ensureSeed();
  const vip = await checkVip();
  const count = await habitCount();

  if (event.action === 'activate') {
    const rows = mockdb.rawCollection('members');
    const m = rows.find((x) => x.uid === seed.MOCK_UID);
    if (m) {
      m.vipType = 'year';
      m.vipExpireAt = '';
    } else {
      rows.push({ uid: seed.MOCK_UID, vipType: 'year', vipExpireAt: '', createdAt: Date.now() });
    }
    mockdb.save();
    const fresh = await checkVip();
    return delay(ok(Object.assign({ habitCount: count }, fresh)));
  }

  return delay(ok(Object.assign({
    freeLimit: FREE_HABIT_LIMIT,
    habitCount: count,
    remaining: Math.max(FREE_HABIT_LIMIT - count, 0),
    serverDate: D.today()
  }, vip)));
}

/* ------------------------------------------------------------------ *
 * 路由
 * ------------------------------------------------------------------ */

const routes = {
  habit,
  checkin,
  getHeatmap,
  getStats,
  checkVip: checkVipFn
};

/**
 * 与 wx.cloud.callFunction 相同的签名，方便 adapter 直接转发
 */
async function callFunction({ name, data = {} }) {
  const fn = routes[name];
  if (!fn) {
    return { result: fail(CODE.PARAM_INVALID, `Mock 未实现云函数: ${name}`) };
  }
  try {
    const result = await fn(data);
    return { result };
  } catch (err) {
    console.error(`[mock][${name}]`, err);
    return { result: fail(CODE.SERVER_ERROR, err.message || 'Mock 执行失败') };
  }
}

/** 调试用：重置数据 */
function reset() {
  mockdb.reset();
  seed.reseed();
}

export default { callFunction, reset, info: seed.info };