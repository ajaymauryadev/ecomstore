export default function CustomerBillQueue({ bills = [], activeBillId, hasLocalCart, loading, error, busy, onSelect, onNew, onQuick, onRetry }) {
  const anonymous = (bill) => `Quick Sale · ${String(bill._id).slice(-6).toUpperCase()}`;
  const nameCounts = bills.reduce((counts, bill) => {
    const name = bill.displayName?.trim().toLocaleLowerCase();
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
    return counts;
  }, new Map());
  const billLabel = (bill) => bill.displayName ?
    `${bill.displayName}${nameCounts.get(bill.displayName.trim().toLocaleLowerCase()) > 1 ? ` · ${String(bill._id).slice(-6).toUpperCase()}` : ''}` : anonymous(bill);
  return <section className="pos-bill-queue" aria-label="Customer bills">
    <div className="pos-bill-queue-heading"><strong>Customer bills · {bills.filter((bill) => bill.status === 'held').length} held</strong>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onQuick}>+ Quick Sale</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onNew}>+ New bill</button></div>
    {error && <p role="alert">Could not load saved bills. <button type="button" className="workspace-link" onClick={onRetry}>Try again</button></p>}
    <div className="pos-bill-queue-list" role="group" aria-label="Open and held bills">
      {hasLocalCart && !activeBillId && <span className="pos-bill-tab pos-bill-tab-active">Quick Sale · current <small>Unsaved draft</small></span>}
      {bills.map((bill) => <button type="button" key={bill._id} className={`pos-bill-tab${String(activeBillId) === String(bill._id) ? ' pos-bill-tab-active' : ''}`}
        aria-pressed={String(activeBillId) === String(bill._id)} disabled={busy} onClick={() => onSelect(bill)}>
        <span>{billLabel(bill)}</span><small>{bill.lines?.length || 0} {bill.lines?.length === 1 ? 'item' : 'items'} · {String(activeBillId) === String(bill._id) ? 'Active' : bill.status}</small>
      </button>)}
      {!bills.length && !hasLocalCart && <span className="pos-bill-queue-empty">{loading ? 'Loading saved bills…' : 'No saved bills. Start a Quick Sale or create a named bill.'}</span>}
    </div>
  </section>;
}
