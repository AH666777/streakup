#!/usr/bin/env node
/**
 * require 路径静态检查 —— 抓两类会在运行期才爆的模块错误
 *
 * 背景（2026-10-16 真机调试踩坑）：
 *   微信开发者工具 2.0.x 编译器不再做"目录默认引 index"的解析（1.x 可以），
 *   require('./adapter') 只按字面找 utils/adapter.js 文件，找不到直接报
 *   module 'utils/adapter.js' is not defined —— 且 app.js 挂了会让整个
 *   appservice 起不来，表现为除导航栏/tabBar 外全白，非常唬人。
 *
 * 检查项：
 *   1. 相对路径 require 解析到"目录" —— 2.0.x 编译器不认，必须写全 index.js
 *   2. 相对路径 require 指向不存在的文件 —— 纯笔误，Node 里也会炸
 *
 * 用法：node tools/check-require-paths.js
 * 退出码：0 = 全部通过，1 = 有问题（可挂进 CI / pre-commit）
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'miniprogram');
const EXCLUDE = new Set(['node_modules']);

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (EXCLUDE.has(name)) continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.js')) out.push(p);
  }
  return out;
}

// 只匹配字符串字面量的 require，跳过变量形式的动态加载
const RE = /require\(\s*['"]([^'"]+)['"]\s*\)/g;

const problems = [];
let total = 0;

for (const file of walk(ROOT)) {
  const src = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  let m;
  RE.lastIndex = 0;
  while ((m = RE.exec(src)) !== null) {
    total++;
    const spec = m[1];
    if (!spec.startsWith('.')) continue; // 只查相对路径；npm 包由构建器管
    const base = path.join(path.dirname(file), spec);
    if (fs.existsSync(base) && fs.statSync(base).isDirectory()) {
      problems.push(
        `${rel}: 目录式 require '${spec}' → 2.0.x 编译器不解析 index，请写全 '${spec}/index.js'`);
    } else if (!fs.existsSync(base.endsWith('.js') ? base : base + '.js')) {
      problems.push(`${rel}: require '${spec}' 指向的文件不存在`);
    }
  }
}

console.log(`扫描 miniprogram/ 共 ${total} 处 require`);
if (problems.length) {
  console.log(`\n发现问题 ${problems.length} 处：`);
  problems.forEach((p) => console.log('  ✗ ' + p));
  process.exit(1);
}
console.log('  ✓ 全部可解析（无目录式 require、无缺失文件）');
