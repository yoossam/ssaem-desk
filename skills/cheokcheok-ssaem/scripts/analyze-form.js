#!/usr/bin/env node
// 처음 보는 지도안 양식을 읽고, 지도안 요소 사전(references/지도안_요소.json)에 맞춰 무엇이 어디 있는지 보고한다.
//
//   node analyze-form.js <양식.hwpx> [-o 보고.md] [--json 결과.json] [--draft <폴더>] [--kind 약안|세안] [--conf 확인.json]
//
// 보고: ① 찾은 요소(이름표 칸 → 내용 칸, dump의 @id, form.json 표 번호) ② 교수·학습 과정 표(단계·열·시간)
//       ③ 고르는 칸(☐ 보기) ④ 큰 제목(세안의 '단원의 개관' 같은 절) ⑤ 처음 보는 이름표 칸 ⑥ 보통 있는데 이 양식에 없는 요소
//       ⑦ 글자 함정 ⑧ 칸 너비 ⑨ 양식 이해 점수(자동 85 + Claude 판단 15, 85점 이상이고 0점 항목이 없어야 지도안을 쓴다)
// --conf: 선생님께 여쭙거나 확인한 것({"labels":{이름표:요소|"그대로"},"pairs":[요소],"rules":"…"})을 점수에 반영한다.
// --draft: <폴더>/form.draft.json(① 칸 채우기용 초안)과 질문지_초안.md를 만든다. 처음 보는 칸은 선생님께 물을 거리로 넣는다.
// .hwp는 먼저 사본으로 바꾼다: python hwp2hwpx.py 원본.hwp 사본.hwpx
'use strict';
const fs = require('fs');
const path = require('path');
const { readZip } = require('./hwpx-zip');
const { analyse, allTables, topCells, cellParas, strip, ownText } = require('./rewrite');

const DICT = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'references', '지도안_요소.json'), 'utf8'));

