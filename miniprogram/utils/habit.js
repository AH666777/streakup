/**
 * 习惯相关展示文案
 * 原 index.js / habit-detail.js 各写了一份 freqText，这里统一收敛。
 *
 * ⚠️ 这里只做「显示」，不做任何判定。配额、是否适用、是否达标一律以
 *    云端 / utils/date.js 的排期函数为准，避免文案和逻辑各说一套。
 */

const WEEK_NAMES = ['一', '二', '三', '四', '五', '六', '日'];

const SCOPE_TEXT = {
  workday: '仅工作日',
  restday: '仅休息日'
};

/** 适用日期类型的短文案，'all' 返回空串（不占用标签位） */
function scopeText(frequency) {
  return SCOPE_TEXT[(frequency && frequency.scope) || 'all'] || '';
}

/**
 * frequency -> 一句人话
 *   每天 / 仅工作日 / 仅休息日
 *   每周 3 次 / 工作日每周 3 次
 *   工作日 3 次 · 休息日 1 次
 *   每周 一、三、五
 */
function freqText(frequency) {
  if (!frequency) return '';
  const scope = frequency.scope || 'all';
  const head = SCOPE_TEXT[scope] ? `${SCOPE_TEXT[scope]} · ` : '';

  if (frequency.type === 'weekly') {
    // 分区配额：两个池各自报次数，不再合成一个总数
    if (scope === 'all' && frequency.split) {
      return `工作日 ${frequency.workdayTimes || 0} 次 · 休息日 ${frequency.restdayTimes || 0} 次`;
    }
    const n = scope === 'workday'
      ? (frequency.workdayTimes || frequency.times || 0)
      : scope === 'restday'
        ? (frequency.restdayTimes || frequency.times || 0)
        : (frequency.times || 0);
    return `${head}每周 ${n} 次`;
  }

  if (frequency.type === 'custom') {
    // 自定义星期与「仅工作日/仅休息日」叠加时，星期列表本身就够说明问题
    const days = frequency.days || [];
    if (!days.length) return SCOPE_TEXT[scope] || '每天';
    return `${head}每周 ${days.map((d) => WEEK_NAMES[d - 1]).join('、')}`;
  }

  return SCOPE_TEXT[scope] || '每天';
}

/** 连续长度文案：weekly 用「周」，其余用「天」 */
function streakText(streak, unit) {
  const n = streak || 0;
  return `连续 ${n} ${unit === 'week' ? '周' : '天'}`;
}

/** 本周进度文案，例如 "本周 2/4"；没有配额时返回空串 */
function weekText(item) {
  if (!item || !item.weekTotal) return '';
  return `本周 ${item.weekDone || 0}/${item.weekTotal}`;
}

/** 把 #RRGGBB 拼上透明度后缀，用于浅色背景（WXML 里无法做字符串运算） */
function tint(color, alpha = '1A') {
  if (!/^#[0-9a-fA-F]{6}$/.test(color || '')) return '#E8F6F0';
  return `${color}${alpha}`;
}

module.exports = { freqText, scopeText, streakText, weekText, tint, WEEK_NAMES };
