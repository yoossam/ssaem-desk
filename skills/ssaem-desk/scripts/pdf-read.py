#!/usr/bin/env python3
"""PDF 붙임을 읽어 쌤데스크의 내용 md 꼴로 옮긴다 (pdfplumber 필요: setup-renderer.js가 .renderer/py에 넣는다).

  python3 pdf-read.py <붙임.pdf> <작업폴더>

만드는 것 (작업폴더 안):
  PDF읽기.md    쪽 차례대로: 제목 줄은 ## Ⅰ. / ### 1. / #### 가., 개조식(□ ○ - · ※)은 그대로, 표는 | 표 |(칸 합치기 < ^),
                이어진 줄은 한 문단으로. 맨 앞에 종류 추정, 공문이면 읽은 요점(수신·제목·관련·기한·제출·붙임)
  PDF읽기.json  같은 내용의 구조(쪽마다 블록), 종류 추정, 본문 글자 크기, 글자 층 없는 쪽(스캔)

이 결과는 초벌이다. Claude는 PDF를 직접 보고(쪽 그림) 제목 단계·표·빠진 글을 바로잡은 뒤 틀과 내용 md로 쓴다.
글자 층이 없는 쪽(스캔·그림)은 비어 있으니 쪽을 보고 읽는다.
"""
import json
import re
import sys
import logging
from collections import Counter
from pathlib import Path

logging.getLogger('pdfminer').setLevel(logging.ERROR)
try:
    import pdfplumber
except ImportError:
    sys.exit('pdfplumber가 없음: node <skill>/scripts/setup-renderer.js 로 준비하거나 pip install pdfplumber')

ROMAN = r'(?:[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]|X{0,1}(?:IX|IV|V?I{1,3})|V|X)'
RE_CHAPTER = re.compile(rf'^{ROMAN}\s*[.．]?\s*\S')
RE_SECTION = re.compile(r'^\d{1,2}\s*[.．]\s*\S')
RE_SECTION_NODOT = re.compile(r'^\d{1,2}\s+[가-힣A-Za-z]')
RE_SUB = re.compile(r'^[가-하]\s*[.．]\s*\S')
RE_MARK = re.compile(r'^[□■∎○◦●•∘\-·※▶►➜→▪◆◇①-⑳㉮-㉻]|^\(?\d{1,2}\)|^\(?[가-하]\)|^붙\s*임|^끝\.')
RE_PAGENO = re.compile(r'^[-–—\s]*\d{1,3}[-–—\s]*$|^\d+\s*/\s*\d+$')
NORM = {'■': '□', '∎': '□', '◦': '○', '∘': '○', '●': '○', '•': '○', '▪': '-', '►': '▶'}


def tidy(t):
    """PDF 글자 틈에서 생긴 띄어쓰기 바로잡기: ○○, 2. ○., 3~5월, 괄호 안쪽"""
    t = re.sub(r'(?<=○)[ \t]+(?=○)', '', t)
    t = re.sub(r'(?<=[\d○])[ \t]+(?=\.)', '', t)
    t = re.sub(r'(?<=~)[ \t]+(?=\d)', '', t)
    return re.sub(r'(?<=\()[ \t]+|[ \t]+(?=\))', '', t)


