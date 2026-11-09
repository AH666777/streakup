<template>
  <view class="hm-wrap">
    <canvas
      :canvas-id="canvasId"
      :id="canvasId"
      class="hm-canvas"
      :style="canvasStyle"
      @touchstart="onTouch"
      @touchmove="onTouch"
      @touchend="onTouchEnd"
      @mousemove="onMouseMove"
      @mouseleave="onTouchEnd"
    ></canvas>
    <view class="hm-legend">
      <text class="hm-legend-text">少</text>
      <view
        v-for="(c, i) in legendLevels"
        :key="i"
        class="hm-legend-item"
        :style="`background:${c}`"
      ></view>
      <text class="hm-legend-text">多</text>
      <text class="hm-tip" v-if="tipText">{{ tipText }}</text>
    </view>
  </view>
</template>

<script>
/**
 * heatmap GitHub 风格热力图
 *
 * 项目书 §6：365 天用 Canvas 一次绘制，别用 365 个 view。
 * 本组件只创建一个 canvas，所有方块一次性画完，坐标缓存到 cells 供触摸提示。
 *
 * ⚠️ 跨端改造要点（这是迁移中最容易出bug 的一处）：
 * 1. 原生用`canvas type="2d"` + SelectorQuery.node → H5 端不可用，
 *    改用 uni.createCanvasContext（两端都支持）。
 * 2. **触摸坐标**：原生靠 e.touches[0].x/y（相对 canvas 的局部坐标），
 *    但 H5 端该字段可能 undefined，必须用
 *    SelectorQuery.boundingClientRect() 拿到 canvas 的屏幕位置，
 *    再用 clientX/clientY 减去它换算成局部坐标。
 * 3. H5 端鼠标移动也需要能查日期 → 额外监听 mousemove。
 */

const LEVEL_COLORS = ['#EBEDF0', '#C6E7D5', '#7FD3AB', '#3FA97C', '#1F7A57'];
const MONTH_NAMES = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
const ROWS = 7;

