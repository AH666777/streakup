<template>
  <view class="empty">
    <text class="empty-icon">{{ icon }}</text>
    <text class="empty-text">{{ text }}</text>
    <text class="empty-desc" v-if="desc">{{ desc }}</text>
    <view class="btn btn-primary empty-btn" v-if="actionText" @click="onAction">
      {{ actionText }}
    </view>
  </view>
</template>

<script>
export default {
  name: 'empty-tip',
  props: {
    icon: { type: String, default: '🌱' },
    text: { type: String, default: '暂无数据' },
    desc: { type: String, default: '' },
    actionText: { type: String, default: '' }
  },
  emits: ['action'],
  methods: {
    onAction() {
      this.$emit('action');
    }
  }
};
</script>

<style lang="scss" scoped>
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 120rpx 48rpx;
}
.empty-icon { font-size: 96rpx; line-height: 1; }
.empty-text {
  margin-top: 24rpx;
  font-size: 30rpx;
  color: var(--gray-6, #626a76);
}
.empty-desc {
  margin-top: 12rpx;
  font-size: 24rpx;
  color: var(--gray-4, #98a0ae);
  text-align: center;
}
.empty-btn {
  margin-top: 40rpx;
  width: 300rpx;
  height: 80rpx;
}
</style>