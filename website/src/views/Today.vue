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

// Hero 文案随完成度变化——比固定"今天"更有情绪反馈，但不加任何交互负担
const heroTitle = computed(() => {
  if (!list.value.length) return '从一个小习惯开始'
  if (needCount.value === 0) return '今天没有待办'
  if (doneCount.value >= needCount.value) return '今天，全部完成'
  return `今天，还有 ${needCount.value - doneCount.value} 件事`
})
const heroSub = computed(() => {
  if (!list.value.length) return '先做起来，比做好更重要。新建一个习惯，开始记录你的第一帧。'
  if (needCount.value === 0) return '按你的排期，今天不需要打卡。习惯不是每天都要做，合适的节奏才能长久。'
  if (doneCount.value >= needCount.value) return '每一帧都算数。今天已经交了答卷，明天继续。'
  return '把今天过好，就是把日子一帧一帧存下来。'
})

// 首屏欢迎语：按时段问候，比固定「欢迎回来」多一点被看见的感觉
const greeting = computed(() => {
  const h = new Date().getHours()
  if (h < 6) return '夜深了'
  if (h < 11) return '早上好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
})
const welcomeSlogan = '把日子一帧一帧存下来。'

const checking = ref({})
// 侧栏热力图取第一个习惯自己的记录（listHabits 不含 dates 字段，必须单独取）
const sideHeat = computed(() => list.value.length ? store.heatmap(list.value[0]._id, 365) : { dates: [], counts: {} })
const sideTotal = computed(() => Object.values(sideHeat.value.counts).reduce((a, b) => a + b, 0))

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
      <div class="hero rise">
        <div class="hero-top">
          <div class="hero-main">
            <div class="hero-kicker enter-1">
              <span class="welcome-dot" aria-hidden="true"></span>
              <span class="welcome-text">{{ greeting }}，欢迎回来</span>
              <span class="date-chip">{{ dateText }}</span>
            </div>
            <h1 class="hero-title enter-2">{{ heroTitle }}</h1>
            <p class="hero-slogan enter-3">{{ welcomeSlogan }}</p>
            <p class="hero-sub enter-3">{{ heroSub }}</p>
            <div class="stat-grid hero-stats enter-4">
              <div class="stat">
                <span class="stat-num stat-fire">🔥 {{ maxStreak }}</span>
                <span class="stat-label">最长连续（天）</span>
              </div>
              <div class="stat">
                <span class="stat-num">{{ doneCount }}<span class="stat-total">/{{ needCount }}</span></span>
                <span class="stat-label">今日完成</span>
              </div>
              <div class="stat">
                <span class="stat-num">{{ list.length }}</span>
                <span class="stat-label">进行中习惯</span>
              </div>
            </div>
          </div>
          <div class="hero-ring enter-5">
            <ProgressRing :percent="percent" :size="132" :dark="store.theme.mode === 'dark'" label="今日完成" />
          </div>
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
        v-for="(h, i) in list" :key="h._id"
        class="habit-card rise"
        :class="[`rise-${Math.min(i + 1, 6)}`, { inactive: !h.targetToday, 'is-done': h.todayDone }]"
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
      <div class="card rise rise-2">
        <div class="row-between" style="margin-bottom:14px">
          <div>
            <div class="card-title">打卡热力图</div>
            <div class="sub" style="margin-top:2px">过去一年 · {{ list[0]?.name || '—' }}</div>
          </div>
          <div style="text-align:right">
            <div style="font-size:19px;font-weight:750;color:var(--green)">{{ sideTotal }}</div>
            <div class="sub" style="font-size:10px">累计打卡</div>
          </div>
        </div>
        <Heatmap
          v-if="list.length"
          :dates="sideHeat.dates" :counts="sideHeat.counts" :target-count="list[0].targetCount"
        />
        <div class="sub" style="margin-top:10px">点开单个习惯可查看它自己的热力图与精确次数</div>
      </div>
      <div class="card rise rise-3">
        <div class="card-title" style="margin-bottom:8px">关于演示模式</div>
        <p class="sub" style="line-height:1.75;margin:0">
          当前展示的是演示数据，不存在云端。你可以浏览所有页面；打卡、新建、编辑等操作会提示登录。
          登录数据仅保存在本机浏览器，不会上传。
        </p>
      </div>
    </aside>
  </div>
</template>
