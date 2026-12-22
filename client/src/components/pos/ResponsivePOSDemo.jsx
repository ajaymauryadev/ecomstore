import { useMemo, useRef, useState } from 'react';
import { Barcode, ChevronRight, Clock3, Mic, Package, Search, ShoppingCart, Trash2, Undo2, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import Modal from '../ui/Modal';
import { demoCustomers, demoProducts, demoVoiceOrder, quoteDemo, rupees } from './responsivePOSMock';
import './responsivePOSDemo.css';

const copy = {
  en: { sell: 'Sell', choose: 'Tap to sell', voice: 'Voice Sell', voiceHint: '₹5 Jeera, ₹10 Haldi, 600g Sugar', popular: 'Frequently sold', loose: 'Loose products', pack: 'Packaged products', all: 'All products', other: 'Other amount / weight', bill: 'Customer bill', empty: 'Tap a product to start a bill.', pay: 'Collect payment', held: 'Held bills', hold: 'Hold bill', undo: 'Undo', ready: 'Ready', amount: 'Amount', weight: 'Weight', confirm: 'Add to bill', cancel: 'Cancel', search: 'Search products', scan: 'Barcode scanner demo', received: 'Amount received', exact: 'Exact amount', change: 'Change', complete: 'Complete sale', customer: 'Select customer', cash: 'Cash', upi: 'UPI', credit: 'Udhar', resume: 'Resume', clear: 'Clear bill', total: 'Total', items: 'items', simulated: 'Design preview · synthetic products · no real sale', live: 'Open live POS', listening: 'Listening to a simulated order', processing: 'Processing sample order', failed: 'Voice unavailable. Tap products to sell.', success: 'Sample sale complete. Ready for the next customer.', permission: 'Microphone permission denied in this simulation. Tap products to sell.', clarify: 'Choose the intended product', upiConfirm: 'Confirm UPI received', cashConfirm: 'Confirm cash received' },
  hi: { sell: 'बिक्री करें', choose: 'चुनकर बेचें', voice: 'बोलकर बेचें', voiceHint: '5 का जीरा, 10 की हल्दी, 600 ग्राम चीनी', popular: 'रोज़ बिकने वाला सामान', loose: 'खुला सामान', pack: 'पैकेट वाला सामान', all: 'सभी सामान', other: 'अन्य रकम / वजन', bill: 'ग्राहक का बिल', empty: 'बिल शुरू करने के लिए सामान चुनें।', pay: 'पैसे लें', held: 'रोके हुए बिल', hold: 'बिल रोकें', undo: 'वापस करें', ready: 'तैयार', amount: 'रकम', weight: 'वजन', confirm: 'बिल में जोड़ें', cancel: 'रद्द करें', search: 'सामान खोजें', scan: 'बारकोड स्कैन नमूना', received: 'मिली रकम', exact: 'पूरी रकम', change: 'वापस दें', complete: 'बिक्री पूरी करें', customer: 'ग्राहक चुनें', cash: 'नकद', upi: 'यूपीआई', credit: 'उधार', resume: 'फिर खोलें', clear: 'बिल खाली करें', total: 'कुल रकम', items: 'सामान', simulated: 'डिज़ाइन नमूना · काल्पनिक सामान · असली बिक्री नहीं', live: 'असली POS खोलें', listening: 'नमूना ऑर्डर सुन रहे हैं', processing: 'नमूना ऑर्डर तैयार हो रहा है', failed: 'आवाज़ उपलब्ध नहीं। चुनकर बेचें।', success: 'नमूना बिक्री पूरी। अगला ग्राहक तैयार है।', permission: 'इस नमूने में माइक्रोफ़ोन अनुमति नहीं है। चुनकर बेचें।', clarify: 'सही सामान चुनें', upiConfirm: 'यूपीआई मिलने की पुष्टि करें', cashConfirm: 'नकद मिलने की पुष्टि करें' },
};

const makeLine = (product, mode, value, unit) => {
  const quote = quoteDemo(product, mode, value, unit);
  return quote && { ...quote, id: crypto.randomUUID() };
};
const totalOf = (items) => items.reduce((sum, item) => sum + item.price, 0);

function ProductCard({ product, t, language, onQuick, onCustom }) {
  return <article className={`rpos-product ${product.kind === 'pack' ? 'rpos-product-pack' : ''}`}>
    <div className={`rpos-product-art rpos-art-${product.tone}`} aria-hidden="true"><Package size={22} /></div>
    <div className="rpos-product-body"><strong>{language === 'hi' ? product.hi : product.en}<small> ({language === 'hi' ? product.en : product.hi})</small></strong><span>{rupees(product.rate)}/{product.kind === 'pack' ? 'pc' : 'kg'}</span></div>
    {product.kind === 'pack' ? <button type="button" className="rpos-pack-add" onClick={() => onQuick(product, 'pack', 1)} aria-label={`Add ${product.en}`}>+ {rupees(product.rate)}</button>
      : <div className="rpos-product-actions"><div className="rpos-presets">{product.presets.map(([label, mode, value]) => <button type="button" key={label} onClick={() => onQuick(product, mode, value)} aria-label={`${product.en} ${label}`}>{label}</button>)}</div><button type="button" className="rpos-other" onClick={() => onCustom(product)}>{t.other}</button></div>}
  </article>;
}

function BillLines({ lines, language, onEdit, onRemove }) {
  return <div className="rpos-bill-lines">{lines.map((line) => {
    const product = demoProducts.find((item) => item.id === line.productId);
    return <div className="rpos-bill-line" key={line.id}><div><strong>{language === 'hi' ? product.hi : product.en}</strong><small>{line.label}</small></div><strong>{rupees(line.price)}</strong><button type="button" onClick={() => onEdit(line)} aria-label={`Edit ${product.en}`}>✎</button><button type="button" onClick={() => onRemove(line.id)} aria-label={`Remove ${product.en}`}><Trash2 size={16} /></button></div>;
  })}</div>;
}

export default function ResponsivePOSDemo({ onOpenLive }) {
  const { user } = useAuth();
  const language = user?.uiPreferences?.language === 'hi' ? 'hi' : 'en';
  const t = copy[language];
  const [cart, setCart] = useState([]);
  const [held, setHeld] = useState([]);
  const [filter, setFilter] = useState('popular');
  const [search, setSearch] = useState('');
  const [sheet, setSheet] = useState(null);
  const [customProduct, setCustomProduct] = useState(null);
  const [editing, setEditing] = useState(null);
  const [mode, setMode] = useState('amount');
  const [unit, setUnit] = useState('g');
  const [value, setValue] = useState('');
  const [payment, setPayment] = useState('cash');
  const [received, setReceived] = useState('');
  const [customer, setCustomer] = useState('');
  const [upiConfirmed, setUpiConfirmed] = useState(false);
  const [voiceState, setVoiceState] = useState('ready');
  const [message, setMessage] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const undo = useRef([]);
  const total = totalOf(cart);
  const cashMinor = Math.round(Number(received) * 100);
  const change = Number.isFinite(cashMinor) ? Math.max(0, cashMinor - total) : 0;
  const shown = useMemo(() => demoProducts.filter((product) => {
    const matches = `${product.en} ${product.hi}`.toLowerCase().includes(search.trim().toLowerCase());
    return matches && (filter === 'all' || filter === 'popular' || (filter === 'loose' ? product.kind === 'loose' : product.kind === 'pack'));
  }), [search, filter]);

  const changeCart = (next) => { undo.current.push(cart); setCart(next); };
  const add = (product, nextMode, nextValue, nextUnit = 'g') => {
    const line = makeLine(product, nextMode, nextValue, nextUnit);
    if (!line) { setMessage(language === 'hi' ? 'सही रकम या वजन डालें।' : 'Enter a valid amount or weight.'); return false; }
    if (nextMode === 'pack') {
      const existing = cart.find((item) => item.productId === product.id && item.mode === 'pack');
      if (existing) { changeCart(cart.map((item) => item.id === existing.id ? { ...item, quantity: item.quantity + 1, price: item.price + product.rate, label: `${item.quantity + 1} pc` } : item)); return true; }
    }
    changeCart([...cart, line]); return true;
  };
  const openCustom = (product, line = null) => { setCustomProduct(product); setEditing(line); setMode(line?.mode || (product.kind === 'pack' ? 'pack' : 'amount')); setUnit('g'); setValue(line ? String(line.quantity) : ''); setSheet('custom'); };
  const confirmCustom = () => {
    const line = makeLine(customProduct, mode, value, unit);
    if (!line) { setMessage(language === 'hi' ? 'सही रकम या वजन डालें।' : 'Enter a valid amount or weight.'); return; }
    if (editing) changeCart(cart.map((item) => item.id === editing.id ? { ...line, id: editing.id } : item));
    else changeCart([...cart, line]);
    setMessage(''); setSheet(null);
  };
  const startVoice = () => { setVoiceState('listening'); setSheet('voice'); };
  const finishVoice = (result) => {
    if (result === 'failure' || result === 'permission') { setVoiceState(result); setMessage(result === 'failure' ? t.failed : t.permission); setSheet(null); return; }
    if (result === 'clarify') { setVoiceState('clarify'); setSheet('clarify'); return; }
    setVoiceState('processing');
    window.setTimeout(() => { const lines = demoVoiceOrder.map(([id, nextMode, amount]) => makeLine(demoProducts.find((product) => product.id === id), nextMode, amount)); changeCart([...cart, ...lines]); setVoiceState('recognized'); setMessage(language === 'hi' ? 'नमूना ऑर्डर बिल में जुड़ गया।' : 'Sample order added to the bill.'); setSheet(null); }, 350);
  };
  const holdBill = () => { if (!cart.length) return; setHeld([...held, { id: crypto.randomUUID(), lines: cart, at: new Date().toLocaleTimeString(), customer }]); setCart([]); setCustomer(''); undo.current = []; setSheet(null); };
  const resume = (bill) => { if (cart.length) { setMessage(language === 'hi' ? 'पहले मौजूदा बिल रोकें या पूरा करें।' : 'Hold or finish the current bill first.'); return; } setCart(bill.lines); setCustomer(bill.customer); setHeld(held.filter((item) => item.id !== bill.id)); setMessage(''); setSheet(null); };
  const complete = () => { if (!cart.length || (payment === 'cash' && (!Number.isFinite(cashMinor) || cashMinor < total)) || (payment === 'upi' && !upiConfirmed) || (payment === 'credit' && !customer)) return; setCart([]); undo.current = []; setReceived(''); setUpiConfirmed(false); setCustomer(''); setPayment('cash'); setSheet(null); setMessage(t.success); };
  const filters = [['popular', t.popular], ['loose', t.loose], ['pack', t.pack], ['all', t.all]];
  const paymentPanel = <div className="rpos-payment"><div className="rpos-payment-tabs">{[['cash', t.cash], ['upi', t.upi], ['credit', t.credit]].map(([id, label]) => <button type="button" key={id} className={payment === id ? 'selected' : ''} onClick={() => { setPayment(id); setUpiConfirmed(false); }}>{label}</button>)}</div>
    {payment === 'cash' && <><label>{t.received}<input type="number" min="0" step="0.01" inputMode="decimal" value={received} onChange={(event) => setReceived(event.target.value)} /></label><div className="rpos-denominations">{[total / 100, 50, 100, 200, 500].filter((amount, index, all) => amount >= total / 100 && all.indexOf(amount) === index).slice(0, 4).map((amount) => <button type="button" key={amount} onClick={() => setReceived(String(amount))}>{amount === total / 100 ? t.exact : `₹${amount}`}</button>)}</div><p>{t.change}: <strong>{rupees(change)}</strong></p></>}
    {payment === 'upi' && <><p>{t.pay}: <strong>{rupees(total)}</strong></p><label className="rpos-check"><input type="checkbox" checked={upiConfirmed} onChange={(event) => setUpiConfirmed(event.target.checked)} />{t.upiConfirm}</label></>}
    {payment === 'credit' && <label>{t.customer}<select value={customer} onChange={(event) => setCustomer(event.target.value)}><option value="">—</option>{demoCustomers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>}
    <button type="button" className="btn-primary rpos-complete" onClick={complete} disabled={!cart.length || (payment === 'cash' && (!Number.isFinite(cashMinor) || cashMinor < total)) || (payment === 'upi' && !upiConfirmed) || (payment === 'credit' && !customer)}>{t.complete}</button>
  </div>;

  return <div className="rpos" aria-label="Responsive POS design preview"><div className="rpos-preview-banner"><span>{t.simulated}</span><button type="button" onClick={onOpenLive}>{t.live} <ChevronRight size={15} /></button></div>
    <div className="rpos-top"><div><h1>{t.sell}</h1><p>{t.ready}</p></div><button type="button" className="rpos-held-trigger" onClick={() => setSheet('held')}><Clock3 size={17} /> {t.held} ({held.length})</button></div>
    {message && <div className="rpos-message" role="status">{message}<button type="button" onClick={() => setMessage('')} aria-label="Dismiss message"><X size={15} /></button></div>}
    <div className="rpos-workspace"><section className="rpos-sell" aria-label={t.choose}><button type="button" className="rpos-voice-card" onClick={startVoice}><Mic size={24} /><span><strong>{t.voice}</strong><small>{t.voiceHint}</small></span><span className="rpos-voice-circle"><Mic size={22} /></span></button>
      <div className="rpos-products-heading"><h2>{t.choose}</h2><div><button type="button" aria-label={t.search} onClick={() => setSearchOpen(!searchOpen)}><Search size={21} /></button><button type="button" aria-label={t.scan} onClick={() => setSheet('scan')}><Barcode size={22} /></button></div></div>
      {searchOpen && <input className="rpos-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t.search} aria-label={t.search} />}
      <div className="rpos-filters" role="group" aria-label="Product filters">{filters.map(([id, label]) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div>
      <div className="rpos-product-grid">{shown.map((product) => <ProductCard key={product.id} product={product} t={t} language={language} onQuick={add} onCustom={openCustom} />)}</div>
    </section><aside className="rpos-bill" aria-label={t.bill}><div className="rpos-bill-heading"><h2><ShoppingCart size={20} /> {t.bill}</h2><span>{cart.length}</span></div>{cart.length ? <BillLines lines={cart} language={language} onEdit={(line) => openCustom(demoProducts.find((item) => item.id === line.productId), line)} onRemove={(id) => changeCart(cart.filter((item) => item.id !== id))} /> : <p className="rpos-empty">{t.empty}</p>}
      <div className="rpos-bill-tools"><button type="button" onClick={() => { const previous = undo.current.pop(); if (previous) setCart(previous); }} disabled={!undo.current.length}><Undo2 size={16} /> {t.undo}</button><button type="button" onClick={holdBill} disabled={!cart.length}><Clock3 size={16} /> {t.hold}</button><button type="button" onClick={() => setSheet('clear')} disabled={!cart.length}><Trash2 size={16} /> {t.clear}</button></div>
      <div className="rpos-total"><span>{t.total}</span><strong>{rupees(total)}</strong></div>{paymentPanel}</aside></div>
    <div className="rpos-mobile-bar"><button type="button" className="rpos-mobile-mic" aria-label={t.voice} onClick={startVoice}><Mic size={22} /></button><button type="button" className="rpos-mobile-bill" onClick={() => setSheet('bill')}><ShoppingCart size={18} /><span>{t.bill}<small>{cart.length} {t.items} · {rupees(total)}</small></span></button><button type="button" className="rpos-mobile-pay" onClick={() => setSheet('payment')} disabled={!cart.length}>{t.pay} <ChevronRight size={18} /></button></div>
    <Modal isOpen={Boolean(sheet)} onClose={() => { setSheet(null); if (sheet === 'voice') setVoiceState('ready'); }} title={sheet === 'custom' ? `${customProduct?.[language === 'hi' ? 'hi' : 'en']} · ${t.other}` : sheet === 'bill' ? t.bill : sheet === 'payment' ? t.pay : sheet === 'held' ? t.held : sheet === 'voice' ? t.voice : sheet === 'clarify' ? t.clarify : sheet === 'scan' ? t.scan : sheet === 'clear' ? t.clear : ''} className="rpos-sheet">
      {sheet === 'custom' && <div className="rpos-custom"><p>{rupees(customProduct.rate)}/{customProduct.kind === 'pack' ? 'pc' : 'kg'}</p>{customProduct.kind === 'loose' && <div className="rpos-payment-tabs"><button type="button" className={mode === 'amount' ? 'selected' : ''} onClick={() => { setMode('amount'); setValue(''); }}>{t.amount}</button><button type="button" className={mode === 'weight' ? 'selected' : ''} onClick={() => { setMode('weight'); setValue(''); }}>{t.weight}</button></div>}{mode === 'weight' && <div className="rpos-unit-tabs"><button type="button" aria-pressed={unit === 'g'} onClick={() => setUnit('g')}>g</button><button type="button" aria-pressed={unit === 'kg'} onClick={() => setUnit('kg')}>kg</button></div>}<output className="rpos-display">{value || '0'} {mode === 'amount' ? '₹' : mode === 'pack' ? 'pc' : unit}</output><p>{quoteDemo(customProduct, mode, value, unit)?.label || '—'} · {rupees(quoteDemo(customProduct, mode, value, unit)?.price || 0)}</p><div className="rpos-keypad">{['1','2','3','4','5','6','7','8','9','C','0','.', '⌫'].map((key) => <button type="button" key={key} disabled={mode === 'pack' && key === '.'} onClick={() => setValue((old) => key === 'C' ? '' : key === '⌫' ? old.slice(0, -1) : key === '.' && old.includes('.') ? old : (old + key).slice(0, 9))}>{key}</button>)}</div><button type="button" className="btn-primary" onClick={confirmCustom} disabled={!quoteDemo(customProduct, mode, value, unit)}>{t.confirm}</button><button type="button" className="btn-secondary" onClick={() => setSheet(null)}>{t.cancel}</button></div>}
      {sheet === 'voice' && <div className="rpos-voice-sheet"><div className="rpos-wave" aria-hidden="true">▂ ▅ █ ▃ ▆ ▂</div><p>{voiceState === 'processing' ? t.processing : t.listening}</p><p className="rpos-note">{t.simulated}</p><button type="button" className="btn-primary" onClick={() => finishVoice('success')}>{t.voiceHint}</button><button type="button" className="btn-secondary" onClick={() => finishVoice('clarify')}>{t.clarify}</button><button type="button" className="btn-secondary" onClick={() => finishVoice('failure')}>{t.failed}</button><button type="button" className="btn-secondary" onClick={() => finishVoice('permission')}>{t.permission}</button><button type="button" className="btn-secondary" onClick={() => setSheet(null)}>{t.cancel}</button></div>}
      {sheet === 'clarify' && <div className="rpos-voice-sheet"><p>{language === 'hi' ? 'कौन सा मसाला?' : 'Which spice did the customer ask for?'}</p>{['jeera', 'coriander'].map((id) => { const product = demoProducts.find((item) => item.id === id); return <button type="button" className="btn-secondary" key={id} onClick={() => { add(product, 'amount', 5); setSheet(null); }}>{language === 'hi' ? product.hi : product.en} · ₹5</button>; })}<button type="button" className="btn-secondary" onClick={() => setSheet(null)}>{t.cancel}</button></div>}
      {sheet === 'held' && <div className="rpos-held-list">{held.length ? held.map((bill) => <div key={bill.id}><span>{bill.customer ? demoCustomers.find((item) => item.id === bill.customer)?.name : t.bill} · {bill.lines.length} · {rupees(totalOf(bill.lines))} · {bill.at}</span><button type="button" className="btn-secondary" onClick={() => resume(bill)}>{t.resume}</button></div>) : <p>{t.empty}</p>}</div>}
      {sheet === 'bill' && <div className="rpos-mobile-sheet-bill">{cart.length ? <BillLines lines={cart} language={language} onEdit={(line) => openCustom(demoProducts.find((item) => item.id === line.productId), line)} onRemove={(id) => changeCart(cart.filter((item) => item.id !== id))} /> : <p>{t.empty}</p>}<div className="rpos-total"><span>{t.total}</span><strong>{rupees(total)}</strong></div><div className="rpos-bill-tools"><button type="button" onClick={() => { const previous = undo.current.pop(); if (previous) setCart(previous); }} disabled={!undo.current.length}>{t.undo}</button><button type="button" onClick={holdBill} disabled={!cart.length}>{t.hold}</button><button type="button" onClick={() => setSheet('clear')} disabled={!cart.length}>{t.clear}</button></div><button type="button" className="btn-primary" onClick={() => setSheet('payment')} disabled={!cart.length}>{t.pay}</button></div>}
      {sheet === 'payment' && <div className="rpos-payment-sheet"><div className="rpos-total"><span>{t.total}</span><strong>{rupees(total)}</strong></div>{paymentPanel}</div>}
      {sheet === 'scan' && <div><p className="rpos-note">{t.simulated}</p><p>{language === 'hi' ? 'इस नमूने में कैमरा स्कैन उपलब्ध नहीं है। सामान खोजें या चुनें।' : 'Camera scanning is unavailable in this preview. Search or tap a product.'}</p><button className="btn-secondary" onClick={() => { setSheet(null); setSearchOpen(true); }}>{t.search}</button></div>}
      {sheet === 'clear' && <div><p>{language === 'hi' ? 'पूरा बिल खाली करें?' : 'Clear the entire bill?'}</p><div className="rpos-confirm-row"><button type="button" className="btn-secondary" onClick={() => setSheet(null)}>{t.cancel}</button><button type="button" className="btn-primary" onClick={() => { changeCart([]); setSheet(null); }}>{t.clear}</button></div></div>}
    </Modal>
  </div>;
}
