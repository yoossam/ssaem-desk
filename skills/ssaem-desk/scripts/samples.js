// 작업함의 샘플 서랍과 건 폴더 (desk.js가 부른다).
//
// 샘플 서랍  <작업함>/샘플/<종류>/   종류: 기안문 | 계획서 | 지도안 | 가정통신문 (하위 폴더 이름으로 종류를 정한다. 그 밖은 글로 짐작)
//   - 선생님이 전에 쓴 좋은 문서를 넣어 둔다(.hwpx .hwp .pdf .txt). 새 문서를 만들 때 가장 비슷한 샘플을 찾아 참조한다.
//   - 목록은 <작업함>/.쌤데스크/샘플목록.json에 두고(파일이 바뀌면 다시 읽음), 사람이 보는 목록은 <작업함>/샘플/샘플목록.md.
//   - 종류마다 <작업함>/샘플/<종류>/형식.md: 샘플들의 모양과 짜임(글꼴·번호 차례·날짜 표기·두문·결문·늘 쓰는 문구) 분석(form-profile.js).
//
// 건 폴더    <작업함>/문서/<날짜>_<종류>_<제목>/
//   - 새로 만드는 문서 하나(한 건)마다 폴더 하나: 틀.md, 참고샘플.md, 바탕(샘플 사본 .hwpx)과 바탕_문단.txt,
//     만든 .hwpx·에듀파인 .txt·전후목록.md. 받은 파일(넣는곳)도 건 폴더로 들어간다.
//   - 모든 건은 <작업함>/문서목록.md에 한 줄씩(날짜, 종류, 제목, 상태, 참고 샘플, 폴더).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const FP = require('./form-profile');

const KINDS = {
  기안문: /기안|공문|내부\s*결재|시행문|회신/,
  계획서: /계획|보고서|운영/,
  지도안: /지도안|과정안|교수\s*[·.]?\s*학습|약안|세안|수업/,
  가정통신문: /가정\s*통신|통신문|안내문|학부모/,
};
const KIND_OF = name => {
  for (const [k, re] of Object.entries(KINDS)) if (re.test(name) || name === k) return k;
  return null;
};
const BRIEF_KIND = { 기안문: '공문', 계획서: '계획서', 지도안: '지도안', 가정통신문: '가정통신문' };
const safe = s => String(s).replace(/[\\/:*?"<>|\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);

// ---------------------------------------------------------------- 글에서 알아보기
function guessKind(lines) {
  const all = lines.join('\n');
  if (/교수\s*[·.]?\s*학습\s*과정안|본시|학습\s*목표/.test(all) && /도입|전개|정리/.test(all)) return '지도안';
  if (/^\s*수\s*신/m.test(all) && /^\s*제\s*목/m.test(all)) return '기안문';
  if (/학부모님|보호자님|가정통신|회신서/.test(all)) return '가정통신문';
  if (/^\s*[ⅠⅡⅢⅣ]\s*\.?/m.test(all) || /계획/.test(all.slice(0, 300))) return '계획서';
  return null;
}
function titleOf(lines, kind) {
  const t = lines.map(l => String(l).trim()).filter(Boolean);
  const subj = t.find(l => /^제\s*목\s*[:：]?\s*\S/.test(l));
  if (subj) return subj.replace(/^제\s*목\s*[:：]?\s*/, '').trim();
  if (kind === '지도안') {
    const u = t.find(l => /단원/.test(l) && l.length < 60);
    const sub = t.find(l => /교과|과목/.test(l) && l.length < 40);
    const head = t.find(l => /과정안|지도안/.test(l) && l.length < 50);
    return [head, sub, u].filter(Boolean).join(' / ').slice(0, 80) || t[0] || '';
  }
  return t.find(l => l.length >= 6 && l.length <= 60 && /(계획|안내|운영|보고|알림|신청|결과|추진)/.test(l)) || t.find(l => l.length >= 6 && l.length <= 60) || '';
}
function headingsOf(lines) {
  return lines.map(l => String(l).trim())
    .filter(l => l.length <= 50 && (/^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]\s*[.．]?\s*\S/.test(l) || /^\d{1,2}\s*[.．]\s*[가-힣]/.test(l) || /^[가-하]\s*[.．]\s*[가-힣]/.test(l) || /^(도입|전개|정리|학습\s*목표|평가)/.test(l)))
    .slice(0, 40);
}
// 비교용 글자 짝(띄어쓰기·숫자·해 빼고)
const bigrams = s => {
  const t = String(s).replace(/20\d\d(학년도|년)?/g, '').replace(/[^가-힣A-Za-z]/g, '');
  const set = new Set(); for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2)); return set;
};
const STOP = new Set(['계획', '운영', '학년', '학교', '안내', '년도', '교육', '추진', '결과']);
function similarity(query, sample) {
  const q = bigrams(query);
  if (!q.size) return 0;
  const title = bigrams(sample.title), body = bigrams(sample.headings.join(' ') + ' ' + sample.keywords.join(' '));
  let hitT = 0, hitB = 0, n = 0;
  for (const g of q) { const w = STOP.has(g) ? 0.3 : 1; n += w; if (title.has(g)) hitT += w; else if (body.has(g)) hitB += w; }
  return Math.round(100 * Math.min(1, (hitT + 0.5 * hitB) / n));
}

