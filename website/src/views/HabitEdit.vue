<script setup>
import { computed, inject, reactive, ref, onMounted } from 'vue'
import { store } from '../core/store.js'
import * as D from '../core/schedule.js'
import { freqText } from '../core/display.js'

const app = inject('app')
const id = computed(() => app.route.value.params.id)
const isEdit = computed(() => !!id.value)
const submitting = ref(false)
const nameError = ref('')

const ICONS = ['✅', '🏃', '📚', '💧', '🧘', '🌙', '🥗', '💊', '✍️', '🎯', '🚴', '📝', '☀️', '🧹', '🎸', '🧠']
const COLORS = ['#2BA471', '#3E7BFA', '#9B51E0', '#F2994A', '#EB5757', '#27B4C8', '#7A8B99', '#E2C044']
const WEEK_OPTIONS = [1, 2, 3, 4, 5, 6, 7]
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日']

function allowedDaysOf(scope) {
  if (scope === 'workday') return [1, 2, 3, 4, 5]
  if (scope === 'restday') return [6, 7]
  return [1, 2, 3, 4, 5, 6, 7]
}
function toFormFrequency(f = {}) {
  const type = ['daily', 'weekly', 'custom'].includes(f.type) ? f.type : 'daily'
  const scope = ['all', 'workday', 'restday'].includes(f.scope) ? f.scope : 'all'
  return {
    type, scope,
    times: f.times || (scope === 'restday' ? 2 : 3),
    split: !!f.split,
    workdayTimes: f.workdayTimes != null ? f.workdayTimes : 3,
    restdayTimes: f.restdayTimes != null ? f.restdayTimes : 1,
    days: (Array.isArray(f.days) ? f.days : []).map(Number).filter((d) => allowedDaysOf(scope).includes(d))
  }
}

const form = reactive({
  name: '', icon: '✅', color: '#2BA471',
  frequency: toFormFrequency({ type: 'daily' }),
  targetCount: 1, remindAt: ''
})

onMounted(() => {
  if (isEdit.value) {
    try {
      const h = store.habitDetail(id.value)
      Object.assign(form, {
        name: h.name, icon: h.icon, color: h.color,
        frequency: toFormFrequency(h.frequency),
        targetCount: h.targetCount || 1, remindAt: h.remindAt || ''
      })
    } catch (e) { app.toast(e.message) }
  }
})

const allowedDays = computed(() => allowedDaysOf(form.frequency.scope))
const timesMax = computed(() => form.frequency.scope === 'workday' ? 5 : (form.frequency.scope === 'restday' ? 2 : 7))
const preview = computed(() => `${freqText(form.frequency)} · 每日 ${form.targetCount || 1} 次`)

function onScope(scope) {
  const f = form.frequency
  const max = scope === 'workday' ? 5 : (scope === 'restday' ? 2 : 7)
  const allowed = allowedDaysOf(scope)
  let days = (f.days || []).filter((d) => allowed.includes(d))
  if (!days.length) days = allowed.slice()
  f.scope = scope
  f.times = Math.min(f.times || 3, max)
  f.days = days
}
function onWeekday(day) {
  if (!allowedDays.value.includes(day)) return
  const cur = form.frequency.days || []
  form.frequency.days = cur.includes(day) ? cur.filter((d) => d !== day) : [...cur, day].sort((a, b) => a - b)
}
function validate() {
  nameError.value = ''
  if (!String(form.name || '').trim()) {
    nameError.value = '请填写习惯名称'
    app.toast(nameError.value)
    return false
  }
  const f = form.frequency
  if (f.type === 'custom' && !(f.days || []).length) { app.toast('请至少选择一个星期'); return false }
  if (f.type === 'custom' && f.scope !== 'all') {
    const allowed = allowedDaysOf(f.scope)
    if (!(f.days || []).some((d) => allowed.includes(d))) { app.toast('所选星期都不在适用范围内'); return false }
  }
  if (f.type === 'weekly') {
    if (f.scope === 'all' && f.split) {
      if ((f.workdayTimes || 0) + (f.restdayTimes || 0) < 1) { app.toast('工作日和休息日至少设一个目标'); return false }
    } else if ((f.times || 0) < 1) { app.toast('每周目标至少 1 次'); return false }
  }
  return true
}

function submit() {
  if (submitting.value || !validate()) return
  app.requireLogin(() => {
    submitting.value = true
    try {
      store.saveHabit({
        name: String(form.name).trim(), icon: form.icon, color: form.color,
        frequency: { ...form.frequency },
        targetCount: parseInt(form.targetCount, 10) || 1,
        remindAt: form.remindAt
      }, id.value || null)
      app.toast(isEdit.value ? '已保存' : '创建成功')
      setTimeout(() => app.go('/today'), 500)
    } catch (e) {
      if (e.code === 429) app.toast('免费版最多 3 个习惯，演示版暂未开放会员')
      else app.toast(e.message)
    } finally { submitting.value = false }
  }, `保存「${form.name || '这个习惯'}」需要登录。`)
}
</script>

