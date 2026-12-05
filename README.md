# 사이:다 (SAI:DA)

React, Vite, Tailwind CSS, React Router 프론트엔드와 기존 Node.js/Express, Neon PostgreSQL 백엔드를 사용하는 팀 프로젝트 협업 앱입니다. 프로젝트 도우미는 규칙 기반 답변을 제공하고 기록 분석은 기본 비활성 상태의 OpenAI 분석을 지원합니다. 마음의 편지는 직접 작성과 기본 비활성 상태의 OpenAI 문장 정리를 지원합니다.

## 로컬 실행

필수 환경변수는 프로젝트 루트의 `.env`에 둡니다. 실제 값은 출력하거나 Git에 커밋하지 마세요.

```env
DATABASE_URL=<기존 Neon 연결 문자열>
SESSION_SECRET=<32바이트 이상의 세션 비밀값>
APP_ORIGIN=http://localhost:3000
```

### 같은 출처에서 실행

기존 Neon과 마이그레이션 001~012가 적용된 환경에서 실행합니다.

```sh
npm install
npm run build
npm start
```

`http://localhost:3000`에서 React 앱을 시작하세요. 기존 HTML 화면은 복구용으로 `/legacy`와 `/login.html`에서 열 수 있습니다. `/api/health`에서 DB 연결과 마이그레이션 상태를 확인할 수 있습니다. 기존 백엔드가 3000번 포트를 사용 중이면 다른 포트와 동일한 `APP_ORIGIN`을 함께 지정하세요.

```sh
PORT=3002 APP_ORIGIN=http://localhost:3002 npm start
```

### Vite 개발 서버

두 터미널에서 각각 실행합니다.

```sh
APP_ORIGIN=http://localhost:5173 npm run dev
```

```sh
API_PROXY_TARGET=http://localhost:3000 npm run dev:client
```

브라우저에서 `http://localhost:5173`을 열면 Vite가 API 및 브랜드 이미지 요청을 Express로 전달합니다. Express는 브라우저의 요청 출처를 검사하므로 `APP_ORIGIN`을 브라우저 주소와 일치시켜야 합니다. 로컬 HTTP에서는 Express를 개발 환경으로 실행하세요. Vite 미리보기를 사용할 때는 `npm run build` 후 `npm run preview:client`를 실행하고, Express의 `APP_ORIGIN`에 미리보기 주소를 지정합니다.

## 프론트엔드 구조

- `client/src/App.jsx`에서 서버 세션 복원, 보호 라우트, 세션 만료 안내를 담당합니다.
- `client/src/Workspace.jsx`에서 사이드바, 프로필, 프로젝트 목록과 선택 상태를 담당합니다. 프로젝트 선택을 계정별로 복원하며 프로젝트를 바꾸면 해당 페이지의 작업 상태를 새로 엽니다.
- `client/src/pages/`에 `/login`, `/app/home`, `/app/tasks`, `/app/records`, `/app/assistant`, `/app/letters` 화면이 있습니다.
- `client/src/api.js`는 동일 출처 요청과 세션 만료 응답을 처리합니다. 스타일은 Tailwind CSS와 공통 CSS를 사용합니다.
- 큰 페이지 제목은 Galmuri11 Bold, 로그인 환영 문구는 Galmuri11, 나머지 UI는 Pretendard Variable을 사용합니다. WOFF2 파일은 앱과 함께 빌드합니다. SIL OFL 1.1 원문은 `/licenses/Galmuri-OFL.md`와 `/licenses/Pretendard-OFL.txt`에서 확인할 수 있습니다.

## 시연 가능한 흐름

- 계정 가입/로그인, 프로젝트 생성, 초대 코드로 팀원 참여
- 프로젝트별 업무 생성·배정·상태 변경, 제출 링크와 제출 이력
- TXT·MD·CSV 파일을 브라우저에서 읽고 미리보기 후 Mock 분석 실행
- 분석 항목 검토, 기존 업무 비교, 승인된 변경 반영
- 프로젝트 업무/제출/결정 조회를 위한 규칙 기반 개인 도우미
- 도우미에서 전환 가능한 마음의 편지 비공개 모드, 선택적 OpenAI 문장 정리와 직접 작성, 사용자 승인 후 익명 내부 편지함 전송
- 프로젝트 대시보드, 마감 상태, 내부 알림, 팀별 업무·제출·결정 근거

모든 프로젝트 API는 서버에서 로그인과 프로젝트 멤버십을 확인합니다. 대시보드 업무·제출 상태는 Neon 시각과 저장된 이력으로 계산합니다. 업무 진행 상태는 제출 여부를 자동 변경하지 않습니다.

## 파일 저장 상태

Supabase Storage 연결은 보류 상태입니다. React 화면에서 업무 결과물은 HTTPS 공유 링크로 제출합니다. 기존 파일 제출 이력과 다운로드 API는 유지됩니다.

### OpenAI 기록 분석

