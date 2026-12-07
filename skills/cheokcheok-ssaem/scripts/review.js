#!/usr/bin/env node
// 다 쓴 지도안을 내보내기 전에 한 번 더 검사하고, 선생님께 알릴 것을 정리한다. (① 칸 채우기, ② 바꿔 쓰기 모두)
//
//   node review.js <out.hwpx> [base.hwpx] [--pages <쪽그림폴더>]
//
// --pages: 쪽 그림(PNG)을 만들고 꼬리 줄을 찾는다(render.js, 준비는 setup-renderer.js). base를 주면 원본에도 있던 꼬리 줄은 뺀다.
//
// 고쳐야 할 것 (있으면 종료 코드 1):
//   - 파일 구조: XML 짝, mimetype 첫 항목
//   - 성취기준: [코드]가 references/standards에 있는지, 코드 뒤 문장이 원문과 글자 그대로인지
//   - 시간: 단계별 (n′) 합이 표지의 (40분)과 같은지
// 확인할 것:
//   - 남은 원본 글 (base를 주면): 글을 바꾼 칸 안에서 바꾸지 않고 남은 원본 문단
//   - 새로 생긴 눌린 문단 (base를 주면 원본에도 있던 것은 뺌)
//   - 꼬리 줄 (--pages): 한두 글자만 다음 줄로 넘어간 줄. 쪽 번호와 함께
// 채울 것: ○ 자리 (날짜·학생 수처럼 알 수 없어 비운 곳)
// 자동 점수: 위 결과로 35점 (references/평가표.md). 판단 점수 65점은 Claude가 매긴다
'use strict';
const fs = require('fs');
const path = require('path');
const { readZip } = require('./hwpx-zip');
const { analyse } = require('./rewrite');
const { check } = require('./lesson-plan');

const STD_DIR = path.join(__dirname, '..', 'references', 'standards');
const CODE = /\[(\d)([가-힣]{1,2})(\d{2})-(\d{2})\]/g;
const norm = s => s.replace(/✱/g, '').replace(/\s+/g, ' ').trim();

// code -> every sentence written after that code in the references (the statement itself is one of them)
function loadStandards() {
  const idx = new Map();
  for (const f of fs.readdirSync(STD_DIR).filter(f => f.endsWith('.md') && f !== 'README.md')) {
    for (const line of fs.readFileSync(path.join(STD_DIR, f), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^- (\[\d[가-힣]{1,2}\d{2}-\d{2}\])\s*(.*)$/);
      if (!m) continue;
      if (!idx.has(m[1])) idx.set(m[1], []);
      idx.get(m[1]).push(norm(m[2]));
    }
  }
  return idx;
}
const paras = file => analyse(readZip(file).find(e => e.name === 'Contents/section0.xml').data.toString('utf8'));
const short = (s, n = 40) => (s.length > n ? s.slice(0, n) + '…' : s);

