/**
 * 本地缓存（热力图数据缓存，避免每次进详情页都拉取）
 */

const PREFIX = 'streakup:';

function set(key, value) {
  try {
    wx.setStorageSync(PREFIX + key, value);
  } catch (e) {
    // 缓存失败不影响主流程
  }
}

function get(key, defaultValue = null) {
  try {
    const v = wx.getStorageSync(PREFIX + key);
    return v === '' || v === undefined ? defaultValue : v;
  } catch (e) {
    return defaultValue;
  }
}

function remove(key) {
  try {
    wx.removeStorageSync(PREFIX + key);
  } catch (e) { /* ignore */ }
}

/** 热力图缓存：打卡后做局部更新而非重新拉取（项目书 §7.3） */
const heatmap = {
  key: (habitId) => `heatmap:${habitId || 'all'}`,
  read(habitId) {
    return get(heatmap.key(habitId));
  },
  /** 兼容两种入参：旧的 dates 数组，或新的 { dates, counts } */
  write(habitId, payload) {
    const data = Array.isArray(payload) ? { dates: payload, counts: {} } : (payload || {});
    set(heatmap.key(habitId), {
      dates: data.dates || [],
      counts: data.counts || {},
      at: Date.now()
    });
  },
  /** 单日局部更新，返回最新数组；counts 必须一起改，否则色阶会退回全 1 */
  patch(habitId, date, added, count) {
    const cache = heatmap.read(habitId) || { dates: [], counts: {} };
    const set0 = new Set(cache.dates || []);
    if (added) set0.add(date); else set0.delete(date);
    const dates = [...set0].sort();
    const counts = Object.assign({}, cache.counts || {});
    if (added) counts[date] = Math.max(1, Number(count) || 1);
    else delete counts[date];
    heatmap.write(habitId, { dates, counts });
    return dates;
  }
};

module.exports = { set, get, remove, heatmap };