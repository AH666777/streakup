<script setup>
import { computed, inject, ref } from 'vue'
import { store } from '../core/store.js'
import { PALETTES } from '../core/palette.js'
import * as D from '../core/schedule.js'
import { freqText, streakText } from '../core/display.js'
import ProgressRing from '../components/ProgressRing.vue'
import Heatmap from '../components/Heatmap.vue'

const app = inject('app')
const list = computed(() => store.listHabits(false))
const todayStr = D.today()
const dateText = computed(() => {
  const d = D.parse(todayStr)
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · 周${['日','一','二','三','四','五','六'][d.getDay()]}`
})
const needCount = computed(() => list.value.filter((h) => h.targetToday && h.needCheckin).length)
const doneCount = computed(() => list.value.filter((h) => h.todayDone).length)
const percent = computed(() => needCount.value ? Math.min(1, doneCount.value / needCount.value) : (list.value.length ? 1 : 0))
const dayHabits = computed(() => list.value.filter((h) => h.streakUnit === 'day'))
const maxStreak = computed(() => dayHabits.value.reduce((m, h) => Math.max(m, h.streak || 0), 0))

const checking = ref({})
// 侧栏热力图取第一个习惯自己的记录（listHabits 不含 dates 字段，必须单独取）
const sideHeat = computed(() => list.value.length ? store.heatmap(list.value[0]._id, 365) : { dates: [], counts: {} })

function doCheckin(h) {
  app.requireLogin(() => {
    if (h.todayDone) {
      // 已完成时点击 = 取消今天的打卡（与小程序一致）
      try {
        store.cancelCheckin(h._id, todayStr)
        app.toast('已取消今日打卡')
      } catch (e) { app.toast(e.message) }
      return
    }
    checking.value[h._id] = true
    try {
      store.checkin(h._id)
      app.toast('打卡成功')
    } catch (e) { app.toast(e.message) }
    finally { checking.value[h._id] = false }
  }, `打卡「${h.name}」需要登录。登录后会自动帮你完成这次打卡。`)
}

function goDetail(id) { app.go('/detail', { id }) }
function goCreate() { app.go('/edit') }
</script>

<template>
  <div class="two-col">
    <section>
      <div class="card">
        <div class="row-between">
          <div>
            <div style="font-size:20px;font-weight:700;margin-bottom:4px">今天</div>
            <div class="sub">{{ dateText }}</div>
          </div>
          <ProgressRing :percent="percent" :size="110" :dark="store.theme.mode === 'dark'" label="今日完成" />
        </div>
        <div style="display:flex;gap:24px;margin-top:16px;padding-top:16px;border-top:var(--border)">
          <div><div style="font-size:20px;font-weight:700;color:var(--green)">{{ maxStreak }}</div><div class="sub">最长连续（天）</div></div>
          <div><div style="font-size:20px;font-weight:700">{{ doneCount }}/{{ needCount }}</div><div class="sub">今日完成</div></div>
          <div><div style="font-size:20px;font-weight:700">{{ list.length }}</div><div class="sub">进行中习惯</div></div>
        </div>
      </div>

      <div class="row-between" style="margin:18px 4px 10px">
        <span class="card-title">今日待打卡</span>
        <span class="sub">点习惯看详情，点右侧按钮打卡</span>
      </div>

      <div v-if="!list.length" class="card empty">
        <div class="empty-icon">🌱</div>
        <div>还没有习惯</div>
        <div class="sub" style="margin:6px 0 14px">从一个小习惯开始，先做起来比做好更重要</div>
        <button class="btn btn-primary" @click="goCreate">新建习惯</button>
      </div>

      <div
        v-for="h in list" :key="h._id"
        class="habit-card" :class="{ inactive: !h.targetToday }"
        @click="goDetail(h._id)"
      >
        <div class="habit-icon" :style="{ background: h.color + '1A', color: h.color }">{{ h.icon }}</div>
        <div class="habit-body">
          <div class="habit-name">{{ h.name }}</div>
          <div class="habit-tags">
            <span class="tag tag-streak">🔥 {{ streakText(h.streak, h.streakUnit) }}</span>
            <span class="tag" v-if="freqText(h.frequency)">{{ freqText(h.frequency) }}</span>
            <span class="tag" v-if="h.streakUnit === 'week' && !h.weekMet">本周 {{ h.weekDone }}/{{ h.weekTotal }}</span>
            <span class="tag tag-done" v-if="h.weekMet">✓ 本周已达成</span>
            <span class="tag tag-rest" v-if="!h.targetToday">今日不适用</span>
            <span class="tag" v-if="h.remindAt">⏰ {{ h.remindAt }}</span>
          </div>
        </div>
        <button
          class="checkin-btn" :class="{ done: h.todayDone }"
          :disabled="!h.needCheckin && !h.todayDone"
          @click.stop="doCheckin(h)"
        >
          {{ h.todayDone ? '✓ 已完成' : (h.needCheckin ? (h.todayCount ? `+${h.todayCount}/${h.targetCount}` : '打卡') : '今日无需') }}
        </button>
      </div>

      <button class="fab" @click="goCreate">＋</button>
    </section>

    <aside>
      <div class="card">
        <div class="card-title" style="margin-bottom:12px">打卡热力图</div>
        <Heatmap
          v-if="list.length"
          :dates="sideHeat.dates" :counts="sideHeat.counts" :target-count="list[0].targetCount"
        />
        <div class="sub" style="margin-top:8px">点开单个习惯可查看它自己的热力图与精确次数</div>
      </div>
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">关于演示模式</div>
        <p class="sub" style="line-height:1.7;margin:0">
          当前展示的是演示数据，不存在云端。你可以浏览所有页面；
          打卡、新建、编辑等操作会提示登录。登录数据仅保存在本机浏览器。
        </p>
      </div>
    </aside>
  </div>
</template>
