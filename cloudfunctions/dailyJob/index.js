/**
 * dailyJob 云函数：定时触发器（配置为每天 00:05，Asia/Shanghai）
 *
 * 逻辑（项目书 §5.1）：
 * 1. 拉取所有未归档习惯（分页，每批 100）；
 * 2. 对每个习惯：lastCheckDate 既不是昨天也不是今天 → streak 归零；
 * 3. 按 habitId 分片批量更新，注意 20 秒超时；
 * 4. 顺手算出 groups.rankSnapshot，避免排行榜页实时计算。
 *
 * 也可手动触发：云开发控制台 → 云函数 → dailyJob → 执行，参数 {}。
 */

const {
  cloud, DB, CODE, ok, fail, today, isBroken
} = require('common');

const PAGE_SIZE = 100;
const SHARD = 500; // 每次 bulkWrite 的最大条数

async function resetBrokenStreaks(db, dateStr) {
  let total = 0;
  let reset = 0;
  let skip = 0;

  for (;;) {
    // 必须带 orderBy：无排序的 skip/limit 分页在写入后会漂移，导致漏扫或重复扫描
    const res = await db.collection(DB.habits)
      .where({ archived: false })
      .orderBy('_id', 'asc')
      .skip(skip)
      .limit(PAGE_SIZE)
      .get();
    if (!res.data.length) break;

    const ops = [];
    res.data.forEach((h) => {
      // 只有「打过卡（有 lastCheckDate）且断签且当前 streak > 0」才需要写，
      // 全新习惯 streak 本来就是 0，不必产生无意义的写操作。
      // ⚠️ 必须把 frequency 传进去：断签判据是「上一个应打卡日是否漏了」，
      //    自定义频次（每周一三五）在非目标日本来就没记录，不传频次会误清零。
      if (h.lastCheckDate && isBroken(h.lastCheckDate, dateStr, h.frequency) && (h.streak || 0) > 0) {
        // ⚠️ wx-server-sdk 的 bulkWrite 只支持 insertOne / updateOne / updateMany /
        //    deleteOne / deleteMany / replaceOne，没有 resetStreak
        ops.push({
          updateOne: {
            filter: { _id: h._id },
            update: { data: { streak: 0, updatedAt: Date.now() } }
          }
        });
      }
    });

    for (let i = 0; i < ops.length; i += SHARD) {
      await db.collection(DB.habits).bulkWrite(ops.slice(i, i + SHARD));
    }
    reset += ops.length;
    total += res.data.length;
    skip += res.data.length;
    if (res.data.length < PAGE_SIZE) break;
  }

  return { scanned: total, reset };
}

/** 小组排行榜快照：按成员当前 streak 降序写入 groups.rankSnapshot */
async function refreshGroupRanks(db, dateStr) {
  const groupsRes = await db.collection(DB.groups).limit(100).get();
  if (!groupsRes.data.length) return 0;

  const habitIds = [];
  groupsRes.data.forEach((g) => {
    (g.habitIds || []).forEach((id) => habitIds.push(id));
  });

  // 批量取这些习惯的 streak，按习惯反查成员
  const rankMap = new Map(); // habitId -> habit
  for (let i = 0; i < habitIds.length; i += 100) {
    const chunk = [...new Set(habitIds)].slice(i, i + 100);
    // eslint-disable-next-line no-await-in-loop
    const res = await db.collection(DB.habits)
      .where({ _id: db.command.in(chunk) })
      .limit(100)
      .get();
    res.data.forEach((h) => rankMap.set(h._id, h));
  }

  for (const g of groupsRes.data) {
    // eslint-disable-next-line no-await-in-loop
    const membersRes = await db.collection(DB.groupMembers)
      .where({ groupId: g._id })
      .limit(100)
      .get();

    // 成员排名取其组内习惯的最低 streak（全部完成才算完成）
    const list = membersRes.data.map((m) => {
      const gHabits = (g.habitIds || [])
        .map((id) => rankMap.get(id))
        .filter(Boolean);
      const myIds = (m.habitIds || g.habitIds || []);
      const mine = myIds.map((id) => rankMap.get(id)).filter(Boolean);
      const use = mine.length ? mine : gHabits;
      const minStreak = use.length ? Math.min(...use.map((h) => h.streak || 0)) : 0;
      return { openid: m._openid, nickname: m.nickname || '', streak: minStreak };
    }).sort((a, b) => b.streak - a.streak).map((m, i) => Object.assign({ rank: i + 1 }, m));

    // eslint-disable-next-line no-await-in-loop
    await db.collection(DB.groups).doc(g._id).update({
      data: { rankSnapshot: list.slice(0, 20), rankUpdatedAt: dateStr }
    });
  }

  return groupsRes.data.length;
}

exports.main = async (event) => {
  // ⚠️ 本函数故意没走 handle()：它要覆盖全站所有用户，不能被单个 openid 约束。
  //    但这样就成了公开入口 —— 任何客户端 callFunction('dailyJob') 都能打进来，
  //    反复触发全表扫描 + bulkWrite，是直接的费用与数据攻击面。
  //    判据：定时触发器 / 云控制台手动执行时拿不到用户身份（OPENID 为空），
  //    只要带 OPENID 就一定是客户端调用，一律拒绝。
  const { OPENID } = cloud.getWXContext();
  if (OPENID) return fail(CODE.FORBIDDEN, '仅允许定时触发');

  const db = cloud.database();
  const dateStr = today();
  try {
    const streakRes = await resetBrokenStreaks(db, dateStr);
    let groups = 0;
    try {
      groups = await refreshGroupRanks(db, dateStr);
    } catch (e) {
      // 第二版功能未启用时 groups 集合可能不存在，忽略即可
      console.warn('[dailyJob] rankSnapshot 跳过', e.message);
    }
    return ok({ date: dateStr, streak: streakRes, groups }, 'dailyJob done');
  } catch (err) {
    console.error('[dailyJob] failed', err);
    return fail(CODE.SERVER_ERROR, err.message || 'dailyJob failed');
  }
};