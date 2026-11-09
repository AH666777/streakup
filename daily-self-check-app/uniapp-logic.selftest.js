/**
 * 逻辑层离线自测（无需HBuilderX / 无需浏览器）
 *
 * 目的：迁移后最容易坏的是「日期差一天」这类逻辑，且这类bug在界面上
 * 看不出来（数字仍然像模像样）。所以把核心逻辑抽出来做纯函数验证。
 *
 * 运行：node uniapp-logic.selftest.js
 *
 * 原理：用最小桩函数替换 uni.* 与 require缓存，让逻辑层能在 Node 里跑。
 * 注：utils 目录已迁移为 ES Module（配合 uni-app Vue3 / Vite 编译），
 *     因此本脚本通过动态 import() 加载被测模块（取 .default 导出）。
 */

// ---------- 桩：模拟 uni Storage ----------
const mem = {};
global.uni = {
  getStorageSync: (k) => (k in mem ? mem[k] : ''),
  setStorageSync: (k, v) => { mem[k] = typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v; },
  removeStorageSync: (k) => { delete mem[k]; },
  getStorageInfoSync: () => ({ keys: Object.keys(mem) })
};

let pass = 0;
let fail = 0;
function eq(actual, expected, name) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`}`);
}

(async () => {
  /* ---------- 加载被测模块（ESM，取 default 导出） ---------- */
  const D = (await import('./utils/mock/streak.js')).default;
  const mockdb = (await import('./utils/mock/storage.js')).default;

  /* ---------- 测试 1：日期工具（零改动平移，必须与原生版一致） ---------- */

  eq(D.addDays('2026-03-15', 1), '2026-03-16', 'addDays 正向');
  eq(D.addDays('2026-03-15', -1), '2026-03-14', 'addDays 负向');
  eq(D.addDays('2026-02-28', 1), '2026-03-01', 'addDays 跨月');
  eq(D.addDays('2028-02-28', 1), '2028-02-29', 'addDays 闰年');
  eq(D.addDays('2026-12-31', 1), '2027-01-01', 'addDays 跨年');
  eq(D.parse('bad'), null, 'parseDate 非法输入');

  const T = '2026-03-15';
  const daily = { type: 'daily' };
  eq(D.isTargetDay(daily, T), true, 'daily 每天都算');
  eq(D.isTargetDay({ type: 'custom', days: [1] }, T), false, 'custom 排除周日');
  eq(D.isTargetDay({ type: 'custom', days: [7] }, T), true, 'custom 命中周日');
  eq(D.calcStreak([], daily, T), 0, 'streak 无记录 = 0');
  eq(D.calcStreak([T, '2026-03-14', '2026-03-13'], daily, T), 3, 'streak 连续三天 = 3');
  eq(D.calcStreak(['2026-03-14', '2026-03-13'], daily, T), 2, '今天未打卡但昨天连续 = 2（不误断）');
  eq(D.calcStreak(['2026-03-13'], daily, T), 0, '昨天今天都没打卡 = 0');
  eq(D.calcStreak(['2026-03-13', T, '2026-03-14'], daily, T), 3, 'streak 乱序输入 = 3');
  eq(D.calcStreak(['2026-03-14', '2026-03-13', '2026-03-12'], daily, T), 3, '补卡昨天可续上');
  eq(D.isBroken(T, T), false, '今天打过，不断');
  eq(D.isBroken('2026-03-14', T), false, '昨天打过，不断');
  eq(D.isBroken('2026-03-13', T), true, '前天打的，断');
  eq(D.isBroken('', T), true, '从未打过，断');
  eq(D.calcStreak(Array.from({ length: 400 }, (_, i) => D.addDays(T, -i)), daily, T), 365, 'streak 回溯上限 365');

  /* ---------- 测试 2：Mock 数据库查询语义 ---------- */

  mockdb.reset();
  const hab = mockdb.rawCollection('habits');
  hab.push(
    { _id: 'h1', _openid: 'u1', name: '早起', archived: false, sort: 200, streak: 5 },
    { _id: 'h2', _openid: 'u1', name: '阅读', archived: false, sort: 100, streak: 3 },
    { _id: 'h3', _openid: 'u1', name: '旧的', archived: true, sort: 50, streak: 0 },
    { _id: 'h4', _openid: 'u2', name: '别人的', archived: false, sort: 10, streak: 9 }
  );
  mockdb.save();

  const q = () => mockdb.collection('habits').where({ _openid: 'u1', archived: false }).orderBy('sort', 'asc');
  eq(q().get().data.map((h) => h.name), ['阅读', '早起'], 'where + orderBy 组合查询');
  eq(mockdb.collection('habits').where({ _openid: 'u1' }).count().total, 3, 'count 统计');
  // 数据：sort 分别是 200 / 100 / 50 / 10
  eq(mockdb.collection('habits').where({ sort: mockdb.cmd.gte(100) }).count().total, 2, 'cmd.gte 范围查询（sort>=100 → 200,100）');
  eq(mockdb.collection('habits').where({ _id: mockdb.cmd.in(['h1', 'h3']) }).count().total, 2, 'cmd.in 查询');
  eq(mockdb.collection('habits').where({ archived: mockdb.cmd.neq(true) }).count().total, 3, 'cmd.neq 查询');
  eq(q().limit(1).get().data.map((h) => h._id), ['h2'], 'limit 生效');
  // 全量 sort 升序为 h4(10) / h3(50) / h2(100) / h1(200)
  eq(mockdb.collection('habits').orderBy('sort', 'asc').skip(1).limit(2).get().data.map((h) => h._id), ['h3', 'h2'], 'skip + limit 分页');

  mockdb.collection('habits').doc('h1').update({ data: { streak: 99 } });
  eq(mockdb.collection('habits').doc('h1').get().data.streak, 99, 'doc.update 生效');
  mockdb.collection('habits').doc('h1').remove();
  eq(mockdb.collection('habits').where({ _id: 'h1' }).count().total, 0, 'doc.remove 生效');

  /* ---------- 测试 3：事务回滚 ---------- */
  let caught = null;
  try {
    await mockdb.runTransaction(async (tx) => {
      tx.collection('habits').doc('h2').update({ data: { streak: 555 } });
      mockdb.save();
      throw new Error('模拟事务内失败');
    });
  } catch (e) { caught = e.message; }
  eq(caught, '模拟事务内失败', '事务失败会抛出');
  eq(mockdb.collection('habits').doc('h2').get().data.streak, 3, '事务失败后数据已回滚（streak 恢复为 3）');

  /* ---------- 测试 4：Mock 适配器完整链路 ---------- */
  mockdb.reset();

  // 强制走 Mock 实现，不读 config.USE_MOCK。
  // 原因：这套测试的价值就在于「随时能跑」，若受配置开关影响，
  // 一旦把 USE_MOCK 切成 false（切到真实云端）测试就全崩，
  // 而那时恰恰最需要测试来兜底。测试环境必须自封闭。
  const adapter = (await import('./utils/adapter/index.js')).default;
  adapter.__forceMockForTest();

  const listRes = await adapter.callFunction({ name: 'habit', data: { action: 'list' } });
  eq(listRes.result.code, 0, '适配器：habit/list 返回成功');
  const list = listRes.result.data.list;
  eq(list.length, 4, '适配器：种子生成 4 个习惯');
  const byName = (n) => list.find((h) => h.name === n);

  // 种子数据的 streak 必须 > 0（证明「由记录反算」生效）
  eq(byName('早起').streak > 0, true, `适配器：早起 streak=${byName('早起').streak} > 0（由记录反算）`);
  eq(byName('早起').maxStreak >= byName('早起').streak, true, '适配器：maxStreak >= streak');
  eq(byName('早起').totalCount > 300, true, `适配器：早起累计 ${byName('早起').totalCount} 次（约一年 85%）`);
  // 不同坚持率 → streak 应有差异，图表才有起伏
  eq(byName('早起').streak > byName('健身').streak, true,
    `适配器：早起(${byName('早起').streak}) streak > 健身(${byName('健身').streak})，坚持率差异生效`);

  // 打卡
  const before = byName('早起').streak;
  const ci = await adapter.callFunction({ name: 'checkin', data: { action: 'do', habitId: byName('早起')._id } });
  eq(ci.result.code, 0, '适配器：打卡成功');
  eq(ci.result.data.streak >= before, true, `适配器：打卡后 streak ${before} → ${ci.result.data.streak}`);

  // 防重复：同一天再打一次 count 应累加而不是新增记录
  const again = await adapter.callFunction({ name: 'checkin', data: { action: 'do', habitId: byName('早起')._id, count: 1 } });
  eq(again.result.data.count, ci.result.data.count + 1,
    `适配器：同日重复打卡 count 累加 ${ci.result.data.count} → ${again.result.data.count}（_id 去重生效）`);
  eq(mockdb.rawCollection('checkins').filter((c) => c.habitId === byName('早起')._id && c.date === D.today()).length, 1,
    '适配器：同一天仍只有 1 条记录（未产生重复文档）');

  // 补卡只允许昨天
  const future = await adapter.callFunction({ name: 'checkin', data: { action: 'do', habitId: byName('早起')._id, date: '2026-01-01' } });
  eq(future.result.code, 400, '适配器：补卡非昨天被拒绝');

  // 取消
  const cancel = await adapter.callFunction({ name: 'checkin', data: { action: 'cancel', habitId: byName('早起')._id } });
  eq(cancel.result.code, 0, '适配器：取消打卡成功');
  eq(cancel.result.data.count, 0, '适配器：取消后 count 归零');

  // 免费额度拦截
  const createFail = await adapter.callFunction({
    name: 'habit',
    data: { action: 'create', name: '第5个习惯', frequency: { type: 'daily' }, targetCount: 1 }
  });
  eq(createFail.result.code, 429, '适配器：超过 3 个习惯被拦截（免费额度）');

  // 热力图
  const hm = await adapter.callFunction({ name: 'getHeatmap', data: { habitId: byName('早起')._id, days: 365 } });
  eq(hm.result.code, 0, '适配器：热力图返回成功');
  eq(hm.result.data.dates.length > 250, true, `适配器：热力图返回 ${hm.result.data.dates.length} 天记录`);

  // 统计
  const st = await adapter.callFunction({ name: 'getStats', data: { range: 7 } });
  eq(st.result.code, 0, '适配器：统计返回成功');
  eq(st.result.data.totalHabits, 4, '适配器：统计习惯数 = 4');
  eq(st.result.data.weekdaySeries.length, 7, '适配器：本周每日数组长度 7');
  eq(st.result.data.topHabits.length, 4, '适配器：排行榜有 4 项');

  // VIP
  const vip = await adapter.callFunction({ name: 'checkVip', data: {} });
  eq(vip.result.data.isVip, false, '适配器：默认非会员');
  eq(vip.result.data.freeLimit, 3, '适配器：免费额度 = 3');

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  process.exit(fail ? 1 : 0);
})();
