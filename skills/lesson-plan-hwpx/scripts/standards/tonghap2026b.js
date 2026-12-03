// Strict parse v2: inside each subject's "나. 성취기준" .. "3. 교수·학습" span, take lines that START with a code
// (explanations start with "•"), joining continuation lines until the next code/heading/bullet.
const fs = require('fs'), path = require('path');
const [src, hdir, outFile] = process.argv.slice(2);
const lines = fs.readFileSync(src, 'utf8').split('\n').map(l => l.trim())
  .filter(l => l && !l.startsWith('=====PAGE') && !/^\d{1,3}$/.test(l) && !/^공통 교육과정$/.test(l) && !/^(바른|슬기로운|건강한|즐거운) 생활$/.test(l));
const names = { 건: '건강한 생활', 바: '바른 생활', 슬: '슬기로운 생활', 즐: '즐거운 생활' };
const out = {}; let on = false, area = null, cur = null;
for (const l of lines) {
  if (/^나\.\s*성취기준$/.test(l)) { on = true; cur = null; continue; }
  if (/^3\.\s*교수/.test(l)) { on = false; cur = null; continue; }
  if (!on) continue;
  const h = l.match(/^\((\d+)\)\s*(.{1,30})$/);
  if (h && !/평가|방법|해설|고려|방향/.test(h[2])) { area = `(${h[1]}) ${h[2]}`; cur = null; continue; }
  const c = l.match(/^(\[2([가-힣])\d{2}-\d{2}\])\s*(.*)$/);
  if (c && !/^(이 성취기준|에서|은 |는 )/.test(c[3])) { cur = { area, code: c[1], text: c[3] }; (out[c[2]] ||= []).push(cur); continue; }
  if (cur && !/^(\[|\(|•|∙|·|나\.|다\.|\[초등)/.test(l) && !/다\.$/.test(cur.text)) cur.text += '\n' + l; else cur = null;
}
const html2022 = {};
for (const f of ['바른생활', '슬기로운생활', '즐거운생활'])
  for (const m of fs.readFileSync(path.join(hdir, f + '.txt'), 'utf8').matchAll(/^(\[2[가-힣]\d{2}-\d{2}\])\s*(.+)$/gm)) html2022[m[1]] ||= m[2].trim();
const norm = s => s.replace(/\s+/g, '');
let md = `# 통합(2026) — 바른 생활·슬기로운 생활·건강한 생활·즐거운 생활 성취기준\n\n출처: 국가교육과정정보센터 「(2022 개정) 초·중등학교 교육과정 [별책15]」 국가교육위원회 고시(2026.01) PDF.\n2022.12 원문과 글자가 같은 성취기준은 원문 인벤토리 문장을 따랐고, 바뀌거나 새로 생긴 성취기준(✱)은 PDF에서 옮겼다.\n`;
const rep = [];
for (const k of ['바', '슬', '즐', '건']) {
  md += `\n## 1~2학년 ${names[k]}\n`; let a = '';
  for (const s of out[k] || []) {
    if (s.area !== a) { a = s.area; md += `\n### ${a}\n\n`; }
    const t = s.text.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
    const old = html2022[s.code];
    if (old && norm(old) === norm(t)) md += `- ${s.code} ${old}\n`;
    else { md += `- ${s.code} ${t} ✱\n`; rep.push(`${s.code} ${old ? '바뀜' : '새로'}: ${t}`); }
  }
}
fs.writeFileSync(outFile, md);
console.log(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length])), '바뀌거나 새로 생김:', rep.length);
console.log(rep.join('\n'));
