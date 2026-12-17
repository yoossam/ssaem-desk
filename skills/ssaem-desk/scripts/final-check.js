#!/usr/bin/env node
// 다 만든 한글 파일(.hwpx)을 내보내기 전에: 남은 작년 글·자리표시, 틀린 요일, 되풀이된 문단을 찾는다 (Node 18+). 파일은 고치지 않는다.
//
//   node final-check.js <결과.hwpx> [--old 2026] [--forbid "옛 학교,옛 담당자"] [--placeholder "제 목,기관명"]
//
// 고칠 것: 파일 짜임, 요일이 날짜와 다름, 자리표시 글, --forbid 낱말  → 있으면 종료 코드 1
// 확인할 것: --old 해가 든 문단, 전화번호, 되풀이된 긴 문단, 채울 ○       → 맞는 것일 수 있으니 선생님께 알리거나 눈으로 본다
'use strict';
const fs = require('fs');
const { readZip } = require('./hwpx-zip');
const PLACE = ['보고서 양식(제목)', '내용을 입력', '내용을 적', '이곳에 입력', '여기에 입력', '제목을 입력', '세부내용을'];
const WD = '일월화수목금토';

function wrongWeekday(text) {   // 해가 적힌 날짜만 본다. '2027. 3. 2.(화)~12. 31.(금)'의 뒤 날짜는 앞 날짜의 해로
  const out = []; let y = null, lm = 0;
  for (const m of String(text).matchAll(/(?<![\d.])(?:(20\d\d)\s*[.년]\s*)?(\d{1,2})\s*[.월]\s*(\d{1,2})\s*[.일]?\s*\(\s*([월화수목금토일])\s*\)/g)) {
    if (m[1]) y = +m[1]; else if (y && +m[2] < lm) y++;
    lm = +m[2];
    if (!y) continue;
    const t = new Date(Date.UTC(y, m[2] - 1, +m[3]));
    if (t.getUTCMonth() !== m[2] - 1 || t.getUTCDate() !== +m[3]) out.push(`${m[0].trim()}: 없는 날짜`);
    else if (WD[t.getUTCDay()] !== m[4]) out.push(`${m[0].trim()}: ${y}년이면 (${WD[t.getUTCDay()]})`);
  }
  return out;
}
function xmlProblem(s) {
  const st = [];
  for (const m of s.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, '').matchAll(/<(\/?)([\w:.-]+)(?:\s[^<>]*?)?(\/?)>/g)) {
    if (m[1]) { if (st.pop() !== m[2]) return `</${m[2]}> 짝이 안 맞음`; } else if (!m[3]) st.push(m[2]);
  }
  return st.length ? `<${st.pop()}>가 닫히지 않음` : null;
}
function check(file, { old, forbid = [], placeholder = [] } = {}) {
  const fix = [], look = [];
  const es = readZip(file);
  if (!es.length || es[0].name !== 'mimetype' || !es[0].stored) fix.push('파일 짜임: mimetype이 첫 항목(압축 안 함)이 아님 → 한글이 열지 못할 수 있음');
  for (const e of es) if (/\.(xml|hpf)$/.test(e.name)) { const p = xmlProblem(e.data.toString('utf8')); if (p) fix.push(`파일 짜임: ${e.name} ${p}`); }
  const secs = es.filter(e => /^Contents\/section\d+\.xml$/.test(e.name)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  if (!secs.length) { fix.push('파일 짜임: 본문(section)이 없음'); return { fix, look }; }
  const { analyse } = require('./rewrite');
  const paras = secs.flatMap((e, i) => analyse(e.data.toString('utf8')).map(p => ({ at: (secs.length > 1 ? `구역${i + 1} ` : '') + '@' + p.id, text: p.text.replace(/\s+/g, ' ').trim() }))).filter(p => p.text);
  const cut = t => (t.length > 60 ? t.slice(0, 60) + '…' : t);
  const seen = new Map();
  let blanks = 0;
  for (const p of paras) {
    wrongWeekday(p.text).forEach(w => fix.push(`요일 ${p.at} ${w}`));
    [...PLACE, ...placeholder].filter(w => p.text.includes(w)).forEach(w => fix.push(`자리표시 '${w}' ${p.at} ${cut(p.text)}`));
    forbid.filter(w => p.text.includes(w)).forEach(w => fix.push(`남은 옛 낱말 '${w}' ${p.at} ${cut(p.text)}`));
    if (old && new RegExp(`(?<!\\d)${old}(?!\\d)`).test(p.text)) look.push(`${old}이 남음 ${p.at} ${cut(p.text)}`);
    for (const m of p.text.matchAll(/0\d{1,2}[-)]\s?\d{3,4}-\d{4}/g)) look.push(`전화번호 ${p.at} ${m[0]}`);
    if (p.text.length >= 25) seen.set(p.text, [...(seen.get(p.text) || []), p.at]);
    if (/○/.test(p.text.replace(/^○\s/, ''))) blanks++;
  }
  for (const [t, at] of seen) if (at.length > 1) look.push(`같은 문단 ${at.length}번 ${at.join(', ')} ${cut(t)}`);
  if (blanks) look.push(`채울 ○가 든 문단 ${blanks}개`);
  return { fix, look };
}

if (require.main === module) {
  const a = process.argv.slice(2), opt = {};
  for (const k of ['old', 'forbid', 'placeholder']) { const i = a.indexOf('--' + k); if (i >= 0) { opt[k] = k === 'old' ? a[i + 1] : String(a[i + 1] || '').split(',').map(s => s.trim()).filter(Boolean); a.splice(i, 2); } }
  if (!a[0] || !fs.existsSync(a[0])) { console.error('쓰는 법: node final-check.js <결과.hwpx> [--old 2026] [--forbid "낱말,낱말"] [--placeholder "글,글"]'); process.exit(1); }
  const { fix, look } = check(a[0], opt);
  console.log(fix.length ? `고칠 것 ${fix.length}곳:\n  ` + fix.join('\n  ') : '고칠 것 없음');
  if (look.length) console.log(`확인할 것 ${look.length}곳(맞으면 그대로):\n  ` + look.join('\n  '));
  process.exit(fix.length ? 1 : 0);
}
module.exports = { check, wrongWeekday, xmlProblem };
