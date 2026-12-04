import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useGetOrganizationsQuery, useGetOrganizationDetailQuery,
  useUpdateOrganizationStatusMutation, useUpdateOrganizationQuotaMutation } from '../../features/superAdmin/superAdminApi';
import Pagination from '../../components/ui/Pagination';
import Badge from '../../components/ui/Badge';
import { usePageSize, usePageState } from '../../hooks/usePagination';
import StoreRequests from './StoreRequests';
import { ArrowLeft, Building2, Search } from 'lucide-react';

export function OrganizationDetailPage() {
  const { id } = useParams();
  const { limit } = usePageSize('compact');
  const [page, setPage] = usePageState(limit);
  const { data, isFetching, isError, refetch } = useGetOrganizationDetailQuery({ id, page, limit });
  const organization = data?.data?.organization;
  const [statusUpdate] = useUpdateOrganizationStatusMutation();
  const [quotaUpdate] = useUpdateOrganizationQuotaMutation();
  const [maxStores, setMaxStores] = useState('');
  const [unlimited, setUnlimited] = useState(null);
  const [mayRequestStores, setMayRequestStores] = useState(null);

  if (!organization) return <div className="card space-y-3 p-5"><p className="text-slate-300">{isFetching ? 'Loading organization…' : isError ? 'Organization details are unavailable.' : 'Organization not found.'}</p>{isError && <button type="button" className="btn-secondary" onClick={refetch}>Try again</button>}</div>;
  const isUnlimited = unlimited ?? (organization.maxStores == null);
  const saveQuota = async (event) => {
    event.preventDefault();
    try {
      await quotaUpdate({ id, maxStores: isUnlimited ? null : Number(maxStores || organization.maxStores),
        mayRequestStores: mayRequestStores ?? organization.mayRequestStores }).unwrap();
      toast.success('Organization quota updated');
    } catch (error) { toast.error(error?.data?.message || 'Unable to update quota'); }
  };
  const setStatus = async () => {
    try {
      await statusUpdate({ id, status: organization.status === 'active' ? 'suspended' : 'active' }).unwrap();
      toast.success('Organization status updated');
    } catch (error) { toast.error(error?.data?.message || 'Unable to update status'); }
  };
  return <div className="space-y-5 sm:space-y-6">
    <Link to="/super-admin/organizations" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-purple-300 hover:text-purple-200"><ArrowLeft size={16} aria-hidden="true" />All organizations</Link>
    <div className="card space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0"><p className="mb-1 text-[11px] font-bold uppercase tracking-[0.18em] text-purple-300">Organization profile</p><h1 className="break-words text-2xl font-bold tracking-tight text-slate-50 sm:text-[28px]">{organization.name}</h1>
          <p className="mt-1 break-all text-sm text-slate-400">{organization.ownerUserId?.name} · {organization.ownerUserId?.email}</p></div>
        <Badge status={organization.status}>{organization.status}</Badge>
      </div>
      <div className="border-t border-navy-700/60 pt-4"><button type="button" className="btn-secondary w-full sm:w-auto" onClick={setStatus}>{organization.status === 'active' ? 'Suspend organization' : 'Activate organization'}</button></div>
    </div>
    <section className="card space-y-4 p-4 sm:p-6" aria-label="Store policy">
      <div><h2 className="font-semibold text-slate-100">Store policy</h2><p className="mt-1 text-sm text-slate-400">Control the store quota and request eligibility for this organization.</p></div>
      <form onSubmit={saveQuota} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_minmax(0,1.4fr)_auto] xl:items-end">
        <label className="text-sm text-slate-300">Maximum stores<input className="input mt-1" type="number" min="1" max="1000000" required={!isUnlimited} disabled={isUnlimited} placeholder={String(organization.maxStores ?? 'Enter a limit')} value={maxStores} onChange={(event) => setMaxStores(event.target.value)} /></label>
        <label className="flex min-h-11 items-center gap-2 rounded-xl border border-navy-700 px-3 text-sm text-slate-300"><input type="checkbox" checked={isUnlimited} onChange={(event) => setUnlimited(event.target.checked)} /> Unlimited stores</label>
        <label className="flex min-h-11 items-center gap-2 rounded-xl border border-navy-700 px-3 text-sm text-slate-300"><input type="checkbox" checked={mayRequestStores ?? organization.mayRequestStores} onChange={(event) => setMayRequestStores(event.target.checked)} /> Allow additional-store requests</label>
        <button className="btn-primary sm:col-span-2 xl:col-span-1" type="submit">Save policy</button>
      </form>
    </section>
    <section className="card space-y-2 p-4 sm:p-6" aria-label="Independent stores"><div className="mb-2"><h2 className="font-semibold text-slate-100">Independent stores</h2><p className="mt-1 text-sm text-slate-400">Each store has its own operational workspace.</p></div>
      {(data?.data?.stores || []).map((store) => <div key={store._id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-navy-700/60 py-3 text-sm last:border-0">
        <Link className="min-w-0 break-words font-semibold text-purple-300 hover:text-purple-200" to={`/super-admin/stores/${store._id}`}>{store.name}<span className="block break-all text-xs font-normal text-slate-400">/s/{store.slug}</span></Link>
        <span className="capitalize text-slate-400">{store.administrativeStatus} · {store.subscription?.plan}</span>
      </div>)}
      <Pagination meta={data?.data?.meta} page={page} onPageChange={setPage} isFetching={isFetching} label="stores" />
    </section>
  </div>;
}

