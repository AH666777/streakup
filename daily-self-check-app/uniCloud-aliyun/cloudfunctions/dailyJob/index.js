/**
 * dailyJob 云函数：定时触发器（建议每天 00:05，Asia/Shanghai）
 *
 * 逻辑（项目书 §5.1）：
 * 1. 拉取所有未归档习惯（分页，每批 100）；
 * 2. 对每个习惯：lastCheckDate 既不是昨天也不是今天 → streak 归零；
 * 3. 小组排行榜快照（第二版功能，集合不存在时自动跳过）。
 *
 * ── 与原生版的差异 ──────────────────────────────────────────────
 * 原生用 db.collection().bulkWrite() 批量更新，uniCloud 没有 bulkWrite，
 * 改为「收集待更新 id → 逐条 update」。习惯数是用户量级（非日志量级），
 * 单次任务几百条逐条更新完全够用；真到量大再考虑改用数据库直接操作。
 *
 * 手动触发：uniCloud web 控制台 → 云函数 → dailyJob → 执行，参数 {}。
 */

const {
  store, CODE, ok, fail, today, isBroken
} = require('common');

const PAGE_SIZE = 100;

async function resetBrokenStreaks(dateStr) {
  let scanned = 0;
  let reset = 0;
  let skip = 0;

  for (;;) {
    const batch = await store.findWhere('habits', { archived: false },
      { skip, limit: PAGE_SIZE });
    if (!batch.length) break;

    const broken = batch.filter((h) => isBroken(h.lastCheckDate, dateStr));
    for (const h of broken) {
      // 单条失败不中断整批：一个脏数据不该让全站断签归零失败
      try {
        // eslint-disable-next-line no-await-in-loop
        await store.updateDoc('habits', h._id, { streak: 0, updatedAt: Date.now() });
        reset += 1;
      } catch (e) {
        console.warn('[dailyJob] streak 归零失败', h._id, e.message);
      }
    }

    scanned += batch.length;
    skip += batch.length;
    if (batch.length < PAGE_SIZE) break;
  }

  return { scanned, reset };
}

/**
 * 小组排行榜快照：按成员当前 streak 降序写入 groups.rankSnapshot。
 * 第二版功能，groups 集合不存在时静默跳过，不影响主流程。
 */
async function refreshGroupRanks(dateStr) {
  const groups = await store.findWhere('groups', {}, { limit: 100 });
  if (!groups.length) return 0;

  for (const g of groups) {
    const habitIds = (g.habitIds || []).slice();
    const members = await store.findWhere('groupMembers', { groupId: g._id }, { limit: 100 });

    // 批量取这些习惯的 streak，按习惯 id 反查
    const rankMap = new Map();
    const unique = [...new Set(habitIds)];
    for (let i = 0; i < unique.length; i += 100) {
      const chunk = unique.slice(i, i + 100);
      // eslint-disable-next-line no-await-in-loop
      const rows = await store.findWhere('habits', { _id: store.cmd().in(chunk) }, { limit: 100 });
      rows.forEach((h) => rankMap.set(h._id, h));
    }

    // 成员排名取其组内习惯的最低 streak（全部完成才算完成）
    const list = members.map((m) => {
      const gHabits = habitIds.map((id) => rankMap.get(id)).filter(Boolean);
      const myIds = (m.habitIds || habitIds).map((id) => rankMap.get(id)).filter(Boolean);
      const use = myIds.length ? myIds : gHabits;
      const minStreak = use.length ? Math.min(...use.map((h) => h.streak || 0)) : 0;
      return { uid: m.uid, nickname: m.nickname || '', streak: minStreak };
    }).sort((a, b) => b.streak - a.streak)
      .map((m, i) => Object.assign({ rank: i + 1 }, m));

    // eslint-disable-next-line no-await-in-loop
    await store.updateDoc('groups', g._id, {
      rankSnapshot: list.slice(0, 20),
      rankUpdatedAt: dateStr
    });
  }

  return groups.length;
}

exports.main = async function main(event) {
  const dateStr = today();
  try {
    const streakRes = await resetBrokenStreaks(dateStr);

    let groups = 0;
    try {
      groups = await refreshGroupRanks(dateStr);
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
