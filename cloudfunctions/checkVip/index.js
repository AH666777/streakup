/**
 * checkVip 云函数：会员状态查询（项目书 §5：入口统一走它）
 *
 * 说明：当前版本尚未接入微信支付，会员状态由后台/运营在 members 集合维护。
 * 这里只负责查询与返回，前端据此决定是否弹出付费引导。
 */

const {
  cloud, DB, CODE, ok, fail, handle, checkVip, today, FREE_HABIT_LIMIT, rateLimit
} = require('common');

exports.main = handle(async ({ openid }) => {
  // 会员查询限流：这是每个页面进入都会调用的接口，配额给得宽一些
  if (!rateLimit(`vip:${openid}`, 60, 60000)) {
    return fail(CODE.RATE_LIMITED, '请求太频繁，请稍后再试');
  }
  const db = cloud.database();
  const vip = await checkVip(openid);

  // 统计当前活跃习惯数，供前端展示「还能再建几个」
  const countRes = await db.collection(DB.habits)
    .where({ _openid: openid, archived: false })
    .count();

  // ⚠️ 这里原本有一个 action === 'activate' 的调试后门：
  //    传对 process.env.VIP_DEBUG_KEY 就能自助开通年费会员。
  //    该环境变量未在任何配置中声明，一旦运维设了弱口令即等于免费送会员；
  //    且小程序端根本没有调用方（会员入口目前只收集内测意愿）。
  //    已整体移除，等接入微信支付后再走正规下单流程。

  return ok(Object.assign({
    freeLimit: FREE_HABIT_LIMIT,
    habitCount: countRes.total,
    remaining: Math.max(FREE_HABIT_LIMIT - countRes.total, 0),
    serverDate: today()
  }, vip));
});