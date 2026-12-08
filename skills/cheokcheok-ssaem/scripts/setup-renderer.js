#!/usr/bin/env node
// 쪽 그림 렌더러와 .hwp 변환 준비 (처음 한 번). render.js, hwp2hwpx.py가 쓴다.
//
//   node setup-renderer.js [--shared]   (파이썬을 못 찾으면 PYTHON=<python.exe 경로> 로 알려 준다)
//
// 하는 일 (모두 렌더러 폴더 안에: 이 스킬 폴더의 .renderer/, --shared면 ~/.cheokcheok/renderer/. 저장소에는 넣지 않는다):
//   1. npm으로 @rhwp/core(MIT, HWP·HWPX를 SVG로 그리는 WASM)와 playwright-core(Apache-2.0)를 받는다.
//      브라우저는 내려받지 않고 컴퓨터에 깔린 Chrome·Edge를 쓴다.
//   2. 파이썬 가상환경 .renderer/py 를 만들고 python-hwpx(Apache-2.0, 7.x: HWP 5.0 읽기)와 pdfplumber(MIT, PDF 붙임 읽기), Pillow(MIT-CMU, 세로 사진 돌리기)를 넣는다.
//      공용 파이썬의 꾸러미는 건드리지 않는다.
//
// 출처: 한글 고수(hangeul-gosu, https://github.com/yoorrard/hangeul-gosu, MIT, (c) 2026 유영재)의
//       tools/setup_renderer.sh를 Node·윈도에 맞게 옮김.
'use strict';
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');

// --shared: ~/.cheokcheok/renderer 에 두어 여러 에이전트(Claude Code·Codex·Gemini)의 스킬 사본이 함께 쓴다(install.js가 쓴다)
const DIR = process.argv.includes('--shared') ? require('./py').SHARED : require('./py').rendererDir();
fs.mkdirSync(DIR, { recursive: true });
if (!fs.existsSync(path.join(DIR, 'package.json'))) fs.writeFileSync(path.join(DIR, 'package.json'), '{"name":"cheokcheok-renderer","private":true}\n');

console.log('[1/3] @rhwp/core, playwright-core 내려받기 →', DIR);
execSync('npm install --silent --no-audit --no-fund @rhwp/core@^0.9.2 playwright-core@^1.50.0', { cwd: DIR, stdio: 'inherit' });

console.log('[2/3] 브라우저 찾기');
const { browsers } = require('./render');
const bs = browsers();
console.log(bs.length ? bs.map(b => '  ' + b).join('\n') : '  Chrome·Edge를 찾지 못함: 환경 변수 CHROME에 실행 파일 경로를 넣는다');

console.log('[3/3] .hwp 변환·PDF 읽기용 파이썬 가상환경 (python-hwpx, pdfplumber, Pillow)');
const VENV = path.join(DIR, 'py');
const vpy = path.join(VENV, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const okPy = c => { const r = spawnSync(c[0], [...c.slice(1), '-c', 'import sys;assert sys.version_info>=(3,10)'], { stdio: 'ignore' }); return r.status === 0; };
if (!fs.existsSync(vpy)) {
  const py = [process.env.PYTHON && [process.env.PYTHON], ['py', '-3'], ['python'], ['python3']].filter(Boolean).find(okPy);
  if (!py) console.log('  파이썬 3.10 이상을 찾지 못함: PYTHON=<python.exe 경로> 로 다시 돌린다 (.hwp 변환만 못 하고 나머지는 된다)');
  else spawnSync(py[0], [...py.slice(1), '-m', 'venv', VENV], { stdio: 'inherit' });
}
if (fs.existsSync(vpy)) {
  spawnSync(vpy, ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', 'python-hwpx>=7.2,<8', 'pdfplumber>=0.11,<1', 'Pillow>=10'], { stdio: 'inherit' });
  console.log('  ' + vpy);
}
console.log('끝. 시험: node render.js <지도안.hwpx> <쪽그림폴더> --png');
