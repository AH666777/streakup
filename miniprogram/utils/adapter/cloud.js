/**
 * 云端适配器：从 utils/api.js 原样搬过来的 call() 实现
 * 仅在 config.USE_MOCK === false 时启用。
 */

const config = require('../../config/index');

/**
 * 与 mock.callFunction 保持同一签名，便于 adapter 无差别转发。
 * 超时与错误码解析统一放在 utils/api.js 的 call() 里，这里不再重复实现。
 */
function callFunction({ name, data }) {
  return new Promise((resolve) => {
    wx.cloud.callFunction({
      name,
      data,
      config: { env: config.env || wx.cloud.DYNAMIC_CURRENT_ENV },
      success: (res) => resolve({ result: res.result || {} }),
      fail: (err) => resolve({
        result: { code: 500, msg: err.errMsg || '网络异常', data: null }
      })
    });
  });
}

module.exports = { callFunction };