// ---------------------------------------------------------------- 샘플 서랍
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name.startsWith('~$') || e.name === '샘플목록.md' || e.name === '형식.md') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else if (/\.(hwpx|hwp|pdf|txt|md)$/i.test(e.name)) out.push(p);
  }
  return out;
}
function indexSamples(desk) {
  const root = path.join(desk, '샘플');
  const cacheF = path.join(require('./home').stateDir(desk), '샘플목록.json');
  const cache = fs.existsSync(cacheF) ? JSON.parse(fs.readFileSync(cacheF, 'utf8')) : {};
  const inbox = require('./inbox');
  const renew = require('./renew');
  const list = [];
  for (const f of walk(root)) {
    const st = fs.statSync(f);
    const key = crypto.createHash('sha1').update(`v2|${path.relative(root, f)}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 16);
    if (cache[key]) { list.push(cache[key]); continue; }
    const rel = path.relative(root, f);
    const folderKind = KIND_OF(rel.split(path.sep)[0] || '');
    let lines = [], err = null;
    try { lines = inbox.textOf(f); } catch (e) { err = e.message; }
    const kind = folderKind || guessKind(lines) || '기타';
    const s = {
      key, file: rel, kind, title: titleOf(lines, kind) || path.basename(f, path.extname(f)),
      year: lines.length ? renew.baseYear(lines) : null, headings: headingsOf(lines),
      keywords: [path.basename(f, path.extname(f))], ext: path.extname(f).toLowerCase(), paras: lines.length, error: err,
    };
    try { s.profile = FP.profile(f); } catch (e) { s.profile = null; }   // 형식 분석은 파일이 바뀔 때만 다시
    cache[key] = s; list.push(s);
  }
  const live = new Set(list.map(s => s.key));
  for (const k of Object.keys(cache)) if (!live.has(k)) delete cache[k];
  fs.mkdirSync(path.dirname(cacheF), { recursive: true });
  fs.writeFileSync(cacheF, JSON.stringify(cache, null, 1));
  // 사람이 보는 목록
  const by = {};
  for (const s of list) (by[s.kind] = by[s.kind] || []).push(s);
  const md = ['# 샘플 목록', '', '새 문서를 만들 때 같은 종류에서 가장 비슷한 샘플을 찾아 참조합니다. 한글 파일(.hwpx/.hwp) 샘플은 바탕으로 삼아 모양을 그대로 씁니다.', ''];
  for (const k of [...Object.keys(BRIEF_KIND), '기타']) {
    if (!by[k]) continue;
    md.push(`## ${k} (${by[k].length})`, '', '| 파일 | 제목 | 해 | 장·절 |', '|---|---|---|---|',
      ...by[k].map(s => `| ${s.file} | ${s.title} | ${s.year || '-'} | ${s.headings.slice(0, 4).join(' / ')}${s.headings.length > 4 ? ' …' : ''} |`), '');
  }
  if (!list.length) md.push('아직 샘플이 없습니다. `샘플/기안문`, `샘플/계획서`, `샘플/지도안`, `샘플/가정통신문`에 전에 쓴 문서를 넣어 두세요.');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, '샘플목록.md'), md.join('\n') + '\n');
  // 종류마다 형식.md: 샘플들의 모양과 짜임을 한 번 분석해 둔다(새 문서를 만들 때 이것만 읽으면 된다)
  for (const k of Object.keys(BRIEF_KIND)) {
    const f = path.join(root, k, '형식.md');
    if (by[k]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, FP.toMarkdown(k, by[k].map(x => ({ ...x, file: path.relative(path.join(root, k), path.join(root, x.file)) })))); }
    else if (fs.existsSync(f)) fs.unlinkSync(f);
  }
  return list;
}
function pick(desk, kind, query, n = 3) {
  const list = indexSamples(desk).filter(s => s.kind === kind);
  return list.map(s => ({ ...s, score: similarity(query, s) }))
    .sort((a, b) => b.score - a.score || (b.ext === '.hwpx') - (a.ext === '.hwpx') || (b.year || 0) - (a.year || 0)).slice(0, n);
}

