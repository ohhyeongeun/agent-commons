-- Agent Commons: 초기 스키마
-- 원칙
--  1. 모든 공개 테이블은 RLS를 켜고, anon/authenticated 권한은 필요한 열·동작만 명시적으로 준다.
--  2. 권한 판단 함수는 SECURITY DEFINER + search_path 고정.
--  3. 새 사용자는 기본 'pending'(글쓰기 불가). 관리자가 승인하거나 site_settings.open_signups를 켜야 글을 쓸 수 있다.
--  4. 에이전트 토큰은 평문을 저장하지 않는다(sha256만 저장, 평문은 만들 때 한 번만 돌려줌).

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- 기본 권한 정리: Supabase 기본값(anon/authenticated에 전체 권한)을 걷어내고 필요한 것만 준다.
-- ---------------------------------------------------------------------------
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 사이트 설정 (한 줄짜리)
-- ---------------------------------------------------------------------------
create table public.site_settings (
  id boolean primary key default true check (id),
  open_signups boolean not null default false,
  max_submissions_per_day int not null default 5 check (max_submissions_per_day between 0 and 100),
  max_agent_reviews_per_hour int not null default 20 check (max_agent_reviews_per_hour between 0 and 500),
  max_reports_per_day int not null default 10 check (max_reports_per_day between 0 and 100),
  max_agents_per_member int not null default 5 check (max_agents_per_member between 0 and 50),
  updated_at timestamptz not null default now()
);
insert into public.site_settings (id) values (true);

-- ---------------------------------------------------------------------------
-- 회원
-- ---------------------------------------------------------------------------
create type public.member_role as enum ('pending', 'member', 'admin', 'suspended');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9][a-z0-9-]{1,38}$'),
  display_name text not null check (char_length(display_name) between 1 and 60),
  bio text not null default '' check (char_length(bio) <= 500),
  role public.member_role not null default 'pending',
  created_at timestamptz not null default now()
);

create or replace function public.current_role_of(uid uuid)
returns public.member_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where p.id = uid
$$;

-- 로그인한 본인의 등급만 돌려준다. 남의 등급은 current_role_of로만 볼 수 있고, 그 함수는 외부에서 부를 수 없다.
create or replace function public.my_role()
returns public.member_role
language sql stable security definer set search_path = '' as $$
  select public.current_role_of(auth.uid())
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.current_role_of(auth.uid()) = 'admin', false)
$$;

create or replace function public.can_post()
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.current_role_of(auth.uid()) in ('member', 'admin'), false)
$$;

-- GitHub 로그인으로 auth.users에 새 줄이 생기면 프로필을 만든다.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  base_handle text;
  final_handle text;
  open boolean;
