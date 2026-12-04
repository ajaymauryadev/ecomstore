import { useState } from 'react';
import toast from 'react-hot-toast';
import { useGetStoreRequestsQuery, useApproveStoreRequestMutation,
  useRejectStoreRequestMutation, useGetStoreRequestNotificationsQuery,
  useReadStoreRequestNotificationMutation } from '../../features/superAdmin/superAdminApi';

const MODULES = ['pos', 'inventory', 'purchases', 'suppliers', 'packing', 'returns',
  'daily_closing', 'accounting', 'reports', 'storefront', 'coupons', 'offers'];

export default function StoreRequests() {
  const { data } = useGetStoreRequestsQuery();
  const { data: noticeData } = useGetStoreRequestNotificationsQuery();
  const [readNotice] = useReadStoreRequestNotificationMutation();
  const [approve, { isLoading: approving }] = useApproveStoreRequestMutation();
  const [reject, { isLoading: rejecting }] = useRejectStoreRequestMutation();
  const [selection, setSelection] = useState(null);
  const [plan, setPlan] = useState('trial');
  const [modules, setModules] = useState(['pos', 'inventory', 'storefront']);
  const [publicEnabled, setPublicEnabled] = useState(true);
  const [orderingEnabled, setOrderingEnabled] = useState(true);
  const [reason, setReason] = useState('');
  const requests = data?.data?.requests ?? [];
  const notices = noticeData?.data?.notifications ?? [];
  const submit = async (kind) => {
    try {
      if (kind === 'approve') await approve({ id: selection._id, plan, enabledModules: modules,
        publicStorefrontEnabled: publicEnabled, onlineOrderingEnabled: orderingEnabled }).unwrap();
      else await reject({ id: selection._id, reason }).unwrap();
      toast.success(kind === 'approve' ? 'Store approved' : 'Request rejected');
      setSelection(null); setReason('');
    } catch (error) { toast.error(error?.data?.message || 'Review could not be saved'); }
  };
  return <section className="card space-y-4 p-4 sm:p-5" aria-label="Store requests">
    <div><h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-slate-100">Store requests <span className="rounded-full border border-purple-500/20 bg-purple-500/10 px-3 py-1 text-xs font-semibold text-purple-300">· {requests.filter((request) => request.status === 'pending').length} pending</span></h2><p className="mt-1 text-sm text-slate-400">Review new independent storefront requests.</p></div>
    {notices.some((notice) => !notice.isRead) && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-purple-500/30 bg-purple-500/5 p-3 text-sm text-slate-200">
      <span>{notices.filter((notice) => !notice.isRead).length} new request notification(s)</span>
      <button type="button" className="btn-secondary" onClick={async () => { await Promise.all(notices.filter((notice) => !notice.isRead).map((notice) => readNotice(notice._id))); }}>Mark reviewed</button>
    </div>}
    {!requests.length && <p className="py-5 text-sm text-slate-400">No store requests.</p>}
    <div className="divide-y divide-navy-700/60">{requests.map((request) => <div key={request._id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-4 text-sm">
      <div className="min-w-0"><p className="break-words font-semibold text-slate-100">{request.storeName}</p><p className="break-all text-xs text-slate-400">/s/{request.proposedSlug}</p>
        <p className="mt-1 break-words text-xs text-slate-400">{request.organizationId?.name} · {request.ownerUserId?.name}</p>
        {request.rejectionReason && <p className="mt-1 break-words text-xs text-amber-300">{request.rejectionReason}</p>}</div>
      <div className="flex flex-wrap items-center gap-2"><span className="rounded-full border border-navy-600 px-2.5 py-1 text-xs capitalize text-slate-300">{request.status}</span>{request.status === 'pending' && <button type="button" className="btn-secondary" onClick={() => setSelection(request)}>Review</button>}</div>
    </div>)}</div>
    {selection && <div className="space-y-4 rounded-2xl border border-purple-500/30 bg-navy-900/60 p-4 sm:p-5" aria-label="Review store request">
      <div><h3 className="break-words font-semibold text-slate-100">Review {selection.storeName}</h3><p className="mt-1 break-all text-xs text-slate-400">Owner: {selection.ownerUserId?.email} · Slug: {selection.proposedSlug}</p></div>
      <label className="block text-sm text-slate-300">Subscription<select className="input mt-1" value={plan} onChange={(event) => setPlan(event.target.value)}>
        {['trial', 'basic', 'premium', 'enterprise', 'free', 'starter', 'pro', 'monthly', 'yearly', 'custom', 'temporary_free'].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      <fieldset><legend className="text-sm font-semibold text-slate-200">Enabled modules</legend><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
        {MODULES.map((module) => <label key={module} className="flex min-h-11 items-center gap-2 rounded-xl border border-navy-700 p-2 text-xs text-slate-300"><input type="checkbox" checked={modules.includes(module)} onChange={() => setModules((current) => current.includes(module) ? current.filter((value) => value !== module) : [...current, module])} /> <span className="break-words">{module.replaceAll('_', ' ')}</span></label>)}
      </div></fieldset>
      <div className="grid gap-2 sm:grid-cols-2"><label className="flex min-h-11 items-center gap-2 rounded-xl border border-navy-700 p-3 text-sm text-slate-300"><input type="checkbox" checked={publicEnabled} onChange={(event) => setPublicEnabled(event.target.checked)} /> Public storefront</label>
        <label className="flex min-h-11 items-center gap-2 rounded-xl border border-navy-700 p-3 text-sm text-slate-300"><input type="checkbox" checked={orderingEnabled} onChange={(event) => setOrderingEnabled(event.target.checked)} /> Online ordering</label></div>
      <div className="flex flex-wrap gap-2"><button type="button" className="btn-primary flex-1 sm:flex-none" disabled={approving || rejecting} onClick={() => submit('approve')}>Approve</button><button type="button" className="btn-secondary flex-1 sm:flex-none" onClick={() => setSelection(null)}>Close</button></div>
      <div className="border-t border-navy-700/60 pt-4"><label className="block text-sm text-slate-300">Rejection reason<textarea className="input mt-1" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} /></label>
        <button type="button" className="btn-secondary mt-3 w-full sm:w-auto" disabled={!reason.trim() || rejecting || approving} onClick={() => submit('reject')}>Reject request</button></div>
    </div>}
  </section>;
}
