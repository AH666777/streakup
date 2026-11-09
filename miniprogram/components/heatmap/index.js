/**
 * heatmap：GitHub 风格热力图
 *
 * 项目书 §6 难点：「365 天 = 365 个小方块，用 Canvas 2D 一次绘制，别用 365 个 view」。
 * 本组件只创建一个 <canvas>，所有方块在 draw 回调里一次性画完，
 * 同时把 cell 坐标缓存到 this.cells 里用于触摸提示。
 *
 * 布局：列 = 周，行 = 周一至周日，底部预留月份标签。
 */

const config = require('../../config/index');

const MONTH_NAMES = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

// 方块间距。draw() 与触摸命中判定必须共用同一个值，
// 之前命中判定里硬编码了一个 3，改动其中一个就会点不准。
const GAP = 3;

Component({
  options: { addGlobalClass: true },

  properties: {
    // dates: ["YYYY-MM-DD", ...]（已去重）
    dates: { type: Array, value: [] },
    // counts: { "YYYY-MM-DD": 当天打卡次数 }。
    // ⚠️ 没有它色阶会永远失效：checkins 主键是 habitId_date，
    //    同一天只有一条记录，只给 dates 时每天算出来都恒为 1 次。
    counts: { type: Object, value: {} },
    // weeks: 展示多少周（默认 53 周 ≈ 365 天）
    weeks: { type: Number, value: 53 },
    // 是否显示月份标签
    showMonth: { type: Boolean, value: true },
    // Canvas 2D 读不到 CSS 变量，深色主题由页面显式传入并重绘
    dark: { type: Boolean, value: false }
  },

  data: {
    canvasWidth: 300,
    canvasHeight: 120,
    legendLevels: config.PALETTES.light.heatLevels,
    tipText: ''
  },

  lifetimes: {
    attached() {
      this.cells = [];
      this.startDate = null;
    },
    ready() {
      this.init();
    }
  },

  observers: {
    dates() {
      if (this._inited) this.draw();
    },
    counts() {
      if (this._inited) this.draw();
    },
    weeks() {
      if (this._inited) this.init();
    },
    dark() {
      if (!this._inited) return;
      // 图例是 wxml 里的小方块，不跟着换色会与画布上的方块对不上
      this.setData({ legendLevels: this.palette().heatLevels });
      this.draw();
    }
  },

  methods: {
    palette() {
      return config.PALETTES[this.data.dark ? 'dark' : 'light'];
    },

    async init() {
      this._inited = true;
      const query = this.createSelectorQuery();
      const info = await new Promise((resolve) => {
        query.select('#heatmap').fields({ node: true, size: true }).exec((res) => {
          resolve(res && res[0] ? res[0] : null);
        });
      });
      if (!info) return;
      this.canvasNode = info.node;
      this.canvasSize = { w: info.width, h: info.height };
      this.draw();
    },

    draw() {
      const node = this.canvasNode;
      if (!node) return;

      const palette = this.palette();
      const { w } = this.canvasSize;
      const cell = 9;      // 方块边长 px
      const gap = GAP;     // 间距 px（与触摸命中判定共用）
      const topPad = this.data.showMonth ? 16 : 2;
      const rows = 7;
      const weeks = Math.max(this.data.weeks, 1);
      const h = topPad + rows * cell + (rows - 1) * gap + 2;

      // 列宽自适应：尽量铺满容器宽度
      const step = (w - cell) / (weeks - 1 || 1);
      const colW = Math.min(cell + gap, step);
      // 触摸命中必须复用真实列宽（可能被 step 压缩），不能拿 size+GAP 反推
      this._colW = colW;
      const realCell = Math.max(colW - gap, 2);

      const dpr = wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : wx.getSystemInfoSync().pixelRatio;
      node.width = w * dpr;
      node.height = h * dpr;
      const ctx = node.getContext('2d');
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      // 计算起始日期：让最后一天是「本周的周日」
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const endWeekday = today.getDay() === 0 ? 7 : today.getDay(); // 1=周一 ... 7=周日
      const endDate = new Date(today);
      endDate.setDate(today.getDate() + (7 - endWeekday));
      const startDate = new Date(endDate);
      startDate.setDate(endDate.getDate() - (weeks * 7 - 1));
      this.startDate = startDate;

      const countMap = new Map();
      const counts = this.data.counts || {};
      (this.data.dates || []).forEach((d) => {
        countMap.set(d, Math.max(1, Number(counts[d]) || 1));
      });
      this.dateSet = countMap;

      this.cells = [];
      let lastMonth = -1;

      for (let col = 0; col < weeks; col += 1) {
        const x = col * colW;
        for (let row = 0; row < rows; row += 1) {
          const y = topPad + row * (realCell + gap);
          const cellDate = new Date(startDate);
          cellDate.setDate(startDate.getDate() + col * 7 + row);
          const key = fmt(cellDate);

          const isFuture = cellDate.getTime() > today.getTime();
          const count = countMap.get(key) || 0;
          const level = isFuture ? -1 : levelOf(count);
          const color = isFuture ? palette.heatFuture : palette.heatLevels[level];

          roundRect(ctx, x, y, realCell, realCell, 2);
          ctx.fillStyle = color;
          ctx.fill();

          this.cells.push({ x, y, size: realCell, date: key, count });

          // 月份标签：每列首次出现新月份时打一个
          if (this.data.showMonth && row === 0) {
            const m = cellDate.getMonth();
            if (m !== lastMonth) {
              ctx.fillStyle = palette.label;
              ctx.font = '9px sans-serif';
              ctx.fillText(MONTH_NAMES[m], x, 10);
              lastMonth = m;
            }
          }
        }
      }

      this.setData({ canvasWidth: w, canvasHeight: h });
    },

    /* -------- 触摸提示：显示当天打卡次数 -------- */
    onTouchStart(e) { this.handleTouch(e); },
    onTouchMove(e) { this.handleTouch(e); },
    onTouchEnd() {
      // 手指移开不立即清除，保留 1.5s 便于阅读
      clearTimeout(this._tipTimer);
      this._tipTimer = setTimeout(() => this.setData({ tipText: '' }), 1500);
    },

    handleTouch(e) {
      if (!this.cells.length || !e.touches.length) return;
      const t = e.touches[0];
      // canvas 坐标换算：t.x 在部分基础库为 undefined，用 clientX 减 boundingRect
      const x = t.x !== undefined ? t.x : 0;
      const y = t.y !== undefined ? t.y : 0;

      let hit = null;
      // cells 是按列优先存的，列内行连续，适合按 x 先定位列再小范围扫描
      const perCol = 7;
      // 真实列宽是 colW；原来用 cells[0].size + GAP 估算，窄屏被压缩后会串列
      const colW = this._colW || (this.cells[0].size + GAP);
      const colGuess = Math.floor(x / colW);
      for (let c = colGuess - 1; c <= colGuess + 1; c += 1) {
        for (let r = 0; r < perCol; r += 1) {
          const cell = this.cells[c * perCol + r];
          if (!cell) continue;
          if (x >= cell.x && x <= cell.x + cell.size && y >= cell.y && y <= cell.y + cell.size) {
            hit = cell;
          }
        }
      }

      if (hit) {
        const tip = hit.count > 0 ? `${hit.date} · ${hit.count} 次` : `${hit.date} · 未打卡`;
        if (tip !== this.data.tipText) this.setData({ tipText: tip });
      }
    }
  }
});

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