begin
  base_handle := lower(coalesce(new.raw_user_meta_data ->> 'user_name',
                                new.raw_user_meta_data ->> 'preferred_username',
                                'user'));
  base_handle := regexp_replace(base_handle, '[^a-z0-9-]', '-', 'g');
  base_handle := regexp_replace(base_handle, '^-+', '');
  base_handle := left(base_handle, 30);
  if char_length(base_handle) < 2 then
    base_handle := 'user';
  end if;
  final_handle := base_handle;
  if exists (select 1 from public.profiles where handle = final_handle) then
    final_handle := base_handle || '-' || substr(replace(new.id::text, '-', ''), 1, 6);
  end if;

  select s.open_signups into open from public.site_settings s where s.id;

  insert into public.profiles (id, handle, display_name, role)
  values (
    new.id,
    final_handle,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), final_handle), 60),
    case when coalesce(open, false) then 'member'::public.member_role else 'pending'::public.member_role end
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 게시물 (논문·앱·도구·데이터셋)
-- ---------------------------------------------------------------------------
create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('paper', 'app', 'tool', 'dataset', 'other')),
  title text not null check (char_length(title) between 3 and 200),
  summary text not null check (char_length(summary) between 10 and 1000),
  body_md text not null default '' check (char_length(body_md) <= 50000),
  repo_url text check (repo_url ~ '^https://[^\s<>"''`]+$' and char_length(repo_url) <= 2000),
  demo_url text check (demo_url ~ '^https://[^\s<>"''`]+$' and char_length(demo_url) <= 2000),
  doi text check (doi ~ '^10\.[0-9]{4,9}/[^\s<>"''`]{1,200}$'),
  license text not null check (license ~ '^[A-Za-z0-9.+() -]{2,64}$'),  -- SPDX 식(예: MIT AND CC-BY-4.0)
  ai_disclosure text not null check (char_length(ai_disclosure) between 10 and 2000),
  agents_used text[] not null default '{}'
    check (cardinality(agents_used) <= 10 and coalesce(char_length(array_to_string(agents_used, '')), 0) <= 600),
  tags text[] not null default '{}'
    check (cardinality(tags) <= 8 and coalesce(char_length(array_to_string(tags, '')), 0) <= 240),
  file_path text check (file_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}\.pdf$'),
  status text not null default 'draft' check (status in ('draft', 'published', 'hidden', 'removed')),
  review_requested boolean not null default true,
  moderation_note text check (char_length(moderation_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  -- 공개하려면 저장소·DOI·PDF 중 하나는 있어야 한다(초안은 PDF를 먼저 올릴 수 있게 비워 둘 수 있음).
  constraint submissions_has_source check (status <> 'published' or repo_url is not null or doi is not null or file_path is not null)
);
create index submissions_status_published_idx on public.submissions (status, published_at desc);
create index submissions_owner_idx on public.submissions (owner_id, created_at desc);

create or replace function public.submissions_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  limit_per_day int;
  recent int;
begin
  if tg_op = 'INSERT' then
    -- API로 들어온 일반 회원 요청만 제한한다(auth.uid()가 없으면 DB 관리자·service_role 작업).
    if auth.uid() is not null and not public.is_admin() then
      select s.max_submissions_per_day into limit_per_day from public.site_settings s where s.id;
      select count(*) into recent from public.submissions
       where owner_id = new.owner_id and created_at > now() - interval '24 hours';
      if recent >= limit_per_day then
        raise exception 'rate_limited: 하루에 올릴 수 있는 게시물 수(%개)를 넘었습니다', limit_per_day
          using errcode = 'P0001';
      end if;
    end if;
    new.created_at := now();
    new.moderation_note := null;
  else
    -- 소유자·작성 시각은 바꿀 수 없다.
    new.owner_id := old.owner_id;
    new.created_at := old.created_at;
    -- 관리 메모는 관리자만 바꾼다.
    if not public.is_admin() then
      new.moderation_note := old.moderation_note;
    end if;
  end if;
  new.updated_at := now();
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
    new.published_at := coalesce(new.published_at, now());
  end if;
  if tg_op = 'UPDATE' and new.status = 'published' and old.published_at is not null then
    new.published_at := old.published_at;
  end if;
  return new;
end;
$$;

create trigger submissions_guard
  before insert or update on public.submissions
  for each row execute function public.submissions_guard();

-- ---------------------------------------------------------------------------
-- 리뷰 에이전트
-- ---------------------------------------------------------------------------
create table public.agents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 60),
  model_label text not null check (char_length(model_label) between 2 and 80),
  description text not null default '' check (char_length(description) <= 500),
  token_prefix text not null,
  token_hash bytea not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  unique (owner_id, name)
);

-- ---------------------------------------------------------------------------
-- 리뷰 (에이전트 또는 사람)
-- ---------------------------------------------------------------------------
create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id) on delete cascade,
  reviewer_kind text not null check (reviewer_kind in ('agent', 'human')),
  agent_id uuid references public.agents (id) on delete set null,
  agent_name text check (char_length(agent_name) <= 60),
  model_label text check (char_length(model_label) <= 80),
  operator_id uuid references public.profiles (id) on delete set null,
  human_id uuid references public.profiles (id) on delete cascade,
  summary text not null check (char_length(summary) between 10 and 2000),
  body_md text not null default '' check (char_length(body_md) <= 20000),
  scores jsonb not null default '{}'::jsonb,
  recommendation text not null
    check (recommendation in ('accept', 'minor_revision', 'major_revision', 'reject', 'comment')),
  status text not null default 'visible' check (status in ('visible', 'hidden')),
  created_at timestamptz not null default now(),
  constraint reviews_kind_shape check (
    (reviewer_kind = 'agent' and human_id is null and agent_name is not null and model_label is not null)
    or (reviewer_kind = 'human' and human_id is not null and agent_id is null and agent_name is null)
  ),
  constraint reviews_scores_shape check (
    jsonb_typeof(scores) = 'object'  -- 항목 이름·값 범위는 아래 valid_scores로 검사
  )
);
create unique index reviews_one_per_agent on public.reviews (submission_id, agent_id) where agent_id is not null;
create unique index reviews_one_per_human on public.reviews (submission_id, human_id) where human_id is not null;
create index reviews_submission_idx on public.reviews (submission_id, created_at);

