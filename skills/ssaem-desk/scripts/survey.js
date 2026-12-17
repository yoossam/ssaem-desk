#!/usr/bin/env node
// 설문 응답(구글 폼·네이버 폼에서 받은 .csv/.xlsx) → 집계표와 결과 보고서 내용 md 초안 (Node 18+, 외부 패키지 없음)
//
//   node survey.js <응답.csv|xlsx> <작업폴더> [--title "2027 교육과정 만족도 조사"] [--sheet 시트] [--skip "문항,문항"] [--text]
//
// 만드는 것
//   설문집계.json     문항마다 유형·응답 수·보기별 수와 비율 (본문 수치를 다시 맞춰 볼 때 쓴다)
//   설문_내용.md      make-doc.js에 바로 넣을 결과 보고서 초안. 수치·그래프는 채우고 해석·계획은 ○로 둔다
//   서술형_응답.md    --text를 줄 때만. 이름·연락처가 섞일 수 있으니 선생님이 먼저 훑은 뒤에 쓴다
//
// 이름·학번·연락처·이메일 문항은 집계에서 빼고 값을 어디에도 적지 않는다. 서술형은 응답 수만 센다.
'use strict';
const fs = require('fs');
const path = require('path');

const PII = /(이름|성명|성함|학번|번호$|^번호|전화|휴대|연락처|e-?mail|이메일|메일 ?주소|전자우편|생년월일|생일|주소|계정|아이디|사용자 ?ID|\bID\b)/i;
const STAMP = /^(타임스탬프|timestamp|응답 ?(일시|시간)|제출 ?(일시|시간|날짜)|참여 ?(일시|시간)|등록 ?일시?)$/i;
const SCALES = [
  ['매우 그렇다', '그렇다', '보통이다', '그렇지 않다', '전혀 그렇지 않다'],
  ['매우 만족', '만족', '보통', '불만족', '매우 불만족'],
  ['매우 만족한다', '만족한다', '보통이다', '만족하지 않는다', '전혀 만족하지 않는다'],
  ['매우 필요', '필요', '보통', '불필요', '매우 불필요'],
  ['매우 필요하다', '필요하다', '보통이다', '필요하지 않다', '전혀 필요하지 않다'],
  ['매우 도움이 되었다', '도움이 되었다', '보통이다', '도움이 되지 않았다', '전혀 도움이 되지 않았다'],
];
const sq = s => String(s).replace(/[\s.]/g, '');

