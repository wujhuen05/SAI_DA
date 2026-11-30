# 사이:다 (SAI:DA)

React, Vite, Tailwind CSS, React Router 프론트엔드와 기존 Node.js/Express, Neon PostgreSQL 백엔드를 사용하는 팀 프로젝트 협업 앱입니다. 외부 LLM 호출은 비활성화되어 있으며, 개인 도우미는 규칙 기반 답변, 회의 분석과 편지 문장 정리는 Mock으로 동작합니다.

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
- TXT/MD 파일을 브라우저에서 읽고 미리보기 후 Mock 분석 실행
- 분석 항목 검토, 기존 업무 비교, 승인된 변경 반영
- 프로젝트 업무/제출/결정 조회를 위한 규칙 기반 개인 도우미
- 도우미에서 전환 가능한 마음의 편지 비공개 모드, Mock 정리, 사용자 승인 후 익명 내부 편지함 전송
- 프로젝트 대시보드, 마감 상태, 내부 알림, 팀별 업무·제출·결정 근거

모든 프로젝트 API는 서버에서 로그인과 프로젝트 멤버십을 확인합니다. 대시보드 업무·제출 상태는 Neon 시각과 저장된 이력으로 계산합니다. 업무 진행 상태는 제출 여부를 자동 변경하지 않습니다.

## 파일 저장 상태

Supabase Storage 연결은 보류 상태입니다. React 화면에서 업무 결과물은 HTTPS 공유 링크로 제출합니다. 기존 파일 제출 이력과 다운로드 API는 유지됩니다.

협업 기록 분석은 Storage를 사용하지 않습니다. TXT/MD 원문은 브라우저 미리보기 후 분석 요청 중 서버에 전달되며, STEP 4 Mock 분석의 구조화된 결과와 근거가 Neon에 저장됩니다.

## 비용·AI 설정

- 실제 OpenAI API 호출은 구현 단계에서 비활성화되어 있습니다. 환경에 API 키가 있어도 사용하지 않습니다.
- Supabase Storage 및 외부 메시지 서비스는 연결하지 않습니다.
- 실제 유료 API, 예약 작업 서비스, 푸시 알림 서비스는 사용하지 않습니다.
- 대시보드 조회 시 마감 알림을 생성하고, 트리거로 업무/제출/편지 사건 알림을 기록합니다. 알림은 실시간 푸시가 아닙니다.

## 테스트

```sh
npm test
```

빌드 진입점과 Neon 통합 검증을 함께 실행하려면 `npm run build` 후 `npm test`를 실행하세요. Neon 통합 테스트에는 DB 연결과 마이그레이션 적용이 필요합니다. 테스트는 임의의 계정과 프로젝트를 만들고 테스트 종료 시 해당 테스트 데이터만 정리합니다.

Supabase Storage 연결 없이 실제 PDF/PPTX/DOCX 파일 저장과 다운로드는 시연할 수 없습니다. TXT/MD 브라우저 분석과 외부 HTTPS 링크 제출은 Storage 없이 가능합니다.

## 비밀번호 재설정

새 스키마를 적용하려면 `npm run db:migrate`를 실행합니다. 마이그레이션 013은 재설정 요청 테이블을 추가합니다. 로그인 화면에서 재설정을 요청하고 받은 링크에서 새 비밀번호를 설정하면 해당 계정의 기존 로그인 세션이 종료됩니다. 링크는 발급 후 30분 동안 한 번 사용할 수 있습니다.

### 발송 설정

기본값은 발송 비활성 상태입니다. 이메일 발송을 사용하려면 이미 보유한 SMTP 발신 계정과 호스팅에서 연결 가능한 SMTP 서버가 필요합니다. 예를 들어 개인 Gmail 계정은 2단계 인증과 앱 비밀번호 사용이 허용된 계정에서 이용할 수 있습니다. 발송량에는 제공자의 제한이 적용됩니다.

- Express와 발송 작업자에 `PASSWORD_RESET_DELIVERY=smtp`, 서비스의 HTTPS 주소인 `PASSWORD_RESET_APP_URL`, `RESET_SMTP_HOST`, `RESET_SMTP_PORT`(465 또는 587), `RESET_SMTP_USER`, `RESET_SMTP_PASSWORD`, `RESET_SMTP_FROM`을 설정합니다.
- 상시 실행 가능한 Node 환경에서 `npm run password-reset:worker`를 실행합니다. Express가 요청을 DB에 등록하고 작업자가 SMTP로 보냅니다. Vercel에 Express를 배포한다면 작업자는 별도 상시 실행이 필요합니다.
- 로컬 테스트는 Express와 작업자에 `NODE_ENV=development`, `PASSWORD_RESET_DELIVERY=console`, `PASSWORD_RESET_APP_URL=http://localhost:3000`을 설정합니다. Vite로 확인한다면 마지막 값을 브라우저에서 연 Vite 주소로 지정합니다. 가입한 `.test` 이메일 계정의 링크만 작업자 터미널에 표시합니다. SMTP 연결은 필요 없습니다.
