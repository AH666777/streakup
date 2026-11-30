/**
 * 网站端认证服务 —— 登录流程与登录态的唯一入口。
 *
 * 为什么独立成模块：
 * 1. 门禁（core/gate.js）只管「要不要拦」，不关心「怎么登录」；
 * 2. 数据层（core/store.js）只管业务数据，不承载认证协议；
 * 3. 真接短信 / CloudBase / 自建后端时，只需替换 provider，页面组件不用改。
 *
 * 当前 provider 是演示态：不发短信、不上传信息，登录态只存本机。
 */

import { reactive, computed } from 'vue'

const KEY_AUTH = 'streakup:web:auth'
const EMPTY = { logged: false, phone: '', method: '', at: 0, provider: 'demo', status: 'idle' }

function read() {
  try {
    const raw = localStorage.getItem(KEY_AUTH)
    return raw ? JSON.parse(raw) : {}
  } catch (e) {
    return {}
  }
}

function persist() {
  try { localStorage.setItem(KEY_AUTH, JSON.stringify(authState)) } catch (e) { /* 隐私模式下静默失败 */ }
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }

function normalizeError(e) {
  if (!e) return '操作失败，请稍后重试'
  if (typeof e === 'string') return e
  return e.msg || e.message || '操作失败，请稍后重试'
}

/* ---------------- 表单校验：返回具体文案，供输入框下方直接展示 ---------------- */
export function validatePhone(value) {
  const v = String(value == null ? '' : value).trim()
  if (!v) return '请输入手机号'
  if (!/^1\d{10}$/.test(v)) return '请输入 11 位、以 1 开头的手机号'
  return ''
}

export function validateCode(value) {
  const v = String(value == null ? '' : value).trim()
  if (!v) return '请输入验证码'
  if (!/^\d{6}$/.test(v)) return '验证码是 6 位数字'
  return ''
}

export function maskPhone(phone) {
  const v = String(phone || '')
  return /^1\d{10}$/.test(v) ? v.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2') : v
}

/* ---------------- Provider：接真实认证时替换这一段 ----------------
 * 约定（每个方法都可以是 async）：
 *   sendCode(phone)        -> { ok, message?, error? }
 *   login({ phone, code }) -> { phone, method, ...extra }
 *   loginByWechat()        -> { phone, method, ...extra }
 * 抛出的 Error.message 会直接展示给用户，所以后端文案要可阅读。
 */
function createDemoProvider() {
  return {
    id: 'demo',
    async sendCode() {
      await sleep(420)
      return { ok: true, message: '演示验证码已生成：输入任意 6 位数字即可登录（不会真的发短信）' }
    },
    async login({ phone, code }) {
      await sleep(260)
      // 这里再校验一次：即使有人绕过 UI 直接调模块，也不会把脏数据写进登录态
      const phoneErr = validatePhone(phone)
      if (phoneErr) throw new Error(phoneErr)
      const codeErr = validateCode(code)
      if (codeErr) throw new Error(codeErr)
      return { phone: String(phone).trim(), method: 'phone' }
    },
    async loginByWechat() {
      throw new Error('微信扫码登录需企业主体资质，当前为演示版，请先用手机号登录')
    }
  }
}

/**
 * 可选的真实 HTTP provider 模板：不启用，但把扩展点写清楚，
 * 后期有后端时 configureAuthProvider(createHttpProvider({ baseUrl: '...' })) 即可。
 */
export function createHttpProvider({ baseUrl = '', sendCodePath = '/auth/send-code', loginPath = '/auth/login', wechatPath = '/auth/wechat' } = {}) {
  const url = (path) => `${String(baseUrl).replace(/\/$/, '')}${path}`
  async function post(path, body) {
    const res = await fetch(url(path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || (data.code != null && data.code !== 0)) {
      throw new Error(data.msg || data.message || '认证服务暂时不可用')
    }
    return data.data || data
  }
  return {
    id: 'http',
    async sendCode(phone) {
      await post(sendCodePath, { phone })
      return { ok: true, message: '验证码已发送，请注意查收' }
    },
    async login({ phone, code }) {
      const data = await post(loginPath, { phone, code })
      return { phone: data.phone || phone, method: 'phone', ...data }
    },
    async loginByWechat() {
      const data = await post(wechatPath, {})
      return { phone: data.phone || '', method: 'wechat', ...data }
    }
  }
}

let provider = createDemoProvider()

/** 注入真实认证实现；缺 login() 视为无效 provider，避免接入时静默走回演示态 */
export function configureAuthProvider(next) {
  if (!next || typeof next.login !== 'function') throw new Error('认证 provider 必须实现 login()')
  provider = { ...next, id: next.id || 'custom' }
  return provider
}

export function resetAuthProvider() { provider = createDemoProvider() }
export function authProviderId() { return provider.id }

/* ---------------- 登录态 ----------------
 * 注意：读取本地缓存后强制 status='idle'。
 * 如果上次页面在「发送中 / 提交中」被关掉，恢复时不能让按钮永久转圈。
 */
const saved = read()
export const authState = reactive({
  ...EMPTY,
  ...saved,
  status: 'idle',
  provider: saved.provider || 'demo'
})
export const isLoggedIn = computed(() => authState.logged)

export async function requestCode(phone) {
  const error = validatePhone(phone)
  if (error) return { ok: false, error }
  if (authState.status === 'sending') return { ok: false, error: '验证码正在发送，请稍候' }

  authState.status = 'sending'
  try {
    // 有些 provider 不需要单独发码（例如后端返回一次性登录链接），缺省视为成功
    const res = provider.sendCode ? await provider.sendCode(String(phone).trim()) : { ok: true }
    return res && res.ok === false
      ? { ok: false, error: res.error || '验证码发送失败' }
      : { ok: true, message: (res && res.message) || '验证码已发送' }
  } catch (e) {
    return { ok: false, error: normalizeError(e) }
  } finally {
    authState.status = 'idle'
  }
}

export async function loginWithPhone(phone, code) {
  const error = validatePhone(phone) || validateCode(code)
  if (error) return { ok: false, error }
  if (authState.status === 'submitting') return { ok: false, error: '正在登录，请稍候' }

  authState.status = 'submitting'
  try {
    const data = await provider.login({ phone: String(phone).trim(), code: String(code).trim() }) || {}
    Object.assign(authState, {
      logged: true,
      phone: data.phone || String(phone).trim(),
      method: data.method || 'phone',
      at: Date.now(),
      provider: provider.id,
      status: 'idle'
    })
    persist()
    return { ok: true, data }
  } catch (e) {
    return { ok: false, error: normalizeError(e) }
  } finally {
    if (authState.status === 'submitting') authState.status = 'idle'
  }
}

export async function loginWithWechat() {
  if (authState.status === 'submitting') return { ok: false, error: '正在登录，请稍候' }
  authState.status = 'submitting'
  try {
    if (!provider.loginByWechat) throw new Error('当前认证方式不支持微信登录')
    const data = await provider.loginByWechat() || {}
    Object.assign(authState, {
      logged: true,
      phone: data.phone || '',
      method: 'wechat',
      at: Date.now(),
      provider: provider.id,
      status: 'idle'
    })
    persist()
    return { ok: true, data }
  } catch (e) {
    return { ok: false, error: normalizeError(e) }
  } finally {
    if (authState.status === 'submitting') authState.status = 'idle'
  }
}

export function logout() {
  Object.assign(authState, EMPTY)
  persist()
}
