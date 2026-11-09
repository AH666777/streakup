#!/bin/sh
# 一键跑全部离线自测
# 用法：sh test-all.sh
echo "=== Streakup 离线自测 ==="
echo ""
echo "[1/5] 逻辑层（日期 / streak / Mock DB / 适配器）"
node uniapp-logic.selftest.js 2>&1 | tail -1
echo "[2/5] 页面计算逻辑（进度环 / 柱状图 / 频次 / 补卡）"
node pages.selftest.js 2>&1 | tail -1
echo "[3/5] 交互反馈工具（延迟返回的取消语义）"
node feedback.selftest.js 2>&1 | tail -1
echo "[4/5] uniCloud 云函数"
node unicloud.selftest.js 2>&1 | tail -1
echo "[5/5] 原生工程（确认未破坏）"
node ../cloudfunctions/common/selftest.js 2>&1 | tail -1
echo ""
echo "提示：自测与 USE_MOCK 取值无关，两种模式下都能跑。"
