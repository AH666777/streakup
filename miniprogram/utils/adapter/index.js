/**
 * 适配器路由
 *
 * 唯一职责：根据 config.USE_MOCK 决定请求走本地还是云端。
 * 页面代码只认api.js，不感知底层实现。
 */

const config = require('../../config/index');

let impl = null;

function getImpl() {
  if (impl) return impl;
  // Mock 模块是懒加载的：即使不用 Mock，也不会打进云端分支的逻辑负担
  impl = config.USE_MOCK ? require('./mock') : require('./cloud');
  return impl;
}

/**
 * 统一调用入口，签名与 wx.cloud.callFunction 一致
 * @param {{name:string, data:object}} options
 * @returns {Promise<{result:{code:number,msg:string,data:any}}>}
 */
async function callFunction(options) {
  return getImpl().callFunction(options);
}

/** 仅 Mock 模式可用：重置本地数据 */
function resetMock() {
  if (config.USE_MOCK && impl) impl.reset();
}

/** 仅 Mock 模式可用：查看种子概况 */
function mockInfo() {
  if (config.USE_MOCK && impl) return impl.info();
  return null;
}

module.exports = {
  callFunction,
  resetMock,
  mockInfo,
  isMock: config.USE_MOCK
};