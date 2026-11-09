/**
 * 双实现对拍：cloudfunctions/common 与 miniprogram/utils/date.js
 *
 * 为什么需要它：
 *   两套实现各自跑自己的用例，永远只能证明「自己和自己一致」。
 *   同一份逻辑在两处独立维护，漂移是必然的（P1-A / P1-C 都是这么来的）。
 *   这里把**同一批输入**同时喂给两份实现，直接比对输出。
 *
 * 覆盖：isTargetDay / quotaOf / weekProgress / needCheckin /
 *       calcStreak / weekBudget(range) / dayKind / weekStartOf
 *
 * 用法：
 *   node tools/check-frequency-parity.js
 *   退出码 0 = 一致；1 = 存在差异（会打印首个差异点）
 */

/* eslint-disable no-console */

const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');

/* ---- 用内存替身顶掉 wx-server-sdk，否则 common 无法在 Node 里加载 ---- */
const fakeSdk = {
  DYNAMIC_CURRENT_ENV: 'DYNAMIC_CURRENT_ENV',
  init() {},
  database() { return { command: {}, collection() { return {}; } }; },
  getWXContext() { return {}; }
};
const originalLoad = Module._load;
Module._load = function patched(request, parent, isMain) {
  if (request === 'wx-server-sdk') return fakeSdk;
  return originalLoad.call(this, request, parent, isMain);
};

const cloud = require(path.join(ROOT, 'cloudfunctions/common/index.js'));
const client = require(path.join(ROOT, 'miniprogram/utils/date.js'));

Module._load = originalLoad;

/* ------------------------------------------------------------------ *
 * 用例矩阵
 * ------------------------------------------------------------------ */

const FREQS = [
  { label: 'daily/all', f: { type: 'daily', scope: 'all' } },
  { label: 'daily/workday', f: { type: 'daily', scope: 'workday' } },
  { label: 'daily/restday', f: { type: 'daily', scope: 'restday' } },
  { label: 'custom[1,3,5]/all', f: { type: 'custom', scope: 'all', days: [1, 3, 5] } },
  { label: 'custom[6,7]/restday', f: { type: 'custom', scope: 'restday', days: [6, 7] } },
  { label: 'custom[1,2,3]/workday', f: { type: 'custom', scope: 'workday', days: [1, 2, 3] } },
  // 交集为空的组合：裁剪后 days=[] 必须退化成「该段内每一天」，
  // 两侧若对裁剪规则理解不同，这里会立刻暴露成 weekProgress 不一致
  { label: 'custom[1,3,5]/restday 交集空', f: { type: 'custom', scope: 'restday', days: [1, 3, 5] } },
  { label: 'custom[1,3,6]/workday 部分越界', f: { type: 'custom', scope: 'workday', days: [1, 3, 6] } },
  { label: 'weekly/all/times3', f: { type: 'weekly', scope: 'all', times: 3 } },
  { label: 'weekly/all/split3-1', f: { type: 'weekly', scope: 'all', split: true, workdayTimes: 3, restdayTimes: 1 } },
  { label: 'weekly/workday/2', f: { type: 'weekly', scope: 'workday', workdayTimes: 2 } },
  { label: 'weekly/restday/1', f: { type: 'weekly', scope: 'restday', restdayTimes: 1 } },
  { label: 'weekly/all/times1', f: { type: 'weekly', scope: 'all', times: 1 } },
  { label: 'legacy weekly times4', f: { type: 'weekly', times: 4 } },
  { label: 'legacy weekly no-times', f: { type: 'weekly' } },
  { label: 'normalize 越界值', f: { type: 'weekly', scope: 'all', split: true, workdayTimes: 99, restdayTimes: -3 } }
];

// 2026-03-02 是周一，往后 21 天正好三整周
const START = '2026-03-02';
const DAYS = Array.from({ length: 21 }, (_, i) => client.addDays(START, i));

// 固定的打卡样本：故意造出「有的池达标、有的没达标」的形态
const SAMPLE = new Set(
  DAYS.filter((d, i) => i % 2 === 0 || i === 5 || i === 12)
);

let checks = 0;
const diffs = [];

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function cmp(label, actual, expected) {
  checks += 1;
  if (!same(actual, expected)) diffs.push({ label, a: actual, b: expected });
}

/* ------------------------------------------------------------------ *
 * 逐项对拍
 * ------------------------------------------------------------------ */

FREQS.forEach(({ label, f }) => {
  // 归一化结果必须完全一致（字段顺序也一致，便于直接比对）
  cmp(`${label} normalizeFrequency`, client.normalizeFrequency(f), cloud.normalizeFrequency(f));

  DAYS.forEach((d) => {
    cmp(`${label} ${d} isTargetDay`, client.isTargetDay(f, d), cloud.isTargetDay(f, d));
    cmp(`${label} ${d} segmentOf`, client.segmentOf(f, d), cloud.segmentOf(f, d));
    cmp(`${label} ${d} needCheckin`, client.needCheckin(f, d, SAMPLE), cloud.needCheckin(f, d, SAMPLE));
    cmp(`${label} ${d} weekProgress`,
      client.weekProgress(f, d, SAMPLE), cloud.weekProgress(f, d, SAMPLE));
  });

  ['2026-03-02', '2026-03-09', '2026-03-16'].forEach((w) => {
    cmp(`${label} ${w} quotaOf`, client.quotaOf(f, w), cloud.quotaOf(f, w));
    cmp(`${label} ${w} weekBudget`, client.weekBudget(f, w, SAMPLE), cloud.weekBudget(f, w, SAMPLE));
    // 统计页会用 range 裁剪首尾周
    cmp(`${label} ${w} weekBudget(range)`,
      client.weekBudget(f, w, SAMPLE, { from: '2026-03-04', to: '2026-03-15' }),
      cloud.weekBudget(f, w, SAMPLE, { from: '2026-03-04', to: '2026-03-15' }));
  });

  DAYS.forEach((d) => {
    cmp(`${label} ${d} calcStreak`,
      client.calcStreak([...SAMPLE], f, d), cloud.calcStreak([...SAMPLE], f, d));
  });

  cmp(`${label} streakUnit`, client.streakUnit(f), cloud.streakUnit(f));
});

// 日期基础函数
DAYS.forEach((d) => {
  cmp(`${d} dayKind`, client.dayKind(d), cloud.dayKind(d));
  cmp(`${d} weekStartOf`, client.weekStartOf(d), cloud.weekStartOf(d));
  cmp(`${d} isoWeekday`, client.isoWeekday(d), cloud.isoWeekday(d));
});

/* ------------------------------------------------------------------ *
 * 结果
 * ------------------------------------------------------------------ */

console.log(`对拍用例：${checks} 项（${FREQS.length} 种频次 × ${DAYS.length} 天）`);

if (!diffs.length) {
  console.log('✓ 两份实现输出完全一致');
  process.exit(0);
}

console.log(`✗ 发现 ${diffs.length} 处差异，列出前 10 处：`);
diffs.slice(0, 10).forEach((d) => {
  console.log(`\n  [${d.label}]`);
  console.log(`    client: ${JSON.stringify(d.a)}`);
  console.log(`    cloud : ${JSON.stringify(d.b)}`);
});
process.exit(1);
