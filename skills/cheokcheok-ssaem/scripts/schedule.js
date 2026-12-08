#!/usr/bin/env node
// 일정: 받은 공문의 날짜(제출 기한, 기안 올릴 날, 운영 기간, 행사·연수, 결과 보고)를 모아 관리하고 캘린더에 넣는다.
// Node 18+, 외부 패키지 없음. 작업함(desk.js)이 공문을 받을 때마다 부른다.
//
//   node schedule.js add <공문 파일> [--case <건 폴더>] [--desk <작업함>] [--today 2027-03-02]
//   node schedule.js list [--desk …]          일정.md(이번 주·이번 달·다가오는 것·지난 것)와 척척쌤일정.ics를 다시 쓴다
//   node schedule.js cal-plan [--desk …]      캘린더에 넣을·고칠 일정을 JSON으로(에이전트가 캘린더 연결로 실행)
//   node schedule.js synced <id> <eventId> [calendarId]   캘린더에 넣은 일정 번호를 기억(다음에 고칠 때 씀)
//   node schedule.js done <찾을 말>           끝냄(캘린더 일정 제목 앞에 ✅)
//   node schedule.js move <찾을 말> <날짜>    날짜를 직접 바꿈(바뀐 기록을 남김)
//   node schedule.js calendar ["학교 업무" <calendarId>] | --off   넣을 캘린더를 정함(없으면 기본 캘린더)
//
// 작업함 파일:
//   .척척쌤/일정.json    일정 원본(공문마다 묶음, 캘린더 일정 번호)
//   일정.md             사람이 보는 일정표
//   척척쌤일정.ics       캘린더 앱에 가져오는 파일(캘린더 연결이 없을 때)
//
// 학교정보.md에서 읽는 값(없으면 기본값): '기안 여유: 2'(제출 기한 몇 업무일 전에 기안), '알림 시각: 08:40'
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const WD = '일월화수목금토';
const CONF = path.join(os.homedir(), '.cheokcheok', 'config.json');
const loadConf = () => { try { return JSON.parse(fs.readFileSync(CONF, 'utf8')); } catch { return {}; } };
const saveConf = c => { fs.mkdirSync(path.dirname(CONF), { recursive: true }); fs.writeFileSync(CONF, JSON.stringify(c, null, 1)); };

