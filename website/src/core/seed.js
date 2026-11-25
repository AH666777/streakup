/**
 * 演示数据生成 —— 移植自 miniprogram/utils/mock/seed.js
 *
 * 目标：造出「像真的用了一年」的数据，让热力图有层次、趋势图有起伏。
 * streak / maxStreak / totalCount 全部由打卡记录反算，不硬编码。
 *
 * ⚠️ 这是「游客演示数据」，不是用户真实数据。登录后用户看到的是自己的数据
 *    （接入云端后由云函数返回）。演示数据只用于让未登录用户理解产品长什么样。
 */

import * as D from './schedule.js'

const HISTORY_DAYS = 365
const DEMO_OPENID = 'DEMO_OPENID'

/** 可复现伪随机：同一 habitId+date 结果稳定，刷新不乱跳 */
function seededRandom(seedStr) {
  let h = 2166136261
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  h = (h ^ (h >>> 15)) >>> 0
  return () => {
    h += 0x6D2B79F5
    let t = h
    t = Math.imul(t ^ (t >>> 7), 61 | t)
    t ^= t + Math.imul(t ^ (t >>> 14), 7 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const HABIT_CONFIG = [
  {
    name: '早起', icon: '☀️', color: '#F2994A', rate: 0.85, targetCount: 1,
    frequency: { type: 'daily', scope: 'workday' }
  },
  {
    name: '喝水', icon: '💧', color: '#27B4C8', rate: 0.72, targetCount: 8,
    frequency: { type: 'daily', scope: 'all' }
  },
  {
    name: '健身', icon: '🏃', color: '#EB5757', rate: 0.62, targetCount: 1,
    frequency: { type: 'weekly', scope: 'all', split: true, workdayTimes: 3, restdayTimes: 1 }
  }
]

/** 生成一个习惯的打卡日期集合（与 seed.js buildDates 同构） */
function buildDates(habitId, frequency, todayStr, cfg) {
  if (D.streakUnit(frequency) === 'week') {
    const dates = []
    const firstWeek = D.weekStartOf(D.addDays(todayStr, -(HISTORY_DAYS - 1)))
    const lastWeek = D.weekStartOf(todayStr)
    for (let w = firstWeek; w <= lastWeek; w = D.addDays(w, 7)) {
      const quota = D.quotaOf(frequency, w)
      const slots = { all: [], workday: [], restday: [] }
      for (let i = 0; i < 7; i += 1) {
        const d = D.addDays(w, i)
        if (d > todayStr) break
        if (!D.isTargetDay(frequency, d)) continue
        slots[D.segmentOf(frequency, d)].push(d)
      }
      const rnd = seededRandom(`${habitId}_w${w}`)
      const hit = rnd() < cfg.rate
      ;['all', 'workday', 'restday'].forEach((seg) => {
        const q = quota[seg] || 0
        const pool = slots[seg]
        if (!q || !pool.length) return
        const k = Math.min(hit ? q : Math.max(q - 1, 0), pool.length)
        if (!k) return
        for (let j = 0; j < k; j += 1) {
          const pos = Math.floor(((j + 0.5) * pool.length) / k)
          dates.push(pool[Math.min(pos, pool.length - 1)])
        }
      })
    }
    return [...new Set(dates)].sort()
  }

  const dates = []
  for (let i = HISTORY_DAYS - 1; i >= 0; i -= 1) {
    const date = D.addDays(todayStr, -i)
    if (!D.isTargetDay(frequency, date)) continue
    if (seededRandom(`${habitId}_${date}`)() > cfg.rate) continue
    dates.push(date)
  }
  return dates
}

function maxStreakOf(frequency, dates, todayStr) {
  const set = new Set(dates)
  if (!dates.length) return 0
  if (D.streakUnit(frequency) === 'week') {
    let max = 0
    let cur = 0
    const first = D.weekStartOf(dates[0])
    const last = D.weekStartOf(todayStr)
    for (let w = first; w <= last; w = D.addDays(w, 7)) {
      if (D.weekBudget(frequency, w, set).met) {
        cur += 1
        max = Math.max(max, cur)
      } else {
        cur = 0
      }
    }
    return max
  }
  let max = 0
  let cur = 0
  let cursor = D.addDays(dates[0], -1)
  for (let i = 0; i < HISTORY_DAYS + 5; i += 1) {
    cursor = D.addDays(cursor, 1)
    if (!D.isTargetDay(frequency, cursor)) continue
    if (set.has(cursor)) {
      cur += 1
      max = Math.max(max, cur)
    } else {
      cur = 0
    }
  }
  return max
}

/** 生成完整演示数据集 */
export function buildDemoData() {
  const todayStr = D.today()
  const habits = []
  const checkins = []

  HABIT_CONFIG.forEach((cfg, idx) => {
    const habitId = `demo_habit_${idx + 1}`
    const frequency = D.normalizeFrequency(cfg.frequency)
    const dates = buildDates(habitId, frequency, todayStr, cfg)

    dates.forEach((date) => {
      const rnd = seededRandom(`${habitId}_${date}_n`)
      checkins.push({
        _id: `${habitId}_${date}`,
        habitId,
        date,
        count: cfg.targetCount > 1
          ? Math.max(1, cfg.targetCount + (rnd() > 0.7 ? 1 : 0))
          : 1,
        remark: '',
        createdAt: D.parse(date).getTime(),
        updatedAt: D.parse(date).getTime()
      })
    })

    const totalCount = checkins
      .filter((c) => c.habitId === habitId)
      .reduce((s, c) => s + c.count, 0)

    habits.push({
      _id: habitId,
      name: cfg.name,
      icon: cfg.icon,
      color: cfg.color,
      frequency,
      targetCount: cfg.targetCount,
      remindAt: idx === 0 ? '07:30' : (idx === 1 ? '10:00' : ''),
      streak: D.calcStreak(dates, frequency, todayStr),
      maxStreak: maxStreakOf(frequency, dates, todayStr),
      totalCount,
      lastCheckDate: dates.length ? dates[dates.length - 1] : '',
      archived: false,
      sort: 1700000000000 - idx * 1000,
      createdAt: D.parse(todayStr).getTime() - HISTORY_DAYS * 86400000,
      updatedAt: Date.now()
    })
  })

  return { habits, checkins, members: [], todayStr }
}

export { DEMO_OPENID }
