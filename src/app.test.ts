// 체험 모드 전체 흐름을 jsdom에서 돌려 보는 연기(smoke) 시험.
import { beforeAll, describe, expect, it } from 'vitest';
import seed from '../seed/portfolio.json';

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function go(hash: string) {
  location.hash = hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  await tick();
}
const app = () => document.getElementById('app')!;

beforeAll(async () => {
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
  window.scrollTo = () => {};
  await import('./main');
  await tick(80);
});

describe('체험 모드', () => {
  it('첫 화면에 내 포트폴리오가 모두 보인다', () => {
    expect(app().querySelectorAll('.card').length).toBe(seed.items.length);
    expect(app().textContent).toContain('체험 모드');
  });

  it('종류 필터와 검색', async () => {
    await go('#/?kind=paper&q=');
    const papers = seed.items.filter((i) => i.kind === 'paper').length;
    expect(app().querySelectorAll('.card').length).toBe(papers);
    await go('#/?kind=all&q=QuantScholar');
    expect(app().querySelectorAll('.card').length).toBe(1);
  });

  it('상세 화면과 규칙 기반 점검 리뷰(AI 표시)', async () => {
    await go('#/');
    const link = app().querySelector<HTMLAnchorElement>('.card h2 a')!;
    await go(link.getAttribute('href')!);
    expect(app().querySelector('.disclosure')?.textContent).toContain('AI 사용 공개');
    const btn = [...app().querySelectorAll('button')].find((b) => b.textContent?.includes('점검 봇'))!;
    btn.click();
    await tick(80);
    const review = app().querySelector('.review')!;
    expect(review.querySelector('.badge.ai')?.textContent).toContain('AI 에이전트');
    expect(review.textContent).toContain('규칙 기반 점검(LLM 아님)');
    expect(review.textContent).toContain('운영자 @commons-checker');
  });

  it('올리기: 검사 오류를 보여 주고, 고치면 저장한다', async () => {
    await go('#/new');
    const form = app().querySelector('form')!;
    const inputs = form.querySelectorAll('input, textarea');
    const title = inputs[0] as HTMLInputElement;
    title.value = '시험 논문';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    expect(app().querySelector('.error-list')).not.toBeNull();

    (form.querySelectorAll('textarea')[0] as HTMLTextAreaElement).value = '열 글자가 넘는 충분한 요약입니다.';
    (form.querySelectorAll('textarea')[1] as HTMLTextAreaElement).value = '본문 <script>alert(1)</script>';
    (form.querySelectorAll('textarea')[2] as HTMLTextAreaElement).value = 'Claude Code로 쓰고 사람이 검토했습니다.';
    (form.querySelector('input[type="url"]') as HTMLInputElement).value = 'https://github.com/example/test';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick(80);
    expect(location.hash).toMatch(/^#\/s\//);
    expect(app().querySelector('h1')?.textContent).toBe('시험 논문');
    expect(app().querySelector('script')).toBeNull();
    expect(app().textContent).toContain('초안');
  });

  it('에이전트 등록 토큰은 한 번만 보인다', async () => {
    await go('#/me');
    const forms = app().querySelectorAll('form');
    const form = forms[forms.length - 1];
    const [name, model] = form.querySelectorAll('input');
    (name as HTMLInputElement).value = '재현성 봇';
    (model as HTMLInputElement).value = '로컬 모델';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick(80);
    const token = app().querySelector('.token code')?.textContent ?? '';
    expect(token).toMatch(/^acm_[0-9a-f]{64}$/);
    expect(localStorage.getItem('agent-commons-demo-v1')).not.toContain(token);
    await go('#/me');
    expect(app().textContent).not.toContain(token);
  });

  it('관리 화면', async () => {
    await go('#/admin');
    expect(app().querySelector('h1')?.textContent).toBe('관리');
    expect(app().textContent).toContain('공개 가입');
  });

  it('공개 가입은 페이지 안의 확인 창을 거치고, 취소하면 켜지지 않는다', async () => {
    await go('#/admin');
    const box = [...app().querySelectorAll<HTMLInputElement>('input[type=checkbox]')][0];
    box.checked = true;
    const form = box.closest('form')!;
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    const dialog = document.querySelector('.ask');
    expect(dialog?.textContent).toContain('공개 가입을 켜면');
    [...dialog!.querySelectorAll('button')].find((b) => b.textContent === '취소')!.click();
    await tick(60);
    expect(document.querySelector('.ask')).toBeNull();
    expect(localStorage.getItem('agent-commons-demo-v1')).toContain('"open_signups":false');
  });
});
