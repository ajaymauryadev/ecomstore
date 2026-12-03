import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useGetOrganizationsQuery, useGetOrganizationDetailQuery,
  useUpdateOrganizationStatusMutation, useUpdateOrganizationQuotaMutation } from '../../features/superAdmin/superAdminApi';
import Pagination from '../../components/ui/Pagination';
import Badge from '../../components/ui/Badge';
import { usePageSize, usePageState } from '../../hooks/usePagination';
import StoreRequests from './StoreRequests';

export function OrganizationDetailPage() {
  const { id } = useParams();
  const { limit } = usePageSize('compact');
  const [page, setPage] = usePageState(limit);
  const { data, isFetching } = useGetOrganizationDetailQuery({ id, page, limit });
  const organization = data?.data?.organization;
  const [statusUpdate] = useUpdateOrganizationStatusMutation();
  const [quotaUpdate] = useUpdateOrganizationQuotaMutation();
  const [maxStores, setMaxStores] = useState('');
  const [unlimited, setUnlimited] = useState(false);
  const [mayRequestStores, setMayRequestStores] = useState(null);

  if (!organization) return <p className="text-slate-400">{isFetching ? 'Loading organization…' : 'Organization not found.'}</p>;
  const saveQuota = async (event) => {
    event.preventDefault();
    try {
      await quotaUpdate({ id, maxStores: unlimited ? null : Number(maxStores || organization.maxStores),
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
  return <div className="space-y-5">
    <Link to="/super-admin/organizations" className="text-sm text-purple-300">← Organizations</Link>
    <div className="card p-5 space-y-3">
      <div className="flex flex-wrap gap-3 items-center justify-between"><div><h1 className="text-xl font-bold text-slate-100">{organization.name}</h1>
        <p className="text-sm text-slate-400">{organization.ownerUserId?.name} · {organization.ownerUserId?.email}</p></div>
        <Badge status={organization.status}>{organization.status}</Badge>
        <button className="btn-secondary" onClick={setStatus}>{organization.status === 'active' ? 'Suspend organization' : 'Activate organization'}</button>
      </div>
      <form onSubmit={saveQuota} className="flex flex-wrap items-end gap-3">
        <label className="text-sm text-slate-300">Maximum stores<input className="input mt-1 w-36" type="number" min="1" max="1000000" disabled={unlimited} placeholder={String(organization.maxStores ?? 'Unlimited')} value={maxStores} onChange={(event) => setMaxStores(event.target.value)} /></label>
        <label className="text-sm text-slate-300"><input type="checkbox" checked={unlimited} onChange={(event) => setUnlimited(event.target.checked)} /> Unlimited</label>
        <label className="text-sm text-slate-300"><input type="checkbox" checked={mayRequestStores ?? organization.mayRequestStores} onChange={(event) => setMayRequestStores(event.target.checked)} /> Allow additional-store requests</label>
        <button className="btn-primary" type="submit">Save policy</button>
      </form>
    </div>
    <div className="card p-5 space-y-3"><h2 className="font-semibold text-slate-200">Independent stores</h2>
      {(data?.data?.stores || []).map((store) => <div key={store._id} className="flex justify-between border-b border-navy-700 py-2 text-sm">
        <Link className="text-purple-300" to={`/super-admin/stores/${store._id}`}>{store.name} · /s/{store.slug}</Link>
        <span className="text-slate-400">{store.administrativeStatus} · {store.subscription?.plan}</span>
      </div>)}
      <Pagination meta={data?.data?.meta} page={page} onPageChange={setPage} isFetching={isFetching} label="stores" />
    </div>
  </div>;
}

export default function OrganizationsPage() {
  const [search, setSearch] = useState('');
  const { limit } = usePageSize('compact');
  const [page, setPage] = usePageState(limit);
  const { data, isFetching } = useGetOrganizationsQuery({ page, limit, search });
  return <div className="space-y-5"><div><h1 className="text-xl font-bold text-slate-100">Owner organizations</h1>
    <p className="text-sm text-slate-400">Manage ownership, store quota and request eligibility.</p></div>
    <input className="input max-w-md" aria-label="Search organizations" placeholder="Search organization or owner" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
    <StoreRequests />
    <div className="card p-5 space-y-2">{(data?.data || []).map((organization) => <div key={organization._id} className="flex flex-wrap justify-between gap-2 border-b border-navy-700 py-3 text-sm">
      <Link to={`/super-admin/organizations/${organization._id}`} className="text-purple-300 font-medium">{organization.name}</Link>
      <span className="text-slate-400">{organization.ownerUserId?.name} · {organization.status} · {organization.maxStores == null ? 'Unlimited stores' : `${organization.maxStores} stores`}</span>
    </div>)}
    <Pagination meta={data?.meta} page={page} onPageChange={setPage} isFetching={isFetching} label="organizations" /></div>
  </div>;
}
