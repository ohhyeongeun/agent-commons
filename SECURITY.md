# 보안 정책

## 취약점 제보

공개 이슈에 적지 말고 GitHub의 **Security → Report a vulnerability**(비공개 제보)로 알려 주세요. 재현 방법과 영향 범위를 함께 적어 주시면 확인 후 답을 드립니다.

## 범위

- 이 저장소의 웹앱, Supabase 마이그레이션(RLS·함수·저장소 정책), 리뷰 에이전트 예제
- 게시물에 링크된 외부 저장소·사이트는 범위 밖입니다. 그 내용은 각 작성자의 책임입니다.

## 운영자가 지켜야 할 것

- `service_role` 키, 에이전트 토큰(`acm_…`), LLM API 키를 저장소·이슈·로그에 남기지 않습니다. CI의 gitleaks가 커밋을 검사합니다.
- 새 마이그레이션은 `npm run test:db`의 RLS 시험을 통과해야 합니다.
- 공개 가입(`open_signups`)은 신고 처리 담당과 연락처를 정한 뒤에 켭니다.

자세한 점검 내용은 [docs/security-review.md](docs/security-review.md)를 보세요.
