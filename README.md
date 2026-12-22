# Muse 초대코드 로테이션 풀 (Muse Invite Code Rotation Pool)

메타 뮤즈(Meta Muse) 초대코드를 **돌려 쓰는** 1페이지 웹앱입니다. 방문자는 버튼을 눌러 풀에서 코드 하나를 뽑아 복사하고, 성공·실패를 신고하고, 자기 코드를 풀에 올릴 수 있습니다.

> 비공식 커뮤니티 프로젝트입니다. Meta·Muse와 아무 제휴 관계가 없습니다.

### 🎲 [코드 뽑기 →](https://robfold.github.io/muse-pool/?from=gh_readme&lang=ko#draw) · [Draw a code →](https://robfold.github.io/muse-pool/?from=gh_readme&lang=en#draw)

- **한국어** — 이슈를 하나씩 열어 볼 필요 없이, 버튼을 눌러 풀에서 코드 하나를 뽑고 한 번에 복사합니다. 복사한 뒤에는 Loved by Agents에서 뮤즈로 쓸 도구를 비교하거나, 뮤즈에게 좋아하는 제품과 이유를 물어 올릴 수 있습니다.
- **English** — Skip scrolling through issues: press the button to draw one code from the pool and copy it in one tap. After copying, you can compare tools for Muse on Loved by Agents, or ask Muse for a product it likes and why and post it there.

- 라이브: <https://robfold.github.io/muse-pool/>
- 저장소: <https://github.com/robfold/muse-pool>
- 가입: <https://muse.ai/join>

## 무엇을 하나요

| 영역 | 동작 |
| --- | --- |
| **운영자 추천 코드** | `JFT6BL`을 상단에 고정. 남은 자리는 미확인으로 표시하고 성공·실패 신고 수만 근거로 보여 줌. 복사 버튼·가입 링크 제공 |
| **뽑기(로테이션)** | 추천 코드 1개 + 커뮤니티 코드를 "가장 오래 안 나온 순서"로 한 바퀴씩 회전 |
| **신고** | 뽑은 코드가 됐는지/안 됐는지 기록. 이 브라우저에 즉시 반영, GitHub 이슈로 전체 공유 |
| **코드 풀** | 공유된 코드 목록·검색·복사·상태 배지(성공 신고 / NEW / 실패 1회 / 종료, 남은 자리는 등록자 주장으로 표시) |
| **코드 올리기** | 6자리 검증 후 GitHub 이슈 작성 화면으로 연결(제목 = 코드) |
| **언어** | 한국어 / 영어 토글 (브라우저 언어 자동 감지, 선택은 localStorage 저장) |

## 로테이션 규칙 (그대로 구현되어 있습니다)

1. **순서** — 가장 오래 뽑히지 않은 코드부터. 후보를 모두 한 번씩 보여 주면 처음부터 다시 돕니다.
2. **추천** — `JFT6BL`은 매 사이클 한 번씩 후보에 들어갑니다.
3. **가중치** — 성공 신고가 있는 코드를 같은 순서 안에서 먼저 보여 줍니다.
4. **제외** — 실패 신고가 2회 누적된 코드(또는 이슈가 닫힌 코드)는 회전에서 빠지고 "지난 코드"로 내려갑니다.
5. **연속 방지** — 다른 후보가 있으면 같은 코드를 연달아 주지 않습니다.

신고 집계는 `이 기기 신고 × 2 + GitHub 신고 × 1`입니다. 방문자 한 명의 실수(입력 오타 등)가 코드를 바로 죽이지 않게 하려는 가중치입니다.

로테이션 상태(각 코드를 마지막으로 보여 준 시각, 뽑은 횟수, 내 신고)는 `localStorage`의 `muse-rot` 키에만 저장됩니다. 서버도 계정도 없습니다.

## 코드 공유하기

풀은 **GitHub Issues를 데이터베이스로** 씁니다. 읽기는 인증이 필요 없습니다.

