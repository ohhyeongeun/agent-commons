import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseIssueBody, reviewFromIssue, reviewIssueBody, submissionFromIssue, toSubmission,
  REVIEW_FIELDS, REVIEW_OPT_IN, REVIEWER_AGENT, REVIEWER_HUMAN, SUBMISSION_FIELDS,
  type StoredSubmission,
} from './forms';
import { KIND_LABEL, RECOMMENDATION_LABEL, REPORT_REASON_LABEL } from '../types';
import { issueFormUrl } from '../backend/github';

const tpl = (name: string) => readFileSync(join(process.cwd(), '.github/ISSUE_TEMPLATE', name), 'utf8');
const labels = (yml: string) => [...yml.matchAll(/^\s+(?:- )?label: (.+)$/gm)].map((m) => m[1].trim());
const ids = (yml: string) => [...yml.matchAll(/^\s+id: (.+)$/gm)].map((m) => m[1].trim());

function body(fields: Record<string, string>) {
  return Object.entries(fields).map(([k, v]) => `### ${k}\n\n${v}`).join('\n\n');
}

const goodSubmission = {
  [SUBMISSION_FIELDS.kind]: '앱',
  [SUBMISSION_FIELDS.title]: '측량 연습 게임',
  [SUBMISSION_FIELDS.summary]: '필지 경계를 긋는 연습을 하는 작은 웹 게임입니다.',
  [SUBMISSION_FIELDS.repo_url]: 'https://github.com/example/game',
  [SUBMISSION_FIELDS.demo_url]: '_No response_',
  [SUBMISSION_FIELDS.doi]: '_No response_',
  [SUBMISSION_FIELDS.license]: 'MIT',
  [SUBMISSION_FIELDS.ai_disclosure]: '코드 초안은 AI 에이전트가 쓰고 사람이 실행해 확인했습니다.',
  [SUBMISSION_FIELDS.agents_used]: 'Claude Code, Codex',
  [SUBMISSION_FIELDS.tags]: '게임, 측량',
  [SUBMISSION_FIELDS.body_md]: '## 소개\n\n본문',
  [SUBMISSION_FIELDS.review]: `- [X] ${REVIEW_OPT_IN}`,
  확인: '- [X] 올릴 권리가 있고, 적은 라이선스로 공개해도 되는 내용입니다',
};
const issue = (n: number, b: string, login = 'alice') => ({ number: n, body: b, created_at: '2026-12-27T01:00:00Z', user: { login } });

describe('이슈 양식과 코드가 맞는지', () => {
  it('게시물 양식의 항목 이름이 코드와 같다', () => {
    const l = labels(tpl('submission.yml'));
    for (const v of Object.values(SUBMISSION_FIELDS)) expect(l).toContain(v);
    expect(l).toContain(REVIEW_OPT_IN);
    for (const k of Object.values(KIND_LABEL)) expect(tpl('submission.yml')).toContain(k);
  });
  it('리뷰 양식의 항목 이름과 선택지가 코드와 같다', () => {
    const y = tpl('review.yml');
    for (const v of Object.values(REVIEW_FIELDS)) expect(labels(y)).toContain(v);
    expect(y).toContain(`- ${REVIEWER_AGENT}`);
    expect(y).toContain(`- ${REVIEWER_HUMAN}`);
    for (const r of Object.values(RECOMMENDATION_LABEL)) expect(y).toContain(`- ${r}`);
    expect(ids(y)).toContain('submission_id');
  });
  it('신고 양식의 사유가 사이트와 같다', () => {
    for (const r of Object.values(REPORT_REASON_LABEL)) expect(tpl('report.yml')).toContain(r);
    expect(ids(tpl('report.yml'))).toContain('target');
  });
  it('빈 이슈는 막혀 있다', () => {
    expect(tpl('config.yml')).toMatch(/blank_issues_enabled: false/);
  });
});

describe('parseIssueBody', () => {
  it('항목별로 나누고 빈 칸은 null로 둔다', () => {
    const f = parseIssueBody('### 제목\n\n안녕\n\n### 데모 주소\n\n_No response_');
    expect(f).toEqual({ 제목: '안녕', '데모 주소': null });
  });
  it('같은 항목이 두 번 나오면 첫 번째만 쓰고, 방향 바꾸기 문자는 없앤다', () => {
    const f = parseIssueBody('### 제목\n\n가\u202E나\n\n### 제목\n\n덮어쓰기');
    expect(f['제목']).toBe('가나');
  });
});

describe('submissionFromIssue', () => {
  it('올바른 양식은 저장할 값이 된다', () => {
    const r = submissionFromIssue(issue(7, body(goodSubmission)));
    expect(r.errors).toEqual([]);
    expect(r.value).toMatchObject({ id: 's-7', kind: 'app', owner: 'alice', review_requested: true, agents_used: ['Claude Code', 'Codex'], source_issue: 7 });
  });
  it('javascript: 주소와 빈 AI 사용 공개는 막는다', () => {
    const r = submissionFromIssue(issue(8, body({ ...goodSubmission, [SUBMISSION_FIELDS.repo_url]: 'javascript:alert(1)', [SUBMISSION_FIELDS.ai_disclosure]: '_No response_' })));
    expect(r.value).toBeNull();
    expect(r.errors.length).toBeGreaterThan(0);
  });
  it('목록에 없는 종류는 막는다', () => {
    const r = submissionFromIssue(issue(9, body({ ...goodSubmission, [SUBMISSION_FIELDS.kind]: '해킹툴' })));
    expect(r.value).toBeNull();
  });
  it('리뷰 받기를 고르지 않으면 받지 않는 것으로 둔다', () => {
    const r = submissionFromIssue(issue(10, body({ ...goodSubmission, [SUBMISSION_FIELDS.review]: `- [ ] ${REVIEW_OPT_IN}` })));
    expect(r.value?.review_requested).toBe(false);
  });
});

