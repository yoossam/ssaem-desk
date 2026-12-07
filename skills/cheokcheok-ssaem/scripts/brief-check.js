#!/usr/bin/env node
// 틀(작업폴더/틀.md)이 문서를 만들 만큼 준비됐는지 매기고, 빠진 것을 알려 준다 (Node 18+, 외부 패키지 없음).
//
//   node brief-check.js <틀.md> [--json]          준비 점검 (준비됨이면 종료 코드 0, 아니면 1)
//   node brief-check.js --skeleton <종류> [제목]   빈 틀 뼈대 (종류: 지도안 | 계획서 | 공문 | 가정통신문)
//
// 틀.md 모양:
//   ---
//   종류: 계획서
//   ---
//   # 틀: 2027학년도 독서 교육 운영 계획
//   기관: 새솔초등학교          ← 첫 '##' 앞의 '이름: 값' 줄은 한 줄짜리 요소
//   ## 추진 배경                 ← '## 이름' 아래 줄들이 그 요소의 내용
//   - 고학년 독서량이 줄어듦
//   ## 예산
//   ○                            ← 사실은 ○로 두어도 준비된 것으로 친다(만들 때 ○로 남김)
//
// 요소 사전: references/문서_요소.json (종류별 필수·선택, 사실·내용).
'use strict';
const fs = require('fs');
const path = require('path');

