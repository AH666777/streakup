/**
 * common 层核心逻辑自测：日期运算 / 时区 / streak / 断签判定
 * 运行：node cloudfunctions/common/selftest.js
 */

const {
  today, addDays, diffDays, calcStreak, isBroken, isTargetDay, parseDate,
  dayKind, weekStartOf, isoWeekday, quotaOf, quotaTotal, weekProgress, needCheckin,
  streakUnit, normalizeFrequency
} = require('./index');

let pass = 0;
let fail = 0;

function eq(actual, expected, name) {
  const okFlag = JSON.stringify(actual) === JSON.stringify(expected);
  if (okFlag) { pass += 1; } else { fail += 1; }
  console.log(`${okFlag ? '✓' : '✗'} ${name}${okFlag ? '' : `  期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`}`);
}

/* ---- 日期运算 ---- */
const T = '2026-03-15'; // 周日
eq(addDays(T, 1), '2026-03-16', 'addDays 正向');
eq(addDays(T, -1), '2026-03-14', 'addDays 负向');
eq(addDays(T, 0), T, 'addDays 零');
eq(addDays('2026-02-28', 1), '2026-03-01', 'addDays 跨月');
eq(addDays('2028-02-28', 1), '2028-02-29', 'addDays 闰年');
eq(addDays('2026-12-31', 1), '2027-01-01', 'addDays 跨年');
eq(diffDays('2026-03-15', '2026-03-14'), 1, 'diffDays');
eq(diffDays('2026-03-14', '2026-03-15'), -1, 'diffDays 反向');
eq(parseDate('bad') , null, 'parseDate 非法输入返回 null');

/* ---- 时区：日期字符串必须与上海时区一致 ---- */
// 2026-03-15 23:30 UTC 已经是上海时间 3/16 07:30，若用 toISOString 会算成 3/15
eq(today(new Date('2026-03-15T23:30:00Z')), '2026-03-16', 'UTC 23:30 → 上海次日（时区关键用例）');
eq(today(new Date('2026-03-15T15:59:00Z')), '2026-03-15', 'UTC 15:59 → 上海当日 23:59');
eq(today(new Date('2026-03-15T16:00:00Z')), '2026-03-16', 'UTC 16:00 → 上海次日 00:00');

/* ---- 频次 ---- */
eq(isTargetDay({ type: 'daily' }, T), true, 'daily 每天都算');
eq(isTargetDay({ type: 'weekly', times: 3 }, T), true, 'weekly 不限定星期');
eq(isTargetDay({ type: 'custom', days: [1] }, T), false, 'custom 排除周日（2026-03-15 是周日）');
eq(isTargetDay({ type: 'custom', days: [7] }, T), true, 'custom 命中周日');
eq(isTargetDay({ type: 'custom', days: [] }, T), true, 'custom 空数组兜底为每天');

/* ---- streak ---- */
const daily = { type: 'daily' };
eq(calcStreak([], daily, T), 0, 'streak 无记录为 0');
eq(calcStreak([T], daily, T), 1, 'streak 今天打卡 = 1');
eq(calcStreak([T, '2026-03-14', '2026-03-13'], daily, T), 3, 'streak 连续三天 = 3');
// 今天没打卡，从昨天开始算，不应归零
eq(calcStreak(['2026-03-14', '2026-03-13'], daily, T), 2, 'streak 今天未打卡但昨天连续 = 2（不误断）');
// 昨天也没打卡 → 断
eq(calcStreak(['2026-03-13', '2026-03-12'], daily, T), 0, 'streak 昨天今天都没打卡 = 0');
// 乱序输入不影响结果
eq(calcStreak(['2026-03-13', T, '2026-03-14'], daily, T), 3, 'streak 乱序输入 = 3');
// 补卡昨天可以续上
eq(calcStreak(['2026-03-14', '2026-03-13', '2026-03-12'], daily, T), 3, '补卡昨天可续上 streak');

/* ---- 断签判定（dailyJob 用） ---- */
eq(isBroken(T, T), false, '今天打过，不断');
eq(isBroken('2026-03-14', T), false, '昨天打过，不断');
eq(isBroken('2026-03-13', T), true, '前天打的，断');
eq(isBroken('', T), true, '从未打过，断');
eq(isBroken(null, T), true, 'null 断');

/* ---- 自定义频次：非目标日必须「跳过」而不是「中断」（P1-C 回归） ----
 * 2026-03-09 / 11 / 13 是周一 / 周三 / 周五，T=2026-03-15 是周日。
 * 原实现遇到非目标日直接 break，导致这类习惯 streak 恒为 1、周日归零。 */
