/**
 * Mock 数据库：用 uni.setStorageSync 模拟云数据库
 *
 * 为什么不用直接读文件：小程序没有文件系统 API，Storage 是唯一可写的本地存储。
 *
 * 刻意与云数据库保持同构API（where / orderBy / limit / skip / count / doc），
 * 这样以后切回云端时查询代码手感一致，也容易发现写错。
 *
 * ⚠️ 集合名与云端不同，这是有意的：
 *   本地：`habits` / `checkins` / `members`
 *   云端：`streakup-habits` / `streakup-checkins` / `streakup-members`（带服务空间前缀）
 * 原因是 Mock 数据必须与云端数据彻底隔离 —— 否则同一个人在 Mock 模式下建的习惯
 * 会在切到云端后凭空消失（或反过来），排查问题时会怀疑是云函数写错了。
 * 字段名（uid / habitId / date / count）则严格一致，切开关才有可比性。
 */

const DB_KEY = 'streakup:mockdb';
const DB_VERSION = 1;

let db = null;

/** 读写整个数据库对象 */
function load() {
  if (db) return db;
  const raw = uni.getStorageSync(DB_KEY);
  if (raw && raw.version === DB_VERSION) {
    db = raw;
  } else {
    db = { version: DB_VERSION, collections: {} };
  }
  return db;
}

function save() {
  uni.setStorageSync(DB_KEY, db);
}

/** 清空所有 mock 数据 */
function reset() {
  db = { version: DB_VERSION, collections: {} };
  save();
}

/* ------------------------------------------------------------------ *
 * 查询条件匹配
 * ------------------------------------------------------------------ */

function matchValue(recordValue, condValue) {
  if (condValue && typeof condValue === 'object' && condValue.__op) {
    switch (condValue.__op) {
      case 'in':       return condValue.value.indexOf(recordValue) > -1;
      case 'nin':      return condValue.value.indexOf(recordValue) === -1;
      case 'neq':      return recordValue !== condValue.value;
      case 'gt':       return Number(recordValue) > Number(condValue.value);
      case 'gte':      return Number(recordValue) >= Number(condValue.value);
      case 'lt':       return Number(recordValue) < Number(condValue.value);
      case 'lte':      return Number(recordValue) <= Number(condValue.value);
      case 'exists':   return recordValue !== undefined && recordValue !== '';
      case 'like':     return String(recordValue || '').indexOf(condValue.value) > -1;
      default:         return false;
    }
  }
  if (Array.isArray(recordValue)) {
    // 云数据库语义：字段是数组时，where 传单值表示「数组包含该值」
    return recordValue.indexOf(condValue) > -1;
  }
  return recordValue === condValue;
}

function matchWhere(record, where = {}) {
  return Object.keys(where).every((k) => matchValue(record[k], where[k]));
}

/* ------------------------------------------------------------------ *
 * 链式查询
 * ------------------------------------------------------------------ */

class Query {
  constructor(collectionName) {
    this.collectionName = collectionName;
    this._where = {};
    this._orders = [];
    this._limit = 100;
    this._skip = 0;
  }

  where(w) { this._where = Object.assign({}, this._where, w); return this; }
  orderBy(field, dir = 'asc') { this._orders.push({ field, dir }); return this; }
  limit(n) { this._limit = n; return this; }
  skip(n) { this._skip = n; return this; }

  _source() {
    const d = load();
    return d.collections[this.collectionName] || [];
  }

  _sorted(list) {
    if (!this._orders.length) return list;
    const orders = this._orders.slice();
    return list.sort((a, b) => {
      for (const o of orders) {
        const av = a[o.field];
        const bv = b[o.field];
        if (av === bv) continue;
        const r = av > bv ? 1 : -1;
        return o.dir === 'desc' ? -r : r;
      }
      return 0;
    });
  }

  _filtered() {
    return this._sorted(this._source().filter((r) => matchWhere(r, this._where)));
  }

  get() {
    const rows = this._filtered().slice(this._skip, this._skip + this._limit)
      .map((r) => Object.assign({}, r));
    return { data: rows };
  }

  count() {
    return { total: this._filtered().length };
  }

  update({ data }) {
    const list = this._source();
    let updated = 0;
    list.forEach((r) => {
      if (matchWhere(r, this._where)) {
        Object.assign(r, data);
        updated += 1;
      }
    });
    save();
    return { stats: { updated } };
  }

  remove() {
    const d = load();
    const list = d.collections[this.collectionName] || [];
    const kept = list.filter((r) => !matchWhere(r, this._where));
    d.collections[this.collectionName] = kept;
    save();
    return { stats: { removed: list.length - kept.length } };
  }
}

class Doc {
  constructor(collectionName, id) {
    this.collectionName = collectionName;
    this.id = id;
  }

  get() {
    const list = load().collections[this.collectionName] || [];
    const found = list.find((r) => r._id === this.id);
    if (!found) throw new Error('document does not exist');
    return { data: Object.assign({}, found) };
  }