<template>
  <div>
    <div class="card" v-if="form.name">
      <div style="display:flex;align-items:center;gap:14px">
        <div class="habit-icon" :style="{ background: form.color + '1A', color: form.color }">{{ form.icon }}</div>
        <div><div style="font-size:18px;font-weight:700">{{ form.name }}</div><div class="sub">{{ preview }}</div></div>
      </div>
    </div>

    <div class="card rise">
      <div class="card-title" style="margin-bottom:8px">基础信息</div>
      <div class="field" :class="{ invalid: !!nameError }">
        <span class="field-label">习惯名称</span>
        <span class="field-value"><input v-model="form.name" maxlength="20" placeholder="例如：早起、喝水、阅读" @input="nameError = ''" /></span>
      </div>
      <p v-if="nameError" class="field-error" role="alert">{{ nameError }}</p>
      <div class="field"><span class="field-label">每日次数</span><span class="field-value"><input v-model="form.targetCount" type="number" min="1" /></span></div>
      <div class="hint">每次打卡要完成的量，例如「喝水 8 杯」——与「每周几次」是两回事</div>
      <div class="field"><span class="field-label">提醒时间</span><span class="field-value"><input v-model="form.remindAt" type="time" /></span></div>
    </div>

    <div class="card rise">
      <div class="card-title">选择图标</div>
      <div class="icon-grid">
        <button v-for="i in ICONS" :key="i" class="icon-item" :class="{ active: form.icon === i }" @click="form.icon = i">{{ i }}</button>
      </div>
    </div>

    <div class="card rise">
      <div class="card-title">主题色</div>
      <div class="color-row">
        <button v-for="c in COLORS" :key="c" class="color-item" :class="{ active: form.color === c }" :style="{ background: c }" @click="form.color = c" />
      </div>
    </div>

    <div class="card rise">
      <div class="card-title" style="margin-bottom:10px">适用日期</div>
      <div class="seg">
        <button v-for="s in [{v:'all',l:'每天都适用'},{v:'workday',l:'仅工作日'},{v:'restday',l:'仅休息日'}]" :key="s.v"
          class="seg-item" :class="{ active: form.frequency.scope === s.v }" @click="onScope(s.v)">{{ s.l }}</button>
      </div>
      <div class="hint">
        {{ form.frequency.scope === 'workday' ? '周六、周日不出现、不提醒、不计入完成率' :
           form.frequency.scope === 'restday' ? '周一至周五不出现、不提醒、不计入完成率' : '一周七天都可能需要打卡' }}
      </div>
      <div class="hint" style="color:var(--green)">法定节假日与调休补班自动调整，无需手动改适用日</div>
    </div>

    <div class="card rise">
      <div class="card-title" style="margin-bottom:10px">打卡频次</div>
      <div class="seg">
        <button v-for="t in [{v:'daily',l:'每天'},{v:'weekly',l:'每周 N 次'},{v:'custom',l:'自定义星期'}]" :key="t.v"
          class="seg-item" :class="{ active: form.frequency.type === t.v }" @click="form.frequency.type = t.v">{{ t.l }}</button>
      </div>

      <div v-if="form.frequency.type === 'weekly'" style="margin-top:14px">
        <div class="field" v-if="form.frequency.scope === 'all'">
          <span class="field-label">分区目标</span>
          <span class="field-value"><label><input type="checkbox" v-model="form.frequency.split" /> 工作日 / 休息日分开设目标</label></span>
        </div>
        <template v-if="!(form.frequency.split && form.frequency.scope === 'all')">
          <div class="row-between" style="margin-top:10px">
            <span>{{ form.frequency.scope === 'workday' ? '工作日每周' : form.frequency.scope === 'restday' ? '休息日每周' : '每周' }}</span>
            <b>{{ form.frequency.times }} 次</b>
          </div>
          <input type="range" :min="1" :max="timesMax" v-model.number="form.frequency.times" style="width:100%;accent-color:var(--green)" />
        </template>
        <template v-if="form.frequency.split && form.frequency.scope === 'all'">
          <div class="row-between" style="margin-top:10px"><span>工作日每周</span><b>{{ form.frequency.workdayTimes }} 次</b></div>
          <input type="range" min="0" max="5" v-model.number="form.frequency.workdayTimes" style="width:100%;accent-color:var(--green)" />
          <div class="row-between" style="margin-top:10px"><span>休息日每周</span><b>{{ form.frequency.restdayTimes }} 次</b></div>
          <input type="range" min="0" max="2" v-model.number="form.frequency.restdayTimes" style="width:100%;accent-color:#F2994A" />
          <div class="hint">两个目标各自独立计数：工作日打满 3 次，周末仍可再打 1 次</div>
        </template>
      </div>

      <div v-if="form.frequency.type === 'custom'" style="margin-top:14px">
        <div class="week-row">
          <button v-for="(w, i) in WEEK_OPTIONS" :key="w" class="week-item"
            :class="{ active: form.frequency.days.includes(w), off: !allowedDays.includes(w) }"
            @click="onWeekday(w)">{{ WEEK_LABELS[i] }}</button>
        </div>
        <div class="hint" v-if="form.frequency.scope !== 'all'">灰色星期不在适用范围内，选中也不会执行</div>
      </div>
    </div>

    <button class="btn btn-primary btn-block" :disabled="submitting" @click="submit">
      {{ submitting ? '保存中…' : (isEdit ? '保存修改' : '创建习惯') }}
    </button>
  </div>
</template>
