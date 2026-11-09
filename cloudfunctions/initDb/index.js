/**
 * initDb：一次性创建云集合（幂等，可反复执行）
 *
 * 存在的意义：上线前要在云开发控制台手工点 5 次「新建集合」，漏一个就会
 * 表现为「功能静默不工作」—— 云函数里集合不存在时读写入全部抛错，
 * 而端上只看到统一的「服务器开小差了」，根本看不出是没建表。
 *
 * 用法：上传本云函数 → 云函数控制台「云端测试」，参数 {} 执行一次。
 *      控制台/定时触发时 OPENID 为空，客户端调用会被拒绝。
 *
 * ⚠️ 索引仍需控制台手动建（服务端 SDK 没有 createIndex），清单见 database/README.md。
 * ⚠️ DB.templates 是第二版预留的死表，MVP 不建，避免建了没人用。
 */

const { cloud, DB, ok, fail, CODE } = require('common');

const db = cloud.database();
const COLLECTIONS = [DB.habits, DB.checkins, DB.members, DB.groups, DB.groupMembers];

/** 集合已存在时 SDK 抛错，不同版本措辞不同，统一按「已存在」处理才叫幂等 */
function isAlreadyExists(e) {
  const s = String((e && (e.errMsg || e.message)) || '');
  return /already\s*exists|已存在|exist(s)?/i.test(s)
    || (e && (e.errCode === -501001 || e.code === 'ResourceUnavailable'));
}

exports.main = async () => {
  // 与 dailyJob / sendRemind 同源：定时或控制台触发拿不到用户身份
  const ctx = cloud.getWXContext();
  if (ctx.OPENID) return fail(CODE.FORBIDDEN, '仅允许云函数控制台触发');

  const result = {};
  const errors = [];
  for (const name of COLLECTIONS) {
    try {
      await db.createCollection(name);
      result[name] = 'created';
    } catch (e) {
      if (isAlreadyExists(e)) {
        result[name] = 'exists';
      } else {
        result[name] = 'error';
        errors.push({ name, message: String((e && (e.errMsg || e.message)) || e) });
      }
    }
  }

  if (errors.length) return fail(CODE.SERVER_ERROR, `建集合失败：${errors.map((x) => x.name).join(', ')}`);
  return ok({ collections: result, note: '索引需按 database/README.md 在控制台手动创建' });
};
