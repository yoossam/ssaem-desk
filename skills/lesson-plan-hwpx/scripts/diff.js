#!/usr/bin/env node
// 고친 곳 전후 목록: 전 지도안과 새 지도안의 글을 문단 단위로 견주어 마크다운 표로 만든다. 서식만 바뀐 곳은 나오지 않는다.
//
//   node diff.js <전.hwpx> <후.hwpx> [-o 전후목록.md] [--full]
//
// - 바뀐 문단은 전·후를 나란히 적고 바뀐 부분을 **굵게** 표시한다. 위치(표·칸)와 새 지도안의 @번호를 함께 적는다.
// - 새로 생긴 문단, 없어진 문단은 따로 모은다. --full이면 바뀌지 않은 긴 부분도 줄이지 않는다.
//
// 출처: 한글 고수(hangeul-gosu, https://github.com/yoorrard/hangeul-gosu, MIT, (c) 2026 유영재)의
//       tools/difftext.py를 Node로 옮김(문단 읽기는 이 스킬의 rewrite.js).
'use strict';
const fs = require('fs');
const path = require('path');
const { readZip } = require('./hwpx-zip');
const { analyse } = require('./rewrite');

const norm = s => s.replace(/\s+/g, ' ').trim();
const paras = f => analyse(readZip(f).find(e => e.name === 'Contents/section0.xml').data.toString('utf8'))
  .map(p => ({ id: p.id, where: p.where, t: norm(p.text) })).filter(p => p.t && p.t !== '⟦표⟧');

// longest common subsequence over a, b (by key) -> list of ops like difflib opcodes
function opcodes(a, b, key = x => x) {
  const n = a.length, m = b.length, ka = a.map(key), kb = b.map(key);
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i][j] = ka[i] === kb[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = []; let i = 0, j = 0, i0 = 0, j0 = 0;
  const flush = () => { if (i > i0 || j > j0) ops.push(['change', i0, i, j0, j]); };
  while (i < n && j < m) {
    if (ka[i] === kb[j]) {
      flush(); let s = i, t = j; while (i < n && j < m && ka[i] === kb[j]) { i++; j++; }
      ops.push(['equal', s, i, t, j]); i0 = i; j0 = j;
    } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  i = n; j = m; flush();
  return ops;
}
// similarity of two strings (0..1), like difflib ratio on characters
function ratio(x, y) {
  if (!x.length && !y.length) return 1;
  const a = [...x], b = [...y];
  if (a.length * b.length > 4e6) return 0;
  let prev = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Int32Array(b.length + 1);
    for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return 2 * prev[b.length] / (a.length + b.length);
}
function mark(x, y, full) {
  const a = [...x], b = [...y], ops = opcodes(a, b);
  let ra = '', rb = '';
  ops.forEach(([tag, i1, i2, j1, j2], k) => {
    if (tag === 'equal') {
      let seg = a.slice(i1, i2).join('');
      if (!full && [...seg].length > 60) { const s = [...seg]; seg = (k === 0 ? '' : s.slice(0, 22).join('')) + ' … ' + (k === ops.length - 1 ? '' : s.slice(-22).join('')); }
      ra += seg; rb += seg;
    } else {
      if (i2 > i1) ra += '**' + a.slice(i1, i2).join('') + '**';
      if (j2 > j1) rb += '**' + b.slice(j1, j2).join('') + '**';
    }
  });
  return [ra, rb];
}

function diff(oldF, newF, { full = false } = {}) {
  const A = paras(oldF), B = paras(newF);
  const changed = [], added = [], removed = [];
  for (const [tag, i1, i2, j1, j2] of opcodes(A, B, p => p.t)) {
    if (tag === 'equal') continue;
    const xs = A.slice(i1, i2), ys = B.slice(j1, j2), used = new Set();
    for (const x of xs) { // pair each removed paragraph with the most similar new one
      let best = -1, br = 0.55;
      ys.forEach((y, k) => { if (used.has(k)) return; const r = ratio(x.t, y.t); if (r > br) { best = k; br = r; } });
      if (best < 0) removed.push(x);
      else { used.add(best); changed.push({ at: ys[best], pair: mark(x.t, ys[best].t, full) }); }
    }
    ys.forEach((y, k) => { if (!used.has(k)) added.push(y); });
  }
  const esc = s => s.replace(/\|/g, '¦');
  const L = ['# 고친 곳 전후 목록', '', `- 전: ${path.basename(oldF)}`, `- 후: ${path.basename(newF)}`,
    `- 바뀐 문단 ${changed.length} · 새 문단 ${added.length} · 없어진 문단 ${removed.length}`, ''];
  if (changed.length) L.push('## 바뀐 문단', '', '| 자리 | 전 | 후 |', '|---|---|---|',
    ...changed.map(c => `| @${c.at.id} ${esc(c.at.where)} | ${esc(c.pair[0])} | ${esc(c.pair[1])} |`), '');
  if (added.length) L.push('## 새 문단', '', ...added.map(p => `- @${p.id} [${p.where}] ${p.t}`), '');
  if (removed.length) L.push('## 없어진 문단', '', ...removed.map(p => `- [${p.where}] ${p.t}`), '');
  return { md: L.join('\n'), changed: changed.length, added: added.length, removed: removed.length };
}

if (require.main === module) {
  const a = process.argv.slice(2), oi = a.indexOf('-o'), out = oi >= 0 ? a[oi + 1] : null;
  const [oldF, newF] = a.filter((x, i) => !x.startsWith('-') && (oi < 0 || i !== oi + 1));
  if (!oldF || !newF) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 9).join('\n')); process.exit(2); }
  const r = diff(oldF, newF, { full: a.includes('--full') });
  if (out) { fs.writeFileSync(out, r.md); console.log(`바뀐 문단 ${r.changed} · 새 문단 ${r.added} · 없어진 문단 ${r.removed} → ${out}`); }
  else console.log(r.md);
}
module.exports = { diff };
