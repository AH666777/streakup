<template>
  <view class="page" v-if="habit">
    <!-- 头部信息 -->
    <view class="hero" :style="`background:${habit.color}14`">
      <view class="hero-icon" :style="`background:${habit.color}22;color:${habit.color}`">
        {{ habit.icon }}
      </view>
      <text class="hero-name">{{ habit.name }}</text>
      <text class="hero-freq">{{ freqText }} · 目标 {{ habit.targetCount }} 次{{ habit.remindAt ? ' · 提醒 ' + habit.remindAt : '' }}</text>

      <view class="hero-numbers">
        <view class="hero-num-item">
          <text class="hero-num">{{ habit.streak || 0 }}</text>
          <text class="hero-num-label">当前连续</text>
        </view>
        <view class="hero-num-item">
          <text class="hero-num">{{ habit.maxStreak || 0 }}</text>
          <text class="hero-num-label">最长连续</text>
        </view>
        <view class="hero-num-item">
          <text class="hero-num">{{ habit.totalCount || 0 }}</text>
          <text class="hero-num-label">累计次数</text>
        </view>
      </view>
    </view>

    <!-- 热力图 -->
    <view class="card">
      <view class="row-between card-head">
        <text class="card-title">打卡热力图</text>
        <text class="sub">近 {{ weeks }} 周</text>
      </view>
      <heatmap :dates="heatmapDates" :weeks="weeks" />
      <text class="sub hm-note">每周 7 格，共 {{ weeks }} 周；颜色越深代表当天打卡次数越多</text>
    </view>

    <!-- 今日打卡 -->
    <view class="card">
      <view class="row-between card-head">
        <text class="card-title">今日打卡</text>
        <text class="sub">{{ todayDone ? '已完成' : '待完成' }}</text>
      </view>
      <view class="today-row">
        <text class="today-count">{{ todayCount }} / {{ habit.targetCount || 1 }}</text>
        <checkin-button
          :done="todayDone"
          :count="todayCount"
          :target-count="habit.targetCount || 1"
          @checkin="onCheckin"
        />
      </view>
      <view class="remark-row">
        <input
          class="remark-input"
          placeholder="加一句备注（可选）"
          :value="remark"
          @input="onRemark"
          maxlength="100"
        />
      </view>
      <!-- 补卡：仅昨天可补（项目书 §1.1） -->
      <view class="makeup-row" v-if="canMakeup">
        <text class="sub makeup-text">昨天忘了打卡？</text>
        <text class="makeup-link" @click="onMakeup">补一张</text>
      </view>
    </view>

    <!-- 管理操作 -->
    <view class="cell-group">
      <view class="cell cell-arrow" @click="goEdit">编辑习惯</view>
      <view class="cell cell-arrow" @click="onArchive">归档（不再出现在今日列表）</view>
      <view class="cell cell-arrow" @click="onRemove">彻底删除（含全部记录）</view>
    </view>
  </view>

  <view v-else class="loading-page">
    <text v-if="!loading">习惯不存在</text>
    <text v-else>加载中…</text>
  </view>
</template>

<script>
/**
 * 习惯详情：热力图 + 统计 + 打卡 + 补卡
 * 数据来源：habit(detail) + getHeatmap（带本地缓存）
 */
import api from '../../utils/api';
import cache from '../../utils/cache';
import dateUtil from '../../utils/date';
import feedback from '../../utils/feedback';

const WEEKS = 53;

