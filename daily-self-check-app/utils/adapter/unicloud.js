/**
 * uniCloud 适配器（替代原生的 cloud.js）
 *
 * 仅在 config.USE_MOCK === false 时启用。
 *
 * 相比原生 wx-server-sdk 的差异：
 * - 初始化：uniCloud.init({ provider: 'aliyun' })
 * - 调用：  uniCloud.callFunction({ name, data })
 * - 集合名需要写完整（uniCloud 无自动前缀）
 */

import config from '../../config/index.js';

const TIMEOUT = 15000;

/** 集合名（uniCloud 需要显式指定完整集合名） */
const COLL = {
  habits: 'streakup-habits',
  checkins: 'streakup-checkins',
  members: 'streakup-members',
  groups: 'streakup-groups',
  groupMembers: 'streakup-group-members',
  templates: 'streakup-templates'
};

function call(name, data = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('请求超时，请检查网络'));
    }, TIMEOUT);

    uniCloud.callFunction({
      name,
      data
    }).then((res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const r = res.result || {};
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

/** 与 mock.callFunction 保持同一签名，便于 adapter 无差别转发 */
async function callFunction({ name, data }) {
  try {
    const res = await uniCloud.callFunction({ name, data });
    return { result: res.result || {} };
  } catch (e) {
    return {
      result: {
        code: 500,
        msg: (e && e.message) || '云函数调用失败',
        data: null
      }
    };
  }
}

export default { call, callFunction, COLL, TIMEOUT };