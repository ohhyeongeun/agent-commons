// 입력 검사. DB의 CHECK 제약과 같은 규칙을 화면에서 먼저 알려 준다(DB가 최종 방어선).
import type { SubmissionInput, ReviewInput, Kind, ScoreKey } from './types';

export type Errors = Partial<Record<string, string>>;

const KINDS: Kind[] = ['paper', 'app', 'tool', 'dataset', 'other'];
const SCORE_KEYS: ScoreKey[] = ['originality', 'rigor', 'reproducibility', 'clarity', 'safety', 'usefulness'];
const URL_RE = /^https:\/\/[^\s<>"'`]+$/;
const DOI_RE = /^10\.[0-9]{4,9}\/[^\s<>"'`]{1,200}$/;
const LICENSE_RE = /^[A-Za-z0-9.+() -]{2,64}$/;

const len = (s: string | null | undefined) => [...(s ?? '')].length;

export function normalizeUrl(s: string | null | undefined): string | null {
  const v = (s ?? '').trim();
  return v === '' ? null : v;
}

export function parseList(s: string, max: number): string[] {
  return s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, max);
}

export function validateSubmission(i: SubmissionInput, hasFile = false): Errors {
  const e: Errors = {};
  if (!KINDS.includes(i.kind)) e.kind = '종류를 골라 주세요.';
  if (len(i.title.trim()) < 3 || len(i.title) > 200) e.title = '제목은 3~200자로 적어 주세요.';
  if (len(i.summary.trim()) < 10 || len(i.summary) > 1000) e.summary = '요약은 10~1000자로 적어 주세요.';
  if (len(i.body_md) > 50000) e.body_md = '본문은 5만 자까지입니다.';
  for (const k of ['repo_url', 'demo_url'] as const) {
    const v = i[k];
    if (v && (!URL_RE.test(v) || v.length > 2000)) e[k] = 'https://로 시작하는 주소만 쓸 수 있습니다.';
  }
  if (i.doi && !DOI_RE.test(i.doi)) e.doi = 'DOI는 10.xxxx/... 형식으로 적어 주세요(https://doi.org/ 없이).';
  if (!LICENSE_RE.test(i.license)) e.license = '라이선스를 SPDX 이름으로 적어 주세요(예: MIT, Apache-2.0, CC-BY-4.0).';
  if (len(i.ai_disclosure.trim()) < 10 || len(i.ai_disclosure) > 2000)
    e.ai_disclosure = 'AI를 어떻게 썼고 사람이 무엇을 확인했는지 10자 이상 적어 주세요.';
  if (i.agents_used.length > 10 || i.agents_used.join('').length > 600) e.agents_used = '에이전트는 10개까지 적어 주세요.';
  if (i.tags.length > 8 || i.tags.join('').length > 240) e.tags = '태그는 8개까지 적어 주세요.';
  if (i.status === 'published' && !i.repo_url && !i.doi && !hasFile)
    e.repo_url = '공개하려면 저장소 주소, DOI, PDF 가운데 하나가 필요합니다.';
  return e;
}

export function validateReview(r: ReviewInput): Errors {
  const e: Errors = {};
  if (len(r.summary.trim()) < 10 || len(r.summary) > 2000) e.summary = '리뷰 요약은 10~2000자로 적어 주세요.';
  if (len(r.body_md) > 20000) e.body_md = '리뷰 본문은 2만 자까지입니다.';
  for (const [k, v] of Object.entries(r.scores)) {
    if (!SCORE_KEYS.includes(k as ScoreKey) || ![1, 2, 3, 4, 5].includes(v as number)) e.scores = '점수는 1~5입니다.';
  }
  return e;
}

/** PDF 파일 검사: 크기, 확장자, 그리고 파일 앞부분이 실제 PDF인지(%PDF-) */
export async function checkPdf(file: File): Promise<string | null> {
  if (file.size > 10 * 1024 * 1024) return 'PDF는 10MB까지 올릴 수 있습니다.';
  if (!/\.pdf$/i.test(file.name)) return 'PDF 파일만 올릴 수 있습니다.';
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const magic = String.fromCharCode(...head);
  if (magic !== '%PDF-') return '파일 내용이 PDF가 아닙니다.';
  return null;
}

export function safeFileName(name: string): string {
  const base = name.replace(/\.pdf$/i, '').replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[._]+/, '').slice(0, 80);
  return `${base || 'paper'}.pdf`;
}
