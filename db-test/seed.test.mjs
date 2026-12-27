// 포트폴리오 시드가 실제 스키마에 그대로 들어가는지 확인한다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
after(() => pool.end());

test('포트폴리오 시드 12건이 공개 상태로 들어가고, 다시 실행해도 중복되지 않는다', async () => {
  const id = '00000000-0000-4000-8000-0000000000ff';
  await pool.query('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [id, { user_name: 'ohhyeongeun' }]);
  const { rows: [p] } = await pool.query('select handle from public.profiles where id = $1', [id]);
  assert.equal(p.handle, 'ohhyeongeun');
  const sql = await readFile(new URL('../supabase/seed/portfolio.sql', import.meta.url), 'utf8');
  await pool.query(sql);
  await pool.query(sql);
  const { rows } = await pool.query(
    "select count(*)::int n, count(*) filter (where status = 'published')::int pub from public.submissions where owner_id = $1",
    [id],
  );
  assert.equal(rows[0].n, 12);
  assert.equal(rows[0].pub, 12);
});
