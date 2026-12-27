// 체험 모드: 서버 없이 이 브라우저(localStorage)에만 저장한다. 계정·외부 서비스가 필요 없다.
import type { Backend, ListQuery } from './types';
import type {
  Agent, Member, Profile, Report, Review, ReviewInput, Role, SiteSettings, Submission, SubmissionInput, Viewer,
} from '../types';
import { checkPdf, safeFileName, validateReview, validateSubmission } from '../validate';
import { runChecklist } from '../review/checklist';
import seed from '../../seed/portfolio.json';

const KEY = 'agent-commons-demo-v1';

interface State {
  signedIn: boolean;
  me: Viewer;
  bot: Profile;
  submissions: Submission[];
  reviews: Review[];
  agents: Agent[];
  reports: Report[];
  settings: SiteSettings;
  files: Record<string, string>; // path → object URL는 저장하지 않고 이름만 둔다
}

function uuid(): string {
  return crypto.randomUUID();
}

function initialState(): State {
  const me: Viewer = { id: uuid(), handle: seed.owner_handle, display_name: seed.owner_display_name, role: 'admin' };
  const bot: Profile = { id: uuid(), handle: 'commons-checker', display_name: '사이트 자동 점검(체험)' };
  const now = Date.now();
  const submissions: Submission[] = seed.items.map((it, i) => {
    const at = new Date(now - i * 3600_000).toISOString();
    return {
      id: uuid(),
      owner_id: me.id,
      owner: me,
      kind: it.kind as Submission['kind'],
      title: it.title,
      summary: it.summary,
      body_md: '',
      repo_url: it.repo_url ?? null,
      demo_url: (it as { demo_url?: string }).demo_url ?? null,
      doi: null,
      license: it.license,
      ai_disclosure: seed.default_ai_disclosure,
      agents_used: [],
      tags: it.tags ?? [],
      file_path: null,
      status: 'published',
      review_requested: true,
      moderation_note: null,
      created_at: at,
      updated_at: at,
      published_at: at,
    };
  });
  return {
    signedIn: true,
    me,
    bot,
    submissions,
    reviews: [],
    agents: [],
    reports: [],
    settings: { open_signups: false, max_submissions_per_day: 5, max_agent_reviews_per_hour: 20, max_reports_per_day: 10, max_agents_per_member: 5 },
    files: {},
  };
}

export class DemoBackend implements Backend {
  readonly mode = 'demo' as const;
  private s: State;
  private blobs = new Map<string, string>();

