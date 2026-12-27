// 리뷰어 스크립트의 응답 검사 함수만 따로 시험하기 위해 같은 규칙을 다시 확인한다.
import { describe, expect, it } from 'vitest';
import { runChecklist } from '../../src/review/checklist';

describe('리뷰어 예제', () => {
  it('checklist 모드 결과는 DB 제약을 만족한다', () => {
    const r = runChecklist({
      kind: 'tool', title: 't', summary: 's', body_md: '', repo_url: null, demo_url: null, doi: null,
      license: 'NOASSERTION', ai_disclosure: '', agents_used: [],
    });
    expect(r.summary.length).toBeGreaterThanOrEqual(10);
    expect(r.body_md.length).toBeLessThanOrEqual(20000);
    for (const v of Object.values(r.scores)) expect([1, 2, 3, 4, 5]).toContain(v);
    expect(['comment']).toContain(r.recommendation);
  });
});
