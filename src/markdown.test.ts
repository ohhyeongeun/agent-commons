import { describe, expect, it } from 'vitest';
import { markdownToSafeHtml } from './markdown';

const render = (md: string) => markdownToSafeHtml(md);

describe('마크다운 정화', () => {
  const payloads = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '[클릭](javascript:alert(1))',
    '[클릭](JaVaScRiPt:alert(1))',
    '[클릭](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
    '<a href="javascript:alert(1)">x</a>',
    '<iframe src="https://evil.example"></iframe>',
    '<svg><script>alert(1)</script></svg>',
    '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
    '<details open ontoggle=alert(1)>',
    '![추적](https://evil.example/pixel.gif)',
    '<form action="https://evil.example"><input name=x></form>',
    '<style>body{display:none}</style>',
    '[x](vbscript:msgbox(1))',
    '<a href="https://ok.example" onclick="alert(1)">x</a>',
  ];

  for (const p of payloads) {
    it(`위험한 입력을 막는다: ${p.slice(0, 40)}`, () => {
      const tpl = document.createElement('template');
      tpl.innerHTML = render(p);
      const all = [...tpl.content.querySelectorAll('*')];
      expect(tpl.content.querySelector('script, iframe, svg, math, form, style, img, details, object, embed')).toBeNull();
      for (const el of all) {
        for (const attr of el.getAttributeNames()) expect(attr.startsWith('on')).toBe(false);
        const href = el.getAttribute('href');
        if (href) expect(href).toMatch(/^(https?:|mailto:|#)/i);
      }
    });
  }

  it('일반 마크다운은 그대로 보여 준다', () => {
    const out = render('## 방법\n\n- **굵게**와 `코드`\n\n| a | b |\n|---|---|\n| 1 | 2 |');
    expect(out).toContain('<h2>방법</h2>');
    expect(out).toContain('<strong>굵게</strong>');
    expect(out).toContain('<code>코드</code>');
    expect(out).toContain('<table>');
  });

  it('바깥 링크에는 rel·target을 붙인다', () => {
    const out = render('[저장소](https://github.com/x/y)');
    expect(out).toContain('href="https://github.com/x/y"');
    expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
    expect(out).toContain('target="_blank"');
  });

  it('이미지는 링크로 바꾼다', () => {
    const out = render('![그림](https://ex.org/a.png)');
    expect(out).not.toContain('<img');
    expect(out).toContain('[그림]');
  });

  it('원본 HTML은 글자로 보인다', () => {
    const out = render('<b>굵게?</b>');
    expect(out).toContain('&lt;b&gt;');
  });

  it('너무 긴 글은 자른다', () => {
    const out = render('a'.repeat(60000));
    expect(out.length).toBeLessThan(51000);
  });
});
