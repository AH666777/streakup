/**
 * 新建 / 编辑习惯
 *
 * 支持：图标、主题色、适用日期类型（每天 / 仅工作日 / 仅休息日）、
 *      频次（每天 / 每周 N 次 / 自定义星期）、分区每周目标、每日次数、提醒时间
 *
 * 表单里的 frequency 始终保持「全量形状」（scope / split / workdayTimes / restdayTimes
 * 都在），这样 WXML 不用到处判空；提交时交给服务端 normalizeFrequency 收口。
 */

const api = require('../../utils/api');
const { errorText } = require('../../utils/errors');
const { freqText } = require('../../utils/habit');

const ICONS = ['✅', '🏃', '📚', '💧', '🧘', '🌙', '🥗', '💊', '✍️', '🎯', '🚴', '📝', '☀️', '🧹', '🎸', '🧠'];
const COLORS = ['#2BA471', '#3E7BFA', '#9B51E0', '#F2994A', '#EB5757', '#27B4C8', '#7A8B99', '#E2C044'];
const FREQ_TYPES = [
  { value: 'daily', label: '每天' },
  { value: 'weekly', label: '每周 N 次' },
  { value: 'custom', label: '自定义星期' }
];
const SCOPE_OPTIONS = [
  { value: 'all', label: '每天都适用' },
  { value: 'workday', label: '仅工作日' },
  { value: 'restday', label: '仅休息日' }
];
const WEEK_OPTIONS = [
  { value: 1, label: '一' }, { value: 2, label: '二' }, { value: 3, label: '三' },
  { value: 4, label: '四' }, { value: 5, label: '五' }, { value: 6, label: '六' },
  { value: 7, label: '日' }
];

/**
 * 某个适用日期类型下，客观上允许被选中的星期。
 * 「仅休息日 + 周一」这种组合交集为空，会让习惯永远不可打卡，
 * 所以在选择器层面就不给选。
 */
function allowedDaysOf(scope) {
  if (scope === 'workday') return [1, 2, 3, 4, 5];
  if (scope === 'restday') return [6, 7];
  return [1, 2, 3, 4, 5, 6, 7];
}

/** 后端 / 旧数据 -> 表单形状（补全字段，避免 WXML 里到处判空） */
function toFormFrequency(f = {}) {
  const type = ['daily', 'weekly', 'custom'].indexOf(f.type) > -1 ? f.type : 'daily';
  const scope = ['all', 'workday', 'restday'].indexOf(f.scope) > -1 ? f.scope : 'all';
  return {
    type,
    scope,
    // 单一配额：scope=workday 时是工作日次数，scope=restday 时是休息日次数
    times: f.times || (scope === 'restday' ? 2 : 3),
    split: !!f.split,
    workdayTimes: f.workdayTimes != null ? f.workdayTimes : 3,
    restdayTimes: f.restdayTimes != null ? f.restdayTimes : 1,
    // 旧数据可能是「仅休息日 + 周一三五」，读进来就裁到该段内，
    // 否则表单上会出现「选中但置灰」的矛盾状态
    days: (Array.isArray(f.days) ? f.days : [])
      .map(Number)
      .filter((d) => allowedDaysOf(scope).indexOf(d) > -1)
  };
}

