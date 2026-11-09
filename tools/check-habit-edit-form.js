#!/usr/bin/env node
/**
 * 编辑页表单行为测试（Node 环境运行）
 *
 * 用法：
 *   node tools/check-habit-edit-form.js
 *
 * 存在的意义：
 *   排期规则在 common 与 utils/date.js 里有单测，但「用户点分段控件时表单怎么变」
 *   这层编排逻辑一直没人执行过 —— 它既不是纯函数（依赖 setData 的路径写入），
 *   也没法在无 GUI 环境里点。而这里恰好藏着最容易出事的地方：
 *
 *   「仅休息日 + 周一三五」交集为空 → 一周七天全不适用 → 本周目标恒为 0，
 *   习惯从此打不上卡，界面上却只表现为「按钮点不动」，看不出任何原因。
 *
 * 做法：用 Page / wx 替身加载真实页面文件，直接调用事件处理器，
 *       断言 setData 之后 data 的具体数值（不是「有没有变化」这种恒真断言）。
 */

const path = require('path');
const ROOT = path.resolve('miniprogram');

// --- 小程序全局替身 ---
const store = {};
const toasts = [];
let page = null;
global.wx = {
  getStorageSync: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : ''),
  setStorageSync: (k, v) => { store[k] = v; },
  removeStorageSync: (k) => { delete store[k]; },
  getSystemInfoSync: () => ({ theme: 'light', platform: 'devtools' }),
  setNavigationBarTitle: () => {},
  showToast: (o) => toasts.push(o.title),
  showModal: () => {}, navigateBack: () => {}, redirectTo: () => {},
  cloud: { callFunction: () => Promise.reject(new Error('mock 未启用')), init: () => {} }
};
global.getApp = () => ({ themeClass: () => '', globalData: {} });
global.getCurrentPages = () => [];

// 真正的 setData：支持 'a.b.c' 路径写回，否则测不出 onScope 的行为
function applyPath(obj, keyPath, value) {
  const parts = keyPath.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (cur[parts[i]] == null) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

global.Page = (def) => {
  const ctx = Object.assign({}, def);
  ctx.data = JSON.parse(JSON.stringify(def.data));
  ctx.setData = function (patch) {
    Object.keys(patch).forEach((k) => applyPath(this.data, k, patch[k]));
  };
  page = ctx;
};

require(path.join(ROOT, 'pages/habit-edit/habit-edit.js'));

function reset() {
  page.data.form.frequency = {
    type: 'custom', scope: 'all', times: 3, split: false,
    workdayTimes: 3, restdayTimes: 1, days: [1, 3, 5]
  };
  page.updatePreview();
}
const scope = (s) => page.onScope({ currentTarget: { dataset: { scope: s } } });
const tapDay = (d) => page.onWeekday({ currentTarget: { dataset: { day: d } } });

let pass = 0; let fail = 0;
function eq(a, e, name) {
  const ok = JSON.stringify(a) === JSON.stringify(e);
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  期望 ${JSON.stringify(e)}，实际 ${JSON.stringify(a)}`}`);
  if (ok) pass += 1; else fail += 1;
}

// 1) 切到「仅休息日」：周一三五必须被裁掉，且落回休息日
reset();
scope('restday');
eq(page.data.form.frequency.days, [6, 7], '切到仅休息日 -> 星期落回 [6,7]');
eq(page.data.form.frequency.times, 2, '切到仅休息日 -> 配额夹到 2');
eq(page.data.allowedDays, [6, 7], 'allowedDays 同步为 [6,7]');

// 2) 切到「仅工作日」：已选的六日被裁掉，落回 1..5
page.data.form.frequency.days = [6, 7];
scope('workday');
eq(page.data.form.frequency.days, [1, 2, 3, 4, 5], '切到仅工作日 -> 星期落回 [1..5]');

// 3) 部分越界保留合法部分
page.data.form.frequency.days = [1, 3, 6];
scope('workday');
eq(page.data.form.frequency.days, [1, 3], '切到仅工作日 -> 保留 [1,3]，裁掉周六');

// 4) 点灰掉的星期无效
page.data.form.frequency.days = [1, 2];
tapDay(7);
eq(page.data.form.frequency.days, [1, 2], '仅工作日时点周日 -> 不生效');
tapDay(3);
eq(page.data.form.frequency.days, [1, 2, 3], '仅工作日时点周三 -> 生效');

// 5) 回到「每天」：全部星期可点
scope('all');
eq(page.data.allowedDays, [1, 2, 3, 4, 5, 6, 7], '切到每天 -> 全部星期可选');
tapDay(7);
eq(page.data.form.frequency.days, [1, 2, 3, 7], '每天时点周日 -> 生效');

// 6) validate 拦住「所选星期全在适用范围外」
page.data.form.name = '测试';
page.data.form.frequency = { type: 'custom', scope: 'restday', times: 2, split: false, workdayTimes: 3, restdayTimes: 1, days: [1, 3] };
toasts.length = 0;
eq(page.validate(), false, 'validate 拦住交集为空的提交');
eq(toasts, ['所选星期都不在适用范围内'], 'toast 文案正确');

// 7) 正常数据放行
page.data.form.frequency.days = [6, 7];
eq(page.validate(), true, 'validate 放行合法数据');

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
