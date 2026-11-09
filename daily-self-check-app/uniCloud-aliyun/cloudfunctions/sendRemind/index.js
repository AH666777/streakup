/**
 * sendRemind 云函数：定时触发器（建议每分钟）
 *
 * 查remindAt 到点且今天还没打卡完的习惯 → 发订阅消息。
 *
 * ── 这个函数有两个与其他云函数不同的前提，缺一不可 ────────────────
 *
 * 【前提 1】订阅消息要openid，不是 uni-id
 *   微信 subscribeMessage.send 的 touser 是 openid。本工程身份统一用 uid
 *   （见 common/index.js），所以必须先经 uni-id-users 表把 uid 换成
 *   weixin_openid。换不到就跳过该用户 —— 这是身份体系的真实边界，不是 bug。
 *
 * 【前提 2】需要手动安装 uni-subscribemsg 公共模块
 *   uniCloud 没有 cloud.openapi.subscribeMessage，必须安装公共模块才能发。
 *   未安装时本函数返回 code: 501并说明原因，不抛异常炸掉定时任务。
 *   安装：HBuilderX → sendRemind 右键 → 添加公共模块依赖 → uni-subscribemsg
 *
 * ⚠️ 订阅消息是一次性的：每次用户打卡后由端上再次请求授权，
 *    所以实际发出去的条数取决于用户累计授权次数（项目书 §3）。
 * ⚠️ 定时触发有分钟级误差，文案不要承诺「准点」。
 *
 * 首次运行前需在小程序后台申请订阅消息模板，把模板 ID 写入 ./config.js。
 */

const {
  store, CODE, ok, fail, today, minutesOfDay, nowMinutes
} = require('common');

const { DEFAULT_TEMPLATE_ID, DCloud_APPID } = require('./config');

/** 懒加载订阅消息模块：未安装时不让整个云函数崩溃 */
function getSender() {
  try {
    // eslint-disable-next-line global-require, import/no-unresolved
    const UniSubscribemsg = require('uni-subscribemsg');
    return new UniSubscribemsg({
      dcloudAppid: DCloud_APPID,
      provider: 'weixin-mp'
    });
  } catch (e) {
    return null;
  }
}

/** uid ->微信 openid（读 uni-id-users 表） */
async function resolveOpenids(uids) {
  const out = new Map();
  const unique = [...new Set(uids)];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    // eslint-disable-next-line no-await-in-loop
    const rows = await store.findWhere('uni-id-users',
      { _id: store.cmd().in(chunk) }, { limit: 100 });
    rows.forEach((r) => {
      // 小程序端的 openid 存在 weixin_openid（数组，取最新一个）
      const openid = Array.isArray(r.weixin_openid)
        ? r.weixin_openid[r.weixin_openid.length - 1]
        : r.weixin_openid;
      if (openid) out.set(r._id, openid);
    });
  }
  return out;
}

exports.main = async function main(event, context) {
  const dateStr = today();

  try {
    if (!DEFAULT_TEMPLATE_ID) {
      return fail(CODE.SERVER_ERROR, '未配置订阅消息模板 ID，请填写 uniCloud-aliyun/cloudfunctions/sendRemind/config.js');
    }
    const sender = getSender();
    if (!sender) {
      return fail(501, '未安装 uni-subscribemsg 公共模块，无法发送订阅消息。请在 HBuilderX 中为此云函数添加该依赖。');
    }
    if (!DCloud_APPID) {
      return fail(501, '未配置 DCloud_APPID，请填写 sendRemind/config.js（取值见 uniCloud web 控制台服务空间列表）');
    }

    const nowMin = nowMinutes();

    const habits = await store.findWhere('habits',
      { archived: false, remindAt: store.cmd().neq('') }, { limit: 500 });

    // 只处理 remindAt 落在当前分钟附近（容忍 2 分钟触发误差）
    const due = habits.filter((h) => {
      const t = minutesOfDay(h.remindAt);
      return t !== null && Math.abs(t - nowMin) <= 2;
    });

    if (!due.length) return ok({ date: dateStr, due: 0, sent: 0, skipped: 0, errors: [] });

    const done = await store.findWhere('checkins',
      { habitId: store.cmd().in(due.map((h) => h._id)), date: dateStr }, { limit: 500 });

    // 只提醒今天还没达标的习惯
    const pending = due.filter((h) => {
      const c = done.find((d) => d.habitId === h._id);
      return !(c && c.count >= (h.targetCount || 1));
    });

    const byUser = new Map();
    pending.forEach((h) => {
      if (!byUser.has(h.uid)) byUser.set(h.uid, []);
      byUser.get(h.uid).push(h);
    });

    const openidMap = await resolveOpenids([...byUser.keys()]);

    let sent = 0;
    let skipped = 0;
    const errors = [];

    for (const [uid, mine] of byUser.entries()) {
      const openid = openidMap.get(uid);
      if (!openid) {
        // 没绑定微信身份（游客态 / H5 端用户），无法发订阅消息
        skipped += 1;
        continue;
      }
      const tplId = mine[0].remindTemplateId || DEFAULT_TEMPLATE_ID;
      try {
        // eslint-disable-next-line no-await-in-loop
        await sender.sendSubscribeMessage({
          touser: openid,
          template_id: tplId,
          page: 'pages/index/index',
          miniprogram_state: (context && context.MINIPROGRAM_STATE) || 'formal',
          lang: 'zh_CN',
          data: {
            thing1: { value: mine.map((h) => h.name).slice(0, 20).join('、') },
            thing2: { value: mine[0] ? mine[0].name.slice(0, 20) : '打卡' },
            time3: { value: mine[0] ? mine[0].remindAt : '08:00' },
            phrase4: { value: '坚持就是胜利' }
          }
        });
        sent += 1;
      } catch (e) {
        // 单个用户失败不影响其他人：多为「订阅次数已用完」或模板 ID 不匹配
        skipped += 1;
        errors.push(String((e && (e.errMsg || e.message)) || e).slice(0, 80));
      }
    }

    return ok({
      date: dateStr,
      nowMin,
      due: due.length,
      pending: pending.length,
      sent,
      skipped,
      errors: errors.slice(0, 5)
    });
  } catch (err) {
    console.error('[sendRemind] failed', err);
    return fail(CODE.SERVER_ERROR, err.message || 'sendRemind failed');
  }
};

exports._test = { resolveOpenids };
