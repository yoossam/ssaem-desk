#!/usr/bin/env node
// 계획서·공문·가정통신문을 처음부터 .hwpx로 만든다 (Node 18+, 외부 패키지 없음).
//
//   node make-doc.js <내용.md> <출력.hwpx> [--txt <본문.txt>]
//
// 내용 md 형식은 references/문서_만들기.md. 요약:
//   ---                          머리(front matter)
//   종류: 계획서 | 공문 | 가정통신문
//   제목: …   기관: …   부서: …   날짜: 2026. 12. 7.
//   수신: …   경유: …   붙임: [운영 계획서 1부., 참가 명단 1부.]   발신: ○○초등학교장   (공문)
//   ---
//   ## Ⅰ. 장 제목      ### 1. 절 제목      #### 가. 소제목
//   □ ○ - ·  개조식(위계 차례, 둘째 줄은 글 첫 자리에 맞춤)     ※ 덧붙임
//   1. 가. 1) 가) (1) (가)  공문 항목 기호(위계 차례)
//   | 머리 | 머리 |  표(첫 줄이 머리 줄, |---| 줄은 건너뜀, 칸 안 줄바꿈은 <br>)
//   > 글             옅은 바탕 상자(요약·알림)
//   [체계도]         다음 빈 줄까지 "이름: 글" 줄들(| 칸, ; 항목). 비전 → 목표 → 과제 → 세부 → 기대 효과
//   [추진 일정 3~2]  다음 빈 줄까지 "추진 내용 | 하는 달(3~5, 9) | 비고" 줄들. 월별 막대표
//   [요약: 제목]     다음 빈 줄까지 한 줄에 한 항목(①② 번호). 계획서 맨 앞 핵심 요약
//   [근거 상자: 제목] 다음 빈 줄까지 "값 | 단위 | 이름" 줄(2~4개) + "자료: …", "주: …"
//   [막대그래프: 제목] 다음 빈 줄까지 "이름 | 값 | 덧붙임" 줄들(2~15개). 값은 41.2%, 320명처럼
//   [띠그래프: 제목]  첫 줄 "문항 | 보기 | 보기 …", 다음 줄부터 "문항 | 비율 | 비율 …". 줄마다 합이 100%쯤
//   표 칸 합치기     칸에 < 만 쓰면 왼쪽 칸과, ^ 만 쓰면 위 칸과 합침. |---| 줄 위가 머리 줄
//   {c:RRGGBB:글}    색 글자({c:RRGGBB/10:글}이면 크기도 10pt로)
//   [사진 3열]       다음 빈 줄까지 "사진 파일 | 설명" 줄들(파일은 내용.md 기준 경로, jpg·png). 사진 정보(GPS 등)는 떼고 넣는다
//   [쪽 나눔]        다음 내용을 새 쪽에서 시작
//   [자르는 선]      가정통신문 회신서 위 자르는 선
//   **굵게**         줄 안 굵게
//
// 공문은 K-에듀파인 기안 본문에 붙여 넣을 글(항목 들여쓰기, 붙임, 끝.)을 <출력>_에듀파인.txt로도 쓴다.
//
// 생김새는 한글 고수(hangeul-gosu, https://github.com/yoorrard/hangeul-gosu, MIT, (c) 2026 유영재)의
// formal 프리셋(presets/formal.json)과 엔진(engine/hwpx.py, gosu.py의 band·boxnum·grid 표)을 따라 Node로 새로 짰다.
// 바탕 파일 assets/base.hwpx는 그 저장소의 template/ 폴더다.
'use strict';
const fs = require('fs');
const path = require('path');
const { readZip, writeZip } = require('./hwpx-zip');
const { wrongWeekday } = require('./final-check');

const BASE = path.join(__dirname, '..', 'assets', 'base.hwpx');
const HU = 7200 / 25.4;                       // 1mm = 283.46 HWPUNIT
const mm = v => Math.round(v * HU);
const PT = 0.3528;                            // 1pt = 0.3528mm
const LANGS = ['hangul', 'latin', 'hanja', 'japanese', 'other', 'symbol', 'user'];
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ------------------------------------------------------------------ 생김새 (formal 프리셋에서)
// 글꼴 번호: base.hwpx의 0 함초롬돋움, 1 함초롬바탕, 2 맑은 고딕, 3 HY헤드라인M + 여기서 더하는 4·5.
const ADD_FONTS = [['한컴 윤고딕 250', '함초롬돋움'], ['한컴 윤고딕 230', '함초롬돋움']];
const F = { dotum: 0, body: 1, display: 3, head: 4, table: 5 };
const LOOK = {
  계획서: {
    color: { ink: '#16233B', text: '#222222', muted: '#5A6577', accent: '#17396B', accent2: '#3F5F8C', line: '#98A8C0', head: '#E3E7ED', tint: '#F1F3F6', pop: '#C9A227' },
    size: { body: 11, table: 10, title: 21, chapter: 15, section: 12, sub: 11.5 },
    line: { body: 160, bullet: 155, table: 135 },
    font: { body: F.body, head: F.head, table: F.table, display: F.display },
    margin: { top: 20, bottom: 15, left: 15, right: 15 },   // 글 너비 180mm
    pageNum: true,
  },
  가정통신문: {   // 더 수수하고 부드럽게: 돋움 본문, 청록 한 가지, 넓은 줄 간격
    color: { ink: '#1E3A33', text: '#222222', muted: '#56645F', accent: '#2F6F5E', accent2: '#4F8A79', line: '#A9C4BA', head: '#E4EFEA', tint: '#F2F7F5', pop: '#2F6F5E' },
    size: { body: 11.5, table: 10.5, title: 19, chapter: 13, section: 12, sub: 11.5 },
    line: { body: 170, bullet: 165, table: 140 },
    font: { body: F.dotum, head: F.head, table: F.table, display: F.head },
    margin: { top: 18, bottom: 15, left: 15, right: 15 },
    pageNum: false,
  },
  공문: {         // 행정업무운영 편람의 기안문: 검정 글자, 꾸밈 없음, 여백 위 30·아래 15·왼쪽 20·오른쪽 15
    color: { ink: '#000000', text: '#000000', muted: '#000000', accent: '#000000', accent2: '#000000', line: '#000000', head: '#EDEDED', tint: '#F5F5F5', pop: '#000000' },
    size: { body: 13, table: 11, title: 22, chapter: 13, section: 13, sub: 13 },
    line: { body: 160, bullet: 160, table: 135 },
    font: { body: F.body, head: F.body, table: F.body, display: F.display },
    margin: { top: 30, bottom: 15, left: 20, right: 15 },
    pageNum: false,
  },
};

// ------------------------------------------------------------------ 글 너비 어림
function emOf(ch) {
  const c = ch.codePointAt(0);
  if (ch === ' ') return 0.33;
  if (c < 0x80) return /[A-Z0-9]/.test(ch) ? 0.6 : /[.,:;'()\[\]|!]/.test(ch) ? 0.3 : 0.52;
  return 1.0;
}
const estMm = (s, size) => [...String(s).replace(/\*\*/g, '')].reduce((a, ch) => a + emOf(ch), 0) * size * PT;

// ------------------------------------------------------------------ 머리(header.xml) 꾸리기
class Header {
  constructor(xml) {
    this.xml = xml;
    const next = tag => Math.max(-1, ...[...xml.matchAll(new RegExp(`<hh:${tag} id="(\\d+)"`, 'g'))].map(m => +m[1])) + 1;
    this.n = { charPr: next('charPr'), paraPr: next('paraPr'), borderFill: next('borderFill') };
    this.add = { charPr: [], paraPr: [], borderFill: [] };
    this.cache = new Map();
  }
  _id(kind, key, make) {
    const k = kind + '|' + key;
    if (this.cache.has(k)) return this.cache.get(k);
    const id = this.n[kind]++;
    this.add[kind].push(make(id));
    this.cache.set(k, id);
    return id;
  }
  // 글자 모양: size(pt), color, bold, font(번호)
  cp({ size = 11, color = '#222222', bold = false, font = F.body, spacing = 0 } = {}) {
    if (font === F.head && bold) bold = false;      // 윤고딕 250은 이미 굵다(덧칠하지 않는다)
    const key = JSON.stringify([size, color, bold, font, spacing]);
    return this._id('charPr', key, id => {
      const at = v => LANGS.map(l => `${l}="${v}"`).join(' ');
      return `<hh:charPr id="${id}" height="${Math.round(size * 100)}" textColor="${color}" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="2">`
        + `<hh:fontRef ${at(font)}/><hh:ratio ${at(100)}/><hh:spacing ${at(spacing)}/><hh:relSz ${at(100)}/><hh:offset ${at(0)}/>`
        + (bold ? '<hh:bold/>' : '')
        + '<hh:underline type="NONE" shape="SOLID" color="#000000"/><hh:strikeout shape="NONE" color="#000000"/>'
        + '<hh:outline type="NONE"/><hh:shadow type="NONE" color="#C0C0C0" offsetX="10" offsetY="10"/></hh:charPr>';
    });
  }
  // 문단 모양. first: 첫 줄 시작(mm), hang: 내어쓰기 너비(mm, 둘째 줄부터 first+hang에서 시작).
  // 한글의 내어쓰기는 intent를 음수로 적고, left는 첫 줄 자리, 둘째 줄부터 left+|intent| 자리에 놓는다.
  // tab=1(자동 탭)을 쓰면 첫 줄의 기호 뒤 탭이 내어쓰기 자리에 멈춰 글 첫 자리가 둘째 줄과 맞는다.
  pp({ align = 'JUSTIFY', line = 160, first = 0, hang = 0, prev = 0, next = 0, keepNext = false, keepWord = true, tab = 0 } = {}) {
    const key = JSON.stringify([align, line, first, hang, prev, next, keepNext, keepWord, tab]);
    return this._id('paraPr', key, id => {
      const L = mm(first), I = -mm(hang), P = mm(prev), N = mm(next);
      const m = k => `<hh:margin><hc:intent value="${I * k}" unit="HWPUNIT"/><hc:left value="${L * k}" unit="HWPUNIT"/>`
        + `<hc:right value="0" unit="HWPUNIT"/><hc:prev value="${P * k}" unit="HWPUNIT"/><hc:next value="${N * k}" unit="HWPUNIT"/></hh:margin>`
        + `<hh:lineSpacing type="PERCENT" value="${line}" unit="HWPUNIT"/>`;
      return `<hh:paraPr id="${id}" tabPrIDRef="${tab}" condense="0" fontLineHeight="0" snapToGrid="0" suppressLineNumbers="0" checked="0" textDir="LTR">`
        + `<hh:align horizontal="${align}" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/>`
        + `<hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="${keepWord ? 'BREAK_WORD' : 'KEEP_WORD'}" widowOrphan="0" keepWithNext="${keepNext ? 1 : 0}" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>`
        + '<hh:autoSpacing eAsianEng="0" eAsianNum="0"/>'
        + `<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">${m(1)}</hp:case><hp:default>${m(2)}</hp:default></hp:switch>`
        + '<hh:border borderFillIDRef="2" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>';
    });
  }
  // 테두리·바탕: 각 변은 [종류, 굵기mm, 색] 또는 null
  bf({ fill = null, l = null, r = null, t = null, b = null } = {}) {
    const key = JSON.stringify([fill, l, r, t, b]);
    return this._id('borderFill', key, id => {
      const side = (n, s) => { s = s || ['NONE', 0.1, '#000000']; return `<hh:${n} type="${s[0]}" width="${s[1]} mm" color="${s[2]}"/>`; };
      return `<hh:borderFill id="${id}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">`
        + '<hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>'
        + side('leftBorder', l) + side('rightBorder', r) + side('topBorder', t) + side('bottomBorder', b)
        + '<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>'
        + (fill ? `<hc:fillBrush><hc:winBrush faceColor="${fill}" hatchColor="#999999" alpha="0"/></hc:fillBrush>` : '')
        + '</hh:borderFill>';
    });
  }
  build() {
    let h = this.xml;
    // 글꼴: 일곱 언어 목록 모두에 더하고, 없는 곳(웹·맥)에서는 함초롬돋움으로 바뀌게 대체 글꼴을 적는다
    h = h.replace(/<hh:fontface lang="(\w+)" fontCnt="(\d+)">([\s\S]*?)<\/hh:fontface>/g, (all, lang, cnt, inner) => {
      let k = +cnt;
      let add = '';
      for (const [face, sub] of ADD_FONTS) {
        if (inner.includes(`face="${face}"`)) continue;
        add += `<hh:font id="${k++}" face="${face}" type="TTF" isEmbedded="0"><hh:substFont face="${sub}" type="TTF" isEmbedded="0" binaryItemIDRef=""/></hh:font>`;
      }
      return `<hh:fontface lang="${lang}" fontCnt="${k}">${inner}${add}</hh:fontface>`;
    });
    const put = (list, tag) => {
      const close = `</hh:${list}>`;
      const i = h.indexOf(close);
      h = h.slice(0, i) + this.add[tag].join('') + h.slice(i);
      const n = (h.match(new RegExp(`<hh:${tag} id=`, 'g')) || []).length;
      h = h.replace(new RegExp(`<hh:${list} itemCnt="\\d+"`), `<hh:${list} itemCnt="${n}"`);
    };
    put('charProperties', 'charPr');
    put('paraProperties', 'paraPr');
    put('borderFills', 'borderFill');
    return h;
  }
}

// ------------------------------------------------------------------ 내용 md 읽기
function parseDoc(src) {
  src = src.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const meta = {};
  let body = src;
  const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) {
    body = src.slice(m[0].length);
    let lastKey = null;
    for (const line of m[1].split('\n')) {
      const li = line.match(/^\s+-\s+(.*)$/);
      if (li && lastKey) { (meta[lastKey] = [].concat(meta[lastKey] || [])).push(unq(li[1])); continue; }
      const kv = line.match(/^([^:]+):\s*(.*)$/);
      if (!kv) continue;
      lastKey = kv[1].trim();
      let v = kv[2].trim();
      if (/^\[.*\]$/.test(v)) v = splitList(v.slice(1, -1)).map(unq).filter(Boolean);
      else v = unq(v);
      meta[lastKey] = v === '' ? [] : v;
    }
  }
  return { meta, lines: body.split('\n') };
}
function unq(s) { s = String(s).trim(); return /^".*"$|^'.*'$/.test(s) ? s.slice(1, -1) : s; }
function splitList(s) {   // 따옴표 안의 쉼표는 나누지 않는다
  const out = []; let cur = '', q = null;
  for (const ch of s) {
    if (q) { if (ch === q) q = null; cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === ',') { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map(x => x.trim());
}
const asList = v => (Array.isArray(v) ? v : v ? [v] : []);

// 줄을 블록으로
const BULLETS = ['□', '○', '-', '·'];
const NUMS = [   // 공문 항목 기호의 위계(시행규칙 제2조): 1. 가. 1) 가) (1) (가) ① ㉮
  [/^(\d{1,2}\.)\s+/, 1], [/^([가-하]\.)\s+/, 2], [/^(\d{1,2}\))\s+/, 3], [/^([가-하]\))\s+/, 4],
  [/^(\(\d{1,2}\))\s+/, 5], [/^(\([가-하]\))\s+/, 6], [/^([①-⑳])\s*/, 7], [/^([㉮-㉻])\s*/, 8]];
