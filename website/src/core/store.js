/**
 * 本地数据层 —— 用 localStorage 模拟云端 API，对外暴露与小程序 api.js 对齐的方法。
 *
 * ⚠️ 这是「演示态」实现：数据存在浏览器本地，换设备不同步。
 *    后期接入云端时，只需把本文件的每个方法体换成 callFunction('habit'/'checkin'/...)，
 *    页面组件无需改动（与小程序 utils/adapter 的替换思路一致）。
 *
 * 登录门禁不放在这里 —— 这里只管数据；是否要求登录由 App.vue 的 requireLogin 决定。
 */

import { reactive, computed } from 'vue'
import * as D from './schedule.js'
import { buildDemoData } from './seed.js'

const KEY_DATA = 'streakup:web:data'
const KEY_AUTH = 'streakup:web:auth'
const KEY_THEME = 'streakup:web:theme'
const SEED_VERSION = 1

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch (e) {
    return fallback
  }
}

function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch (e) { /* 隐私模式下静默失败 */ }
}

/* ---------------- 数据初始化 ---------------- */
function freshData() {
  const d = buildDemoData()
  return { version: SEED_VERSION, habits: d.habits, checkins: d.checkins, todayStr: d.todayStr }
}

const saved = read(KEY_DATA, null)
const state = reactive(saved && saved.version === SEED_VERSION
  ? saved
  : freshData())

if (!saved || saved.version !== SEED_VERSION) write(KEY_DATA, state)

function persist() { write(KEY_DATA, state) }

/* ---------------- 登录态（演示） ---------------- */
const auth = reactive(read(KEY_AUTH, { logged: false, phone: '', method: '', at: '' }))

/**
 * 演示登录：手机号 11 位 + 任意 6 位验证码即通过。
 * ⚠️ 真实短信验证需后端与短信服务；此处仅让「登录后可用」的交互可演示。
 */
function loginByPhone(phone, code) {
  if (!/^1\d{10}$/.test(phone || '')) throw new Error('请输入正确的手机号')
  if (!/^\d{6}$/.test(code || '')) throw new Error('请输入 6 位验证码')
  Object.assign(auth, { logged: true, phone, method: 'phone', at: Date.now() })
  write(KEY_AUTH, auth)
  return { phone }
}

/** 微信登录入口预留：当前无企业主体资质，明确提示不可用 */
function loginByWechat() {
  throw new Error('微信扫码登录需企业主体资质，当前为演示版，请先用手机号登录')
}

function logout() {
  Object.assign(auth, { logged: false, phone: '', method: '', at: '' })
  write(KEY_AUTH, auth)
}

/* ---------------- 主题 ---------------- */
const theme = reactive(read(KEY_THEME, { mode: 'system' })) // light / dark / system

function applyTheme() {
  let dark = false
  if (theme.mode === 'dark') dark = true
  else if (theme.mode === 'system') {
    dark = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  }
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
}

function setTheme(mode) {
  theme.mode = mode
  write(KEY_THEME, theme)
  applyTheme()
}

/* ---------------- 业务数据计算（与 habit.list 对齐） ---------------- */
function habitDocs(archived = false) {
  return state.habits.filter((h) => !!h.archived === archived).sort((a, b) => a.sort - b.sort)
}

function checkinDates(habitId) {
  return state.checkins.filter((c) => c.habitId === habitId).map((c) => c.date).sort()
}

function todayMap(dateStr) {
  const map = {}
  state.checkins.filter((c) => c.date === dateStr).forEach((c) => { map[c.habitId] = c })
  return map
}

/** 对齐 habit.list：补上 todayCount / todayDone / weekFields */
function listHabits(archived = false) {
  const todayStr = D.today()
  const tMap = todayMap(todayStr)
  return habitDocs(archived).map((h) => {
    const f = D.normalizeFrequency(h.frequency)
    const c = tMap[h._id]
    const dates = checkinDates(h._id)
    const wp = D.weekProgress(f, todayStr, dates)
    return {
      ...h,
      frequency: f,
      todayCount: c ? c.count : 0,
      todayDone: !!c && c.count >= (h.targetCount || 1),
      weekDone: wp.doneTotal,
      weekTotal: wp.total,
      weekMet: wp.met,
      streakUnit: D.streakUnit(f),
      targetToday: D.isTargetDay(f, todayStr),
      needCheckin: D.needCheckin(f, todayStr, dates)
    }
  })
}

