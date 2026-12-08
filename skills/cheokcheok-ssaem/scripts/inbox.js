#!/usr/bin/env node
// 받은 공문에서 시작하기: 공문을 읽어 할 일(무엇을, 언제까지, 어떻게)을 정리하고, 만들 문서마다 틀을 미리 채운다 (Node 18+).
//
//   node inbox.js <받은공문.pdf|.hwpx|.hwp|.txt|.md> <작업폴더> [--today 2027. 3. 12.] [--school 새솔초등학교]
//
// 만드는 것 (작업폴더 안):
//   공문요점.md        보낸 곳·문서 번호·제목·관련·요지, 할 일 표(기한 D-day·방법·만들 문서), 붙임, 문의
//   공문요점.json      같은 내용(구조)
//   틀_회신.md         제출·보고를 공문으로 할 때: 회신 기안 틀 (관련·수신·제목·붙임을 미리 채움)
//   틀_계획.md         계획을 세워 내야 할 때: 계획서 틀 (공문 요지를 배경으로, 공문이 요구한 항목을 적어 둠)
//   틀_통신문.md       학부모 안내가 필요할 때: 가정통신문 틀 (일시·대상·내용을 공문에서 옮겨 학교 것으로)
// 틀은 brief-check.js로 점검하고, 빈 곳만 선생님께 묻는다. 공문에서 옮긴 값에는 (공문), 학교에 맞게 바꾼 값에는 (Claude)를 붙인다.
// PDF는 pdf-read.py(pdfplumber), .hwp는 hwp2hwpx.py(python-hwpx)를 쓴다: setup-renderer.js가 .renderer/py에 넣는다.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const SKILL = path.join(__dirname, '..');
const WD = '일월화수목금토';

