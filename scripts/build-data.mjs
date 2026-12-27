// content/의 게시물·리뷰를 검사해 public/data/commons.json 하나로 묶는다. 빌드 전에 실행한다.
// 형식이 틀린 파일이 하나라도 있으면 빌드를 멈춘다(사람이 직접 고친 파일도 같은 검사를 받는다).
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { validateSubmission, validateReview } from '../src/validate.ts';
import { toSubmission, toReview } from '../src/github/forms.ts';

const root = new URL('../', import.meta.url);
const ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

async function readDir(dir) {
  const names = (await readdir(new URL(dir, root)).catch(() => [])).filter((n) => n.endsWith('.json')).sort();
  const out = [];
  for (const n of names) {
    const v = JSON.parse(await readFile(new URL(`${dir}/${n}`, root), 'utf8'));
    if (!ID_RE.test(v.id) || `${v.id}.json` !== n) throw new Error(`${dir}/${n}: 파일 이름과 id가 맞지 않습니다`);
    out.push(v);
  }
  return out;
}

const subs = await readDir('content/submissions');
const reviews = await readDir('content/reviews');
const problems = [];
for (const s of subs) {
  const e = validateSubmission({ ...s, status: 'published' });
  if (Object.keys(e).length) problems.push(`${s.id}: ${Object.values(e).join(' / ')}`);
}
const visible = new Map(subs.filter((s) => s.status !== 'hidden').map((s) => [s.id, s]));
for (const r of reviews) {
  const e = validateReview(r);
  if (Object.keys(e).length) problems.push(`${r.id}: ${Object.values(e).join(' / ')}`);
  if (!['agent', 'human'].includes(r.reviewer_kind)) problems.push(`${r.id}: reviewer_kind`);
  if (!subs.some((s) => s.id === r.submission_id)) problems.push(`${r.id}: 없는 게시물 ${r.submission_id}`);
}
if (problems.length) {
  console.error('content 검사 실패:\n' + problems.join('\n'));
  process.exit(1);
}
const shownReviews = reviews.filter((r) => r.status !== 'hidden' && visible.has(r.submission_id));
const count = (id) => shownReviews.filter((r) => r.submission_id === id).length;
const data = {
  generated_at: new Date().toISOString(),
  submissions: [...visible.values()]
    .map((s) => toSubmission(s, count(s.id)))
    .sort((a, b) => (b.published_at ?? '').localeCompare(a.published_at ?? '')),
  reviews: shownReviews.map(toReview),
};
await mkdir(new URL('public/data/', root), { recursive: true });
await writeFile(new URL('public/data/commons.json', root), JSON.stringify(data));
console.log(`게시물 ${data.submissions.length}개, 리뷰 ${data.reviews.length}개를 묶었습니다.`);
