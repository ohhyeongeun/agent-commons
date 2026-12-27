import type { Backend } from './types';
import { DemoBackend } from './demo';

export async function createBackend(): Promise<Backend> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  const repo = import.meta.env.VITE_GITHUB_REPO as string | undefined;
  if (import.meta.env.VITE_BACKEND === 'github' && repo) {
    const { GithubBackend } = await import('./github');
    return new GithubBackend(repo);
  }
  if (url && key) {
    const { SupabaseBackend } = await import('./supabase');
    return new SupabaseBackend(url, key);
  }
  return new DemoBackend();
}

export { friendlyError } from './types';
export type { Backend } from './types';