export default {
  data() {
    return {
      loading: true,
      id: '',
      habit: null,
      freqText: '',
      weeks: WEEKS,
      heatmapDates: [],
      todayCount: 0,
      todayDone: false,
      canMakeup: false,
      // 待执行的延迟返回，页面卸载时必须取消
      pendingBack: null,
      remark: ''
    };
  },

  onLoad(options) {
    const id = options.id;
    if (!id) {
      this.setData({ loading: false });
      return;
    }
    this.setData({ id });
    this.fetchHabit(id);
    this.fetchHeatmap(id);
  },

  onUnload() {
    // 归档/删除后的延迟返回必须取消：若这期间用户已手动返回，
    // 再执行 navigateBack 会把上一页也弹掉
    if (this.pendingBack) {
      this.pendingBack();
      this.pendingBack = null;
    }
  },

  onPullDownRefresh() {
    Promise.all([
      this.fetchHabit(this.id, true),
      this.fetchHeatmap(this.id, true)
    ]).finally(() => uni.stopPullDownRefresh());
  },

  methods: {
    async fetchHabit(id, silent) {
      try {
        const res = await api.habitDetail(id);
        const h = res.habit;
        this.setData({ habit: h, freqText: freqText(h.frequency), loading: false });
        this.fetchToday(id);
      } catch (e) {
        if (!silent) {
          this.setData({ loading: false });
          uni.showToast({ title: e.message || '加载失败', icon: 'none' });
        }
      }
    },

    async fetchToday(id) {
      try {
        const res = await api.listHabits();
        const found = (res.list || []).find((h) => h._id === id);
        const yesterday = dateUtil.addDays(dateUtil.today(), -1);
        if (found) {
          this.setData({
            todayCount: found.todayCount,
            todayDone: found.todayDone,
            // 昨天不是目标日则不给补卡入口
            canMakeup: found.lastCheckDate !== yesterday
          });
        } else {
          // 已归档的习惯不在首页列表里
          this.setData({ canMakeup: true });
        }
      } catch (e) { /* 静默失败，页面其余部分仍可用 */ }
    },

    async fetchHeatmap(id, force) {
      const cached = cache.heatmap.read(id);

      // 有缓存先渲染，再后台刷新（项目书 §7.3）
      if (cached && cached.dates && !force) {
        this.setData({ heatmapDates: cached.dates });
      }

      try {
        const res = await api.heatmap(id, WEEKS * 7);
        const dates = res.dates || [];
        cache.heatmap.write(id, dates);
        this.setData({ heatmapDates: dates });
      } catch (e) {
        if (!cached) uni.showToast({ title: '热力图加载失败', icon: 'none' });
      }
    },

    async onCheckin(e) {
      const btn = e && e.target;
      if (this.todayDone) {
        uni.showToast({ title: '今日已完成，可在首页长按卡片取消', icon: 'none' });
        return;
      }
      try {
        const res = await api.checkin(this.id, { remark: this.remark });
        if (btn && btn.unlock) btn.unlock();
        this.setData({ todayCount: res.count, todayDone: res.done, remark: '' });

        // 局部更新热力图，不重新拉取
        const dates = cache.heatmap.patch(this.id, dateUtil.today(), true);
        this.setData({ heatmapDates: dates });

        uni.vibrateShort({ type: 'medium', fail: () => {} });
        uni.showToast({
          title: res.done ? `连续 ${res.streak} 天` : `${res.count}/${res.targetCount}`,
          icon: 'none'
        });
        this.fetchHabit(this.id, true);
      } catch (e) {
        if (btn && btn.unlock) btn.unlock();
        uni.showToast({ title: e.message || '打卡失败', icon: 'none' });
      }
    },

    /** 补卡：仅允许昨天 */
    onMakeup() {
      const yesterday = dateUtil.addDays(dateUtil.today(), -1);
      uni.showModal({
        title: `补卡 ${yesterday}`,
        content: '确认补上昨天的打卡吗？补卡可以续上连续天数。',
        success: async (r) => {
          if (!r.confirm) return;
          try {
            const res = await api.checkin(this.id, { date: yesterday, remark: this.remark });
            const dates = cache.heatmap.patch(this.id, yesterday, true);
            this.setData({ heatmapDates: dates, canMakeup: false });
            uni.showToast({ title: `补卡成功 · 连续 ${res.streak} 天`, icon: 'none' });
            this.fetchHabit(this.id, true);
          } catch (e) {
            uni.showToast({ title: e.message || '补卡失败', icon: 'none' });
          }
        }
      });
    },

    onRemark(e) {
      this.remark = e.detail.value;
    },

    goEdit() {
      uni.navigateTo({ url: `/pages/habit-edit/habit-edit?id=${this.id}` });
    },

    onArchive() {
      uni.showModal({
        title: '归档习惯',
        content: '归档后不再出现在今日列表，历史数据保留。',
        success: async (r) => {
          if (!r.confirm) return;
          try {
            await api.archiveHabit(this.id);
            uni.showToast({ title: '已归档', icon: 'none' });
            this.pendingBack = feedback.delayedBack(600);
          } catch (e) {
            uni.showToast({ title: e.message || '操作失败', icon: 'none' });
          }
        }
      });
    },

    onRemove() {
      uni.showModal({
        title: '彻底删除',
        content: '将同时删除该习惯的全部打卡记录，且不可恢复。建议先归档观察几天。',
        confirmColor: '#e34d59',
        success: async (r) => {
          if (!r.confirm) return;
          // 二次确认：不可逆操作
          const second = await new Promise((resolve) => {
            uni.showModal({
              title: '再次确认',
              content: '删除后无法恢复，确定继续吗？',
              confirmColor: '#e34d59',
              success: (rr) => resolve(rr.confirm)
            });
          });
          if (!second) return;

          try {
            await api.removeHabit(this.id, true);
            cache.heatmap.remove(this.id);
            uni.showToast({ title: '已删除', icon: 'none' });
            this.pendingBack = feedback.delayedBack(600);
          } catch (e) {
            uni.showToast({ title: e.message || '删除失败', icon: 'none' });
          }
        }
      });
    }
  }
};

