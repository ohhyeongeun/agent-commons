// GitHub 모드 화면을 jsdom에서 돌려 보는 연기 시험. 쓰기 버튼 대신 이슈 양식 링크가 나와야 한다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function go(hash: string) {
  location.hash = hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  await tick();
}
const app = () => document.getElementById('app')!;
const sub = {
  id: 's-agent-commons', kind: 'tool', title: '에이전트 커먼즈', summary: 'AI 결과물 공유 사이트입니다.', body_md: '본문',
  repo_url: 'https://github.com/ohhyeongeun/agent-commons', demo_url: null, doi: null, license: 'MIT',
  ai_disclosure: 'AI 에이전트가 코드를 쓰고 사람이 확인했습니다.', agents_used: ['Claude Code'], tags: ['커뮤니티'],
  review_requested: true, owner_id: 'ohhyeongeun', owner: { id: 'ohhyeongeun', handle: 'ohhyeongeun', display_name: 'ohhyeongeun' },
  status: 'published', file_path: null, moderation_note: null,
  created_at: '2026-12-27T00:00:00Z', updated_at: '2026-12-27T00:00:00Z', published_at: '2026-12-27T00:00:00Z', review_count: 0,
};

beforeAll(async () => {
  vi.stubEnv('VITE_BACKEND', 'github');
  vi.stubEnv('VITE_GITHUB_REPO', 'ohhyeongeun/agent-commons');
  const live = {
    generated_at: '2026-12-27T00:00:00Z',
    series: {
      us_cpi: { label: '미국 CPI', unit: '지수', source: 'BLS', source_url: 'https://www.bls.gov/cpi/', points: [['2025-11', 300], ['2026-11', 309]] },
      us_policy: { label: '미국 정책금리', unit: '%', source: 'BIS', source_url: 'https://data.bis.org/', points: [['2026-11', 3.75]] },
      kr_policy: { label: '한국 정책금리', unit: '%', source: 'BIS', source_url: '', points: [], error: '받지 못함' },
    },
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/data/fe/')) return new Response(readFileSync(join(process.cwd(), 'public', u.replace(/^\.\//, '')), 'utf8'));
    if (u.includes('live.json')) return new Response(JSON.stringify(live));
    return new Response(JSON.stringify({ generated_at: '', submissions: [sub], reviews: [] }));
  }));
  document.body.innerHTML = '<div id="app"></div>';
  window.scrollTo = () => {};
  await import('./main');
  await tick(80);
});

describe('GitHub 모드', () => {
  it('목록을 읽고, 로그인 대신 저장소 링크를 보여 준다', () => {
    expect(app().querySelectorAll('.card').length).toBe(1);
    expect(app().textContent).toContain('관리자가 확인한 것만');
    expect(app().textContent).not.toContain('GitHub로 로그인');
    expect(app().textContent).not.toContain('(ohhyeongeun)');
  });
  it('상세 화면의 리뷰·신고는 이슈 양식으로 간다', async () => {
    await go('#/s/s-agent-commons');
    const hrefs = [...app().querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
    expect(hrefs).toContain('https://github.com/ohhyeongeun/agent-commons/issues/new?template=review.yml&submission_id=s-agent-commons');
    expect(hrefs.some((h) => h.includes('template=report.yml'))).toBe(true);
    const ext = [...app().querySelectorAll<HTMLAnchorElement>('a[target="_blank"]')];
    expect(ext.every((a) => a.rel.includes('noopener'))).toBe(true);
  });
  it('올리기 화면은 양식 링크와 공개 경고를 보여 준다', async () => {
    await go('#/new');
    expect(app().textContent).toContain('이슈는 올리는 즉시 GitHub에 공개됩니다');
    expect([...app().querySelectorAll('a')].some((a) => a.href.includes('template=submission.yml'))).toBe(true);
  });
  it('데이터 실습은 교재 자료와 실데이터를 그린다', async () => {
    await go('#/lab');
    await tick(80);
    expect(app().querySelectorAll('svg.chart').length).toBeGreaterThanOrEqual(2);
    expect(app().querySelectorAll('svg path.ln').length).toBeGreaterThanOrEqual(2);
    expect(app().querySelectorAll('svg circle.dot').length).toBeGreaterThan(50);
    expect(app().textContent).toContain('CC BY 4.0');
    expect(app().textContent).toContain('전년 같은 달 대비 3.0%');
    expect(app().textContent).toContain('받지 못함');
    expect(app().querySelector('[style]')).toBeNull();
    const range = app().querySelector<HTMLInputElement>('input[type=range]')!;
    const before = app().querySelector('svg path.ln.b')!.getAttribute('d');
    range.value = '3'; range.dispatchEvent(new Event('input'));
    expect(app().querySelector('svg path.ln.b')!.getAttribute('d')).not.toBe(before);
  });
});
