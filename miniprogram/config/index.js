/**
 * 全局配置
 *
 * ⚠️ 上线前必须把 USE_MOCK 置为 false —— 这是 Mock 模式的唯一开关。
 *    验收清单里有对应自检项。
 */

const DEV = {
  describe: '开发环境：使用本地 Mock 数据，不请求云开发'
};

module.exports = {
  // ============ 核心开关 ============
  // true  = 本地 Mock（无需部署云函数，无需建集合）
  // false = 真实云开发
  USE_MOCK: true,

  // 免费版习惯上限 —— 前端唯一来源。
  // 云端的同名常量在 cloudfunctions/common/index.js（FREE_HABIT_LIMIT），
  // 实际生效值以云端 checkVip 返回的 freeLimit 为准，这里只是**兜底默认值**，
  // 用于接口还没返回时的首屏渲染。改额度时两边都要改。
  FREE_HABIT_LIMIT: 3,

  // ============ 应用元信息 ============
  // 「我的」页显示的是**小程序自身版本**，不是 wx.getAppBaseInfo().version
  //（那个是微信客户端版本，用户手机上通常是 8.0.xx，会让人以为是别人的版本号）。
  APP_NAME: '日帧',
  APP_VERSION: '1.0.0',

  /**
   * 订阅消息模板 ID。
   * ⚠️ 必须与 cloudfunctions/sendRemind/config.js 的 DEFAULT_TEMPLATE_ID 一致，
   *    两侧的目录互相不可见，没法共享文件；`tools/check-release-ready.js` 会校验。
   *    留空时前端不请求授权、云端 sendRemind 空转（已有早退检查）。
   */
  REMIND_TEMPLATE_ID: '',

  // ============ Canvas 调色板 ============
  // Canvas 2D 读不到 CSS 变量，深色模式必须显式换一套颜色。
  // 集中在这里，避免 stats 折线 / 热力图 / 进度环 三处各写一份、改一处漏两处。
  PALETTES: {
    light: {
      accent: '#2BA471',
      grid: '#ECEEF1',
      label: '#98a0ae',
      ringTrack: '#ECEEF1',
      heatEmpty: '#EBEDF0',
      heatFuture: 'rgba(235,237,240,0.35)',
      heatLevels: ['#EBEDF0', '#C6E7D5', '#7FD3AB', '#3FA97C', '#1F7A57'],
      areaTop: 'rgba(43,164,113,0.28)',
      areaBottom: 'rgba(43,164,113,0.02)'
    },
    dark: {
      accent: '#3ec38d',
      grid: '#3a4048',
      label: '#8b93a1',
      ringTrack: '#3a4048',
      heatEmpty: '#2c3038',
      heatFuture: 'rgba(44,48,56,0.35)',
      heatLevels: ['#2c3038', '#1d4a38', '#2a8a60', '#3ec38d', '#7fe0b5'],
      areaTop: 'rgba(62,195,141,0.28)',
      areaBottom: 'rgba(62,195,141,0.02)'
    }
  },

  // ============ Mock 参数 ============
  mock: {
    // 种子数据版本号，改了要 bump，避免旧缓存残留
    seedVersion: 2,
    // 种子习惯的坚持率（0~1），决定打卡记录的密度
    // 刻意设置成不同值，让热力图有深浅层次、趋势图有起伏
    //
    // ⚠️ 数量必须 ≤ FREE_HABIT_LIMIT(3)：之前这里是 4 个，「我的」会显示
    //    "已创建 4 / 3 个习惯"，且新建习惯永远被 429 拦截，整个新建流程
    //    在 Mock 模式下无法自测。
    //    三条记录覆盖三种排期形态：
    //      工作日每天 / 每天多次 / 每周分区配额（工作日 3 + 休息日 1）
    habits: [
      {
        name: '早起', icon: '☀️', color: '#F2994A', rate: 0.85, targetCount: 1,
        // 只在工作日执行：周末不出现、不计入分母、不提醒
        frequency: { type: 'daily', scope: 'workday' }
      },
      {
        name: '喝水', icon: '💧', color: '#27B4C8', rate: 0.72, targetCount: 8,
        frequency: { type: 'daily', scope: 'all' }
      },
      {
        name: '健身', icon: '🏃', color: '#EB5757', rate: 0.62, targetCount: 1,
        // 每周 3 次（工作日）+ 1 次（休息日）：两个配额池独立计数
        frequency: {
          type: 'weekly', scope: 'all', split: true, workdayTimes: 3, restdayTimes: 1
        }
      }
    ],
    // 生成多少天历史记录
    historyDays: 365,
    // 模拟会员状态（false 才能验证免费额度拦截弹窗）
    isVip: false
  },

  // ============ 环境 ============
  env: '' // 空字符串 = DYNAMIC_CURRENT_ENV，自动用当前环境
};