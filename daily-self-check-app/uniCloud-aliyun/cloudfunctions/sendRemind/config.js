/**
 * sendRemind 配置
 *
 * ⚠️ 这些值不要直接提交到公开仓库。生产环境建议放环境变量：
 *    HBuilderX → uniCloud web 控制台 → 云函数 → sendRemind → 环境变量
 */

module.exports = {
  /**
   * DCloud 应用 id：uniCloud web 控制台「服务空间」列表里可见。
   * 发送订阅消息时用于换取微信 access_token，必填。
   */
  DCloud_APPID: '',

  /**
   * 订阅消息模板 id：在微信公众平台 → 小程序 → 订阅消息 → 我的模板里申请。
   * 申请时选和「打卡提醒」语义最接近的模板，把字段名对齐本文件下方 data 的键。
   */
  DEFAULT_TEMPLATE_ID: '',

  /**
   * 备用模板 id（不同场景用不同模板时填）。
   * 优先级：habit.remindTemplateId > DEFAULT_TEMPLATE_ID。
   * 原生版的 TEMPLATE_IDS 映射表在 uniCloud 版暂不需要，保持单模板即可。
   */
  TEMPLATE_IDS: {}
};
