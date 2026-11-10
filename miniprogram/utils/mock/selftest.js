/**
 * Mock 层自检（Node 环境运行）
 *
 * 用法：
 *   node miniprogram/utils/mock/selftest.js
 *
 * 存在的意义：
 *  1. 纯静态审查发现不了「Mock 把查询构造器当数组用」这类运行时错误，
 *     只有真跑一遍才会暴露；
 *  2. cloudfunctions/common/selftest.js 覆盖云端公共层，本文件覆盖 Mock 层，
 *     两边跑同一批业务规则用例，防止实现漂移。
 *
 * 说明：Mock 层依赖 wx.setStorageSync / getStorageSync，
 *      这里用内存对象替身，无需真机或开发者工具。
 */

/* eslint-disable no-console */

const path = require('path');

// ---- wx 替身 ----
const store = {};
global.wx = {
  getStorageSync(k) {
    return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : '';
  },
  setStorageSync(k, v) { store[k] = v; },
  removeStorageSync(k) { delete store[k]; }
};

const mock = require(path.join(__dirname, '../adapter/mock.js'));
const storage = require(path.join(__dirname, 'storage.js'));
const D = require(path.join(__dirname, 'streak.js'));

/** 走一次完整的 adapter 路由，返回云端同构的 { code, msg, data } */
const call = (name, data) => mock.callFunction({ name, data }).then((r) => r.result);

let passed = 0;
let failed = 0;
const failures = [];