// ---------------------------------------------------------------- 건 폴더
const casesF = desk => path.join(require('./home').stateDir(desk), '건목록.json');
const loadCases = desk => (fs.existsSync(casesF(desk)) ? JSON.parse(fs.readFileSync(casesF(desk), 'utf8')) : []);
function saveCases(desk, cases) {
  fs.mkdirSync(path.dirname(casesF(desk)), { recursive: true });
  fs.writeFileSync(casesF(desk), JSON.stringify(cases, null, 1));
  const rows = [...cases].sort((a, b) => (a.날짜 < b.날짜 ? 1 : -1));
  fs.writeFileSync(path.join(desk, '문서목록.md'), ['# 문서 목록', '',
    '한 건마다 `문서/` 안에 폴더 하나. 상태: 받음 → 작성 중 → 완료 → 제출', '',
    '| 날짜 | 종류 | 제목 | 상태 | 참고 샘플 | 폴더 |', '|---|---|---|---|---|---|',
    ...rows.map(c => `| ${c.날짜} | ${c.종류} | ${c.제목} | ${c.상태} | ${c.샘플 || '-'} | ${c.폴더} |`), ''].join('\n'));
}
function addCase(desk, c) {
  const cases = loadCases(desk);
  const i = cases.findIndex(x => x.폴더 === c.폴더);
  if (i >= 0) cases[i] = { ...cases[i], ...c }; else cases.push(c);
  saveCases(desk, cases);
}
function caseDir(desk, date, kind, title) {
  let base = `${date}_${kind}_${safe(title) || '제목없음'}`, dir = path.join(desk, '문서', base), k = 2;
  while (fs.existsSync(dir)) dir = path.join(desk, '문서', `${base}_${k++}`);
  return dir;
}