function habitDetail(id) {
  const h = state.habits.find((x) => x._id === id)
  if (!h) throw new Error('习惯不存在')
  const dates = checkinDates(id)
  const todayStr = D.today()
  const f = D.normalizeFrequency(h.frequency)
  const todayRecord = state.checkins.find((c) => c._id === `${id}_${todayStr}`)
  return {
    ...h,
    frequency: f,
    dates,
    // 详情页也要显示 streak 单位与今日完成态，否则 weekly 会被误显示成「天」、
    // 按钮也会一直停留在「打卡」而不会变成「已完成」
    streakUnit: D.streakUnit(f),
    todayCount: todayRecord ? todayRecord.count : 0,
    todayDone: !!todayRecord && todayRecord.count >= (h.targetCount || 1),
    targetToday: D.isTargetDay(f, todayStr),
    streak: D.calcStreak(dates, f, todayStr),
    week: D.weekProgress(f, todayStr, dates)
  }
}

/* ---------------- 写操作 ---------------- */
function nextId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function recompute(habitId) {
  const h = state.habits.find((x) => x._id === habitId)
  if (!h) return
  const dates = checkinDates(habitId)
  const todayStr = D.today()
  const f = D.normalizeFrequency(h.frequency)
  h.streak = D.calcStreak(dates, f, todayStr)
  h.totalCount = state.checkins.filter((c) => c.habitId === habitId).reduce((s, c) => s + c.count, 0)
  h.lastCheckDate = dates.length ? dates[dates.length - 1] : ''
  h.updatedAt = Date.now()
}

/** 打卡 / 补卡：与云端 checkin 一致的幂等与边界 */
function checkin(habitId, opts = {}) {
  const h = state.habits.find((x) => x._id === habitId && !x.archived)
  if (!h) throw new Error('习惯不存在或已归档')
  const todayStr = D.today()
  const target = opts.date || todayStr
  if (target > todayStr) throw new Error('不能给未来的日期打卡')
  if (target !== todayStr && target !== D.addDays(todayStr, -1)) throw new Error('只能补卡昨天')
  if (!D.isTargetDay(h.frequency, target)) throw new Error('该日期不在这个习惯的执行范围内')

  const id = `${habitId}_${target}`
  const existing = state.checkins.find((c) => c._id === id)
  // 重复补卡由服务端拒绝（前端 todayDone 只是提示）
  if (target !== todayStr && existing) throw new Error('这一天已经补过卡了')

  if (existing) {
    existing.count = (existing.count || 0) + 1
    existing.updatedAt = Date.now()
  } else {
    state.checkins.push({
      _id: id, habitId, date: target, count: 1, remark: '',
      createdAt: Date.now(), updatedAt: Date.now()
    })
  }
  recompute(habitId)
  persist()
  return { date: target }
}

function cancelCheckin(habitId, date) {
  const todayStr = D.today()
  const target = date || todayStr
  if (target !== todayStr) throw new Error('仅支持取消今天的打卡')
  const idx = state.checkins.findIndex((c) => c._id === `${habitId}_${target}`)
  if (idx < 0) throw new Error('今天还没有打卡记录')
  state.checkins.splice(idx, 1)
  recompute(habitId)
  persist()
  return { date: target }
}

