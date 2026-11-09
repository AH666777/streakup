<template>
  <view class="page">
    <!-- 顶部进度 -->
    <view class="header">
      <view class="header-date">
        <text class="header-title">{{ greeting }}</text>
        <text class="header-sub">{{ dateText }}</text>
      </view>
      <progress-ring :percent="percent" :size="132" label="今日完成" />
    </view>

    <!-- 连续天数概览 -->
    <view class="streak-bar">
      <view class="streak-item" v-for="item in streakItems" :key="item.key">
        <text class="streak-num" :style="`color:${item.color}`">{{ item.value }}</text>
        <text class="streak-label">{{ item.label }}</text>
      </view>
    </view>

    <!-- 习惯列表 -->
    <view class="section-title">
      <text class="card-title">今日待打卡</text>
      <text class="sub">{{ doneCount }} / {{ list.length }} 已完成</text>
    </view>

    <view v-if="loading && !list.length" class="loading">加载中…</view>

    <empty-tip
      v-else-if="!list.length"
      icon="🌱"
      text="还没有习惯"
      desc="从一个小习惯开始，先做起来比做好更重要"
      action-text="新建习惯"
      @action="goCreate"
    />

    <template v-else>
      <view
        class="habit-card"
        v-for="(item, index) in list"
        :key="item._id"
      >
        <!-- 左侧可点区域（进入详情） -->
        <view class="habit-main" @click="goDetail(index)">
          <view class="habit-icon" :style="`background:${item.color}1A;color:${item.color}`">
            {{ item.icon }}
          </view>
          <view class="habit-body">
            <text class="habit-name">{{ item.name }}</text>
            <view class="habit-tags">
              <text class="tag tag-streak">🔥 连续 {{ item.streak || 0 }} 天</text>
              <text class="tag" v-if="item.freqText">{{ item.freqText }}</text>
              <text class="tag" v-if="item.remindAt">⏰ {{ item.remindAt }}</text>
            </view>
          </view>
        </view>

        <!-- 右侧打卡按钮（独立区域，不会误触发跳转） -->
        <checkin-button
          :done="item.todayDone"
          :count="item.todayCount"
          :target-count="item.targetCount"
          :disabled="!item.needCheckin"
          @checkin="onCheckin(item, $event)"
        />
      </view>
    </template>

    <view class="fab" @click="goCreate">＋</view>
  </view>
</template>

<script>
/**
 * 首页：今日待打卡列表 + 完成进度环 + 连续天数
 * 项目书开发启动顺序第 4 步「核心体验，值得多花时间」。
 */
import api from '../../utils/api';
import cache from '../../utils/cache';
import dateUtil from '../../utils/date';
import config from '../../config/index';

const REMIND_TMPL = ''; // 订阅消息模板 ID，需与云函数 config 一致；未配置时不请求

