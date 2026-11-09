<template>
  <view class="page">
    <!-- 会员卡 -->
    <view class="vip-card" :class="{ 'is-vip': vip.isVip }">
      <view class="row-between">
        <view>
          <text class="vip-title">{{ vip.isVip ? '会员用户' : '免费版' }}</text>
          <text class="vip-desc">{{ vip.isVip ? '已解锁全部功能' : `已创建 ${vip.habitCount} / ${vip.freeLimit} 个习惯` }}</text>
        </view>
        <view class="vip-btn" v-if="!vip.isVip" @click="onVip">开通会员</view>
        <text class="vip-crown" v-else>👑</text>
      </view>
      <view class="vip-benefits" v-if="!vip.isVip">
        <text class="vip-benefit">· 无限习惯</text>
        <text class="vip-benefit">· 高级数据看板与导出</text>
        <text class="vip-benefit">· 主题皮肤</text>
      </view>
    </view>

    <!-- 功能 -->
    <view class="cell-group">
      <view class="cell cell-arrow" @click="goStats">数据看板</view>
      <view class="cell cell-arrow" @click="onReminderSetting">提醒设置</view>
      <view class="cell cell-arrow" @click="onTheme">
        <text>主题外观</text><text class="cell-value">{{ themeLabel }}</text>
      </view>
    </view>

    <!-- 数据与隐私 -->
    <view class="cell-group">
      <view class="cell cell-arrow" @click="onExport">导出数据</view>
      <view class="cell cell-arrow" @click="onClearCache">清除本地缓存</view>
      <view class="cell cell-arrow" @click="showPrivacy">隐私保护指引</view>
    </view>

    <!-- 关于 -->
    <view class="cell-group">
      <view class="cell">
        <text>版本号</text><text class="cell-value">{{ version }}</text>
      </view>
      <view class="cell cell-arrow" @click="onFeedback">意见反馈</view>
    </view>

    <view class="footer-note">
      <text class="sub">坚持不是靠意志力，而是靠看得见的连续天数。</text>
    </view>
  </view>
</template>

<script>
/**
 * 我的：会员状态、设置、关于
 */
import api from '../../utils/api';
import cache from '../../utils/cache';

const THEMES = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' }
];

export default {
  data() {
    return {
      vip: { isVip: false, habitCount: 0, freeLimit: 3, remaining: 3 },
      version: '1.0.0',
      themeLabel: '跟随系统'
    };
  },

  onShow() {
    this.loadVip();
  },

  methods: {
    loadVip() {
      api.vip().then((data) => {
        if (data) this.vip = Object.assign({ freeLimit: 3 }, data);
      }).catch(() => { /* 静默 */ });

      const theme = cache.get('theme', 'system');
      const found = THEMES.find((t) => t.value === theme);
      this.themeLabel = found ? found.label : '跟随系统';
      this.version = '1.0.0';
    },

    goStats() {
      uni.switchTab({ url: '/pages/stats/stats' });
    },

    onVip() {
      uni.showModal({
        title: '会员权益',
        content: '¥30 / 年\n\n· 无限习惯（免费限 3 个）\n· 高级数据看板与导出\n· 主题皮肤\n· 历史数据永久保留\n\n会员功能正在内测，正式版将接入微信支付。',
        showCancel: true,
        cancelText: '知道了',
        confirmText: '加入内测',
        success: (r) => {
          if (r.confirm) uni.showToast({ title: '已记录你的意愿', icon: 'none' });
        }
      });
    },

    onReminderSetting() {
      uni.showModal({
        title: '提醒设置',
        content: '订阅消息为一次性授权：每次打卡成功后小程序会再次请求授权，累计授权即可持续收到提醒。\n\n提醒时间在编辑习惯时设置。',
        showCancel: false
      });
    },

    onTheme() {
      uni.showActionSheet({
        itemList: THEMES.map((t) => t.label),
        success: (res) => {
          const t = THEMES[res.tapIndex];
          cache.set('theme', t.value);
          this.themeLabel = t.label;
          uni.showToast({ title: `已切换为${t.label}`, icon: 'none' });
        }
      });
    },

    onExport() {
      if (!this.vip.isVip) {
        uni.showModal({
          title: '会员功能',
          content: '导出数据是会员权益，开通后即可使用。',
          showCancel: false
        });
        return;
      }
      uni.showToast({ title: '导出功能开发中', icon: 'none' });
    },

    onClearCache() {
      uni.showModal({
        title: '清除本地缓存',
        content: '仅清除本机缓存的热力图等临时数据，不会删除云端打卡记录。',
        success: (r) => {
          if (!r.confirm) return;
          try {
            cache.remove('theme');
            const info = uni.getStorageInfoSync();
            info.keys
              .filter((k) => k.indexOf('streakup:heatmap:') === 0)
              .forEach((k) => uni.removeStorageSync(k));
            uni.showToast({ title: '已清除', icon: 'success' });
          } catch (e) {
            uni.showToast({ title: '清除失败', icon: 'none' });
          }
        }
      });
    },

    showPrivacy() {
      uni.showModal({
        title: '隐私保护指引',
        content: '本小程序仅收集你的微信 OpenID 用于保存打卡数据，不收集手机号、位置等信息。你可以随时清除全部数据。',
        confirmText: '知道了',
        showCancel: false
      });
    },

    onFeedback() {
      uni.showModal({
        title: '意见反馈',
        content: '当前版本为 v1.0.0 MVP。\n\n遇到问题可在「小程序客服」中反馈，我们会尽快处理。',
        showCancel: false
      });
    }
  }
};
</script>

<style lang="scss" scoped>
.page {
  min-height: 100vh;
  padding: 24rpx 0 60rpx;
}

.vip-card {
  margin: 0 24rpx 24rpx;
  padding: 36rpx 32rpx;
  border-radius: var(--card-radius, 24rpx);
  background: linear-gradient(135deg, #4A5568, #2D3748);
  color: #fff;
  box-shadow: 0 8rpx 24rpx rgba(45, 55, 72, 0.22);
}
.vip-card.is-vip {
  background: linear-gradient(135deg, #E0A33E, #C67F1F);
  box-shadow: 0 8rpx 24rpx rgba(198, 127, 31, 0.26);
}
.vip-title {
  display: block;
  font-size: 36rpx;
  font-weight: 700;
}
.vip-desc {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  opacity: 0.82;
}
.vip-btn {
  padding: 0 28rpx;
  height: 64rpx;
  line-height: 64rpx;
  font-size: 26rpx;
  border-radius: 32rpx;
  background: #fff;
  color: #2D3748;
  font-weight: 600;
}
.vip-crown { font-size: 56rpx; }
.vip-benefits {
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 2rpx solid rgba(255, 255, 255, 0.16);
}
.vip-benefit {
  display: block;
  font-size: 22rpx;
  opacity: 0.78;
  line-height: 1.8;
}

.cell-value {
  color: var(--gray-4, #98a0ae);
  font-size: 26rpx;
  margin-right: 4rpx;
}

.footer-note {
  padding: 60rpx 60rpx 0;
  text-align: center;
  line-height: 1.8;
}
</style>