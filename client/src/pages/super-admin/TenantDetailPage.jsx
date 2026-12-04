import { useSavedViewState } from '../../offline/useSavedViewState';
import { useClientPagination } from '../../hooks/usePagination';
import Pagination from '../../components/ui/Pagination';
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  ArrowLeft, Power, Package, ShoppingBag, Users, Check, Shield, Clock
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  useGetStoreDetailQuery, useUpdateSubscriptionMutation,
  useToggleStoreStatusMutation, useUpdateModulesMutation,
  useUpdateLimitsMutation, useGetSupportAccessLogsQuery, useUpdateStorePolicyMutation,
  useCreateSupportGrantMutation, useRevokeSupportGrantMutation,
} from '../../features/superAdmin/superAdminApi';
import { useGetPlansQuery } from '../../features/plans/planApi';
import { formatDate, formatDateTime } from '../../utils/formatters';
import Badge from '../../components/ui/Badge';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { cn } from '../../utils/cn';
import { useAuth } from '../../hooks/useAuth';
import StoreDeletionPanel from './StoreDeletionPanel';
import { shareStoreRoot } from '../../constants/routes';

const ALL_MODULES = ['pos', 'inventory', 'purchases', 'suppliers', 'packing', 'returns', 'daily_closing', 'accounting', 'reports', 'storefront', 'coupons', 'offers'];

const PLAN_VARIANTS = { trial: 'default', basic: 'info', premium: 'gold', enterprise: 'purple' };

