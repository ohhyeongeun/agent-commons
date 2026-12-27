// seed/portfolio.json을 content/submissions/*.json 파일로 옮긴다(GitHub 모드용). 이미 있는 파일은 건드리지 않는다.
import { readFile, writeFile, access } from 'node:fs/promises';
const seed = JSON.parse(await readFile(new URL('../seed/portfolio.json', import.meta.url), 'utf8'));
const now = '2026-12-27T00:00:00.000Z';
for (const it of seed.items) {
  const name = it.repo_url.split('/').pop().toLowerCase();
  const id = `s-${name}`.slice(0, 80);
  const file = new URL(`../content/submissions/${id}.json`, import.meta.url);
  try { await access(file); continue; } catch { /* 새로 만든다 */ }
  const rec = {
    id, kind: it.kind, title: it.title, summary: it.summary, body_md: it.body_md ?? '',
    repo_url: it.repo_url, demo_url: it.demo_url ?? null, doi: it.doi ?? null, license: it.license,
    ai_disclosure: it.ai_disclosure ?? seed.default_ai_disclosure, agents_used: it.agents_used ?? [], tags: it.tags ?? [],
    review_requested: true, owner: seed.owner_handle, owner_name: seed.owner_display_name,
    created_at: now, published_at: now, source_issue: null,
  };
  await writeFile(file, JSON.stringify(rec, null, 2) + '\n');
  console.log('만듦', id);
}
