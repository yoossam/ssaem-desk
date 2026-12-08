#!/usr/bin/env node
// 한 건(공문 하나·사업 하나)을 처음부터 끝까지 한 폴더에서: 공문 → 기안 → 계획 → 안내 → 실적 → 결과 보고 (Node 18+).
//
//   node case.js start  <건 폴더>                          단계 폴더 만들기(1_공문 2_기안 3_계획 4_안내 5_결과 사진) + 진행.md
//   node case.js ready  <건 폴더> [계획.md]                 계획서 내용 md에서 실적.md(활동마다 채울 칸)와 안내장 틀을 미리 만든다
//   node case.js note   <건 폴더> "<활동>" 필드=값 …          실적 한 줄 적기 (예: "참여 인원=124명" "한 일=5학년 발표회")
//   node case.js photos <건 폴더>                          사진/ 파일 이름으로 어느 활동 사진인지 나눠 보기 → 사진배치.md
//   node case.js report <건 폴더> [--no-hwpx]              계획 + 실적.md + 사진 → 5_결과/<제목 결과 보고>.md와 .hwpx
//   node case.js status <건 폴더>                          진행.md 다시 쓰기(단계마다 된 것·남은 것)
//
// 건 폴더 모양:
//   1_공문/  받은 공문(사본), 공문요점.md, 붙임        2_기안/  회신·내부결재 기안(틀_회신.md → .hwpx, 에듀파인 .txt)
//   3_계획/  계획서 내용 md와 .hwpx                    4_안내/  안내장(가정통신문) 틀과 .hwpx
//   5_결과/  결과 보고 md와 .hwpx                       사진/    활동 사진. 이름 규칙: '<활동 이름>_<설명>.jpg' (예: 독서토론_5학년 발표.jpg)
//   실적.md  활동마다 운영 일시·대상·참여 인원·한 일·성과·개선할 점. 활동이 끝날 때마다 조금씩 채워 두면 결과 보고가 한 번에 나온다
//   진행.md  단계별 진행 상황
//
// 지어내지 않는다: 실적.md에 없는 사실(인원·날짜·만족도·집행액)은 결과 보고에 ○로 남는다.
'use strict';
const fs = require('fs');
const path = require('path');

const STEPS = [['1_공문', '공문 확인'], ['2_기안', '기안'], ['3_계획', '계획서'], ['4_안내', '안내장'], ['5_결과', '결과 보고']];
const FIELDS = ['운영 일시', '대상', '참여 인원', '한 일', '성과', '개선할 점'];
const ADMIN = /(계획\s*수립|운영\s*점검|결과\s*분석|평가회|협의회|다음\s*해|예산\s*편성|결과\s*보고)/;
const IMG = /\.(jpe?g|png)$/i;
const blank = v => !v || /^[\s○]*$/.test(v);

// ---------------------------------------------------------------- 말 맞추기
const bg = s => { const t = String(s).replace(/[^가-힣A-Za-z0-9]/g, ''); const o = new Set(); for (let i = 0; i < t.length - 1; i++) o.add(t.slice(i, i + 2)); if (t.length === 1) o.add(t); return o; };
function near(a, b) {   // a(짧은 말)가 b에 얼마나 들어 있나 0~1
  const x = String(a).replace(/\s/g, ''), y = String(b).replace(/\s/g, '');
  if (x && y.includes(x)) return 1;
  const A = bg(a), B = bg(b);
  if (!A.size) return 0;
  let n = 0; for (const g of A) if (B.has(g)) n++;
  return n / A.size;
}
function monthText(ms) {
  if (!ms || !ms.length) return '';
  const order = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2];
  const idx = ms.map(m => order.indexOf(m)).sort((a, b) => a - b);
  const runs = [];
  for (const i of idx) { const r = runs[runs.length - 1]; if (r && i === r[1] + 1) r[1] = i; else runs.push([i, i]); }
  if (runs.length === 1 && runs[0][1] - runs[0][0] === 11) return '연중';
  return runs.map(([a, b]) => (a === b ? `${order[a]}` : `${order[a]}~${order[b]}`)).join(', ') + '월';
}