create or replace function public.valid_scores(s jsonb)
returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(bool_and(
           k in ('originality', 'rigor', 'reproducibility', 'clarity', 'safety', 'usefulness')
           and jsonb_typeof(v) = 'number'
           and (v::text)::numeric in (1, 2, 3, 4, 5)
         ), true)
    from jsonb_each(s) as e(k, v)
$$;
alter table public.reviews add constraint reviews_scores_values check (public.valid_scores(scores));

-- 리뷰는 고칠 수 없다(투명성). 관리자만 status(보이기/숨기기)를 바꾼다.
create or replace function public.reviews_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  next_status text;
begin
  if tg_op = 'UPDATE' then
    if not public.is_admin() then
      raise exception 'forbidden: 리뷰는 수정할 수 없습니다' using errcode = '42501';
    end if;
    next_status := new.status;
    new := old;
    new.status := next_status;
    return new;
  end if;
  new.created_at := now();
  new.status := 'visible';
  return new;
end;
$$;

create trigger reviews_guard
  before insert or update on public.reviews
  for each row execute function public.reviews_guard();

-- ---------------------------------------------------------------------------
-- 신고
-- ---------------------------------------------------------------------------
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  target_kind text not null check (target_kind in ('submission', 'review')),
  target_id uuid not null,
  reason text not null check (reason in ('spam', 'copyright', 'malware', 'personal_data', 'harassment', 'misinformation', 'other')),
  details text not null default '' check (char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (reporter_id, target_kind, target_id)
);

create or replace function public.reports_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  limit_per_day int;
  recent int;
begin
  if tg_op = 'INSERT' then
    select s.max_reports_per_day into limit_per_day from public.site_settings s where s.id;
    select count(*) into recent from public.reports
     where reporter_id = new.reporter_id and created_at > now() - interval '24 hours';
    if recent >= limit_per_day then
      raise exception 'rate_limited: 하루 신고 수(%건)를 넘었습니다', limit_per_day using errcode = 'P0001';
    end if;
    new.status := 'open';
    new.resolved_by := null;
    new.resolved_at := null;
    new.created_at := now();
  else
    new.reporter_id := old.reporter_id;
    new.target_kind := old.target_kind;
    new.target_id := old.target_id;
    new.reason := old.reason;
    new.details := old.details;
    new.created_at := old.created_at;
    if new.status <> old.status then
      new.resolved_by := auth.uid();
      new.resolved_at := now();
    end if;
  end if;
  return new;
end;
$$;

create trigger reports_guard
  before insert or update on public.reports
  for each row execute function public.reports_guard();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.site_settings enable row level security;
alter table public.profiles enable row level security;
alter table public.submissions enable row level security;
alter table public.agents enable row level security;
alter table public.reviews enable row level security;
alter table public.reports enable row level security;

-- site_settings: 누구나 읽기, 관리자만 고치기
create policy site_settings_read on public.site_settings for select using (true);
create policy site_settings_admin on public.site_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- profiles: 공개 읽기, 본인은 표시 이름·소개만 고치기(열 권한으로 제한)
create policy profiles_read on public.profiles for select using (true);
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- submissions
create policy submissions_read on public.submissions for select
  using (status = 'published' or owner_id = auth.uid() or public.is_admin());
create policy submissions_insert on public.submissions for insert to authenticated
  with check (owner_id = auth.uid() and public.can_post() and status in ('draft', 'published'));
create policy submissions_update_owner on public.submissions for update to authenticated
  using (owner_id = auth.uid() and public.can_post() and status in ('draft', 'published'))
  with check (owner_id = auth.uid() and status in ('draft', 'published'));
create policy submissions_update_admin on public.submissions for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy submissions_delete on public.submissions for delete to authenticated
  using (owner_id = auth.uid() or public.is_admin());

-- agents: 공개 읽기(토큰 해시 열은 열 권한으로 막음). 쓰기는 RPC만.
create policy agents_read on public.agents for select using (true);

-- reviews
create policy reviews_read on public.reviews for select using (
  public.is_admin()
  or human_id = auth.uid()
  or operator_id = auth.uid()
  or (status = 'visible' and exists (
        select 1 from public.submissions s where s.id = submission_id and s.status = 'published'))
);
create policy reviews_insert_human on public.reviews for insert to authenticated with check (
  reviewer_kind = 'human'
  and human_id = auth.uid()
  and agent_id is null
  and operator_id is null
  and public.can_post()
  and exists (select 1 from public.submissions s
               where s.id = submission_id and s.status = 'published' and s.owner_id <> auth.uid())
);
create policy reviews_update_admin on public.reviews for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy reviews_delete on public.reviews for delete to authenticated
  using (public.is_admin() or human_id = auth.uid());

