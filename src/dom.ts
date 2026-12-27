// innerHTML을 쓰지 않는 작은 DOM 도우미. 글자는 항상 textContent로 넣는다.
export type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, unknown>;

const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href']);

export function safeUrl(raw: string | null | undefined, allowHash = true): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (allowHash && value.startsWith('#')) return value;
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:') return u.toString();
  } catch {
    /* 잘못된 주소 */
  }
  return null;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'innerHTML' || key === 'outerHTML' || key === 'srcdoc') {
        throw new Error(`${key} 속성은 쓸 수 없습니다`);
      }
      if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      } else if (key === 'class') {
        el.className = String(value);
      } else if (key === 'dataset' && typeof value === 'object') {
        Object.assign(el.dataset, value);
      } else if (key === 'value' && 'value' in el) {
        (el as HTMLInputElement).value = String(value);
      } else if (key === 'checked' && 'checked' in el) {
        (el as HTMLInputElement).checked = Boolean(value);
      } else if (URL_ATTRS.has(key)) {
        const url = safeUrl(String(value));
        if (url) el.setAttribute(key, url);
      } else if (key.startsWith('on')) {
        throw new Error('문자열 이벤트 처리기는 쓸 수 없습니다');
      } else {
        el.setAttribute(key, value === true ? '' : String(value));
      }
    }
  }
  append(el, children);
  return el;
}

export function append(parent: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(parent, c);
    else if (c instanceof Node) parent.appendChild(c);
    else parent.appendChild(document.createTextNode(String(c)));
  }
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** 바깥 링크: 새 창, opener·referrer 차단, 검색엔진에 신뢰 신호를 주지 않음 */
export function extLink(href: string | null | undefined, label: string): HTMLElement {
  const url = safeUrl(href, false);
  if (!url) return h('span', null, label);
  return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer nofollow ugc' }, label);
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' });
}
