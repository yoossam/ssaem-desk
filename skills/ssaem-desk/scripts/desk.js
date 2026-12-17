#!/usr/bin/env node
// 작업함: 선생님이 정한 폴더의 '넣는곳'에 파일을 넣으면, 새 파일만 찾아 종류를 알아보고 첫 단계를 해 둔다 (Node 18+).
//
//   node desk.js init <작업함 폴더>                 폴더 만들기(넣는곳·문서·샘플/<종류>·학교정보.md) + 이 폴더를 기억
//   node desk.js init --desktop [이름]              바탕화면에 '쌤데스크' 만들기(윈도 OneDrive 바탕 화면도 찾음)
//   node desk.js ensure [--quiet]                   작업함이 없을 때만 바탕화면에 만든다(설치·세션 시작 때). 있으면 그대로 둔다
//   node desk.js ensure --off | --on                자동 만들기 끄기·켜기(끄면 init으로 직접 만든다)
//   node desk.js scan [작업함 폴더] [--today 2027. 3. 12.] [--quiet]
//                                                   새 파일 확인 → 문서/<날짜>_<종류>_<제목>/에 첫 단계 결과, 오늘_확인.md, 할일.md
//   node desk.js done "<할 일 일부>" [작업함]     끝낸 할 일 지우기
//   node desk.js samples [작업함]                   샘플 서랍 다시 읽기 → 샘플/샘플목록.md
//   node desk.js new <기안문|계획서|지도안|가정통신문> "<제목>" [찾을 말…] [--sample <샘플 경로>]
//                                                   새 건 폴더 + 틀(학교 정보) + 가장 비슷한 샘플(한글이면 바탕 사본·문단 목록)
//   node desk.js new 사업 "<제목>"                 공문 없이 시작하는 사업: 단계 폴더(1_공문~5_결과, 사진) + 진행.md (case.js)
//   node desk.js status "<제목 일부>" <작성 중|완료|제출>   건 상태 바꾸기 → 문서목록.md
//   node desk.js where                              기억한 작업함 폴더
//
// 작업함 모양:
//   <작업함>/넣는곳/      받은 공문, 작년 문서, 양식, PDF 붙임, 메모(.txt)를 넣는 곳 (원본은 건드리지 않는다)
//                         이름을 '모으는 함'으로 바꿔 써도 된다. 그때는 맨 위에 놓은 파일만 새 파일로 본다(하위 폴더는 모아 둔 자료)
//   <작업함>/문서/        한 건마다 <날짜>_<종류>_<제목>/ 폴더(받은 파일도, 새로 만든 문서도). 문서목록.md에 모은다
//   <작업함>/샘플/<종류>/ 전에 쓴 좋은 문서(기안문·계획서·지도안·가정통신문). 새 문서를 만들 때 가장 비슷한 것을 참조
//   <작업함>/학교정보.md  학교 이름·교장·부서·주소·학급 수 등. 틀에 미리 채운다(모르는 칸은 비워 둠)
//   <작업함>/오늘_확인.md 마지막 확인에서 찾은 새 파일과 다음 단계
//   <작업함>/할일.md      받은 공문들의 할 일을 기한 차례로 모은 목록(지난 것 표시)
//   <작업함>/.쌤데스크/     확인한 파일 목록(다시 보지 않으려고)
//
// 알아보는 종류와 첫 단계:
//   받은 공문(수신·제목이 있고 보낸 곳이 우리 학교가 아님) → inbox.js: 할 일 표 + 회신·계획서·통신문 틀
//   작년 문서(.hwpx/.hwp, 기준 해가 올해 만들 학년도보다 앞)  → renew.js: 새해 맞춤 초안 + 점검표 (.hwp는 사본 .hwpx를 건 폴더에)
//   그 밖의 PDF                                               → pdf-read.py: 내용 md 초벌
//   그 밖의 한글 파일                                         → 양식·참고 문서(Claude가 열어 보고 양식이면 양식 이해 점수 관문)
//   메모(.txt/.md)                                            → 메모(틀의 재료)
//   그 밖(그림·엑셀 등)                                       → 참고
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const H = require('./home');
const CONF = H.CONF;
const WD = '일월화수목금토';
const SUB = { in: '넣는곳', out: '문서', samples: '샘플', state: H.STATE };
const COLLECT = '모으는 함';
// 받는 폴더: '모으는 함'이 있으면 그것, 없으면 '넣는곳'. 둘 다 없으면 null
const inboxName = dir => [COLLECT, SUB.in].find(n => { const st = fs.statSync(path.join(dir, n), { throwIfNoEntry: false }); return st && st.isDirectory(); }) || null;
const S = require('./samples');
const SCH = require('./schedule');