const mwf = { type: 'custom', days: [1, 3, 5] };
const MWF = ['2026-03-09', '2026-03-11', '2026-03-13'];
eq(calcStreak(MWF, mwf, '2026-03-15'), 3, '周一三五全打卡，周日看 = 3（跳过非目标日）');
eq(calcStreak(MWF, mwf, '2026-03-13'), 3, '周五当天看 = 3');
eq(calcStreak(MWF, mwf, '2026-03-14'), 3, '周六看（当天非目标日）= 3');
eq(calcStreak(['2026-03-13'], mwf, '2026-03-15'), 1, '只打周五 = 1（漏周三即断）');
eq(calcStreak(MWF, mwf, '2026-03-16'), 3, '周一还没打卡时看 = 3（不误断）');
eq(isBroken('2026-03-13', '2026-03-15', mwf), false, '周日：上次打周五，不断签');
eq(isBroken('2026-03-11', '2026-03-15', mwf), true, '周日：上次打周三（漏周五），断签');
eq(isBroken('2026-03-13', '2026-03-16', mwf), false, '周一 00:05：上次打周五，不断签');
eq(isBroken('2026-03-11', '2026-03-16', mwf), true, '周一 00:05：上次打周三，断签');

/* ---- 死循环保护 ---- */
const tooMany = Array.from({ length: 400 }, (_, i) => addDays(T, -i));
eq(calcStreak(tooMany, daily, T), 365, 'streak 回溯上限 365 天（防死循环）');

/* ================================================================== *
 * 排期模型：适用日期类型 + 分区周配额
 * 2026-03-02(一) … 03-08(日) 是一个完整周，下面固定用它做基准。
 * 全部断言具体数值 —— 形状断言（length / !== undefined）等于没测。
 * ================================================================== */
const MON = '2026-03-02';
const TUE = '2026-03-03';
const WED = '2026-03-04';
const THU = '2026-03-05';
const FRI = '2026-03-06';
const SAT = '2026-03-07';
const SUN = '2026-03-08';

/* ---- 日期类型 ---- */
eq(dayKind(MON), 'workday', '周一算工作日');
eq(dayKind(FRI), 'workday', '周五算工作日');
eq(dayKind(SAT), 'restday', '周六算休息日');
eq(dayKind(SUN), 'restday', '周日算休息日');
eq(isoWeekday(SUN), 7, '周日 isoWeekday=7');
eq(weekStartOf(MON), MON, '周一所在周的周一是自己');
eq(weekStartOf(SUN), MON, '周日所在周的周一是 03-02');

/* ---- 适用日期类型过滤 ---- */
const wdOnly = { type: 'daily', scope: 'workday' };
const rdOnly = { type: 'daily', scope: 'restday' };
eq(isTargetDay(wdOnly, SAT), false, '仅工作日：周六不是适用日');
eq(isTargetDay(wdOnly, MON), true, '仅工作日：周一是适用日');
eq(isTargetDay(rdOnly, WED), false, '仅休息日：周三不是适用日');
eq(isTargetDay(rdOnly, SUN), true, '仅休息日：周日是适用日');

/* ---- 法定节假日 / 调休（2026-10 国庆周实测） ---- */
// 2026-10-07 是国庆假期中的周三 → 应判休息日，workday 习惯当天不适用
eq(dayKind('2026-10-07'), 'restday', '国庆周三 → 休息日');
eq(isTargetDay(wdOnly, '2026-10-07'), false, '仅工作日习惯：国庆周三不适用');
// 2026-10-10 是国庆调休补班周六 → 应判工作日，workday 习惯当天适用
eq(dayKind('2026-10-10'), 'workday', '调休补班周六 → 工作日');
eq(isTargetDay(wdOnly, '2026-10-10'), true, '仅工作日习惯：调休周六适用');
// 国庆周（周一 2026-09-28 起）实际工作日只有 9/28,29,30 三天 → workday 池 = 3
eq(quotaOf(wdOnly, '2026-09-28').workday, 3, '国庆周工作日池 = 3（非 5）');
// 回归保护：无节假日的普通日行为与旧版完全一致
eq(dayKind('2026-10-14'), 'workday', '普通周三仍工作日（回归）');
eq(dayKind('2026-10-17'), 'restday', '普通周六仍休息日（回归）');
eq(quotaOf(wdOnly, MON).workday, 5, '非节假日周工作日池仍 = 5（回归）');

/* ---- 周配额 ---- */
eq(quotaOf({ type: 'daily', scope: 'all' }, MON), { all: 7, workday: 0, restday: 0 }, '每天：本周目标 7');
eq(quotaOf(wdOnly, MON), { all: 0, workday: 5, restday: 0 }, '仅工作日：本周目标 5');
eq(quotaOf(rdOnly, MON), { all: 0, workday: 0, restday: 2 }, '仅休息日：本周目标 2');
eq(quotaOf({ type: 'custom', days: [1, 3, 5] }, MON), { all: 3, workday: 0, restday: 0 }, '每周一三五：本周目标 3');
eq(quotaOf({ type: 'weekly', times: 3 }, MON), { all: 3, workday: 0, restday: 0 }, '每周 3 次：本周目标 3');
eq(quotaOf({ type: 'weekly', scope: 'workday', workdayTimes: 2 }, MON), { all: 0, workday: 2, restday: 0 }, '仅工作日每周 2 次');
// 休息日一周只有两天，目标上限 2，越界要夹紧
eq(quotaOf({ type: 'weekly', scope: 'restday', restdayTimes: 9 }, MON), { all: 0, workday: 0, restday: 2 }, '休息日目标上限夹到 2');

