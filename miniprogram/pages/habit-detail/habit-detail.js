/**
 * 习惯详情：热力图（Canvas 2D）+ 统计 + 打卡
 * 数据来源：habit(detail) + getHeatmap（带本地缓存）
 */

const api = require('../../utils/api');
const cache = require('../../utils/cache');
const dateUtil = require('../../utils/date');
const { errorText } = require('../../utils/errors');
const { freqText, streakText } = require('../../utils/habit');

const WEEKS = 53;

/** 把服务端返回的两个配额池拼成 "工作日 2/3 · 休息日 1/1" */
function segmentText(res) {
  const quota = res.weekQuota || {};
  const capped = res.weekCapped || {};
  const parts = [];
  if (quota.workday) parts.push(`工作日 ${Math.round(capped.workday || 0)}/${quota.workday}`);
  if (quota.restday) parts.push(`休息日 ${Math.round(capped.restday || 0)}/${quota.restday}`);
  return parts.join(' · ');
}

Page({
  data: {
    loading: true,
    themeClass: '',
    isDark: false,
    id: '',
    habit: null,
    freqText: '',
    weeks: WEEKS,
    heatmapDates: [],
    heatmapCounts: {},
    todayCount: 0,
    todayDone: false,
    canMakeup: false,
    makeupDate: '',
    remark: '',
    // 展示用：连续单位、本周进度、两个配额池的分项进度
    streakUnitText: '天',
    weekText: '',
    weekSegmentText: '',
    targetToday: true,
    needCheckin: true
  },

  onLoad(options) {
    this.syncTheme();
    const id = options.id;
    if (!id) {
      this.setData({ loading: false });
      return;
    }
    this.setData({ id, weeks: WEEKS });
    this.fetchHabit(id);
    this.fetchHeatmap(id);
  },

  onShow() {
    // 从编辑页返回后要看到最新内容（名字/目标次数可能已改）
    this.syncTheme();
    if (this.data.id) this.fetchHabit(this.data.id, true);
  },

  /** 从 globalData 取当前主题；热力图是 Canvas，dark 变了必须让组件重画 */
  syncTheme() {
    const app = getApp();
    const cls = app && app.themeClass ? app.themeClass() : '';
    const isDark = !!(app && app.isDark && app.isDark());
    if (cls !== this.data.themeClass || isDark !== this.data.isDark) {
      this.setData({ themeClass: cls, isDark });
    }
  },

  onPullDownRefresh() {
    Promise.all([this.fetchHabit(this.data.id, true), this.fetchHeatmap(this.data.id, true)])
      .finally(() => wx.stopPullDownRefresh());
  },

  async fetchHabit(id, silent) {
    try {
      const res = await api.habitDetail(id);
      const h = res.habit;
      // 用服务端日期校准，保证「补昨天」算的是云端意义上的昨天
      if (res.date) dateUtil.setServerDate(res.date);
      this.setData({
        habit: h,
        freqText: freqText(h.frequency),
        loading: false,
        todayCount: res.todayCount || 0,
        todayDone: !!res.todayDone,
        // 只有「昨天是目标日 且 昨天还没打卡」才给补卡入口。
        // 之前用 lastCheckDate !== yesterday 判断，昨天打过卡也会显示入口，
        // 再补一次会走 count+1 静默重复计数。
        canMakeup: !!res.yesterdayIsTargetDay && !res.yesterdayDone,
        streakUnitText: res.streakUnit === 'week' ? '周' : '天',
        weekText: res.weekTotal ? `本周 ${Math.round(res.weekDone || 0)} / ${res.weekTotal}` : '',
        weekSegmentText: segmentText(res),
        targetToday: res.targetToday !== false,
        needCheckin: res.needCheckin !== false
      });
    } catch (e) {
      if (!silent) {
        this.setData({ loading: false });
        wx.showToast({ title: errorText(e, '加载失败'), icon: 'none' });
      }
    }
  },

  /** 补卡：仅允许昨天 */
  onMakeup() {
    const yesterday = dateUtil.addDays(dateUtil.today(), -1);
    wx.showModal({
      title: `补卡 ${yesterday}`,
      content: '确认补上昨天的打卡吗？补卡可以续上连续天数。',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          const res = await api.checkin(this.data.id, { date: yesterday });
          const day = yesterday;
          const dates = cache.heatmap.patch(this.data.id, day, true, res.count || 1);
          const counts = Object.assign({}, this.data.heatmapCounts, { [day]: res.count || 1 });
          this.setData({ heatmapDates: dates, heatmapCounts: counts, makeupDate: yesterday, canMakeup: false });
          wx.showToast({ title: `补卡成功 · 连续 ${res.streak} 天`, icon: 'none' });
          // 重新拉一次详情，刷新 streak / 累计次数 / 补卡入口状态
          this.fetchHabit(this.data.id, true);
        } catch (e) {
          this.fetchHabit(this.data.id, true);
          wx.showToast({ title: errorText(e, '补卡失败'), icon: 'none' });
        }
      }
    });
  },

  async fetchHeatmap(id, force) {
    const cacheKey = id;
    const cached = cache.heatmap.read(cacheKey);

    // 有缓存先渲染，再后台刷新（项目书 §7.3：热力图数据本地缓存）
    if (cached && cached.dates && !force) {
      this.setData({
        heatmapDates: cached.dates,
        heatmapCounts: cached.counts || {},
        loading: false
      });
    }

    try {
      const res = await api.heatmap(id, WEEKS * 7);
      const dates = res.dates || [];
      const counts = res.counts || {};
      // 缓存与页面都带 counts：热力图色阶按「当天打卡次数」分级，
      // 只存 dates 会让 365 个格子全部落到同一级
      cache.heatmap.write(cacheKey, { dates, counts });
      this.setData({ heatmapDates: dates, heatmapCounts: counts, loading: false });
    } catch (e) {
      if (!cached) {
        this.setData({ loading: false });
        wx.showToast({ title: '热力图加载失败', icon: 'none' });
      }
    }
  },

  async onCheckin() {
    if (this.data.todayDone) {
      wx.showToast({ title: '今日已完成，可在首页长按卡片取消', icon: 'none' });
      return;
    }
    try {
      // 备注为空时不要传，否则会把已有备注覆盖成空字符串
      const extra = this.data.remark ? { remark: this.data.remark } : {};
      const res = await api.checkin(this.data.id, extra);
      this.setData({ todayCount: res.count, todayDone: res.done, remark: '' });
      // 局部更新热力图，不重新拉取
      const today = dateUtil.today();
      const dates = cache.heatmap.patch(this.data.id, today, true, res.count);
      const counts = Object.assign({}, this.data.heatmapCounts, { [today]: res.count || 1 });
      this.setData({ heatmapDates: dates, heatmapCounts: counts });
      wx.vibrateShort({ type: 'medium' });
      wx.showToast({
        title: res.done
          ? streakText(res.streak, res.streakUnit || (this.data.streakUnitText === '周' ? 'week' : 'day'))
          : `${res.count}/${res.targetCount}`,
        icon: 'none'
      });
      this.fetchHabit(this.data.id, true);
    } catch (e) {
      this.fetchHabit(this.data.id, true);
      wx.showToast({ title: errorText(e, '打卡失败'), icon: 'none' });
    }
  },

  onRemark(e) {
    this.setData({ remark: e.detail.value });
  },

  goEdit() {
    wx.navigateTo({ url: `/pages/habit-edit/habit-edit?id=${this.data.id}` });
  },

  onArchive() {
    wx.showModal({
      title: '归档习惯',
      content: '归档后不再出现在今日列表，历史数据保留。可在「我的 - 已归档习惯」中随时恢复或彻底删除。',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await api.archiveHabit(this.data.id);
          wx.showToast({ title: '已归档', icon: 'none' });
          setTimeout(() => wx.navigateBack(), 600);
        } catch (e) {
          wx.showToast({ title: errorText(e, '操作失败'), icon: 'none' });
        }
      }
    });
  },

  onRemove() {
    wx.showModal({
      title: '彻底删除',
      content: '将同时删除该习惯的全部打卡记录，且不可恢复。建议先归档观察几天。',
      confirmColor: '#e34d59',
      success: async (r) => {
        if (!r.confirm) return;
        // 二次确认：不可逆操作
        const second = await new Promise((resolve) => {
          wx.showModal({
            title: '再次确认',
            content: '删除后无法恢复，确定继续吗？',
            confirmColor: '#e34d59',
            success: (rr) => resolve(rr.confirm)
          });
        });
        if (!second) return;

        try {
          await api.removeHabit(this.data.id, true);
          cache.heatmap.remove(this.data.id);
          wx.showToast({ title: '已删除', icon: 'none' });
          setTimeout(() => wx.navigateBack(), 600);
        } catch (e) {
          wx.showToast({ title: errorText(e, '删除失败'), icon: 'none' });
        }
      }
    });
  }
});