#!/usr/bin/env node
// 긴 지도안(세안) 바꿔 쓰기: 선생님이 전에 쓴 지도안을 바탕으로 문단의 글만 바꾼다.
// 표·그림·도형·색 상자·결재란은 그대로 두고, 바꾼 문단과 그 주변의 줄 정보는 빼서 한글이 열 때 다시 계산하게 한다.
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
//   @37 ~ 옛 글 => 새 글       37번 문단 안의 '옛 글'만 '새 글'로 (굵게·색 등 글자 모양은 그대로, 여러 줄 가능)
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
    cells.push({ start: tc, end, xml, c: +a[1], r: +a[2], cs: +sp[1], rs: +sp[2], w: +sz[1], h: +sz[2], ml: +mg[1], mr: +mg[2], mt: +mg[3], mb: +mg[4] });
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

// the paragraph's own line info sits right before its closing tag
const OWN = /<hp:linesegarray>((?:(?!<hp:linesegarray>)[\s\S])*)<\/hp:linesegarray><\/hp:p>$/;
// ---------------------------------------------------------------- rewrite one paragraph
let idSeq = 1700000000 + Math.floor(Math.random() * 100000000);
const renumber = xml => xml
  .replace(/(<hp:(?:tbl|rect|pic|ellipse|container|line|polygon|curve|arc|connectLine)\b[^>]*?\sid=")\d+"/g, (_, a) => `${a}${idSeq++}"`)
  .replace(/ instid="\d+"/g, () => ` instid="${idSeq++}"`);
function rewritePara(px, text, tplBox, { noKeep = false, kind = '1' } = {}) {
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
  // no line info: Hangul lays the paragraph out itself when it opens the file
  // (line info we compute never matches Hangul exactly: wrong breaks stretch the letter spacing)
  return `${open.replace(/^<hp:p /, `<hp:p data-chg="${kind}" `)}${restore(keep.join(''))}${runs}</hp:p>`;
}
// when a paragraph changes, the stored line info of everything laid out around it is stale too:
// its sibling paragraphs (positions) and, going outwards, the paragraph holding each enclosing table or text box (height).
// Drop all of it so Hangul recomputes; cell and table sizes are left for Hangul to grow.
function subListEnd(s, i) {
  let d = 0, p = i;
  for (;;) {
    const o = s.indexOf('<hp:subList', p + 1), c = s.indexOf('</hp:subList>', p + 1);
    if (o >= 0 && o < c) { d++; p = o; } else { if (!d) return c + 13; d--; p = c; }
  }
}
function enclosing(s, pos, open, endFn) {
  let k = s.lastIndexOf(open, pos - 1);
  while (k >= 0) { if (endFn(s, k) > pos) return k; k = s.lastIndexOf(open, k - 1); }
  return -1;
}
function dropStaleLayout(sec) {
  const targets = new Set(), seen = new Set();
  const queue = [...sec.matchAll(/<hp:p data-chg="/g)].map(m => m.index);
  while (queue.length) {
    const p = queue.pop();
    if (seen.has(p)) continue; seen.add(p);
    targets.add(p);
    const sl = enclosing(sec, p, '<hp:subList', subListEnd);
    if (sl < 0) continue;
    const body = sec.indexOf('>', sl) + 1, end = subListEnd(sec, sl) - 13;
    for (let q = sec.indexOf('<hp:p ', body); q >= 0 && q < end; q = sec.indexOf('<hp:p ', paraEnd(sec, q))) targets.add(q);
    const holder = enclosing(sec, sl, '<hp:p ', paraEnd);
    if (holder >= 0) queue.push(holder);
  }
  for (const start of [...targets].sort((a, b) => b - a)) {
    const end = paraEnd(sec, start);
    sec = sec.slice(0, start) + sec.slice(start, end).replace(OWN, '</hp:p>') + sec.slice(end);
  }
  return { sec, dropped: targets.size };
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
    const loc = inT.map((t, i) => { const c = cellsOf(t).find(c => c.start < s && c.end > s); return `${i ? '' : `표${topNum.get(t.start)} `}${c ? `r${c.r}c${c.c}` : '캡션'}`; }).join(' > ');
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

// ---------------------------------------------------------------- partial replace (keeps the runs' char shapes)
// the paragraph's own text pieces (inside <hp:t>, between child tags) form one stream; a match may span pieces:
// the new text goes into the first piece, the rest of the match is cut from the following pieces
function patchPara(px, pairs) {
  const { flat, objs } = strip(px);
  const parts = flat.split(/(<hp:t>[\s\S]*?<\/hp:t>)/);
  const pieces = [];      // {pi, si} index into parts and into that part's split
  const split = parts.map((x, pi) => {
    if (!x.startsWith('<hp:t>')) return null;
    const segs = x.slice(6, -7).split(/(<[^>]+>)/);
    segs.forEach((g, si) => { if (si % 2 === 0) pieces.push({ pi, si }); });
    return segs.map((g, si) => (si % 2 === 0 ? unesc(g) : g));
  });
  const T = pieces.map(q => split[q.pi][q.si]);
  const missed = [];
  let n = 0;
  for (const [oldT, newT] of pairs) {
    const o = oldT.replace(/☐/g, '□'), nw = newT.replace(/☐/g, '□');
    const S = T.join(''), hits = [];
    for (let k = S.indexOf(o); o && k >= 0; k = S.indexOf(o, k + o.length)) hits.push(k);
    if (!hits.length) { missed.push(oldT); continue; }
    for (const a of hits.reverse()) {
      const b = a + o.length; let pos = 0, first = true;
      for (let i = 0; i < T.length; i++) {
        const s0 = pos, s1 = pos + T[i].length; pos = s1;
        if (s1 <= a && !(s1 === a && first && T[i].length === 0)) continue;
        if (s0 >= b) break;
        const x = Math.max(a, s0) - s0, y = Math.min(b, s1) - s0;
        T[i] = T[i].slice(0, x) + (first ? nw : '') + T[i].slice(y);
        first = false;
      }
      n++;
    }
  }
  pieces.forEach((q, i) => { split[q.pi][q.si] = T[i]; });
  const out = parts.map((x, pi) => (split[pi] ? `<hp:t>${split[pi].map((g, si) => (si % 2 === 0 ? esc(g) : g)).join('')}</hp:t>` : x)).join('')
    .replace(/\u0001(\d+)\u0001/g, (_, i) => objs[+i].xml);
  return { xml: n ? out.replace(/ data-(chg|ob)="[^"]*"/, '').replace(/^<hp:p /, '<hp:p data-chg="1" ') : px, n, missed };
}

// ---------------------------------------------------------------- apply
function parseChanges(txt) {
  const ch = new Map();
  const get = id => { if (!ch.has(id)) ch.set(id, { text: undefined, del: false, ins: [], patch: [] }); return ch.get(id); };
  for (const line of txt.replace(/\r\n/g, '\n').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const m = line.match(/^@(\d+)(\+)?(?: (.*))?$/);
    if (!m) throw new Error(`알 수 없는 줄: ${line}`);
    const e = get(+m[1]), body = (m[3] || '').replace(/^\[(?:본문|도형|표\d+[^\]]*)\]\s?/, '').replace(/⟦[^⟧]*⟧/g, '');
    if (m[2]) { const cp = body.match(/^\(복사 @(\d+)\)$/); e.ins.push(cp ? { copy: +cp[1] } : { text: body }); }
    else if (body.trim() === '(삭제)') e.del = true;
    else if (/^~ /.test(body)) { const pm = body.slice(2).match(/^(.*?) => (.*)$/); if (!pm) throw new Error(`부분 바꾸기는 '@번호 ~ 옛 글 => 새 글': ${line}`); e.patch.push([pm[1], pm[2]]); }
    else e.text = body;
  }
  return ch;
}
function apply(file, changesTxt, outPath) {
  const entries = readZip(file);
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
    else if (e.text !== undefined && e.text !== p.text) { px = rewritePara(px, e.text, tpl); changed++; }
    else if (e.patch.length) {
      const r = patchPara(px, e.patch);
      r.missed.forEach(m => warnings.push(`@${id} 안에 '${m}' 없음`));
      if (r.n) { px = r.xml; changed++; }
    }
    let ins = '';
    for (const it of e.ins) {
      if (it.copy !== undefined) {
        const src = originals.get(it.copy); if (!src) { warnings.push(`복사할 @${it.copy} 없음`); continue; }
        ins += renumber(src).replace(/ data-(chg|ob)="[^"]*"/g, '').replace(/^<hp:p /, '<hp:p data-chg="2" ');
      } else ins += rewritePara(originals.get(id), it.text, tpl, { noKeep: true, kind: '2' });
      changed++;
    }
    if (e.del && !ins) {
      // a cell must keep one paragraph: leave an empty one if this was the only one
      const before = sec.slice(0, p.start), after = sec.slice(end);
      if (/<hp:subList[^>]*>$/.test(before) && after.startsWith('</hp:subList>')) ins = rewritePara(originals.get(id), '', tpl, { noKeep: true });
      changed++;
    }
    sec = sec.slice(0, p.start) + px + ins + sec.slice(end);
  }
  sec = dropStaleLayout(sec).sec.replace(/ data-(chg|ob)="[^"]*"/g, '');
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
module.exports = { dump, apply, patchPara, analyse, allTables, topCells, cellParas, strip, ownText };
