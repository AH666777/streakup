#!/usr/bin/env node
/**
 * UI 行为测试（Node 环境运行，不需要 GUI / 开发者工具）
 *
 * 用法：
 *   node tools/check-ui-behaviors.js
 *
 * 存在的意义：
 *   这一层的修复既不是纯函数、也不是云端逻辑，前面那批自检全碰不到：
 *     · Canvas 2D 读不到 CSS 变量，深色模式必须显式换调色板
 *     · 「我的」页版本号原本取的是微信客户端版本
 *     · 导出 CSV 在并发回调里 rows.push，行序随网络返回顺序漂移
 *     · 订阅授权前端模板 ID 原本是写死的空常量，永远不会触发
 *   做法是用 Page / Component / wx 替身加载真实页面文件，直接调事件与绘制方法，
 *   断言**具体颜色值 / 具体行序 / 具体版本字符串**，不是「有没有被调用」这种恒真断言。
 */

/* eslint-disable no-console */
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const MP = path.join(ROOT, 'miniprogram');
const config = require(path.join(MP, 'config/index.js'));
const dateUtil = require(path.join(MP, 'utils/date.js'));

/* ------------------------------------------------------------------ *
 * 全局替身
 * ------------------------------------------------------------------ */
const store = {};
const toasts = [];
let clipboard = '';
const subscribeCalls = [];

const fakeApi = {
  listHabits: async () => ({
    list: [
      { _id: 'h1', name: '习惯甲', frequency: { type: 'daily', scope: 'all' }, streak: 1, maxStreak: 2, totalCount: 3 },
      { _id: 'h2', name: '习惯乙', frequency: { type: 'daily', scope: 'all' }, streak: 1, maxStreak: 2, totalCount: 3 },
      { _id: 'h3', name: '习惯丙', frequency: { type: 'daily', scope: 'all' }, streak: 1, maxStreak: 2, totalCount: 3 }
    ]
  }),
  // 故意让第一个最慢：并发 push 时行序就会变成 乙、丙、甲
  heatmap: (id) => new Promise((resolve) => {
    setTimeout(() => resolve({ dates: [`2026-11-0${id.slice(-1)}`] }), id === 'h1' ? 25 : 1);
  }),
  requestSubscribe: async (id) => { subscribeCalls.push(id); return { [id]: 'accept' }; }
};

global.wx = {
  getStorageSync: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : ''),
  setStorageSync: (k, v) => { store[k] = v; },
  removeStorageSync: (k) => { delete store[k]; },
  getStorageInfoSync: () => ({ keys: Object.keys(store) }),
  // 故意给一个「微信客户端版本」：旧实现会把它误当成小程序版本号显示出来
  getSystemInfoSync: () => ({ theme: 'light', pixelRatio: 2, version: '8.0.50' }),
  getWindowInfo: () => ({ pixelRatio: 2 }),
  showToast: (o) => toasts.push(o.title),
  showModal: () => {}, showActionSheet: () => {}, showLoading: () => {}, hideLoading: () => {},
  navigateTo: () => {}, navigateBack: () => {}, switchTab: () => {}, redirectTo: () => {},
  vibrateShort: () => {}, setNavigationBarTitle: () => {}, stopPullDownRefresh: () => {},
  setClipboardData: async (o) => { clipboard = o.data; return {}; },
  cloud: { init: () => {}, callFunction: () => Promise.reject(new Error('mock 未启用')) }
};
global.getCurrentPages = () => [];

let darkMode = false;
global.getApp = () => ({
  globalData: { theme: darkMode ? 'dark' : 'light' },
  themeClass: () => (darkMode ? 'theme-dark' : ''),
  isDark: () => darkMode,
  canvasPalette: () => config.PALETTES[darkMode ? 'dark' : 'light'],
  loadVip: async () => null,
  showPrivacyDialog: () => {}
});

