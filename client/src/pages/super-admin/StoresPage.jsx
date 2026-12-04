import { useSavedViewState } from '../../offline/useSavedViewState';
import Pagination from '../../components/ui/Pagination';
import { usePageSize, usePageState } from '../../hooks/usePagination';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Store, Power, ArrowUpRight } from 'lucide-react';
import toast from 'react-hot-toast';
import { useGetSAStoresQuery, useGetOrganizationsQuery, useCreateStoreMutation,
  useToggleStoreStatusMutation } from '../../features/superAdmin/superAdminApi';
import { useGetPlansQuery } from '../../features/plans/planApi';
import { formatDate } from '../../utils/formatters';
import Badge from '../../components/ui/Badge';
import { SkeletonTable } from '../../components/ui/Skeleton';
import EmptyState from '../../components/ui/EmptyState';
import { cn } from '../../utils/cn';
import Modal from '../../components/ui/Modal';
import Input from '../../components/ui/Input';
import StoreShareControls from '../../components/shared/StoreShareControls';
import { shareStoreRoot } from '../../constants/routes';

const PLAN_VARIANTS = { trial: 'default', basic: 'info', premium: 'gold', enterprise: 'purple' };

const EMPTY_NEW = { organizationId: '', ownerName: '', ownerPhone: '', ownerEmail: '', ownerPassword: '',
  storeName: '', storeSlug: '', plan: 'trial', publicStorefrontEnabled: true, onlineOrderingEnabled: true,
  street: '', city: '', state: '', pincode: '', contactPhone: '', contactEmail: '' };

function StoreActions({ store, onToggle }) {
  return <div className="flex flex-wrap items-center gap-2">
    <StoreShareControls path={shareStoreRoot(store.slug)} storeName={store.name} />
    <Link to={`/super-admin/stores/${store._id}`} aria-label={`Manage ${store.name}`} className="btn-secondary text-xs"><ArrowUpRight size={15} aria-hidden="true" />Manage</Link>
    <button type="button" onClick={() => onToggle(store._id, store.isActive)} aria-label={`${store.isActive ? 'Deactivate' : 'Activate'} ${store.name}`} className={cn('btn-secondary text-xs', store.isActive ? 'hover:text-red-300' : 'hover:text-green-300')}>
      <Power size={15} aria-hidden="true" />{store.isActive ? 'Deactivate' : 'Activate'}
    </button>
  </div>;
}

