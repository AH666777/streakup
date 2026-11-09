/**
 * uniCloud 云函数离线自测
 *
 * 为什么需要这个：云函数部署前无法本地跑，没有自测就只能等到联调才发现逻辑错。
 * 做法：在 Node 里造一个最小 uniCloud 桩（内存数据库 + query 构造器），
 * 把云函数当普通模块 require 进来，喂事件、断言返回体。
 *
 * 覆盖范围刻意偏向「迁移最容易错的地方」：
 * - db 参数形态（无 data 包装 / add 返回 id / doc.get 不抛异常）
 * - 无事务下的打卡一致性（幂等 + 顺序写是否真的等价于原事务）
 * - streak 是否仍与原生版逐字一致
 *
 * 运行：node unicloud.selftest.js
 */

/* ================================================================== *
 * 一、内存版 uniCloud 桩
 * ================================================================== */

const state = {
  collections: {
    'streakup-habits': [],
    'streakup-checkins': [],
    'streakup-members': [],
    'streakup-groups': [],
    'streakup-group-members': [],
    'uni-id-users': []
  }
};

function getColl(name) {
  if (!state.collections[name]) state.collections[name] = [];
  return state.collections[name];
}

/** 指令对象：{ __op:'gte', value } 之类 */
function matchCondition(value, cond) {
  if (cond && typeof cond === 'object' && cond.__op) {
    switch (cond.__op) {
      case 'gte': return value >= cond.value;
      case 'gt': return value > cond.value;
      case 'lt': return value <= cond.value;
      case 'neq': return value !== cond.value;
      case 'in': return Array.isArray(cond.value) && cond.value.indexOf(value) !== -1;
      default: return true;
    }
  }
  return value === cond;
}

function whereFilter(rows, where) {
  if (!where) return rows;
  return rows.filter((row) => Object.keys(where).every((k) => matchCondition(row[k], where[k])));
}

class Query {
  constructor(name) {
    this.name = name;
    this._where = null;
    this._orderBy = null;
    this._skip = 0;
    this._limit = 0;
  }

  where(w) { this._where = w; return this; }

  orderBy(field, order) { this._orderBy = { field, order }; return this; }

  skip(n) { this._skip = n; return this; }

  limit(n) { this._limit = n; return this; }

  _rows() {
    let rows = whereFilter(getColl(this.name), this._where).slice();
    if (this._orderBy) {
      const { field, order } = this._orderBy;
      const dir = order === 'desc' ? -1 : 1;
      rows.sort((a, b) => (a[field] > b[field] ? dir : (a[field] < b[field] ? -dir : 0)));
    }
    if (this._skip) rows = rows.slice(this._skip);
    if (this._limit) rows = rows.slice(0, this._limit);
    return rows;
  }

  get() { return Promise.resolve({ data: this._rows(), affectedDocs: this._rows().length }); }

  count() { return Promise.resolve({ total: whereFilter(getColl(this.name), this._where).length }); }

  /** add：uniCloud 云函数内无 data 包装，字段直接铺平 */
  add(doc) {
    const row = Object.assign({}, doc);
    if (!row._id) row._id = `auto_${getColl(this.name).length + 1}`;
    getColl(this.name).push(row);
    return Promise.resolve({ id: row._id });
  }

  update(patch) {
    const rows = this._rows();
    rows.forEach((r) => Object.assign(r, patch));
    return Promise.resolve({ updated: rows.length });
  }

  remove() {
    const all = getColl(this.name);
    const keep = [];
    let deleted = 0;
    all.forEach((r) => {
      if (whereFilter([r], this._where).length && this._where) deleted += 1;
      else keep.push(r);
    });
    state.collections[this.name] = keep;
    return Promise.resolve({ deleted });
  }
}

class DocQuery extends Query {
  constructor(name, id) {
    super(name);
    this.id = id;
  }