- `/app/records`에서 UTF-8 TXT, MD, 카카오톡 TXT·CSV를 지원합니다. 원문은 96KiB 이하이며 한 메시지는 직렬화 후 24KiB 미만이어야 합니다. CSV는 `Date, User, Message` 열을 사용합니다.
- 분석 전 앱 서버에서 예상 API 요청 횟수와 USD 비용을 계산합니다. 이 단계에서 OpenAI 호출은 발생하지 않습니다. OpenAI 전송 및 비용에 동의한 뒤 분석을 실행합니다. 긴 기록은 최대 10개 구간을 분석하고 전체 원문으로 최종 통합합니다.
- Responses API의 엄격한 JSON 스키마로 요약, 결정, 업무, 일정, 미해결 논의 및 확인 항목을 받습니다. 서버에서 원문 줄과 정확히 일치하는 인용을 검증합니다. 담당 후보는 구성원 이름과 대조하며, 실제 담당자는 승인 화면에서 선택합니다.
- 원문 파일을 Storage나 서버 로그에 보관하지 않습니다. DB에는 검토 초안, 원문 인용 및 중복 확인용 해시가 남습니다. OpenAI에는 `store: false`를 사용합니다. [OpenAI 데이터 처리 정책](https://developers.openai.com/api/docs/guides/your-data)
- 기존 분석과 검토 이력은 계속 열 수 있습니다. 관리자 승인 후 신규 업무 생성 또는 기존 업무 수정이 가능하며, 반영된 업무는 로드맵의 마일스톤에 연결할 수 있습니다.
- 실제 사용 전 마이그레이션 015를 적용합니다. 모델 요금과 프로젝트 사용 한도를 확인하고 별도 사용 승인을 받은 뒤 서버에 `OPENAI_API_KEY`를 설정하고 `OPENAI_ENABLED`, `OPENAI_COST_CONFIRMED`, `OPENAI_RECORD_ANALYSIS_ENABLED`를 모두 `true`로 설정합니다. 기본값은 모두 비활성입니다. [모델과 표준 요금](https://developers.openai.com/api/docs/models/gpt-5.4-mini)


## 비용·AI 설정

- 마음의 편지 OpenAI 문장 정리는 기본적으로 꺼져 있습니다. 비활성 상태에서도 직접 작성·수정·승인해서 전달할 수 있습니다.
- 운영자가 API 크레딧의 적용 모델·만료·잔액, 유료 잔액·결제 설정·자동 충전 상태와 추가 과금 가능성을 확인하고 실제 호출을 명시적으로 승인한 경우에만 서버에서 `OPENAI_ENABLED=true`, `OPENAI_COST_CONFIRMED=true`, `OPENAI_API_KEY`를 설정합니다. 비용 0원을 확신할 수 없으면 계속 비활성화합니다. API 키는 브라우저용 변수에 넣지 않습니다.
- 문장 정리에는 `gpt-5.4-mini-2026-03-17`만 사용합니다. 사용자의 외부 전송 동의 후 원문(최대 2,000자), 말투, 수신 대상 유형만 Responses API로 보냅니다. 출력은 최대 400토큰, 타임아웃은 15초이고 자동 재시도는 0회입니다.
- 요청 한도는 UTC 일자·서버 프로세스 기준으로 계정당 5회, 전체 20회입니다. 여러 인스턴스에 합산되는 한도나 결제 차단 장치가 아닙니다. 잔액은 앱에서 자동 확인하지 않습니다.
- 상담 원문과 모델 응답은 앱의 DB나 서버 로그에 기록하지 않습니다. `store: false`를 사용하며 OpenAI의 기본 오남용 모니터링 보관 정책은 별도로 적용됩니다. [OpenAI 데이터 처리 정책](https://developers.openai.com/api/docs/guides/your-data)
- Supabase Storage 및 외부 메시지 서비스는 연결하지 않습니다.
- 실제 유료 API, 예약 작업 서비스, 푸시 알림 서비스는 사용하지 않습니다.
- 공통 리마인드 스윕이 기존 `project_notifications`에 마감 알림을 기록합니다. 점검은 대시보드·알림함·로드맵 조회 시에도 실행되며, 예약 Cron은 별도 승인 전까지 비활성 상태입니다. 알림은 실시간 푸시가 아닙니다.

## 테스트

```sh
npm test
```

운영 DB에 접속하지 않는 로컬 테스트는 DB 변수를 비우고 외부 기능도 끈 상태에서 실행하세요.

```sh
DATABASE_URL= SESSION_SECRET= KAKAO_MESSAGE_ENABLED=false OPENAI_ENABLED=false OPENAI_COST_CONFIRMED=false OPENAI_RECORD_ANALYSIS_ENABLED=false npm test
```

Neon 통합 테스트는 전용 테스트 브랜치에서만 실행하세요. 루트의 `.env.reminder-test`에 테스트 DB 연결과 테스트용 세션 비밀값을 설정한 뒤, 그 DB에만 마이그레이션을 적용합니다. 테스트가 임의의 계정·프로젝트·업무를 만들고 정리합니다.

```sh
DOTENV_CONFIG_PATH=.env.reminder-test npm run db:migrate
DOTENV_CONFIG_PATH=.env.reminder-test SAIDA_RUN_DB_TESTS=true npm test
```

`.env.reminder-test`는 `.gitignore` 대상입니다. 운영 Neon 연결 문자열을 이 파일이나 일반 테스트 환경에 넣지 마세요.

Supabase Storage 연결 없이 실제 PDF/PPTX/DOCX 파일 저장과 다운로드는 시연할 수 없습니다. TXT·MD·CSV 브라우저 분석과 외부 HTTPS 링크 제출은 Storage 없이 가능합니다.

## 비밀번호 재설정

마이그레이션 013은 재설정 요청 테이블을 추가하고 019는 Resend 발송 제한 카운터를 추가합니다. 새 환경에 적용할 때는 테스트 DB에서 먼저 마이그레이션을 확인하세요. 로그인 화면에서 받은 링크는 30분 동안 한 번 사용할 수 있으며, 비밀번호 변경 시 해당 계정의 기존 로그인 세션이 종료됩니다.

### 발송 설정

Resend 발송은 기본 비활성화되어 있습니다. `RESEND_TEST_MODE=true`는 `onboarding@resend.dev`와 `RESEND_TEST_EMAIL`이 모두 설정된 경우에만 허용되며, 서버는 요청 주소와 계정 주소를 모두 대조합니다. 다른 수신자는 DB 조회와 Resend API 호출 전에 거부됩니다. Resend의 테스트 도메인은 Resend 계정 이메일로만 보낼 수 있습니다.

- `.env.resend-test`는 `.gitignore`에 포함되며, `DATABASE_URL`에는 로컬 PostgreSQL의 `saida_resend_test`만 설정합니다. 이 파일의 DB 주소는 운영 Neon이나 원격 DB로 설정하지 마세요.
- `npm run db:migrate:resend-test`는 해당 파일을 읽고 DB 호스트가 localhost이며 이름이 `saida_resend_test`인지 확인한 뒤 마이그레이션을 실행합니다. 001–019를 모두 적용합니다. 다른 호스트·DB 이름·URL query가 있으면 실행을 거부합니다.
- 테스트 계정은 로컬 앱 회원가입 화면에서 만듭니다. Resend 계정 이메일과 동일한 이메일을 사용하고, 운영 사용자의 계정이나 데이터를 복사하지 마세요.
- 발송하지 않는 준비 단계에서는 `RESEND_ENABLED=false`로 둡니다. `RESEND_TEST_MODE=true`와 `RESEND_TEST_EMAIL`을 지정해도 `RESEND_ENABLED`가 false이면 이메일은 보내지지 않습니다. 직접 테스트를 시작할 때만 로컬 `.env.resend-test`의 값을 true로 바꾸고 서버를 다시 시작하세요.
- Resend API 키는 서버 환경변수로만 두고, `VITE_` 접두사를 붙이거나 브라우저 코드에 넣지 마세요. 비밀번호 재설정 API 요청은 한 번에 한 이메일만 만들며 앱 차원에서도 5분 사용자 제한, 하루 100회·월 3,000회 상한을 적용합니다. 실패 요청도 상한에 포함합니다.
- `APP_ORIGIN`은 로컬 서버 주소입니다. 이메일 링크는 로컬에서 열어야 합니다. 비밀번호 변경 시 테스트 DB 계정의 비밀번호만 바뀌고, 그 계정의 세션만 종료됩니다.
- Vercel Production의 `RESEND_ENABLED=false`와 기존 Production 환경변수는 이 테스트를 위해 변경하지 마세요. 운영 DB와 Vercel Preview도 이번 로컬 테스트 경로에서는 사용하지 않습니다.
- 실제 사용자에게 보내려면 Resend 무료 플랜과 결제 설정을 확인하고 직접 소유한 발신 도메인을 인증해야 합니다. `onboarding@resend.dev`는 본인 계정 테스트 전용입니다.

#### 무료 로컬 PostgreSQL 설정 (macOS + Homebrew)

현재 Mac에 PostgreSQL 또는 Docker 기반 테스트 DB가 없다면 PostgreSQL은 무료 로컬 프로그램으로 설치할 수 있습니다. Homebrew의 PostgreSQL 17 formula는 `brew install postgresql@17`로 설치되고 `brew services`로 시작할 수 있습니다. [Homebrew 공식 formula](https://formulae.brew.sh/formula/postgresql%4017)

```sh
brew install postgresql@17
export PATH="$(brew --prefix postgresql@17)/bin:$PATH"
brew services start postgresql@17
createuser --pwprompt --login saida_test
createdb --owner=saida_test saida_resend_test
```

`createuser`가 물으면 로컬 전용 DB 비밀번호를 입력하세요. 그 비밀번호를 포함한 연결 주소는 VS Code에서 `.env.resend-test`에만 넣고 공유·커밋하지 마세요. 테스트 종료 후 로컬 서비스가 필요 없다면 `brew services stop postgresql@17`로 멈출 수 있습니다.

#### 로컬 발송 테스트 순서

1. `.env.resend-test`에 local DB 주소, 테스트 전용 `SESSION_SECRET`, Resend API 키, Resend 계정 이메일을 설정합니다. `RESEND_FROM_EMAIL=onboarding@resend.dev`, `RESEND_TEST_MODE=true`, `RESEND_ENABLED=false`를 유지합니다. `OPENAI_ENABLED=false`, `KAKAO_MESSAGE_ENABLED=false`도 유지합니다.
2. `npm run db:migrate:resend-test`를 실행합니다. 마이그레이션 이름이 001부터 019까지 출력되는지 확인합니다.
3. 별도 터미널에서 `DOTENV_CONFIG_PATH=.env.resend-test npm start`를 실행하고 `http://localhost:3000/login`을 엽니다. 회원가입으로 Resend 계정 이메일과 같은 테스트 전용 계정을 생성합니다.
4. 서버를 중지하고 `.env.resend-test`의 `RESEND_ENABLED=true`로 바꾼 뒤 서버를 다시 시작합니다. 비밀번호 찾기 화면에서 그 이메일을 한 번 요청합니다. 이 시점에만 Resend로 실제 이메일 한 통이 발송됩니다.
5. 메일의 링크를 같은 컴퓨터에서 열어 새 비밀번호를 입력합니다. 새 비밀번호로 로그인하고, 기존 비밀번호가 거부되는지 확인합니다. 테스트 종료 후 `RESEND_ENABLED=false`로 되돌리고 서버를 멈춥니다.
- `RESEND_FROM_EMAIL`은 Resend에서 인증된 소유 도메인의 주소여야 합니다. 도메인 인증을 위해 해당 도메인의 DNS에 Resend가 안내하는 SPF/DKIM 레코드를 추가해야 합니다. 현재 보유한 소유 도메인이 없다면 구매 없이 실제 사용자에게 보내는 설정을 완료할 수 없습니다.
- 마이그레이션 019는 앱 차원의 Resend 요청 상한을 하루 100회, 월 3,000회로 제한합니다. 실패 요청도 보수적으로 카운터에 포함합니다. Resend 측 실제 계정 사용량·요금제와 차이가 있을 수 있으므로 이 앱의 제한만으로 비용 0원을 보장하지 않습니다.
- Vercel Express 요청이 서버에서 Resend API를 직접 호출하며 무한 재시도하지 않습니다. DB에 저장되는 것은 기존 재설정 토큰 해시뿐입니다. 이메일 링크의 토큰은 URL fragment에 넣어 일반 HTTP 요청이나 서버 접근 로그로 전송되지 않습니다.

기존 SMTP 작업자도 명시적으로 SMTP 환경변수를 설정한 경우에만 사용할 수 있습니다. 아래 설정은 Resend와 별도인 기존 호환 경로입니다.

- Express와 발송 작업자에 `PASSWORD_RESET_DELIVERY=smtp`, 서비스의 HTTPS 주소인 `PASSWORD_RESET_APP_URL`, `RESET_SMTP_HOST`, `RESET_SMTP_PORT`(465 또는 587), `RESET_SMTP_USER`, `RESET_SMTP_PASSWORD`, `RESET_SMTP_FROM`을 설정합니다.
- 상시 실행 가능한 Node 환경에서 `npm run password-reset:worker`를 실행합니다. Express가 요청을 DB에 등록하고 작업자가 SMTP로 보냅니다. Vercel에 Express를 배포한다면 작업자는 별도 상시 실행이 필요합니다.
- 로컬 테스트는 Express와 작업자에 `NODE_ENV=development`, `PASSWORD_RESET_DELIVERY=console`, `PASSWORD_RESET_APP_URL=http://localhost:3000`을 설정합니다. Vite로 확인한다면 마지막 값을 브라우저에서 연 Vite 주소로 지정합니다. 가입한 `.test` 이메일 계정의 링크만 작업자 터미널에 표시합니다. SMTP 연결은 필요 없습니다.

## 프로젝트 로드맵

내 홈의 **전체 로드맵 보기** 또는 사이드바에서 프로젝트 타임라인을 엽니다. 운영 적용에는 추가 마이그레이션 `014_project_roadmap.sql`이 필요합니다. 배포할 환경에서 `npm run db:migrate`를 실행하면 마일스톤·업무 연결·이력 테이블과 알림 유형이 추가됩니다.

- 팀원은 조회할 수 있고, 프로젝트 소유자와 관리자는 추가·편집·완료 확인·삭제할 수 있습니다. 순서를 숫자로 지정하며 같은 순서인 마일스톤은 목표 마감순으로 표시합니다. 시작과 목표 마감은 한국 시간으로 입력하고 UTC 시각으로 저장합니다.
- 기존 업무는 한 마일스톤에 연결할 수 있습니다. 필수 업무의 상태가 완료이고, 제출이 필요한 업무에는 파일 또는 HTTPS 링크 제출 이력이 있어야 완료할 수 있습니다. 지각 제출은 별도로 표시하고 제출 조건에는 포함합니다. 연결 업무가 없는 발표·회의는 관리자 확인으로 완료할 수 있습니다.
- 진행률은 완료된 마일스톤 수를 전체 수로 나눕니다. 필수 조건을 충족해도 기본 완료 방식에서는 관리자가 승인해야 합니다. 자동 완료는 해당 마일스톤에서 직접 선택한 경우 조회 시 처리하며 필수 업무가 하나 이상 있어야 합니다.
- 마감 리마인드는 공통 스윕에서 생성됩니다. 완료·일정 변경 알림은 저장 시 기존 알림함에 기록됩니다. 마일스톤 삭제는 기존 업무와 제출을 보존하며 삭제 이력은 DB에 남습니다.
- API 기준 경로는 `/api/projects/:projectId/roadmap`입니다. 목록·요약은 `GET`과 `GET ?summary=1`, 생성은 `POST`, 편집·완료·삭제는 `PATCH /:milestoneId`와 `DELETE /:milestoneId`, 이력은 `GET /:milestoneId/history`를 사용합니다. 편집과 삭제에는 조회한 `revision`이 필요합니다.

## 카카오 로그인

카카오 로그인은 REST API 키로 인가 코드 흐름을 사용하며, 로그인 화면의 **카카오로 계속하기**와 로그인 후 프로필 메뉴의 계정 연결을 제공합니다. 이메일과 비밀번호 로그인은 계속 사용할 수 있습니다. 카카오 식별은 카카오 회원번호를 기준으로 하며, 이메일이 같아도 계정을 자동 연결하지 않습니다. 카카오에서 검증된 이메일을 제공하고 이미 등록된 주소라면 새 계정을 만들지 않고 기존 이메일 계정으로 로그인해 연결하도록 안내합니다. 카카오가 이메일을 제공하지 않는 경우 새 계정에는 내부용 이메일이 사용됩니다. 기존 사이:다 계정과 연결하려면 그 계정에 로그인한 다음 프로필 메뉴에서 직접 연결을 시작하세요.

로컬 Express 기본 주소에서 사용할 환경변수는 다음과 같습니다.

```env
KAKAO_REST_API_KEY=<카카오 앱 REST API 키>
KAKAO_CLIENT_SECRET=<REST API 키의 클라이언트 시크릿>
KAKAO_REDIRECT_URI=http://localhost:3000/api/auth/kakao/callback
```

카카오디벨로퍼스의 **카카오 로그인 > Redirect URI**에 `http://localhost:3000/api/auth/kakao/callback`을 정확히 등록하세요. 배포 환경에서는 서비스의 HTTPS 도메인으로 `KAKAO_REDIRECT_URI`와 등록 URI를 동일하게 설정합니다. `APP_ORIGIN`은 카카오 인증이 끝난 사용자를 돌려보낼 웹서비스 주소입니다. REST API 키와 클라이언트 시크릿은 서버의 `.env`에만 저장하세요. 서버는 OAuth 요청과 세션에서 이를 출력하지 않습니다.

Vite 개발 서버(`http://localhost:5173`)를 브라우저에서 사용할 때는 `APP_ORIGIN`을 `http://localhost:5173`으로 설정하고 Redirect URI도 `http://localhost:5173/api/auth/kakao/callback`으로 바꿔 카카오디벨로퍼스에 등록하세요. Express 기본 주소로 브라우저에서 접속하는 경우에는 위의 3000번 포트 URI를 사용합니다.

카카오디벨로퍼스의 **내 애플리케이션 → 앱 선택 → 카카오 로그인 → 동의항목**에서 **닉네임**(`profile_nickname`)을 사용하도록 설정하세요. 신규 가입은 카카오가 동의 범위 내에서 반환한 닉네임을 사용하며, 닉네임을 받을 수 없으면 기본 표시 이름을 사용합니다. 기존 기본 이름 사용자는 **카카오 알림 → 표시 이름 → 카카오 닉네임 적용**에서 직접 추가 동의를 시작할 수 있습니다. 이메일 및 카카오 로그인 사용자는 **개인 설정 → 표시 이름**에서 사이:다에 사용할 이름을 직접 변경할 수 있습니다.

토큰 교환은 PKCE S256, 세션 쿠키의 일회용 `state`, 10분 만료 검증을 사용합니다. OAuth 시작 요청도 같은 출처의 POST로 제한합니다. 카카오 로그인 신규 계정은 기존 사용자 테이블 제약을 유지하기 위해 내부용 이메일 주소를 가지며 앱 화면에는 이메일 대신 카카오 계정으로 표시합니다. 이후 해당 사용자가 이메일 로그인을 추가하는 기능은 제공하지 않습니다.

DB 변경은 추가 테이블 `user_identities` 하나를 만드는 `016_kakao_identities.sql`입니다. 기존 계정과 프로젝트·업무 데이터를 수정하거나 옮기지 않습니다. 실제 운영 DB 마이그레이션은 사전 확인 후 진행해야 합니다. `npm run db:migrate`는 016뿐 아니라 저장소의 다른 미적용 마이그레이션도 실행할 수 있으므로, 운영 DB에서는 실행 대상을 먼저 점검하세요. OpenAI 기능은 기존 비활성 설정을 유지합니다.

## STEP 2 — 카카오톡 알림 기반

`/app/settings`에서 카카오 계정 연결, `talk_message` 동의 상태, 카카오톡 알림 종류, 야간 제한, 메시지 동의 해제를 관리합니다. Kakao 로그인 세션과 메시지 API 토큰은 별도입니다. 추가 동의 OAuth는 기존 카카오 연결의 회원번호를 다시 확인하고, 동의된 토큰만 서버에서 AES-256-GCM으로 암호화해 저장합니다. `KAKAO_TOKEN_ENCRYPTION_KEY`에는 base64로 인코딩한 32바이트 키를 넣습니다. 토큰 원문은 브라우저와 로그에 보내지 않습니다. 카카오 로그인 연결 해제는 이메일 로그인 계정에서만 제공하며, 카카오 로그인만 가능한 계정은 대체 로그인 수단 없이 연결을 끊을 수 없습니다.

기존 `project_notifications` 트리거를 재사용합니다. 마이그레이션 `017_kakao_notifications.sql`은 사용자별 설정, 암호화 토큰, 내부 알림당 하나의 중복 방지 후보, 실패 상태를 추가합니다. 후보에는 내부 알림 ID와 프로젝트 멤버십 키만 두며 제목·본문·편지 원문·발신자 정보는 복사하지 않습니다. 마음의 편지 Kakao 알림은 “사이:다에 새로운 마음의 편지가 도착했어요. 내용을 확인하려면 사이:다에 로그인해 주세요.”만 사용합니다. 이 마이그레이션은 `012_dashboard_notifications.sql`, `014_project_roadmap.sql`, `016_kakao_identities.sql`이 적용된 DB를 전제로 합니다. 운영 Neon에는 직접 적용하지 않았습니다.

실제 발송은 `KAKAO_MESSAGE_ENABLED=false`가 기본값이고, 이번 STEP 2에서 발송 호출·예약 작업을 실행하지 않습니다. 앱 서버에 저장된 사용 동의만으로 발송 가능하다고 판단하지 않으며, Kakao 토큰 갱신이 가능한 조건도 별도로 표시합니다. Kakao의 토큰 응답 예시는 액세스 토큰 43,199초(약 12시간), 리프레시 토큰 5,184,000초(60일)를 보여 주며, 리프레시 토큰은 만료가 한 달 미만일 때 갱신 토큰이 재발급됩니다. 토큰이 없거나 동의가 없으면 발송 가능 상태로 표시하지 않습니다. API 어댑터는 Kakao 공식 “나에게 보내기” 기본 템플릿을 사용하며, 친구 메시지 어댑터는 권한 없이 호출할 수 없도록 차단합니다.

### Kakao 제품 범위와 현재 사용 가능 여부

| 제품 | 동의·권한·수신 대상·발신 주체 | 자동 발송·비용·현재 사이:다 범위 |
| --- | --- | --- |
| 나에게 보내기 | 사용자가 `talk_message`에 동의하고 토큰을 제공해야 합니다. 로그인 설정, 등록된 Redirect URI와 제품 링크 도메인도 필요합니다. 메시지는 본인과의 채팅으로 가고, 수신자 본인 계정이 API 발신 주체입니다. [REST 요구사항](https://developers.kakao.com/docs/ko/kakaotalk-message/rest-api) | API 호출은 본인 메모에 보내지만, Kakao는 메시지 API를 사용자 간 메시지 제품으로 설명하며 서비스가 사용자에게 자동 알림을 보내는 용도로 안내하지 않습니다. 따라서 비로그인 중 저장된 갱신 토큰으로 기술상 호출할 수 있어도 STEP 3의 자동 서비스 리마인드 수단으로 확정하지 않습니다. 사용 동의/토큰 저장 구조와 발송 어댑터만 준비했습니다. 메시지 제품 정책상 “나에게 보내기”는 발송 건수 제한이 없지만, 전체 쿼터 안내는 카카오톡 메시지 API 30,000건/일을 함께 표시하므로 앱 쿼터를 확인해야 합니다. [이용 범위](https://developers.kakao.com/docs/ko/kakaotalk-message/common), [전체 쿼터](https://developers.kakao.com/docs/ko/getting-started/quota), [서비스 알림 안내](https://developers.kakao.com/docs/ko/tutorial/message) |
| 친구에게 보내기 | 발신자와 수신자 모두 같은 앱에 연결되고 `friends`와 `talk_message`에 동의해야 합니다. 수신자 Kakao UUID와 피커/친구목록 선택 UI가 필요하고, 실제 서비스에는 추가 권한 신청·심사가 필요합니다. 발신 주체는 사용자 계정입니다. 한 번에 최대 5명입니다. [친구 메시지 조건](https://developers.kakao.com/docs/ko/tutorial/message) | 사용자 선택 없는 팀원 자동 공지는 이 API로 할 수 없습니다. 승인 전 테스트는 앱 멤버로 제한되고 하루 30건 쿼터가 있습니다. 승인이 없으면 사용 불가로 둡니다. 사이:다는 실제 발송 미구현입니다. |
| 알림톡 | 메시지를 보내는 서비스 사업자가 주체이고, 채널 친구가 아닌 고객에게도 정보성 메시지를 보낼 수 있습니다. 카카오톡 채널을 비즈니스 채널로 전환하고 홈 공개와 고객센터 정보를 설정해야 합니다. 공식 딜러사 계약, 발송 연동, 승인 템플릿 심사가 필요합니다. [알림톡 시작 조건](https://kakaobusiness.gitbook.io/main/ad/infotalk) | 자동 정보 전달이 가능한 비즈메시지 제품입니다. 수신자에게 적법하게 확보한 전화번호가 필요하며, 딜러사별 계약과 발송 단가가 있어 0원 조건을 보장할 수 없습니다. 사이:다 미연동입니다. [템플릿 심사](https://kakaobusiness.gitbook.io/main/ad/infotalk/audit) |
| 카카오톡 공유 | JavaScript SDK와 등록한 JavaScript 도메인·제품 링크 도메인이 필요합니다. 사용자가 직접 공유를 시작하고 카카오톡 화면에서 친구/채팅방을 선택합니다. 별도 카카오 로그인이나 사용 권한 신청은 필요 없습니다. [웹 공유 설정](https://developers.kakao.com/docs/ko/tutorial/js-share) | 사용자가 고른 대상에게 수동 공유하는 기능으로 자동 알림에 맞지 않고, REST API도 없습니다. 월 기본 제공량 초과 시 유료 API 요금이 발생할 수 있습니다(현재 추가 쿼터 10원/건 할인은 2027-12-31까지 안내됨). 사이:다 미연동입니다. [쿼터와 요금](https://developers.kakao.com/docs/ko/getting-started/quota) |

카카오톡 메시지의 Kakao 로그인 추가 동의는 `scope=talk_message`로 요청하고 응답에서 동의 내역을 확인합니다. Kakao Developers의 [동의항목 안내](https://developers.kakao.com/docs/ko/kakaologin/utilize)에 따르면 `talk_message`는 필수 동의를 설정할 수 없고, 선택/이용 중 동의와 기능 제한 또는 권한 신청 조건이 적용됩니다. 현재 앱의 권한 심사 상태는 이 저장소에서 알 수 없으므로, 멤버 제한이 없는 실제 서비스 기능으로 보고하지 않습니다.

### STEP 2 환경변수 및 Kakao Developers 설정

```env
KAKAO_REST_API_KEY=<REST API 키>
KAKAO_CLIENT_SECRET=<REST API 클라이언트 시크릿>
KAKAO_REDIRECT_URI=http://localhost:3000/api/auth/kakao/callback
KAKAO_MESSAGE_ENABLED=false
KAKAO_TOKEN_ENCRYPTION_KEY=<base64로 인코딩한 32바이트 키>
```

로컬 Redirect URI는 `http://localhost:3000/api/auth/kakao/callback`입니다. 배포 주소를 쓰면 `https://<서비스 도메인>/api/auth/kakao/callback`을 `KAKAO_REDIRECT_URI`와 Kakao Developers **카카오 로그인 > Redirect URI**에 똑같이 등록합니다. `APP_ORIGIN`은 로그인 후 돌아갈 앱 주소입니다. Developers에서 카카오 로그인 사용 설정, `talk_message` 선택/이용 중 동의, Redirect URI, **제품 링크 관리 > 웹 도메인**을 확인하세요. 실제 외부 이용자에 대해 `talk_message` 권한이 필요한지와 제한 기능/심사 여부를 앱 관리자 화면에서 확인해야 합니다. 키나 토큰을 브라우저 변수로 옮기거나 콘솔에 출력하지 마세요.

`017_kakao_notifications.sql`은 이번 단계의 기존 스키마 전제입니다. 운영 Neon은 017까지 적용된 것으로 확인됐습니다. `KAKAO_MESSAGE_ENABLED`는 `.env.example`에서 `false`로 시작하며, 이번 단계에서 참으로 바꾸지 않습니다. `OPENAI_ENABLED`, `OPENAI_COST_CONFIRMED`, `OPENAI_RECORD_ANALYSIS_ENABLED`도 모두 기존 비활성 값 그대로 둡니다.

## STEP 3 자동 리마인드

마이그레이션 `018_reminder_system.sql`은 기존 알림 테이블에 새 이벤트 유형과 마일스톤 링크를 추가하고 사용자별 시간대·마감 리마인드 설정을 저장합니다. 업무 완료 알림은 업무 상태가 `completed`로 바뀔 때 DB 트리거로 생성합니다. 마감 경고는 아직 완료되지 않았고 제출 기록도 없는 업무에만 생성합니다. 완료 상태와 제출 상태는 별개로 처리합니다.

- `deadline_soon`은 사용자 시간대에서 다음 날 마감이며 스윕 기준 24시간 이내인 업무·마일스톤입니다. `deadline_today`와 `milestone_deadline_today`는 사용자 현지 날짜가 마감일인 경우입니다. `overdue`는 완료 전·미제출 업무, `milestone_overdue`는 완료되지 않은 마일스톤만 대상으로 합니다.
- 업무 마감 알림은 담당자에게, 마일스톤 마감은 담당자와 프로젝트 owner/admin에게 전달합니다. 완료·일정 변경 이벤트는 기존 알림 수신 정책을 유지합니다. 내부 고유 키와 `ON CONFLICT DO NOTHING`으로 반복·동시 점검을 막습니다.
- 홈 요약과 알림함은 기존 프로젝트 알림을 사용합니다. 업무·마일스톤 알림을 누르면 해당 항목으로 이동하고 읽음 처리를 유지합니다. 마음의 편지 알림은 기존의 일반 문구만 사용하며 편지 원문은 알림에 복사하지 않습니다.
- 사용자는 홈에서 마감 알림 수신 여부와 IANA 시간대를 설정할 수 있습니다. 기본 시간대는 `Asia/Seoul`이며 미설정 계정에도 이 기본값을 사용합니다.

마이그레이션 적용 후 로컬에서 명시적으로 점검하려면 `npm run reminders:sweep`을 실행합니다. 이 명령은 DB에 내부 알림을 생성하므로 전용 테스트 DB에서 먼저 실행하세요. `GET /api/reminders/sweep`은 `CRON_SECRET` Bearer 값이 설정된 경우에만 전체 점검을 수행합니다. 테스트용 환경 변수는 `.env.example`에서 확인할 수 있습니다.

현재 운영 Neon은 017까지 적용된 상태이므로, 018이 적용되기 전에는 새 리마인드 기능과 설정이 비활성 상태로 표시됩니다. 대시보드·알림함·기존 로드맵은 017 스키마에서도 계속 열리며, 018용 새 마일스톤 알림 링크는 마이그레이션 후에만 사용됩니다.

Vercel 공식 문서 기준 Hobby는 Cron을 하루 한 번까지 실행할 수 있지만 시각 정밀도는 시간 단위(설정 시각 기준 ±59분)이고 시간대는 UTC입니다. 따라서 일일 스윕은 가능해도 24시간·당일 알림의 정확한 시각을 보장하지 않습니다. Cron은 Vercel Function 호출량·사용 한도의 적용을 받습니다. 이번 변경에는 `vercel.json` Cron 설정을 추가하지 않았고, 실제 Cron도 활성화하지 않았습니다. [Cron 사용량과 정밀도](https://vercel.com/docs/cron-jobs/usage-and-pricing), [Cron 시간대 및 표현식](https://vercel.com/docs/cron-jobs), [Cron 인증](https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs)

`KAKAO_MESSAGE_ENABLED=false`, `OPENAI_ENABLED=false`를 유지합니다. 카카오톡·알림톡 호출, OpenAI 호출, 새 유료 알림 서비스는 없습니다. 운영 Neon에는 018을 적용하지 않았습니다.

## Vercel 배포

`server.js`와 `src/app.js`는 CommonJS Express 앱 함수를 export합니다. `npm start`에서는 로컬 포트로만 `listen()`하고 Vercel에서는 플랫폼이 Express 함수를 실행합니다. `npm run build`는 Vite SPA를 `public/app.html` 및 `public/app-assets/`로 복사하고, `vercel.json`은 로그인·비밀번호 재설정·`/app/*` 새로고침을 SPA로 rewrite합니다. `/api/*`는 Express가 처리합니다. 레거시 화면 파일은 별도 파일명으로 보존합니다.

Vercel Production 환경변수는 다음과 같습니다. 값은 저장소에 기록하지 마세요.

- 필수: `DATABASE_URL` (Neon 연결), `SESSION_SECRET` (최소 32바이트 세션 서명 키), `APP_ORIGIN` (`https://sai-da.vercel.app`)
- 카카오 로그인: `KAKAO_REST_API_KEY`, `KAKAO_CLIENT_SECRET`, `KAKAO_REDIRECT_URI=https://sai-da.vercel.app/api/auth/kakao/callback`. 같은 Redirect URI를 Kakao Developers에 등록합니다. localhost 값은 로컬 개발 전용이며 배포 환경에서는 OAuth 구성이 거부됩니다.
- 파일 저장을 사용할 때: `SUPABASE_URL`, `SUPABASE_SECRET_KEY` 또는 `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`
- 유지할 비활성 설정: `KAKAO_MESSAGE_ENABLED=false`, `OPENAI_ENABLED=false`, `OPENAI_COST_CONFIRMED=false`, `OPENAI_RECORD_ANALYSIS_ENABLED=false`

현재 `vercel.json`에는 Cron 일정이 없습니다. Vercel 프로젝트 환경변수는 대시보드에서 별도 점검해야 합니다.
