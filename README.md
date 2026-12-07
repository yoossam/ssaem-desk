# claude-skills

내가 만들거나 모은 Claude 스킬 모음.

## 구조

```
skills/
  <스킬-이름>/
    SKILL.md        # 필수: 맨 위 frontmatter(name, description) + 지침
    scripts/        # 선택: 스킬이 쓰는 스크립트
    references/     # 선택: 참고 문서
    assets/         # 선택: 템플릿·이미지 등
```

## 스킬 추가하기

1. `skills/` 아래에 스킬 이름으로 폴더를 만든다.
2. 그 안에 `SKILL.md`를 만든다:

```markdown
---
name: my-skill
description: 이 스킬이 무엇을 하고 언제 써야 하는지 한두 문장.
---

# my-skill

지침 본문...
```

## 내 컴퓨터에서 쓰기

Claude Code에서 쓰려면 스킬 폴더를 `~/.claude/skills/` 아래로 복사(또는 링크)한다.

## 스킬 목록

| 스킬 | 설명 |
|------|------|
| `hwp-template-fill` | 한글 양식(.hwp/.hwpx)의 표·서식은 그대로 두고 칸만 채움 (수업지도안 등) |
| `hwpx-format-clone` | .hwpx 양식을 복제해 본문만 바꾸는 엔진 (`hwp-template-fill`이 사용) |
| [`lesson-plan-hwpx`](skills/lesson-plan-hwpx/README.md) | 학교 양식 그대로 초등 교수·학습 과정안(.hwpx). 선택형 질의응답으로 뼈대를 정하고, 약안은 칸 채우기·세안은 전 지도안 바꿔 쓰기, 성취기준 원문 대조·쪽 그림 검사·100점 자체 평가와 보완까지 (Node만 필요, 쪽 그림·.hwp는 선택) |

## lesson-plan-hwpx 한눈에 보기

[![lesson-plan-hwpx 설명](skills/lesson-plan-hwpx/docs/overview-top.png)](skills/lesson-plan-hwpx/README.md)

스펙·적용 방법·설명서: [skills/lesson-plan-hwpx/README.md](skills/lesson-plan-hwpx/README.md)

## 출처

- `hwp-template-fill`, `hwpx-format-clone`: [riedle03/hwp-lesson-plan-skills](https://github.com/riedle03/hwp-lesson-plan-skills) (커밋 80acad1, MIT 라이선스 — `third_party/hwp-lesson-plan-skills.LICENSE`). 원본을 가져온 뒤 고쳐 쓰고 있음.
  - `.hwp`(구형) 양식은 [NomaDamas/k-skill](https://github.com/NomaDamas/k-skill)의 `rhwp-edit` 스킬이 따로 필요.
  - `.hwpx` 처리에 Python, 검증에 Node.js 18 이상이 필요.
- `lesson-plan-hwpx`의 쪽 그림·.hwp 변환·전후 목록 도구: [yoorrard/hangeul-gosu](https://github.com/yoorrard/hangeul-gosu) (MIT, © 2026 유영재)에서 옮겨 고침. 렌더러 rhwp(MIT), python-hwpx(Apache-2.0)는 각자 내려받음.
