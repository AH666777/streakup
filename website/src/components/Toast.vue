<script setup>
import { ref, onUnmounted } from 'vue'
const message = ref('')
let timer = null
function show(msg, ms = 1800) {
  message.value = msg
  clearTimeout(timer)
  timer = setTimeout(() => { message.value = '' }, ms)
}
onUnmounted(() => clearTimeout(timer))
defineExpose({ show })
</script>

<template>
  <div v-if="message" class="toast">{{ message }}</div>
</template>
