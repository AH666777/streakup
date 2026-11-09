<template>
  <view class="page">
    <view class="preview" v-if="form.name">
      <view class="preview-icon" :style="`background:${form.color}1A;color:${form.color}`">
        {{ form.icon }}
      </view>
      <text class="preview-name">{{ form.name }}</text>
      <text class="preview-freq">{{ freqPreview }}</text>
    </view>

    <!-- 基础信息 -->
    <view class="cell-group">
      <view class="field">
        <text class="field-label">习惯名称</text>
        <view class="field-value">
          <input
            placeholder="例如：早起、喝水、阅读"
            :value="form.name"
            @input="onName"
            maxlength="20"
          />
        </view>
      </view>
      <view class="field">
        <text class="field-label">目标次数</text>
        <view class="field-value">
          <input type="number" placeholder="1" :value="form.targetCount" @input="onTarget" />
        </view>
      </view>
      <view class="field">
        <text class="field-label">提醒时间</text>
        <view class="field-value">
          <picker mode="time" :value="form.remindAt" @change="onRemind" start="00:00" end="23:59">
            <text :class="form.remindAt ? '' : 'muted'">{{ form.remindAt || '不提醒' }}</text>
          </picker>
        </view>
      </view>
    </view>

    <!-- 图标 -->
    <view class="card">
      <text class="card-title">选择图标</text>
      <view class="icon-grid">
        <view
          v-for="ic in icons"
          :key="ic"
          class="icon-item"
          :class="{ active: form.icon === ic }"
          @click="onIcon(ic)"
        >{{ ic }}</view>
      </view>
    </view>

    <!-- 颜色 -->
    <view class="card">
      <text class="card-title">主题色</text>
      <view class="color-row">
        <view
          v-for="c in colors"
          :key="c"
          class="color-item"
          :class="{ active: form.color === c }"
          :style="`background:${c}`"
          @click="onColor(c)"
        ></view>
      </view>
    </view>

    <!-- 频次 -->
    <view class="card">
      <text class="card-title">打卡频次</text>
      <view class="seg">
        <view
          v-for="t in freqTypes"
          :key="t.value"
          class="seg-item"
          :class="{ active: form.frequency.type === t.value }"
          @click="onFreqType(t.value)"
        >{{ t.label }}</view>
      </view>

      <view class="freq-extra" v-if="form.frequency.type === 'weekly'">
        <text class="freq-label">每周 {{ form.frequency.times }} 次</text>
        <slider
          min="1" max="7" step="1"
          :value="form.frequency.times"
          activeColor="#2BA471"
          :show-value="false"
          @changing="onWeeklyTimes"
          @change="onWeeklyTimes"
        />
      </view>

      <view class="freq-extra" v-if="form.frequency.type === 'custom'">
        <view class="week-row">
          <view
            v-for="d in weekOptions"
            :key="d.value"
            class="week-item"
            :class="{ active: form.frequency.days.indexOf(d.value) > -1 }"
            @click="onWeekday(d.value)"
          >{{ d.label }}</view>
        </view>
        <text class="sub" v-if="!form.frequency.days.length">请至少选择一天</text>
      </view>
    </view>

    <view class="footer">
      <view
        class="btn btn-primary"
        :class="{ 'btn-disabled': submitting }"
        @click="onSubmit"
      >{{ submitting ? '保存中…' : (isEdit ? '保存修改' : '创建习惯') }}</view>
    </view>
  </view>
</template>

<script>
/**
 * 新建 / 编辑习惯
 * 支持图标、主题色、频次（每天 / 每周 N 次 / 自定义星期）、目标次数、提醒时间
 */
import api from '../../utils/api';
import feedback from '../../utils/feedback';