export default function StoresPage() {
  const [search, setSearch] = useSavedViewState('StoresPage:StoresPage:search', '');
  const [planFilter, setPlanFilter] = useSavedViewState('StoresPage:StoresPage:planFilter', '');
  const { limit } = usePageSize('compact');
  const [page, setPage] = usePageState(limit);
  const [showCreate, setShowCreate] = useState(false);
  const [newForm, setNewForm] = useState(EMPTY_NEW);

  const params = { page, limit };
  if (search) params.search = search;
  if (planFilter) params.plan = planFilter;

  const { data, isFetching, isLoading, isError, refetch } = useGetSAStoresQuery(params);
  const { data: plansData } = useGetPlansQuery();
  const { data: organizationsData } = useGetOrganizationsQuery({ limit: 100 });
  const [createStore, { isLoading: isCreating }] = useCreateStoreMutation();
  const [toggleStatus] = useToggleStoreStatusMutation();

  const stores = data?.data ?? [];
  const meta = data?.meta ?? {};
  const plans = plansData?.data?.plans ?? [];

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      const { street, city, state, pincode, contactPhone, contactEmail, ...fields } = newForm;
      await createStore({ ...fields, organizationId: fields.organizationId || undefined,
        address: { street, city, state, pincode },
        contact: { phone: contactPhone, email: contactEmail } }).unwrap();
      toast.success('Store created!');
      setShowCreate(false);
      setNewForm(EMPTY_NEW);
    } catch (err) {
      toast.error(err?.data?.message || 'Failed to create store');
    }
  };

  const handleToggle = async (id, isActive) => {
    try {
      await toggleStatus(id).unwrap();
      toast.success(isActive ? 'Store deactivated' : 'Store activated');
    } catch { toast.error('Failed'); }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.18em] text-purple-300">Store portfolio</p>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-[28px]">All Stores</h1>
          <p className="mt-1 text-sm text-slate-400">Manage independent storefronts and business workspaces.</p>
          <p aria-live="polite" className="mt-1 text-xs text-slate-400">{meta.total == null ? 'Store count unavailable' : `${meta.total} ${meta.total === 1 ? 'store' : 'stores'} total`}</p>
        </div>
        <button type="button" className="btn-primary w-full text-sm sm:w-auto" onClick={() => setShowCreate(true)}>
          <Plus size={15} /> New Store
        </button>
      </div>

      <section aria-label="Store filters" className="grid gap-3 rounded-2xl border border-navy-700/70 bg-navy-900/70 p-4 shadow-card sm:grid-cols-[minmax(0,1fr)_12rem] sm:p-5">
        <div className="relative min-w-0">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input aria-label="Search stores" className="input pl-9 text-sm py-2.5" placeholder="Search store name or slug..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <select aria-label="Filter by plan" className="input text-sm py-2.5" value={planFilter} onChange={(e) => { setPlanFilter(e.target.value); setPage(1); }}>
          <option value="">All Plans</option>
          {plans.map((p) => <option key={p.name} value={p.name}>{p.displayName}</option>)}
        </select>
      </section>

      {isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200"><span>Stores could not be updated.</span><button type="button" className="btn-secondary" onClick={refetch}>Try again</button></div>}

      {isLoading ? (
        <SkeletonTable rows={8} cols={5} />
      ) : !data && isError ? null : stores.length === 0 ? (
        <EmptyState icon={Store} title="No stores found" description="Create the first store or adjust the search filters." />
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="grid gap-px bg-navy-700/50 2xl:hidden">
            {stores.map((store) => {
              const expired = store.subscription?.expiresAt && new Date(store.subscription.expiresAt) < new Date();
              return <article key={store._id} className="min-w-0 space-y-4 bg-navy-800 p-4 sm:p-5">
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-gold text-sm font-bold text-navy-950">{store.name[0]}</div><div className="min-w-0"><h2 className="break-words text-base font-semibold text-slate-100">{store.name}</h2><p className="break-all text-xs text-slate-400">/{store.slug}</p></div></div>
                  <Badge status={store.isActive ? 'active' : 'inactive'} dot>{store.isActive ? 'Active' : 'Inactive'}</Badge>
                </div>
                <dl className="grid grid-cols-2 gap-3 border-t border-navy-700/60 pt-3 text-sm sm:grid-cols-3">
                  <div className="min-w-0"><dt className="text-xs text-slate-400">Owner</dt><dd className="break-words text-slate-200">{store.ownerId?.name || '—'}</dd>{store.ownerId?.phone && <dd className="text-xs text-slate-400">{store.ownerId.phone}</dd>}</div>
                  <div><dt className="text-xs text-slate-400">Plan</dt><dd className="mt-1"><Badge variant={PLAN_VARIANTS[store.subscription?.plan] || 'default'}>{store.subscription?.plan || 'trial'}</Badge></dd></div>
                  <div className="min-w-0"><dt className="text-xs text-slate-400">Expires</dt><dd className={cn('break-words', expired ? 'text-red-300' : 'text-slate-200')}>{store.subscription?.expiresAt ? formatDate(store.subscription.expiresAt) : '—'}</dd></div>
                </dl>
                <div className="border-t border-navy-700/60 pt-3"><StoreActions store={store} onToggle={handleToggle} /></div>
              </article>;
            })}
          </div>
          <div className="hidden 2xl:block">
            <table className="table">
              <thead>
                <tr>
                  <th>Store</th>
                  <th>Owner</th>
                  <th>Plan</th>
                  <th>Expires</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {stores.map((store) => {
                  const expired = store.subscription?.expiresAt && new Date(store.subscription.expiresAt) < new Date();
                  return (
                    <tr key={store._id}>
                      <td>
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 bg-gradient-gold rounded-lg flex items-center justify-center shrink-0">
                            <span className="text-navy-950 font-bold text-xs">{store.name[0]}</span>
                          </div>
                          <div>
                            <p className="font-medium text-slate-200 text-sm">{store.name}</p>
                            <p className="text-xs text-slate-500">/{store.slug}</p>
                          </div>
                        </div>
                      </td>
                      <td>
                        <p className="text-sm text-slate-300">{store.ownerId?.name || '—'}</p>
                        <p className="text-xs text-slate-500">{store.ownerId?.phone}</p>
                      </td>
                      <td>
                        <Badge variant={PLAN_VARIANTS[store.subscription?.plan] || 'default'}>
                          {store.subscription?.plan || 'trial'}
                        </Badge>
                      </td>
                      <td>
                        <span className={cn('text-sm', expired ? 'text-red-400' : 'text-slate-400')}>
                          {store.subscription?.expiresAt ? formatDate(store.subscription.expiresAt) : '—'}
                        </span>
                      </td>
                      <td>
                        <Badge status={store.isActive ? 'active' : 'inactive'} dot>
                          {store.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                      </td>
                      <td><StoreActions store={store} onToggle={handleToggle} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="px-4 sm:px-5"><Pagination meta={meta} page={page} onPageChange={setPage} isFetching={isFetching} label="stores" /></div>
        </div>
      )}

      <Modal isOpen={showCreate} onClose={() => setShowCreate(false)} title="Create New Store" size="lg">
            <form onSubmit={handleCreate} className="space-y-4">
              <label className="block text-sm">Organization<select className="input mt-1" value={newForm.organizationId}
                onChange={(e) => setNewForm((f) => ({ ...f, organizationId: e.target.value }))}>
                <option value="">Create a new organization and owner</option>
                {(organizationsData?.data || []).map((organization) => <option key={organization._id} value={organization._id}>
                  {organization.name} · {organization.ownerUserId?.email}</option>)}</select></label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="Store Name" name="storeName" placeholder="Sharma Kirana" value={newForm.storeName} onChange={(e) => setNewForm((f) => ({ ...f, storeName: e.target.value }))} required />
                <Input label="Store Slug" name="storeSlug" placeholder="sharma-kirana" value={newForm.storeSlug} onChange={(e) => setNewForm((f) => ({ ...f, storeSlug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') }))} required />
              </div>
              {!newForm.organizationId && <><Input label="Owner Phone" name="ownerPhone" type="tel" inputMode="numeric" autoComplete="tel" placeholder="9876543210" value={newForm.ownerPhone} onChange={(e) => setNewForm((f) => ({ ...f, ownerPhone: e.target.value.replace(/\D/g, '').slice(0, 10) }))} required />
              <Input label="Owner Name" name="ownerName" autoComplete="name" placeholder="Ramesh Sharma" value={newForm.ownerName} onChange={(e) => setNewForm((f) => ({ ...f, ownerName: e.target.value }))} required />
              <Input label="Owner Email" name="ownerEmail" type="email" autoComplete="off" placeholder="owner@example.com" value={newForm.ownerEmail} onChange={(e) => setNewForm((f) => ({ ...f, ownerEmail: e.target.value }))} required />
              <Input label="Temporary Password" name="ownerPassword" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint="10–128 characters. Share through a secure channel." value={newForm.ownerPassword} onChange={(e) => setNewForm((f) => ({ ...f, ownerPassword: e.target.value }))} required /></>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{[['street', 'Street'], ['city', 'City'], ['state', 'State'], ['pincode', 'PIN code'],
                ['contactPhone', 'Contact phone'], ['contactEmail', 'Contact email']].map(([key, label]) =>
                <Input key={key} label={label} name={key} value={newForm[key]}
                  onChange={(e) => setNewForm((f) => ({ ...f, [key]: e.target.value }))} />)}</div>
              <label className="block text-sm"><input type="checkbox" checked={newForm.publicStorefrontEnabled}
                onChange={(e) => setNewForm((f) => ({ ...f, publicStorefrontEnabled: e.target.checked }))} /> Public storefront</label>
              <label className="block text-sm"><input type="checkbox" checked={newForm.onlineOrderingEnabled}
                onChange={(e) => setNewForm((f) => ({ ...f, onlineOrderingEnabled: e.target.checked }))} /> Online ordering</label>
              <div>
                <label className="label" htmlFor="new-store-plan">Plan</label>
                <select id="new-store-plan" name="plan" className="input" value={newForm.plan} onChange={(e) => setNewForm((f) => ({ ...f, plan: e.target.value }))}>
                  {plans.length === 0 && <option value="trial">Trial (default)</option>}
                  {plans.map((p) => <option key={p.name} value={p.name}>{p.displayName}</option>)}
                </select>
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="btn-secondary flex-1">Cancel</button>
                <button type="submit" disabled={isCreating} className="btn-primary flex-1">{isCreating ? 'Creating...' : 'Create Store'}</button>
              </div>
            </form>
      </Modal>
    </div>
  );
}
