/**
 * Mock 版日期 / streak 工具
 *
 * ⚠️⚠️ 与 cloudfunctions/common/index.js 保持一致，改一处必须改另一处 ⚠️⚠️
 *
 * 为什么重复而不共用：
 *   云函数部署时只打包 cloudfunctions/<函数名>/ 自身目录，
 *   miniprogram/ 无法被云端反向 require，所以 common 不能被前端引用。
 *
 * 缓解措施：
 *   common/selftest.js 与 mock/streak.selftest.js 使用同一批用例，
 *   两边都跑一遍防止逻辑漂移。
 */

const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

function pad(n) { return n < 10 ? `0${n}` : `${n}`; }

/** Date -> "YYYY-MM-DD"（按设备本地时区，不用 toISOString） */
function format(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function today() { return format(new Date()); }

function parse(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(dateStr, n) {
  const d = parse(dateStr);
  if (!d) return null;
  d.setDate(d.getDate() + n);
  return format(d);
}

function diffDays(a, b) {
  const da = parse(a);
  const db = parse(b);
  if (!da || !db) return 0;
  return Math.round((da - db) / 86400000);
}

function weekday(dateStr) {
  const d = parse(dateStr);
  return d ? d.getDay() : 0;
}

/** 该习惯在 dateStr 当天是否需要打卡 */
function isTargetDay(frequency, dateStr) {
  const type = (frequency && frequency.type) || 'daily';
  if (type === 'daily') return true;
  if (type === 'custom') {
    const days = (frequency.days || []).map(Number);
    if (!days.length) return true;
    const d = parse(dateStr);
    const jsDay = d.getDay() === 0 ? 7 : d.getDay();
    return days.indexOf(jsDay) > -1;
  }
  return true;
}

/**
 * 依据打卡日期集合计算当前连续天数。
 * 今天没打卡时从昨天开始算，避免「今天还没打就断签」。
 */
function calcStreak(sortedDates, frequency, todayStr) {
  if (!sortedDates || !sortedDates.length) return 0;
  const set = new Set(sortedDates);
  let cursor = set.has(todayStr) ? todayStr : addDays(todayStr, -1);
  let streak = 0;
  for (let i = 0; i < 365; i += 1) {
    if (isTargetDay(frequency, cursor) && set.has(cursor)) {
      streak += 1;
      cursor = addDays(cursor, -1);
    } else {
      break;
    }
  }
  return streak;
}

/** dailyJob 用：lastCheckDate 既不是昨天也不是今天 → 断签 */
function isBroken(lastCheckDate, nowDateStr) {
  if (!lastCheckDate) return true;
  return lastCheckDate !== nowDateStr && lastCheckDate !== addDays(nowDateStr, -1);
}

export default {
  WEEK_LABELS, format, today, parse, addDays, diffDays, weekday,
  isTargetDay, calcStreak, isBroken
};