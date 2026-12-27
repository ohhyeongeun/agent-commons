// 금융경제학 실습에서 쓰는 계산. 화면과 떨어뜨려 시험한다.

export type Point = [string, number];

export interface LiveSeries {
  label: string;
  unit: string;
  source: string;
  source_url: string;
  points: Point[];
  error?: string;
}
export interface LiveData {
  generated_at: string;
  series: Record<string, LiveSeries>;
}

/** 따옴표가 없는 단순 CSV. 빈 칸과 #N/A는 null. */
export function parseCsv(text: string): { header: string[]; rows: (string | null)[][] } {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
  const header = (lines.shift() ?? '').split(',').map((h) => h.trim());
  const rows = lines.map((l) => l.split(',').map((c) => {
    const v = c.trim();
    return v === '' || v === '#N/A' ? null : v;
  }));
  return { header, rows };
}

const num = (v: string | null | undefined) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export interface TaylorRow {
  date: string; // 1993:Q1
  inflation: { gdp: number | null; pce: number | null; core: number | null }; // %
  gap: number | null; // %
  ffr: number | null; // %
}

/** 교재 TaylorRuleData.csv: 물가·갭은 소수(0.023)라 %로 바꾼다. */
export function taylorRows(text: string): TaylorRow[] {
  const { rows } = parseCsv(text);
  const pct = (v: string | null) => { const n = num(v); return n === null ? null : n * 100; };
  return rows
    .filter((r) => r[0] && /^\d{4}:Q[1-4]$/.test(r[0]))
    .map((r) => ({ date: r[0]!, inflation: { gdp: pct(r[1]), pce: pct(r[2]), core: pct(r[3]) }, gap: pct(r[4]), ffr: num(r[5]) }));
}

export interface TaylorParams { rStar: number; piStar: number; aPi: number; aY: number }
export const TAYLOR_DEFAULT: TaylorParams = { rStar: 2, piStar: 2, aPi: 0.5, aY: 0.5 };

/** 테일러(1993) 준칙: i = r* + π + aπ(π − π*) + ay·갭 */
export function taylorRate(pi: number, gap: number, p: TaylorParams): number {
  return p.rStar + pi + p.aPi * (pi - p.piStar) + p.aY * gap;
}

export interface BevRow { date: string; u: number; v: number; recession: boolean }

/** 베버리지 자료: 실업률(UNRATE)과 빈일자리율(JTSJOR)이 둘 다 있는 달만 */
export function beveridgeRows(text: string): BevRow[] {
  const { header, rows } = parseCsv(text);
  const iu = header.indexOf('UNRATE');
  const iv = header.indexOf('JTSJOR');
  const ir = header.indexOf('USREC');
  const out: BevRow[] = [];
  for (const r of rows) {
    const u = num(r[iu]);
    const v = num(r[iv]);
    if (!r[0] || !/^\d{4}-\d{2}-\d{2}$/.test(r[0]) || u === null || v === null) continue;
    out.push({ date: r[0].slice(0, 7), u, v, recession: r[ir] === '1' });
  }
  return out;
}

/** 실데이터의 실업률·빈일자리율을 같은 달끼리 묶는다. */
export function liveBeveridge(live: LiveData | null): BevRow[] {
  const u = new Map(live?.series.us_unrate?.points ?? []);
  return (live?.series.us_jor?.points ?? [])
    .filter(([p]) => u.has(p))
    .map(([p, v]) => ({ date: p, u: u.get(p)!, v, recession: false }));
}

/** 월별 지수의 전년 같은 달 대비 상승률(%) */
export function yoy(points: Point[]): Point[] {
  const m = new Map(points);
  const out: Point[] = [];
  for (const [p, v] of points) {
    const prev = m.get(`${Number(p.slice(0, 4)) - 1}${p.slice(4)}`);
    if (prev) out.push([p, (v / prev - 1) * 100]);
  }
  return out;
}

export function latest(points: Point[] | undefined): Point | null {
  return points && points.length ? points[points.length - 1] : null;
}

/** 같은 날짜끼리 뺀다(10년 − 2년 금리차 등). */
export function spread(a: Point[], b: Point[]): Point[] {
  const mb = new Map(b);
  return a.filter(([p]) => mb.has(p)).map(([p, v]) => [p, v - mb.get(p)!]);
}

/** live.json이 기대한 모양인지 확인한다. 틀린 항목은 버린다. */
export function checkLive(raw: unknown): LiveData | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { generated_at?: unknown; series?: unknown };
  if (typeof r.generated_at !== 'string' || !r.series || typeof r.series !== 'object') return null;
  const series: Record<string, LiveSeries> = {};
  for (const [k, v] of Object.entries(r.series as Record<string, unknown>)) {
    const s = v as Partial<LiveSeries>;
    if (!/^[a-z0-9_]{1,30}$/.test(k) || typeof s?.label !== 'string' || !Array.isArray(s.points)) continue;
    const url = typeof s.source_url === 'string' && /^https:\/\//.test(s.source_url) ? s.source_url : '';
    series[k] = {
      label: s.label.slice(0, 60), unit: String(s.unit ?? '').slice(0, 10), source: String(s.source ?? '').slice(0, 60),
      source_url: url,
      points: s.points.filter((p): p is Point => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'number' && Number.isFinite(p[1])),
      error: typeof s.error === 'string' ? s.error.slice(0, 60) : undefined,
    };
  }
  return { generated_at: r.generated_at, series };
}