/* ------------------------------------------------------------------ *
 * Canvas 2D 替身：记录每次 fill / stroke 实际用到的颜色
 * ------------------------------------------------------------------ */
const rec = { fills: [], strokes: [], texts: [], stops: [] };
function resetRec() {
  rec.fills.length = 0; rec.strokes.length = 0; rec.texts.length = 0; rec.stops.length = 0;
}
const ctx2d = {
  fillStyle: '', strokeStyle: '', lineWidth: 1, lineJoin: '', lineCap: '', font: '',
  fill() { rec.fills.push(this.fillStyle); },
  stroke() { rec.strokes.push(this.strokeStyle); },
  fillText() { rec.texts.push(this.fillStyle); },
  createLinearGradient() {
    return { addColorStop: (_i, c) => rec.stops.push(c) };
  },
  scale() {}, clearRect() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
  arc() {}, arcTo() {}, fillRect() {}, measureText: () => ({ width: 20 })
};
const canvasNode = { width: 0, height: 0, getContext: () => ctx2d };
const queryStub = {
  select: () => ({
    fields: () => ({ exec: (cb) => cb([{ node: canvasNode, width: 300, height: 140 }]) })
  })
};

/* ------------------------------------------------------------------ *
 * Page / Component 替身
 * ------------------------------------------------------------------ */
function applyPath(obj, keyPath, value) {
  const parts = keyPath.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (cur[parts[i]] == null) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

let lastPage = null;
let lastComponent = null;
function makeCtx(def, isComponent) {
  const ctx = Object.assign({}, def);
  const propDefaults = {};
  if (isComponent) {
    Object.keys(def.properties || {}).forEach((k) => { propDefaults[k] = def.properties[k].value; });
    // Component 的业务方法在 def.methods 里、观察器在 def.observers 里，
    // 小程序运行时会把它们挂到实例上，替身必须做同样的事
    Object.assign(ctx, def.methods || {}, def.observers || {});
  }
  ctx.data = JSON.parse(JSON.stringify(Object.assign({}, propDefaults, def.data || {})));
  ctx.setData = function setData(patch) {
    Object.keys(patch).forEach((k) => applyPath(this.data, k, patch[k]));
  };
  ctx.createSelectorQuery = () => queryStub;
  return ctx;
}
global.Page = (def) => { lastPage = makeCtx(def, false); };
global.Component = (def) => { lastComponent = makeCtx(def, true); };
// app.js 用 App() 注册，同样只保存定义，不自动执行 onLaunch
let lastApp = null;
global.App = (def) => { lastApp = makeCtx(def, false); };

// 页面 require 的 api 层换成替身，其余（date / habit / errors / cache）用真实实现
const originalLoad = Module._load;
Module._load = function patched(request) {
  if (/utils\/api$/.test(request)) return fakeApi;
  return originalLoad.apply(this, arguments);
};

// 组件文件是 `Component({...})`，没有 module.exports，必须从替身里取定义
require(path.join(MP, 'components/progress-ring/index.js'));
const ringDef = lastComponent;
require(path.join(MP, 'components/heatmap/index.js'));
const heatDef = lastComponent;
require(path.join(MP, 'pages/stats/stats.js'));
const statsPage = lastPage;
require(path.join(MP, 'pages/mine/mine.js'));
const minePage = lastPage;
require(path.join(MP, 'pages/index/index.js'));
const indexPage = lastPage;
require(path.join(MP, 'app.js'));
const appDef = lastApp;
Module._load = originalLoad;

/* ------------------------------------------------------------------ *
 * 断言
 * ------------------------------------------------------------------ */
let pass = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass += 1; console.log(`  ✓ ${label}`); }
  else { fails.push(label); console.log(`  ✗ ${label}${extra !== undefined ? `  -> ${JSON.stringify(extra)}` : ''}`); }
}
function eq(a, e, label) { ok(JSON.stringify(a) === JSON.stringify(e), `${label} = ${JSON.stringify(e)}`, a); }

