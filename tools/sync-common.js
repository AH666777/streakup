#!/usr/bin/env node
/**
 * 把 cloudfunctions/common 同步进各云函数的 node_modules/common（真实副本，不是软链接）。
 *
 * 为什么不用 npm 的 `file:../common` 软链接：
 *   1. 软链接记录的是安装时的绝对路径，项目目录改名后集体断链（2026-11-03 实际踩到，
 *      7 个云函数全部指向改名前的 `Daily self-check/...`）；
 *   2. 软链接指向函数目录之外，微信云函数打包只上传函数自身目录，
 *      目标不在包内 —— 即使本地链接是好的，服务器上 require('common') 同样失败。
 *   所以必须落成真实文件，并用本脚本保证「源改了副本跟着改」。
 *
 * 用法：
 *   node tools/sync-common.js          同步
 *   node tools/sync-common.js --check  只校验是否漂移（CI / 提交前用），漂移则退出码 1
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'cloudfunctions', 'common');
// 只同步运行时需要的文件：selftest.js 不参与打包
const FILES = ['index.js', 'package.json'];

const FUNCS = fs.readdirSync(path.join(ROOT, 'cloudfunctions'))
  .filter((name) => {
    if (name === 'common') return false;
    return fs.existsSync(path.join(ROOT, 'cloudfunctions', name, 'index.js'));
  })
  .sort();

const MODE_CHECK = process.argv.includes('--check');

const hash = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 12);

/** 删掉已存在的目标：软链接只删链接本身，绝不能递归进去把源目录清了 */
function removeTarget(target) {
  let st;
  try {
    st = fs.lstatSync(target);
  } catch (e) {
    return; // 不存在
  }
  if (st.isSymbolicLink()) {
    fs.unlinkSync(target); // ⚠️ 软链接必须 unlink，rmSync 可能顺着链接删除源
    return;
  }
  if (st.isDirectory()) {
    fs.rmSync(target, { recursive: true, force: true });
    return;
  }
  fs.unlinkSync(target);
}

let drift = 0;
let synced = 0;

FUNCS.forEach((fn) => {
  const target = path.join(ROOT, 'cloudfunctions', fn, 'node_modules', 'common');
  const missing = FILES.filter((f) => {
    const dst = path.join(target, f);
    if (!fs.existsSync(dst)) return true;
    return hash(path.join(SRC_DIR, f)) !== hash(dst);
  });

  if (!missing.length) return;

  if (MODE_CHECK) {
    drift += 1;
    console.log(`  ✗ ${fn}: common 不同步（${missing.join(', ')}）`);
    return;
  }

  removeTarget(target);
  fs.mkdirSync(target, { recursive: true });
  FILES.forEach((f) => fs.copyFileSync(path.join(SRC_DIR, f), path.join(target, f)));
  synced += 1;
  console.log(`  ✓ ${fn}: 已同步 ${FILES.join(' + ')}`);
});

if (MODE_CHECK) {
  if (drift) {
    console.log(`\n${drift} 个云函数的 common 副本已过期，请运行 node tools/sync-common.js`);
    process.exit(1);
  }
  console.log(`\ncommon 副本一致（${FUNCS.length} 个云函数）`);
  process.exit(0);
}

console.log(synced
  ? `\n已同步 ${synced} 个云函数（源 hash ${hash(path.join(SRC_DIR, 'index.js'))}）`
  : `\n全部已是最新（${FUNCS.length} 个云函数，源 hash ${hash(path.join(SRC_DIR, 'index.js'))}）`);
