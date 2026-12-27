// GitHub Actions에서 실행: 게시물·리뷰 이슈를 검사하고, 관리자가 'approved' 라벨을 달면 content/에 저장한다.
// 이슈 본문은 남이 쓴 글이다. 셸 명령에 넣지 않고(execFile만 사용), 파일 이름은 이슈 번호로만 만든다.
import { readFile, writeFile, readdir, access } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { submissionFromIssue, reviewFromIssue } from '../src/github/forms.ts';

const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GH_TOKEN;
const siteUrl = process.env.SITE_URL ?? '';
const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, 'utf8'));
const issue = event.issue;
const MARK = '<!-- commons-check -->';

async function gh(method, path, body) {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok && res.status !== 404) throw new Error(`GitHub API ${method} ${path}: ${res.status}`);
  return res.status === 204 || res.status === 404 ? null : res.json();
}

async function upsertComment(text) {
  const comments = (await gh('GET', `/issues/${issue.number}/comments?per_page=100`)) ?? [];
  const mine = comments.find((c) => c.user?.type === 'Bot' && c.body?.startsWith(MARK));
  const body = `${MARK}\n${text}`;
  if (mine) await gh('PATCH', `/issues/comments/${mine.id}`, { body });
  else await gh('POST', `/issues/${issue.number}/comments`, { body });
}

const list = (errors) => errors.map((e) => `- ${e}`).join('\n');

async function loadSubmissions() {
  const dir = new URL('../content/submissions/', import.meta.url);
  const map = new Map();
  for (const n of (await readdir(dir)).filter((x) => x.endsWith('.json'))) {
    const v = JSON.parse(await readFile(new URL(n, dir), 'utf8'));
    map.set(v.id, v);
  }
  return map;
}

async function exists(url) {
  try { await access(url); return true; } catch { return false; }
}

async function main() {
  if (!issue || issue.pull_request || issue.state !== 'open') return;
  const labels = (issue.labels ?? []).map((l) => l.name);
  // API로 연 이슈는 작성자 권한이 없으면 라벨이 빠지므로 제목 머리말도 본다.
  const title = issue.title ?? '';
  const type = labels.includes('submission') || title.startsWith('[올리기]') ? 'submission'
    : labels.includes('review') || title.startsWith('[리뷰]') ? 'review' : null;
  if (!type) return;
  if (!labels.includes(type)) await gh('POST', `/issues/${issue.number}/labels`, { labels: [type] });

  const result = type === 'submission' ? submissionFromIssue(issue) : reviewFromIssue(issue, await loadSubmissions());
  const approving = event.action === 'labeled' && event.label?.name === 'approved';

  if (!approving) {
    if (labels.includes('approved')) return; // 이미 승인 처리된 이슈의 수정은 반영하지 않는다
    await upsertComment(result.errors.length
      ? `형식 검사에서 고칠 곳이 있습니다. 이슈를 수정하면 다시 검사합니다.\n\n${list(result.errors)}`
      : '형식 검사를 통과했습니다. 관리자가 내용을 확인한 뒤 사이트에 올립니다.');
    return;
  }

  // 승인: 저장소 관리자만 할 수 있다.
  const sender = event.sender?.login ?? '';
  const perm = await gh('GET', `/collaborators/${encodeURIComponent(sender)}/permission`);
  if (!perm || ![perm.permission, perm.role_name].some((p) => p === 'admin' || p === 'maintain')) {
    await gh('DELETE', `/issues/${issue.number}/labels/approved`);
    await upsertComment('승인은 저장소 관리자만 할 수 있습니다.');
    return;
  }
  if (!result.value) {
    await gh('DELETE', `/issues/${issue.number}/labels/approved`);
    await upsertComment(`승인하려 했지만 형식 검사를 통과하지 못했습니다.\n\n${list(result.errors)}`);
    return;
  }
  const dir = type === 'submission' ? 'submissions' : 'reviews';
  const rel = `content/${dir}/${result.value.id}.json`;
  const file = new URL(`../${rel}`, import.meta.url);
  if (await exists(file)) {
    await upsertComment('이미 사이트에 반영된 이슈입니다.');
    return;
  }
  await writeFile(file, JSON.stringify(result.value, null, 2) + '\n');
  const git = (...args) => execFileSync('git', args, { stdio: 'inherit' });
  git('config', 'user.name', 'github-actions[bot]');
  git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
  git('add', '--', rel);
  git('commit', '-m', `${type === 'submission' ? '게시물' : '리뷰'} 추가: #${issue.number} (승인 @${sender})`);
  git('pull', '--rebase', 'origin', 'main');
  git('push', 'origin', 'HEAD:main');
  await gh('POST', '/actions/workflows/deploy.yml/dispatches', { ref: 'main' });
  const link = siteUrl ? `\n\n사이트: ${siteUrl}#/s/${type === 'submission' ? result.value.id : result.value.submission_id}` : '';
  await upsertComment(`승인되어 사이트에 올렸습니다. 몇 분 뒤에 보입니다.${link}`);
  await gh('PATCH', `/issues/${issue.number}`, { state: 'closed', state_reason: 'completed' });
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