// 이름표 비교: 앞 번호(1. 가. Ⅰ.)와 띄어쓰기·가운뎃점·괄호·기호, 한글 전용 글꼴 기호(㉶ 같은 것)를 지운다
const norm = s => s.replace(/^\s*(?:\d+|[가-하]|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+)\s*[.)]\s*/, '')
  .replace(/[\s·․‧ㆍ•∙:：()（）\[\]<>〈〉《》「」『』◈◆◇■▣▶►●○◎※\-_/,.~*´′'`’‘-㉠-㉿]/g, '');
const noParen = s => s.replace(/[(（][^)）]*[)）]/g, ' ');
const BOX = /[☐☑□■]/;

// 이름표 → 요소. 두 요소가 같이 쓰는 이름표나 세 글자 이하 이름표는 맥락(context)이 맞을 때만 쓴다
const owners = new Map();
for (const e of DICT.elements) for (const l of e.labels) { const k = norm(l); owners.set(k, (owners.get(k) || 0) + 1); }
const PROC = new Set(DICT.elements.find(e => e.key === '과정').labels.map(norm));
const ctxOk = (e, ctx) => !e.context || new RegExp(DICT.context[e.context] || e.context).test(ctx);
// loose: 사전 이름표(네 글자 이상)가 글 안에 들어 있으면 맞춘다. 큰 제목처럼 긴 이름표에 쓴다
function match(label, ctx = '', loose = false) {
  for (const k of [...new Set([norm(label), norm(noParen(label))])]) {
    if (!k || k.length > 16) continue;
    const ok = DICT.elements.filter(e => e.key !== '과정' && e.labels.some(l => norm(l) === k))
      .filter(e => ctxOk(e, ctx) || (k.length >= 4 && owners.get(k) === 1));
    const e = ok.find(e => e.context) || ok[0];
    if (e) return e;
  }
  if (!loose) return null;
  const k = norm(noParen(label));
  if (k.length < 4 || k.length > 24) return null;
  let best = null, len = 0;
  for (const e of DICT.elements) for (const l of e.labels) {
    const n = norm(l);
    if (e.key !== '과정' && n.length >= 4 && n.length > len && k.includes(n) && ctxOk(e, ctx)) { best = e; len = n.length; }
  }
  return best;
}

const first = (re, s) => { const m = s.match(re); return m ? +m[1] : null; };
const style = px => ({ pr: first(/paraPrIDRef="(\d+)"/, px), cp: first(/charPrIDRef="(\d+)"/, px) });
const paraTexts = cellXml => cellParas(cellXml).paras.map(px => ownText(strip(px).flat));
const short = (s, n = 30) => (s.length > n ? s.slice(0, n) + '…' : s);
const TITLE = /과정안|지도안|수업안/;

// 과정 표 머리글: 사전 이름표이거나 단계·활동·유의점·시간 같은 말이 든 짧은 칸
const procHead = tx => { const k = norm(tx); return k.length > 0 && k.length <= 16 && (PROC.has(k) || /단계|과정|교수학습|활동|유의점|자료|시간|시량|학습요소/.test(k)); };

function procOf(t, T) {
  const rows = [...new Set(t.cells.map(c => c.r))].sort((a, b) => a - b);
  const hr = rows.filter(r => { const h = t.cells.filter(c => c.r === r && procHead(c.text)); return h.length >= 2 && h.some(c => /활동|교수학습/.test(norm(c.text))); });
  if (!hr.length) return null;
  const headRows = [hr[0], ...(rows.includes(hr[0] + 1) && t.cells.filter(c => c.r === hr[0] + 1 && procHead(c.text)).length >= 2 ? [hr[0] + 1] : [])];
  const heads = t.cells.filter(c => headRows.includes(c.r) && procHead(c.text));
  const role = k => /학습요소/.test(k) ? 'elements' : /단계|과정/.test(k) && !/활동|교수학습/.test(k) ? 'stage'
    : /유의점|자료/.test(k) ? 'notes' : /^(시간|시량|분)$/.test(k) ? 'time' : 'activity';
  const cols = {};
  for (const h of heads.sort((a, b) => a.c - b.c)) {
    const r = role(norm(h.text));
    // 교수·학습 활동 아래에 교사/학생으로 다시 나뉘면 아래 행 것을 쓴다
    if (r === 'activity' && h.cs > 1 && heads.some(o => o.r > h.r && o.c >= h.c && o.c < h.c + h.cs)) continue;
    (cols[r] = cols[r] || []).push({ c: h.c, label: h.text.replace(/\s+/g, ' ') });
  }
  const firstRow = Math.max(...headRows.map(r => Math.max(...t.cells.filter(c => c.r === r).map(c => c.r + c.rs))));
  const stageC = cols.stage ? cols.stage[0].c : 0;
  const stages = t.cells.filter(c => c.r >= firstRow && c.c === stageC).map(c => {
    const tx = c.text.replace(/\s+/g, ' ');
    const known = DICT.stages.find(s => norm(tx).includes(s));
    const tm = tx.match(/(\d{1,2})\s*[′'´`’‘분]/);
    return { r: c.r, rs: c.rs, name: known || tx.split(/[\s(]/)[0] || '', known: !!known, time: tm ? +tm[1] : null };
  });
  // 활동 칸의 줄 기호와 글자 모양
  const marks = {};
  const actC = (cols.activity || [])[0];
  if (actC) for (const c of t.cells.filter(c => c.r >= firstRow && c.c === actC.c)) {
    cellParas(c.xml).paras.forEach(px => {
      const tx = ownText(strip(px).flat), m = tx.match(/^(\s*)([◎◦○•·ㆍ\-–▣▶►※■□▪◆◇☞⚬])/);
      if (m && !marks[m[2]]) marks[m[2]] = { cp: style(px).cp, pr: style(px).pr, indent: m[1], 예: short(tx.trim(), 24) };
    });
  }
  const inner = T.filter(o => o.nested && o.start > t.start && o.end < t.end);
  const score = heads.length + 3 * stages.filter(s => s.time != null).length + 2 * stages.filter(s => s.known).length;
  return { table: t, cols, firstRow, stages, marks, inner, score, total: stages.reduce((a, s) => a + (s.time || 0), 0) };
}

function analyze(file, conf = {}) {
  const entries = readZip(file);
  const sec = entries.find(e => e.name === 'Contents/section0.xml').data.toString('utf8');
  const header = (entries.find(e => e.name === 'Contents/header.xml') || { data: Buffer.from('') }).data.toString('utf8');
  const ps = analyse(sec);
  const tables = allTables(sec);
  const tops = tables.filter(t => !tables.some(o => o.start < t.start && o.end > t.end));
  const topNum = new Map(tops.map((t, i) => [t.start, i + 1]));
  const body = ps.filter(p => p.where === '본문' && p.text.trim());
  const idsIn = (a, b) => ps.filter(p => p.start > a && p.start < b).map(p => p.id);

  const T = tables.map((t, i) => {
    const parent = tables.filter(o => o.start < t.start && o.end > t.end).pop();
    const head = body.filter(p => p.start < (parent || t).start).pop();
    const cells = topCells(sec.slice(t.start, t.end)).map(c => {
      const paras = cellParas(c.xml).paras, texts = paraTexts(c.xml);
      return { ...c, start: c.start + t.start, end: c.end + t.start, texts, text: texts.join('\n').trim(), first: style(paras[0] || '') };
    });
    return { n: i + 1, top: topNum.get(t.start) || null, start: t.start, end: t.end, nested: !!parent, head: head ? head.text.trim() : '', cells };
  });
  const loc = (t, c) => (t.top ? `표${t.top} r${c.r}c${c.c}` : `안쪽 표(form 표${t.n}) r${c.r}c${c.c}`);

  // ---- 교수·학습 과정 표: 머리글 행이 있는 표 가운데 단계 이름·시간이 가장 잘 맞는 것 (단원 지도 계획 표와 가른다)
  const proc = T.map(t => procOf(t, T)).filter(Boolean).sort((a, b) => b.score - a.score)[0] || null;
  const skip = new Set(proc ? [proc.table, ...proc.inner] : []);

  // ---- 큰 제목: 본문 짧은 문단, 그리고 번호 상자 같은 한 줄짜리 표
  // 제목: 과정안·지도안·수업안이 든 짧은 글 가운데 문서에서 가장 앞의 것 (본문 문단·글상자·표 칸)
  const tc = [...ps.filter(p => p.where === '본문' || p.where === '도형').map(p => ({ id: p.id, text: p.text.trim() })), ...T.flatMap(t => t.cells.map(c => ({ id: idsIn(c.start, c.end)[0], text: c.text.trim(), c })))]
    .filter(x => x.id != null && TITLE.test(x.text) && x.text.length <= 40).sort((a, b) => a.id - b.id);
  const title = tc[0] ? { id: tc[0].id, text: tc[0].text } : null;
  if (tc[0] && tc[0].c) tc[0].c.title = true;
  const heads = [], marks = [];
  for (const p of body) {
    const tx = p.text.trim();
    if (title && p.id === title.id) continue;
    if (tx.length > 30) continue;
    const e = match(tx, tx, true);
    if (e) { heads.push({ key: e.key, group: e.group, fill: e.fill, text: tx, at: `@${p.id}`, id: p.id }); marks.push({ start: p.start, e }); }
  }
  for (const t of T) {
    if (t.nested || skip.has(t) || new Set(t.cells.map(c => c.r)).size !== 1 || t.cells.length > 4) continue;
    const c = t.cells.filter(c => norm(c.text) && !/^\d+$/.test(norm(c.text))).sort((a, b) => b.text.length - a.text.length)[0];
    if (!c) continue;
    if (c.title) { t.done = true; continue; }
    const e = match(c.text, c.text, true);
    if (!e && c.text.length > 30) continue; // 안내 글 상자
    heads.push({ key: e ? e.key : '', group: e ? e.group : '', fill: e ? e.fill : '', text: c.text.replace(/\s+/g, ' '), at: loc(t, c), id: idsIn(c.start, c.end)[0] });
    marks.push({ start: t.start, e });
    t.done = true;
  }
  heads.sort((a, b) => a.id - b.id); marks.sort((a, b) => a.start - b.start);
  // 큰 절(단원 개관·학생 실태 같은) 아래 표는 내용이라 처음 보는 칸으로 세지 않는다
  const inBody = t => { const m = marks.filter(m => m.start < t.start).pop(); return !!(m && m.e && m.e.body); };

  // ---- 이름표 칸 → 요소, 내용 칸
  const found = [], unknown = [], boxes = [];
  for (const t of T) {
    if (skip.has(t) || t.done) continue;
    const at = (r, c) => t.cells.find(o => o.r <= r && o.r + o.rs > r && o.c <= c && o.c + o.cs > c);
    const rightOf = c => t.cells.find(o => o.c === c.c + c.cs && o.r <= c.r && o.r + o.rs > c.r);
    // 맥락: 표 바로 위 짧은 제목, 표 첫 칸(짧을 때), 같은 행 왼쪽 칸들. 긴 안내 글이나 문서 제목의 '평가'는 맥락으로 치지 않는다
    const he = t.head.length <= 30 ? match(t.head, t.head, true) : null;
    const ctxOf = c => [he && /평가|판서/.test(he.group) ? t.head : '',t.cells[0] && t.cells[0].text.length <= 15 ? t.cells[0].text : '', ...t.cells.filter(o => o.c < c.c && o.r <= c.r && o.r + o.rs > c.r).map(o => o.text)].join(' ');
    const labels = new Map(), dests = new Set(), used = new Set();
    const label = (c, loose) => {
      const line = c.texts.find(x => x.trim()) || '', ctx = ctxOf(c);
      const whole = match(c.text, ctx);
      if (whole) return { e: whole };
      if (c.texts.filter(x => x.trim()).length > 1) { const e = match(line, ctx); if (e) return { e, inline: true }; }
      const pre = line.match(/^\s*([^:：]{1,10}?)\s*[:：]/);
      if (pre) { const e = match(pre[1], ctx); if (e) return { e, inline: true, prefix: pre[0] }; }
      if (loose && c.text.length <= 24) { const e = match(c.text, ctx, true); if (e) return { e }; }
      return null;
    };
    const destOf = c => {
      const right = rightOf(c), below = t.cells.find(o => o.r === c.r + c.rs && o.c <= c.c && o.c + o.cs > c.c);
      if (right && !labels.has(right)) return [right, '오른쪽'];
      if (below && !labels.has(below)) return [below, '아래']; // 오른쪽도 이름표면 머리글 줄: 값은 아래 행
      return [null, ''];
    };
    for (const c of t.cells) { if (c.title) continue; const l = label(c, false); if (l) labels.set(c, l); }
    for (const c of t.cells) if (!labels.has(c)) { const d = [...labels].some(([lc, l]) => !l.inline && destOf(lc)[0] === c); if (d) dests.add(c); }
    for (const c of t.cells) if (!labels.has(c) && !dests.has(c) && !c.title) { const l = label(c, true); if (l) labels.set(c, l); }

    const push = (key, e, lab, c, dest, how, l = {}) => {
      const f = { key, group: e.group, fill: e.fill, label: lab, at: loc(t, c), table: t.n, how };
      if (dest) {
        const tx = l.prefix ? [dest.texts.join(' ').replace(l.prefix, '')] : l.inline ? dest.texts.slice(1) : dest.texts;
        const px = cellParas(dest.xml).paras, sx = l.inline && !l.prefix ? px[1] || px[0] : px[0];
        Object.assign(f, { to: loc(t, dest), r: dest.r, c: dest.c, w: dest.w - (dest.ml || 0) - (dest.mr || 0), ...style(sx || ''),ids: idsIn(dest.start, dest.end), sample: short(tx.join(' ').replace(/\s+/g, ' ').trim()) });
        used.add(dest);
      } else f.to = '(내용 칸을 못 찾음)';
      found.push(f); used.add(c);
    };
    for (const [c, l] of labels) {
      if (used.has(c)) continue;
      const lab = c.text.replace(/\s+/g, ' ');
      if (l.inline) { push(l.e.key, l.e, short(lab, 24), c, c, l.prefix ? `같은 칸('${l.prefix.trim()}' 뒤)` : '같은 칸(이름표 아래 줄)', l); continue; }
      // 여러 행에 걸친 이름표 오른쪽에 짧은 칸이 줄지어 있으면 하위 이름표 (교수·학습 자료 → 교사/학생, 평가 기준 → 상/중/하)
      const subs = t.cells.filter(o => o.c === c.c + c.cs && o.r >= c.r && o.r < c.r + c.rs);
      if (c.rs > 1 && subs.length >= 2 && subs.every(o => { const k = norm(o.text); return k.length >= 1 && k.length <= 10 && !BOX.test(o.text) && rightOf(o); })) {
        used.add(c);
        for (const o of subs) {
          const m = match(o.text, ctxOf(o) + ' ' + c.text), se = m || l.e;
          push(!m ? `${l.e.key}.${norm(o.text)}` : se.key, se, `${lab} > ${o.text.replace(/\s+/g, ' ')}`, o, rightOf(o), '오른쪽');
        }
        continue;
      }
      const [dest, how] = destOf(c);
      if (l.e.fill === '그대로' || (!dest && rightOf(c) && labels.has(rightOf(c)))) { used.add(c); continue; }
      // 내용 칸이 없거나 그 칸 안에 표가 있으면 칸이 아니라 절 제목이다
      if (!dest || dest.xml.includes('<hp:tbl ')) {
        heads.push({ key: l.e.key, group: l.e.group, fill: l.e.fill, text: lab, at: loc(t, c), id: idsIn(c.start, c.end)[0] });
        used.add(c); continue;
      }
      push(l.e.key, l.e, short(lab, 24), c, dest, how);
    }
    // 머리글(평가 기준 같은)이 아래 칸을 잡았는데 그 칸이 다른 이름표(매우잘함 같은)의 오른쪽 칸이면 머리글 쪽을 뺀다
    for (const f of found.filter(f => f.table === t.n && f.how === '아래')) {
      if (found.some(o => o !== f && o.table === t.n && o.to === f.to && o.how === '오른쪽')) found.splice(found.indexOf(f), 1);
    }
    // 수준 이름(매우잘함/잘함/보통, 상/중/하, A/B/C)이 한 표에서 겹치면 위에서부터 상·중·하로 다시 붙인다
    const lv = found.filter(f => f.table === t.n && /^평가\.(상|중|하)$/.test(f.key));
    if (new Set(lv.map(f => f.key)).size < lv.length) lv.sort((a, b) => a.r - b.r).forEach((f, i) => { f.key = `평가.${['상', '중', '하'][i] || `수준${i + 1}`}`; });
    for (const c of t.cells) {
      if (BOX.test(c.text)) {
        const opts = c.text.split(/[☐☑□■]/).slice(1).map(s => s.trim().split(/\s{2,}|\n/)[0].trim()).filter(Boolean);
        if (opts.length >= 2) boxes.push({ at: loc(t, c), table: t.n, r: c.r, c: c.c, ids: idsIn(c.start, c.end), opts, owner: (found.find(f => f.to === loc(t, c)) || {}).key || '' });
      }
    }
    // 처음 보는 이름표 칸: 짧고, 사전에 없고, 바로 왼쪽 칸의 값도 아닌 칸
    if (inBody(t)) continue;
    const cand = new Set();
    for (const c of [...t.cells].sort((a, b) => a.r - b.r || a.c - b.c)) {
      if (used.has(c) || labels.has(c) || c.title) continue;
      const k = norm(c.text);
      if (!k || k.length > 12 || /^\d+$/.test(k) || /\d{2,}/.test(k) || BOX.test(c.text) || /^[○0]+$/.test(k)) continue;
      const left = c.c > 0 ? at(c.r, c.c - 1) : null;
      if (left && (cand.has(left) || labels.has(left))) continue;
      cand.add(c);
      unknown.push({ text: c.text.replace(/\s+/g, ' '), at: loc(t, c), table: t.n, r: c.r, c: c.c, ids: idsIn(c.start, c.end) });
    }
  }

  // ---- 양식 종류와 빠진 요소
  const has = new Set([...found.map(f => f.key.split('.')[0] === '평가' || f.key.startsWith('칠판') ? f.key : f.key.split('.')[0]), ...heads.map(h => h.key).filter(Boolean), ...(proc ? ['과정'] : [])]);
  // 단원(차시)처럼 괄호 속 이름표도 있는 것으로 친다
  for (const f of found) for (const m of f.label.matchAll(/[(（]([^)）]+)[)）]/g)) { const e = match(m[1]); if (e) has.add(e.key); }
  if (has.has('자료_교사') || has.has('자료_학생')) has.add('자료');
  const kind = DICT.elements.some(e => e.group === '세안' && e.body && has.has(e.key)) ? '세안' : '약안';
  const traps = trapsOf(sec, ps);
  const widths = widthsOf(found, proc, header);
  const a = { file, kind, title, tables: T.length, found, proc, boxes, heads, unknown, has, traps, widths };
  a.score = understand(a, conf); a.conf = conf;
  return a;
}

// ---- 글자 함정: 눈으로는 같아 보여 글 찾기·바꾸기가 어긋나는 것 (hwpx-jkf87 map_preflight.py의 생각을 빌림)
function trapsOf(sec, ps) {
  const out = [];
  const text = ps.map(p => p.text).join('\n');
  const dots = [['·', 'U+00B7'], ['‧', 'U+2027'], ['․', 'U+2024'], ['ㆍ', 'U+318D'], ['∙', 'U+2219']]
    .map(([c, u]) => [c, u, text.split(c).length - 1]).filter(x => x[2]);
  if (dots.length > 1) out.push({ kind: '섞인 가운뎃점', note: dots.map(([c, u, n]) => `${c}(${u}) ${n}번`).join(', ') + ' — 글을 찾을 때는 dump의 글자를 그대로 복사해 쓴다' });
  const shy = ps.filter(p => p.text.includes('­'));
  if (shy.length) out.push({ kind: '보이지 않는 하이픈', note: `${shy.length}문단 (예: @${shy[0].id}). 예상 반응 줄 앞머리로 쓰는 양식이 있다. 새 줄도 같은 글자로 시작한다`, ids: shy.map(p => p.id) });
  const ctl = [];
  for (const p of ps) {
    const px = sec.slice(p.start, sec.indexOf('</hp:p>', p.start));
    if (/<hp:(fwSpace|lineBreak)\b/.test(px)) ctl.push(p.id);
  }
  if (ctl.length) out.push({ kind: '문단 안 줄바꿈·고정폭 빈칸', note: `${ctl.length}문단 (예: @${ctl[0]}). 바꿔 쓰면 사라지니 문단을 나눠 쓴다`, ids: ctl });
  const link = [];
  for (const m of sec.matchAll(/<hp:fieldBegin [^>]*type="HYPERLINK"/g)) { const p = ps.filter(q => q.start < m.index).pop(); if (p) link.push(p.id); }
  if (link.length) out.push({ kind: '링크 모양 문단', note: `${link.length}곳 (예: @${link[0]}). 이 문단에 다른 글을 쓰면 파란 밑줄이 남으니 (삭제)하고 옆 문단을 쓴다`, ids: link });
  return out;
}

// ---- 칸 너비: 내용 칸의 폭과 글자 크기로 한 줄에 들어가는 한글 글자 수를 어림한다
function widthsOf(found, proc, header) {
  const ch = {};
  for (const m of header.matchAll(/<hh:charPr id="(\d+)" height="(\d+)"[\s\S]*?<\/hh:charPr>/g)) {
    const ratio = +((m[0].match(/<hh:ratio hangul="(\d+)"/) || [0, 100])[1]), sp = +((m[0].match(/<hh:spacing hangul="(-?\d+)"/) || [0, 0])[1]);
    ch[m[1]] = +m[2] * ratio / 100 * (1 + sp / 100);
  }
  const cpl = (w, cp) => (w > 0 && ch[cp] ? Math.floor(w / ch[cp]) : null);
  const out = [];
  for (const f of found) if (f.w) out.push({ key: f.key, at: f.to, cpl: cpl(f.w, f.cp) });
  if (proc) for (const [role, cols] of Object.entries(proc.cols)) for (const col of cols) {
    const c = proc.table.cells.find(x => x.r === proc.firstRow && x.c === col.c) || proc.table.cells.find(x => x.r >= proc.firstRow && x.c === col.c);
    if (!c) continue;
    const px = cellParas(c.xml).paras, sx = px.find(p => ownText(strip(p).flat).trim()) || px[0] || '';
    out.push({ key: `과정.${col.label}`, at: `과정 표 c${col.c}`, cpl: cpl(c.w - (c.ml || 0) - (c.mr || 0), style(sx).cp), role });
  }
  return out;
}

// ---- 양식 이해 점수: 자동 85점 + 판단 15점(양식의 성격, Claude). 85점 이상이고 0점 항목이 없어야 지도안을 쓴다
// conf(확인 파일): 선생님께 여쭙거나 Claude가 dump로 확인한 것. 확인한 만큼 점수를 돌려준다
//   { "labels": { "AI 활용 팁 (학생용)": "유의점" | "그대로" }, "pairs": ["학습 목표"], "rules": "규칙.md 또는 확인한 내용" }
function understand(a, conf = {}) {
  const rows = [], cl = conf.labels || {}, ok = new Set(conf.pairs || []);
  const told = u => cl[u.text] !== undefined || cl[u.at] !== undefined;
  const unk = a.unknown.filter(u => !told(u)).length + a.heads.filter(h => !h.key && !told(h)).length;
  const known = a.found.length + a.heads.filter(h => h.key).length + a.unknown.filter(told).length + a.heads.filter(h => !h.key && told(h)).length;
  rows.push(['칸 알아보기', known + unk ? Math.round(25 * known / (known + unk)) : 0, 25, unk ? `처음 보는 칸 ${unk}개` : '']);
  const dupKeys = new Set(), seen = new Set();
  for (const f of a.found) { const k = f.table + ':' + f.key; if (seen.has(k) && !ok.has(f.key)) dupKeys.add(f.key); seen.add(k); }
  const miss = a.found.filter(f => f.r == null && !ok.has(f.key)).length;
  // 글을 써야 하는 요소인데 내용 칸이 한 줄 세 글자도 안 되면 짝을 잘못 잡았을 수 있다
  const tiny = a.widths.filter(x => x.cpl != null && x.cpl <= 3 && !x.role && !ok.has(x.key) && (a.found.find(f => f.key === x.key) || {}).fill === 'Claude');
  rows.push(['내용 칸 짝', Math.max(0, 15 - 3 * miss - 2 * dupKeys.size - 2 * tiny.length), 15, [miss ? `못 찾은 내용 칸 ${miss}` : '', dupKeys.size ? `같은 표에서 두 번 잡힌 요소: ${[...dupKeys].join(', ')}` : '', tiny.length ? `너무 좁은 내용 칸(짝 확인): ${tiny.map(x => `${x.key} ${x.at}`).join(', ')}` : ''].filter(Boolean).join(', ')]);
  let pr = 0, prn = [];
  if (a.proc) {
    pr += 8;
    if (a.proc.cols.activity) pr += 3; else prn.push('활동 열 못 찾음');
    if (a.proc.cols.stage || a.proc.stages.some(s => s.known)) pr += 3; else prn.push('단계 열 못 찾음');
    const times = a.proc.stages.filter(s => s.time != null);
    if (times.length && [40, 45, 80, 90].includes(a.proc.total)) pr += 6;
    else if (!times.length) { pr += 3; prn.push('단계 시간이 비어 있어 합을 못 봄'); }
    else prn.push(`단계 시간 합 ${a.proc.total}분`);
  } else prn.push('과정 표 못 찾음');
  rows.push(['과정 표', pr, 20, prn.join(', ')]);
  const mk = a.proc ? Object.keys(a.proc.marks).length : 0;
  const noteSym = a.proc && a.proc.cols.notes ? /[☐□※㉶-]/.test(a.proc.cols.notes.map(c => c.label).join('') + a.proc.table.cells.filter(c => c.c === a.proc.cols.notes[0].c).map(c => c.text).join('')) : false;
  rows.push(conf.rules ? ['줄 규칙', 10, 10, `확인함: ${short(String(conf.rules), 30)}`]
    : ['줄 규칙', (mk ? 6 : 0) + (noteSym ? 4 : 0), 10, [mk ? '' : '활동 줄 기호를 못 읽음(예시 글이 없는 빈 양식이면 규칙.md나 선생님께 확인)', noteSym ? '' : '자료·유의점 기호 못 읽음'].filter(Boolean).join(', ')]);
  rows.push(['글자 함정', 5, 5, a.traps.length ? a.traps.map(t => t.kind).join(', ') + ' 찾아 둠' : '없음']);
  const w = a.widths.filter(x => x.cpl != null), tot = a.widths.length;
  rows.push(['칸 너비', tot ? Math.round(10 * w.length / tot) : 0, 10, (w.filter(x => x.cpl <= 12).length ? `좁은 칸 ${w.filter(x => x.cpl <= 12).length}곳` : '') ]);
  const auto = rows.reduce((s, r) => s + r[1], 0);
  return { rows, auto, max: 85 };
}


function missing(a, kind) {
  return DICT.elements.filter(e => e.need.includes(kind) && !a.has.has(e.key)).map(e => e.key);
}

function report(a, kind) {
  const L = [], ids = x => (x && x.length ? `@${x[0]}${x.length > 1 ? `–@${x[x.length - 1]}` : ''}` : '');
  L.push(`# 양식 분석: ${path.basename(a.file)}`, '');
  L.push(`- 종류: **${kind}**${kind === a.kind ? ' (양식에서 짐작)' : ' (지정)'} · 표 ${a.tables}개 (안쪽 표 포함)`);
  if (a.title) L.push(`- 제목 문단: @${a.title.id} ${a.title.text}`);
  L.push('', `## ① 찾은 요소 (${a.found.length})`, '', '| 요소 | 채우는 법 | 이름표 | 위치 → 내용 칸 | @id | 양식에 든 글 |', '|---|---|---|---|---|---|');
  for (const f of a.found) L.push(`| ${f.key} | ${f.fill} | ${f.label} | ${f.at} → ${f.how ? `${f.how} ` : ''}${f.to} | ${ids(f.ids)} | ${f.sample || ''} |`);
  L.push('', '## ② 교수·학습 과정 표');
  if (!a.proc) L.push('', '못 찾음. 단계·활동·자료 머리글이 있는 표가 없습니다. 과정이 글로만 쓰인 양식이면 ② 바꿔 쓰기로 합니다.');
  else {
    const p = a.proc;
    L.push('', `- 위치: ${p.table.top ? `표${p.table.top}` : '안쪽 표'} (form 표${p.table.n}), 내용은 r${p.firstRow}부터`);
    L.push(`- 열: ${Object.entries(p.cols).map(([k, v]) => `${{ stage: '단계', elements: '학습 요소', activity: '활동', notes: '자료·유의점', time: '시간' }[k]} ${v.map(x => `c${x.c} '${x.label}'`).join(', ')}`).join(' / ')}`);
    L.push(`- 단계: ${p.stages.map(s => `${s.name}${s.time != null ? `(${s.time}′)` : ''} r${s.r}`).join(' → ')}${p.total ? ` · 합 ${p.total}분` : ''}`);
    const mk = Object.entries(p.marks);
    if (mk.length) L.push(`- 활동 줄 기호: ${mk.map(([m, v]) => `'${m}' 글자 모양 ${v.cp}${v.indent ? ` 들여쓰기 ${v.indent.length}` : ''} (예: ${v.예})`).join(' / ')}`);
    if (p.inner.length) L.push(`- 안에 든 표 ${p.inner.length}개: ${p.inner.map(t => `form 표${t.n} '${short(t.cells.map(c => c.text).join(' ').trim(), 20)}'`).join(', ')} (학습 문제 상자일 수 있음)`);
  }
  L.push('', `## ③ 고르는 칸 (${a.boxes.length})`);
  for (const b of a.boxes) L.push(`- ${b.at} ${ids(b.ids)}${b.owner ? ` [${b.owner}]` : ''}: ${b.opts.join(' / ')}`);
  L.push('', `## ④ 큰 제목 (${a.heads.length})`);
  for (const h of a.heads) L.push(`- ${h.at}${h.at.startsWith('@') ? '' : ` @${h.id}`} ${h.text} → ${h.key ? `${h.key} (${h.fill})` : '사전에 없음'}`);
  L.push('', `## ⑤ 처음 보는 이름표 칸 (${a.unknown.length})`, '', '사전에 없는 짧은 칸입니다. 이름표인지, 무엇을 쓰는 칸인지 선생님께 여쭙니다. 자주 나오면 사전에 더합니다.');
  for (const u of a.unknown) L.push(`- ${u.at} ${ids(u.ids)}: ${u.text}`);
  const miss = missing(a, kind);
  L.push('', `## ⑥ ${kind}에 보통 있는데 이 양식에 없는 요소 (${miss.length})`, '', miss.length ? miss.join(', ') + ' — 양식이 일부러 뺀 것인지 확인합니다. 억지로 칸을 만들지 않습니다.' : '없음');
  L.push('', `## ⑦ 글자 함정 (${a.traps.length})`);
  for (const t of a.traps) L.push(`- ${t.kind}: ${t.note}`);
  const narrow = a.widths.filter(x => x.cpl != null && x.cpl <= 12);
  L.push('', `## ⑧ 칸 너비 (한 줄 한글 글자 수 어림, 좁은 칸 ${narrow.length})`);
  for (const x of a.widths) L.push(`- ${x.key} (${x.at}): ${x.cpl == null ? '못 셈' : `약 ${x.cpl}자`}${x.cpl != null && x.cpl <= 12 ? ' ← 좁음: 짧게 쓰고, 끝 한두 글자만 넘어가지 않게' : ''}`);
  const s = a.score;
  L.push('', `## ⑨ 양식 이해 점수: 자동 ${s.auto}/${s.max} + 판단 ?/15`, '', '| 항목 | 점수 | 메모 |', '|---|---|---|');
  for (const r of s.rows) L.push(`| ${r[0]} | ${r[1]}/${r[2]} | ${r[3] || ''} |`);
  if (a.conf && Object.keys(a.conf).length) L.push(`| (확인 파일 반영) | | 이름표 ${Object.keys(a.conf.labels || {}).length}개, 짝 ${(a.conf.pairs || []).length}개${a.conf.rules ? ', 줄 규칙' : ''} |`);
  L.push('| 양식의 성격 (Claude) | ?/15 | 약안·세안·공모 양식, 제출 규칙(블라인드·쪽수), 예시 글과 고정 안내문 구분 |');
  const zero = s.rows.filter(r => r[1] === 0).map(r => r[0]);
  L.push('', `85점 이상이고 0점 항목이 없으면 지도안을 쓴다.${zero.length ? ` 지금 0점: ${zero.join(', ')}.` : ''}${s.auto < 70 ? ' 자동 점수가 70 아래라 판단 점수를 다 받아도 모자란다: 처음 보는 칸·짝이 애매한 칸을 먼저 여쭙는다.' : ''}`);
  return L.join('\n') + '\n';
}

// ① 칸 채우기용 form.json 초안. 모양 번호(pr/cp)는 내용 칸 첫 문단 것이다
function draftForm(a) {
  const seen = new Map(), fields = [];
  for (const f of a.found) {
    if (f.r == null || f.how.startsWith('같은 칸')) continue;
    const n = (seen.get(f.key) || 0) + 1; seen.set(f.key, n);
    fields.push({ key: n > 1 ? `${f.key}_${n}` : f.key, table: f.table, r: f.r, c: f.c, pr: f.pr, cp: f.cp });
  }
  const form = { name: `${path.basename(a.file, '.hwpx')} (자동 초안: 확인 필요)`, note: 'analyze-form.js 초안. table은 문서 순서(안쪽 표 포함, 1부터). 같은 칸 이름표·고르는 칸은 넣지 않았다.' };
  if (a.title) form.title = { match: a.title.text, template: a.title.text };
  form.fields = fields;
  if (a.proc) {
    const p = a.proc, t = p.table, cellAt = (r, c) => t.cells.find(x => x.r === r && x.c === c);
    const col = (k, extra = {}) => { const c = p.cols[k] && p.cols[k][0]; if (!c) return undefined; const x = cellAt(p.firstRow, c.c); return { c: c.c, ...(x ? x.first : {}), ...extra }; };
    form.process = { table: t.n, firstRow: p.firstRow, rows: p.stages.length, shrink: true, stage: col('stage'), elements: col('elements'), notes: col('notes') };
    const act = col('activity');
    if (act) {
      const types = {}; for (const [m, v] of Object.entries(p.marks)) types[m] = { cp: v.cp, indent: v.indent };
      form.process.activity = { c: act.c, pr: act.pr, types, default: Object.keys(types)[0] || '◦' };
    }
    for (const k of Object.keys(form.process)) if (form.process[k] === undefined) delete form.process[k];
  }
  return form;
}

function draftQuestions(a, kind) {
  const L = [`# 질문지 초안: ${path.basename(a.file)} (${kind})`, '', '분석기가 만든 초안입니다. 틀(references/지도안.md 2절)에 양식 칸 요소를 더할 때 바탕으로 씁니다. 선생님 메모로 정해진 것은 묻지 않습니다.', ''];
  const by = fill => [...new Map([...a.found, ...a.heads].filter(f => f.fill === fill).map(f => [f.key, f])).values()];
  L.push('## 사실 (선생님만 아는 것, 모르면 ○)', ...by('사실').map(f => `- ${f.key}:`), '');
  L.push('## 골라 주세요');
  for (const f of [...by('하나'), ...by('여럿')]) {
    const b = a.boxes.find(x => x.owner === f.key);
    L.push(`- ${f.key} (${f.fill === '하나' ? '하나' : '여럿'})${b ? `: ${b.opts.map(o => `☐ ${o}`).join('  ')}` : ': 보기는 Claude가 교과·차시에 맞춰 냅니다'}`);
  }
  for (const b of a.boxes.filter(x => !x.owner)) L.push(`- ${b.at} 보기: ${b.opts.map(o => `☐ ${o}`).join('  ')}`);
  L.push('', '## Claude가 써서 보여 드림 (메모가 있으면 그대로 살림)', ...by('Claude').map(f => `- ${f.key}`), ...(a.proc ? ['- 교수·학습 과정: ' + a.proc.stages.map(s => s.name).join(' → ')] : []), '');
  if (a.unknown.length) {
    L.push('## 처음 보는 칸 (한 번만 여쭙니다)');
    for (const u of a.unknown) L.push(`- ${u.at} '${u.text}': 이름표인가요? 그렇다면 이 칸 옆(또는 아래)에는 무엇을 쓰나요?  ☐ 이름표 아님(그대로 둠)  ☐ 사실  ☐ 고르기  ☐ Claude가 씀`);
    L.push('');
  }
  const miss = missing(a, kind);
  if (miss.length) L.push('## 양식에 없는 요소', `- ${miss.join(', ')}: 이 양식에서는 쓰지 않는 것으로 보고 넣지 않습니다. 꼭 넣어야 하면 알려 주세요.`, '');
  return L.join('\n');
}

if (require.main === module) {
  const a = process.argv.slice(2), opt = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const vals = new Set(['-o', '--json', '--draft', '--kind', '--conf'].map(opt).filter(Boolean));
  const file = a.find(x => !x.startsWith('-') && !vals.has(x));
  if (!file) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 9).join('\n')); process.exit(2); }
  if (/\.hwp$/i.test(file)) { console.error('.hwp는 먼저 사본으로 바꿉니다: python hwp2hwpx.py 원본.hwp 사본.hwpx'); process.exit(2); }
  try {
    const conf = opt('--conf') && fs.existsSync(opt('--conf')) ? JSON.parse(fs.readFileSync(opt('--conf'), 'utf8')) : {};
    const rules = path.join(path.dirname(file), '규칙.md'); // 등록된 양식이면 규칙.md가 줄 규칙을 알려 준다
    if (!conf.rules && fs.existsSync(rules)) conf.rules = rules;
    const r = analyze(file, conf), kind = opt('--kind') || r.kind, md = report(r, kind);
    if (opt('-o')) fs.writeFileSync(opt('-o'), md); else process.stdout.write(md);
    if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify({ ...r, has: [...r.has], proc: r.proc && { ...r.proc, table: r.proc.table.n, inner: r.proc.inner.map(t => t.n) }, missing: missing(r, kind) }, null, 1));
    if (opt('--draft')) {
      const d = opt('--draft'); fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'form.draft.json'), JSON.stringify(draftForm(r), null, 2));
      fs.writeFileSync(path.join(d, '질문지_초안.md'), draftQuestions(r, kind));
      console.error(`초안 → ${d}/form.draft.json, 질문지_초안.md`);
    }
  } catch (e) { console.error('오류:', e.message); process.exitCode = 1; }
}
module.exports = { analyze, report, draftForm, draftQuestions, norm, match };
