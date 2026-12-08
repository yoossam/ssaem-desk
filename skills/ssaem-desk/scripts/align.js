#!/usr/bin/env node
// 과정 표의 옆 칸(학습요항·자료·유의점)을 활동 칸의 해당 줄과 같은 높이에 놓고 바꿔 쓴다. (② 바꿔 쓰기)
//
//   node align.js <base.hwpx> <changes.txt> <out.hwpx> [--keep <쪽그림폴더>]
//
// changes.txt는 rewrite.js apply와 같고, 맞춤 묶음을 더 쓸 수 있다:
//   @74-144 맞춤                         옆 칸 한 칸의 문단 범위(dump의 @번호, 같은 칸 안)
//   자료 / 살펴보기 => ▣ 자료를 살펴보고    ' / '는 문단 나눔, '=>' 뒤는 같은 높이에 둘 활동 줄의 첫머리
//   ☐ 태블릿, 공유 스프레드시트 => ▣ 스프레드시트로
//   (빈 줄이나 다음 @ 줄에서 묶음이 끝난다)
// 묶음 안 문단은 위에서부터 다시 채운다: 항목 사이는 빈 문단, 남는 문단은 지우고 모자라면 뒤에 더한다.
// 쪽 그림(render.js)으로 실제 줄 높이를 재서 어긋난 줄 수만큼 빈 문단을 넣고 빼기를 네 번까지 되풀이한다.
// 렌더러가 없으면 항목을 차례로만 놓고 알린다. 렌더러는 한글과 줄 폭이 조금 달라 마지막 확인은 한글에서 한다.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { apply } = require('./rewrite');

const norm = s => s.replace(/[\s\u00ad]/g, '').replace(/\u2610/g, '\u25a1'); // 보이지 않는 하이픈 빼기, rewrite.js는 ☐을 □로 쓴다

function parse(txt) {
  const rest = [], blocks = [];
  let cur = null;
  for (const line of txt.split(/\r?\n/)) {
    const h = line.match(/^@(\d+)-(\d+)\s+맞춤\s*$/);
    if (h) { cur = { a: +h[1], b: +h[2], items: [] }; blocks.push(cur); continue; }
    if (cur && line.trim() && !line.startsWith('@') && !line.startsWith('#')) {
      const m = line.match(/^(.*?)\s*=>\s*(.+)$/);
      if (!m) throw new Error('맞춤 줄은 "글 => 활동 줄 첫머리" 꼴입니다: ' + line);
      cur.items.push({ paras: m[1].split(' / '), anchor: m[2].trim(), row: 0 });
      continue;
    }
    if (cur && (!line.trim() || line.startsWith('@'))) cur = null;
    rest.push(line);
  }
  return { rest, blocks };
}

// 묶음을 rewrite.js 변경 줄로 편다
function expand(block) {
  const col = [];
  for (const it of block.items) { while (col.length < it.row) col.push(''); col.push(...it.paras); }
  const out = [];
  for (let id = block.a; id <= block.b; id++) out.push(`@${id} ${id - block.a < col.length ? col[id - block.a] : '(삭제)'}`);
  for (const t of col.slice(block.b - block.a + 1)) out.push(`@${block.b}+ ${t}`);
  return out;
}

// 쪽마다 줄 목록 → 문서 순서 하나로
function measure(file, dir) {
  const { render, lines } = require('./render');
  return render(file, dir, {}).then(r => {
    const pages = [];
    for (let i = 1; i <= r.pages; i++) {
      const L = lines(fs.readFileSync(path.join(dir, `p${String(i).padStart(2, '0')}.svg`), 'utf8'))
        .filter(l => !/^[-–]?\s*\d+\s*[-–]?$/.test(l.t.trim()));
      pages.push(L.map(l => ({ ...l, page: i - 1, n: norm(l.t) })));
    }
    return pages;
  });
}

