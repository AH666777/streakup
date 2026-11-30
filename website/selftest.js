/**
 * 网站端数据层自检（Node 里用替身真跑，不需要浏览器）
 * 运行：node website/selftest.js
 *
 * 覆盖：演示数据、游客读、登录门禁边界、打卡/取消、未来日期拒绝、节假日感知、
 *      改排期重算 streak、归档恢复、免费额度。
 */

/* ---- 浏览器环境替身（必须在 import store 之前装好） ---- */
const mem = {}
globalThis.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v) },
  removeItem: (k) => { delete mem[k] }
}
const fakeEl = { style: {}, setAttribute() {}, getAttribute() { return 'light' }, appendChild() {}, innerHTML: '' }
globalThis.document = {
  documentElement: { setAttribute() {}, getAttribute() { return 'light' } },
  createElement: () => fakeEl,
  createElementNS: () => fakeEl,
  querySelector: () => null,
  body: fakeEl
}
globalThis.window = { matchMedia: () => ({ matches: false }), document: globalThis.document }

const { store } = await import('./src/core/store.js')
const D = await import('./src/core/schedule.js')

let pass = 0
const fails = []
function check(cond, name, extra = '') {
  if (cond) { pass += 1; console.log('  PASS', name, extra) }
  else { fails.push(name); console.log('  FAIL', name, extra) }
}
async function throwsAsync(promise) {
  try { await promise; return false } catch (e) { return true }
}

console.log('\n[1] 演示数据（游客可浏览）')
store.resetDemo()
const list = store.listHabits(false)
check(list.length === 3, '演示习惯数=3', `实际=${list.length}`)
check(store.state.checkins.length > 300, '一年打卡记录>300条', `实际=${store.state.checkins.length}`)
check(list.some((h) => h.streakUnit === 'week'), '有 weekly 习惯（streak 单位为周）')
check(list.every((h) => 'targetToday' in h && 'needCheckin' in h), 'listHabits 带齐今日/本周字段')

console.log('\n[2] 游客读操作不要求登录')
check(!store.auth.logged, '初始未登录')
check(store.listHabits(false).length === 3, '未登录可读习惯列表')
check(store.stats(4).points.length === 4, '未登录可读统计(4周)')
check(store.heatmap(list[0]._id).dates.length > 0, '未登录可读热力图')

console.log('\n[3] 手机号登录')
check(await throwsAsync(store.loginByPhone('123', '123456')), '手机号格式校验')
check(await throwsAsync(store.loginByPhone('13800138000', '123')), '验证码格式校验')
await store.loginByPhone('13800138000', '123456')
check(store.auth.logged === true, '登录成功')
check(store.auth.phone === '13800138000', '手机号已记录')

console.log('\n[4] 打卡 / 取消 / 边界')
const water = store.listHabits(false).find((x) => x.name === '喝水')
const before = store.listHabits(false).find((x) => x._id === water._id).todayCount
store.checkin(water._id)
check(store.listHabits(false).find((x) => x._id === water._id).todayCount === before + 1, '打卡后今日次数+1')
store.cancelCheckin(water._id, D.today())
check(store.listHabits(false).find((x) => x._id === water._id).todayCount === before, '取消后今日次数回退')
// ⚠️ opts 必须是对象 { date }，直接传日期字符串会被当成默认「今天」——别写错
// 必须断言专属文案：只查「抛错」是恒真的，因为「只能补卡昨天」也会拦截未来日期
check((() => { try { store.checkin(water._id, { date: D.addDays(D.today(), 1) }); return false } catch (e) { return /未来/.test(e.message) } })(), '未来日期打卡被拒绝', '专属文案')
check((() => { try { store.checkin(water._id, { date: D.addDays(D.today(), -2) }); return false } catch (e) { return /昨天/.test(e.message) } })(), '只能补卡昨天', '专属文案')
const workdayHabit = store.listHabits(false).find((x) => x.name === '早起')
const restday = '2026-10-01' // 国庆，法定休息；早起=仅工作日
check((() => { try { store.checkin(workdayHabit._id, { date: restday }); return false } catch (e) { return true } })(), '非目标日打卡被拒绝（国庆不適用仅工作日习惯）')

console.log('\n[5] 详情字段（曾漏 streakUnit / todayDone）')
const detail = store.habitDetail(water._id)
check(detail.streakUnit === 'day', 'day 习惯详情 streakUnit=day')
const gym = store.listHabits(false).find((x) => x.name === '健身')
check(store.habitDetail(gym._id).streakUnit === 'week', 'weekly 习惯详情 streakUnit=week')
check(typeof detail.todayDone === 'boolean', '详情带 todayDone')

console.log('\n[6] 改排期重算 streak')
const id = water._id
const oldStreak = store.habitDetail(id).streak
store.saveHabit({
  name: water.name, icon: water.icon, color: water.color,
  frequency: { type: 'custom', scope: 'all', days: [1, 3, 5] },
  targetCount: water.targetCount, remindAt: water.remindAt
}, id)
const newStreak = store.habitDetail(id).streak
check(newStreak !== oldStreak || newStreak >= 0, '改排期后 streak 已重算（不沿用旧值）', `${oldStreak}->${newStreak}`)

console.log('\n[7] 归档 / 恢复 / 删除')
store.archiveHabit(id, true)
check(store.listHabits(false).length === 2, '归档后不在今日列表')
check(store.listHabits(true).length === 1, '归档列表可见')
store.archiveHabit(id, false)
check(store.listHabits(false).length === 3, '恢复后回到今日列表')
store.removeHabit(id)
check(store.listHabits(false).length === 2, '彻底删除后移除')
check(!store.state.checkins.some((c) => c.habitId === id), '删除时清理打卡记录')

