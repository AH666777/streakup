<script setup>
import { computed, inject } from 'vue'
import { store } from '../core/store.js'
import { freqText } from '../core/display.js'

const app = inject('app')
const list = computed(() => store.listHabits(true))

function restore(h) {
  app.requireLogin(() => {
    try { store.archiveHabit(h._id, false); app.toast('已恢复到今日列表') }
    catch (e) { app.toast(e.message) }
  }, '恢复习惯需要登录。')
}
function remove(h) {
  app.requireLogin(() => {
    if (!window.confirm(`彻底删除「${h.name}」？历史打卡记录会一并删除，不可恢复。`)) return
    store.removeHabit(h._id)
    app.toast('已彻底删除')
  }, '彻底删除习惯需要登录。')
}
</script>

<template>
  <div class="page-narrow">
    <div class="row-between rise" style="margin-bottom:16px">
      <div>
        <div class="eyebrow">归档</div>
        <h1 class="page-title" style="font-size:24px">已归档习惯</h1>
      </div>
      <button class="btn btn-ghost" @click="app.go('/today')">返回今日</button>
    </div>
    <div v-if="!list.length" class="card empty rise rise-1">
      <div class="empty-icon">📦</div>
      <div>还没有归档的习惯</div>
      <div class="sub" style="margin-top:6px">归档的习惯会出现在这里，可随时恢复</div>
    </div>
    <div v-for="h in list" :key="h._id" class="habit-card rise">
      <div class="habit-icon" :style="{ background: h.color + '1A', color: h.color }">{{ h.icon }}</div>
      <div class="habit-body">
        <div class="habit-name">{{ h.name }}</div>
        <div class="sub">{{ freqText(h.frequency) }} · 累计 {{ h.totalCount }} 次</div>
      </div>
      <button class="btn btn-ghost" @click="restore(h)">恢复</button>
      <button class="btn btn-ghost" style="color:var(--danger)" @click="remove(h)">删除</button>
    </div>
    <p class="sub" style="margin-top:16px;line-height:1.7">
      归档不删除历史数据，统计仍包含归档前的记录。恢复后习惯重新出现在今日列表；
      免费版最多同时保留 3 个进行中的习惯。
    </p>
  </div>
</template>