// ---------------------------------------------------------------- 계획서 읽기
function readPlan(file) {
  const M = require('./make-doc');
  const { meta, lines } = M.parseDoc(fs.readFileSync(file, 'utf8'));
  const bl = M.blocks(lines);
  const sectionOf = re => {   // 제목이 re인 장·절 아래의 글머리(맨 윗단계) 모으기
    const out = [];
    let on = false, lv = 0;
    for (const b of bl) {
      if (b.t === 'chapter' || b.t === 'section') {
        if (on && (b.t === 'chapter' || lv === 1)) on = false;
        if (re.test(b.text)) { on = true; lv = b.t === 'chapter' ? 0 : 1; }
        continue;
      }
      if (on && (b.t === 'bullet' || b.t === 'item' || b.t === 'text') && !(b.lv > 0)) out.push(b.text);
    }
    return out;
  };
  const allBullets = bl.filter(b => b.t === 'bullet' || b.t === 'item' || b.t === 'text').map(b => b.text);
  const pick = re => { const l = allBullets.find(x => re.test(x)); return l ? l.replace(re, '').replace(/^\s*[:：]\s*/, '').trim() : ''; };
  // 활동: 추진 일정 줄(관리 일은 빼고) → 없으면 운영 내용 표의 줄
  const gantt = bl.find(b => b.t === 'gantt');
  const tables = bl.filter(b => b.t === 'table');
  const contentT = tables.find(t => t.rows[0] && t.rows[0].some(c => /운영\s*내용|활동|내용/.test(c)) && !t.rows[0].some(c => /금액|예산/.test(c)));
  const rowsOf = t => {   // 합친 칸(^ <)을 위·왼쪽 값으로 풀어 머리 줄 아래만
    const R = t.rows.map(r => [...r]);
    R.forEach((r, ri) => r.forEach((c, ci) => { if (c === '^' && ri) r[ci] = R[ri - 1][ci]; else if (c === '<' && ci) r[ci] = r[ci - 1]; }));
    return { head: R.slice(0, t.head).reduce((h, r) => h.map((x, i) => (x === r[i] ? x : `${x} ${r[i]}`)), R[0]), body: R.slice(t.head) };
  };
  const details = [];
  if (contentT) {
    const { head, body } = rowsOf(contentT);
    const ci = head.findIndex(h => /운영\s*내용|활동|내용/.test(h)), ai = head.findIndex(h => /영역|구분/.test(h)), wi = head.findIndex(h => /담당/.test(h));
    const ti = head.map((h, i) => (/시기|기간|일정|학기|월/.test(h) ? i : -1)).filter(i => i >= 0);
    for (const r of body) {
      const c = r[ci] || '';
      const [name, ...rest] = c.split(/[:：]/);
      details.push({ name: name.trim(), what: rest.join(':').trim() || c, area: ai >= 0 ? r[ai] : '', who: wi >= 0 ? r[wi] : '',
        when: [...new Set(ti.map(i => r[i]).filter(x => x && x !== '-'))].join(', ') });
    }
  }
  let acts = [];
  if (gantt) acts = gantt.rows.filter(r => !ADMIN.test(r.task)).map(r => ({ name: r.task, when: monthText(r.months), note: r.note }));
  else acts = details.map(d => ({ name: d.name, when: d.when, note: '' }));
  for (const a of acts) {
    const d = details.map(x => ({ x, s: Math.max(near(x.name, a.name), near(a.name.split(/[(（]/)[0], x.name)) })).sort((p, q) => q.s - p.s)[0];
    if (d && d.s >= 0.6) Object.assign(a, { what: d.x.what, area: d.x.area, who: d.x.who, when: a.when || d.x.when });
  }
  // 예산 표
  const budgetT = tables.find(t => t.rows[0] && t.rows[0].some(c => /금액|예산|원\)/.test(c)) && t.rows[0].some(c => /항목|구분/.test(c)));
  let budget = null;
  if (budgetT) {
    const { head, body } = rowsOf(budgetT);
    const ii = head.findIndex(h => /항목|구분/.test(h)), mi = head.findIndex(h => /금액|예산|원\)/.test(h));
    budget = body.map(r => ({ item: r[ii], plan: r[mi] }));
  }
  return {
    meta, file,
    purpose: sectionOf(/목적/),
    period: pick(/^(운영\s*)?기간/), target: pick(/^대상/),
    effects: sectionOf(/기대\s*효과/),
    acts, budget,
  };
}

