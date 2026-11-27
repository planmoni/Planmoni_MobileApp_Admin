import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type {
  LoginSessionFacet,
  LoginSessionRow,
  LoginSessionsPage,
  SessionsFilter,
} from '@/lib/loginSessionsView';

export const LOGIN_SESSIONS_PAGE_SIZE = 25;

export type LoginSessionsListParams = {
  search: string;
  filter: SessionsFilter;
  page: number;
  pageSize?: number;
};

const fetchLoginSessions = async (p: LoginSessionsListParams): Promise<LoginSessionsPage> => {
  const pageSize = p.pageSize ?? LOGIN_SESSIONS_PAGE_SIZE;
  const { data, error } = await supabase.rpc('admin_list_login_sessions', {
    p_search: p.search.trim() || null,
    p_active_only: p.filter === 'active' ? true : null,
    p_suspicious_only: p.filter === 'suspicious' ? true : null,
    p_limit: pageSize,
    p_offset: (Math.max(p.page, 1) - 1) * pageSize,
  });

  if (error) throw new Error(error.message);

  const result = (data || {}) as Partial<LoginSessionsPage>;
  const rows = (result.rows || []) as LoginSessionRow[];
  const facets = (Array.isArray(result.facets) ? result.facets : [])
    .filter((f) => f?.key === 'all' || f?.key === 'active' || f?.key === 'suspicious')
    .map((f) => ({
      key: f.key,
      count: Number(f.count) || 0,
    })) as LoginSessionFacet[];

  return {
    rows,
    total: Number(result.total) || 0,
    facets,
  };
};

export const useLoginSessionsList = (params: LoginSessionsListParams) =>
  useQuery({
    queryKey: ['login-sessions', 'list', params],
    queryFn: () => fetchLoginSessions(params),
    placeholderData: keepPreviousData,
    staleTime: 30 * 1000,
  });

export const useClearLoginSession = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sessionId: string) => {
      const { data, error } = await supabase.rpc('admin_clear_login_session', {
        p_session_id: sessionId,
      });
      if (error) throw new Error(error.message);
      return data as { ok: boolean; id: string; user_id: string; auth_session_ended: boolean };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['login-sessions'] });
    },
  });
};