const D = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const iso = t => `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
const fromIso = s => new Date(s + 'T00:00:00Z');
const kd = s => { const t = fromIso(s); return `${t.getUTCMonth() + 1}. ${t.getUTCDate()}.(${WD[t.getUTCDay()]})`; };
const kdY = s => { const t = fromIso(s); return `${t.getUTCFullYear()}. ${kd(s)}`; };
const addDays = (s, n) => iso(new Date(fromIso(s).getTime() + n * 864e5));
const daysBetween = (a, b) => Math.round((fromIso(b) - fromIso(a)) / 864e5);
function parseDay(s) {
  if (!s) { const n = new Date(); return iso(D(n.getFullYear(), n.getMonth() + 1, n.getDate())); }
  const m = String(s).match(/(20\d\d)\D+(\d{1,2})\D+(\d{1,2})/); if (!m) throw new Error(`날짜를 읽지 못함: ${s}`);
  return iso(D(+m[1], +m[2], +m[3]));
}
const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
// 캘린더에 개인정보가 들어가지 않게: 전화번호·전자우편·담당자 이름 자리를 가린다
const scrub = s => clean(s).replace(/\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]\d{4}/g, '○○○').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '○○○')
  .replace(/(장학사|주무관|교사|교감|교장|담당자?|연구사)\s+[가-힣]{2,4}(?=[\s(,]|$)/g, '$1 ○○○');

// ---------------------------------------------------------------- 날짜 찾기
const FULL = /(20\d\d)\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})\s*\.?(?:\s*\(\s*[월화수목금토일]\s*\))?/g;
const MDW = /(?<![\d.]\s?)(\d{1,2})\s*\.\s*(\d{1,2})\s*\.?\s*\(\s*[월화수목금토일]\s*\)/g;
const MDLOOSE = /(?<![\d.]\s?)(\d{1,2})\s*\.\s*(\d{1,2})\s*\.(?!\s*\d)/g;
function datesIn(line, baseYear) {
  const out = [];
  const taken = (i) => out.some(a => i >= a.i && i < a.end);
  for (const m of line.matchAll(FULL)) out.push({ i: m.index, end: m.index + m[0].length, y: +m[1], m: +m[2], d: +m[3] });
  const loose = /까지|~|∼|～|일시|기간|일정/.test(line);
  for (const re of loose ? [MDW, MDLOOSE] : [MDW]) {
    for (const m of line.matchAll(re)) if (!taken(m.index) && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) out.push({ i: m.index, end: m.index + m[0].length, y: null, m: +m[1], d: +m[2] });
  }
  out.sort((a, b) => a.i - b.i);
  let y = baseYear, prev = null;
  for (const a of out) {
    if (a.y) y = a.y; else { a.y = y; if (prev && (a.m < prev.m)) a.y = ++y; }      // 12. 20.~1. 10.이면 해가 넘어감
    const t = D(a.y, a.m, a.d);
    a.date = t.getUTCMonth() === a.m - 1 ? iso(t) : null;
    prev = a;
  }
  return out.filter(a => a.date);
}

// ---------------------------------------------------------------- 공문에서 일정 뽑기
// doc·ts: inbox.read·inbox.tasks의 결과. 날짜마다 종류와 근거 문장을 남긴다.
function extract(doc, ts, baseYear) {
  const out = [];
  const add = e => { if (!out.some(o => o.kind === e.kind && o.what === e.what && o.date === e.date)) out.push(e); };
  const kindOfDue = (name, line) => /결과|실적|보고서|운영\s*보고/.test(name + ' ' + line) && /보고|제출/.test(line + name) ? '보고' : /신청|접수|등록/.test(name + ' ' + line) ? '신청' : '제출';
  for (const t of ts) {
    const name = clean(t.할일);
    const lines = String(t.글 || '').split('\n').map(clean).filter(Boolean);
    for (const l of lines) {
      if (/^관련\s*[:：]/.test(l) || /문의|연락처/.test(l.slice(0, 6))) continue;
      const ds = datesIn(l, baseYear);
      if (!ds.length) continue;
      const sub = (l.match(/^([^:：]{2,16})[:：]/) || [])[1];
      const label = sub && !/^(제출\s*)?(기한|마감|일시|기간|일정|날짜|때)$/.test(clean(sub)) && !name.includes(clean(sub)) ? `${name} — ${clean(sub)}` : name;
      if (/~|∼|～/.test(l) && ds.length >= 2) {
        const [a, b] = [ds[0], ds[ds.length - 1]];
        if (a.date < b.date) { add({ kind: /연수|교육|대회|행사|축제|개최/.test(name + l) && !/운영/.test(name) ? '행사' : '운영', what: label, date: a.date, end: b.date, line: l }); continue; }
      }
      const k = l.search(/까지|기한|마감/);
      if (k >= 0) {
        const before = ds.filter(a => a.i <= k + 2);
        const d = (before.length ? before[before.length - 1] : ds[ds.length - 1]).date;
        add({ kind: kindOfDue(label, l), what: label, date: d, line: l });
        continue;
      }
      if (/일시|개최|연수|행사|대회|설명회|협의회|회의|날짜|일정/.test(l + name)) {
        const tm = l.slice(ds[0].end).match(/^\s*(?:(오전|오후)\s*)?(\d{1,2})\s*[:시]\s*(\d{2})?/);
        const h = tm ? (+tm[2] + (tm[1] === '오후' && +tm[2] < 12 ? 12 : 0)) : null;
        add({ kind: '행사', what: label, date: ds[0].date, line: l, time: tm && h < 24 ? `${String(h).padStart(2, '0')}:${tm[3] || '00'}` : null });
      }
    }
  }
  return out;
}

// 제출 기한 앞 N업무일(주말·공휴일 건너뜀)
function workdaysBefore(s, n) {
  const { holiday } = require('./renew');
  let t = s, left = n;
  while (left > 0) {
    t = addDays(t, -1);
    const x = fromIso(t), wd = x.getUTCDay();
    if (wd === 0 || wd === 6 || holiday(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate())) continue;
    left--;
  }
  return t;
}

// ---------------------------------------------------------------- 저장
const fileOf = desk => path.join(desk, '.척척쌤', '일정.json');
function load(desk) { try { return JSON.parse(fs.readFileSync(fileOf(desk), 'utf8')); } catch { return { 공문: [], items: [] }; } }
function save(desk, st) { fs.mkdirSync(path.dirname(fileOf(desk)), { recursive: true }); fs.writeFileSync(fileOf(desk), JSON.stringify(st, null, 1)); }
const hid = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);
const normNo = s => String(s || '').replace(/\s/g, '').replace(/[()]/g, '');
function info(desk) {
  // 학교정보.md의 '이름: 값' (desk.js schoolInfo와 같은 규칙. desk.js가 이 파일을 부르므로 직접 읽는다)
  const out = {};
  try { for (const l of fs.readFileSync(path.join(desk, '학교정보.md'), 'utf8').split('\n')) { const m = l.match(/^([^#:\n]{1,12}):\s*(.+)$/); if (m && m[2].trim()) out[m[1].trim()] = m[2].trim(); } } catch { /* 없음 */ }
  return out;
}

// 공문 한 건의 일정을 더한다. 같은 공문(시행 번호·제목)이면 날짜만 고치고, '관련'에 앞 공문 번호가 있으면(정정·연기) 그 묶음을 고친다.
function addDoc(desk, doc, ts, opt = {}) {
  const st = load(desk), today = parseDay(opt.today);
  const baseYear = +(doc.시행일 || '').slice(0, 4) || +today.slice(0, 4);
  const no = normNo(doc.시행번호);
  let grp = st.공문.find(g => (no && g.번호 === no) || g.제목 === clean(doc.제목));
  const rel = (doc.관련 || []).map(normNo);
  const prevGrp = !grp && st.공문.find(g => g.번호 && rel.some(r => r.includes(g.번호)));
  if (prevGrp) grp = prevGrp;
  if (!grp) { grp = { key: hid(no || clean(doc.제목)), 번호: no, 제목: clean(doc.제목), 기관: clean(doc.기관), 건: opt.case || '' }; st.공문.push(grp); }
  else { if (opt.case && !grp.건) grp.건 = opt.case; if (prevGrp) grp.정정 = (grp.정정 || []).concat(clean(doc.제목)); }
  const si = info(desk), slack = Math.max(0, parseInt(si['기안 여유'], 10) || 2);
  const evs = extract(doc, ts, baseYear);
  // 공문으로 내는 제출·보고는 기안 올릴 날을 따로
  for (const e of evs.slice()) {
    if (!['제출', '보고'].includes(e.kind)) continue;
    const t = ts.find(x => e.what.startsWith(clean(x.할일)));
    const byDoc = !t || (t.만들문서 || []).some(k => /기안|계획서|결과 보고서/.test(k)) || /업무관리|에듀파인|공문/.test(e.line);
    if (!byDoc) continue;
    let g = workdaysBefore(e.date, slack);
    if (g < today && e.date >= today) g = today;
    evs.push({ kind: '기안', what: e.what, date: g, line: e.line, due: e.date });
  }
  const changed = [], added = [];
  for (const e of evs) {
    const id = hid(`${grp.key}|${e.kind}|${e.what}`);
    const old = st.items.find(x => x.id === id);
    if (old) {
      if (old.date !== e.date || (old.end || '') !== (e.end || '') || (old.time || '') !== (e.time || '')) {
        old.바뀜 = (old.바뀜 || []).concat({ 전: old.end ? `${old.date}~${old.end}` : old.date, 때: today, 까닭: prevGrp ? clean(doc.제목) : '같은 공문 다시 읽음' });
        old.date = e.date; old.end = e.end || null; old.time = e.time || null; old.due = e.due || null; old.line = scrub(e.line);
        changed.push(old);
      }
      continue;
    }
    const it = { id, 공문: grp.key, kind: e.kind, what: e.what, date: e.date, end: e.end || null, time: e.time || null, due: e.due || null, line: scrub(e.line), 끝: false, cal: null };
    st.items.push(it); added.push(it);
  }
  save(desk, st);
  return { grp, added, changed, corrected: !!prevGrp };
}

function done(desk, what) {
  const st = load(desk);
  const grpOf = k => st.공문.find(g => g.key === k) || {};
  let hit = st.items.filter(x => !x.끝 && x.what.includes(what));
  if (!hit.length) hit = st.items.filter(x => !x.끝 && (grpOf(x.공문).제목 || '').includes(what));
  // 제출이 끝나면 그 일의 기안도 끝
  for (const h of hit.slice()) for (const x of st.items) if (!x.끝 && x.공문 === h.공문 && x.what === h.what && !hit.includes(x) && ['기안', '제출', '보고', '신청'].includes(x.kind) && ['제출', '보고', '신청'].includes(h.kind)) hit.push(x);
  hit.forEach(x => { x.끝 = true; });
  save(desk, st);
  return hit;
}
function move(desk, what, day) {
  const st = load(desk), d = parseDay(day);
  const hit = st.items.filter(x => !x.끝 && x.what.includes(what) && x.kind !== '기안');
  for (const x of hit) {
    x.바뀜 = (x.바뀜 || []).concat({ 전: x.date, 때: parseDay(), 까닭: '직접 바꿈' });
    if (x.end) x.end = addDays(x.end, daysBetween(x.date, d));
    x.date = d;
    const g = st.items.find(y => y.공문 === x.공문 && y.what === x.what && y.kind === '기안');
    if (g && ['제출', '보고'].includes(x.kind)) { g.due = d; g.date = workdaysBefore(d, Math.max(0, parseInt(info(desk)['기안 여유'], 10) || 2)); }
  }
  save(desk, st);
  return hit;
}

// ---------------------------------------------------------------- 캘린더 일정 모양
const TAG = { 제출: '제출', 보고: '보고', 신청: '신청', 기안: '기안', 운영: '운영', 행사: '행사' };
function eventOf(desk, st, x, si) {
  const g = st.공문.find(y => y.key === x.공문) || {};
  const at = (si['알림 시각'] || '08:40').match(/(\d{1,2})\s*[:시]\s*(\d{0,2})/) || [, '8', '40'];
  const hh = String(+at[1]).padStart(2, '0'), mm = String(+(at[2] || 0)).padStart(2, '0');
  const end20 = (() => { const t = new Date(Date.UTC(2000, 0, 1, +hh, +mm + 20)); return `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`; })();
  // 일 이름만으로 무슨 공문인지 모르면(참가 신청, 결과 보고) 공문 제목을 짧게 붙인다
  const GEN = /^(운영|계획|제출|결과|보고|학교|신청|참가|중간|최종|안내|교원|연수|행사|기간|일시)$/;
  const short = clean((g.제목 || '').replace(/^20\d\d학년도\s*/, '').replace(/\s*\((정정|변경|연기|재안내)\)\s*$/, '').replace(/\s*(운영\s*)?(안내|알림|협조|요청)$/, ''));
  const disp = x.what.includes(' — ') ? x.what.split(' — ').pop() : x.what;
  const words = x.what.split(/[\s—·]+/).filter(w => w.length >= 2 && !GEN.test(w));
  const tie = short && !words.some(w => short.includes(w)) ? ` · ${short.length > 20 ? short.slice(0, 20) + '…' : short}` : '';
  let summary = `[${TAG[x.kind]}] ${disp}${tie}`;
  if (x.kind === '기안') summary += ` (제출 ${kd(x.due)})`;
  if (x.end) summary += ` (${kd(x.date)}~${kd(x.end)})`;
  if (x.끝) summary = '✅ ' + summary;
  const desc = [
    `공문: ${g.제목 || ''}${g.번호 ? ` (${g.번호})` : ''}${g.기관 ? `, ${g.기관}` : ''}`,
    `근거: ${x.line}`,
    x.바뀜 && x.바뀜.length ? `바뀜: ${x.바뀜.map(b => `${b.전} → (${b.까닭})`).join('; ')}` : null,
    g.건 ? `건 폴더: ${g.건}` : null,
    `척척쌤 일정 #${x.id}`,
  ].filter(Boolean).join('\n');
  const timed = ['제출', '보고', '신청', '기안'].includes(x.kind);
  const plus = (t, min) => { const [h, m] = t.split(':').map(Number), d = new Date(Date.UTC(2000, 0, 1, h, m + min)); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
  const ev = x.time && !x.end
    ? { summary, startTime: `${x.date}T${x.time}:00`, endTime: `${x.date}T${plus(x.time, 60)}:00`, allDay: false,
        overrideReminders: [{ method: 'popup', minutes: 1440 }, { method: 'popup', minutes: 60 }] }
    : timed
    ? { summary, startTime: `${x.date}T${hh}:${mm}:00`, endTime: `${x.date}T${end20}:00`, allDay: false,
        overrideReminders: x.kind === '기안' ? [{ method: 'popup', minutes: 1440 }, { method: 'popup', minutes: 10 }]
          : [{ method: 'popup', minutes: 4320 }, { method: 'popup', minutes: 1440 }, { method: 'popup', minutes: 10 }] }
    : { summary, startTime: `${x.date}T00:00:00`, endTime: `${addDays(x.end || x.date, 1)}T00:00:00`, allDay: true,
        overrideReminders: [{ method: 'popup', minutes: 540 }] };          // 하루 종일: 전날 오후 3시
  return { ...ev, description: desc, availability: 'AVAILABILITY_FREE' };
}
const snap = ev => hid(JSON.stringify([ev.summary, ev.startTime, ev.endTime, ev.description]));