// [추진 일정 3~2]: '추진 내용 | 하는 달 | 비고' 줄들. 하는 달은 '3~12', '4~6, 9~11', '6, 11'처럼(11~2처럼 해를 넘겨도 된다)
const monthSpan = (a, b) => { const o = []; let m = a; for (let k = 0; k < 12; k++) { o.push(m); if (m === b) break; m = m % 12 + 1; } return o; };
function parseMonths(spec) {
  const out = [];
  for (const part of String(spec).split(/[,，]/)) {
    const m = part.replace(/월/g, '').trim().match(/^(\d{1,2})(?:\s*[~∼-]\s*(\d{1,2}))?$/);
    if (!m) continue;
    for (const x of m[2] ? monthSpan(+m[1], +m[2]) : [+m[1]]) if (x >= 1 && x <= 12 && !out.includes(x)) out.push(x);
  }
  return out;
}
function parseGantt(range, body) {
  const rows = body.map(l => l.replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim()))
    .filter(r => r.length >= 2 && !/^:?-{2,}:?$/.test(r[0]))
    .map(r => ({ task: r[0], months: parseMonths(r[1]), note: r[2] || '' }));
  let months = range ? parseMonths(range) : [];
  if (months.length < 2) {   // 범위를 안 주면 학년도(3월~2월) 차례로, 쓰인 달의 처음부터 끝까지
    const order = monthSpan(3, 2), used = order.filter(m => rows.some(r => r.months.includes(m)));
    months = used.length ? order.slice(order.indexOf(used[0]), order.indexOf(used[used.length - 1]) + 1) : order;
  }
  return { months, rows };
}
// [근거 상자: 제목]: '값 | 단위 | 이름' 줄들(2~4개) + '자료: …', '주: …'
function parseEvidence(title, body) {
  const items = [];
  let source = '', note = '';
  for (const l of body) {
    let m;
    if ((m = l.match(/^(자료|출처)\s*[:：]\s*(.*)$/))) { source = m[2]; continue; }
    if ((m = l.match(/^주\s*[:：]\s*(.*)$/))) { note = m[1]; continue; }
    const r = l.replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim());
    if (r.length >= 2) items.push(r.length === 2 ? { value: r[0], unit: '', name: r[1] } : { value: r[0], unit: r[1], name: r.slice(2).join(' ') });
  }
  return { title, items, source, note };
}
// [체계도]: '이름: 글' 줄들. 글을 |로 나누면 칸(과제)이 되고, 칸 안을 ;로 나누면 · 항목이 된다
function parseSystem(body) {
  return body.map(l => {
    const m = l.match(/^([^:：|]{1,12})[:：]\s*(.*)$/);
    const name = m ? m[1].trim() : '';
    const rest = m ? m[2] : l;
    const parts = rest.split('|').map(x => x.trim());
    if (parts.length === 1 && !parts[0].includes(';')) return { name, text: parts[0] };
    return { name, cells: parts.map(x => (x.includes(';') ? x.split(';').map(y => y.trim()).filter(Boolean) : x)) };
  });
}
const numOf = v => { const m = String(v).replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? Math.max(0, +m[0]) : NaN; };   // ○(모름)는 NaN
function parseBars(title, body) {
  const items = body.filter(r => r.length >= 2).map(r => ({ name: r[0], label: r[1], value: numOf(r[1]), note: r[2] || '' }));
  return { title, items };
}
function parseStack(title, body) {
  const [head = [], ...rest] = body.filter(r => r.length >= 3);
  return { title, keys: head.slice(1), rows: rest.map(r => ({ name: r[0], labels: r.slice(1), values: r.slice(1).map(numOf) })) };
}
function blocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const s = raw.trim();
    if (!s) { i++; continue; }
    if (s.startsWith('|')) {
      const rows = [];
      let head = 0;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const r = lines[i].trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim());
        if (r.every(x => /^:?-{2,}:?$/.test(x))) { if (!head) head = rows.length; } else rows.push(r);
        i++;
      }
      out.push({ t: 'table', rows, head: Math.max(1, head) });   // |---| 줄 위가 머리 줄(없으면 첫 줄)
      continue;
    }
    let g;
    if ((g = s.match(/^\[(요약|근거 ?상자)\s*[:：]?\s*([^\]]*)\]$/))) {
      const body = [];
      i++;
      while (i < lines.length && lines[i].trim()) body.push(lines[i++].trim());
      if (g[1] === '요약') out.push({ t: 'summary', title: g[2].trim(), items: body.map(x => x.replace(/^(?:[-·*]\s+|\d+\.\s+|[①-⑩]\s*)/, '')) });
      else out.push({ t: 'evidence', ...parseEvidence(g[2].trim(), body) });
      continue;
    }
    if ((g = s.match(/^\[(막대|띠) ?그래프\s*[:：]?\s*([^\]]*)\]$/))) {
      const body = [];
      i++;
      while (i < lines.length && lines[i].trim()) body.push(lines[i++].trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim()));
      out.push(g[1] === '막대' ? { t: 'bars', ...parseBars(g[2].trim(), body) } : { t: 'stack', ...parseStack(g[2].trim(), body) });
      continue;
    }
    if ((g = s.match(/^\[사진\s*(\d)?\s*열?\s*\]$/))) {
      const body = [];
      i++;
      while (i < lines.length && lines[i].trim()) body.push(lines[i++].trim());
      out.push({ t: 'photos', cols: Math.min(4, Math.max(1, +(g[1] || 0) || Math.min(3, body.length) || 1)),
        items: body.map(x => { const [f, ...c] = x.split('|'); return { file: f.trim(), caption: c.join('|').trim() }; }) });
      continue;
    }
    if ((g = s.match(/^\[(추진 ?일정|일정표|체계도)\s*([^\]]*)\]$/))) {
      // 다음 빈 줄까지가 한 덩어리
      const body = [];
      i++;
      while (i < lines.length && lines[i].trim()) body.push(lines[i++].trim());
      if (g[1] === '체계도') out.push({ t: 'system', rows: parseSystem(body) });
      else out.push({ t: 'gantt', ...parseGantt(g[2].trim(), body) });
      continue;
    }
    i++;
    let m;
    if (/^\[쪽 ?나눔\]$/.test(s)) out.push({ t: 'break' });
    else if (/^\[자르는 ?선\]$/.test(s)) out.push({ t: 'cut' });
    else if ((m = s.match(/^##\s+(?:([ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+|\d+)\.?\s+)?(.+)$/)) && !s.startsWith('###')) out.push({ t: 'chapter', num: m[1] || '', text: m[2] });
    else if ((m = s.match(/^###\s+(?:(\d+)\.?\s+)?(.+)$/)) && !s.startsWith('####')) out.push({ t: 'section', num: m[1] || '', text: m[2] });
    else if ((m = s.match(/^####\s+(.+)$/))) out.push({ t: 'sub', text: m[1] });
    else if ((m = s.match(/^>\s?(.*)$/))) {
      const last = out[out.length - 1];
      if (last && last.t === 'box') last.lines.push(m[1]); else out.push({ t: 'box', lines: [m[1]] });
    }
    else if ((m = s.match(/^※\s*(.*)$/))) out.push({ t: 'note', text: m[1] });
    else if (BULLETS.includes(s[0]) && (s[1] === ' ' || s[1] === '\t')) out.push({ t: 'bullet', lv: BULLETS.indexOf(s[0]), mark: s[0], text: s.slice(2).trim() });
    else {
      const n = NUMS.find(([re]) => re.test(s));
      if (n) { const mm_ = s.match(n[0]); out.push({ t: 'item', lv: n[1], mark: mm_[1], text: s.slice(mm_[0].length) }); }
      else out.push({ t: 'text', text: s });
    }
  }
  return out;
}

// ------------------------------------------------------------------ 문서 짜기
class Doc {
  constructor(kind, header, look) {
    this.kind = kind; this.H = header; this.L = look; this.C = look.color; this.Z = look.size;
    this.W = 210 - look.margin.left - look.margin.right;
    this.body = []; this.pid = 1; this.oid = 1000; this.pendingBreak = false; this.first = true;
  }
  runs(text, cpOpt) {
    // **굵게**, ⇥(탭), {c:RRGGBB:글}(색 글자), {z:크기:글}(글자 크기, pt)를 run으로
    const out = [];
    const parts = String(text).split(/(\*\*[^*]+\*\*|⇥|\{[cz]:[^:}]+:[^}]*\})/).filter(x => x !== '');
    for (const part of parts) {
      if (part === '⇥') { out.push(`<hp:run charPrIDRef="${this.H.cp(cpOpt)}"><hp:t><hp:tab width="0" leader="0" type="1"/></hp:t></hp:run>`); continue; }
      const mk = part.match(/^\{([cz]):([^:}]+):([^}]*)\}$/);
      if (mk) {
        const [col, sz] = mk[2].split('/');      // {c:RRGGBB/10:글}이면 색과 크기를 함께
        const o = mk[1] === 'c' ? { ...cpOpt, color: '#' + col.replace(/^#/, '').toUpperCase(), size: +sz || cpOpt.size } : { ...cpOpt, size: +mk[2] || cpOpt.size };
        out.push(`<hp:run charPrIDRef="${this.H.cp(o)}"><hp:t>${esc(mk[3])}</hp:t></hp:run>`);
        continue;
      }
      const bold = /^\*\*.*\*\*$/.test(part);
      const t = bold ? part.slice(2, -2) : part;
      const o = bold ? { ...cpOpt, bold: true } : cpOpt;
      out.push(`<hp:run charPrIDRef="${this.H.cp(o)}"><hp:t>${esc(t)}</hp:t></hp:run>`);
    }
    if (!out.length) out.push(`<hp:run charPrIDRef="${this.H.cp(cpOpt)}"><hp:t/></hp:run>`);
    return out.join('');
  }
  para(text, ppOpt, cpOpt, { inCell = false } = {}) {
    const brk = !inCell && this.pendingBreak ? 1 : 0;
    if (!inCell) { this.pendingBreak = false; this.first = false; }
    return `<hp:p id="${this.pid++}" paraPrIDRef="${this.H.pp(ppOpt)}" styleIDRef="0" pageBreak="${brk}" columnBreak="0" merged="0">${this.runs(text, cpOpt)}</hp:p>`;
  }
  add(xml) { this.body.push(xml); }
  gapTop(v) { return this.first || this.pendingBreak ? 0 : v; }
  // 표 하나: cols(mm), rows: [[{paras(xml), bf, cs, rs, va, margin}]], heights(mm)
  table(cols, rows, heights, { flow = false, repeat = false, prev = 1, next = 1, align = 'LEFT', keepNext = false } = {}) {
    const ncol = cols.length, nrow = rows.length;
    const occ = Array.from({ length: nrow }, () => Array(ncol).fill(false));
    const trs = rows.map((row, ri) => {
      if (!row.length) throw new Error(`표의 ${ri + 1}번째 줄에 칸이 없습니다(한글이 열지 못함)`);
      let ci = 0;
      const tcs = row.map(c => {
        while (ci < ncol && occ[ri][ci]) ci++;
        const cs = c.cs || 1, rs = c.rs || 1;
        for (let rr = ri; rr < Math.min(ri + rs, nrow); rr++) for (let cc = ci; cc < Math.min(ci + cs, ncol); cc++) occ[rr][cc] = true;
        const w = cols.slice(ci, ci + cs).reduce((a, b) => a + b, 0), h = heights.slice(ri, ri + rs).reduce((a, b) => a + b, 0);
        const m = c.margin || [1.8, 1.8, 1.0, 1.0];
        const x = `<hp:tc name="" header="${repeat && ri === 0 ? 1 : 0}" hasMargin="1" protect="0" editable="0" dirty="0" borderFillIDRef="${c.bf}">`
          + `<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="${c.va || 'CENTER'}" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${c.paras}</hp:subList>`
          + `<hp:cellAddr colAddr="${ci}" rowAddr="${ri}"/><hp:cellSpan colSpan="${cs}" rowSpan="${rs}"/>`
          + `<hp:cellSz width="${mm(w)}" height="${mm(h)}"/><hp:cellMargin left="${mm(m[0])}" right="${mm(m[1])}" top="${mm(m[2])}" bottom="${mm(m[3])}"/></hp:tc>`;
        ci += cs;
        return x;
      });
      return '<hp:tr>' + tcs.join('') + '</hp:tr>';
    });
    const holes = []; occ.forEach((r, ri) => r.forEach((v, ci) => { if (!v) holes.push([ri, ci]); }));
    if (holes.length) throw new Error('표에 빈 자리가 있습니다(행, 열): ' + JSON.stringify(holes.slice(0, 5)));
    const oid = this.oid++;
    const none = this.H.bf({});
    const tbl = `<hp:tbl id="${oid}" zOrder="${oid}" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="${repeat ? 1 : 0}" rowCnt="${nrow}" colCnt="${ncol}" cellSpacing="0" borderFillIDRef="${none}" noAdjust="0">`
      + `<hp:sz width="${mm(cols.reduce((a, b) => a + b, 0))}" widthRelTo="ABSOLUTE" height="${mm(heights.reduce((a, b) => a + b, 0))}" heightRelTo="ABSOLUTE" protect="0"/>`
      + `<hp:pos treatAsChar="${flow ? 0 : 1}" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>`
      + '<hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:inMargin left="510" right="510" top="283" bottom="283"/>'
      + trs.join('') + '</hp:tbl>';
    const brk = this.pendingBreak ? 1 : 0;
    const pp = this.H.pp({ align, line: 100, prev: this.gapTop(prev), next, keepNext });
    this.pendingBreak = false; this.first = false;
    this.add(`<hp:p id="${this.pid++}" paraPrIDRef="${pp}" styleIDRef="0" pageBreak="${brk}" columnBreak="0" merged="0"><hp:run charPrIDRef="${this.H.cp({ size: 1 })}">${tbl}<hp:t/></hp:run></hp:p>`);
  }
  cellParas(text, { size, color, bold = false, font, align = 'LEFT', line }) {
    return String(text).split(/<br\s*\/?>/i).map(t => this.para(t.trim(), { align, line: line || this.L.line.table }, { size, color, bold, font }, { inCell: true })).join('');
  }
  lines(text, size, width, line, k = 1) {   // 칸 높이 어림(mm). k: 글꼴 폭 배율(윤고딕은 0.9). 한글이 열 때 글에 맞춰 다시 늘린다
    return String(text).split(/<br\s*\/?>/i).reduce((a, t) => a + Math.max(1, Math.ceil(estMm(t, size) * k / Math.max(width, 5) - 0.04)), 0) * size * PT * line / 100;
  }
}

// ---- 부품
function titleBlock(d, meta) {
  const { C, Z, L } = d;
  if (d.kind === '계획서') {
    // 겹선 표지 띠: 위·아래 굵은 남색 선 사이 큰 제목(HY헤드라인M)
    const cell = { paras: d.cellParas(meta.제목 || '○○ 계획', { size: Z.title, color: C.ink, font: L.font.display, align: 'CENTER', line: 120 }),
      bf: d.H.bf({ t: ['SOLID', 0.8, C.accent], b: ['SOLID', 0.8, C.accent] }), margin: [3, 3, 2.5, 2.5] };
    d.table([d.W], [[cell]], [Math.max(18, d.lines(meta.제목, Z.title, d.W - 6, 120) + 7)], { align: 'CENTER', next: 1.5 });
    const who = [meta.기관, meta.부서].filter(Boolean).join(' ');
    const line2 = [meta.날짜, who].filter(Boolean).join('   ');
    if (line2) d.add(d.para(line2, { align: 'RIGHT', line: 130, next: 4 }, { size: Z.body - 0.5, color: C.muted, font: F.head }));
  } else if (d.kind === '가정통신문') {
    // 위: 왼쪽 '가정통신문' 이름표, 오른쪽 기관·날짜·호수. 아래: 큰 제목과 가는 밑줄
    const right = [meta.기관, meta.호수, meta.날짜].filter(Boolean).join('  |  ');
    const lab = { paras: d.cellParas('가정통신문', { size: 11, color: '#FFFFFF', font: F.head, align: 'CENTER', line: 100 }), bf: d.H.bf({ fill: C.accent }), margin: [1, 1, 0.8, 0.8] };
    const info = { paras: d.cellParas(right || ' ', { size: 10, color: C.muted, font: F.table, align: 'RIGHT', line: 110 }), bf: d.H.bf({ b: ['SOLID', 0.4, C.accent] }), margin: [2, 0.5, 0.8, 0.8] };
    d.table([28, d.W - 28], [[lab, info]], [7.5], { next: 6 });
    const ttl = { paras: d.cellParas(meta.제목 || '○○ 안내', { size: Z.title, color: C.ink, font: F.head, align: 'CENTER', line: 120 }),
      bf: d.H.bf({ b: ['SOLID', 0.25, C.line] }), margin: [2, 2, 1, 2.5] };
    d.table([d.W], [[ttl]], [Math.max(12, d.lines(meta.제목, Z.title, d.W - 4, 120) + 4)], { align: 'CENTER', next: 5 });
  } else {   // 공문: 두문(행정기관명, 수신, (경유), 제목)
    const org = meta.기관 || '○○초등학교';
    d.add(d.para([...org].join(' '), { align: 'CENTER', line: 130, next: 7 }, { size: Z.title, color: '#000000', font: F.display }));
    d.add(d.para('수신  ' + (meta.수신 || '○○'), { align: 'LEFT', line: 160 }, { size: Z.body, color: '#000000', font: L.font.body }));
    d.add(d.para('(경유)' + (meta.경유 && String(meta.경유).length ? '  ' + meta.경유 : ''), { align: 'LEFT', line: 160 }, { size: Z.body, color: '#000000', font: L.font.body }));
    d.add(d.para('제목  ' + (meta.제목 || '○○'), { align: 'LEFT', line: 160, first: 0, hang: estMm('제목  ', Z.body), keepWord: true }, { size: Z.body, color: '#000000', font: L.font.body }));
    rule(d, 0.4, 1.2, 3.6);
  }
}
function rule(d, w, prev, next, color = '#000000') {
  d.table([d.W], [[{ paras: d.para('', { line: 100 }, { size: 1 }, { inCell: true }), bf: d.H.bf({ t: ['SOLID', w, color] }), margin: [0, 0, 0, 0] }]], [0.6], { prev, next });
}
function chapter(d, b) {
  const { C, Z, L } = d;
  if (d.kind !== '계획서') return section(d, { num: b.num, text: b.text, big: true });
  // 장 제목 띠(band): 주색 번호 칸 + 옅은 제목 띠 + 강조색 밑줄
  const ul = ['SOLID', 0.8, C.pop];
  const num = { paras: d.cellParas(b.num || '', { size: Z.chapter + 1.5, color: '#FFFFFF', font: F.display, align: 'CENTER', line: 100 }), bf: d.H.bf({ fill: C.accent, b: ul }), margin: [0, 0, 0, 0] };
  const ttl = { paras: d.cellParas(b.text, { size: Z.chapter + 1, color: C.ink, font: L.font.display, align: 'LEFT', line: 100 }), bf: d.H.bf({ fill: C.tint, b: ul }), margin: [4, 1, 0, 0] };
  d.table([16, d.W - 16], [[num, ttl]], [11.5], { prev: 5.5, next: 2.5, keepNext: true });
}
function section(d, b) {
  const { C, Z, L } = d;
  if (d.kind === '계획서') {
    // 번호 칸 절 제목(boxnum)
    const ul = ['SOLID', 0.5, C.accent2];
    if (b.num) {
      const num = { paras: d.cellParas(b.num, { size: Z.section, color: '#FFFFFF', font: F.head, align: 'CENTER', line: 110 }), bf: d.H.bf({ fill: C.accent, b: ul }), margin: [0, 0, 0.35, 0.35] };
      const ttl = { paras: d.cellParas(b.text, { size: Z.section, color: C.ink, font: F.head, line: 110 }), bf: d.H.bf({ b: ul }), margin: [2.4, 1, 0.35, 0.35] };
      d.table([7.6, d.W - 7.6], [[num, ttl]], [6.4], { prev: 3.5, next: 1.5, keepNext: true });
    } else {
      const ttl = { paras: d.cellParas(b.text, { size: Z.section, color: C.ink, font: F.head, line: 110 }), bf: d.H.bf({ b: ul }), margin: [0.5, 1, 0.35, 0.35] };
      d.table([d.W], [[ttl]], [6.4], { prev: 3.5, next: 1.5, keepNext: true });
    }
    return;
  }
  // 가정통신문·공문: 표 없는 문단 제목
  const lab = b.num ? (/[.)]$/.test(b.num) ? b.num : b.num + '.') + ' ' : '';
  const size = b.big ? Z.chapter : Z.section;
  if (d.kind === '가정통신문') {
    d.add(d.para('■ ' + lab + b.text, { align: 'LEFT', line: 130, prev: d.gapTop(4.5), next: 1.5, keepNext: true }, { size, color: C.accent, font: F.head }));
  } else {
    d.add(d.para(lab + b.text, { align: 'LEFT', line: 160, prev: d.gapTop(2), keepNext: true }, { size, color: '#000000', font: L.font.body, bold: true }));
  }
}
function sub(d, b) {
  const { C, Z } = d;
  d.add(d.para(b.text, { align: 'LEFT', line: 130, prev: d.gapTop(2.2), next: 0.8, keepNext: true }, { size: Z.sub, color: C.ink, font: F.head }));
}
// 개조식: □ ○ - ·  (기호 너비 + 틈 = 내어쓰기, 아래 수준은 윗 수준의 글 첫 자리에서 시작)
function bulletWidths(size) {
  return BULLETS.map((m, k) => +(estMm(m, size + (k === 0 ? 0.2 : 0)) + (k < 2 ? 1.6 : 1.2)).toFixed(2));
}
function bullet(d, b) {
  const { C, Z, L } = d;
  const ws = bulletWidths(Z.body);
  const first = ws.slice(0, b.lv).reduce((a, x) => a + x, 0);
  const top = b.lv === 0 && d.kind === '계획서';
  const prev = d.gapTop(b.lv === 0 ? 1.6 : 0.4);
  const cpo = { size: top ? Z.body + 0.2 : Z.body, color: b.lv === 0 ? C.ink : C.text, font: top ? F.head : L.font.body };
  d.add(d.para(`${b.mark}⇥${b.text}`, { align: 'JUSTIFY', line: L.line.bullet, first, hang: ws[b.lv], prev, tab: 1, keepNext: !!b.keepNext }, cpo));
}
// 공문 항목: 1.은 왼쪽 끝, 아래 단계는 한 글자(2타)씩 들어가고, 줄을 넘긴 글은 항목 글 첫 자리에 맞춘다
function item(d, b) {
  const { Z, L, C } = d;
  const EM = Z.body * PT;
  const first = EM * (b.lv - 1);
  const hang = Math.max(estMm(b.mark, Z.body) + EM * 0.45, EM * (b.lv === 1 ? 1.32 : 1.6));
  d.add(d.para(`${b.mark}⇥${b.text}`, { align: 'JUSTIFY', line: L.line.bullet, first: +first.toFixed(2), hang: +hang.toFixed(2), prev: d.gapTop(b.lv === 1 ? 1.2 : 0.3), tab: 1 },
    { size: Z.body, color: C.text, font: L.font.body }));
}
function note(d, b) {
  const { Z, L, C } = d;
  const hang = estMm('※', Z.body - 0.5) + 1.2;
  d.add(d.para(`※⇥${b.text}`, { align: 'JUSTIFY', line: L.line.bullet, first: 0, hang, prev: d.gapTop(0.6), tab: 1 }, { size: Z.body - 0.5, color: C.text, font: L.font.body }));
}
function text(d, b) {
  const { Z, L, C } = d;
  d.add(d.para(b.text, { align: 'JUSTIFY', line: L.line.body, prev: d.gapTop(1), first: 0 }, { size: Z.body, color: C.text, font: L.font.body }));
}
function box(d, b) {
  const { Z, L, C } = d;
  const paras = b.lines.map(t => d.para(t, { align: 'JUSTIFY', line: L.line.body }, { size: Z.body, color: C.text, font: L.font.body }, { inCell: true })).join('');
  const h = b.lines.reduce((a, t) => a + d.lines(t, Z.body, d.W - 8, L.line.body), 0) + 5;
  const edge = ['SOLID', 0.25, C.line];
  d.table([d.W], [[{ paras, bf: d.H.bf({ fill: C.tint, l: edge, r: edge, t: edge, b: edge }), margin: [4, 4, 2.4, 2.4], va: 'CENTER' }]], [h], { prev: 2, next: 2 });
}
// 쪽을 넘겨 나뉘는 표(글자처럼 취급하지 않음)는 한 쪽에 다 못 들어갈 만큼 긴 표에만 쓴다.
// 짧은 표까지 그렇게 두면 표가 통째로 다음 쪽으로 밀릴 때 쪽 그림 렌더러가 뒤 내용을 표 위에 겹쳐 그린다.
const long = hs => hs.reduce((a, x) => a + x, 0) > 120;
// 칸 합치기: 표 칸에 '<'만 쓰면 왼쪽 칸과, '^'만 쓰면 위 칸과 합친다. 합친 칸은 직사각형이어야 한다.
function mergeGrid(rows) {
  const nr = rows.length, nc = rows[0].length;
  const own = rows.map(() => Array(nc).fill(null));
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    const v = rows[r][c];
    if (v === '<' && c > 0) own[r][c] = own[r][c - 1];
    else if (v === '^' && r > 0) own[r][c] = own[r - 1][c];
    else own[r][c] = [r, c];
  }
  const span = new Map();
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    const k = own[r][c].join(',');
    const sp = span.get(k) || { r0: r, c0: c, r1: r, c1: c, n: 0 };
    sp.r1 = Math.max(sp.r1, r); sp.c1 = Math.max(sp.c1, c); sp.n++;
    span.set(k, sp);
  }
  for (const [k, sp] of span) {
    if ((sp.r1 - sp.r0 + 1) * (sp.c1 - sp.c0 + 1) !== sp.n) throw new Error(`표 칸 합치기가 직사각형이 아닙니다(${+k.split(',')[0] + 1}번째 줄 '${rows[sp.r0][sp.c0]}'): '<'와 '^'를 합칠 칸 모두에 적으세요`);
  }
  return { own, span };
}
function dataTable(d, b) {
  const { Z, L, C } = d;
  const rows = b.rows;
  const ncol = Math.max(...rows.map(r => r.length));
  rows.forEach(r => { while (r.length < ncol) r.push(''); });
  const headN = Math.min(b.head || 1, rows.length);
  const { own, span } = mergeGrid(rows);
  const sp = (r, c) => span.get(own[r][c].join(','));
  // 열 너비: 열마다 가장 긴 글 너비에 맞춰 나눈다(좁은 열 최소 12mm). 여러 열을 합친 칸은 재지 않는다
  const width = t => Math.max(...String(t).split(/<br\s*\/?>/i).map(x => estMm(x, Z.table) * 0.92));
  const need = Array.from({ length: ncol }, (_, c) => Math.max(12, ...rows.map((r, ri) => {
    const x = sp(ri, c);
    return x.c0 === c && x.r0 === ri && x.c1 === c ? Math.min(70, width(r[c]) + 4) : 0;
  })));
  const tot = need.reduce((a, x) => a + x, 0);
  const cols = need.map(x => +(x / tot * d.W).toFixed(2));
  cols[ncol - 1] = +(d.W - cols.slice(0, -1).reduce((a, x) => a + x, 0)).toFixed(2);
  const official = d.kind === '공문';
  const thin = ['SOLID', 0.12, official ? '#000000' : C.line];
  const thick = ['SOLID', official ? 0.4 : 0.5, official ? '#000000' : C.accent];
  const totalRow = ri => ri === rows.length - 1 && ri >= headN && /^(합계|총계|계|소계)$/.test(String(rows[ri][0]).replace(/\s/g, ''));
  const heights = rows.map((_, ri) => (ri < headN ? 7.5 : 7));
  const out = rows.map((r, ri) => {
    const cells = [];
    r.forEach((v, ci) => {
      const x = sp(ri, ci);
      if (x.r0 !== ri || x.c0 !== ci) return;   // 합쳐져 가려진 자리
      const cs = x.c1 - x.c0 + 1, rs = x.r1 - x.r0 + 1;
      const head = ri < headN, tot_ = totalRow(ri);
      const w = cols.slice(ci, ci + cs).reduce((a, y) => a + y, 0);
      const inner = w - 3.6;
      const isNum = /^[-+]?[\d,.○]+\s*(%|원|명|개|회|시간|점|권|천 원|만 원)?$/.test(v.trim());
      const shortTxt = estMm(v, Z.table) < inner * 0.9 && v.length <= 14;
      const align = head || isNum || shortTxt || rs > 1 ? 'CENTER' : 'LEFT';
      const h = d.lines(v || ' ', Z.table, inner, L.line.table, L.font.table === F.table ? 0.9 : 1) + 2.4;
      if (rs === 1) heights[ri] = Math.max(heights[ri], h);
      const lastRow = x.r1 === rows.length - 1;
      cells.push({
        paras: d.cellParas(v || ' ', { size: Z.table, color: head || tot_ ? C.ink : C.text, font: head || tot_ ? F.head : L.font.table, align, line: L.line.table }),
        bf: d.H.bf({ fill: head ? C.head : tot_ ? C.tint : null, l: ci === 0 && !official ? null : thin, r: x.c1 === ncol - 1 && !official ? null : thin,
          t: ri === 0 ? thick : thin, b: lastRow ? thick : (x.r1 === headN - 1 ? ['SOLID', 0.25, official ? '#000000' : C.accent2] : thin) }),
        cs, rs, margin: [1.8, 1.8, 1.0, 1.0],
      });
    });
    if (!cells.length) throw new Error(`표의 ${ri + 1}번째 줄이 모두 위 칸과 합쳐졌습니다(한글이 열지 못함). 그 줄을 지우세요`);
    return cells;
  });
  const hs = heights.map(h => +h.toFixed(2));
  d.table(cols, out, hs, { flow: long(hs), repeat: long(hs), prev: d.gapTop(1.5), next: 1.5 });
}
// 사진 표: 칸마다 사진(가운데) + 설명 한 줄. 사진은 칸 너비에 맞추고 높이는 4:3 칸 안에 들어가게 줄인다
function photos(d, b) {
  const { Z, C } = d;
  // 칸 너비는 열 수(b.cols)로 정하고, 사진이 그보다 적으면 표를 그만큼만 그려 가운데에 둔다(빈 칸 없이)
  const cw = +(d.W / b.cols).toFixed(2), n = Math.min(b.cols, b.items.length), cols = Array(n).fill(cw);
  const boxW = cw - 4, boxH = Math.min(boxW * 0.75, b.cols === 1 ? 110 : 70);
  const thin = ['SOLID', 0.12, d.kind === '공문' ? '#000000' : C.line];
  const rows = [], heights = [];
  for (let r = 0; r < b.items.length; r += n) {
    const row = [];
    for (let k = 0; k < n; k++) {
      const it = b.items[r + k];
      let paras;
      if (!it) paras = d.para(' ', { align: 'CENTER', line: 100 }, { size: Z.table }, { inCell: true });
      else {
        const file = path.resolve(d.baseDir || '.', it.file);
        let pic = null;
        try {
          if (fs.existsSync(file)) {
            const img = d.album.add(file);
            const k_ = Math.min(boxW / img.w, boxH / img.h);
            pic = require('./photo').picXml(d.oid++, img.name, +(img.w * k_).toFixed(2), +(img.h * k_).toFixed(2), img.w, img.h, it.caption || '사진');
          } else d.album.warn.push(`사진 없음: ${it.file} (자리만 비워 둠)`);
        } catch (e) { d.album.warn.push(e.message); }
        const picP = pic ? `<hp:p id="${d.pid++}" paraPrIDRef="${d.H.pp({ align: 'CENTER', line: 100 })}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="${d.H.cp({ size: 10 })}">${pic}<hp:t/></hp:run></hp:p>`
          : d.para(`(사진: ${it.file})`, { align: 'CENTER', line: 100 }, { size: Z.table, color: '#C00000' }, { inCell: true });
        paras = picP + d.para(it.caption || ' ', { align: 'CENTER', line: 120 }, { size: Z.table - 0.5, color: C.text }, { inCell: true });
      }
      row.push({ paras, bf: d.H.bf({ l: thin, r: thin, t: thin, b: thin }), margin: [1.5, 1.5, 1.5, 1.5] });
    }
    rows.push(row); heights.push(+(boxH + 3 + Z.table * PT * 1.4 + 3).toFixed(2));
  }
  d.table(cols, rows, heights, { align: 'CENTER', prev: d.gapTop(1.5), next: 1.5 });
}
// 색 섞기: tint는 흰색 쪽으로 k만큼, shade는 검정 쪽으로 k만큼
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const toHex = a => '#' + a.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const tint = (c, k) => toHex(hex(c).map(v => v + (255 - v) * k));
const shade = (c, k) => toHex(hex(c).map(v => v * (1 - k)));

// 추진 일정 막대표(hangeul-gosu blocks.gantt): 하는 달 칸을 옅은 주색으로 채워 막대처럼 잇는다
function gantt(d, b) {
  const { C, Z, L } = d;
  if (!b.rows.length) return;
  const months = b.months;
  const size = Z.table - 0.4;
  const hasNote = b.rows.some(r => r.note);
  const taskW = Math.min(62, Math.max(38, ...b.rows.map(r => estMm(r.task, size) * 0.92 + 4)));
  const noteW = hasNote ? Math.min(30, Math.max(16, ...b.rows.map(r => estMm(r.note, size - 0.4) * 0.92 + 3))) : 0;
  const mw = +((d.W - taskW - noteW) / months.length).toFixed(2);
  const cols = [taskW, ...months.map(() => mw)].concat(hasNote ? [noteW] : []);
  cols[cols.length - 1] = +(d.W - cols.slice(0, -1).reduce((a, x) => a + x, 0)).toFixed(2);
  const official = d.kind === '공문';
  const hl = ['SOLID', 0.12, official ? '#000000' : C.line];
  const hb = ['SOLID', 0.5, official ? '#000000' : C.ink];
  const on = official ? '#BFBFBF' : tint(C.accent, 0.45);      // 흑백으로 찍어도 검은 덩어리가 되지 않게 옅게
  const hcell = (t, cs = 1, rs = 1) => ({ paras: d.cellParas(t, { size, color: C.ink, font: F.head, align: 'CENTER', line: 110 }),
    bf: d.H.bf({ fill: C.head, t: hb, b: ['SOLID', 0.2, official ? '#000000' : C.ink], l: hl }), cs, rs, margin: [0.3, 0.3, 0.4, 0.4] });
  // 3월~2월 열두 달이면 머리를 1학기(3~8월)·2학기(9~2월) 두 줄로
  const full = months.length === 12 && months[0] === 3;
  const head = full
    ? [[hcell('추진 내용', 1, 2), hcell('1학기', 6), hcell('2학기', 6)].concat(hasNote ? [hcell('비고', 1, 2)] : []), months.map(m => hcell(String(m)))]
    : [[hcell('추진 내용'), ...months.map(m => hcell(String(m)))].concat(hasNote ? [hcell('비고')] : [])];
  const body = b.rows.map((r, ri) => {
    const bl = ri === b.rows.length - 1 ? hb : hl;      // 마지막 줄 아래는 굵은 선으로 닫는다
    const row = [{ paras: d.cellParas(r.task, { size, color: C.text, font: L.font.table, align: 'LEFT', line: 120 }), bf: d.H.bf({ b: bl, l: hl }), margin: [1.4, 1.0, 0.4, 0.4] }];
    months.forEach((m, j) => {
      const act = r.months.includes(m);
      const pb = act && j > 0 && r.months.includes(months[j - 1]);   // 앞 달과 이어지면 사이 선을 지워 막대 하나로
      row.push({ paras: d.para('', { line: 100 }, { size: 1 }, { inCell: true }), bf: d.H.bf({ fill: act ? on : null, b: bl, l: pb ? null : hl }), margin: [0, 0, 0, 0] });
    });
    if (hasNote) row.push({ paras: d.cellParas(r.note, { size: size - 0.4, color: C.muted, font: L.font.table, align: 'CENTER', line: 115 }), bf: d.H.bf({ b: bl, l: hl }), margin: [0.6, 0.6, 0.3, 0.3] });
    return row;
  });
  const rh = Math.max(size * PT * 1.25 + 1.6, 5.4);
  const hs = head.map(() => 6).concat(b.rows.map(r => +Math.max(rh, d.lines(r.task, size, taskW - 2.4, 120, 0.9) + 0.8).toFixed(2)));
  const rows = head.concat(body);
  d.table(cols, rows, hs, { prev: d.gapTop(1.5), next: 1.5, flow: long(hs), repeat: long(hs) && !full });
}

// ---- 그래프: 그림이 아니라 표로 그린다(한글에서 글과 수를 바로 고치고, 흑백으로 찍어도 읽힌다)
// 줄마다 끝나는 자리(mm)가 달라서, 모든 끝자리를 열 경계로 삼고 칸을 합쳐 막대를 만든다. 0.6mm보다 가까운 끝자리는 하나로 본다.
function barGrid(ends, total) {
  const cut = [0];
  [...ends].sort((a, b) => a - b).forEach(x => { if (x - cut[cut.length - 1] >= 0.6 && total - x >= 0.6) cut.push(x); });
  cut.push(total);
  const at = x => cut.reduce((b, c, i) => (Math.abs(c - x) < Math.abs(cut[b] - x) ? i : b), 0);
  return { cols: cut.slice(1).map((c, i) => +(c - cut[i]).toFixed(3)), at };
}
function chartFrame(d, b, names) {
  const size = d.Z.table - 0.4;
  const nameW = +Math.min(d.W * 0.4, Math.max(24, ...names.map(t => estMm(t, size) * 0.92 + 5))).toFixed(2);
  const none = d.H.bf({});
  const empty = (cs, bf = none) => ({ paras: d.para('', { line: 100 }, { size: 1 }, { inCell: true }), bf, cs, margin: [0, 0, 0, 0] });
  const name = (t, rh) => ({ paras: d.cellParas(t, { size, color: d.C.text, font: d.L.font.table, align: 'RIGHT', line: 110 }), bf: none, margin: [0.5, 2.2, 0, 0], rh });
  if (b.title) d.add(d.para(b.title, { align: 'LEFT', line: 130, prev: d.gapTop(1.5), next: 0.8, keepNext: true }, { size, color: d.C.ink, font: F.head }));
  return { size, nameW, empty, name, rowH: t => +Math.max(5.6, d.lines(t, size, nameW - 2.7, 110, 0.92) + 0.6).toFixed(2) };
}
function bars(d, b) {
  const items = b.items;
  if (!items.length) return;
  if (items.length > 15) throw new Error(`막대그래프 '${b.title}': 막대가 ${items.length}개입니다. 15개까지(나머지는 '그 밖'으로 묶거나 표로)`);
  const { size, nameW, empty, name, rowH } = chartFrame(d, b, items.map(x => x.name));
  const label = it => it.label + (it.note ? ` (${it.note})` : '');
  const labW = Math.max(18, ...items.map(it => estMm(label(it), size) * 1.12 + 5));
  const area = d.W - nameW, room = Math.max(30, area - labW);
  const isPct = items.every(it => /%/.test(it.label) || Number.isNaN(it.value));
  const max = Math.max(...items.map(it => it.value || 0), 1e-9), full = isPct ? Math.max(max, 50) : max;      // 비율은 작은 값이 부풀어 보이지 않게
  const w = it => (it.value > 0 ? Math.max(0.8, it.value / full * room) : 0);
  const { cols, at } = barGrid(items.map(w).filter(Boolean), area);
  const official = d.kind === '공문', n = cols.length;
  const on = official ? '#8C8C8C' : d.C.accent, soft = official ? '#BFBFBF' : tint(d.C.accent, 0.45);
  const rows = [], hs = [];
  items.forEach((it, i) => {
    const k = it.value > 0 ? Math.max(1, at(w(it))) : 0, top = it.value === max;
    const row = [name(it.name)];
    if (k) row.push(empty(k, d.H.bf({ fill: top ? on : soft })));
    row.push({ paras: d.cellParas(label(it), { size, color: d.C.text, font: top ? F.head : d.L.font.table, align: 'LEFT', line: 110 }), bf: d.H.bf({ l: k ? null : ['SOLID', 0.2, d.C.line] }), cs: n - k, margin: [1.4, 0.3, 0, 0] });
    rows.push(row); hs.push(rowH(it.name));
    if (i < items.length - 1) { rows.push([empty(n + 1)]); hs.push(1.2); }
  });
  d.table([nameW, ...cols], rows, hs, { prev: b.title ? 0 : d.gapTop(1.5), next: 2 });
}
function stack(d, b) {
  const rs = b.rows, keys = b.keys;
  if (!rs.length) return;
  if (keys.length < 2 || keys.length > 6) throw new Error(`띠그래프 '${b.title}': 보기는 2~6개여야 합니다(지금 ${keys.length}개)`);
  rs.forEach(r => { if (r.values.length !== keys.length) throw new Error(`띠그래프 '${b.title}'의 '${r.name}': 비율이 ${r.values.length}개, 보기는 ${keys.length}개입니다`); });
  const { size, nameW, empty, name, rowH } = chartFrame(d, b, rs.map(x => x.name));
  const area = +(d.W - nameW).toFixed(2), official = d.kind === '공문';
  const shades = keys.map((_, i) => { const k = keys.length === 1 ? 0 : i / (keys.length - 1); return official ? toHex([90 + 150 * k, 90 + 150 * k, 90 + 150 * k]) : tint(d.C.accent, k * 0.88); });
  const ends = rs.map(r => { const v = r.values.map(x => x || 0), tot = v.reduce((a, x) => a + x, 0); let acc = 0; return tot ? v.map(x => (acc += x) / tot * area) : null; });
  const { cols, at } = barGrid(ends.filter(Boolean).flat(), area);
  const n = cols.length, rows = [], hs = [];
  rs.forEach((r, i) => {
    const row = [name(r.name)];
    if (!ends[i]) row.push({ paras: d.cellParas('○', { size, color: d.C.muted, font: d.L.font.table, align: 'CENTER', line: 110 }), bf: d.H.bf({ fill: d.C.head }), cs: n, margin: [0, 0, 0, 0] });
    else {
      let from = 0;
      r.values.forEach((v, k) => {
        const to = k === keys.length - 1 ? n : at(ends[i][k]);
        if (to <= from) return;
        const wide = cols.slice(from, to).reduce((a, x) => a + x, 0), t = String(r.labels[k]).replace(/%$/, '');
        const dark = k < keys.length * 0.45;
        const bf = d.H.bf({ fill: shades[k], l: from ? ['SOLID', 0.12, '#FFFFFF'] : null });
        row.push(wide >= estMm(t, size - 0.6) + 1 ? { paras: d.cellParas(t, { size: size - 0.6, color: dark ? '#FFFFFF' : d.C.text, font: d.L.font.table, align: 'CENTER', line: 100 }), bf, cs: to - from, margin: [0, 0, 0, 0] } : empty(to - from, bf));
        from = to;
      });
      if (from < n) row[row.length - 1].cs += n - from;      // 끝 보기가 0%면 앞 칸을 끝까지
    }
    rows.push(row); hs.push(rowH(r.name));
    if (i < rs.length - 1) { rows.push([empty(n + 1)]); hs.push(1.2); }
  });
  d.table([nameW, ...cols], rows, hs, { prev: b.title ? 0 : d.gapTop(1.5), next: 0.6, keepNext: true });
  const legend = keys.map((k, i) => `{c:${shades[i].slice(1)}:■} ${k}`).join('   ');
  d.add(d.para(legend, { align: 'RIGHT', line: 130, next: 2 }, { size: size - 0.6, color: d.C.muted, font: d.L.font.table }));
}

// 체계도(hangeul-gosu blocks.system): 위에서 아래로 비전 → 목표 → 과제 → 세부 → 기대 효과, 줄 사이 ▼
function system(d, b) {
  const { C, Z, L } = d;
  const rows = b.rows;
  if (!rows.length) return;
  const size = Z.table;
  const labelW = 22;
  const n = Math.max(1, ...rows.map(r => (r.cells ? r.cells.length : 1)));
  const cw = +((d.W - labelW) / n).toFixed(2);
  const cols = [labelW, ...Array(n - 1).fill(cw), +(d.W - labelW - cw * (n - 1)).toFixed(2)];
  const official = d.kind === '공문';
  const labFill = official ? '#404040' : C.ink;
  const none = d.H.bf({});
  const out = [], hs = [];
  let firstList = true;
  rows.forEach((r, ri) => {
    if (ri) {
      out.push([{ paras: d.para('', { line: 100 }, { size: 1 }, { inCell: true }), bf: none, margin: [0, 0, 0, 0] },
        { paras: d.cellParas('▼', { size: 8, color: official ? '#808080' : tint(C.accent, 0.35), font: F.dotum, align: 'CENTER', line: 100 }), bf: none, cs: n, margin: [0, 0, 0, 0] }]);
      hs.push(3.6);
    }
    const lab = { paras: d.cellParas(r.name || ' ', { size: size + 0.4, color: '#FFFFFF', font: F.head, align: 'CENTER', line: 118 }), bf: d.H.bf({ fill: labFill }), margin: [1, 1, 0.6, 0.6] };
    if (!r.cells) {
      const top = ri === 0, big = ri < 2;
      const cz = size + (top ? 2.8 : big ? 1.6 : 0.4);
      const edge = ['SOLID', top ? 0.6 : 0.3, big ? C.accent : C.line];
      out.push([lab, { paras: d.cellParas(r.text, { size: cz, color: top ? shade(C.accent, 0.35) : C.ink, font: big ? F.head : L.font.table, align: 'CENTER', line: 128 }),
        bf: d.H.bf({ fill: top ? tint(C.accent, 0.82) : big ? C.tint : null, l: edge, r: edge, t: edge, b: edge }), cs: n, margin: [3, 3, 1, 1] }]);
      hs.push(+Math.max(d.lines(r.text, cz, d.W - labelW - 8, 128) + 3, top ? 9.6 : big ? 8 : 7).toFixed(2));
      return;
    }
    const cells = [];
    let h = 0;
    const thin = ['SOLID', 0.2, C.line];
    r.cells.forEach((x, j) => {
      if (typeof x === 'string' && firstList) {   // 첫 칸 줄(과제 이름): 주색 바탕 흰 글자
        const wl = j ? ['SOLID', 0.8, '#FFFFFF'] : null;
        cells.push({ paras: d.cellParas(x, { size: size + 0.4, color: '#FFFFFF', font: F.head, align: 'CENTER', line: 125 }), bf: d.H.bf({ fill: C.accent, l: wl }), margin: [1.6, 1.6, 0.8, 0.8] });
        h = Math.max(h, d.lines(x, size + 0.4, cw - 3.6, 125, 0.9) + 2);
      } else if (typeof x === 'string') {          // 과제 열 아래 칸은 주색을 아주 옅게 깔아 열이 이어져 보이게
        cells.push({ paras: d.cellParas(x, { size, color: C.text, font: L.font.table, align: 'CENTER', line: 130 }), bf: d.H.bf({ fill: tint(C.accent, 0.94), l: thin, r: thin, t: thin, b: thin }), margin: [1.6, 1.6, 0.8, 0.8] });
        h = Math.max(h, d.lines(x, size, cw - 3.6, 130, 0.9) + 2);
      } else {                                       // 항목 여럿: · 내어쓰기
        const paras = x.map(y => d.para(`·⇥${y}`, { align: 'LEFT', line: L.line.table, first: 0, hang: 2.4, tab: 1 }, { size: size - 0.2, color: C.text, font: L.font.table }, { inCell: true })).join('');
        cells.push({ paras, bf: d.H.bf({ fill: firstList ? null : tint(C.accent, 0.94), l: thin, r: thin, t: thin, b: thin }), va: 'TOP', margin: [1.8, 1.4, 1.2, 1.0] });
        h = Math.max(h, x.reduce((a, y) => a + d.lines(y, size - 0.2, cw - 6, L.line.table, 0.9), 0) + 2.6);
      }
    });
    if (r.cells.some(x => typeof x === 'string')) firstList = false;
    if (cells.length < n) cells[cells.length - 1].cs = n - cells.length + 1;   // 칸이 모자라면 마지막 칸을 넓힌다(빈 칸을 남기지 않음)
    out.push([lab, ...cells]);
    hs.push(+Math.max(h, 7).toFixed(2));
  });
  d.table(cols, out, hs, { prev: d.gapTop(1.5), next: 1.5 });
}
// 요약 상자(hangeul-gosu blocks.summary, 격식형): 왼쪽 세로 이름표 + 옅은 바탕에 ①② 항목
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩';
function summary(d, b) {
  const { C, Z, L } = d;
  if (!b.items.length) return;
  const size = Z.body;
  const lw = 18, tw = d.W - lw;
  const official = d.kind === '공문';
  const ln = ['SOLID', 0.4, official ? '#000000' : C.ink];
  const acc = official ? '#000000' : C.accent;
  let h = 6;
  const ps = [];
  if (b.title) {
    ps.push(d.para(b.title, { align: 'LEFT', line: 130, next: 1.2 }, { size: size + 1.4, color: C.ink, font: F.head }, { inCell: true }));
    h += size * PT * 1.3 + 1.2;
  }
  b.items.forEach((t, i) => {
    ps.push(d.para(`{c:${acc.slice(1)}:${CIRCLED[i] || '·'}}⇥${t}`, { align: 'JUSTIFY', line: L.line.bullet, first: 0, hang: 5, prev: i ? 1 : 0, tab: 1 }, { size, color: C.text, font: L.font.body }, { inCell: true }));
    h += d.lines(t, size, tw - 11, L.line.bullet) + (i ? 1 : 0);
  });
  const label = (b.label || '요약').replace(/\s/g, '');
  const labFill = official ? '#404040' : shade(C.pop || C.accent, 0.12);
  const lab = { paras: [...label].map(ch => d.para(ch, { align: 'CENTER', line: 125 }, { size: size + 0.6, color: '#FFFFFF', font: F.head }, { inCell: true })).join(''),
    bf: d.H.bf({ fill: labFill, l: ln, r: ln, t: ln, b: ln }), margin: [0.5, 0.5, 1, 1] };
  const body = { paras: ps.join(''), bf: d.H.bf({ fill: C.tint, l: ln, r: ln, t: ln, b: ln }), margin: [3, 3, 2.2, 2.2] };
  d.table([lw, tw], [[lab, body]], [+h.toFixed(2)], { prev: d.gapTop(2), next: 2 });
}

// 근거 상자(hangeul-gosu blocks.evidence, 격식형): 제목 줄 + 큰 숫자 칸 2~4개 + 자료(출처) 줄
function evidence(d, b) {
  const { C, Z, L } = d;
  const items = b.items.slice(0, 4);
  if (!items.length) return;
  const n = items.length;
  const size = Z.table;
  const w = +(d.W / n).toFixed(2);
  const ws = Array(n - 1).fill(w).concat([+(d.W - w * (n - 1)).toFixed(2)]);
  const official = d.kind === '공문';
  const acc = official ? '#000000' : C.accent;
  const edge = ['SOLID', 0.35, acc];
  const fill = official ? null : C.tint;
  const rows = [], hs = [];
  if (b.title) {
    rows.push([{ paras: d.cellParas(b.title, { size: size + 0.6, color: '#FFFFFF', font: F.head, align: 'LEFT', line: 120 }),
      bf: d.H.bf({ fill: acc, t: edge, l: edge, r: edge, b: ['SOLID', 0.15, C.line] }), cs: n, margin: [2.6, 2, 0.6, 0.6] }]);
    hs.push(7);
  }
  const cells = items.map((it, i) => {
    const col = i === 0 && !official && C.pop ? shade(C.pop, 0.12) : acc;
    const top = d.para(`${it.value}` + (it.unit ? `{c:${C.muted.slice(1)}/10: ${it.unit}}` : ''), { align: 'CENTER', line: 100 }, { size: 19, color: col, font: F.display }, { inCell: true });
    const name = d.para(it.name, { align: 'CENTER', line: 128, prev: 0.6 }, { size, color: C.text, font: L.font.body }, { inCell: true });
    return { paras: top + name, bf: d.H.bf({ fill, l: i === 0 ? edge : ['DOT', 0.3, C.line], r: i === n - 1 ? edge : null, t: b.title ? null : edge, b: b.source || b.note ? null : edge }),
      margin: [1.5, 1.5, 1.6, 1.4], va: 'CENTER' };
  });
  rows.push(cells);
  hs.push(+(9 + Math.max(...items.map(it => d.lines(it.name, size, w - 3, 128))) + 3.6).toFixed(2));
  if (b.source || b.note) {
    const t = [b.source && `자료: ${b.source}`, b.note && `주: ${b.note}`].filter(Boolean).join('   ');
    rows.push([{ paras: d.cellParas(t, { size: size - 1.2, color: C.muted, font: L.font.body, align: 'RIGHT', line: 120 }), bf: d.H.bf({ fill, b: edge, l: edge, r: edge }), cs: n, margin: [2, 2.4, 0.4, 0.8] }]);
    hs.push(5);
  }
  d.table(ws, rows, hs, { prev: d.gapTop(1.5), next: 1.8 });
}
function cut(d) {
  const { Z, C } = d;
  d.add(d.para('✂ - - - - - - - - - - - - - - - - - - - - - - 자르는 선 - - - - - - - - - - - - - - - - - - - - - -', { align: 'CENTER', line: 130, prev: 6, next: 4 }, { size: Z.body - 1.5, color: C.muted, font: F.dotum }));
}
function closing(d, meta) {
  const { Z, C, L } = d;
  if (d.kind === '가정통신문') {
    // 가정통신문은 끝 표시 없이 날짜와 발신 명의로 끝낸다(자르는 선 앞에 둔다)
    if (meta.날짜) d.add(d.para(meta.날짜, { align: 'CENTER', line: 140, prev: 6 }, { size: Z.body, color: C.text, font: L.font.body }));
    d.add(d.para(meta.발신 || ((meta.기관 || '○○초등학교') + '장'), { align: 'CENTER', line: 140, prev: 2 }, { size: Z.body + 3, color: C.ink, font: F.head }));
  }
}
function officialEnd(d, meta, lastBlock) {
  const { Z, L } = d;
  const att = asList(meta.붙임);
  const cpo = { size: Z.body, color: '#000000', font: L.font.body };
  if (att.length) {
    const head = '붙임  ';
    const hw = estMm(head, Z.body);
    att.forEach((a, i) => {
      const num = att.length > 1 ? `${i + 1}. ` : '';
      const endMark = i === att.length - 1 ? '  끝.' : '';
      d.add(d.para((i === 0 ? '붙임⇥' : '⇥') + num + a + endMark, { align: 'LEFT', line: 160, first: 0, hang: hw, prev: i === 0 ? 3 : 0, tab: 1 }, cpo));
    });
  } else if (['table', 'gantt', 'system', 'summary', 'evidence', 'bars', 'stack'].includes(lastBlock)) {
    d.add(d.para('  끝.', { align: 'LEFT', line: 160, prev: 1 }, cpo));
  } else {
    // 마지막 문단 끝에 두 칸 띄우고 끝.
    const last = d.body.pop();
    d.body.push(last.replace(/(<hp:t>)([^<]*)(<\/hp:t><\/hp:run><\/hp:p>)$/, (a, x, t, y) => x + t + '  끝.' + y));
  }
  // 발신 명의, 결문(에듀파인이 채우는 자리는 ○)
  d.add(d.para([...(meta.발신 || ((meta.기관 || '○○초등학교') + '장'))].join(' ').replace(/ {3}/g, '  '), { align: 'CENTER', line: 130, prev: 16, next: 10 }, { size: 20, color: '#000000', font: F.display }));
  rule(d, 0.4, 0, 1.4);
  const c = (t, cs = 1) => ({ paras: d.cellParas(t, { size: 10, color: '#000000', font: L.font.body, line: 130 }), bf: d.H.bf({}), cs, margin: [0, 0, 0.5, 0.5], va: 'CENTER' });
  const roles = asList(meta.결재).length ? asList(meta.결재) : ['기안자', '검토자', '결재권자'];
  const n = roles.length;
  const w = +(d.W / n).toFixed(2);
  const cols = Array(n - 1).fill(w).concat([+(d.W - w * (n - 1)).toFixed(2)]);
  const a = Math.ceil(n / 2), b2 = n - a;
  const rows = [roles.map(x => c(`${x} ○○○`)), [c('협조자', n)],
    [c(`시행  ${meta.시행 || `${meta.기관 || '○○초등학교'}-○○○○(○○○○. ○○. ○○.)`}`, a), c('접수', b2)],
    [c('우 ○○○○○  ○○○○ 주소', a), c('/ 누리집 주소', b2)],
    [c('전화 ○○○-○○○-○○○○  전송 ○○○-○○○-○○○○', a), c(`/ 전자우편 주소  / ${meta.공개 || '공개'}`, b2)]];
  if (b2 === 0) rows.splice(2, 3, [c(`시행  ${meta.시행 || `${meta.기관 || '○○초등학교'}-○○○○(○○○○. ○○. ○○.)`}  접수`, n)], [c('우 ○○○○○  주소  / 누리집 주소', n)], [c('전화 ○○○-○○○-○○○○  / 전자우편 주소', n)]);
  d.table(cols, rows, Array(rows.length).fill(6), { prev: 0 });
}

// 에듀파인 붙여 넣기용 본문 글
// [3,4,5,9] → '3~5월, 9월'
function monthText(ms) {
  const out = [];
  let i = 0;
  while (i < ms.length) {
    let j = i;
    while (j + 1 < ms.length && ms[j + 1] === ms[j] % 12 + 1) j++;
    out.push(j > i ? `${ms[i]}~${ms[j]}월` : `${ms[i]}월`);
    i = j + 1;
  }
  return out.join(', ');
}
function officialText(meta, bl) {
  const out = [];
  const ind = lv => '  '.repeat(Math.max(0, lv - 1));
  for (const b of bl) {
    if (b.t === 'item') out.push(ind(b.lv) + b.mark + ' ' + b.text.replace(/\*\*/g, ''));
    else if (b.t === 'text' || b.t === 'sub') out.push(b.text.replace(/\*\*/g, ''));
    else if (b.t === 'bullet') out.push('  '.repeat(b.lv) + b.mark + ' ' + b.text);
    else if (b.t === 'note') out.push('※ ' + b.text);
    else if (b.t === 'section' || b.t === 'chapter') out.push((b.num ? b.num + '. ' : '') + b.text);
    else if (b.t === 'box') out.push(...b.lines);
    else if (b.t === 'gantt') { out.push(''); b.rows.forEach(r => out.push(`${r.task}\t${monthText(r.months)}${r.note ? '\t' + r.note : ''}`)); out.push(''); }
    else if (b.t === 'system') b.rows.forEach(r => out.push(`${r.name}: ` + (r.cells ? r.cells.map(x => (Array.isArray(x) ? x.join(', ') : x)).join(' / ') : r.text)));
    else if (b.t === 'table') { out.push(''); b.rows.forEach(r => out.push(r.map(x => (x === '<' || x === '^' ? '' : x.replace(/<br\s*\/?>/gi, ' '))).join('\t'))); out.push(''); }
    else if (b.t === 'summary') { if (b.title) out.push(b.title); b.items.forEach((t, k) => out.push(`${CIRCLED[k] || '·'} ${t.replace(/\*\*/g, '')}`)); }
    else if (b.t === 'evidence') { if (b.title) out.push(b.title); b.items.forEach(it => out.push(`- ${it.name}: ${it.value}${it.unit}`)); if (b.source) out.push(`(자료: ${b.source})`); }
    else if (b.t === 'bars') { if (b.title) out.push(b.title); b.items.forEach(it => out.push(`- ${it.name}: ${it.label}${it.note ? ` (${it.note})` : ''}`)); }
    else if (b.t === 'stack') { if (b.title) out.push(b.title); b.rows.forEach(x => out.push(`- ${x.name}: ` + b.keys.map((k, i) => `${k} ${x.labels[i]}`).join(', '))); }
  }
  const att = asList(meta.붙임);
  while (out.length && !out[out.length - 1]) out.pop();
  if (att.length) {
    out.push('');
    att.forEach((a, i) => out.push((i === 0 ? '붙임  ' : '      ') + (att.length > 1 ? `${i + 1}. ` : '') + a + (i === att.length - 1 ? '  끝.' : '')));
  } else if (bl.length && ['table', 'gantt', 'system', 'summary', 'evidence', 'bars', 'stack'].includes(bl[bl.length - 1].t)) out.push('  끝.');
  else out[out.length - 1] += '  끝.';
  return out.join('\n') + '\n';
}

// ------------------------------------------------------------------ 점검(한글이 못 여는 실수 잡기)
function verify(header, section) {
  const errs = [];
  for (const [name, x] of [['header', header], ['section', section]]) {
    const st = [];
    const re = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>|<\?[^>]*\?>/g;
    let m, last = 0;
    while ((m = re.exec(x))) {
      const between = x.slice(last, m.index);
      if (/[<>]/.test(between)) { errs.push(`${name}: 태그 밖에 < 또는 > (${between.slice(0, 40)})`); break; }
      last = re.lastIndex;
      if (!m[2]) continue;
      if (m[4]) continue;
      if (m[1]) { const top = st.pop(); if (top !== m[2]) { errs.push(`${name}: 닫는 태그 어긋남 </${m[2]}> (열린 것 ${top})`); break; } }
      else st.push(m[2]);
    }
    if (st.length) errs.push(`${name}: 닫히지 않은 태그 ${st.slice(-3).join(', ')}`);
  }
  const ids = tag => new Set([...header.matchAll(new RegExp(`<hh:${tag} id="(\\d+)"`, 'g'))].map(m => m[1]));
  const cps = ids('charPr'), pps = ids('paraPr'), bfs = ids('borderFill');
  for (const [re, set, n] of [[/charPrIDRef="(\d+)"/g, cps, 'charPr'], [/paraPrIDRef="(\d+)"/g, pps, 'paraPr'], [/borderFillIDRef="(\d+)"/g, bfs, 'borderFill']]) {
    for (const src of [section, header]) for (const m of src.matchAll(re)) if (m[1] !== '4294967295' && !set.has(m[1])) { errs.push(`${n} ${m[1]} 없음`); break; }
  }
  for (const [list, tag] of [['charProperties', 'charPr'], ['paraProperties', 'paraPr'], ['borderFills', 'borderFill']]) {
    const cnt = +(header.match(new RegExp(`<hh:${list} itemCnt="(\\d+)"`)) || [])[1];
    if (cnt !== ids(tag).size) errs.push(`${list} itemCnt ${cnt} ≠ ${ids(tag).size}`);
  }
  const fontIds = [...header.matchAll(/<hh:fontface lang="HANGUL" fontCnt="(\d+)">/g)].map(m => +m[1])[0];
  for (const m of header.matchAll(/<hh:fontRef hangul="(\d+)"/g)) if (+m[1] >= fontIds) errs.push(`글꼴 ${m[1]} 없음`);
  for (const tr of section.matchAll(/<hp:tr>([\s\S]*?)<\/hp:tr>/g)) if (!tr[1].startsWith('<hp:tc')) errs.push('칸 없는 표 줄');
  return errs;
}


// ------------------------------------------------------------------ 표기 점검(막지 않고 알린다). 근거: references/문서_규칙.md
function lint(meta, lines, kind, bl) {
  const out = [];
  const all = [...Object.entries(meta).map(([k, v]) => [`머리 ${k}`, asList(v).join(' ')]), ...lines.map((l, i) => [`본문 ${i + 1}줄`, l])];
  for (const [where, t] of all) {
    if (/\b20\d\d\.\d{1,2}\.?\d{0,2}/.test(t)) out.push(`${where}: 날짜는 온점 뒤를 띄운다(2026. 12. 6.)`);
    if (/\b20\d\d\. 0\d\.|\d{1,2}\. 0\d\./.test(t)) out.push(`${where}: 월·일 앞에 0을 쓰지 않는다`);
    if (/\d{1,2}\. \d{1,2}\(/.test(t)) out.push(`${where}: 일 뒤 온점을 빠뜨림(12. 6.(일))`);
    if (/(오전|오후)\s?\d{1,2}시/.test(t) && kind !== '가정통신문') out.push(`${where}: 시각은 24시각제 쌍점으로(14:30)`);
    if (/[—–]/.test(t)) out.push(`${where}: 줄표(—)는 쓰지 않는다`);
    if (/기대된다|라고 할 수 있다|시사하는 바가 크다/.test(t)) out.push(`${where}: 상투 끝맺음('기대된다' 등)을 뺀다`);
    wrongWeekday(t).forEach(w => out.push(`${where}: 요일이 날짜와 다름 ${w}`));
    if (/^[□○\-·]\s/.test(t.trim()) && !/[:：|]/.test(t) && /\d\s?(분|시간|일|주|개월|회|차례)$/.test(t.trim())) out.push(`${where}: 수치로 끝남. 무엇의 수치인지 붙인다(30분 → 30분 소요)`);
    if (kind === '공문' && /(첨부|별첨)\s/.test(t)) out.push(`${where}: '첨부·별첨' 대신 '붙임'`);
  }
  bl.filter(b => b.t === 'stack').forEach(b => b.rows.forEach(x => {
    const tot = x.values.reduce((a, v) => a + (v || 0), 0);
    if (tot && Math.abs(tot - 100) > 1) out.push(`띠그래프 '${b.title}'의 '${x.name}': 합이 ${Math.round(tot * 10) / 10}%(100%쯤이어야 함)`);
  }));
  if (kind === '공문') {
    let prev = 0;
    bl.forEach(b => {
      if (b.t !== 'item') return;
      if (b.lv > prev + 1) out.push(`항목 '${b.mark} ${b.text.slice(0, 15)}': 단계를 건너뜀(1. 아래는 가.)`);
      prev = b.lv;
    });
    if (!meta.수신 || !String(meta.수신).length) out.push('머리 수신이 비었다(내부결재면 "내부결재")');
  }
  return [...new Set(out)];
}

// ------------------------------------------------------------------ main
function main() {
  const args = process.argv.slice(2);
  const ti = args.indexOf('--txt');
  let txtOut = null;
  if (ti >= 0) { txtOut = args[ti + 1]; args.splice(ti, 2); }
  if (args.length < 2) {
    console.error('쓰는 법: node make-doc.js <내용.md> <출력.hwpx> [--txt <본문.txt>]');
    process.exit(1);
  }
  const [inp, out] = args;
  const { meta, lines } = parseDoc(fs.readFileSync(inp, 'utf8'));
  let kind = String(meta.종류 || '계획서').replace(/\s/g, '');
  if (/공문|기안/.test(kind)) kind = '공문';
  else if (/가정|통신|안내/.test(kind)) kind = '가정통신문';
  else kind = '계획서';
  const look = LOOK[kind];
  const entries = readZip(BASE);
  const get = n => entries.find(e => e.name === n);
  const H = new Header(get('Contents/header.xml').data.toString('utf8'));
  const d = new Doc(kind, H, look);
  d.baseDir = path.dirname(path.resolve(inp));
  d.album = new (require('./photo').Album)();
  const bl = blocks(lines);
  bl.forEach((b, i) => { if (b.t === 'photos' && i && bl[i - 1].t === 'bullet') bl[i - 1].keepNext = true; });   // 사진 위 글머리는 사진과 같은 쪽에

  titleBlock(d, meta);
  let cutDone = false, closed = false;
  for (const b of bl) {
    if (b.t === 'cut' && kind === '가정통신문' && !closed) { closing(d, meta); closed = true; }
    ({ chapter, section, sub, bullet, item, note, text, box, table: dataTable, gantt, system, summary, evidence, photos, bars, stack,
      break: () => { d.pendingBreak = true; }, cut: x => { cut(x); cutDone = true; } })[b.t](d, b);
  }
  if (kind === '가정통신문' && !closed) closing(d, meta);
  if (kind === '공문') officialEnd(d, meta, bl.length ? bl[bl.length - 1].t : '');

  // 구역(section0): base의 secPr를 따로 둔 첫 문단(1pt)에 단 설정과 함께 넣는다(한글 고수 gosu.py _first와 같은 짜임).
  // 쪽 여백 위·아래는 머리말·꼬리말 자리(10mm까지)와 나머지로 나눈다. 글 자리는 위 M.top, 아래 M.bottom에서 시작한다.
  let sec = get('Contents/section0.xml').data.toString('utf8');
  const head = sec.slice(0, sec.indexOf('<hp:p '));
  let secPr = sec.slice(sec.indexOf('<hp:secPr'), sec.indexOf('</hp:secPr>') + '</hp:secPr>'.length);
  const M = look.margin;
  const ht = Math.min(10, M.top / 2), fb = Math.min(10, M.bottom / 2);
  secPr = secPr.replace(/<hp:margin [^>]*\/>/, `<hp:margin header="${mm(ht)}" footer="${mm(fb)}" gutter="0" left="${mm(M.left)}" right="${mm(M.right)}" top="${mm(M.top - ht)}" bottom="${mm(M.bottom - fb)}"/>`);
  const pnum = look.pageNum ? `<hp:run charPrIDRef="${H.cp({ size: 9, color: '#5A6577', font: F.dotum })}"><hp:ctrl><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar="-"/></hp:ctrl></hp:run>` : '';
  const tiny = H.cp({ size: 1 });
  const firstP = `<hp:p id="0" paraPrIDRef="${H.pp({ align: 'LEFT', line: 100 })}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">`
    + `<hp:run charPrIDRef="${tiny}">${secPr}<hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl></hp:run>`
    + `${pnum}<hp:run charPrIDRef="${tiny}"><hp:t/></hp:run></hp:p>`;
  d.body.unshift(firstP);
  sec = head + d.body.join('') + '</hs:sec>';
  const header = H.build();

  const errs = verify(header, sec);
  if (errs.length) { console.error('점검에서 걸림(파일을 쓰지 않음):\n- ' + errs.join('\n- ')); process.exit(2); }

  let hpf = get('Contents/content.hpf').data.toString('utf8');
  hpf = hpf.replace(/<opf:title>[^<]*<\/opf:title>/, `<opf:title>${esc(meta.제목 || '')}</opf:title>`);
  hpf = d.album.manifest(hpf);
  const files = entries.map(e => {
    if (e.name === 'Contents/header.xml') return { ...e, data: Buffer.from(header, 'utf8') };
    if (e.name === 'Contents/section0.xml') return { ...e, data: Buffer.from(sec, 'utf8') };
    if (e.name === 'Contents/content.hpf') return { ...e, data: Buffer.from(hpf, 'utf8') };
    return e;
  }).concat(d.album.entries().map(e => ({ ...e, stored: true })));
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  writeZip(out, files);

  // 알림: 채울 ○(머리 기호 ○는 빼고)
  const fills = [];
  for (const [k, v] of Object.entries(meta)) if (/○/.test(asList(v).join(' '))) fills.push(`머리 ${k}: ${asList(v).join(', ')}`);
  lines.forEach((l, i) => { const s = l.trim().replace(/^○\s/, ''); if (/○/.test(s)) fills.push(`본문 ${i + 1}줄: ${s.slice(0, 50)}`); });
  console.log(`만듦: ${out} (${kind}, 블록 ${bl.length}개, 표 ${bl.filter(b => b.t === 'table').length}개)`);
  console.log('점검: XML 짝, 모양 번호, 표 줄 이상 없음');
  if (d.album.items.length) console.log(`사진 ${d.album.items.length}장(사진 정보 GPS·기기·날짜는 뗌)`);
  if (d.album.warn.length) console.log('사진 알림:\n  ' + d.album.warn.join('\n  '));
  const warn = lint(meta, lines, kind, bl);
  if (warn.length) console.log(`표기 점검 ${warn.length}곳(references/문서_규칙.md):\n  ` + warn.join('\n  '));
  if (fills.length) console.log(`채울 ○ ${fills.length}곳:\n  ` + fills.slice(0, 30).join('\n  '));
  if (kind === '공문') {
    const txt = officialText(meta, bl);
    const tp = txtOut || out.replace(/\.hwpx$/i, '') + '_에듀파인.txt';
    fs.writeFileSync(tp, txt, 'utf8');
    console.log(`\n에듀파인 본문(붙여 넣기용) → ${tp}\n` + '-'.repeat(40) + '\n' + txt + '-'.repeat(40));
    console.log(`제목: ${meta.제목 || '○○'}\n수신: ${meta.수신 || '○○'}${meta.경유 && String(meta.경유).length ? '\n경유: ' + meta.경유 : ''}`);
  }
}

if (require.main === module) main();
module.exports = { parseDoc, blocks, verify, lint, estMm };
