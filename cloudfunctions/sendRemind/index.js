/**
 * sendRemind 云函数：定时触发器（每分钟）
 *
 * 查 remindAt 到点且今天还没打卡完的习惯 → 发订阅消息。
 *
 * ⚠️ 订阅消息是一次性的：每次用户打卡后由前端再次请求授权，
 *    因此这里发出去的条数取决于用户累计授权次数（项目书 §3）。
 * ⚠️ 云函数定时触发有分钟级误差，文案不要承诺「准点」。
 *
 * 首次运行前需在小程序后台申请订阅消息模板，把模板 ID 写入 config.js。
 */

const {
  cloud, DB, CODE, ok, fail, today, minutesOfDay, shanghaiNow,
  isTargetDay, needCheckin, normalizeFrequency, weekStartOf
} = require('common');

const { TEMPLATE_IDS, DEFAULT_TEMPLATE_ID, MINIPROGRAM_STATE } = require('./config');

// 只认微信文档里的三个合法值，配置写错时静默回落到正式版，避免整批发送失败
const MP_STATE = ['formal', 'trial', 'developer'].indexOf(MINIPROGRAM_STATE) >= 0
  ? MINIPROGRAM_STATE : 'formal';

/** 分钟数 -> "HH:MM"（用于把提醒时间窗口下推成 in 查询） */
function minuteToHHMM(min) {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${String(h).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

exports.main = async (event) => {
  // ⚠️ 与 dailyJob 同理：没有 handle() 包裹，必须自己挡住客户端直接调用。
  //    否则任何人在小程序里 callFunction('sendRemind') 反复触发，
  //    就能把全站订阅消息配额刷光（订阅消息是一次性的，刷掉就再也发不出去）。
  //    定时触发器触发时 OPENID 为空，带 OPENID 即客户端调用。
  const { OPENID } = cloud.getWXContext();
  if (OPENID) return fail(CODE.FORBIDDEN, '仅允许定时触发');

  const db = cloud.database();
  const dateStr = today();

  try {
    if (!DEFAULT_TEMPLATE_ID) {
      return fail(CODE.SERVER_ERROR, '未配置订阅消息模板 ID，请填写 cloudfunctions/sendRemind/config.js');
    }

    const nowMin = (() => {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(new Date());
      const h = Number(parts.find((p) => p.type === 'hour').value);
      const m = Number(parts.find((p) => p.type === 'minute').value);
      return h * 60 + m;
    })();

    // 把「到点判断」下推到数据库：原本是先拉 500 条再在内存过滤，
    // 习惯一多就变成每分钟一次的全表扫描。这里直接算出当前分钟 ±2 的
    // 5 个候选 HH:MM，用 in 查询命中索引。
    const cmd = db.command;
    const candidates = [];
    for (let m = nowMin - 2; m <= nowMin + 2; m += 1) {
      candidates.push(minuteToHHMM((m + 1440) % 1440));
    }

    const habitsRes = await db.collection(DB.habits)
      .where({ archived: false, remindAt: cmd.in(candidates) })
      .limit(500)
      .get();

    // 兜底过滤：防止脏数据（如 remindAt 格式不合法）混进来
    const due = habitsRes.data.filter((h) => minutesOfDay(h.remindAt) !== null);

    if (!due.length) return ok({ date: dateStr, due: 0, sent: 0, skipped: 0 });

    const habitIds = due.map((h) => h._id);
    // 取本周（周一起）而不只是今天：判断「每周 N 次」是否还有配额可用
    const weekStart = weekStartOf(dateStr);
    const doneRes = await db.collection(DB.checkins)
      .where({
        habitId: db.command.in(habitIds),
        date: db.command.gte(weekStart).and(db.command.lte(dateStr))
      })
      .limit(1000)
      .get();

    const byHabit = {};
    doneRes.data.forEach((d) => { (byHabit[d.habitId] = byHabit[d.habitId] || []).push(d); });

    // 提醒的三道闸门，缺一不可：
    //   1. 今天是不是这个习惯的执行日（仅工作日 / 仅休息日）
    //   2. 今天所在的配额池还有没有剩余次数（周三就完成本周 3 次 → 不再打扰）
    //   3. 今日的多次数目标是否已完成
    let offday = 0;
    const pending = due.filter((h) => {
      const freq = normalizeFrequency(h.frequency);
      const recs = byHabit[h._id] || [];
      const dates = recs.map((r) => r.date);

      if (!isTargetDay(freq, dateStr)) { offday += 1; return false; }
      if (!needCheckin(freq, dateStr, dates)) { offday += 1; return false; }

      const c = recs.find((r) => r.date === dateStr);
      return !(c && c.count >= (h.targetCount || 1));
    });
    const actual = pending;

    const openids = [...new Set(actual.map((h) => h._openid))];
    let sent = 0;
    let skipped = 0;
    const errors = [];

    for (const openid of openids) {
      const mine = actual.filter((h) => h._openid === openid);
      const first = mine[0];
      // 按 habitId 查配置里的专属模板；模板字段形状必须与下方 data 一致
      const tplId = (first && (first.remindTemplateId || TEMPLATE_IDS[first._id]))
        || DEFAULT_TEMPLATE_ID;
      try {
        // eslint-disable-next-line no-await-in-loop
        await cloud.openapi.subscribeMessage.send({
          touser: openid,
          templateId: tplId,
          page: 'pages/index/index',
          data: {
            thing1: { value: mine.map((h) => h.name).slice(0, 20).join('、') },
            thing2: { value: mine[0] ? mine[0].name.slice(0, 20) : '打卡' },
            time3: { value: mine[0] ? mine[0].remindAt : '08:00' },
            phrase4: { value: '坚持就是胜利' }
          },
          // 从配置读取：开发版/体验版联调时改成 developer / trial，否则收不到消息
          miniprogramState: MP_STATE
        });
        sent += 1;
      } catch (e) {
        skipped += 1;
        errors.push(e.errCode || e.message);
      }
    }

    return ok({
      date: dateStr,
      now: shanghaiNow(),
      due: due.length,
      pending: actual.length,
      sent,
      skipped,
      // 今日不该打扰的数量：非执行日 + 本周配额已达成
      offday,
      errors: errors.slice(0, 5)
    });
  } catch (err) {
    console.error('[sendRemind] failed', err);
    return fail(CODE.SERVER_ERROR, err.message || 'sendRemind failed');
  }
};