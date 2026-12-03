#!/usr/bin/env node
// 긴 지도안(세안) 바꿔 쓰기: 선생님이 전에 쓴 지도안을 바탕으로 문단의 글만 바꾼다.
// 표·그림·도형·색 상자·결재란은 그대로 두고, 바꾼 문단의 줄 정보와 칸 높이만 다시 맞춘다.
//
//   node rewrite.js dump  <base.hwpx> [out.txt]               문단마다 번호(@n), 위치, 글을 뽑는다
//   node rewrite.js apply <base.hwpx> <changes.txt> <out.hwpx>  바꿀 문단만 적은 파일대로 바꾼다
//
// dump 줄:   @37 [표19 r1c1] ▣ 마음 열기:
//            ☐ = 빈 체크박스, ☑ = 체크된 상자, ⟦표⟧ ⟦그림⟧ ⟦도형⟧ = 문단 안의 개체(그대로 남음)
// changes.txt (적지 않은 문단은 그대로):
//   @37 새 글                 37번 문단 글을 바꿈 (☐/☑를 바꿔 체크박스를 끄고 켬)
//   @37+ 새 글                37번 문단 뒤에 같은 모양의 문단을 넣음 (여러 줄이면 적은 순서대로)
//   @37 (삭제)                37번 문단을 지움
//   @37+ (복사 @52)           52번 문단(예: 학생 주도성 상자)을 복사해 37번 뒤에 넣음 → 다시 dump해서 글을 고침
//   # 로 시작하는 줄과 빈 줄은 무시
'use strict';
const fs = require('fs');
const { readZip, writeZip } = require('./hwpx-zip');

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// ---------------------------------------------------------------- structure
function tblEnd(s, ts) {
  let depth = 0, p = ts;
  for (;;) {
    const no = s.indexOf('<hp:tbl ', p + 1), nc = s.indexOf('</hp:tbl>', p + 1);
    if (nc < 0) throw new Error('unclosed table');
    if (no >= 0 && no < nc) { depth++; p = no; } else { if (!depth) return nc + 9; depth--; p = nc; }
  }
}
function allTables(s) {
  const out = []; let p = 0;
  for (;;) { const t = s.indexOf('<hp:tbl ', p); if (t < 0) return out; out.push({ start: t, end: tblEnd(s, t) }); p = t + 1; }
}
function paraEnd(s, start) {
  let d = 0, p = start;
  for (;;) {
    const o = s.indexOf('<hp:p ', p + 1), c = s.indexOf('</hp:p>', p + 1);
    if (c < 0) throw new Error('unclosed hp:p');
    if (o >= 0 && o < c) { d++; p = o; } else { if (!d) return c + 7; d--; p = c; }
  }
}
function cellEnd(s, start) {
  let q = start;
  for (;;) {
    const n = s.indexOf('<hp:tbl ', q + 1), c = s.indexOf('</hp:tc>', q + 1);
    if (n >= 0 && n < c) { q = tblEnd(s, n); continue; }
    return c + 8;
  }
}
function topCells(tbl) {
  const cells = []; let p = tbl.indexOf('>') + 1;
  for (;;) {
    const tc = tbl.indexOf('<hp:tc ', p); if (tc < 0) break;
    const nt = tbl.indexOf('<hp:tbl ', p);
    if (nt >= 0 && nt < tc) { p = tblEnd(tbl, nt); continue; }
    const end = cellEnd(tbl, tc), xml = tbl.slice(tc, end);
    let flat = xml, k;
    while ((k = flat.indexOf('<hp:tbl ')) >= 0) flat = flat.slice(0, k) + flat.slice(tblEnd(flat, k));
    const a = flat.match(/<hp:cellAddr colAddr="(\d+)" rowAddr="(\d+)"\/>/);
    const sp = flat.match(/<hp:cellSpan colSpan="(\d+)" rowSpan="(\d+)"\/>/);
    const sz = flat.match(/<hp:cellSz width="(\d+)" height="(\d+)"\/>/);
    const mg = flat.match(/<hp:cellMargin left="(\d+)" right="(\d+)" top="(\d+)" bottom="(\d+)"\/>/);
    cells.push({ start: tc, end, xml, c: +a[1], r: +a[2], cs: +sp[1], rs: +sp[2], w: +sz[1], h: +sz[2], mt: +mg[3], mb: +mg[4] });
    p = end;
  }
  return cells;
}
function cellParas(cellXml) {
  const o = cellXml.indexOf('>', cellXml.indexOf('<hp:subList')) + 1;
  const c = cellXml.lastIndexOf('</hp:subList>');
  const body = cellXml.slice(o, c), paras = []; let p = 0;
  for (;;) { const s = body.indexOf('<hp:p ', p); if (s < 0) break; const e = paraEnd(body, s); paras.push(body.slice(s, e)); p = e; }
  return { open: cellXml.slice(0, o), close: cellXml.slice(c), paras };
}

