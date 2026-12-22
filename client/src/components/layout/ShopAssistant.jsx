import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { hasPermission, PERMISSIONS } from '../../constants/permissions';
import { useResolveShopCommandMutation } from '../../features/pos/posApi';
import { ROUTES, ownerStorePath } from '../../constants/routes';
import VoicePOSPanel from '../pos/VoicePOSPanel';
import ReceivePaymentModal from '../orders/ReceivePaymentModal';

export default function ShopAssistant() {
  const { user, store } = useAuth();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [paymentCustomer, setPaymentCustomer] = useState(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [resolve, { isLoading }] = useResolveShopCommandMutation();
  const path = (route) => location.pathname.startsWith('/owner/') && store?.slug
    ? ownerStorePath(store.slug, route.slice('/store/'.length)) : route;
  const run = async (command) => {
    setError(''); setResult(null);
    try { setResult((await resolve({ text: command }).unwrap()).data); }
    catch (failure) { setError(failure?.data?.message || 'Could not check records. Use the manual page.'); }
  };
  const canRead = [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.PRODUCTS_VIEW, PERMISSIONS.PURCHASES_VIEW,
    PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW]
    .some((permission) => hasPermission(user, permission));
  if (!store?._id || !canRead) return null;
  return <>
    <button type="button" className="btn-secondary text-xs" aria-expanded={open} onClick={() => { setOpen(!open); setResult(null); }}>
      Shop assistant
    </button>
    {open && <section className="fixed bottom-4 right-4 z-50 w-[min(24rem,calc(100vw-2rem))] max-h-[75vh] overflow-auto rounded-xl border border-navy-600 bg-navy-900 p-4 shadow-xl" aria-label="Shop assistant">
      <div className="flex justify-between gap-2"><h2 className="font-semibold">Shop assistant</h2><button type="button" onClick={() => setOpen(false)}>Close</button></div>
      <p className="text-xs text-slate-400 mt-2">Check live records or prepare a change. Payments and expenses need your confirmation.</p>
      <form className="mt-3 flex gap-2" onSubmit={(event) => { event.preventDefault(); run(text); }}>
        <input className="input min-w-0 flex-1" aria-label="Shop command" value={text} onChange={(event) => setText(event.target.value)} maxLength={240} placeholder="Chini ka bhaav" />
        <button className="btn-primary" disabled={isLoading || !text.trim()} type="submit">Ask</button>
      </form>
      {hasPermission(user, PERMISSIONS.POS_ACCESS) && <div className="mt-2"><VoicePOSPanel consentKey={`pos-voice-consent:${store._id}:${user._id}`}
        scopeKey={`${store._id}:global`} onPrepare={async () => ({ storeId: store._id })}
        onTranscript={async (spoken, context) => {
          if (context.storeId !== store._id) return;
          setText(spoken); await run(spoken);
        }} /></div>}
      {error && <p role="alert" className="text-red-400 text-sm mt-2">{error}</p>}
      {result && <div className="mt-3 space-y-2 text-sm" aria-live="polite">
        <p>{result.message}</p>
        {result.type === 'lookup' && result.variants?.map((row) => <p key={row.variantId} className="rounded border border-navy-700 p-2">
          {row.product} · {row.variant}: {row.price?.retailPrice != null ? `₹${row.price.retailPrice}` :
            `₹${(row.price.rateMinor / 100).toFixed(2)} per ${row.price.basisQuantityBase} ${row.baseUnit}`} · stock {row.stock} {row.baseUnit}
        </p>)}
        {result.intent === 'pending_orders' && <p>Pending orders: {result.count}</p>}
        {result.intent === 'bill' && result.bill && <p>{result.bill.displayName} · {result.bill.status} · {result.bill.lines?.length || 0} lines. Open the bill in POS for the current quote.</p>}
        {result.intent === 'repayment' && <>
          {result.customer && <p>{result.customer.name} {result.customer.phone || ''} · due ₹{result.customer.balance} · received ₹{result.amount}</p>}
          {result.candidates?.map((customer) => <button type="button" key={customer._id} className="btn-secondary block w-full text-left" onClick={() => setResult({ ...result, type: 'draft', customer })}>
            {customer.name} · {customer.phone || 'No phone'} · due ₹{customer.balance}
          </button>)}
          {result.customer && hasPermission(user, PERMISSIONS.ACCOUNTING_MANAGE) && <button type="button" className="btn-primary" onClick={() => { setPaymentAmount(String(result.amount)); setPaymentCustomer(result.customer); }}>Review repayment</button>}
        </>}
        {result.intent === 'expense' && hasPermission(user, PERMISSIONS.ACCOUNTING_MANAGE) && <Link className="btn-primary inline-block" to={path(`${ROUTES.STORE.EXPENSES}?new=1&category=${result.category}&amount=${result.amount}`)} onClick={() => setOpen(false)}>Review expense form</Link>}
        {result.intent === 'purchase' && hasPermission(user, PERMISSIONS.PURCHASES_MANAGE) && <Link className="btn-primary inline-block" to={path(`${ROUTES.STORE.PURCHASE_NEW}?product=${encodeURIComponent(result.product)}&qty=${result.quantity}&unit=${encodeURIComponent(result.unit)}`)} onClick={() => setOpen(false)}>Review purchase form</Link>}
      </div>}
    </section>}
    {paymentCustomer && <ReceivePaymentModal customer={paymentCustomer} initialAmount={paymentAmount} onClose={() => setPaymentCustomer(null)} />}
  </>;
}
