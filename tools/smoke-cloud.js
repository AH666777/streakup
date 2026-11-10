/**
 * 云端函数运行时冒烟测试（内存数据库替身）
 *
 * 为什么需要：
 *   两套自检跑的都是 Mock/源码路径，云函数里的 `db.command` 用法、字段名、
 *   事务写法从来没被真正执行过。历史上 7 个 P0 里有 5 个只有这种测试才抓得到。
 *
 * 做法：
 *   用内存对象顶掉 wx-server-sdk，实现本组云函数实际用到的那几个 API
 *   （where / orderBy / limit / count / update / remove / add / doc / runTransaction）。
 *   **不认识的操作直接抛错**，避免替身悄悄"帮个忙"导致本地假通过。
 *
 * 用法：node tools/smoke-cloud.js
 */

/* eslint-disable no-console */

const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');

/* ------------------------------------------------------------------ *
 * 内存数据库
 * ------------------------------------------------------------------ */

const state = {
  habits: [],
  checkins: [],
  groups: [],
  group_members: [],
  members: [],
  templates: []
};

const CMD = Symbol('cmd');
/**
 * 真实 SDK 的查询命令支持链式：db.command.gte(a).and(db.command.lte(b))
 * 替身必须实现同样的链式接口，否则会误报成业务代码有 bug。
 */
function cmd(op, value) {
  const node = { [CMD]: op, value };
  node.and = (other) => cmd('and', [node, other]);
  node.or = (other) => cmd('or', [node, other]);
  return node;
}
const isCmd = (v) => !!(v && v[CMD]);

function matchValue(actual, cond) {
  if (!isCmd(cond)) return actual === cond;
  switch (cond[CMD]) {
    case 'gte': return actual >= cond.value;
    case 'lte': return actual <= cond.value;
    case 'gt': return actual > cond.value;
    case 'lt': return actual < cond.value;
    case 'in': return cond.value.indexOf(actual) > -1;
    case 'and': return cond.value.every((c) => matchValue(actual, c));
    case 'or': return cond.value.some((c) => matchValue(actual, c));
    default: throw new Error(`内存 DB 未实现操作符: ${String(cond[CMD])}`);
  }
}

function matches(doc, query) {
  return Object.keys(query || {}).every((k) => matchValue(doc[k], query[k]));
}

function applyUpdate(doc, data) {
  Object.keys(data || {}).forEach((k) => {
    const v = data[k];
    if (isCmd(v)) {
      if (v[CMD] === 'inc') {
        doc[k] = (doc[k] || 0) + v.value;
        return;
      }
      throw new Error(`内存 DB 未实现更新操作符: ${String(v[CMD])}`);
    }
    doc[k] = v;
  });
}

class Query {
  constructor(name) {
    this.name = name;
    this.query = {};
    this.order = null;
    this.limitN = Infinity;
    this.skipN = 0;
    this.docId = null;
  }

  where(q) { this.query = q || {}; return this; }
  orderBy(field, dir) { this.order = { field, dir }; return this; }
  limit(n) { this.limitN = n; return this; }
  skip(n) { this.skipN = n; return this; }

  rows() {
    if (this.docId) {
      const d = state[this.name].find((x) => x._id === this.docId);
      return d ? [d] : [];
    }
    let list = state[this.name].filter((d) => matches(d, this.query));
    if (this.order) {
      const { field, dir } = this.order;
      list = [...list].sort((a, b) => {
        if (a[field] === b[field]) return 0;
        const r = a[field] > b[field] ? 1 : -1;
        return dir === 'desc' ? -r : r;
      });
    }
    return list.slice(this.skipN, this.skipN === 0 && this.limitN === Infinity ? undefined : this.skipN + this.limitN);
  }

