#!/usr/bin/env node
// 지도안 쪽 그림(SVG, --png면 PNG도)을 만들고 '꼬리 줄'을 찾는다. 한글을 열지 않고 하는 초벌 확인이다.
//
//   node render.js <지도안.hwpx> <쪽그림폴더> [--png] [--tail 3]
//
// - 쪽 그림: <폴더>/p01.svg … (그리고 p01.png …). 쪽수를 알려 준다.
// - 꼬리 줄: 앞줄에 이어 한두 글자·한 낱말만 다음 줄로 넘어간 줄. <폴더>/tails.json 에도 남긴다.
// - 준비: node setup-renderer.js (처음 한 번). 렌더러는 rhwp(@rhwp/core, MIT)이고 컴퓨터에 깔린 Edge·Chrome으로 돈다.
// - 렌더러는 한글과 줄 높이·글자 폭이 조금 다르다. 쪽 그림과 꼬리 줄은 초벌 확인이고, 마지막 확인은 한글에서 한다.
//
// 출처: 한글 고수(hangeul-gosu, https://github.com/yoorrard/hangeul-gosu, MIT, (c) 2026 유영재)의
//       tools/render.py, tools/svgtext.py, tools/tails.py, tools/rhwp_www/index.html을 Node로 옮김.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

const DIR = path.join(__dirname, '..', '.renderer');
const RHWP = path.join(DIR, 'node_modules', '@rhwp', 'core');