const loadConf = () => { try { return JSON.parse(fs.readFileSync(CONF, 'utf8')); } catch { return {}; } };
const saveConf = c => { fs.mkdirSync(path.dirname(CONF), { recursive: true }); fs.writeFileSync(CONF, JSON.stringify(c, null, 1)); };
const ymd = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
const fmtD = d => `${d.getUTCFullYear()}. ${d.getUTCMonth() + 1}. ${d.getUTCDate()}.(${WD[d.getUTCDay()]})`;
function parseToday(s) {
  if (!s) { const n = new Date(); return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())); }
  const m = s.match(/(20\d\d)\D+(\d{1,2})\D+(\d{1,2})/); if (!m) throw new Error(`--today를 읽지 못함: ${s}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}
// 올해 만들 학년도: 3~10월은 지금 학년도, 11~2월은 다음 학년도(계획을 미리 세우는 때)
function targetYear(today) {
  const y = today.getUTCFullYear(), m = today.getUTCMonth() + 1;
  const school = m >= 3 ? y : y - 1;
  return m >= 11 || m <= 2 ? school + 1 : school;
}

const SCHOOL_TPL = `# 학교 정보

쌤데스크가 틀을 미리 채울 때 쓴다. 아는 것만 적고, 모르는 칸은 비워 둔다(비운 칸은 문서에 ○로 남는다).
학생 개인정보(이름, 연락처)는 적지 않는다.

학교:
교장:
교감:
주소:
전화:
누리집:
교육지원청:
학급 수:
학생 수:
담당 부서:
담당자:
`;

// 바탕화면 폴더: 윈도는 OneDrive로 옮겨졌을 수 있어(…\\OneDrive\\바탕 화면) 운영체제에 묻는다
function desktopDir() {
  const os = require('os');
  if (process.platform === 'win32') {
    const r = spawnSync('powershell', ['-NoProfile', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath('Desktop')"], { encoding: 'utf8' });
    const p = (r.stdout || '').trim();
    if (r.status === 0 && p && fs.existsSync(p)) return p;
    for (const c of [path.join(os.homedir(), 'OneDrive', '바탕 화면'), path.join(os.homedir(), 'OneDrive', 'Desktop'), path.join(os.homedir(), 'Desktop')]) if (fs.existsSync(c)) return c;
  } else {
    const r = spawnSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8' });
    const p = (r.stdout || '').trim();
    if (r.status === 0 && p && p !== os.homedir() && fs.existsSync(p)) return p;
    for (const c of [path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), '바탕화면')]) if (fs.existsSync(c)) return c;
  }
  return path.join(os.homedir(), 'Desktop');
}
function init(dir) {
  dir = path.resolve(dir);
  fs.mkdirSync(H.stateDir(dir), { recursive: true });   // 옛 이름으로 쓰던 작업함이면 그대로
  for (const s of [inboxName(dir) || SUB.in, SUB.out, ...Object.keys(S.BRIEF_KIND).map(k => path.join(SUB.samples, k))]) fs.mkdirSync(path.join(dir, s), { recursive: true });
  const info = path.join(dir, '학교정보.md');
  if (!fs.existsSync(info)) fs.writeFileSync(info, SCHOOL_TPL);
  const readme = path.join(dir, '읽어주세요.md');
  if (!fs.existsSync(readme)) fs.writeFileSync(readme, [
    '# 쌤데스크 작업함', '',
    '1. 받은 공문, 작년 문서, 학교 양식, PDF 붙임, 메모를 `넣는곳` 폴더에 넣습니다.',
    '2. Claude에게 "작업함 확인해 줘"라고 합니다.',
    '3. 새 파일마다 `문서/<날짜>_<종류>_<이름>/` 건 폴더가 생기고, 무엇을 할지 `오늘_확인.md`에 정리됩니다. 받은 공문의 기한은 `할일.md`에 모입니다.',
    '4. 새로 만드는 문서도 한 건마다 `문서/` 안에 폴더 하나로 관리되고, 모든 건은 `문서목록.md`에 모입니다. 넣은 원본은 고치지 않습니다.',
    '5. `샘플/기안문`, `샘플/계획서`, `샘플/지도안`, `샘플/가정통신문`에 전에 쓴 좋은 문서를 넣어 두면, 새 문서를 만들 때 가장 비슷한 샘플을 찾아 그 모양과 짜임을 따릅니다.', '',
    '`학교정보.md`에 학교 이름 등을 한 번 적어 두면 틀에 미리 채워집니다.', ''].join('\n'));
  const c = loadConf(); c.desk = dir; saveConf(c);
  return dir;
}

// 작업함이 없을 때만 바탕화면에 만든다. 이미 정한 작업함은 건드리지 않고, 자동 만들기를 껐거나
// 클라우드 세션(선생님 컴퓨터가 아닌 곳)에서는 만들지 않는다.
function ensure() {
  const c = loadConf();
  if (c.desk && fs.existsSync(c.desk)) return { made: false, dir: c.desk, why: '있음' };
  if (c.desk) return { made: false, dir: c.desk, why: '없어짐' };            // 선생님이 지웠을 수 있으니 다시 만들지 않는다
  if (c.autoDesk === false) return { made: false, why: '꺼짐' };
  if (process.env.CLAUDE_CODE_REMOTE === 'true' || process.env.SSAEM_DESK_NO_AUTO) return { made: false, why: '클라우드' };
  return { made: true, dir: init(path.join(desktopDir(), '쌤데스크')) };
}
const setAuto = on => { const c = loadConf(); c.autoDesk = on; saveConf(c); };

function schoolInfo(dir) {
  const f = path.join(dir, '학교정보.md');
  if (!fs.existsSync(f)) return {};
  const out = {};
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) { const m = l.match(/^([^#:\n]{1,12}):\s*(.+)$/); if (m && m[2].trim()) out[m[1].trim()] = m[2].trim(); }
  return out;
}

const fileKey = f => { const st = fs.statSync(f); return crypto.createHash('sha1').update(`${path.basename(f)}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 16); };
function walk(dir, deep = true) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name.startsWith('~$')) continue;          // 숨김, 한글·오피스 임시 파일
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (deep) out.push(...walk(p)); }
    else if (deep || fs.statSync(p, { throwIfNoEntry: false })?.isFile()) out.push(p);      // 폴더로 가는 바로가기(링크)도 폴더로 본다
  }
  return out;
}
// 같은 폴더를 보는 감시 프로그램(쌤보드 tools/desk-watch)이 있으면, 여기서 처리한 파일을 그 목록에도 적어 두 번 처리하지 않게 한다.
// 열쇠는 그 프로그램이 쓰는 것과 같아야 한다: [이름, inode, 만든 시각, 크기, 고친 시각]
function tellWatcher(dir, done) {
  const f = path.join(H.stateDir(dir), '감시목록.json');
  if (!done.length || !fs.existsSync(f)) return;
  try {
    const seen = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const { file, to } of done) {
      const st = fs.lstatSync(file);
      seen[JSON.stringify([path.basename(file).normalize(), st.ino, st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs, st.size, st.mtimeMs])] = to;
    }
    fs.writeFileSync(f + '.새', JSON.stringify(seen, null, 2)); fs.renameSync(f + '.새', f);
  } catch (e) { console.error(`감시목록에 적지 못함: ${e.message}`); }
}
const { python } = require('./py');
const quietly = fn => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };

