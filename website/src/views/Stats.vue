<script setup>
import { computed, useId } from 'vue'
import { store } from '../core/store.js'
import { PALETTES } from '../core/palette.js'

const s = computed(() => store.stats(16))
const dark = computed(() => document.documentElement.getAttribute('data-theme') === 'dark')
const p = computed(() => PALETTES[dark.value ? 'dark' : 'light'])

const W = 640, H = 180, PAD = 24
const gradId = `stats-area-${useId()}`
const gridLines = [
  { y: PAD, dash: '4 4' },
  { y: (H - PAD + PAD) / 2, dash: '3 5' },
  { y: H - PAD, dash: '' }
]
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
    <div class="rise" style="margin-bottom:18px">
      <div class="eyebrow">趋势</div>
      <h1 class="page-title">数据看板</h1>
      <p class="page-lead">坚持的痕迹，都在这里。</p>
    </div>

    <div class="card rise rise-1">
      <div class="row-between">
        <div>
          <div class="card-title">近 16 周完成率</div>
          <div class="sub" style="margin-top:3px">按自然周（周一为起点）聚合，每个点口径一致</div>
        </div>
        <div style="text-align:right;flex:none">
          <div style="font-size:24px;font-weight:750;color:var(--green)">{{ Math.round(s.weekRate * 100) }}%</div>
          <div class="sub" style="font-size:10px">本周完成率</div>
        </div>
      </div>
      <svg :viewBox="`0 0 ${W} ${H}`" style="width:100%;height:auto;margin-top:8px">
        <defs>
          <linearGradient :id="gradId" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" :stop-color="p.accent2" stop-opacity="0.32" />
            <stop offset="100%" :stop-color="p.accent" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        <line v-for="g in gridLines" :key="g.y"
          :x1="PAD" :y1="g.y" :x2="W - PAD" :y2="g.y"
          :stroke="p.grid" :stroke-dasharray="g.dash || undefined" stroke-width="1" />
        <polygon :points="area" :fill="`url(#${gradId})`" />
        <polyline :points="points" fill="none" :stroke="p.accent" stroke-width="2.5"
          stroke-linejoin="round" stroke-linecap="round"
          :style="{ filter: `drop-shadow(0 3px 6px ${p.accent}55)` }" />
        <circle v-for="(pt, i) in s.points" :key="pt.week"
          :cx="PAD + (i / Math.max(1, s.points.length - 1)) * (W - 2 * PAD)"
          :cy="H - PAD - pt.rate * (H - 2 * PAD)" r="3.5"
          :fill="p.accent2" :stroke="p.grid" stroke-width="2" />
      </svg>
      <div class="row-between sub" style="margin-top:6px">
        <span>{{ s.points[0]?.label }}</span>
        <span>本周 {{ Math.round(s.weekRate * 100) }}%</span>
        <span>{{ s.points[s.points.length - 1]?.label }}</span>
      </div>
    </div>

    <div class="two-col">
      <div class="card rise rise-2">
        <div class="card-title" style="margin-bottom:14px">数据概览</div>
        <div class="stat-grid">
          <div class="stat">
            <span class="stat-num" style="color:var(--green)">{{ s.habitCount }}</span>
            <span class="stat-label">进行中习惯</span>
          </div>
          <div class="stat">
            <span class="stat-num" style="color:var(--amber)">🔥 {{ s.maxStreak }}</span>
            <span class="stat-label">最长连续（天）</span>
          </div>
          <div class="stat">
            <span class="stat-num">{{ s.totalCheckins }}</span>
            <span class="stat-label">累计打卡次数</span>
          </div>
        </div>
      </div>
      <div class="card rise rise-3">
        <div class="card-title" style="margin-bottom:8px">口径说明</div>
        <p class="sub" style="line-height:1.75;margin:0">
          完成率 = 实际打卡次数 ÷ 应打卡次数。每周 N 次的习惯按周计分母；
          每日习惯按适用天数计。法定节假日与调休会自动计入。
        </p>
      </div>
    </div>
  </div>
</template>