export default function TenantDetailPage() {
  const { id } = useParams();
  const [activeTab, setActiveTab] = useSavedViewState('TenantDetailPage:TenantDetailPage:activeTab', 'overview');
  const [accessReason, setAccessReason] = useState('');
  const [grant, setGrant] = useState(null);
  const [writeOperation, setWriteOperation] = useState('');
  const [reauthPassword, setReauthPassword] = useState('');
  const [supportKind, setSupportKind] = useState('products');
  const [supportPage, setSupportPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [supportData, setSupportData] = useState(null);
  const { accessToken } = useAuth();
  useEffect(() => {
    const clearOfflineData = () => setSupportData(null);
    window.addEventListener('offline', clearOfflineData);
    const delay = grant ? Math.max(0, new Date(grant.expiresAt).getTime() - Date.now()) : null;
    const timer = delay == null ? null : window.setTimeout(() => { setGrant(null); setSupportData(null); }, delay);
    return () => { window.removeEventListener('offline', clearOfflineData); if (timer != null) window.clearTimeout(timer); };
  }, [grant]);

  const { data, isLoading } = useGetStoreDetailQuery(id);
  const { data: plansData } = useGetPlansQuery();
  const [updateSub, { isLoading: isUpdatingSub }] = useUpdateSubscriptionMutation();
  const [toggleStatus] = useToggleStoreStatusMutation();
  const [updateModules, { isLoading: isUpdatingModules }] = useUpdateModulesMutation();
  const [updateLimits, { isLoading: isUpdatingLimits }] = useUpdateLimitsMutation();
  const [updatePolicy] = useUpdateStorePolicyMutation();
  const [createGrant] = useCreateSupportGrantMutation();
  const [revokeGrant] = useRevokeSupportGrantMutation();
  const { data: accessLogs, refetch: refetchAccessLogs } = useGetSupportAccessLogsQuery({ id, page: historyPage });

  const store = data?.data?.store;
  const stats = data?.data?.stats;
  const recentAudit = data?.data?.recentAudit ?? [];
  const plans = plansData?.data?.plans ?? [];
  const supportLogs = accessLogs?.data?.logs ?? [];
  const grantHistory = accessLogs?.data?.grantHistory ?? [];
  const auditPaging = useClientPagination(recentAudit, id);
  const supportPaging = useClientPagination([...supportLogs].reverse(), id);

  const [subForm, setSubForm] = useState(null);
  const [limitsForm, setLimitsForm] = useState(null);

  const enabledModules = store?.moduleSettings?.enabledModules || [];

  if (isLoading) return (
    <div className="space-y-4">
      <SkeletonCard lines={3} />
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3">{[0, 1, 2].map((i) => <SkeletonCard key={i} lines={2} />)}</div>
    </div>
  );

  if (!store) return (
    <div className="space-y-4"><div className="p-8 text-center text-slate-400">Store not found or deletion complete.</div>
      <StoreDeletionPanel store={{ _id: id, slug: '(deleted)' }} /></div>
  );

  const expired = store.subscription?.expiresAt && new Date(store.subscription.expiresAt) < new Date();

  const handleToggle = async () => {
    try { await toggleStatus(id).unwrap(); toast.success('Status toggled'); } catch { toast.error('Failed'); }
  };

  const handleSubSave = async () => {
    if (!subForm) return;
    try {
      await updateSub({ id, ...subForm }).unwrap();
      toast.success('Subscription updated');
      setSubForm(null);
    } catch (err) { toast.error(err?.data?.message || 'Failed'); }
  };

  const handleToggleModule = async (mod) => {
    const newMods = enabledModules.includes(mod) ? enabledModules.filter((m) => m !== mod) : [...enabledModules, mod];
    try { await updateModules({ id, enabledModules: newMods }).unwrap(); toast.success('Modules updated'); } catch { toast.error('Failed'); }
  };

  const handleLimitsSave = async () => {
    if (!limitsForm) return;
    try {
      await updateLimits({ id, ...Object.fromEntries(Object.entries(limitsForm).map(([k, v]) => [k, Number(v)])) }).unwrap();
      toast.success('Limits updated');
      setLimitsForm(null);
    } catch { toast.error('Failed'); }
  };

  const enterSupport = async () => {
    try {
      const response = await createGrant({ id, reason: accessReason,
        operations: writeOperation ? [writeOperation] : [], ...(writeOperation ? { password: reauthPassword } : {}) }).unwrap();
      setGrant(response.data.grant);
      setReauthPassword('');
      setSupportData(null);
      toast.success('Support mode active');
    } catch (error) { toast.error(error?.data?.message || 'Unable to enter support mode'); }
  };

  const exitSupport = async () => {
    if (grant) {
      try { await revokeGrant({ id, grantId: grant._id }).unwrap(); }
      catch (error) { toast.error(error?.data?.message || 'Unable to revoke grant'); return; }
    }
    setGrant(null);
    setSupportData(null);
    toast.success('Support mode ended');
  };

  const loadSupportData = async (kind = supportKind, page = supportPage) => {
    if (!grant || !accessToken || navigator.onLine === false) return toast.error('Online support session required');
    try {
      const url = `${import.meta.env.VITE_API_URL || '/api/v1'}/super-admin/stores/${id}/support-grants/${grant._id}/data?kind=${kind}&page=${page}&limit=10`;
      const response = await fetch(url, { headers: { authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
      if (!response.ok) throw new Error('Support grant expired or data unavailable');
      setSupportData(await response.json());
      setSupportKind(kind);
      setSupportPage(page);
      refetchAccessLogs();
    } catch (error) { setSupportData(null); toast.error(error.message); }
  };

  const TABS = ['overview', 'subscription', 'modules', 'limits', 'audit', 'support'];

  return (
    <div className="min-w-0 space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/super-admin/stores" aria-label="Back to stores" className="workspace-row-action shrink-0 hover:bg-navy-700 text-slate-400 hover:text-slate-100 transition-colors">
          <ArrowLeft size={18} />
        </Link>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="w-10 h-10 shrink-0 bg-gradient-gold rounded-xl flex items-center justify-center">
            <span className="text-navy-950 font-bold">{store.name[0]}</span>
          </div>
          <div className="min-w-0 break-words">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words text-2xl font-bold tracking-tight text-slate-50 sm:text-[28px]">{store.name}</h1>
              <Badge status={store.isActive ? 'active' : 'inactive'} dot>{store.isActive ? 'Active' : 'Inactive'}</Badge>
              {expired && <Badge variant="danger">Expired</Badge>}
            </div>
            <p className="break-words text-sm text-slate-400">/{store.slug} · {store.ownerId?.phone}</p>
            <a className="block break-all text-xs text-purple-300 hover:text-purple-200" href={shareStoreRoot(store.slug)} target="_blank" rel="noreferrer">Public URL: {window.location.origin}{shareStoreRoot(store.slug)}</a>
          </div>
        </div>
        <div className="w-full sm:ml-auto sm:w-auto">
          <button type="button" onClick={handleToggle} className={cn('w-full sm:w-auto', store.isActive ? 'btn-danger' : 'btn-primary')}>
            <Power size={14} /> {store.isActive ? 'Deactivate' : 'Activate'}
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3 sm:gap-4">
        {[
          { label: 'Products', value: stats?.productCount ?? '—', icon: Package, color: 'text-blue-400 bg-blue-500/10' },
          { label: 'Orders', value: stats?.orderCount ?? '—', icon: ShoppingBag, color: 'text-gold-400 bg-gold-500/10' },
          { label: 'Staff', value: stats?.userCount ?? '—', icon: Users, color: 'text-purple-400 bg-purple-500/10' },
        ].map((s) => (
          <div key={s.label} className="kpi-card p-3 sm:p-5">
            <div className={cn('p-2.5 rounded-xl w-fit', s.color)}><s.icon size={18} /></div>
            <p className="text-2xl font-bold text-slate-100 mt-2">{s.value}</p>
            <p className="text-sm text-slate-400">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div aria-label="Store management sections" className="flex gap-1 overflow-x-auto rounded-2xl border border-navy-700 bg-navy-800 p-1 scrollbar-hide">
        {TABS.map((t) => (
          <button key={t} type="button" aria-pressed={activeTab === t} onClick={() => setActiveTab(t)}
            className={cn('min-h-11 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-medium capitalize transition-all', activeTab === t ? 'border border-purple-500/20 bg-purple-500/20 text-purple-300' : 'text-slate-400 hover:text-slate-200')}>
            {t}
          </button>
        ))}
      </div>

      {/* Overview */}
      {activeTab === 'overview' && (
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="card p-5 space-y-3">
            <h3 className="font-semibold text-slate-200">Store Info</h3>
            {[
              ['Owner', store.ownerId?.name],
              ['Phone', store.ownerId?.phone],
              ['Email', store.ownerId?.email || '—'],
              ['City', store.address?.city || '—'],
              ['Created', formatDate(store.createdAt)],
            ].map(([k, v]) => (
              <div key={k} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 py-2 text-sm border-b border-navy-700/40 last:border-0">
                <span className="text-slate-400">{k}</span>
                <span className="min-w-0 break-all font-medium text-slate-200">{v}</span>
              </div>
            ))}
          </div>

          <div className="card p-5 space-y-3">
            <h3 className="font-semibold text-slate-200">Independent store controls</h3>
            <p className="text-sm text-slate-400">Status: {store.administrativeStatus || 'active'}. Archived stores remain in the organization quota.</p>
            <button className="btn-secondary" onClick={async () => {
              const administrativeStatus = store.administrativeStatus === 'archived' ? 'active' : 'archived';
              try { await updatePolicy({ id, administrativeStatus }).unwrap();
                toast.success(administrativeStatus === 'archived' ? 'Store archived' : 'Store restored'); }
              catch (error) { toast.error(error?.data?.message || 'Unable to change store status'); }
            }}>{store.administrativeStatus === 'archived' ? 'Restore store' : 'Archive store'}</button>
            {[
              ['Public storefront', 'publicStorefrontEnabled'],
              ['Online ordering', 'onlineOrderingEnabled'],
            ].map(([label, key]) => <label key={key} className="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" checked={store[key] !== false} onChange={async (event) => {
                try { await updatePolicy({ id, [key]: event.target.checked }).unwrap(); toast.success(`${label} updated`); }
                catch (error) { toast.error(error?.data?.message || 'Unable to update store'); }
              }} /> {label}
            </label>)}
            <p className="text-xs text-slate-500">These switches affect this store only.</p>
          </div>

          <div className="card p-5 space-y-3">
            <h3 className="font-semibold text-slate-200">Recent Activity</h3>
            {recentAudit.length === 0 ? <p className="text-slate-500 text-sm">No activity yet</p> : (
              <div className="space-y-2">
                {recentAudit.slice(0, 7).map((log) => (
                  <div key={log._id} className="flex items-start gap-2.5">
                    <div className="w-1.5 h-1.5 bg-purple-400 rounded-full mt-2 shrink-0" />
                    <div>
                      <p className="text-xs text-slate-300">{log.description || log.action}</p>
                      <p className="text-[10px] text-slate-600">{formatDateTime(log.createdAt)} · {log.performedBy?.name || 'System'}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Subscription */}
      {activeTab === 'subscription' && (
        <div className="card p-5 space-y-5">
          <h3 className="font-semibold text-slate-200">Subscription Settings</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="label">Current Plan</label>
              <Badge variant={PLAN_VARIANTS[store.subscription?.plan] || 'default'} className="text-sm py-1 px-3">
                {store.subscription?.plan || 'trial'}
              </Badge>
            </div>
            <div>
              <label className="label">Expires</label>
              <p className={cn('text-sm font-medium', expired ? 'text-red-400' : 'text-slate-200')}>
                {store.subscription?.expiresAt ? formatDate(store.subscription.expiresAt) : '—'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="label">Change Plan</label>
              <select className="input" value={subForm?.plan ?? store.subscription?.plan ?? 'trial'} onChange={(e) => setSubForm((f) => ({ ...(f || {}), plan: e.target.value }))}>
                {[...new Set([...plans.map((plan) => plan.name), 'trial', 'basic', 'premium', 'enterprise',
                  'monthly', 'yearly', 'custom', 'temporary_free', 'lifetime_free'])].map((plan) =>
                  <option key={plan} value={plan}>{plans.find((p) => p.name === plan)?.displayName || plan.replaceAll('_', ' ')}</option>)}
              </select>
            </div>
            <div>
              <label className="label">New Expiry Date</label>
              <input className="input" type="date" value={subForm?.expiresAt ?? (store.subscription?.expiresAt ? store.subscription.expiresAt.slice(0, 10) : '')} onChange={(e) => setSubForm((f) => ({ ...(f || {}), expiresAt: e.target.value }))} />
            </div>
          </div>

          <div><label className="label">Price (INR)</label><input className="input" type="number" min="0" step="0.01" value={subForm?.price ?? store.subscription?.price ?? ''} onChange={(event) => setSubForm((form) => ({ ...(form || {}), price: event.target.value === '' ? null : Number(event.target.value) }))} /></div>

          <div>
            <label className="label">Payment Reference</label>
            <input className="input" placeholder="e.g. TXN1234567890" value={subForm?.paymentRef ?? store.subscription?.paymentRef ?? ''} onChange={(e) => setSubForm((f) => ({ ...(f || {}), paymentRef: e.target.value }))} />
          </div>

          <button className="btn-primary" onClick={handleSubSave} disabled={isUpdatingSub || !subForm}>
            {isUpdatingSub ? 'Saving...' : 'Update Subscription'}
          </button>

          {/* Upgrade guide */}
          <div className="p-4 bg-navy-900/60 rounded-xl border border-navy-700 space-y-2">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Manual Payment Flow</p>
            <ol className="text-xs text-slate-400 space-y-1 list-decimal list-inside">
              <li>Customer contacts us via WhatsApp / phone</li>
              <li>Collect payment via UPI / bank transfer</li>
              <li>Update plan + expiry above and save</li>
              <li>Enter transaction ID in Payment Reference</li>
            </ol>
          </div>
        </div>
      )}

      {/* Modules */}
      {activeTab === 'modules' && (
        <div className="card p-5 space-y-4">
          <h3 className="font-semibold text-slate-200">Module Access</h3>
          <p className="text-xs text-slate-500">Toggle modules on/off for this store. Changes take effect immediately.</p>
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
            {ALL_MODULES.map((mod) => {
              const enabled = enabledModules.includes(mod);
              return (
                <button key={mod} type="button" onClick={() => handleToggleModule(mod)} disabled={isUpdatingModules}
                  className={cn('flex items-center justify-between p-3 rounded-xl border text-sm font-medium transition-all', enabled ? 'bg-purple-500/10 border-purple-500/30 text-purple-300' : 'bg-navy-700/40 border-navy-600 text-slate-500 hover:border-navy-500')}>
                  <span className="capitalize">{mod.replace('_', ' ')}</span>
                  <div className={cn('w-5 h-5 rounded-full flex items-center justify-center border text-xs', enabled ? 'bg-purple-500 border-purple-400' : 'border-navy-500')}>
                    {enabled && <Check size={10} className="text-white" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Limits */}
      {activeTab === 'limits' && (
        <div className="card p-5 space-y-4">
          <h3 className="font-semibold text-slate-200">Usage Limits</h3>
          <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 sm:grid-cols-3">
            {[
              { key: 'maxProducts', label: 'Max Products', current: store.limits?.maxProducts },
              { key: 'maxOrdersPerMonth', label: 'Orders/Month', current: store.limits?.maxOrdersPerMonth },
              { key: 'maxStaff', label: 'Max Staff', current: store.limits?.maxStaff },
              { key: 'maxCustomers', label: 'Max Customers', current: store.limits?.maxCustomers },
            ].map(({ key, label, current }) => (
              <div key={key}>
                <label className="label">{label}</label>
                <input className="input" type="number" min="0"
                  value={limitsForm?.[key] ?? current ?? 0}
                  onChange={(e) => setLimitsForm((f) => ({ ...(f || store.limits || {}), [key]: e.target.value }))} />
              </div>
            ))}
          </div>
          <button className="btn-primary" onClick={handleLimitsSave} disabled={isUpdatingLimits || !limitsForm}>
            {isUpdatingLimits ? 'Saving...' : 'Update Limits'}
          </button>
        </div>
      )}

      {/* Audit */}
      {activeTab === 'audit' && (
        <div className="card overflow-hidden p-0">
          <div className="px-5 py-4 border-b border-navy-700/60 flex items-center gap-2">
            <Clock size={16} className="text-purple-400" />
            <h3 className="font-semibold text-slate-200">Activity Log</h3>
          </div>
          <div className="divide-y divide-navy-700/30">
            {recentAudit.length === 0 ? (
              <div className="py-12 text-center text-slate-500 text-sm">No audit logs yet</div>
            ) : (
              auditPaging.items.map((log) => (
                <div key={log._id} className="flex min-w-0 flex-wrap items-start gap-3 px-4 py-3.5 sm:flex-nowrap sm:px-5">
                  <div className="w-8 h-8 rounded-full bg-navy-700 flex items-center justify-center shrink-0">
                    <Shield size={14} className="text-purple-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-slate-200">{log.description || log.action}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{log.performedBy?.name} ({log.performedBy?.role}) · {formatDateTime(log.createdAt)}</p>
                  </div>
                  <span className="max-w-full break-all rounded border border-navy-600 bg-navy-700 px-2 py-0.5 font-mono text-[10px] text-slate-400">{log.action}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Support */}
      {activeTab === 'support' && (
        <div className="space-y-4">
          <div className="card p-5 space-y-3">
            <h3 className="font-semibold text-slate-200">Exact-store support mode</h3>
            <p className="text-xs text-slate-500">Read-only by default. Grant expires in 15 minutes; a specific write operation expires in 5 minutes and requires your password.</p>
            {grant ? <div className="space-y-3 rounded-xl border border-purple-500/40 bg-purple-500/10 p-4" role="status">
              <p className="text-purple-200 font-semibold">Support mode · {store.name} · {grant.operations?.join(', ') || 'Read-only'}</p>
              <p className="text-xs text-slate-400">Reason: {grant.reason} · Expires: {formatDateTime(grant.expiresAt)}</p>
              <button className="btn-danger" onClick={exitSupport}>Exit support mode and revoke grant</button>
              <div className="flex flex-wrap gap-2"><button className="btn-secondary" onClick={() => loadSupportData('products', 1)}>View products</button>
                <button className="btn-secondary" onClick={() => loadSupportData('orders', 1)}>View orders</button></div>
              {supportData && <div className="space-y-2">{supportData.data.map((record) => <div key={record._id} className="border-b border-navy-700 py-2 text-sm text-slate-200">
                {supportKind === 'products' ? `${record.name} · ${record.sku || 'No SKU'} · ₹${record.price}` : `${record.orderNumber || record._id} · ${record.status} · ₹${record.total ?? '—'}`}
              </div>)}<Pagination meta={supportData.meta} page={supportPage} onPageChange={(page) => loadSupportData(supportKind, page)} label={supportKind} /></div>}
            </div> : <div className="space-y-3">
              <input className="input" placeholder="Required support reason" value={accessReason} onChange={(event) => setAccessReason(event.target.value)} />
              <select className="input" aria-label="Support write operation" value={writeOperation} onChange={(event) => setWriteOperation(event.target.value)}>
                <option value="">Read-only</option><option value="products.create">Create product</option>
                <option value="products.edit">Edit product</option><option value="categories.manage">Edit category</option>
                <option value="settings.manage">Edit store settings</option>
              </select>
              {writeOperation && <input className="input" type="password" autoComplete="current-password" placeholder="Reenter your password" value={reauthPassword} onChange={(event) => setReauthPassword(event.target.value)} />}
              <button className="btn-primary" disabled={!accessReason.trim() || (writeOperation && !reauthPassword)} onClick={enterSupport}>Enter support mode</button>
            </div>}
          </div>

          <div className="card overflow-hidden p-0">
            <div className="px-5 py-4 border-b border-navy-700/60">
              <h3 className="font-semibold text-slate-200">Grant and access history</h3>
            </div>
            {grantHistory.map((entry) => <div key={entry._id} className="border-b border-navy-700 px-5 py-3 text-sm">
              <p className="text-slate-200">{entry.description}</p>
              <p className="text-xs text-slate-500">{entry.performedBy?.name} · {formatDateTime(entry.createdAt)}</p>
            </div>)}
            <Pagination meta={accessLogs?.data?.meta} page={historyPage} onPageChange={setHistoryPage} label="support events" />
            {supportLogs.length === 0 ? (
              <div className="py-4 px-5 text-slate-500 text-sm">No legacy support entries</div>
            ) : (
              <div className="divide-y divide-navy-700/30">
                {supportPaging.items.map((log, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:flex-nowrap sm:px-5">
                    <div className="w-8 h-8 rounded-full bg-purple-500/10 flex items-center justify-center">
                      <Shield size={14} className="text-purple-400" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-slate-200">{log.adminName}</p>
                      <p className="text-xs text-slate-500">{log.reason}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-slate-400">{formatDateTime(log.accessedAt)}</p>
                      {log.ip && <p className="text-[10px] text-slate-600">{log.ip}</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {activeTab === 'audit' && <Pagination meta={auditPaging.meta} page={auditPaging.page} onPageChange={auditPaging.setPage} label="audit logs" />}
      {activeTab === 'support' && <Pagination meta={supportPaging.meta} page={supportPaging.page} onPageChange={supportPaging.setPage} label="support logs" />}
      {store.administrativeStatus === 'archived' && <StoreDeletionPanel store={store} />}
    </div>
  );
}
