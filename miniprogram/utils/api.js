/**
 * 云函数调用封装（唯一对外入口）
 *
 * 页面只依赖本文件的9 个方法，不关心底层走Mock 还是真实云端。
 * 切换方式：改 config/index.js 的 USE_MOCK。
 *
 * 统一处理 { code, msg, data } 返回体：code !== 0 时抛出带 msg 的错误。
 */

// 必须写全 ./adapter/index.js：微信开发者工具 2.0.x 编译器不再做
// "目录默认引 index" 的解析（1.x 可以），只按字面找 utils/adapter.js 文件，
// 找不到就报 module 'utils/adapter.js' is not defined。Node 两种写法都认。
const adapter = require('./adapter/index.js');
const config = require('../config/index');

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
        // 带上云端 requestId，便于用户报障时串起日志链路
        err.requestId = r.requestId || '';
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
  // 归档不是终点：listArchived 给「我的 - 已归档习惯」页，restore 让它回到今日列表
  listArchivedHabits: () => call('habit', { action: 'list', archived: true }),
  restoreHabit: (id) => call('habit', { action: 'restore', id }),

  // 打卡
  checkin: (habitId, extra = {}) => call('checkin', Object.assign({ action: 'do', habitId }, extra)),
  cancelCheckin: (habitId, date) => call('checkin', { action: 'cancel', habitId, date }),

  // 数据
  heatmap: (habitId, days = 365) => call('getHeatmap', { habitId, days }),
  stats: (range = 28) => call('getStats', { range }),
  vip: () => call('checkVip', {}),

  // 订阅消息（一次性授权，需在用户主动操作回调里调用）
  requestSubscribe: (templateIds) => new Promise((resolve) => {
    wx.requestSubscribeMessage({
      tmplIds: [].concat(templateIds).filter(Boolean),
      success: (res) => resolve(res),
      fail: () => resolve({})
    });
  }),

  // ---- 开发辅助（仅 Mock 模式生效）----
  isMock: adapter.isMock,
  resetMockData: () => adapter.resetMock(),
  mockInfo: () => adapter.mockInfo()
};

module.exports = api;