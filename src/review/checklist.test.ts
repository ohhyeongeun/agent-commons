import { describe, expect, it } from 'vitest';
import { runChecklist } from './checklist';

describe('규칙 기반 점검', () => {
  it('잘 갖춘 앱은 모두 통과', () => {
    const r = runChecklist({
      kind: 'app', title: 't', summary: '이 앱은 무엇을 하고 무엇이 새로운지 충분히 길게 설명하는 요약 문장입니다.',
      body_md: '## 설치\nnpm install', repo_url: 'https://github.com/a/b', demo_url: null, doi: null,
      license: 'MIT', ai_disclosure: 'Codex로 만들고 사람이 테스트를 검토했습니다.', agents_used: ['Codex'],
    });
    expect(r.passed).toBe(r.total);
    expect(r.recommendation).toBe('comment');
    expect(r.scores.reproducibility).toBe(5);
  });
  it('라이선스 불명확·도구 미기재를 짚는다', () => {
    const r = runChecklist({
      kind: 'paper', title: 't', summary: '짧음', body_md: '', repo_url: 'https://github.com/a/b', demo_url: null, doi: null,
      license: 'NOASSERTION', ai_disclosure: 'AI와 함께 만들었습니다', agents_used: [],
    });
    expect(r.passed).toBeLessThan(r.total);
    expect(r.body_md).toContain('라이선스');
    expect(r.body_md).toContain('⚠️');
  });
  it('SPDX 복합 라이선스를 이해한다', () => {
    const r = runChecklist({
      kind: 'other', title: 't', summary: 'x'.repeat(50), body_md: '', repo_url: 'https://a.b/c', demo_url: null, doi: null,
      license: 'MIT AND CC-BY-4.0', ai_disclosure: '사람이 검토', agents_used: ['x'],
    });
    expect(r.body_md).toContain('✅ 오픈소스 라이선스가 분명함');
  });
});
