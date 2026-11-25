import { ref } from 'vue'

/**
 * 登录门禁状态机 —— 从 App.vue 抽出，便于在 Node 里真跑断言。
 *
 * 产品规则：游客可浏览一切，写操作才要求登录；未登录点写操作时记住用户意图，
 * 登录成功后自动续做；点「再逛逛」或遮罩则丢弃意图并关闭弹窗。
 *
 * ⚠️ close() 必须同时做两件事：关弹窗 + 清待办。
 *    曾经只清了 pendingAction 忘了关 loginOpen，用户点「再逛逛」看起来毫无反应。
 *    这类「状态机少写一个赋值」的 bug 静态看代码极易漏，所以独立成模块加断言。
 *
 * @param {() => boolean} isLogged 读取当前登录态的函数（必须传函数，不能传布尔值快照）
 */
export function createGate(isLogged) {
  const loginOpen = ref(false)
  const pendingAction = ref(null)

  /** 写操作统一入口。返回 true 表示被门禁拦下（已弹窗），false 表示直接执行了 */
  function requireLogin(fn, hint) {
    if (isLogged()) { fn(); return false }
    pendingAction.value = { fn, hint }
    loginOpen.value = true
    return true
  }

  /** 取消：关弹窗 + 丢弃待办，绝不执行被拦下的操作 */
  function close() {
    loginOpen.value = false
    pendingAction.value = null
  }

  /** 登录成功：关弹窗，返回待办函数交给调用方续做（避免在状态机里 Sleep） */
  function success() {
    loginOpen.value = false
    const p = pendingAction.value
    pendingAction.value = null
    return p && typeof p.fn === 'function' ? p.fn : null
  }

  return { loginOpen, pendingAction, requireLogin, close, success }
}
