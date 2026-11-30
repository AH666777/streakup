<script setup>
import { ref, computed, onMounted, provide } from 'vue'
import { store } from './core/store.js'
import { createGate } from './core/gate.js'
import { maskPhone } from './core/auth.js'
import LoginSheet from './components/LoginSheet.vue'
import Toast from './components/Toast.vue'
import Today from './views/Today.vue'
import Stats from './views/Stats.vue'
import Mine from './views/Mine.vue'
import HabitDetail from './views/HabitDetail.vue'
import HabitEdit from './views/HabitEdit.vue'
import Archive from './views/Archive.vue'

/* ---------------- 路由（轻量 hash 路由，避免引入 vue-router） ---------------- */
const route = ref(parseHash())
function parseHash() {
  const raw = (window.location.hash || '#/today').slice(1)
  const [path, query] = raw.split('?')
  const params = {}
  if (query) new URLSearchParams(query).forEach((v, k) => { params[k] = v })
  return { path: path || '/today', params }
}
function go(path, params = {}) {
  const q = Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''
  window.location.hash = `#${path}${q}`
}
window.addEventListener('hashchange', () => { route.value = parseHash(); window.scrollTo(0, 0) })

const currentView = computed(() => {
  switch (route.value.path) {
    case '/stats': return Stats
    case '/mine': return Mine
    case '/detail': return HabitDetail
    case '/edit': return HabitEdit
    case '/archive': return Archive
    default: return Today
  }
})
const navItems = [
  { path: '/today', label: '今日' },
  { path: '/stats', label: '统计' },
  { path: '/mine', label: '我的' }
]
const isMainNav = computed(() => ['/today', '/stats', '/mine'].includes(route.value.path))

/* ---------------- 登录门禁：游客可浏览，写操作才要求登录 ---------------- */
// 门禁状态机独立成模块，close/success 两条出口都有断言覆盖（见 selftest.js [10]）
const gate = createGate(() => store.auth.logged)
const { loginOpen, pendingAction } = gate
const toastRef = ref(null)

/**
 * requireLogin —— 所有写操作的统一入口。
 * 已登录：直接执行 fn；未登录：弹登录框，登录成功后自动续做刚才的操作。
 * 这样「不登录也能看，要用才登录」的体验是连贯的，不会丢失用户意图。
 */
function requireLogin(fn, hint) { gate.requireLogin(fn, hint) }

/** 主动登录入口：顶栏按钮 / 「我的」页按钮都走这里，不携带待办动作 */
function openLogin(hint) { gate.open(hint) }

const maskedPhone = computed(() => maskPhone(store.auth.phone))
function doLogout() {
  store.logout()
  toastRef.value?.show('已退出登录，仍可浏览演示数据')
}

function onLoginSuccess() {
  const fn = gate.success()
  // 只有「写操作被拦下」才有待办；主动登录不该弹「已继续刚才的操作」
  toastRef.value?.show(fn ? '登录成功，已继续刚才的操作' : '登录成功，欢迎回来')
  if (fn) setTimeout(fn, 100)
}
function onLoginClose() { gate.close() }

provide('app', {
  go, requireLogin, openLogin,
  toast: (msg) => toastRef.value?.show(msg),
  route
})

onMounted(() => { store.applyTheme() })
</script>

<template>
  <header class="app-header">
    <div class="header-inner">
      <div class="brand" @click="go('/today')" style="cursor:pointer">
        <span class="brand-mark">◧</span><span>日帧</span>
        <span v-if="!store.auth.logged" class="demo-badge">演示模式</span>
      </div>
      <nav class="nav" v-if="isMainNav" aria-label="主导航">
        <button
          v-for="n in navItems" :key="n.path"
          class="nav-item" :class="{ active: route.path === n.path }"
          @click="go(n.path)"
        >{{ n.label }}</button>
      </nav>
      <button v-else class="nav-item back-btn" @click="go('/today')">← 返回今日</button>

      <!-- 登录入口常驻顶栏：游客随时可登录，登录后展示脱敏手机号与退出入口 -->
      <div class="header-auth">
        <template v-if="store.auth.logged">
          <span class="user-chip" :title="`已登录 · ${store.auth.method === 'wechat' ? '微信' : '手机号'}`">
            <span class="user-avatar">帧</span>
            <span class="user-phone">{{ store.auth.method === 'wechat' ? '微信用户' : maskedPhone }}</span>
          </span>
          <button class="btn btn-text btn-sm" @click="doLogout">退出</button>
        </template>
        <button v-else class="btn btn-ghost btn-sm" @click="openLogin()">登录</button>
      </div>
    </div>
  </header>

  <main class="page" :class="{ 'page-narrow': !isMainNav }">
    <component :is="currentView" :key="route.path + JSON.stringify(route.params)" />
  </main>

  <LoginSheet
    :open="loginOpen"
    :hint="pendingAction?.hint"
    @success="onLoginSuccess"
    @close="onLoginClose"
  />
  <Toast ref="toastRef" />
</template>