def lines_of(chars):
    """글자들을 줄로 묶고, 글자 사이 틈으로 띄어쓰기를 되살린다."""
    chars = [c for c in chars if c['text'].strip() or c['text'] == ' ']
    chars.sort(key=lambda c: (round(c['top']), c['x0']))
    rows = []
    for c in chars:
        mid = (c['top'] + c['bottom']) / 2
        for r in rows:
            if abs(r['mid'] - mid) < max(2.0, 0.45 * r['size']):
                r['chars'].append(c)
                break
        else:
            rows.append({'mid': mid, 'size': c['size'], 'chars': [c]})
    out = []
    for r in sorted(rows, key=lambda r: r['mid']):
        cs = sorted(r['chars'], key=lambda c: c['x0'])
        # 두 번 찍어 굵게 보이게 한 글자(가짜 굵게)는 하나만
        dd = []
        for c in cs:
            if dd and c['text'] == dd[-1]['text'] and abs(c['x0'] - dd[-1]['x0']) < 0.35 * c['size']:
                dd[-1]['fake_bold'] = True
                continue
            dd.append(c)
        cs = dd
        text, prev = '', None
        for c in cs:
            if c['text'] == ' ':
                if not text.endswith(' '):
                    text += ' '
                prev = c
                continue
            if prev is not None and prev['text'] != ' ' and c['x0'] - prev['x1'] > 0.22 * c['size'] and not text.endswith(' '):
                text += ' '
            text += c['text']
            prev = c
        sizes = Counter(round(c['size'], 1) for c in cs if c['text'].strip())
        size = sizes.most_common(1)[0][0] if sizes else r['size']
        bold = sum(1 for c in cs if c.get('fake_bold') or re.search(r'bold|black|heavy|headline|gothic-?b', c.get('fontname', ''), re.I)) > len(cs) / 2
        t = re.sub(r'\s+', ' ', text).strip()
        t = tidy(t)
        if t:
            out.append({'text': t, 'x0': cs[0]['x0'], 'x1': cs[-1]['x1'], 'top': min(c['top'] for c in cs), 'bottom': max(c['bottom'] for c in cs), 'size': size, 'bold': bold})
    return out


def table_md(page, tb):
    """표를 | 표 | 줄로. 합친 칸은 < (왼쪽과) ^ (위와)."""
    rows = tb.rows
    # 열 경계: 잡힌 칸들의 왼쪽 끝을 모아 정한다(pdfplumber의 columns는 합친 칸에서 어긋난다)
    lefts = sorted({round(c[0], 1) for r in rows for c in r.cells if c is not None})
    edges = []
    for x in lefts:
        if not edges or x - edges[-1] > 1.0:
            edges.append(x)
    edges.append(tb.bbox[2])
    xs = [(edges[k], 0, edges[k + 1], 0) for k in range(len(edges) - 1)]
    grid, origin = [], []
    for i, row in enumerate(rows):
        g, o = [], []
        for j, cell in enumerate(row.cells):
            if cell is not None:
                txt = page.crop(cell).extract_text(x_tolerance=1.5) or ''
                txt = '<br>'.join(tidy(s.strip()) for s in txt.split('\n') if s.strip()).replace('|', '／')
                g.append(txt or ' ')
                o.append(cell)
                continue
            mark, org = '', None
            colmid = ((xs[j][0] + xs[j][2]) / 2) if xs and j < len(xs) else None
            rowmid = (row.bbox[1] + row.bbox[3]) / 2
            if j > 0 and o[j - 1] is not None and colmid is not None and o[j - 1][2] > colmid:
                mark, org = '<', o[j - 1]
            elif i > 0 and j < len(origin[i - 1]) and origin[i - 1][j] is not None and origin[i - 1][j][3] > rowmid:
                mark, org = '^', origin[i - 1][j]
            if not mark and xs and j < len(xs):
                # 잡히지 않은 합친 칸: 열 폭 × 행 높이에서 글을 직접 읽는다. 위 칸과 같은 글이면 위와 합친 칸
                rect = (xs[j][0], row.bbox[1], xs[j][2], row.bbox[3])
                try:
                    txt = (page.crop(rect).extract_text(x_tolerance=1.5) or '').strip()
                except Exception:
                    txt = ''
                txt = '<br>'.join(tidy(x.strip()) for x in txt.split('\n') if x.strip()).replace('|', '／')
                k = i - 1
                while k >= 0 and grid[k][j] == '^':
                    k -= 1
                above = grid[k][j] if k >= 0 else ''
                if txt and i > 0 and above == txt:
                    mark, org = '^', rect
                elif txt:
                    mark, org = txt, rect
                else:               # 빈 합친 칸: 위가 있으면 위와, 없으면 왼쪽과
                    mark, org = ('^', rect) if i > 0 else ('<' if j > 0 else ' ', rect)
            g.append(mark or ' ')
            o.append(org)
        grid.append(g)
        origin.append(o)
    if not grid:
        return [], 0
    width = max(len(r) for r in grid)
    grid = [r + [' '] * (width - len(r)) for r in grid]
    head = 2 if len(grid) > 2 and '<' in grid[0] and '^' in grid[1] else 1
    out = ['| ' + ' | '.join(r) + ' |' for r in grid]
    out.insert(head, '|' + '---|' * width)
    return out, len(grid)


