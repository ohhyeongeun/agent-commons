import { describe, expect, it } from 'vitest';
import { checkPdf, parseList, safeFileName, validateReview, validateSubmission } from './validate';
import type { SubmissionInput } from './types';

const base: SubmissionInput = {
  kind: 'paper',
  title: '좋은 제목',
  summary: '열 글자가 넘는 요약입니다.',
  body_md: '',
  repo_url: 'https://github.com/a/b',
  demo_url: null,
  doi: null,
  license: 'MIT',
  ai_disclosure: 'Claude Code로 초안을 쓰고 직접 검토했습니다.',
  agents_used: ['Claude Code'],
  tags: [],
  status: 'published',
  review_requested: true,
};

describe('게시물 검사', () => {
  it('정상 입력은 통과', () => expect(validateSubmission(base)).toEqual({}));
  it('https가 아닌 주소는 거부', () => {
    expect(validateSubmission({ ...base, repo_url: 'javascript:alert(1)' }).repo_url).toBeTruthy();
    expect(validateSubmission({ ...base, repo_url: 'http://example.com' }).repo_url).toBeTruthy();
    expect(validateSubmission({ ...base, demo_url: 'https://a.b/"onmouseover=x' }).demo_url).toBeTruthy();
  });
  it('공개에는 출처가 필요, 초안은 괜찮음', () => {
    expect(validateSubmission({ ...base, repo_url: null }).repo_url).toBeTruthy();
    expect(validateSubmission({ ...base, repo_url: null }, true)).toEqual({});
    expect(validateSubmission({ ...base, repo_url: null, status: 'draft' })).toEqual({});
  });
  it('AI 사용 공개는 필수', () => expect(validateSubmission({ ...base, ai_disclosure: '' }).ai_disclosure).toBeTruthy());
  it('DOI 형식', () => {
    expect(validateSubmission({ ...base, doi: '10.5281/zenodo.123' })).toEqual({});
    expect(validateSubmission({ ...base, doi: 'https://doi.org/10.5281/x' }).doi).toBeTruthy();
  });
  it('SPDX 식 라이선스', () => {
    expect(validateSubmission({ ...base, license: 'MIT AND CC-BY-4.0' })).toEqual({});
    expect(validateSubmission({ ...base, license: '<b>MIT</b>' }).license).toBeTruthy();
  });
  it('목록 나누기', () => expect(parseList(' a, ,b ,c', 2)).toEqual(['a', 'b']));
});

describe('리뷰 검사', () => {
  it('점수 범위', () => {
    expect(validateReview({ summary: '열 글자가 넘는 리뷰', body_md: '', scores: { rigor: 6 }, recommendation: 'comment' }).scores).toBeTruthy();
    expect(validateReview({ summary: '열 글자가 넘는 리뷰', body_md: '', scores: { rigor: 3 }, recommendation: 'comment' })).toEqual({});
  });
});

describe('PDF 검사', () => {
  const file = (bytes: string, name: string, size?: number) => {
    const f = new File([bytes], name, { type: 'application/pdf' });
    if (size) Object.defineProperty(f, 'size', { value: size });
    return f;
  };
  it('진짜 PDF 머리글만 통과', async () => {
    expect(await checkPdf(file('%PDF-1.7 ...', 'a.pdf'))).toBeNull();
    expect(await checkPdf(file('MZ\x90\x00', 'a.pdf'))).toBeTruthy();
    expect(await checkPdf(file('%PDF-1.7', 'a.exe'))).toBeTruthy();
    expect(await checkPdf(file('%PDF-1.7', 'a.pdf', 11 * 1024 * 1024))).toBeTruthy();
  });
  it('파일 이름 정리', () => {
    expect(safeFileName('../../etc/passwd.pdf')).toBe('etc_passwd.pdf');
    expect(safeFileName('내 논문 최종.PDF')).toMatch(/^[A-Za-z0-9._-]+\.pdf$/);
  });
});