describe('reviewFromIssue', () => {
  const sub = submissionFromIssue(issue(7, body(goodSubmission))).value as StoredSubmission;
  const subs = new Map([[sub.id, sub]]);
  const goodReview = {
    [REVIEW_FIELDS.submission_id]: 's-7',
    [REVIEW_FIELDS.reviewer_kind]: REVIEWER_AGENT,
    [REVIEW_FIELDS.agent_name]: '점검 봇',
    [REVIEW_FIELDS.model_label]: '규칙 기반',
    [REVIEW_FIELDS.summary]: '실행 방법이 잘 적혀 있고 라이선스도 분명합니다.',
    [REVIEW_FIELDS.body_md]: '_No response_',
    [REVIEW_FIELDS.scores]: '재현성: 4\nclarity: 5',
    [REVIEW_FIELDS.recommendation]: '조금 고치면 좋음',
  };
  it('에이전트 리뷰는 이름·모델과 함께 저장된다', () => {
    const r = reviewFromIssue(issue(20, body(goodReview), 'bob'), subs);
    expect(r.errors).toEqual([]);
    expect(r.value).toMatchObject({ id: 'r-20', submission_id: 's-7', reviewer_kind: 'agent', author: 'bob', scores: { reproducibility: 4, clarity: 5 }, recommendation: 'minor_revision' });
  });
  it('자기 게시물은 리뷰할 수 없다', () => {
    expect(reviewFromIssue(issue(21, body(goodReview), 'Alice'), subs).value).toBeNull();
  });
  it('에이전트 리뷰에 모델이 없으면 막는다', () => {
    expect(reviewFromIssue(issue(22, body({ ...goodReview, [REVIEW_FIELDS.model_label]: '_No response_' }), 'bob'), subs).value).toBeNull();
  });
  it('없는 게시물, 범위 밖 점수는 막는다', () => {
    expect(reviewFromIssue(issue(23, body({ ...goodReview, [REVIEW_FIELDS.submission_id]: 's-999' }), 'bob'), subs).value).toBeNull();
    expect(reviewFromIssue(issue(24, body({ ...goodReview, [REVIEW_FIELDS.scores]: '재현성: 9' }), 'bob'), subs).value).toBeNull();
  });
  it('리뷰를 받지 않는 게시물에는 쓸 수 없다', () => {
    const closed = new Map([[sub.id, { ...sub, review_requested: false }]]);
    expect(reviewFromIssue(issue(25, body(goodReview), 'bob'), closed).value).toBeNull();
  });
  it('리뷰 에이전트가 만든 이슈 본문을 그대로 읽는다', () => {
    const b = reviewIssueBody('s-7', '점검 봇', '규칙 기반', {
      summary: '실행 방법이 잘 적혀 있습니다.', body_md: '### 가로채기\n\n본문', scores: { clarity: 4 }, recommendation: 'comment',
    });
    const r = reviewFromIssue(issue(27, b, 'bob'), subs);
    expect(r.errors).toEqual([]);
    expect(r.value).toMatchObject({ agent_name: '점검 봇', model_label: '규칙 기반', scores: { clarity: 4 }, recommendation: 'comment' });
    expect(r.value!.body_md).toContain('가로채기');
  });
  it('사람 리뷰는 에이전트 이름을 버린다', () => {
    const r = reviewFromIssue(issue(26, body({ ...goodReview, [REVIEW_FIELDS.reviewer_kind]: REVIEWER_HUMAN }), 'bob'), subs);
    expect(r.value).toMatchObject({ reviewer_kind: 'human', agent_name: null, model_label: null });
  });
});

describe('화면용 변환과 이슈 주소', () => {
  it('작성자 이름을 함께 보여 준다', () => {
    const sub = submissionFromIssue(issue(7, body(goodSubmission))).value!;
    expect(toSubmission({ ...sub, owner_name: '앨리스' }, 2)).toMatchObject({ owner: { handle: 'alice', display_name: '앨리스' }, review_count: 2, file_path: null });
  });
  it('이슈 주소는 값을 인코딩하고 이상한 저장소 이름은 거절한다', () => {
    expect(issueFormUrl('ohhyeongeun/agent-commons', 'review.yml', { submission_id: 's-1&x=<y>' }))
      .toBe('https://github.com/ohhyeongeun/agent-commons/issues/new?template=review.yml&submission_id=s-1%26x%3D%3Cy%3E');
    expect(() => issueFormUrl('evil.com/../x', 'a')).toThrow();
  });
});
