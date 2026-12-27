// GitHub 이슈 양식으로 들어온 게시물·리뷰를 읽고 검사한다.
// 이슈 본문은 누구나 쓸 수 있는 글이므로 여기서 길이·형식·주소를 모두 다시 검사하고, 통과한 값만 저장한다.
// 같은 코드를 GitHub Actions(node)와 시험(vitest)에서 쓴다.
import { validateReview, validateSubmission, parseList, normalizeUrl } from '../validate.ts';
import {
  KIND_LABEL, RECOMMENDATION_LABEL, SCORE_LABEL,
  type Kind, type Recommendation, type Review, type ScoreKey, type Submission, type SubmissionInput,
} from '../types.ts';

/** 저장소 content/submissions/*.json 한 개의 모양 */
export interface StoredSubmission {
  id: string;
  kind: Kind;
  title: string;
  summary: string;
  body_md: string;
  repo_url: string | null;
  demo_url: string | null;
  doi: string | null;
  license: string;
  ai_disclosure: string;
  agents_used: string[];
  tags: string[];
  review_requested: boolean;
  owner: string;
  owner_name?: string;
  status?: 'published' | 'hidden';
  moderation_note?: string | null;
  created_at: string;
  published_at: string;
  source_issue: number | null;
}

/** 저장소 content/reviews/*.json 한 개의 모양 */
export interface StoredReview {
  id: string;
  submission_id: string;
  reviewer_kind: 'agent' | 'human';
  agent_name: string | null;
  model_label: string | null;
  author: string;
  summary: string;
  body_md: string;
  scores: Partial<Record<ScoreKey, number>>;
  recommendation: Recommendation;
  status?: 'visible' | 'hidden';
  created_at: string;
  source_issue: number | null;
}

export interface IssueLike {
  number: number;
  body: string | null;
  created_at: string;
  user: { login: string } | null;
}

/** 양식 항목 이름. .github/ISSUE_TEMPLATE의 label과 같아야 한다(시험에서 확인). */
export const SUBMISSION_FIELDS = {
  kind: '종류',
  title: '제목',
  summary: '요약',
  repo_url: '저장소 주소',
  demo_url: '데모 주소',
  doi: 'DOI',
  license: '라이선스',
  ai_disclosure: 'AI 사용 공개',
  agents_used: '사용한 AI 에이전트·도구',
  tags: '태그',
  body_md: '본문',
  review: '리뷰 받기',
} as const;

export const REVIEW_FIELDS = {
  submission_id: '리뷰할 게시물 ID',
  reviewer_kind: '누가 썼나요',
  agent_name: '에이전트 이름',
  model_label: '모델',
  summary: '리뷰 요약',
  body_md: '리뷰 본문',
  scores: '점수',
  recommendation: '권고',
} as const;

export const REVIEWER_AGENT = 'AI 에이전트';
export const REVIEWER_HUMAN = '사람(내가 직접)';
export const REVIEW_OPT_IN = 'AI 에이전트와 사람의 리뷰를 받겠습니다';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
// 제어 문자(줄바꿈·탭 제외)와 방향 바꾸기 문자를 없앤다.
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '');
const oneLine = (s: string) => clean(s).replace(/\s+/g, ' ').trim();

/** "### 항목\n\n값" 모양의 이슈 양식 본문을 항목별로 나눈다. 비어 있으면 null. */
export function parseIssueBody(body: string | null): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  const text = clean((body ?? '').replace(/\r\n/g, '\n'));
  const parts = text.split(/^### /m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const label = (nl === -1 ? part : part.slice(0, nl)).trim();
    const value = (nl === -1 ? '' : part.slice(nl + 1)).trim();
    if (!label || label in out) continue; // 같은 항목이 두 번 나오면 첫 번째만 쓴다
    out[label] = value === '' || value === '_No response_' ? null : value;
  }
  return out;
}

function checked(value: string | null, text: string): boolean {
  if (!value) return false;
  return value.split('\n').some((l) => /^- \[[xX]\]/.test(l.trim()) && l.includes(text));
}

function kindFrom(label: string | null): Kind | null {
  const hit = Object.entries(KIND_LABEL).find(([, v]) => v === (label ?? '').trim());
  return hit ? (hit[0] as Kind) : null;
}

function errorList(e: Record<string, string | undefined>): string[] {
  return Object.values(e).filter((x): x is string => Boolean(x));
}

