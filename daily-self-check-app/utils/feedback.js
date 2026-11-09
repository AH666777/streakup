/**
 * 交互反馈小工具
 *
 * 单独一个文件的原因：这些逻辑在多个页面重复，且都涉及「异步 + 页面生命周期」的
 * 时序问题，散落在页面里容易被改坏。
 */

/**
 * 延迟后返回上一页。
 *
 * 为什么不直接用 setTimeout + navigateBack：
 * 600ms 的等待是为了让 toast 先显示出来。但如果这期间用户手动返回、
 * 或页面因别的原因被卸载，回调仍会执行 navigateBack，可能把上一页也弹掉。
 * 这里记录定时器并提供 cancel，页面卸载时调用即可取消。
 *
 * @param {number} [delay=600] 等待毫秒
 * @returns {function} cancel —— 页面卸载时调用，取消未执行的返回
 */
function delayedBack(delay = 600) {
  const timer = setTimeout(() => {
    // 页面栈只剩一页时返回会失败，这里静默处理
    try {
      uni.navigateBack({ delta: 1 });
    } catch (e) {
      // 已在最后一页，忽略
    }
  }, delay);

  return function cancel() {
    clearTimeout(timer);
  };
}

/** 统一的轻提示：失败时长一点，避免一闪而过看不清 */
function toast(message, icon = 'none') {
  if (!message) return;
  uni.showToast({
    title: String(message).slice(0, 30),
    icon,
    duration: icon === 'none' ? 2000 : 1500
  });
}

export default {
  delayedBack,
  toast
};
