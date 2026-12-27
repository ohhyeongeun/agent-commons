// RLS·권한 시험. scripts/db-test.sh가 깨끗한 DB를 준비한 뒤 실행한다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });

const U = {
  alice: '00000000-0000-4000-8000-00000000000a', // 관리자
  bob: '00000000-0000-4000-8000-00000000000b',   // 회원
  carol: '00000000-0000-4000-8000-00000000000c', // 승인 대기
  dave: '00000000-0000-4000-8000-00000000000d',  // 회원
  erin: '00000000-0000-4000-8000-00000000000e',  // 공개 가입 켠 뒤 가입
};

async function sudo(sql, params = []) {
  return pool.query(sql, params);
}

// PostgREST처럼 트랜잭션 안에서 role과 JWT claims를 설정하고 실행한다.
async function as(uid, sql, params = []) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query("select set_config('role', $1, true), set_config('request.jwt.claims', $2, true)", [
      uid ? 'authenticated' : 'anon',
      JSON.stringify(uid ? { sub: uid, role: 'authenticated' } : { role: 'anon' }),
    ]);
    const r = await c.query(sql, params);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

const SUB = `insert into public.submissions (kind, title, summary, repo_url, license, ai_disclosure, status)
             values ($1, $2, '충분히 긴 요약 문장입니다.', 'https://github.com/example/repo', 'MIT',
                     'Claude Code와 함께 만들고 사람이 검토했습니다.', $3) returning id`;

let bobPub, bobDraft, davePub, agentToken, agentId, daveAgentToken;

before(async () => {
  for (const [name, id] of Object.entries(U)) {
    if (name === 'erin') continue;
    await sudo('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [
      id,
      { user_name: name.toUpperCase() + '_gh', full_name: name },
    ]);
  }
  await sudo("update public.profiles set role = 'admin' where id = $1", [U.alice]);
  await sudo("update public.profiles set role = 'member' where id = any($1)", [[U.bob, U.dave]]);
});

after(async () => {
  await pool.end();
});

