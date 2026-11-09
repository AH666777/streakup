/**
 * progress-ring：完成进度环
 * 用 Canvas 2D 画圆环（微信原生无此组件，自绘成本极低）
 *
 * ⚠️ Canvas 2D 读不到 CSS 变量，深色主题必须由页面传入 dark，
 *    否则轨道色 #ECEEF1 会变成深色卡片上一圈刺眼的白环。
 */

const config = require('../../config/index');

Component({
  options: { addGlobalClass: true },

  properties: {
    percent: { type: Number, value: 0 },   // 0 - 100
    size: { type: Number, value: 140 },    // px
    stroke: { type: Number, value: 10 },   // px
    // 留空 = 跟随当前主题调色板；显式传入则用于单个环的自定义配色
    color: { type: String, value: '' },
    trackColor: { type: String, value: '' },
    dark: { type: Boolean, value: false },
    label: { type: String, value: '今日完成' }
  },

  data: {
    ready: false
  },

  lifetimes: {
    ready() {
      this.draw();
    },
    attached() {
      this._ready = false;
    }
  },

  observers: {
    'percent, color, trackColor, dark': function () {
      if (this._ready) this.draw();
    }
  },

  pageLifetimes: {
    show() {
      if (this._ready) this.draw();
    }
  },

  methods: {
    async draw() {
      const query = this.createSelectorQuery();
      // fields() 回调里的 res[0] 是 { node, width, height } 结构，
      // getContext / width 都在 res[0].node 上，不能对 res[0] 本身赋值。
      const info = await new Promise((resolve) => {
        query.select('#ring').fields({ node: true, size: true }).exec((res) => {
          resolve(res && res[0] && res[0].node ? res[0] : null);
        });
      });
      if (!info) return;
      this._ready = true;

      const { node, width, height } = info;
      const dpr = wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : wx.getSystemInfoSync().pixelRatio;
      node.width = width * dpr;
      node.height = height * dpr;

      const ctx = node.getContext('2d');
      ctx.scale(dpr, dpr);
      // 重绘前先清空，否则多次 draw 会叠加残影
      ctx.clearRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height / 2;
      const r = Math.min(width, height) / 2 - this.data.stroke / 2;
      const palette = config.PALETTES[this.data.dark ? 'dark' : 'light'];

      // 轨道
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.lineWidth = this.data.stroke;
      ctx.strokeStyle = this.data.trackColor || palette.ringTrack;
      ctx.stroke();

      // 进度：两端圆角
      const p = Math.min(Math.max(this.data.percent, 0), 100) / 100;
      if (p > 0) {
        ctx.beginPath();
        ctx.lineCap = 'round';
        ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
        ctx.lineWidth = this.data.stroke;
        ctx.strokeStyle = this.data.color || palette.accent;
        ctx.stroke();
      }
    }
  }
});