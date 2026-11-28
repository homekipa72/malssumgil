# 말씀의 길 — 선택적 계정 및 관리자 기능 설정

## 현재 동작 원칙
- Supabase 환경변수가 없으면 기존 게스트 모드로 그대로 동작합니다.
- 가입은 선택 사항이며, 이메일 매직 링크로 계정을 연결합니다.
- 로그인 후 기존 브라우저 기록을 계정의 개인 데이터로 동기화합니다.
- 동기화 대상은 통독 계획·진도·묵상·구절 기록·읽기 설정입니다.
- 개인 묵상 본문은 관리자 화면이나 활동 통계에 포함하지 않습니다.
- 관리자 통계는 가입 계정 및 활동 이벤트만 집계합니다. 비회원 게스트는 개인 식별 통계에 포함되지 않습니다.

## 1. Supabase 프로젝트 준비
1. Supabase에서 새 프로젝트를 만듭니다.
2. SQL Editor에서 `supabase-schema.sql` 전체를 실행합니다.
3. Authentication → URL Configuration에서 Site URL을 실제 Vercel 도메인으로 설정합니다.
4. Redirect URLs에 `https://YOUR_DOMAIN/*` 및 로컬 테스트 주소를 추가합니다.
5. Authentication → Providers에서 Email을 활성화하고 이메일 OTP/매직 링크 설정을 확인합니다.

## 2. Vercel 환경변수
Vercel 프로젝트 `catholic-bible-reading-prototype`의 Settings → Environment Variables에 다음 두 값을 등록합니다.

- `SUPABASE_URL`: Supabase Project URL
- `SUPABASE_ANON_KEY`: Supabase publishable/anon key

Production과 Preview, Development 환경을 필요한 범위로 선택하고 재배포합니다.

**주의:** `service_role` 키는 브라우저나 `SUPABASE_ANON_KEY`에 넣지 마세요. 클라이언트에는 publishable/anon 키만 사용하고 모든 데이터 접근은 RLS로 제한합니다.

로컬 개발은 `.env.example`을 참고해 값을 준비하세요. 기본 `node server.js`는 `.env`를 자동으로 읽지 않으므로 macOS/Linux에서는 `SUPABASE_URL=... SUPABASE_ANON_KEY=... npm start`처럼 환경변수를 지정하거나, Vercel CLI의 환경변수 기능을 사용하세요. 계정 설정 전에는 환경변수 없이도 게스트 모드로 실행됩니다.

## 3. 관리자 지정
1. 앱에서 관리자 이메일로 매직 링크 로그인을 한 번 완료합니다.
2. Supabase SQL Editor에서 `supabase-schema.sql` 마지막 주석의 INSERT 예시를 실제 이메일로 바꾸어 실행합니다.
3. 새로고침 후 사이드 메뉴에 관리자 메뉴가 나타나는지 확인합니다.

관리자 권한은 클라이언트에서 설정할 수 없습니다. `user_roles` 테이블에 SQL Editor를 통해서만 지정합니다.

## 4. 로컬 테스트
```bash
npm test
npm run check:cache
npm start
```

환경변수가 없는 상태에서도 성경 읽기·통독·묵상은 기존처럼 게스트 모드로 사용할 수 있습니다. 로그인과 클라우드 동기화만 비활성화됩니다.

## 5. 주의할 점
- 기존 브라우저 데이터는 최초 로그인 시 클라우드 데이터와 병합을 시도합니다. 서로 다른 기기의 같은 설정 값이 충돌하면 클라우드 값을 우선합니다.
- 배열 형태의 기록은 ID/날짜를 기준으로 중복을 줄여 병합합니다.
- IndexedDB에 저장된 성경 본문 캐시는 기기별로 유지하며 계정 서버에 업로드하지 않습니다.
- 비회원 상태의 활동은 사용자별 관리자 통계에 포함되지 않습니다.
- 계정 연결은 데이터 동기화의 시작점입니다. 운영 전 Preview 환경에서 두 기기 로그인, 로그아웃, 기존 데이터 병합, 계정 탈퇴 흐름을 검증해야 합니다.