// objects inside a paragraph (tables, text boxes, pictures ...) are replaced by placeholders so only its own runs remain
const OBJ = /<hp:(tbl|rect|ellipse|container|pic|line|polygon|curve|arc|connectLine|textart|ole|equation|chart)[\s>]/g;
function objEnd(s, i, tag) {
  if (tag === 'tbl') return tblEnd(s, i);
  const head = s.indexOf('>', i);
  if (s[head - 1] === '/') return head + 1;
  const o = `<hp:${tag} `, c = `</hp:${tag}>`; let d = 0, p = i;
  for (;;) {
    const n = s.indexOf(o, p + 1), cc = s.indexOf(c, p + 1);
    if (n >= 0 && n < cc) { d++; p = n; } else { if (!d) return cc + c.length; d--; p = cc; }
  }
}
function strip(px) {
  const objs = []; let flat = '', p = 0, m;
  OBJ.lastIndex = 0;
  while ((m = OBJ.exec(px))) {
    const e = objEnd(px, m.index, m[1]);
    flat += px.slice(p, m.index) + `\u0001${objs.length}\u0001`; objs.push({ tag: m[1], xml: px.slice(m.index, e) });
    p = e; OBJ.lastIndex = e;
  }
  return { flat: flat + px.slice(p), objs };
}
const COMPOSE = /<hp:compose [^>]*circleType="SHAPE_RECTANGLE"[^>]*composeText="v"[^>]*>[\s\S]*?<\/hp:compose>/;
const ownText = flat => (flat.match(/<hp:compose [\s\S]*?<\/hp:compose>|<hp:t>[\s\S]*?<\/hp:t>/g) || [])
  .map(x => (x.startsWith('<hp:compose') ? (COMPOSE.test(x) ? '☑' : '') : unesc(x.slice(6, -7).replace(/<hp:tab[^>]*\/>/g, '\t').replace(/<[^>]+>/g, ''))))
  .join('').replace(/□/g, '☐');