  get() {
    const row = getColl(this.name).find((r) => r._id === this.id);
    if (!row) return Promise.reject(new Error('document does not exist'));
    return Promise.resolve({ data: [row], affectedDocs: 1 });
  }

  update(patch) {
    const row = getColl(this.name).find((r) => r._id === this.id);
    if (!row) return Promise.resolve({ updated: 0 });
    Object.assign(row, patch);
    return Promise.resolve({ updated: 1 });
  }

  set(doc) {
    const all = getColl(this.name);
    const idx = all.findIndex((r) => r._id === this.id);
    const row = Object.assign({}, doc, { _id: this.id });
    if (idx >= 0) all[idx] = row; else all.push(row);
    return Promise.resolve({ updated: 1 });
  }

  remove() {
    const all = getColl(this.name);
    const idx = all.findIndex((r) => r._id === this.id);
    if (idx >= 0) { all.splice(idx, 1); return Promise.resolve({ deleted: 1 }); }
    return Promise.resolve({ deleted: 0 });
  }
}

function makeCollection(name) {
  const q = new Query(name);
  q.doc = (id) => new DocQuery(name, id);
  return q;
}

global.uniCloud = {
  database: () => ({
    collection: makeCollection,
    command: {
      gte: (v) => ({ __op: 'gte', value: v }),
      gt: (v) => ({ __op: 'gt', value: v }),
      lt: (v) => ({ __op: 'lt', value: v }),
      neq: (v) => ({ __op: 'neq', value: v }),
      in: (v) => ({ __op: 'in', value: v })
    }
  })
};

/** 云函数 this 上下文桩 */
const ctx = {
  async getClientInfo() {
    return { clientIP: '203.0.113.7', userAgent: 'node-selftest', platform: 'mp-weixin' };
  }
};

/* 让 require('common') 能解析 */
const path = require('path');
const Module = require('module');
const CF_DIR = path.join(__dirname, 'uniCloud-aliyun', 'cloudfunctions');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'common') {
    return origResolve.call(this, path.join(CF_DIR, 'common', 'index.js'), ...rest);
  }
  return origResolve.call(this, request, ...rest);
};

const common = require('common');
const habitFn = require(path.join(CF_DIR, 'habit', 'index.js'));
const checkinFn = require(path.join(CF_DIR, 'checkin', 'index.js'));
const heatmapFn = require(path.join(CF_DIR, 'getHeatmap', 'index.js'));
const statsFn = require(path.join(CF_DIR, 'getStats', 'index.js'));
const vipFn = require(path.join(CF_DIR, 'checkVip', 'index.js'));
const dailyJobFn = require(path.join(CF_DIR, 'dailyJob', 'index.js'));

/* ================================================================== *
 * 二、断言工具
 * ================================================================== */

let pass = 0;
let failCount = 0;
const failures = [];

function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    pass += 1;
    console.log(`✓ ${label}`);
  } else {
    failCount += 1;
    failures.push(`${label}\n    期望 ${e}\n    实际 ${a}`);
    console.log(`✗ ${label}\n    期望 ${e}\n    实际 ${a}`);
  }
}
function truthy(v, label) { eq(!!v, true, label); }
function falsy(v, label) { eq(!!v, false, label); }

function resetState() {
  state.collections = {
    'streakup-habits': [],
    'streakup-checkins': [],
    'streakup-members': [],
    'streakup-groups': [],
    'streakup-group-members': [],
    'uni-id-users': []
  };
}

function call(fn, event) {
  return fn.call(ctx, event);
}

/**
 * 测试用的用户 id。
 * ⚠️ 必须跟随 common.resolveUid(ctx) 的真实解析结果，不能写死字符串 ——
 * 云函数内拿到的 uid 来自 getClientInfo()（本桩里未装 uni-id，会降级为 guest_xxx），
 * 写死 id 会让所有 where 查询都匹配不上，出现「查询恒为空」的假失败。
 */
