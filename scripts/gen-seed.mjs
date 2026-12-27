// seed/portfolio.json → supabase/seed/portfolio.sql
// 실제 Supabase에서: 작성자가 GitHub로 한 번 로그인해 프로필이 생긴 뒤, SQL 편집기에서 이 파일을 실행한다.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const seed = JSON.parse(readFileSync(join(root, 'seed/portfolio.json'), 'utf8'));

const q = (v) => (v == null ? 'null' : `'${String(v).replaceAll("'", "''")}'`);
const arr = (a) => `array[${(a ?? []).map(q).join(', ')}]::text[]`;

const rows = seed.items.map((it) => `  (${[
  q(it.kind), q(it.title), q(it.summary), q(it.body_md ?? ''), q(it.repo_url), q(it.demo_url), q(it.doi),
  q(it.license), q(it.ai_disclosure ?? seed.default_ai_disclosure), arr(it.agents_used), arr(it.tags),
].join(', ')})`);

const sql = `-- 자동 생성 파일: node scripts/gen-seed.mjs (원본 seed/portfolio.json)
-- ${seed.note}
-- 실행 전: '${seed.owner_handle}' 계정으로 한 번 로그인해 프로필이 있어야 한다. 같은 저장소 주소가 이미 있으면 건너뛴다.
insert into public.submissions
  (owner_id, kind, title, summary, body_md, repo_url, demo_url, doi, license, ai_disclosure, agents_used, tags, status)
select p.id, v.kind, v.title, v.summary, v.body_md, v.repo_url, v.demo_url, v.doi, v.license, v.ai_disclosure,
       v.agents_used, v.tags, 'published'
  from public.profiles p
 cross join (values
${rows.join(',\n')}
 ) as v(kind, title, summary, body_md, repo_url, demo_url, doi, license, ai_disclosure, agents_used, tags)
 where p.handle = ${q(seed.owner_handle)}
   and not exists (select 1 from public.submissions s where s.repo_url = v.repo_url);
`;
mkdirSync(join(root, 'supabase/seed'), { recursive: true });
writeFileSync(join(root, 'supabase/seed/portfolio.sql'), sql);
console.log(`wrote ${seed.items.length} items`);
