/**
 * 种子数据生成
 *
 * 目标：造出「像真的用了一个多月」的数据，
 *让热力图有深浅层次、统计页趋势图有起伏，而不是一片空白。
 *
 * 关键：streak / maxStreak / totalCount 全部**由打卡记录反算**，
 *      不硬编码，保证与热力图、列表显示完全一致。
 */

const config = require('../../config/index');
const { rawCollection, setCollection, mockId } = require('./storage');
const D = require('./streak');

const MOCK_OPENID = 'MOCK_OPENID';

/**
 * 简单可复现的伪随机数（同一天同一习惯结果稳定，避免每次刷新数据乱跳）
 */
function seededRandom(seedStr) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h = (h ^ (h >>> 15)) >>> 0;
  return () => {
    h += 0x6D2B79F5;
    let t = h;
    t = Math.imul(t ^ (t >>> 7), 61 | t);
    t ^= t + Math.imul(t ^ (t >>> 14), 7 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 已存在种子数据则跳过 */
function ensureSeed() {
  const versionKey = 'streakup:mockseed';
  const cur = wx.getStorageSync(versionKey);
  if (cur === config.mock.seedVersion) {
    if (rawCollection('habits').length) return false;
  }
  seed();
  wx.setStorageSync(versionKey, config.mock.seedVersion);
  return true;
}

/** 生成一个习惯的打卡日期集合 */
function buildDates(habitId, frequency, todayStr, cfg) {
  // 每周 N 次：按周铺配额
  if (D.streakUnit(frequency) === 'week') {
    const dates = [];
    const firstWeek = D.weekStartOf(D.addDays(todayStr, -(config.mock.historyDays - 1)));
    const lastWeek = D.weekStartOf(todayStr);

    for (let w = firstWeek; w <= lastWeek; w = D.addDays(w, 7)) {
      const quota = D.quotaOf(frequency, w);
      const slots = { all: [], workday: [], restday: [] };
      for (let i = 0; i < 7; i += 1) {
        const d = D.addDays(w, i);
        if (d > todayStr) break;
        if (!D.isTargetDay(frequency, d)) continue;
        slots[D.segmentOf(frequency, d)].push(d);
      }

      const rnd = seededRandom(`${habitId}_w${w}`);
      const hit = rnd() < cfg.rate; // 这一周是否达标

      ['all', 'workday', 'restday'].forEach((seg) => {
        const q = quota[seg] || 0;
        const pool = slots[seg];
        if (!q || !pool.length) return;
        // 未达标的周少打一次，制造「差一点」的真实感
        const k = Math.min(hit ? q : Math.max(q - 1, 0), pool.length);
        if (!k) return;
        // 均匀铺开，避免整周的打卡都挤在周一、周二
        for (let j = 0; j < k; j += 1) {
          const pos = Math.floor(((j + 0.5) * pool.length) / k);
          dates.push(pool[Math.min(pos, pool.length - 1)]);
        }
      });
    }
    return [...new Set(dates)].sort();
  }

  // 每天 / 自定义星期：逐日按概率，保持原有的自然密度
  const dates = [];
  for (let i = config.mock.historyDays - 1; i >= 0; i -= 1) {
    const date = D.addDays(todayStr, -i);
    if (!D.isTargetDay(frequency, date)) continue;
    const rnd = seededRandom(`${habitId}_${date}`);
    if (rnd() > cfg.rate) continue;
    dates.push(date);
  }
  return dates;
}

/** 最长连续：按 streakUnit 分别扫描（周频次不能按天累加） */
function maxStreakOf(frequency, dates, todayStr) {
  const set = new Set(dates);
  if (!dates.length) return 0;

  if (D.streakUnit(frequency) === 'week') {
    let max = 0;
    let cur = 0;
    const first = D.weekStartOf(dates[0]);
    const last = D.weekStartOf(todayStr);
    for (let w = first; w <= last; w = D.addDays(w, 7)) {
      if (D.weekBudget(frequency, w, set).met) {
        cur += 1;
        max = Math.max(max, cur);
      } else {
        cur = 0;
      }
    }
    return max;
  }

  let max = 0;
  let cur = 0;
  let cursor = D.addDays(dates[0], -1);
  for (let i = 0; i < config.mock.historyDays + 5; i += 1) {
    cursor = D.addDays(cursor, 1);
    if (!D.isTargetDay(frequency, cursor)) continue;
    if (set.has(cursor)) {
      cur += 1;
      max = Math.max(max, cur);
    } else {
      cur = 0;
    }
  }
  return max;
}

function seed() {
  const todayStr = D.today();
  const habits = [];
  const checkins = [];

  config.mock.habits.forEach((cfg, idx) => {
    const habitId = `mock_habit_${idx + 1}`;
    const frequency = D.normalizeFrequency(cfg.frequency);
    const dates = buildDates(habitId, frequency, todayStr, cfg);

    dates.forEach((date) => {
      const rnd = seededRandom(`${habitId}_${date}_n`);
      checkins.push({
        _id: `${habitId}_${date}`,
        _openid: MOCK_OPENID,
        habitId,
        date,
        // 多次数习惯：达标次数 + 少量浮动，看起来更真实
        count: cfg.targetCount > 1
          ? Math.max(1, cfg.targetCount + (rnd() > 0.7 ? 1 : 0))
          : 1,
        remark: '',
        createdAt: D.parse(date).getTime(),
        updatedAt: D.parse(date).getTime()
      });
    });

    // ---- 由记录反算统计值 ----
    const totalCount = checkins
      .filter((c) => c.habitId === habitId)
      .reduce((s, c) => s + c.count, 0);

    const currentStreak = D.calcStreak(dates, frequency, todayStr);

    habits.push({
      _id: habitId,
      _openid: MOCK_OPENID,
      name: cfg.name,
      icon: cfg.icon,
      color: cfg.color,
      frequency,
      targetCount: cfg.targetCount,
      remindAt: idx === 0 ? '07:30' : (idx === 1 ? '10:00' : ''),
      streak: currentStreak,
      maxStreak: maxStreakOf(frequency, dates, todayStr),
      totalCount,
      lastCheckDate: dates.length ? dates[dates.length - 1] : '',
      archived: false,
      // sort 越小越靠前（与云端一致：create 时取时间戳，这里倒序保证首项稳定）
      sort: 1700000000000 - idx * 1000,
      createdAt: D.parse(todayStr).getTime() - config.mock.historyDays * 86400000,
      updatedAt: Date.now()
    });
  });

  // ---- 会员信息（非会员，用于验证免费额度拦截）----
  const members = config.mock.isVip
    ? [{ _openid: MOCK_OPENID, vipType: 'year', vipExpireAt: '', createdAt: Date.now() }]
    : [];

  setCollection('habits', habits);
  setCollection('checkins', checkins);
  setCollection('members', members);
  setCollection('groups', []);
  setCollection('group_members', []);
  setCollection('templates', []);
}

/** 清空并重新生成（开发者工具「清除缓存」后会自动重建） */
function reseed() {
  seed();
}

/** 统计种子概况，供调试面板显示 */
function info() {
  const habits = rawCollection('habits');
  const checkins = rawCollection('checkins');
  return {
    habitCount: habits.length,
    checkinCount: checkins.length,
    habits: habits.map((h) => {
      // 不用可选链 ?.：极低版本基础库不转译会直接报语法错，真机上整个 Mock 层加载失败
      const cfg = config.mock.habits.find((c) => c.name === h.name);
      return {
        name: h.name,
        rate: cfg ? cfg.rate : undefined,
        streak: h.streak,
        maxStreak: h.maxStreak,
        totalCount: h.totalCount
      };
    })
  };
}

module.exports = { ensureSeed, reseed, info, MOCK_OPENID };