function offsets(blocks, pages) {
  const all = pages.flat().sort((a, b) => a.page - b.page || a.y - b.y || a.x0 - b.x0);
  const idx = l => all.indexOf(l);
  const top = p => Math.min(...pages[p].map(l => l.y)), bottom = p => Math.max(...pages[p].map(l => l.y));
  const res = [];
  for (const blk of blocks) {
    let cs = 0, ca = 0;
    for (const it of blk.items) {
      const want = norm(it.paras.find(x => x.trim()) || ''), an = norm(it.anchor);
      const side = all.slice(cs).find(l => l.n && (l.n === want || (l.n.length >= 4 && want.startsWith(l.n))));
      const anc = all.slice(ca).find(l => l.n.length >= 2 && (l.n.startsWith(an) || (l.n.length >= 6 && an.startsWith(l.n))) && l !== side);
      if (!side || !anc) { res.push({ it, d: null, why: !side ? '옆 칸 글을 쪽 그림에서 못 찾음' : '활동 줄을 못 찾음' }); continue; }
      cs = idx(side) + 1; ca = idx(anc) + 1;
      const pitch = side.fs * 1.6;
      let rows;
      if (side.page === anc.page) rows = (anc.y - side.y) / pitch;
      else {
        const [p1, y1, p2, y2, sign] = side.page < anc.page ? [side.page, side.y, anc.page, anc.y, 1] : [anc.page, anc.y, side.page, side.y, -1];
        let r = (bottom(p1) - y1) / pitch + 1 + (y2 - top(p2)) / pitch;
        for (let p = p1 + 1; p < p2; p++) r += (bottom(p) - top(p)) / pitch + 1;
        rows = sign * r;
      }
      res.push({ it, d: Math.round(rows) });
    }
  }
  return res;
}

async function align(base, changesTxt, out, { keep } = {}) {
  const { rest, blocks } = parse(changesTxt);
  const build = () => {
    for (const b of blocks) { let end = 0; for (const it of b.items) { it.row = Math.max(it.row, end); end = it.row + it.paras.length; } }
    return apply(base, [...rest, ...blocks.flatMap(expand)].join('\n'), out);
  };
  let r = build();
  if (!blocks.length) return { ...r, rounds: 0, report: [] };
  const dir = keep || fs.mkdtempSync(path.join(os.tmpdir(), 'align-'));
  let report = [], rounds = 0;
  try {
    for (; rounds < 4; rounds++) {
      report = offsets(blocks, await measure(out, dir));
      const moves = report.filter(x => x.d);
      if (!moves.length) break;
      for (const x of moves) x.it.row = Math.max(0, x.it.row + x.d);
      r = build();
    }
    report = offsets(blocks, await measure(out, dir));
  } catch (e) {
    report = [{ it: { paras: ['(전체)'] }, d: null, why: '쪽 그림을 못 만들어 차례로만 놓음: ' + e.message }];
  } finally { if (!keep) fs.rmSync(dir, { recursive: true, force: true }); }
  return { ...r, rounds, report };
}

if (require.main === module) {
  const a = process.argv.slice(2), ki = a.indexOf('--keep'), keep = ki >= 0 ? a[ki + 1] : null;
  const [base, ch, out] = a.filter((x, i) => !x.startsWith('--') && (ki < 0 || i !== ki + 1));
  if (!base || !ch || !out) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 14).join('\n')); process.exit(2); }
  align(base, fs.readFileSync(ch, 'utf8'), out, { keep }).then(r => {
    console.log(`작성 완료: ${out} (문단 ${r.changed}곳 바꿈, 높이 맞춤 ${r.rounds}번 되풀이)`);
    r.warnings.forEach(w => console.log('  주의:', w));
    const bad = r.report.filter(x => x.d !== 0);
    console.log(bad.length ? '■ 남은 어긋남\n' + bad.map(x => `  - ${x.it.paras.join(' / ')}: ${x.d == null ? x.why : `${x.d > 0 ? '아래로' : '위로'} ${Math.abs(x.d)}줄`}`).join('\n')
      : `■ 맞춤 항목 ${r.report.length}개 모두 활동 줄과 같은 높이`);
  }).catch(e => { console.error('오류:', e.message); process.exitCode = 1; });
}
module.exports = { align, parse, expand };
