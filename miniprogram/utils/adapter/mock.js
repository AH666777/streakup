/**
 * Mock 适配器：用本地 Storage 模拟 7 个云函数的全部业务逻辑
 *
 * 签名与云端完全一致，因此 api.js 转发到本文件后，页面代码零改动。
 *
 * ⚠️ 业务规则（免费额度、去重、 streak 重算、限昨天补卡）必须与云端一致，
 *    改规则时两边同步。
 */

const config = require('../../config/index');
const mockdb = require('../mock/storage');
const seed = require('../mock/seed');
const D = require('../mock/streak');

const CODE = {
  OK: 0,
  PARAM_INVALID: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  LIMIT_EXCEEDED: 429,
  SERVER_ERROR: 500
};

// 与云端 cloudfunctions/common/index.js 的 FREE_HABIT_LIMIT 保持一致
const FREE_HABIT_LIMIT = config.FREE_HABIT_LIMIT;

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
  const rows = mockdb.rawCollection('members').filter((m) => m._openid === seed.MOCK_OPENID);
  if (!rows.length) return { isVip: false, vipType: 'none', vipExpireAt: '' };
  const m = rows[0];
  const notExpired = !m.vipExpireAt || m.vipExpireAt > D.today();
  return { isVip: notExpired && m.vipType !== 'none', vipType: m.vipType || 'none', vipExpireAt: m.vipExpireAt || '' };
}

async function habitCount() {
  return mockdb.rawCollection('habits').filter((h) => h._openid === seed.MOCK_OPENID && !h.archived).length;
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
  // 频次归一化收敛到 utils/date.js（与云端 common.normalizeFrequency 同构），
  // 这里不再自己写一份，避免三处规则漂移
  const frequency = D.normalizeFrequency(input.frequency);
  const targetCount = Math.min(Math.max(parseInt(input.targetCount, 10) || 1, 1), 99);
  const remindAt = /^\d{2}:\d{2}$/.test(input.remindAt || '') ? input.remindAt : '';
  return { name, icon, color, frequency, targetCount, remindAt };
}

/** 拉取本周（周一至 today）每个习惯的打卡日期，用于算配额进度 */
function weekDatesMap(dateStr) {
  const start = D.weekStartOf(dateStr);
  const map = {};
  mockdb.rawCollection('checkins')
    .filter((c) => c._openid === seed.MOCK_OPENID && c.date >= start && c.date <= dateStr)
    .forEach((c) => { (map[c.habitId] = map[c.habitId] || []).push(c.date); });
  return map;
}

