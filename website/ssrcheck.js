/**
 * 组件渲染自检：用 Vite SSR 加载器 + Vue renderToString 真挂载 6 个页面，
 * 抓「模板引用了不存在的字段」这类静默错误。
 * 小程序 WXML 对这类错误完全静默（渲染成空白），Vue 模板也类似——必须真渲染。
 *
 * 运行：node website/ssrcheck.js
 */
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
globalThis.window = {
  matchMedia: () => ({ matches: false }),
  document: globalThis.document,
  location: { hash: '#/today' },
  addEventListener() {}, scrollTo() {}, confirm: () => false
}

const { createServer } = await import('vite')
const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })

// vue / server-renderer 用 Node 原生 import（Vite ssrLoadModule 走 node_modules 路径会报 module is not defined）
const { createSSRApp, h, ref, provide } = await import('vue')
const { renderToString } = await import('@vue/server-renderer')
const { store } = await vite.ssrLoadModule('/src/core/store.js')

const appRef = ref({ path: '/today', params: {} })
function provideCtx() {
  provide('app', { go() {}, requireLogin(fn) { fn && fn() }, toast() {}, route: appRef })
}

const cases = [
  { name: '今日页', file: '/src/views/Today.vue', must: ['今日待打卡', '早起', '喝水', '健身', '打卡热力图', '欢迎回来', '把日子一帧一帧存下来。'] },
  { name: '统计页', file: '/src/views/Stats.vue', must: ['近 16 周完成率', '数据概览', '本周'] },
  { name: '我的页', file: '/src/views/Mine.vue', must: ['演示模式', '主题', '已归档习惯', '导出数据'] },
  { name: '归档页', file: '/src/views/Archive.vue', must: ['已归档习惯', '还没有归档的习惯'] },
  { name: '编辑页', file: '/src/views/HabitEdit.vue', must: ['习惯名称', '适用日期', '打卡频次', '创建习惯'] }
]

let pass = 0
const fails = []
async function render(name, file, must, props = {}) {
  const mod = await vite.ssrLoadModule(file)
  const Comp = mod.default
  const app = createSSRApp({ setup() { provideCtx(); return () => h(Comp, props) } })
  try {
    const html = await renderToString(app)
    const missing = must.filter((t) => !html.includes(t))
    if (missing.length) { fails.push(name); console.log(`  FAIL ${name} 缺少文案: ${missing.join('、')}`) }
    else { pass += 1; console.log(`  PASS ${name}（${html.length} 字符）`) }
  } catch (e) {
    fails.push(name); console.log(`  FAIL ${name} 渲染异常: ${e.message}`)
  }
}

for (const c of cases) await render(c.name, c.file, c.must)

appRef.value = { path: '/detail', params: { id: store.listHabits(false)[0]._id } }
await render('详情页', '/src/views/HabitDetail.vue', ['打卡热力图', '累计次数', '归档这个习惯'])

// 登录弹窗与顶栏入口：SSR 断言文案都在，避免「模板字段写错→静默空白」
await render('登录弹窗', '/src/components/LoginSheet.vue',
  ['登录后继续使用', '手机号', '验证码', '获取验证码', '再逛逛', '微信登录'],
  { open: true, hint: '打卡需要登录' })
await render('应用外壳', '/src/App.vue',
  ['演示模式', '登录', '今日待打卡', '把日子一帧一帧存下来。'])

console.log(`\n结果：${pass} 通过 / ${fails.length} 失败`)
await vite.close()
process.exit(fails.length ? 1 : 0)