let UID = '';
let OTHER = '';
const OTHER_CTX = {
  async getClientInfo() {
    return { clientIP: '198.51.100.9', userAgent: 'other-agent', platform: 'mp-weixin' };
  }
};

/** 直接塞一条习惯，绕过 create 便于构造边界场景 */
function putHabit(over = {}) {
  const now = Date.now();
  const h = Object.assign({
    _id: `h_${Math.random().toString(36).slice(2, 8)}`,
    uid: UID,
    name: '测试习惯',
    icon: '✅',
    color: '#2BA471',
    frequency: { type: 'daily' },
    targetCount: 1,
    remindAt: '',
    streak: 0,
    maxStreak: 0,
    totalCount: 0,
    lastCheckDate: '',
    archived: false,
    sort: now,
    createdAt: now,
    updatedAt: now
  }, over);
  getColl('streakup-habits').push(h);
  return h;
}

function getHabitDoc(id) {
  return getColl('streakup-habits').find((h) => h._id === id);
}

const TODAY = common.today();
const YESTERDAY = common.addDays(TODAY, -1);
const DAY_BEFORE = common.addDays(TODAY, -2);

/* ================================================================== *
 * 三、测试分组
 * ================================================================== */

async function testDbLayer() {
  console.log('\n── 数据访问层（迁移最易错处）──');
  const store = require(path.join(CF_DIR, 'common', 'db.js'));

  // 1. add 无 data 包装：字段直接铺平
  const id = await store.addDoc('streakup-habits', { uid: UID, name: '甲' });
  const row = getHabitDoc(id);
  truthy(row, 'addDoc 返回的 id 能查到记录');
  eq(row.name, '甲', 'addDoc 字段平铺（不是包在 data 里）');
  falsy(row.data, '文档里没有多出 data 字段');

  // 2. doc().get() 不存在时返回 null 而不是抛异常
  const missing = await store.getDoc('streakup-habits', 'not_exist_xxx');
  eq(missing, null, 'getDoc 找不到时返回 null');

  // 3. update 只改传入字段
  await store.updateDoc('streakup-habits', id, { streak: 5 });
  const after = getHabitDoc(id);
  eq(after.streak, 5, 'updateDoc 写入成功');
  eq(after.name, '甲', 'updateDoc 未影响其他字段（局部更新）');

  // 4. 显式 _id 生效（打卡去重的基础）
  const cid = await store.addDoc('streakup-checkins', {
    _id: 'fixed_id_1', uid: UID, date: TODAY, count: 1
  });
  eq(cid, 'fixed_id_1', 'addDoc 尊重显式传入的 _id');

  // 5. where + cmd 组合
  await store.addDoc('streakup-checkins', { _id: 'fixed_id_2', uid: UID, date: YESTERDAY });
  const op = store.cmd().gte(YESTERDAY);
  const allRows = await store.findWhere('streakup-checkins', { uid: UID });
  eq(allRows.length, 2, '只按 uid 过滤应得 2 条');
  eq(op.__op, 'gte', 'cmd().gte 生成带 __op 的指令对象');
  const found = await store.findWhere('streakup-checkins', { uid: UID, date: store.cmd().gte(YESTERDAY) });
  eq(found.length, 2, 'where + gte 组合查询正确');

  // 6. countWhere 返回数字
  const n = await store.countWhere('streakup-checkins', { uid: UID });
  eq(typeof n, 'number', 'countWhere 返回数字');
  eq(n, 2, 'countWhere 计数正确');

  // 7. removeWhere
  await store.removeWhere('streakup-checkins', { uid: UID });
  eq(getColl('streakup-checkins').length, 0, 'removeWhere 清空匹配项');
}

