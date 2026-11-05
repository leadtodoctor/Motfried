import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';

export interface ReportScope { companyId: string; all: boolean; teamId: number | null }

export const reportScope = (user: TenantPrincipal): ReportScope => ({
  companyId: tenantScope(user) as string,
  all: hasPermission(user, 'scope.all_teams'),
  teamId: user.team_id ?? null,
});

/** SQL fragment confining a query to the caller's team, through a doctors alias (`d`) or a memberships alias (`cm`). */
export function teamClause(s: ReportScope, column: string): { sql: string; params: any[] } {
  if (s.all) return { sql: '', params: [] };
  return s.teamId === null ? { sql: ' AND 1 = 0', params: [] } : { sql: ` AND ${column} = ?`, params: [s.teamId] };
}

export const isoDateOrNull = (v: unknown): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : null);
export const idOrNull = (v: unknown): number | null => (v !== undefined && v !== '' && Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
export const n = (v: unknown) => Number(v) || 0;