Page({
  data: {
    isEdit: false,
    id: '',
    submitting: false,
    themeClass: '',
    icons: ICONS,
    colors: COLORS,
    freqTypes: FREQ_TYPES,
    scopeOptions: SCOPE_OPTIONS,
    weekOptions: WEEK_OPTIONS,
    freqPreview: '每天',
    // 单一配额的滑块上限：仅休息日最多 2 次（一周只有两天）
    timesMax: 7,
    // 当前适用日期类型下可选的星期，自定义星期的选择器据此置灰
    allowedDays: [1, 2, 3, 4, 5, 6, 7],
    form: {
      name: '',
      icon: '✅',
      color: '#2BA471',
      frequency: toFormFrequency({ type: 'daily' }),
      targetCount: 1,
      remindAt: ''
    }
  },

  onLoad(options) {
    this.syncTheme();
    if (options.id) {
      this.setData({ isEdit: true, id: options.id });
      wx.setNavigationBarTitle({ title: '编辑习惯' });
      this.loadHabit(options.id);
    }
    this.updatePreview();
  },

  /** 从 globalData 取当前主题，渲染成根节点 class */
  syncTheme() {
    const app = getApp();
    const cls = app && app.themeClass ? app.themeClass() : '';
    if (cls !== this.data.themeClass) this.setData({ themeClass: cls });
  },

  async loadHabit(id) {
    try {
      const res = await api.habitDetail(id);
      const h = res.habit;
      this.setData({
        form: {
          name: h.name,
          icon: h.icon,
          color: h.color,
          frequency: toFormFrequency(h.frequency),
          targetCount: h.targetCount || 1,
          remindAt: h.remindAt || ''
        }
      });
      this.updatePreview();
    } catch (e) {
      wx.showToast({ title: errorText(e, '加载失败'), icon: 'none' });
    }
  },

  /* ---------------- 表单 ---------------- */
  onName(e) {
    this.setData({ 'form.name': e.detail.value });
    this.updatePreview();
  },
  onTarget(e) {
    this.setData({ 'form.targetCount': e.detail.value });
    this.updatePreview();
  },
  onRemind(e) {
    this.setData({ 'form.remindAt': e.detail.value });
  },
  onIcon(e) {
    this.setData({ 'form.icon': e.currentTarget.dataset.icon });
    this.updatePreview();
  },
  onColor(e) {
    this.setData({ 'form.color': e.currentTarget.dataset.color });
    this.updatePreview();
  },

  onFreqType(e) {
    this.setData({ 'form.frequency.type': e.currentTarget.dataset.type });
    this.updatePreview();
  },

  /**
   * 切换适用日期类型。
   * 切到单一段时把配额拉回该段的上限内，否则会出现「仅休息日每周 7 次」
   * 这种永远达不成的目标。
   *
   * 同时要把已选星期裁到该段内：不裁的话「仅休息日 + 周一三五」交集为空，
   * 一周七天全不适用，习惯就再也打不上卡了（且界面看不出原因）。
   * 裁空了就落回「该段内每一天」，与 isTargetDay 对空 days 的语义一致。
   */
  onScope(e) {
    const scope = e.currentTarget.dataset.scope;
    const f = this.data.form.frequency;
    const max = scope === 'workday' ? 5 : (scope === 'restday' ? 2 : 7);
    const allowed = allowedDaysOf(scope);
    let days = (f.days || []).filter((d) => allowed.indexOf(d) > -1);
    if (!days.length) days = allowed.slice();
    this.setData({
      'form.frequency.scope': scope,
      'form.frequency.times': Math.min(f.times || 3, max),
      'form.frequency.days': days
    });
    this.updatePreview();
  },

  onSplit(e) {
    this.setData({ 'form.frequency.split': e.detail.value });
    this.updatePreview();
  },

  onTimes(e) {
    this.setData({ 'form.frequency.times': e.detail.value });
    this.updatePreview();
  },
  onWorkdayTimes(e) {
    this.setData({ 'form.frequency.workdayTimes': e.detail.value });
    this.updatePreview();
  },
  onRestdayTimes(e) {
    this.setData({ 'form.frequency.restdayTimes': e.detail.value });
    this.updatePreview();
  },

  onWeekday(e) {
    const day = e.currentTarget.dataset.day;
    // 不在适用段内的星期不允许选中（置灰只是提示，这里才是真正的闸门）
    if (this.data.allowedDays.indexOf(day) < 0) return;
    const cur = this.data.form.frequency.days || [];
    const days = cur.indexOf(day) > -1
      ? cur.filter((d) => d !== day)
      : [...cur, day].sort((a, b) => a - b);
    this.setData({ 'form.frequency.days': days });
    this.updatePreview();
  },

  updatePreview() {
    const f = this.data.form.frequency;
    const target = parseInt(this.data.form.targetCount, 10) || 1;
    // 单一配额滑块的上限随适用日期类型变化
    const timesMax = f.scope === 'workday' ? 5 : (f.scope === 'restday' ? 2 : 7);
    this.setData({
      freqPreview: `${freqText(f)} · 每日 ${target} 次`,
      timesMax,
      allowedDays: allowedDaysOf(f.scope)
    });
  },

  /** 提交前的本地校验：能在端上拦住的，就别让它跑一趟网络 */
  validate() {
    const f = this.data.form;
    if (!String(f.name || '').trim()) {
      wx.showToast({ title: '请填写习惯名称', icon: 'none' });
      return false;
    }
    const freq = f.frequency;
    if (freq.type === 'custom' && !(freq.days || []).length) {
      wx.showToast({ title: '请至少选择一个星期', icon: 'none' });
      return false;
    }
    // 双保险：选中项若全部落在适用范围之外，这习惯一周里没有一天可执行
    if (freq.type === 'custom' && freq.scope !== 'all') {
      const allowed = allowedDaysOf(freq.scope);
      if (!(freq.days || []).some((d) => allowed.indexOf(d) > -1)) {
        wx.showToast({ title: '所选星期都不在适用范围内', icon: 'none' });
        return false;
      }
    }
    if (freq.type === 'weekly') {
      if (freq.scope === 'all' && freq.split) {
        const total = (freq.workdayTimes || 0) + (freq.restdayTimes || 0);
        if (total < 1) {
          wx.showToast({ title: '工作日和休息日至少设一个目标', icon: 'none' });
          return false;
        }
      } else if ((freq.times || 0) < 1) {
        wx.showToast({ title: '每周目标至少 1 次', icon: 'none' });
        return false;
      }
    }
    return true;
  },

  /* ---------------- 提交 ---------------- */
  async onSubmit() {
    if (this.data.submitting || !this.validate()) return;

    const f = this.data.form;
    const payload = {
      name: String(f.name || '').trim(),
      icon: f.icon,
      color: f.color,
      frequency: f.frequency,
      targetCount: parseInt(f.targetCount, 10) || 1,
      remindAt: f.remindAt || ''
    };

    this.setData({ submitting: true });
    try {
      if (this.data.isEdit) {
        await api.updateHabit(this.data.id, payload);
        wx.showToast({ title: '已保存', icon: 'success' });
      } else {
        await api.createHabit(payload);
        wx.showToast({ title: '创建成功', icon: 'success' });
      }
      setTimeout(() => wx.navigateBack(), 700);
    } catch (e) {
      this.setData({ submitting: false });
      // 免费额度用尽时引导会员（项目书 §1.3 变现钩子）
      if (e.code === 429) {
        wx.showModal({
          title: '已达免费上限',
          content: `${e.message}\n\n开通会员可创建无限个习惯。`,
          confirmText: '了解会员',
          cancelText: '再想想',
          success: (r) => {
            if (r.confirm) wx.switchTab({ url: '/pages/mine/mine' });
          }
        });
      } else {
        wx.showToast({ title: errorText(e, '保存失败'), icon: 'none' });
      }
    }
  }
});