// 엑셀 양식: 칸 정리(엑셀칸.md)와 채우기 초안(엑셀값.txt)을 dir에 둔다. 제출 이름은 양식 이름 뒤에 학교 이름
function excelFirst(file, dir, ctx, prefix = '') {
  const ext = path.extname(file).toLowerCase(), base = path.basename(file, ext);
  const submit = require('./naming').submitName(path.basename(file), { desk: ctx.dir }).name;
  if (ext === '.xls') return { 종류: '엑셀(.xls)', 다음: `옛 엑셀 형식이라 읽지 못함: 엑셀에서 열어 '다른 이름으로 저장 → Excel 통합 문서(.xlsx)'로 바꿔 넣어 달라고 한다` };
  fs.mkdirSync(dir, { recursive: true });
  const X = require('./xlsx'), r = X.dump(file);
  const md = path.join(dir, prefix ? `엑셀칸_${base}.md` : '엑셀칸.md');
  const tx = path.join(dir, prefix ? `엑셀값_${base}.txt` : '엑셀값.txt');
  fs.writeFileSync(md, r.md + '\n');
  if (!fs.existsSync(tx)) fs.writeFileSync(tx, r.draft + '\n');
  const n = r.info.sheets.reduce((k, s) => k + s.pairs.length, 0), t = r.info.sheets.reduce((k, s) => k + s.tables.length, 0);
  return { 종류: '엑셀 양식', 제출: submit, 다음: `엑셀 양식(채울 칸 ${n}, 표 ${t}): ${path.basename(md)}를 보고 아는 값(학교정보·계획서·실적)은 채우고 모르는 것만 묻는다 → xlsx.js fill → '${submit}'` };
}
const isAttach = f => /붙\s*임/.test(path.basename(f)) || /\.(xlsx|xlsm|xls)$/i.test(f);
// 같은 확인에서 들어온 공문의 붙임인지: 이름에 '붙임'이 있고 공문이 하나뿐이거나, 공문의 붙임 목록과 이름이 비슷하면
function matchAttach(file, docs) {
  if (!docs.length) return null;
  const core = s => String(s).replace(/\.[a-z0-9]+$/i, '').replace(/붙\s*임\s*\d*\s*[.)]?/g, '').replace(/(제출\s*)?(양식|서식)|\d+\s*부|[\s_\-.()[\]]/g, '');
  const grams = s => { const t = core(s), g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
  const f = grams(path.basename(file));
  let best = null, bs = 0;
  for (const d of docs) for (const b of d.붙임) {
    const g = grams(b); if (!g.size || !f.size) continue;
    const hit = [...f].filter(x => g.has(x)).length / Math.min(f.size, g.size);
    if (hit > bs) { bs = hit; best = d; }
  }
  if (bs >= 0.5) return best;
  return /붙\s*임/.test(path.basename(file)) && docs.length === 1 ? docs[0] : null;
}
function attachTo(file, doc, ctx) {
  const ext = path.extname(file).toLowerCase(), name = path.basename(file);
  const dst = path.join(doc.dir, '1_공문', '붙임');
  fs.mkdirSync(dst, { recursive: true });
  fs.copyFileSync(file, path.join(dst, name));
  const r = { 파일: name, 종류: '붙임', 제목: doc.제목, 할일: [], 결과: path.relative(ctx.dir, doc.dir) };
  const submit = require('./naming').submitName(name, { desk: ctx.dir }).name;
  if (['.xlsx', '.xlsm', '.xls'].includes(ext)) {
    const x = excelFirst(file, path.join(doc.dir, '2_기안'), ctx, 'yes');
    r.종류 = `붙임(${x.종류})`; r.다음 = `${x.다음} (2_기안/에 저장)`;
  } else if (['.hwpx', '.hwp'].includes(ext)) {
    r.종류 = '붙임(한글 양식·자료)'; r.다음 = `양식이면 양식 이해 점수 관문 뒤 칸 채우기 → 2_기안/'${submit}'`;
  } else if (ext === '.pdf') { r.종류 = '붙임(PDF)'; r.다음 = '읽고 필요한 것을 정리(PDF에서.md)'; }
  else r.다음 = '공문 붙임으로 보관';
  return r;
}

