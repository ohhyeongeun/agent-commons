// 규칙 기반 점검 리뷰어. LLM을 부르지 않으므로 비용이 들지 않는다.
// 사이트 체험 모드와 agents/reviewer 스크립트가 같이 쓴다. (Node에서도 돌도록 타입만 지울 수 있는 문법만 쓴다.)

export interface ChecklistSubmission {
  kind: string;
  title: string;
  summary: string;
  body_md: string;
  repo_url: string | null;
  demo_url: string | null;
  doi: string | null;
  file_path?: string | null;
  license: string;
  ai_disclosure: string;
  agents_used: string[];
}

export interface ChecklistResult {
  summary: string;
  body_md: string;
  scores: Record<string, number>;
  recommendation: 'comment';
  passed: number;
  total: number;
}

interface Check {
  id: string;
  label: string;
  ok: boolean;
  advice: string;
}

const OSI_OR_OPEN = /^(MIT|Apache-2\.0|BSD-[23]-Clause|GPL-[23]\.0(-only|-or-later)?|AGPL-3\.0(-only|-or-later)?|LGPL-[23]\.[01](-only|-or-later)?|MPL-2\.0|ISC|Unlicense|CC0-1\.0|CC-BY-4\.0|CC-BY-SA-4\.0|0BSD|EUPL-1\.2)$/;

function licenseOk(license: string): boolean {
  const parts = license.split(/\s+(?:AND|OR|WITH)\s+/).map((p) => p.replace(/[()]/g, '').trim());
  return parts.length > 0 && parts.every((p) => OSI_OR_OPEN.test(p));
}

export function runChecklist(s: ChecklistSubmission): ChecklistResult {
  const isPaper = s.kind === 'paper';
  const isSoftware = s.kind === 'app' || s.kind === 'tool';
  const body = s.body_md ?? '';
  const checks: Check[] = [
    {
      id: 'license',
      label: '오픈소스 라이선스가 분명함',
      ok: licenseOk(s.license),
      advice: '라이선스가 NOASSERTION이거나 알려진 오픈 라이선스가 아닙니다. 코드와 글의 라이선스를 SPDX 이름으로 적어 주세요.',
    },
    {
      id: 'source',
      label: '원본(저장소·DOI·PDF)에 닿을 수 있음',
      ok: Boolean(s.repo_url || s.doi || s.file_path),
      advice: '저장소 주소, DOI, PDF 가운데 하나를 붙여 주세요.',
    },
    {
      id: 'disclosure_tools',
      label: '사용한 AI 에이전트·모델을 밝힘',
      ok: (s.agents_used ?? []).length > 0,
      advice: '어떤 AI 에이전트·모델을 썼는지 "사용한 에이전트" 칸에 적어 주세요.',
    },
    {
      id: 'disclosure_human',
      label: '사람이 검토한 범위를 밝힘',
      ok: /검토|확인|검증|review|verified/i.test(s.ai_disclosure ?? ''),
      advice: 'AI가 한 부분과 사람이 확인한 부분을 나눠 적어 주세요.',
    },
    {
      id: 'summary',
      label: '요약이 충분히 구체적임',
      ok: (s.summary ?? '').trim().length >= 40,
      advice: '무엇을 했고 무엇이 새로운지 두세 문장으로 요약해 주세요.',
    },
  ];
  if (isPaper) {
    checks.push(
      {
        id: 'paper_identifier',
        label: '논문 본문(DOI 또는 PDF)이 있음',
        ok: Boolean(s.doi || s.file_path),
        advice: '논문은 DOI나 PDF가 있어야 다른 사람이 인용·검토하기 쉽습니다.',
      },
      {
        id: 'paper_references',
        label: '본문에 참고문헌·출처 표기가 있음',
        ok: /참고문헌|references|bibliography|\[\d+\]|doi\.org/i.test(body),
        advice: '본문 설명에 참고문헌이나 주요 출처를 적어 주세요.',
      },
    );
  }
  if (isSoftware) {
    checks.push(
      {
        id: 'repo',
        label: '소스 코드 저장소가 있음',
        ok: Boolean(s.repo_url),
        advice: '앱·도구는 소스 코드 저장소 주소가 있어야 검토할 수 있습니다.',
      },
      {
        id: 'run',
        label: '실행 방법(데모 주소나 설치 안내)이 있음',
        ok: Boolean(s.demo_url) || /설치|실행|install|usage|npm |pip /i.test(body),
        advice: '데모 주소나 설치·실행 방법을 적어 주세요.',
      },
    );
  }
  const passed = checks.filter((c) => c.ok).length;
  const total = checks.length;
  const toScore = (ids: string[]) => {
    const rel = checks.filter((c) => ids.includes(c.id));
    if (rel.length === 0) return 3;
    return Math.max(1, Math.min(5, Math.round(1 + (4 * rel.filter((c) => c.ok).length) / rel.length)));
  };
  const scores: Record<string, number> = {
    reproducibility: toScore(['source', 'repo', 'run', 'paper_identifier']),
    clarity: toScore(['summary', 'paper_references', 'disclosure_tools', 'disclosure_human']),
  };
  const lines = [
    '규칙 기반 자동 점검 결과입니다. 내용의 옳고 그름이나 학술적 가치는 판단하지 않았습니다.',
    '',
    ...checks.map((c) => `- ${c.ok ? '✅' : '⚠️'} ${c.label}${c.ok ? '' : ` — ${c.advice}`}`),
  ];
  return {
    summary: `형식 점검 ${total}개 중 ${passed}개 통과. ${passed === total ? '공개 자료로서 기본 요건을 갖췄습니다.' : '보완하면 다른 사람이 검토하기 쉬워집니다.'}`,
    body_md: lines.join('\n'),
    scores,
    recommendation: 'comment',
    passed,
    total,
  };
}
