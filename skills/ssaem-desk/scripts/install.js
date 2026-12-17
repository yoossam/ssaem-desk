#!/usr/bin/env node
// 쌤데스크 설치: Claude Code, Codex, Gemini CLI 어디서나 쓰도록 스킬을 각 에이전트의 스킬 폴더에 넣는다 (Node 18+, 윈도·맥·리눅스).
//
//   node install.js                       이 컴퓨터에 있는 에이전트를 찾아 모두 설치 (없으면 셋 다)
//   node install.js --for claude,codex    고른 에이전트만 (claude | codex | gemini | agents | all)
//   node install.js --no-renderer         쪽 그림·.hwp·PDF 도구(렌더러) 준비를 건너뛴다
//   node install.js --no-desk             바탕화면 작업함을 만들지 않는다(자동 만들기도 끔. 나중에: desk.js init)
//   node install.js --remove              설치한 사본을 지운다 (작업함·렌더러는 남긴다)
//   node install.js --zip [ssaem-desk.zip]   Claude 앱(설정 → 기능 → 스킬)에 올릴 ZIP 만들기 (파이썬 3 필요)
//
// 넣는 곳 (모두 같은 SKILL.md 형식을 읽는다):
//   claude  ~/.claude/skills/ssaem-desk    Claude Code (터미널, 데스크톱 앱의 Code)
//   codex   ~/.codex/skills/ssaem-desk     OpenAI Codex CLI·IDE
//   gemini  ~/.gemini/skills/ssaem-desk    Google Gemini CLI
//   agents  ~/.agents/skills/ssaem-desk    그 밖에 Agent Skills를 읽는 도구(공용 자리)
//
// 렌더러(@rhwp/core, playwright-core, python-hwpx, pdfplumber)는 ~/.ssaem-desk/renderer 에 한 번만 받아
// 모든 사본이 함께 쓴다(scripts/py.js가 찾는다). 작업함 설정(~/.ssaem-desk/config.json)도 함께 쓴다.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { NAME, OLD_NAME } = require('./home');
const SRC = path.join(__dirname, '..');
const HOME = os.homedir();
const AGENTS = {
  claude: { label: 'Claude Code', home: '.claude', dir: path.join(HOME, '.claude', 'skills', NAME) },
  codex: { label: 'Codex', home: '.codex', dir: path.join(HOME, '.codex', 'skills', NAME) },
  gemini: { label: 'Gemini CLI', home: '.gemini', dir: path.join(HOME, '.gemini', 'skills', NAME) },
  agents: { label: '공용(.agents)', home: '.agents', dir: path.join(HOME, '.agents', 'skills', NAME) },
};
const SKIP = new Set(['.renderer', 'workspace', 'node_modules', '.git', '__pycache__', '.DS_Store']);

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(e.name) || e.name.endsWith('.pyc')) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    const st = fs.statSync(a);                         // 링크는 따라가서 실제 파일을 넣는다
    if (st.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}
// 이전 사본을 비운다. 그 사본 안의 .renderer(예전 방식)는 남긴다.
function clear(dir) {
  if (!fs.existsSync(dir)) return;
  const st = fs.lstatSync(dir);
  if (st.isSymbolicLink()) { fs.unlinkSync(dir); return; }   // 개발용 링크였으면 링크만 걷는다
  for (const e of fs.readdirSync(dir)) if (e !== '.renderer') fs.rmSync(path.join(dir, e), { recursive: true, force: true });
}
function pick(arg) {
  if (arg) {
    const want = arg === 'all' ? ['claude', 'codex', 'gemini'] : arg.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const bad = want.filter(w => !AGENTS[w]);
    if (bad.length) throw new Error(`모르는 에이전트: ${bad.join(', ')} (claude | codex | gemini | agents | all)`);
    return want;
  }
  const found = ['claude', 'codex', 'gemini'].filter(k => fs.existsSync(path.join(HOME, AGENTS[k].home)));
  return found.length ? found : ['claude', 'codex', 'gemini'];
}
const HOW = {
  claude: 'Claude Code를 새로 열고 "작년 계획서 올해 것으로 바꿔 줘"처럼 부탁하면 된다(/skills 로 확인).',
  codex: 'Codex를 다시 시작하고 그냥 부탁하거나, $ssaem-desk 로 부른다(/skills 로 확인).',
  gemini: 'Gemini CLI를 다시 시작하고 /skills list 로 확인한 뒤 부탁한다. 처음 쓸 때 스킬 사용을 허락해 달라고 묻는다.',
  agents: 'Agent Skills(~/.agents/skills)를 읽는 도구에서 쓴다.',
};

