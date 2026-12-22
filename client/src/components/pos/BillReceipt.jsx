import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Printer, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import Modal from '../ui/Modal';
import { resolveStoreTimeZone } from '../../utils/accounting';
import receiptStyles from './receipt.css?raw';
import './receipt.css';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { posMessage } from '../../features/pos/posMessages';
import { downloadReceiptPdf } from './receiptPdf';

const moneyFormatter = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (value) => moneyFormatter.format(Number(value) || 0);
const paymentLabels = { counter: 'Cash', upi_id: 'UPI', credit: 'Udhar/Credit' };
const statusLabels = { paid: 'Paid', pending: 'Payment pending', partial: 'Partially paid', refunded: 'Refunded', partially_refunded: 'Partially refunded', failed: 'Payment failed' };

export function ReceiptContent({ order, store, paper = 'a4', language = 'en' }) {
  const t = (key) => posMessage(language, key);
  const pricing = order.pricing ?? {};
  const customer = order.customerInfo ?? {};
  const timeZone = resolveStoreTimeZone(store?.settings?.timezone);
  const date = order.createdAt ? new Date(order.createdAt) : null;
  const validDate = date && !Number.isNaN(date.getTime());
  const dateText = validDate ? date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone }) : 'Date unavailable';
  const timeText = validDate ? date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone }) : '';
  const address = store?.address;
  const addressText = address && [address.street, address.city, address.state, address.pincode].filter(Boolean).join(', ');
  const credit = order.paymentMethod === 'credit' || order.udharAmount > 0;
  const checkoutReceived = (order.checkoutPayments ?? []).reduce((sum, payment) => sum + Math.round((Number(payment.amount) || 0) * 100), 0) / 100;
  const closed = ['cancelled', 'rejected'].includes(order.status) || order.paymentStatus === 'refunded';
  const unpaidAtCheckout = Math.max(0, Math.round((Number(pricing.grandTotal) || 0) * 100) - Math.round(checkoutReceived * 100)) / 100;
  const fallbackPending = order.paymentStatus === 'paid' ? 0 : order.udharAmount
    ?? (credit || ['pending', 'partial'].includes(order.paymentStatus) ? unpaidAtCheckout : 0);
  const pendingAmount = closed ? 0 : Math.max(0, Number(order.paymentSummary?.pending ?? order.settlement?.pending
    ?? fallbackPending) || 0);
  const paymentPending = pendingAmount > 0;
  const status = paymentPending ? t('receiptPending') : t(`receiptStatus_${order.paymentStatus}`) || statusLabels[order.paymentStatus] || t('receiptRecorded');
  return <article className="bill-receipt" data-paper={paper} aria-label="Sales receipt" lang={language === 'hi' ? 'hi' : 'en'}>
    <header className="bill-header">
      <div><h2>{store?.name || 'Smart Kirana'}</h2>
        {(addressText || store?.contact?.phone || store?.taxSettings?.gstNumber) && <div className="bill-store-details">
          {addressText && <p>{addressText}</p>}
          {store?.contact?.phone && <p>{t('receiptPhone')}: {store.contact.phone}</p>}
          {store?.taxSettings?.gstNumber && <p>GSTIN: {store.taxSettings.gstNumber}</p>}
        </div>}
      </div>
      <div className="bill-document-label"><strong>{t('receiptTitle')}</strong><span className={`bill-status${paymentPending ? ' is-credit' : ''}`}>{status}</span></div>
    </header>
    {paymentPending && <section className="bill-pending" aria-label="Payment pending">
      <div><strong className="bill-pending-title">PAYMENT PENDING / <span lang="hi">{credit ? 'उधार बाकी' : 'भुगतान बाकी'}</span></strong>
        <p>{credit ? t('receiptCreditNote') : t('receiptPayNote')}</p>
      </div>
      <div className="bill-pending-amount"><span>{t('receiptDue')}</span><strong>{money(pendingAmount)}</strong></div>
    </section>}
    <section className="bill-meta">
      <div><span className="bill-caption">{t('customer')}</span><strong>{customer.name || t('receiptWalkIn')}</strong>
        {customer.phone && <p>{customer.phone}</p>}
        <p>{t('payment')}: {order.settlement?.pending > 0 && !order.udharCustomerId
          ? t('receiptCounterPending') : paymentLabels[order.paymentMethod] || order.paymentMethod || t('receiptUnspecified')}</p>
      </div>
      <div className="bill-reference"><span className="bill-caption">{t('receiptDetails')}</span><strong>{t('receiptBillNumber')}: {order.orderNumber || t('receiptPendingShort')}</strong>
        <p>{dateText}{timeText && ` · ${timeText}`}</p>
      </div>
    </section>
    <table className="bill-table">
      <thead><tr><th scope="col">{t('receiptItem')}</th><th scope="col" className="bill-numeric">{t('receiptQty')}</th><th scope="col" className="bill-numeric">{t('receiptRate')}</th><th scope="col" className="bill-numeric">{t('receiptAmount')}</th></tr></thead>
      <tbody>{(order.items ?? []).map((item, index) => <tr key={item._id || `${item.variantId || item.productId}-${index}`}>
        <td><span className="bill-item-name">{item.name}</span>{item.variantName && <span className="bill-item-variant">{item.variantName}</span>}</td>
        <td className="bill-numeric">{item.quantityBasis?.dimension === 'mass' ? `${item.quantity / 1000} g`
          : item.quantityBasis?.dimension === 'volume' ? `${item.quantity} mL` : item.quantity}</td>
        <td className="bill-numeric">{money(item.price)}{item.quantityBasis?.dimension === 'mass' ? '/kg'
          : item.quantityBasis?.dimension === 'volume' ? '/L' : ''}</td><td className="bill-numeric">{money(item.total)}</td>
      </tr>)}</tbody>
    </table>
    <div className="bill-ending">
    <section className="bill-totals" aria-label="Bill totals">
      <div className="bill-total-line"><span>{t('receiptSubtotal')}</span><span>{money(pricing.subtotal)}</span></div>
      {pricing.couponDiscount > 0 && <div className="bill-total-line"><span>{t('receiptDiscount')}</span><span>-{money(pricing.couponDiscount)}</span></div>}
      {pricing.tax > 0 && <div className="bill-total-line"><span>{t('receiptTax')}</span><span>{money(pricing.tax)}</span></div>}
      {pricing.deliveryCharge > 0 && <div className="bill-total-line"><span>{t('receiptDelivery')}</span><span>{money(pricing.deliveryCharge)}</span></div>}
      <div className="bill-total-line bill-grand-total"><span>{t('total')}</span><span>{money(pricing.grandTotal)}</span></div>
      {order.checkoutPayments?.map((payment, index) => <div key={index} className="bill-total-line"><span>{payment.method === 'cash' ? t('receiptCashReceived') : t('receiptUpiReceived')}</span><span>{money(payment.amount)}</span></div>)}
      {order.udharAmount > 0 && <div className="bill-total-line"><strong>{t('receiptAddedCredit')}</strong><strong>{money(order.udharAmount)}</strong></div>}
      {order.paymentSummary?.collected > 0 && <div className="bill-total-line"><span>Payments after purchase</span><span>{money(order.paymentSummary.collected)}</span></div>}
      {paymentPending && <div className="bill-total-line bill-pending-total"><strong>{credit ? t('receiptCreditDue') : t('receiptDue')}</strong><strong>{money(pendingAmount)}</strong></div>}
    </section>
    {credit && paymentPending && <p className="bill-payment-note">Payment is still pending for the amount shown above. Please clear this Udhar balance. Refer to the account ledger for the current balance.</p>}
    <footer className="bill-footer"><strong>{t('receiptThanks')}</strong><p>{t('receiptKeep')}</p></footer>
    </div>
  </article>;
}