// ---------------------------------------------------------------- 실적.md
function readRecord(file) {
  const rec = { acts: [], 전체: [], 개선: [], 예산: {} };
  if (!fs.existsSync(file)) return rec;
  let cur = null, sec = null;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const l = raw.trim();
    let m;
    if ((m = l.match(/^##\s+(.+)$/))) {
      const t = m[1].trim();
      if (/^전체\s*성과/.test(t)) { sec = '전체'; cur = null; } else if (/^반성|^개선/.test(t)) { sec = '개선'; cur = null; } else if (/^예산/.test(t)) { sec = '예산'; cur = null; }
      else { sec = 'act'; cur = { name: t, f: {} }; rec.acts.push(cur); }
      continue;
    }
    if (sec === 'act' && cur && (m = l.match(/^-\s*([^:：]+)[:：]\s*(.*)$/))) cur.f[m[1].trim()] = m[2].trim();
    else if ((sec === '전체' || sec === '개선') && (m = l.match(/^[-□○]\s*(.+)$/)) && !blank(m[1])) rec[sec].push(m[1].trim());
    else if (sec === '예산' && l.startsWith('|') && !/^\|\s*-/.test(l)) {
      const c = l.replace(/^\||\|$/g, '').split('|').map(x => x.trim());
      if (c[0] && !/항목/.test(c[0])) rec.예산[c[0]] = c[2] || '';
    }
  }
  return rec;
}
function writeRecord(file, plan, rec) {
  const has = n => rec.acts.find(a => a.name === n);
  const acts = [...plan.acts.map(a => ({ name: a.name, plan: a, f: (has(a.name) || { f: {} }).f })),
    ...rec.acts.filter(r => !plan.acts.some(a => a.name === r.name)).map(r => ({ name: r.name, plan: null, f: r.f }))];
  const md = [`# 실적 기록: ${(plan.meta.제목 || '').replace(/\s*계획\s*$/, '')}`, '',
    '> 활동이 끝날 때마다 여기에 조금씩 적어 두면 결과 보고가 한 번에 나옵니다. 모르는 칸은 ○로 둡니다(결과 보고에도 ○로 남음).',
    "> 사진은 `사진/` 폴더에 **'활동 이름_설명.jpg'** 로 넣습니다(예: `독서 토론_5학년 발표회.jpg`). 이름의 앞부분으로 어느 활동인지 나눕니다.", ''];
  for (const a of acts) {
    md.push(`## ${a.name}`);
    if (a.plan) md.push(`<!-- 계획: ${[a.plan.when, a.plan.area, a.plan.what, a.plan.who && `담당 ${a.plan.who}`, a.plan.note].filter(Boolean).join(' / ')} -->`);
    for (const k of FIELDS) md.push(`- ${k}: ${a.f[k] || ''}`);
    for (const [k, v] of Object.entries(a.f)) if (!FIELDS.includes(k)) md.push(`- ${k}: ${v}`);
    md.push('');
  }
  md.push('## 전체 성과', ...(rec.전체.length ? rec.전체.map(x => `- ${x}`) : ['- ']), '', '## 반성 및 개선', ...(rec.개선.length ? rec.개선.map(x => `- ${x}`) : ['- ']), '');
  if (plan.budget && plan.budget.length) {
    md.push('## 예산 집행', '', '| 항목 | 계획(원) | 집행(원) |', '|---|---|---|',
      ...plan.budget.filter(b => !/^(합계|계|총계)$/.test(String(b.item).replace(/\s/g, ''))).map(b => `| ${b.item} | ${b.plan} | ${rec.예산[b.item] || ''} |`), '');
  }
  fs.writeFileSync(file, md.join('\n'));
}

// ---------------------------------------------------------------- 사진: 이름으로 나누기
function sortPhotos(dir, acts) {
  const pd = path.join(dir, '사진');
  const files = fs.existsSync(pd) ? fs.readdirSync(pd).filter(f => IMG.test(f) && !f.startsWith('.')).sort((a, b) => a.localeCompare(b, 'ko')) : [];
  const out = { by: {}, other: [] };
  for (const f of files) {
    const stem = path.basename(f, path.extname(f)).replace(/^\d+[_\-.\s]+/, '');
    const [key, ...rest] = stem.split('_');
    const desc = rest.join(' ').replace(/[-\s]*\d+$/, '').trim();
    let best = null;
    for (const a of acts) { const s = Math.max(near(key, a.name), near(a.name.split(/[(（]/)[0], key) * 0.9); if (s >= 0.6 && (!best || s > best.s)) best = { a, s }; }
    const item = { file: f, caption: desc || (best ? best.a.name : key) };
    if (best) (out.by[best.a.name] = out.by[best.a.name] || []).push(item); else out.other.push({ ...item, caption: desc ? `${key} ${desc}` : key });
  }
  out.count = files.length;
  return out;
}

// ---------------------------------------------------------------- 결과 보고 md
function reportMd(plan, rec, photos) {
  const m = plan.meta;
  const title = String(m.제목 || '○○').replace(/\s*(운영\s*)?계획(서)?\s*$/, ' $1결과 보고').replace(/\s+/g, ' ').trim();
  const f = name => (rec.acts.find(a => a.name === name) || { f: {} }).f;
  const v = x => (blank(x) ? '○' : x);
  const nums = plan.acts.map(a => f(a.name)['참여 인원']).map(x => (x && /^\s*[\d,]+\s*명?\s*$/.test(x) ? +x.replace(/[^\d]/g, '') : null));
  const total = nums.length && nums.every(x => x != null) ? `${nums.reduce((a, b) => a + b, 0).toLocaleString()}명` : '○명';
  const done = plan.acts.filter(a => !blank(f(a.name)['한 일']) || !blank(f(a.name)['참여 인원'])).length;
  const L = ['---', '종류: 계획서', `제목: ${title}`, `기관: ${m.기관 || '○○'}`, ...(m.부서 ? [`부서: ${m.부서}`] : []), `날짜: ○`, '---',
    `[요약: ${title}]`,
    `**목적** ${plan.purpose[0] || '○'}`,
    `**실적** 활동 ${plan.acts.length}개 운영${done < plan.acts.length ? `(실적 기록 ${done}개)` : ''}, 참여 연인원 ${total}`,
    `**성과** ${rec.전체[0] || '○'}`, '',
    '## Ⅰ. 운영 개요', '### 1. 목적', ...(plan.purpose.length ? plan.purpose : ['○']).map(x => `□ ${x}`),
    '### 2. 기간 및 대상', `□ 운영 기간: ${plan.period || '○'}`, `□ 대상: ${plan.target || '○'}`, '',
    '## Ⅱ. 추진 실적', '### 1. 활동별 실적', '| 활동 | 운영 일시 | 대상 | 참여 인원 | 주요 내용 |', '|---|---|---|---|---|',
    ...plan.acts.map(a => { const x = f(a.name); return `| ${a.name} | ${v(x['운영 일시']) === '○' && a.when ? `○(계획 ${a.when})` : v(x['운영 일시'])} | ${v(x['대상'])} | ${v(x['참여 인원'])} | ${v(x['한 일'])} |`; })];
  const extra = rec.acts.filter(r => !plan.acts.some(a => a.name === r.name));
  if (extra.length) L.push(...extra.map(r => `| ${r.name} | ${v(r.f['운영 일시'])} | ${v(r.f['대상'])} | ${v(r.f['참여 인원'])} | ${v(r.f['한 일'])} |`));
  const withPhoto = [...plan.acts, ...extra].filter(a => photos.by[a.name]);
  if (withPhoto.length || photos.other.length) {
    L.push('', '### 2. 활동 사진');
    for (const a of withPhoto) L.push(`□ ${a.name}`, '[사진 3열]', ...photos.by[a.name].map(p => `../사진/${p.file} | ${p.caption}`), '');
    if (photos.other.length) L.push('□ 그 밖의 활동', '[사진 3열]', ...photos.other.map(p => `../사진/${p.file} | ${p.caption}`), '');
  }
  L.push('', '## Ⅲ. 운영 성과');
  const perAct = [...plan.acts, ...extra].map(a => [a.name, f(a.name)['성과']]).filter(([, s]) => !blank(s));
  if (rec.전체.length) L.push(...rec.전체.map(x => `□ ${x}`));
  if (perAct.length) L.push(...perAct.map(([n, s]) => `□ ${n}: ${s}`));
  if (!rec.전체.length && !perAct.length) L.push('□ ○', ...plan.effects.map(x => `  ○ (계획한 효과) ${x} → 결과: ○`));
  L.push('', '## Ⅳ. 반성 및 개선 방안');
  const imp = [...rec.개선, ...[...plan.acts, ...extra].map(a => [a.name, f(a.name)['개선할 점']]).filter(([, s]) => !blank(s)).map(([n, s]) => `${n}: ${s}`)];
  L.push(...(imp.length ? imp.map(x => `□ ${x}`) : ['□ ○']));
  if (plan.budget && plan.budget.length) {
    const num = s => (s && /\d/.test(s) && !/○/.test(s) ? +String(s).replace(/[^\d]/g, '') : null);
    const rows = plan.budget.filter(b => !/^(합계|계|총계)$/.test(String(b.item).replace(/\s/g, '')));
    let sp = 0, sx = 0, ok = true;
    L.push('', '## Ⅴ. 예산 집행 실적', '| 항목 | 계획(원) | 집행(원) | 집행률 |', '|---|---|---|---|');
    for (const b of rows) {
      const p = num(b.plan), x = num(rec.예산[b.item]);
      if (p == null || x == null) ok = false; else { sp += p; sx += x; }
      L.push(`| ${b.item} | ${b.plan || '○'} | ${x != null ? x.toLocaleString() : '○'} | ${p && x != null ? `${Math.round(x / p * 1000) / 10}%` : '○'} |`);
    }
    L.push(`| 합계 | ${ok ? sp.toLocaleString() : '○'} | ${ok ? sx.toLocaleString() : '○'} | ${ok && sp ? `${Math.round(sx / sp * 1000) / 10}%` : '○'} |`);
  }
  return { title, md: L.join('\n') + '\n', done, total: plan.acts.length };
}

// ---------------------------------------------------------------- 안내장 틀
function letterBrief(plan, actName) {
  const a = actName ? plan.acts.find(x => near(actName, x.name) >= 0.6) : null;
  const base = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'brief-check.js'), '--skeleton', '가정통신문',
    a ? `${a.name} 안내` : `${String(plan.meta.제목 || '○○').replace(/\s*(운영\s*)?계획(서)?\s*$/, '')} 안내`], { encoding: 'utf8' }).stdout || '';
  let s = base;
  const put = (k, v) => { if (v) s = s.replace(new RegExp(`(## ${k}\\n<!--[^\\n]*-->\\n)`), `$1${v}\n`); };
  put('기관', plan.meta.기관 && `${plan.meta.기관} (계획서)`);
  put('발신', plan.meta.기관 && `${plan.meta.기관}장 (계획서)`);
  put('취지', plan.purpose[0] && `${plan.purpose[0]} (계획서)`);
  put('일시', a ? a.when && `${a.when} (계획서, 날짜 확인)` : plan.period && `${plan.period} (계획서)`);
  put('대상', a ? (a.note || plan.target) && `${a.note || plan.target} (계획서)` : plan.target && `${plan.target} (계획서)`);
  put('내용', a ? a.what && `${a.what} (계획서)` : plan.acts.map(x => `- ${x.name}${x.when ? `(${x.when})` : ''} (계획서)`).join('\n'));
  return s;
}