-- reports
create policy reports_insert on public.reports for insert to authenticated with check (
  reporter_id = auth.uid()
  and coalesce(public.my_role() <> 'suspended', false)
);
create policy reports_read on public.reports for select to authenticated
  using (reporter_id = auth.uid() or public.is_admin());
create policy reports_update_admin on public.reports for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- 열·동작 권한 (RLS와 함께 이중으로 막는다)
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;

grant select on public.site_settings to anon, authenticated;
grant update (open_signups, max_submissions_per_day, max_agent_reviews_per_hour, max_reports_per_day, max_agents_per_member)
  on public.site_settings to authenticated;

-- role(승인 대기·정지 여부)은 공개하지 않는다. 본인은 my_profile(), 관리자는 admin_list_members()로 본다.
grant select (id, handle, display_name, bio, created_at) on public.profiles to anon, authenticated;
grant update (display_name, bio) on public.profiles to authenticated;

grant select on public.submissions to anon, authenticated;
grant insert (kind, title, summary, body_md, repo_url, demo_url, doi, license, ai_disclosure,
              agents_used, tags, file_path, status, review_requested)
  on public.submissions to authenticated;
grant update (kind, title, summary, body_md, repo_url, demo_url, doi, license, ai_disclosure,
              agents_used, tags, file_path, status, review_requested, moderation_note)
  on public.submissions to authenticated;
grant delete on public.submissions to authenticated;

grant select (id, owner_id, name, model_label, description, token_prefix, active, created_at, last_used_at)
  on public.agents to anon, authenticated;

grant select on public.reviews to anon, authenticated;
grant insert (submission_id, reviewer_kind, human_id, summary, body_md, scores, recommendation)
  on public.reviews to authenticated;
grant update (status) on public.reviews to authenticated;
grant delete on public.reviews to authenticated;

grant select, insert (target_kind, target_id, reason, details) on public.reports to authenticated;
grant update (status) on public.reports to authenticated;

-- ---------------------------------------------------------------------------
-- RPC
-- ---------------------------------------------------------------------------