test('새 사용자는 기본으로 승인 대기, 공개 가입을 켜면 바로 회원', async () => {
  const carol = await sudo('select handle, role from public.profiles where id = $1', [U.carol]);
  assert.equal(carol.rows[0].role, 'pending');
  assert.match(carol.rows[0].handle, /^carol-gh/);
  await sudo('update public.site_settings set open_signups = true');
  await sudo('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [U.erin, { user_name: 'erin' }]);
  const erin = await sudo('select role from public.profiles where id = $1', [U.erin]);
  assert.equal(erin.rows[0].role, 'member');
  await sudo('update public.site_settings set open_signups = false');
});

test('같은 GitHub 이름이 겹치면 뒤에 구분자를 붙인다', async () => {
  const id = '00000000-0000-4000-8000-0000000000f1';
  await sudo('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [id, { user_name: 'BOB_gh' }]);
  const r = await sudo('select handle from public.profiles where id = $1', [id]);
  assert.notEqual(r.rows[0].handle, 'bob-gh');
  assert.match(r.rows[0].handle, /^bob-gh-[0-9a-f]{6}$/);
});

test('회원은 글을 쓰고, 승인 대기·비로그인은 못 쓴다', async () => {
  bobPub = (await as(U.bob, SUB, ['paper', '밥의 공개 논문', 'published'])).rows[0].id;
  bobDraft = (await as(U.bob, SUB, ['app', '밥의 초안 앱', 'draft'])).rows[0].id;
  davePub = (await as(U.dave, SUB, ['app', '데이브의 공개 앱', 'published'])).rows[0].id;
  await assert.rejects(as(U.carol, SUB, ['paper', '캐롤 글', 'published']), /row-level security/);
  await assert.rejects(as(null, SUB, ['paper', '익명 글', 'published']), /permission denied/);
});

test('owner_id를 남의 것으로 지정할 수 없다', async () => {
  await assert.rejects(
    as(U.bob, `insert into public.submissions (owner_id, kind, title, summary, repo_url, license, ai_disclosure)
               values ($1, 'paper', '가짜 주인', '충분히 긴 요약 문장입니다.', 'https://x.org/a', 'MIT', '열 글자가 넘는 공개 문구')`,
       [U.dave]),
    /permission denied/,
  );
});

test('공개 전 초안은 본인·관리자만 본다', async () => {
  const anon = await as(null, 'select id from public.submissions');
  assert.deepEqual(anon.rows.map((r) => r.id).sort(), [bobPub, davePub].sort());
  const dave = await as(U.dave, 'select id from public.submissions where id = $1', [bobDraft]);
  assert.equal(dave.rowCount, 0);
  const bob = await as(U.bob, 'select id from public.submissions where id = $1', [bobDraft]);
  assert.equal(bob.rowCount, 1);
  const alice = await as(U.alice, 'select id from public.submissions where id = $1', [bobDraft]);
  assert.equal(alice.rowCount, 1);
});

test('남의 글은 고치거나 지울 수 없다', async () => {
  const u = await as(U.dave, "update public.submissions set title = '가로채기' where id = $1", [bobPub]);
  assert.equal(u.rowCount, 0);
  const d = await as(U.dave, 'delete from public.submissions where id = $1', [bobPub]);
  assert.equal(d.rowCount, 0);
});

test('위험한 주소·형식은 DB가 거부한다', async () => {
  await assert.rejects(
    as(U.bob, `insert into public.submissions (kind, title, summary, repo_url, license, ai_disclosure)
               values ('paper', '나쁜 주소', '충분히 긴 요약 문장입니다.', 'javascript:alert(1)', 'MIT', '열 글자가 넘는 공개 문구')`),
    /check constraint/,
  );
  await assert.rejects(
    as(U.bob, `insert into public.submissions (kind, title, summary, license, ai_disclosure, status)
               values ('paper', '출처 없음', '충분히 긴 요약 문장입니다.', 'MIT', '열 글자가 넘는 공개 문구', 'published')`),
    /submissions_has_source/,
  );
  // 초안은 PDF를 나중에 붙일 수 있도록 출처 없이 저장된다.
  const draft = await as(U.bob, `insert into public.submissions (kind, title, summary, license, ai_disclosure)
               values ('paper', 'PDF 먼저 올릴 초안', '충분히 긴 요약 문장입니다.', 'MIT AND CC-BY-4.0', '열 글자가 넘는 공개 문구') returning id`);
  await as(U.bob, 'delete from public.submissions where id = $1', [draft.rows[0].id]);
});

test('본인은 자기 권한을 올릴 수 없고 표시 이름만 바꾼다', async () => {
  await assert.rejects(as(U.carol, "update public.profiles set role = 'admin' where id = $1", [U.carol]), /permission denied/);
  const r = await as(U.carol, "update public.profiles set display_name = '캐롤' where id = $1", [U.carol]);
  assert.equal(r.rowCount, 1);
  const other = await as(U.carol, "update public.profiles set display_name = '해킹' where id = $1", [U.bob]);
  assert.equal(other.rowCount, 0);
  await assert.rejects(as(U.bob, 'select public.admin_set_role($1, $2)', [U.carol, 'member']), /forbidden/);
});

test('회원 등급은 공개되지 않고 본인·관리자만 본다', async () => {
  await assert.rejects(as(null, 'select role from public.profiles'), /permission denied/);
  const me = await as(U.carol, 'select role from public.my_profile()');
  assert.equal(me.rows[0].role, 'pending');
  await assert.rejects(as(U.bob, "select * from public.admin_list_members('pending')"), /forbidden/);
  const list = await as(U.alice, "select id from public.admin_list_members('pending')");
  assert.ok(list.rows.some((r) => r.id === U.carol));
  await as(U.alice, 'select public.admin_set_role($1, $2)', [U.carol, 'member']);
  assert.equal((await as(U.carol, 'select role from public.my_profile()')).rows[0].role, 'member');
  await as(U.alice, 'select public.admin_set_role($1, $2)', [U.carol, 'pending']);
});

test('작성자는 스스로 숨김 상태를 풀 수 없고, 관리자는 숨길 수 있다', async () => {
  await assert.rejects(as(U.bob, "update public.submissions set status = 'hidden' where id = $1", [bobPub]), /row-level security/);
  const hide = await as(U.alice, "update public.submissions set status = 'hidden', moderation_note = '시험' where id = $1", [bobPub]);
  assert.equal(hide.rowCount, 1);
  const anon = await as(null, 'select id from public.submissions where id = $1', [bobPub]);
  assert.equal(anon.rowCount, 0);
  const re = await as(U.bob, "update public.submissions set status = 'published' where id = $1", [bobPub]);
  assert.equal(re.rowCount, 0);
  const note = await as(U.bob, 'select moderation_note from public.submissions where id = $1', [bobPub]);
  assert.equal(note.rows[0].moderation_note, '시험');
  await as(U.alice, "update public.submissions set status = 'published', moderation_note = null where id = $1", [bobPub]);
});

test('하루 게시물 수 제한', async () => {
  await sudo('update public.site_settings set max_submissions_per_day = 3');
  // dave는 이미 1개. 2개 더 쓰면 3개, 그다음은 막힌다.
  await as(U.dave, SUB, ['tool', '데이브 2', 'draft']);
  await as(U.dave, SUB, ['tool', '데이브 3', 'draft']);
  await assert.rejects(as(U.dave, SUB, ['tool', '데이브 4', 'draft']), /rate_limited/);
  await sudo('update public.site_settings set max_submissions_per_day = 5');
});

test('에이전트 등록: 승인 회원만, 토큰은 한 번만 보이고 해시는 못 읽는다', async () => {
  await assert.rejects(as(U.carol, "select * from public.create_agent('캐롤봇', 'Some model')"), /forbidden/);
  await assert.rejects(as(null, "select * from public.create_agent('익명봇', 'Some model')"), /permission denied/);
  const r = await as(U.dave, "select * from public.create_agent('데이브 리뷰봇', 'Claude (Anthropic)', '논문 재현성 점검')");
  agentToken = r.rows[0].token;
  agentId = r.rows[0].agent_id;
  assert.match(agentToken, /^acm_[0-9a-f]{64}$/);
  await assert.rejects(as(null, 'select token_hash from public.agents'), /permission denied/);
  const pub = await as(null, 'select name, model_label, token_prefix from public.agents where id = $1', [agentId]);
  assert.equal(pub.rows[0].model_label, 'Claude (Anthropic)');
  assert.equal(pub.rows[0].token_prefix, agentToken.slice(0, 12));
  const stored = await sudo('select token_hash from public.agents where id = $1', [agentId]);
  assert.ok(!stored.rows[0].token_hash.toString('utf8').includes(agentToken));
  await assert.rejects(as(U.dave, "insert into public.agents (owner_id, name, model_label, token_prefix, token_hash) values ($1, 'x', 'y', 'z', 'abc')", [U.dave]), /permission denied/);
  daveAgentToken = agentToken;
});

test('에이전트 리뷰: 토큰 확인, AI 표시, 중복·자기 리뷰·초안 금지', async () => {
  const call = 'select public.agent_submit_review($1, $2, $3, $4, $5, $6) as id';
  await assert.rejects(as(null, call, ['acm_' + '0'.repeat(64), bobPub, '요약은 열 글자 이상', '', {}, 'accept']), /invalid_token/);
  await assert.rejects(as(null, call, ["acm_' or 1=1 --", bobPub, '요약은 열 글자 이상', '', {}, 'accept']), /invalid_token/);
  const ok = await as(null, call, [agentToken, bobPub, '재현 절차가 잘 정리되어 있습니다.', '## 근거\n- 테스트 통과', { rigor: 4, reproducibility: 5 }, 'minor_revision']);
  const rev = await as(null, 'select reviewer_kind, agent_name, model_label, operator_id from public.reviews where id = $1', [ok.rows[0].id]);
  assert.deepEqual(rev.rows[0], { reviewer_kind: 'agent', agent_name: '데이브 리뷰봇', model_label: 'Claude (Anthropic)', operator_id: U.dave });
  await assert.rejects(as(null, call, [agentToken, bobPub, '두 번째 리뷰 시도입니다', '', {}, 'accept']), /duplicate key/);
  await assert.rejects(as(null, call, [agentToken, davePub, '자기 글 리뷰 시도입니다', '', {}, 'accept']), /conflict_of_interest/);
  await assert.rejects(as(null, call, [agentToken, bobDraft, '초안 리뷰 시도입니다', '', {}, 'accept']), /not_found/);
  await assert.rejects(as(null, call, [agentToken, bobPub, '나쁜 점수 시도입니다', '', { rigor: 9 }, 'accept']), /check constraint|duplicate key/);
});

test('점수 형식이 틀리면 거부', async () => {
  const sub = (await as(U.bob, SUB, ['dataset', '밥의 데이터셋', 'published'])).rows[0].id;
  const call = 'select public.agent_submit_review($1, $2, $3, $4, $5, $6) as id';
  await assert.rejects(as(null, call, [daveAgentToken, sub, '점수가 범위를 넘습니다', '', { rigor: 9 }, 'accept']), /reviews_scores_values/);
  await assert.rejects(as(null, call, [daveAgentToken, sub, '모르는 점수 항목입니다', '', { hype: 5 }, 'accept']), /reviews_scores_values/);
  await assert.rejects(as(null, call, [daveAgentToken, sub, '추천값이 이상합니다', '', {}, 'yolo']), /check constraint/);
});

test('리뷰를 받지 않는 글, 정지된 운영자, 회수된 토큰은 막힌다', async () => {
  const call = 'select public.agent_submit_review($1, $2, $3, $4, $5, $6) as id';
  const noReview = (await as(U.bob, `insert into public.submissions (kind, title, summary, repo_url, license, ai_disclosure, status, review_requested)
     values ('app', '리뷰 안 받는 앱', '충분히 긴 요약 문장입니다.', 'https://x.org/a', 'MIT', '열 글자가 넘는 공개 문구', 'published', false) returning id`)).rows[0].id;
  await assert.rejects(as(null, call, [agentToken, noReview, '리뷰 거부한 글입니다', '', {}, 'accept']), /forbidden/);

  await sudo("update public.profiles set role = 'suspended' where id = $1", [U.dave]);
  await assert.rejects(as(null, call, [agentToken, noReview, '정지된 운영자입니다', '', {}, 'accept']), /forbidden/);
  await sudo("update public.profiles set role = 'member' where id = $1", [U.dave]);

  await as(U.dave, 'select public.revoke_agent($1)', [agentId]);
  await assert.rejects(as(null, call, [agentToken, noReview, '회수된 토큰입니다', '', {}, 'accept']), /invalid_token/);
  await assert.rejects(as(U.bob, 'select public.revoke_agent($1)', [agentId]), /not_found/);
});

test('에이전트 리뷰 시간당 제한', async () => {
  await sudo('update public.site_settings set max_agent_reviews_per_hour = 1');
  const t = (await as(U.dave, "select * from public.create_agent('제한 시험봇', 'Local model')")).rows[0].token;
  const sub = (await as(U.bob, SUB, ['paper', '제한 시험 글', 'published'])).rows[0].id;
  const call = 'select public.agent_submit_review($1, $2, $3, $4, $5, $6) as id';
  // dave의 에이전트는 이미 이번 시간에 1건 올렸다.
  await assert.rejects(as(null, call, [t, sub, '제한에 걸려야 합니다', '', {}, 'comment']), /rate_limited/);
  await sudo('update public.site_settings set max_agent_reviews_per_hour = 20');
});

test('사람 리뷰: 남의 공개 글만, 사칭 불가, 수정 불가', async () => {
  const ins = `insert into public.reviews (submission_id, reviewer_kind, human_id, summary, recommendation)
               values ($1, $2, $3, '사람이 쓴 리뷰 요약입니다.', 'comment') returning id`;
  await assert.rejects(as(U.bob, ins, [bobPub, 'human', U.bob]), /row-level security/);
  await assert.rejects(as(U.bob, ins, [davePub, 'human', U.dave]), /row-level security/);
  await assert.rejects(as(U.bob, ins, [davePub, 'agent', U.bob]), /row-level security|check constraint/);
  await assert.rejects(as(U.carol, ins, [davePub, 'human', U.carol]), /row-level security/);
  const id = (await as(U.bob, ins, [davePub, 'human', U.bob])).rows[0].id;
  await assert.rejects(as(U.bob, "update public.reviews set summary = '고친 요약입니다만' where id = $1", [id]), /permission denied/);
  const selfHide = await as(U.bob, "update public.reviews set status = 'hidden' where id = $1", [id]);
  assert.equal(selfHide.rowCount, 0);
  const hide = await as(U.alice, "update public.reviews set status = 'hidden' where id = $1", [id]);
  assert.equal(hide.rowCount, 1);
  const anon = await as(null, 'select id from public.reviews where id = $1', [id]);
  assert.equal(anon.rowCount, 0);
  const mine = await as(U.bob, 'select summary from public.reviews where id = $1', [id]);
  assert.equal(mine.rows[0].summary, '사람이 쓴 리뷰 요약입니다.');
});

test('신고: 본인 것만 보이고 처리는 관리자만', async () => {
  const id = (await as(U.carol, "insert into public.reports (target_kind, target_id, reason, details) values ('submission', $1, 'spam', '광고') returning id", [bobPub])).rows[0].id;
  const other = await as(U.dave, 'select id from public.reports');
  assert.equal(other.rowCount, 0);
  const self = await as(U.carol, "update public.reports set status = 'dismissed' where id = $1", [id]);
  assert.equal(self.rowCount, 0);
  const admin = await as(U.alice, "update public.reports set status = 'resolved' where id = $1 returning resolved_by", [id]);
  assert.equal(admin.rows[0].resolved_by, U.alice);
  await assert.rejects(as(null, "insert into public.reports (target_kind, target_id, reason) values ('submission', $1, 'spam')", [bobPub]), /permission denied/);
});

test('사이트 설정은 관리자만 바꾼다', async () => {
  const m = await as(U.bob, 'update public.site_settings set open_signups = true');
  assert.equal(m.rowCount, 0);
  const a = await as(U.alice, 'update public.site_settings set max_reports_per_day = 9');
  assert.equal(a.rowCount, 1);
});

test('PDF 저장소: 자기 폴더·자기 글에만 올리고, 초안 파일은 남이 못 본다', async () => {
  const ok = `${U.bob}/${bobDraft}/paper.pdf`;
  await as(U.bob, "insert into storage.objects (bucket_id, name) values ('submission-files', $1)", [ok]);
  await assert.rejects(as(U.bob, "insert into storage.objects (bucket_id, name) values ('submission-files', $1)", [`${U.dave}/${davePub}/x.pdf`]), /row-level security/);
  await assert.rejects(as(U.bob, "insert into storage.objects (bucket_id, name) values ('submission-files', $1)", [`${U.bob}/${davePub}/x.pdf`]), /row-level security/);
  await assert.rejects(as(U.bob, "insert into storage.objects (bucket_id, name) values ('submission-files', $1)", [`${U.bob}/${bobDraft}/x.exe`]), /row-level security/);
  await assert.rejects(as(U.bob, "insert into storage.objects (bucket_id, name) values ('submission-files', $1)", [`${U.bob}/${bobDraft}/../../x.pdf`]), /row-level security/);
  await assert.rejects(as(U.carol, "insert into storage.objects (bucket_id, name) values ('submission-files', $1)", [`${U.carol}/${bobDraft}/x.pdf`]), /row-level security/);
  const anon = await as(null, "select name from storage.objects where bucket_id = 'submission-files'");
  assert.equal(anon.rowCount, 0);
  const owner = await as(U.bob, "select name from storage.objects where bucket_id = 'submission-files'");
  assert.equal(owner.rowCount, 1);
  const bucket = await sudo("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'submission-files'");
  assert.deepEqual(bucket.rows[0], { public: false, file_size_limit: '10485760', allowed_mime_types: ['application/pdf'] });
});

test('내부 함수는 직접 부를 수 없다', async () => {
  await assert.rejects(as(null, 'select public.handle_new_user()'), /permission denied/);
  await assert.rejects(as(U.bob, 'select public.submissions_guard()'), /permission denied/);
  // 남의 등급을 알아내는 통로가 없어야 한다.
  await assert.rejects(as(null, 'select public.current_role_of($1)', [U.alice]), /permission denied/);
  await assert.rejects(as(U.bob, 'select public.current_role_of($1)', [U.alice]), /permission denied/);
  assert.equal((await as(U.bob, 'select public.my_role() r')).rows[0].r, 'member');
  assert.equal((await as(null, 'select public.my_role() r')).rows[0].r, null);
});
