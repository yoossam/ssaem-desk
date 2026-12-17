'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const DESK = path.join(__dirname, '../skills/ssaem-desk/scripts/desk.js');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-home-'));       // 실제 설정(~/.ssaem-desk)을 건드리지 않는다
const run = (...a) => { const r = spawnSync('node', [DESK, ...a], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } }); return { code: r.status, text: r.stdout + r.stderr }; };
const desk = (...dirs) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-box-')); dirs.forEach(x => fs.mkdirSync(path.join(d, x), { recursive: true })); return d; };
const put = (d, rel) => { const f = path.join(d, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '메모'); return f; };

test('모으는 함: 맨 위 파일만 새 파일, 모아 둔 하위 폴더는 그대로', () => {
  const d = desk('모으는 함'); put(d, '모으는 함/회의 메모.txt'); put(d, '모으는 함/교과서/국어.txt'); fs.symlinkSync(path.join(d, '모으는 함/교과서'), path.join(d, '모으는 함/바로가기'), 'junction');
  const r = run('scan', d); assert.equal(r.code, 0, r.text); assert.match(r.text, /새 파일 1개/); assert.match(r.text, /회의 메모/); assert.ok(!/국어/.test(r.text));
  assert.match(run('scan', d).text, /새 파일 0개/);
});
test('넣는곳만 있으면 예전처럼 하위 폴더까지', () => { const d = desk('넣는곳'); put(d, '넣는곳/a.txt'); put(d, '넣는곳/묶음/b.txt'); assert.match(run('scan', d).text, /새 파일 2개/); });
test('둘 다 있으면 모으는 함', () => { const d = desk('넣는곳', '모으는 함'); put(d, '넣는곳/a.txt'); put(d, '모으는 함/b.txt'); const t = run('scan', d).text; assert.match(t, /새 파일 1개/); assert.match(t, /b\.txt/); });
test('둘 다 없으면 오류, --quiet 는 조용히', () => { const d = desk(); assert.equal(run('scan', d).code, 1); const q = run('scan', d, '--quiet'); assert.equal(q.code, 0); assert.equal(q.text, ''); });
test('init 은 모으는 함이 있으면 넣는곳을 새로 만들지 않는다', () => { const d = desk('모으는 함'); run('init', d); assert.ok(!fs.existsSync(path.join(d, '넣는곳'))); const n = desk(); run('init', n); assert.ok(fs.existsSync(path.join(n, '넣는곳'))); });
test('처리해 건 폴더가 생긴 파일은 감시목록에도 적는다(없던 목록은 만들지 않음)', () => {
  const mk = led => {
    const d = desk('모으는 함', '.쌤데스크'); if (led) fs.writeFileSync(path.join(d, '.쌤데스크/감시목록.json'), '{"옛것":"문서/옛 건"}');
    const f = path.join(d, '모으는 함/받은공문_예시.hwpx'); fs.copyFileSync(path.join(__dirname, '../skills/ssaem-desk/examples/받은공문_예시.hwpx'), f); put(d, '모으는 함/메모.txt');
    return { d, f, s: run('scan', d, '--today', '2027. 3. 5.') };
  };
  const { d, f, s } = mk(true), led = JSON.parse(fs.readFileSync(path.join(d, '.쌤데스크/감시목록.json'), 'utf8'));
  assert.equal(led['옛것'], '문서/옛 건');
  const st = fs.lstatSync(f), key = JSON.stringify([path.basename(f).normalize(), st.ino, st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs, st.size, st.mtimeMs]);
  assert.match(led[key] || '', /^문서\//, s.text); assert.equal(Object.keys(led).length, 2);   // 폴더가 없는 메모는 적지 않는다
  assert.ok(!fs.existsSync(path.join(mk(false).d, '.쌤데스크/감시목록.json')));
});
