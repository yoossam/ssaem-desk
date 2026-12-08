#!/usr/bin/env node
// 렌더러 폴더와 파이썬 찾기 (Node 18+). 다른 스크립트가 함께 쓰고, 파이썬 스크립트를 돌릴 때도 쓴다.
//
//   node py.js hwp2hwpx.py 원본.hwp 사본.hwpx       알맞은 파이썬(python-hwpx·pdfplumber가 있는 것)으로 돌리기
//   node py.js pdf-read.py 붙임.pdf 작업폴더
//   node py.js --where                              렌더러 폴더와 파이썬 경로 보이기
//
// 렌더러 폴더(.renderer)는 다음 차례로 찾는다:
//   1. 환경 변수 CHEOKCHEOK_RENDERER
//   2. 이 스킬 폴더의 .renderer (있으면)
//   3. ~/.cheokcheok/renderer (있으면) — install.js가 Claude Code·Codex·Gemini 사본이 함께 쓰도록 여기 둔다
//   4. 없으면 이 스킬 폴더의 .renderer (setup-renderer.js가 만들 곳)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SKILL = path.join(__dirname, '..');
const SHARED = path.join(os.homedir(), '.cheokcheok', 'renderer');
function rendererDir() {
  if (process.env.CHEOKCHEOK_RENDERER) return path.resolve(process.env.CHEOKCHEOK_RENDERER);
  const own = path.join(SKILL, '.renderer');
  if (fs.existsSync(own)) return own;
  if (fs.existsSync(SHARED)) return SHARED;
  return own;
}
// mod가 들어 있는 파이썬(가상환경 먼저). 없으면 null.
const cache = {};
function python(mod) {
  if (mod in cache) return cache[mod];
  const d = path.join(rendererDir(), 'py');
  for (const p of [path.join(d, 'bin', 'python'), path.join(d, 'Scripts', 'python.exe'), process.env.PYTHON, 'python3', 'python', 'py']) {
    if (!p || (path.isAbsolute(p) && !fs.existsSync(p))) continue;
    const r = spawnSync(p, ['-c', mod ? `import ${mod}` : 'pass'], { stdio: 'ignore' });
    if (r.status === 0) return (cache[mod] = p);
  }
  return (cache[mod] = null);
}
const NEED = { 'hwp2hwpx.py': 'hwpx', 'pdf-read.py': 'pdfplumber' };

module.exports = { rendererDir, python, SHARED, SKILL };

if (require.main === module) {
  const a = process.argv.slice(2);
  if (!a.length || a[0] === '--where') {
    console.log(`렌더러 폴더: ${rendererDir()}${fs.existsSync(rendererDir()) ? '' : ' (아직 없음: node setup-renderer.js)'}`);
    console.log(`파이썬(python-hwpx): ${python('hwpx') || '없음'}`);
    console.log(`파이썬(pdfplumber): ${python('pdfplumber') || '없음'}`);
    process.exit(0);
  }
  const script = fs.existsSync(a[0]) ? a[0] : path.join(__dirname, a[0]);
  const py = python(NEED[path.basename(script)] || null);
  if (!py) { console.error(`파이썬${NEED[path.basename(script)] ? `(${NEED[path.basename(script)]} 포함)` : ''}을 찾지 못함: node setup-renderer.js 를 먼저 돌린다`); process.exit(2); }
  const r = spawnSync(py, [script, ...a.slice(1)], { stdio: 'inherit' });
  process.exit(r.status == null ? 1 : r.status);
}
