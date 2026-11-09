/**
 * checkVip 云函数：会员状态查询（项目书 §5：入口统一走它）
 *
 * 当前版本尚未接入微信支付，会员状态由后台/运营在 members 集合维护。
 * 这里只负责查询与返回，端上据此决定是否弹出付费引导。
 */

const {
  store, CODE, ok, fail, handle, checkVip, today
} = require('common');

const FREE_HABIT_LIMIT = 3;

exports.main = handle(async ({ uid, event }) => {
  const vip = await checkVip(uid);
  const habitCount = await store.countWhere('habits', { uid, archived: false });

  if (event.action === 'activate') {
    // 占位：真实支付需接入微信支付（企业/个体户主体）。
    // 此处仅供开发期手动开通，避免小程序审核出现「功能未完成」的空按钮。
    // 密钥放环境变量，不写进代码。
    if (!event.key || event.key !== process.env.VIP_DEBUG_KEY) {
      return fail(CODE.FORBIDDEN, '调试口令不正确');
    }
    const existing = await store.findWhere('members', { uid }, { limit: 1 });
    if (existing.length) {
      await store.updateDoc('members', existing[0]._id, {
        vipType: 'year', vipExpireAt: '', updatedAt: Date.now()
      });
    } else {
      await store.addDoc('members', {
        uid, vipType: 'year', vipExpireAt: '', createdAt: Date.now(), updatedAt: Date.now()
      });
    }
    const fresh = await checkVip(uid);
    return ok(Object.assign({ habitCount }, fresh));
  }

  return ok(Object.assign({
    freeLimit: FREE_HABIT_LIMIT,
    habitCount,
    remaining: Math.max(FREE_HABIT_LIMIT - habitCount, 0),
    serverDate: today()
  }, vip));
});