export default {
  data() {
    return {
      loading: true,
      list: [],
      dateText: '',
      greeting: '',
      percent: 0,
      doneCount: 0,
      streakItems: [
        { key: 'today', label: '今日完成', value: 0, color: '#2BA471' },
        { key: 'best', label: '最长连续', value: 0, color: '#e08a2e' },
        { key: 'total', label: '累计打卡', value: 0, color: '#3E7BFA' }
      ]
    };
  },

  onLoad() {
    this.setHeaderText();
  },

  onShow() {
    this.fetchList();
  },

  onPullDownRefresh() {
    this.fetchList().finally(() => uni.stopPullDownRefresh());
  },

  methods: {
    setHeaderText() {
      const h = new Date().getHours();
      let greeting = '今天也要加油';
      if (h < 6) greeting = '夜深了，早点休息';
      else if (h < 11) greeting = '早上好，开始今天';
      else if (h < 14) greeting = '中午好，别忘了打卡';
      else if (h < 18) greeting = '下午好，继续保持';
      else greeting = '晚上好，复盘一下';
      this.setData({ greeting });
      this.updateDateText(dateUtil.today());
    },

    updateDateText(date) {
      this.setData({
        dateText: `${date} 周${dateUtil.WEEK_LABELS[dateUtil.weekday(date)]}`
      });
    },

    async fetchList() {
      this.setData({ loading: true });
      try {
        const res = await api.listHabits();
        const list = (res.list || []).map((h) => Object.assign({}, h, {
          freqText: freqText(h.frequency)
        }));

        this.updateDateText(res.date);
        this.setData({ loading: false, list });
        this.recalc();
      } catch (e) {
        this.setData({ loading: false });
        uni.showToast({ title: e.message || '加载失败', icon: 'none' });
      }
    },

    /* ---------------- 打卡 ---------------- */
    async onCheckin(habit, e) {
      const btn = e && e.target ? e.target : null;

      // 已完成 → 弹出操作菜单
      if (habit.todayDone) {
        uni.showActionSheet({
          itemList: ['取消今天的打卡', '编辑习惯', '查看详情'],
          success: (res) => {
            if (res.tapIndex === 0) this.doCancel(habit, btn);
            else if (res.tapIndex === 1) this.goEdit(habit);
            else this.goDetail(this.list.indexOf(habit));
          }
        });
        return;
      }

      // 触感反馈（uni 兼容；H5 无此能力会静默失败）
      uni.vibrateShort({ type: 'light', fail: () => {} });

      this.updateItem(habit._id, { todayCount: habit.todayCount + 1 });

      try {
        const res = await api.checkin(habit._id, { remark: '' });
        if (btn && btn.unlock) btn.unlock();

        this.updateItem(habit._id, {
          todayCount: res.count,
          todayDone: res.done,
          streak: res.streak,
          totalCount: (habit.totalCount || 0) + 1
        });
        this.recalc();

        // 局部更新热力图缓存，不重新拉取（项目书 §7.3）
        cache.heatmap.patch('', dateUtil.today(), true);

        uni.vibrateShort({ type: 'medium', fail: () => {} });
        uni.showToast({
          title: res.done ? `已达成 · 连续 ${res.streak} 天` : `已记录 ${res.count}/${res.targetCount}`,
          icon: 'none'
        });

        this.askSubscribe();
      } catch (err) {
        if (btn && btn.unlock) btn.unlock();
        // 回滚乐观更新
        this.updateItem(habit._id, { todayCount: habit.todayCount });
        uni.showToast({ title: err.message || '打卡失败', icon: 'none' });
      }
    },

    async doCancel(habit, btn) {
      const confirm = await new Promise((resolve) => {
        uni.showModal({
          title: '取消打卡',
          content: '取消后连续天数会同步回退，确定吗？',
          success: (r) => resolve(r.confirm)
        });
      });
      if (!confirm) return;

      try {
        const res = await api.cancelCheckin(habit._id);
        if (btn && btn.unlock) btn.unlock();
        this.updateItem(habit._id, {
          todayCount: 0,
          todayDone: false,
          streak: res.streak,
          totalCount: Math.max((habit.totalCount || 0) - 1, 0)
        });
        this.recalc();
        cache.heatmap.patch('', dateUtil.today(), false);
        uni.showToast({ title: '已取消', icon: 'none' });
      } catch (e) {
        if (btn && btn.unlock) btn.unlock();
        uni.showToast({ title: e.message || '取消失败', icon: 'none' });
      }
    },

    /** 局部更新单条（性能：避免整列表 setData） */
    updateItem(id, patch) {
      const list = this.list.map((h) => (h._id === id ? Object.assign({}, h, patch) : h));
      this.setData({ list });
    },

    recalc() {
      const list = this.list;
      const doneCount = list.filter((h) => h.todayDone).length;
      const needCount = list.filter((h) => h.needCheckin).length || 1;
      const total = list.reduce((s, h) => s + (h.totalCount || 0), 0);
      const best = list.reduce((m, h) => Math.max(m, h.maxStreak || 0), 0);
      this.setData({
        doneCount,
        percent: Math.round((doneCount / needCount) * 100),
        streakItems: [
          { key: 'today', label: '今日完成', value: `${doneCount}/${needCount}`, color: '#2BA471' },
          { key: 'best', label: '最长连续', value: best, color: '#e08a2e' },
          { key: 'total', label: '累计打卡', value: total, color: '#3E7BFA' }
        ]
      });
    },

    /**
     * 订阅消息一次性授权：每次打卡成功后顺势再要一次。
     * H5 端无此能力，api.requestSubscribe 已做条件编译，直接返回 {}。
     */
    async askSubscribe() {
      if (!REMIND_TMPL) return;
      const res = await api.requestSubscribe(REMIND_TMPL);
      if (res && res[REMIND_TMPL] === 'accept') {
        uni.showToast({ title: '已开启每日提醒', icon: 'none' });
      }
    },

    /* ---------------- 跳转 ---------------- */
    goCreate() {
      uni.navigateTo({ url: '/pages/habit-edit/habit-edit' });
    },
    goEdit(habit) {
      uni.navigateTo({ url: `/pages/habit-edit/habit-edit?id=${habit._id}` });
    },
    goDetail(index) {
      const habit = this.list[index];
      if (!habit) return;
      uni.navigateTo({ url: `/pages/habit-detail/habit-detail?id=${habit._id}` });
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
.page {
  min-height: 100vh;
  padding-bottom: 60rpx;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 32rpx 32rpx 20rpx;
}
.header-title {
  display: block;
  font-size: 44rpx;
  font-weight: 700;
  color: var(--gray-9, #1f2329);
}
.header-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 26rpx;
  color: var(--gray-4, #98a0ae);
}

.streak-bar {
  display: flex;
  margin: 8rpx 24rpx 28rpx;
  padding: 24rpx 0;
  background: #fff;
  border-radius: var(--card-radius, 24rpx);
  box-shadow: 0 2rpx 12rpx rgba(31, 35, 41, 0.04);
}
.streak-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.streak-num {
  font-size: 36rpx;
  font-weight: 700;
}
.streak-label {
  margin-top: 4rpx;
  font-size: 22rpx;
  color: var(--gray-4, #98a0ae);
}

.section-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 0 32rpx 16rpx;
}

.loading {
  padding: 80rpx 0;
  text-align: center;
  color: var(--gray-4, #98a0ae);
  font-size: 26rpx;
}

.habit-card {
  display: flex;
  align-items: flex-start;
  margin: 0 24rpx 20rpx;
  padding: 28rpx;
  background: #fff;
  border-radius: var(--card-radius, 24rpx);
  box-shadow: 0 2rpx 12rpx rgba(31, 35, 41, 0.04);
}
.habit-main {
  display: flex;
  align-items: flex-start;
  flex: 1;
  min-width: 0;
}
.habit-main:active { opacity: 0.7; }

.habit-icon {
  width: 84rpx;
  height: 84rpx;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 22rpx;
  font-size: 42rpx;
}
.habit-body {
  flex: 1;
  margin-left: 24rpx;
  min-width: 0;
  overflow: hidden;
}
.habit-name {
  display: block;
  font-size: 32rpx;
  font-weight: 600;
  color: var(--gray-9, #1f2329);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.habit-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  margin-top: 12rpx;
}
.tag {
  display: inline-block;
  padding: 4rpx 14rpx;
  margin-right: 10rpx;
  border-radius: 8rpx;
  background: var(--gray-1, #f5f6f8);
  color: var(--gray-4, #98a0ae);
  font-size: 22rpx;
}
.tag-streak {
  background: #fff3e8;
  color: #e08a2e;
}

.fab {
  position: fixed;
  right: 40rpx;
  bottom: 140rpx;
  width: 108rpx;
  height: 108rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 54rpx;
  background: var(--green, #2BA471);
  color: #fff;
  font-size: 60rpx;
  font-weight: 300;
  box-shadow: 0 8rpx 24rpx rgba(43, 164, 113, 0.35);
}
.fab:active { transform: scale(0.94); }
</style>