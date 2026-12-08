#!/usr/bin/env node
// 제출 파일 이름: 받은 공문(또는 붙임 양식)의 이름 뒤에 우리 학교 이름을 붙인다.
//   '붙임1. 독서교육 운영 실태 조사 양식.xlsx' + 새솔초등학교 → '붙임1. 독서교육 운영 실태 조사(새솔초).xlsx'
//   '실태조사_학교명.hwpx' → '실태조사_새솔초.hwpx' (이름 속 '학교명', '○○초', '(학교)' 자리는 학교 이름으로 바꿈)
//
//   node naming.js "<공문 제목이나 붙임 파일 이름>" [--school 새솔초등학교] [--ext .hwpx]
//
// 학교 이름은 --school, 없으면 작업함의 학교정보.md('학교 줄임:'이 있으면 그것, 없으면 '학교:'를 줄여 씀).
// 학교정보.md에 '파일 이름: 뒤에 괄호'(기본) / '파일 이름: 뒤에 밑줄' / '파일 이름: 앞에 괄호'로 붙이는 꼴을 고른다.
'use strict';
const fs = require('fs');
const path = require('path');

// 새솔초등학교 → 새솔초, 한빛중학교 → 한빛중, ○○고등학교 → ○○고
const shortSchool = s => String(s || '').replace(/\s+/g, '').replace(/초등학교$/, '초').replace(/중학교$/, '중').replace(/고등학교$/, '고').replace(/특수학교$/, '학교');
function schoolOf(desk) {
  const info = {};
  try {
    const d = desk || JSON.parse(fs.readFileSync(require('./home').CONF, 'utf8')).desk;
    for (const l of fs.readFileSync(path.join(d, '학교정보.md'), 'utf8').split('\n')) { const m = l.match(/^([^#:\n]{1,12}):\s*(.+)$/); if (m && m[2].trim()) info[m[1].trim()] = m[2].trim(); }
  } catch { /* 작업함 없음 */ }
  return { full: info['학교'] || '', short: info['학교 줄임'] || shortSchool(info['학교']), style: info['파일 이름'] || '' };
}
const PLACE = /(\(\s*)?(학교\s*명|학교\s*이름|○+\s*(초등학교|중학교|고등학교|초|중|고|학교)|기관\s*명)(\s*\))?/g;

function submitName(name, opt = {}) {
  const ext = opt.ext || path.extname(name);
  let base = path.basename(name, path.extname(name)).replace(/\s+/g, ' ').trim();
  const sc = opt.school ? { full: opt.school, short: opt.short || shortSchool(opt.school), style: opt.style || '' } : schoolOf(opt.desk);
  const school = sc.short || sc.full;
  if (!school) return { name: base + ext, warn: '학교 이름을 몰라 붙이지 않음(학교정보.md의 학교: 칸을 채우면 붙임)' };
  // 양식 꼬리말은 뗀다: '… 양식', '(양식)', '서식', '[서식]'
  const stripped = base.replace(/\s*[([]?\s*(제출\s*)?(양식|서식)\s*[)\]]?\s*$/, '').replace(/\s*[-_]\s*$/, '').trim();
  if (stripped) base = stripped;                     // 이름이 '양식'뿐이면 그대로
  if (sc.full && base.replace(/\s/g, '').includes(sc.full.replace(/\s/g, ''))) return { name: base + ext };
  if (base.includes(school)) return { name: base + ext };
  if (PLACE.test(base)) { PLACE.lastIndex = 0; return { name: base.replace(PLACE, (m, a, b, c, d) => (a && d ? `(${school})` : school)) + ext }; }
  const style = sc.style;
  const out = /밑줄/.test(style) ? `${base}_${school}` : /앞/.test(style) ? `(${school}) ${base}` : `${base}(${school})`;
  return { name: out.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() + ext };
}

module.exports = { submitName, shortSchool, schoolOf };

if (require.main === module) {
  const a = process.argv.slice(2);
  const take = k => { const i = a.indexOf(k); if (i < 0) return undefined; const v = a[i + 1]; a.splice(i, 2); return v; };
  const school = take('--school'), ext = take('--ext'), desk = take('--desk');
  if (!a[0]) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 11).join('\n')); process.exit(2); }
  const r = submitName(a[0], { school, ext, desk });
  console.log(r.name);
  if (r.warn) console.error('주의: ' + r.warn);
}
