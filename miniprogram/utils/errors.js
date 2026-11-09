/**
 * 错误文案映射：把服务端异常转成可安全展示给用户的文案
 *
 * 原则：
 * 1. 业务错误（4xx）由我们自己的 fail() 产出，文案可控，可直接展示；
 * 2. 服务端异常（5xx）与网络错误的原始信息不外泄，统一兜底文案；
 * 3. 兜底文案要给出下一步动作，不要只说"失败"。
 */

/** 可直接展示原始 msg 的业务错误码（都是我们自己 fail() 产出的可控文案） */
const SAFE_CODES = [400, 403, 404, 429, 430];

const FALLBACK = {
  400: '请求有误，请检查后重试',
  401: '登录状态已失效，请重新进入小程序',
  403: '当前不允许这个操作',
  404: '没有找到对应的记录',
  429: '已达免费版上限',
  430: '操作太频繁，请稍后再试',
  500: '服务开小差了，请稍后再试'
};

const NETWORK_TEXT = '网络不太稳，请检查网络后重试';
const TIMEOUT_TEXT = '请求超时，请稍后再试';

/**
 * @param {Error} err api.js 抛出的错误（带 code / message）
 * @param {string} fallback 兜底文案
 */
function errorText(err, fallback = '操作失败，请重试') {
  if (!err) return fallback;

  const code = err.code;
  if (code && SAFE_CODES.indexOf(code) > -1 && err.message) {
    return err.message;
  }
  if (code && FALLBACK[code]) return FALLBACK[code];

  const msg = String(err.message || '');
  if (/超时|timeout/i.test(msg)) return TIMEOUT_TEXT;
  if (/网络|network|fail/i.test(msg)) return NETWORK_TEXT;

  return fallback;
}

/** 是否属于"重试也没用"的错误（4xx），用于决定是否自动重试 */
function isFatal(err) {
  const code = err && err.code;
  return typeof code === 'number' && code >= 400 && code < 500;
}

/**
 * 取出云端下发的 requestId。
 * 出现"服务开小差了"时让用户能报出一个可追溯的 ID，比干瞪眼强得多。
 */
function requestIdOf(err) {
  return (err && err.requestId) || '';
}

module.exports = {
  errorText, isFatal, requestIdOf, NETWORK_TEXT, TIMEOUT_TEXT
};
