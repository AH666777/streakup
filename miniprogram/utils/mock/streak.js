/**
 * 已合并进 utils/date.js —— 本文件仅保留转发，避免改动调用方。
 *
 * 背景：原先「客户端日期工具」（utils/date.js）与「Mock 层 streak 工具」
 * （本文件）是两份几乎相同的实现，改一处漏一处就会漂移。
 * 现在统一由 utils/date.js 提供，这里只是别名导出。
 * 新代码请直接 require('../date')。
 *
 * ⚠️ 云端仍有一份独立实现（cloudfunctions/common/index.js）：
 *    云函数部署时只打包自身目录，无法反向 require 小程序代码，
 *    这份重复是物理限制、无法消除。
 *    缓解措施：cloudfunctions/common/selftest.js 与
 *    miniprogram/utils/mock/selftest.js 跑同一批用例防漂移。
 */

module.exports = require('../date');
