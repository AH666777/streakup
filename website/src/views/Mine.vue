<script setup>
import { computed, inject, ref } from 'vue'
import { store } from '../core/store.js'

const app = inject('app')
const logged = computed(() => store.auth.logged)
const themeMode = computed(() => store.theme.mode)
const activeCount = computed(() => store.listHabits(false).length)

function changeTheme(mode) { store.setTheme(mode) }
function doLogin() { app.requireLogin(() => {}, '登录后可保存你的设置与数据') }
function doLogout() {
  store.logout()
  app.toast('已退出登录，仍可浏览演示数据')
}
function goArchive() { app.go('/archive') }
function exportCsv() {
  app.requireLogin(() => {
    const habits = store.listHabits(false)
    const rows = [['习惯', '频次', '累计次数', '当前连续', '最长连续']]
    habits.forEach((h) => {
      rows.push([h.name, JSON.stringify(h.frequency), h.totalCount, h.streak, h.maxStreak])
    })
    const csv = '\uFEFF' + rows.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = '日帧-习惯数据.csv'
    a.click()
    URL.revokeObjectURL(a.href)
    app.toast('已导出 CSV')
  }, '导出数据需要登录。')
}
function resetDemo() {
  if (!window.confirm('重置演示数据？你在本机新建/打卡的数据会被清除。')) return
  store.resetDemo()
  app.toast('演示数据已重置')
}
</script>

<template>
  <div class="page-narrow">
    <div class="rise" style="margin-bottom:18px">
      <div class="eyebrow">设置</div>
      <h1 class="page-title">我的</h1>
      <p class="page-lead">你的节奏，你自己定。</p>
    </div>
    <div class="card rise rise-1">
      <div class="row-between">
        <div>
          <div style="font-size:18px;font-weight:700">{{ logged ? '已登录' : '演示模式' }}</div>
          <div class="sub" style="margin-top:4px">
            {{ logged ? `手机号 ${store.auth.phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2')}` : '未登录 · 可浏览全部功能' }}
          </div>
        </div>
        <button v-if="!logged" class="btn btn-primary" @click="doLogin">登录</button>
        <button v-else class="btn btn-ghost" @click="doLogout">退出登录</button>
      </div>
      <p class="sub" style="margin:14px 0 0;line-height:1.7">
        {{ logged
          ? '当前登录态保存在本机浏览器，为演示实现。后期接入真实短信与云开发身份后，数据将跨设备同步。'
          : '你可以自由浏览所有页面和数据；打卡、新建、编辑等操作会要求登录。' }}
      </p>
    </div>

    <div class="card rise">
      <div class="card-title" style="margin-bottom:10px">主题</div>
      <div class="seg">
        <button v-for="t in [{v:'light',l:'浅色'},{v:'dark',l:'深色'},{v:'system',l:'跟随系统'}]" :key="t.v"
          class="seg-item" :class="{ active: themeMode === t.v }" @click="changeTheme(t.v)">{{ t.l }}</button>
      </div>
    </div>

    <div class="card rise">
      <div class="card-title" style="margin-bottom:10px">数据</div>
      <div class="field" @click="goArchive" style="cursor:pointer">
        <span class="field-label">已归档习惯</span>
        <span class="field-value sub">查看与恢复 →</span>
      </div>
      <div class="field" @click="exportCsv" style="cursor:pointer">
        <span class="field-label">导出数据</span>
        <span class="field-value sub">CSV 文件 →</span>
      </div>
      <div class="field" @click="resetDemo" style="cursor:pointer">
        <span class="field-label">重置演示数据</span>
        <span class="field-value sub">恢复初始种子 →</span>
      </div>
      <div class="hint">当前有 {{ activeCount }} 个进行中的习惯</div>
    </div>

    <div class="card rise">
      <div class="card-title" style="margin-bottom:8px">关于</div>
      <p class="sub" style="line-height:1.7;margin:0">
        日帧（StreakUp）· 把日子一帧一帧存下来。<br />
        网站端 v0.1 演示版 —— 功能与小程序一致，登录为本地演示态，微信登录待企业主体资质后接入。
      </p>
    </div>
  </div>
</template>
