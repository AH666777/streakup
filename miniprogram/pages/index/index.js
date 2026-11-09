/**
 * 首页：今日待打卡列表 + 完成进度环 + 连续天数
 * 项目书开发启动顺序第 4 步「核心体验，值得多花时间」。
 */

const api = require('../../utils/api');
const dateUtil = require('../../utils/date');
const config = require('../../config/index');
const { errorText } = require('../../utils/errors');
const { freqText, streakText } = require('../../utils/habit');

Page({
  data: {
    loading: true,
    themeClass: '',
    isDark: false,
    list: [],
    dateText: '',
    greeting: '',
    percent: 0,
    doneCount: 0,
    // 今日需要打卡的习惯数（非目标日的习惯不计入分母）
    needCount: 0,
    streakItems: [
      { key: 'today', label: '今日完成', value: 0, color: '#2BA471' },
      { key: 'best', label: '最长连续', value: 0, color: '#e08a2e' },
      { key: 'total', label: '累计打卡', value: 0, color: '#3E7BFA' }
    ]
  },

  onLoad() {
    this.setHeaderText();
  },

  onShow() {
    // 每次进入都同步一次主题：用户可能在「我的」里刚切过
    this.syncTheme();
    // 跨零点 / 长时间后台后回到前台，日期与问候语需要重算
    this.setHeaderText();
    this.fetchList();
  },

  /** 从 globalData 取当前主题；进度环是 Canvas，dark 变了必须让组件重画 */
  syncTheme() {
    const app = getApp();
    const cls = app && app.themeClass ? app.themeClass() : '';
    const isDark = !!(app && app.isDark && app.isDark());
    if (cls !== this.data.themeClass || isDark !== this.data.isDark) {
      this.setData({ themeClass: cls, isDark });
    }
  },

  onPullDownRefresh() {
    this.fetchList().finally(() => wx.stopPullDownRefresh());
  },

  setHeaderText() {
    const h = new Date().getHours();
    let greeting = '今天也要加油';
    if (h < 6) greeting = '夜深了，早点休息';
    else if (h < 11) greeting = '早上好，开始今天';
    else if (h < 14) greeting = '中午好，别忘了打卡';
    else if (h < 18) greeting = '下午好，继续保持';
    else greeting = '晚上好，复盘一下';
    this.setData({
      greeting,
      dateText: `${dateUtil.today()} 周${dateUtil.WEEK_LABELS[dateUtil.weekday(dateUtil.today())]}`
    });
  },

  async fetchList() {
    this.setData({ loading: true });
    try {
      const res = await api.listHabits();
      // 以服务端日期为准：客户端本地时区可能与云端（Asia/Shanghai）不一致
      const serverDate = res.date || dateUtil.today();
      dateUtil.setServerDate(serverDate);
      const list = (res.list || []).map((h) => Object.assign({}, h, {
        freqText: freqText(h.frequency),
        streakText: streakText(h.streak, h.streakUnit)
      }));

      this.setData({ loading: false, list });
      this.recalc(serverDate);
    } catch (e) {
      this.setData({ loading: false });
      wx.showToast({ title: errorText(e, '加载失败'), icon: 'none' });
    }
  },

  /* ---------------- 打卡 ---------------- */
  async onCheckin(e) {
    const habitId = e.currentTarget.dataset.id;
    const btnId = `#btn-${habitId}`;
    const habit = this.data.list.find((h) => h._id === habitId);
    if (!habit) return;

    // 已完成 → 长按/再次点击视为取消，普通点击给提示
    if (habit.todayDone) {
      wx.showActionSheet({
        itemList: ['取消今天的打卡', '编辑习惯', '查看详情'],
        success: (res) => {
          if (res.tapIndex === 0) this.doCancel(habitId, btnId);
          else if (res.tapIndex === 1) this.goEdit(habit);
          else this.goDetail(habit);
        }
      });
      return;
    }

    try {
      wx.vibrateShort({ type: 'light' }); // 触感反馈
    } catch (e) { /* 部分机型不支持，忽略 */ }

    this.updateItem(habitId, { checking: true });
    try {
      // 不传 remark：云端保留已有备注，避免每次打卡把上次的备注清空
      const res = await api.checkin(habitId);
      this.unlockBtn(btnId);

      const done = res.done;
      this.updateItem(habitId, {
        todayCount: res.count,
        todayDone: done,
        streak: res.streak,
        maxStreak: Math.max(habit.maxStreak || 0, res.streak || 0),
        streakText: streakText(res.streak, res.streakUnit || habit.streakUnit),
        // 累计次数同步 +1，否则统计条要等下次下拉刷新才对
        totalCount: (habit.totalCount || 0) + 1,
        // 周配额进度以服务端为准：打完这一次可能刚好达标，按钮就该置灰
        weekDone: res.weekDone,
        weekTotal: res.weekTotal,
        weekRemaining: res.weekRemaining,
        weekMet: res.weekMet,
        needCheckin: res.needCheckin,
        checking: false
      });
      this.recalc();

      // 不再写 cache.heatmap.patch('', ...)：那个 key 是 heatmap:all，
      // 全项目无人读取，每次打卡纯多一次全量 Storage 读改写。
      // 详情页自己会用正确的 habitId key 做局部增量。
      wx.vibrateShort({ type: 'medium' });
      wx.showToast({
        title: done
          ? `已达成 · ${streakText(res.streak, res.streakUnit || habit.streakUnit)}`
          : `已记录 ${res.count}/${res.targetCount}`,
        icon: 'none'
      });

      // 顺势再请求一次订阅消息授权（订阅消息一次性的破解方式）
      this.askSubscribe();
    } catch (err) {
      this.unlockBtn(btnId);
      this.updateItem(habitId, { checking: false });
      // 打卡失败后以服务端为准重建列表，避免本地状态与云端分裂
      this.fetchList();
      wx.showToast({ title: errorText(err, '打卡失败'), icon: 'none' });
    }
  },

  async doCancel(habitId, btnId) {
    // ⚠️ 必须取到 habit：上一版直接引用了未定义的 habit，取消打卡必崩
    const habit = this.data.list.find((h) => h._id === habitId);
    if (!habit) return;

    const confirm = await new Promise((resolve) => {
      wx.showModal({
        title: '取消打卡',
        content: '取消后连续天数会同步回退，确定吗？',
        success: (r) => resolve(r.confirm)
      });
    });
    if (!confirm) return;

    try {
      const res = await api.cancelCheckin(habitId);
      this.unlockBtn(btnId);
      this.updateItem(habitId, {
        todayCount: 0,
        todayDone: false,
        streak: res.streak,
        streakText: streakText(res.streak, res.streakUnit || habit.streakUnit),
        totalCount: Math.max((habit.totalCount || 0) - 1, 0),
        weekDone: res.weekDone,
        weekTotal: res.weekTotal,
        weekRemaining: res.weekRemaining,
        weekMet: res.weekMet,
        needCheckin: res.needCheckin
      });
      this.recalc();
      wx.showToast({ title: '已取消', icon: 'none' });
    } catch (e) {
      this.unlockBtn(btnId);
      // 取消失败（多为记录已不存在）时以服务端为准重建列表
      this.fetchList();
      wx.showToast({ title: errorText(e, '取消失败'), icon: 'none' });
    }
  },

  /**
   * 局部更新单条：用 setData 路径只更新该行，
   * 避免整列表序列化带来的通信开销。
   */
  updateItem(id, patch) {
    const idx = this.data.list.findIndex((h) => h._id === id);
    if (idx < 0) return;
    this.setData({
      [`list[${idx}]`]: Object.assign({}, this.data.list[idx], patch)
    });
  },

  /**
   * 重算顶部统计块；dateStr 缺省时用本地日期。
   *
   * needCheckin 由服务端给出，含义是「今天是适用日且今天所在配额池还没达标」：
   *  - 非适用日（仅工作日习惯的周六）不进分母
   *  - 每周 N 次提前达标后也不进分母，否则会出现「3/5 已完成」这种噪音
   */
  recalc(dateStr) {
    const list = this.data.list;
    const date = dateStr || dateUtil.today();
    const needList = list.filter((h) => h.needCheckin);
    // 分子只算「今天该做且已经做完」的：配额达标后仍可继续打卡，但不算进完成度
    const doneCount = needList.filter((h) => h.todayDone).length;
    const needCount = needList.length;
    // 分母为 0 时（例如今天全是休息日习惯）不能让进度环变成 NaN / 100%
    const percent = needCount ? Math.min(Math.round((doneCount / needCount) * 100), 100) : 0;
    const total = list.reduce((s, h) => s + (h.totalCount || 0), 0);
    // 「最长连续」不带单位，只能统计天单位的习惯：
    // weekly 习惯的 maxStreak 是「周数」，混进来会出现「最长连续 12」——
    // 用户会读成 12 天，实际是 12 周。与 getStats 的 maxStreak 同一口径。
    const bestDay = list
      .filter((h) => h.streakUnit === 'day')
      .reduce((m, h) => Math.max(m, h.maxStreak || 0), 0);

    this.setData({
      doneCount,
      needCount,
      percent,
      dateText: `${date} 周${dateUtil.WEEK_LABELS[dateUtil.weekday(date)]}`,
      streakItems: [
        { key: 'today', label: '今日完成', value: `${doneCount}/${needCount}`, color: '#2BA471' },
        { key: 'best', label: '最长连续', value: bestDay, color: '#e08a2e' },
        { key: 'total', label: '累计打卡', value: total, color: '#3E7BFA' }
      ]
    });
  },

  unlockBtn(btnId) {
    const comp = this.selectComponent(btnId);
    if (comp && comp.unlock) comp.unlock();
  },

  /**
   * 订阅消息是一次性授权：每次打卡成功后顺势再要一次。
   * ⚠️ 模板 ID 未配置时直接跳过，避免报模板不存在。
   */
  /** 打卡成功后补一次订阅授权（订阅消息是一次性的，用一次少一次） */
  async askSubscribe() {
    const tmplId = config.REMIND_TEMPLATE_ID;
    if (!tmplId) return;
    try {
      const res = await api.requestSubscribe(tmplId);
      if (res && res[tmplId] === 'accept') {
        wx.showToast({ title: '已开启每日提醒', icon: 'none' });
      }
    } catch (e) {
      // 用户拒绝授权 / 基础库过低都不该打断打卡成功的反馈
      console.warn('[StreakUp] 订阅授权未完成', e && e.errMsg);
    }
  },

  /* ---------------- 跳转 ---------------- */
  goCreate() {
    wx.navigateTo({ url: '/pages/habit-edit/habit-edit' });
  },
  goEdit(habit) {
    wx.navigateTo({ url: `/pages/habit-edit/habit-edit?id=${habit._id}` });
  },
  /** 支持两种调用：WXML 事件对象，或直接传 habit（操作菜单里用） */
  goDetail(arg) {
    const habit = arg && arg.currentTarget
      ? this.data.list[arg.currentTarget.dataset.index]
      : arg;
    if (!habit) return;
    wx.navigateTo({ url: `/pages/habit-detail/habit-detail?id=${habit._id}` });
  }
});