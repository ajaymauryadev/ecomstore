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
  return <section className="card p-5 space-y-3"><h2 className="text-lg font-semibold">Store requests · {requests.filter((request) => request.status === 'pending').length} pending</h2>
    {notices.some((notice) => !notice.isRead) && <div role="status" className="rounded-lg border border-purple-500/30 p-3 text-sm">
      {notices.filter((notice) => !notice.isRead).length} new request notification(s)
      <button className="btn-secondary ml-3" onClick={async () => {
        await Promise.all(notices.filter((notice) => !notice.isRead).map((notice) => readNotice(notice._id)));
      }}>Mark reviewed</button>
    </div>}
    {!requests.length && <p className="text-sm text-slate-400">No store requests.</p>}
    {requests.map((request) => <div key={request._id} className="flex flex-wrap justify-between gap-3 border-b border-navy-700 py-3 text-sm">
      <div><strong>{request.storeName}</strong> · /s/{request.proposedSlug}
        <p className="text-slate-400">{request.organizationId?.name} · {request.ownerUserId?.name} · {request.status}</p>
        {request.rejectionReason && <p className="text-amber-300">{request.rejectionReason}</p>}</div>
      {request.status === 'pending' && <button className="btn-secondary" onClick={() => setSelection(request)}>Review</button>}
    </div>)}
    {selection && <div className="rounded-xl border border-navy-700 p-4 space-y-3" aria-label="Review store request">
      <h3 className="font-semibold">Review {selection.storeName}</h3>
      <p className="text-sm text-slate-400">Owner: {selection.ownerUserId?.email} · Slug: {selection.proposedSlug}</p>
      <label className="block text-sm">Subscription<select className="input mt-1" value={plan} onChange={(event) => setPlan(event.target.value)}>
        {['trial', 'basic', 'premium', 'enterprise', 'free', 'starter', 'pro', 'monthly', 'yearly', 'custom', 'temporary_free'].map((value) =>
          <option key={value} value={value}>{value}</option>)}</select></label>
      <fieldset><legend className="text-sm">Enabled modules</legend><div className="flex flex-wrap gap-3 mt-2">
        {MODULES.map((module) => <label key={module} className="text-sm"><input type="checkbox" checked={modules.includes(module)}
          onChange={() => setModules((current) => current.includes(module)
            ? current.filter((value) => value !== module) : [...current, module])} /> {module}</label>)}
      </div></fieldset>
      <label className="block text-sm"><input type="checkbox" checked={publicEnabled} onChange={(event) => setPublicEnabled(event.target.checked)} /> Public storefront</label>
      <label className="block text-sm"><input type="checkbox" checked={orderingEnabled} onChange={(event) => setOrderingEnabled(event.target.checked)} /> Online ordering</label>
      <div className="flex gap-2"><button className="btn-primary" disabled={approving || rejecting} onClick={() => submit('approve')}>Approve</button>
        <button className="btn-secondary" onClick={() => setSelection(null)}>Close</button></div>
      <label className="block text-sm">Rejection reason<textarea className="input mt-1" value={reason} maxLength={500}
        onChange={(event) => setReason(event.target.value)} /></label>
      <button className="btn-secondary" disabled={!reason.trim() || rejecting || approving} onClick={() => submit('reject')}>Reject request</button>
    </div>}
  </section>;
}
