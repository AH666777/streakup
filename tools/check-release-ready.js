#!/usr/bin/env node
/**
 * 上线就绪检查（不需要云环境，纯静态）
 *
 * 用法：
 *   node tools/check-release-ready.js
 *
 * 存在的意义：这个项目的阻塞项一直散在 README、报告、记忆里，
 * 「USE_MOCK / 模板 ID / 集合 / 触发器 / common 副本」任何一项漏掉，
 * 表现都不是报错，而是**功能静默不工作**。把它们收成一条可执行清单。
 *
 * 输出分三类：
 *   ✓ 代码侧已就绪
 *   ○ 需要在微信控制台操作（不算失败，工具退出码仍为 0）
 *   ✗ 代码侧有错（配置互相矛盾 / 文件缺失 / 回归），退出码 1
 */

const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

const rows = [];
const add = (level, name, detail) => rows.push({ level, name, detail });

/* ---------- 1. Mock 开关 ---------- */
const appConfig = require(path.join(ROOT, 'miniprogram/config/index.js'));
if (appConfig.USE_MOCK) {
  add('○', 'USE_MOCK 仍为 true',
    '当前是本地数据模式。云函数/集合/触发器全部就绪后再置为 false（config/index.js）');
} else {
  add('✓', 'USE_MOCK = false', '已切到真实云开发');
}

/* ---------- 2. 订阅模板 ID 两侧一致 ---------- */
const cloudTpl = require(path.join(ROOT, 'cloudfunctions/sendRemind/config.js'));
const frontTpl = appConfig.REMIND_TEMPLATE_ID;
const backTpl = cloudTpl.DEFAULT_TEMPLATE_ID;
if (frontTpl !== backTpl) {
  add('✗', '订阅模板 ID 前后端不一致',
    `miniprogram/config: "${frontTpl}"，sendRemind/config: "${backTpl}"`);
} else if (!frontTpl) {
  add('○', '订阅模板 ID 为空',
    '去小程序后台申请「打卡提醒」模板，两处填同一个值；否则前端不授权、云端 sendRemind 空转');
} else {
  add('✓', '订阅模板 ID 已配置且两侧一致', frontTpl);
}
// 只有切到真实云端时，空模板 ID 才是硬错误
if (!appConfig.USE_MOCK && !frontTpl) {
  rows[rows.length - 1] = {
    level: '✗', name: 'USE_MOCK=false 但模板 ID 为空',
    detail: '线上提醒功能完全不可用，且不会报错'
  };
}

/* ---------- 2b. 订阅消息跳转版本 ---------- */
// 联调期会把它改成 developer / trial，忘记改回来 = 正式版用户收不到任何提醒，
// 而云端不会报错（订阅消息发出去了，只是被版本过滤掉）。
if (cloudTpl.MINIPROGRAM_STATE !== 'formal') {
  add('✗', 'MINIPROGRAM_STATE 不是 formal',
    `当前 "${cloudTpl.MINIPROGRAM_STATE}"，上传正式版前改回 cloudfunctions/sendRemind/config.js`);
} else {
  add('✓', '订阅消息跳转正式版', 'MINIPROGRAM_STATE = formal');
}

/* ---------- 3. 定时触发器 ---------- */
[
  { fn: 'dailyJob', cron: '0 5 0 * * * *', desc: '每天 00:05' },
  { fn: 'sendRemind', cron: '0 * * * * * *', desc: '每分钟' }
].forEach((t) => {
  const p = `cloudfunctions/${t.fn}/config.json`;
  if (!fs.existsSync(path.join(ROOT, p))) {
    add('✗', `${t.fn} 缺少定时触发器配置`, p);
    return;
  }
  let cfg;
  try {
    cfg = readJson(p);
  } catch (e) {
    add('✗', `${t.fn}/config.json 不是合法 JSON`, String(e.message));
    return;
  }
  const triggers = cfg.triggers || [];
  const cron = triggers[0] && triggers[0].config;
  if (!cron || cron.split(/\s+/).length !== 7) {
    add('✗', `${t.fn} cron 必须是 7 段`, String(cron));
    return;
  }
  // 微信云开发 timer 最小粒度 1 分钟，秒位必须固定为 0
  if (cron.split(/\s+/)[0] !== '0') {
    add('✗', `${t.fn} cron 秒位必须为 0`, cron);
    return;
  }
  add('✓', `${t.fn} 定时触发器`, `${t.desc}（${cron}），上传云函数时自动创建`);
});

