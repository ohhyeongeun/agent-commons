// 금융경제학 실습 화면: 교재 자료(테일러 준칙·베버리지 곡선)와 배포 때 받아 둔 실데이터.
// SVG는 createElementNS와 속성만 쓴다(innerHTML·인라인 style 없음, CSP 그대로).
import { extLink, h, type Child } from '../dom';
import {
  beveridgeRows, checkLive, latest, liveBeveridge, spread, taylorRate, taylorRows, yoy,
  TAYLOR_DEFAULT, type BevRow, type LiveData, type TaylorParams, type TaylorRow,
} from './data';

const NS = 'http://www.w3.org/2000/svg';
function s(tag: string, attrs: Record<string, string | number> = {}, ...kids: (SVGElement | string)[]): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const k of kids) el.append(typeof k === 'string' ? document.createTextNode(k) : k);
  return el;
}

const W = 640;
const H = 300;
const M = { l: 44, r: 12, t: 12, b: 28 };
const fmt = (n: number, d = 1) => n.toFixed(d);

function scale(min: number, max: number, a: number, b: number) {
  const span = max - min || 1;
  return (v: number) => a + ((v - min) / span) * (b - a);
}

function axes(svg: SVGElement, y: (v: number) => number, yMin: number, yMax: number, unit: string) {
  const step = niceStep((yMax - yMin) / 5);
  for (let v = Math.ceil(yMin / step) * step; v <= yMax + 1e-9; v += step) {
    svg.append(s('line', { x1: M.l, x2: W - M.r, y1: y(v), y2: y(v), class: 'grid' }));
    svg.append(s('text', { x: M.l - 6, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, `${fmt(v, step < 1 ? 1 : 0)}${unit}`));
  }
}

function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

interface Line { name: string; cls: string; values: (number | null)[] }

/** 같은 x(기간) 목록을 공유하는 선 그래프 */
export function lineChart(labels: string[], lines: Line[], unit = '%', title = ''): SVGElement {
  const all = lines.flatMap((l) => l.values.filter((v): v is number => v !== null));
  const yMin = Math.min(0, ...all);
  const yMax = Math.max(...all, 1);
  const x = scale(0, Math.max(labels.length - 1, 1), M.l, W - M.r);
  const y = scale(yMin, yMax, H - M.b, M.t);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': title });
  axes(svg, y, yMin, yMax, unit);
  const marks = [0, Math.floor((labels.length - 1) / 2), labels.length - 1];
  for (const i of new Set(marks)) {
    if (labels[i]) svg.append(s('text', { x: x(i), y: H - 8, class: 'tick', 'text-anchor': 'middle' }, labels[i]));
  }
  for (const l of lines) {
    let d = '';
    l.values.forEach((v, i) => {
      if (v === null) return;
      d += `${d && l.values[i - 1] !== null ? 'L' : 'M'}${fmt(x(i), 1)},${fmt(y(v), 1)}`;
    });
    if (d) svg.append(s('path', { d, class: `ln ${l.cls}` }, s('title', {}, l.name)));
  }
  return svg;
}

function scatter(rows: { u: number; v: number; cls: string; label: string }[], path: boolean): SVGElement {
  const us = rows.map((r) => r.u);
  const vs = rows.map((r) => r.v);
  const x = scale(Math.floor(Math.min(...us)), Math.ceil(Math.max(...us)), M.l, W - M.r);
  const yMin = Math.floor(Math.min(...vs));
  const yMax = Math.ceil(Math.max(...vs));
  const y = scale(yMin, yMax, H - M.b, M.t);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': '베버리지 곡선' });
  axes(svg, y, yMin, yMax, '%');
  for (let u = Math.floor(Math.min(...us)); u <= Math.ceil(Math.max(...us)); u += 2) {
    svg.append(s('text', { x: x(u), y: H - 8, class: 'tick', 'text-anchor': 'middle' }, `${u}%`));
  }
  if (path && rows.length > 1) {
    svg.append(s('path', { d: rows.map((r, i) => `${i ? 'L' : 'M'}${fmt(x(r.u))},${fmt(y(r.v))}`).join(''), class: 'ln trail' }));
  }
  for (const r of rows) svg.append(s('circle', { cx: fmt(x(r.u)), cy: fmt(y(r.v)), r: 3, class: `dot ${r.cls}` }, s('title', {}, r.label)));
  return svg;
}

function legend(items: [string, string][]) {
  return h('p', { class: 'legend' }, items.map(([cls, label]) => h('span', { class: `key ${cls}` }, label)));
}

function slider(label: string, min: number, max: number, step: number, value: number, onchange: (v: number) => void) {
  const out = h('output', null, String(value));
  const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
  input.addEventListener('input', () => { out.textContent = input.value; onchange(Number(input.value)); });
  return h('label', { class: 'slider' }, h('span', null, label), input, out);
}

// ---------------------------------------------------------------- 테일러 준칙
function taylorSection(rows: TaylorRow[], live: LiveData | null): HTMLElement {
  const p: TaylorParams = { ...TAYLOR_DEFAULT };
  let measure: keyof TaylorRow['inflation'] = 'gdp';
  const box = h('div', { class: 'chart-box' });
  const note = h('p', { class: 'muted' });
  const draw = () => {
    const implied = rows.map((r) => {
      const pi = r.inflation[measure];
      return pi === null || r.gap === null ? null : taylorRate(pi, r.gap, p);
    });
    box.replaceChildren(lineChart(rows.map((r) => r.date), [
      { name: '실제 연방기금금리', cls: 'a', values: rows.map((r) => r.ffr) },
      { name: '테일러 준칙 금리', cls: 'b', values: implied },
    ], '%', '테일러 준칙과 실제 정책금리'));
    const gaps = rows.map((r, i) => (implied[i] !== null && r.ffr !== null ? r.ffr - implied[i]! : null)).filter((v): v is number => v !== null);
    note.textContent = gaps.length ? `실제 금리 − 준칙 금리의 평균: ${fmt(gaps.reduce((a, b) => a + b, 0) / gaps.length, 2)}%p` : '';
  };
  const select = h('select', null,
    h('option', { value: 'gdp' }, 'GDP 디플레이터'), h('option', { value: 'pce' }, 'PCE'), h('option', { value: 'core' }, '근원 PCE'));
  select.addEventListener('change', () => { measure = select.value as typeof measure; draw(); });
  draw();
  return h('section', { class: 'lab-card' },
    h('h2', null, '테일러 준칙: 연준은 준칙대로 움직였나'),
    h('p', null, 'i = r* + π + aπ(π − π*) + ay·(산출 갭). 계수를 바꾸면 준칙 금리 선이 다시 그려집니다. 자료는 교재 15장 실습 자료(1993년 1분기~2015년 1분기, 분기)입니다.'),
    h('div', { class: 'controls' },
      h('label', { class: 'slider' }, h('span', null, '물가 지표'), select),
      slider('균형 실질금리 r*', 0, 4, 0.25, p.rStar, (v) => { p.rStar = v; draw(); }),
      slider('물가 목표 π*', 0, 4, 0.25, p.piStar, (v) => { p.piStar = v; draw(); }),
      slider('물가 계수 aπ', 0, 2, 0.1, p.aPi, (v) => { p.aPi = v; draw(); }),
      slider('갭 계수 ay', 0, 2, 0.1, p.aY, (v) => { p.aY = v; draw(); })),
    box,
    legend([['a', '실제 연방기금금리'], ['b', '테일러 준칙 금리']]),
    note,
    taylorToday(p, live),
  );
}

/** 최근 실데이터(CPI 상승률, 정책금리)로 오늘의 준칙 금리를 계산한다. 산출 갭은 직접 넣는다. */
function taylorToday(p: TaylorParams, live: LiveData | null): HTMLElement {
  const cpi = latest(yoy(live?.series.us_cpi?.points ?? []));
  const rate = latest(live?.series.us_policy?.points);
  if (!cpi) return h('p', { class: 'muted' }, '최근 미국 물가 자료를 아직 받지 못해 "오늘의 준칙 금리"는 건너뜁니다.');
  let gap = 0;
  const out = h('strong');
  const calc = () => { out.textContent = `${fmt(taylorRate(cpi[1], gap, p), 2)}%`; };
  calc();
  return h('div', { class: 'today' },
    h('h3', null, '최근 자료로 계산하면'),
    h('p', null, `미국 CPI 전년 같은 달 대비 ${fmt(cpi[1], 1)}% (${cpi[0]}, BLS)`,
      rate ? `, 정책금리 ${fmt(rate[1], 2)}% (${rate[0]}, BIS)` : ''),
    slider('산출 갭 가정(%)', -5, 5, 0.5, gap, (v) => { gap = v; calc(); }),
    h('p', null, '위 계수로 계산한 준칙 금리: ', out,
      h('span', { class: 'muted' }, ' · CPI를 물가 지표로 쓴 대략적인 값이고, 정책 판단이나 투자 조언이 아닙니다.')));
}

// ---------------------------------------------------------------- 베버리지 곡선
function beveridgeSection(rows: BevRow[], live: LiveData | null): HTMLElement {
  const snapshotLast = rows.length ? rows[rows.length - 1].date : '';
  const extra = liveBeveridge(live).filter((r) => r.date > snapshotLast);
  const all = [...rows, ...extra.map((r) => ({ ...r }))];
  const years = [...new Set(all.map((r) => Number(r.date.slice(0, 4))))];
  let from = Math.max(years[0] ?? 2000, (years[years.length - 1] ?? 2026) - 6);
  const box = h('div', { class: 'chart-box' });
  const ratio = h('p', { class: 'muted' });
  const draw = () => {
    const sel = all.filter((r) => Number(r.date.slice(0, 4)) >= from);
    if (!sel.length) return;
    box.replaceChildren(scatter(sel.map((r) => ({
      u: r.u, v: r.v, label: `${r.date} 실업률 ${r.u}%, 빈일자리율 ${r.v}%`,
      cls: extra.includes(r) ? 'live' : r.recession ? 'rec' : 'norm',
    })), true));
    const last = sel[sel.length - 1];
    ratio.textContent = `가장 최근(${last.date}) 빈일자리율 ÷ 실업률 = ${fmt(last.v / last.u, 2)} (1보다 크면 사람보다 일자리가 많아 노동시장이 뜨겁다는 뜻)`;
  };
  draw();
  return h('section', { class: 'lab-card' },
    h('h2', null, '베버리지 곡선: 미국 노동시장은 얼마나 뜨거운가'),
    h('p', null, `가로는 실업률, 세로는 빈일자리율입니다. 교재 18장 발표 자료(FRED, ${rows[0]?.date ?? ''}~${snapshotLast})`,
      extra.length ? `에 BLS 최신 자료 ${extra.length}개월을 이어 붙였습니다.` : '를 그립니다.'),
    h('div', { class: 'controls' }, slider('시작 연도', years[0] ?? 2000, years[years.length - 1] ?? 2026, 1, from, (v) => { from = v; draw(); })),
    box,
    legend([['norm', '평상시'], ['rec', '경기 침체기(NBER)'], ['live', '최신 자료(BLS)']]),
    ratio,
  );
}

// ---------------------------------------------------------------- 실데이터 요약
function liveSection(live: LiveData | null): HTMLElement {
  if (!live) return h('section', { class: 'lab-card' }, h('h2', null, '최근 실데이터'), h('p', { class: 'muted' }, '실데이터 파일을 읽지 못했습니다.'));
  const row = (key: string, value: (s: NonNullable<LiveData['series'][string]>) => Child) => {
    const sr = live.series[key];
    if (!sr) return null;
    return h('li', null, h('strong', null, sr.label), ': ', sr.error ? h('span', { class: 'muted' }, sr.error) : value(sr), ' · ',
      sr.source_url ? extLink(sr.source_url, sr.source) : sr.source);
  };
  const last = (sr: LiveData['series'][string]) => { const l = latest(sr.points); return l ? `${fmt(l[1], 2)}${sr.unit === '지수' ? '' : sr.unit} (${l[0]})` : '없음'; };
  const y10 = live.series.us_10y?.points ?? [];
  const y2 = live.series.us_2y?.points ?? [];
  const sp = spread(y10, y2);
  return h('section', { class: 'lab-card' },
    h('h2', null, '최근 실데이터'),
    h('p', { class: 'muted' }, `사이트를 배포할 때 키가 필요 없는 공식 통계를 받아 둡니다(하루 한 번). 받은 때: ${live.generated_at.slice(0, 16).replace('T', ' ')} UTC`),
    h('ul', { class: 'live-list' },
      row('us_policy', last), row('kr_policy', last),
      row('us_cpi', (sr) => { const l = latest(yoy(sr.points)); return l ? `전년 같은 달 대비 ${fmt(l[1], 1)}% (${l[0]})` : '없음'; }),
      row('us_unrate', last), row('us_jor', last), row('us_10y', last), row('us_2y', last)),
    sp.length > 1
      ? h('div', null, h('h3', null, '미국 장단기 금리차(10년 − 2년)'),
          h('div', { class: 'chart-box' }, lineChart(sp.map((p) => p[0]), [{ name: '10년 − 2년', cls: 'a', values: sp.map((p) => p[1]) }], '%p', '장단기 금리차')),
          h('p', { class: 'muted' }, '0보다 낮으면(장단기 금리 역전) 경기 침체 신호로 자주 쓰입니다(교재 9장).'))
      : null,
  );
}

async function getText(url: string) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}을(를) 읽지 못했습니다.`);
  return r.text();
}

export async function labView(): Promise<Child[]> {
  const [taylorCsv, bevCsv, liveRaw] = await Promise.all([
    getText('./data/fe/taylor_rule.csv'),
    getText('./data/fe/beveridge.csv'),
    fetch('./data/live.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const live = checkLive(liveRaw);
  return [
    h('h1', null, '금융경제학 데이터 실습'),
    h('p', { class: 'lead' }, '교재 『금융경제학: 파이썬을 활용한 금융시장과 통화정책의 이해』의 공개 실습 자료를 브라우저에서 바로 돌려 보는 곳입니다. 파이썬 노트북의 일부 분석을 옮겼습니다.'),
    taylorSection(taylorRows(taylorCsv), live),
    beveridgeSection(beveridgeRows(bevCsv), live),
    liveSection(live),
    h('section', { class: 'lab-card credits' },
      h('h2', null, '자료 출처와 이용 조건'),
      h('ul', null,
        h('li', null, '교재 자료: 박기영, 『금융경제학: 파이썬을 활용한 금융시장과 통화정책의 이해』, 시그마프레스, 2026. ',
          extLink('https://github.com/FinancialEconomicsPython/resources', 'FinancialEconomicsPython/resources'), ' (',
          extLink('https://creativecommons.org/licenses/by/4.0/deed.ko', 'CC BY 4.0'), '). 파일 내용은 바꾸지 않았고, 화면의 계산·그림은 이 사이트에서 새로 만든 것입니다.'),
        h('li', null, '베버리지 자료의 원자료: 미국 세인트루이스 연준 FRED(미국 노동통계국 자료).'),
        h('li', null, '실데이터: BIS 중앙은행 정책금리, 미국 노동통계국(BLS), 미국 재무부. 받는 도구는 ',
          extLink('https://github.com/ohhyeongeun/open-data-api-hub', 'open-data-api-hub'), '(MIT)입니다. 각 자료의 이용 조건은 제공 기관을 따릅니다.'),
        h('li', null, '이 페이지는 공부용이며 투자 조언이 아닙니다.'))),
  ];
}
