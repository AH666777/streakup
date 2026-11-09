/**
 * 我的：会员状态、设置、关于
 */

const api = require('../../utils/api');
const cache = require('../../utils/cache');
const config = require('../../config/index');
const { errorText } = require('../../utils/errors');
const { freqText } = require('../../utils/habit');

const THEMES = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' }
];

Page({
  data: {
    vip: {
      isVip: false,
      habitCount: 0,
      freeLimit: config.FREE_HABIT_LIMIT,
      remaining: config.FREE_HABIT_LIMIT
    },
    version: config.APP_VERSION,
    themeLabel: '跟随系统',
    themeClass: '',
    exporting: false
  },

  onShow() {
    this.syncTheme();
    this.loadVip();
    this.loadMeta();
  },

  /** 从 globalData 取当前主题，渲染成根节点 class */
  syncTheme() {
    const app = getApp();
    const cls = app && app.themeClass ? app.themeClass() : '';
    if (cls !== this.data.themeClass) this.setData({ themeClass: cls });
  },

  async loadVip() {
    const app = getApp();
    if (!app || !app.loadVip) return;
    // app.loadVip 内部有 TTL 缓存，不会每次进页面都发请求
    const data = await app.loadVip();
    // 接口已返回 freeLimit 时以接口为准，这里给的只是首屏兜底
    if (data) this.setData({ vip: Object.assign({ freeLimit: config.FREE_HABIT_LIMIT }, data) });
  },

  loadMeta() {
    // ⚠️ 不能用 wx.getAppBaseInfo().version：那是**微信客户端**版本（8.0.xx），
    //    不是小程序版本。小程序自身版本在项目里维护，发版时改 config.APP_VERSION。
    const theme = cache.get('theme', 'system');
    const label = (THEMES.find((t) => t.value === theme) || THEMES[2]).label;
    this.setData({ version: config.APP_VERSION, themeLabel: label });
  },

  goStats() {
    wx.switchTab({ url: '/pages/stats/stats' });
  },

  // 归档不是终点：这里能列出、恢复、彻底删除已归档的习惯
  goArchive() {
    wx.navigateTo({ url: '/pages/archive/archive' });
  },

  onVip() {
    wx.showModal({
      title: '会员权益',
      content: '¥30 / 年\n\n· 无限习惯（免费限 3 个）\n· 高级数据看板与导出\n· 主题皮肤\n· 历史数据永久保留\n\n会员功能正在内测，正式版将接入微信支付。',
      showCancel: true,
      cancelText: '知道了',
      confirmText: '加入内测',
      success: (r) => {
        if (r.confirm) {
          wx.showToast({ title: '已记录你的意愿', icon: 'none' });
        }
      }
    });
  },

  onReminderSetting() {
    const tmplId = config.REMIND_TEMPLATE_ID;
    if (!tmplId) {
      wx.showModal({
        title: '提醒设置',
        content: '订阅消息模板尚未配置，暂时无法开启提醒。\n\n提醒时间可在编辑习惯时设置。',
        showCancel: false
      });
      return;
    }
    wx.showModal({
      title: '提醒设置',
      content: '订阅消息为一次性授权：每次打卡成功后会再次请求授权，累计授权即可持续收到提醒。\n\n提醒时间在编辑习惯时设置。',
      confirmText: '开启提醒',
      cancelText: '返回',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          const res = await api.requestSubscribe(tmplId);
          wx.showToast({
            title: res && res[tmplId] === 'accept' ? '已开启提醒' : '未开启提醒',
            icon: 'none'
          });
        } catch (e) {
          wx.showToast({ title: '授权未完成', icon: 'none' });
        }
      }
    });
  },

  onTheme() {
    wx.showActionSheet({
      itemList: THEMES.map((t) => t.label),
      success: (res) => {
        const t = THEMES[res.tapIndex];
        const app = getApp();
        // 交给 app.setTheme：它会写入缓存、解析 system、同步导航栏配色
        if (app && app.setTheme) app.setTheme(t.value);
        this.setData({ themeLabel: t.label, themeClass: app && app.themeClass ? app.themeClass() : '' });
        wx.showToast({ title: `已切换为${t.label}`, icon: 'none' });
      }
    });
  },

  /**
   * 导出数据：生成 CSV 写入剪贴板。
   * 不引入文件下载（小程序无文件系统），剪贴板是最轻且可用的交付方式。
   */
  async onExport() {
    if (!this.data.vip.isVip) {
      wx.showModal({
        title: '会员功能',
        content: '导出数据是会员权益，开通后即可使用。',
        showCancel: false
      });
      return;
    }
    if (this.data.exporting) return;

    this.setData({ exporting: true });
    wx.showLoading({ title: '正在整理数据' });
    try {
      const listRes = await api.listHabits();
      const habits = listRes.list || [];
      if (!habits.length) {
        wx.hideLoading();
        wx.showToast({ title: '还没有可导出的数据', icon: 'none' });
        return;
      }

      // 先并发取数，再按 habits 的顺序拼行。
      // 之前在 async 回调里直接 rows.push，完成顺序取决于网络返回先后，
      // 导出的 CSV 行序每次都可能不同，用户没法对照。
      const body = await Promise.all(habits.map(async (h) => {
        const dates = await api.heatmap(h._id, 365).catch(() => ({ dates: [] }));
        return [
          h.name,
          freqText(h.frequency),
          h.streak || 0,
          h.maxStreak || 0,
          h.totalCount || 0,
          (dates.dates || []).join(' ')
        ];
      }));
      const rows = [['习惯', '频次', '当前连续', '最长连续', '累计次数', '打卡日期'], ...body];

      const csv = rows.map((r) => r.map(escapeCsv).join(',')).join('\n');
      await wx.setClipboardData({ data: csv });
      wx.hideLoading();
      wx.showModal({
        title: '已复制到剪贴板',
        content: `共 ${habits.length} 个习惯、${rows.length - 1} 行，可粘贴到备忘录或表格应用。`,
        showCancel: false
      });
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: errorText(e, '导出失败'), icon: 'none' });
    } finally {
      this.setData({ exporting: false });
    }
  },

  onClearCache() {
    wx.showModal({
      title: '清除本地缓存',
      content: '仅清除本机缓存的热力图等临时数据，不会删除云端打卡记录。',
      success: (r) => {
        if (!r.confirm) return;
        try {
          const keys = ['theme'];
          keys.forEach((k) => cache.remove(k));
          // heatmap 缓存带前缀，遍历清理
          const info = wx.getStorageInfoSync();
          info.keys.filter((k) => k.indexOf('streakup:heatmap:') === 0).forEach((k) => wx.removeStorageSync(k));
          wx.showToast({ title: '已清除', icon: 'success' });
        } catch (e) {
          wx.showToast({ title: '清除失败', icon: 'none' });
        }
      }
    });
  },

  showPrivacy() {
    getApp().showPrivacyDialog();
  },

  onFeedback() {
    wx.showModal({
      title: '意见反馈',
      content: `${config.APP_NAME} v${config.APP_VERSION} MVP。\n\n遇到问题可在「小程序客服」中反馈，我们会尽快处理。`,
      showCancel: false
    });
  }
});

/** CSV 转义：含逗号 / 引号 / 换行的字段需要包引号并转义内部引号 */
function escapeCsv(v) {
  const s = String(v === undefined || v === null ? '' : v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}