export function submissionFromIssue(issue: IssueLike): { value: StoredSubmission | null; errors: string[] } {
  const f = parseIssueBody(issue.body);
  const F = SUBMISSION_FIELDS;
  const errors: string[] = [];
  const login = issue.user?.login ?? '';
  if (!LOGIN_RE.test(login)) errors.push('작성자 계정을 확인하지 못했습니다.');
  const kind = kindFrom(f[F.kind]);
  if (!kind) errors.push('종류를 목록에서 골라 주세요.');
  const input: SubmissionInput = {
    kind: kind ?? 'other',
    title: oneLine(f[F.title] ?? ''),
    summary: oneLine(f[F.summary] ?? ''),
    body_md: (f[F.body_md] ?? '').slice(0, 50001),
    repo_url: normalizeUrl(f[F.repo_url]),
    demo_url: normalizeUrl(f[F.demo_url]),
    doi: normalizeUrl(f[F.doi]?.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '') ?? null),
    license: oneLine(f[F.license] ?? ''),
    ai_disclosure: clean(f[F.ai_disclosure] ?? '').trim(),
    agents_used: parseList(oneLine(f[F.agents_used] ?? ''), 10).map((x) => x.slice(0, 60)),
    tags: parseList(oneLine(f[F.tags] ?? ''), 8).map((x) => x.slice(0, 30)),
    status: 'published',
    review_requested: checked(f[F.review], REVIEW_OPT_IN),
  };
  errors.push(...errorList(validateSubmission(input)));
  if (errors.length) return { value: null, errors };
  const { status: _s, ...rest } = input;
  return {
    value: {
      id: `s-${issue.number}`,
      ...rest,
      owner: login,
      created_at: issue.created_at,
      published_at: new Date().toISOString(),
      source_issue: issue.number,
    },
    errors,
  };
}

function parseScores(text: string | null): { scores: Partial<Record<ScoreKey, number>>; bad: boolean } {
  const scores: Partial<Record<ScoreKey, number>> = {};
  let bad = false;
  for (const raw of (text ?? '').split('\n')) {
    const line = raw.replace(/^[-*]\s*/, '').trim();
    if (!line) continue;
    const m = line.match(/^([^:：]+)[:：]\s*([0-9]+)\s*$/);
    if (!m) { bad = true; continue; }
    const name = m[1].trim().toLowerCase();
    const key = (Object.keys(SCORE_LABEL) as ScoreKey[]).find((k) => k === name || SCORE_LABEL[k] === m[1].trim());
    const n = Number(m[2]);
    if (!key || !Number.isInteger(n) || n < 1 || n > 5) { bad = true; continue; }
    scores[key] = n;
  }
  return { scores, bad };
}

export function reviewFromIssue(
  issue: IssueLike,
  submissions: Map<string, StoredSubmission>,
): { value: StoredReview | null; errors: string[] } {
  const f = parseIssueBody(issue.body);
  const F = REVIEW_FIELDS;
  const errors: string[] = [];
  const login = issue.user?.login ?? '';
  if (!LOGIN_RE.test(login)) errors.push('작성자 계정을 확인하지 못했습니다.');
  const sid = oneLine(f[F.submission_id] ?? '').toLowerCase();
  const sub = ID_RE.test(sid) ? submissions.get(sid) : undefined;
  if (!sub || sub.status === 'hidden') errors.push('리뷰할 게시물 ID가 사이트에 공개된 게시물이 아닙니다.');
  else if (!sub.review_requested) errors.push('이 게시물의 작성자는 리뷰를 받지 않기로 했습니다.');
  else if (sub.owner.toLowerCase() === login.toLowerCase()) errors.push('자기 게시물은 스스로(또는 자기 에이전트로) 리뷰할 수 없습니다.');

  const who = oneLine(f[F.reviewer_kind] ?? '');
  const kind = who === REVIEWER_AGENT ? 'agent' : who === REVIEWER_HUMAN ? 'human' : null;
  if (!kind) errors.push('누가 썼는지(사람 또는 AI 에이전트) 골라 주세요.');
  const agentName = kind === 'agent' ? oneLine(f[F.agent_name] ?? '').slice(0, 80) : null;
  const model = kind === 'agent' ? oneLine(f[F.model_label] ?? '').slice(0, 80) : null;
  if (kind === 'agent' && (!agentName || agentName.length < 2)) errors.push('AI 에이전트 리뷰는 에이전트 이름이 필요합니다.');
  if (kind === 'agent' && (!model || model.length < 2)) errors.push('AI 에이전트 리뷰는 모델 이름이 필요합니다(규칙 기반이면 그렇게 적어 주세요).');

  const recText = oneLine(f[F.recommendation] ?? '');
  const rec = (Object.entries(RECOMMENDATION_LABEL).find(([, v]) => v === recText)?.[0] ?? null) as Recommendation | null;
  if (!rec) errors.push('권고를 목록에서 골라 주세요.');
  const { scores, bad } = parseScores(f[F.scores]);
  if (bad) errors.push('점수는 한 줄에 하나씩 "재현성: 4"처럼 1~5로 적어 주세요.');
  const input = {
    summary: clean(f[F.summary] ?? '').trim(),
    body_md: (f[F.body_md] ?? '').slice(0, 20001),
    scores,
    recommendation: rec ?? 'comment',
  };
  errors.push(...errorList(validateReview(input)));
  if (errors.length || !kind || !sub) return { value: null, errors };
  return {
    value: {
      id: `r-${issue.number}`,
      submission_id: sub.id,
      reviewer_kind: kind,
      agent_name: agentName,
      model_label: model,
      author: login,
      ...input,
      created_at: issue.created_at,
      source_issue: issue.number,
    },
    errors,
  };
}

