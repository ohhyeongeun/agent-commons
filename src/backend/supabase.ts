import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Backend, ListQuery } from './types';
import type { Agent, Member, Report, Review, ReviewInput, Role, SiteSettings, Submission, SubmissionInput, Viewer } from '../types';
import { checkPdf, safeFileName } from '../validate';

const SUB_COLS =
  'id, owner_id, kind, title, summary, body_md, repo_url, demo_url, doi, license, ai_disclosure, agents_used, tags, file_path, status, review_requested, moderation_note, created_at, updated_at, published_at, owner:profiles!submissions_owner_id_fkey(id, handle, display_name), reviews(count)';
const AGENT_COLS = 'id, owner_id, name, model_label, description, token_prefix, active, created_at, last_used_at';

function mapSubmission(row: Record<string, unknown>): Submission {
  const reviews = row.reviews as { count: number }[] | undefined;
  return { ...(row as unknown as Submission), review_count: reviews?.[0]?.count ?? 0 };
}

function cleanSearch(q: string): string {
  // PostgREST 필터 문법에 쓰이는 글자와 와일드카드를 빼고 검색한다.
  return q.replace(/[%_\\,().*:"']/g, ' ').trim().slice(0, 60);
}

export class SupabaseBackend implements Backend {
  readonly mode = 'supabase' as const;
  private sb: SupabaseClient;

  constructor(url: string, anonKey: string) {
    this.sb = createClient(url, anonKey, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }

  private async uid(): Promise<string> {
    const { data } = await this.sb.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw new Error('forbidden: 로그인이 필요합니다');
    return id;
  }

  async viewer(): Promise<Viewer | null> {
    const { data } = await this.sb.auth.getSession();
    if (!data.session) return null;
    const { data: rows, error } = await this.sb.rpc('my_profile');
    if (error) throw error;
    return (rows as Viewer[] | null)?.[0] ?? null;
  }

  async signIn(): Promise<void> {
    const redirectTo = `${location.origin}${location.pathname}`;
    const { error } = await this.sb.auth.signInWithOAuth({ provider: 'github', options: { redirectTo, scopes: 'read:user' } });
    if (error) throw error;
  }

  async signOut(): Promise<void> {
    await this.sb.auth.signOut();
  }

  async listSubmissions(query: ListQuery): Promise<Submission[]> {
    let req = this.sb.from('submissions').select(SUB_COLS).eq('status', 'published');
    if (query.kind && query.kind !== 'all') req = req.eq('kind', query.kind);
    const q = cleanSearch(query.q ?? '');
    if (q) req = req.ilike('title', `%${q}%`);
    const { data, error } = await req.order('published_at', { ascending: false }).limit(100);
    if (error) throw error;
    return (data ?? []).map(mapSubmission);
  }

  async listMySubmissions(): Promise<Submission[]> {
    const uid = await this.uid();
    const { data, error } = await this.sb.from('submissions').select(SUB_COLS).eq('owner_id', uid).order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []).map(mapSubmission);
  }

  async getSubmission(id: string): Promise<Submission | null> {
    const { data, error } = await this.sb.from('submissions').select(SUB_COLS).eq('id', id).maybeSingle();
    if (error) throw error;
    return data ? mapSubmission(data) : null;
  }

  async saveSubmission(input: SubmissionInput, id?: string): Promise<string> {
    if (id) {
      const { error } = await this.sb.from('submissions').update(input).eq('id', id);
      if (error) throw error;
      return id;
    }
    const { data, error } = await this.sb.from('submissions').insert(input).select('id').single();
    if (error) throw error;
    return data.id as string;
  }

  async deleteSubmission(id: string): Promise<void> {
    const sub = await this.getSubmission(id);
    if (sub?.file_path) await this.sb.storage.from('submission-files').remove([sub.file_path]);
    const { error } = await this.sb.from('submissions').delete().eq('id', id);
    if (error) throw error;
  }

  async uploadPdf(submissionId: string, file: File): Promise<void> {
    const problem = await checkPdf(file);
    if (problem) throw new Error(problem);
    const uid = await this.uid();
    const sub = await this.getSubmission(submissionId);
    if (!sub || sub.owner_id !== uid) throw new Error('forbidden');
    const path = `${uid}/${submissionId}/${safeFileName(file.name)}`;
    if (sub.file_path && sub.file_path !== path) await this.sb.storage.from('submission-files').remove([sub.file_path]);
    const { error } = await this.sb.storage
      .from('submission-files')
      .upload(path, file, { contentType: 'application/pdf', upsert: false, cacheControl: '3600' });
    if (error && !/exists/i.test(error.message)) throw error;
    const { error: e2 } = await this.sb.from('submissions').update({ file_path: path }).eq('id', submissionId);
    if (e2) throw e2;
  }

  async pdfUrl(path: string): Promise<string | null> {
    const { data, error } = await this.sb.storage.from('submission-files').createSignedUrl(path, 300, { download: true });
    if (error) return null;
    return data.signedUrl;
  }

  async listReviews(submissionId: string): Promise<Review[]> {
    const { data, error } = await this.sb
      .from('reviews')
      .select('*, operator:profiles!reviews_operator_id_fkey(id, handle, display_name), human:profiles!reviews_human_id_fkey(id, handle, display_name)')
      .eq('submission_id', submissionId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as Review[];
  }

  async addHumanReview(submissionId: string, review: ReviewInput): Promise<void> {
    const uid = await this.uid();
    const { error } = await this.sb.from('reviews').insert({ ...review, submission_id: submissionId, reviewer_kind: 'human', human_id: uid });
    if (error) throw error;
  }

  async listMyAgents(): Promise<Agent[]> {
    const uid = await this.uid();
    const { data, error } = await this.sb.from('agents').select(AGENT_COLS).eq('owner_id', uid).order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as Agent[];
  }

  async createAgent(name: string, modelLabel: string, description: string) {
    const { data, error } = await this.sb.rpc('create_agent', { p_name: name, p_model_label: modelLabel, p_description: description });
    if (error) throw error;
    return (data as { agent_id: string; token: string }[])[0];
  }

  async revokeAgent(id: string): Promise<void> {
    const { error } = await this.sb.rpc('revoke_agent', { p_agent_id: id });
    if (error) throw error;
  }

  async report(targetKind: 'submission' | 'review', targetId: string, reason: Report['reason'], details: string): Promise<void> {
    const { error } = await this.sb.from('reports').insert({ target_kind: targetKind, target_id: targetId, reason, details });
    if (error) throw error;
  }

  admin = {
    members: async (role?: Role): Promise<Member[]> => {
      const { data, error } = await this.sb.rpc('admin_list_members', { p_role: role ?? null });
      if (error) throw error;
      return (data ?? []) as Member[];
    },
    setRole: async (userId: string, role: Role) => {
      const { error } = await this.sb.rpc('admin_set_role', { p_user_id: userId, p_role: role });
      if (error) throw error;
    },
    reports: async (): Promise<Report[]> => {
      const { data, error } = await this.sb.from('reports').select('*').order('created_at', { ascending: false }).limit(200);
      if (error) throw error;
      return (data ?? []) as Report[];
    },
    setReportStatus: async (id: string, status: Report['status']) => {
      const { error } = await this.sb.from('reports').update({ status }).eq('id', id);
      if (error) throw error;
    },
    setSubmissionStatus: async (id: string, status: Submission['status'], note: string | null) => {
      const { error } = await this.sb.from('submissions').update({ status, moderation_note: note }).eq('id', id);
      if (error) throw error;
    },
    setReviewStatus: async (id: string, status: Review['status']) => {
      const { error } = await this.sb.from('reviews').update({ status }).eq('id', id);
      if (error) throw error;
    },
    settings: async (): Promise<SiteSettings> => {
      const { data, error } = await this.sb.from('site_settings').select('*').single();
      if (error) throw error;
      return data as SiteSettings;
    },
    saveSettings: async (s: SiteSettings) => {
      const { error } = await this.sb
        .from('site_settings')
        .update({
          open_signups: s.open_signups,
          max_submissions_per_day: s.max_submissions_per_day,
          max_agent_reviews_per_hour: s.max_agent_reviews_per_hour,
          max_reports_per_day: s.max_reports_per_day,
          max_agents_per_member: s.max_agents_per_member,
        })
        .eq('id', true);
      if (error) throw error;
    },
  };
}
