import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { beveridgeRows, checkLive, liveBeveridge, spread, taylorRate, taylorRows, yoy, TAYLOR_DEFAULT } from './data';
import { toPoints } from '../../scripts/fetch-live.mjs';

const file = (n: string) => readFileSync(join(process.cwd(), 'public/data/fe', n), 'utf8');

describe('교재 자료 읽기', () => {
  it('테일러 준칙 자료는 분기마다 %로 바뀐다', () => {
    const rows = taylorRows(file('taylor_rule.csv'));
    expect(rows[0]).toMatchObject({ date: '1993:Q1', ffr: 3.04 });
    expect(rows[0].inflation.gdp).toBeCloseTo(2.374, 2);
    expect(rows[0].inflation.core).toBeNull(); // #N/A
    expect(rows[0].gap).toBeCloseTo(-3, 5);
    expect(rows.at(-1)!.date).toBe('2015:Q1');
  });
  it('베버리지 자료는 두 값이 다 있는 달만 쓴다', () => {
    const rows = beveridgeRows(file('beveridge.csv'));
    expect(rows[0]).toMatchObject({ date: '2000-12', u: 3.9, v: 3.7, recession: false });
    expect(rows.every((r) => Number.isFinite(r.u) && Number.isFinite(r.v))).toBe(true);
    expect(rows.some((r) => r.recession)).toBe(true);
  });
});

describe('계산', () => {
  it('테일러(1993) 준칙: 물가 2%, 갭 0이면 4%', () => {
    expect(taylorRate(2, 0, TAYLOR_DEFAULT)).toBe(4);
    expect(taylorRate(3, -2, TAYLOR_DEFAULT)).toBe(2 + 3 + 0.5 - 1);
  });
  it('전년 같은 달 대비 상승률과 금리차', () => {
    expect(yoy([['2025-01', 100], ['2026-01', 103]])).toEqual([['2026-01', expect.closeTo(3, 6)]]);
    expect(spread([['d1', 4], ['d2', 4.5]], [['d2', 4]])).toEqual([['d2', 0.5]]);
  });
});

describe('실데이터 검사', () => {
  it('datahub 출력에서 숫자만 남긴다', () => {
    expect(toPoints([
      { period: '2026-02', value: '4.1' }, { period: '2026-01', value: '4.0' },
      { period: 'x', value: '1' }, { period: '2026-03', value: null }, { period: '2026-04', value: 'NaN' },
    ])).toEqual([['2026-01', 4], ['2026-02', 4.1]]);
    expect(() => toPoints({})).toThrow();
  });
  it('모양이 틀린 항목과 http 주소는 버린다', () => {
    const live = checkLive({
      generated_at: '2026-12-27T00:00:00Z',
      series: {
        us_unrate: { label: '실업률', unit: '%', source: 'BLS', source_url: 'javascript:alert(1)', points: [['2026-10', 4.2], ['bad', 'x']] },
        us_jor: { label: '빈일자리율', unit: '%', source: 'BLS', source_url: 'https://www.bls.gov/jlt/', points: [['2026-10', 4.1]] },
        'Bad Key': { label: 'x', points: [] },
      },
    })!;
    expect(Object.keys(live.series)).toEqual(['us_unrate', 'us_jor']);
    expect(live.series.us_unrate.source_url).toBe('');
    expect(live.series.us_unrate.points).toEqual([['2026-10', 4.2]]);
    expect(liveBeveridge(live)).toEqual([{ date: '2026-10', u: 4.2, v: 4.1, recession: false }]);
    expect(checkLive('nope')).toBeNull();
  });
});