function main() {
  const a = process.argv.slice(2);
  const val = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  if (a.includes('--zip')) {
    const out = path.resolve(val('--zip') && !val('--zip').startsWith('--') ? val('--zip') : `${NAME}.zip`);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ssaem-desk-'));
    copyDir(SRC, path.join(tmp, NAME));
    for (const d of ['docs', 'third_party']) fs.rmSync(path.join(tmp, NAME, d), { recursive: true, force: true });   // 설명 그림은 빼서 가볍게
    const py = ['python3', 'python', 'py'].find(c => spawnSync(c, ['-c', 'pass']).status === 0);
    if (!py) throw new Error('ZIP을 만들 파이썬을 찾지 못함');
    const r = spawnSync(py, ['-c', 'import shutil,sys; shutil.make_archive(sys.argv[1][:-4], "zip", sys.argv[2], sys.argv[3])', out, tmp, NAME], { stdio: 'inherit' });
    fs.rmSync(tmp, { recursive: true, force: true });
    if (r.status !== 0) throw new Error('ZIP 만들기 실패');
    console.log(`ZIP: ${out} (${(fs.statSync(out).size / 1024 / 1024).toFixed(1)}MB)\nClaude 앱 → 설정 → 기능(Capabilities) → 스킬 → 스킬 올리기에서 이 파일을 고른다. 코드 실행이 켜져 있어야 한다.`);
    return;
  }
  const which = pick(val('--for'));
  if (a.includes('--remove')) {
    for (const k of which) for (const d of [AGENTS[k].dir, path.join(path.dirname(AGENTS[k].dir), OLD_NAME)]) if (fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true }); console.log(`지움: ${AGENTS[k].label} ${d}`); }
    return;
  }
  const [major] = process.versions.node.split('.').map(Number);
  if (major < 18) console.log(`주의: Node ${process.versions.node} — 쌤데스크 스크립트는 Node 18 이상이 필요하다.`);
  console.log(`쌤데스크 설치 (${which.map(k => AGENTS[k].label).join(', ')})`);
  for (const k of which) {
    const d = AGENTS[k].dir;
    if (path.resolve(d) === path.resolve(SRC)) { console.log(`  ${AGENTS[k].label}: 이미 이 자리에서 돌리는 중 → 건너뜀`); continue; }
    const old = path.join(path.dirname(d), OLD_NAME);   // 옛 이름 사본: 두 스킬이 함께 켜지지 않게 지운다
    clear(d);
    if (fs.existsSync(old)) {
      const oldR = path.join(old, '.renderer'), newR = path.join(d, '.renderer');
      if (fs.existsSync(oldR) && !fs.existsSync(newR)) { fs.mkdirSync(d, { recursive: true }); fs.renameSync(oldR, newR); }   // 옛 사본 안의 렌더러는 옮겨 쓴다
      fs.rmSync(old, { recursive: true, force: true });
      console.log(`  ${AGENTS[k].label}: 옛 이름 사본(${OLD_NAME}) 지움`);
    }
    copyDir(SRC, d);
    console.log(`  ${AGENTS[k].label}: ${d}`);
  }
  // 렌더러: 한 번만, 공용 자리에
  const { SHARED } = require('./py');
  const hasOwn = which.some(k => fs.existsSync(path.join(AGENTS[k].dir, '.renderer', 'py')));
  if (a.includes('--no-renderer')) console.log('렌더러 준비를 건너뜀(나중에: node <스킬>/scripts/setup-renderer.js --shared)');
  else if (fs.existsSync(path.join(SHARED, 'py')) || hasOwn) console.log(`렌더러: 이미 있음 (${fs.existsSync(SHARED) ? SHARED : '사본의 .renderer'})`);
  else {
    console.log(`렌더러 준비 → ${SHARED} (몇 분 걸릴 수 있다. 안 돼도 문서 만들기는 된다)`);
    const r = spawnSync(process.execPath, [path.join(__dirname, 'setup-renderer.js'), '--shared'], { stdio: 'inherit' });
    if (r.status !== 0) console.log('렌더러 준비가 끝나지 않음: 쪽 그림·.hwp 변환·PDF 읽기만 못 하고 나머지는 된다. 나중에 setup-renderer.js --shared 로 다시.');
  }
  // 작업함: 아직 없으면 바탕화면에 '쌤데스크'를 만든다(이미 정한 작업함은 그대로)
  const D = require('./desk');
  let desk;
  if (a.includes('--no-desk')) { D.setAuto(false); console.log('작업함: 만들지 않음(--no-desk). 나중에 "작업함 만들어 줘" 또는 node desk.js init --desktop'); }
  else {
    const r = D.ensure();
    desk = r.dir;
    console.log({ true: `작업함: 바탕화면에 만들었습니다 → ${r.dir}`, 있음: `작업함: 이미 있음 → ${r.dir}`, 없어짐: `작업함: 기억한 폴더가 없어졌습니다(${r.dir}). 다시 만들려면 node desk.js init "${r.dir}"`, 꺼짐: '작업함: 자동 만들기가 꺼져 있어 만들지 않음(켜기: node desk.js ensure --on)', 클라우드: '작업함: 클라우드 세션이라 만들지 않음' }[r.made ? 'true' : r.why]);
  }
  console.log('\n다음:');
  for (const k of which) console.log(`  - ${AGENTS[k].label}: ${HOW[k]}`);
  if (desk) console.log(`  - 받은 공문·작년 문서는 ${path.join(desk, D.inboxName(desk) || '넣는곳')} 에 넣고 "작업함 확인해 줘". 학교정보.md를 한 번 채워 두면 틀에 미리 들어간다.`);
}

if (require.main === module) {
  try { main(); } catch (e) { console.error('오류:', e.message); process.exitCode = 1; }
}
module.exports = { AGENTS, pick };
