<script setup>
import { computed, useId } from 'vue'
import { PALETTES } from '../core/palette.js'

const props = defineProps({
  percent: { type: Number, default: 0 },
  size: { type: Number, default: 120 },
  dark: Boolean,
  label: String
})

const p = computed(() => PALETTES[props.dark ? 'dark' : 'light'])
const r = computed(() => (props.size - 12) / 2)
const c = computed(() => 2 * Math.PI * r.value)
const dash = computed(() => `${(Math.min(1, Math.max(0, props.percent)) * c.value).toFixed(2)} ${c.value.toFixed(2)}`)

// 同页可能出现多个进度环，渐变 id 必须唯一，否则后一个会复用前一个的定义
// useId() 是 Vue 3.5 提供的实例唯一 id，且 SSR 水合不会错位
const gradId = `ring-${useId()}`
</script>

<template>
  <div class="ring-wrap" :style="{ width: size + 'px', height: size + 'px' }">
    <svg
      class="ring-svg"
      :width="size" :height="size"
      :style="{ filter: `drop-shadow(0 5px 12px ${p.accent}40)` }"
    >
      <defs>
        <linearGradient :id="gradId" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" :stop-color="p.accent2" />
          <stop offset="100%" :stop-color="p.accent" />
        </linearGradient>
      </defs>
      <circle :cx="size/2" :cy="size/2" :r="r" fill="none" :stroke="p.ringTrack" stroke-width="9" />
      <circle
        :cx="size/2" :cy="size/2" :r="r" fill="none" :stroke="`url(#${gradId})`" stroke-width="9"
        stroke-linecap="round" :stroke-dasharray="dash"
        :transform="`rotate(-90 ${size/2} ${size/2})`"
      />
    </svg>
    <div class="ring-label">
      <span class="ring-num">{{ Math.round(percent * 100) }}%</span>
      <span class="ring-cap">{{ label || '完成' }}</span>
    </div>
  </div>
</template>
