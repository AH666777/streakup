<template>
  <view class="page">
    <view class="seg-wrap">
      <view class="seg">
        <view
          v-for="r in ranges"
          :key="r.days"
          class="seg-item"
          :class="{ active: days === r.days }"
          @click="onRange(r.days)"
        >{{ r.label }}</view>
      </view>
    </view>

    <view v-if="loading && !loaded" class="loading">加载中…</view>

    <block v-else>
      <!-- 汇总卡 -->
      <view class="summary">
        <view class="summary-item">
          <text class="summary-num">{{ data.weekRate }}<text class="summary-unit">%</text></text>
          <text class="summary-label">本周完成率</text>
        </view>
        <view class="summary-item">
          <text class="summary-num">{{ data.maxStreak }}</text>
          <text class="summary-label">最长连续(天)</text>
        </view>
        <view class="summary-item">
          <text class="summary-num">{{ data.totalCheckins }}</text>
          <text class="summary-label">累计打卡</text>
        </view>
      </view>

      <!-- 本周每日柱状图 -->
      <view class="card">
        <text class="card-title">本周完成情况</text>
        <view class="bar-row">
          <view class="bar-col" v-for="(v, i) in data.weekdaySeries" :key="i">
            <text class="bar-value">{{ v }}</text>
            <view class="bar-track">
              <view class="bar-fill" :style="`height:${weekdayHeights[i]}%`"></view>
            </view>
            <text class="bar-label" :class="{ today: i === todayIndex }">
              {{ data.weekdayLabels[i] }}
            </text>
          </view>
        </view>
      </view>

      <!-- 区间趋势折线图 -->
      <view class="card" v-if="data.rangeSeries.length">
        <view class="row-between card-head">
          <text class="card-title">每周完成率趋势</text>
          <text class="sub">区间完成率 {{ data.rangeRate }}%</text>
        </view>
        <view class="line-chart">
          <canvas
            :canvas-id="trendId"
            :id="trendId"
            class="trend-canvas"
          ></canvas>
        </view>
      </view>

      <!-- Top 习惯 -->
      <view class="card" v-if="data.topHabits.length">
        <text class="card-title">习惯排行（按当前连续）</text>
        <view class="rank-item" v-for="h in data.topHabits" :key="h.id">
          <text class="rank-icon" :style="`background:${h.color}1A`">{{ h.icon }}</text>
          <text class="rank-name">{{ h.name }}</text>
          <text class="rank-value">🔥 {{ h.streak }} 天 · 累计 {{ h.totalCount }}</text>
        </view>
      </view>

      <empty-tip
        v-if="!data.totalHabits"
        icon="📊"
        text="暂无统计数据"
        desc="创建习惯并开始打卡后，这里会显示完成率与趋势"
      />
    </block>
  </view>
</template>

<script>
/**
 * 总览数据看板
 * ⚠️ 跨端改造：折线图用 uni.createCanvasContext（H5 端也支持），
 *    原生的 canvas type="2d" 在 H5 不可用。
 */
import api from '../../utils/api';
import dateUtil from '../../utils/date';

const DEFAULT_DATA = {
  totalHabits: 0,
  totalCheckins: 0,
  maxStreak: 0,
  weekRate: 0,
  rangeRate: 0,
  weekdaySeries: [0, 0, 0, 0, 0, 0, 0],
  weekdayLabels: ['一', '二', '三', '四', '五', '六', '日'],
  rangeSeries: [],
  rangeLabels: [],
  topHabits: []
};