function freqText(frequency) {
  if (!frequency) return '';
  if (frequency.type === 'weekly') return `每周 ${frequency.times} 次`;
  if (frequency.type === 'custom') {
    const names = ['一', '二', '三', '四', '五', '六', '日'];
    const days = frequency.days || [];
    return `每周 ${days.map((d) => names[d - 1]).join('、')}`;
  }
  return '每天';
}
</script>

<style lang="scss" scoped>
.page { min-height: 100vh; padding-bottom: 60rpx; }

.hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 48rpx 32rpx 32rpx;
  margin-bottom: 24rpx;
}
.hero-icon {
  width: 128rpx;
  height: 128rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 36rpx;
  font-size: 64rpx;
}
.hero-name {
  margin-top: 20rpx;
  font-size: 40rpx;
  font-weight: 700;
}
.hero-freq {
  margin-top: 8rpx;
  font-size: 24rpx;
  color: var(--gray-6, #626a76);
}
.hero-numbers {
  display: flex;
  width: 100%;
  margin-top: 32rpx;
  background: rgba(255, 255, 255, 0.72);
  border-radius: 20rpx;
  padding: 24rpx 0;
}
.hero-num-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.hero-num {
  font-size: 40rpx;
  font-weight: 700;
  color: var(--gray-9, #1f2329);
}
.hero-num-label {
  margin-top: 4rpx;
  font-size: 22rpx;
  color: var(--gray-4, #98a0ae);
}

.card-head { margin-bottom: 24rpx; }
.hm-note { display: block; margin-top: 12rpx; line-height: 1.6; }

.today-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.today-count {
  font-size: 36rpx;
  font-weight: 700;
  color: var(--gray-9, #1f2329);
}
.remark-row { margin-top: 24rpx; }
.remark-input {
  height: 76rpx;
  padding: 0 24rpx;
  background: var(--gray-1, #f5f6f8);
  border-radius: 16rpx;
  font-size: 26rpx;
}
.makeup-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  margin-top: 20rpx;
}
.makeup-text { margin-right: 12rpx; }
.makeup-link {
  font-size: 24rpx;
  color: var(--green, #2BA471);
  font-weight: 500;
  padding: 6rpx 16rpx;
  border: 2rpx solid var(--green, #2BA471);
  border-radius: 24rpx;
}

.loading-page {
  padding: 160rpx 0;
  text-align: center;
  color: var(--gray-4, #98a0ae);
}
</style>