async function testHabitCrud() {
  console.log('\n── habit 云函数──');
  resetState();

  // 会员额度：先给开通会员，测满 5 个
  getColl('streakup-members').push({ _id: 'm1', uid: UID, vipType: 'year', vipExpireAt: '' });

  const c1 = await call(habitFn.main, { action: 'create', name: '早起', frequency: { type: 'daily' } });
  eq(c1.code, 0, 'create 成功');
  truthy(c1.data.id, 'create 返回 id');

  await call(habitFn.main, { action: 'create', name: '喝水', targetCount: 8, frequency: { type: 'daily' } });
  await call(habitFn.main, { action: 'create', name: '阅读', frequency: { type: 'custom', days: [1, 3, 5] } });
  await call(habitFn.main, { action: 'create', name: '健身', frequency: { type: 'weekly', times: 3 } });
  const c5 = await call(habitFn.main, { action: 'create', name: '冥想', frequency: { type: 'daily' } });
  eq(c5.code, 0, '会员可创建第 5 个习惯');

  const list = await call(habitFn.main, { action: 'list' });
  eq(list.data.list.length, 5, 'list 返回 5 条');
  truthy(list.data.date, 'list 返回服务端日期');

  // 频次归一化
  const custom = list.data.list.find((h) => h.name === '阅读');
  eq(custom.frequency.days, [1, 3, 5], 'custom 频次保留星期');
  const weekly = list.data.list.find((h) => h.name === '健身');
  eq(weekly.frequency.times, 3, 'weekly 频次保留次数');

  // needCheckin 判定
  truthy(custom.needCheckin !== undefined, 'list 返回 needCheckin 字段');

  // 输入校验
  const bad = await call(habitFn.main, { action: 'create', name: '   ', frequency: {} });
  eq(bad.code, 400, '空名称被拒绝');

  const longName = await call(habitFn.main, { action: 'create', name: 'x'.repeat(50), frequency: {} });
  eq(longName.data.id ? getHabitDoc(longName.data.id).name.length : 0, 20, '超长名称被截断到 20 字');

  // update
  const target = list.data.list[0];
  const up = await call(habitFn.main, { action: 'update', id: target._id, name: '早起改', frequency: { type: 'daily' } });
  eq(up.code, 0, 'update 成功');
  eq(getHabitDoc(target._id).name, '早起改', 'update 真的改了');

  // 越权：改别人的习惯
  const foreign = putHabit({ uid: OTHER, name: '别人的' });
  const cross = await call(habitFn.main, { action: 'update', id: foreign._id, name: '被篡改', frequency: {} });
  eq(cross.code, 404, '改别人的习惯返回 404');
  eq(getHabitDoc(foreign._id).name, '别人的', '别人的习惯没被改');

  // 归档
  await call(habitFn.main, { action: 'archive', id: target._id });
  truthy(getHabitDoc(target._id).archived, 'archive 置archived=true');
  const list2 = await call(habitFn.main, { action: 'list' });
  falsy(list2.data.list.find((h) => h._id === target._id), '归档后不在 list 里');

  // 删除需先归档
  const notArchived = list2.data.list[0];
  const del1 = await call(habitFn.main, { action: 'remove', id: notArchived._id });
  eq(del1.code, 403, '未归档直接删被拒绝');
  const del2 = await call(habitFn.main, { action: 'remove', id: notArchived._id, force: true });
  eq(del2.code, 0, 'force=true 可删除');
}

async function testFreeLimit() {
  console.log('\n── 免费额度（3 个）──');
  resetState();
  // 无 members 记录 → 非会员
  for (let i = 0; i < 3; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await call(habitFn.main, { action: 'create', name: `习惯${i}`, frequency: { type: 'daily' } });
  }
  const over = await call(habitFn.main, { action: 'create', name: '第四个', frequency: { type: 'daily' } });
  eq(over.code, 429, '免费用户第 4 个习惯被拦截');
  truthy(/3/.test(over.msg), '错误提示含上限数字 3');

  const vip = await call(vipFn.main, {});
  eq(vip.data.freeLimit, 3, 'checkVip 返回 freeLimit=3');
  eq(vip.data.habitCount, 3, 'checkVip 返回 habitCount=3');
  eq(vip.data.remaining, 0, '剩余额度为 0');
  eq(vip.data.isVip, false, '默认非会员');

  // 激活（需正确口令）
  const wrongKey = await call(vipFn.main, { action: 'activate', key: 'bad' });
  eq(wrongKey.code, 403, '错误口令无法激活会员');
}