// 파일 하나: 종류를 알아보고 첫 단계
function handle(file, outDir, ctx) {
  const ext = path.extname(file).toLowerCase();
  const name = path.basename(file);
  const r = { 파일: name, 종류: '참고', 다음: '', 할일: [], 결과: path.relative(ctx.dir, outDir) };
  const inbox = require('./inbox');
  // 1) 글을 뽑아 받은 공문인지 본다
  let lines = null;
  if (['.pdf', '.hwpx', '.hwp', '.txt', '.md'].includes(ext)) {
    try { lines = inbox.textOf(file); } catch (e) { r.오류 = e.message; }
  }
  const school = ctx.info.학교 || '';
  if (lines) {
    const doc = inbox.read(lines);
    const mine = school && (doc.기관 || '').replace(/\s/g, '').includes(school.replace(/\s/g, ''));
    const internal = /내부\s*결재/.test(doc.수신 || '');
    if (doc.수신 && doc.제목 && !mine && !internal) {
      fs.mkdirSync(outDir, { recursive: true });
      const res = inbox.run(file, outDir, { today: ctx.todayStr, school });
      r.종류 = '받은 공문';
      r.제목 = res.doc.제목;
      r._doc = res.doc; r._ts = res.ts;
      r.할일 = res.ts.map(t => ({ 할일: t.할일, 기한: t.기한 ? ymd(t.기한) : null, 만들문서: t.만들문서, 공문: res.doc.제목, 결과: r.결과 }));
      r.다음 = `할 일 표를 보이고 만들 문서를 고르게 한다(틀: ${res.made.filter(m => m.startsWith('틀_')).join(', ') || '없음'})`;
      return r;
    }
  }
  if (['.xlsx', '.xlsm', '.xls'].includes(ext)) {
    const x = excelFirst(file, outDir, ctx);
    r.종류 = x.종류; r.제목 = path.basename(file, ext); r.다음 = x.다음;
    if (fs.existsSync(outDir)) fs.copyFileSync(file, path.join(outDir, name));     // 원본은 넣는곳에, 사본을 건 폴더에
    return r;
  }
  // 2) 한글 파일: 작년 문서인지 본다
  if (ext === '.hwpx' || ext === '.hwp') {
    let hwpx = file;
    if (ext === '.hwp') {
      const py = python('hwpx');
      if (!py) { r.종류 = '한글(.hwp)'; r.다음 = '.hwp를 읽을 도구가 없음: setup-renderer.js로 준비하거나 한글에서 .hwpx로 저장'; return r; }
      fs.mkdirSync(outDir, { recursive: true });
      hwpx = path.join(outDir, path.basename(file, ext) + '_사본.hwpx');
      if (spawnSync(py, [path.join(__dirname, 'hwp2hwpx.py'), file, hwpx], { encoding: 'utf8' }).status !== 0) { r.종류 = '한글(.hwp)'; r.다음 = '.hwp 변환 실패: 한글에서 .hwpx로 저장해 넣어 달라고 한다'; return r; }
    }
    const renew = require('./renew');
    const texts = lines || inbox.textOf(hwpx);
    const base = renew.baseYear(texts);
    if (base && base < ctx.target) {
      fs.mkdirSync(outDir, { recursive: true });
      const res = quietly(() => renew.run(hwpx, outDir, { to: ctx.target }));
      r.종류 = `작년 문서(${base} → ${ctx.target})`;
      const ask = res.flags.filter(f => ['쉬는 날', '없는 날'].includes(f.kind)).length + res.facts.length;
      r.다음 = `새해_점검.md의 확인할 것 ${ask}곳을 묻고 새해_변경.txt로 apply (원본: ${ext === '.hwp' ? path.basename(hwpx) : '넣는곳의 파일'})`;
      return r;
    }
    r.종류 = '한글 문서(양식·참고)';
    r.다음 = '열어 보고 빈 칸이 많은 양식이면 양식 이해 점수 관문(analyze-form.js), 아니면 무엇을 할지 묻는다';
    return r;
  }
  if (ext === '.pdf') {
    const py = python('pdfplumber');
    if (py) {
      fs.mkdirSync(outDir, { recursive: true });
      const p = spawnSync(py, [path.join(__dirname, 'pdf-read.py'), file, outDir], { encoding: 'utf8' });
      r.종류 = 'PDF 붙임';
      r.다음 = p.status === 0 ? 'PDF읽기.md를 보고 무엇으로 만들지 묻는다(PDF에서.md)' : 'PDF 읽기 실패: 쪽을 보고 읽는다';
    } else { r.종류 = 'PDF 붙임'; r.다음 = 'PDF 읽기 도구가 없음: Claude가 쪽을 보고 읽는다(setup-renderer.js로 준비 가능)'; }
    return r;
  }
  if (ext === '.txt' || ext === '.md') { r.종류 = '메모'; r.다음 = '무슨 문서의 메모인지 보고 틀을 채운다'; return r; }
  r.다음 = '참고 자료로 두고, 필요하면 Claude가 열어 본다';
  return r;
}