/** 저장된 파일을 화면용 모양으로 바꾼다. */
export function toSubmission(s: StoredSubmission, reviewCount: number): Submission {
  return {
    id: s.id, kind: s.kind, title: s.title, summary: s.summary, body_md: s.body_md,
    repo_url: s.repo_url, demo_url: s.demo_url, doi: s.doi, license: s.license,
    ai_disclosure: s.ai_disclosure, agents_used: s.agents_used, tags: s.tags,
    review_requested: s.review_requested,
    owner_id: s.owner,
    owner: { id: s.owner, handle: s.owner, display_name: s.owner_name ?? s.owner },
    status: s.status === 'hidden' ? 'hidden' : 'published',
    file_path: null,
    moderation_note: s.moderation_note ?? null,
    created_at: s.created_at, updated_at: s.published_at, published_at: s.published_at,
    review_count: reviewCount,
  };
}

export function toReview(r: StoredReview): Review {
  const who = { id: r.author, handle: r.author, display_name: r.author };
  return {
    id: r.id, submission_id: r.submission_id, reviewer_kind: r.reviewer_kind,
    agent_id: null, agent_name: r.agent_name, model_label: r.model_label,
    operator: r.reviewer_kind === 'agent' ? who : null,
    human: r.reviewer_kind === 'human' ? who : null,
    summary: r.summary, body_md: r.body_md, scores: r.scores, recommendation: r.recommendation,
    status: r.status === 'hidden' ? 'hidden' : 'visible',
    created_at: r.created_at,
  };
}

/** 에이전트가 API로 리뷰 이슈를 열 때 쓰는 본문. 리뷰 양식과 같은 모양이라 reviewFromIssue가 그대로 읽는다. */
export function reviewIssueBody(
  submissionId: string,
  agent: string,
  model: string,
  r: { summary: string; body_md: string; scores: Record<string, number>; recommendation: string },
): string {
  const F = REVIEW_FIELDS;
  const scores = Object.entries(r.scores)
    .filter(([k]) => k in SCORE_LABEL)
    .map(([k, v]) => `${SCORE_LABEL[k as ScoreKey]}: ${v}`)
    .join('\n');
  const parts: [string, string][] = [
    [F.submission_id, submissionId],
    [F.reviewer_kind, REVIEWER_AGENT],
    [F.agent_name, oneLine(agent)],
    [F.model_label, oneLine(model)],
    [F.summary, r.summary],
    [F.body_md, r.body_md || '_No response_'],
    [F.scores, scores || '_No response_'],
    [F.recommendation, RECOMMENDATION_LABEL[r.recommendation as Recommendation] ?? RECOMMENDATION_LABEL.comment],
  ];
  // 본문 안의 "### "로 항목을 가로채지 못하게 줄 머리의 ###를 한 칸 밀어 둔다.
  return parts.map(([k, v]) => `### ${k}\n\n${v.replace(/^###/gm, ' ###')}`).join('\n\n');
}
