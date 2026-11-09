<template>
  <view class="ring-wrap" :style="wrapStyle">
    <canvas
      :canvas-id="canvasId"
      :id="canvasId"
      class="ring-canvas"
      :style="canvasStyle"
    ></canvas>
    <view class="ring-center">
      <text class="ring-value">{{ percent }}<text class="ring-unit">%</text></text>
      <text class="ring-label">{{ label }}</text>
    </view>
  </view>
</template>

<script>
/**
 * progress-ring 完成进度环
 *
 * ⚠️ 跨端要点（迁移改造）：
 * 原生用的`canvas type="2d"` + SelectorQuery.node 在 H5 端不可用，
 * 改用 uni.createCanvasContext —— 这是两端都支持的写法。
 *
 * 代价：拿不到 node，所以无法手动设置 canvas.width 做 dpr 缩放，
 *      改用 CSS 尺寸 + uni 自动处理高清度。
 */
export default {
  name: 'progress-ring',

  props: {
    percent: { type: Number, default: 0 },
    size: { type: Number, default: 140 },
    stroke: { type: Number, default: 10 },
    color: { type: String, default: '#2BA471' },
    trackColor: { type: String, default: '#ECEEF1' },
    label: { type: String, default: '今日完成' }
  },

  data() {
    return {
      canvasId: `ring-${Math.random().toString(36).slice(2, 9)}`,
      ready: false,
      firstDrawTimer: null
    };
  },

  computed: {
    wrapStyle() {
      return `width:${this.size}px;height:${this.size}px;`;
    },
    canvasStyle() {
      return `width:${this.size}px;height:${this.size}px;`;
    }
  },

  watch: {
    percent() {
      this.$nextTick(() => this.draw());
    },
    color() {
      this.$nextTick(() => this.draw());
    }
  },

  mounted() {
    this.$nextTick(() => {
      this.ready = true;
      // H5 首帧 canvas 尺寸可能还没稳定，延后再画一次
      this.firstDrawTimer = setTimeout(() => this.draw(), 50);
    });
  },

  beforeDestroy() {
    if (this.firstDrawTimer) clearTimeout(this.firstDrawTimer);
    this.firstDrawTimer = null;
  },

  methods: {
    draw() {
      if (!this.ready) return;
      const ctx = uni.createCanvasContext(this.canvasId, this);
      const size = this.size;
      const cx = size / 2;
      const cy = size / 2;
      const r = size / 2 - this.stroke / 2;

      ctx.clearRect(0, 0, size, size);

      // 轨道
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.lineWidth = this.stroke;
      ctx.strokeStyle = this.trackColor;
      ctx.stroke();

      // 进度：两端圆角
      const p = Math.min(Math.max(this.percent, 0), 100) / 100;
      if (p > 0) {
        ctx.beginPath();
        ctx.lineCap = 'round';
        ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
        ctx.lineWidth = this.stroke;
        ctx.strokeStyle = this.color;
        ctx.stroke();
      }

      ctx.draw();
    }
  }
};
</script>

<style lang="scss" scoped>
.ring-wrap {
  position: relative;
  display: inline-block;
}
.ring-canvas {
  display: block;
}
.ring-center {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.ring-value {
  font-size: 44rpx;
  font-weight: 700;
  color: var(--gray-9, #1f2329);
  line-height: 1.1;
}
.ring-unit { font-size: 24rpx; font-weight: 500; }
.ring-label {
  margin-top: 6rpx;
  font-size: 22rpx;
  color: var(--gray-4, #98a0ae);
}
</style>