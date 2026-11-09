#!/usr/bin/env node
/**
 * WXML 数据绑定检查：模板里引用的字段，页面 data / setData 里到底有没有。
 *
 * 为什么需要这个：
 *   微信小程序对「模板引用了不存在的字段」是完全静默的 —— 不报错、不警告，
 *   只是那一块渲染成空白。名字打错一个字母（weekSegmentText 写成 weekSegText）
 *   在模拟器里看起来只是「这段怎么没出来」，很容易被当成样式问题查半天。
 *   WXML 又没有类型系统，所以只能靠静态扫描兜底。
 *
 * 检查范围：
 *   1. 页面/组件的 `data` 首层字段
 *   2. 所有 `setData({...})` 的首层字段（含动态 setData 的对象入参，尽力而为）
 *   3. 组件的 `properties` 首层字段
 *
 * 不检查（避免误报）：
 *   - `wx:for` 的循环变量（item/index 及 wx:for-item/index 自定义名）
 *   - 表达式里的方法调用与内置对象
 *   - 深层字段（`habit.name` 里的 name）—— 对象形状来自接口，静态不可知
 */

const fs = require('fs');
const path = require('path');

// 允许传入目录作为参数：反向验证时把源码复制到临时目录、改坏一处再跑，
// 避免为了「证明检查有效」去动真实文件。
const ROOT = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(__dirname, '..', 'miniprogram');

/** 表达式里可能合法出现、但不是 data 字段的根标识符 */
const GLOBALS = new Set([
  'true', 'false', 'null', 'undefined', 'NaN', 'Infinity',
  'Math', 'Date', 'Number', 'String', 'Boolean', 'Array', 'Object', 'JSON',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent'
]);

function walk(dir, acc) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules') continue;
      walk(p, acc);
    } else {
      acc.push(p);
    }
  }
  return acc;
}

/** 去掉 // 与块注释，同时保留字符串内容（章节号里的 // 不会误伤） */
function stripComments(src) {
  let out = '';
  let i = 0;
  let state = 'code';
  let quote = '';
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (state === 'code') {
      if (c === '/' && n === '/') { state = 'line'; i += 2; continue; }
      if (c === '/' && n === '*') { state = 'block'; i += 2; continue; }
      if (c === '"' || c === "'" || c === '`') { state = 'str'; quote = c; out += c; i += 1; continue; }
      out += c; i += 1; continue;
    }
    if (state === 'line') {
      if (c === '\n') { state = 'code'; out += c; }
      i += 1; continue;
    }
    if (state === 'block') {
      if (c === '*' && n === '/') { state = 'code'; i += 2; continue; }
      i += 1; continue;
    }
    if (state === 'str') {
      if (c === '\\') { out += c + (n || ''); i += 2; continue; }
      if (c === quote) { state = 'code'; quote = ''; }
      out += c; i += 1; continue;
    }
  }
  return out;
}

/**
 * 从 `start`（指向 '{'）开始做括号配对，返回对象字面量首层的键名。
 * 需要跳过字符串与嵌套括号，否则 data 里嵌一个对象就全乱了。
 */
function topLevelKeys(src, start) {
  const keys = [];
  let depth = 0;
  let i = start;
  let state = 'code';
  let quote = '';
  let segStart = start + 1;

  const flush = (end) => {
    const seg = src.slice(segStart, end);
    // 只取最外层：形如 `name:` 或 `name,` 的片段才可能是键
    const m = seg.match(/^\s*([A-Za-z_$][\w$]*)\s*(?=:|,|$)/);
    if (m) keys.push(m[1]);
  };

  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (state === 'str') {
      if (c === '\\') { i += 2; continue; }
      if (c === quote) { state = 'code'; quote = ''; }
      i += 1; continue;
    }
    if (c === '"' || c === "'" || c === '`') { state = 'str'; quote = c; i += 1; continue; }
    if (c === '{' || c === '[' || c === '(') {
      depth += 1;
      if (depth === 1) segStart = i + 1;
      i += 1; continue;
    }
    if (c === '}' || c === ']' || c === ')') {
      depth -= 1;
      if (depth === 0) { flush(i); break; }
      i += 1; continue;
    }
    if (c === ',' && depth === 1) { flush(i); segStart = i + 1; i += 1; continue; }
    i += 1;
  }
  return keys;
}