export default {
  data() {
    return {
      loading: true,
      loaded: false,
      days: 7,
      trendId: `trend-${Math.random().toString(36).slice(2, 9)}`,
      ranges: [
        { label: '近 7 天', days: 7 },
        { label: '近 30 天', days: 30 },
        { label: '近 56 天', days: 56 }
      ],
      data: JSON.parse(JSON.stringify(DEFAULT_DATA)),
      weekdayHeights: [0, 0, 0, 0, 0, 0, 0],
      todayIndex: 0
    };
  },

  onShow() {
    this.fetchStats();
  },

  onPullDownRefresh() {
    this.fetchStats().finally(() => uni.stopPullDownRefresh());
  },

  methods: {
    onRange(days) {
      if (days === this.days) return;
      this.days = days;
      this.loading = true;
      this.fetchStats();
    },

    async fetchStats() {
      try {
        const res = await api.stats(this.days);
        const merged = Object.assign({}, DEFAULT_DATA, res);

        // 柱状图高度百分比（相对最大值）
        const max = Math.max.apply(null, merged.weekdaySeries.concat([1]));
        const heights = merged.weekdaySeries.map(
          (v) => Math.max(Math.round((v / max) * 100), v > 0 ? 8 : 2)
        );

        const jsDay = dateUtil.weekday(dateUtil.today());
        const todayIndex = (jsDay === 0 ? 7 : jsDay) - 1;

        this.loading = false;
        this.loaded = true;
        this.data = merged;
        this.weekdayHeights = heights;
        this.todayIndex = todayIndex;

        if (merged.rangeSeries.length) {
          this.$nextTick(() => this.drawTrend(merged.rangeSeries, merged.rangeLabels));
        }
      } catch (e) {
        this.loading = false;
        this.loaded = true;
        uni.showToast({ title: e.message || '加载失败', icon: 'none' });
      }
    },

    /** 手绘折线图（uni.createCanvasContext 两端通用） */
    drawTrend(series, labels) {
      uni.createSelectorQuery().in(this).select(`#${this.trendId}`).boundingClientRect((rect) => {
        if (!rect || !rect.width) return;
        const width = rect.width;
        const height = 110;
        const ctx = uni.createCanvasContext(this.trendId, this);

        ctx.clearRect(0, 0, width, height);

        const padX = 16;
        const padY = 20;
        const w = width - padX * 2;
        const h = height - padY * 2;
        const step = series.length > 1 ? w / (series.length - 1) : w;

        // 横向参考线
        ctx.setLineWidth(1);
        [0, 50, 100].forEach((v) => {
          const y = padY + h - (v / 100) * h;
          ctx.beginPath();
          ctx.setStrokeStyle('#ECEEF1');
          ctx.moveTo(padX, y);
          ctx.lineTo(padX + w, y);
          ctx.stroke();
        });

        const pts = series.map((v, i) => ({
          x: padX + i * step,
          y: padY + h - (Math.max(Math.min(v, 100), 0) / 100) * h
        }));

        // 面积
        ctx.beginPath();
        ctx.moveTo(pts[0].x, padY + h);
        pts.forEach((p) => ctx.lineTo(p.x, p.y));
        ctx.lineTo(pts[pts.length - 1].x, padY + h);
        ctx.closePath();
        ctx.setFillStyle('rgba(43,164,113,0.20)');
        ctx.fill();

        // 折线
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.setStrokeStyle('#2BA471');
        ctx.setLineWidth(2);
        ctx.stroke();

        // 数据点
        ctx.setFillStyle('#2BA471');
        pts.forEach((p) => {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
          ctx.fill();
        });

        // 首尾标签
        ctx.setFillStyle('#98a0ae');
        ctx.setFontSize(10);
        if (labels && labels.length) {
          ctx.fillText(labels[0], padX, height - 2);
          ctx.fillText(labels[labels.length - 1], padX + w - 24, height - 2);
        }

        ctx.draw();
      }).exec();
    }
  }
};
</script>

<style lang="scss" scoped>
.page {
  min-height: 100vh;
  padding: 24rpx 0 60rpx;
}

.seg-wrap { padding: 0 24rpx 24rpx; }
.seg {
  display: flex;
  background: #fff;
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
  background: var(--green-light, #E8F6F0);
  color: var(--green, #2BA471);
  font-weight: 600;
}

.loading { padding: 120rpx 0; text-align: center; color: var(--gray-4, #98a0ae); }

.summary {
  display: flex;
  margin: 0 24rpx 24rpx;
  padding: 32rpx 0;
  background: linear-gradient(135deg, #2BA471, #3E9B7E);
  border-radius: var(--card-radius, 24rpx);
  box-shadow: 0 8rpx 24rpx rgba(43, 164, 113, 0.24);
}
.summary-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.summary-num {
  font-size: 44rpx;
  font-weight: 700;
  color: #fff;
  line-height: 1.2;
}
.summary-unit { font-size: 24rpx; }
.summary-label {
  margin-top: 6rpx;
  font-size: 22rpx;
  color: rgba(255, 255, 255, 0.82);
}

.card-title { display: block; }
.card-head { margin-bottom: 20rpx; }

.bar-row {
  display: flex;
  align-items: flex-end;
  height: 240rpx;
  margin-top: 20rpx;
}
.bar-col {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  height: 100%;
}
.bar-value {
  font-size: 20rpx;
  color: var(--gray-4, #98a0ae);
  margin-bottom: 6rpx;
}
.bar-track {
  flex: 1;
  width: 32rpx;
  background: var(--gray-1, #f5f6f8);
  border-radius: 8rpx;
  display: flex;
  align-items: flex-end;
  overflow: hidden;
}
.bar-fill {
  width: 100%;
  background: linear-gradient(180deg, #5CC79A, #2BA471);
  border-radius: 8rpx;
  transition: height 0.4s ease;
  min-height: 4rpx;
}
.bar-label {
  margin-top: 12rpx;
  font-size: 22rpx;
  color: var(--gray-4, #98a0ae);
}
.bar-label.today { color: var(--green, #2BA471); font-weight: 700; }

.line-chart { width: 100%; }
.trend-canvas { width: 100%; height: 220rpx; }

.rank-item {
  display: flex;
  align-items: center;
  padding: 20rpx 0;
  border-bottom: 2rpx solid var(--gray-2, #eceef1);
}
.rank-item:last-child { border-bottom: none; }
.rank-icon {
  width: 60rpx;
  height: 60rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 16rpx;
  font-size: 30rpx;
  margin-right: 20rpx;
}
.rank-name { flex: 1; font-size: 28rpx; }
.rank-value {
  font-size: 24rpx;
  color: var(--gray-4, #98a0ae);
}
</style>