function decode(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); } catch { return new TextDecoder('euc-kr').decode(buf); }
}
function parseCsv(s) {
  const rows = []; let row = [], v = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += c; }
    else if (c === '"' && v === '') q = true;
    else if (c === ',') { row.push(v); v = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(v); rows.push(row); row = []; v = ''; }
    else v += c;
  }
  if (v !== '' || row.length) { row.push(v); rows.push(row); }
  return rows;
}
function readXlsx(file, sheet) {
  const { open, readSheet } = require('./xlsx');
  const book = open(file);
  const sh = sheet ? book.sheets.find(x => x.name === sheet) : book.sheets.find(x => !x.hidden);
  if (!sh) throw new Error(`시트를 찾지 못함: ${sheet || ''} (있는 시트: ${book.sheets.map(x => x.name).join(', ')})`);
  const rows = [];
  for (const { ref, val } of readSheet(book, sh).cells.values()) {
    const [, L, n] = ref.match(/^([A-Z]+)(\d+)$/);
    const c = [...L].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    (rows[n - 1] = rows[n - 1] || [])[c] = val;
  }
  return rows.map(r => Array.from(r || [], x => x ?? ''));
}
function toDate(v) {   // '2027. 11. 3 오후 2:10', '2027/11/03', 엑셀 날짜 번호
  const m = String(v).match(/(20\d\d)\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  if (m) return [+m[1], +m[2], +m[3]];
  const n = +v;
  if (n > 40000 && n < 60000) { const t = new Date(Math.round((Math.floor(n) - 25569) * 86400000)); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; }
  return null;
}
const fmtDate = ([y, m, d], short) => `${short ? '' : y + '. '}${m}. ${d}.(${'일월화수목금토'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
const pct = (n, t) => (t ? Math.round(n / t * 1000) / 10 : 0);

function tally(name, vals) {
  const a = vals.map(v => String(v ?? '').trim()).filter(Boolean);
  const n = a.length, q = { name, n };
  if (!n) return { ...q, type: '응답 없음' };
  const count = list => { const m = new Map(); list.forEach(x => m.set(x, (m.get(x) || 0) + 1)); return m; };
  const uniq = count(a);
  const opts = (m, order) => (order || [...m.keys()].sort((x, y) => m.get(y) - m.get(x))).map(k => ({ name: k, n: m.get(k) || 0, pct: pct(m.get(k) || 0, n) }));
  // 척도: 보기가 모두 알려진 다섯 단계 안에 있으면 단계 차례로
  for (const sc of SCALES) {
    const by = new Map(sc.map(x => [sq(x), x]));
    if ([...uniq.keys()].every(k => by.has(sq(k)))) {
      const m = count(a.map(x => by.get(sq(x))));
      const options = opts(m, sc);
      return { ...q, type: '척도', options, positive: pct(options[0].n + options[1].n, n) };
    }
  }
  if ([...uniq.keys()].every(k => /^([1-9]|10)$/.test(k)) && !/학년|학급|몇 ?반|반$|자녀 ?수|인원|횟수|몇 ?(명|번|회)/.test(name)) {
    const max = Math.max(...a.map(Number)) > 5 ? 10 : 5;
    return { ...q, type: '점수', max, mean: Math.round(a.reduce((x, v) => x + +v, 0) / n * 100) / 100, options: opts(uniq, Array.from({ length: max }, (_, i) => String(max - i))).map(o => ({ ...o, name: o.name + '점' })) };
  }
  // 여러 개 고르기: 구글 폼은 고른 보기를 ', '로 잇는다. 나누면 보기가 크게 줄고 되풀이될 때만 그렇게 본다
  const parts = a.map(x => [...new Set(x.split(/\s*[,;]\s+/).filter(Boolean))]);
  const pm = count(parts.flat());
  const multi = parts.filter(p => p.length > 1).length;
  if (multi >= Math.max(2, n * 0.1) && pm.size <= 12 && pm.size < uniq.size && [...pm.values()].filter(x => x >= 2).length >= pm.size * 0.6) return { ...q, type: '여러 개 고르기', options: opts(pm) };
  if (uniq.size <= 12 && (uniq.size <= n / 2 || [...uniq.keys()].every(k => /^(예|아니[오요]|네|있다|없다)$/.test(k)))) return { ...q, type: '하나 고르기', options: opts(uniq) };
  return { ...q, type: '서술형' };
}

function analyse(rows, skip = []) {
  rows = rows.filter(r => r && r.some(x => String(x).trim()));
  if (rows.length < 2) throw new Error('응답이 없음: 첫 줄은 문항, 둘째 줄부터 응답이어야 합니다');
  const head = rows[0].map(x => String(x).replace(/\s+/g, ' ').trim()), data = rows.slice(1);
  const out = { responses: data.length, period: null, excluded: [], questions: [], raw: [] };
  head.forEach((h, c) => {
    const vals = data.map(r => r[c]);
    if (!h) return;
    if (STAMP.test(h)) {
      const ds = vals.map(toDate).filter(Boolean).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
      if (ds.length) out.period = [ds[0], ds[ds.length - 1]];
      return;
    }
    const looksPii = vals.filter(v => /01\d[-. ]?\d{3,4}[-. ]?\d{4}|[^\s@]+@[^\s@]+\.\w+/.test(String(v ?? ''))).length >= Math.max(1, data.length * 0.3);
    if ((PII.test(h) && h.length <= 25) || looksPii) { out.excluded.push(h); return; }
    if (skip.some(s => h.includes(s))) { out.excluded.push(h); return; }
    const q = tally(h.replace(/^\d+[.)]\s*/, ''), vals);
    out.questions.push(q);
    if (q.type === '서술형') out.raw.push({ name: q.name, texts: vals.map(v => String(v ?? '').trim()).filter(Boolean) });
  });
  return out;
}

const p1 = x => x.toFixed(1);
const clean = s => String(s).replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ');
function report(r, title) {
  const L = [];
  const period = r.period ? (String(r.period[0]) === String(r.period[1]) ? fmtDate(r.period[0]) : `${fmtDate(r.period[0])}~${fmtDate(r.period[1], r.period[0][0] === r.period[1][0])}`) : '○';
  const closed = r.questions.filter(q => q.options), open = r.questions.filter(q => q.type === '서술형');
  L.push('---', '종류: 계획서', `제목: "${title.replace(/"/g, "'")} 결과 보고"`, '기관: ○○초등학교', '부서: ○', '날짜: ○', '---');
  const scales = closed.filter(q => q.type === '척도');
  L.push('[요약: 조사 결과 요약]');
  L.push(`**응답** ${r.responses}명, 조사 기간 ${period}`);
  if (scales.length) {
    const s = [...scales].sort((a, b) => b.positive - a.positive);
    L.push(`**가장 긍정적인 문항** 긍정 ${p1(s[0].positive)}%, ${clean(s[0].name)}`);
    if (s.length > 1) L.push(`**보완할 문항** 긍정 ${p1(s[s.length - 1].positive)}%, ${clean(s[s.length - 1].name)}`);
  }
  L.push('**다음 해 반영** ○', '', '## Ⅰ. 조사 개요', '□ 목적: ○', `□ 기간: ${period}`, `□ 대상: ○(응답 ${r.responses}명, 응답률 ○%)`, '□ 방법: 온라인 설문', '※ 비율은 문항마다 답한 사람 수를 기준으로 소수 첫째 자리까지 나타냄. 반올림으로 합이 100%가 아닐 수 있음.', '', '## Ⅱ. 문항별 결과');
  if (scales.length > 1) {
    const groups = new Map();
    scales.forEach(q => { const k = q.options.map(o => o.name).join(' | '); groups.set(k, [...(groups.get(k) || []), q]); });
    for (const [k, qs] of groups) if (qs.length > 1) { L.push('### 전체 비교', `[띠그래프: 문항별 응답 비율(단위: %)]`, `문항 | ${k}`); qs.forEach(q => L.push(`${clean(q.name)} | ${q.options.map(o => p1(o.pct)).join(' | ')}`)); L.push(''); }
  }
  closed.forEach(q => {
    L.push(`### ${clean(q.name)}`);
    const lead = q.type === '척도' ? `긍정 응답 ${p1(q.positive)}%(${clean(q.options[0].name)} ${p1(q.options[0].pct)}%, ${clean(q.options[1].name)} ${p1(q.options[1].pct)}%)로 나타남`
      : q.type === '점수' ? `평균 ${q.mean}점(${q.max}점 만점)으로 나타남` : `${q.options.filter(o => o.n === q.options[0].n).map(o => `'${clean(o.name)}'`).join(', ')} 응답이 ${q.options[1] && q.options[1].n === q.options[0].n ? '각각 ' : ''}${p1(q.options[0].pct)}%(${q.options[0].n}명)로 가장 많음`;
    L.push(`□ ${lead}`, `[막대그래프: 응답 ${q.n}명${q.type === '여러 개 고르기' ? ', 여러 개 고르기' : ''}]`);
    q.options.forEach(o => L.push(`${clean(o.name)} | ${p1(o.pct)}% | ${o.n}명`));
    L.push('', '  ○ 해석: ○', '');
  });
  if (open.length) { L.push('### 서술형 의견'); open.forEach(q => L.push(`□ ${clean(q.name)}(응답 ${q.n}건)`, '  ○ 주요 의견(건수): ○')); L.push(''); }
  L.push('## Ⅲ. 종합 분석 및 시사점', '□ 강점: ○', '□ 보완할 점: ○', '□ 협의가 필요한 점: ○', '', '## Ⅳ. 다음 해 반영 계획', '| 구분 | 조사 결과 | 반영 계획 | 담당 | 시기 |', '|---|---|---|---|---|', '| ○ | ○ | ○ | ○ | ○ |', '');
  return L.join('\n');
}

