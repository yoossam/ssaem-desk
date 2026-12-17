'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync, spawnSync } = require('child_process');
const S = path.join(__dirname, '../skills/ssaem-desk/scripts');
const { analyse, parseCsv, tally, report } = require(S + '/survey'), { wrongWeekday, check } = require(S + '/final-check');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
const make = (name, body) => { const md = path.join(tmp, name + '.md'), out = path.join(tmp, name + '.hwpx'); fs.writeFileSync(md, `---\n종류: 계획서\n제목: 시험\n기관: 새솔초등학교\n날짜: 2027. 3. 2.\n---\n${body}\n`); const r = spawnSync('node', [S + '/make-doc.js', md, out], { encoding: 'utf8' }); return { out, text: r.stdout + r.stderr, code: r.status }; };

test('csv: 따옴표·쉼표·줄바꿈', () => assert.deepEqual(parseCsv('a,"b,""c""\nd"\r\n1,2'), [['a', 'b,"c"\nd'], ['1', '2']]));
test('척도는 단계 차례, 없는 보기도 0으로', () => {
  const q = tally('q', ['그렇다', '매우 그렇다', '그렇다', '보통이다', '']);
  assert.equal(q.type, '척도'); assert.equal(q.n, 4); assert.equal(q.positive, 75); assert.deepEqual(q.options.map(o => o.n), [1, 2, 1, 0, 0]);
});
test('모두 같은 답도 척도, 학년 숫자는 점수가 아님', () => {
  const q = tally('만족도', ['매우 그렇다', '매우 그렇다', '매우 그렇다']); assert.equal(q.type, '척도'); assert.equal(q.positive, 100); assert.equal(q.options.length, 5);
  assert.equal(tally('자녀의 학년', ['3', '4', '3', '4']).type, '하나 고르기');
});
test('점수·여러 개·하나·서술형', () => {
  assert.equal(tally('q', ['5', '4', '3', '4']).mean, 4);
  const m = tally('q', ['가, 나', '가', '나, 다', '가, 다', '나']);
  assert.equal(m.type, '여러 개 고르기'); assert.equal(m.options[0].n, 3);
  assert.equal(tally('q', ['1반', '2반', '1반', '2반', '1반']).type, '하나 고르기');
  assert.equal(tally('q', ['좋아요', '급식이 맛있어요', '운동장이 넓어요']).type, '서술형');
});
test('개인정보 문항은 이름으로도 값으로도 빠지고 보고서에 남지 않는다', () => {
  const rows = [['타임스탬프', '학생 이름', '남길 말', '만족한다'], ...Array.from({ length: 6 }, (_, i) => ['2027. 11. 3 오후 2:10', '홍길동', `010-1234-567${i}`, i % 2 ? '그렇다' : '보통이다'])];
  const r = analyse(rows);
  assert.deepEqual(r.excluded, ['학생 이름', '남길 말']);
  assert.ok(!/홍길동|010-/.test(JSON.stringify({ ...r, raw: 0 }) + report(r, '조사')));
  assert.match(report(r, '조사'), /2027\. 11\. 3\.\(수\)/);
});
test('그래프: 0%·100%·○·같은 값·아주 작은 값도 한글 표로 성립', () => {
  const r = make('g', '[막대그래프: 가]\nA | 100% | 9명\nB | 0% | 0명\nC | ○\nD | 0.1%\n\n[막대그래프]\n한 가지 | 320명\n\n[띠그래프: 나]\n문항 | 예 | 아니요\n하나 | 100 | 0\n둘 | 0 | 100\n셋 | 33.3 | 66.7\n넷 | ○ | ○\n');
  assert.equal(r.code, 0, r.text); assert.deepEqual(check(r.out).fix, []);
});
test('그래프: 잘못 적으면 까닭을 알린다', () => {
  assert.match(make('b1', '[띠그래프: 나]\n문항 | 예 | 아니요\n하나 | 50 | 20\n').text, /합이 70%/);
  const r = make('b2', '[띠그래프: 나]\n문항 | 예 | 보통 | 아니요\n하나 | 50 | 50\n'); assert.notEqual(r.code, 0); assert.match(r.text, /보기는 3개/);
});
test('요일: 틀린 것만', () => {
  assert.deepEqual(wrongWeekday('2027. 3. 2.(화)~12. 31.(금), 2027학년도'), []);
  for (const s of ['2027. 3. 2.(월)', '2027.3.2.(월)', '2027.03.02.(월)', '2027년 3월 2일(월)']) assert.equal(wrongWeekday(s).length, 1, s); assert.equal(wrongWeekday('2027. 2. 29.(월)').length, 1);
  assert.deepEqual(wrongWeekday('2027. 12. 31.(금)~1. 3.(월)'), []);
});
test('점검: 옛 해·자리표시·옛 낱말·되풀이', () => {
  const t = '우리 학교는 해마다 책 축제를 열어 책 읽는 문화를 넓혀 왔음.';
  const r = make('c', `□ 2026학년도 운영\n□ 내용을 입력\n□ 담당 김새솔\n${t}\n${t}\n`), c = check(r.out, { old: '2026', forbid: ['김새솔'] });
  assert.equal(c.fix.length, 2); assert.ok(c.look.some(x => /2026이 남음/.test(x))); assert.ok(c.look.some(x => /같은 문단 2번/.test(x)));
});
test('수치로 끝난 개조식만 알림', () => { const r = make('n', '□ 정리와 검토에 30분\n□ 시간: 30분\n□ 정리에 30분 소요\n'); assert.equal((r.text.match(/수치로 끝남/g) || []).length, 1); });
test('예시 문서가 모두 전과 같이 만들어진다', () => { for (const f of fs.readdirSync(S + '/../examples').filter(x => /예시\.md$/.test(x))) execFileSync('node', [S + '/make-doc.js', path.join(S, '../examples', f), path.join(tmp, f + '.hwpx')]); });
test('엑셀 응답 파일: 날짜 번호와 빈 칸', () => {
  const { writeZip } = require(S + '/hwpx-zip'), { run } = require(S + '/survey');
  const rows = [['타임스탬프', '이름', '만족한다'], [46694.5, '홍길동', '그렇다'], [46695.5, '', '매우 그렇다'], [46695.6, '홍길동', '']];
  const cell = (v, c, r) => (v === '' ? '' : typeof v === 'number' ? `<c r="${'ABC'[c]}${r + 1}"><v>${v}</v></c>` : `<c r="${'ABC'[c]}${r + 1}" t="inlineStr"><is><t>${v}</t></is></c>`);
  const f = path.join(tmp, '조사.xlsx'), b = s => Buffer.from(s);
  writeZip(f, [{ name: 'xl/workbook.xml', data: b('<workbook><sheets><sheet name="응답" sheetId="1" r:id="rId1"/></sheets></workbook>') }, { name: 'xl/_rels/workbook.xml.rels', data: b('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>') },
    { name: 'xl/worksheets/sheet1.xml', data: b(`<worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, c, i)).join('')}</row>`).join('')}</sheetData></worksheet>`) }]);
  const r = run(f, path.join(tmp, 'x'));
  assert.equal(r.responses, 3); assert.deepEqual(r.period, [[2027, 11, 3], [2027, 11, 4]]); assert.equal(r.questions[0].n, 2);
});