// 캘린더에 할 일: 넣기(create) · 고치기(update). 지난 일정은 새로 넣지 않는다.
function calPlan(desk, opt = {}) {
  const st = load(desk), si = info(desk), today = parseDay(opt.today), conf = loadConf();
  const ops = [];
  if ((conf.calendar || {}).off) return { calendar: conf.calendar, ops };
  for (const x of sorted(st.items)) {
    const last = x.end || x.date;
    const ev = eventOf(desk, st, x, si);
    if (!x.cal) { if (!x.끝 && last >= today) ops.push({ op: 'create', id: x.id, calendarId: (conf.calendar || {}).id || null, ...ev }); continue; }
    if (x.cal.snap !== snap(ev)) {
      const { overrideReminders, availability, ...rest } = ev;
      ops.push({ op: 'update', id: x.id, eventId: x.cal.eventId, calendarId: x.cal.calendarId || null, ...rest });
    }
  }
  return { calendar: conf.calendar || null, ops };
}
function synced(desk, id, eventId, calendarId) {
  const st = load(desk), si = info(desk);
  const x = st.items.find(y => y.id === id || y.id.startsWith(id));
  if (!x) throw new Error(`일정 #${id}를 찾지 못함`);
  x.cal = { eventId, calendarId: calendarId || null, snap: snap(eventOf(desk, st, x, si)) };
  save(desk, st);
  return x;
}

