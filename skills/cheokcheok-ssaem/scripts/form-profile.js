#!/usr/bin/env node
// 샘플 형식 분석: 학교 문서 샘플에서 '모양과 짜임'만 뽑아 md로 (Node 18+). samples.js가 부르고, 혼자도 돈다.
//
//   node form-profile.js <샘플 파일> [더 많은 샘플…] [--kind 기안문] [-o 형식.md]
//
// 뽑는 것(사실·이름·숫자는 뽑지 않는다, 예시 줄의 숫자는 ○로 가린다):
//   쪽 크기·여백, 본문·제목 글꼴과 크기·줄 간격(.hwpx), 번호 차례(1. 가. 1) / □ ○ -), 날짜 표기,
//   두문·결문 차례(수신·제목·붙임·끝.·발신명의·기안자·시행·공개 구분), 첫 문장·끝맺음, 표(행×열, 머리 칸),
//   회신란(가정통신문), 여러 샘플에 늘 나오는 문구.
'use strict';
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------- 글자로 알아보기 (모든 파일)
const MARKS = [
  ['Ⅰ.', /^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]\s*[.．]/], ['1.', /^\d{1,2}\s*[.．](\s|$)/], ['가.', /^[가-하]\s*[.．](\s|$)/],
  ['1)', /^\d{1,2}\)\s?/], ['가)', /^[가-하]\)\s?/], ['(1)', /^\(\d{1,2}\)/], ['(가)', /^\([가-하]\)/], ['①', /^[①-⑳]/],
  ['□', /^[□■]/], ['○', /^[○◦](\s|$)/], ['-', /^[-–]\s/], ['·', /^[·•ㆍ]\s?/], ['※', /^※/],
];
const LABELS = [
  ['수신', /^수\s*신(\s|[:：]|$)/], ['경유', /^\(?\s*경\s*유\s*\)?/], ['제목', /^제\s*목(\s|[:：])/], ['붙임', /^붙\s*임/],
  ['끝.', /끝\s*\.\s*$/], ['발신명의', /^[가-힣○\s]{2,20}(학교|교육지원청|교육청)장\s*$/],
  ['결재란', /(기안자|검토자|결재권자|협조자|교\s*감|교\s*장|전결)/], ['시행·접수', /^(시\s*행|접\s*수)\s/],
  ['우·주소', /^(우\s*\d|우\s|주\s*소)/], ['전화·전송', /(전\s*화|전\s*송)\s*[\d(○]/], ['공개 구분', /(공개|비공개|부분공개)\s*$|^\/?\s*(공개|비공개)/],
];
// 글자 사이를 띄운 발신명의(새 솔 초 등 학 교 장)는 붙여서 본다
const unspace = s => String(s).replace(/(?:[가-힣] ){2,}[가-힣]/g, m => m.replace(/ /g, ''));
const mask = s => unspace(s)
  .replace(/\d/g, '○')
  .replace(/((?:기안자|검토자|결재권자|협조자|교사|교감|교장|부장|주무관|담당)\s*[:：]?\s*)[가-힣]{2,4}/g, '$1○○○')
  .replace(/[가-힣]{2,10}?(초등학교|중학교|고등학교|교육지원청|교육청)/g, '○○$1')
  .replace(/\s+/g, ' ').trim();
const norm = s => mask(String(s).replace(/20\d\d\s*(학년도|년)?/g, '')).replace(/○+/g, '○');
const DATE = /(20\d\d)\s*([.．])(\s*)(\d{1,2})\s*[.．]\s*(\d{1,2})\s*([.．])?\s*(\(\s*[일월화수목금토]\s*\))?/;

function textFeatures(lines) {
  const t = lines.map(l => unspace(String(l).replace(/^[\s\t]+/, ''))).filter(Boolean);
  // 번호 차례: 처음 나온 차례대로
  const marks = new Map();
  t.forEach((l, i) => { for (const [k, re] of MARKS) if (re.test(l)) { if (!marks.has(k)) marks.set(k, { first: i, n: 0 }); marks.get(k).n++; break; } });
  const order = [...marks.entries()].filter(([, v]) => v.n >= 1).sort((a, b) => a[1].first - b[1].first).map(([k, v]) => `${k}(${v.n})`);
  // 날짜 표기
  let date = null;
  for (const l of t) { const m = l.match(DATE); if (m) { date = `YYYY.${m[3] ? ' ' : ''}M. D.${m[6] ? '' : '(끝 점 없음)'}${m[7] ? '(요일)' : ''}`.replace('.(끝 점 없음)', ' (끝 점 없음)'); break; } }
  // 두문·결문
  const labels = [];
  t.forEach((l, i) => { for (const [k, re] of LABELS) if (re.test(l) && !labels.some(x => x.k === k)) { labels.push({ k, i, ex: mask(l).slice(0, 50) }); break; } });
  labels.sort((a, b) => a.i - b.i);
  const subj = t.findIndex(l => /^제\s*목(\s|[:：])/.test(l));
  const firstBody = subj >= 0 ? t.slice(subj + 1).find(l => l.length > 8 && !/^(수\s*신|\(?경\s*유)/.test(l)) : t.find(l => /(학부모님|보호자님|안녕하십니까|안녕하세요)/.test(l));
  const greet = t.find(l => /(학부모님|보호자님|안녕하십니까|안녕하세요|가정에)/.test(l));
  const close = [...t].reverse().find(l => /(감사합니다|바랍니다|부탁드립니다|드립니다)\.?\s*$/.test(l) && l.length < 80);
  const reply = t.find(l => /(회\s*신\s*서|회신란|절\s*취|✂|자르는\s*선|-{4,}|…{3,})/.test(l));
  const fixed = t.filter(l => l.length >= 4 && l.length <= 60).map(norm);
  return { marks: order, date, labels, firstBody: firstBody ? mask(firstBody).slice(0, 70) : null, greet: greet ? mask(greet).slice(0, 70) : null,
    close: close ? mask(close).slice(0, 60) : null, reply: reply ? mask(reply).slice(0, 40) : null, fixed: [...new Set(fixed)] };
}

// ---------------------------------------------------------------- 한글 모양 (.hwpx)
const mm = v => Math.round((+v / 7200) * 25.4);
function hwpxFeatures(file) {
  const { readZip } = require('./hwpx-zip');
  const { analyse } = require('./rewrite');
  const z = readZip(file);
  const get = n => (z.find(e => e.name === n) || { data: Buffer.from('') }).data.toString('utf8');
  const head = get('Contents/header.xml'), sec = get('Contents/section0.xml');
  const faces = {};
  const ff = head.match(/<hh:fontface lang="HANGUL"[\s\S]*?<\/hh:fontface>/);
  if (ff) for (const m of ff[0].matchAll(/<hh:font id="(\d+)" face="([^"]+)"/g)) faces[m[1]] = m[2];
  const chars = {};
  for (const m of head.matchAll(/<hh:charPr id="(\d+)" height="(\d+)"[^>]*>([\s\S]*?)<\/hh:charPr>/g)) {
    const f = (m[3].match(/<hh:fontRef hangul="(\d+)"/) || [])[1];
    chars[m[1]] = { size: +m[2] / 100, face: faces[f] || '?', bold: /<hh:bold\/>/.test(m[3]) };
  }
  const paraPr = {};
  for (const m of head.matchAll(/<hh:paraPr id="(\d+)"[^>]*>([\s\S]*?)<\/hh:paraPr>/g)) {
    const ls = m[2].match(/<hh:lineSpacing type="(\w+)" value="(\d+)"/);
    const al = m[2].match(/<hh:align horizontal="(\w+)"/);
    paraPr[m[1]] = { line: ls ? (ls[1] === 'PERCENT' ? `${ls[2]}%` : `${ls[2]}`) : null, align: al ? al[1] : null };
  }
  // 글자 수로 무게: 본문(가장 많이 쓴 글자 모양), 제목(앞쪽에서 가장 큰 글자)
  const use = {}, lineUse = {};
  const paras = [...sec.matchAll(/<hp:p [^>]*paraPrIDRef="(\d+)"[^>]*>([\s\S]*?)<\/hp:p>/g)];
  let title = null;
  paras.forEach((p, i) => {
    let len = 0;
    for (const r of p[2].matchAll(/<hp:run charPrIDRef="(\d+)"[^>]*>([\s\S]*?)<\/hp:run>/g)) {
      const txt = [...r[2].matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map(x => x[1]).join('');
      if (!txt.trim()) continue;
      len += txt.length;
      use[r[1]] = (use[r[1]] || 0) + txt.length;
      const c = chars[r[1]];
      if (i < 15 && c && txt.trim().length >= 4 && (!title || c.size > title.size)) title = { ...c, text: txt.trim() };
    }
    if (len) lineUse[p[1]] = (lineUse[p[1]] || 0) + len;
  });
  const top = o => Object.entries(o).sort((a, b) => b[1] - a[1])[0];
  const bodyC = top(use) ? chars[top(use)[0]] : null;
  const bodyP = top(lineUse) ? paraPr[top(lineUse)[0]] : null;
  const pg = sec.match(/<hp:pagePr[^>]*width="(\d+)" height="(\d+)"[^>]*>\s*<hp:margin header="(\d+)" footer="(\d+)" gutter="\d+" left="(\d+)" right="(\d+)" top="(\d+)" bottom="(\d+)"/);
  const page = pg ? { size: `${mm(pg[1])}×${mm(pg[2])}mm${Math.abs(mm(pg[1]) - 210) <= 1 && Math.abs(mm(pg[2]) - 297) <= 1 ? '(A4)' : ''}`,
    margin: `위 ${mm(pg[7])}·아래 ${mm(pg[8])}·왼 ${mm(pg[5])}·오른 ${mm(pg[6])}mm, 머리말 ${mm(pg[3])}·꼬리말 ${mm(pg[4])}mm` } : null;
  // 표: 맨 바깥 표마다 행×열과 첫 행 글
  const ap = analyse(sec);
  const tables = [];
  for (const m of sec.matchAll(/<hp:tbl [^>]*rowCnt="(\d+)" colCnt="(\d+)"/g)) tables.push({ rows: +m[1], cols: +m[2] });
  const tops = {};
  for (const p of ap) { const t = p.where.match(/^표(\d+) r0c(\d+)$/); if (t && p.text.trim()) (tops[t[1]] = tops[t[1]] || []).push(mask(p.text).slice(0, 14)); }
  const tableRows = Object.entries(tops).map(([n, cells]) => `표${n}: ${[...new Set(cells)].slice(0, 6).join(' | ')}`);
  return { page, body: bodyC && { face: bodyC.face, size: bodyC.size, line: bodyP && bodyP.line, align: bodyP && bodyP.align },
    title: title && { face: title.face, size: title.size, bold: title.bold }, tables: tables.length, tableRows, lines: ap.map(p => p.text) };
}

// ---------------------------------------------------------------- 하나 / 여럿
function profile(file) {
  const ext = path.extname(file).toLowerCase();
  let hw = null, lines;
  if (ext === '.hwpx') { hw = hwpxFeatures(file); lines = hw.lines; delete hw.lines; }
  else lines = require('./inbox').textOf(file);
  return { ...(hw || {}), ...textFeatures(lines) };
}
const most = arr => { const c = {}; arr.filter(Boolean).forEach(x => { c[x] = (c[x] || 0) + 1; }); const e = Object.entries(c).sort((a, b) => b[1] - a[1])[0]; return e ? { v: e[0], n: e[1] } : null; };
const fontStr = f => f && `${f.face} ${f.size}pt${f.bold ? ' 굵게' : ''}${f.line ? `, 줄 간격 ${f.line}` : ''}${f.align && f.align !== 'JUSTIFY' ? `, ${({ CENTER: '가운데', LEFT: '왼쪽', RIGHT: '오른쪽' })[f.align] || f.align} 정렬` : ''}`;

// 같은 종류 샘플들의 형식.md
function toMarkdown(kind, items) {
  const n = items.length;
  const P = items.map(i => i.profile).filter(Boolean);
  const md = [`# ${kind} 형식`, '', `샘플 ${n}개에서 뽑은 **모양과 짜임**입니다. 새 ${kind}${/[가-힣]/.test(kind.slice(-1)) && (kind.slice(-1).charCodeAt(0) - 0xac00) % 28 ? '을' : '를'} 만들 때 이 파일을 먼저 읽고 따릅니다(샘플을 다시 열지 않아도 됨). 샘플의 사실(이름·숫자·날짜)은 뽑지 않았습니다. 예시 줄의 숫자는 ○로 가렸습니다.`, '',
    '## 공통 (여러 샘플에서 가장 많은 것)', ''];
  const line = (k, v) => v && md.push(`- **${k}**: ${v}`);
  const cnt = m => (m ? `${m.v}${n > 1 ? ` (${m.n}/${P.length})` : ''}` : null);
  line('쪽', cnt(most(P.map(p => p.page && `${p.page.size}, 여백 ${p.page.margin}`))));
  line('본문 글꼴', cnt(most(P.map(p => fontStr(p.body)))));
  line('제목 글꼴', cnt(most(P.map(p => fontStr(p.title)))));
  line('번호 차례', cnt(most(P.map(p => p.marks.map(x => x.replace(/\(\d+\)$/, '')).slice(0, 5).join(' → ')).filter(Boolean))));
  line('날짜 표기', cnt(most(P.map(p => p.date))));
  line('두문·결문 차례', cnt(most(P.map(p => p.labels.map(l => l.k).join(' → ')).filter(Boolean))));
  if (kind === '가정통신문') { line('인사', cnt(most(P.map(p => p.greet)))); line('회신란', cnt(most(P.map(p => p.reply))) || '없음'); }
  line('첫 문장', cnt(most(P.map(p => p.firstBody))));
  line('끝맺음', cnt(most(P.map(p => p.close))));
  if (P.length >= 2) {
    const c = {};
    P.forEach(p => p.fixed.forEach(f => { c[f] = (c[f] || 0) + 1; }));
    const common = Object.entries(c).filter(([, k]) => k >= 2).sort((a, b) => b[1] - a[1]).slice(0, 15);
    md.push('', '### 늘 쓰는 문구 (샘플 2개 이상에 나옴)', '', ...(common.length ? common.map(([f, k]) => `- \`${f}\` (${k}/${P.length})`) : ['- 없음']));
  } else md.push('', '_샘플이 2개 이상이면 여러 샘플에 늘 나오는 문구도 찾습니다._');
  md.push('', '## 샘플별', '');
  for (const it of items) {
    const p = it.profile;
    md.push(`### ${it.file}`, '', `- 제목: ${it.title}${it.year ? ` (${it.year})` : ''}`);
    if (!p) { md.push(`- 읽지 못함${it.error ? `: ${it.error}` : ''}`, ''); continue; }
    if (p.page) md.push(`- 쪽: ${p.page.size}, 여백 ${p.page.margin}`);
    if (p.body) md.push(`- 본문: ${fontStr(p.body)} / 제목: ${fontStr(p.title) || '-'}`);
    if (p.marks.length) md.push(`- 번호: ${p.marks.join(' → ')}`);
    if (p.date) md.push(`- 날짜: ${p.date}`);
    if (p.labels.length) md.push(`- 두문·결문: ${p.labels.map(l => l.k).join(' → ')}`, ...p.labels.filter(l => ['수신', '붙임', '발신명의', '공개 구분'].includes(l.k)).map(l => `  - ${l.k}: \`${l.ex}\``));
    if (p.firstBody) md.push(`- 첫 문장: \`${p.firstBody}\``);
    if (p.reply) md.push(`- 회신란: \`${p.reply}\``);
    if (p.tables) md.push(`- 표 ${p.tables}개${p.tableRows && p.tableRows.length ? ':' : ''}`, ...(p.tableRows || []).slice(0, 6).map(r => `  - ${r}`));
    md.push('');
  }
  md.push('## 쓰는 법', '', '- 새 문서는 위 **공통**의 번호 차례·날짜 표기·두문·결문 차례·늘 쓰는 문구를 그대로 따른다. 내용과 사실은 새로 쓴다(모르면 ○).',
    '- 글꼴·여백·표 모양은 바탕 사본(.hwpx)이 지킨다. 바탕 없이 새로 짤 때(make-doc.js)는 본문 글꼴·크기·번호 차례를 이 표에 맞춘다.',
    '- 샘플끼리 다르면(괄호 속 수가 작으면) 가장 최근 해의 샘플을 따르고, 갈리는 곳은 선생님께 한 번 묻는다.');
  return md.join('\n') + '\n';
}

module.exports = { profile, toMarkdown, textFeatures, hwpxFeatures, mask };

if (require.main === module) {
  const a = process.argv.slice(2);
  const val = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const kind = val('--kind') || '문서', out = val('-o');
  const files = a.filter((x, i) => !x.startsWith('-') && !['--kind', '-o'].includes(a[i - 1]));
  if (!files.length) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 10).join('\n')); process.exit(2); }
  const items = files.map(f => { try { return { file: path.basename(f), title: path.basename(f, path.extname(f)), profile: profile(f) }; } catch (e) { return { file: path.basename(f), title: '', error: e.message }; } });
  const md = toMarkdown(kind, items);
  if (out) { fs.writeFileSync(out, md); console.log(`→ ${out}`); } else process.stdout.write(md);
}
