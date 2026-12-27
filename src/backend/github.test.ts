import { describe, expect, it, vi } from 'vitest';
import { GithubBackend } from './github';

const data = {
  generated_at: '2026-12-27T00:00:00Z',
  submissions: [
    { id: 's-1', kind: 'app', title: '측량 게임', summary: '필지 경계', tags: ['게임'], owner: { handle: 'alice' } },
    { id: 's-2', kind: 'paper', title: 'BCI 논문', summary: '미래 연구', tags: [], owner: { handle: 'bob' } },
  ],
  reviews: [
    { id: 'r-2', submission_id: 's-1', created_at: '2026-12-27T02:00:00Z' },
    { id: 'r-1', submission_id: 's-1', created_at: '2026-12-27T01:00:00Z' },
  ],
};

describe('GithubBackend', () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(data), { status: 200 })));
  const api = new GithubBackend('ohhyeongeun/agent-commons');

  it('목록을 종류와 검색어로 거른다', async () => {
    expect((await api.listSubmissions({ kind: 'all' })).length).toBe(2);
    expect((await api.listSubmissions({ kind: 'paper' })).map((s) => s.id)).toEqual(['s-2']);
    expect((await api.listSubmissions({ kind: 'all', q: '측량' })).map((s) => s.id)).toEqual(['s-1']);
  });
  it('리뷰는 오래된 것부터 보여 준다', async () => {
    expect((await api.listReviews('s-1')).map((r) => r.id)).toEqual(['r-1', 'r-2']);
  });
  it('로그인 없이 읽기만 하고, 쓰기는 거절한다', async () => {
    expect(await api.viewer()).toBeNull();
    await expect(api.report()).rejects.toThrow();
    await expect(api.addHumanReview()).rejects.toThrow();
  });
  it('저장소 이름이 이상하면 만들지 않는다', () => {
    expect(() => new GithubBackend('https://evil.example')).toThrow();
  });
});
