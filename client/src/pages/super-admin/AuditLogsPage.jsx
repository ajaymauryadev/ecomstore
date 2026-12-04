import { useSavedViewState } from '../../offline/useSavedViewState';
import Pagination from '../../components/ui/Pagination';
import { usePageSize, usePageState } from '../../hooks/usePagination';
import { ListFilter, RotateCcw, Shield, ShieldCheck } from 'lucide-react';
import { useGetSAAuditLogsQuery } from '../../features/superAdmin/superAdminApi';
import { formatDateTime } from '../../utils/formatters';
import { SkeletonTable } from '../../components/ui/Skeleton';
import EmptyState from '../../components/ui/EmptyState';
import { cn } from '../../utils/cn';

const ACTION_COLORS = {
  order_created: 'text-blue-400 bg-blue-500/10',
  pos_bill_created: 'text-gold-400 bg-gold-500/10',
  payment_verified: 'text-green-400 bg-green-500/10',
  payment_rejected: 'text-red-400 bg-red-500/10',
  stock_adjusted: 'text-orange-400 bg-orange-500/10',
  expense_added: 'text-purple-400 bg-purple-500/10',
  salary_paid: 'text-teal-400 bg-teal-500/10',
  plan_changed: 'text-purple-400 bg-purple-500/10',
  store_updated: 'text-slate-400 bg-navy-700',
  admin_login: 'text-yellow-400 bg-yellow-500/10',
  default: 'text-slate-400 bg-navy-700',
};

const ACTIONS = [
  'order_created', 'pos_bill_created', 'payment_verified', 'payment_rejected',
  'stock_adjusted', 'expense_added', 'salary_paid', 'plan_changed', 'store_updated', 'admin_login',
];

const readable = (value) => value?.replaceAll('_', ' ') || '';

function ActionBadge({ action }) {
  return <span title={action} className={cn('badge max-w-full border-0 text-xs capitalize', ACTION_COLORS[action] || ACTION_COLORS.default)}>
    <span className="truncate">{readable(action) || 'Unknown action'}</span>
  </span>;
}

function Actor({ actor }) {
  const name = actor?.name || 'System';
  return <div className="flex min-w-0 items-center gap-3">
    <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-navy-600 bg-navy-700/70 text-xs font-bold text-slate-200">{name[0].toUpperCase()}</span>
    <span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-100">{name}</span>{actor?.role && <span className="block truncate text-xs capitalize text-slate-400">{readable(actor.role)}</span>}</span>
  </div>;
}

function Details({ log }) {
  return <div className="min-w-0 space-y-1">
    <p className="break-words text-sm leading-6 text-slate-200">{log.description || 'No description provided'}</p>
    {log.resource?.label && <p className="break-words text-xs text-slate-400">{log.resource.type}: {log.resource.label}</p>}
  </div>;
}

function LogTime({ log }) {
  return <div className="space-y-1">
    <time dateTime={log.createdAt} className="block text-sm text-slate-200">{formatDateTime(log.createdAt)}</time>
    {log.ip && <p className="break-all text-xs text-slate-400">IP {log.ip}</p>}
  </div>;
}

