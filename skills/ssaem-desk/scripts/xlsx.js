#!/usr/bin/env node
// 엑셀 양식(.xlsx, .xlsm) 읽기와 칸 채우기 (Node, 외부 패키지 없음). 서식·칸 합치기·테두리·수식·다른 시트는 그대로 두고 값만 넣는다.
//
//   node xlsx.js dump <양식.xlsx> [-o 엑셀칸.md]          시트·칸·이름표·빈 입력 칸·표 머리를 정리하고 채우기 초안(엑셀값.txt)을 만든다
//   node xlsx.js fill <양식.xlsx> <엑셀값.txt> [결과.xlsx|폴더] [--school 새솔초등학교]
//                                                    값 파일대로 채운 사본(원본은 그대로). 결과 이름이 없으면 '<양식 이름>(학교).xlsx'
//
// 값 파일(엑셀값.txt) 형식. #으로 시작하는 줄은 메모. 시트를 적지 않으면 첫 시트(또는 앞의 [시트] 줄의 시트).
//   [실태조사]                 이 줄 아래는 이 시트
//   B3: 새솔초등학교            칸 주소로
//   실태조사!C5: 412            시트를 함께
//   @학생 수: 412               이름표로: '학생 수'가 적힌 칸의 오른쪽 빈 칸(합친 칸은 건너뜀), 없으면 아래 칸
//   표 A9                       표: 다음 줄들을 A9부터 한 줄씩 아래로(빈 줄에서 끝)
//   | 1 | 아침 독서 | 전교생 | 412 | 0 | |
//   | 2 | 독서 토론 | 3~6학년 | ○ | 300,000 | |
//
// 숫자(쉼표 허용)는 숫자 칸으로, 나머지는 글자 칸으로 넣는다. ○는 모르는 값으로 글자 그대로 남긴다.
// 수식이 든 칸은 바꾸지 않는다(경고). 열 때 수식을 다시 계산하도록 표시한다.
// .xls(옛 형식)는 읽지 못한다: 엑셀에서 '다른 이름으로 저장 → Excel 통합 문서(.xlsx)'로 바꿔 달라고 한다.
'use strict';
const fs = require('fs');
const path = require('path');
const { readZip, writeZip } = require('./hwpx-zip');

// ---------------------------------------------------------------- 주소
const colNum = s => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colName = n => { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
const parseRef = ref => { const m = String(ref).toUpperCase().match(/^\$?([A-Z]{1,3})\$?(\d+)$/); if (!m) throw new Error(`칸 주소가 아님: ${ref}`); return { c: colNum(m[1]), r: +m[2] }; };
const refOf = (c, r) => `${colName(c)}${r}`;
const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');
const norm = s => String(s || '').replace(/\s+/g, '').replace(/[:：()（）*※]/g, '');
const attr = (tag, k) => { const m = tag.match(new RegExp(`\\s${k}="([^"]*)"`)); return m ? m[1] : null; };

// ---------------------------------------------------------------- 책 읽기
function open(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.xls') throw new Error('.xls(옛 엑셀 형식)는 읽지 못함: 엑셀에서 열어 \'다른 이름으로 저장 → Excel 통합 문서(.xlsx)\'로 바꿔 주세요');
  const entries = readZip(file);
  const get = n => { const e = entries.find(x => x.name === n); return e ? e.data.toString('utf8') : null; };
  const wb = get('xl/workbook.xml');
  if (!wb) throw new Error('엑셀 파일이 아님(xl/workbook.xml 없음)');
  const rels = get('xl/_rels/workbook.xml.rels') || '';
  const relMap = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) relMap[attr(m[0], 'Id')] = attr(m[0], 'Target');
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const t = m[0], rid = attr(t, 'r:id'), target = relMap[rid] || '';
    const p = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
    sheets.push({ name: unesc(attr(t, 'name')), path: p, hidden: /state="(hidden|veryHidden)"/.test(t) });
  }
  const sst = [];
  const ss = get('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) sst.push(unesc([...m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')));
  return { file, entries, get, sheets, sst };
}

