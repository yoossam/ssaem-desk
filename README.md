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
| `lesson-plan-hwpx` | 학교 지도안 양식 등록 + 메모만으로 초등 교수·학습 과정안을 채워 .hwpx로 내보냄. 긴 세안은 전에 쓴 지도안을 바탕으로 바꿔 씀 (2022 개정 성취기준 원문 포함, Node만 필요) |

## 출처

- `hwp-template-fill`, `hwpx-format-clone`: [riedle03/hwp-lesson-plan-skills](https://github.com/riedle03/hwp-lesson-plan-skills) (커밋 80acad1, MIT 라이선스 — `third_party/hwp-lesson-plan-skills.LICENSE`). 원본을 가져온 뒤 고쳐 쓰고 있음.
  - `.hwp`(구형) 양식은 [NomaDamas/k-skill](https://github.com/NomaDamas/k-skill)의 `rhwp-edit` 스킬이 따로 필요.
  - `.hwpx` 처리에 Python, 검증에 Node.js 18 이상이 필요.