/** 抓 `data: {` / `setData({` 之后的对象字面量键名 */
function collectDeclaredKeys(jsSrc) {
  const src = stripComments(jsSrc);
  const keys = new Set();

  const patterns = [
    /\bdata\s*:\s*\{/g,          // Page/Component 的 data
    /\bproperties\s*:\s*\{/g,    // 组件的 properties
    /\bsetData\s*\(\s*\{/g       // 任何 setData 的对象字面量
  ];

  for (const re of patterns) {
    let m;
    while ((m = re.exec(src))) {
      const braceAt = src.indexOf('{', m.index);
      if (braceAt < 0) continue;
      for (const k of topLevelKeys(src, braceAt)) keys.add(k);
    }
  }

  // setData 也可能写成 setData(obj)，键在别处定义；这里把 `xxx: ` 在
  // `const patch = {` 之类里出现的也算上，降低误报
  const loose = /\bconst\s+\w+\s*=\s*\{/g;
  let lm;
  while ((lm = loose.exec(src))) {
    const braceAt = src.indexOf('{', lm.index);
    if (braceAt < 0) continue;
    for (const k of topLevelKeys(src, braceAt)) keys.add(k);
  }

  return keys;
}

/** 从 wxml 抽出所有 {{}} 表达式里的根标识符 */
function collectReferencedRoots(wxmlSrc) {
  // 去掉 WXML 注释，注释里写 {{ xxx }} 是在讲文档，不该算引用
  const src = wxmlSrc.replace(/<!--[\s\S]*?-->/g, '');

  // 循环变量：wx:for-item / wx:for-index 显式声明的，加上默认的 item/index
  const loopVars = new Set();
  let hasFor = false;
  const forRe = /wx:for\s*=/g;
  if (forRe.test(src)) { hasFor = true; }
  const itemRe = /wx:for-item\s*=\s*"([^"]*)"/g;
  const idxRe = /wx:for-index\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = itemRe.exec(src))) if (m[1]) loopVars.add(m[1]);
  while ((m = idxRe.exec(src))) if (m[1]) loopVars.add(m[1]);
  if (hasFor) { loopVars.add('item'); loopVars.add('index'); }

  const roots = new Set();
  const exprRe = /\{\{([\s\S]*?)\}\}/g;
  while ((m = exprRe.exec(src))) {
    // 先把字符串字面量挖掉，否则 '工作日' 会被当成标识符
    const expr = m[1].replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
    const idRe = /(^|[^\w$.'"])([A-Za-z_$][\w$]*)/g;
    let im;
    while ((im = idRe.exec(expr))) {
      const name = im[2];
      const before = im[1];
      // `.` 开头是属性访问，`'`/`"` 开头是刚才挖掉字符串的残留
      if (before === '.' || before === "'" || before === '"') continue;
      // 关键字与对象字面量的键（`{a: 1}` 极少见，但别误报）
      if (GLOBALS.has(name)) continue;
      roots.add(name);
    }
  }
  return { roots, loopVars };
}

let checked = 0;
let problems = 0;

for (const wxml of walk(ROOT, []).filter((f) => f.endsWith('.wxml'))) {
  const js = wxml.replace(/\.wxml$/, '.js');
  if (!fs.existsSync(js)) {
    console.log(`  ! 跳过（无同名 .js）：${path.relative(ROOT, wxml)}`);
    continue;
  }
  const { roots, loopVars } = collectReferencedRoots(fs.readFileSync(wxml, 'utf8'));
  const declared = collectDeclaredKeys(fs.readFileSync(js, 'utf8'));

  const missing = [...roots].filter((r) => !declared.has(r) && !loopVars.has(r));
  checked += 1;
  if (missing.length) {
    problems += 1;
    console.log(`  ✗ ${path.relative(ROOT, wxml)}`);
    console.log(`      未声明：${missing.join(', ')}`);
  }
}

console.log(`\nWXML 数据绑定：检查 ${checked} 个模板，${problems} 个存在未声明字段`);
process.exit(problems ? 1 : 0);