// ---------------------------------------------------------------- styles + line info
function loadStyles(header) {
  const ch = {}, pct = {};
  for (const m of header.matchAll(/<hh:charPr id="(\d+)" height="(\d+)"/g)) ch[m[1]] = +m[2];
  for (const m of header.matchAll(/<hh:paraPr id="(\d+)"[\s\S]*?<\/hh:paraPr>/g)) {
    const ls = m[0].match(/<hh:lineSpacing type="PERCENT" value="(\d+)"/);
    pct[m[1]] = ls ? +ls[1] : 160;
  }
  return { ch, pct };
}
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
const num = (sg, k) => +sg.match(new RegExp(` ${k}="(-?\\d+)"`))[1];
// the paragraph's own line info sits right before its closing tag
const OWN = /<hp:linesegarray>((?:(?!<hp:linesegarray>)[\s\S])*)<\/hp:linesegarray><\/hp:p>$/;
const ownSegs = px => { const m = px.match(OWN); return m ? m[1].match(/<hp:lineseg [^>]*\/>/g) || [] : []; };
const segBottom = segs => Math.max(...segs.map(sg => num(sg, 'vertpos') + num(sg, 'vertsize') + num(sg, 'spacing')));
function withSegs(px, segs) {
  const body = `<hp:linesegarray>${segs.join('')}</hp:linesegarray></hp:p>`;
  return OWN.test(px) ? px.replace(OWN, body) : px.replace(/<\/hp:p>$/, body);
}
// remember a paragraph's original bottom before its height changes (used to keep the gaps to the next paragraph)
function markOld(px, segs, kind = '1') {
  if (/ data-ob="/.test(px.slice(0, px.indexOf('>')))) return px;
  const ob = segs.length ? segBottom(segs) : 0;
  return px.replace(/^<hp:p /, `<hp:p data-chg="${kind}" data-ob="${ob}" `);
}

// ---------------------------------------------------------------- rewrite one paragraph
let idSeq = 1700000000 + Math.floor(Math.random() * 100000000);
const renumber = xml => xml
  .replace(/(<hp:(?:tbl|rect|pic|ellipse|container|line|polygon|curve|arc|connectLine)\b[^>]*?\sid=")\d+"/g, (_, a) => `${a}${idSeq++}"`)
  .replace(/ instid="\d+"/g, () => ` instid="${idSeq++}"`);
function rewritePara(px, text, st, tplBox, { noKeep = false, kind = '1' } = {}) {
  const { flat, objs } = strip(px);
  const open = flat.slice(0, flat.indexOf('>') + 1).replace(/ data-(chg|ob)="[^"]*"/g, '');
  const pr = open.match(/paraPrIDRef="(\d+)"/)[1];
  let textCp = null, best = -1, box = null; const keep = [];
  for (const r of flat.matchAll(/<hp:run charPrIDRef="(\d+)"(?:\/>|>([\s\S]*?)<\/hp:run>)/g)) {
    const body = r[2] || '';
    const tlen = (body.match(/<hp:t>[\s\S]*?<\/hp:t>/g) || []).map(x => x.replace(/<[^>]+>/g, '')).join('').length;
    if (tlen > best) { best = tlen; textCp = r[1]; }
    const cm = body.match(COMPOSE); if (cm && !box) box = { cp: r[1], el: cm[0] };
    const rest = body.replace(/<hp:t>[\s\S]*?<\/hp:t>|<hp:t\/>/g, '').replace(new RegExp(COMPOSE.source, 'g'), '');
    if (!noKeep && rest.trim()) keep.push(`<hp:run charPrIDRef="${r[1]}">${rest}</hp:run>`);
  }
  box = box || tplBox || { cp: textCp, el: '<hp:t>☑</hp:t>' };
  const pieces = text.replace(/☐/g, '□').split('☑');
  let runs = '';
  pieces.forEach((pc, i) => {
    if (i) runs += `<hp:run charPrIDRef="${box.cp}">${box.el}</hp:run>`;
    if (pc) runs += `<hp:run charPrIDRef="${textCp}"><hp:t>${esc(pc)}</hp:t></hp:run>`;
  });
  if (!runs && !keep.length) runs = `<hp:run charPrIDRef="${textCp}"/>`;
  const restore = s => s.replace(/\u0001(\d+)\u0001/g, (_, i) => objs[+i].xml);
  const old = ownSegs(flat.replace(/\u0001\d+\u0001/g, '') + '');
  let segs = [];
  if (old.length) {
    const horz = num(old[0], 'horzsize'), vpos = num(old[0], 'vertpos');
    const vs = Math.max(st.ch[textCp] || 1000, text.includes('☑') ? st.ch[box.cp] || 0 : 0, 600);
    const spacing = Math.round(vs * ((st.pct[pr] || 160) - 100) / 100);
    const plain = text.replace(/☑/g, '□');
    // a paragraph that keeps an object (table, picture) keeps that line's height
    const objH = keep.length && objs.length ? num(old[0], 'vertsize') : 0;
    const starts = plain ? wrapStarts(plain, Math.max(4, Math.floor(horz / (vs / 2)))) : [0];
    const h0 = Math.max(vs, objH);
    let v = vpos;
    segs = starts.map((tp, i) => {
      const h = i ? vs : h0;
      const sg = `<hp:lineseg textpos="${tp}" vertpos="${v}" vertsize="${h}" textheight="${h}" baseline="${Math.round(h * 0.85)}" spacing="${spacing}" horzpos="0" horzsize="${horz}" flags="${i ? 1441792 : 393216}"/>`;
      v += h + spacing; return sg;
    });
  }
  const out = `${open}${restore(keep.join(''))}${runs}${segs.length ? `<hp:linesegarray>${segs.join('')}</hp:linesegarray>` : ''}</hp:p>`;
  return markOld(out, kind === '2' ? [] : old, kind);
}

// ---------------------------------------------------------------- dump
function analyse(sec) {
  const tables = allTables(sec);
  const tops = tables.filter(t => !tables.some(o => o.start < t.start && o.end > t.end));
  const topNum = new Map(tops.map((t, i) => [t.start, i + 1]));
  const cellCache = new Map();
  const cellsOf = t => { if (!cellCache.has(t.start)) cellCache.set(t.start, topCells(sec.slice(t.start, t.end)).map(c => ({ ...c, start: c.start + t.start, end: c.end + t.start }))); return cellCache.get(t.start); };
  const shapes = [...sec.matchAll(/<hp:(rect|ellipse|polygon)\s[\s\S]*?<\/hp:\1>/g)].map(m => ({ start: m.index, end: m.index + m[0].length }));
  const paras = []; let p = 0;
  for (;;) { const s = sec.indexOf('<hp:p ', p); if (s < 0) break; paras.push(s); p = s + 1; }
  return paras.map((s, id) => {
    const inT = tables.filter(t => t.start < s && t.end > s).sort((a, b) => a.start - b.start);
    const loc = inT.map((t, i) => { const c = cellsOf(t).find(c => c.start < s && c.end > s); return `${i ? '' : `표${topNum.get(t.start)} `}r${c.r}c${c.c}`; }).join(' > ');
    const inShape = shapes.some(sh => sh.start < s && sh.end > s);
    const where = [loc, inShape ? '도형' : ''].filter(Boolean).join(' > ') || '본문';
    const px = sec.slice(s, paraEnd(sec, s));
    const { flat, objs } = strip(px);
    const marks = objs.map(o => `⟦${o.tag === 'tbl' ? '표' : o.tag === 'pic' ? '그림' : '도형'}⟧`).join('');
    return { id, start: s, where, text: ownText(flat), marks };
  });
}
function dump(file) {
  const sec = readZip(file).find(e => e.name === 'Contents/section0.xml').data.toString('utf8');
  return analyse(sec).map(p => `@${p.id} [${p.where}] ${p.marks}${p.text}`.trimEnd()).join('\n') + '\n';
}

// ---------------------------------------------------------------- apply
function parseChanges(txt) {
  const ch = new Map();
  const get = id => { if (!ch.has(id)) ch.set(id, { text: undefined, del: false, ins: [] }); return ch.get(id); };
  for (const line of txt.replace(/\r\n/g, '\n').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const m = line.match(/^@(\d+)(\+)?(?: (.*))?$/);
    if (!m) throw new Error(`알 수 없는 줄: ${line}`);
    const e = get(+m[1]), body = (m[3] || '').replace(/^\[[^\]]*\]\s?/, '').replace(/⟦[^⟧]*⟧/g, '');
    if (m[2]) { const cp = body.match(/^\(복사 @(\d+)\)$/); e.ins.push(cp ? { copy: +cp[1] } : { text: body }); }
    else if (body.trim() === '(삭제)') e.del = true;
    else e.text = body;
  }
  return ch;
}
function reflowCell(cell) {
  const { open, close, paras } = cellParas(cell.xml);
  let out = '', newPrev = null, oldPrev = null, lastSp = 0;
  for (const px of paras) {
    const segs = ownSegs(px);
    if (!segs.length) { out += px; continue; }
    const head = px.slice(0, px.indexOf('>'));
    const kind = (head.match(/ data-chg="(\d)"/) || [])[1];
    const oldTop = num(segs[0], 'vertpos');
    const oldBottom = / data-ob="(\d+)"/.test(head) && kind !== '2' ? +head.match(/ data-ob="(\d+)"/)[1] : segBottom(segs);
    const gap = newPrev === null ? 0 : kind === '2' ? 0 : Math.max(0, oldTop - oldPrev);
    const newTop = newPrev === null ? oldTop : newPrev + gap;
    const shifted = segs.map(sg => sg.replace(/ vertpos="-?\d+"/, ` vertpos="${num(sg, 'vertpos') - oldTop + newTop}"`));
    out += withSegs(px, shifted);
    newPrev = segBottom(shifted); oldPrev = kind === '2' ? oldPrev : oldBottom; lastSp = num(shifted.at(-1), 'spacing');
  }
  return { xml: open + out + close, needed: (newPrev || 0) - lastSp + cell.mt + cell.mb };
}
// grow the rows of a table whose cells contain changed paragraphs; returns new xml and height
function reflowTable(tbl) {
  const cells = topCells(tbl);
  let out = '', p = 0; const need = new Map();
  for (const c of cells) {
    let xml = c.xml;
    if (xml.includes('data-chg') || xml.includes('data-ob')) { const r = reflowCell(c); xml = r.xml; need.set(c, r.needed); }
    out += tbl.slice(p, c.start) + xml; p = c.end;
  }
  out += tbl.slice(p);
  const rowCnt = +tbl.match(/rowCnt="(\d+)"/)[1];
  const rowH = new Array(rowCnt).fill(0);
  for (const c of cells) if (c.rs === 1) rowH[c.r] = Math.max(rowH[c.r], c.h, need.get(c) || 0);
  for (const c of cells) if (c.rs > 1) {
    const sum = rowH.slice(c.r, c.r + c.rs).reduce((a, b) => a + b, 0), h = Math.max(c.h, need.get(c) || 0);
    if (h > sum) rowH[c.r + c.rs - 1] += h - sum;
  }
  for (let r = 0; r < rowCnt; r++) if (!rowH[r]) rowH[r] = 1000;
  let res = '', q = 0;
  for (const c of topCells(out)) {
    const h = rowH.slice(c.r, c.r + c.rs).reduce((a, b) => a + b, 0);
    const at = c.xml.lastIndexOf('<hp:cellSz ');
    res += out.slice(q, c.start) + c.xml.slice(0, at) + c.xml.slice(at).replace(/(<hp:cellSz width="\d+" height=")\d+/, `$1${h}`); q = c.end;
  }
  res += out.slice(q);
  const total = rowH.reduce((a, b) => a + b, 0);
  return { xml: res.replace(/(<hp:sz width="\d+" widthRelTo="\w+" height=")\d+/, `$1${total}`), height: total };
}
function apply(file, changesTxt, outPath) {
  const entries = readZip(file);
  const st = loadStyles(entries.find(e => e.name === 'Contents/header.xml').data.toString('utf8'));
  let sec = entries.find(e => e.name === 'Contents/section0.xml').data.toString('utf8');
  const info = analyse(sec);
  const changes = parseChanges(changesTxt);
  const warnings = [];
  // a ticked box to copy: the nearest one in the document
  const composes = [...sec.matchAll(/<hp:run charPrIDRef="(\d+)">(<hp:compose [^>]*circleType="SHAPE_RECTANGLE"[^>]*composeText="v"[\s\S]*?<\/hp:compose>)/g)].map(m => ({ at: m.index, cp: m[1], el: m[2] }));
  const nearBox = at => composes.length ? composes.reduce((a, b) => (Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a)) : null;
  const originals = new Map(info.map(p => [p.id, sec.slice(p.start, paraEnd(sec, p.start))]));
  let changed = 0;
  for (const id of [...changes.keys()].sort((a, b) => info[b].start - info[a].start)) {
    const p = info[id]; if (!p) { warnings.push(`@${id} 없음`); continue; }
    const e = changes.get(id);
    const end = paraEnd(sec, p.start);
    let px = sec.slice(p.start, end);
    const tpl = nearBox(p.start);
    if (e.del) px = '';
    else if (e.text !== undefined && e.text !== p.text) { px = rewritePara(px, e.text, st, tpl); changed++; }
    let ins = '';
    for (const it of e.ins) {
      if (it.copy !== undefined) {
        const src = originals.get(it.copy); if (!src) { warnings.push(`복사할 @${it.copy} 없음`); continue; }
        ins += markOld(renumber(src).replace(/ data-(chg|ob)="[^"]*"/g, ''), [], '2');
      } else ins += rewritePara(originals.get(id), it.text, st, tpl, { noKeep: true, kind: '2' });
      changed++;
    }
    if (e.del && !ins) {
      // a cell must keep one paragraph: leave an empty one if this was the only one
      const before = sec.slice(0, p.start), after = sec.slice(end);
      if (/<hp:subList[^>]*>$/.test(before) && after.startsWith('</hp:subList>')) ins = rewritePara(originals.get(id), '', st, tpl, { noKeep: true });
      changed++;
    }
    sec = sec.slice(0, p.start) + px + ins + sec.slice(end);
  }
  // fit tables around changed paragraphs, innermost first (a later start is never an ancestor)
  const marked = allTables(sec).filter(t => /data-(chg|ob)/.test(sec.slice(t.start, t.end))).map(t => t.start).sort((a, b) => b - a);
  for (const ts of marked) {
    const te = tblEnd(sec, ts);
    const r = reflowTable(sec.slice(ts, te));
    sec = sec.slice(0, ts) + r.xml + sec.slice(ts + (te - ts));
    // the paragraph holding this table: its line is as tall as the table
    let hs = sec.lastIndexOf('<hp:p ', ts);
    while (hs >= 0 && paraEnd(sec, hs) < ts) hs = sec.lastIndexOf('<hp:p ', hs - 1);
    const he = paraEnd(sec, hs);
    let hx = sec.slice(hs, he);
    const segs = ownSegs(hx);
    if (segs.length && num(segs[0], 'vertsize') !== r.height) {
      hx = markOld(hx, segs);
      const s0 = segs[0].replace(/ vertsize="\d+"/, ` vertsize="${r.height}"`).replace(/ textheight="\d+"/, ` textheight="${r.height}"`).replace(/ baseline="\d+"/, ` baseline="${Math.round(r.height * 0.85)}"`);
      hx = withSegs(hx, [s0, ...segs.slice(1)]);
      sec = sec.slice(0, hs) + hx + sec.slice(he);
    }
  }
  sec = sec.replace(/ data-(chg|ob)="[^"]*"/g, '');
  const prv = sec.split('</hp:p>').map(c => unesc((c.match(/<hp:t>([^<]*)<\/hp:t>/g) || []).map(t => t.slice(6, -7)).join(''))).filter(t => t.trim()).join('\r\n').slice(0, 1000);
  writeZip(outPath, entries.filter(e => e.name !== 'Preview/PrvImage.png').map(e =>
    e.name === 'Contents/section0.xml' ? { ...e, data: Buffer.from(sec, 'utf8') }
      : e.name === 'Preview/PrvText.txt' ? { ...e, data: Buffer.from(prv, 'utf8') } : e));
  return { changed, warnings };
}

if (require.main === module) {
  const [cmd, ...a] = process.argv.slice(2);
  try {
    if (cmd === 'dump') { const d = dump(a[0]); if (a[1]) { fs.writeFileSync(a[1], d); console.log('문단 목록:', a[1], `(${d.split('\n').length - 1}개)`); } else process.stdout.write(d); }
    else if (cmd === 'apply') {
      const r = apply(a[0], fs.readFileSync(a[1], 'utf8'), a[2]);
      console.log(`작성 완료: ${a[2]} (문단 ${r.changed}곳 바꿈)`); r.warnings.forEach(w => console.log('  주의:', w));
    } else { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 17).join('\n')); process.exitCode = 2; }
  } catch (e) { console.error('오류:', e.message); process.exitCode = 1; }
}
module.exports = { dump, apply };
