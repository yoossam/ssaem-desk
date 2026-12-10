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

## 설치 (Claude Code, Codex, Gemini CLI, Claude 앱)

각 앱 안에서 바로 설치한다. 쌤데스크는 Agent Skills 형식(`SKILL.md`)이라 어느 앱이나 같은 폴더를 읽는다.

- **Claude Code**: `/plugin marketplace add yoossam/claude-skills` → `/plugin install ssaem-desk@ssaem-desk`
- **Codex**: `$skill-installer https://github.com/yoossam/claude-skills/tree/main/skills/ssaem-desk`
- **Gemini CLI**: `gemini extensions install https://github.com/yoossam/claude-skills`
- **Claude 앱(채팅)**: `node skills/ssaem-desk/scripts/install.js --zip`으로 만든 ZIP을 설정 → 기능 → 스킬에 올린다
- **한 번에**: 저장소를 받아 `node skills/ssaem-desk/scripts/install.js` (있는 에이전트를 모두 찾아 넣음)

자세한 것은 [쌤데스크 설치](skills/ssaem-desk/README.md#6-설치-claude-code-codex-gemini-cli-claude-앱-어디서나). 저장소 폴더를 그대로 열면 Claude Code는 `.claude/skills/`, Codex·Gemini CLI는 `.agents/skills/`에서 쌤데스크를 찾는다.

## 스킬 목록

| 스킬 | 설명 |
|------|------|
| `hwp-template-fill` | 한글 양식(.hwp/.hwpx)의 표·서식은 그대로 두고 칸만 채움 (수업지도안 등) |
| `hwpx-format-clone` | .hwpx 양식을 복제해 본문만 바꾸는 엔진 (`hwp-template-fill`이 사용) |
| [`ssaem-desk`](skills/ssaem-desk/README.md) (쌤데스크) | 선생님 책상 하나에서 공문서부터 교수·학습 과정안까지 관리하는 학교 문서 비서. 작년 문서·받은 공문·받은 양식·PDF 붙임·메모에서 출발해 교수·학습 과정안, 학교 계획서, 공문서를 학교가 받는 형식 그대로 한글 파일(.hwpx)로. 작년 문서는 연도·날짜·요일을 올해로 맞추고 바뀐 사실만 묻는다(글자 모양 그대로). 받은 공문은 할 일 표(기한 D-day)와 회신 기안·계획서·가정통신문 틀로, 기한·기안 올릴 날·운영 기간은 일정표와 구글 캘린더로. 공문 한 건은 폴더 하나에서 계획 → 안내장 → 실적·사진 → 결과 보고까지. 붙임 엑셀 양식은 서식 그대로 채우고, 제출 파일 이름은 '공문 이름(학교)'. 작업함의 샘플 폴더에 둔 학교 문서 중 가장 비슷한 것을 바탕으로 새 문서를 만들고, 한 건마다 폴더로 관리한다(넣는곳의 새 파일도 자동 확인). 처음 쓰는 문서는 틀을 모아 빠진 것만 묻고 만든다. 지도안은 학교 양식 그대로(칸 채우기·바꿔 쓰기, 성취기준 원문 대조), 계획서·기안문·가정통신문은 새로 짜고 공문은 에듀파인 본문도 준다. 100점 자체 평가와 보완 (Node만 필요, 쪽 그림·.hwp는 선택) |

## 쌤데스크 한눈에 보기

**선생님 책상 하나에서, 공문서부터 교수·학습 과정안까지.**

| 무엇을 셌나 | 혼자 할 때 | 쌤데스크 | 차이 |
|---|:---:|:---:|:---:|
| 일 하나에 선생님이 직접 하는 단계 | 4~7단계 | **2~3단계** | 약 절반 |
| 편의성 점수 (100점 만점) | 53점 | **90점** | +37점 |

- 남는 2~3단계는 부탁하기, 학교만 아는 사실(예산·인원·날짜) 답하기, 한글에서 열어 확인하기입니다. 기한·일정 관리는 0~1단계입니다.
- 학교 일 8가지(공문 정리·일정·작년 계획서·기안·가정통신문·결과 보고·지도안·엑셀 양식)를 모두 더하면 42단계 → 18~19단계(약 55% 줄어듦)입니다.
- 편의성 점수는 만든 사람이 매긴 **자체 평가**입니다. 시간을 잰 것은 아니고, 학교와 문서에 따라 다릅니다.

자세한 점수표와 예시: [사용 설명서](skills/ssaem-desk/사용법.md#얼마나-편해지나-편의성-점수표)


작년 문서, 받은 양식, 메모에서 출발해 교수·학습 과정안, 계획서, 공문서를 한 스킬로. 작년 문서는 **새해 맞춤 → 바뀐 사실만 묻기 → 부분 바꾸기**, 처음 쓰는 문서는 **틀 → 준비 점검 → 빈 곳만 묻기 → 만들기**. 모르는 건 ○로.

| 계획서 | 기안문 | 가정통신문 |
|---|---|---|
| ![계획서](skills/ssaem-desk/docs/sample-plan.png) | ![기안문](skills/ssaem-desk/docs/sample-official.png) | ![가정통신문](skills/ssaem-desk/docs/sample-letter.png) |

[![지도안 설명](skills/ssaem-desk/docs/overview-top.png)](skills/ssaem-desk/README.md)

**사용 설명서 (선생님용: 예시, 편의성 점수표, 어디까지 되나)**: [skills/ssaem-desk/사용법.md](skills/ssaem-desk/사용법.md)

스펙·적용 방법·설명서: [skills/ssaem-desk/README.md](skills/ssaem-desk/README.md)

## 출처

- `hwp-template-fill`, `hwpx-format-clone`: [riedle03/hwp-lesson-plan-skills](https://github.com/riedle03/hwp-lesson-plan-skills) (커밋 80acad1, MIT 라이선스 — `third_party/hwp-lesson-plan-skills.LICENSE`). 원본을 가져온 뒤 고쳐 쓰고 있음.
  - `.hwp`(구형) 양식은 [NomaDamas/k-skill](https://github.com/NomaDamas/k-skill)의 `rhwp-edit` 스킬이 따로 필요.
  - `.hwpx` 처리에 Python, 검증에 Node.js 18 이상이 필요.
- `ssaem-desk`(쌤데스크)의 계획서·공문서 바탕(`assets/base.hwpx`)·생김새·문서 규칙(`references/문서_규칙.md`)과 쪽 그림·.hwp 변환·전후 목록 도구: [yoorrard/hangeul-gosu](https://github.com/yoorrard/hangeul-gosu) (MIT, © 2026 유영재 — `third_party/hangeul-gosu.LICENSE`)에서 가져와 고침. 렌더러 rhwp(MIT), python-hwpx(Apache-2.0)는 각자 내려받음.