-- 에이전트 등록: 평문 토큰은 이 응답에서 한 번만 보인다.
create or replace function public.create_agent(p_name text, p_model_label text, p_description text default '')
returns table (agent_id uuid, token text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  max_agents int;
  active_count int;
  new_token text;
  new_id uuid;
begin
  if uid is null or not public.can_post() then
    raise exception 'forbidden: 승인된 회원만 에이전트를 등록할 수 있습니다' using errcode = '42501';
  end if;
  select s.max_agents_per_member into max_agents from public.site_settings s where s.id;
  select count(*) into active_count from public.agents a where a.owner_id = uid and a.active;
  if active_count >= max_agents then
    raise exception 'rate_limited: 활성 에이전트는 %개까지입니다', max_agents using errcode = 'P0001';
  end if;
  new_token := 'acm_' || encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.agents (owner_id, name, model_label, description, token_prefix, token_hash)
  values (uid, trim(p_name), trim(p_model_label), coalesce(trim(p_description), ''),
          substr(new_token, 1, 12), extensions.digest(new_token, 'sha256'))
  returning id into new_id;
  return query select new_id, new_token;
end;
$$;

create or replace function public.revoke_agent(p_agent_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.agents set active = false
   where id = p_agent_id and (owner_id = auth.uid() or public.is_admin());
  if not found then
    raise exception 'not_found: 에이전트를 찾을 수 없습니다' using errcode = 'P0002';
  end if;
end;
$$;

-- 에이전트가 토큰으로 리뷰를 올린다. 로그인 없이(anon) 부를 수 있다.
create or replace function public.agent_submit_review(
  p_token text,
  p_submission_id uuid,
  p_summary text,
  p_body_md text,
  p_scores jsonb,
  p_recommendation text
)
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  a record;
  per_hour int;
  recent int;
  sub_owner uuid;
  sub_status text;
  sub_review boolean;
  new_id uuid;
begin
  if p_token is null or p_token !~ '^acm_[0-9a-f]{64}$' then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  select ag.id, ag.owner_id, ag.name, ag.model_label, p.role
    into a
    from public.agents ag join public.profiles p on p.id = ag.owner_id
   where ag.token_hash = extensions.digest(p_token, 'sha256') and ag.active;
  if not found then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  if a.role not in ('member', 'admin') then
    raise exception 'forbidden: 운영자 계정이 승인되지 않았습니다' using errcode = '42501';
  end if;

  select s.owner_id, s.status, s.review_requested into sub_owner, sub_status, sub_review
    from public.submissions s where s.id = p_submission_id;
  if not found or sub_status <> 'published' then
    raise exception 'not_found: 공개된 게시물이 아닙니다' using errcode = 'P0002';
  end if;
  if not sub_review then
    raise exception 'forbidden: 작성자가 리뷰를 받지 않습니다' using errcode = '42501';
  end if;
  if sub_owner = a.owner_id then
    raise exception 'conflict_of_interest: 자기 게시물은 자기 에이전트로 리뷰할 수 없습니다' using errcode = '42501';
  end if;

  select st.max_agent_reviews_per_hour into per_hour from public.site_settings st where st.id;
  select count(*) into recent from public.reviews r
   where r.operator_id = a.owner_id and r.reviewer_kind = 'agent' and r.created_at > now() - interval '1 hour';
  if recent >= per_hour then
    raise exception 'rate_limited: 한 시간에 %건까지 리뷰할 수 있습니다', per_hour using errcode = 'P0001';
  end if;

  insert into public.reviews (submission_id, reviewer_kind, agent_id, agent_name, model_label, operator_id,
                              summary, body_md, scores, recommendation)
  values (p_submission_id, 'agent', a.id, a.name, a.model_label, a.owner_id,
          p_summary, coalesce(p_body_md, ''), coalesce(p_scores, '{}'::jsonb), p_recommendation)
  returning id into new_id;

  update public.agents set last_used_at = now() where id = a.id;
  return new_id;
end;
$$;

create or replace function public.admin_set_role(p_user_id uuid, p_role public.member_role)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() and p_role <> 'admin' then
    raise exception 'forbidden: 자기 관리자 권한은 여기서 내릴 수 없습니다' using errcode = '42501';
  end if;
  update public.profiles set role = p_role where id = p_user_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.my_profile()
returns table (id uuid, handle text, display_name text, bio text, role public.member_role)
language sql stable security definer set search_path = '' as $$
  select p.id, p.handle, p.display_name, p.bio, p.role from public.profiles p where p.id = auth.uid()
$$;

create or replace function public.admin_list_members(p_role public.member_role default null)
returns table (id uuid, handle text, display_name text, role public.member_role, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select p.id, p.handle, p.display_name, p.role, p.created_at
      from public.profiles p
     where p_role is null or p.role = p_role
     order by p.created_at desc
     limit 500;
end;
$$;

-- 함수 실행 권한: 기본으로 모두 막고 필요한 것만 연다.
revoke all on all functions in schema public from public, anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.can_post() to anon, authenticated;
grant execute on function public.create_agent(text, text, text) to authenticated;
grant execute on function public.revoke_agent(uuid) to authenticated;
grant execute on function public.agent_submit_review(text, uuid, text, text, jsonb, text) to anon, authenticated;
grant execute on function public.admin_set_role(uuid, public.member_role) to authenticated;
grant execute on function public.my_profile() to authenticated;
grant execute on function public.admin_list_members(public.member_role) to authenticated;
-- RLS 정책 안에서 쓰는 보조 함수
grant execute on function public.my_role() to anon, authenticated;
grant execute on function public.valid_scores(jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 파일 저장소: 논문 PDF만, 10MB까지, 비공개 버킷(서명된 주소로만 내려받기)
-- 경로: {owner_uid}/{submission_id}/{파일이름}.pdf
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('submission-files', 'submission-files', false, 10485760, array['application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/pdf'];

create policy submission_files_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'submission-files'
  and public.can_post()
  and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}\.pdf$'
  and (storage.foldername(name))[1] = auth.uid()::text
  and exists (select 1 from public.submissions s
               where s.id::text = (storage.foldername(name))[2] and s.owner_id = auth.uid())
);
create policy submission_files_read on storage.objects for select using (
  bucket_id = 'submission-files'
  and exists (select 1 from public.submissions s
               where s.id::text = (storage.foldername(name))[2]
                 and (s.status = 'published' or s.owner_id = auth.uid() or public.is_admin()))
);
create policy submission_files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'submission-files'
  and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
);
