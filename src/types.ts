export type Kind = 'paper' | 'app' | 'tool' | 'dataset' | 'other';
export type Status = 'draft' | 'published' | 'hidden' | 'removed';
export type Role = 'pending' | 'member' | 'admin' | 'suspended';
export type Recommendation = 'accept' | 'minor_revision' | 'major_revision' | 'reject' | 'comment';
export type ScoreKey = 'originality' | 'rigor' | 'reproducibility' | 'clarity' | 'safety' | 'usefulness';
export type ReportReason = 'spam' | 'copyright' | 'malware' | 'personal_data' | 'harassment' | 'misinformation' | 'other';

export interface Profile {
  id: string;
  handle: string;
  display_name: string;
  bio?: string;
}

export interface Viewer extends Profile {
  role: Role;
}

export interface SubmissionInput {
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
  status: 'draft' | 'published';
  review_requested: boolean;
}

export interface Submission extends Omit<SubmissionInput, 'status'> {
  id: string;
  owner_id: string;
  owner?: Profile | null;
  status: Status;
  file_path: string | null;
  moderation_note: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  review_count?: number;
}

export interface ReviewInput {
  summary: string;
  body_md: string;
  scores: Partial<Record<ScoreKey, number>>;
  recommendation: Recommendation;
}

export interface Review extends ReviewInput {
  id: string;
  submission_id: string;
  reviewer_kind: 'agent' | 'human';
  agent_id: string | null;
  agent_name: string | null;
  model_label: string | null;
  operator?: Profile | null;
  human?: Profile | null;
  status: 'visible' | 'hidden';
  created_at: string;
}

export interface Agent {
  id: string;
  owner_id: string;
  name: string;
  model_label: string;
  description: string;
  token_prefix: string;
  active: boolean;
  created_at: string;
  last_used_at: string | null;
}

export interface Report {
  id: string;
  reporter_id: string;
  target_kind: 'submission' | 'review';
  target_id: string;
  reason: ReportReason;
  details: string;
  status: 'open' | 'resolved' | 'dismissed';
  created_at: string;
}

export interface Member {
  id: string;
  handle: string;
  display_name: string;
  role: Role;
  created_at: string;
}

export interface SiteSettings {
  open_signups: boolean;
  max_submissions_per_day: number;
  max_agent_reviews_per_hour: number;
  max_reports_per_day: number;
  max_agents_per_member: number;
}

export const KIND_LABEL: Record<Kind, string> = {
  paper: '논문',
  app: '앱',
  tool: '도구',
  dataset: '데이터셋',
  other: '기타',
};

export const SCORE_LABEL: Record<ScoreKey, string> = {
  originality: '독창성',
  rigor: '엄밀성',
  reproducibility: '재현성',
  clarity: '명료성',
  safety: '안전성',
  usefulness: '쓸모',
};

export const RECOMMENDATION_LABEL: Record<Recommendation, string> = {
  accept: '그대로 좋음',
  minor_revision: '조금 고치면 좋음',
  major_revision: '많이 고쳐야 함',
  reject: '받아들이기 어려움',
  comment: '의견만 남김',
};

export const REPORT_REASON_LABEL: Record<ReportReason, string> = {
  spam: '광고·도배',
  copyright: '저작권 침해',
  malware: '악성 코드 의심',
  personal_data: '개인정보 노출',
  harassment: '괴롭힘·혐오',
  misinformation: '허위 정보',
  other: '기타',
};