export default {
  name: 'heatmap',

  props: {
    //dates: ["YYYY-MM-DD", ...]
    dates: { type: Array, default: () => [] },
    weeks: { type: Number, default: 53 },
    showMonth: { type: Boolean, default: true }
  },

  emits: ['select'],

  data() {
    return {
      canvasId: `hm-${Math.random().toString(36).slice(2, 9)}`,
      canvasW: 300,
      canvasH: 120,
      legendLevels: LEVEL_COLORS,
      tipText: '',
      tipTimer: null,
      measureTimer: null
    };
  },

  computed: {
    canvasStyle() {
      return `width:${this.canvasW}px;height:${this.canvasH}px;`;
    }
  },

  watch: {
    dates() {
      this.$nextTick(() => this.draw());
    },
    weeks() {
      this.$nextTick(() => this.init());
    }
  },

  mounted() {
    this.init();
  },

  methods: {
    init() {
      this.$nextTick(() => {
        this.measure();
        // H5 首帧尺寸可能不稳定，延后再量一次
        this.measureTimer = setTimeout(() => this.measure(), 60);
      });
    },

    measure() {
      uni.createSelectorQuery().in(this).select(`#${this.canvasId}`).boundingClientRect((rect) => {
        if (rect && rect.width) {
          this.canvasW = rect.width;
          this.draw();
        }
      }).exec();
    },

    draw() {
      const w = this.canvasW;
      if (!w) return;

      const cell = 9;
      const gap = 3;
      const topPad = this.showMonth ? 16 : 2;
      const weeks = Math.max(this.weeks, 1);
      const h = topPad +ROWS * cell + (ROWS - 1) * gap + 2;

      this.canvasH = h;
      this.canvasRect = null; // 触摸时惰性获取

      // 列宽自适应：尽量铺满容器宽度
      const step = (w - cell) / (weeks - 1 || 1);
      const colW = Math.min(cell + gap, step);
      const realCell = Math.max(colW - gap, 2);

      const ctx = uni.createCanvasContext(this.canvasId, this);

      // 起始日期：让最后一列是「本周的周日」
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const endWeekday = today.getDay() === 0 ? 7 : today.getDay();
      const endDate = new Date(today);
      endDate.setDate(today.getDate() + (7 - endWeekday));
      const startDate = new Date(endDate);
      startDate.setDate(endDate.getDate() - (weeks * ROWS - 1));

      const countMap = new Map();
      (this.dates || []).forEach((d) => countMap.set(d, (countMap.get(d) || 0) + 1));

      this.cells = [];
      this.cellSize = realCell;
      let lastMonth = -1;

      for (let col = 0; col < weeks; col += 1) {
        const x = col * colW;
        for (let row = 0; row < ROWS; row += 1) {
          const y = topPad + row * (realCell + gap);
          const cellDate = new Date(startDate);
          cellDate.setDate(startDate.getDate() + col * ROWS + row);
          const key = fmt(cellDate);

          const isFuture = cellDate.getTime() > today.getTime();
          const count = countMap.get(key) || 0;
          const level = isFuture ? -1 : levelOf(count);
          const color = isFuture ? 'rgba(235,237,240,0.35)' : LEVEL_COLORS[level];

          roundRect(ctx, x, y, realCell, realCell, 2);
          ctx.fillStyle = color;
          ctx.fill();

          this.cells.push({ x, y, size: realCell, date: key, count });

          // 月份标签：每列首次出现新月份时打一个
          if (this.showMonth && row === 0) {
            const m = cellDate.getMonth();
            if (m !== lastMonth) {
              ctx.fillStyle = '#98a0ae';
              ctx.font = '9px sans-serif';
              ctx.fillText(MONTH_NAMES[m], x, 10);
              lastMonth = m;
            }
          }
        }
      }

      ctx.draw();
    },

    /** 惰性获取 canvas 的屏幕位置（H5 触摸坐标换算必需） */
    ensureRect(cb) {
      if (this.canvasRect) {
        cb(this.canvasRect);
        return;
      }
      uni.createSelectorQuery().in(this).select(`#${this.canvasId}`).boundingClientRect((rect) => {
        this.canvasRect = rect || null;
        cb(this.canvasRect);
      }).exec();
    },

    /** 触摸事件（小程序端） */
    onTouch(e) {
      if (!this.cells || !this.cells.length || !e.touches || !e.touches.length) return;
      const t = e.touches[0];

      // 小程序端t.x/t.y 是相对 canvas 的局部坐标，但 H5 端可能没有
      if (t.x !== undefined && t.y !== undefined && !isNaN(t.x)) {
        this.pick(t.x, t.y);
        return;
      }

      // 兜底：用 clientX/Y 减 canvas 屏幕位置换算（兼容 H5）
      this.ensureRect((rect) => {
        if (!rect) return;
        const x = (t.clientX || 0) - rect.left;
        const y = (t.clientY || 0) - rect.top;
        this.pick(x, y);
      });
    },

    /** 鼠标移动（H5 端预览用） */
    onMouseMove(e) {
      if (!this.cells || !this.cells.length) return;
      // H5 下鼠标事件没有 touches
      const rect = this.canvasRect;
      if (!rect) {
        this.ensureRect(() => this.onMouseMove(e));
        return;
      }
      const point = e.touches && e.touches.length ? e.touches[0] : e;
      const x = (point.clientX || 0) - rect.left;
      const y = (point.clientY || 0) - rect.top;
      this.pick(x, y);
    },

    onTouchEnd() {
      // 手指移开不立即清除，保留一会儿便于阅读
      if (this.tipTimer) clearTimeout(this.tipTimer);
      this.tipTimer = setTimeout(() => { this.tipText = ''; }, 1800);
    },

    /** 根据局部坐标查找方块并更新提示 */
    pick(x, y) {
      if (!this.cells.length) return;
      const size = this.cellSize || 9;
      const step = size + 3;
      let hit = null;

      // 按 x 先定位列，再在列内扫 7 行（cells 是列优先存储）
      const colGuess = Math.floor(x / step);
      for (let c = colGuess - 1; c <= colGuess + 1; c += 1) {
        for (let r = 0; r < ROWS; r += 1) {
          const cell = this.cells[c * ROWS + r];
          if (!cell) continue;
          if (x >= cell.x && x <= cell.x + cell.size
            && y >= cell.y && y <= cell.y + cell.size) {
            hit = cell;
          }
        }
      }

      if (hit) {
        const tip = hit.count > 0
          ? `${hit.date} · ${hit.count} 次`
          : `${hit.date} · 未打卡`;
        if (tip !== this.tipText) {
          this.tipText = tip;
          this.$emit('select', hit);
        }
      }
    }
  },
  // 离开页面时清掉所有定时器，否则回调会持有已销毁的组件实例
  beforeDestroy() {
    if (this.tipTimer) clearTimeout(this.tipTimer);
    if (this.measureTimer) clearTimeout(this.measureTimer);
    this.tipTimer = null;
    this.measureTimer = null;
  }
};

/* ---------------- 工具 ---------------- */

function fmt(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function levelOf(count) {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count <= 4) return 3;
  return 4;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
</script>

<style lang="scss" scoped>
.hm-wrap {
  width: 100%;
}
.hm-canvas {
  display: block;
  width: 100%;
}
.hm-legend {
  display: flex;
  align-items: center;
  margin-top: 16rpx;
}
.hm-legend-text {
  font-size: 20rpx;
  color: var(--gray-4, #98a0ae);
  margin: 0 10rpx;
}
.hm-legend-item {
  width: 22rpx;
  height: 22rpx;
  border-radius: 6rpx;
  margin: 0 4rpx;
}
.hm-tip {
  margin-left: 20rpx;
  font-size: 22rpx;
  color: var(--gray-4, #98a0ae);
}
</style>