/* ---------- 4. common 副本 / 软链接依赖回归 ---------- */
const sync = cp.spawnSync(process.execPath,
  [path.join(ROOT, 'tools/sync-common.js'), '--check'], { encoding: 'utf8' });
if (sync.status === 0) {
  add('✓', 'common 副本一致', '7+ 个云函数均为真实副本');
} else {
  add('✗', 'common 副本漂移', (sync.stdout || '').trim().split('\n').slice(-1)[0]);
}

const fnDirs = fs.readdirSync(path.join(ROOT, 'cloudfunctions'))
  .filter((n) => fs.existsSync(path.join(ROOT, 'cloudfunctions', n, 'index.js')));
const badDeps = fnDirs.filter((n) => {
  const p = path.join(ROOT, 'cloudfunctions', n, 'package.json');
  if (!fs.existsSync(p)) return false;
  try {
    const deps = readJson(`cloudfunctions/${n}/package.json`).dependencies || {};
    return String(deps.common || '').indexOf('file:') === 0;
  } catch (e) { return false; }
});
if (badDeps.length) {
  add('✗', 'package.json 仍声明 file:../common',
    `${badDeps.join(', ')} —— npm install 会把真实副本覆盖成软链接，云函数冷启动必 500`);
} else {
  add('✓', '无软链接依赖残留', `${fnDirs.length} 个云函数`);
}

/* ---------- 5. 云函数完整性 ---------- */
const incomplete = fnDirs.filter((n) => !fs.existsSync(path.join(ROOT, 'cloudfunctions', n, 'package.json')));
if (incomplete.length) {
  add('✗', '云函数缺少 package.json', incomplete.join(', '));
} else {
  add('✓', '云函数文件齐全', `${fnDirs.length} 个：${fnDirs.join(', ')}`);
}

/* ---------- 6. AppID ---------- */
try {
  const pc = readJson('project.config.json');
  if (!pc.appid || pc.appid === 'touristappid') {
    add('✗', 'project.config.json 未配置真实 AppID', String(pc.appid));
  } else {
    add('✓', 'AppID 已配置', pc.appid);
  }
} catch (e) {
  add('✗', 'project.config.json 读取失败', String(e.message));
}

/* ---------- 6b. 微信官方隐私授权 ---------- */
// 自绘 showModal 不满足微信官方隐私协议要求，审核可能被打回。
// 老基础库没有该 API 时允许回落到自绘弹窗，所以这里只检查「是否接入」。
const appJs = fs.readFileSync(path.join(ROOT, 'miniprogram/app.js'), 'utf8');
if (appJs.indexOf('wx.requirePrivacyAuthorize') >= 0) {
  add('✓', '已接入微信官方隐私授权', 'wx.requirePrivacyAuthorize + 老基础库回落');
} else {
  add('✗', '未接入官方隐私授权', '自绘 showModal 不满足微信隐私协议要求，审核有被打回风险');
}

/* ---------- 7. 控制台待办 ---------- */
add('○', '隐私保护指引（微信后台）',
  '后台「设置 - 用户隐私保护指引」必须提交并审核通过，否则官方授权 API 不生效');
add('○', '云集合与索引',
  '上传 initDb 云函数并执行一次可自动建 5 个集合；索引需按 database/README.md 手动建');
add('○', '真机 / 开发者工具目视验证',
  '模板层改动（适用日期分段、双滑块、本周进度、深色 Canvas）无法在 Node 里渲染');

/* ---------- 输出 ---------- */
const ICON = { '✓': '✓', '○': '○', '✗': '✗' };
rows.forEach((r) => {
  console.log(`${ICON[r.level]} ${r.name}`);
  if (r.detail) console.log(`    ${r.detail}`);
});
const errors = rows.filter((r) => r.level === '✗').length;
const todos = rows.filter((r) => r.level === '○').length;
console.log(`\n结果：${rows.length - errors - todos} 项就绪 / ${todos} 项待控制台操作 / ${errors} 项错误`);
process.exit(errors ? 1 : 0);
