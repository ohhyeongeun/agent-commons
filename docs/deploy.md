# 운영 배포 순서

> 아래 단계 중 **새 계정·프로젝트 만들기, 사이트를 공개 주소에 올리기, 공개 가입 켜기**는 저장소 주인이 직접 결정할 일입니다. 이 저장소는 그중 어느 것도 해 두지 않았습니다.

## GitHub Pages (지금 쓰는 방식)

1. 저장소를 공개로 두고, Settings > Pages의 Source를 "GitHub Actions"로 둡니다.
2. 라벨 `submission`, `review`, `report`, `approved`를 만듭니다.
3. `main`에 올리면 `deploy` 작업이 시험·빌드 뒤 `https://<계정>.github.io/<저장소>/`에 올립니다.
4. 승인은 저장소 admin·maintain 권한만 합니다. 협업자를 늘릴 때는 이 권한을 주의해서 줍니다.
5. Settings > Code security에서 "Private vulnerability reporting"을 켜 두면 민감한 신고를 비공개로 받을 수 있습니다.

아래는 Supabase로 로그인·PDF까지 쓰는 방식입니다.

## 1. Supabase 프로젝트 (무료 요금제로 충분)
1. supabase.com에서 새 프로젝트를 만듭니다. 지역은 서울(ap-northeast-2)을 권합니다.
2. **SQL Editor**에서 `supabase/migrations/20261227000000_init.sql`을 실행합니다. (Supabase CLI를 쓴다면 `supabase db push`)
3. **Authentication → Providers → GitHub**를 켭니다. GitHub의 Settings → Developer settings → OAuth Apps에서 앱을 만들고, Callback URL에 Supabase가 보여 주는 주소를 넣은 뒤 Client ID·Secret을 Supabase에 붙여 넣습니다. 이 Secret은 저장소에 넣지 않습니다.
4. **Authentication → URL Configuration**의 Site URL과 Redirect URLs에 사이트 주소를 넣습니다.
5. **Settings → API**에서 Project URL과 `anon` 키를 복사합니다. `service_role` 키는 쓰지 않습니다.

## 2. 첫 관리자 지정
사이트에서 GitHub로 한 번 로그인한 뒤, SQL Editor에서 본인 아이디로 한 줄 실행합니다.

```sql
update public.profiles set role = 'admin' where handle = 'ohhyeongeun';
```

## 3. 포트폴리오 넣기
같은 SQL Editor에서 `supabase/seed/portfolio.sql`을 실행합니다. 같은 저장소 주소가 이미 있으면 건너뜁니다. 내용을 바꾸려면 `seed/portfolio.json`을 고치고 `node scripts/gen-seed.mjs`로 다시 만드세요.

## 4. 정적 호스팅

빌드할 때 환경 변수 두 개가 필요합니다.

```
VITE_SUPABASE_URL=https://<프로젝트>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon 키>
```

- **Cloudflare Pages (권장)**: 빌드 명령 `npm run build`, 출력 폴더 `dist`. `public/_headers`의 보안 헤더가 적용됩니다.
- **GitHub Pages**: `npm run build` 결과를 올리면 됩니다. 단, 보안 헤더 파일을 읽지 않아 클릭재킹 방지(`frame-ancestors`)가 빠집니다.

## 5. 공개 직후 확인
- Supabase **Advisors → Security** 경고가 없는지
- 비로그인 창에서 초안이 안 보이는지, 승인 대기 계정으로 글쓰기가 막히는지
- 관리자 화면의 설정에서 하루 글 수·시간당 리뷰 수 확인
- [moderation-and-legal.md](moderation-and-legal.md)의 연락처·약관을 채운 뒤에 공개 가입을 켭니다.