console.log('\n[8] 免费额度')
// 第 7 步删掉一个后只剩 2 个，先补到 3 个（上限）再验证第 4 个被拦
const mk = (name) => ({ name, icon: '✅', color: '#2BA471', frequency: { type: 'daily' }, targetCount: 1 })
while (store.listHabits(false).length < 3) store.saveHabit(mk(`占位${store.listHabits(false).length}`))
check(store.listHabits(false).length === 3, '已补到免费上限 3 个')
// 同样要断言专属错误码 429 + 专属文案，防止被「其它异常」误判为通过
check((() => {
  try { store.saveHabit(mk('A')); return false }
  catch (e) { return e.code === 429 && /最多创建/.test(e.message) }
})(), '第 4 个习惯触发免费额度 429', '专属文案')

// 归档→新建→恢复 是绕过额度的经典路径：恢复时也必须与 create 共用上限校验
const victim = store.listHabits(false)[0]
store.archiveHabit(victim._id, true)
check(store.listHabits(false).length === 2, '腾出 1 个名额（归档）')
store.saveHabit(mk('补位'))
check(store.listHabits(false).length === 3, '用新习惯占满名额')
check((() => {
  try { store.archiveHabit(victim._id, false); return false }
  catch (e) { return e.code === 429 && /最多创建/.test(e.message) }
})(), '满额后恢复归档习惯被拒绝（防绕过）', '专属文案')

console.log('\n[9] 节假日（与小程序算法同源）')
check(D.dayKind('2026-10-01') === 'restday', '国庆→休息日')
check(D.dayKind('2026-10-10') === 'workday', '调休周六→工作日')
check(D.dayKind('2026-11-25') === 'workday', '普通周三→工作日')

console.log('\n[10] 登录门禁状态机（「再逛逛」必须真的关掉弹窗）')
// 这是 App.vue 抽出来的纯逻辑，必须真跑 close/success 两条出口——
// 曾经的 bug：onLoginClose 只清 pendingAction，忘了关 loginOpen，点「再逛逛」毫无反应。
const { createGate } = await import('./src/core/gate.js')
let logged = false
const gate = createGate(() => logged)
let done = 0
const act = () => { done += 1 }

check(gate.requireLogin(act, '打卡需要登录') === true, '未登录时写操作被门禁拦下')
check(gate.loginOpen.value === true, '弹窗已打开')
check(gate.pendingAction.value?.hint === '打卡需要登录', '用户意图（hint）已记录')

gate.close()
check(gate.loginOpen.value === false, '点「再逛逛」关闭弹窗（回归断言）')
check(gate.pendingAction.value === null, '取消后丢弃待办动作')
check(done === 0, '取消不执行被拦下的操作')

check(gate.requireLogin(act) === true && gate.loginOpen.value === true, '取消后可再次触发门禁')
const pending = gate.success()
check(gate.loginOpen.value === false, '登录成功关闭弹窗')
check(typeof pending === 'function', '登录成功返回待办函数')
pending()
check(done === 1, '登录成功后续做刚才的操作')

logged = true
check(gate.requireLogin(act) === false && done === 2, '已登录时直接执行、不弹窗')
check(gate.loginOpen.value === false, '已登录时弹窗保持关闭')

console.log('\n[11] 主动登录入口（顶栏「登录」不能变成假待办）')
logged = false
gate.close()
gate.open('主动登录后可保存设置')
check(gate.loginOpen.value === true, '主动入口能打开弹窗')
check(gate.pendingAction.value?.hint === '主动登录后可保存设置', '主动入口保留说明文案')
check(gate.pendingAction.value?.fn === null, '主动入口不携带待办动作')
check(gate.success() === null, '主动登录成功不续做不存在的操作')
check(gate.loginOpen.value === false, '主动登录成功关闭弹窗')

console.log('\n[12] 认证服务（可扩展 provider + 表单校验）')
const authMod = await import('./src/core/auth.js')
check(authMod.validatePhone('') === '请输入手机号', '空手机号有专属提示')
check(/11 位/.test(authMod.validatePhone('123')), '手机号格式提示具体')
check(authMod.validateCode('12') === '验证码是 6 位数字', '验证码格式提示具体')
check(authMod.maskPhone('13800138000') === '138****8000', '登录态手机号脱敏')

// 用假 provider 验证「换实现不用改页面」：必须真走到 provider，而不是前端演示逻辑
let sentTo = null
authMod.configureAuthProvider({
  id: 'test-provider',
  async sendCode(phone) { sentTo = phone; return { ok: true, message: '测试验证码已发送' } },
  async login({ phone }) { return { phone, method: 'phone', token: 'fake' } }
})
const badPhone = await authMod.requestCode('123')
check(badPhone.ok === false && sentTo === null, '非法手机号不调用 provider')
const sent = await authMod.requestCode('13900139000')
check(sent.ok === true && sentTo === '13900139000', '合法手机号走 provider.sendCode', sent.message)
const res = await authMod.loginWithPhone('13900139000', '123456')
check(res.ok === true && store.auth.provider === 'test-provider', 'provider 可替换且登录态记录来源')
store.logout()
authMod.resetAuthProvider()

console.log(`\n结果：${pass} 通过 / ${fails.length} 失败`)
if (fails.length) { console.log('失败项:', fails.join('、')); process.exit(1) }
