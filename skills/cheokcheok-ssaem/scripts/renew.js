#!/usr/bin/env node
// 작년 문서를 올해 것으로: 연도·날짜·요일을 맞춘 변경 초안과, 선생님께 확인할 것만 모은 점검표를 만든다 (Node 18+).
//
//   node renew.js <작년.hwpx> <작업폴더> [--to 2027] [--from 2026] [--same-weekday]
//
// 만드는 것 (작업폴더 안):
//   문단.txt        rewrite.js dump 결과
//   새해_변경.txt    rewrite.js apply에 바로 넣을 변경 초안. 모두 부분 바꾸기(@n ~ 옛 => 새)라 글자 모양이 그대로 남는다
//   새해_점검.md     확인할 것: 주말·공휴일에 걸린 날, 없는 날(2. 29.), 그대로 둔 연도, 새로 확인할 사실(사람 수·금액·비율·문서 번호·이름 자리)
//
// 바꾸는 것: 기준 해(--from, 없으면 문서에서 가장 많이 나온 학년도·날짜의 해)와 그다음 해를 같은 만큼 옮긴다
//   2026학년도 → 2027학년도, 2026년 → 2027년, 2026. 3. 2.(월) → 2027. 3. 2.(화), 2026. 12. → 2027. 12.,
//   해 없는 날짜 '12. 31.(목)', '3월 26일(금)'은 앞의 날짜(없으면 학년도: 3~12월 = 기준 해, 1~2월 = 다음 해)로 해를 정해 요일만 고친다.
// 바꾸지 않는 것: 그 밖의 해(2022 개정 교육과정, 인용 연도 등), 사람 수·금액 같은 사실(점검표에 모아 묻는다).
// 날짜는 월·일을 지키고 요일을 다시 센다. --same-weekday면 요일을 지키고 가장 가까운 같은 요일로 옮긴다(행사가 요일에 묶인 문서).
'use strict';
const fs = require('fs');
const path = require('path');
const { readZip } = require('./hwpx-zip');
const { analyse } = require('./rewrite');

const WD = '일월화수목금토';
// 공휴일(참고용: 양력 고정 + 2026~2030 음력 명절. 대체·임시 공휴일은 빠짐 → 학교 학사 일정으로 확인)
const FIXED = { '1.1': '신정', '3.1': '삼일절', '5.5': '어린이날', '6.6': '현충일', '8.15': '광복절', '10.3': '개천절', '10.9': '한글날', '12.25': '성탄절' };
const LUNAR = {
  2026: { '2.16': '설날 연휴', '2.17': '설날', '2.18': '설날 연휴', '5.24': '부처님오신날', '9.24': '추석 연휴', '9.25': '추석', '9.26': '추석 연휴' },
  2027: { '2.5': '설날 연휴', '2.6': '설날', '2.7': '설날 연휴', '5.13': '부처님오신날', '9.14': '추석 연휴', '9.15': '추석', '9.16': '추석 연휴' },
  2028: { '1.25': '설날 연휴', '1.26': '설날', '1.27': '설날 연휴', '5.2': '부처님오신날', '10.2': '추석 연휴', '10.3': '추석', '10.4': '추석 연휴' },
  2029: { '2.12': '설날 연휴', '2.13': '설날', '2.14': '설날 연휴', '5.20': '부처님오신날', '9.21': '추석 연휴', '9.22': '추석', '9.23': '추석 연휴' },
  2030: { '2.2': '설날 연휴', '2.3': '설날', '2.4': '설날 연휴', '5.9': '부처님오신날', '9.11': '추석 연휴', '9.12': '추석', '9.13': '추석 연휴' },
};
const holiday = (y, m, d) => FIXED[`${m}.${d}`] || (LUNAR[y] || {})[`${m}.${d}`] || null;
const valid = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
const wd = (y, m, d) => WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const ORD = { 첫째: 1, 둘째: 2, 셋째: 3, 넷째: 4, 다섯째: 5, 마지막: 'last' };
// 문서에 적힌 요일 규칙: '매월 마지막 주 금요일', '셋째 주 수요일' → { 금: 'last', 수: 3 }
function weekdayRules(texts) {
  const r = {};
  for (const t of texts) for (const m of t.matchAll(/(첫째|둘째|셋째|넷째|다섯째|마지막)\s*주\s*([월화수목금토일])요일/g)) r[m[2]] = ORD[m[1]];
  return r;
}
const nthOf = (y, m, d) => Math.ceil(d / 7);
const isLast = (y, m, d) => d + 7 > dim(y, m);
function ruleDate(y, m, w, rule) {
  const want = WD.indexOf(w);
  if (rule === 'last') { let d = dim(y, m); while (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== want) d--; return d; }
  let d = 1; while (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== want) d++;
  d += 7 * (rule - 1); return d <= dim(y, m) ? d : null;
}
const addDays = (y, m, d, k) => { const t = new Date(Date.UTC(y, m - 1, d + k)); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; };

