<script setup>
import { computed } from 'vue'
import { store } from '../core/store.js'
import { PALETTES } from '../core/palette.js'

const s = computed(() => store.stats(16))
const dark = computed(() => document.documentElement.getAttribute('data-theme') === 'dark')
const p = computed(() => PALETTES[dark.value ? 'dark' : 'light'])

const W = 640, H = 180, PAD = 24
const points = computed(() => {
  const arr = s.value.points
  if (!arr.length) return ''
  return arr.map((pt, i) => {
    const x = PAD + (i / Math.max(1, arr.length - 1)) * (W - 2 * PAD)
    const y = H - PAD - pt.rate * (H - 2 * PAD)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
})
const area = computed(() => points.value ? `${PAD},${H - PAD} ${points.value} ${W - PAD},${H - PAD}` : '')
</script>

<template>
  <div>
    <div class="card">
      <div class="card-title">近 16 周完成率</div>
      <div class="sub" style="margin:4px 0 16px">按自然周（周一为起点）聚合，每个点口径一致</div>
      <svg :viewBox="`0 0 ${W} ${H}`" style="width:100%;height:auto">
        <line :x1="PAD" :y1="H-PAD" :x2="W-PAD" :y2="H-PAD" :stroke="p.grid" stroke-width="1" />
        <line :x1="PAD" :y1="PAD" :x2="W-PAD" :y2="PAD" :stroke="p.grid" stroke-dasharray="4 4" />
        <polygon :points="area" :fill="p.accent" opacity="0.15" />
        <polyline :points="points" fill="none" :stroke="p.accent" stroke-width="2.5" stroke-linejoin="round" />
        <circle v-for="(pt, i) in s.points" :key="pt.week"
          :cx="PAD + (i / Math.max(1, s.points.length - 1)) * (W - 2 * PAD)"
          :cy="H - PAD - pt.rate * (H - 2 * PAD)" r="3" :fill="p.accent" />
      </svg>
      <div class="row-between sub" style="margin-top:6px">
        <span>{{ s.points[0]?.label }}</span>
        <span>本周 {{ Math.round(s.weekRate * 100) }}%</span>
        <span>{{ s.points[s.points.length - 1]?.label }}</span>
      </div>
    </div>

    <div class="two-col">
      <div class="card">
        <div class="card-title" style="margin-bottom:14px">数据概览</div>
        <div style="display:flex;gap:30px;flex-wrap:wrap">
          <div><div style="font-size:24px;font-weight:700;color:var(--green)">{{ s.habitCount }}</div><div class="sub">进行中习惯</div></div>
          <div><div style="font-size:24px;font-weight:700">{{ s.maxStreak }}</div><div class="sub">最长连续（天）</div></div>
          <div><div style="font-size:24px;font-weight:700">{{ s.totalCheckins }}</div><div class="sub">累计打卡次数</div></div>
        </div>
      </div>
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">口径说明</div>
        <p class="sub" style="line-height:1.7;margin:0">
          完成率 = 实际打卡次数 ÷ 应打卡次数。每周 N 次的习惯按周计分母；
          每日习惯按适用天数计。法定节假日与调休会自动计入。
        </p>
      </div>
    </div>
  </div>
</template>