const ICONS = ['✅', '🏃', '📚', '💧', '🧘', '🌙', '🥗', '💊', '✍️', '🎯', '🚴', '📝', '☀️', '🧹', '🎸', '🧠'];
const COLORS = ['#2BA471', '#3E7BFA', '#9B51E0', '#F2994A', '#EB5757', '#27B4C8', '#7A8B99', '#E2C044'];
const FREQ_TYPES = [
  { value: 'daily', label: '每天' },
  { value: 'weekly', label: '每周 N 次' },
  { value: 'custom', label: '自定义星期' }
];
const WEEK_OPTIONS = [
  { value: 1, label: '一' }, { value: 2, label: '二' }, { value: 3, label: '三' },
  { value: 4, label: '四' }, { value: 5, label: '五' }, { value: 6, label: '六' },
  { value: 7, label: '日' }
];

export default {
  data() {
    return {
      isEdit: false,
      id: '',
      submitting: false,
      // 待执行的延迟返回，页面卸载时必须取消
      pendingBack: null,
      icons: ICONS,
      colors: COLORS,
      freqTypes: FREQ_TYPES,
      weekOptions: WEEK_OPTIONS,
      freqPreview: '每天',
      form: {
        name: '',
        icon: '✅',
        color: '#2BA471',
        frequency: { type: 'daily' },
        targetCount: 1,
        remindAt: ''
      }
    };
  },

  onLoad(options) {
    if (options.id) {
      this.isEdit = true;
      this.id = options.id;
      uni.setNavigationBarTitle({ title: '编辑习惯' });
      this.loadHabit(options.id);
    }
  },

  onUnload() {
    // 保存成功后的延迟返回必须取消：若用户已自行离开，
    // 再执行 navigateBack 会把上一页也弹掉
    if (this.pendingBack) {
      this.pendingBack();
      this.pendingBack = null;
    }
  },

  methods: {
    async loadHabit(id) {
      try {
        const res = await api.habitDetail(id);
        const h = res.habit;
        const frequency = h.frequency && h.frequency.type
          ? JSON.parse(JSON.stringify(h.frequency))
          : { type: 'daily' };
        if (frequency.type === 'weekly' && !frequency.times) frequency.times = 3;
        if (frequency.type === 'custom' && !frequency.days) frequency.days = [];

        this.form = {
          name: h.name,
          icon: h.icon,
          color: h.color,
          frequency,
          targetCount: h.targetCount || 1,
          remindAt: h.remindAt || ''
        };
        this.updatePreview();
      } catch (e) {
        uni.showToast({ title: e.message || '加载失败', icon: 'none' });
      }
    },

    /* ---------------- 表单 ---------------- */
    onName(e) {
      this.form.name = e.detail.value;
      this.updatePreview();
    },
    onTarget(e) {
      this.form.targetCount = e.detail.value;
    },
    onRemind(e) {
      this.form.remindAt = e.detail.value;
    },
    onIcon(ic) {
      this.form.icon = ic;
      this.updatePreview();
    },
    onColor(c) {
      this.form.color = c;
      this.updatePreview();
    },
    onFreqType(type) {
      const frequency = type === 'daily'
        ? { type: 'daily' }
        : (type === 'weekly' ? { type: 'weekly', times: 3 } : { type: 'custom', days: [] });
      this.form.frequency = frequency;
      this.updatePreview();
    },
    onWeeklyTimes(e) {
      this.form.frequency.times = e.detail.value;
      this.updatePreview();
    },
    onWeekday(day) {
      const cur = this.form.frequency.days || [];
      const days = cur.indexOf(day) > -1
        ? cur.filter((d) => d !== day)
        : cur.concat([day]).sort();
      this.form.frequency.days = days;
      this.updatePreview();
    },

    updatePreview() {
      const f = this.form.frequency;
      let text = '每天';
      if (f.type === 'weekly') text = `每周 ${f.times || 3} 次`;
      else if (f.type === 'custom') {
        text = f.days && f.days.length
          ? `每周 ${f.days.map((d) => WEEK_OPTIONS[d - 1].label).join('、')}`
          : '请选择星期';
      }
      const target = parseInt(this.form.targetCount, 10) || 1;
      this.freqPreview = `${text} · 每日 ${target} 次`;
    },

    /* ---------------- 提交 ---------------- */
    async onSubmit() {
      if (this.submitting) return;
      const f = this.form;
      const name = String(f.name || '').trim();

      if (!name) {
        uni.showToast({ title: '请填写习惯名称', icon: 'none' });
        return;
      }
      if (f.frequency.type === 'custom' && !(f.frequency.days || []).length) {
        uni.showToast({ title: '请至少选择一个星期', icon: 'none' });
        return;
      }

      const payload = {
        name,
        icon: f.icon,
        color: f.color,
        frequency: JSON.parse(JSON.stringify(f.frequency)),
        targetCount: parseInt(f.targetCount, 10) || 1,
        remindAt: f.remindAt || ''
      };

      this.submitting = true;
      try {
        if (this.isEdit) {
          await api.updateHabit(this.id, payload);
          uni.showToast({ title: '已保存', icon: 'success' });
        } else {
          await api.createHabit(payload);
          uni.showToast({ title: '创建成功', icon: 'success' });
        }
        this.pendingBack = feedback.delayedBack(700);
      } catch (e) {
        this.submitting = false;
        // 免费额度用尽时引导会员（项目书 §1.3变现钩子）
        if (e.code === 429) {
          uni.showModal({
            title: '已达免费上限',
            content: `${e.message}\n\n开通会员可创建无限个习惯。`,
            confirmText: '了解会员',
            cancelText: '再想想',
            success: (r) => {
              if (r.confirm) uni.switchTab({ url: '/pages/mine/mine' });
            }
          });
        } else {
          uni.showToast({ title: e.message || '保存失败', icon: 'none' });
        }
      }
    }
  }
};
</script>