export default function BillReceipt({ order, store, onClose, onNewSale, autoDownloadPdf = false }) {
  const { user } = useAuth();
  const language = user?.uiPreferences?.language || 'en';
  const t = (key) => posMessage(language, key);
  const billRef = useRef(null);
  const [paper, setPaper] = useState('a4');
  const [downloading, setDownloading] = useState(false);
  const requestedPdf = useRef(null);
  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try { await downloadReceiptPdf(billRef.current?.firstElementChild, order.orderNumber, paper); }
    catch { toast.error('PDF could not be saved. Try the print option.'); }
    finally { setDownloading(false); }
  };
  useEffect(() => {
    if (!autoDownloadPdf || requestedPdf.current === order._id) return;
    requestedPdf.current = order._id;
    // Receipt is rendered from the saved order; PDF capture runs after it is in the DOM.
    let started = false;
    const timer = window.setTimeout(() => { started = true; handleDownload(); }, 0);
    return () => {
      window.clearTimeout(timer);
      // React StrictMode can clean up a scheduled effect before its timer fires.
      if (!started && requestedPdf.current === order._id) requestedPdf.current = null;
    };
  // One request per confirmed order, while the receipt is mounted.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoDownloadPdf, order._id]);
  const handlePrint = () => {
    const content = billRef.current?.innerHTML;
    if (!content) return;
    const win = window.open('', '_blank', 'width=960,height=760');
    if (!win) return toast.error('Allow pop-ups in your browser to print the bill.');
    // All receipt values have already been escaped by React. The print window
    // gets the same scoped CSS as the preview, independently of Tailwind.
    const title = String(order.orderNumber || 'Sales receipt').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    const page = paper === 'thermal' ? 'size: 80mm 240mm; margin: 4mm;' : 'size: A4; margin: 14mm;';
    win.document.write(`<!doctype html><html lang="${language === 'hi' ? 'hi' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${receiptStyles}\n@page { ${page} }</style></head><body>${content}</body></html>`);
    win.document.close();
    Promise.resolve(win.document.fonts?.ready).then(() => {
      if (win.closed) return;
      win.requestAnimationFrame(() => { if (!win.closed) { win.focus(); win.print(); } });
    });
  };
  return <Modal isOpen onClose={onClose} title={t('receiptGenerated')} size="2xl" className="receipt-dialog">
    <div className="receipt-success"><CheckCircle2 size={20} aria-hidden="true" /><div><strong>{t('receiptSaved')}</strong><p>{t('receiptRecordedMessage')}</p></div></div>
    <div className="receipt-toolbar"><label htmlFor="bill-paper-size">Paper size</label><select id="bill-paper-size" className="input" value={paper} onChange={(e) => setPaper(e.target.value)}><option value="a4">A4 invoice</option><option value="thermal">80mm receipt</option></select></div>
    <div ref={billRef} className="receipt-paper"><ReceiptContent order={order} store={store} paper={paper} language={language} /></div>
    <p className="receipt-print-hint">Download a PDF directly, or use the print window for a printer.</p>
    {order.saleType === 'parcha' && <p className="text-sm mb-3">Packing pending. <Link className="workspace-link" to={user?.role === 'store_owner' ? '/store/packing/work' : '/staff/orders'}>Open Pack Orders</Link></p>}
    <div className="receipt-actions"><button type="button" onClick={handleDownload} disabled={downloading} className="btn-secondary"><Download size={16} /> {downloading ? 'Saving PDF…' : 'Download PDF'}</button><button type="button" onClick={handlePrint} className="btn-secondary"><Printer size={16} /> {t('receiptPrint')}</button><button type="button" onClick={onNewSale} className="btn-primary"><RotateCcw size={16} /> {t('receiptNewSale')}</button></div>
  </Modal>;
}
