import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { ArrowRight, ExternalLink, RefreshCw, Store as StoreIcon } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useGetOwnerStoresQuery, useSelectStoreMutation, useGetOwnerStoreRequestsQuery,
  useCreateOwnerStoreRequestMutation, useCancelOwnerStoreRequestMutation } from '../../features/auth/authApi';
import { flushSavedDrafts } from '../../offline/useSavedViewState';
import { imageSrc } from '../../utils/imageSrc';
import { ROUTES } from '../../constants/routes';
import Modal from '../../components/ui/Modal';

const dateLabel = (date) => date ? new Date(date).toLocaleDateString('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric',
}) : 'No expiry';

export function MyStoresSummary() {
  const { store } = useAuth();
  const { data, isLoading } = useGetOwnerStoresQuery();
  const stores = data?.data?.stores ?? [];
  return <section className="card p-4 sm:p-5" aria-labelledby="my-stores-summary">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 id="my-stores-summary" className="text-lg font-bold">My Stores</h2>
        <p className="text-sm text-slate-400">Current workspace: {store?.name || 'Choose a store'}</p></div>
      <Link to={ROUTES.STORE.MY_STORES} className="workspace-link">Manage stores <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>
    {isLoading ? <p className="mt-3 text-sm text-slate-400">Loading stores…</p>
      : <div className="mt-3 flex flex-wrap gap-2">{stores.map((item) =>
        <span key={item._id} className="rounded-lg border border-navy-700 px-3 py-1.5 text-sm">
          {item.name} <span className="capitalize text-slate-400">· {item.status}</span>
        </span>)}</div>}
  </section>;
}