function run(file, dir, opt = {}) {
  const rows = /\.xls[xm]$/i.test(file) ? readXlsx(file, opt.sheet) : parseCsv(decode(fs.readFileSync(file)));
  const r = analyse(rows, opt.skip);
  const title = opt.title || path.basename(file).replace(/\.[^.]+$/, '').replace(/\s*\(?응답\)?.*$/, '').replace(/_/g, ' ') || '설문';
  fs.mkdirSync(dir, { recursive: true });
  const { raw, ...rest } = r;
  const w = (n, s) => { const p = path.join(dir, n); fs.writeFileSync(p, s); return p; };
  const files = [w('설문집계.json', JSON.stringify(rest, null, 1)), w('설문_내용.md', report(r, title))];
  if (opt.text && raw.length) files.push(w('서술형_응답.md', '# 서술형 응답(보고서에 그대로 옮기지 않는다. 요지와 건수만)\n\n' + raw.map(q => `## ${q.name}\n` + q.texts.map(t => `- ${t.replace(/\s*\n\s*/g, ' / ')}`).join('\n')).join('\n\n') + '\n'));
  return { ...r, files };
}

if (require.main === module) {
  const a = process.argv.slice(2), opt = {};
  for (const [f, k] of [['--title', 'title'], ['--sheet', 'sheet'], ['--skip', 'skip']]) { const i = a.indexOf(f); if (i >= 0) { opt[k] = a[i + 1]; a.splice(i, 2); } }
  if (opt.skip) opt.skip = opt.skip.split(',').map(s => s.trim()).filter(Boolean);
  const ti = a.indexOf('--text'); if (ti >= 0) { opt.text = true; a.splice(ti, 1); }
  if (a.length < 2) { console.error('쓰는 법: node survey.js <응답.csv|xlsx> <작업폴더> [--title 제목] [--sheet 시트] [--skip "문항,문항"] [--text]'); process.exit(1); }
  try {
    const r = run(a[0], a[1], opt);
    console.log(`응답 ${r.responses}명, 문항 ${r.questions.length}개`);
    r.questions.forEach((q, i) => console.log(`  ${i + 1}. [${q.type}] ${q.name} (${q.n}명)${q.positive != null ? ` 긍정 ${q.positive}%` : q.mean != null ? ` 평균 ${q.mean}` : ''}`));
    if (r.excluded.length) console.log(`뺀 문항(개인정보·지정): ${r.excluded.join(', ')}`);
    if (r.responses < 10) console.log('주의: 응답이 10명보다 적음. 누구 답인지 드러날 수 있으니 문항별 공개 범위를 선생님께 여쭌다');
    console.log('만듦:\n  ' + r.files.join('\n  '));
  } catch (e) { console.error(e.message); process.exit(1); }
}
module.exports = { run, analyse, tally, parseCsv, report };