/** 新建 / 编辑：frequency 一律走 normalizeFrequency 收口 */
function saveHabit(payload, id) {
  const f = D.normalizeFrequency(payload.frequency || {})
  if (id) {
    const h = state.habits.find((x) => x._id === id)
    if (!h) throw new Error('习惯不存在')
    const freqChanged = JSON.stringify(D.normalizeFrequency(h.frequency)) !== JSON.stringify(f)
    Object.assign(h, {
      name: String(payload.name || '').trim(),
      icon: payload.icon, color: payload.color,
      frequency: f,
      targetCount: parseInt(payload.targetCount, 10) || 1,
      remindAt: payload.remindAt || ''
    })
    // 改排期后 streak 必须重算（派生字段随源字段变化）
    if (freqChanged) recompute(id)
    else h.updatedAt = Date.now()
    persist()
    return { id }
  }
  // 免费额度：演示版与云端一致，最多 3 个
  const active = state.habits.filter((h) => !h.archived).length
  const isVip = state.members && state.members.length > 0
  if (!isVip && active >= 3) {
    const err = new Error('免费版最多创建 3 个习惯')
    err.code = 429
    throw err
  }
  const hid = nextId('habit')
  state.habits.push({
    _id: hid,
    name: String(payload.name || '').trim(),
    icon: payload.icon || '✅', color: payload.color || '#2BA471',
    frequency: f,
    targetCount: parseInt(payload.targetCount, 10) || 1,
    remindAt: payload.remindAt || '',
    streak: 0, maxStreak: 0, totalCount: 0, lastCheckDate: '',
    archived: false,
    sort: Date.now(), createdAt: Date.now(), updatedAt: Date.now()
  })
  persist()
  return { id: hid }
}

function archiveHabit(id, archived) {
  const h = state.habits.find((x) => x._id === id)
  if (!h) throw new Error('习惯不存在')
  if (!archived) {
    const active = state.habits.filter((x) => !x.archived).length
    const isVip = state.members && state.members.length > 0
    if (!isVip && active >= 3) {
      const err = new Error('免费版最多创建 3 个习惯')
      err.code = 429
      throw err
    }
  }
  h.archived = archived
  h.updatedAt = Date.now()
  persist()
  return { id }
}

function removeHabit(id) {
  const idx = state.habits.findIndex((x) => x._id === id)
  if (idx < 0) throw new Error('习惯不存在')
  state.habits.splice(idx, 1)
  state.checkins = state.checkins.filter((c) => c.habitId !== id)
  persist()
  return { id }
}

/** 热力图：与 getHeatmap 对齐，返回 dates + counts */
function heatmap(habitId, days = 365) {
  const todayStr = D.today()
  const start = D.addDays(todayStr, -(days - 1))
  const rows = state.checkins.filter((c) => c.habitId === habitId && c.date >= start && c.date <= todayStr)
  const dates = []
  const counts = {}
  rows.forEach((c) => { dates.push(c.date); counts[c.date] = (counts[c.date] || 0) + (c.count || 1) })
  return { dates, counts, today: todayStr }
}

/** 统计：按自然周聚合，最后一点等于本周完成率 */
function stats(weeks = 16) {
  const todayStr = D.today()
  const thisWeek = D.weekStartOf(todayStr)
  const start = D.addDays(thisWeek, -(weeks - 1) * 7)
  const points = []
  for (let w = start; w <= thisWeek; w = D.addDays(w, 7)) {
    const end = D.addDays(w, 6)
    let should = 0
    let done = 0
    state.habits.filter((h) => !h.archived).forEach((h) => {
      const f = D.normalizeFrequency(h.frequency)
      const b = D.weekBudget(f, w, checkinDates(h._id), { from: w, to: end > todayStr ? todayStr : end })
      should += b.should
      done += b.doneTotal
    })
    points.push({
      week: w,
      rate: should > 0 ? Math.min(1, done / should) : 0,
      label: `${w.slice(5).replace('-', '/')}`
    })
  }
  const active = state.habits.filter((h) => !h.archived)
  const dayHabits = active.filter((h) => D.streakUnit(D.normalizeFrequency(h.frequency)) === 'day')
  return {
    points,
    weekRate: points.length ? points[points.length - 1].rate : 0,
    maxStreak: dayHabits.reduce((m, h) => Math.max(m, h.maxStreak || 0), 0),
    totalCheckins: state.checkins.length,
    habitCount: active.length
  }
}

function resetDemo() {
  const d = freshData()
  state.habits = d.habits
  state.checkins = d.checkins
  state.todayStr = d.todayStr
  persist()
}

export const store = {
  state, auth, theme,
  applyTheme, setTheme,
  loginByPhone, loginByWechat, logout,
  isLoggedIn: computed(() => auth.logged),
  listHabits, habitDetail,
  checkin, cancelCheckin, saveHabit, archiveHabit, removeHabit,
  heatmap, stats, resetDemo
}
