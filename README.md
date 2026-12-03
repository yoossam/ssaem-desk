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
| (아직 없음) | |