const L = config.PALETTES.light;
const D = config.PALETTES.dark;

async function run() {
  console.log('\n[1] 进度环 Canvas：深色换调色板');
  let ring = makeCtx(ringDef, true);
  ring.data.percent = 50;
  darkMode = false;
  resetRec();
  await ring.draw();
  eq(rec.strokes[0], L.ringTrack, '浅色轨道色');
  eq(rec.strokes[1], L.accent, '浅色进度色');

  ring = makeCtx(ringDef, true);
  ring.data.percent = 50;
  ring.data.dark = true;
  resetRec();
  await ring.draw();
  eq(rec.strokes[0], D.ringTrack, '深色轨道色');
  eq(rec.strokes[1], D.accent, '深色进度色');
  ok(!rec.strokes.includes(L.ringTrack), '深色下不再出现浅色轨道');

  console.log('\n[2] 热力图 Canvas + 图例：深色换调色板');
  let heat = makeCtx(heatDef, true);
  heat._inited = true;
  heat.canvasNode = canvasNode;
  heat.canvasSize = { w: 300, h: 140 };
  heat.data.dates = ['2026-11-09'];
  heat.data.dark = true;
  resetRec();
  heat.draw();
  ok(rec.fills.includes(D.heatLevels[0]), '空格子用深色色阶', rec.fills.slice(0, 3));
  ok(!rec.fills.includes(L.heatLevels[0]), '空格子不再用浅色 #EBEDF0');
  ok(rec.texts.every((c) => c === D.label), '月份标签用深色文字色');
  heat.dark();
  eq(heat.data.legendLevels, D.heatLevels, '图例小方块与画布同步换色');

  console.log('\n[2b] 热力图色阶：同一批日期按次数画出不同深浅');
  const today = dateUtil.today();
  const d1 = dateUtil.addDays(today, -1);
  const d2 = dateUtil.addDays(today, -2);
  heat = makeCtx(heatDef, true);
  heat._inited = true;
  heat.canvasNode = canvasNode;
  heat.canvasSize = { w: 300, h: 140 };
  heat.data.dark = false;
  heat.data.dates = [today, d1, d2];
  heat.data.counts = { [today]: 1, [d1]: 2, [d2]: 5 };
  resetRec();
  heat.draw();
  ok(rec.fills.includes(L.heatLevels[1]), '1 次 -> 第 2 级', rec.fills.slice(0, 5));
  ok(rec.fills.includes(L.heatLevels[2]), '2 次 -> 第 3 级', rec.fills.slice(0, 5));
  ok(rec.fills.includes(L.heatLevels[4]), '5 次 -> 第 5 级', rec.fills.slice(0, 5));
  // 关掉 counts 就退回老行为：所有有打卡的格子都是同一个颜色
  heat.data.counts = {};
  resetRec();
  heat.draw();
  const active = rec.fills.filter((c) => c !== L.heatLevels[0] && c !== L.heatFuture);
  ok(active.length > 0 && active.every((c) => c === L.heatLevels[1]),
    '没有 counts 时色阶退化为单一级别（说明断言有区分度）', active);

  console.log('\n[3] 折线图 Canvas：参考线 / 折线 / 面积 / 标签全部换色');
  resetRec();
  darkMode = true;
  statsPage.drawTrend([10, 50, 90], ['10-19', '10-26', '11-02']);
  eq(rec.strokes.filter((c) => c === D.grid).length, 3, '3 条参考线用深色 grid');
  ok(rec.strokes.includes(D.accent), '折线用深色 accent');
  ok(rec.fills.includes(D.accent), '数据点用深色 accent');
  ok(rec.stops.includes(D.areaTop) && rec.stops.includes(D.areaBottom), '面积渐变用深色');
  ok(rec.texts.every((c) => c === D.label), '首尾标签用深色文字色');
  ok(!rec.strokes.includes(L.grid) && !rec.strokes.includes(L.accent), '深色下不残留浅色常量');

  console.log('\n[4] 「我的」页版本号 = 小程序版本，不是微信客户端版本');
  minePage.loadMeta();
  eq(minePage.data.version, config.APP_VERSION, '版本号取自 config.APP_VERSION');
  ok(minePage.data.version !== '8.0.50', '不会误显示微信客户端版本');

  console.log('\n[5] 导出 CSV 行序与习惯顺序一致（并发返回乱序）');
  minePage.data.vip.isVip = true;
  clipboard = '';
  await minePage.onExport();
  const lines = clipboard.split('\n');
  eq(lines.length, 4, '表头 + 3 行数据');
  ok(lines[1].indexOf('习惯甲') === 0 && lines[2].indexOf('习惯乙') === 0 && lines[3].indexOf('习惯丙') === 0,
    '行序固定为 甲 / 乙 / 丙', lines);
  ok(lines[1].indexOf('2026-11-01') > -1, '第一行拿到的是自己的打卡日期', lines[1]);

  console.log('\n[6] 订阅授权：配置了模板 ID 才会请求');
  darkMode = false;
  const originalTmpl = config.REMIND_TEMPLATE_ID;
  subscribeCalls.length = 0;
  await indexPage.askSubscribe();
  eq(subscribeCalls, [], '模板 ID 为空时不请求授权');

  config.REMIND_TEMPLATE_ID = 'TEST_TMPL_ID';
  await indexPage.askSubscribe();
  eq(subscribeCalls, ['TEST_TMPL_ID'], '填了模板 ID 后打卡成功会请求授权');
  config.REMIND_TEMPLATE_ID = originalTmpl;

  console.log('\n[7] 官方隐私授权：优先官方通道，老基础库回落');
  ok(!!appDef && typeof appDef.initPrivacy === 'function', 'app 暴露 initPrivacy');
  const prevModal = global.wx.showModal;
  let officialCalls = 0;
  let modalCalls = 0;

  global.wx.showModal = (o) => { modalCalls += 1; if (o.success) o.success({ confirm: true }); };
  delete store['streakup:privacyAccepted'];
  global.wx.requirePrivacyAuthorize = (o) => { officialCalls += 1; o.success(); };
  appDef.initPrivacy();
  eq(officialCalls, 1, '有官方 API 时调用官方授权');
  eq(store['streakup:privacyAccepted'], true, '官方授权成功后写入同意状态');
  eq(modalCalls, 0, '有官方 API 时不弹自绘授权弹窗');

  delete global.wx.requirePrivacyAuthorize;
  delete store['streakup:privacyAccepted'];
  appDef.initPrivacy();
  eq(modalCalls, 1, '老基础库回落到自绘授权弹窗');
  eq(store['streakup:privacyAccepted'], true, '回落路径同意后写入状态');

  delete store['streakup:privacyAccepted'];
  global.wx.showModal = (o) => { modalCalls += 1; if (o.success) o.success({ confirm: false }); };
  appDef.initPrivacy();
  eq(store['streakup:privacyAccepted'], 'declined', '回落路径拒绝后写入 declined');

  // 「我的 - 隐私保护指引」只是查看说明，不能改动已授权状态
  store['streakup:privacyAccepted'] = true;
  const beforeView = modalCalls;
  appDef.showPrivacyDialog();
  eq(store['streakup:privacyAccepted'], true, '查看指引不改动授权状态');
  eq(modalCalls, beforeView + 1, '查看指引仍展示说明');
  global.wx.showModal = prevModal;

  console.log(`\n结果：${pass} 通过 / ${fails.length} 失败`);
  if (fails.length) {
    fails.forEach((f) => console.log(`  - ${f}`));
    process.exit(1);
  }
}

run().catch((e) => { console.error('\nUI 行为测试异常：', e); process.exit(1); });