  constructor() {
    let loaded: State | null = null;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) loaded = JSON.parse(raw) as State;
    } catch {
      loaded = null;
    }
    this.s = loaded ?? initialState();
    this.save();
  }

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.s));
    } catch {
      /* 저장 공간이 없으면 이번 화면에서만 유지 */
    }
  }

  reset() {
    this.s = initialState();
    this.save();
  }

  private requireMember(): Viewer {
    if (!this.s.signedIn) throw new Error('forbidden: 로그인이 필요합니다');
    if (this.s.me.role !== 'member' && this.s.me.role !== 'admin') throw new Error('forbidden');
    return this.s.me;
  }

  private visible(sub: Submission): boolean {
    return sub.status === 'published' || (this.s.signedIn && (sub.owner_id === this.s.me.id || this.s.me.role === 'admin'));
  }

  private withCount(sub: Submission): Submission {
    return { ...sub, review_count: this.s.reviews.filter((r) => r.submission_id === sub.id && r.status === 'visible').length };
  }

  async viewer() {
    return this.s.signedIn ? this.s.me : null;
  }
  async signIn() {
    this.s.signedIn = true;
    this.save();
  }
  async signOut() {
    this.s.signedIn = false;
    this.save();
  }

  async listSubmissions(query: ListQuery) {
    const q = (query.q ?? '').trim().toLowerCase();
    return this.s.submissions
      .filter((x) => x.status === 'published')
      .filter((x) => !query.kind || query.kind === 'all' || x.kind === query.kind)
      .filter((x) => !q || x.title.toLowerCase().includes(q))
      .sort((a, b) => (b.published_at ?? '').localeCompare(a.published_at ?? ''))
      .map((x) => this.withCount(x));
  }

  async listMySubmissions() {
    const me = this.s.me;
    return this.s.submissions.filter((x) => x.owner_id === me.id).map((x) => this.withCount(x));
  }

  async getSubmission(id: string) {
    const sub = this.s.submissions.find((x) => x.id === id);
    return sub && this.visible(sub) ? this.withCount(sub) : null;
  }

  async saveSubmission(input: SubmissionInput, id?: string) {
    const me = this.requireMember();
    const existing = id ? this.s.submissions.find((x) => x.id === id) : undefined;
    const errs = validateSubmission(input, Boolean(existing?.file_path));
    if (Object.keys(errs).length) throw new Error('check constraint');
    const now = new Date().toISOString();
    if (existing) {
      if (existing.owner_id !== me.id || !['draft', 'published'].includes(existing.status)) throw new Error('forbidden');
      Object.assign(existing, input, {
        updated_at: now,
        published_at: existing.published_at ?? (input.status === 'published' ? now : null),
      });
      this.save();
      return existing.id;
    }
    const today = this.s.submissions.filter((x) => x.owner_id === me.id && Date.now() - Date.parse(x.created_at) < 86400_000).length;
    if (me.role !== 'admin' && today >= this.s.settings.max_submissions_per_day)
      throw new Error(`rate_limited: 하루에 올릴 수 있는 게시물 수(${this.s.settings.max_submissions_per_day}개)를 넘었습니다`);
    const sub: Submission = {
      ...input,
      id: uuid(),
      owner_id: me.id,
      owner: me,
      file_path: null,
      moderation_note: null,
      created_at: now,
      updated_at: now,
      published_at: input.status === 'published' ? now : null,
    };
    this.s.submissions.unshift(sub);
    this.save();
    return sub.id;
  }

  async deleteSubmission(id: string) {
    const me = this.requireMember();
    const sub = this.s.submissions.find((x) => x.id === id);
    if (!sub || (sub.owner_id !== me.id && me.role !== 'admin')) throw new Error('forbidden');
    this.s.submissions = this.s.submissions.filter((x) => x.id !== id);
    this.s.reviews = this.s.reviews.filter((r) => r.submission_id !== id);
    this.save();
  }

  async uploadPdf(submissionId: string, file: File) {
    const problem = await checkPdf(file);
    if (problem) throw new Error(problem);
    const me = this.requireMember();
    const sub = this.s.submissions.find((x) => x.id === submissionId);
    if (!sub || sub.owner_id !== me.id) throw new Error('forbidden');
    sub.file_path = `${me.id}/${submissionId}/${safeFileName(file.name)}`;
    this.blobs.set(sub.file_path, URL.createObjectURL(file));
    this.save();
  }

  async pdfUrl(path: string) {
    return this.blobs.get(path) ?? null;
  }

  async listReviews(submissionId: string) {
    const isAdmin = this.s.signedIn && this.s.me.role === 'admin';
    return this.s.reviews.filter((r) => r.submission_id === submissionId && (r.status === 'visible' || isAdmin));
  }

  async addHumanReview(submissionId: string, review: ReviewInput) {
    const me = this.requireMember();
    if (Object.keys(validateReview(review)).length) throw new Error('check constraint');
    const sub = this.s.submissions.find((x) => x.id === submissionId);
    if (!sub || sub.status !== 'published' || sub.owner_id === me.id) throw new Error('forbidden');
    if (this.s.reviews.some((r) => r.submission_id === submissionId && r.human?.id === me.id)) throw new Error('duplicate key');
    this.s.reviews.push({
      ...review,
      id: uuid(),
      submission_id: submissionId,
      reviewer_kind: 'human',
      agent_id: null,
      agent_name: null,
      model_label: null,
      human: me,
      operator: null,
      status: 'visible',
      created_at: new Date().toISOString(),
    });
    this.save();
  }

  async runDemoChecklist(submissionId: string) {
    const sub = this.s.submissions.find((x) => x.id === submissionId);
    if (!sub || sub.status !== 'published') throw new Error('not_found');
    if (!sub.review_requested) throw new Error('forbidden');
    const name = '형식 점검 봇';
    if (this.s.reviews.some((r) => r.submission_id === submissionId && r.agent_name === name)) throw new Error('duplicate key');
    const result = runChecklist(sub);
    this.s.reviews.push({
      id: uuid(),
      submission_id: submissionId,
      reviewer_kind: 'agent',
      agent_id: 'demo-checker',
      agent_name: name,
      model_label: '규칙 기반 점검(LLM 아님)',
      operator: this.s.bot,
      human: null,
      summary: result.summary,
      body_md: result.body_md,
      scores: result.scores,
      recommendation: result.recommendation,
      status: 'visible',
      created_at: new Date().toISOString(),
    });
    this.save();
  }

  async listMyAgents() {
    const me = this.requireMember();
    return this.s.agents.filter((a) => a.owner_id === me.id);
  }

  async createAgent(name: string, modelLabel: string, description: string) {
    const me = this.requireMember();
    if (name.trim().length < 2 || modelLabel.trim().length < 2) throw new Error('check constraint');
    if (this.s.agents.filter((a) => a.owner_id === me.id && a.active).length >= this.s.settings.max_agents_per_member)
      throw new Error(`rate_limited: 활성 에이전트는 ${this.s.settings.max_agents_per_member}개까지입니다`);
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = 'acm_' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    const agent: Agent = {
      id: uuid(),
      owner_id: me.id,
      name: name.trim(),
      model_label: modelLabel.trim(),
      description: description.trim(),
      token_prefix: token.slice(0, 12),
      active: true,
      created_at: new Date().toISOString(),
      last_used_at: null,
    };
    this.s.agents.unshift(agent);
    this.save();
    return { agent_id: agent.id, token };
  }

  async revokeAgent(id: string) {
    const me = this.requireMember();
    const a = this.s.agents.find((x) => x.id === id && x.owner_id === me.id);
    if (!a) throw new Error('not_found');
    a.active = false;
    this.save();
  }

  async report(targetKind: 'submission' | 'review', targetId: string, reason: Report['reason'], details: string) {
    if (!this.s.signedIn) throw new Error('forbidden');
    if (this.s.reports.some((r) => r.target_id === targetId && r.reporter_id === this.s.me.id)) throw new Error('duplicate key');
    this.s.reports.unshift({
      id: uuid(),
      reporter_id: this.s.me.id,
      target_kind: targetKind,
      target_id: targetId,
      reason,
      details: details.slice(0, 1000),
      status: 'open',
      created_at: new Date().toISOString(),
    });
    this.save();
  }

  private requireAdmin() {
    if (!this.s.signedIn || this.s.me.role !== 'admin') throw new Error('forbidden');
  }

  admin = {
    members: async (role?: Role): Promise<Member[]> => {
      this.requireAdmin();
      const all: Member[] = [{ ...this.s.me, created_at: this.s.submissions.at(-1)?.created_at ?? new Date().toISOString() }];
      return all.filter((m) => !role || m.role === role);
    },
    setRole: async () => {
      this.requireAdmin();
    },
    reports: async () => {
      this.requireAdmin();
      return this.s.reports;
    },
    setReportStatus: async (id: string, status: Report['status']) => {
      this.requireAdmin();
      const r = this.s.reports.find((x) => x.id === id);
      if (r) r.status = status;
      this.save();
    },
    setSubmissionStatus: async (id: string, status: Submission['status'], note: string | null) => {
      this.requireAdmin();
      const sub = this.s.submissions.find((x) => x.id === id);
      if (sub) Object.assign(sub, { status, moderation_note: note });
      this.save();
    },
    setReviewStatus: async (id: string, status: Review['status']) => {
      this.requireAdmin();
      const r = this.s.reviews.find((x) => x.id === id);
      if (r) r.status = status;
      this.save();
    },
    settings: async () => {
      this.requireAdmin();
      return { ...this.s.settings };
    },
    saveSettings: async (settings: SiteSettings) => {
      this.requireAdmin();
      this.s.settings = { ...settings };
      this.save();
    },
  };
}