/** 打卡 / 列表 / 详情共用的一份周进度摘要（字段与云端 weekFields 一一对应） */
function weekSummary(habitId, frequency, dateStr, dates) {
  const list = dates || weekDatesMap(dateStr)[habitId] || [];
  const p = D.weekProgress(frequency, dateStr, list);
  return {
    targetToday: D.isTargetDay(frequency, dateStr),
    needCheckin: D.needCheckin(frequency, dateStr, list),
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
    streakUnit: D.streakUnit(frequency)
  };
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
      // 与云端同构：archived:true 只返回已归档习惯，不带今日/本周进度
      if (event.archived === true) {
        const arcList = db.rawCollection('habits')
          .filter((h) => h._openid === seed.MOCK_OPENID && h.archived)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
          .slice(0, 100)
          .map((h) => Object.assign({}, h));
        return delay(ok({ list: arcList, date: dateStr, archived: true }));
      }
      const rows = db.rawCollection('habits')
        .filter((h) => h._openid === seed.MOCK_OPENID && !h.archived)
        .sort((a, b) => (a.sort || 0) - (b.sort || 0))
        .slice(0, 100);

      const todayMap = {};
      db.rawCollection('checkins')
        .filter((c) => c._openid === seed.MOCK_OPENID && c.date === dateStr)
        .forEach((c) => { todayMap[c.habitId] = c; });

      const weekMap = weekDatesMap(dateStr);

      const list = rows.map((h) => {
        const c = todayMap[h._id];
        return Object.assign({}, h, {
          todayCount: c ? c.count : 0,
          todayDone: !!c && c.count >= (h.targetCount || 1)
        }, weekSummary(h._id, h.frequency, dateStr, weekMap[h._id] || []));
      });
      return delay(ok({ list, date: dateStr, weekStart: D.weekStartOf(dateStr), serverTime: dateStr }));
    }

    case 'detail': {
      const { id } = event;
      if (!id) return delay(fail(CODE.PARAM_INVALID, '缺少习惯 id'));
      const h = db.rawCollection('habits').find((x) => x._id === id && x._openid === seed.MOCK_OPENID);
      if (!h) return delay(fail(CODE.NOT_FOUND, '习惯不存在'));

      // 与云端 detail 保持一致：顺带返回今日 / 昨日打卡状态 + 本周配额进度
      const yesterday = D.addDays(dateStr, -1);
      const recs = mockdb.rawCollection('checkins')
        .filter((c) => c.habitId === id && (c.date === dateStr || c.date === yesterday));
      const todayRec = recs.find((c) => c.date === dateStr);
      const yRec = recs.find((c) => c.date === yesterday);

      return delay(ok(Object.assign({
        habit: Object.assign({}, h),
        date: dateStr,
        todayCount: todayRec ? todayRec.count : 0,
        todayDone: !!todayRec && todayRec.count >= (h.targetCount || 1),
        yesterdayDone: !!yRec,
        yesterdayIsTargetDay: D.isTargetDay(h.frequency, yesterday)
      }, weekSummary(id, h.frequency, dateStr))));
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
        _openid: seed.MOCK_OPENID,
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
      const h = db.rawCollection('habits').find((x) => x._id === id && x._openid === seed.MOCK_OPENID);
      if (!h) return delay(fail(CODE.NOT_FOUND, '习惯不存在'));
      // 与云端同序：先以旧值打底再套 event（否则「只改名」会把排期等字段重置成默认值），
      // 再判断排期是否变化并重算 streak
      const p = sanitize(Object.assign({}, h, event));
      if (!p.name) return delay(fail(CODE.PARAM_INVALID, '习惯名称不能为空'));

      const freqChanged = JSON.stringify(D.normalizeFrequency(h.frequency))
        !== JSON.stringify(p.frequency);
      Object.assign(h, p, { updatedAt: Date.now() });
      if (freqChanged) {
        const dates = db.rawCollection('checkins')
          .filter((c) => c.habitId === id && c._openid === seed.MOCK_OPENID)
          .map((c) => c.date)
          .sort();
        const streak = D.calcStreak(dates, p.frequency, D.today());
        h.streak = streak;
        h.maxStreak = Math.max(h.maxStreak || 0, streak);
        h.lastCheckDate = dates.length ? dates[dates.length - 1] : '';
      }
      db.save();
      return delay(ok({ id, streak: h.streak || 0 }));
    }

    case 'archive': {
      const { id } = event;
      const h = db.rawCollection('habits').find((x) => x._id === id && x._openid === seed.MOCK_OPENID);
      if (!h) return delay(fail(CODE.NOT_FOUND, '习惯不存在'));
      h.archived = true;
      h.updatedAt = Date.now();
      db.save();
      return delay(ok({ id }));
    }

    case 'restore': {
      const { id } = event;
      if (!id) return delay(fail(CODE.PARAM_INVALID, '缺少习惯 id'));
      const h = db.rawCollection('habits')
        .find((x) => x._id === id && x._openid === seed.MOCK_OPENID && x.archived);
      if (!h) return delay(fail(CODE.NOT_FOUND, '已归档的习惯不存在'));
      // 与云端同序：恢复同样要过免费额度，不能靠归档-新建-恢复绕过上限
      const vip = await checkVip();
      if (!vip.isVip && (await habitCount()) >= FREE_HABIT_LIMIT) {
        return delay(fail(CODE.LIMIT_EXCEEDED,
          `免费版最多 ${FREE_HABIT_LIMIT} 个习惯，请先归档其他习惯或开通会员`));
      }
      h.archived = false;
      h.updatedAt = Date.now();
      db.save();
      return delay(ok({ id }));
    }

    case 'remove': {
      const { id } = event;
      const list = db.rawCollection('habits');
      const h = list.find((x) => x._id === id && x._openid === seed.MOCK_OPENID);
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
  // 与云端同序：服务端时基是唯一权威，挡住设备时间被调快时写进「未来」
  if (target > dateStr) return delay(fail(CODE.PARAM_INVALID, '不能给未来的日期打卡'));
  if (action === 'do' && target !== dateStr) {
    if (target !== D.addDays(dateStr, -1)) {
      return delay(fail(CODE.PARAM_INVALID, '只能补卡昨天'));
    }
  }
  if (action === 'cancel' && target !== dateStr) {
    return delay(fail(CODE.FORBIDDEN, '仅支持取消今天的打卡'));
  }

  const h = db.rawCollection('habits').find((x) => x._id === habitId && x._openid === seed.MOCK_OPENID && !x.archived);
  if (!h) return delay(fail(CODE.NOT_FOUND, '习惯不存在或已归档'));

  // 日期类型控制必须落在服务端：端上把按钮置灰只是提示，不是约束
  if (!D.isTargetDay(h.frequency, target)) {
    return delay(fail(CODE.PARAM_INVALID, '该日期不在这个习惯的执行范围内'));
  }

  const docId = `${habitId}_${target}`;

  // 用 runTransaction 包一层，与云端事务语义对齐（含失败回滚）
  return delay(mockdb.runTransaction(async (tx) => {
    const records = tx.rawCollection('checkins');
    const existing = records.find((c) => c._id === docId);

    // 与云端同序：补卡幂等。前端 yesterdayDone 只是提示，服务端必须自己挡，
    // 否则请求重放会把昨天的 count 静默累加（详见云端 checkin 的注释）。
    if (action === 'do' && target !== dateStr && existing) {
      return fail(CODE.PARAM_INVALID, '昨天已经打过卡，无需重复补卡');
    }
    if (action === 'cancel' && !existing) {
      return fail(CODE.NOT_FOUND, '今天还没有打卡记录');
    }

    if (action === 'do') {
      const inc = Math.min(Math.max(parseInt(event.count, 10) || 1, 1), 20);
      const newCount = existing ? existing.count + inc : inc;
      if (existing) {
        existing.count = newCount;
        // 未传 remark 时保留原值，避免重复打卡把备注清空
        if (event.remark !== undefined) existing.remark = String(event.remark).slice(0, 100);
        existing.updatedAt = Date.now();
      } else {
        records.push({
          _id: docId,
          _openid: seed.MOCK_OPENID,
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
      return ok(Object.assign({
        date: target, count: newCount, streak: s.streak,
        targetCount: h.targetCount || 1, done: newCount >= (h.targetCount || 1)
      }, weekSummary(habitId, h.frequency, dateStr)));
    }

    if (action === 'cancel') {
      const d = db.load();
      d.collections.checkins = d.collections.checkins.filter((c) => c._id !== docId);
      db.save();
      const s = syncHabitStats(habitId, dateStr);
      return ok(Object.assign({
        date: target, count: 0, streak: s.streak,
        targetCount: h.targetCount || 1, done: false
      }, weekSummary(habitId, h.frequency, dateStr)));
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

  const rows = mockdb.rawCollection('checkins')
    .filter((c) => c._openid === seed.MOCK_OPENID
      && c.date >= start && c.date <= end
      && (!habitId || c.habitId === habitId));

  // 与云端 getHeatmap 同形状：dates 去重，counts 按天累加。
  // 只给 dates 的话热力图 365 个格子会全是同一级颜色（第四轮 P2-A）。
  const dateSet = new Set();
  const counts = {};
  rows.forEach((c) => {
    dateSet.add(c.date);
    counts[c.date] = (counts[c.date] || 0) + (Number(c.count) || 1);
  });
  const dates = [...dateSet].sort();

  return delay(ok({ dates, counts, start, end, days, truncated: false }), 120);
}

async function getStats(event) {
  seed.ensureSeed();
  const db = mockdb;
  const dateStr = D.today();
  // 与云端 getStats 同一套口径：区间必须是整周，起点对齐周一
  const rangeDays = [28, 56, 84].includes(parseInt(event.range, 10)) ? parseInt(event.range, 10) : 28;
  const weeks = rangeDays / 7;
  const weekStart = D.weekStartOf(dateStr);
  const start = D.addDays(weekStart, -(weeks - 1) * 7);

  const habits = db.rawCollection('habits')
    .filter((h) => h._openid === seed.MOCK_OPENID && !h.archived)
    .slice(0, 100);

  if (!habits.length) {
    return delay(ok({
      totalHabits: 0, totalCheckins: 0, maxStreak: 0, weekRate: 0, rangeRate: 0,
      weekdaySeries: new Array(7).fill(0),
      weekdayLabels: ['一', '二', '三', '四', '五', '六', '日'],
      rangeSeries: [], rangeLabels: [], topHabits: [],
      rangeWeeks: weeks, rangeUnit: 'week',
      date: dateStr, weekStart
    }));
  }

  const byDate = {};
  const byHabit = {};
  db.rawCollection('checkins')
    .filter((c) => c._openid === seed.MOCK_OPENID && c.date >= start && c.date <= dateStr)
    .forEach((c) => {
      (byDate[c.date] = byDate[c.date] || new Set()).add(c.habitId);
      (byHabit[c.habitId] = byHabit[c.habitId] || new Set()).add(c.date);
    });

  /* 本周完成率：按配额口径（每周 N 次 = N 个配额，而不是「N 天」）。
   * 分母只算「到今天为止」的应完成量（按适用天数比例折算），
   * 否则周一打开统计页会因为整周配额没做完而显示 20%，毫无参考价值。 */
  let weekDone = 0;
  let weekShould = 0;
  habits.forEach((h) => {
    const b = D.weekBudget(h.frequency, weekStart, byHabit[h._id] || [], { from: weekStart, to: dateStr });
    weekDone += b.doneTotal;
    weekShould += b.should;
  });
  const weekRate = weekShould ? Math.round((weekDone / weekShould) * 100) : 0;

  /* 本周每日完成数：纯活动量，不参与完成率 */
  const weekdaySeries = new Array(7).fill(0);
  for (let i = 0; i < 7; i += 1) {
    const d = D.addDays(weekStart, i);
    weekdaySeries[i] = byDate[d] ? byDate[d].size : 0;
  }

  /* 区间：每个自然周一个点，起点已对齐周一（与云端 getStats 同口径）。
   * 本周按已过天数折算，历史周是完整周，任意两点可比。 */
  const rangeSeries = [];
  const rangeLabels = [];
  let rangeDone = 0;
  let rangeShould = 0;
  for (let i = 0; i < weeks; i += 1) {
    const w = D.addDays(start, i * 7);
    const to = i === weeks - 1 ? dateStr : D.addDays(w, 6);
    let dDone = 0;
    let dShould = 0;
    habits.forEach((h) => {
      const b = D.weekBudget(h.frequency, w, byHabit[h._id] || [], { from: w, to });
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
      streakUnit: D.streakUnit(h.frequency)
    }))
    .sort((a, b) => b.streak - a.streak)
    .slice(0, 5);

  return delay(ok({
    totalHabits: habits.length,
    totalCheckins: habits.reduce((s, h) => s + (h.totalCount || 0), 0),
    // 只统计「按天」的习惯，理由见云端 getStats 注释
    maxStreak: habits
      .filter((h) => D.streakUnit(h.frequency) === 'day')
      .reduce((m, h) => Math.max(m, h.maxStreak || 0, h.streak || 0), 0),
    weekRate, rangeRate,
    truncated: false,
    date: dateStr,
    weekStart,
    weekdaySeries,
    weekdayLabels: ['一', '二', '三', '四', '五', '六', '日'],
    rangeSeries, rangeLabels, rangeWeeks: weeks, rangeUnit: 'week',
    topHabits
  }));
}

/* ------------------------------------------------------------------ *
 * checkVip 云函数
 * ------------------------------------------------------------------ */

async function checkVipFn(event) {
  seed.ensureSeed();
  const vip = await checkVip();
  const count = await habitCount();

  // 云端已移除 action === 'activate' 的会员调试后门（无客户端调用方），
  // Mock 侧同步移除，保持两边行为一致。
  // 需要在本地验证会员态时，直接改 config/index.js 的 mock.isVip 即可。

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

module.exports = { callFunction, reset, info: seed.info };