export default function AuditLogsPage() {
  const [action, setAction] = useSavedViewState('AuditLogsPage:AuditLogsPage:action', '');
  const [from, setFrom] = useSavedViewState('AuditLogsPage:AuditLogsPage:from', '');
  const [to, setTo] = useSavedViewState('AuditLogsPage:AuditLogsPage:to', '');
  const { limit } = usePageSize('compact');
  const [page, setPage] = usePageState(limit);

  const params = { page, limit };
  if (action) params.action = action;
  if (from) params.from = from;
  if (to) params.to = to;

  const { data, isFetching, isLoading, isError, refetch } = useGetSAAuditLogsQuery(params);
  const logs = data?.data ?? [];
  const meta = data?.meta ?? {};
  const hasFilters = Boolean(action || from || to);
  const clearFilters = () => { setAction(''); setFrom(''); setTo(''); setPage(1); };

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3 sm:gap-4">
          <div aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-purple-500/20 bg-purple-500/10 text-purple-300"><ShieldCheck size={21} /></div>
          <div className="min-w-0">
            <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.18em] text-purple-300">Platform oversight</p>
            <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-[28px]">System Audit Logs</h1>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-400">Review actions taken across your platform.</p>
          </div>
        </div>
        <div aria-live="polite" className="rounded-full border border-navy-600 bg-navy-800 px-3 py-1.5 text-xs font-semibold text-slate-300">
          {meta.total == null ? 'Count unavailable' : `${meta.total} ${meta.total === 1 ? 'entry' : 'entries'}`}
        </div>
      </div>

      <section aria-label="Audit log filters" className="rounded-2xl border border-navy-700/70 bg-navy-900/70 p-4 shadow-card sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100"><ListFilter size={17} className="text-purple-300" aria-hidden="true" />Filter activity</div>
          {hasFilters && <button type="button" onClick={clearFilters} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-slate-300 hover:bg-navy-700 hover:text-white"><RotateCcw size={14} aria-hidden="true" />Clear filters</button>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <div className="min-w-0">
            <label className="label" htmlFor="sa-audit-action">Action</label>
            <select id="sa-audit-action" className="input min-h-11 py-2.5 capitalize" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }}>
              <option value="">All actions</option>
              {ACTIONS.map((item) => <option key={item} value={item}>{readable(item)}</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label className="label" htmlFor="sa-audit-from">From date</label>
            <input id="sa-audit-from" className="input min-h-11 py-2.5" type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
          </div>
          <div className="min-w-0 sm:col-span-2 xl:col-span-1">
            <label className="label" htmlFor="sa-audit-to">To date</label>
            <input id="sa-audit-to" className="input min-h-11 py-2.5" type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
          </div>
        </div>
      </section>

      <section aria-label="Audit log results" className="overflow-hidden rounded-2xl border border-navy-700/70 bg-navy-800/80 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700/70 px-4 py-3.5 sm:px-5">
          <div><h2 className="text-sm font-semibold text-slate-100">Activity history</h2><p className="mt-0.5 text-xs text-slate-400">{hasFilters ? 'Showing matching records' : 'Most recent actions first'}</p></div>
          {isFetching && !isLoading && <span role="status" className="text-xs text-slate-400">Updating…</span>}
        </div>
        {isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-200 sm:px-5">
          <span>Audit logs could not be updated.</span><button type="button" className="min-h-10 rounded-lg border border-red-400/30 px-3 font-semibold hover:bg-red-500/10" onClick={refetch}>Try again</button>
        </div>}
        {isLoading ? <div className="p-4 sm:p-5"><SkeletonTable rows={5} cols={4} /></div> : !data && isError ? null : logs.length === 0 ? (
          <div className="p-5"><EmptyState icon={Shield} title="No audit logs found" description={hasFilters ? 'Try a different action or date range.' : 'Logs appear as users take actions in the system.'} /></div>
        ) : <>
          <div className="divide-y divide-navy-700/60 xl:hidden">
            {logs.map((log) => <article key={log._id} className="space-y-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3"><ActionBadge action={log.action} /><LogTime log={log} /></div>
              <div className="grid gap-4 border-t border-navy-700/50 pt-3 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
                <div><p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Performed by</p><Actor actor={log.performedBy} /></div>
                <div><p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Details</p><Details log={log} /></div>
              </div>
            </article>)}
          </div>
          <div className="hidden xl:block">
            <table className="table table-fixed">
              <thead><tr><th className="w-[18%]">Action</th><th className="w-[22%]">Performed by</th><th className="w-[38%]">Details</th><th className="w-[22%]">When</th></tr></thead>
              <tbody>{logs.map((log) => <tr key={log._id} className="align-top"><td><ActionBadge action={log.action} /></td><td><Actor actor={log.performedBy} /></td><td><Details log={log} /></td><td><LogTime log={log} /></td></tr>)}</tbody>
            </table>
          </div>
          <Pagination meta={meta} page={page} onPageChange={setPage} isFetching={isFetching} label="audit logs" />
        </>}
      </section>
    </div>
  );
}