  async get() {
    // doc(id).get() 与普通 where().get() 在真实 SDK 里是两种返回形状：
    //   doc()  -> { data: {单个文档} }，找不到时 reject
    //   where()-> { data: [文档数组] }
    // 之前统一返回数组，空数组是 truthy，云端 checkin 的
    // `existingRes.data ? ... : null` 就永远拿到一个「存在的记录」：
    // 首次打卡被当成重复打卡、count 算成 undefined+1 = NaN。
    // 没有任何断言检查 count，这个替身缺陷一直潜伏到补卡幂等才暴露。
    if (this.docId) {
      const d = state[this.name].find((x) => x._id === this.docId);
      if (!d) {
        const e = new Error('document does not exist');
        e.errCode = -1;
        throw e;
      }
      return { data: Object.assign({}, d) };
    }
    return { data: this.rows().map((d) => Object.assign({}, d)) };
  }

  async count() {
    return { total: this.rows().length };
  }

  async update({ data }) {
    const rows = this.rows();
    rows.forEach((d) => applyUpdate(d, data));
    return { stats: { updated: rows.length, matched: rows.length } };
  }

  async remove() {
    const rows = this.rows();
    const ids = new Set(rows.map((r) => r._id));
    state[this.name] = state[this.name].filter((d) => !ids.has(d._id));
    return { stats: { removed: rows.length } };
  }

  doc(id) { this.docId = id; return this; }

  async add({ data }) {
    const _id = data._id || `${this.name}_${state[this.name].length + 1}_${Date.now().toString(36)}`;
    state[this.name].push(Object.assign({}, data, { _id }));
    return { _id };
  }

  async set({ data }) {
    const exist = state[this.name].find((d) => d._id === this.docId);
    if (exist) {
      Object.keys(exist).forEach((k) => { delete exist[k]; });
      Object.assign(exist, data, { _id: this.docId });
      return { _id: this.docId };
    }
    state[this.name].push(Object.assign({}, data, { _id: this.docId }));
    return { _id: this.docId };
  }
}

const database = () => ({
  collection: (name) => {
    if (!state[name]) throw new Error(`内存 DB 不存在集合: ${name}`);
    return new Query(name);
  },
  // initDb 用：集合不存在时创建，已存在时按真实 SDK 的措辞抛错
  createCollection: async (name) => {
    if (state[name]) {
      const e = new Error('collection already exists');
      e.errCode = -501001;
      throw e;
    }
    state[name] = [];
    return {};
  },
  command: {
    gte: (v) => cmd('gte', v),
    lte: (v) => cmd('lte', v),
    gt: (v) => cmd('gt', v),
    lt: (v) => cmd('lt', v),
    in: (v) => cmd('in', v),
    inc: (v) => cmd('inc', v),
    and: (...list) => cmd('and', list),
    or: () => { throw new Error('内存 DB 未实现 or'); }
  },
  runTransaction: async (fn) => fn({
    collection: (name) => {
      if (!state[name]) throw new Error(`内存 DB 不存在集合: ${name}`);
      return new Query(name);
    }
  })
});

let currentOpenid = 'test_openid';
const fakeSdk = {
  DYNAMIC_CURRENT_ENV: 'DYNAMIC',
  init() {},
  database,
  getWXContext: () => ({ OPENID: currentOpenid }),
  openapi: { subscribeMessage: { send: async () => ({}) } }
};

const originalLoad = Module._load;
Module._load = function patched(request) {
  if (request === 'wx-server-sdk') return fakeSdk;
  return originalLoad.apply(this, arguments);
};

const common = require(path.join(ROOT, 'cloudfunctions/common/index.js'));
const habitFn = require(path.join(ROOT, 'cloudfunctions/habit/index.js'));
const checkinFn = require(path.join(ROOT, 'cloudfunctions/checkin/index.js'));
const statsFn = require(path.join(ROOT, 'cloudfunctions/getStats/index.js'));
const heatFn = require(path.join(ROOT, 'cloudfunctions/getHeatmap/index.js'));
const initDbFn = require(path.join(ROOT, 'cloudfunctions/initDb/index.js'));

Module._load = originalLoad;

/* ------------------------------------------------------------------ *
 * 断言
 * ------------------------------------------------------------------ */

let pass = 0;
const fails = [];

function ok(cond, label, extra) {
  if (cond) { pass += 1; console.log(`  PASS  ${label}`); }
  else { fails.push(label); console.log(`  FAIL  ${label}${extra !== undefined ? `  -> ${JSON.stringify(extra)}` : ''}`); }
}