// 문서의 기준 해: 학년도 > 날짜(3~12월) > 'n년'
function baseYear(texts) {
  const cnt = new Map(), add = (y, w) => cnt.set(y, (cnt.get(y) || 0) + w);
  for (const t of texts) {
    for (const m of t.matchAll(/(20\d\d)\s*학년도/g)) add(+m[1], 5);
    for (const m of t.matchAll(/(20\d\d)\s*\.\s*(\d{1,2})\s*\./g)) add(+m[2] >= 3 ? +m[1] : +m[1] - 1, 2);
    for (const m of t.matchAll(/(20\d\d)\s*년/g)) add(+m[1], 1);
  }
  return [...cnt].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

// 문단 하나의 바꿀 것: [{old, new, note}]
function renewText(text, from, delta, opt, flags, id) {
  // 기준 해와 다음 해(학년도의 1~2월), 그리고 앞해 9~12월(다음 학년도 계획을 쓰는 때: 작성일·수립일)
  const shiftable = (y, m) => y === from || y === from + 1 || (y === from - 1 && m >= 9);
  const pairs = [];
  let lastY = null, lastM = null;
  const decide = (y, m, d, w) => {      // y는 옮기기 전 해, w는 원래 요일(없으면 null)
    const ny = y + delta;
    let [Y, M, D] = [ny, m, d];
    if (M === 2 && D >= 28) {           // 2월 말일(학년도 끝)은 말일로 맞춘다
      const last = valid(Y, 2, 29) ? 29 : 28;
      if (D !== last) { flags.push({ id, kind: '2월 말일', msg: `${y}. 2. ${d}. → ${Y}. 2. ${last}.(2월 말일로 맞춤)`, text }); D = last; }
    }
    if (!valid(Y, M, D)) { flags.push({ id, kind: '없는 날', msg: `${y}. ${m}. ${d}. → ${ny}년에는 ${m}월 ${d}일이 없음`, text }); return null; }
    const rule = w && opt.rules && opt.rules[w];
    if (rule && (rule === 'last' ? isLast(y, m, d) : nthOf(y, m, d) === rule) && ruleDate(Y, M, w, rule)) {
      D = ruleDate(Y, M, w, rule);
      flags.push({ id, kind: '규칙', msg: `${y}. ${m}. ${d}.(${w}) → ${Y}. ${M}. ${D}.(${w}): '${rule === 'last' ? '마지막' : Object.keys(ORD).find(k => ORD[k] === rule)} 주 ${w}요일' 규칙대로`, text });
    } else if (w && opt.sameWeekday) {
      const want = WD.indexOf(w), have = new Date(Date.UTC(Y, M - 1, D)).getUTCDay();
      let k = (want - have + 7) % 7; if (k > 3) k -= 7;
      [Y, M, D] = addDays(Y, M, D, k);
    }
    const nw = wd(Y, M, D);
    const hol = holiday(Y, M, D);
    if (w && (nw === '토' || nw === '일' || hol)) flags.push({ id, kind: '쉬는 날', msg: `${Y}. ${M}. ${D}.(${nw})${hol ? ` ${hol}` : ''}: 원래 ${y}. ${m}. ${d}.(${w})`, text });
    else if (!w && (hol || nw === '토' || nw === '일') && /[~∼]|부터|까지/.test(text) === false) flags.push({ id, kind: '쉬는 날', msg: `${Y}. ${M}. ${D}.(${nw})${hol ? ` ${hol}` : ''}: 요일 표시 없는 날짜`, text });
    return [Y, M, D, nw];
  };
  const fmt = (Y, M, D, nw, withYear, src) => {
    // 원래 띄어쓰기 꼴을 따른다(2026. 3. 2. / 2026.3.2.)
    const sp = /\.\s/.test(src) ? ' ' : '';
    const dot = /\.$/.test(src.replace(/\s*\([^)]*\)\s*$/, '').trim()) ? '.' : '';
    const ymd = (withYear ? `${Y}.${sp}` : '') + `${M}.${sp}${D}${dot}`;
    return nw ? `${ymd}(${nw})` : ymd;
  };
  // 1) 해가 있는 날짜: 2026. 3. 2.(월)
  const reFull = /(20\d\d)\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})\s*\.?(\s*\(\s*([월화수목금토일])\s*\))?/g;
  // 2) 해 없는 날짜 + 요일: 12. 31.(목) / 3월 26일(금)
  const reMD = /(?<![\d.]\s?)(?<!\d)(\d{1,2})\s*\.\s*(\d{1,2})\s*\.?\s*\(\s*([월화수목금토일])\s*\)|(\d{1,2})월\s*(\d{1,2})일\s*\(\s*([월화수목금토일])\s*\)/g;
  const hits = [];
  for (const m of text.matchAll(reFull)) hits.push({ k: 'full', i: m.index, s: m[0], y: +m[1], mo: +m[2], d: +m[3], w: m[5] || null });
  for (const m of text.matchAll(reMD)) {
    if (hits.some(h => m.index >= h.i && m.index < h.i + h.s.length)) continue;
    if (m[1]) hits.push({ k: 'md', i: m.index, s: m[0], mo: +m[1], d: +m[2], w: m[3] });
    else hits.push({ k: 'kr', i: m.index, s: m[0], mo: +m[4], d: +m[5], w: m[6] });
  }
  hits.sort((a, b) => a.i - b.i);
  for (const h of hits) {
    if (h.k === 'full') {
      lastY = h.y; lastM = h.mo;
      if (!shiftable(h.y, h.mo)) continue;
      const r = decide(h.y, h.mo, h.d, h.w); if (!r) continue;
      const nw = fmt(r[0], r[1], r[2], h.w ? r[3] : null, true, h.s);
      if (nw !== h.s.trim()) pairs.push([h.s.trim(), nw]);
    } else {
      const y = lastY != null ? (h.mo < lastM ? lastY + 1 : lastY) : (h.mo >= 3 ? from : from + 1);
      lastY = y; lastM = h.mo;
      if (!shiftable(y, h.mo)) continue;
      const r = decide(y, h.mo, h.d, h.w); if (!r) continue;
      let nw;
      if (h.k === 'kr') nw = (r[1] !== h.mo || r[2] !== h.d) ? h.s.replace(/(\d{1,2})월(\s*)(\d{1,2})일(\s*)\(\s*[월화수목금토일]\s*\)/, `${r[1]}월$2${r[2]}일$4(${r[3]})`) : h.s.replace(/\(\s*[월화수목금토일]\s*\)/, `(${r[3]})`);
      else nw = fmt(r[0], r[1], r[2], r[3], false, h.s);
      if (nw !== h.s.trim()) pairs.push([h.s.trim(), nw]);
    }
  }
  // 3) 해만: 2026학년도, 2026년, 2026. 12.(연·월)
  for (const m of text.matchAll(/(20\d\d)(\s*)(학년도|년)/g)) if (+m[1] === from || +m[1] === from + 1) pairs.push([m[0], `${+m[1] + delta}${m[2]}${m[3]}`]);
  for (const m of text.matchAll(/(20\d\d)\s*\.\s*(\d{1,2})\s*\.(?!\s*\d)/g)) {
    if (hits.some(h => m.index >= h.i && m.index < h.i + h.s.length)) continue;
    if (shiftable(+m[1], +m[2])) pairs.push([m[0], m[0].replace(m[1], String(+m[1] + delta))]);
  }
  // 바꾸지 않은 해 (기준 해·다음 해가 아닌 20xx)
  const moved = pairs.map(([o]) => o).join(' ');
  for (const m of text.matchAll(/(?<!\d)(20\d\d)(?!\d)/g)) if (!moved.includes(m[1])) flags.push({ id, kind: '그대로 둔 해', msg: m[1], text });
  // 같은 옛 글이 여러 번이면 한 번만(부분 바꾸기는 문단 안 모두를 바꾼다)
  const seen = new Set();
  return pairs.filter(([o, n]) => o !== n && !seen.has(o) && seen.add(o));
}