async function testCheckin() {
  console.log('\n── checkin 云函数（无事务下的幂等 + 顺序写）──');
  resetState();
  const h = putHabit({ targetCount: 2 });

  // 基本打卡
  const r1 = await call(checkinFn.main, { action: 'do', habitId: h._id });
  eq(r1.code, 0, '打卡成功');
  eq(r1.data.date, TODAY, '返回日期为今天');
  eq(r1.data.count, 1, 'count=1');
  eq(r1.data.done, false, 'count 1 < target 2 → 未达标');
  eq(r1.data.streak, 1, 'streak=1');

  // 重复打卡累加而不是新增记录
  const r2 = await call(checkinFn.main, { action: 'do', habitId: h._id });
  eq(r2.data.count, 2, '再次打卡 count 累加到 2');
  eq(r2.data.done, true, 'count 2 >= target 2 → 达标');
  eq(getColl('streakup-checkins').length, 1, '同一天始终只有 1 条打卡记录');
  eq(getHabitDoc(h._id).totalCount, 2, 'habits.totalCount 同步为 2');

  // 自定义 count 增量 + 上限 20
  const r3 = await call(checkinFn.main, { action: 'do', habitId: h._id, count: 999 });
  eq(r3.data.count, 22, 'count 增量被限制在合理范围');
  const r4 = await call(checkinFn.main, { action: 'do', habitId: h._id, count: 0 });
  eq(r4.data.count, 23, 'count=0 被当作 1 处理');
  const r5 = await call(checkinFn.main, { action: 'do', habitId: h._id, count: -5 });
  eq(r5.data.count, 24, 'count 为负被当作 1 处理');

  // 取消
  const c1 = await call(checkinFn.main, { action: 'cancel', habitId: h._id });
  eq(c1.code, 0, '取消打卡成功');
  eq(c1.data.count, 0, '取消后 count=0');
  eq(c1.data.done, false, '取消后未达标');
  eq(c1.data.streak, 0, '取消后 streak=0');
  eq(getHabitDoc(h._id).totalCount, 0, 'totalCount 归零');
  eq(getHabitDoc(h._id).lastCheckDate, '', 'lastCheckDate 归空');

  // 重复取消
  const c2 = await call(checkinFn.main, { action: 'cancel', habitId: h._id });
  eq(c2.code, 404, '重复取消返回 404');

  // 参数校验
  const noId = await call(checkinFn.main, { action: 'do' });
  eq(noId.code, 400, '缺 habitId 返回 400');
  const badAction = await call(checkinFn.main, { action: 'fly', habitId: h._id });
  eq(badAction.code, 400, '未知 action 返回 400');
  const oldDate = await call(checkinFn.main, { action: 'do', habitId: h._id, date: DAY_BEFORE });
  eq(oldDate.code, 400, '补卡前天被拒绝');
  const future = await call(checkinFn.main, { action: 'do', habitId: h._id, date: common.addDays(TODAY, 1) });
  eq(future.code, 400, '补卡未来日期被拒绝');
  const cancelOld = await call(checkinFn.main, { action: 'cancel', habitId: h._id, date: YESTERDAY });
  eq(cancelOld.code, 403, '取消非今天的打卡被拒绝');

  // 越权
  const c3 = await call(checkinFn.main, { action: 'do', habitId: 'not_exist' });
  eq(c3.code, 404, '不存在的习惯返回 404');
}