function scan(dir, opt = {}) {
  dir = path.resolve(dir || loadConf().desk || '');
  const inbox = dir && inboxName(dir);
  if (!inbox) throw new Error(`작업함을 찾지 못함: ${dir || '(없음)'} — 'node desk.js init <폴더>'로 먼저 만든다`);
  const today = parseToday(opt.today);
  const ctx = { dir, today, todayStr: fmtD(today), target: targetYear(today), info: schoolInfo(dir) };
  const stateF = path.join(H.stateDir(dir), '확인목록.json');
  const state = fs.existsSync(stateF) ? JSON.parse(fs.readFileSync(stateF, 'utf8')) : { files: {}, tasks: [] };
  const found = [], done = [];
  const scanDocs = [];   // 이번 확인에서 받은 공문(붙임을 그 건 폴더로)
  const files = walk(path.join(dir, inbox), inbox !== COLLECT).sort((a, b) => isAttach(a) - isAttach(b));
  for (const f of files) {
    const key = fileKey(f);
    if (state.files[key]) continue;
    if (isAttach(f)) {
      const doc = matchAttach(f, scanDocs);
      if (doc) {
        let ra;
        try { ra = attachTo(f, doc, ctx); } catch (e) { ra = { 파일: path.basename(f), 종류: '붙임(읽기 실패)', 다음: e.message, 할일: [], 결과: path.relative(dir, doc.dir) }; }
        state.files[key] = { 파일: path.relative(dir, f), 확인: ymd(today), 종류: ra.종류, 결과: ra.결과 };
        found.push(ra); if (ra.결과) done.push({ file: f, to: ra.결과 });
        continue;
      }
    }
    const base = path.basename(f, path.extname(f));
    const outDir = S.caseDir(dir, ymd(today), '받음', base);
    let r;
    try { r = handle(f, outDir, ctx); } catch (e) { r = { 파일: path.basename(f), 종류: '읽기 실패', 다음: e.message, 할일: [], 결과: '' }; }
    if (fs.existsSync(outDir)) {
      // 받은 파일도 한 건: 폴더 이름에 종류를, 목록에 상태 '받음'
      const label = r.종류.replace(/\(.*$/, '').replace(/\s/g, '');
      const named = S.caseDir(dir, ymd(today), label, r.제목 || base);
      fs.renameSync(outDir, named);
      if (r.종류 === '받은 공문') {
        // 공문 한 건 = 단계 폴더 하나: 1_공문(사본·요점) 2_기안(회신 틀) 3_계획(계획 틀) 4_안내(통신문 틀) 5_결과 사진
        const C = require('./case');
        C.start(named);
        const mv = (n, to) => { const a = path.join(named, n); if (fs.existsSync(a)) fs.renameSync(a, path.join(named, to, n)); };
        for (const n of fs.readdirSync(named)) if (/^공문요점|_사본\.hwpx$|^PDF읽기/.test(n)) mv(n, '1_공문');
        mv('틀_회신.md', '2_기안'); mv('틀_계획.md', '3_계획'); mv('틀_통신문.md', '4_안내');
        fs.copyFileSync(f, path.join(named, '1_공문', path.basename(f)));   // 원본은 넣는곳에 그대로, 사본을 건 폴더에
        C.status(named);
        r.다음 = `${r.다음} → 건 폴더의 단계 폴더(1_공문~5_결과, 사진)와 진행.md`;
        // 공문의 날짜(제출·기안·운영·행사·보고)를 일정에 더한다
        scanDocs.push({ dir: named, 제목: r.제목, 붙임: (r._doc && r._doc.붙임) || [] });
        try { r.일정 = SCH.addDoc(dir, r._doc, r._ts, { today: ymd(today), case: path.relative(dir, named) }); } catch (e) { r.일정오류 = e.message; }
      }
      r.결과 = path.relative(dir, named);
      r.할일.forEach(t => { t.결과 = r.결과; });
      S.addCase(dir, { 날짜: ymd(today), 종류: r.종류, 제목: r.제목 || path.basename(f), 상태: '받음', 샘플: '', 폴더: r.결과, 원본: path.relative(dir, f) });
    }
    state.files[key] = { 파일: path.relative(dir, f), 확인: ymd(today), 종류: r.종류, 결과: r.결과 };
    // 같은 공문을 두 번 넣었으면(PDF와 한글 등) 할 일은 한 번만
    const same = state.tasks.some(t => r.할일.length && t.공문 === r.할일[0].공문);
    if (same) r.다음 = `같은 공문이 이미 작업함에 있음(할 일은 한 번만 셈). ${r.다음}`;
    else state.tasks.push(...r.할일);
    found.push(r); if (r.결과 && fs.existsSync(path.join(dir, r.결과))) done.push({ file: f, to: r.결과 });   // 건 폴더가 생긴 것만(메모는 폴더가 없다)
  }
  fs.mkdirSync(H.stateDir(dir), { recursive: true });
  fs.writeFileSync(stateF, JSON.stringify(state, null, 1));
  tellWatcher(dir, done);
  found.forEach(r => { delete r._doc; delete r._ts; });
  // 일정.md·쌤데스크일정.ics, 캘린더에 넣을 일정
  let cal = { ops: [] };
  try { SCH.views(dir, { today: ymd(today) }); cal = SCH.calPlan(dir, { today: ymd(today) }); } catch (e) { /* 일정 없음 */ }

  // 오늘_확인.md
  const L = [`# 작업함 확인: ${fmtD(today)}`, '', `- 작업함: ${dir}`, `- 올해 만들 학년도: ${ctx.target}학년도`,
    `- 학교 정보: ${ctx.info.학교 ? ctx.info.학교 : '없음(학교정보.md를 채우면 틀에 미리 들어감)'}`, ''];
  if (!found.length) L.push('새 파일이 없습니다.');
  else {
    L.push(`## 새 파일 ${found.length}개`, '', '| 파일 | 종류 | 다음 단계 | 결과 폴더 |', '|---|---|---|---|',
      ...found.map(r => `| ${r.파일} | ${r.종류}${r.제목 ? `: ${r.제목}` : ''} | ${r.다음}${r.오류 ? ` (${r.오류})` : ''} | ${r.결과 || '-'} |`), '');
  }
  fs.writeFileSync(path.join(dir, '오늘_확인.md'), L.join('\n') + '\n');

  // 할일.md: 모든 받은 공문의 할 일, 기한 차례
  const dd = d => { if (!d) return ''; const n = Math.round((new Date(d + 'T00:00:00Z') - today) / 864e5); return n > 0 ? `D-${n}` : n === 0 ? '오늘' : `지남(${-n}일)`; };
  const tasks = state.tasks.filter(t => !t.끝).sort((a, b) => (a.기한 || '9999') < (b.기한 || '9999') ? -1 : 1);
  fs.writeFileSync(path.join(dir, '할일.md'), [`# 할 일 (받은 공문에서, ${fmtD(today)} 기준)`, '',
    '| 기한 | 남은 날 | 할 일 | 만들 문서 | 공문 | 결과 폴더 |', '|---|---|---|---|---|---|',
    ...tasks.map(t => `| ${t.기한 ? t.기한.replace(/-0?/g, '. ').replace(/$/, '.') : '-'} | ${dd(t.기한)} | ${t.할일} | ${t.만들문서.join(', ')} | ${t.공문 || ''} | ${t.결과} |`),
    '', `끝낸 할 일은 "○○ 끝났어"라고 하면 지웁니다(node desk.js done "<할 일>").`, ''].join('\n'));
  return { dir, found, tasks, today, ctx, cal };
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const take = k => { const i = a.indexOf(k); if (i < 0) return undefined; const v = a[i + 1]; a.splice(i, 2); return v; };
  const today = take('--today'), quiet = a.includes('--quiet'), sampleArg = take('--sample'), deskArg = take('--desk');
  const pos = a.filter(x => !x.startsWith('--'));
  try {
    if (pos[0] === 'init' && (pos[1] || a.includes('--desktop'))) {
      const d = init(a.includes('--desktop') ? path.join(desktopDir(), pos[1] || '쌤데스크') : pos[1]);
      console.log(`작업함을 만들었습니다: ${d}\n  ${inboxName(d)}/ 에 파일을 넣고 "작업함 확인해 줘"라고 하세요. 학교정보.md를 채우면 틀에 미리 들어갑니다.`);
    } else if (pos[0] === 'ensure') {
      if (a.includes('--off') || a.includes('--on')) { setAuto(a.includes('--on')); console.log(`작업함 자동 만들기: ${a.includes('--on') ? '켬' : '끔'}`); }
      else {
        const r = ensure();
        if (r.made) console.log(`쌤데스크 작업함을 바탕화면에 만들었습니다: ${r.dir}\n  넣는곳/ 에 파일을 넣고 "작업함 확인해 줘"라고 하세요. 학교정보.md를 채우면 틀에 미리 들어갑니다.`);
        else if (!quiet) console.log({ 있음: `작업함: ${r.dir} (이미 있음)`, 없어짐: `기억한 작업함이 없어졌습니다: ${r.dir} — 다시 만들려면 node desk.js init "${r.dir}"`, 꺼짐: '작업함 자동 만들기가 꺼져 있습니다(켜기: node desk.js ensure --on)', 클라우드: '클라우드 세션이라 바탕화면 작업함을 만들지 않았습니다' }[r.why]);
      }
    } else if (pos[0] === 'scan') {
      const want = path.resolve(pos[1] || loadConf().desk || '.');
      if (quiet && !inboxName(want)) process.exit(0);   // 세션 시작 훅: 작업함이 없으면 조용히
      const r = scan(pos[1], { today });
      if (quiet && !r.found.length) process.exit(0);
      console.log(`작업함 확인 (${fmtD(r.today)}): 새 파일 ${r.found.length}개`);
      for (const f of r.found) console.log(`  - ${f.파일}: ${f.종류}${f.제목 ? ` — ${f.제목}` : ''}\n      → ${f.다음}`);
      const left = t => (new Date(t.기한 + 'T00:00:00Z') - r.today) / 864e5;
      const soon = r.tasks.filter(t => t.기한 && left(t) >= 0 && left(t) <= 7), past = r.tasks.filter(t => t.기한 && left(t) < 0);
      if (soon.length) console.log(`  기한 7일 안: ${soon.map(t => `${t.할일}(${t.기한})`).join(', ')}`);
      if (past.length) console.log(`  기한 지난 할 일 ${past.length}개: ${past.map(t => t.할일).join(', ')} (끝났으면 done으로 지움)`);
      const newEv = r.found.reduce((n, f) => n + (f.일정 ? f.일정.added.length + f.일정.changed.length : 0), 0);
      if (newEv) console.log(`  일정 ${newEv}개 더함·고침(제출·기안 올릴 날·운영·행사·보고) → ${path.join(r.dir, '일정.md')}`);
      if (r.cal.ops.length) console.log(`  캘린더에 넣을·고칠 일정 ${r.cal.ops.length}개: node schedule.js cal-plan (references/일정.md)`);
      console.log(`  → ${path.join(r.dir, '오늘_확인.md')}, ${path.join(r.dir, '할일.md')}`);
    } else if (pos[0] === 'done' && pos[1]) {
      const hit = done(pos[2], pos[1]);
      try { const ev = SCH.done(path.resolve(pos[2] || loadConf().desk || ''), pos[1]); SCH.views(path.resolve(pos[2] || loadConf().desk || ''), { today }); if (ev.length) console.log(`일정도 끝냄: ${ev.map(x => `[${x.kind}] ${x.what}`).join(', ')}`); } catch (e) { /* 일정 없음 */ }
      console.log(hit.length ? `끝냄: ${hit.map(t => t.할일).join(', ')} (다음 확인 때 할일.md에서 빠짐)` : `'${pos[1]}'에 맞는 할 일이 없음`);
    } else if (pos[0] === 'samples') {
      const d = path.resolve(pos[1] || loadConf().desk || '');
      const list = S.indexSamples(d);
      const by = list.reduce((m, x) => ((m[x.kind] = (m[x.kind] || 0) + 1), m), {});
      console.log(`샘플 ${list.length}개: ${Object.entries(by).map(([k, n]) => `${k} ${n}`).join(', ') || '없음'} → ${path.join(d, SUB.samples, '샘플목록.md')}`);
    } else if (pos[0] === 'new' && /^(사업|행사|건)$/.test(pos[1]) && pos[2]) {
      // 받은 공문 없이 시작하는 사업(학교 자체 행사 등): 단계 폴더만 만든다
      const d = path.resolve(deskArg || loadConf().desk || '');
      const dirN = S.caseDir(d, ymd(parseToday(today)), '사업', pos[2]);
      require('./case').start(dirN);
      S.addCase(d, { 날짜: ymd(parseToday(today)), 종류: '사업', 제목: pos[2], 상태: '작성 중', 샘플: '', 폴더: path.relative(d, dirN) });
      console.log(`새 사업: ${path.relative(d, dirN)}\n  1_공문 2_기안 3_계획 4_안내 5_결과 사진 + 진행.md`);
    } else if (pos[0] === 'new' && pos[1] && pos[2]) {
      const d = path.resolve(deskArg || loadConf().desk || '');
      const kind = S.KIND_OF(pos[1]) || pos[1];
      const r = S.newCase(d, kind, pos[2], { date: ymd(parseToday(today)), info: schoolInfo(d), sample: sampleArg, query: pos.slice(3).join(' '), python });
      console.log(`새 건: ${r.rel}`);
      console.log(r.best ? `  ${r.shapeOnly ? "모양 바탕" : "참고 샘플"}: 샘플/${r.best.file} (비슷한 정도 ${r.best.score})${r.base ? `, 바탕 ${r.base} + 바탕_문단.txt` : ''}` : `  비슷한 샘플 없음${r.cand.length ? `(가장 가까운 것 ${r.cand[0].score})` : ''}: 새로 짠다`);
      console.log(`  → ${path.join(r.dir, '틀.md')}, ${path.join(r.dir, '참고샘플.md')}`);
    } else if (pos[0] === 'status' && pos[1] && pos[2]) {
      const hit = S.setStatus(path.resolve(loadConf().desk || ''), pos[1], pos[2]);
      console.log(hit.length ? `상태 '${pos[2]}': ${hit.map(c => c.제목).join(', ')}` : `'${pos[1]}'에 맞는 건이 없음`);
    } else if (pos[0] === 'where') {
      console.log(loadConf().desk || '기억한 작업함이 없습니다. node desk.js init <폴더>');
    } else { console.log(fs.readFileSync(__filename, 'utf8').split("\n").slice(1, 28).join('\n')); process.exitCode = 2; }
  } catch (e) { console.error('오류:', e.message); process.exitCode = 1; }
}
function done(dir, what) {
  dir = path.resolve(dir || loadConf().desk || '');
  const stateF = path.join(H.stateDir(dir), '확인목록.json');
  const state = JSON.parse(fs.readFileSync(stateF, 'utf8'));
  let hit = state.tasks.filter(t => !t.끝 && t.할일.includes(what));
  if (!hit.length) hit = state.tasks.filter(t => !t.끝 && (t.공문 || '').includes(what));      // 공문 제목으로 그 공문의 할 일 모두
  hit.forEach(t => { t.끝 = true; });
  fs.writeFileSync(stateF, JSON.stringify(state, null, 1));
  return hit;
}
module.exports = { inboxName, done, init, ensure, setAuto, scan, handle, targetYear, schoolInfo };
