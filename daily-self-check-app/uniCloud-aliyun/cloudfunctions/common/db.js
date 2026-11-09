/**
 * uniCloud 数据库访问层（所有云函数的唯一数据出入口）
 *
 * 为什么要有这一层 —— 原生用的是微信云开发 `wx-server-sdk`，改到 uniCloud 后有 4 处
 * 形态差异，逐个抹平，避免散落在各个云函数里：
 *
 * 1. **参数无 data 包装**
 *    wx 云开发：`.add({ data: doc })`
 *    uniCloud  ：`.add(doc)`（云函数内是服务端调用，无字段白名单限制）
 *    照抄 wx 的写法会把字段名写成 `data`，不报错、直接产生脏数据 —— 这是最容易踩的坑。
 *
 * 2. **add() 返回值字段名不同**
 *    wx 返回 `{ _id }`，uniCloud 返回 `{ id }`。habit 建档要拿 id 回给端上。
 *
 * 3. **doc().get() 找不到文档时抛异常**
 *    wx 返回 `{ data: null }`，uniCloud 会 reject。打卡要判断「今天这条存不存在」，
 *    必须用安全版本。
 *
 * 4. **count() 返回 { total }，remove() 返回 { deleted }**
 *    与 wx 一致，但这里统一归一，调用方只拿到数字。
 *
 * ⚠️ 约定：云函数里不要直接调 uniCloud.database().collection()，一律走本文件。
 */

/** 集合名（uniCloud 无自动前缀，必须写完整；带 `streakup-` 前缀便于与服务空间内其他集合区分） */
const DB_NAME = {
  habits: 'streakup-habits',
  checkins: 'streakup-checkins',
  members: 'streakup-members',
  groups: 'streakup-groups',
  groupMembers: 'streakup-group-members',
  templates: 'streakup-templates'
};

function db() {
  if (typeof uniCloud === 'undefined') {
    throw new Error('uniCloud 全局对象不存在，请在 uniCloud 云函数中运行本模块');
  }
  return uniCloud.database();
}

/** 拿集合对象。传入 DB_NAME 的 key 或完整集合名均可。 */
function coll(name) {
  return db().collection(DB_NAME[name] || name);
}

/* ------------------------------------------------------------------ *
 * 读
 * ------------------------------------------------------------------ */

/**
 * 安全取单条文档，不存在返回 null（不抛异常）。
 * @returns {Promise<object|null>}
 */
async function getDoc(name, id) {
  try {
    const res = await coll(name).doc(id).get();
    const rows = (res && res.data) || [];
    // uniCloud 的 doc().get() 返回 data 为数组，个别形态返回单对象，两种都兼容
    if (Array.isArray(rows)) return rows.length ? rows[0] : null;
    return res && res.data ? res.data : null;
  } catch (e) {
    return null; // 文档不存在是预期分支，不算错误
  }
}

/**
 * 条件查询。
 * @param {string} name 集合
 * @param {object} where 查询条件
 * @param {{orderBy?:{field:string,order?:string}, skip?:number, limit?:number, field?:object}} [options]
 */
async function findWhere(name, where, options = {}) {
  let q = coll(name).where(where || {});
  if (options.orderBy) q = q.orderBy(options.orderBy.field, options.orderBy.order || 'asc');
  if (typeof options.skip === 'number' && options.skip > 0) q = q.skip(options.skip);
  if (options.limit) q = q.limit(options.limit);
  const res = await q.get();
  return (res && res.data) || [];
}

/** 条件计数，返回数字 */
async function countWhere(name, where) {
  const res = await coll(name).where(where || {}).count();
  if (typeof res === 'number') return res; // 兼容直接返回数字的形态
  return (res && res.total) || 0;
}

/* ------------------------------------------------------------------ *
 * 写
 * ------------------------------------------------------------------ */

/**
 * 新增一条文档。
 * @returns {Promise<string>} 新文档 id
 * @note 显式传入 doc._id 时，云端会使用它（打卡记录靠这个天然去重）
 */
async function addDoc(name, doc) {
  const res = await coll(name).add(doc);
  const id = (res && (res.id || res._id)) || (doc && doc._id);
  if (!id) throw new Error(`新增 ${name} 记录失败：云端未返回文档 id`);
  return id;
}

/** 按 id 覆盖写入（会清掉未传入的字段，慎用） */
async function setDoc(name, id, doc) {
  const payload = Object.assign({}, doc);
  delete payload._id; // _id 不可修改，传入会被云端拒绝
  const res = await coll(name).doc(id).set(payload);
  return res;
}

/** 按 id 局部更新（只改传入的字段） */
async function updateDoc(name, id, patch) {
  const payload = Object.assign({}, patch);
  delete payload._id;
  const res = await coll(name).doc(id).update(payload);
  return ((res && res.updated) !== undefined) ? res.updated : 1;
}

/** 按条件局部更新，返回更新条数 */
async function updateWhere(name, where, patch) {
  const payload = Object.assign({}, patch);
  delete payload._id;
  const res = await coll(name).where(where || {}).update(payload);
  return (res && res.updated) || 0;
}

/** 按 id 删除，返回删除条数 */
async function removeDoc(name, id) {
  const res = await coll(name).doc(id).remove();
  return (res && res.deleted) || 0;
}

/** 按条件删除，返回删除条数 */
async function removeWhere(name, where) {
  const res = await coll(name).where(where || {}).remove();
  return (res && res.deleted) || 0;
}

/* ------------------------------------------------------------------ *
 * 查询指令
 * ------------------------------------------------------------------ */

/**
 * 构造查询指令。
 * @example
 *   ins(c, 'streakup-checkins', { date: cmd.gte('2025-01-01') })
 *   ins(c, 'streakup-checkins', { habitId: cmd.in(['h1','h2']) })
 */
function cmd() {
  return db().command;
}

module.exports = {
  DB_NAME,
  db,
  coll,
  cmd,
  getDoc,
  findWhere,
  countWhere,
  addDoc,
  setDoc,
  updateDoc,
  updateWhere,
  removeDoc,
  removeWhere
};
