/**
 * 已归档习惯：列出 / 恢复 / 彻底删除
 *
 * 为什么要有这个页面：归档只是把 archived 置 true，列表接口会把它过滤掉。
 * 详情页原本写着「可随时恢复」，但归档后用户根本进不去那个详情页 ——
 * 等于承诺了一个不存在的入口，历史打卡记录也跟着变成孤儿数据。
 */

const api = require('../../utils/api');
const dateUtil = require('../../utils/date');
const { errorText } = require('../../utils/errors');
const { freqText } = require('../../utils/habit');

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} 归档`;
}

Page({
  data: {
    themeClass: '',
    loading: true,
    restoring: false,
    list: []
  },

  onShow() {
    this.syncTheme();
    this.load();
  },

  syncTheme() {
    const app = getApp();
    const cls = app && app.themeClass ? app.themeClass() : '';
    if (cls !== this.data.themeClass) this.setData({ themeClass: cls });
  },

  async load() {
    try {
      const res = await api.listArchivedHabits();
      // 接口只要返回日期，前端就要校准：云端强制 Asia/Shanghai，是唯一权威时基
      if (res && res.date) dateUtil.setServerDate(res.date);
      const list = ((res && res.list) || []).map((h) => Object.assign({}, h, {
        freqText: freqText(h.frequency),
        archivedText: fmtTime(h.updatedAt)
      }));
      this.setData({ list, loading: false });
    } catch (e) {
      this.setData({ loading: false });
      wx.showToast({ title: errorText(e, '加载失败'), icon: 'none' });
    }
  },

  onRestore(e) {
    const id = e.currentTarget.dataset.id;
    if (!id || this.data.restoring) return;
    this.setData({ restoring: true });
    wx.showLoading({ title: '正在恢复' });
    api.restoreHabit(id).then(() => {
      wx.hideLoading();
      this.setData({ restoring: false });
      wx.showToast({ title: '已恢复', icon: 'success' });
      this.load();
    }).catch((err) => {
      wx.hideLoading();
      this.setData({ restoring: false });
      wx.showToast({ title: errorText(err, '恢复失败'), icon: 'none' });
    });
  },

  onRemove(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.showModal({
      title: '彻底删除',
      content: '将同时删除该习惯的全部打卡记录，且不可恢复。',
      confirmColor: '#e34d59',
      success: (r) => {
        if (!r.confirm) return;
        api.removeHabit(id, false).then(() => {
          wx.showToast({ title: '已删除', icon: 'none' });
          this.load();
        }).catch((err) => {
          wx.showToast({ title: errorText(err, '删除失败'), icon: 'none' });
        });
      }
    });
  }
});
