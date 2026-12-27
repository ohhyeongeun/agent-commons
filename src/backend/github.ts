// GitHub 모드: 서버 없이 GitHub Pages에 올린다. 게시물·리뷰는 저장소의 content/를 빌드할 때 묶은
// data/commons.json에서 읽기만 하고, 올리기·리뷰·신고는 GitHub 이슈 양식으로 받는다(관리자 승인 뒤 반영).
import type { Backend, ListQuery } from './types';
import type { Review, Submission } from '../types';

interface Data {
  generated_at: string;
  submissions: Submission[];
  reviews: Review[];
}

const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

/** 이슈 양식으로 가는 주소. 값은 URLSearchParams로만 넣는다. */
export function issueFormUrl(repo: string, template: string, fields: Record<string, string> = {}): string {
  if (!REPO_RE.test(repo)) throw new Error('저장소 이름 형식이 맞지 않습니다');
  const q = new URLSearchParams({ template, ...fields });
  return `https://github.com/${repo}/issues/new?${q}`;
}

function readOnly(): never {
  throw new Error('GitHub 모드에서는 GitHub 이슈로 올립니다.');
}

export class GithubBackend implements Backend {
  readonly mode = 'github' as const;
  private data: Promise<Data>;

  constructor(readonly repo: string, dataUrl = './data/commons.json') {
    if (!REPO_RE.test(repo)) throw new Error('VITE_GITHUB_REPO 형식이 맞지 않습니다');
    this.data = fetch(dataUrl, { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error('게시물 목록을 불러오지 못했습니다.');
      return r.json() as Promise<Data>;
    });
  }

  issueUrl(template: string, fields?: Record<string, string>) {
    return issueFormUrl(this.repo, template, fields);
  }

  async viewer() { return null; }
  async signIn() { readOnly(); }
  async signOut() {}

  async listSubmissions(query: ListQuery): Promise<Submission[]> {
    const { submissions } = await this.data;
    const q = (query.q ?? '').trim().toLowerCase();
    return submissions.filter((s) =>
      (!query.kind || query.kind === 'all' || s.kind === query.kind) &&
      (!q || [s.title, s.summary, s.tags.join(' '), s.owner?.handle ?? ''].join(' ').toLowerCase().includes(q)));
  }
  async listMySubmissions() { return []; }
  async getSubmission(id: string) {
    return (await this.data).submissions.find((s) => s.id === id) ?? null;
  }
  async saveSubmission(): Promise<string> { readOnly(); }
  async deleteSubmission() { readOnly(); }
  async uploadPdf() { readOnly(); }
  async pdfUrl() { return null; }

  async listReviews(submissionId: string) {
    return (await this.data).reviews
      .filter((r) => r.submission_id === submissionId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  async addHumanReview() { readOnly(); }

  async listMyAgents() { return []; }
  async createAgent(): Promise<{ agent_id: string; token: string }> { readOnly(); }
  async revokeAgent() { readOnly(); }
  async report() { readOnly(); }

  admin = {
    members: async () => [],
    setRole: async () => readOnly(),
    reports: async () => [],
    setReportStatus: async () => readOnly(),
    setSubmissionStatus: async () => readOnly(),
    setReviewStatus: async () => readOnly(),
    settings: async () => readOnly(),
    saveSettings: async () => readOnly(),
  };
}
