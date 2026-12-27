#!/usr/bin/env bash
# DB 보안 시험: 깨끗한 Postgres에 Supabase 흉내 스키마 + 마이그레이션을 올리고 RLS·권한 시험을 돌린다.
# DATABASE_URL이 있으면 그 DB를 쓰고(빈 DB여야 함), 없으면 임시 Postgres를 띄운다.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP=""
cleanup() {
  if [[ -n "$TMP" && -d "$TMP" ]]; then
    "$PGBIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true
    rm -rf -- "$TMP"
  fi
}
if [[ -z "${DATABASE_URL:-}" ]]; then
  PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
  if [[ -z "$PGBIN" || ! -x "$PGBIN/initdb" ]]; then
    echo "Postgres 서버 프로그램을 찾지 못했습니다. DATABASE_URL을 주거나 PGBIN을 지정하세요." >&2
    exit 1
  fi
  TMP="$(mktemp -d)"
  trap cleanup EXIT
  RUN_AS=()
  if [[ "$(id -u)" == "0" ]]; then
    chown -R postgres "$TMP" 2>/dev/null && RUN_AS=(runuser -u postgres --)
  fi
  "${RUN_AS[@]}" "$PGBIN/initdb" -D "$TMP/data" -U postgres --auth=trust >/dev/null
  "${RUN_AS[@]}" "$PGBIN/pg_ctl" -D "$TMP/data" -o "-k $TMP -p 55432 -c listen_addresses=''" -w start >/dev/null
  export DATABASE_URL="postgresql://postgres@/postgres?host=$TMP&port=55432"
fi
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f "$ROOT/db-test/supabase-stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f "$f"
done
node --test --test-concurrency=1 "$ROOT/db-test/"*.test.mjs
