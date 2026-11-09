/**
 * 本地缓存（热力图数据缓存，避免每次进详情页都拉取）
 */

const PREFIX = 'streakup:';

function set(key, value) {
  try {
    uni.setStorageSync(PREFIX + key, value);
  } catch (e) {
    // 缓存失败不影响主流程
  }
}

function get(key, defaultValue = null) {
  try {
    const v = uni.getStorageSync(PREFIX + key);
    return v === '' || v === undefined ? defaultValue : v;
  } catch (e) {
    return defaultValue;
  }
}

function remove(key) {
  try {
    uni.removeStorageSync(PREFIX + key);
  } catch (e) { /* ignore */ }
}

/** 热力图缓存：打卡后做局部更新而非重新拉取（项目书 §7.3） */
const heatmap = {
  key: (habitId) => `heatmap:${habitId || 'all'}`,
  read(habitId) {
    return get(heatmap.key(habitId));
  },
  write(habitId, dates) {
    set(heatmap.key(habitId), { dates, at: Date.now() });
  },
  /** 单日局部更新，返回最新数组 */
  patch(habitId, date, added) {
    const cache = heatmap.read(habitId) || { dates: [] };
    let set0 = new Set(cache.dates || []);
    if (added) set0.add(date); else set0.delete(date);
    const dates = [...set0].sort();
    heatmap.write(habitId, dates);
    return dates;
  }
};

export default { set, get, remove, heatmap };