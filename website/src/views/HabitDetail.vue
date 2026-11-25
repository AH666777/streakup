<script setup>
import { computed, inject } from 'vue'
import { store } from '../core/store.js'
import * as D from '../core/schedule.js'
import { freqText, streakText } from '../core/display.js'
import Heatmap from '../components/Heatmap.vue'

const app = inject('app')
const id = computed(() => app.route.value.params.id)
const h = computed(() => {
  try { return store.habitDetail(id.value) } catch (e) { return null }
})
const detail = computed(() => {
  if (!h.value) return null
  const hm = store.heatmap(id.value, 365)
  return { ...h.value, hm }
})

function edit() { app.go('/edit', { id: id.value }) }
function archive() {
  app.requireLogin(() => {
    try {
      store.archiveHabit(id.value, true)
      app.toast('已归档，可在「我的 - 已归档习惯」恢复')
      app.go('/today')
    } catch (e) { app.toast(e.message) }
  }, '归档习惯需要登录。')
}
function doCheckin() {
  app.requireLogin(() => {
    try {
      if (h.value.todayDone) { store.cancelCheckin(id.value, D.today()); app.toast('已取消') }
      else { store.checkin(id.value); app.toast('打卡成功') }
    } catch (e) { app.toast(e.message) }
  }, '打卡需要登录。')
}
</script>

<template>
  <div v-if="detail">
    <div class="card rise">
      <div class="row-between">
        <div style="display:flex;align-items:center;gap:14px">
          <div class="habit-icon" :style="{ background: detail.color + '1A', color: detail.color }">{{ detail.icon }}</div>
          <div>
            <div style="font-size:20px;font-weight:700">{{ detail.name }}</div>
            <div class="sub" style="margin-top:4px">{{ freqText(detail.frequency) }} · 每日 {{ detail.targetCount }} 次</div>
          </div>
        </div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-ghost" @click="edit">编辑</button>
          <button class="btn btn-primary" @click="doCheckin">{{ detail.todayDone ? '取消今日' : '打卡' }}</button>
        </div>
      </div>
      <div style="display:flex;gap:28px;margin-top:20px;padding-top:18px;border-top:var(--border)">
        <div><div style="font-size:22px;font-weight:700;color:var(--green)">{{ detail.streak }}</div><div class="sub">{{ streakText(0, detail.streakUnit).split(' ')[1] }}</div></div>
        <div><div style="font-size:22px;font-weight:700">{{ detail.maxStreak || 0 }}</div><div class="sub">最长连续</div></div>
        <div><div style="font-size:22px;font-weight:700">{{ detail.totalCount }}</div><div class="sub">累计次数</div></div>
        <div><div style="font-size:22px;font-weight:700">{{ detail.weekDone }}/{{ detail.weekTotal }}</div><div class="sub">本周进度</div></div>
      </div>
    </div>

    <div class="card rise">
      <div class="card-title" style="margin-bottom:12px">打卡热力图</div>
      <Heatmap :dates="detail.hm.dates" :counts="detail.hm.counts" :target-count="detail.targetCount" />
    </div>

    <div class="card rise">
      <div class="card-title" style="margin-bottom:8px">管理</div>
      <p class="sub" style="line-height:1.7">
        归档后这个习惯不再出现在今日列表，历史数据保留，可随时在「我的 - 已归档习惯」恢复。
      </p>
      <button class="btn btn-ghost" style="margin-top:12px" @click="archive">归档这个习惯</button>
    </div>
  </div>
  <div v-else class="card empty">习惯不存在或已被删除</div>
</template>