const DICT = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'references', '문서_요소.json'), 'utf8'));
const norm = s => String(s).replace(/[\s·ㆍ.,()（）\[\]「」'"/:：-]/g, '').toLowerCase();
const EMPTY = /^(\(?(미정|모름|없음|빈칸|추후|tbd|todo)\)?|\?+|…|\.{3})$/i;

function findKind(name) {
  const n = norm(name || '');
  for (const [k, v] of Object.entries(DICT.kinds)) if (norm(k) === n || v.labels.some(l => norm(l) === n)) return k;
  for (const [k, v] of Object.entries(DICT.kinds)) if (v.labels.some(l => n.includes(norm(l)))) return k;
  return null;
}

function parseBrief(src) {
  src = src.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const meta = {};
  const fm = src.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    src = src.slice(fm[0].length);
    for (const l of fm[1].split('\n')) { const m = l.match(/^([^:：]+)[:：]\s*(.*)$/); if (m) meta[m[1].trim()] = m[2].trim(); }
  }
  const items = [];       // {name, value}
  let cur = null;
  for (const line of src.split('\n')) {
    let m;
    if ((m = line.match(/^##\s+(.+?)\s*$/)) && !line.startsWith('###')) { cur = { name: m[1].replace(/\s*\(.*\)$/, ''), lines: [] }; items.push(cur); continue; }
    if (/^#\s/.test(line)) { const t = line.replace(/^#\s+(틀\s*[:：]\s*)?/, '').trim(); if (t && !meta.제목) meta._title = t; continue; }
    if (cur) { cur.lines.push(line); continue; }
    if ((m = line.match(/^[-*]?\s*([^:：|]{1,20})[:：]\s*(.*)$/))) items.push({ name: m[1].trim(), lines: [m[2]] });
  }
  for (const it of items) it.value = it.lines.map(l => l.replace(/<!--[\s\S]*?-->/g, '')).join('\n').trim();
  for (const [k, v] of Object.entries(meta)) if (k !== '종류' && !k.startsWith('_')) items.push({ name: k, value: v });
  if (meta._title && !items.some(i => norm(i.name) === '제목')) items.push({ name: '제목', value: meta._title, fromTitle: true });
  return { meta, items };
}

// 값의 상태: 빔 | ○ | 있음
function state(value) {
  const v = String(value || '').replace(/^[-*□◦·\s]+$/gm, '').trim();
  const lines = String(value || '').split('\n').map(l => l.replace(/^\s*[-*]\s+/, '').trim()).filter(l => l && !EMPTY.test(l));
  if (!lines.length || !v) return '빔';
  const text = lines.join(' ');
  if (/^[○\s.,:~()\-/년월일원명개학급호]*$/.test(text)) return '○';     // ○로만 된 사실(예: '2027. ○. ○.'은 있음, '○'은 ○)
  return '있음';
}

function check(briefPath) {
  const { meta, items } = parseBrief(fs.readFileSync(briefPath, 'utf8'));
  const kind = findKind(meta.종류);
  if (!kind) return { error: `종류를 알 수 없음: '${meta.종류 || ''}' (틀 머리에 '종류: 지도안|계획서|공문|가정통신문')` };
  const els = DICT.kinds[kind].elements;
  const used = new Set();
  const rows = els.map(el => {
    const keys = [el.key, ...el.labels].map(norm);
    const hit = items.find((it, i) => !used.has(i) && keys.includes(norm(it.name)) && (used.add(i), true));
    const st = hit ? state(hit.value) : '빔';
    return { ...el, st, value: hit ? hit.value : '' };
  });
  const unknown = items.filter((it, i) => !used.has(i) && it.value && !it.fromTitle).map(it => it.name);
  const W = DICT.score;
  let got = 0, tot = 0;
  for (const r of rows) {
    const w = W[r.need];
    tot += w;
    if (r.st === '있음' || (r.st === '○' && r.type === '사실')) got += w;
  }
  const missReq = rows.filter(r => r.need === '필수' && !(r.st === '있음' || (r.st === '○' && r.type === '사실')));
  const missOpt = rows.filter(r => r.need === '선택' && r.st === '빔');
  return {
    kind, file: briefPath, score: Math.round(100 * got / tot), ready: missReq.length === 0,
    have: rows.filter(r => r.st === '있음').map(r => r.key),
    circled: rows.filter(r => r.st === '○' && r.type === '사실').map(r => r.key),
    missingRequired: missReq.map(r => ({ key: r.key, type: r.type, ask: r.ask || `${r.key}은(는)?` })),
    missingOptional: missOpt.map(r => ({ key: r.key, type: r.type, claude: !!r.claude, ask: r.ask || null })),
    unknown,
  };
}

function report(r) {
  if (r.error) return r.error;
  const out = [];
  out.push(`틀 준비 점검: ${r.kind} (${r.file})`);
  out.push(`준비 점수 ${r.score}/100 — ` + (r.ready ? '필수 요소가 다 있음 → 만들어도 됨' : `필수 ${r.missingRequired.length}개 빠짐 → 아직 만들지 않는다`));
  if (r.have.length) out.push(`있음 (${r.have.length}): ${r.have.join(', ')}`);
  if (r.circled.length) out.push(`○로 둔 사실 (${r.circled.length}): ${r.circled.join(', ')} — 만들 때 ○로 남기고 마지막에 알린다`);
  if (r.missingRequired.length) {
    out.push(`빠진 필수 (${r.missingRequired.length}) — 선택형으로 묻는다(추천 맨 앞):`);
    r.missingRequired.forEach(m => out.push(`  - ${m.key} [${m.type}] ${m.ask}${m.type === '사실' ? ' (모르면 ○로 두어도 됨)' : ''}`));
  }
  if (r.missingOptional.length) {
    const cl = r.missingOptional.filter(m => m.claude), ask = r.missingOptional.filter(m => !m.claude);
    if (cl.length) out.push(`빠진 선택, Claude가 채워 틀에 보일 것 (${cl.length}): ${cl.map(m => m.key).join(', ')}`);
    if (ask.length) out.push(`빠진 선택, 물을 때 함께 물어도 되는 것 (${ask.length}): ${ask.map(m => m.key).join(', ')} — 묻지 않으면 사실은 ○, 내용은 빼거나 Claude가 채움`);
  }
  if (r.unknown.length) out.push(`사전에 없는 항목 (${r.unknown.length}): ${r.unknown.join(', ')} — 그대로 문서에 반영`);
  return out.join('\n');
}

function skeleton(kindName, title) {
  const kind = findKind(kindName);
  if (!kind) throw new Error(`종류를 알 수 없음: ${kindName}`);
  const els = DICT.kinds[kind].elements;
  const lines = ['---', `종류: ${kind}`, '---', `# 틀: ${title || '○○'}`, ''];
  for (const need of ['필수', '선택']) for (const e of els.filter(x => x.need === need)) {
    lines.push(`## ${e.key}`, `<!-- ${need}·${e.type}${e.type === '사실' ? ', 모르면 ○' : ''} -->`, '');
  }
  return lines.join('\n');
}

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a[0] === '--skeleton') { process.stdout.write(skeleton(a[1], a[2])); process.exit(0); }
  if (!a[0]) { console.error('쓰는 법: node brief-check.js <틀.md> [--json] | --skeleton <종류> [제목]'); process.exit(2); }
  const r = check(a[0]);
  console.log(a.includes('--json') ? JSON.stringify(r, null, 1) : report(r));
  process.exit(r.error ? 2 : r.ready ? 0 : 1);
}
module.exports = { check, parseBrief, skeleton, findKind };
