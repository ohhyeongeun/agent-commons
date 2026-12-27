// 배포할 때(GitHub Actions) 키가 필요 없는 공식 통계를 받아 public/data/live.json에 저장한다.
// 받는 도구는 사용자의 open-data-api-hub(datahub.py, MIT)이고, 정해 둔 커밋을 쓴다.
// 하나가 실패해도 배포는 멈추지 않고, 그 항목에 "받지 못함"을 적는다. 실패를 0으로 채우지 않는다.
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const hub = process.env.DATAHUB_DIR;
const now = new Date();
const year = now.getUTCFullYear();
const ymd = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => new Date(now.getTime() - n * 864e5);

export const SERIES = [
  { key: 'us_policy', label: '미국 정책금리', unit: '%', source: 'BIS 중앙은행 정책금리', url: 'https://data.bis.org/topics/CBPOL',
    args: ['bis', 'US', 'M', `${year - 10}-01`, `${year}-12`] },
  { key: 'kr_policy', label: '한국 기준금리', unit: '%', source: 'BIS 중앙은행 정책금리', url: 'https://data.bis.org/topics/CBPOL',
    args: ['bis', 'KR', 'M', `${year - 10}-01`, `${year}-12`] },
  { key: 'us_cpi', label: '미국 소비자물가지수(CPI-U)', unit: '지수', source: '미국 노동통계국(BLS)', url: 'https://www.bls.gov/cpi/',
    args: ['bls', 'CUUR0000SA0', String(year - 2), String(year)] },
  { key: 'us_unrate', label: '미국 실업률', unit: '%', source: '미국 노동통계국(BLS)', url: 'https://www.bls.gov/cps/',
    args: ['bls', 'LNS14000000', String(year - 2), String(year)] },
  { key: 'us_jor', label: '미국 빈일자리율(JOLTS)', unit: '%', source: '미국 노동통계국(BLS)', url: 'https://www.bls.gov/jlt/',
    args: ['bls', 'JTS000000000000000JOR', String(year - 2), String(year)] },
  { key: 'us_10y', label: '미국 국채 10년', unit: '%', source: '미국 재무부', url: 'https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics',
    args: ['us-yield', '10Y', ymd(daysAgo(90)), ymd(now)] },
  { key: 'us_2y', label: '미국 국채 2년', unit: '%', source: '미국 재무부', url: 'https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics',
    args: ['us-yield', '2Y', ymd(daysAgo(90)), ymd(now)] },
];

const PERIOD = /^\d{4}-\d{2}(-\d{2})?$/;

/** datahub.py의 JSON 출력을 [기간, 값] 목록으로 바꾼다. 숫자가 아닌 값은 버린다. */
export function toPoints(rows) {
  if (!Array.isArray(rows)) throw new Error('목록이 아닙니다');
  const out = [];
  for (const r of rows) {
    if (!r || typeof r.period !== 'string' || !PERIOD.test(r.period)) continue;
    const v = Number(r.value);
    if (r.value === null || r.value === '' || !Number.isFinite(v) || Math.abs(v) > 1e6) continue;
    out.push([r.period, v]);
  }
  out.sort((a, b) => a[0].localeCompare(b[0]));
  return out.slice(-400);
}

async function fetchOne(s) {
  const base = { label: s.label, unit: s.unit, source: s.source, source_url: s.url };
  if (!hub) return { ...base, points: [], error: '받는 도구가 없어 건너뜀' };
  try {
    const { stdout } = await run('python3', ['-I', `${hub}/datahub.py`, '--format', 'json', ...s.args], {
      timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
    });
    const points = toPoints(JSON.parse(stdout));
    return points.length ? { ...base, points } : { ...base, points, error: '자료가 비어 있음' };
  } catch (err) {
    console.error(`${s.key}: ${String(err.stderr || err.message).split('\n')[0].slice(0, 200)}`);
    return { ...base, points: [], error: '받지 못함' };
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const series = {};
  for (const s of SERIES) series[s.key] = await fetchOne(s);
  await mkdir(new URL('../public/data/', import.meta.url), { recursive: true });
  await writeFile(new URL('../public/data/live.json', import.meta.url),
    JSON.stringify({ generated_at: now.toISOString(), series }) + '\n');
  const ok = Object.values(series).filter((s) => !s.error).length;
  console.log(`실데이터 ${ok}/${SERIES.length}개를 받았습니다.`);
}