<style lang="scss" scoped>
.page {
  min-height: 100vh;
  padding: 24rpx 0 60rpx;
}

.preview {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 40rpx 0 32rpx;
}
.preview-icon {
  width: 120rpx;
  height: 120rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 34rpx;
  font-size: 60rpx;
}
.preview-name {
  margin-top: 18rpx;
  font-size: 36rpx;
  font-weight: 700;
}
.preview-freq {
  margin-top: 6rpx;
  font-size: 24rpx;
  color: var(--gray-4, #98a0ae);
}

.card { margin-bottom: 24rpx; }
.card-title { display: block; margin-bottom: 20rpx; }

.icon-grid {
  display: flex;
  flex-wrap: wrap;
}
.icon-item {
  width: 96rpx;
  height: 96rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 12rpx 12rpx 0;
  border-radius: 20rpx;
  background: var(--gray-1, #f5f6f8);
  font-size: 44rpx;
  border: 4rpx solid transparent;
}
.icon-item.active { border-color: var(--green, #2BA471); background: var(--green-light, #E8F6F0); }

.color-row { display: flex; flex-wrap: wrap; }
.color-item {
  width: 72rpx;
  height: 72rpx;
  border-radius: 36rpx;
  margin-right: 20rpx;
  border: 6rpx solid transparent;
  box-sizing: border-box;
}
.color-item.active { border-color: var(--gray-9, #1f2329); }

.seg {
  display: flex;
  background: var(--gray-1, #f5f6f8);
  border-radius: 16rpx;
  padding: 6rpx;
}
.seg-item {
  flex: 1;
  text-align: center;
  padding: 18rpx 0;
  border-radius: 12rpx;
  font-size: 26rpx;
  color: var(--gray-6, #626a76);
}
.seg-item.active {
  background: #fff;
  color: var(--green, #2BA471);
  font-weight: 600;
  box-shadow: 0 2rpx 6rpx rgba(31, 35, 41, 0.06);
}

.freq-extra { margin-top: 24rpx; }
.freq-label { font-size: 26rpx; color: var(--gray-6, #626a76); }

.week-row { display: flex; }
.week-item {
  flex: 1;
  text-align: center;
  padding: 18rpx 0;
  margin-right: 10rpx;
  border-radius: 14rpx;
  background: var(--gray-1, #f5f6f8);
  font-size: 26rpx;
  color: var(--gray-6, #626a76);
}
.week-item:last-child { margin-right: 0; }
.week-item.active {
  background: var(--green-light, #E8F6F0);
  color: var(--green, #2BA471);
  font-weight: 600;
}

.footer { padding: 24rpx 24rpx 0; }
</style>