/**
 * 适配器路由
 *
 * 唯一职责：根据 config.USE_MOCK 决定请求走本地还是云端。
 * 页面代码只认api.js，不感知底层实现。
 */

import config from '../../config/index.js';
import mockImpl from './mock.js';
import unicloudImpl from './unicloud.js';

let impl = null;

function getImpl() {
  if (impl) return impl;
  // 根据 USE_MOCK 选择实现（Vite/ESM 下 require 懒加载不可用，改为静态引入、运行时二选一）
  impl = config.USE_MOCK ? mockImpl : unicloudImpl;
  return impl;
}

/**
 * 仅供离线自测使用：强制走 Mock 实现，忽略 config.USE_MOCK。
 *
 * 为什么需要：这套自测的价值是「随时能跑」。若直接读配置，
 * 一旦开发同学把 USE_MOCK 切成 false 准备联调，测试会立刻因为
 * 去调用真实云函数而全线崩溃 —— 而那正是最需要测试兜底的时刻。
 * 测试环境必须自封闭，不受运行配置影响。
 *
 * 不在生产代码路径中使用。
 */
function forceMockForTest() {
  if (impl && impl.__isUnicloud) {
    throw new Error('[adapter] 已在云端模式下初始化，无法切换到 Mock');
  }
  config.USE_MOCK = true;
  impl = mockImpl;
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

/**
 * 当前是否处于 Mock 模式。
 * 用 getter 而非常量快照：USE_MOCK 可能被 forceMockForTest 改变，
 * 快照会导致改完之后 isMock 仍返回旧值。
 */
function isMock() {
  return !!config.USE_MOCK;
}

export default {
  callFunction,
  resetMock,
  mockInfo,
  isMock,
  __forceMockForTest: forceMockForTest
};