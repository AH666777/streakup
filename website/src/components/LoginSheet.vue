<script setup>
import { ref, watch } from 'vue'
import { store } from '../core/store.js'

const props = defineProps({
  open: Boolean,
  hint: String
})
const emit = defineEmits(['success', 'close'])

const phone = ref('')
const code = ref('')
const err = ref('')
const sending = ref(false)
const sendText = ref('获取验证码')

watch(() => props.open, (v) => {
  if (v) { err.value = ''; phone.value = store.auth.phone || ''; code.value = '' }
})

/** 演示态：不真的发短信，点一下就提示填入任意 6 位数字 */
function sendCode() {
  if (!/^1\d{10}$/.test(phone.value)) { err.value = '请输入正确的手机号'; return }
  sending.value = true
  setTimeout(() => {
    sending.value = false
    sendText.value = '已发送（演示）'
  }, 500)
}

function submit() {
  try {
    store.loginByPhone(phone.value, code.value)
    emit('success')
  } catch (e) {
    err.value = e.message
  }
}

function wechat() {
  try { store.loginByWechat() } catch (e) { err.value = e.message }
}
</script>

<template>
  <div v-if="open" class="modal-mask" @click.self="emit('close')">
    <div class="modal">
      <h3>登录后继续使用</h3>
      <p v-if="hint">{{ hint }}</p>
      <p v-else>当前为演示模式，你可以自由浏览所有页面与数据。真正使用（打卡、新建、编辑）需要登录。</p>

      <input v-model="phone" type="tel" maxlength="11" placeholder="手机号（演示：任意 11 位，1 开头）" />
      <div style="display:flex;gap:8px">
        <input v-model="code" type="text" maxlength="6" placeholder="验证码（演示：任意 6 位数字）" style="flex:1" />
        <button class="btn btn-ghost" :disabled="sending" @click="sendCode" style="flex:none">{{ sendText }}</button>
      </div>

      <p v-if="err" style="color:var(--danger);margin:6px 0 0">{{ err }}</p>

      <div class="modal-actions">
        <button class="btn btn-ghost" @click="emit('close')">再逛逛</button>
        <button class="btn btn-primary" @click="submit">登录</button>
      </div>

      <div style="text-align:center;margin-top:14px">
        <button class="nav-item" style="color:var(--gray-4)" @click="wechat">微信登录（需企业主体资质，暂不可用）</button>
      </div>
      <p style="font-size:11px;margin:8px 0 0;color:var(--gray-4)">
        演示登录仅保存在本机浏览器，不发送短信、不上传任何信息。后期接入真实短信与云开发身份后替换本组件即可。
      </p>
    </div>
  </div>
</template>
