<script setup>
import { computed, ref } from 'vue'
import * as D from '../core/schedule.js'
import { PALETTES } from '../core/palette.js'

const props = defineProps({
  dates: { type: Array, default: () => [] },
  counts: { type: Object, default: () => ({}) },
  targetCount: { type: Number, default: 1 },
  days: { type: Number, default: 365 }
})

const dark = computed(() => document.documentElement.getAttribute('data-theme') === 'dark')
const palette = computed(() => PALETTES[dark.value ? 'dark' : 'light'])
const hover = ref(null)

const cells = computed(() => {
  const todayStr = D.today()
  const set = new Set(props.dates)
  const start = D.addDays(todayStr, -(props.days - 1))
  // 从周一对齐的格子开始，保证每列 7 行
  const first = D.addDays(start, -(D.isoWeekday(start) - 1))
  const out = []
  let d = first
  while (d <= todayStr) {
    const n = set.has(d) ? (props.counts[d] || 1) : 0
    let level = 0
    if (n > 0) {
      const t = props.targetCount || 1
      level = Math.min(4, Math.max(1, Math.ceil((n / t) * 3)))
    }
    out.push({
      date: d,
      level,
      future: d > todayStr,
      count: n,
      color: d > todayStr
        ? palette.value.heatFuture
        : palette.value.heatLevels[level]
    })
    d = D.addDays(d, 1)
  }
  return out
})

function onEnter(c) { if (!c.future && c.count) hover.value = c }
function onLeave() { hover.value = null }
</script>

<template>
  <div>
    <div class="heatmap" @mouseleave="onLeave">
      <div
        v-for="c in cells" :key="c.date"
        class="heat-cell" :style="{ background: c.color }"
        @mouseenter="onEnter(c)"
        :title="c.date"
      />
    </div>
    <div class="heat-legend">
      <span>{{ hover ? `${hover.date} · ${hover.count} 次` : '过去一年' }}</span>
      <span style="margin-left:auto;display:flex;gap:3px;align-items:center">
        少
        <i v-for="lv in [0,1,2,3,4]" :key="lv" class="heat-cell" :style="{ background: palette.heatLevels[lv] }" />
        多
      </span>
    </div>
  </div>
</template>