def classify(ln, body):
    t = ln['text']
    big = ln['size'] >= body + 0.8
    if RE_PAGENO.match(t):
        return 'pageno'
    if RE_CHAPTER.match(t) and (big or ln['bold']):
        return 'chapter'
    if (RE_SECTION.match(t) or RE_SECTION_NODOT.match(t)) and (big or ln['bold']):
        return 'section'
    if RE_SUB.match(t) and (big or ln['bold']):
        return 'sub'
    if RE_MARK.match(t) or RE_SECTION.match(t) or RE_SUB.match(t):
        return 'item'
    if ln['size'] >= body * 1.25:
        return 'heading'
    return 'text'


def read(pdf_path):
    pdf = pdfplumber.open(pdf_path)
    pages, all_sizes, scanned = [], Counter(), []
    for pno, page in enumerate(pdf.pages, 1):
        tables = []
        try:
            tables = [t for t in page.find_tables() if len(t.rows) >= 2 and len(t.rows[0].cells) >= 2]
        except Exception:
            pass
        boxes = [t.bbox for t in tables]
        inside = lambda c: any(b[0] - 1 <= c['x0'] and c['x1'] <= b[2] + 1 and b[1] - 1 <= c['top'] and c['bottom'] <= b[3] + 1 for b in boxes)
        chars = [c for c in page.chars if not inside(c)]
        if not page.chars:
            scanned.append(pno)
        lines = lines_of(chars)
        for ln in lines:
            all_sizes[ln['size']] += len(ln['text'])
        pages.append({'page': page, 'no': pno, 'lines': lines, 'tables': tables, 'width': page.width})
    body = all_sizes.most_common(1)[0][0] if all_sizes else 10.0

    # 여러 쪽 위·아래에 되풀이되는 머리말·꼬리말
    edge = Counter()
    for p in pages:
        for ln in p['lines'][:1] + p['lines'][-1:]:
            edge[ln['text']] += 1
    repeat = {t for t, n in edge.items() if n >= 3 and len(pages) >= 3}

    blocks_all, md = [], []
    title = None
    for p in pages:
        items = [('line', ln['top'], ln) for ln in p['lines'] if ln['text'] not in repeat]
        items += [('table', t.bbox[1], t) for t in p['tables']]
        items.sort(key=lambda x: x[1])
        right = max((ln['x1'] for ln in p['lines']), default=p['width'])
        blocks, prev = [], None
        md.append(f'<!-- {p["no"]}쪽 -->')
        ends = [ln for ln in p['lines'] if re.search(r'(\.{2,}|…|·{2,}|\s)\d{1,3}$', ln['text'])]
        if len(p['lines']) >= 6 and len(ends) >= 0.5 * len(p['lines']):
            # 차례 쪽: 장·절 차례만 참고로 남긴다(쪽 번호·점선은 뺀다)
            md.append('<!-- 차례 쪽(참고용, 문서에 넣지 않음) -->')
            md += ['> ' + re.sub(r'[\s.·…]+\d{1,3}$', '', ln['text']) for ln in p['lines'] if not RE_PAGENO.match(ln['text'])]
            blocks_all.append({'page': p['no'], 'toc': True, 'blocks': [{'t': 'toc', 'text': ln['text']} for ln in p['lines']]})
            continue
        for kind, _, obj in items:
            if kind == 'table':
                rows, n = table_md(p['page'], obj)
                if rows:
                    blocks.append({'t': 'table', 'rows': rows})
                prev = None
                continue
            ln = obj
            c = classify(ln, body)
            if c == 'pageno':
                continue
            text = ln['text']
            for a, b in NORM.items():
                if text.startswith(a):
                    text = b + text[1:]
            if title is None and p['no'] <= 2 and ln['size'] >= body * 1.3 and c in ('heading', 'text', 'chapter'):
                title = text
            # 앞 줄에 이어지는 줄: 기호·제목이 아니고, 앞 줄이 오른쪽 끝까지 찼을 때
            if c == 'text' and prev is not None and prev['t'] in ('text', 'item') and prev['x1'] >= right - 3 * body and abs(ln['size'] - prev['size']) < 0.6 and ln['top'] - prev['bottom'] < 1.2 * body:
                prev['text'] += ' ' + text
                prev['x1'], prev['bottom'] = ln['x1'], ln['bottom']
                continue
            b = {'t': c, 'text': text, 'size': ln['size'], 'bold': ln['bold'], 'x0': ln['x0'], 'x1': ln['x1'], 'bottom': ln['bottom']}
            blocks.append(b)
            prev = b
        for b in blocks:
            if b['t'] == 'table':
                md += [''] + b['rows'] + ['']
            elif b['t'] == 'chapter':
                md += ['', '## ' + b['text']]
            elif b['t'] == 'section':
                md += ['', '### ' + b['text']]
            elif b['t'] in ('sub', 'heading'):
                md += ['', '#### ' + b['text']]
            else:
                md.append(b['text'])
        blocks_all.append({'page': p['no'], 'blocks': [{k: v for k, v in b.items() if k in ('t', 'text', 'rows', 'size', 'bold')} for b in blocks]})

    flat = [b.get('text', '') for pg in blocks_all for b in pg['blocks']]
    joined = '\n'.join(flat)
    official = {}
    for key, pat in [('수신', r'^수\s*신\s*[:：]?\s*(.+)'), ('제목', r'^제\s*목\s*[:：]?\s*(.+)'), ('경유', r'^경\s*유\s*[:：]?\s*(.+)')]:
        m = next((re.match(pat, t) for t in flat if re.match(pat, t)), None)
        if m:
            official[key] = m.group(1).strip()
    official['관련'] = [t for t in flat if re.search(r'관련\s*[:：]|^\d+\.\s*관련', t)][:5]
    official['기한'] = [t for t in flat if re.search(r'까지|기한|마감', t) and re.search(r'\d{1,2}\s*[.월]\s*\d{1,2}', t)][:8]
    official['제출'] = [t for t in flat if re.search(r'제출|회신|보고', t)][:8]
    official['붙임'] = [t for t in flat if re.match(r'^붙\s*임', t)][:5]
    official = {k: v for k, v in official.items() if v}
    if official.get('수신') and official.get('제목'):
        kind, why = '공문', '수신·제목 줄'
        info_title = official['제목']
    elif re.search(r'학부모님|가정통신|회신서|보호자', joined):
        kind, why = '가정통신문', '학부모 안내 말'
    elif any(b['t'] == 'chapter' for pg in blocks_all for b in pg['blocks']) or re.search(r'계획', title or ''):
        kind, why = '계획서', '장 제목(Ⅰ.)·계획 제목'
    else:
        kind, why = '알 수 없음', ''
    title = locals().get('info_title') or title
    n_tables = sum(1 for pg in blocks_all for b in pg['blocks'] if b['t'] == 'table')
    info = {'원본': Path(pdf_path).name, '쪽': len(pages), '종류_추정': kind, '근거': why, '제목_추정': title, '본문_글자': body,
            '표': n_tables, '글자층_없는_쪽': scanned, '공문_요점': official, 'pages': blocks_all}
    head = ['---', f'원본: {info["원본"]}', f'쪽: {info["쪽"]}', f'종류 추정: {kind}' + (f' ({why})' if why else ''),
            f'제목 추정: {title or "?"}', f'본문 글자: {body}pt', f'표: {n_tables}개']
    if scanned:
        head.append(f'글자 층 없는 쪽(스캔·그림, 쪽을 보고 읽을 것): {", ".join(map(str, scanned))}')
    head.append('---')
    if official and kind == '공문':
        head += ['', '## 읽은 요점 (공문)', '']
        for k, v in official.items():
            for x in (v if isinstance(v, list) else [v]):
                head.append(f'- {k}: {x}')
    text = '\n'.join(head + [''] + md)
    text = re.sub(r'\n{3,}', '\n\n', text)
    return info, text


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    info, text = read(str(src))
    (out / 'PDF읽기.md').write_text(text + '\n', encoding='utf-8')
    (out / 'PDF읽기.json').write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'PDF 읽기: {info["원본"]} {info["쪽"]}쪽, 종류 추정 {info["종류_추정"]}, 표 {info["표"]}개'
          + (f', 글자 층 없는 쪽 {info["글자층_없는_쪽"]}' if info['글자층_없는_쪽'] else ''))
    print(f'→ {out / "PDF읽기.md"}, {out / "PDF읽기.json"}')


if __name__ == '__main__':
    main()