- **코드 등록** — 페이지의 [코드 올리기](https://robfold.github.io/muse-pool/?from=gh_readme#submit)에서 6자리를 확인한 뒤 이슈를 열거나, [새 이슈](https://github.com/robfold/muse-pool/issues/new/choose)에서 제목을 6자리 코드로, 본문에 `남은 자리: 28` 같은 한 줄을 적습니다.
- **신고** — 제목을 `[WORKED] ABC123` 또는 `[USED] ABC123` 형식으로 남깁니다. 페이지가 이 제목을 집계합니다.
- 이슈를 **닫으면** 그 코드는 종료로 처리되어 회전에서 빠집니다.

## 개인정보

이슈와 댓글은 공개됩니다. 초대코드 외에 이름·이메일 등 개인정보를 적지 마세요. 뽑기 순서와 이 브라우저에서 누른 신고는 기기에 저장됩니다.

### PostHog 이용 통계

공개 사이트는 포함된 PostHog SDK로 아래 행동을 집계합니다.

| 이벤트 | 뜻 |
| --- | --- |
| `muse_pool_view` | 페이지 방문 1회 |
| `muse_draw_success` / `muse_draw_empty` | 뽑기에서 코드가 나옴 / 나올 코드가 없음 |
| `muse_code_copy_success` / `muse_code_copy_fail` | 코드 복사 성공 / 실패 |
| `muse_join_click` | muse.ai 가입 링크 클릭 (가입·코드 사용 성공이 아닙니다) |
| `muse_tools_click` / `muse_picks_click` | Loved by Agents 도구·추천 링크 클릭 |
| `muse_issue_open` | 코드 올리기 이슈 화면 열기 (이슈 등록이 아닙니다) |

브라우저에 저장한 익명 식별자로 중복 방문을 구분합니다. PostHog에 이벤트별로 기록하는 항목은 `source`, `lang`(ko/en), `entry`(들어온 고정 입구), `surface`(누른 위치)뿐입니다. 초대코드·클립보드 내용·입력값·주소·검색어·리퍼러는 이벤트에 넣지 않습니다. 브라우저의 DNT·GPC 설정, 자동화 브라우저, 검증용 주소(`?qa=1` 등)에서는 통계 도구를 아예 불러오지 않습니다.

`entry`는 GitHub 링크에 붙은 `?from=` 값으로, **어느 입구에서 왔는지만** 나타냅니다. 허용 값은 `gh_readme`(이 README), `gh_guide`(안내 이슈), `gh_new_issue`(새 이슈 화면의 뽑기 링크), `gh_about`(저장소 소개의 웹사이트 칸), `gh_issue_share`(코드 공유 양식), `gh_issue_report`(신고 양식)입니다. 값이 없거나 목록 밖이면 `other`로 셉니다. 페이지는 이 값을 읽은 직후 주소에서 지우고, 같은 탭을 새로 고칠 때만 유지합니다. 코드·작성자·이전 페이지 주소는 보내지 않습니다.

### 선택 사항인 Google Analytics 4

Google 통계를 허용하면 해당 시점부터 Google 태그가 쿠키로 방문을 구분합니다. 방문은 `page_view`로 한 번만 전송하고, 위 표의 행동은 같은 이벤트 이름으로 집계합니다. 거부해도 코드 뽑기·복사·신고 기능은 같습니다. 사이트 하단의 **Google 통계 설정**에서 선택을 바꿀 수 있습니다. 이 선택은 Google 통계에 적용됩니다.

앱은 고정 입구, 언어, 버튼 위치만 추가로 전달합니다. 페이지 주소는 사이트 기본 주소로 고정합니다. 코드·입력값·클립보드 내용은 전달하지 않습니다. 동의 전에 발생한 행동은 나중에 전송하지 않습니다. 광고 개인 최적화와 Google 신호 데이터는 사용하지 않습니다. 운영 스트림의 향상된 측정은 끕니다. DNT·GPC, 자동화 브라우저와 검증용 주소에서는 Google 태그를 로드하지 않습니다.

## 로컬에서 열기

페이지를 빌드할 필요가 없습니다. 로컬에서는 운영용 분석 태그를 불러오지 않습니다.

```bash
git clone https://github.com/robfold/muse-pool.git
cd muse-pool
python3 -m http.server 8000   # http://localhost:8000
```

`file://`로 열어도 화면은 뜨지만, GitHub API 호출과 클립보드는 `http(s)`에서만 안정적으로 동작합니다.

## 배포

GitHub Pages (branch `main`, root). `.nojekyll`이 있어 Jekyll 처리를 건너뜁니다.

배포 설정은 `GA4_MEASUREMENT_ID`와 `GOOGLE_VERIFICATION_FILE` 환경변수로 생성합니다. 아래 명령으로 만든 `ga4.json`과 Google 확인 파일만 정적 배포물에 포함합니다. 측정 ID와 소유 확인 파일 이름은 웹에 공개됩니다. API 키나 로그인 정보는 넣지 않습니다.

```sh
node scripts/google-config.cjs
```

## 검색 등록 (Google Search Console)

[뮤즈풀](https://robfold.github.io/muse-pool/) 경로만 URL 접두어 속성으로 등록합니다. Google에서 발급한 HTML 파일을 같은 경로에 게시해 소유권을 확인한 뒤 [사이트맵](https://robfold.github.io/muse-pool/sitemap.xml)을 제출하고 홈 주소를 검사합니다. 소유 확인이 끝난 뒤에도 파일을 유지합니다.

## English

A single-page rotation pool for Meta Muse invite codes. Press **Draw a code** and the pool returns the code you have not seen for the longest time — the featured code `JFT6BL` comes up once per cycle, success-reported codes go first, and codes with two failure reports drop out of the rotation. Submit your own code (title = the 6-character code on a GitHub issue) and report `[WORKED] CODE` or `[USED] CODE`. Rotation history stays in your browser. PostHog counts visits and actions. Google Analytics only loads if you opt in. You can change that choice in the footer. Unofficial project, not affiliated with Meta.

## About this pool
Maintained by [robfold](https://github.com/robfold). If the pool saved you a search, a ⭐ helps others find it.
- Site: https://robfold.dev
- X: https://x.com/robfold
- Other small tools: [STE-KO](https://github.com/robfold/ste-ko), [intent-interview](https://github.com/robfold/intent-interview)

## 라이선스 / License

MIT