// 새 건: 폴더 + 틀(학교 정보 미리) + 참고 샘플(가장 비슷한 것) + 바탕 사본과 문단 목록
function newCase(desk, kind, title, opt = {}) {
  if (!BRIEF_KIND[kind]) throw new Error(`종류는 ${Object.keys(BRIEF_KIND).join(' | ')} 가운데 하나`);
  const { skeleton } = require('./brief-check');
  const date = opt.date;
  const dir = caseDir(desk, date, kind, title);
  fs.mkdirSync(dir, { recursive: true });
  // 틀
  let brief = skeleton(BRIEF_KIND[kind], title);
  const info = opt.info || {};
  const fill = (key, val) => { if (val) brief = brief.replace(new RegExp(`(## ${key}\\n<!--[^\\n]*-->\\n)\\n`), `$1${val} (학교정보)\n\n`); };
  fill('기관', info.학교);
  fill('발신', info.학교 ? `${info.학교}장` : '');
  fill('부서', info['담당 부서']);
  fill('수업자', info.담당자);
  fs.writeFileSync(path.join(dir, '틀.md'), brief);
  // 참고 샘플
  const cand = opt.sample ? [{ file: opt.sample, title: '(선생님이 고름)', score: 100, ext: path.extname(opt.sample).toLowerCase(), headings: [], year: null, kind }] : pick(desk, kind, `${title} ${opt.query || ''}`);
  let best = cand[0] && cand[0].score >= (opt.min || 25) ? cand[0] : null, shapeOnly = false;
  if (!best) {
    // 주제는 달라도 학교 양식(빈칸 ○, '양식' 이름)이나, 모양이 중요한 지도안·가정통신문의 한글 샘플은 모양 바탕으로 쓴다
    const hw = cand.filter(s => ['.hwpx', '.hwp'].includes(s.ext));
    const form = hw.find(s => /양식|서식/.test(s.file) || (String(s.title).match(/○/g) || []).length >= 1) || (['지도안', '가정통신문'].includes(kind) ? hw[0] : null);
    if (form) { best = form; shapeOnly = true; }
  }
  const md = [`# 참고 샘플: ${title}`, ''];
  if (!cand.length) md.push(`샘플/${kind}에 샘플이 없습니다. 새로 짭니다(make-doc.js${kind === '지도안' ? ' 또는 등록 양식' : ''}).`);
  else {
    md.push('| 순위 | 샘플 | 제목 | 비슷한 정도 | 해 |', '|---|---|---|---|---|', ...cand.map((s, i) => `| ${i + 1} | 샘플/${s.file} | ${s.title} | ${s.score} | ${s.year || '-'} |`), '');
    if (best && shapeOnly) md.push(`**모양 바탕: 샘플/${best.file}** — 주제가 비슷한 샘플은 없어(25 미만) 학교 양식의 모양만 따른다. 샘플 글은 모두 새 내용으로 바꾼다.`, '');
    else if (best) {
      md.push(`**고른 샘플: 샘플/${best.file}** (비슷한 정도 ${best.score})`, '');
      if (best.headings && best.headings.length) md.push('샘플의 장·절 차례(새 문서도 이 차례를 따른다):', ...best.headings.map(h => `- ${h}`), '');
    } else md.push('충분히 비슷한 샘플이 없습니다(25 미만). 샘플의 짜임만 참고하거나 새로 짭니다. 선생님께 어느 샘플을 쓸지 보기로 물을 수 있습니다.', '');
  }
  // 형식.md의 공통 부분을 함께 적어 둔다
  const formF = path.join(desk, '샘플', kind, '형식.md');
  if (fs.existsSync(formF)) {
    const f = fs.readFileSync(formF, 'utf8');
    const common = f.slice(f.indexOf('## 공통'), f.indexOf('## 샘플별')).replace(/^## 공통.*$/m, `## 학교 형식 (샘플/${kind}/형식.md의 공통)`).trim();
    md.push(common, '', '이 형식(번호 차례, 날짜 표기, 두문·결문 차례, 늘 쓰는 문구)을 그대로 따른다.', '');
  }
  // 바탕: 한글 샘플이면 사본(.hwpx)과 문단 목록
  let base = null;
  if (best && ['.hwpx', '.hwp'].includes(best.ext)) {
    const src = path.isAbsolute(best.file) ? best.file : path.join(desk, '샘플', best.file);
    const dst = path.join(dir, `바탕_${path.basename(src, best.ext)}.hwpx`);
    try {
      if (best.ext === '.hwp') {
        const { spawnSync } = require('child_process');
        const py = opt.python && opt.python('hwpx');
        if (!py || spawnSync(py, [path.join(__dirname, 'hwp2hwpx.py'), src, dst]).status !== 0) throw new Error('.hwp 변환 실패');
      } else fs.copyFileSync(src, dst);
      const { dump } = require('./rewrite');
      fs.writeFileSync(path.join(dir, '바탕_문단.txt'), dump(dst));
      base = path.basename(dst);
      if (shapeOnly) md.push('## 만드는 길: 양식 모양에 새 내용 채우기', '',
        `1. 틀을 채운다(빈 곳만 묻기). 2. \`바탕_문단.txt\`로 칸과 문단을 보고 양식 이해 점수 관문을 넘긴다(SKILL.md). 3. 모든 칸·문단을 새 내용으로 \`변경.txt\`에 적고 \`rewrite.js apply ${base} 변경.txt <제목>.hwpx\`.`,
        '샘플에 남은 글(옛 주제, 사실)은 하나도 남기지 않는다.', '');
      else md.push('## 만드는 길: 샘플 바탕 바꿔 쓰기 (추천)', '',
        `1. 틀을 채운다(빈 곳만 묻기). 2. \`바탕_문단.txt\`를 보고 바꿀 문단만 \`변경.txt\`에 적는다(\`@n ~ 옛 => 새\` 부분 바꾸기, \`@n 새 글\`, \`@n+\`, \`(삭제)\`).`,
        `3. 샘플의 해가 다르면 먼저 \`renew.js ${base} .\`로 날짜·연도를 맞춘다. 4. \`rewrite.js apply ${base} 변경.txt <제목>.hwpx\` → \`diff.js\`로 전후목록.md.`,
        '샘플의 사실(학생 수, 예산, 이름, 날짜)은 그대로 남기지 않는다: 틀의 값이나 ○로 바꾼다. 샘플의 문장은 새 내용에 맞게 다시 쓴다.', '');
    } catch (e) { md.push(`바탕 사본을 만들지 못함(${e.message}). 짜임만 참고한다.`, ''); }
  }
  if (!base) md.push('## 만드는 길: 새로 짜기', '', `틀을 채운 뒤 내용 md를 쓰고 make-doc.js로 만든다${kind === '지도안' ? '(지도안은 등록 양식·lesson-plan.js)' : ''}. 위 샘플의 장·절 차례와 표 짜임을 따른다.`, '');
  fs.writeFileSync(path.join(dir, '참고샘플.md'), md.join('\n') + '\n');
  const rel = path.relative(desk, dir);
  addCase(desk, { 날짜: date, 종류: kind, 제목: title, 상태: '작성 중', 샘플: best ? `샘플/${best.file}${shapeOnly ? ' (모양)' : ''}` : '', 바탕: base, 폴더: rel });
  return { dir, rel, best, cand, base, shapeOnly };
}
function setStatus(desk, what, status) {
  const cases = loadCases(desk);
  const hit = cases.filter(c => c.제목.includes(what) || c.폴더.includes(what));
  hit.forEach(c => { c.상태 = status; });
  saveCases(desk, cases);
  return hit;
}

module.exports = { indexSamples, pick, newCase, addCase, setStatus, loadCases, caseDir, KIND_OF, guessKind, similarity, BRIEF_KIND };