function eq(actual, expected, label) {
  ok(JSON.stringify(actual) === JSON.stringify(expected), `${label} = ${JSON.stringify(expected)}`,
    actual);
}

/* ------------------------------------------------------------------ *
 * 造数：围绕「今天」构造三种排期形态
 * ------------------------------------------------------------------ */

const TODAY = common.today();
const WEEK_START = common.weekStartOf(TODAY);
const dayIdx = common.isoWeekday(TODAY);

function seed() {
  state.habits = [];
  state.checkins = [];

  state.habits.push({
    _id: 'h_daily', _openid: 'test_openid', name: '喝水', icon: '💧', color: '#27B4C8',
    frequency: { type: 'daily', scope: 'all' }, targetCount: 1, remindAt: '',
    streak: 0, maxStreak: 0, totalCount: 0, lastCheckDate: '', archived: false,
    sort: 1, createdAt: 1, updatedAt: 1
  });

  // 每周 3 次（工作日）+ 1 次（休息日）
  state.habits.push({
    _id: 'h_split', _openid: 'test_openid', name: '健身', icon: '🏃', color: '#EB5757',
    frequency: {
      type: 'weekly', scope: 'all', split: true, workdayTimes: 3, restdayTimes: 1
    },
    targetCount: 1, remindAt: '',
    streak: 0, maxStreak: 0, totalCount: 0, lastCheckDate: '', archived: false,
    sort: 2, createdAt: 1, updatedAt: 1
  });

  // 仅休息日：工作日不该出现在待打卡里，也不该允许打卡
  state.habits.push({
    _id: 'h_rest', _openid: 'test_openid', name: '遛弯', icon: '🌤', color: '#F2994A',
    frequency: { type: 'daily', scope: 'restday' }, targetCount: 1, remindAt: '',
    streak: 0, maxStreak: 0, totalCount: 0, lastCheckDate: '', archived: false,
    sort: 3, createdAt: 1, updatedAt: 1
  });

  // 本周已过去的打卡：周一、周三（若今天还没到对应日则不加）
  ['h_split'].forEach((habitId) => {
    [1, 3].forEach((wd) => {
      if (wd >= dayIdx) return; // 不造未来记录
      const d = common.addDays(WEEK_START, wd - 1);
      state.checkins.push({
        _id: `${habitId}_${d}`, _openid: 'test_openid', habitId, date: d,
        count: 1, remark: '', createdAt: 1, updatedAt: 1
      });
    });
  });
}

