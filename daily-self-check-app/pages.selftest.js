/**
 * 页面逻辑离线测试
 *
 * 目的：Vue 页面无法在 Node 里直接跑，但页面里的**业务计算逻辑**
 * （进度环百分比、柱状图高度、频次文案、表格校验）可以抽出来验证。
 * 这些算错会导致界面显示错误数字，且不会崩溃，很难靠肉眼发现。
 *
 * 运行：node pages.selftest.js
 *
 * 注：utils 目录已迁移为 ES Module（配合 uni-app Vue3 / Vite 编译），
 *     因此本脚本通过动态 import() 加载被测模块（取 .default 导出）。
 */

// ----------桩：模拟 uni 全局 API ----------
const calls = [];
global.uni = {
  getStorageSync: (k) => ({ 'streakup:mockseed': 1 }[k] || ''),
  setStorageSync: (k, v) => calls.push(['set', k, v]),
  removeStorageSync: () => {},
  getStorageInfoSync: () => ({ keys: [] }),
  showToast: (o) => calls.push(['toast', o.title]),
  showModal: () => {},
  vibrateShort: () => {}
};

let pass = 0;
let fail = 0;
function eq(a, b, name) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`}`);
}

(async () => {
  /* ---------- 加载被测模块（ESM，取 default 导出） ---------- */
  const mockdb = (await import('./utils/mock/storage.js')).default;
  const adapter = (await import('./utils/adapter/index.js')).default;
  // 强制走 Mock：页面逻辑要能在任何USE_MOCK 取值下复现，
  // 否则一切到云端模式这套测试就报 uniCloud is not defined 而失效。
  adapter.__forceMockForTest();
  const api = (await import('./utils/api.js')).default;
  const dateUtil = (await import('./utils/date.js')).default;

  /* ---------- 首页：进度环与统计条 ---------- */
  const listRes = await api.listHabits();
  const list = listRes.list;

  // 复刻 index.vue 的 recalc 逻辑
  const doneCount = list.filter((h) => h.todayDone).length;
  const needCount = list.filter((h) => h.needCheckin).length || 1;
  const percent = Math.round((doneCount / needCount) * 100);
  const total = list.reduce((s, h) => s + (h.totalCount || 0), 0);
  const best = list.reduce((m, h) => Math.max(m, h.maxStreak || 0), 0);

  eq(list.length, 4, '首页：渲染 4 个习惯卡片');
  eq(percent >= 0 && percent <= 100, true, `首页：进度环百分比 ${percent}% 在有效区间`);
  eq(typeof total, 'number', `首页：累计打卡 ${total} 是数字`);
  eq(best > 0, true, `首页：最长连续 ${best} 天 > 0`);
  eq(list.every((h) => h.needCheckin === true || h.needCheckin === false), true, '首页：needCheckin 都是布尔值');

  // freqText 文案（index.vue 与 habit-detail.vue 共用）
  function freqText(f) {
    if (!f) return '';
    if (f.type === 'weekly') return `每周 ${f.times} 次`;
    if (f.type === 'custom') {
      const names = ['一', '二', '三', '四', '五', '六', '日'];
      return `每周 ${(f.days || []).map((d) => names[d - 1]).join('、')}`;
    }
    return '每天';
  }
  eq(freqText({ type: 'daily' }), '每天', 'freqText：每天');
  eq(freqText({ type: 'weekly', times: 3 }), '每周 3 次', 'freqText：每周 N 次');
  eq(freqText({ type: 'custom', days: [1, 3, 5] }), '每周 一、三、五', 'freqText：自定义星期');

  // 习惯编辑页：星期选择逻辑
  function toggleWeekday(days, day) {
    return days.indexOf(day) > -1 ? days.filter((d) => d !== day) : days.concat([day]).sort();
  }
  eq(toggleWeekday([], 3), [3], '编辑页：首次选择星期');
  eq(toggleWeekday([1, 3], 5), [1, 3, 5], '编辑页：追加星期并排序');
  eq(toggleWeekday([1, 3, 5], 3), [1, 5], '编辑页：再次点击取消星期');

  // 编辑页：目标次数边界（云函数会 clamp，这里验证输入解析）
  eq(Math.min(Math.max(parseInt('0', 10) || 1, 1), 99), 1, '编辑页：目标次数 0 被兜底为 1');
  eq(Math.min(Math.max(parseInt('999', 10) || 1, 1), 99), 99, '编辑页：目标次数 999 被限为 99');

  /* ---------- 统计页：柱状图高度 ---------- */
  const st = await api.stats(7);
  const max = Math.max.apply(null, st.weekdaySeries.concat([1]));
  const heights = st.weekdaySeries.map((v) => Math.max(Math.round((v / max) * 100), v > 0 ? 8 : 2));
  eq(heights.length, 7, '统计页：柱状图 7 根柱子');
  eq(heights.every((h) => h >= 0 && h <= 100), true, `统计页：柱高 ${heights.join('/')}% 均在 0-100`);
  eq(Math.max.apply(null, heights), 100, '统计页：最高柱子为 100%');
  eq(heights[st.weekdaySeries.findIndex((v) => v === max)], 100, '统计页：最大值对应 100% 高度');

  // 今日索引：周一=0 ... 周日=6
  const jsDay = dateUtil.weekday(dateUtil.today());
  const todayIndex = (jsDay === 0 ? 7 : jsDay) - 1;
  eq(todayIndex >= 0 && todayIndex <= 6, true, `统计页：今日索引 ${todayIndex}（周${dateUtil.WEEK_LABELS[jsDay]}）合法`);

  // 趋势折线数据（≤8 个点，Canvas 坐标不应越界）
  const st56 = await api.stats(56);
  eq(st56.rangeSeries.length, 8, '统计页：56 天 = 8 周趋势点');
  eq(st56.rangeSeries.every((v) => v >= 0 && v <= 100), true, '统计页：趋势值都在 0-100');

  /* ---------- 详情页：补卡可用性 ---------- */
  const yesterday = dateUtil.addDays(dateUtil.today(), -1);
  eq(dateUtil.diffDays(yesterday, dateUtil.today()), -1, '详情页：昨天 = 今天-1 天');
  eq(dateUtil.format(dateUtil.parse(yesterday)), yesterday, '详情页：昨天日期字符串可往返');

  /* ---------- 打卡后的局部更新一致性 ---------- */
  const habit = list[0];
  const before = { count: habit.todayCount, total: habit.totalCount, streak: habit.streak };
  const ci = await api.checkin(habit._id, { count: 1 });
  eq(ci.count, before.count + 1, `详情页：打卡后 count ${before.count} → ${ci.count}`);
  const afterList = (await api.listHabits()).list;
  const updated = afterList.find((h) => h._id === habit._id);
  eq(updated.todayCount, ci.count, '首页：重新拉取后 count 与打卡返回一致（无重复文档）');
  eq(updated.streak, ci.streak, '首页：重新拉取后 streak 一致');

  /* ---------- 打卡：多次数习惯的 done 判定 ---------- */
  const water = list.find((h) => h.name === '喝水');
  eq(water.targetCount, 8, '详情页：喝水目标次数为 8');
  eq(water.todayDone === (water.todayCount >= 8), true,
    `详情页：喝水 done 判定正确 (${water.todayCount}/8)`);

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  process.exit(fail ? 1 : 0);
})();