// Chrome을 먼저 쓴다(Edge는 회사·학교 정책으로 자동 실행이 막힌 곳이 있다). 띄우지 못하면 다음 것으로 넘어간다.
function browsers() {
  const c = [process.env.CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return c.filter(p => p && fs.existsSync(p));
}
const findBrowser = () => browsers()[0] || null;

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<script type="module">
import init, { HwpDocument } from './rhwp.js';
const cv = document.createElement('canvas'); const ctx = cv.getContext('2d');
globalThis.measureTextWidth = (font, text) => { ctx.font = font; return ctx.measureText(text).width; };
window.run = async () => {
  await document.fonts.ready;
  await init();
  const doc = new HwpDocument(new Uint8Array(await (await fetch('doc.hwpx')).arrayBuffer()));
  const n = doc.pageCount(), svgs = [];
  for (let i = 0; i < n; i++) svgs.push(doc.renderPageSvg(i));
  return { n, svgs };
};
window.ready = true;
</script></body></html>`;

// --- svg 글자를 줄로 (svgtext.py) ---
const TEXT = /<text (?:x="([0-9.\-]+)" y="([0-9.\-]+)"|transform="translate\(([0-9.\-]+),\s*([0-9.\-]+)\)[^"]*")[^>]*?font-size="([0-9.]+)"[^>]*>([^<]*)<\/text>/g;
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
function lines(svg) {
  const body = svg.slice(Math.max(0, svg.indexOf('</defs>'))), L = [];
  for (const m of body.matchAll(TEXT)) {
    const x = +(m[1] ?? m[3]), y = +(m[2] ?? m[4]), fs_ = +m[5], ch = unesc(m[6]);
    const a = L[L.length - 1];
    if (a && Math.abs(a.y - y) < 0.6 && x >= a.x1 - 1 && x - a.x1 < 4.5 * fs_) { a.t += ch; a.x1 = x; a.fs = Math.max(a.fs, fs_); }
    else L.push({ x0: x, x1: x, y, fs: fs_, t: ch });
  }
  return L;
}

// --- 꼬리 줄 (tails.py) ---
function tails(svgs, maxc = 3) {
  const out = [];
  // a: 앞줄, b: 다음 줄. crossPage면 b는 다음 쪽 맨 윗줄이라 줄 사이 거리는 보지 않는다
  const isTail = (a, b, crossPage) => {
    const bt = b.t.replace(/\s/g, ''), at = a.t.replace(/\s/g, '');
    const core = bt.replace(/[^0-9A-Za-z가-힣]/g, '');
    if (!(core.length <= maxc && bt.length >= 1 && bt.length <= maxc + 2)) return false;
    if (at.length < 7) return false;
    if (!crossPage && !(b.y - a.y > 0 && b.y - a.y <= 2.1 * Math.max(a.fs, b.fs))) return false;
    const centered = Math.abs((a.x0 + a.x1) / 2 - (b.x0 + b.x1) / 2) < 6;
    if (!(centered || (b.x0 - a.x0 >= -3 && b.x0 - a.x0 <= 24))) return false;
    if (a.x1 - a.x0 < 12 * a.fs * 0.5) return false;
    if (Math.abs(a.fs - b.fs) > 0.6) return false; // 글자 크기가 다르면 다른 문단
    return true;
  };
  const push = (page, a, b) => out.push({ page, before: '…' + a.t.replace(/\s/g, '').slice(-12), tail: b.t.replace(/\s/g, '') });
  const pageNo = l => /^[-–]?\s*\d+\s*[-–]?$/.test(l.t.trim());
  let prev = null;
  svgs.forEach((svg, pi) => {
    const L = lines(svg);
    for (let i = 1; i < L.length; i++) if (isTail(L[i - 1], L[i], false)) push(pi + 1, L[i - 1], L[i]);
    // 쪽이 넘어가는 자리: 다음 쪽 맨 윗줄과, 앞쪽에서 같은 단(열)의 맨 아랫줄
    const body = L.filter(l => !pageNo(l));
    if (prev && body.length) {
      const top = body.reduce((m, l) => (l.y < m.y ? l : m));
      const col = prev.filter(l => l.x0 <= top.x0 + 24 && l.x1 >= top.x0);
      const last = col.length ? col.reduce((m, l) => (l.y > m.y ? l : m)) : null;
      if (last && isTail(last, top, true)) push(pi + 1, last, top);
    }
    prev = body;
  });
  return out;
}

function serve(doc, outDir) {
  const files = { '/index.html': [Buffer.from(PAGE), 'text/html; charset=utf-8'],
    '/rhwp.js': [fs.readFileSync(path.join(RHWP, 'rhwp.js')), 'text/javascript'],
    '/rhwp_bg.wasm': [fs.readFileSync(path.join(RHWP, 'rhwp_bg.wasm')), 'application/wasm'],
    '/doc.hwpx': [fs.readFileSync(doc), 'application/octet-stream'] };
  const srv = http.createServer((q, r) => {
    const u = decodeURIComponent(q.url.split('?')[0]);
    let f = files[u];
    const m = u.match(/^\/out\/(p\d+\.svg)$/);
    if (!f && m && fs.existsSync(path.join(outDir, m[1]))) f = [fs.readFileSync(path.join(outDir, m[1])), 'image/svg+xml'];
    if (!f) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': f[1] }); r.end(f[0]);
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

async function render(doc, outDir, { png = false, maxTail = 3 } = {}) {
  if (!fs.existsSync(path.join(RHWP, 'rhwp_bg.wasm'))) throw new Error('렌더러가 준비되지 않았습니다: node setup-renderer.js 를 먼저 한 번 돌립니다');
  const exes = browsers();
  if (!exes.length) throw new Error('Edge·Chrome을 찾지 못했습니다: 환경 변수 CHROME에 실행 파일 경로를 넣습니다');
  const { chromium } = require(path.join(DIR, 'node_modules', 'playwright-core'));
  let browser, why = [];
  for (const exe of exes) {
    try { browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000 }); break; }
    catch (e) { why.push(path.basename(exe) + ': ' + e.message.split('\n')[0]); }
  }
  if (!browser) throw new Error('브라우저를 띄우지 못했습니다 (' + why.join(' / ') + ')');
  fs.mkdirSync(outDir, { recursive: true });
  const srv = await serve(doc, outDir), base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const pg = await browser.newPage({ viewport: { width: 900, height: 1300 } });
    await pg.goto(base + '/index.html');
    await pg.waitForFunction('window.ready === true', null, { timeout: 20000 });
    pg.setDefaultTimeout(60000);
    let timer;
    const res = await Promise.race([pg.evaluate('run()'), new Promise((_, no) => { timer = setTimeout(() => no(new Error('렌더러가 60초 안에 끝나지 않았습니다')), 60000); })])
      .finally(() => clearTimeout(timer));
    res.svgs.forEach((s, i) => fs.writeFileSync(path.join(outDir, `p${String(i + 1).padStart(2, '0')}.svg`), s));
    if (png) { // 쪽 svg를 주소로 열어 찍는다(큰 svg를 setContent로 넘기면 느리다)
      for (let i = 0; i < res.n; i++) {
        const name = `p${String(i + 1).padStart(2, '0')}`;
        const w = Math.ceil(+(res.svgs[i].match(/width="([\d.]+)"/) || [0, 794])[1]), h = Math.ceil(+(res.svgs[i].match(/height="([\d.]+)"/) || [0, 1123])[1]);
        await pg.setViewportSize({ width: w, height: h });
        await pg.goto(`${base}/out/${name}.svg`);
        await pg.screenshot({ path: path.join(outDir, name + '.png'), clip: { x: 0, y: 0, width: w, height: h } });
      }
    }
    const t = tails(res.svgs, maxTail);
    fs.writeFileSync(path.join(outDir, 'tails.json'), JSON.stringify(t, null, 1));
    return { pages: res.n, tails: t };
  } finally { await browser.close(); srv.close(); }
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const png = a.includes('--png'), ti = a.indexOf('--tail'), maxTail = ti >= 0 ? +a[ti + 1] : 3;
  const [doc, out] = a.filter((x, i) => !x.startsWith('--') && (ti < 0 || i !== ti + 1));
  if (!doc || !out) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 11).join('\n')); process.exit(2); }
  render(doc, out, { png, maxTail }).then(r => {
    console.log(`쪽 ${r.pages} → ${out}${png ? ' (svg, png)' : ' (svg)'}`);
    console.log(`꼬리 줄 ${r.tails.length}` + r.tails.map(t => `\n  - ${t.page}쪽 ${t.before} / ${t.tail}`).join(''));
  }).catch(e => { console.error('오류:', e.message); process.exitCode = 1; });
}
module.exports = { render, findBrowser, browsers, tails, lines };
