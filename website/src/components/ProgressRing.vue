<script setup>
import { computed } from 'vue'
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
</script>

<template>
  <div class="ring-wrap" :style="{ width: size + 'px', height: size + 'px' }">
    <svg :width="size" :height="size">
      <circle :cx="size/2" :cy="size/2" :r="r" fill="none" :stroke="p.ringTrack" stroke-width="9" />
      <circle
        :cx="size/2" :cy="size/2" :r="r" fill="none" :stroke="p.accent" stroke-width="9"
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