// ---------------------------------------------------------------- 글 뽑기
function python(mod) {
  for (const p of [path.join(SKILL, '.renderer', 'py', 'bin', 'python'), path.join(SKILL, '.renderer', 'py', 'Scripts', 'python.exe'), process.env.PYTHON, 'python3', 'python']) {
    if (!p) continue;
    const r = spawnSync(p, ['-c', `import ${mod || 'sys'}`], { encoding: 'utf8' });
    if (r.status === 0) return p;
  }
  return null;
}
function textOf(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.txt' || ext === '.md') {
    let s = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const fm = s.match(/^---\n([\s\S]*?)\n---\n?/);
    if (fm) {             // 척척쌤 내용 md: 머리 값을 공문 줄 꼴로
      const head = fm[1].split('\n').map(l => l.match(/^([^:#]+):\s*(.*)$/)).filter(Boolean)
        .map(([, k, v]) => [k.trim(), v.replace(/^\[|\]$/g, '').trim()]);
      const get = k => (head.find(h => h[0] === k) || [])[1] || '';
      const att = get('붙임').split(/,\s*/).filter(Boolean);
      s = [get('기관'), `수신 ${get('수신')}`, `제목 ${get('제목')}`, s.slice(fm[0].length),
        att.length ? `붙임 ${att.map((a, i) => (att.length > 1 ? `${i + 1}. ${a}` : a)).join('\n')}  끝.` : '',
        get('발신'), get('시행') ? `시행 ${get('시행')}` : ''].join('\n');
    }
    return s.split('\n');
  }
  if (ext === '.hwpx') {
    const { readZip } = require('./hwpx-zip');
    const { analyse } = require('./rewrite');
    const sec = readZip(file).filter(e => /^Contents\/section\d+\.xml$/.test(e.name)).map(e => e.data.toString('utf8'));
    return sec.flatMap(x => analyse(x).map(p => p.text));
  }
  const py = python(ext === '.pdf' ? 'pdfplumber' : ext === '.hwp' ? 'hwpx' : null);
  if (!py) throw new Error(`${ext === '.pdf' ? 'pdfplumber' : 'python-hwpx'}가 든 파이썬이 없음: node setup-renderer.js로 준비하거나, 공문 글을 복사해 .txt로 주세요`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-'));
  if (ext === '.hwp') {
    const out = path.join(tmp, '공문.hwpx');
    const r = spawnSync(py, [path.join(__dirname, 'hwp2hwpx.py'), file, out], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('.hwp 변환 실패: 한글에서 .hwpx나 PDF로 저장해 주세요');
    return textOf(out);
  }
  if (ext === '.pdf') {
    const r = spawnSync(py, [path.join(__dirname, 'pdf-read.py'), file, tmp], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('PDF 읽기 실패: ' + (r.stderr || r.stdout).split('\n').filter(l => l && !/FontBBox/.test(l)).slice(-2).join(' '));
    const info = JSON.parse(fs.readFileSync(path.join(tmp, 'PDF읽기.json'), 'utf8'));
    if (info['글자층_없는_쪽'] && info['글자층_없는_쪽'].length === info['쪽']) throw new Error('글자 층이 없는 PDF(스캔): Claude가 쪽을 보고 공문 글을 .txt로 옮긴 뒤 다시 실행');
    return info.pages.flatMap(p => p.blocks.flatMap(b => (b.t === 'table' ? b.rows.filter(r => !/^\|-/.test(r)).map(r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim()).filter(c => c && c !== '<' && c !== '^').join(' ')) : [b.text || ''])));
  }
  throw new Error(`읽을 수 없는 파일: ${ext} (pdf, hwpx, hwp, txt, md)`);
}

// ---------------------------------------------------------------- 날짜
const DATE = /(20\d\d)\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})\s*\.?(?:\s*\(\s*[월화수목금토일]\s*\))?/g;
const MD = /(?<![\d.]\s?)(\d{1,2})\s*\.\s*(\d{1,2})\s*\.?\s*\(\s*[월화수목금토일]\s*\)/g;
const ymd = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const fmtD = t => `${t.getUTCFullYear()}. ${t.getUTCMonth() + 1}. ${t.getUTCDate()}.(${WD[t.getUTCDay()]})`;
function parseToday(s) {
  if (!s) { const n = new Date(); return ymd(n.getFullYear(), n.getMonth() + 1, n.getDate()); }
  const m = s.match(/(20\d\d)\D+(\d{1,2})\D+(\d{1,2})/); if (!m) throw new Error(`--today 날짜를 읽지 못함: ${s}`);
  return ymd(+m[1], +m[2], +m[3]);
}
// 한 줄의 마감 날짜: '까지' 바로 앞 날짜, 없으면 줄의 마지막 날짜. 해 없는 날짜는 앞 날짜·공문 날짜의 해
function deadlineIn(line, baseYear) {
  const all = [];
  for (const m of line.matchAll(DATE)) all.push({ i: m.index, end: m.index + m[0].length, t: ymd(+m[1], +m[2], +m[3]) });
  for (const m of line.matchAll(MD)) if (!all.some(a => m.index >= a.i && m.index < a.end)) all.push({ i: m.index, end: m.index + m[0].length, t: ymd(all.length ? all[all.length - 1].t.getUTCFullYear() : baseYear, +m[1], +m[2]) });
  if (!all.length) return null;
  all.sort((a, b) => a.i - b.i);
  const k = line.search(/까지/);
  if (k >= 0) { const before = all.filter(a => a.end <= k + 1); if (before.length) return before[before.length - 1].t; }
  return all[all.length - 1].t;
}

// ---------------------------------------------------------------- 공문 읽기
const LEAD = /^\s*(?:\d{1,2}\.|[가-하]\.|\d{1,2}\)|[가-하]\)|\(\d{1,2}\)|\([가-하]\)|[①-⑳]|[㉮-㉻]|[-○□·◦])\s*/;
const levelOf = l => (/^\s*\d{1,2}\./.test(l) ? 1 : /^\s*[가-하]\./.test(l) ? 2 : /^\s*\d{1,2}\)/.test(l) ? 3 : /^\s*[가-하]\)/.test(l) ? 4 : /^\s*\(\d{1,2}\)/.test(l) ? 5 : 0);
const clean = s => s.replace(/\s+/g, ' ').trim();

