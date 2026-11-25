<script setup>
import { ref, computed, onMounted, provide } from 'vue'
import { store } from './core/store.js'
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
const loginOpen = ref(false)
const pendingAction = ref(null)
const toastRef = ref(null)

/**
 * requireLogin —— 所有写操作的统一入口。
 * 已登录：直接执行 fn；未登录：弹登录框，登录成功后自动续做刚才的操作。
 * 这样「不登录也能看，要用才登录」的体验是连贯的，不会丢失用户意图。
 */
function requireLogin(fn, hint) {
  if (store.auth.logged) { fn(); return }
  pendingAction.value = { fn, hint }
  loginOpen.value = true
}

function onLoginSuccess() {
  loginOpen.value = false
  toastRef.value?.show('登录成功，已继续刚才的操作')
  const p = pendingAction.value
  pendingAction.value = null
  if (p && typeof p.fn === 'function') {
    // 等弹窗关闭、状态更新后再执行
    setTimeout(() => p.fn(), 100)
  }
}
function onLoginClose() { pendingAction.value = null }

provide('app', {
  go, requireLogin,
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
      <nav class="nav" v-if="isMainNav">
        <button
          v-for="n in navItems" :key="n.path"
          class="nav-item" :class="{ active: route.path === n.path }"
          @click="go(n.path)"
        >{{ n.label }}</button>
      </nav>
      <button v-else class="nav-item" @click="go('/today')">← 返回今日</button>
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