// ---------------------------------------------------------------- 진행
function start(dir) {
  for (const [d] of STEPS) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.mkdirSync(path.join(dir, '사진'), { recursive: true });
  const rule = path.join(dir, '사진', '사진_이름_규칙.txt');
  if (!fs.existsSync(rule)) fs.writeFileSync(rule, "사진 이름은 '활동 이름_설명.jpg'로 저장합니다.\n예) 독서 토론_5학년 발표회.jpg, 책 축제_작가와의 만남 2.jpg\n이름의 앞부분(활동 이름)으로 결과 보고의 어느 자리에 넣을지 정합니다. 맞는 활동이 없으면 '그 밖의 활동'에 들어갑니다.\n얼굴이 드러난 학생 사진은 학교 사진 공개 동의를 확인한 것만 넣습니다.\n");
  return status(dir);
}
const ls = (d, re) => (fs.existsSync(d) ? fs.readdirSync(d).filter(f => re.test(f) && !f.startsWith('.') && !f.startsWith('~$')) : []);
function findPlan(dir) {
  const d = path.join(dir, '3_계획');
  const md = ls(d, /\.md$/).filter(f => !/^틀|공문요점/.test(f)).map(f => path.join(d, f));
  return md.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || null;
}
function status(dir) {
  const row = [], has = (d, re) => ls(path.join(dir, d), re);
  const mark = ok => (ok ? '✅' : '⬜');
  const g = has('1_공문', /공문요점\.md$/).length || has('1_공문', /\.(hwpx|hwp|pdf|txt)$/).length;
  row.push([mark(g), '공문 확인', g ? has('1_공문', /./).filter(f => !/\.json$/.test(f)).join(', ') : '받은 공문을 1_공문에 (없는 사업이면 건너뜀)']);
  for (const [d, label] of STEPS.slice(1)) {
    const hw = has(d, /\.hwpx$/).filter(f => !/^바탕_/.test(f)), md = has(d, /\.md$/);
    row.push([mark(hw.length), label, hw.length ? hw.join(', ') : md.length ? `작성 중: ${md.join(', ')}` : '아직']);
  }
  const plan = findPlan(dir), rf = path.join(dir, '실적.md');
  let rec = null, acts = [];
  if (fs.existsSync(rf)) { rec = readRecord(rf); acts = rec.acts; }
  const filled = acts.filter(a => !blank(a.f['한 일']) || !blank(a.f['참여 인원'])).length;
  const ph = fs.existsSync(path.join(dir, '사진')) ? ls(path.join(dir, '사진'), IMG).length : 0;
  row.splice(4, 0, [mark(acts.length && filled === acts.length), '실적 기록', rec ? `활동 ${acts.length}개 중 ${filled}개 적음${acts.filter(a => blank(a.f['한 일']) && blank(a.f['참여 인원'])).length ? ` (남은 것: ${acts.filter(a => blank(a.f['한 일']) && blank(a.f['참여 인원'])).map(a => a.name).join(', ')})` : ''}` : plan ? 'case.js ready로 실적.md 만들기' : '계획서를 만든 뒤'], [ph ? '📷' : '⬜', '사진', `${ph}장`]);
  const md = [`# 진행: ${path.basename(dir)}`, '', '| | 단계 | 상태 |', '|---|---|---|', ...row.map(r => `| ${r[0]} | ${r[1]} | ${r[2]} |`), '',
    '- 흐름: 공문 확인 → 기안 → 계획서 → 안내장 → (활동마다) 실적 기록·사진 → 결과 보고',
    "- 사진 이름: '활동 이름_설명.jpg' (사진/사진_이름_규칙.txt)", ''];
  fs.writeFileSync(path.join(dir, '진행.md'), md.join('\n'));
  return { rows: row, plan, filled, acts: acts.length, photos: ph };
}

