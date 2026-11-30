<script setup>
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue'
import {
  authState, requestCode, loginWithPhone, loginWithWechat,
  validatePhone, validateCode
} from '../core/auth.js'

const props = defineProps({
  open: Boolean,
  hint: String
})
const emit = defineEmits(['success', 'close'])

const form = reactive({ phone: '', code: '' })
const errors = reactive({ phone: '', code: '', form: '' })
const info = ref('')
const cooldown = ref(0)
const phoneInput = ref(null)
let cooldownTimer = null

const sending = computed(() => authState.status === 'sending')
const submitting = computed(() => authState.status === 'submitting')
const canSubmit = computed(() => !sending.value && !submitting.value && !!form.phone && !!form.code)

function clearCooldown() {
  if (cooldownTimer) clearInterval(cooldownTimer)
  cooldownTimer = null
  cooldown.value = 0
}

function startCooldown(seconds = 30) {
  clearCooldown()
  cooldown.value = seconds
  cooldownTimer = setInterval(() => {
    cooldown.value -= 1
    if (cooldown.value <= 0) clearCooldown()
  }, 1000)
}

// 每次打开都从干净表单开始：上一次的报错/倒计时不能带到下一次登录
watch(() => props.open, async (open) => {
  clearCooldown()
  info.value = ''
  errors.phone = ''
  errors.code = ''
  errors.form = ''
  if (open) {
    form.code = ''
    form.phone = authState.phone || ''
    await nextTick()
    phoneInput.value?.focus()
  }
})

onUnmounted(clearCooldown)

async function sendCode() {
  if (sending.value || cooldown.value > 0) return
  errors.form = ''
  info.value = ''
  errors.phone = validatePhone(form.phone)
  if (errors.phone) return

  const res = await requestCode(form.phone)
  if (!res.ok) { errors.form = res.error; return }
  info.value = res.message
  startCooldown()
}

async function submit() {
  if (!canSubmit.value) return
  errors.form = ''
  info.value = ''
  errors.phone = validatePhone(form.phone)
  errors.code = validateCode(form.code)
  if (errors.phone || errors.code) return

  const res = await loginWithPhone(form.phone, form.code)
  if (!res.ok) { errors.form = res.error; return }
  emit('success')
}

async function wechat() {
  if (submitting.value) return
  errors.form = ''
  const res = await loginWithWechat()
  if (!res.ok) errors.form = res.error
}
</script>

<template>
  <div v-if="open" class="modal-mask" @click.self="emit('close')" @keydown.esc="emit('close')">
    <div class="modal login-modal" role="dialog" aria-modal="true" aria-labelledby="login-title" tabindex="-1">
      <div class="login-head">
        <span class="login-icon" aria-hidden="true">帧</span>
        <div>
          <h3 id="login-title">登录后继续使用</h3>
          <p class="login-lead">{{ hint || '当前为演示模式，你可以自由浏览所有页面与数据。登录后才可打卡、新建与编辑。' }}</p>
        </div>
      </div>

      <form class="login-form" novalidate @submit.prevent="submit">
        <label class="login-label" for="login-phone">手机号</label>
        <input
          id="login-phone" ref="phoneInput" v-model="form.phone"
          class="login-input" :class="{ invalid: !!errors.phone }"
          type="tel" inputmode="numeric" maxlength="11" autocomplete="tel"
          placeholder="请输入 11 位手机号"
          :aria-invalid="!!errors.phone" aria-describedby="login-phone-error"
          @input="errors.phone = ''; errors.form = ''"
        />
        <p v-if="errors.phone" id="login-phone-error" class="field-error" role="alert">{{ errors.phone }}</p>

        <label class="login-label" for="login-code">验证码</label>
        <div class="code-row">
          <input
            id="login-code" v-model="form.code"
            class="login-input" :class="{ invalid: !!errors.code }"
            type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code"
            placeholder="6 位验证码"
            :aria-invalid="!!errors.code" aria-describedby="login-code-error"
            @input="errors.code = ''; errors.form = ''"
          />
          <button
            type="button" class="btn btn-ghost code-btn"
            :disabled="sending || cooldown > 0"
            @click="sendCode"
          >
            {{ sending ? '发送中…' : (cooldown > 0 ? `${cooldown}s 后重试` : '获取验证码') }}
          </button>
        </div>
        <p v-if="errors.code" id="login-code-error" class="field-error" role="alert">{{ errors.code }}</p>

        <p v-if="info" class="form-note" aria-live="polite">{{ info }}</p>
        <p v-if="errors.form" class="field-error form-error" role="alert">{{ errors.form }}</p>

        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" @click="emit('close')">再逛逛</button>
          <button type="submit" class="btn btn-primary" :disabled="!canSubmit">
            {{ submitting ? '登录中…' : '登录' }}
          </button>
        </div>
      </form>

      <div class="login-divider"><span>其他方式</span></div>
      <button type="button" class="btn btn-ghost btn-block" :disabled="submitting" @click="wechat">
        微信登录
      </button>
      <p class="demo-note">微信登录需企业主体资质，当前不可用；点击后会给出明确提示，不会静默失败。</p>
      <p class="demo-note">演示登录只保存在本机浏览器，不发送短信、不上传信息。后续接入真实认证只需替换 provider。</p>
    </div>
  </div>
</template>
