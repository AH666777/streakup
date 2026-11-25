/**
 * 展示文案 —— 移植自 miniprogram/utils/habit.js，仅显示、不判定。
 * 所有「是否适用 / 配额 / streak」都由 schedule.js 决定。
 */

const WEEK_NAMES = ['一', '二', '三', '四', '五', '六', '日']
const SCOPE_TEXT = { workday: '仅工作日', restday: '仅休息日' }

export function scopeText(frequency) {
  return SCOPE_TEXT[(frequency && frequency.scope) || 'all'] || ''
}

export function freqText(frequency) {
  if (!frequency) return ''
  const scope = frequency.scope || 'all'
  const head = SCOPE_TEXT[scope] ? `${SCOPE_TEXT[scope]} · ` : ''
  if (frequency.type === 'weekly') {
    if (scope === 'all' && frequency.split) {
      return `工作日 ${frequency.workdayTimes || 0} 次 · 休息日 ${frequency.restdayTimes || 0} 次`
    }
    const n = scope === 'workday'
      ? (frequency.workdayTimes || frequency.times || 0)
      : scope === 'restday'
        ? (frequency.restdayTimes || frequency.times || 0)
        : (frequency.times || 0)
    return `${head}每周 ${n} 次`
  }
  if (frequency.type === 'custom') {
    const days = frequency.days || []
    if (!days.length) return SCOPE_TEXT[scope] || '每天'
    return `${head}每周 ${days.map((d) => WEEK_NAMES[d - 1]).join('、')}`
  }
  return SCOPE_TEXT[scope] || '每天'
}

export function streakText(streak, unit) {
  return `连续 ${streak || 0} ${unit === 'week' ? '周' : '天'}`
}