// ---------------------------------------------------------------- 명령
function main() {
  const a = process.argv.slice(2);
  const [cmd, dirArg] = a;
  if (!cmd || !dirArg) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 20).join('\n')); process.exit(2); }
  const dir = path.resolve(dirArg);
  if (cmd === 'start') {
    start(dir);
    console.log(`건 폴더 준비: ${dir}\n  1_공문 2_기안 3_계획 4_안내 5_결과 사진 + 진행.md`);
    return;
  }
  if (cmd === 'status') {
    const s = status(dir);
    console.log(s.rows.map(r => `${r[0]} ${r[1]}: ${r[2]}`).join('\n') + `\n→ ${path.join(dir, '진행.md')}`);
    return;
  }
  const planF = cmd === 'ready' && a[2] ? path.resolve(a[2]) : findPlan(dir);
  if (!planF) throw new Error('3_계획/에 계획서 내용 md가 없습니다(make-doc 꼴). 계획서를 먼저 만들거나, 경로를 주세요');
  const plan = readPlan(planF);
  const rf = path.join(dir, '실적.md');
  if (cmd === 'ready') {
    start(dir);
    writeRecord(rf, plan, readRecord(rf));
    const lf = path.join(dir, '4_안내', '틀_안내장.md');
    if (!fs.existsSync(lf)) fs.writeFileSync(lf, letterBrief(plan, a[3]));
    status(dir);
    console.log(`계획서: ${path.relative(dir, planF)} → 활동 ${plan.acts.length}개: ${plan.acts.map(x => `${x.name}${x.when ? `(${x.when})` : ''}`).join(', ')}`);
    console.log(`  실적.md: 활동마다 ${FIELDS.join('·')} 칸${plan.budget ? ', 예산 집행 표' : ''}\n  4_안내/틀_안내장.md: 계획서 값으로 미리 채움(계획서 표시)\n  사진/: '활동 이름_설명.jpg'`);
    return;
  }
  if (cmd === 'note') {
    const [, , act, ...kv] = a;
    const rec = readRecord(rf);
    const name = (plan.acts.map(x => ({ x, s: near(act, x.name) })).sort((p, q) => q.s - p.s).find(y => y.s >= 0.6) || { x: { name: act } }).x.name;
    let r = rec.acts.find(x => x.name === name);
    if (!r) { r = { name, f: {} }; rec.acts.push(r); }
    for (const p of kv) { const i = p.search(/[=:：]/); if (i > 0) r.f[p.slice(0, i).trim()] = p.slice(i + 1).trim(); }
    writeRecord(rf, plan, rec);
    status(dir);
    console.log(`실적 적음: ${name} — ${kv.join(', ')}`);
    return;
  }
  if (cmd === 'photos') {
    const rec = readRecord(rf);
    const acts = [...plan.acts, ...rec.acts.filter(r => !plan.acts.some(x => x.name === r.name))];
    const p = sortPhotos(dir, acts);
    const md = ['# 사진 배치', '', `사진 ${p.count}장. 이름의 앞부분(밑줄 _ 앞)으로 활동을 정했습니다. 틀리면 파일 이름을 고치세요.`, ''];
    for (const x of acts) if (p.by[x.name]) md.push(`## ${x.name}`, ...p.by[x.name].map(q => `- ${q.file} → "${q.caption}"`), '');
    if (p.other.length) md.push('## 맞는 활동 없음 → 그 밖의 활동', ...p.other.map(q => `- ${q.file} → "${q.caption}"`), '');
    const none = acts.filter(x => !p.by[x.name]).map(x => x.name);
    if (none.length) md.push('## 사진이 없는 활동', ...none.map(n => `- ${n}`), '');
    fs.writeFileSync(path.join(dir, '사진배치.md'), md.join('\n'));
    console.log(md.slice(2).join('\n'));
    return;
  }
  if (cmd === 'report') {
    const rec = readRecord(rf);
    const acts = [...plan.acts, ...rec.acts.filter(r => !plan.acts.some(x => x.name === r.name))];
    const photos = sortPhotos(dir, acts);
    const r = reportMd(plan, rec, photos);
    const od = path.join(dir, '5_결과');
    fs.mkdirSync(od, { recursive: true });
    const base = r.title.replace(/[\\/:*?"<>|]/g, ' ');
    const mdF = path.join(od, `${base}.md`);
    fs.writeFileSync(mdF, r.md);
    console.log(`결과 보고 내용: ${mdF}\n  실적 기록 ${r.done}/${r.total}개, 사진 ${photos.count}장(그 밖의 활동 ${photos.other.length}장)`);
    if (!a.includes('--no-hwpx')) {
      const res = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'make-doc.js'), mdF, path.join(od, require('./naming').submitName(`${base}.hwpx`, { desk: path.resolve(dir, '..', '..') }).name)], { encoding: 'utf8' });   // 제출본 이름: 뒤에 (학교)
      process.stdout.write(res.stdout || ''); process.stderr.write(res.stderr || '');
      if (res.status !== 0) process.exitCode = res.status;
    }
    status(dir);
    return;
  }
  throw new Error(`모르는 명령: ${cmd}`);
}

module.exports = { start, status, readPlan, readRecord, writeRecord, sortPhotos, reportMd, letterBrief, STEPS };
if (require.main === module) { try { main(); } catch (e) { console.error('오류:', e.message); process.exitCode = 1; } }