async function run() {
  console.log(`\n今天 ${TODAY}（周${dayIdx}），本周一 ${WEEK_START}`);

  console.log('\n[1] habit.list 返回配额进度');
  seed();
  let r = await habitFn.main({ action: 'list' });
  eq(r.code, 0, 'list code');
  const list = r.data.list;
  const split = list.find((h) => h._id === 'h_split');
  const rest = list.find((h) => h._id === 'h_rest');
  const daily = list.find((h) => h._id === 'h_daily');

  eq(split.weekTotal, 4, '分区习惯本周目标 3+1');
  eq(split.streakUnit, 'week', 'weekly 的 streak 单位是周');
  eq(daily.streakUnit, 'day', 'daily 的 streak 单位是天');
  eq(daily.weekTotal, 7, '每天习惯本周目标 7');
  eq(rest.needCheckin, dayIdx >= 6, '仅休息日习惯：工作日 needCheckin=false');

  console.log('\n[2] 非执行日打卡必须被服务端拒绝');
  const before = state.checkins.length;
  r = await checkinFn.main({ action: 'do', habitId: 'h_rest' });
  if (dayIdx < 6) {
    eq(r.code, 400, '工作日给「仅休息日」习惯打卡 -> 400');
    eq(state.checkins.length, before, '被拒时没有写入任何记录');
  } else {
    ok(r.code === 0, '今天是休息日，允许打卡');
  }

  console.log('\n[3] 打卡返回本周进度');
  seed();
  r = await checkinFn.main({ action: 'do', habitId: 'h_split' });
  eq(r.code, 0, '打卡成功');
  eq(r.data.count, 1, '首次打卡 count = 1（不是 NaN / 不是 2）');
  ok(typeof r.data.weekDone === 'number' && typeof r.data.weekTotal === 'number',
    '响应带 weekDone / weekTotal', r.data);
  ok(r.data.streakUnit === 'week', '响应带 streakUnit=week', r.data.streakUnit);

  // 连续打到配额上限后 needCheckin 应变 false（仅工作日场景可验完整逻辑）
  const q = common.quotaOf(split.frequency, WEEK_START);
  console.log(`      本周配额 workday=${q.workday} restday=${q.restday}，当前 done=${r.data.weekDone}`);

  console.log('\n[3b] 服务端时基权威 + 补卡幂等');
  const tomorrow = common.addDays(TODAY, 1);
  const fut = await checkinFn.main({ action: 'do', habitId: 'h_daily', date: tomorrow });
  eq(fut.code, 400, '给未来日期打卡 -> 400');
  // 只断言 code 是恒真的：原有的「只能补卡昨天」也会返回 400。
  // 必须断言专属文案，才能真正覆盖新加的未来日期拦截。
  eq(fut.msg, '不能给未来的日期打卡', '未来日期有专属错误文案');
  ok(state.checkins.every((c) => c.date !== tomorrow), '未来日期没有落库');

  seed();
  const yest = common.addDays(TODAY, -1);
  const mk1 = await checkinFn.main({ action: 'do', habitId: 'h_daily', date: yest });
  ok(mk1.code === 0, `补昨天成功${mk1.code ? `（${mk1.msg}）` : ''}`, mk1);
  const mk2 = await checkinFn.main({ action: 'do', habitId: 'h_daily', date: yest });
  eq(mk2.code, 400, '重复补昨天 -> 400（幂等）');
  const yRec = state.checkins.find((c) => c._id === `h_daily_${yest}`);
  eq(yRec && yRec.count, 1, '昨天 count 仍是 1（没有静默累加）');

  console.log('\n[4] getStats：区间按自然周，每点口径一致');
  seed();
  // 今天是周一时 seed 不会造本周记录，weekRate 和折线末点会同为 0，
  // 「口径一致」就成了恒真断言（改坏也发现不了）。补一条今天的记录让它有区分度。
  state.checkins.push({
    _id: `h_daily_${TODAY}`, _openid: 'test_openid', habitId: 'h_daily', date: TODAY,
    count: 1, remark: '', createdAt: 1, updatedAt: 1
  });
  r = await statsFn.main({ range: 28 });
  eq(r.code, 0, 'getStats code');
  eq(r.data.rangeWeeks, 4, '近 4 周 = 4 个周桶');
  eq(r.data.rangeSeries.length, 4, 'rangeSeries 恰好 4 个点（不再是 2 个半周）');
  eq(r.data.rangeUnit, 'week', 'rangeUnit=week');
  // 直接按 weekStart 反推期望标签，不用「补年份再算星期」——跨年时会算错
  const expectLabels = [];
  for (let i = 3; i >= 0; i -= 1) expectLabels.push(common.addDays(WEEK_START, -i * 7).slice(5));
  eq(r.data.rangeLabels, expectLabels, '4 个标签都是自然周的周一');
  eq(r.data.rangeSeries[r.data.rangeSeries.length - 1], r.data.weekRate,
    '最后一个点（本周）= weekRate，口径一致');
  ok(r.data.weekRate > 0, '本周完成率非 0（排除恒真断言）', r.data.weekRate);
  ok(r.data.rangeSeries.every((v) => v >= 0 && v <= 100), '各点完成率都在 0~100');
  eq(r.data.weekStart, WEEK_START, 'weekStart 与 common 一致');
  ok(r.data.weekdaySeries.length === 7, 'weekdaySeries 长度 7');

  r = await statsFn.main({ range: 56 });
  eq(r.data.rangeSeries.length, 8, '近 8 周 = 8 个点');
  r = await statsFn.main({ range: 84 });
  eq(r.data.rangeSeries.length, 12, '近 12 周 = 12 个点');
  r = await statsFn.main({ range: 30 });
  eq(r.data.rangeSeries.length, 4, '非法 range 回落到默认 4 周');

  console.log('\n[5] 编辑习惯：部分更新不重置字段 + 改排期重算 streak');
  // 构造一个「只有工作日有记录、周末故意留空」的样本：
  // 同一批记录在「仅工作日」和「每天」两种排期下算出的 streak 必然不同，
  // 能区分「重算了」和「还拿着旧值」。
  state.habits = [{
    _id: 'h_probe', _openid: 'test_openid', name: '原名字', icon: '🔥', color: '#2BA471',
    frequency: { type: 'weekly', scope: 'all', split: true, workdayTimes: 3, restdayTimes: 1 },
    targetCount: 5, remindAt: '',
    streak: 99, maxStreak: 99, totalCount: 0, lastCheckDate: '', archived: false,
    sort: 1, createdAt: 1, updatedAt: 1
  }];
  state.checkins = [];
  for (let i = 1; i <= 20; i += 1) {
    const d = common.addDays(TODAY, -i);
    if (common.isoWeekday(d) >= 6) continue; // 周末不打，制造断点
    state.checkins.push({
      _id: `h_probe_${d}`, _openid: 'test_openid', habitId: 'h_probe', date: d,
      count: 1, remark: '', createdAt: 1, updatedAt: 1
    });
  }
  const probeDates = state.checkins.map((c) => c.date).sort();

  // 5.1 只传 name：其余字段必须原样保留
  //     sanitize() 会给没传的字段填默认值，直接用 event 会把排期重置成「每天」
  r = await habitFn.main({ action: 'update', id: 'h_probe', name: '新名字' });
  eq(r.code, 0, '只改名 update 成功');
  eq(state.habits[0].name, '新名字', 'name 已更新');
  eq(state.habits[0].frequency.type, 'weekly', '只改名不动 frequency（不被重置成 daily）');
  eq(state.habits[0].frequency.split, true, '只改名保留 split 配额');
  eq(state.habits[0].targetCount, 5, '只改名保留 targetCount');
  eq(state.habits[0].icon, '🔥', '只改名保留 icon');

  // 5.2 换成「仅工作日」：streak 必须按新排期重算（旧值 99 是诱饵）
  r = await habitFn.main({
    action: 'update', id: 'h_probe', name: '新名字',
    frequency: { type: 'daily', scope: 'workday' }
  });
  eq(r.code, 0, '改排期 update 成功');
  const expectWd = common.calcStreak(probeDates, { type: 'daily', scope: 'workday' }, TODAY);
  eq(state.habits[0].streak, expectWd, '改排期后 streak 按「仅工作日」重算');
  ok(state.habits[0].streak !== 99, 'streak 不再是旧值 99', state.habits[0].streak);

  // 5.3 换成「每天」：周末的空白变成断签，streak 必须变小
  r = await habitFn.main({
    action: 'update', id: 'h_probe', name: '新名字',
    frequency: { type: 'daily', scope: 'all' }
  });
  const expectAll = common.calcStreak(probeDates, { type: 'daily', scope: 'all' }, TODAY);
  eq(state.habits[0].streak, expectAll, '改排期后 streak 按「每天」重算');
  ok(expectAll < expectWd, '「每天」排期下 streak 小于「仅工作日」', [expectAll, expectWd]);

  console.log('\n[6] 旧数据（无 scope）仍可读取');
  state.habits = [{
    _id: 'h_old', _openid: 'test_openid', name: '旧习惯', icon: '✅', color: '#2BA471',
    frequency: { type: 'weekly', times: 2 }, targetCount: 1,
    streak: 0, maxStreak: 0, totalCount: 0, lastCheckDate: '', archived: false, sort: 1
  }];
  state.checkins = [];
  r = await habitFn.main({ action: 'list' });
  eq(r.code, 0, '旧数据 list 不报错');
  eq(r.data.list[0].frequency.scope, 'all', '旧数据补上 scope=all');
  eq(r.data.list[0].weekTotal, 2, '旧数据 times=2 被当作每周目标');

  console.log('\n[7] initDb：幂等建集合 + 拒绝客户端调用');
  delete state.members;
  delete state.group_members;
  currentOpenid = ''; // 控制台 / 定时触发时拿不到用户身份
  r = await initDbFn.main({});
  eq(r.code, 0, 'initDb 执行成功');
  eq(r.data.collections.members, 'created', '缺失的集合被创建');
  eq(r.data.collections.group_members, 'created', '另一个缺失集合被创建');
  eq(r.data.collections.habits, 'exists', '已有集合报 exists 而不是失败');
  ok(!Object.prototype.hasOwnProperty.call(r.data.collections, 'templates'),
    '预留死表 templates 不在 MVP 建表清单里', r.data.collections);

  r = await initDbFn.main({});
  eq(r.code, 0, '第二次执行仍成功（幂等）');
  eq(r.data.collections.members, 'exists', '第二次全部变成 exists');

  currentOpenid = 'test_openid';
  r = await initDbFn.main({});
  eq(r.code, 403, '客户端直接调用被拒绝');

  console.log('\n[8] 归档恢复：列表 / 额度 / 恢复 / 彻底删除');
  seed();
  currentOpenid = 'test_openid';
  state.members = []; // 非会员，额度 = FREE_HABIT_LIMIT

  r = await habitFn.main({ action: 'archive', id: 'h_daily' });
  eq(r.code, 0, '归档成功');

  let arc = await habitFn.main({ action: 'list', archived: true });
  eq(arc.code, 0, '归档列表 code=0');
  eq(arc.data.list.length, 1, '归档列表 1 条');
  eq(arc.data.list[0]._id, 'h_daily', '归档项 id 正确');
  eq(arc.data.list[0].frequency.scope, 'all', '归档列表也归一化 frequency');
  eq(arc.data.archived, true, '归档列表带 archived 标记');

  let act = await habitFn.main({ action: 'list' });
  eq(act.data.list.length, 2, '活跃列表不含归档习惯');

  const nc = await habitFn.main({ action: 'create', name: '占额度', frequency: { type: 'daily' } });
  eq(nc.code, 0, '占用额度的新建成功');
  let rs = await habitFn.main({ action: 'restore', id: 'h_daily' });
  eq(rs.code, 429, '免费额度已满时恢复被 429 拦截');

  state.members = [{ _id: 'm1', _openid: 'test_openid', vipType: 'year', vipExpireAt: '' }];
  rs = await habitFn.main({ action: 'restore', id: 'h_daily' });
  eq(rs.code, 0, '会员恢复成功');
  act = await habitFn.main({ action: 'list' });
  eq(act.data.list.length, 4, '恢复后回到活跃列表');
  arc = await habitFn.main({ action: 'list', archived: true });
  eq(arc.data.list.length, 0, '归档列表清空');
  eq((await habitFn.main({ action: 'restore', id: 'h_daily' })).code, 404,
    '重复恢复 -> 404');

  await checkinFn.main({ action: 'do', habitId: 'h_daily' });
  await habitFn.main({ action: 'archive', id: 'h_daily' });
  eq((await habitFn.main({ action: 'remove', id: 'h_daily' })).code, 0,
    '归档后彻底删除成功');
  ok(state.checkins.every((c) => c.habitId !== 'h_daily'), '打卡记录被一并清理');

  /* ---- 公共层：法定节假日 / 调休感知（云端副本已同步新 dayKind） ---- */
  eq(common.dayKind('2026-10-07'), 'restday', '国庆周三 → 休息日（云端公共层）');
  eq(common.dayKind('2026-10-10'), 'workday', '调休补班周六 → 工作日（云端公共层）');
  eq(common.isTargetDay({ type: 'daily', scope: 'workday' }, '2026-10-07'), false,
    '仅工作日习惯：国庆周三不适用（云端公共层）');
  eq(common.quotaOf({ type: 'daily', scope: 'workday' }, '2026-09-28').workday, 3,
    '国庆周工作日池 = 3（云端公共层）');

  console.log(`\n结果：${pass} 通过 / ${fails.length} 失败`);
  if (fails.length) {
    fails.forEach((f) => console.log(`  - ${f}`));
    process.exit(1);
  }
}

run().catch((e) => {
  console.error('\n冒烟测试异常：', e);
  process.exit(1);
});