async function testMakeup() {
  console.log('\n── 补卡（只允许昨天，且能续上 streak）──');
  resetState();
  const h = putHabit({ frequency: { type: 'daily' } });

  // 今天 + 昨天都打卡 → streak 2
  getColl('streakup-checkins').push(
    { _id: `${h._id}_${TODAY}`, uid: UID, habitId: h._id, date: TODAY, count: 1 }
  );
  await call(checkinFn.main, { action: 'do', habitId: h._id, date: YESTERDAY });
  eq(getHabitDoc(h._id).streak, 2, '今天+昨天都打卡 → streak=2');

  // 断一天后再补昨天：今天没打卡，昨天补上 → streak 仍应续上（锚点从昨天算起）
  resetState();
  const h2 = putHabit({ frequency: { type: 'daily' } });
  getColl('streakup-checkins').push(
    { _id: `${h2._id}_${DAY_BEFORE}`, uid: UID, habitId: h2._id, date: DAY_BEFORE, count: 1 }
  );
  const mk = await call(checkinFn.main, { action: 'do', habitId: h2._id, date: YESTERDAY });
  eq(mk.code, 0, '补昨天成功');
  // 今天未打卡，锚点从昨天起算：昨天✓  前天✓ → 2
  eq(mk.data.streak, 2, '补昨天可续上 streak（不因今天没打卡而断）');
  eq(mk.data.date, YESTERDAY, '补卡返回的目标日期是昨天');
}

async function testCustomFrequency() {
  console.log('\n── custom 频次的 streak（只在指定星期计入）──');
  resetState();
  // 每天打卡，但频次限定只有周一三五
  const h = putHabit({ frequency: { type: 'custom', days: [1, 3, 5] } });
  getColl('streakup-checkins').push(
    { _id: `${h._id}_${TODAY}`, uid: UID, habitId: h._id, date: TODAY, count: 1 }
  );
  const r = await call(checkinFn.main, { action: 'do', habitId: h._id });
  eq(r.code, 0, 'custom 频次打卡成功');
  // 今天若不是指定星期，isTargetDay=false → streak 0（但记录已写入）
  const expectStreak = common.isTargetDay({ type: 'custom', days: [1, 3, 5] }, TODAY) ? 1 : 0;
  eq(r.data.streak, expectStreak, '非指定星期时 streak 不累加');
}

async function testHeatmapAndStats() {
  console.log('\n── getHeatmap / getStats──');
  resetState();
  const h = putHabit({ name: '早起', frequency: { type: 'daily' } });

  //造 10 天记录，其中第 3、7 天缺席（制造断裂）
  const dates = [];
  for (let i = 0; i < 10; i += 1) {
    const d = common.addDays(TODAY, -i);
    if (i === 2 || i === 6) continue;
    dates.push(d);
    getColl('streakup-checkins').push({
      _id: `${h._id}_${d}`, uid: UID, habitId: h._id, date: d, count: 1
    });
  }

  const hm = await call(heatmapFn.main, { habitId: h._id, days: 30 });
  eq(hm.code, 0, 'getHeatmap 成功');
  eq(hm.data.dates.length, 8, 'getHeatmap 返回 8 个打卡日（10 减 2 天缺席）');
  eq(hm.data.days, 30, 'getHeatmap 回显 days');
  eq(hm.data.end, TODAY, 'getHeatmap end=今天');
  eq(hm.data.start, common.addDays(TODAY, -29), 'getHeatmap start 计算正确');
  // days 参数下限保护
  const hm2 = await call(heatmapFn.main, { habitId: h._id, days: 1 });
  eq(hm2.data.days, 30, 'days 低于 30 时被抬到 30');
  const hm3 = await call(heatmapFn.main, { habitId: h._id, days: 9999 });
  eq(hm3.data.days, 730, 'days 高于 730 时被压到 730');

  // 不带 habitId → 返回全部习惯的打卡日
  const hmAll = await call(heatmapFn.main, { days: 30 });
  eq(hmAll.data.dates.length, 8, '不带 habitId 时聚合所有习惯');

  const st = await call(statsFn.main, { range: 7 });
  eq(st.code, 0, 'getStats 成功');
  eq(st.data.totalHabits, 1, '统计习惯数= 1');
  eq(st.data.weekdaySeries.length, 7, '本周数组长度 7');
  eq(st.data.weekdayLabels, ['一', '二', '三', '四', '五', '六', '日'], '周标签正确');
  truthy(st.data.rangeSeries.length > 0, '柱状图数据非空');
  truthy(st.data.topHabits.length === 1, '排行榜有 1 项');

  // 空数据时不能崩
  resetState();
  const st0 = await call(statsFn.main, {});
  eq(st0.code, 0, '无习惯时 getStats 仍返回成功');
  eq(st0.data.totalHabits, 0, '无习惯时 totalHabits=0');
  eq(st0.data.weekdaySeries, [0, 0, 0, 0, 0, 0, 0], '无习惯时本周全 0');

  // range 参数白名单
  putHabit({});
  const stBad = await call(statsFn.main, { range: 15 });
  eq(stBad.code, 0, '非法 range 被回退到默认，不报错');
}