// 새로 확인할 사실이 든 문단
const FACT = [
  [/\d[\d,]*\s*(명|학급|반|개교|팀|가구)/, '사람·학급 수'],
  [/(금\s*)?\d{1,3}(,\d{3})+\s*원|\d+\s*(만|천)?\s*원/, '금액'],
  [/\d+(\.\d+)?\s*%/, '비율'],
  [/[가-힣A-Za-z]+-\d{2,}/, '문서 번호'],
  [/(교장|교감|담당|부장|작성자|성명|수업자)\s*[:：]?\s*[가-힣]{2,4}(\s|$)/, '이름'],
  [/(작년|지난해|전년도|올해|금년|내년)/, '때를 가리키는 말'],
  [/0\d{1,2}-\d{3,4}-\d{4}/, '전화번호'],
];

function run(file, outDir, opt) {
  const sec = readZip(file).find(e => e.name === 'Contents/section0.xml').data.toString('utf8');
  const paras = analyse(sec);
  const from = opt.from || baseYear(paras.map(p => p.text));
  opt.rules = weekdayRules(paras.map(p => p.text));
  if (!from) throw new Error('문서에서 기준 해를 찾지 못함 (--from 2026으로 알려 주세요)');
  const to = opt.to || from + 1, delta = to - from;
  const flags = [], lines = [], facts = [];
  let nChange = 0;
  for (const p of paras) {
    if (!p.text.trim()) continue;
    const pairs = renewText(p.text, from, delta, opt, flags, p.id);
    if (pairs.length) {
      lines.push(`# @${p.id} [${p.where}] ${p.text.trim().slice(0, 80)}`);
      pairs.forEach(([o, n]) => lines.push(`@${p.id} ~ ${o} => ${n}`));
      nChange++;
    }
    const kinds = FACT.filter(([re]) => re.test(p.text)).map(([, k]) => k);
    if (kinds.length) facts.push({ id: p.id, where: p.where, kinds, text: p.text.trim() });
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, '문단.txt'), paras.map(p => `@${p.id} [${p.where}] ${p.marks}${p.text}`.trimEnd()).join('\n') + '\n');
  fs.writeFileSync(path.join(outDir, '새해_변경.txt'),
    [`# renew.js 초안: ${from} → ${to} (${opt.sameWeekday ? '요일 지킴' : '월·일 지킴, 요일 다시 셈'})`,
      '# 점검표(새해_점검.md)를 보고 고친 뒤: node rewrite.js apply <작년.hwpx> 새해_변경.txt <올해.hwpx>',
      '# 사실(사람 수, 금액, 담당자)이나 내용을 바꿀 줄은 아래에 더 적는다: @n ~ 옛 => 새 / @n 새 글 / @n (삭제)', '', ...lines].join('\n') + '\n');
  const uniq = (arr, key) => { const s = new Set(); return arr.filter(x => { const k = key(x); return !s.has(k) && s.add(k); }); };
  const short = t => (t.length > 70 ? t.slice(0, 70) + '…' : t);
  const md = [`# 새해 점검: ${path.basename(file)} (${from} → ${to})`, '',
    `- 날짜·연도를 바꾼 문단 ${nChange}곳 (새해_변경.txt). 날짜는 ${opt.sameWeekday ? '요일을 지키고 가장 가까운 같은 요일로 옮김' : '월·일을 지키고 요일을 다시 셈'}.`,
    ...(paras.some(p => p.marks.includes('그림')) ? [`- 그림 ${paras.reduce((n, p) => n + (p.marks.match(/그림/g) || []).length, 0)}개 안의 글(도식의 연도·숫자)은 바꾸지 못한다. 한글에서 그림을 확인한다.`] : []),
    '- 공휴일은 참고용(양력 고정 + 음력 명절). 대체·임시 공휴일과 학교 재량 휴업일은 학사 일정으로 확인한다.', ''];
  const sect = (title, rows) => { if (rows.length) md.push(`## ${title} (${rows.length})`, '', ...rows, ''); };
  sect('선생님께 확인: 쉬는 날에 걸린 날짜', uniq(flags.filter(f => f.kind === '쉬는 날'), f => f.id + f.msg).map(f => `- @${f.id} ${f.msg} — ${short(f.text)}`));
  sect('요일 규칙대로 옮긴 날', uniq(flags.filter(f => f.kind === '규칙'), f => f.msg).map(f => `- @${f.id} ${f.msg}`));
  sect('2월 말일로 맞춘 날', flags.filter(f => f.kind === '2월 말일').map(f => `- @${f.id} ${f.msg}`));
  sect('선생님께 확인: 올해 없는 날', flags.filter(f => f.kind === '없는 날').map(f => `- @${f.id} ${f.msg}`));
  sect('새로 확인할 사실 (그대로 두면 작년 값)', facts.map(f => `- @${f.id} [${f.kinds.join(', ')}] ${short(f.text)}`));
  sect('그대로 둔 해 (교육과정·인용 연도면 그대로가 맞음)', uniq(flags.filter(f => f.kind === '그대로 둔 해'), f => f.msg).map(f => `- ${f.msg}: ${short(f.text)}`));
  fs.writeFileSync(path.join(outDir, '새해_점검.md'), md.join('\n'));
  return { from, to, nChange, flags, facts, outDir };
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const opt = { sameWeekday: a.includes('--same-weekday') };
  const take = k => { const i = a.indexOf(k); if (i < 0) return null; const v = +a[i + 1]; a.splice(i, 2); return v; };
  opt.to = take('--to'); opt.from = take('--from');
  const pos = a.filter(x => !x.startsWith('--'));
  if (pos.length < 2) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 17).join('\n')); process.exit(2); }
  try {
    const r = run(pos[0], pos[1], opt);
    const n = k => r.flags.filter(f => f.kind === k).length;
    console.log(`새해 맞춤 ${r.from} → ${r.to}: 날짜·연도 바꾼 문단 ${r.nChange}곳`);
    console.log(`확인할 것: 쉬는 날 ${n('쉬는 날')}, 없는 날 ${n('없는 날')}, 새로 확인할 사실 ${r.facts.length}문단, 그대로 둔 해 ${new Set(r.flags.filter(f => f.kind === '그대로 둔 해').map(f => f.msg)).size}가지`);
    console.log(`→ ${path.join(r.outDir, '새해_변경.txt')}, ${path.join(r.outDir, '새해_점검.md')}`);
  } catch (e) { console.error('오류:', e.message); process.exitCode = 1; }
}
module.exports = { run, renewText, baseYear, weekdayRules, holiday };
