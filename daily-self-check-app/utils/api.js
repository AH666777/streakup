/**
 * 云函数调用封装（唯一对外入口）
 *
 * 页面只依赖本文件的9 个方法，不关心底层走Mock 还是真实云端。
 * 切换方式：改 config/index.js 的 USE_MOCK。
 *
 * 统一处理 { code, msg, data } 返回体：code !== 0 时抛出带 msg 的错误。
 */

import adapter from './adapter/index.js';
import config from '../config/index.js';

const TIMEOUT = 15000;

function call(name, data = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('请求超时，请检查网络'));
    }, TIMEOUT);

    adapter.callFunction({ name, data }).then((res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const r = (res && res.result) || {};
      if (r.code === 0) {
        resolve(r.data);
      } else {
        const err = new Error(r.msg || '请求失败');
        err.code = r.code;
        reject(err);
      }
    }).catch((e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error((e && e.message) || '网络异常，请稍后重试'));
    });
  });
}

/* ---------- 业务封装 ---------- */

const api = {
  // 习惯
  listHabits: () => call('habit', { action: 'list' }),
  habitDetail: (id) => call('habit', { action: 'detail', id }),
  createHabit: (payload) => call('habit', Object.assign({ action: 'create' }, payload)),
  updateHabit: (id, payload) => call('habit', Object.assign({ action: 'update', id }, payload)),
  archiveHabit: (id) => call('habit', { action: 'archive', id }),
  removeHabit: (id, force) => call('habit', { action: 'remove', id, force: !!force }),

  // 打卡
  checkin: (habitId, extra = {}) => call('checkin', Object.assign({ action: 'do', habitId }, extra)),
  cancelCheckin: (habitId, date) => call('checkin', { action: 'cancel', habitId, date }),

  // 数据
  heatmap: (habitId, days = 365) => call('getHeatmap', { habitId, days }),
  stats: (range = 7) => call('getStats', { range }),
  vip: () => call('checkVip', {}),

  // 订阅消息（一次性授权，需在用户主动操作回调里调用）
  // ⚠️ 仅微信小程序端支持；H5 端无此能力，直接返回空对象（调用方已做兼容处理）
  requestSubscribe: (templateIds) => new Promise((resolve) => {
    // 条件编译：H5 端编译时这段代码被剔除
    // #ifdef MP-WEIXIN
    const ids = [].concat(templateIds).filter(Boolean);
    if (!ids.length) {
      resolve({});
      return;
    }
    uni.requestSubscribeMessage({
      tmplIds: ids,
      success: (res) => resolve(res),
      fail: () => resolve({})
    });
    // #endif
    // #ifndef MP-WEIXIN
    resolve({});
    // #endif
  }),

  // ---- 开发辅助（仅 Mock 模式生效）----
  // isMock 是函数而非布尔快照：USE_MOCK 可能被自测脚本改写，
  // 快照会读到旧值。调用方请用 api.isMock()。
  isMock: () => adapter.isMock(),
  resetMockData: () => adapter.resetMock(),
  mockInfo: () => adapter.mockInfo()
};

export default api;