function ok(cond, label, extra) {
  if (cond) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  FAIL  ${label}${extra !== undefined ? `  -> ${JSON.stringify(extra)}` : ''}`);
  }
}

async function run() {
  const today = D.today();
  const yesterday = D.addDays(today, -1);
  const twoDaysAgo = D.addDays(today, -2);

  /* ---------------- 种子数据 ---------------- */
  console.log('\n[1] 种子数据');
  const seeded = await call('habit', { action: 'list' });
  ok(seeded.code === 0, 'list 返回 code=0', seeded.code);
  ok(seeded.data.list.length === 3, '种子习惯数 = 免费上限 3（页面不会显示 4/3）', seeded.data.list.length);

  /* ---------------- 详情字段 ---------------- */
  console.log('\n[2] detail 返回今日 / 昨日状态');
  const first = seeded.data.list[0];
  const det = await call('habit', { action: 'detail', id: first._id });
  ok(det.code === 0, 'detail 成功');
  ok('todayCount' in det.data && 'todayDone' in det.data, '包含 todayCount / todayDone');
  ok('yesterdayDone' in det.data && 'yesterdayIsTargetDay' in det.data,
    '包含 yesterdayDone / yesterdayIsTargetDay（补卡入口判据）');

  /* ---------------- 额度 ---------------- */
  console.log('\n[3] 免费额度拦截');
  const over = await call('habit', { action: 'create', name: '超额测试' });
  ok(over.code === 429, '第 4 个习惯被 429 拦截', over.code);

  await call('habit', { action: 'archive', id: first._id });
  const created = await call('habit', {
    action: 'create', name: '补卡测试', frequency: { type: 'daily' }
  });
  const hid = created.data && created.data.id;
  ok(!!hid, '归档腾出额度后新建成功', created.code);

  /* ---------------- 补卡 / 取消 ---------------- */
  console.log('\n[4] 补卡与取消的边界');
  const m1 = await call('checkin', { action: 'do', habitId: hid, date: yesterday });
  ok(m1.code === 0 && m1.data.date === yesterday, '补昨天的卡 -> 成功', m1.code);
  ok((m1.data.streak || 0) >= 1, '补昨天后 streak >= 1', m1.data);

  const m2 = await call('checkin', { action: 'do', habitId: hid, date: twoDaysAgo });
  ok(m2.code === 400, '补前天的卡 -> 400（只能补昨天）', m2.code);

  const m3 = await call('checkin', { action: 'cancel', habitId: hid, date: yesterday });
  ok(m3.code === 403, '取消昨天的打卡 -> 403（只能取消今天）', m3.code);

  const d0 = await call('habit', { action: 'detail', id: hid });
  ok(d0.data.yesterdayDone === true, '补过后 yesterdayDone = true，前端应隐藏补卡入口');

  // 补卡幂等现在由服务端兜底：前端 yesterdayDone 只是提示，不是约束。
  // 旧断言把「累加到 2」当成预期行为，等于把缺陷固化成了规格。
  const m4 = await call('checkin', { action: 'do', habitId: hid, date: yesterday });
  ok(m4.code === 400, '重复补卡被服务端拒绝（不再只靠前端入口挡）', m4.code);
  ok(/重复|已经打过/.test(m4.msg || ''), '错误文案说明是重复补卡', m4.msg);
  const hmY = await call('getHeatmap', { habitId: hid, days: 7 });
  ok(hmY.data.counts[yesterday] === 1,
    '拒绝后昨天的 count 仍是 1（没有被静默累加）', hmY.data.counts);

  /* ---------------- 打卡去重 / 取消不存在 ---------------- */
  console.log('\n[5] 打卡与取消的幂等');
  const future = await call('checkin', { action: 'do', habitId: hid, date: D.addDays(today, 1) });
  ok(future.code === 400, '给「未来」日期打卡 -> 400（服务端时基权威）', future.code);
  // 只断言 code 是恒真的：「只能补卡昨天」同样返回 400，抓不到新拦截
  ok(/未来/.test(future.msg || ''), '文案明确是未来日期', future.msg);
  const c1 = await call('checkin', { action: 'do', habitId: hid });
  ok(c1.code === 0 && c1.data.count === 1, '今天首次打卡 -> count 1', c1.data);
  const c2 = await call('checkin', { action: 'cancel', habitId: hid });
  ok(c2.code === 0, '取消成功', c2.code);
  const c3 = await call('checkin', { action: 'cancel', habitId: hid });
  ok(c3.code === 404, '重复取消 -> 404（不能被包成 code=0 的成功响应）', c3.code);

  const bad = await call('checkin', { action: 'wat', habitId: hid });
  ok(bad.code === 400, '未知 action -> 400', bad.code);

  /* ---------------- 写操作校验 ---------------- */
  console.log('\n[6] 写操作必须校验命中行数');
  const upd = await call('habit', { action: 'update', id: 'not_exist', name: 'x' });
  ok(upd.code === 404, '更新不存在的习惯 -> 404', upd.code);
  const arc = await call('habit', { action: 'archive', id: 'not_exist' });
  ok(arc.code === 404, '归档不存在的习惯 -> 404', arc.code);

  /* ---------------- 统计 / 热力图 ---------------- */
  console.log('\n[7] 统计与热力图');
  const hm = await call('getHeatmap', { habitId: hid, days: 365 });
  ok(hm.code === 0 && Array.isArray(hm.data.dates), '热力图返回日期数组');
  ok(hm.data.truncated === false, '热力图带 truncated 字段（与云端对齐）');

  const st = await call('getStats', { range: 28 });
  ok(st.code === 0 && st.data.truncated === false, '统计带 truncated 字段');
  ok(st.data.weekdaySeries.length === 7, '本周序列长度 7', st.data.weekdaySeries);

  /* ---------------- bulkWrite 操作符 ---------------- */
  console.log('\n[8] bulkWrite 只认标准操作符');
  // ⚠️ 这个用例会直接覆盖整个 habits 集合。必须测完还原，否则后面所有用例
  //    都在「零习惯」状态下跑（list 过滤 _openid / archived 后拿不到任何数据），
  //    表现为 getStats 走早退分支、断言拿到空数组 —— 而且完全看不出原因。
  const habitsBackup = storage.rawCollection('habits').map((h) => Object.assign({}, h));
  storage.setCollection('habits', [{ _id: 'a', streak: 9 }, { _id: 'b', streak: 3 }]);
  const bw = storage.collection('habits').bulkWrite([
    { updateOne: { filter: { _id: 'a' }, update: { data: { streak: 0 } } } }
  ]);
  ok(bw.stats.matched === 1 && bw.stats.modified === 1, 'updateOne 命中并修改 1 条', bw.stats);
  const after = storage.rawCollection('habits');
  ok(after.find((x) => x._id === 'a').streak === 0, '目标文档 streak 归零');
  ok(after.find((x) => x._id === 'b').streak === 3, '其他文档未被误伤');

  const bw2 = storage.collection('habits').bulkWrite([
    { resetStreak: { docId: 'b', data: { streak: 0 } } }
  ]);
  ok(bw2.stats.modified === 0,
    '自造操作符 resetStreak 不产生修改（云端同样不支持，避免"本地能过线上炸"）', bw2.stats);
  storage.setCollection('habits', habitsBackup);
  ok(storage.rawCollection('habits').length === habitsBackup.length
    && storage.rawCollection('habits').some((h) => h._openid),
  'bulkWrite 用例测完还原了真实 habits 集合（不污染后续用例）');

  /* ---------------- 时区校准 ---------------- */
  console.log('\n[9] 客户端时基校准（云端 Asia/Shanghai vs 设备本地时区）');
  ok(typeof D.setServerDate === 'function', 'dateUtil 暴露 setServerDate');
  ok(D.today() === D.format(new Date()), '未校准时 today() = 本地日期');
  D.setServerDate('2020-01-01');
  ok(D.today() === D.format(new Date()),
    '校准为历史日期时以本地为准（本地已翻篇）', D.today());
  D.setServerDate('2099-12-31');
  ok(D.today() === '2099-12-31', '校准为未来日期时采用服务端日期', D.today());
  D.setServerDate('非法值');
  ok(D.today() === '2099-12-31', '非法日期被忽略，不污染时基');
  D.setServerDate(D.format(new Date()));
  ok(D.today() === D.format(new Date()), '校准回本地日期后恢复一致');

  /* ---------------- 常量与实现合并 ---------------- */
  console.log('\n[10] 常量收敛与实现合并');
  const mockStreak = require(path.join(__dirname, 'streak.js'));
  ok(mockStreak === D, 'mock/streak.js 已转发到 utils/date.js（两份实现合并为一份）');
  const cfg = require(path.join(__dirname, '../../config/index.js'));
  ok(typeof cfg.FREE_HABIT_LIMIT === 'number' && cfg.FREE_HABIT_LIMIT > 0,
    'config 暴露 FREE_HABIT_LIMIT（前端唯一来源）', cfg.FREE_HABIT_LIMIT);
  ok(seeded.data.list.length <= cfg.FREE_HABIT_LIMIT,
    '种子习惯数不超过免费上限（不再出现 4/3）');

  /* ---------------- streak 计算 ---------------- */
  console.log('\n[11] streak 计算边界');
  ok(D.calcStreak([today, yesterday], { type: 'daily' }, today) === 2, '连续两天 -> 2');
  ok(D.calcStreak([yesterday], { type: 'daily' }, today) === 1, '今天没打但昨天打了 -> 1（不算断签）');
  ok(D.calcStreak([twoDaysAgo], { type: 'daily' }, today) === 0, '前天打了今天没打 -> 0');
  ok(D.calcStreak([], { type: 'daily' }, today) === 0, '无记录 -> 0');
  ok(D.isBroken('', today) === true && D.isBroken(yesterday, today) === false, 'isBroken 断签判定');

  /* ---------------- 自定义频次的 streak 语义（P1-C 回归） ----------------
   * 原先 isTargetDay(...) !== undefined 这种断言恒真，等于没测；
   * 下面全部断言具体数值。2026-03-09/11/13 是周一/三/五，03-15 是周日。 */
  const mwf = { type: 'custom', days: [1, 3, 5] };
  const MWF = ['2026-03-09', '2026-03-11', '2026-03-13'];
  ok(D.calcStreak(MWF, mwf, '2026-03-15') === 3, '周一三五全打卡，周日看 -> 3（非目标日跳过）',
    D.calcStreak(MWF, mwf, '2026-03-15'));
  ok(D.calcStreak(MWF, mwf, '2026-03-13') === 3, '周五当天看 -> 3',
    D.calcStreak(MWF, mwf, '2026-03-13'));
  ok(D.calcStreak(MWF, mwf, '2026-03-14') === 3, '周六看（今天非目标日）-> 3',
    D.calcStreak(MWF, mwf, '2026-03-14'));
  ok(D.calcStreak(['2026-03-13'], mwf, '2026-03-15') === 1, '只打周五 -> 1（周三漏了即断）',
    D.calcStreak(['2026-03-13'], mwf, '2026-03-15'));
  ok(D.isBroken('2026-03-13', '2026-03-15', mwf) === false, '周日：上次打周五，不算断签');
  ok(D.isBroken('2026-03-11', '2026-03-15', mwf) === true, '周日：上次打周三，已漏周五 -> 断签');
  ok(D.isBroken('2026-03-13', '2026-03-16', mwf) === false, '周一凌晨：上次打周五，不算断签');

  /* ---------------- 排期：日期类型 + 分区周配额 ----------------
   * 客户端实现必须与 cloudfunctions/common 同构，
   * `node tools/check-frequency-parity.js` 负责对拍；这里断言具体数值。 */
  console.log('\n[12] 排期模型（日期类型 / 分区配额）');
  const MON = '2026-03-02';
  const WED = '2026-03-04';
  const SAT = '2026-03-07';
  const SUN = '2026-03-08';

  ok(D.dayKind(SAT) === 'restday' && D.dayKind(WED) === 'workday', '日期类型划分正确');
  ok(D.weekStartOf(SUN) === MON, '周日所在周 = 03-02');

  const wdOnly = { type: 'daily', scope: 'workday' };
  const rdOnly = { type: 'daily', scope: 'restday' };
  ok(D.isTargetDay(wdOnly, SAT) === false, '仅工作日：周六不是适用日');
  ok(D.isTargetDay(rdOnly, WED) === false, '仅休息日：周三不是适用日');

  // 法定节假日 / 调休（2026-10 国庆周实测）
  ok(D.dayKind('2026-10-07') === 'restday', '国庆周三 → 休息日');
  ok(D.isTargetDay(wdOnly, '2026-10-07') === false, '仅工作日习惯：国庆周三不适用');
  ok(D.dayKind('2026-10-10') === 'workday', '调休补班周六 → 工作日');
  ok(D.isTargetDay(wdOnly, '2026-10-10') === true, '仅工作日习惯：调休周六适用');
  ok(D.quotaOf(wdOnly, '2026-09-28').workday === 3, '国庆周工作日池 = 3（非 5）');
  ok(D.dayKind('2026-10-14') === 'workday', '普通周三仍工作日（回归）');

  ok(D.quotaOf({ type: 'daily', scope: 'all' }, MON).all === 7, '每天：本周目标 7');
  ok(D.quotaOf(wdOnly, MON).workday === 5, '仅工作日：本周目标 5');
  ok(D.quotaOf(rdOnly, MON).restday === 2, '仅休息日：本周目标 2');

  const split = { type: 'weekly', scope: 'all', split: true, workdayTimes: 3, restdayTimes: 1 };
  const splitQ = D.quotaOf(split, MON);
  ok(splitQ.workday === 3 && splitQ.restday === 1, '分区配额 3 + 1', splitQ);

  const done3 = [MON, '2026-03-03', WED];
  ok(D.needCheckin(split, WED, done3) === false, '工作日配额已满 -> 周三不再要求打卡');
  ok(D.needCheckin(split, SAT, done3) === true, '休息日配额未动 -> 周六仍需打卡');
  ok(D.weekProgress(split, WED, done3).doneTotal === 3, '本周已完成 3');
  const overshoot = [MON, '2026-03-03', WED, '2026-03-05', '2026-03-06'];
  ok(D.weekProgress(split, '2026-03-06', overshoot).doneTotal === 3, '工作日打 5 次只计 3 次');

  const twoWeeks = [
    '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-07',
    '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-14'
  ];
  ok(D.calcStreak(twoWeeks, split, '2026-03-15') === 2, '连续两周达标 -> 2 周');
  ok(D.calcStreak(done3, split, SUN) === 0, '本周 3/4 未达标 -> 0 周');
  ok(D.streakUnit(split) === 'week', 'weekly 的 streak 单位是周');

  /* ---------------- 种子数据端到端 ---------------- */
  console.log('\n[13] 种子数据覆盖三种排期');
  const fitness = seeded.data.list.find((h) => h.name === '健身');
  const early = seeded.data.list.find((h) => h.name === '早起');
  ok(!!fitness && fitness.weekTotal === 4, '「健身」本周目标 = 3 + 1 = 4', fitness && fitness.weekTotal);
  ok(!!fitness && fitness.streakUnit === 'week', '「健身」连续单位是周');
  ok(!!early && early.targetToday === (D.isoWeekday(today) <= 5),
    '「早起」今天是否适用 = 今天是否为工作日', early && early.targetToday);

  /* 非适用日打卡必须被服务端拒绝（端上置灰只是提示，不是约束） */
  await call('habit', { action: 'archive', id: hid });
  const rd = await call('habit', {
    action: 'create', name: '仅休息日测试', frequency: { type: 'daily', scope: 'restday' }
  });
  const rdId = rd.data && rd.data.id;
  ok(!!rdId, '创建「仅休息日」习惯成功', rd.code);
  const weekend = D.isoWeekday(today) >= 6;
  const offday = await call('checkin', { action: 'do', habitId: rdId });
  ok(weekend ? offday.code === 0 : offday.code === 400,
    weekend ? '今天是休息日 -> 允许打卡' : '工作日给「仅休息日」习惯打卡 -> 400', offday.code);

  /* ---- 交集为空的组合不能造出「死习惯」 ----
   * 「仅休息日 + 周一三五」曾导致一周七天全不适用、本周目标恒为 0，
   * 习惯从此再也打不上卡，而界面上完全看不出原因。
   * ⚠️ 免费额度是 3，这里必须先腾位置：以前这个用例能创建成功，
   *    只是因为 [8] 把 habits 集合清空了，等于绕过了额度校验。 */
  const beforeDead = await call('habit', { action: 'list' });
  if (beforeDead.data.list.length >= 3) {
    await call('habit', { action: 'archive', id: beforeDead.data.list[0]._id });
  }
  const dead = await call('habit', {
    action: 'create',
    name: '死习惯测试',
    frequency: { type: 'custom', scope: 'restday', days: [1, 3, 5] }
  });
  const deadId = dead.data && dead.data.id;
  ok(!!deadId, '创建「仅休息日 + 周一三五」成功', dead.code);
  const deadDetail = await call('habit', { action: 'detail', id: deadId });
  const dh = deadDetail.data && deadDetail.data.habit;
  // 注意：周进度字段挂在响应顶层，不在 habit 里（与云端 habit.detail 一致）
  const dr = deadDetail.data || {};
  ok(!!dh && JSON.stringify(dh.frequency.days) === '[]',
    '越界星期被裁空（退化成该段内每一天）', dh && dh.frequency.days);
  ok(dr.weekTotal === 2, '本周目标 = 2（休息日两天），不是 0', dr.weekTotal);

  /* ---- 编辑：只传一个字段不能把其余字段重置成默认值 ----
   * sanitize() 会给没传的字段填默认值，若 update 直接用 event，
   * 一个「只改名」的调用会顺带把排期重置成每天、目标次数变 1、图标变 ✅。 */
  const renamed = await call('habit', { action: 'update', id: rdId, name: '仅休息日测试-改名' });
  ok(renamed.code === 0, '只改名成功', renamed.code);
  const rdAgain = await call('habit', { action: 'detail', id: rdId });
  const rh = rdAgain.data && rdAgain.data.habit;
  ok(!!rh && rh.name === '仅休息日测试-改名', 'name 已更新', rh && rh.name);
  ok(!!rh && rh.frequency.scope === 'restday',
    '只改名保留 scope=restday（未被重置成 all）', rh && rh.frequency.scope);
  ok(!!rh && rh.targetCount === 1, '只改名保留 targetCount', rh && rh.targetCount);

  await call('habit', { action: 'archive', id: rdId });
  await call('habit', { action: 'archive', id: deadId });

  /* ---- 统计区间：按自然周，每点口径一致（Mock 是当前实际运行路径） ---- */
  // 先给一个「每天都适用」的习惯打今天的卡，保证 weekRate > 0，
  // 否则「最后一点 = weekRate」会在两边都是 0 时变成恒真断言。
  const allList = await call('habit', { action: 'list' });
  const dailyHabit = (allList.data.list || []).find((h) => h.frequency && h.frequency.scope === 'all');
  if (dailyHabit) await call('checkin', { action: 'do', habitId: dailyHabit._id });

  const ws = D.weekStartOf(D.today());
  const s28 = (await call('getStats', { range: 28 })).data;
  ok(s28.rangeWeeks === 4, '近 4 周 = 4 个周桶', s28.rangeWeeks);
  ok(s28.rangeSeries.length === 4, 'rangeSeries 恰好 4 个点（不再是 2 个半周）', s28.rangeSeries.length);
  ok(s28.rangeUnit === 'week', 'rangeUnit=week', s28.rangeUnit);
  const expectLbl = [3, 2, 1, 0].map((i) => D.addDays(ws, -i * 7).slice(5));
  ok(JSON.stringify(s28.rangeLabels) === JSON.stringify(expectLbl),
    '4 个标签都是自然周周一', s28.rangeLabels);
  ok(s28.weekRate > 0, '本周完成率非 0（排除恒真断言）', s28.weekRate);
  ok(s28.rangeSeries[3] === s28.weekRate,
    '最后一个点 = weekRate（本周口径一致）', [s28.rangeSeries[3], s28.weekRate]);
  ok((await call('getStats', { range: 56 })).data.rangeSeries.length === 8, '近 8 周 = 8 个点');
  ok((await call('getStats', { range: 7 })).data.rangeSeries.length === 4, '非法 range 回落默认 4 周');

  /* ---- 热力图必须返回每日次数 ----
   * checkins 主键是 habitId_date，同一天只有一条记录、次数在 count 字段。
   * 只返回 dates 时组件算出的 count 恒为 1，365 个格子全是同一个颜色。 */
  const hm2 = await call('getHeatmap', { days: 365 });
  ok(hm2.code === 0 && !!hm2.data.counts, 'getHeatmap 返回 counts');
  ok(new Set(hm2.data.dates).size === hm2.data.dates.length, 'dates 已去重', hm2.data.dates.length);
  ok(Object.keys(hm2.data.counts).some((d) => hm2.data.counts[d] > 1),
    '存在多次打卡的日期（色阶有层次）');

  /* ---------------- 客户端时基裁决 ----------------
   * 设备时间被调快 / 时区远超上海时，旧实现无条件采用本地日期，
   * 打卡落到云端「未来」被 400 拒绝，界面上只表现为「按钮点了没反应」。
   * 断言写具体日期，不用 typeof / 长度这类恒真断言。 */
  console.log('\n[14] 客户端时基：服务端是权威');
  ok(D.resolveToday('2026-06-15', '2026-06-15', true) === '2026-06-15', '同一天不变');
  ok(D.resolveToday('2026-06-16', '2026-06-15', true) === '2026-06-16', '跨零点允许前进 1 天');
  ok(D.resolveToday('2026-06-18', '2026-06-15', true) === '2026-06-15', '设备时间调快 3 天 -> 钉回服务端');
  ok(D.resolveToday('2026-06-14', '2026-06-15', true) === '2026-06-15', '设备时间调慢不许倒退');
  ok(D.resolveToday('2026-06-18', '', true) === '2026-06-18', '没有服务端日期时回落本地');
  ok(D.resolveToday('2026-06-18', '2026-06-15', false) === '2026-06-18', '服务端日期过期后回落本地');

  /* ---------------- 归档恢复（自带场景，不依赖前面用例的残留状态） ---------------- */
  console.log('\n[15] 归档恢复');
  const arcA = await call('habit', { action: 'list', archived: true });
  ok(arcA.code === 0 && arcA.data.archived === true, '归档列表接口可用', arcA.code);
  ok(arcA.data.list.length > 0, '归档列表非空', arcA.data.list.length);
  ok(arcA.data.list.every((h) => h.archived === true), '归档列表不含活跃习惯');
  const targetId = arcA.data.list[0]._id;

  const actA = await call('habit', { action: 'list' });
  ok(actA.data.list.every((h) => h._id !== targetId), '归档习惯不出现在活跃列表');

  const badR = await call('habit', { action: 'restore', id: 'not_exist' });
  ok(badR.code === 404, '恢复不存在的归档习惯 -> 404', badR.code);

  // 先把活跃习惯补到免费上限，才能稳定验证「恢复必须过额度校验」
  for (let i = 0; i < 10; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const c = await call('habit', { action: 'create', name: `占额度${i}` });
    if (c.code === 429) break;
  }
  const quotaR = await call('habit', { action: 'restore', id: targetId });
  ok(quotaR.code === 429, '免费额度已满时恢复被 429 拦截', quotaR.code);

  // 归档一个活跃习惯腾出额度，再恢复
  const victimId = (await call('habit', { action: 'list' })).data.list[0]._id;
  await call('habit', { action: 'archive', id: victimId });
  const okR = await call('habit', { action: 'restore', id: targetId });
  ok(okR.code === 0, '腾出额度后恢复成功', okR.code);

  const arcB = await call('habit', { action: 'list', archived: true });
  ok(!arcB.data.list.some((h) => h._id === targetId), 'target 已从归档列表移除');
  ok(arcB.data.list.some((h) => h._id === victimId), 'victim 进入归档列表');
  const actB = await call('habit', { action: 'list' });
  ok(actB.data.list.some((h) => h._id === targetId), 'target 回到活跃列表');
  ok(!actB.data.list.some((h) => h._id === victimId), 'victim 已从活跃列表移除');

  const dupR = await call('habit', { action: 'restore', id: targetId });
  ok(dupR.code === 404, '重复恢复 -> 404（活跃习惯不可再恢复）', dupR.code);
}

run().then(() => {
  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  if (failed) {
    console.log('失败项：');
    failures.forEach((f) => console.log(`  - ${f}`));
    process.exit(1);
  }
  process.exit(0);
}).catch((e) => {
  console.error('\n自检执行异常：', e);
  process.exit(1);
});
