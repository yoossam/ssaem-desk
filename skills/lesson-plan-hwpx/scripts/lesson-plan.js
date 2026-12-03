#!/usr/bin/env node
// 교수·학습 과정안 hwpx: 양식(form.json)과 내용(md)을 분리/결합한다.
//
//   node lesson-plan.js blank   <source.hwpx> <form.json> <out.hwpx>        내용 칸을 비운 양식 만들기
//   node lesson-plan.js fill    <template.hwpx> <form.json> <content.md> <out.hwpx>
//   node lesson-plan.js extract <filled.hwpx> <form.json> [out.md]          채워진 과정안에서 내용 md 뽑기
//   node lesson-plan.js check   <file.hwpx>                                 XML 짝·줄나눔 검사
//
// 원칙: header.xml 등 다른 파일은 바이트 그대로 두고 section0.xml의 지정 칸만 바꾼다.
'use strict';
const fs = require('fs');
const path = require('path');
const { readZip, writeZip } = require('./hwpx-zip');

// ---------------------------------------------------------------- xml helpers
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function tblEnd(s, ts) {
  let depth = 0, p = ts;
  for (;;) {
    const no = s.indexOf('<hp:tbl ', p + 1), nc = s.indexOf('</hp:tbl>', p + 1);
    if (nc < 0) throw new Error('unclosed table');
    if (no >= 0 && no < nc) { depth++; p = no; } else { if (!depth) return nc + 9; depth--; p = nc; }
  }
}
// all tables in document order (nested included): [{start, end}]
function allTables(s) {
  const out = []; let p = 0;
  for (;;) { const t = s.indexOf('<hp:tbl ', p); if (t < 0) return out; out.push({ start: t, end: tblEnd(s, t) }); p = t + 1; }
}
// end of the element that opens at `start` with tag <tag ...>, skipping nested tables
function elemEnd(s, start, tag) {
  const close = `</${tag}>`; let q = start;
  for (;;) {
    const n = s.indexOf('<hp:tbl ', q + 1), c = s.indexOf(close, q + 1);
    if (c < 0) throw new Error('unclosed ' + tag);
    if (n >= 0 && n < c) { q = tblEnd(s, n); continue; }
    return c + close.length;
  }
}
// top-level cells of a table xml string
function topCells(tbl) {
  const cells = []; let p = tbl.indexOf('>') + 1;
  for (;;) {
    const tc = tbl.indexOf('<hp:tc ', p); if (tc < 0) break;
    const nt = tbl.indexOf('<hp:tbl ', p);
    if (nt >= 0 && nt < tc) { p = tblEnd(tbl, nt); continue; }
    const end = elemEnd(tbl, tc, 'hp:tc');
    const xml = tbl.slice(tc, end);
    // read this cell's own address/size: strip nested tables first (they have their own cellAddr)
    let flat = xml, k;
    while ((k = flat.indexOf('<hp:tbl ')) >= 0) flat = flat.slice(0, k) + flat.slice(tblEnd(flat, k));
    const a = flat.match(/<hp:cellAddr colAddr="(\d+)" rowAddr="(\d+)"\/>/);
    const sp = flat.match(/<hp:cellSpan colSpan="(\d+)" rowSpan="(\d+)"\/>/);
    const sz = flat.match(/<hp:cellSz width="(\d+)" height="(\d+)"\/>/);
    const mg = flat.match(/<hp:cellMargin left="(\d+)" right="(\d+)" top="(\d+)" bottom="(\d+)"\/>/);
    cells.push({ start: tc, end, xml, c: +a[1], r: +a[2], cs: +sp[1], rs: +sp[2], w: +sz[1], h: +sz[2],
      ml: +mg[1], mr: +mg[2], mt: +mg[3], mb: +mg[4] });
    p = end;
  }
  return cells;
}
// top-level paragraphs inside a cell's subList
function cellParas(cellXml) {
  const o = cellXml.indexOf('>', cellXml.indexOf('<hp:subList')) + 1;
  const c = cellXml.lastIndexOf('</hp:subList>');
  const body = cellXml.slice(o, c);
  const paras = []; let p = 0;
  for (;;) { const s = body.indexOf('<hp:p ', p); if (s < 0) break; const e = elemEnd(body, s, 'hp:p'); paras.push(body.slice(s, e)); p = e; }
  return { open: cellXml.slice(0, o), close: cellXml.slice(c), paras };
}
// visible text of a paragraph (nested tables excluded)
function paraText(p) {
  let flat = p, k;
  while ((k = flat.indexOf('<hp:tbl ')) >= 0) flat = flat.slice(0, k) + flat.slice(tblEnd(flat, k));
  return unesc((flat.match(/<hp:t>([\s\S]*?)<\/hp:t>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join(''));
}

// ---------------------------------------------------------------- style metrics (from header.xml)
function loadStyles(header) {
  const ch = {}, pct = {};
  for (const m of header.matchAll(/<hh:charPr id="(\d+)" height="(\d+)"/g)) ch[m[1]] = +m[2];
  for (const m of header.matchAll(/<hh:paraPr id="(\d+)"[\s\S]*?<\/hh:paraPr>/g)) {
    const ls = m[0].match(/<hh:lineSpacing type="PERCENT" value="(\d+)"/);
    pct[m[1]] = ls ? +ls[1] : 160;
  }
  return { ch, pct };
}

// ---------------------------------------------------------------- paragraph builder
const dispW = c => (c.codePointAt(0) > 0x2000 ? 2 : 1);
function wrapStarts(text, capacity) {
  const chars = [...text]; const starts = [0];
  let w = 0, lastSpace = -1, ls = 0;
  for (let i = 0; i < chars.length; i++) {
    const cw = dispW(chars[i]);
    if (w + cw > capacity && i > ls) {
      const brk = lastSpace > ls ? lastSpace + 1 : i;
      starts.push(brk); ls = brk; lastSpace = -1;
      w = 0; for (let j = brk; j < i; j++) w += dispW(chars[j]);
    }
    if (chars[i] === ' ') lastSpace = i;
    w += cw;
  }
  return starts;
}
// runs: [{cp, text}] ; returns {xml, height}
function buildPara(st, pr, runs, horz, vpos) {
  runs = runs.filter(r => r.text !== '' ) ;
  const cps = runs.length ? runs.map(r => r.cp) : [];
  const vs = Math.max(...(cps.length ? cps : [null]).map(cp => st.ch[cp] || 1000), 600);
  const spacing = Math.round(vs * ((st.pct[pr] || 160) - 100) / 100);
  const step = vs + spacing;
  const text = runs.map(r => r.text).join('');
  const capacity = Math.max(4, Math.floor(horz / (vs / 2)));
  const starts = text ? wrapStarts(text, capacity) : [0];
  const segs = starts.map((tp, i) => `<hp:lineseg textpos="${tp}" vertpos="${vpos + i * step}" vertsize="${vs}" textheight="${vs}" baseline="${Math.round(vs * 0.85)}" spacing="${spacing}" horzpos="0" horzsize="${horz}" flags="${i ? 1441792 : 393216}"/>`).join('');
  const body = runs.length ? runs.map(r => `<hp:run charPrIDRef="${r.cp}"><hp:t>${esc(r.text)}</hp:t></hp:run>`).join('') : null;
  return { xml: `<hp:p id="0" paraPrIDRef="${pr}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${body}<hp:linesegarray>${segs}</hp:linesegarray></hp:p>`,
    height: starts.length * step, lines: starts.length, spacing };
}
const emptyRun = cp => ({ cp, text: '' });
function paraXmlEmpty(st, pr, cp, horz, vpos) {
  const p = buildPara(st, pr, [], horz, vpos);
  const vs = st.ch[cp] || 1000, spacing = Math.round(vs * ((st.pct[pr] || 160) - 100) / 100);
  const xml = `<hp:p id="0" paraPrIDRef="${pr}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="${cp}"/><hp:linesegarray><hp:lineseg textpos="0" vertpos="${vpos}" vertsize="${vs}" textheight="${vs}" baseline="${Math.round(vs * 0.85)}" spacing="${spacing}" horzpos="0" horzsize="${horz}" flags="393216"/></hp:linesegarray></hp:p>`;
  return { xml, height: vs + spacing, lines: 1, spacing };
}
// lines: array of {pr, runs} or special {raw, height}
function buildCellBody(st, cell, items) {
  const horz = cell.w - cell.ml - cell.mr;
  let v = 0, xml = '', lastSpacing = 0;
  for (const it of items) {
    let p;
    if (it.raw) p = it.raw(v, horz);
    else if (!it.runs.some(r => r.text)) p = paraXmlEmpty(st, it.pr, it.runs[0] ? it.runs[0].cp : 53, horz, v);
    else p = buildPara(st, it.pr, it.runs, horz, v);
    xml += p.xml; v += p.height; lastSpacing = p.spacing || 0;
  }
  return { xml, needed: v - lastSpacing + cell.mt + cell.mb };
}

// ---------------------------------------------------------------- table editing
// edits: Map "r,c" -> {items, mode: 'grow'|'fixed'|'shrink'}
function editTable(st, tbl, edits, warnings, label) {
  const cells = topCells(tbl);
  const newH = new Map();
  let out = '', p = 0;
  for (const cell of cells) {
    const e = edits.get(`${cell.r},${cell.c}`);
    let xml = cell.xml, h = cell.h;
    if (e) {
      const { open, close } = cellParas(cell.xml);
      const body = buildCellBody(st, cell, e.items);
      xml = open + body.xml + close;
      if (e.mode === 'shrink') h = body.needed;
      else if (e.mode === 'fixed') { if (body.needed > cell.h + 50) warnings.push(`${label} r${cell.r}c${cell.c}: 내용이 칸보다 김 (필요 ${body.needed} > 칸 ${cell.h}) — 한글에서 확인`); }
      else if (e.mode === 'keep') h = cell.h;
      else h = Math.max(cell.h, body.needed);
      if (e.mode === 'shrink') e.shrunk = true;
    }
    newH.set(cell, h);
    out += tbl.slice(p, cell.start) + xml; p = cell.end;
    cell.newXml = xml;
  }
  out += tbl.slice(p);
  // row normalisation
  const rowCnt = +tbl.match(/rowCnt="(\d+)"/)[1];
  const rowH = new Array(rowCnt).fill(0);
  const shrinkRows = new Set([...edits.values()].filter(e => e.shrunk).map(e => e.row));
  for (const cell of cells) if (cell.rs === 1) {
    const base = shrinkRows.has(cell.r) && !edits.get(`${cell.r},${cell.c}`) ? 0 : newH.get(cell);
    rowH[cell.r] = Math.max(rowH[cell.r], base);
  }
  for (const cell of cells) if (cell.rs > 1) {
    const sum = rowH.slice(cell.r, cell.r + cell.rs).reduce((a, b) => a + b, 0);
    if (newH.get(cell) > sum) rowH[cell.r + cell.rs - 1] += newH.get(cell) - sum;
  }
  for (let r = 0; r < rowCnt; r++) if (!rowH[r]) rowH[r] = 1000;
  // apply heights
  let res = '', q = 0;
  const cells2 = topCells(out);
  for (const cell of cells2) {
    const h = rowH.slice(cell.r, cell.r + cell.rs).reduce((a, b) => a + b, 0);
    // the cell's own cellSz is the last one (nested tables' cellSz come earlier, inside subList)
    const at = cell.xml.lastIndexOf('<hp:cellSz ');
    const xml = cell.xml.slice(0, at) + cell.xml.slice(at).replace(/(<hp:cellSz width="\d+" height=")\d+/, `$1${h}`);
    res += out.slice(q, cell.start) + xml; q = cell.end;
  }
  res += out.slice(q);
  const total = rowH.reduce((a, b) => a + b, 0);
  res = res.replace(/(<hp:sz width="\d+" widthRelTo="\w+" height=")\d+/, `$1${total}`);
  return { xml: res, height: total };
}
// adjust holder paragraph lineseg (paragraph containing the table) after table height change
function fixHolder(sec, tblStart, tblEndPos, height) {
  const ls = sec.indexOf('<hp:linesegarray>', tblEndPos);
  const seg = sec.indexOf('<hp:lineseg ', ls), segEnd = sec.indexOf('/>', seg) + 2;
  const old = sec.slice(seg, segEnd);
  const nw = old.replace(/vertsize="\d+"/, `vertsize="${height}"`).replace(/textheight="\d+"/, `textheight="${height}"`)
    .replace(/baseline="\d+"/, `baseline="${Math.round(height * 0.85)}"`);
  return sec.slice(0, seg) + nw + sec.slice(segEnd);
}

// ---------------------------------------------------------------- content md
function parseContent(md) {
  md = md.replace(/\r\n/g, '\n');
  const v = {}; const stages = [];
  let body = md;
  const fm = md.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    body = md.slice(fm[0].length);
    for (const line of fm[1].split('\n')) {
      const m = line.match(/^([^:]+):\s*(.*)$/); if (!m) continue;
      let val = m[2].trim();
      if (/^\[.*\]$/.test(val)) val = val.slice(1, -1).split(/,(?![^()]*\))/).map(x => x.trim()).filter(Boolean);
      else if (/^".*"$/.test(val)) val = val.slice(1, -1);
      v[m[1].trim()] = val;
    }
  }
  const sections = body.split(/^# /m).slice(1);
  for (const sec of sections) {
    const nl = sec.indexOf('\n');
    const title = (nl < 0 ? sec : sec.slice(0, nl)).trim();
    const rest = nl < 0 ? '' : sec.slice(nl + 1);
    const sm = title.match(/^(\S+)\s*\(([^)]*)\)$/);
    if (sm) {
      const stage = { name: sm[1], time: sm[2], elements: [], activity: [], notes: [] };
      for (const sub of rest.split(/^## /m).slice(1)) {
        const n2 = sub.indexOf('\n');
        const h = sub.slice(0, n2 < 0 ? undefined : n2).trim();
        const lines = (n2 < 0 ? '' : sub.slice(n2 + 1)).split('\n').map(l => l.replace(/\s+$/, '')).filter(l => l.trim());
        if (h.startsWith('학습 요소')) stage.elements = lines.map(l => l.trim());
        else if (h.startsWith('활동')) stage.activity = lines;
        else if (h.startsWith('자료')) stage.notes = lines.map(l => l.trim());
      }
      stages.push(stage);
    } else {
      const prefix = title.includes('칠판') ? '칠판' : title.includes('평가') ? '평가' : title;
      let curKey = null;
      for (const raw of rest.split('\n')) {
        const line = raw.trim(); if (!line) continue;
        const li = line.match(/^-\s+(.*)$/);
        if (li && curKey) { const k = `${prefix}.${curKey}`; if (!Array.isArray(v[k])) v[k] = v[k] ? [v[k]] : []; v[k].push(li[1]); continue; }
        const kv = line.match(/^([^:]+):\s*(.*)$/);
        if (kv) { curKey = kv[1].trim(); v[`${prefix}.${curKey}`] = kv[2].trim() || []; }
      }
    }
  }
  return { v, stages };
}
function getVal(form, v, key) {
  if (v[key] !== undefined && !(Array.isArray(v[key]) && !v[key].length)) return v[key];
  const d = form.defaults && form.defaults[key];
  if (d && v[d] !== undefined) return v[d];
  return undefined;
}
const asList = x => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

// field value -> cell items
function fieldItems(f, val) {
  const lines = asList(val);
  if (!lines.length) return [{ pr: f.pr, runs: [emptyRun(f.cp)] }];
  return lines.map(line => {
    const runs = [];
    if (f.prefix) runs.push({ cp: f.prefix.cp, text: f.prefix.text });
    let text = String(line);
    if (f.lead) runs.push({ cp: f.cp, text: f.lead });
    if (f.emph) {
      const m = text.match(new RegExp(f.emph.pattern));
      if (m) { runs.push({ cp: f.emph.cp, text: m[0] }); text = text.slice(m[0].length); }
    }
    runs.push({ cp: f.cp, text });
    return { pr: f.pr, runs: mergeRuns(runs) };
  });
}
function mergeRuns(runs) {
  const out = [];
  for (const r of runs) { if (!r.text) continue; if (out.length && out.at(-1).cp === r.cp) out.at(-1).text += r.text; else out.push({ ...r }); }
  return out;
}

// ---------------------------------------------------------------- main transform
function transform(templatePath, form, content, outPath, mode) {
  const entries = readZip(templatePath);
  const get = n => entries.find(e => e.name === n);
  const st = loadStyles(get('Contents/header.xml').data.toString('utf8'));
  let sec = get('Contents/section0.xml').data.toString('utf8');
  const warnings = [];
  const blank = mode === 'blank';
  const { v, stages } = content || { v: {}, stages: [] };

  const tables = allTables(sec);
  const P = form.process;
  if (!blank && stages.length !== P.rows) throw new Error(`과정 단계 수가 양식과 다름: 내용 ${stages.length}단계, 양식 ${P.rows}단계(${'도입/전개/정리'})`);

  // group edits per table
  const perTable = new Map();
  const add = (t, r, c, e) => { if (!perTable.has(t)) perTable.set(t, new Map()); perTable.get(t).set(`${r},${c}`, { ...e, row: r }); };
  for (const f of form.fields) {
    const val = blank ? undefined : getVal(form, v, f.key);
    if (!blank && val === undefined) warnings.push(`내용에 '${f.key}' 없음 — 빈칸으로 둠`);
    add(f.table, f.r, f.c, { items: fieldItems(f, val), mode: blank ? 'keep' : f.fixed ? 'fixed' : 'grow' });
  }

  // process table
  const ptbl = tables[P.table - 1];
  const ptXml = sec.slice(ptbl.start, ptbl.end);
  // capture the goal box holder paragraph (paragraph containing table P.goalBox.table) from the process table
  const gb = tables[P.goalBox.table - 1];
  const holderStart = sec.lastIndexOf('<hp:p ', gb.start);
  const holderEnd = elemEnd(sec, holderStart, 'hp:p');
  const holderXml = sec.slice(holderStart, holderEnd);
  const boxTbl = sec.slice(gb.start, gb.end);
  const goalLines = blank ? [] : asList(getVal(form, v, P.goalBox.key));
  const makeBox = (vpos) => {
    const cell = topCells(boxTbl)[0];
    const edits = new Map([[`0,0`, { items: fieldItems({ pr: P.goalBox.pr, cp: P.goalBox.cp }, goalLines.length ? goalLines : undefined), mode: blank ? 'keep' : 'shrink', row: 0 }]]);
    const t = editTable(st, boxTbl, edits, warnings, '학습문제상자');
    let h = holderXml.slice(0, holderXml.indexOf('<hp:tbl ')) + t.xml + holderXml.slice(holderXml.indexOf('<hp:tbl ') + (gb.end - gb.start));
    const pr = h.match(/paraPrIDRef="(\d+)"/)[1];
    const spacing = Math.round(t.height * 0) + 332;
    h = h.replace(/<hp:linesegarray>[\s\S]*?<\/hp:linesegarray>/, '');
    h = h.replace(/<\/hp:p>$/, `<hp:linesegarray><hp:lineseg textpos="0" vertpos="${vpos}" vertsize="${t.height}" textheight="${t.height}" baseline="${Math.round(t.height * 0.85)}" spacing="${spacing}" horzpos="0" horzsize="HORZ" flags="393216"/></hp:linesegarray></hp:p>`);
    return { xml: h, height: t.height + spacing, spacing };
  };
  const A = P.activity;
  for (let i = 0; i < P.rows; i++) {
    const r = P.firstRow + i;
    const sg = stages[i];
    const pmode = blank ? 'keep' : P.shrink ? 'shrink' : 'grow';
    // stage + time
    const stageName = blank ? ['도입', '전개', '정리'][i] || '' : sg.name;
    const time = blank ? '( ´)' : `(${sg.time})`;
    add(P.table, r, P.stage.c, { items: [stageName, time].map(t => ({ pr: P.stage.pr, runs: [{ cp: P.stage.cp, text: t }] })), mode: pmode });
    const lineItems = (arr, spec) => (arr.length ? arr : ['']).map(t => ({ pr: spec.pr, runs: [{ cp: spec.cp, text: t }] }));
    add(P.table, r, P.elements.c, { items: lineItems(blank ? [] : sg.elements, P.elements), mode: pmode });
    add(P.table, r, P.notes.c, { items: lineItems(blank ? [] : sg.notes, P.notes), mode: pmode });
    // activity
    const acts = [];
    const actLines = blank ? (i === 0 ? ['', P.goalBox.marker] : ['']) : sg.activity;
    for (const raw of actLines) {
      const line = raw.trim();
      if (line === P.goalBox.marker) {
        acts.push({ raw: (vpos, horz) => { const b = makeBox(vpos); b.xml = b.xml.replace('horzsize="HORZ"', `horzsize="${horz}"`); return b; } });
        continue;
      }
      if (!line) { acts.push({ pr: A.pr, runs: [emptyRun(A.types[A.default].cp)] }); continue; }
      let type = A.default, text = line;
      for (const k of Object.keys(A.types)) if (line.startsWith(k)) { type = k; text = line.slice(k.length).trim(); break; }
      const t = A.types[type];
      acts.push({ pr: A.pr, runs: [{ cp: t.cp, text: `${t.indent}${type} ${text}` }] });
    }
    add(P.table, r, A.c, { items: acts, mode: pmode });
  }

  // apply table edits from last to first (positions stay valid); nested goal box handled via process table
  const order = [...perTable.keys()].sort((a, b) => b - a);
  for (const ti of order) {
    const t = tables[ti - 1];
    const label = `표${ti}`;
    const res = editTable(st, sec.slice(t.start, t.end), perTable.get(ti), warnings, label);
    sec = sec.slice(0, t.start) + res.xml + sec.slice(t.end);
    // only top-level tables have a body holder paragraph to fix
    const isNested = tables.some(o => o !== t && o.start < t.start && o.end > t.end);
    if (!isNested) sec = fixHolder(sec, t.start, t.start + res.xml.length, res.height);
  }

  // title
  if (form.title) {
    const subj = blank ? '○○' : (v['교과'] || '○○');
    const re = new RegExp(`(<hp:t>)([^<]*${form.title.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(</hp:t>)`);
    if (re.test(sec)) sec = sec.replace(re, `$1${esc(form.title.template.replace('{교과}', subj))}$3`);
    else warnings.push('제목 문구를 찾지 못함');
  }

  // preview text from the new section
  const prv = sec.split('</hp:p>')
    .map(chunk => unesc((chunk.match(/<hp:t>([^<]*)<\/hp:t>/g) || []).map(t => t.slice(6, -7)).join('')))
    .filter(t => t.trim()).join('\r\n').slice(0, 1000);
  const out = entries
    .filter(e => e.name !== 'Preview/PrvImage.png')
    .map(e => e.name === 'Contents/section0.xml' ? { ...e, data: Buffer.from(sec, 'utf8') }
      : e.name === 'Preview/PrvText.txt' ? { ...e, data: Buffer.from(prv, 'utf8') }
      // a blank form is shared: drop who created/last saved the source file
      : blank && e.name === 'Contents/content.hpf' ? { ...e, data: Buffer.from(e.data.toString('utf8')
          .replace(/(<opf:meta name="(?:creator|lastsaveby)" content="text">)[^<]*(<\/opf:meta>)/g, '$1$2'), 'utf8') }
      : e);
  writeZip(outPath, out);
  return warnings;
}

// ---------------------------------------------------------------- extract (hwpx -> md)
function extract(filledPath, form) {
  const entries = readZip(filledPath);
  const sec = entries.find(e => e.name === 'Contents/section0.xml').data.toString('utf8');
  const tables = allTables(sec);
  const cellOf = (ti, r, c) => {
    const t = tables[ti - 1];
    return topCells(sec.slice(t.start, t.end)).find(x => x.r === r && x.c === c);
  };
  const texts = cell => cellParas(cell.xml).paras.map(paraText).map(s => s.trim()).filter(Boolean);
  const v = {};
  for (const f of form.fields) {
    let lines = texts(cellOf(f.table, f.r, f.c));
    if (f.prefix) lines = lines.map(l => l.startsWith(f.prefix.text.trim()) ? l.slice(f.prefix.text.trim().length).trim() : l);
    v[f.key] = lines;
  }
  const t = sec.match(new RegExp(`<hp:t>([^<]*)${form.title.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</hp:t>`));
  const P = form.process;
  const one = k => (v[k] || []).join(' ');
  const list = k => (v[k] || []);
  let md = '---\n';
  md += `교과: ${t ? t[1].replace(/과$/, '') : ''}\n`;
  for (const f of form.fields) if (!f.key.includes('.')) {
    const l = list(f.key);
    md += `${f.key}: ${l.length > 1 ? `[${l.join(', ')}]` : f.key === '성취 기준' ? `"${one(f.key)}"` : one(f.key)}\n`;
  }
  md += '---\n';
  for (let i = 0; i < P.rows; i++) {
    const r = P.firstRow + i;
    const [name, time] = texts(cellOf(P.table, r, P.stage.c));
    md += `\n# ${name} ${time || ''}\n\n## 학습 요소\n${texts(cellOf(P.table, r, P.elements.c)).join('\n')}\n\n## 활동\n`;
    const cell = cellOf(P.table, r, P.activity.c);
    for (const p of cellParas(cell.xml).paras) {
      if (p.includes('<hp:tbl ')) { md += `${P.goalBox.marker}\n`; continue; }
      const s = paraText(p).trim(); if (!s) continue;
      const k = Object.keys(P.activity.types).find(k => s.startsWith(k)) || P.activity.default;
      const body = s.startsWith(k) ? s.slice(k.length).trim() : s;
      md += `${P.activity.types[k].indent}${k} ${body}\n`;
    }
    md += `\n## 자료 및 유의점\n${texts(cellOf(P.table, r, P.notes.c)).join('\n')}\n`;
  }
  const section = (title, prefix) => {
    let s = `\n# ${title}\n`;
    for (const f of form.fields) if (f.key.startsWith(prefix + '.')) {
      const k = f.key.slice(prefix.length + 1), l = list(f.key);
      s += l.length > 1 ? `${k}:\n${l.map(x => `- ${x}`).join('\n')}\n` : `${k}: ${l.join('')}\n`;
    }
    return s;
  };
  md += section('칠판 활용 계획', '칠판') + section('과정중심평가 계획', '평가');
  return md;
}

// ---------------------------------------------------------------- check
function check(file) {
  const entries = readZip(file);
  const problems = [];
  for (const e of entries.filter(e => e.name.endsWith('.xml'))) {
    const s = e.data.toString('utf8'); const stack = [];
    for (const m of s.matchAll(/<(\/?)([\w:.-]+)[^>]*?(\/?)>/g)) {
      if (m[0].startsWith('<?') || m[0].startsWith('<!')) continue;
      if (m[3]) continue;
      if (m[1]) { const top = stack.pop(); if (top !== m[2]) { problems.push(`${e.name}: </${m[2]}> 짝 안 맞음 (열린 것 ${top})`); break; } }
      else stack.push(m[2]);
    }
    if (stack.length) problems.push(`${e.name}: 닫히지 않은 태그 ${stack.slice(-3).join(',')}`);
  }
  const sec = entries.find(e => e.name === 'Contents/section0.xml').data.toString('utf8');
  // cram: one lineseg but text wider than its line capacity
  let cram = 0;
  for (const p of sec.match(/<hp:p [^>]*>(?:(?!<hp:tbl )[\s\S])*?<\/hp:p>/g) || []) {
    const segs = p.match(/<hp:lineseg [^>]*\/>/g) || [];
    if (segs.length !== 1) continue;
    const t = paraText(p); if (!t.trim()) continue;
    const hz = +segs[0].match(/horzsize="(\d+)"/)[1], vz = +segs[0].match(/vertsize="(\d+)"/)[1];
    const w = [...t].reduce((a, c) => a + dispW(c), 0);
    if (w > Math.ceil(hz / (vz / 2)) + 2) { cram++; if (cram <= 5) problems.push(`한 줄에 눌린 문단: "${t.slice(0, 25)}…"`); }
  }
  if (!entries[0] || entries[0].name !== 'mimetype') problems.push('mimetype이 첫 항목이 아님');
  return problems;
}

// ---------------------------------------------------------------- cli
if (require.main === module) {
  const [cmd, ...a] = process.argv.slice(2);
  const readForm = p => JSON.parse(fs.readFileSync(p, 'utf8'));
  try {
    if (cmd === 'blank') {
      const w = transform(a[0], readForm(a[1]), null, a[2], 'blank');
      console.log('빈 양식:', a[2]); w.forEach(x => console.log('  주의:', x));
    } else if (cmd === 'fill') {
      const content = parseContent(fs.readFileSync(a[2], 'utf8'));
      const w = transform(a[0], readForm(a[1]), content, a[3], 'fill');
      console.log('작성 완료:', a[3]); w.forEach(x => console.log('  주의:', x));
    } else if (cmd === 'extract') {
      const md = extract(a[0], readForm(a[1]));
      if (a[2]) { fs.writeFileSync(a[2], md); console.log('내용 추출:', a[2]); } else process.stdout.write(md);
    } else if (cmd === 'check') {
      const pr = check(a[0]);
      console.log(pr.length ? '문제:\n  ' + pr.join('\n  ') : 'OK: XML 짝 맞음, 눌린 문단 없음');
      process.exitCode = pr.length ? 1 : 0;
    } else {
      console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 8).join('\n'));
      process.exitCode = 2;
    }
  } catch (e) { console.error('오류:', e.message); process.exitCode = 1; }
}
module.exports = { transform, extract, parseContent, check };
