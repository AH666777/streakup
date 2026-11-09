/**
 * Streakup uniCloud 公共层
 *
 * 由原生 `wx-server-sdk` 版平移而来，硬约束（项目书 §7.1）完全保留：
 * 1. 日期统一 "YYYY-MM-DD" 字符串，云函数间传递禁止用 Date 对象；
 * 2. 时区必须显式 Asia/Shanghai（云函数默认 UTC，否则打卡日期会差一天）；
 * 3. 所有云函数统一返回 { code, msg, data }；
 * 4. streak 只在云端维护，端上永远不自行计算。
 *
 * ── 与原生版的 3 处关键差异 ──────────────────────────────────────
 *
 * 【差异 1】用户身份从 `cloud.getWXContext().OPENID` 改为 uni-id。
 *   uniCloud 没有内置 openid，身份必须走 uni-id（uni-id-common）。
 *   为不把「必须先装 uni-id」变成硬阻塞，这里做成降级链：
 *     uniIdToken 有效 → 用 uniId
 *     无 token（H5 未登录 / 未装 uni-id）→ 用 clientIP + UA 派生的游客 id
 *   游客 id 只保证「同一浏览器数据隔离」，正式上线必须接 uni-id 登录，
 *   否则换浏览器就丢数据。已在此标注，后续 P4 收口。
 *
 * 【差异 2】数据库操作全部走 ./db.js（参数无 data 包装、add 返回 id）。
 *
 * 【差异 3】没有事务，用「幂等 + 顺序写」替代。
 *   原生 checkin 靠 db.runTransaction 保证 checkins 与 habits.streak 一致。
 *   uniCloud 无等价 API。替代方案的安全性论证：
 *     a. checkins 的 _id = `${habitId}_${date}` 天然唯一，重复打卡是「更新同一文档」
 *        而非插入新行 → 不存在重复记录导致统计翻倍的可能；
 *     b. streak 永远由 checkins 全量重算得出（不依赖上一次的 streak 值），
 *        因此即使 habits 更新失败，下次打卡会重新算出正确值 —— 是「最终一致」；
 *     c. 最坏情况只多一次云函数调用，不会产生脏数据。
 *   真正的风险只有一个：habits 短暂显示旧 streak。用户下次操作即自愈，可接受。
 *
 * ── 目录约定 ─────────────────────────────────────────────────────
 * uniCloud 云函数之间不能跨目录 require（打包时只带自身目录 + common），
 * 所以公共逻辑放common/，由 uniCloud 自动识别为公共模块。
 */

const store = require('./db');

const TZ = 'Asia/Shanghai';

const DB = store.DB_NAME;

/** 业务错误码 */
const CODE = {
  OK: 0,
  PARAM_INVALID: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  LIMIT_EXCEEDED: 429,
  SERVER_ERROR: 500
};

/* ------------------------------------------------------------------ *
 * 响应封装
 * ------------------------------------------------------------------ */

function ok(data = null, msg = 'ok') {
  return { code: CODE.OK, msg, data };
}

function fail(code = CODE.SERVER_ERROR, msg = '服务器开小差了') {
  return { code, msg, data: null };
}

/* ------------------------------------------------------------------ *
 * 用户身份（差异 1：uniCloud 无 openid，走 uni-id 降级链）
 * ------------------------------------------------------------------ */

/**
 * 游客 id：同一浏览器稳定，跨浏览器不同。
 * 仅用于本地开发 / 未接 uni-id 时，正式上线必须替换为 uniId。
 */
function guestId(cloudInfo = {}) {
  const seed = [
    cloudInfo.clientIP || cloudInfo.ip || 'unknown-ip',
    cloudInfo.userAgent || cloudInfo.ua || 'unknown-ua',
    cloudInfo.platform || ''
  ].join('|');
  // 简单哈希，转32 位整数字符串。目的是稳定标识，不是密码学强度
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = ((h << 5) - h + seed.charCodeAt(i)) | 0; // eslint-disable-line no-bitwise
  }
  return `guest_${Math.abs(h).toString(36)}`;
}

/**
 * 从云函数上下文解析用户 id。
 *
 * 优先级：
 *   1. uni-id 的 uniIdToken（正式方案，需在 manifest 里启用 uniId 登录）
 *   2. clientIP+UA 派生的游客 id（开发降级，见上方警告）
 *
 * @param {object} ctx 云函数 this（uniCloud 会把上下文挂在 this 上）
 * @returns {Promise<{uid:string, isGuest:boolean}>}
 */
async function resolveUid(ctx) {
  // this.getClientInfo() 在 uniCloud 云函数里返回客户端信息（含 uniIdToken）
  let clientInfo = {};
  try {
    if (ctx && typeof ctx.getClientInfo === 'function') {
      clientInfo = (await ctx.getClientInfo()) || {};
    }
  } catch (e) {
    console.warn('[auth] getClientInfo 失败，降级为游客身份', e.message);
  }

  const token = clientInfo.uniIdToken;
  if (token) {
    try {
      // 动态 require：没装 uni-id 时不会让整个云函数崩掉
      // eslint-disable-next-line global-require, import/no-unresolved
      const uniIdCommon = require('uni-id-common');
      const res = await uniIdCommon.getUniIdByToken(token);
      if (res && res.uid) return { uid: res.uid, isGuest: false };
    } catch (e) {
      console.warn('[auth] uniIdToken 校验失败，降级为游客身份', e.message);
    }
  }

  return { uid: guestId(clientInfo), isGuest: true };
}

/**
 * 包装 handler：统一响应体 + 统一身份解析 + 兜底异常。
 * @param {(ctx:{uid:string, isGuest:boolean, event:object}) => Promise<{code:number,msg:string,data:any}>} handler
 */
