/**
 * 全局配置
 *
 * ⚠️ 上线前必须把 USE_MOCK 置为 false —— 这是 Mock 模式的唯一开关。
 *    验收清单里有对应自检项。
 */

const DEV = {
  describe: '开发环境：使用本地 Mock 数据，不请求云开发'
};

export default {
  // ============ 核心开关 ============
  // true  = 本地 Mock（无需部署云函数，无需建集合）
  // false = 真实 uniCloud
  //
  // 已于 2026-10-10 关联服务空间后切到false。
  // 若数据异常想退回本地演示，改回 true 即可，无需动其他代码。
  USE_MOCK: false,

  // ============ Mock 参数 ============
  mock: {
    // 种子数据版本号，改了要 bump，避免旧缓存残留
    seedVersion: 1,
    // 种子习惯的坚持率（0~1），决定打卡记录的密度
    // 刻意设置成不同值，让热力图有深浅层次、趋势图有起伏
    habits: [
      { name: '早起',     icon: '☀️', color: '#F2994A', rate: 0.85, targetCount: 1, type: 'daily' },
      { name: '喝水',     icon: '💧', color: '#27B4C8', rate: 0.72, targetCount: 8, type: 'daily' },
      { name: '阅读',     icon: '📚', color: '#2BA471', rate: 0.55, targetCount: 1, type: 'daily' },
      { name: '健身',     icon: '🏃', color: '#EB5757', rate: 0.38, targetCount: 1, type: 'custom', days: [1, 3, 5] }
    ],
    // 生成多少天历史记录
    historyDays: 365,
    // 模拟会员状态（false 才能验证免费额度拦截弹窗）
    isVip: false
  },

  // ============ 环境 ============
  env: '' // 空字符串 = DYNAMIC_CURRENT_ENV，自动用当前环境
};