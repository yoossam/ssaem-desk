// 사진을 한글 문서에 넣기 위한 도구 (Node 18+, 외부 패키지 없음). make-doc.js의 [사진] 블록과 report.js가 쓴다.
//
//   info(buf)    그림 종류(jpg·png)와 크기(픽셀), JPEG 방향(휴대전화 세로 사진은 6·8)
//   clean(buf)   사진 정보(EXIF: 찍은 곳 GPS·기기·날짜, XMP, 설명 글)를 떼어 낸 사본. 다시 압축하지 않아 화질 그대로
//   picXml(…)    한글 그림 개체(hp:pic) XML
//   rotateIfNeeded(file)  세로 사진(방향 5~8)을 실제로 돌린 사본을 파이썬 Pillow로 만든다(있으면). 없으면 null
//
// 출처: 한글 고수(hangeul-gosu, MIT, (c) 2026 유영재)의 engine/hwpx.py pic()·drop_meta()를 Node로 옮김.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

function info(buf) {
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return { type: 'png', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), orient: 1 };
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2, w = 0, h = 0, orient = 1;
  while (i + 4 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xd9 || m === 0xda) break;
    const len = buf.readUInt16BE(i + 2);
    if (m === 0xe1 && buf.toString('latin1', i + 4, i + 8) === 'Exif') orient = exifOrient(buf.subarray(i + 10, i + 2 + len)) || 1;
    if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) { h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7); }
    i += 2 + len;
  }
  return w && h ? { type: 'jpg', w, h, orient } : null;
}
function exifOrient(t) {
  try {
    const le = t.toString('latin1', 0, 2) === 'II';
    const u16 = o => (le ? t.readUInt16LE(o) : t.readUInt16BE(o)), u32 = o => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
    const ifd = u32(4), n = u16(ifd);
    for (let k = 0; k < n; k++) { const e = ifd + 2 + k * 12; if (u16(e) === 0x0112) return u16(e + 8); }
  } catch (e) { /* 모르는 짜임 */ }
  return 1;
}
// JPEG: APP1(EXIF·XMP), APP13(포토샵 정보), COM(설명) 덩이를 뗀다. PNG: 글·EXIF 덩이를 뗀다.
function clean(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    const parts = [buf.subarray(0, 2)];
    let i = 2;
    while (i + 4 <= buf.length) {
      if (buf[i] !== 0xff) return buf;                       // 모르는 짜임: 손대지 않는다
      const m = buf[i + 1];
      if (m === 0xda) { parts.push(buf.subarray(i)); return Buffer.concat(parts); }   // 그림 자료부터 끝까지 그대로
      const len = buf.readUInt16BE(i + 2);
      if (!(m === 0xe1 || m === 0xed || m === 0xfe)) parts.push(buf.subarray(i, i + 2 + len));
      i += 2 + len;
    }
    return buf;
  }
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') {
    const parts = [buf.subarray(0, 8)];
    let i = 8;
    while (i + 12 <= buf.length) {
      const len = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8);
      if (!['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME'].includes(type)) parts.push(buf.subarray(i, i + 12 + len));
      i += 12 + len;
    }
    return Buffer.concat(parts);
  }
  return buf;
}
// 세로 사진: Pillow가 있으면 실제로 돌린 사본(사진 정보도 뗌). 없으면 null(한글이 눕혀 보일 수 있음 → 알린다)
function rotateIfNeeded(file) {
  const buf = fs.readFileSync(file), inf = info(buf);
  if (!inf || inf.orient === 1) return null;
  const { python } = require('./py');
  const py = python('PIL');
  if (!py) return null;
  const out = path.join(os.tmpdir(), `cheokcheok_${process.pid}_${path.basename(file)}`);
  const r = require('child_process').spawnSync(py, ['-c',
    'import sys;from PIL import Image,ImageOps;im=ImageOps.exif_transpose(Image.open(sys.argv[1]));im=im.convert("RGB") if im.mode not in ("RGB","L") else im;im.save(sys.argv[2],"JPEG",quality=92)', file, out]);
  return r.status === 0 && fs.existsSync(out) ? out : null;
}

const HU = 7200 / 25.4, mm = v => Math.round(v * HU);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// 글자처럼 다루는 그림(문단 안). item: BinData 이름(image1), pw·ph: 픽셀 크기
function picXml(oid, item, wMm, hMm, pw, ph, alt = '사진') {
  const W = mm(wMm), H = mm(hMm), dw = pw * 75, dh = ph * 75;
  return `<hp:pic id="${oid}" zOrder="${oid}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${oid + 500000}" reverse="0">`
    + `<hp:offset x="0" y="0"/><hp:orgSz width="${W}" height="${H}"/><hp:curSz width="${W}" height="${H}"/>`
    + `<hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="0" centerX="${W >> 1}" centerY="${H >> 1}" rotateimage="1"/>`
    + '<hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:scaMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>'
    + `<hc:img binaryItemIDRef="${item}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>`
    + `<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${W}" y="0"/><hc:pt2 x="${W}" y="${H}"/><hc:pt3 x="0" y="${H}"/></hp:imgRect>`
    + `<hp:imgClip left="0" right="${dw}" top="0" bottom="${dh}"/><hp:inMargin left="0" right="0" top="0" bottom="0"/>`
    + `<hp:imgDim dimwidth="${dw}" dimheight="${dh}"/><hp:effects/>`
    + `<hp:sz width="${W}" widthRelTo="ABSOLUTE" height="${H}" heightRelTo="ABSOLUTE" protect="0"/>`
    + '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>'
    + `<hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:shapeComment>${esc(alt)}</hp:shapeComment></hp:pic>`;
}

// 문서 하나에 넣을 그림 모음: 같은 파일은 한 번만 싣는다
class Album {
  constructor() { this.items = []; this.warn = []; }
  add(file) {
    const found = this.items.find(x => x.src === file);
    if (found) return found;
    const rot = rotateIfNeeded(file);
    const raw = fs.readFileSync(rot || file), inf = info(raw);
    if (!inf) throw new Error(`그림으로 읽지 못함(jpg·png만): ${path.basename(file)}`);
    if (inf.orient !== 1 && !rot) this.warn.push(`${path.basename(file)}: 세로로 찍은 사진이라 한글에서 눕혀 보일 수 있음(한글에서 돌리거나, setup-renderer.js로 Pillow를 받으면 자동으로 돌림)`);
    const it = { src: file, name: `image${this.items.length + 1}`, ext: inf.type, data: clean(raw), w: inf.w, h: inf.h };
    if (rot) fs.rmSync(rot, { force: true });
    this.items.push(it);
    return it;
  }
  // content.hpf에 그림 목록, BinData 파일들
  entries() { return this.items.map(it => ({ name: `BinData/${it.name}.${it.ext}`, data: it.data })); }
  manifest(hpf) {
    const items = this.items.map(it => `<opf:item id="${it.name}" href="BinData/${it.name}.${it.ext}" media-type="image/${it.ext === 'jpg' ? 'jpeg' : it.ext}" isEmbeded="1"/>`).join('');
    return items ? hpf.replace('</opf:manifest>', items + '</opf:manifest>') : hpf;
  }
}

module.exports = { info, clean, picXml, rotateIfNeeded, Album };
