/**
 * 种子数据生成
 *
 * 目标：造出「像真的用了一个多月」的数据，
 *让热力图有深浅层次、统计页趋势图有起伏，而不是一片空白。
 *
 * 关键：streak / maxStreak / totalCount 全部**由打卡记录反算**，
 *      不硬编码，保证与热力图、列表显示完全一致。
 */

import config from '../../config/index.js';
import storage from './storage.js';
import D from './streak.js';

const { rawCollection, setCollection, mockId } = storage;

const MOCK_UID = 'mock_local_user';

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
  const cur = uni.getStorageSync(versionKey);
  if (cur === config.mock.seedVersion) {
    if (rawCollection('habits').length) return false;
  }
  seed();
  uni.setStorageSync(versionKey, config.mock.seedVersion);
  return true;
}

function seed() {
  const todayStr = D.today();
  const habits = [];
  const checkins = [];

  config.mock.habits.forEach((cfg, idx) => {
    const habitId = `mock_habit_${idx + 1}`;
    const frequency = cfg.type === 'custom'
      ? { type: 'custom', days: cfg.days }
      : { type: 'daily' };

    // ---- 生成打卡记录 ----
    const dates = [];
    for (let i = config.mock.historyDays - 1; i >= 0; i -= 1) {
      const date = D.addDays(todayStr, -i);
      if (!D.isTargetDay(frequency, date)) continue;

      // 非目标日不打卡；但要记录「没打卡」用于断签判断，所以不加入 dates
      const rnd = seededRandom(`${habitId}_${date}`);
      if (rnd() > cfg.rate) continue; // 今天没打卡

      dates.push(date);
      checkins.push({
        _id: `${habitId}_${date}`,
        uid: MOCK_UID,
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
    }

    // ---- 由记录反算统计值 ----
    const totalCount = checkins
      .filter((c) => c.habitId === habitId)
      .reduce((s, c) => s + c.count, 0);

    const currentStreak = D.calcStreak(dates, frequency, todayStr);

    // 最长连续：从最早开始扫一遍
    let maxStreak = 0;
    let cur = 0;
    let cursor = D.addDays(dates[0] || todayStr, -1);
    const set = new Set(dates);
    for (let i = 0; i < config.mock.historyDays + 5; i += 1) {
      cursor = D.addDays(cursor, 1);
      if (D.isTargetDay(frequency, cursor) && set.has(cursor)) {
        cur += 1;
        maxStreak = Math.max(maxStreak, cur);
      } else if (D.isTargetDay(frequency, cursor)) {
        cur = 0;
      }
    }

    habits.push({
      _id: habitId,
      uid: MOCK_UID,
      name: cfg.name,
      icon: cfg.icon,
      color: cfg.color,
      frequency,
      targetCount: cfg.targetCount,
      remindAt: idx === 0 ? '07:30' : (idx === 1 ? '10:00' : ''),
      streak: currentStreak,
      maxStreak,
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
    ? [{ uid: MOCK_UID, vipType: 'year', vipExpireAt: '', createdAt: Date.now() }]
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
    habits: habits.map((h) => ({
      name: h.name,
      rate: config.mock.habits.find((c) => c.name === h.name)?.rate,
      streak: h.streak,
      maxStreak: h.maxStreak,
      totalCount: h.totalCount
    }))
  };
}

export default { ensureSeed, reseed, info, MOCK_UID };