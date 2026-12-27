import { describe, expect, it } from 'vitest';
import { extLink, h, safeUrl } from './dom';

describe('DOM 도우미', () => {
  it('글자는 HTML로 해석하지 않는다', () => {
    const el = h('p', null, '<img src=x onerror=alert(1)>');
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('<img');
  });
  it('위험한 주소는 넣지 않는다', () => {
    expect(h('a', { href: 'javascript:alert(1)' }, 'x').getAttribute('href')).toBeNull();
    expect(safeUrl(' JAVASCRIPT:alert(1)')).toBeNull();
    expect(safeUrl('https://ok.example/a')).toBe('https://ok.example/a');
  });
  it('innerHTML 속성과 문자열 이벤트는 거부', () => {
    expect(() => h('div', { innerHTML: '<b>x</b>' })).toThrow();
    expect(() => h('div', { onclick: 'alert(1)' })).toThrow();
  });
  it('바깥 링크는 opener를 끊는다', () => {
    const a = extLink('https://github.com/x', 'x');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer nofollow ugc');
    expect(extLink('javascript:alert(1)', 'x').tagName).toBe('SPAN');
  });
});