async function testDailyJob() {
  console.log('\n── dailyJob（断签归零）──');
  resetState();
  // 习惯 A：lastCheckDate 是前天 → 应归零
  const broken = putHabit({ streak: 5, lastCheckDate: DAY_BEFORE });
  // 习惯 B：昨天打过 → 保持
  const alive = putHabit({ streak: 3, lastCheckDate: YESTERDAY });
  // 习惯 C：今天打过 → 保持
  const todayDone = putHabit({ streak: 9, lastCheckDate: TODAY });
  // 习惯 D：从没打过 → 应归零
  const never = putHabit({ streak: 2, lastCheckDate: '' });

  const r = await call(dailyJobFn.main, {});
  eq(r.code, 0, 'dailyJob 执行成功');
  eq(getHabitDoc(broken._id).streak, 0, '前天未打卡 → streak 归零');
  eq(getHabitDoc(alive._id).streak, 3, '昨天打过 → streak 保持');
  eq(getHabitDoc(todayDone._id).streak, 9, '今天打过 → streak 保持');
  eq(getHabitDoc(never._id).streak, 0, '从未打卡 → streak 归零');
  eq(r.data.streak.scanned, 4, '扫描了 4 个习惯');
  eq(r.data.streak.reset, 2, '归零了 2 个');

  // maxStreak 不应被归零（历史最长保留）
  resetState();
  const keepMax = putHabit({ streak: 1, maxStreak: 42, lastCheckDate: '' });
  await call(dailyJobFn.main, {});
  eq(getHabitDoc(keepMax._id).maxStreak, 42, '归零 streak 不影响 maxStreak');
}

async function testIsolation() {
  console.log('\n── 用户数据隔离──');
  resetState();
  const mine = putHabit({ uid: UID, name: '我的习惯' });
  putHabit({ uid: OTHER, name: '别人的习惯' });
  getColl('streakup-checkins').push(
    { _id: `${mine._id}_${TODAY}`, uid: UID, habitId: mine._id, date: TODAY, count: 1 }
  );

  const list = await call(habitFn.main, { action: 'list' });
  eq(list.data.list.length, 1, 'list 只返回自己的习惯');
  eq(list.data.list[0].name, '我的习惯', '没有泄漏别人的数据');

  const hm = await call(heatmapFn.main, { days: 30 });
  eq(hm.data.dates.length, 1, '热力图只返回自己的记录');

  // 直接用别人的 habitId 打卡
  const foreign = getColl('streakup-habits').find((h) => h.uid === OTHER);
  const r = await call(checkinFn.main, { action: 'do', habitId: foreign._id });
  eq(r.code, 404, '不能给别人的习惯打卡');
}

