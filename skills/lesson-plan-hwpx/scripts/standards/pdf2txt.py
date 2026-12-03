import sys, pathlib, fitz  # PyMuPDF

src = pathlib.Path(sys.argv[1])
for pdf in sorted(src.glob('*.pdf')):
    doc = fitz.open(pdf)
    text = '\n'.join(f'=====PAGE {i+1}=====\n' + p.get_text() for i, p in enumerate(doc))
    pdf.with_suffix('.txt').write_text(text, encoding='utf-8')
    print(pdf.name, doc.page_count, 'pages', len(text), 'chars')
