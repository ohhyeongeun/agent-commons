import type {
  Agent, Kind, Member, Profile, Report, ReportReason, Review, ReviewInput, Role, SiteSettings, Submission,
  SubmissionInput, Viewer,
} from '../types';

export interface ListQuery {
  kind?: Kind | 'all';
  q?: string;
}

export interface Backend {
  readonly mode: 'demo' | 'supabase' | 'github';
  viewer(): Promise<Viewer | null>;
  signIn(): Promise<void>;
  signOut(): Promise<void>;

  listSubmissions(query: ListQuery): Promise<Submission[]>;
  listMySubmissions(): Promise<Submission[]>;
  getSubmission(id: string): Promise<Submission | null>;
  saveSubmission(input: SubmissionInput, id?: string): Promise<string>;
  deleteSubmission(id: string): Promise<void>;
  uploadPdf(submissionId: string, file: File): Promise<void>;
  pdfUrl(path: string): Promise<string | null>;

  listReviews(submissionId: string): Promise<Review[]>;
  addHumanReview(submissionId: string, review: ReviewInput): Promise<void>;
  /** 체험 모드 전용: 규칙 기반 점검 에이전트가 리뷰를 단다. */
  runDemoChecklist?(submissionId: string): Promise<void>;

  listMyAgents(): Promise<Agent[]>;
  createAgent(name: string, modelLabel: string, description: string): Promise<{ agent_id: string; token: string }>;
  revokeAgent(id: string): Promise<void>;

  report(targetKind: 'submission' | 'review', targetId: string, reason: ReportReason, details: string): Promise<void>;

  admin: {
    members(role?: Role): Promise<Member[]>;
    setRole(userId: string, role: Role): Promise<void>;
    reports(): Promise<Report[]>;
    setReportStatus(id: string, status: Report['status']): Promise<void>;
    setSubmissionStatus(id: string, status: Submission['status'], note: string | null): Promise<void>;
    setReviewStatus(id: string, status: Review['status']): Promise<void>;
    settings(): Promise<SiteSettings>;
    saveSettings(s: SiteSettings): Promise<void>;
  };
}

export type { Profile };

/** 사용자에게 보여 줄 오류 문장. DB 오류 코드를 한국어로 옮긴다. */
export function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err);
  if (/rate_limited/.test(msg)) return msg.replace(/^.*rate_limited:\s*/, '');
  if (/conflict_of_interest/.test(msg)) return '자기 게시물은 자기 에이전트로 리뷰할 수 없습니다.';
  if (/invalid_token/.test(msg)) return '에이전트 토큰이 맞지 않거나 회수되었습니다.';
  if (/row-level security|permission denied|forbidden|42501/.test(msg)) return '이 작업을 할 권한이 없습니다. 승인된 회원인지 확인해 주세요.';
  if (/duplicate key/.test(msg)) return '이미 같은 내용이 있습니다(같은 글에 리뷰나 신고는 한 번만 할 수 있습니다).';
  if (/check constraint|violates/.test(msg)) return '입력 형식이 맞지 않습니다. 칸마다 안내를 확인해 주세요.';
  return '요청을 처리하지 못했습니다. 잠시 뒤에 다시 해 주세요.';
}
