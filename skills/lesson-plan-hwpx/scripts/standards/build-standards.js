// Build per-subject reference md from NCIC HTML text, and cross-check standards against PDF extraction.
// usage: node build-standards.js <html-txt-dir> <pdf-std-dir> <out-dir>
const fs = require('fs'), path = require('path');
const [hdir, pdir, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });

const SUBJECTS = [
  ['국어', ['국어-2', '국어-4', '국어-6']], ['수학', ['수학-2', '수학-4', '수학-6']], ['사회', ['사회-4', '사회-6']],
  ['도덕', ['도덕']], ['과학', ['과학-4', '과학-6']], ['실과', ['실과']], ['체육', ['체육-4', '체육-6']],
  ['음악', ['음악-4', '음악-6']], ['미술', ['미술-4', '미술-6']], ['영어', ['영어-4', '영어-6']],
  ['통합(2022)', ['바른생활', '슬기로운생활', '즐거운생활']],
];
const BAND = { 2: '1~2학년', 4: '3~4학년', 6: '5~6학년' };
const CODE = /^\[([246])([가-힣]+)(\d{2})-(\d{2})\]\s*(.*)$/;
const norm = s => s.replace(/\s+/g, '').replace(/[.。]$/, '').replace(/[⋅·ㆍ∙]/g, '·').replace(/[∼~]/g, '~');

function parse(text) {
  const areas = []; let area = null, mode = 'std', lastExpl = null;
  for (const line of text.split('\n')) {
    const h = line.match(/^\((\d+)\)\s*(.{1,40})$/);
    if (h && !/평가|방법|해설|고려|유의|방향/.test(h[2])) { area = { name: `(${h[1]}) ${h[2].trim()}`, std: [], expl: [], consider: [] }; areas.push(area); mode = 'std'; continue; }
    if (!area) continue;
    if (/^\(가\)\s*성취기준 해설/.test(line)) { mode = 'expl'; continue; }
    if (/^\(나\)\s*성취기준 적용/.test(line)) { mode = 'consider'; continue; }
    if (/^\[(초등학교|중학교|고등학교)/.test(line)) { area = null; continue; }
    const c = line.match(CODE);
    if (mode === 'std') { if (c && c[5]) area.std.push({ code: line.slice(0, line.indexOf(']') + 1), text: c[5].trim() }); }
    else if (mode === 'expl') { if (c) { lastExpl = { code: line.slice(0, line.indexOf(']') + 1), text: c[5].trim() }; area.expl.push(lastExpl); } else if (lastExpl) lastExpl.text += ' ' + line; }
    else area.consider.push(line);
  }
  return areas.filter(a => a.std.length);
}

const pdfStd = {};
for (const f of fs.readdirSync(pdir).filter(f => f.endsWith('.md'))) {
  for (const m of fs.readFileSync(path.join(pdir, f), 'utf8').matchAll(/^- (\[[^\]]+\]) (.*)$/gm)) pdfStd[m[1]] = m[2];
}
const report = [];
const all = {};
for (const [subject, pages] of SUBJECTS) {
  let md = `# ${subject} — 2022 개정 교육과정 초등 성취기준\n\n출처: 국가교육과정정보센터(ncic.re.kr) 원문 인벤토리. 성취기준 문장은 원문 그대로 옮김.\n`;
  for (const p of pages) {
    const areas = parse(fs.readFileSync(path.join(hdir, p + '.txt'), 'utf8'));
    const first = areas[0].std[0].code.match(/\[(\d)/)[1];
    const label = subject.startsWith('통합') ? `${BAND[first]} ${p}` : BAND[first];
    md += `\n## ${label}\n`;
    for (const a of areas) {
      md += `\n### ${a.name}\n\n`;
      for (const s of a.std) {
        md += `- ${s.code} ${s.text}\n`; all[s.code] = s.text;
        const pd = pdfStd[s.code];
        if (!pd) report.push(`PDF에 없음 ${s.code}`);
        else if (norm(pd) !== norm(s.text)) report.push(`다름 ${s.code}\n   HTML: ${s.text}\n   PDF : ${pd}`);
      }
      if (a.expl.length) md += `\n성취기준 해설\n` + a.expl.map(e => `- ${e.code} ${e.text}`).join('\n') + '\n';
      if (a.consider.length) md += `\n적용 시 고려 사항\n` + a.consider.map(c => `- ${c}`).join('\n') + '\n';
    }
  }
  fs.writeFileSync(path.join(out, `${subject}.md`), md);
}
const missingInHtml = Object.keys(pdfStd).filter(c => !all[c] && !/[건]/.test(c));
console.log('HTML 성취기준 수:', Object.keys(all).length, '| PDF 수:', Object.keys(pdfStd).length);
console.log('HTML에 없는 PDF 코드:', missingInHtml.join(' ') || '없음');
console.log(report.join('\n') || '모든 성취기준 문장이 PDF와 일치(띄어쓰기 무시)');