export default function OrganizationsPage() {
  const [search, setSearch] = useState('');
  const { limit } = usePageSize('compact');
  const [page, setPage] = usePageState(limit);
  const { data, isFetching, isError, refetch } = useGetOrganizationsQuery({ page, limit, search });
  return <div className="space-y-5 sm:space-y-6">
    <div><p className="mb-1 text-[11px] font-bold uppercase tracking-[0.18em] text-purple-300">Ownership</p><h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-[28px]">Owner organizations</h1>
      <p className="mt-1 text-sm text-slate-400">Manage ownership, store quotas and request eligibility.</p></div>
    <div className="relative max-w-xl"><Search size={17} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" /><input className="input pl-10" aria-label="Search organizations" placeholder="Search organization or owner" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /></div>
    <StoreRequests />
    <section className="card space-y-2 p-4 sm:p-5" aria-label="Organizations"><div className="mb-2 flex items-center gap-2"><Building2 size={18} className="text-purple-300" aria-hidden="true" /><h2 className="font-semibold text-slate-100">Organizations</h2></div>
      {isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-200"><span>Organizations could not be updated.</span><button type="button" className="btn-secondary" onClick={refetch}>Try again</button></div>}
      {(data?.data || []).map((organization) => <div key={organization._id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-navy-700/60 py-3 text-sm last:border-0">
        <div className="min-w-0"><Link to={`/super-admin/organizations/${organization._id}`} className="break-words font-semibold text-purple-300 hover:text-purple-200">{organization.name}</Link><p className="mt-0.5 break-words text-xs text-slate-400">{organization.ownerUserId?.name || 'Owner unavailable'}</p></div>
        <div className="flex flex-wrap gap-2 text-xs"><span className="rounded-full border border-navy-600 px-2.5 py-1 capitalize text-slate-300">{organization.status}</span><span className="rounded-full border border-navy-600 px-2.5 py-1 text-slate-300">{organization.maxStores == null ? 'Unlimited stores' : `${organization.maxStores} stores`}</span></div>
      </div>)}
      {!isFetching && !isError && !data?.data?.length && <p className="py-6 text-sm text-slate-400">No organizations found.</p>}
      <Pagination meta={data?.meta} page={page} onPageChange={setPage} isFetching={isFetching} label="organizations" />
    </section>
  </div>;
}