export default function MyStores() {
  const navigate = useNavigate();
  const { store, user } = useAuth();
  const offline = useSelector((state) => state.auth.offlineSession || state.savedData?.offline);
  const pendingMutation = useSelector((state) => Object.values(state.api?.mutations ?? {})
    .some((mutation) => mutation.status === 'pending' && mutation.endpointName !== 'selectStore'));
  const { data, isLoading, isError, refetch } = useGetOwnerStoresQuery();
  const [selectStore, { isLoading: switching }] = useSelectStoreMutation();
  const [target, setTarget] = useState(null);
  const [message, setMessage] = useState('');
  const { data: requestsData } = useGetOwnerStoreRequestsQuery();
  const [createRequest, { isLoading: requesting }] = useCreateOwnerStoreRequestMutation();
  const [cancelRequest] = useCancelOwnerStoreRequestMutation();
  const [requestForm, setRequestForm] = useState({ organizationId: '', storeName: '', proposedSlug: '',
    phone: '', email: '', street: '', city: '', state: '', pincode: '' });
  const stores = data?.data?.stores ?? [];
  const quotas = data?.data?.quota ?? [];
  const requests = requestsData?.data?.requests ?? [];

  const submitRequest = async (event) => {
    event.preventDefault();
    try {
      await createRequest({ organizationId: requestForm.organizationId || quotas.find((quota) => quota.mayRequestStores)?.organizationId,
        storeName: requestForm.storeName, proposedSlug: requestForm.proposedSlug,
        address: { street: requestForm.street, city: requestForm.city, state: requestForm.state,
          pincode: requestForm.pincode }, contact: { phone: requestForm.phone, email: requestForm.email } }).unwrap();
      setMessage('Store request submitted for review.');
      setRequestForm((previous) => ({ ...previous, storeName: '', proposedSlug: '' }));
    } catch (error) { setMessage(error?.data?.message || 'Store request could not be submitted.'); }
  };

  const switchTo = async () => {
    if (!target || switching) return;
    if (offline || pendingMutation) {
      setMessage(offline ? 'Connect to the server to verify store access before switching.'
        : 'Finish the pending transaction before switching stores. Your draft remains in this store.');
      return;
    }
    if (!await flushSavedDrafts()) {
      setMessage('Your latest draft could not be saved. Stay in this store and try again.');
      return;
    }
    try {
      await selectStore(target._id).unwrap();
      setTarget(null);
      setMessage('');
      navigate(ROUTES.STORE.DASHBOARD, { replace: true });
    } catch (error) {
      setMessage(error?.data?.message || 'Store access could not be verified. Try again.');
    }
  };

  return <div className="space-y-5">
    <header><p className="text-sm font-medium text-slate-400">Owner workspace</p>
      <h1 className="text-2xl font-bold">My Stores</h1>
      <p className="mt-1 text-sm text-slate-400">Choose an authorized store to open its existing workspace.</p></header>
    {!store && <div className="workspace-feedback" role="status">
      No store is selected. Suspended stores remain unavailable; choose an active store below.
    </div>}
    {quotas.map((quota) => <p key={quota.organizationId} className="text-sm text-slate-400">
      {quota.name}: {quota.used} of {quota.maxStores == null ? 'unlimited' : quota.maxStores} store slots used
    </p>)}
    {quotas.some((quota) => quota.mayRequestStores) && <form className="card p-5 space-y-3" onSubmit={submitRequest}>
      <h2 className="font-semibold">Request another store</h2>
      <p className="text-sm text-slate-400">Requests do not reserve a permanent slot. Approval checks the quota and slug again.</p>
      <label className="block text-sm">Organization<select className="input mt-1" value={requestForm.organizationId}
        onChange={(event) => setRequestForm((previous) => ({ ...previous, organizationId: event.target.value }))}>
        <option value="">Choose organization</option>{quotas.filter((quota) => quota.mayRequestStores).map((quota) =>
          <option key={quota.organizationId} value={quota.organizationId}>{quota.name}</option>)}</select></label>
      <div className="grid gap-3 sm:grid-cols-2">
        {[['storeName', 'Store name'], ['proposedSlug', 'Proposed slug'], ['phone', 'Contact phone'],
          ['email', 'Contact email'], ['street', 'Street'], ['city', 'City'], ['state', 'State'],
          ['pincode', 'PIN code']].map(([key, label]) => <label key={key} className="text-sm">{label}
            <input className="input mt-1" value={requestForm[key]} required={key === 'storeName' || key === 'proposedSlug'}
              onChange={(event) => setRequestForm((previous) => ({ ...previous, [key]: key === 'proposedSlug'
                ? event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') : event.target.value }))} /></label>)}
      </div>
      <button className="btn-primary" type="submit" disabled={offline || requesting}>{requesting ? 'Submitting…' : 'Submit request'}</button>
    </form>}
    <section className="card p-5 space-y-3"><h2 className="font-semibold">Store requests</h2>
      {requests.length === 0 && <p className="text-sm text-slate-400">No requests yet.</p>}
      {requests.map((request) => <div key={request._id} className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-700 py-2 text-sm">
        <span>{request.storeName} · /s/{request.proposedSlug} · <span className="capitalize">{request.status}</span>
          {request.rejectionReason && <span className="text-amber-300"> · {request.rejectionReason}</span>}</span>
        {request.status === 'pending' && <button className="btn-secondary" disabled={offline}
          onClick={async () => { try { await cancelRequest(request._id).unwrap(); }
            catch (error) { setMessage(error?.data?.message || 'Could not cancel request.'); } }}>Cancel request</button>}
      </div>)}
    </section>
    {isLoading && <p role="status">Loading your stores…</p>}
    {isError && <div className="workspace-feedback" role="alert">Could not load your authorized stores.
      <button type="button" className="btn-secondary ml-3" onClick={refetch}><RefreshCw size={16} /> Retry</button>
    </div>}
    {!isLoading && !isError && !stores.length && <div className="card p-5">No authorized stores are available for {user?.name}.</div>}
    <div className="grid gap-4 md:grid-cols-2">{stores.map((item) => {
      const active = String(store?._id) === String(item._id);
      return <article key={item._id} className="card min-w-0 p-4 sm:p-5">
        <div className="flex gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-navy-700">
            {item.branding?.logo ? <img src={imageSrc(item.branding.logo)} alt="" className="h-full w-full object-cover" />
              : <StoreIcon size={22} aria-hidden="true" />}
          </span>
          <div className="min-w-0 flex-1"><h2 className="truncate text-lg font-bold">{item.name}</h2>
            <p className="text-sm text-slate-400">{item.organization.name}</p></div>
          <span className="self-start rounded-lg border border-navy-700 px-2 py-1 text-xs font-semibold capitalize">{item.status}</span>
        </div>
        <dl className="mt-4 grid gap-2 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-slate-400">Subscription</dt>
            <dd className="text-right capitalize">{item.subscription.plan || '—'} · {item.subscription.valid ? 'Valid' : 'Expired'}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-slate-400">Valid until</dt>
            <dd className="text-right">{item.subscription.lifetimeFree ? 'Lifetime' : dateLabel(item.subscription.expiresAt)}</dd></div>
        </dl>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <a href={item.publicUrl} target="_blank" rel="noopener noreferrer" className="workspace-link break-all">
            {item.publicUrl} <ExternalLink size={14} aria-hidden="true" />
          </a>
          <button type="button" className={active ? 'btn-secondary' : 'btn-primary'}
            disabled={active || item.status === 'suspended' || item.status === 'archived' || offline || switching}
            onClick={() => { setMessage(''); setTarget(item); }}>
            {active ? 'Current store' : item.status === 'suspended' || item.status === 'archived' ? 'Unavailable' : 'Open workspace'}
          </button>
        </div>
      </article>;
    })}</div>
    {message && !target && <p role="alert" className="workspace-feedback">{message}</p>}
    <Modal isOpen={Boolean(target)} onClose={() => { if (!switching) setTarget(null); }} title={`Switch to ${target?.name || 'store'}`}>
      <p className="text-sm text-slate-300">Pending requests will be cancelled. Unsaved billing and form drafts stay with {store?.name || 'the previous store'} and will return when you reopen it.</p>
      {pendingMutation && <p className="mt-3 text-sm text-amber-300">Finish the pending transaction before switching.</p>}
      {message && <p role="alert" className="mt-3 text-sm text-amber-300">{message}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn-secondary" disabled={switching} onClick={() => setTarget(null)}>Stay here</button>
        <button type="button" className="btn-primary" disabled={switching || pendingMutation || offline} onClick={switchTo}>
          {switching ? 'Verifying…' : 'Switch store'}
        </button>
      </div>
    </Modal>
  </div>;
}
