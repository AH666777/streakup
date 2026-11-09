/**
 * 日期工具（客户端侧）
 *
 * ⚠️ 重要约束（项目书 §7.1）：日期统一使用 "YYYY-MM-DD" 字符串。
 * 客户端的 toISOString() 是 UTC，会导致日期差一天，
 * 因此这里手动按本地时间拼接，绝不使用 toISOString()。
 */

const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

function pad(n) {
  return n < 10 ? `0${n}` : `${n}`;
}

/** Date -> "YYYY-MM-DD"（按设备本地时区） */
function format(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function today() {
  return format(new Date());
}

/** "YYYY-MM-DD" -> Date（本地时区 00:00） */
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
  const db2 = parse(b);
  if (!da || !db2) return 0;
  return Math.round((da - db2) / 86400000);
}

/** 星期几，0=周日 */
function weekday(dateStr) {
  const d = parse(dateStr);
  return d ? d.getDay() : 0;
}

/** 友好文案：今天 / 昨天 / 3 天前 */
function humanDate(dateStr) {
  const delta = diffDays(dateStr, today());
  if (delta === 0) return '今天';
  if (delta === 1) return '昨天';
  if (delta === 2) return '前天';
  if (delta > 0) return `${delta} 天前`;
  return dateStr;
}

export default {
  format, today, parse, addDays, diffDays, weekday, humanDate, WEEK_LABELS
};