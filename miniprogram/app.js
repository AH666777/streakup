// app.js
const api = require('./utils/api');
const cache = require('./utils/cache');
const dateUtil = require('./utils/date');
const config = require('./config/index');

const VIP_CACHE_TTL = 60 * 1000; // 会员状态缓存 60 秒，避免每次进「我的」都发请求

App({
  globalData: {
    // 主包入口放这里的都是高频数据
    today: '',
    vip: null,
    vipFetchedAt: 0,
    habitCount: 0,
    isMock: config.USE_MOCK,
    // 'light' | 'dark'，已把 'system' 解析成实际值
    theme: 'light'
  },

  onLaunch() {
    this.globalData.today = dateUtil.today();

    // ---- 发布闸门：Mock 绝不能进生产 ----
    this.assertNotMockInRelease();

    // ---- 主题：必须在渲染前定好，避免首帧闪白 ----
    this.initTheme();

    // Mock 模式：不初始化云开发，避免无云环境时报错
    if (!config.USE_MOCK) {
      if (!wx.cloud) {
        wx.showModal({
          title: '基础库过低',
          content: '请在微信开发者工具中将基础库切换到 2.30.0 及以上',
          showCancel: false
        });
        return;
      }
      wx.cloud.init({
        env: config.env || wx.cloud.DYNAMIC_CURRENT_ENV,
        traceUser: true
      });
    } else {
      console.log('[StreakUp] 当前为 Mock 模式，数据保存在本地 Storage。关闭方式见 config/index.js 的 USE_MOCK');
    }

    // 隐私授权：官方通道优先（审核硬性要求），老基础库才延迟回落到自绘弹窗
    if (typeof wx.requirePrivacyAuthorize === 'function') {
      this.initPrivacy();
    } else {
      setTimeout(() => this.initPrivacy(), 800);
    }

    this.loadVip();
  },

  /* ------------------------------------------------------------------ *
   * 全局错误捕获
   * 没有这层时，组件里的异步异常（如 canvas 用错对象）会变成静默失败，
   * 界面一片空白而控制台什么都看不到。
   * ------------------------------------------------------------------ */
  onError(err) {
    console.error('[StreakUp][onError]', err);
    this.reportError('onError', err);
  },

  onUnhandledRejection(res) {
    console.error('[StreakUp][unhandledRejection]', res && res.reason);
    this.reportError('unhandledRejection', res && res.reason);
  },

  onPageNotFound(res) {
    console.warn('[StreakUp][pageNotFound]', res && res.path);
    wx.switchTab({ url: '/pages/index/index' });
  },

  /** 预留：后续接入日志上报时替换这里即可 */
  reportError(tag, err) {
    // 生产环境可改为 wx.request 上报到日志服务
    // 注意：不要记录 openid、令牌等隐私数据
    console.warn(`[StreakUp][report:${tag}]`, err && (err.message || err));
  },

  /* ------------------------------------------------------------------ *
   * 发布闸门
   * ------------------------------------------------------------------ */
  assertNotMockInRelease() {
    if (!config.USE_MOCK) return;
    let envVersion = 'develop';
    try {
      const info = wx.getAccountInfoSync && wx.getAccountInfoSync();
      envVersion = (info && info.miniProgram && info.miniProgram.envVersion) || 'develop';
    } catch (e) {
      envVersion = 'develop';
    }
    if (envVersion === 'release') {
      // 正式版还在 Mock 模式 = 用户数据全丢，必须让开发者第一时间知道
      console.error('[StreakUp] 正式环境仍处于 Mock 模式，请立即将 config/index.js 的 USE_MOCK 置为 false');
      wx.showModal({
        title: '配置错误',
        content: '当前为本地数据模式，正式版无法保存数据。请联系开发者处理。',
        showCancel: false
      });
    }
  },

  /* ------------------------------------------------------------------ *
   * 主题
   * ------------------------------------------------------------------ */

  /**
   * 解析并应用主题。'system' 时读取系统主题并监听变化。
   * @returns {'light'|'dark'}
   */
  initTheme() {
    const mode = cache.get('theme', 'system');
    const resolved = this.resolveTheme(mode);
    this.globalData.theme = resolved;
    this.applyThemeChrome(resolved);

    if (mode === 'system' && wx.onThemeChange) {
      // 用户在系统里切换深浅色时同步
      wx.onThemeChange((res) => {
        if (cache.get('theme', 'system') !== 'system') return;
        const next = res.theme === 'dark' ? 'dark' : 'light';
        this.globalData.theme = next;
        this.applyThemeChrome(next);
      });
    }
    return resolved;
  },

  resolveTheme(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    // system：基础库 2.11+ 用 getSystemInfoSync().theme
    try {
      const info = wx.getSystemInfoSync ? wx.getSystemInfoSync() : null;
      return info && info.theme === 'dark' ? 'dark' : 'light';
    } catch (e) {
      return 'light';
    }
  },

  /** 同步导航栏 / 窗口背景色，避免内容深色、导航栏仍全白 */
  applyThemeChrome(theme) {
    const isDark = theme === 'dark';
    try {
      wx.setNavigationBarColor({
        frontColor: isDark ? '#ffffff' : '#000000',
        backgroundColor: isDark ? '#16181c' : '#ffffff'
      });
      wx.setBackgroundColor({
        backgroundColor: isDark ? '#16181c' : '#f5f6f8'
      });
    } catch (e) {
      // 部分基础库/场景下会失败，不影响页面主体
    }
  },

  /** 页面根节点 class：'theme-dark' 或 '' */
  themeClass() {
    return this.globalData.theme === 'dark' ? 'theme-dark' : '';
  },

  isDark() {
    return this.globalData.theme === 'dark';
  },

  /**
   * Canvas 专用调色板。
   * Canvas 2D 拿不到 CSS 变量，深色模式下若沿用浅色常量会出现
   * 「#EBEDF0 空格子铺在 #22262c 卡片上」这种刺眼对比，必须显式切换。
   */
  canvasPalette() {
    return config.PALETTES[this.isDark() ? 'dark' : 'light'];
  },

  /** 切换主题（由「我的 - 主题外观」调用） */
  setTheme(mode) {
    cache.set('theme', mode);
    const resolved = this.resolveTheme(mode);
    this.globalData.theme = resolved;
    this.applyThemeChrome(resolved);
    return resolved;
  },

  getTheme() {
    return this.globalData.theme;
  },

  /* ------------------------------------------------------------------ *
   * 隐私
   * ------------------------------------------------------------------ */

  /**
   * 接入微信官方隐私授权（wx.requirePrivacyAuthorize，基础库 2.32.3+）。
   *
   * 为什么不能只用自绘 showModal：微信自 2023-09 起要求小程序接入官方
   * 隐私保护指引，读取 OpenID 等用户信息的能力必须走官方授权闭环。
   * 自绘弹窗在审核或线上会被判定为「未接入隐私协议」，有被打回风险。
   * 老基础库没有这个 API，做能力检测后回落到自绘弹窗，避免直接崩。
   */
  initPrivacy() {
    if (typeof wx.requirePrivacyAuthorize === 'function') {
      wx.requirePrivacyAuthorize({
        success: () => wx.setStorageSync('streakup:privacyAccepted', true),
        fail: () => {
          // 用户拒绝或后台尚未配置指引：记录状态，不再每次冷启动重复弹窗。
          // 「我的 - 隐私保护指引」仍可随时查看说明。
          wx.setStorageSync('streakup:privacyAccepted', 'declined');
        }
      });
      return;
    }
    if (!wx.getStorageSync('streakup:privacyAccepted')) this.askPrivacyLegacy();
  },

  /** 老基础库回落：同意/拒绝都要落状态，否则拒绝的用户每次冷启动都被重复弹窗 */
  askPrivacyLegacy() {
    wx.showModal({
      title: '隐私保护指引',
      content: '本小程序仅收集你的微信 OpenID 用于保存打卡数据，不收集手机号、位置等信息。',
      confirmText: '同意并继续',
      cancelText: '暂不使用',
      success: (res) => {
        wx.setStorageSync('streakup:privacyAccepted', res.confirm ? true : 'declined');
        if (!res.confirm) wx.showToast({ title: '需同意后才能使用', icon: 'none' });
      }
    });
  },

  /** 「我的 - 隐私保护指引」：只展示说明，不重复索要授权、不覆盖已有授权状态 */
  showPrivacyDialog() {
    wx.showModal({
      title: '隐私保护指引',
      content: '本小程序仅收集你的微信 OpenID 用于保存打卡数据，不收集手机号、位置等信息。你可以在「我的 - 清除本地缓存」中清理本机临时数据。',
      confirmText: '我已阅读',
      showCancel: false
    });
  },

  /* ------------------------------------------------------------------ *
   * 会员状态
   * ------------------------------------------------------------------ */
  async loadVip(force) {
    const now = Date.now();
    if (!force && this.globalData.vip && now - this.globalData.vipFetchedAt < VIP_CACHE_TTL) {
      return this.globalData.vip;
    }
    try {
      const v = await api.vip();
      this.globalData.vip = v;
      this.globalData.vipFetchedAt = now;
      this.globalData.habitCount = v.habitCount || 0;
      // 云端是权威时基（Asia/Shanghai），用返回值校准客户端，
      // 否则海外 / 手动改时区的用户打卡日会与云端差一天
      if (v && v.serverDate) dateUtil.setServerDate(v.serverDate);
      return v;
    } catch (e) {
      // 请求失败时不要覆盖已有值，退化为默认值即可
      this.globalData.vip = this.globalData.vip || {
        isVip: false,
        habitCount: 0,
        freeLimit: config.FREE_HABIT_LIMIT
      };
      return this.globalData.vip;
    }
  }
});