// 시트 한 장: 줄·칸 목록과 합친 칸
const ROW_RE = /<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g;
const CELL_RE = /<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g;
function readSheet(book, sh) {
  const xml = book.get(sh.path);
  if (!xml) throw new Error(`시트를 찾지 못함: ${sh.name}`);
  const cells = new Map();
  const sd = xml.match(/<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/);
  for (const rm of (sd ? sd[1] : '').matchAll(ROW_RE)) {
    for (const cm of rm[0].matchAll(CELL_RE)) {
      const t = cm[0], open = t.match(/^<c\b[^>]*?\/?>/)[0], r = attr(open, 'r');
      if (!r) continue;
      const type = attr(open, 't'), f = t.match(/<f\b[^>]*?(?:\/>|>([\s\S]*?)<\/f>)/), v = t.match(/<v>([\s\S]*?)<\/v>/);
      let val = '';
      if (type === 's' && v) val = book.sst[+v[1]] || '';
      else if (type === 'inlineStr') val = unesc([...t.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
      else if (v) val = unesc(v[1]);
      cells.set(r, { ref: r, val, formula: f ? unesc(f[1] || '(공유 수식)') : null, style: attr(open, 's') });
    }
  }
  const merges = [...xml.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+\d+):([A-Z]+\d+)"/g)].map(m => { const a = parseRef(m[1]), b = parseRef(m[2]); return { c1: a.c, r1: a.r, c2: b.c, r2: b.r }; });
  return { name: sh.name, path: sh.path, xml, cells, merges };
}
const mergeOf = (s, c, r) => s.merges.find(m => c >= m.c1 && c <= m.c2 && r >= m.r1 && r <= m.r2);
const isBlank = v => !String(v || '').trim() || /^[○◯\s.·\-_/]+$/.test(String(v));   // 빈 칸, ○○○, ○○. ○○. 같은 자리 표시

// 이름표 칸 → 채울 칸: 오른쪽(같은 합친 칸은 건너뜀)의 첫 칸. 그 칸이 비었으면 그 칸, 아니면 아래 칸
function targetFor(s, ref) {
  const { c, r } = parseRef(ref);
  const m = mergeOf(s, c, r);
  const right = (m ? m.c2 : c) + 1, below = (m ? m.r2 : r) + 1;
  const top = (cc, rr) => { const mm = mergeOf(s, cc, rr); return mm ? refOf(mm.c1, mm.r1) : refOf(cc, rr); };
  const rRef = top(right, r), rCell = s.cells.get(rRef);
  if (!rCell || isBlank(rCell.val)) return rCell && rCell.formula ? null : rRef;
  const bRef = top(c, below), bCell = s.cells.get(bRef);
  if (!bCell || isBlank(bCell.val)) return bCell && bCell.formula ? null : bRef;
  return null;
}
function findLabel(s, label) {
  const want = norm(label);
  const hits = [...s.cells.values()].filter(x => x.val && !x.formula && norm(x.val) === want);
  if (hits.length) return hits[0].ref;
  const part = [...s.cells.values()].filter(x => x.val && !x.formula && norm(x.val).includes(want) && norm(x.val).length <= want.length + 6);
  return part.length ? part[0].ref : null;
}

// ---------------------------------------------------------------- dump
function dump(file) {
  const book = open(file);
  const L = [`# 엑셀 양식: ${path.basename(file)}`, '',
    `시트 ${book.sheets.length}장: ${book.sheets.map(s => s.name + (s.hidden ? '(숨김)' : '')).join(', ')}`, ''];
  const draft = ['# 엑셀값.txt — 채울 값을 적는다. 모르는 값은 ○. 칸 주소(B3:) 또는 이름표(@학생 수:)로.', '# 다 적으면: node xlsx.js fill <양식.xlsx> 엑셀값.txt <결과.xlsx>', ''];
  const out = { sheets: [] };
  for (const sh of book.sheets) {
    const s = readSheet(book, sh);
    const all = [...s.cells.values()].filter(x => x.val || x.formula);
    const sorted = all.sort((a, b) => parseRef(a.ref).r - parseRef(b.ref).r || parseRef(a.ref).c - parseRef(b.ref).c);
    L.push(`## [${s.name}]${sh.hidden ? ' (숨김)' : ''}`, '');
    if (!sorted.length) { L.push('(빈 시트)', ''); continue; }
    // 제목: 맨 위 합친 칸
    const title = sorted.find(x => { const { c, r } = parseRef(x.ref); const m = mergeOf(s, c, r); return m && m.c2 - m.c1 >= 2 && r <= 3; });
    if (title) L.push(`- 제목: ${title.val} (${title.ref})`);
    // 표 머리: 글자 칸이 3개 이상 이어진 줄
    const byRow = {};
    for (const x of sorted) (byRow[parseRef(x.ref).r] = byRow[parseRef(x.ref).r] || []).push(x);
    const tables = [];
    for (const [r, xs] of Object.entries(byRow)) {
      const txt = xs.filter(x => x.val && !x.formula && !isBlank(x.val) && isNaN(+String(x.val).replace(/,/g, '')));
      if (txt.length >= 3 && !(title && +r === parseRef(title.ref).r)) {
        const cs = txt.map(x => parseRef(x.ref).c);
        // 아래로 비었거나 번호만 있는 줄 수
        let n = 0, rr = +r + 1;
        while (rr < +r + 200) {
          const row = cs.map(c => s.cells.get(refOf(c, rr)));
          const hasFormula = row.some(x => x && x.formula), filled = row.filter(x => x && !isBlank(x.val)).length;
          if (hasFormula || (!row.some(Boolean) && !Object.keys(s.cells).length) || filled > 1 || (!row.some(Boolean) && rr > +r + 1 && n === 0)) break;
          if (!row.some(Boolean)) break;
          n++; rr++;
        }
        const pre = cs.map(c => { const x = s.cells.get(refOf(c, +r + 1)); return !!(x && !isBlank(x.val)); });   // 연번처럼 미리 적힌 칸
        tables.push({ row: +r, head: txt.map(x => `${x.ref} ${x.val}`), from: refOf(Math.min(...cs), +r + 1), rows: n, cols: txt.map(x => x.val), pre });
      }
    }
    const inTable = ref => tables.some(t => parseRef(ref).r === t.row);
    // 이름표와 채울 칸
    const pairs = [];
    for (const x of sorted) {
      if (!x.val || x.formula || inTable(x.ref) || x === title || isBlank(x.val) || !isNaN(+String(x.val).replace(/,/g, ''))) continue;
      if (String(x.val).length > 20 || /[.!?。]$|(요|다|오)$/.test(String(x.val).trim())) continue;   // 안내 문장은 이름표가 아님
      const t = targetFor(s, x.ref);
      if (t && !tables.some(tb => parseRef(t).r > tb.row && parseRef(t).r <= tb.row + tb.rows)) pairs.push({ label: x.val, at: x.ref, target: t, now: (s.cells.get(t) || {}).val || '' });
    }
    if (pairs.length) {
      L.push('', '### 채울 칸 (이름표 → 칸)', '', '| 이름표 | 칸 | 지금 값 |', '|---|---|---|', ...pairs.map(p => `| ${p.label} | ${p.target} | ${p.now || '(빈 칸)'} |`));
      draft.push(`[${s.name}]`, ...pairs.map(p => `${p.target}: ○    # ${p.label}`), '');
    }
    for (const t of tables) {
      L.push('', `### 표 (머리 ${t.row}줄)`, '', `- 머리: ${t.head.join(' · ')}`, `- 적을 자리: ${t.from}부터 ${t.rows ? `${t.rows}줄(미리 그려 둔 줄)` : '아래로'}`);
      draft.push(`[${s.name}]`, `# 표: ${t.cols.join(' | ')}${t.pre.some(Boolean) ? ` (빈 칸은 건너뜀: ${t.cols.filter((c, i) => t.pre[i]).join(', ')}은 양식에 이미 있음)` : ''}`, `표 ${t.from}`, `| ${t.cols.map((c, i) => (t.pre[i] ? '' : '○')).join(' | ')} |`, '');
    }
    const fx = sorted.filter(x => x.formula);
    if (fx.length) L.push('', `### 수식 칸 (바꾸지 않음, 열면 다시 계산)`, '', fx.map(x => `- ${x.ref}: =${x.formula}`).join('\n'));
    L.push('', '<details><summary>값이 있는 칸 모두</summary>', '', '| 칸 | 값 |', '|---|---|', ...sorted.map(x => `| ${x.ref} | ${x.formula ? '=' + x.formula : String(x.val).replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`), '', '</details>', '');
    out.sheets.push({ name: s.name, pairs, tables, formulas: fx.length });
  }
  return { md: L.join('\n'), draft: draft.join('\n'), info: out };
}

// ---------------------------------------------------------------- fill
function parseValues(text, firstSheet) {
  const ops = [];
  let sheet = firstSheet, table = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trimEnd();
    if (table) {
      if (/^\s*\|/.test(line)) {
        const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim());
        ops.push({ sheet: table.sheet, kind: 'row', at: refOf(table.c, table.r++), values: cells });
        continue;
      }
      table = null;
    }
    if (!line.trim() || /^\s*#/.test(line)) continue;
    let m;
    if ((m = line.match(/^\s*\[(.+)\]\s*$/))) { sheet = m[1]; continue; }
    if ((m = line.match(/^\s*표\s+(?:(.+?)!)?([A-Za-z]{1,3}\d+)\s*$/))) { const p = parseRef(m[2]); table = { sheet: m[1] || sheet, c: p.c, r: p.r }; continue; }
    if ((m = line.match(/^\s*@(?:(.+?)!)?(.+?)\s*[:：]\s?(.*)$/))) { ops.push({ sheet: m[1] || sheet, kind: 'label', label: m[2], value: m[3] }); continue; }
    if ((m = line.match(/^\s*(?:(.+?)!)?([A-Za-z]{1,3}\d+)\s*[:：]\s?(.*)$/))) { ops.push({ sheet: m[1] || sheet, kind: 'cell', at: m[2].toUpperCase(), value: m[3] }); continue; }
    throw new Error(`값 파일 줄을 읽지 못함: ${raw}`);
  }
  return ops;
}

// 시트 XML의 칸 하나를 바꾼다(없으면 만든다). 서식 번호(s)는 그대로.
function setCell(xml, ref, value, warn) {
  const { c, r } = parseRef(ref);
  const isNum = /^-?[\d,]*\.?\d+$/.test(String(value).trim()) && !/^0\d/.test(String(value).trim()) && String(value).replace(/,/g, '').length < 16;
  const body = v => (isNum ? `<v>${Number(String(v).replace(/,/g, ''))}</v>` : `<is><t xml:space="preserve">${xmlEsc(v)}</t></is>`);
  const make = s => `<c r="${ref}"${s ? ` s="${s}"` : ''}${isNum ? '' : ' t="inlineStr"'}>${body(value)}</c>`;
  const sdm = xml.match(/<sheetData\b[^>]*?(?:\/>|>([\s\S]*?)<\/sheetData>)/);
  if (!sdm) throw new Error('sheetData 없음');
  let rows = sdm[1] || '';
  const rowRe = new RegExp(`<row\\b[^>]*\\br="${r}"[^>]*?(?:\\/>|>[\\s\\S]*?<\\/row>)`);
  const rm = rows.match(rowRe);
  if (rm) {
    let row = rm[0];
    const cellRe = new RegExp(`<c\\b[^>]*\\br="${ref}"[^>]*?(?:\\/>|>[\\s\\S]*?<\\/c>)`);
    const cm = row.match(cellRe);
    if (cm) {
      if (/<f\b/.test(cm[0])) { warn.push(`${ref}: 수식 칸이라 바꾸지 않음`); return xml; }
      row = row.replace(cm[0], make(attr(cm[0].match(/^<c\b[^>]*?\/?>/)[0], 's')));
    } else {
      const rowStyle = /customFormat="1"/.test(row) ? attr(row.match(/^<row\b[^>]*?\/?>/)[0], 's') : null;
      if (/\/>$/.test(row) && !/<\/row>$/.test(row)) row = row.replace(/\/>$/, `>${make(rowStyle)}</row>`);
      else {
        // 열 차례에 맞게 끼워 넣는다
        const cellsIn = [...row.matchAll(/<c\b[^>]*\br="([A-Z]+)\d+"/g)];
        const after = cellsIn.find(x => colNum(x[1]) > c);
        if (after) { const i = row.indexOf(after[0]); row = row.slice(0, i) + make(rowStyle) + row.slice(i); }
        else row = row.replace(/<\/row>$/, make(rowStyle) + '</row>');
      }
    }
    rows = rows.replace(rm[0], row);
  } else {
    const nr = `<row r="${r}">${make(null)}</row>`;
    const later = [...rows.matchAll(/<row\b[^>]*\br="(\d+)"/g)].find(x => +x[1] > r);
    if (later) { const i = rows.indexOf(later[0]); rows = rows.slice(0, i) + nr + rows.slice(i); } else rows += nr;
  }
  return xml.replace(sdm[0], `<sheetData>${rows}</sheetData>`);
}

function fill(file, valuesText, out) {
  const book = open(file);
  if (!book.sheets.length) throw new Error('시트가 없음');
  const ops = parseValues(valuesText, book.sheets[0].name);
  const xmls = {}, warn = [], done = [];
  const sheetOf = name => {
    const sh = book.sheets.find(s => s.name === name) || book.sheets.find(s => norm(s.name) === norm(name));
    if (!sh) throw new Error(`시트를 찾지 못함: ${name} (있는 시트: ${book.sheets.map(s => s.name).join(', ')})`);
    if (!xmls[sh.path]) xmls[sh.path] = readSheet(book, sh).xml;
    return sh;
  };
  const fresh = sh => readSheet({ ...book, get: n => (n === sh.path ? xmls[sh.path] : book.get(n)) }, sh);
  for (const op of ops) {
    const sh = sheetOf(op.sheet);
    if (op.kind === 'label') {
      const s = fresh(sh), at = findLabel(s, op.label);
      if (!at) { warn.push(`[${sh.name}] 이름표 '${op.label}'를 찾지 못함`); continue; }
      const t = targetFor(s, at);
      if (!t) { warn.push(`[${sh.name}] '${op.label}'(${at}) 옆·아래에 빈 칸이 없음 → 칸 주소로 적어 주세요`); continue; }
      const w0 = warn.length; xmls[sh.path] = setCell(xmls[sh.path], t, op.value, warn); if (warn.length === w0) done.push(`[${sh.name}] ${t} ← ${op.value} (${op.label})`);
    } else if (op.kind === 'cell') {
      const s = fresh(sh), { c, r } = parseRef(op.at), m = mergeOf(s, c, r);
      const at = m ? refOf(m.c1, m.r1) : op.at;
      if (m && at !== op.at) warn.push(`[${sh.name}] ${op.at}는 합친 칸 안이라 ${at}에 넣음`);
      const w0 = warn.length; xmls[sh.path] = setCell(xmls[sh.path], at, op.value, warn); if (warn.length === w0) done.push(`[${sh.name}] ${at} ← ${op.value}`);
    } else if (op.kind === 'row') {
      const { c, r } = parseRef(op.at);
      op.values.forEach((v, i) => {
        if (v === '') return;
        const s = fresh(sh), ref = refOf(c + i, r), cur = s.cells.get(ref);
        if (cur && cur.formula) { warn.push(`[${sh.name}] ${ref}: 수식 칸이라 바꾸지 않음(표가 합계 줄까지 내려왔는지 확인)`); return; }
        xmls[sh.path] = setCell(xmls[sh.path], ref, v, warn);
      });
      done.push(`[${sh.name}] ${op.at} 줄 ← ${op.values.join(' | ')}`);
    }
  }
  // 열 때 수식 다시 계산
  let wb = book.get('xl/workbook.xml');
  if (/<calcPr\b/.test(wb)) wb = wb.replace(/<calcPr\b([^>]*?)\/>/, (t, a) => `<calcPr${a.replace(/\s*fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"/>`);
  else wb = wb.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
  const entries = book.entries.map(e => {
    if (xmls[e.name]) return { name: e.name, data: Buffer.from(xmls[e.name], 'utf8') };
    if (e.name === 'xl/workbook.xml') return { name: e.name, data: Buffer.from(wb, 'utf8') };
    return e;
  }).filter(e => e.name !== 'xl/calcChain.xml');            // 계산 차례 기록은 지워 두면 엑셀이 새로 만든다
  if (book.entries.some(e => e.name === 'xl/calcChain.xml')) {
    for (const e of entries) {
      if (e.name === '[Content_Types].xml') e.data = Buffer.from(e.data.toString('utf8').replace(/<Override\b[^>]*calcChain[^>]*\/>/, ''), 'utf8');
      if (e.name === 'xl/_rels/workbook.xml.rels') e.data = Buffer.from(e.data.toString('utf8').replace(/<Relationship\b[^>]*calcChain[^>]*\/>/, ''), 'utf8');
    }
  }
  if (path.resolve(out) === path.resolve(file)) throw new Error('원본에 덮어쓰지 않음: 결과 파일 이름을 따로 주세요');
  writeZip(out, entries);
  const left = ops.filter(o => /○/.test(o.value || (o.values || []).join(''))).length;
  return { done, warn, left, out };
}

module.exports = { open, readSheet, dump, fill, parseValues, targetFor, findLabel };

if (require.main === module) {
  const a = process.argv.slice(2);
  const take = k => { const i = a.indexOf(k); if (i < 0) return undefined; const v = a[i + 1]; a.splice(i, 2); return v; };
  const outMd = take('-o'), schoolArg = take('--school');
  try {
    if (a[0] === 'dump' && a[1]) {
      const r = dump(a[1]);
      const md = outMd || path.join(path.dirname(a[1]), '엑셀칸.md');
      const dr = path.join(path.dirname(md), '엑셀값.txt');
      fs.writeFileSync(md, r.md + '\n');
      if (!fs.existsSync(dr)) fs.writeFileSync(dr, r.draft + '\n');
      console.log(`엑셀 양식: 시트 ${r.info.sheets.length}장 — ${r.info.sheets.map(s => `${s.name}(채울 칸 ${s.pairs.length}, 표 ${s.tables.length}, 수식 ${s.formulas})`).join(', ')}`);
      console.log(`  → ${md}, ${dr}`);
    } else if (a[0] === 'fill' && a[2]) {
      // 결과 이름을 주지 않거나 폴더를 주면: 양식 이름 뒤에 학교 이름(naming.js)
      let out = a[3];
      if (!out || (fs.existsSync(out) && fs.statSync(out).isDirectory())) {
        const nm = require('./naming').submitName(path.basename(a[1]), { school: schoolArg });
        out = path.join(out || path.dirname(a[2]), nm.name);
        if (nm.warn) console.log('  ! ' + nm.warn);
      }
      const r = fill(a[1], fs.readFileSync(a[2], 'utf8'), out);
      console.log(`채움 ${r.done.length}곳 → ${r.out}`);
      r.done.forEach(d => console.log('  - ' + d));
      r.warn.forEach(w => console.log('  ! ' + w));
      if (r.left) console.log(`  ○로 남은 값이 있는 줄 ${r.left}개: 선생님께 물어 채운다`);
    } else { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 20).join('\n')); process.exitCode = 2; }
  } catch (e) { console.error('오류:', e.message); process.exitCode = 1; }
}