async function testStreakConsistency() {
  console.log('\n── 与原生版算法一致性（关键回归点）──');
  // 构造 400 天连续 + 断点，验证 365 回溯上限在新版仍然生效
  const dates = [];
  for (let i = 0; i < 400; i += 1) dates.push(common.addDays(TODAY, -i));
  const streak = common.calcStreak(dates, { type: 'daily' }, TODAY);
  eq(streak, 365, '400 天连续 → streak 被365 上限截断（与原生一致）');

  // 今天没打���昨天打了 → 从昨天起算，不误断
  const d2 = [common.addDays(TODAY, -1), common.addDays(TODAY, -2)];
  eq(common.calcStreak(d2, { type: 'daily' }, TODAY), 2, '今天未打卡不误断');

  // 补卡续签：中间断一天，补上后应连通
  const d3 = [TODAY, common.addDays(TODAY, -1), common.addDays(TODAY, -3)];
  eq(common.calcStreak(d3, { type: 'daily' }, TODAY), 2, '补卡后断点之后的连续段正确计算');

  // 空集合
  eq(common.calcStreak([], { type: 'daily' }, TODAY), 0, '空集合 streak=0');

  // 非法频次降级为 daily
  eq(common.isTargetDay(null, TODAY), true, 'frequency 为空时按 daily 处理');
  eq(common.isTargetDay({ type: 'unknown' }, TODAY), true, '未知频次类型按 daily 处理');
  eq(common.isTargetDay({ type: 'custom', days: [] }, TODAY), true, 'custom 但 days 为空时每天都要打卡');
}

async function testGuestIdentity() {
  console.log('\n── 身份解析（无 uni-id 时的降级链）──');
  // 未装 uni-id 时应降级为游客 id，且稳定
  const a = await common.resolveUid(ctx);
  const b = await common.resolveUid(ctx);
  eq(a.isGuest, true, '无 uniIdToken 时降级为游客');
  eq(a.uid, b.uid, '同一客户端两次解析出相同 uid（数据不会自相矛盾）');
  truthy(/^guest_/.test(a.uid), '游客 id 有明确前缀，便于排查');
  truthy(a.uid.length > 0, '游客 id 非空');

  // 不同客户端应得到不同 id（数据隔离）
  const c = await common.resolveUid(OTHER_CTX);
  truthy(c.uid !== a.uid, '不同客户端得到不同 uid');

  // ctx 缺 getClientInfo 时不能崩
  const broken = await common.resolveUid({});
  truthy(broken.uid, 'ctx 无 getClientInfo 时仍有兜底 uid');
}

/* ================================================================== *
 * 四、主流程
 * ================================================================== */

(async function main() {
  console.log('═══ uniCloud 云函数离线自测 ═══');
  // 先解析真实 uid，后续测试数据都用它
  UID = (await common.resolveUid(ctx)).uid;
  OTHER = (await common.resolveUid(OTHER_CTX)).uid;
  console.log(`桩环境：内存数据库，时区 Asia/Shanghai，今天=${TODAY}`);
  console.log(`测试身份：uid=${UID}（未装 uni-id，降级为游客）`);

  try {
    await testDbLayer();
    await testHabitCrud();
    await testFreeLimit();
    await testCheckin();
    await testMakeup();
    await testCustomFrequency();
    await testHeatmapAndStats();
    await testDailyJob();
    await testIsolation();
    await testStreakConsistency();
    await testGuestIdentity();
  } catch (e) {
    failCount += 1;
    failures.push(`测试执行异常：${e.message}\n${e.stack}`);
    console.log(`\n✗ 执行异常：${e.message}`);
    console.log(e.stack);
  }

  console.log(`\n结果：${pass} 通过，${failCount} 失败`);
  if (failCount) {
    console.log('\n失败明细：');
    failures.forEach((f, i) => console.log(`${i + 1}. ${f}`));
    process.exit(1);
  }
}());
