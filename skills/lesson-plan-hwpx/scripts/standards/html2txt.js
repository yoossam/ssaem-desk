// NCIC view.do HTML -> plain text (content area only). usage: node html2txt.js <dir>
const fs = require('fs'), path = require('path');
const dir = process.argv[2];
const NAMED = { nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', middot: '·', sdot: '⋅', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', times: '×', divide: '÷', deg: '°', sup1: '¹', sup2: '²', sup3: '³', hellip: '…', ndash: '–', mdash: '—',
  sim: '∼', bull: '•', rarr: '→', larr: '←', harr: '↔', le: '≤', ge: '≥', minus: '−', plusmn: '±', frac12: '½', frac14: '¼',
  prime: '′', Prime: '″', micro: 'µ', ne: '≠', asymp: '≈', infin: '∞', cdot: '·', lang: '〈', rang: '〉', laquo: '«', raquo: '»',
  copy: '©', reg: '®', trade: '™', para: '¶', sect: '§', ordm: 'º', ordf: 'ª', there4: '∴', square: '□', squ: '□', cir: '○' };
const unknown = new Set();
const ent = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([A-Za-z][A-Za-z0-9]*);/g, (m, n) => (n in NAMED ? NAMED[n] : (unknown.add(n), m)));
process.on('exit', () => unknown.size && console.log('모르는 엔티티:', [...unknown].join(' ')));
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.html') && f !== 'list.html')) {
  let h = fs.readFileSync(path.join(dir, f), 'utf8');
  h = h.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  h = h.replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d|\/td|\/th)\b[^>]*>/gi, '\n');
  let t = ent(h.replace(/<[^>]+>/g, ''));
  t = t.split('\n').map(l => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean).join('\n');
  // keep from the first area/standard heading on
  fs.writeFileSync(path.join(dir, f.replace('.html', '.txt')), t);
  const codes = new Set(t.match(/\[[246][가-힣]+\d{2}-\d{2}\]/g) || []);
  console.log(f, codes.size);
}
