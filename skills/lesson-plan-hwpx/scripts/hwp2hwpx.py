# -*- coding: utf-8 -*-
"""HWP(5.0) 지도안·양식을 HWPX로 바꾼다. 선생님이 준 양식·전 지도안이 .hwp일 때 dump·채우기 전에 쓴다.

    python hwp2hwpx.py 지도안.hwp [지도안.hwpx]

- python-hwpx(Apache-2.0)의 HWP 5.0 읽기를 쓴다(pip install python-hwpx).
- 원본 .hwp는 건드리지 않는다. 바꾼 파일은 작업 폴더에 따로 둔다.
- 배포용·암호 문서는 못 바꾼다. 바꾼 파일도 한글에서 한 번 열어 모양이 같은지 본다(선생님께 부탁).
- 바꾸지 못하면 한글에서 '다른 이름으로 저장 → HWPX'로 저장해 달라고 한다. 그 전에 양식을 버리고 새로 짜지 않는다.

출처: 한글 고수(hangeul-gosu, https://github.com/yoorrard/hangeul-gosu, MIT, (c) 2026 유영재)의 tools/hwp2hwpx.py를 옮김.
"""
import sys, os, subprocess


def convert(src, dst=None):
    dst = dst or os.path.splitext(src)[0] + '.hwpx'
    if os.path.abspath(src) == os.path.abspath(dst):
        raise RuntimeError('원본과 같은 경로에 쓸 수 없습니다')
    code = ('import sys\n'
            'from hwpx.document import HwpxDocument\n'
            'd = HwpxDocument.open(sys.argv[1]); d.save(sys.argv[2])\n')
    # 다른 폴더에서 따로 돌린다(이 폴더의 파일이 'hwpx' 꾸러미 이름을 가리지 않게)
    r = subprocess.run([sys.executable, '-I', '-c', code, os.path.abspath(src), os.path.abspath(dst)],
                       capture_output=True, text=True, encoding='utf-8', errors='replace', cwd=os.path.expanduser('~'))
    if r.returncode or not os.path.exists(dst):
        err = (r.stderr or r.stdout).strip().splitlines()[-1:] or ['']
        hint = 'python-hwpx가 없습니다: pip install python-hwpx' if 'No module named' in err[0] else err[0][:200]
        raise RuntimeError(f'HWP를 HWPX로 바꾸지 못했습니다({hint}). 한글에서 HWPX로 저장해 달라고 합니다.')
    return dst


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    try:
        print('바꿈 →', convert(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None))
    except RuntimeError as e:
        sys.exit(str(e))
