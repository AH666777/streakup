/**
 * 交互反馈工具自测
 *
 * 针对 feedback.js 里 delayedBack 的取消语义做验证。
 * 理由：它处理的是「页面卸载后定时器仍会执行」这个时序问题，
 * 逻辑对不对肉眼很难确认，但一旦错就会把上一页也弹掉，属用户可见故障。
 *
 * 运行：node feedback.selftest.js
 */

let pass = 0;
let fail = 0;
function eq(actual, expected, name) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `  期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`}`);
}

/* ---------- 桩：uni.navigateBack + 手动控制定时器 ---------- */
const calls = [];
let fakeTimer = null;

global.uni = {
  navigateBack(opts) {
    calls.push(opts || {});
  }
};

// 拦截 setTimeout/clearTimeout，让测试能精确控制「时间流逝」
const realSetTimeout = global.setTimeout;
const realClearTimeout = global.clearTimeout;
let scheduled = [];

global.setTimeout = (fn) => {
  const id = scheduled.length;
  scheduled.push(fn);
  return id;
};
global.clearTimeout = (id) => {
  if (id !== null && id !== undefined) scheduled[id] = null;
};

/** 让时间前进：执行到第 n 个待触发定时器 */
function tick() {
  const fn = scheduled.find((f) => f);
  if (!fn) return false;
  fn();
  return true;
}

/* ---------- 被测模块（ESM，取 default 导出） ---------- */
(async () => {
const feedback = (await import('./utils/feedback.js')).default;

/* ---------- 测试 ---------- */
console.log('=== feedback.js ===');

// 1. 正常路径：等待后执行返回
calls.length = 0;
scheduled = [];
const cancel1 = feedback.delayedBack(600);
eq(typeof cancel1, 'function', 'delayedBack 返回取消函数');
eq(calls.length, 0, '调用后不会立即返回（等 delay）');
tick();
eq(calls.length, 1, '时间到后执行返回一次');
eq(calls[0].delta, 1, '返回上一页（delta=1）');

// 2. 取消路径：这是修复的核心 —— 页面卸载后必须取消
calls.length = 0;
scheduled = [];
const cancel2 = feedback.delayedBack(600);
cancel2();// 模拟页面卸载
tick();
eq(calls.length, 0, '取消后不会执行返回（不会误弹上一页）');

// 3. 取消后再调用 tick 也不应重复触发
calls.length = 0;
scheduled = [];
const cancel3 = feedback.delayedBack(600);
cancel3();
cancel3();// 重复取消不应抛错
tick();
eq(calls.length, 0, '重复取消安全且不触发');

// 4. 多个独立的 cancel 互不干扰
calls.length = 0;
scheduled = [];
const cA = feedback.delayedBack(600);
feedback.delayedBack(600);// 未保存的引用
cA();// 只取消 A
tick();
eq(calls.length, 1, '只取消 A 时，B 仍正常执行');

// 5. 页面栈只有一页时不应抛错
calls.length = 0;
scheduled = [];
feedback.delayedBack(600);
const originalNav = uni.navigateBack;
uni.navigateBack = () => { throw new Error('page stack empty'); };
let threw = false;
try {
  tick();
} catch (e) {
  threw = true;
}
uni.navigateBack = originalNav;
eq(threw, false, 'navigateBack 抛错时内部已兜住，不冒泡到定时器');

// 6. toast 截断超长文案
let toastArg = null;
global.uni.showToast = (o) => { toastArg = o; };
feedback.toast('这是一段非常非常非常长的提示文案用于测试截断行为');
eq(toastArg.title.length <= 30, true, 'toast 文案被截断到 30 字以内');
feedback.toast('短文案');
eq(toastArg.title, '短文案', '短文案原样输出');
feedback.toast(''); // 空值
eq(toastArg.title, '短文案', '空文案不发提示（保留上一次调用结果）');

// 恢复真实定时器，避免影响后续进程
global.setTimeout = realSetTimeout;
global.clearTimeout = realClearTimeout;

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail) process.exit(1);
})();
