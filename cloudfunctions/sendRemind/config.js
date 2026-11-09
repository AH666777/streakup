/**
 * sendRemind 配置：需在小程序后台「订阅消息」页面申请「打卡提醒」类模板，
 * 然后把模板 ID 填到这里。模板字段需与 index.js 中 data 的 key 对应。
 *
 * ⚠️ 假设（项目书未指定具体模板）：按「事项 / 事项 / 时间 / 短语」四字段模板设计。
 *    若实际申请的模板字段不同，请同步修改 index.js 里的 data 对象。
 */

module.exports = {
  // 打卡提醒模板（必填）
  DEFAULT_TEMPLATE_ID: '',
  // 不同习惯可指定不同模板，形如 { '<habitId>': '<模板ID>' }，留空则用默认。
  // ⚠️ 换模板时 index.js 里 data 的字段名（thing1/thing2/time3/phrase4）也要跟着改。
  TEMPLATE_IDS: {},
  /**
   * 订阅消息跳转的小程序版本：'formal' 正式版 | 'trial' 体验版 | 'developer' 开发版。
   * 联调期若留 'formal'，开发版/体验版一条消息都收不到，极易误判成「提醒功能坏了」。
   * 上传正式版前必须改回 'formal'（tools/check-release-ready.js 会校验）。
   */
  MINIPROGRAM_STATE: 'formal'
};