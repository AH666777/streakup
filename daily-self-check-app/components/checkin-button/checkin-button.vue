<template>
  <view
    class="btn-wrap"
    :class="[status, { pressed: pressed }]"
    @touchstart="onTouchStart"
    @touchend="onTouchEnd"
    @touchcancel="onTouchCancel"
  >
    <view class="btn-inner">
      <text class="btn-icon">{{ status === 'done' ? '✓' : '＋' }}</text>
      <text class="btn-text">{{ label }}</text>
    </view>
    <view class="btn-mask" v-if="animating"></view>
  </view>
</template>

<script>
/**
 * checkin-button 打卡按钮
 *
 * 项目书§7.1 要求：打卡操作做防抖，防止狂点造成重复记录。
 * 这里用「按下锁 + 提交锁」双保险：
 * 1. 按下 60ms 内的重复点击直接忽略（防连点）
 * 2. 触发后上锁，等父组件调unlock() 或 1.2s 兜底解锁
 */
export default {
  name: 'checkin-button',

  props: {
    done: { type: Boolean, default: false },
    count: { type: Number, default: 0 },
    targetCount: { type: Number, default: 1 },
    disabled: { type: Boolean, default: false }
  },

  emits: ['checkin'],

  data() {
    return {
      pressed: false,
      animating: false,
      locked: false,
      timer: null
    };
  },

  computed: {
    status() {
      if (this.disabled) return 'idle';
      return this.done ? 'done' : 'idle';
    },
    label() {
      if (this.disabled) return '今日无需';
      if (this.done) return '已完成';
      if (this.targetCount > 1) return `${this.count}/${this.targetCount}`;
      return '打卡';
    }
  },

  beforeUnmount() {
    if (this.timer) clearTimeout(this.timer);
  },

  methods: {
    onTouchStart() {
      if (this.locked || this.disabled) return;
      const now = Date.now();
      // 防抖：60ms 内的重复按下忽略
      if (now - this.lastPressAt < 60) return;
      this.lastPressAt = now;
      this.pressed = true;
      this.animating = true;
    },

    onTouchEnd() {
      if (!this.pressed) return;
      this.pressed = false;
      if (this.locked || this.disabled) return;
      this.trigger();
    },

    onTouchCancel() {
      this.pressed = false;
    },

    trigger() {
      if (this.locked) return;
      this.locked = true;
      this.$emit('checkin', { target: this });
      // 兜底：1.2s 后自动解锁，避免异常情况下按钮永久卡住
      this.timer = setTimeout(() => { this.locked = false; }, 1200);
    },

    /** 由父组件在请求结束后调用，立刻解锁 */
    unlock() {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      this.locked = false;
    }
  },
  // 组件销毁时清理定时器。
  // 不清理的话：点一下打卡后立刻切页（或组件因列表重渲染被销毁），
  // setTimeout 回调仍会执行并持有 this，导致内存泄漏；
  // 小程序端多次进出页面后会累积。
  beforeDestroy() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
};
</script>

<style lang="scss" scoped>
.btn-wrap {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 148rpx;
  height: 72rpx;
  padding: 0 28rpx;
  border-radius: 36rpx;
  background: var(--green, #2BA471);
  color: #fff;
  overflow: hidden;
  transition: transform 0.12s ease, background 0.2s ease;
}
.btn-wrap.pressed { transform: scale(0.92); }
.btn-wrap.done {
  background: var(--green-light, #E8F6F0);
  color: var(--green, #2BA471);
}

.btn-inner {
  display: flex;
  align-items: center;
  position: relative;
  z-index: 2;
}
.btn-icon {
  font-size: 30rpx;
  line-height: 1;
  margin-right: 8rpx;
  font-weight: 600;
}
.btn-text {
  font-size: 28rpx;
  font-weight: 500;
  white-space: nowrap;
}

.btn-mask {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 10rpx;
  height: 10rpx;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.55);
  transform: translate(-50%, -50%);
  animation: ripple 0.5s ease-out forwards;
  z-index: 1;
}
@keyframes ripple {
  to {
    width: 300rpx;
    height: 300rpx;
    opacity: 0;
  }
}
</style>