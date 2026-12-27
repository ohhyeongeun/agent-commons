// 마크다운 → 안전한 DOM. 원본 HTML은 글자로 바꾸고, 결과는 DOMPurify로 한 번 더 거른다.
import { Marked } from 'marked';
import DOMPurify from 'dompurify';

const ALLOWED_TAGS = [
  'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'em', 'strong', 'del', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'sup', 'sub', 'input',
];
const ALLOWED_ATTR = ['href', 'title', 'align', 'type', 'checked', 'disabled', 'start'];

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const marked = new Marked({
  gfm: true,
  breaks: false,
  async: false,
  renderer: {
    // 글 안의 HTML은 실행하지 않고 그대로 보여 준다.
    html(token) {
      return escapeHtml(token.text);
    },
    // 외부 이미지는 추적 픽셀로 쓰일 수 있어 링크로만 바꾼다.
    image(token) {
      const label = token.text || '이미지';
      return `<a href="${escapeHtml(token.href)}">[${escapeHtml(label)}]</a>`;
    },
  },
});

let purifier: ReturnType<typeof DOMPurify> | null = null;

function getPurifier(win: Window & typeof globalThis): ReturnType<typeof DOMPurify> {
  if (purifier) return purifier;
  const p = DOMPurify(win);
  p.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = node.getAttribute('href') ?? '';
      let ok = false;
      try {
        const u = new URL(href);
        ok = u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:';
      } catch {
        ok = href.startsWith('#');
      }
      if (!ok) node.removeAttribute('href');
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer nofollow ugc');
    }
    if (node.tagName === 'INPUT') {
      if (node.getAttribute('type') !== 'checkbox') node.remove();
      else node.setAttribute('disabled', '');
    }
  });
  purifier = p;
  return p;
}

export const MAX_MARKDOWN = 50000;

export function markdownToSafeHtml(md: string, win: Window & typeof globalThis = window): string {
  const raw = marked.parse((md ?? '').slice(0, MAX_MARKDOWN)) as string;
  return getPurifier(win).sanitize(raw, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'svg', 'math', 'img'],
  }) as string;
}

export function renderMarkdown(md: string): DocumentFragment {
  const html = markdownToSafeHtml(md);
  const tpl = document.createElement('template');
  // 위에서 정화한 HTML만 넣는다. 이 파일 밖에서는 HTML 문자열을 DOM에 넣지 않는다.
  tpl.innerHTML = html;
  return tpl.content;
}