  set({ data }) {
    const d = load();
    const list = d.collections[this.collectionName] || (d.collections[this.collectionName] = []);
    const found = list.find((r) => r._id === this.id);
    if (found) Object.assign(found, data);
    else list.push(Object.assign({ _id: this.id }, data));
    save();
    return { stats: { updated: 1 } };
  }

  update({ data }) {
    const list = load().collections[this.collectionName] || [];
    const found = list.find((r) => r._id === this.id);
    if (found) {
      Object.assign(found, data);
      save();
      return { stats: { updated: 1 } };
    }
    // 云端 doc.update 在文档不存在时会创建，这里保持一致
    return this.set({ data });
  }

  remove() {
    const d = load();
    const list = d.collections[this.collectionName] || [];
    const i = list.findIndex((r) => r._id === this.id);
    if (i > -1) {
      list.splice(i, 1);
      save();
      return { stats: { removed: 1 } };
    }
    return { stats: { removed: 0 } };
  }
}

class Collection {
  constructor(collectionName) {
    this.collectionName = collectionName;
  }

  where(w) { return new Query(this.collectionName).where(w); }
  orderBy(f, d) { return new Query(this.collectionName).orderBy(f, d); }
  limit(n) { return new Query(this.collectionName).limit(n); }
  skip(n) { return new Query(this.collectionName).skip(n); }

  doc(id) { return new Doc(this.collectionName, id); }

  get() { return new Query(this.collectionName).get(); }
  count() { return new Query(this.collectionName).count(); }

  add({ data }) {
    const d = load();
    const list = d.collections[this.collectionName] || (d.collections[this.collectionName] = []);
    const id = data._id || mockId();
    list.push(Object.assign({ _id: id }, data));
    save();
    return { _id: id };
  }

  /** 批量写：{ resetStreak: { docId, data } } 数组 */
  bulkWrite(ops) {
    const d = load();
    (ops || []).forEach((op) => {
      const entry = op.resetStreak || op.updateDoc || op.addDoc;
      if (!entry) return;
      const list = d.collections[this.collectionName] || (d.collections[this.collectionName] = []);
      const i = list.findIndex((r) => r._id === entry.docId);
      if (entry.resetStreak) {
        if (i > -1) Object.assign(list[i], entry.data);
        else list.push(Object.assign({ _id: entry.docId }, entry.data));
      } else if (i > -1) {
        Object.assign(list[i], entry.data);
      }
    });
    save();
    return { stats: { matched: (ops || []).length, modified: (ops || []).length } };
  }
}

/* ------------------------------------------------------------------ *
 * 条件构造器（对应 wx-server-sdk 的 _.cmd）
 * ------------------------------------------------------------------ */

const op = (name, value) => ({ __op: name, value });
const cmd = {
  in: (v) => op('in', v),
  nin: (v) => op('nin', v),
  neq: (v) => op('neq', v),
  gt: (v) => op('gt', v),
  gte: (v) => op('gte', v),
  lt: (v) => op('lt', v),
  lte: (v) => op('lte', v),
  exists: () => op('exists', true),
  like: (v) => op('like', v)
};

/* ------------------------------------------------------------------ *
 * 事务：Mock 版直接串行执行，语义与云端 runTransaction 一致
 * ------------------------------------------------------------------ */

async function runTransaction(fn) {
  // 备份用于回滚
  const snapshot = JSON.stringify(load().collections);
  try {
    const tx = {
      // 查询构造器：支持 where / doc 等链式调用
      collection: (name) => new Collection(name),
      // 原始数组：支持 find / filter / push 等直接操作
      rawCollection: (name) => rawCollection(name)
    };
    return await fn(tx);
  } catch (e) {
    // 回滚
    const d = load();
    d.collections = JSON.parse(snapshot);
    save();
    throw e;
  }
}

/* ------------------------------------------------------------------ *
 * 直接读写集合（给 seed 用，不走查询链）
 * ------------------------------------------------------------------ */

/**
 * ⚠️ 命名陷阱：这里的 rawCollection() 返回的是**原始数组**，
 *    与 Collection 查询构造器（collection()）不是一回事。
 *    两者曾共用collection 一个名字，导致「raw 上没有 .where()」的运行时错误，
 *    现已拆开命名，避免再次混淆。
 */

/** 取原始数组（直接push / filter，不支持where） */
function rawCollection(name) {
  const d = load();
  return d.collections[name] || (d.collections[name] = []);
}

function setCollection(name, rows) {
  const d = load();
  d.collections[name] = rows;
  save();
}

/** 取查询构造器（支持 where / orderBy / doc 等链式调用） */
function collection(name) {
  return new Collection(name);
}

function mockId() {
  return `mock_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export default {
  rawCollection, setCollection, collection, cmd, runTransaction, reset, save, load, mockId
};