// ---------------------------------------------------------------- 일정표·ics
const ORDER = { 기안: 0, 신청: 1, 제출: 2, 보고: 3, 행사: 4, 운영: 5 };
const sorted = items => items.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : ORDER[a.kind] - ORDER[b.kind]);
function views(desk, opt = {}) {
  const st = load(desk), today = parseDay(opt.today), si = info(desk);
  const grp = k => st.공문.find(g => g.key === k) || {};
  const dd = s => { const n = daysBetween(today, s); return n > 0 ? `D-${n}` : n === 0 ? '오늘' : `지남(${-n}일)`; };
  const wk = addDays(today, 7 - (fromIso(today).getUTCDay() || 7));      // 이번 주 일요일
  const mo = iso(D(+today.slice(0, 4), +today.slice(5, 7) + 1, 0));
  const live = sorted(st.items.filter(x => !x.끝));
  const row = x => `| ${kd(x.date)}${x.end ? `~${kd(x.end)}` : ''} | ${x.end && x.date <= today && today <= x.end ? '진행 중' : dd(x.date)} | ${TAG[x.kind]} | ${x.what}${x.바뀜 && x.바뀜.length ? ' (바뀜)' : ''} | ${grp(x.공문).제목 || ''} |`;
  const head = ['| 날짜 | 남은 날 | 종류 | 일 | 공문 |', '|---|---|---|---|---|'];
  const part = (t, xs) => xs.length ? [`## ${t}`, '', ...head, ...xs.map(row), ''] : [];
  const now = x => (x.end || x.date) >= today;
  const L = [`# 일정 (${kdY(today)} 기준)`, '',
    ...part('이번 주', live.filter(x => now(x) && x.date <= wk)),
    ...part('이번 달', live.filter(x => now(x) && x.date > wk && x.date <= mo)),
    ...part('다가오는 것', live.filter(x => x.date > mo)),
    ...part('지난 것(끝냈으면 "○○ 끝났어")', live.filter(x => !now(x))),
  ];
  const fin = st.items.filter(x => x.끝);
  if (fin.length) L.push(`끝낸 일정 ${fin.length}개는 목록에서 뺐습니다.`, '');
  if (!live.length) L.push('남은 일정이 없습니다.', '');
  const c = loadConf().calendar;
  L.push(`- 기안 올리는 날은 제출 기한 ${parseInt(si['기안 여유'], 10) || 2}업무일 전입니다(학교정보.md의 '기안 여유'로 바꿈). 공휴일은 참고용이라 학교 학사 일정과 다를 수 있습니다.`,
    `- 캘린더: ${c ? (c.off ? '넣지 않음' : `'${c.name}'`) : '기본 캘린더'}. 캘린더 연결이 없으면 척척쌤일정.ics를 캘린더 앱에서 가져오면 됩니다.`, '');
  fs.writeFileSync(path.join(desk, '일정.md'), L.join('\n'));
  // ics: 끝나지 않은 일정만
  const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const fold = l => { const b = Buffer.from(l, 'utf8'); if (b.length <= 74) return l; const out = []; let cur = ''; for (const ch of l) { if (Buffer.byteLength(cur + ch) > 73) { out.push(cur); cur = ' ' + ch; } else cur += ch; } out.push(cur); return out.join('\r\n'); };
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const I = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//cheokcheok-ssaem//schedule//KO', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:척척쌤 학교 업무', 'X-WR-TIMEZONE:Asia/Seoul',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Seoul', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:KST', 'END:STANDARD', 'END:VTIMEZONE'];
  for (const x of live.filter(now)) {
    const ev = eventOf(desk, st, x, si), dt = s => s.replace(/[-:]/g, '');
    I.push('BEGIN:VEVENT', `UID:${x.id}@cheokcheok`, `DTSTAMP:${stamp}`,
      ev.allDay ? `DTSTART;VALUE=DATE:${dt(x.date)}` : `DTSTART;TZID=Asia/Seoul:${dt(ev.startTime)}`,
      ev.allDay ? `DTEND;VALUE=DATE:${dt(addDays(x.end || x.date, 1))}` : `DTEND;TZID=Asia/Seoul:${dt(ev.endTime)}`,
      `SUMMARY:${esc(ev.summary)}`, `DESCRIPTION:${esc(ev.description)}`, 'TRANSP:TRANSPARENT');
    for (const r of ev.overrideReminders) I.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(ev.summary)}`, `TRIGGER:-PT${r.minutes}M`, 'END:VALARM');
    I.push('END:VEVENT');
  }
  I.push('END:VCALENDAR');
  fs.writeFileSync(path.join(desk, '척척쌤일정.ics'), I.map(fold).join('\r\n') + '\r\n');
  return { live, today };
}

module.exports = { extract, datesIn, workdaysBefore, addDoc, done, move, calPlan, synced, views, load, eventOf };

if (require.main === module) {
  const a = process.argv.slice(2);
  const take = k => { const i = a.indexOf(k); if (i < 0) return undefined; const v = a[i + 1]; a.splice(i, 2); return v; };
  const today = take('--today'), deskArg = take('--desk'), caseArg = take('--case');
  const off = a.includes('--off');
  const pos = a.filter(x => !x.startsWith('--'));
  const desk = path.resolve(deskArg || loadConf().desk || '.');
  try {
    if (pos[0] === 'add' && pos[1]) {
      const inbox = require('./inbox');
      const doc = inbox.read(inbox.textOf(pos[1]));
      const by = +(doc.시행일 || '').slice(0, 4) || +parseDay(today).slice(0, 4);
      const r = addDoc(desk, doc, inbox.tasks(doc, by), { today, case: caseArg ? path.relative(desk, path.resolve(caseArg)) : '' });
      views(desk, { today });
      console.log(`${r.corrected ? '정정·연기 공문: 앞 공문의 일정을 고침. ' : ''}새 일정 ${r.added.length}개, 바뀐 일정 ${r.changed.length}개`);
      for (const x of [...r.added, ...r.changed]) console.log(`  - [${x.kind}] ${x.what}: ${kdY(x.date)}${x.end ? `~${kd(x.end)}` : ''}`);
    } else if (pos[0] === 'list') {
      const r = views(desk, { today });
      console.log(`남은 일정 ${r.live.length}개 → ${path.join(desk, '일정.md')}, ${path.join(desk, '척척쌤일정.ics')}`);
      for (const x of r.live.slice(0, 10)) console.log(`  - ${kd(x.date)}${x.end ? `~${kd(x.end)}` : ''} [${x.kind}] ${x.what}`);
    } else if (pos[0] === 'cal-plan') {
      console.log(JSON.stringify(calPlan(desk, { today }), null, 1));
    } else if (pos[0] === 'synced' && pos[1] && pos[2]) {
      const x = synced(desk, pos[1], pos[2], pos[3]);
      console.log(`기억함: [${x.kind}] ${x.what} → 캘린더 일정 ${pos[2]}`);
    } else if (pos[0] === 'done' && pos[1]) {
      const hit = done(desk, pos[1]); views(desk, { today });
      console.log(hit.length ? `끝냄: ${hit.map(x => `[${x.kind}] ${x.what}`).join(', ')}${hit.some(x => x.cal) ? ' (캘린더 일정은 cal-plan으로 ✅ 표시)' : ''}` : `'${pos[1]}'에 맞는 일정이 없음`);
    } else if (pos[0] === 'move' && pos[1] && pos[2]) {
      const hit = move(desk, pos[1], pos[2]); views(desk, { today });
      console.log(hit.length ? `바꿈: ${hit.map(x => `[${x.kind}] ${x.what} → ${kdY(x.date)}`).join(', ')}` : `'${pos[1]}'에 맞는 일정이 없음`);
    } else if (pos[0] === 'calendar') {
      const c = loadConf();
      if (off) c.calendar = { off: true, name: '넣지 않음' };
      else if (pos[1]) c.calendar = { name: pos[1], id: pos[2] || null };
      else delete c.calendar;
      saveConf(c);
      console.log(`캘린더: ${c.calendar ? c.calendar.name : '기본 캘린더'}`);
    } else { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 19).join('\n')); process.exitCode = 2; }
  } catch (e) { console.error('오류:', e.message); process.exitCode = 1; }
}