const split = { type: 'weekly', scope: 'all', split: true, workdayTimes: 3, restdayTimes: 1 };
eq(quotaOf(split, MON), { all: 0, workday: 3, restday: 1 }, '分区：工作日 3 + 休息日 1');
eq(streakUnit(split), 'week', 'weekly 的 streak 单位是周');
eq(streakUnit(daily), 'day', 'daily 的 streak 单位是天');

/* ---- 进度与「今天还需不需要打」 ---- */
const done3 = [MON, TUE, WED]; // 工作日打满 3 次，休息日还没动
eq(weekProgress(split, WED, done3).doneTotal, 3, '周三：本周已完成 3');
eq(weekProgress(split, WED, done3).total, 4, '周三：本周目标 4');
eq(needCheckin(split, WED, done3), false, '工作日配额已满 → 周三不再要求打卡');
eq(needCheckin(split, THU, done3), false, '工作日配额已满 → 周四也不要求');
eq(needCheckin(split, SAT, done3), true, '休息日配额为 0/1 → 周六仍需打卡');
eq(weekProgress(split, SAT, done3).segmentRemaining, 1, '周六所在池还剩 1 次');

// 超额不虚增：工作日打了 5 次也只算 3 次
const overshoot = [MON, TUE, WED, THU, FRI];
eq(weekProgress(split, FRI, overshoot).doneTotal, 3, '工作日打 5 次只计 3 次（池内超额不虚增）');

// 只打休息日：工作日配额 0/3，周六仍要打
eq(needCheckin(split, SAT, [SAT]), false, '周六已打 → 休息日配额已满，不再要求');

// 未来记录不能提前把今天判成已完成
eq(weekProgress(split, WED, [MON, TUE, WED, THU]).segmentDone, 3, '周四的记录不算进周三的进度');

/* ---- weekly 的 streak 按「周」计 ---- */
const twoWeeks = [
  '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-07', // 第 1 周：工作日 3 + 休息日 1
  '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-14' // 第 2 周：同样达标
];
eq(calcStreak(twoWeeks, split, '2026-03-15'), 2, '连续两周达标 → 2 周');
eq(calcStreak(done3, split, SUN), 0, '本周只完成 3/4 → 0 周（未达标不算连续）');
// 第 2 周缺一次 → 只有 1 周
eq(calcStreak(twoWeeks.filter((d) => d !== '2026-03-14'), split, '2026-03-15'), 1,
  '第 2 周缺休息日那一次 → 只剩 1 周');

/* ---- 旧数据兼容 ---- */
eq(normalizeFrequency({ type: 'weekly', times: 2 }),
  { type: 'weekly', scope: 'all', times: 2 }, '旧数据 {times:2} 补上 scope=all');
eq(normalizeFrequency({ type: 'weekly', scope: 'all', split: true, workdayTimes: 99, restdayTimes: -3 }),
  { type: 'weekly', scope: 'all', split: true, workdayTimes: 5, restdayTimes: 0, times: 5 },
  '越界配额被夹紧（5 / 0）');

/* ---- 自定义星期必须与适用日期类型求交 ----
 * 「仅休息日 + 周一三五」交集为空，一周七天全不适用 → 本周目标恒为 0，
 * 习惯永远打不上卡。求交后 days 为空表示「该段内每一天」。 */
eq(normalizeFrequency({ type: 'custom', scope: 'restday', days: [1, 3, 5] }).days, [],
  '仅休息日 + 周一三五 → 裁剪后为空');
eq(normalizeFrequency({ type: 'custom', scope: 'workday', days: [1, 3, 6] }).days, [1, 3],
  '仅工作日 + 一三六 → 裁掉周六');
eq(normalizeFrequency({ type: 'custom', scope: 'restday', days: [6, 7] }).days, [6, 7],
  '仅休息日 + 六日 → 原样保留');
eq(normalizeFrequency({ type: 'custom', scope: 'all', days: [1, 3, 5] }).days, [1, 3, 5],
  '每天都适用时不裁剪星期');
// 关键回归：裁剪后不能变成死习惯
const deadFreq = normalizeFrequency({ type: 'custom', scope: 'restday', days: [1, 3, 5] });
eq(quotaTotal(quotaOf(deadFreq, MON)), 2, '裁剪为空后退化成「所有休息日」→ 本周目标 2（不是 0）');
eq(isTargetDay(deadFreq, SUN), true, '裁剪为空后周日仍适用');
eq(isTargetDay(deadFreq, WED), false, '裁剪为空后周三仍不适用');

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);