function read(lines) {
  lines = lines.map(l => String(l).replace(/\t/g, ' ').trimEnd()).filter(l => l.trim());
  const out = { 관련: [], 본문: [], 붙임: [], 항목: [] };
  const take = (re, key) => { const i = lines.findIndex(l => re.test(l.trim())); if (i >= 0 && !out[key]) out[key] = clean(lines[i].trim().replace(re, '')); return i; };
  take(/^수\s*신\s*[:：]?\s*/, '수신');
  take(/^\(?경\s*유\)?\s*[:：]?\s*/, '경유');
  const ti = take(/^제\s*목\s*[:：]?\s*/, '제목');
  // 시행: 부서-번호(날짜)
  for (const l of lines) {
    const m = l.match(/시\s*행\s*[:：]?\s*([가-힣A-Za-z0-9·]+?-\s*[\d○]+)\s*\(?\s*((?:20\d\d|○+)\s*\.\s*[\d○]{1,2}\s*\.\s*[\d○]{1,2}\s*\.?)/);
    if (m) { out.시행번호 = clean(m[1]).replace(/\s/g, ''); out.시행일 = clean(m[2]).replace(/\s*\.\s*/g, '. ').replace(/\.\s*$/, '.'); break; }
  }
  // 보낸 곳: 발신 명의(…교육장, …학교장, …장관) → 기관 이름
  const sig = [...lines].reverse().find(l => /^\s*[가-힣\s]{2,30}(교육감|교육장|학교장|장관|원장|청장|시장|군수|구청장)\s*$/.test(l.replace(/\s(?=\S)/g, m => m)) && !/^(수신|제목)/.test(l));
  if (sig) { out.발신명의 = clean(sig).replace(/(?<=[가-힣])\s(?=[가-힣])/g, m => m); }
  const head = lines.slice(0, Math.max(ti, 1)).find(l => !/^\s*(수\s*신|\(?경\s*유|제\s*목)/.test(l) && /(교육지원청|교육청|교육부|학교|연구원|센터|위원회)/.test(l.replace(/\s/g, '')));
  const squash = s => s.replace(/(?<=[가-힣])\s(?=[가-힣](\s|$))/g, '');      // '한 빛 교 육 지 원 청' → '한빛교육지원청'
  out.기관 = clean(squash(head || (out.발신명의 || '').replace(/(교육감|교육장|학교장|장관|원장|청장|시장|군수|구청장)$/, m => (m === '학교장' ? '학교' : m === '교육장' ? '' : ''))));
  if (out.발신명의) out.발신명의 = squash(out.발신명의);
  if (!out.기관 && out.발신명의) out.기관 = out.발신명의.replace(/교육장$/, '').replace(/학교장$/, '학교');

  // 본문: 제목 다음부터 붙임/발신 명의 전까지
  let i = ti >= 0 ? ti + 1 : 0;
  const stop = l => /^\s*붙\s*임/.test(l) || (out.발신명의 && squash(clean(l)) === out.발신명의) || /^\s*시\s*행\s/.test(l);
  for (; i < lines.length && !stop(lines[i]); i++) out.본문.push(lines[i].trim());
  // 붙임
  const bi = lines.findIndex(l => /^\s*붙\s*임/.test(l));
  if (bi >= 0) {
    for (let k = bi; k < lines.length; k++) {
      const l = lines[k].replace(/^\s*붙\s*임\s*/, '').trim();
      if (k > bi && !/^\d+\./.test(l)) break;
      l.split(/(?=\s\d+\.\s)/).map(x => x.replace(/^\s*\d+\.\s*/, '').replace(/\s*끝\.\s*$/, '').trim()).filter(Boolean).forEach(x => out.붙임.push(x));
      if (/끝\./.test(l)) break;
    }
  }
  // 본문의 끝. 앞 '붙임'이 한 줄에 붙은 경우
  out.본문 = out.본문.map(l => l.replace(/\s*끝\.\s*$/, ''));

  // 항목 나무: 단계 기호로 묶는다
  const stack = [];
  for (const raw of out.본문) {
    const lv = levelOf(raw) || (stack.length ? stack[stack.length - 1].lv + 1 : 1);
    const text = clean(raw.replace(LEAD, ''));
    const kv = text.match(/^([^:：]{1,18})[:：]\s*(.+)$/);
    const node = { lv, text, key: kv ? clean(kv[1]) : null, val: kv ? clean(kv[2]) : null, kids: [] };
    while (stack.length && stack[stack.length - 1].lv >= lv) stack.pop();
    (stack.length ? stack[stack.length - 1].kids : out.항목).push(node);
    stack.push(node);
    if (node.key && /^관련/.test(node.key)) out.관련.push(node.val);
  }
  // 요지: '바랍니다·하오니·하고자·알려 드립니다'가 든 첫 문장
  out.요지 = (out.본문.map(l => clean(l.replace(LEAD, ''))).find(l => /바랍니다|하오니|하고자|알려 ?드립니다|안내합니다|요청합니다|협조/.test(l)) || '');
  out.목적 = (out.요지.match(/([^,.]*?)(?:을|를)?\s*위하여/) || [])[1] || '';
  out.문의 = (() => { const n = findKV(out.항목, /^(문의|담당|연락처)/); return (n ? n.val : (lines.find(l => /담당자|문의/.test(l)) || '').trim()).replace(/\s+(?=[-)])/g, '').replace(/(?<=\()\s+/g, ''); })();
  return out;
}
function findKV(nodes, re) {
  for (const n of nodes) { if (n.key && re.test(n.key)) return n; const k = findKV(n.kids, re); if (k) return k; }
  return null;
}
const flatText = n => [n.text, ...n.kids.flatMap(flatText)];

// ---------------------------------------------------------------- 할 일 나누기
function tasks(doc, baseYear) {
  // 할 일 덩어리: 둘째 단계(가. 나.) 항목, 없으면 첫째 단계 가운데 요지가 아닌 것
  let blocks = doc.항목.flatMap(n => n.kids.length ? n.kids : []);
  if (!blocks.length) blocks = doc.항목;
  const out = [];
  for (const b of blocks) {
    if (b.key && /^(관련|문의|담당|연락처)/.test(b.key)) continue;
    const all = flatText(b).join('\n');
    const name = clean((b.key || b.text).replace(/\s*(안내|알림)$/, ''));
    const kv = key => { const n = findKV([b], key); return n ? n.val : ''; };
    let due = null, dueLine = '';
    for (const l of flatText(b)) if (/까지|기한|마감/.test(l)) { const d = deadlineIn(l, baseYear); if (d) { due = d; dueLine = l; break; } }
    const how = kv(/방법|제출처/) || (all.match(/(업무관리시스템|K-?에듀파인|공문|이메일|전자우편|e-?mail|메일|누리집|홈페이지|나이스|NEIS|설문|온라인|우편|방문)[^,.\n]*/i) || [''])[0];
    const kinds = [];
    const submit = /제출|보고|회신|송부|입력/.test(all);
    const byDoc = submit && /업무관리시스템|에듀파인|공문/.test(all + how) && !/이메일|메일|설문|온라인|나이스|NEIS/i.test(how);
    const isPlan = /계획/.test(name) && /제출|수립/.test(all);
    const isReport = /결과|실적/.test(name + (b.val || '')) && /보고|제출/.test(all);
    const isRun = /운영|실시|추진|개최/.test(name) && (findKV([b], /^(기간|일시|일정)/) || /\d{1,2}\s*\.\s*\d{1,2}/.test(all));
    const forParents = /학부모|가정|보호자/.test(all) && /안내|통신|홍보|알림/.test(all);
    if (isPlan) kinds.push('계획서');
    if (isReport) kinds.push('결과 보고서(행사 뒤)');
    if (byDoc) kinds.push('회신 기안');
    if (forParents) kinds.push('가정통신문');
    if (isRun && !isPlan && !forParents && !isReport) kinds.push('내부 계획(선택)');
    if (submit && !byDoc && how) kinds.push(`${how.split(/\s/)[0]}로 제출(문서 아님)`);
    if (/신청/.test(all)) kinds.push('참가 신청');
    out.push({
      할일: name, 기한: due, 기한줄: dueLine, 방법: clean(how), 만들문서: [...new Set(kinds)].length ? [...new Set(kinds)] : ['참고(공람)'],
      값: Object.fromEntries(['기간', '일시', '장소', '대상', '내용', '주요 내용', '학부모 안내'].map(k => [k, kv(new RegExp('^' + k.replace(' ', '\\s*')))]).filter(([, v]) => v)),
      글: all,
    });
  }
  // 덩어리 밖 마감(요지 문장 등)
  return out;
}

// ---------------------------------------------------------------- 틀 쓰기
// 받침에 맞춘 조사: 을/를, 은/는, 이/가
const josa = (w, a, b) => { const c = (w.match(/[가-힣](?=[^가-힣]*$)/) || [''])[0]; if (!c) return `${w}${a}(${b})`; return w + (((c.charCodeAt(0) - 0xac00) % 28) ? a : b); };
const yearOf = t => (t.match(/(20\d\d)학년도/) || [])[1];
function schoolize(s, school) {
  return s.replace(/관내\s*(초|중|고)?등?학교\s*/g, '본교 ').replace(/각\s*(급\s*)?학교(에서|는|의)?\s*/g, '').replace(/\s+/g, ' ').trim();
}
function briefReply(doc, t, opt) {
  const yr = yearOf(doc.제목 || '');
  const obj = clean(t.할일.replace(/\s*(제출|보고|회신)$/, ''));
  const title = `${yr && !obj.includes(yr) ? yr + '학년도 ' : ''}${obj} ${/보고/.test(t.할일) ? '보고' : '제출'}`;
  const rel = `${doc.기관 || '○○'} ${doc.시행번호 || '○○과-○○○○'}(${doc.시행일 || '○○○○. ○. ○.'})`;
  const recv = doc.기관 ? `${doc.기관}${/교육지원청$/.test(doc.기관) ? '교육장' : /교육청$/.test(doc.기관) ? '교육감' : '장'}(${(doc.시행번호 || '').split('-')[0] || '○○과'}장)` : '';
  return ['---', '종류: 공문', '---', `# 틀: ${title}`, '',
    '## 기관', opt.school || '', '',
    '## 수신', recv ? `${recv} (공문)` : '', '',
    '## 제목', `${title} (Claude)`, '',
    '## 요지', `- 받은 공문(${rel})에 따라 본교의 ${josa(obj.replace(/^학교\s*/, ''), '을', '를')} 붙임과 같이 ${/보고/.test(t.할일) ? '보고' : '제출'}함 (Claude)`, '',
    '## 세부 항목', `- 관련: ${rel} (공문)`, `- 위 호와 관련하여 본교의 ${josa(obj.replace(/^학교\s*/, ''), '을', '를')} 붙임과 같이 ${/보고/.test(t.할일) ? '보고합니다' : '제출합니다'}. (Claude)`, '',
    '## 관련', `${rel} (공문)`, '',
    '## 붙임', `${obj} 1부. (Claude)`, '',
    '## 발신', opt.school ? `${opt.school}장 (Claude)` : '', '',
    `<!-- 기한 ${t.기한 ? fmtD(t.기한) : '○'} · 방법 ${t.방법 || '○'} -->`, ''].join('\n');
}
function briefPlan(doc, t, opt) {
  const yr = yearOf(doc.제목 || '');
  const obj = clean(t.할일.replace(/\s*(제출|수립)$/, ''));
  const title = `${yr && !obj.includes(yr) ? yr + '학년도 ' : ''}${obj.replace(/^학교\s*/, '')}`;
  const need = t.값['주요 내용'] || t.값.내용 || '';
  const form = doc.붙임.find(a => /양식|서식/.test(a));
  return ['---', '종류: 계획서', '---', `# 틀: ${title}`, '',
    '## 제목', `${title} (공문)`, '',
    '## 기관', opt.school || '', '',
    '## 추진 배경', `- ${doc.기관 || '교육지원청'} ${doc.시행번호 || ''}(${doc.시행일 || ''}) ${clean(doc.제목 || '')} (공문)`, ...doc.관련.map(r => `- 관련: ${r} (공문)`), doc.목적 ? `- ${doc.목적} (공문)` : '', '- 우리 학교 현황: ', '',
    '## 목적', doc.목적 ? `<!-- 공문의 목적: ${doc.목적} -->` : '', '',
    '## 기간', '', '',
    '## 대상', '', '',
    '## 세부 추진 내용', need ? `<!-- 공문이 요구한 항목: ${need} → 항목마다 우리 학교 활동을 적는다 -->` : '', '',
    '## 제출처·요강', `${doc.기관 || '○○'} 제출, 기한 ${t.기한 ? fmtD(t.기한) : '○'}${form ? `, 붙임 양식 '${form}' 사용` : ''} (공문)`, '',
    ...(/예산/.test(need) ? ['## 예산', '', ''] : []),
    form ? `<!-- 공문 붙임에 양식이 있다(${form}). 양식 파일(.hwp/.hwpx)을 받으면 make-doc으로 새로 짜지 말고 양식 채우기로 간다. -->` : '', ''].join('\n');
}
function briefLetter(doc, t, opt) {
  const ev = clean(t.할일.replace(/\s*(운영|실시|개최|추진)$/, ''));
  const v = t.값;
  return ['---', '종류: 가정통신문', '---', `# 틀: ${ev} 안내`, '',
    '## 제목', `${ev} 안내 (Claude)`, '',
    '## 기관', opt.school || '', '',
    '## 취지', doc.목적 ? `- ${doc.목적} (공문)` : '', '',
    '## 일시', v.기간 || v.일시 ? `${v.기간 || v.일시} (공문)` : '', '',
    '## 대상', v.대상 ? `${schoolize(v.대상, opt.school)} (Claude: 공문의 '${v.대상}'에서 학교 것으로)` : '', '',
    '## 내용', ...(v.내용 ? v.내용.split(/,\s*/).map(x => `- ${x} (공문)`) : ['']), '',
    '## 날짜', '', '',
    '## 발신', opt.school ? `${opt.school}장 (Claude)` : '', '',
    '## 신청·회신', '', '',
    doc.붙임.some(a => /통신문|안내문/.test(a)) ? `<!-- 공문 붙임에 예시가 있다(${doc.붙임.find(a => /통신문|안내문/.test(a))}). 받으면 문장을 참고한다(베끼지 않고 학교 것으로). -->` : '', ''].join('\n');
}

// ---------------------------------------------------------------- 요점 쓰기
function summary(doc, ts, today, src) {
  const dday = d => { if (!d) return ''; const n = Math.round((d - today) / 864e5); return n > 0 ? `D-${n}` : n === 0 ? 'D-day' : `지남(${-n}일)`; };
  const L = [`# 받은 공문 요점: ${doc.제목 || '(제목 못 찾음)'}`, '', `- 원본: ${path.basename(src)}`,
    `- 보낸 곳: ${doc.기관 || '?'}${doc.시행번호 ? ` ${doc.시행번호}` : ''}${doc.시행일 ? `(${doc.시행일})` : ''}`,
    `- 수신: ${doc.수신 || '?'}`, ...doc.관련.map(r => `- 관련: ${r}`), doc.요지 ? `- 요지: ${doc.요지}` : '', `- 오늘: ${fmtD(today)}`, '',
    '## 할 일', '', '| 할 일 | 기한 | 남은 날 | 방법 | 만들 문서 |', '|---|---|---|---|---|',
    ...[...ts].sort((a, b) => (a.기한 || 9e15) - (b.기한 || 9e15)).map(t => `| ${t.할일} | ${t.기한 ? fmtD(t.기한) : '-'} | ${dday(t.기한)} | ${t.방법 || '-'} | ${t.만들문서.join(', ')} |`), ''];
  const sat = ts.filter(t => t.기한 && [0, 6].includes(t.기한.getUTCDay()));
  if (sat.length) L.push(`※ 기한이 주말인 할 일: ${sat.map(t => t.할일).join(', ')} (전날까지 내는 것이 안전)`, '');
  for (const t of ts) {
    const vals = Object.entries(t.값);
    if (vals.length) L.push(`### ${t.할일}`, ...vals.map(([k, v]) => `- ${k}: ${v}`), '');
  }
  if (doc.붙임.length) L.push('## 붙임', ...doc.붙임.map((a, i) => `${i + 1}. ${a}`), '', '※ 붙임 파일(양식·예시)은 에듀파인에서 따로 내려받아 주세요. 양식이 있으면 그 양식으로 채웁니다.', '');
  if (doc.문의) L.push('## 문의', doc.문의, '');
  return L.filter(x => x !== null).join('\n');
}

function run(file, outDir, opt = {}) {
  const lines = textOf(file);
  const doc = read(lines);
  const today = parseToday(opt.today);
  const baseYear = +(doc.시행일 || '').slice(0, 4) || today.getUTCFullYear();
  const ts = tasks(doc, baseYear);
  fs.mkdirSync(outDir, { recursive: true });
  const made = [];
  const write = (name, body) => { fs.writeFileSync(path.join(outDir, name), body); made.push(name); };
  const reply = ts.filter(t => t.만들문서.includes('회신 기안') && !t.만들문서.some(k => /결과 보고서/.test(k)));
  reply.forEach((t, i) => write(reply.length > 1 ? `틀_회신${i + 1}.md` : '틀_회신.md', briefReply(doc, t, opt)));
  ts.filter(t => t.만들문서.includes('계획서')).forEach((t, i, a) => write(a.length > 1 ? `틀_계획${i + 1}.md` : '틀_계획.md', briefPlan(doc, t, opt)));
  ts.filter(t => t.만들문서.includes('가정통신문')).forEach((t, i, a) => write(a.length > 1 ? `틀_통신문${i + 1}.md` : '틀_통신문.md', briefLetter(doc, t, opt)));
  write('공문요점.md', summary(doc, ts, today, file));
  fs.writeFileSync(path.join(outDir, '공문요점.json'), JSON.stringify({ ...doc, 할일: ts.map(t => ({ ...t, 기한: t.기한 ? fmtD(t.기한) : null, 글: undefined })) }, null, 1));
  return { doc, ts, made, outDir };
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const take = k => { const i = a.indexOf(k); if (i < 0) return undefined; const v = a[i + 1]; a.splice(i, 2); return v; };
  const opt = { today: take('--today'), school: take('--school') };
  if (a.length < 2) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 13).join('\n')); process.exit(2); }
  try {
    const r = run(a[0], a[1], opt);
    console.log(`받은 공문: ${r.doc.제목 || '?'} (${r.doc.기관 || '?'})`);
    for (const t of r.ts) console.log(`  - ${t.할일}: ${t.기한 ? fmtD(t.기한) + '까지' : '기한 없음'} → ${t.만들문서.join(', ')}`);
    console.log(`→ ${r.made.map(m => path.join(r.outDir, m)).join(', ')}`);
  } catch (e) { console.error('오류:', e.message); process.exitCode = 1; }
}
module.exports = { run, read, tasks, textOf };
