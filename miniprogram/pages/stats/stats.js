/**
 * 总览数据看板
 * 趋势图同样用 Canvas 2D 手绘，避免引入 echarts（项目书 §3：echarts 太重）
 */

const api = require('../../utils/api');
const dateUtil = require('../../utils/date');
const config = require('../../config/index');
const { errorText } = require('../../utils/errors');

const DEFAULT_DATA = {
  truncated: false,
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

Page({
  data: {
    loading: true,
    loaded: false,
    themeClass: '',
    isDark: false,
    // 区间按「整周」给：折线每个点是一个完整自然周，点数 = days / 7。
    // 之前用 7/30/56 天配按周聚合，7 天只画出 2 个点，首尾还是半周。
    range: 28,
    ranges: [
      { label: '近 4 周', days: 28 },
      { label: '近 8 周', days: 56 },
      { label: '近 12 周', days: 84 }
    ],
    data: DEFAULT_DATA,
    weekdayHeights: [0, 0, 0, 0, 0, 0, 0],
    todayIndex: 0
  },

  onShow() {
    this.syncTheme();
    this.fetchStats();
  },

  /** 从 globalData 取当前主题；Canvas 不认 CSS 变量，主题变了必须重画 */
  syncTheme() {
    const app = getApp();
    const cls = app && app.themeClass ? app.themeClass() : '';
    const isDark = !!(app && app.isDark && app.isDark());
    if (cls !== this.data.themeClass || isDark !== this.data.isDark) {
      this.setData({ themeClass: cls, isDark });
      // 重绘用当前已加载的序列，不重新请求接口
      const s = this.data.data.rangeSeries;
      if (s && s.length) this.drawTrend(s, this.data.data.rangeLabels);
    }
  },

  onPullDownRefresh() {
    this.fetchStats().finally(() => wx.stopPullDownRefresh());
  },

  onRange(e) {
    const days = e.currentTarget.dataset.days;
    if (days === this.data.range) return;
    this.setData({ range: days, loading: true });
    this.fetchStats();
  },

  async fetchStats() {
    try {
      const res = await api.stats(this.data.range);
      const merged = Object.assign({}, DEFAULT_DATA, res);
      // 用服务端日期校准时基，避免跨时区用户看到"今天"指的不是同一天
      if (res.date) dateUtil.setServerDate(res.date);

      // 柱状图高度百分比（相对最大值）
      const max = Math.max(...merged.weekdaySeries, 1);
      const heights = merged.weekdaySeries.map((v) => Math.max(Math.round((v / max) * 100), v > 0 ? 8 : 2));

      const jsDay = dateUtil.weekday(dateUtil.today());
      const todayIndex = (jsDay === 0 ? 7 : jsDay) - 1;

      this.setData({
        loading: false,
        loaded: true,
        data: merged,
        weekdayHeights: heights,
        todayIndex
      });

      if (merged.rangeSeries.length) this.drawTrend(merged.rangeSeries, merged.rangeLabels);
    } catch (e) {
      this.setData({ loading: false, loaded: true });
      wx.showToast({ title: errorText(e, '加载失败'), icon: 'none' });
    }
  },

  /** 手绘折线图 */
  drawTrend(series, labels) {
    // Canvas 2D 读不到 CSS 变量，颜色必须按主题显式取
    const app = getApp();
    const palette = (app && app.canvasPalette) ? app.canvasPalette() : config.PALETTES.light;
    const query = this.createSelectorQuery();
    query.select('#trend').fields({ node: true, size: true }).exec((res) => {
      if (!res || !res[0] || !res[0].node) return;
      const node = res[0].node;
      const { width, height } = res[0];
      const dpr = wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : wx.getSystemInfoSync().pixelRatio;
      node.width = width * dpr;
      node.height = height * dpr;

      const ctx = node.getContext('2d');
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const padX = 16;
      const padY = 20;
      const w = width - padX * 2;
      const h = height - padY * 2;
      const step = series.length > 1 ? w / (series.length - 1) : w;

      // 横向参考线
      ctx.strokeStyle = palette.grid;
      ctx.lineWidth = 1;
      [0, 50, 100].forEach((v) => {
        const y = padY + h - (v / 100) * h;
        ctx.beginPath();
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
      const grad = ctx.createLinearGradient(0, padY, 0, padY + h);
      grad.addColorStop(0, palette.areaTop);
      grad.addColorStop(1, palette.areaBottom);
      ctx.fillStyle = grad;
      ctx.fill();

      // 折线
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // 数据点
      ctx.fillStyle = palette.accent;
      pts.forEach((p) => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fill();
      });

      // 首尾标签
      ctx.fillStyle = palette.label;
      ctx.font = '10px sans-serif';
      if (labels && labels.length) {
        ctx.fillText(labels[0], padX, height - 4);
        const last = labels[labels.length - 1];
        ctx.fillText(last, padX + w - ctx.measureText(last).width, height - 4);
      }
    });
  }
});