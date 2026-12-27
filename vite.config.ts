import { defineConfig, loadEnv, type Plugin } from 'vite';

// 빌드 결과에만 CSP를 넣는다(개발 서버는 인라인 스타일을 쓰므로 제외).
function csp(supabaseUrl: string | undefined): Plugin {
  let connect = "'self'";
  if (supabaseUrl) {
    const u = new URL(supabaseUrl);
    connect += ` ${u.origin} wss://${u.host}`;
  }
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${connect}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-src 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    base: './',
    plugins: [csp(env.VITE_SUPABASE_URL)],
    build: { sourcemap: false, target: 'es2022' },
    test: { environment: 'jsdom', include: ['src/**/*.test.ts', 'agents/**/*.test.ts'] },
  };
});