function handle(handler) {
  return async function wrapped(event) {
    const ctx = this; // eslint-disable-line no-invalid-this
    let uid = '';
    try {
      const auth = await resolveUid(ctx);
      uid = auth.uid;
      const eventObj = event || {};

      // event.__needAuth === false 表示该 action 允许匿名（如健康探活）
      if (eventObj.__needAuth === false) {
        const res = await handler({ uid, isGuest: auth.isGuest, event: eventObj, ctx });
        return Object.assign({ code: CODE.OK, msg: 'ok' }, res);
      }
      if (!uid) return fail(CODE.UNAUTHORIZED, '未获取到用户身份');

      const res = await handler({ uid, isGuest: auth.isGuest, event: eventObj, ctx });
      return Object.assign({ code: CODE.OK, msg: 'ok' }, res);
    } catch (err) {
      console.error('[streakup][error]', uid, (event && event.action), err);
      return fail(CODE.SERVER_ERROR, (err && err.message) || '服务器开小差了');
    }
  };
}

/* ------------------------------------------------------------------ *
 * 日期 / 时区工具（与原生版逐字一致，确保两端 streak 结果相同）
 * ------------------------------------------------------------------ */

/** 取上海时区下的日期（不能用 toISOString，那是 UTC，会差一天） */
function shanghaiNow(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return { date: fmt.format(now) };
}

function today(now = new Date()) {
  return shanghaiNow(now).date;
}

/** "2025-03-15" -> Date（按上海时区 00:00:00 构造） */
function parseDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0) + 8 * 3600 * 1000);
}

function addDays(dateStr, n) {
  const d = parseDate(dateStr);
  if (!d) return null;
  d.setUTCDate(d.getUTCDate() + n);
  // 反向用 UTC 取值，避免再次经过本地时区偏移
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function diffDays(a, b) {
  const da = parseDate(a);
  const db = parseDate(b);
  if (!da || !db) return 0;
  return Math.round((da - db) / 86400000);
}

/** "08:00" -> 当天分钟数（0-1439），用于定时触发器判断 */
function minutesOfDay(timeStr) {
  if (!/^\d{2}:\d{2}$/.test(timeStr || '')) return null;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

/** 当前时刻在上海时区下的分钟数 */
function nowMinutes() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === 'hour').value);
  const m = Number(parts.find((p) => p.type === 'minute').value);
  return h * 60 + m;
}

/* ------------------------------------------------------------------ *
 * 频次工具
 * ------------------------------------------------------------------ */

/** 该习惯在 dateStr 当天是否需要打卡 */
function isTargetDay(frequency, dateStr) {
  const type = (frequency && frequency.type) || 'daily';
  if (type === 'daily') return true;
  if (type === 'custom') {
    const days = (frequency.days || []).map(Number); // 1-7 表示周一至周日
    if (!days.length) return true;
    const d = parseDate(dateStr);
    const jsDay = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
    return days.includes(jsDay);
  }
  // weekly：不指定具体星期，只要该天有打卡即算达标
  return true;
}

/* ------------------------------------------------------------------ *
 * streak 计算（唯一权威实现，与原生版逐字一致）
 * ------------------------------------------------------------------ */

/**
 * 依据「打卡日期集合（升序）」+ frequency 计算当前连续天数。
 * @param {string[]} sortedDates "YYYY-MM-DD" 数组
 * @param {object} frequency
 * @param {string} todayStr 今天
 */
function calcStreak(sortedDates, frequency, todayStr) {
  if (!sortedDates || !sortedDates.length) return 0;
  const set = new Set(sortedDates);

  // 锚点：今天没打卡时从昨天开始算，避免「今天还没打就断签」
  let cursor = set.has(todayStr) ? todayStr : addDays(todayStr, -1);
  let streak = 0;
  // 最多回溯 365 天，避免死循环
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

/**
 * dailyJob 用：判断习惯在某天是否算「断签」。
 * 规则（项目书 §5.1）：lastCheckDate 既不是昨天也不是今天 → streak = 0
 */
function isBroken(lastCheckDate, nowDateStr) {
  if (!lastCheckDate) return true;
  return lastCheckDate !== nowDateStr && lastCheckDate !== addDays(nowDateStr, -1);
}

/* ------------------------------------------------------------------ *
 * 会员校验（项目书 §5：入口统一走 checkVip）
 * ------------------------------------------------------------------ */

/**
 * @returns {Promise<{isVip:boolean, vipType:string, vipExpireAt:string}>}
 */
async function checkVip(uid) {
  try {
    const rows = await store.findWhere('members', { uid }, { limit: 1 });
    if (!rows.length) return { isVip: false, vipType: 'none', vipExpireAt: '' };
    const m = rows[0];
    const notExpired = !m.vipExpireAt || m.vipExpireAt > today();
    return {
      isVip: notExpired && m.vipType !== 'none',
      vipType: m.vipType || 'none',
      vipExpireAt: m.vipExpireAt || ''
    };
  } catch (e) {
    console.warn('[checkVip] 查询失败，按非会员处理', e.message);
    return { isVip: false, vipType: 'none', vipExpireAt: '' };
  }
}

module.exports = {
  store,
  DB,
  CODE,
  TZ,
  /** 查询指令构造器（db.command），云函数里用 cmd().gte(...) 等 */
  cmd: store.cmd,
  ok,
  fail,
  handle,
  resolveUid,
  guestId,
  checkVip,
  today,
  shanghaiNow,
  parseDate,
  addDays,
  diffDays,
  minutesOfDay,
  nowMinutes,
  isTargetDay,
  calcStreak,
  isBroken
};