function review(file, base) {
  const fix = [], look = [], fill = [];
  const ps = paras(file);

  // 1. structure (+ cramped lines that the original did not have)
  const baseCheck = base ? new Set(check(base)) : new Set();
  for (const pr of check(file)) {
    if (baseCheck.has(pr)) continue;
    // ② leaves changed paragraphs without line info, so any cramped paragraph is the original's own
    if (base && pr.startsWith('한 줄에 눌린')) continue;
    (pr.startsWith('한 줄에 눌린') ? look : fix).push(pr);
  }

  // 2. standards, verbatim
  const std = loadStandards();
  for (const p of ps) {
    const t = p.text.replace(/[☐☑]/g, '');
    for (const m of t.matchAll(CODE)) {
      const code = m[0], refs = std.get(code);
      if (!refs) { fix.push(`없는 성취기준 코드 ${code} (@${p.id} ${p.where})`); continue; }
      // a statement: the code opens the paragraph (after bullets) and a sentence follows it
      const before = t.slice(0, m.index).replace(/[\s•·◦\-–*]/g, '');
      if (before) continue; // the code is only mentioned inside prose
      const next = t.slice(m.index + code.length).search(CODE);
      const sentence = norm(next < 0 ? t.slice(m.index + code.length) : t.slice(m.index + code.length, m.index + code.length + next));
      if (sentence.length < 5) continue;
      if (!refs.includes(sentence)) {
        const want = refs[0];
        let i = 0; while (i < want.length && want[i] === sentence[i]) i++;
        fix.push(`성취기준 ${code} 문장이 원문과 다름 (@${p.id} ${p.where})\n      원문: ${want}\n      지금: ${sentence}\n      ${i + 1}번째 글자부터 다름`);
      }
    }
  }

  // 3. time: (n′) per stage vs (40분) on the cover
  const total = ps.map(p => p.text.match(/\((\d{2,3})\s*분\)/)).find(Boolean);
  const stages = ps.map(p => p.text.match(/^\s*\((\d{1,2})\s*[′'‘’`]\s*\)\s*$/)).filter(Boolean).map(m => +m[1]);
  if (total && stages.length >= 2) {
    const sum = stages.reduce((a, b) => a + b, 0);
    if (sum !== +total[1]) fix.push(`단계 시간 합 ${stages.join('+')}=${sum}분, 표지는 ${total[1]}분`);
  }

  // 4. original text left behind in cells whose text was changed
  if (base) {
    const old = new Set(paras(base).map(p => norm(p.text)).filter(Boolean));
    const changedCells = new Set(ps.filter(p => norm(p.text) && !old.has(norm(p.text))).map(p => p.where));
    for (const p of ps) {
      const t = norm(p.text);
      if (!t || !old.has(t) || !changedCells.has(p.where) || p.where === '본문' || p.where === '도형') continue;
      if (/^[☐☑]/.test(t) || t.length < 8) continue; // checkboxes and short labels
      look.push(`그대로 남은 원본 글 @${p.id} [${p.where}] ${short(t)}`);
    }
  }

  // 5. blanks to fill: ○ (or 000)
  for (const p of ps) if (/○|(?<!\d)000(?!\d)/.test(p.text)) fill.push(`@${p.id} [${p.where}] ${short(norm(p.text))}`);

  return { fix, look, fill };
}

// 자동 점수 35점 (references/평가표.md). 꼬리 줄을 보지 않았으면 30점 만점을 35점으로 환산한다.
function score(fix, look, { rendered }) {
  const n = (xs, re) => xs.filter(x => re.test(x)).length;
  const std = n(fix, /^(없는 성취기준 코드|성취기준 )/), time = n(fix, /^단계 시간 합/);
  const struct = fix.length - std - time;
  const rows = [
    ['파일 구조', struct ? 0 : 10, 10],
    ['성취기준 원문', Math.max(0, 10 - 5 * std), 10],
    ['시간 합', time ? 0 : 5, 5],
    ['남은 원본 글', Math.max(0, 5 - n(look, /^그대로 남은 원본 글/)), 5],
  ];
  if (rendered) rows.push(['꼬리 줄', Math.max(0, 5 - n(look, /^꼬리 줄/)), 5]);
  const got = rows.reduce((a, r) => a + r[1], 0), max = rows.reduce((a, r) => a + r[2], 0);
  return { total: Math.round(got * 35 / max), rows, scaled: max !== 35 };
}

// 쪽 그림 + 꼬리 줄. base가 있으면 원본에도 있던 꼬리 줄(같은 앞줄 끝·같은 꼬리)은 뺀다.
async function pages(file, base, dir) {
  const { render } = require('./render');
  const r = await render(file, dir, { png: true });
  let tails = r.tails;
  if (base) {
    const key = t => t.before + '/' + t.tail;
    const old = new Set((await render(base, path.join(dir, '원본'), {})).tails.map(key));
    tails = tails.filter(t => !old.has(key(t)));
  }
  return { n: r.pages, look: tails.map(t => `꼬리 줄 ${t.page}쪽: ${t.before} / ${t.tail}`) };
}

if (require.main === module) (async () => {
  const a = process.argv.slice(2), pi = a.indexOf('--pages'), dir = pi >= 0 ? a[pi + 1] : null;
  const [file, base] = a.filter((x, i) => !x.startsWith('--') && (pi < 0 || i !== pi + 1));
  if (!file) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 18).join('\n')); process.exit(2); }
  try {
    const { fix, look, fill } = review(file, base);
    let rendered = false;
    if (dir) {
      try {
        const pg = await pages(file, base, dir);
        look.push(...pg.look); rendered = true;
        console.log(`■ 쪽 그림: ${pg.n}쪽 → ${dir} (p01.png …, 렌더러 초벌이라 마지막 확인은 한글에서)`);
      } catch (e) { console.log('■ 쪽 그림: 건너뜀 (' + e.message + ')'); }
    }
    const show = (title, xs, none) => console.log(`■ ${title}${xs.length ? ` (${xs.length})\n  - ` + xs.join('\n  - ') : `: ${none}`}`);
    show('고쳐야 할 것', fix, '없음 (구조·성취기준 원문·시간 합 통과)');
    show('확인할 것', look, base ? '없음' : '원본(base)을 주면 남은 원본 글도 찾음');
    show('채울 것(○)', fill, '없음');
    const sc = score(fix, look, { rendered });
    console.log(`■ 자동 점수 ${sc.total}/35 (${sc.rows.map(r => `${r[0]} ${r[1]}/${r[2]}`).join(', ')}${sc.scaled ? ', 꼬리 줄은 --pages로 봄' : ''})`);
    console.log('  판단 점수 65점은 references/평가표.md로 Claude가 매긴다');
    if (fix.length) process.exitCode = 1;
  } catch (e) { console.error('오류:', e.message); process.exitCode = 1; }
})();
module.exports = { review, pages, score };
