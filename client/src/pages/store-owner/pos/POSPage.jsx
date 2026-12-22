import { useSavedViewState } from '../../../offline/useSavedViewState';
import { usePageSize, usePageState } from '../../../hooks/usePagination';
import { memo, useState, useRef, useMemo, useCallback, useDeferredValue, useEffect } from 'react';
import {
  Search, Plus, Minus, Trash2, Barcode, Mic, Pencil, Undo2, Clock3,
  User, ShoppingCart, CheckCircle2, Receipt, BadgeIndianRupee, Square, X,
} from 'lucide-react';
import { useGetProductsQuery } from '../../../features/products/productApi';
import { useCreatePOSOrderMutation, useGetPOSUdharCustomersQuery, useGetCounterBillsQuery,
  useCreateCounterBillMutation, useChangeCounterBillMutation, useLazyGetCounterBillQuery, useGetPOSOrdersQuery,
  useSettleCounterBillMutation } from '../../../features/pos/posApi';
import { useCommandCounterBillMutation } from '../../../features/pos/posApi';
import { useUpdateProfileMutation } from '../../../features/auth/authApi';
import { POS_LANGUAGES, posMessage } from '../../../features/pos/posMessages';
import { hasPermission, PERMISSIONS } from '../../../constants/permissions';
import { useAuth } from '../../../hooks/useAuth';
import { useIdempotentSubmission } from '../../../hooks/useIdempotentSubmission';
import { useRetryCountdown } from '../../../hooks/useRetryCountdown';
import { cn } from '../../../utils/cn';
import { variantLabel } from '../../../utils/variantLabel';
import toast from 'react-hot-toast';
import BillReceipt from '../../../components/pos/BillReceipt';
import Modal from '../../../components/ui/Modal';
import VoicePOSPanel from '../../../components/pos/VoicePOSPanel';
import RealtimePOS, { RealtimeChoice } from '../../../components/pos/RealtimePOS';
import CustomerBillQueue from '../../../components/pos/CustomerBillQueue';
import Input from '../../../components/ui/Input';
import CounterCatalog from '../../../components/products/CounterCatalog';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { POS_CATALOG_PARAMS, EMPTY_PRODUCTS, mergeCatalog } from '../../../features/pos/catalog';
import WorkAssigneePicker from '../../../components/orders/WorkAssigneePicker';
import { useNextPagePrefetch } from '../../../hooks/useNextPagePrefetch';
import './posLive.css';

function displayedLineTotal(item) {
  if (item.measurement) return item.lineMinor / 100;
  const lineTotal = +(item.price * item.qty).toFixed(2);
  const discountAmt = +((item.price * item.qty * (item.discount || 0)) / 100).toFixed(2);
  return +(lineTotal - discountAmt).toFixed(2);
}

function measuredBase(value, dimension) {
  const text = String(value).trim();
  const decimals = dimension === 'mass' ? 3 : 0;
  const pattern = decimals ? /^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/ : /^(?:0|[1-9]\d*)$/;
  if (!pattern.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const amount = BigInt(whole) * (dimension === 'mass' ? 1000n : 1n)
    + BigInt(fraction.padEnd(decimals, '0') || '0');
  return amount > 0n && amount <= 1000000000000n ? Number(amount) : null;
}

function inputMinor(value) {
  const text = String(value).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return amount > 0n && amount <= 1000000000000n ? Number(amount) : null;
}

function draftItemsForCart(cart) {
  return cart.map((item) => ({ lineId: item.id, productId: item.productId, variantId: item.variantId,
    ...(item.measurement ? item.amountMinor ? { amountMinor: item.amountMinor,
      ...(item.actualQuantityBase && { actualQuantityBase: item.actualQuantityBase, confirmActualMeasurement: true }) }
      : { quantityBase: item.quantityBase } : { qty: item.qty, price: item.price, discountPercent: item.discount || 0 }) }));
}

function sameCheckoutDraft(bill, payload, totalMinor) {
  if (!bill || !payload || !Array.isArray(payload.items) || !Array.isArray(bill.lines) ||
      bill.lines.length !== payload.items.length || !['open', 'held'].includes(bill.status) ||
      (bill.discountMinor || 0) !== Math.round(Number(payload.overallDiscount || 0) * 100) ||
      bill.totals?.grandTotalMinor !== totalMinor ||
      (payload.paymentMethod === 'credit' && String(bill.udharCustomerId || '') !== String(payload.udharCustomerId || '')) ||
      (payload.paymentMethod !== 'credit' && bill.displayName !== (payload.customerName || '').trim())) return false;
  const fields = ['productId', 'variantId', 'qty', 'quantityBase', 'amountMinor', 'actualQuantityBase',
    'confirmActualMeasurement', 'price'];
  const shape = (line) => fields.map((field) => line[field] === undefined ? null :
    field === 'productId' || field === 'variantId' ? String(line[field]) : line[field]);
  return bill.lines.every((line, index) => JSON.stringify(shape(line)) === JSON.stringify(shape(payload.items[index])));
}

const measuredLabel = (item) => item.measurement?.dimension === 'mass'
  ? `${(item.quantityBase / 1000000).toLocaleString('en-IN', { maximumFractionDigits: 6 })} kg`
  : `${item.quantityBase} mL`;

const CartRow = memo(function CartRow({ item, onQty, onEdit, onRemove, onDiscount, onSetQty }) {
  const [showDiscount, setShowDiscount] = useState(item.discount > 0);
  const displayedVariant = variantLabel(item.variantName, item.unit);

  return (
    <div className="card pos-cart-item p-3 sm:p-4">
      <div className="pos-cart-main">
        <div className="pos-cart-description min-w-0">
          <p className="text-sm font-semibold text-slate-200 break-words">{item.name}</p>
          <p className="text-xs text-slate-500">{displayedVariant} · {item.measurement
            ? `${measuredLabel(item)} · ₹${item.price}/${item.measurement.dimension === 'mass' ? 'kg' : 'L'}${item.amountMinor ? ' · amount sale' : ''}`
            : `₹${item.price} each`}</p>
        </div>
        {!item.measurement && <div className="pos-cart-quantity flex shrink-0 items-center gap-1">
          <button type="button" disabled={item.qty <= 1} aria-label={`Decrease quantity of ${item.name} ${displayedVariant}`} onClick={() => onQty(item.id, -1)} className="workspace-row-action bg-navy-700 text-slate-300">
            <Minus size={12} />
          </button>
          <input key={item.qty} type="number" inputMode="numeric" min="1" max={Math.min(item.maxStock, 1000)} step="1" defaultValue={item.qty}
            aria-label={`Quantity of ${item.name} ${displayedVariant}`} className="input pos-quantity text-center font-semibold"
            onBlur={(e) => { onSetQty(item.id, e.target.value); e.target.value = String(Math.max(1, Math.min(Math.trunc(Number(e.target.value)) || 1, item.maxStock, 1000))); }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          <button type="button" disabled={item.qty >= Math.min(item.maxStock, 1000)} aria-label={`Increase quantity of ${item.name} ${displayedVariant}`} onClick={() => onQty(item.id, 1)} className="workspace-row-action bg-navy-700 text-slate-300">
            <Plus size={12} />
          </button>
        </div>}
        <div className="pos-cart-amount text-right shrink-0 min-w-[64px]">
          <p className="text-sm font-semibold text-slate-100 tabular-nums">₹{displayedLineTotal(item).toFixed(2)}</p>
          {item.discount > 0 && <p className="text-[10px] text-emerald-400">-{item.discount}%</p>}
        </div>
        <div className="pos-cart-actions">
          <button type="button" aria-label={`Edit ${item.name} ${displayedVariant}`} onClick={() => onEdit(item)} className="workspace-row-action pos-cart-edit"><Pencil size={15} /></button>
          <button type="button" aria-label={`Remove ${item.name}`} onClick={() => onRemove(item.id)} className="workspace-row-action pos-cart-remove text-red-400"><Trash2 size={15} /></button>
        </div>
        {!item.measurement && <div className="pos-item-discount flex items-center gap-2 text-xs text-slate-500">
        <button type="button" className="workspace-link text-xs" aria-expanded={showDiscount} onClick={() => setShowDiscount((value) => !value)}>Discount {item.discount ? `${item.discount}%` : '+'}</button>
        {showDiscount && <label>Discount % <input type="number" inputMode="decimal" aria-label={`Discount percentage for ${item.name}`} min="0" max="100"
          value={item.discount || ''} onChange={(e) => onDiscount(item.id, Math.min(100, Math.max(0, Number(e.target.value))))}
          placeholder="0" className="input w-16 px-2 py-1" /></label>}
        </div>}
      </div>
      {!item.measurement && item.qty >= Math.min(item.maxStock, 1000) && <p className="pos-stock-note mt-2 text-xs text-amber-600">{item.maxStock <= 1000 ? 'Available stock reached.' : 'You can add up to 1,000 of this pack per bill.'}</p>}
    </div>
  );
});

/* ── Main POS page ───────────────────────────── */
function LivePOSPage() {
  const { store, user } = useAuth();
  const language = user?.uiPreferences?.language || 'en';
  const t = (key) => posMessage(language, key);
  const [updateProfile, { isLoading: changingLanguage }] = useUpdateProfileMutation();
  const [search, setSearch] = useSavedViewState('POSPage:POSPage:search', '');
  const [favorites, setFavorites] = useSavedViewState('POSPage:favorites', []);
  const [recentItems, setRecentItems] = useSavedViewState('POSPage:recentItems', []);
  const [showPriceCheck, setShowPriceCheck] = useState(() => new URLSearchParams(window.location.search).get('priceCheck') === '1');
  const [showFavorites, setShowFavorites] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const refresh = () => setOnline(navigator.onLine !== false);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    return () => { window.removeEventListener('online', refresh); window.removeEventListener('offline', refresh); };
  }, []);
  const voiceBar = useRef(null);
  const [voiceControl, setVoiceControl] = useState({ status: 'idle', enabled: false });
  const [useRealtime, setUseRealtime] = useState(false);
  const VoicePanel = useRealtime ? RealtimePOS : VoicePOSPanel;
  const [voicePdfOrderId, setVoicePdfOrderId] = useState(null);
  const [mobileSheet, setMobileSheet] = useState('');
  useEffect(() => {
    const tablet = window.matchMedia?.('(min-width: 701px)');
    if (!tablet) return undefined;
    const closeSheet = (event) => { if (event.matches) setMobileSheet(''); };
    tablet.addEventListener('change', closeSheet);
    return () => tablet.removeEventListener('change', closeSheet);
  }, []);
  const [heldOpen, setHeldOpen] = useState(false);
  const [cancelDraftOpen, setCancelDraftOpen] = useState(false);
  const [settlementAmounts, setSettlementAmounts] = useState({});
  const [clearBillOpen, setClearBillOpen] = useState(false);
  const [catalogFilter, setCatalogFilter] = useState('popular');
  const [showBillOptions, setShowBillOptions] = useState(false);
  const [showCustomer, setShowCustomer] = useState(false);
  const debouncedSearch = useDebouncedValue(search.trim());
  const deferredSearch = useDeferredValue(search.trim());
  const searchInput = useRef(null);
  const catalogLimit = 24;
  const [catalogPage, setCatalogPage] = usePageState(catalogLimit, 'catalog-page');
  const [announcement, setAnnouncement] = useState('');
  const [pendingScan, setPendingScan] = useState('');
  const [cart, setCart] = useSavedViewState('POSPage:POSPage:cart', []);
  const cartRef = useRef(cart);
  const activeBillRef = useRef(null);
  const draftQueue = useRef(Promise.resolve());
  const draftRevision = useRef(0);
  const initialDraftQueued = useRef(false);
  const draftCreateKey = useRef(null);
  const [canUndo, setCanUndo] = useState(false);
  const [commandCounterBill] = useCommandCounterBillMutation();
  const enqueueDraft = (items) => {
    const revision = ++draftRevision.current;
    draftQueue.current = draftQueue.current.catch(() => {}).then(async () => {
      let bill = activeBillRef.current;
      if (!bill) {
        draftCreateKey.current ||= crypto.randomUUID();
        const created = await createCounterBill({ actionKey: draftCreateKey.current, displayName: '' }).unwrap();
        bill = created.data.bill;
        draftCreateKey.current = null;
        activeBillRef.current = bill;
        setActiveBill(bill);
        setActiveBillId(String(bill._id));
      }
      const result = await commandCounterBill({ id: bill._id, type: 'replace_lines', version: bill.version,
        actionKey: crypto.randomUUID(), items }).unwrap();
      activeBillRef.current = result.data.bill;
      setActiveBill(result.data.bill);
      if (revision === draftRevision.current) restoreBill(result.data.bill, { preserveForm: true });
      return result.data.bill;
    }).catch((error) => {
      if (revision === draftRevision.current) setCanUndo(false);
      setBillError(error?.data?.message || 'Bill change was not saved. Reload the bill before checkout.');
      throw error;
    });
    return draftQueue.current;
  };
  const enqueueDraftRef = useRef(enqueueDraft);
  enqueueDraftRef.current = enqueueDraft;
  const editCart = useCallback((update) => {
    const current = cartRef.current;
    const next = typeof update === 'function' ? update(current) : update;
    if (next === current) return;
    setCanUndo(true);
    initialDraftQueued.current = true;
    cartRef.current = next;
    setCart(next);
    enqueueDraftRef.current(draftItemsForCart(next))
      .catch(() => {});
  }, [setCart]);
  const quantities = useMemo(() => Object.fromEntries(cart.map((item) => [item.variantId, item.qty])), [cart]);
  const [paymentMethod, setPaymentMethod] = useSavedViewState('POSPage:POSPage:paymentMethod', 'counter');
  const [cashAmount, setCashAmount] = useSavedViewState('POSPage:POSPage:cashAmount', '');
  const [receivedCash, setReceivedCash] = useSavedViewState('POSPage:receivedCash', '');
  const [upiAmount, setUpiAmount] = useSavedViewState('POSPage:POSPage:upiAmount', '');
  const [accountSearch, setAccountSearch] = useSavedViewState('POSPage:POSPage:accountSearch', '');
  const { limit: accountLimit } = usePageSize('compact');
  const [accountPage, setAccountPage] = usePageState(accountLimit, 'account-page');
  const [selectedCustomer, setSelectedCustomer] = useSavedViewState('POSPage:POSPage:selectedCustomer', null);
  const debouncedAccountSearch = useDebouncedValue(accountSearch.trim());
  const [customerName, setCustomerName] = useSavedViewState('POSPage:POSPage:customerName', '');
  const [customerPhone, setCustomerPhone] = useSavedViewState('POSPage:POSPage:customerPhone', '');
  const [customerErrors, setCustomerErrors] = useState({});
  const [overallDiscount, setOverallDiscount] = useSavedViewState('POSPage:POSPage:overallDiscount', '');
  const [saleType, setSaleType] = useSavedViewState('POSPage:POSPage:saleType', 'instant');
  const [packingAssigneeId, setPackingAssigneeId] = useSavedViewState('POSPage:POSPage:packingAssigneeId', user?._id || null);
  const [billOrder, setBillOrder] = useState(null);
  const [billError, setBillError] = useState(null);
  const [measuredChoice, setMeasuredChoice] = useState(null);
  const [editingLineId, setEditingLineId] = useState(null);
  const [packEdit, setPackEdit] = useState(null);
  const [measuredMode, setMeasuredMode] = useState('quantity');
  const [measuredValue, setMeasuredValue] = useState('');
  const [actualValue, setActualValue] = useState('');
  const [measuredError, setMeasuredError] = useState('');
  const [activeBillId, setActiveBillId] = useSavedViewState('POSPage:activeBillId', '');
  const initialBillId = useRef(activeBillId);
  const saleScopeKey = `pos-sale-scope:${store?._id}:${user?._id}`;
  const [saleScope, setSaleScope] = useState(() => {
    try { return sessionStorage.getItem(saleScopeKey) || activeBillId || 'legacy'; }
    catch { return activeBillId || 'legacy'; }
  });
  useEffect(() => { try { sessionStorage.setItem(saleScopeKey, saleScope); } catch { /* Memory scope still works in this tab. */ } },
    [saleScopeKey, saleScope]);
  const [activeBill, setActiveBill] = useState(null);
  const initialBillRecovered = useRef(false);
  const billNavigation = useRef(false);
  const holdCreateKey = useRef(null);
  const newBillKey = useRef(null);
  const [billBusy, setBillBusy] = useState(false);
  const [checkoutPreparing, setCheckoutPreparing] = useState(false);
  const checkoutInFlight = useRef(false);
  const [conflictedBill, setConflictedBill] = useState(null);
  const [commandResult, setCommandResult] = useState(null);
  const { data: billList, isFetching: billsLoading, error: billsError, refetch: refetchBills } = useGetCounterBillsQuery();
  const [authoritativeBills, setAuthoritativeBills] = useState(null);
  const bills = billList?.data?.bills || [];
  const heldCount = bills.filter((bill) => bill.status === 'held').length;
  useEffect(() => {
    let cancelled = false;
    const recover = () => refetchBills().then((result) => {
      if (!cancelled && result.data?.data?.bills) setAuthoritativeBills(result.data.data.bills);
    }).catch(() => {});
    recover();
    window.addEventListener('online', recover);
    return () => { cancelled = true; window.removeEventListener('online', recover); };
  }, [refetchBills]);
  useEffect(() => {
    if (initialDraftQueued.current || !authoritativeBills) return;
    if (initialBillId.current || authoritativeBills.some((bill) => bill.active) || !cart.length) return;
    initialDraftQueued.current = true;
    enqueueDraftRef.current(draftItemsForCart(cart)).catch(() => {});
  }, [cart, authoritativeBills]);
  const [createCounterBill] = useCreateCounterBillMutation();
  const [changeCounterBill] = useChangeCounterBillMutation();
  const [getCounterBill] = useLazyGetCounterBillQuery();
  const [settleCounterBill] = useSettleCounterBillMutation();
  const { data: recentOrders } = useGetPOSOrdersQuery({ limit: 100, pendingCounter: true });

  const [createOrder, { isLoading: submitting }] = useCreatePOSOrderMutation();
  const { submit, retryPending, retryAt, pendingPayload } = useIdempotentSubmission(createOrder,
    `${store?._id}:${user?._id}:pos:${saleScope}`, { persist: true });
  const retrySeconds = useRetryCountdown(retryAt);
  const queueBusy = billBusy || retryPending || submitting || !authoritativeBills;
  const draftLocked = billBusy || checkoutPreparing || submitting || retryPending || Boolean(retryAt) || Boolean(conflictedBill);

  const catalogArgs = { ...POS_CATALOG_PARAMS, limit: catalogLimit, ...(!search.trim() && catalogPage > 1 && { page: catalogPage }) };
  const searchArgs = { ...POS_CATALOG_PARAMS, search: debouncedSearch, limit: catalogLimit, page: catalogPage };
  const catalogQuery = useGetProductsQuery(catalogArgs);
  const searchQuery = useGetProductsQuery(
    searchArgs,
    { skip: !debouncedSearch }
  );
  const remote = debouncedSearch && debouncedSearch === deferredSearch ? searchQuery.currentData?.data ?? EMPTY_PRODUCTS : EMPTY_PRODUCTS;
  const products = useMemo(() => mergeCatalog(catalogQuery.currentData?.data ?? EMPTY_PRODUCTS, remote, deferredSearch),
    [catalogQuery.currentData, remote, deferredSearch]);
  const shownProducts = useMemo(() => {
    const popular = products.filter((product) => product.tags?.includes('pos-staple-seed') ||
      product.variants?.some((variant) => recentItems.some((item) => item.variantId === String(variant._id))));
    const source = search.trim() ? products : catalogFilter === 'popular' ? popular.length ? popular : products : products;
    return source.filter((product) => search.trim() || catalogFilter === 'all' || catalogFilter === 'popular' ||
      (catalogFilter === 'loose' && product.variants?.some((variant) => variant.isActive && variant.measurement)) ||
      (catalogFilter === 'pack' && product.variants?.some((variant) => variant.isActive && !variant.measurement)))
    .sort((a, b) => {
      const order = ['Jeera', 'Haldi', 'Sugar', 'Besan', 'Rice', 'Atta', 'Coriander', 'Chilli', 'Milk', 'Biscuit', 'Salt', 'Soap'];
      const aIndex = a.tags?.includes('pos-staple-seed') ? order.indexOf(a.name) : -1;
      const bIndex = b.tags?.includes('pos-staple-seed') ? order.indexOf(b.name) : -1;
      if (aIndex >= 0 || bIndex >= 0) return (aIndex >= 0 ? aIndex : 100) - (bIndex >= 0 ? bIndex : 100);
      return a.name.localeCompare(b.name);
    });
  },
  [products, catalogFilter, recentItems, search]);
  const activeQuery = search.trim() ? searchQuery : catalogQuery;
  useNextPagePrefetch('getProducts', search.trim() ? searchArgs : catalogArgs, activeQuery.currentData?.meta,
    { skip: activeQuery.isFetching || search.trim() !== debouncedSearch });
  const { error: searchError, refetch: retrySearch, isFetching: searching } = activeQuery;
  const searchRetrySeconds = useRetryCountdown(searchError?.data?.retryAt);
  const searchPending = search.trim() !== debouncedSearch || searching;
  const stockForCurrentBill = useCallback((variant) => variant.stock +
    (activeBillRef.current?.reservedLines?.find((line) => String(line.variantId) === String(variant._id))?.quantity || 0), []);

  const addToCart = useCallback((product, variant, count = 1) => {
    setRecentItems((current) => [{ productId: String(product._id), variantId: String(variant._id), label: `${product.name} · ${variant.name}`, search: product.name },
      ...current.filter((item) => item.variantId !== String(variant._id))].slice(0, 8));
    if (variant.measurement) {
      setEditingLineId(null);
      setMeasuredChoice({ product, variant });
      setMeasuredMode('quantity');
      setMeasuredValue('');
      setActualValue('');
      setMeasuredError('');
      return;
    }
    const available = stockForCurrentBill(variant);
    if (available < 1) return;
    setPendingScan('');
    editCart((c) => {
      const existing = c.find((i) => i.variantId === String(variant._id));
      if (existing) return c.map((i) => i === existing ? { ...i, qty: Math.min(i.qty + count, available, 1000), maxStock: available } : i);
      if (c.length >= 100) return c;
      return [
        ...c,
        {
          id: `${product._id}-${variant._id}-${Date.now()}`,
          productId: String(product._id),
          variantId: String(variant._id),
          name: product.name,
          variantName: variant.name,
          unit: variant.unit,
          price: variant.offerPrice || variant.retailPrice,
          mrp: variant.retailPrice,
          qty: Math.min(count, available, 1000),
          discount: 0,
          maxStock: available,
        },
      ];
    });
    setAnnouncement(`${product.name} ${variant.name} selected. Check the quantity in your bill.`);
  }, [editCart, setRecentItems, stockForCurrentBill]);

  const toggleFavorite = (product, variant) => setFavorites((current) => current.some((item) => item.variantId === String(variant._id))
    ? current.filter((item) => item.variantId !== String(variant._id))
    : [...current, { productId: String(product._id), variantId: String(variant._id), label: `${product.name} · ${variant.name}`, search: product.name }].slice(0, 12));

  const editLine = (item) => {
    if (!item.measurement) {
      setPackEdit({ id: item.id, name: item.name, variantName: item.variantName, qty: String(item.qty), maxStock: item.maxStock });
      return;
    }
    const product = products.find((entry) => String(entry._id) === item.productId);
    const variant = product?.variants?.find((entry) => String(entry._id) === item.variantId);
    setEditingLineId(item.id);
    setMeasuredChoice({ product: product || { _id: item.productId, name: item.name }, variant: variant || {
      _id: item.variantId, name: item.variantName, stock: item.maxStock, measurement: item.measurement,
    } });
    setMeasuredMode(item.amountMinor ? 'amount' : 'quantity');
    setMeasuredValue(String(item.amountMinor ? item.amountMinor / 100
      : item.measurement.dimension === 'mass' ? item.quantityBase / 1000 : item.quantityBase));
    setActualValue(item.actualQuantityBase ? String(item.measurement.dimension === 'mass'
      ? item.actualQuantityBase / 1000 : item.actualQuantityBase) : '');
    setMeasuredError('');
  };

  const addMeasuredLine = (choice = measuredChoice, mode = measuredMode, value = measuredValue, actual = actualValue, replaceId = editingLineId) => {
    if (!choice) return;
    const fail = (message) => { setMeasuredChoice(choice); setMeasuredMode(mode); setMeasuredValue(value); setActualValue(actual); setMeasuredError(message); };
    const { product, variant } = choice;
    const measurement = variant.measurement;
    const available = stockForCurrentBill(variant);
    const rate = measurement.rate.offerMinor ?? measurement.rate.retailMinor;
    const basis = BigInt(measurement.rate.basisQuantityBase);
    const increment = BigInt(measurement.incrementBase);
    let amountMinor = mode === 'amount' ? inputMinor(value) : null;
    let quantityBase = mode === 'quantity' ? measuredBase(value, measurement.dimension) : null;
    if (mode === 'amount' && amountMinor != null) {
      const steps = (BigInt(amountMinor) * basis + BigInt(rate) * increment / 2n) / (BigInt(rate) * increment);
      quantityBase = Number(steps * increment);
    }
    const actualQuantityBase = actual ? measuredBase(actual, measurement.dimension) : null;
    if (!Number.isSafeInteger(quantityBase) || quantityBase <= 0 || quantityBase > available ||
        quantityBase % measurement.incrementBase ||
        (actual && (mode !== 'amount' || !actualQuantityBase || actualQuantityBase % measurement.incrementBase || actualQuantityBase > available))) {
      fail('Enter an available quantity in the configured increment. No stock was changed.');
      return;
    }
    if (mode === 'amount' && amountMinor == null) { fail('Enter a valid rupee amount.'); return; }
    const existing = cart.find((item) => item.variantId === String(variant._id) && item.id !== replaceId);
    if (existing && (replaceId || actual || existing.actualQuantityBase || Boolean(existing.amountMinor) !== (mode === 'amount'))) {
      fail('Edit the loose item already in the bill to change its measurement.'); return;
    }
    if (existing) {
      quantityBase += existing.quantityBase;
      if (amountMinor) amountMinor += existing.amountMinor;
      if (!Number.isSafeInteger(quantityBase) || quantityBase > available) {
        fail('Available stock reached. Edit the item in the bill.'); return;
      }
    }
    const stockQuantity = actualQuantityBase || quantityBase;
    const lineMinor = amountMinor ?? Number((BigInt(quantityBase) * BigInt(rate) + basis / 2n) / basis);
    if (!lineMinor) { fail('This quantity is below the minimum billable amount.'); return; }
    const line = { id: replaceId || existing?.id || `${product._id}-${variant._id}-${Date.now()}`,
      productId: String(product._id), variantId: String(variant._id), name: product.name,
      variantName: variant.name, price: rate / 100, qty: stockQuantity,
      quantityBase: stockQuantity, ...(amountMinor && { amountMinor }),
      ...(actualQuantityBase && { actualQuantityBase, confirmActualMeasurement: true }),
      lineMinor, measurement, maxStock: available, discount: 0 };
    editCart((current) => replaceId || existing ? current.map((item) => item.id === (replaceId || existing.id) ? line : item) : [...current, line]);
    setRecentItems((current) => [{ productId: String(product._id), variantId: String(variant._id), label: `${product.name} · ${variant.name}`, search: product.name },
      ...current.filter((item) => item.variantId !== String(variant._id))].slice(0, 8));
    setSaleType('instant');
    setMeasuredChoice(null);
    setEditingLineId(null);
    setMeasuredError('');
  };

  useEffect(() => {
    if (!pendingScan || pendingScan !== debouncedSearch || searchPending || draftLocked) return;
    const exact = products.flatMap((product) => (product.variants || [])
      .filter((v) => v.isActive && v.stock >= 1 && [v.barcode, v.sku].some((code) => code && code === pendingScan))
      .map((variant) => ({ product, variant })));
    setPendingScan('');
    if (exact.length === 1) {
      addToCart(exact[0].product, exact[0].variant);
      setSearch('');
    } else {
      setAnnouncement('Select the correct pack to add it.');
    }
  }, [pendingScan, debouncedSearch, searchPending, products, addToCart, draftLocked, setSearch]);

  const updateQty = useCallback((id, delta) => {
    editCart((c) =>
      c
        .map((i) => i.id === id ? { ...i, qty: Math.max(1, Math.min(i.qty + delta, i.maxStock, 1000)) } : i)
        .filter((i) => i.qty > 0)
    );
  }, [editCart]);
  const setQty = useCallback((id, value) => editCart((c) => c.map((i) => i.id === id
    ? { ...i, qty: Math.max(1, Math.min(Math.trunc(Number(value)) || 1, i.maxStock, 1000)) } : i)), [editCart]);

  const removeItem = useCallback((id) => editCart((c) => c.filter((i) => i.id !== id)), [editCart]);

  const setItemDiscount = useCallback((id, pct) => editCart((c) => c.map((i) => i.id === id ? { ...i, discount: pct } : i)), [editCart]);

  const subtotal = +cart.reduce((s, i) => {
    if (i.measurement) return s + i.lineMinor / 100;
    const lineTotal = i.price * i.qty;
    const discounted = lineTotal - (lineTotal * (i.discount || 0)) / 100;
    return s + discounted;
  }, 0).toFixed(2);

  const overallDiscountAmt = +Math.max(0, Math.min(Number(overallDiscount) || 0, subtotal)).toFixed(2);
  const grandTotal = +(subtotal - overallDiscountAmt).toFixed(2);
  const tenderMinor = receivedCash.trim() ? inputMinor(receivedCash) : Math.round(grandTotal * 100);
  const cashChange = paymentMethod === 'counter' && tenderMinor != null
    ? Math.max(0, (tenderMinor - Math.round(grandTotal * 100)) / 100) : 0;

  const isSplit = ['credit', 'split'].includes(paymentMethod);
  const cashMinor = isSplit ? Math.round(Number(cashAmount || 0) * 100) : paymentMethod === 'counter' ? Math.round(grandTotal * 100) : 0;
  const upiMinor = isSplit ? Math.round(Number(upiAmount || 0) * 100) : paymentMethod === 'upi_id' ? Math.round(grandTotal * 100) : 0;
  const pendingAmount = Math.max(0, (Math.round(grandTotal * 100) - cashMinor - upiMinor) / 100);
  const paymentError = !Number.isSafeInteger(cashMinor) || !Number.isSafeInteger(upiMinor) || cashMinor < 0 || upiMinor < 0
    ? 'Enter valid cash and UPI amounts.' : cashMinor + upiMinor > Math.round(grandTotal * 100)
      ? 'Cash and UPI payments cannot exceed the bill total.' : null;
  const isUdhar = paymentMethod === 'credit' || (isSplit && pendingAmount > 0);
  const phone = customerPhone.trim();
  const isValidPhone = /^[6-9]\d{9}$/.test(phone);
  const { currentData: udharData, error: udharError, isFetching: findingUdhar, refetch: refetchAccounts } = useGetPOSUdharCustomersQuery({ search: debouncedAccountSearch, page: accountPage, limit: accountLimit }, {
    skip: !isUdhar, refetchOnFocus: true,
  });
  const udharCustomer = selectedCustomer;
  const accountOptions = udharData?.data || [];

  const restoreBill = (bill, { preserveForm = false } = {}) => {
    // A server-restored cart is already saved, even while the initial bill list is stale.
    initialDraftQueued.current = true;
    setCanUndo(bill.canUndo === true);
    setConflictedBill(null);
    activeBillRef.current = bill;
    setActiveBill(bill);
    setActiveBillId(String(bill._id));
    const restored = bill.lines.map((line) => {
      const measurement = line.view?.measurement;
      const rate = measurement?.rate?.offerMinor ?? measurement?.rate?.retailMinor;
      const estimatedBase = line.amountMinor && rate && measurement?.incrementBase && measurement?.rate?.basisQuantityBase
        ? Number((BigInt(line.amountMinor) * BigInt(measurement.rate.basisQuantityBase) +
          BigInt(rate) * BigInt(measurement.incrementBase) / 2n) / (BigInt(rate) * BigInt(measurement.incrementBase))) * measurement.incrementBase
        : undefined;
      return { id: line.lineId, productId: String(line.productId),
      variantId: String(line.variantId), qty: line.qty ?? line.actualQuantityBase ?? line.quantityBase ?? estimatedBase,
      quantityBase: line.actualQuantityBase ?? line.quantityBase ?? estimatedBase, amountMinor: line.amountMinor,
      actualQuantityBase: line.actualQuantityBase, price: line.view?.basePrice ?? line.price ?? (rate ? rate / 100 : 0),
      name: line.view?.name ?? 'Item', variantName: line.view?.variantName ?? 'Variant',
      unit: line.view?.unit, mrp: line.view?.mrp, maxStock: line.view?.maxStock ?? 1000,
      lineMinor: line.view?.lineMinor, measurement, discount: line.view?.discountPercent || 0 };
    });
    cartRef.current = restored;
    setCart(restored);
    if (!preserveForm) {
      setOverallDiscount(bill.discountMinor ? String(bill.discountMinor / 100) : '');
      setCustomerName(bill.displayName || '');
    }
    setBillError(null);
  };

  useEffect(() => {
    if (initialBillRecovered.current || !authoritativeBills) return;
    initialBillRecovered.current = true;
    const recovered = authoritativeBills.find((bill) => bill.active) ||
      authoritativeBills.find((bill) => String(bill._id) === activeBillId);
    if (recovered) restoreBill(recovered);
    else if (activeBillId) setActiveBillId('');
  // Restore only after a fresh bill list arrives; setters save the recovered draft.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBillId, authoritativeBills]);

  const billLines = () => cart.map((item) => ({ lineId: item.id, productId: item.productId, variantId: item.variantId,
    ...(item.measurement ? item.amountMinor ? { amountMinor: item.amountMinor,
      ...(item.actualQuantityBase && { actualQuantityBase: item.actualQuantityBase, confirmActualMeasurement: true }) }
      : { quantityBase: item.quantityBase } : { qty: item.qty,
        price: +(item.price - (item.price * (item.discount || 0)) / 100).toFixed(2) }),
    view: { name: item.name, variantName: item.variantName, unit: item.unit, mrp: item.mrp,
      maxStock: item.maxStock, lineMinor: item.lineMinor, measurement: item.measurement } }));

  const saveActiveBill = async (status = 'open') => {
    await draftQueue.current;
    const currentBill = activeBillRef.current;
    if (!currentBill) return null;
    if (status === 'open' && currentBill.status === 'open' && currentBill.active &&
        currentBill.displayName === customerName.trim()) return currentBill;
    const result = await changeCounterBill({ id: currentBill._id, version: currentBill.version,
      actionKey: crypto.randomUUID(), displayName: customerName, status }).unwrap();
    activeBillRef.current = result.data.bill;
    setActiveBill(result.data.bill);
    return result.data.bill;
  };

  const runDraftAction = async (type, fields = {}) => {
    const undoing = type === 'undo_last_action';
    if (undoing) setBillBusy(true);
    // A failed pending edit must never turn Undo into an undo of an earlier item.
    const ready = undoing ? draftQueue.current : draftQueue.current.catch(() => {});
    const operation = ready.then(async () => {
      const bill = activeBillRef.current;
      if (!bill) return;
      const result = await commandCounterBill({ id: bill._id, type, version: bill.version,
        actionKey: crypto.randomUUID(), ...fields }).unwrap();
      restoreBill(result.data.bill, { preserveForm: true });
      setOverallDiscount(result.data.bill.discountMinor ? String(result.data.bill.discountMinor / 100) : '');
      if (undoing) setAnnouncement('Last bill change undone.');
    });
    draftQueue.current = operation;
    try { await operation; }
    catch (error) {
      if (undoing) setCanUndo(false);
      setBillError(error?.data?.message || 'Bill action could not be saved.');
    } finally {
      if (undoing) setBillBusy(false);
    }
  };

  const holdCurrentBill = async () => {
    if ((!cart.length && !activeBill) || billBusy || retryPending || submitting || checkoutInFlight.current) return false;
    setBillBusy(true);
    try {
      await draftQueue.current;
      let heldBill;
      if (activeBillRef.current) heldBill = await saveActiveBill('held');
      else {
        holdCreateKey.current ||= crypto.randomUUID();
        const result = await createCounterBill({ actionKey: holdCreateKey.current, displayName: customerName.trim() }).unwrap();
        const held = await changeCounterBill({ id: result.data.bill._id, version: result.data.bill.version,
          actionKey: crypto.randomUUID(), displayName: customerName.trim(), status: 'held', lines: billLines() }).unwrap();
        heldBill = held.data.bill;
      }
      holdCreateKey.current = null;
      handleNewSale();
      setAnnouncement('Bill held and saved.');
      return heldBill;
    } catch (error) { setBillError(error?.data?.message || 'Could not hold bill. Retry online.'); return false; }
    finally { setBillBusy(false); }
  };

  const switchBill = async (bill) => {
    if (billNavigation.current || billBusy || retryPending || submitting || checkoutInFlight.current || String(activeBill?._id) === String(bill._id)) return;
    billNavigation.current = true;
    try {
      if (cart.length || activeBill) {
        if (!await holdCurrentBill()) return;
      }
      setBillBusy(true);
      const fresh = await getCounterBill(bill._id, false).unwrap();
      if (!['open', 'held'].includes(fresh.data.bill.status)) throw new Error('This bill was closed. Reload saved bills.');
      const resumed = await changeCounterBill({ id: fresh.data.bill._id, version: fresh.data.bill.version,
        actionKey: crypto.randomUUID(), status: 'open' }).unwrap();
      restoreBill(resumed.data.bill);
      setHeldOpen(false);
    } catch (error) { setBillError(error?.data?.message || 'Could not hold this bill.'); }
    finally { billNavigation.current = false; setBillBusy(false); }
  };

  const createNewBill = async () => {
    if (billNavigation.current || billBusy || retryPending || submitting || checkoutInFlight.current) return;
    billNavigation.current = true;
    try {
      const heldBill = (cart.length || activeBill) ? await holdCurrentBill() : null;
      if ((cart.length || activeBill) && !heldBill) return;
      setBillBusy(true);
      newBillKey.current ||= crypto.randomUUID();
      const result = await createCounterBill({ actionKey: newBillKey.current, displayName: '', previousBillId: heldBill?._id }).unwrap();
      newBillKey.current = null;
      setHeldOpen(false);
      restoreBill(result.data.bill);
      setAnnouncement('New bill ready. Add items or enter a customer name.');
    } catch (error) { setBillError(error?.data?.message || 'Could not create a bill. Retry online.'); }
    finally { billNavigation.current = false; setBillBusy(false); }
  };


  const handleSubmit = async () => {
    if (submitting || billBusy || billOrder || retryAt > Date.now() || checkoutInFlight.current) return;
    setPendingScan('');
    setBillError(null);
    let payload;
    if (!retryPending) {
      if (!cart.length) return toast.error('Cart is empty');
      if (paymentMethod === 'counter' && (tenderMinor == null || tenderMinor < Math.round(grandTotal * 100))) {
        setBillError('Enter cash received at least equal to the bill total.'); return;
      }
      if (paymentMethod === 'pending' && !activeBill) { setBillError('Choose a saved bill before handing over with payment pending.'); return; }
      if (grandTotal <= 0 || cart.some((item) => !item.measurement && +(item.price * (1 - item.discount / 100)).toFixed(2) <= 0)) {
        setBillError('Discount must be less than the price. The bill total must be greater than zero.');
        return;
      }

      const name = customerName.trim();
      const errors = {};
      if (paymentError) { setBillError(paymentError); return; }
      if (isUdhar && !udharCustomer) {
        errors.customerPhone = 'Select a customer account for Udhar.';
      } else if (phone && !isValidPhone) {
        errors.customerPhone = 'Enter a valid 10-digit Indian mobile number.';
      }
      setCustomerErrors(errors);
      if (Object.keys(errors).length) { return; }

      payload = {
        items: cart.map((item) => item.measurement ? {
          productId: item.productId, variantId: item.variantId,
          ...(item.amountMinor ? { amountMinor: item.amountMinor,
            ...(item.actualQuantityBase && { actualQuantityBase: item.actualQuantityBase,
              confirmActualMeasurement: true }) } : { quantityBase: item.quantityBase }),
        } : ({
          productId: item.productId,
          variantId: item.variantId,
          qty: item.qty,
          price: +(item.price - (item.price * (item.discount || 0)) / 100).toFixed(2),
        })),
        paymentMethod: isUdhar ? 'credit' : ['split', 'pending'].includes(paymentMethod) ? 'counter' : paymentMethod,
        ...(paymentMethod === 'pending' && { counterPending: true }),
        ...(isUdhar && { udharCustomerId: udharCustomer._id }),
        ...(!isUdhar && name && { customerName: name }),
        ...(phone && { customerPhone: phone }),
        overallDiscount: overallDiscountAmt,
        saleType,
        ...(saleType === 'parcha' && { packingAssigneeId }),
      };
    }

    checkoutInFlight.current = true;
    setCheckoutPreparing(true);
    try {
      if (!retryPending) await draftQueue.current;
      if (!retryPending && activeBillRef.current &&
          (activeBillRef.current.discountMinor || 0) !== Math.round(overallDiscountAmt * 100)) {
        const bill = activeBillRef.current;
        const discount = await commandCounterBill({ id: bill._id,
          type: overallDiscountAmt ? 'apply_discount' : 'remove_discount', version: bill.version,
          actionKey: crypto.randomUUID(), ...(overallDiscountAmt && { amount: overallDiscountAmt }) }).unwrap();
        activeBillRef.current = discount.data.bill;
        setActiveBill(discount.data.bill);
      }
      if (!retryPending && activeBillRef.current) {
        const saved = await saveActiveBill();
        if (saved.totals && saved.totals.grandTotalMinor !== Math.round(grandTotal * 100))
          throw new Error('Bill total changed. Review the latest bill before checkout.');
        payload.billId = saved._id;
        payload.billVersion = saved.version;
      }
      // The first tap can still be creating the draft when checkout starts.
      if (!retryPending && (payload.billId || isSplit || paymentMethod === 'pending' || cart.some((item) => item.measurement))) {
        payload.payments = { cash: cashMinor / 100, upi: upiMinor / 100 };
      }
      const res = await submit(payload);
      if (res) {
        // Confirmed bills must not return as an unsubmitted draft after restart.
        handleNewSale();
        setBillOrder(res.data.order);
        const latest = await refetchBills();
        const previous = latest.data?.data?.bills?.find((bill) => bill.active);
        if (previous) restoreBill(previous);
      }
    } catch (err) {
      if (err?.status === 429) return;
      if (err?.status === 409 && err?.data?.message === 'Bill changed on another device. Reload it.') {
        const id = activeBillRef.current?._id || payload?.billId || pendingPayload?.billId;
        if (id) {
          try {
            const latest = await getCounterBill(id, false).unwrap();
            const bill = latest.data.bill;
            if (sameCheckoutDraft(bill, payload || pendingPayload, Math.round(grandTotal * 100))) {
              activeBillRef.current = bill;
              setActiveBill(bill);
              setBillError('Saved bill refreshed. Review the total, then collect payment again.');
            } else if (['open', 'held'].includes(bill.status)) {
              setConflictedBill(bill);
              setBillError('Saved bill changed. Load and review it before checkout.');
            } else setBillError('This bill is already closed. Check Orders for its receipt.');
          } catch { setBillError('Saved bill changed. Reload this page and review the bill before checkout.'); }
        } else setBillError('Saved bill changed. Reload this page and review the bill before checkout.');
        return;
      }
      const fieldErrors = Object.fromEntries(
        (err?.data?.errors ?? [])
          .filter(({ field }) => field === 'customerName' || field === 'customerPhone')
          .map(({ field, message }) => [field, message])
      );
      if (Object.keys(fieldErrors).length) {
        setCustomerErrors(fieldErrors);
      } else {
        setBillError(err?.data?.message || 'Failed to create order');
      }
    } finally { checkoutInFlight.current = false; setCheckoutPreparing(false); }
  };

  const handleNewSale = () => {
    setVoicePdfOrderId(null);
    setCanUndo(false);
    draftRevision.current += 1;
    activeBillRef.current = null;
    draftCreateKey.current = null;
    const nextScope = crypto.randomUUID();
    try { sessionStorage.setItem(saleScopeKey, nextScope); } catch { /* Current tab remains usable. */ }
    setSaleScope(nextScope);
    cartRef.current = [];
    setMobileSheet('');
    setActiveBill(null);
    setActiveBillId('');
    setBillOrder(null);
    setConflictedBill(null);
    setCart([]);
    setCustomerName('');
    setCustomerPhone('');
    setCustomerErrors({});
    setOverallDiscount('');
    setPaymentMethod('counter');
    setCashAmount('');
    setReceivedCash('');
    setUpiAmount('');
    setSelectedCustomer(null);
    setAccountSearch('');
    setAccountPage(1);
    setSaleType('instant');
    setPackingAssigneeId(user?._id || null);
    setBillError(null);
    setSearch('');
    setPendingScan('');
    setAnnouncement('Ready for a new bill');
    searchInput.current?.focus();
  };

  // Only return to the first match when the search bar has pinned during a scroll.
  const revealCatalog = () => {
    const row = searchInput.current?.closest('.pos-search-row');
    const catalog = row?.parentElement;
    if (catalog && row.getBoundingClientRect().top > catalog.getBoundingClientRect().top + 1) {
      catalog.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  };

  const changeQuery = (value) => {
    revealCatalog();
    setSearch(value);
    setCatalogPage(1);
    setPendingScan('');
  };

  const PAYMENT_OPTIONS = [
    { value: 'counter', label: t('cash') },
    { value: 'upi_id', label: t('upi') },
    { value: 'split', label: t('split') },
    { value: 'credit', label: t('credit') },
    { value: 'pending', label: t('pending') },
  ];

  return (
    <div className="pos-workspace pos-live">
      <div className="pos-content" role="region" aria-label="Sale items and payment" tabIndex={0}>
      <header className="page-header pos-live-header">
        <h1>{t('title')}</h1>
        <label className="pos-live-language"><span>Language</span><select className="input" value={language} disabled={changingLanguage}
          onChange={async (event) => { try { await updateProfile({ uiPreferences: { language: event.target.value } }).unwrap(); }
            catch (error) { setBillError(error?.data?.message || 'Language could not be saved.'); } }}>
          {POS_LANGUAGES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </select></label>
        <section className="pos-bill-tools" aria-label="Customer bills">
          <button type="button" className="btn-secondary pos-bills-open" aria-haspopup="dialog" aria-expanded={heldOpen}
            title="Customer bills and pending payments" onClick={() => setHeldOpen(true)}>
            <Receipt size={17} /> Bills <span>{billsError ? '!' : `${heldCount} held`}</span>
          </button>
          <button type="button" className="btn-secondary" disabled={queueBusy} onClick={createNewBill}>+ Quick Sale</button>
          <button type="button" className="btn-secondary" disabled={queueBusy} onClick={createNewBill}>+ New bill</button>
        </section>
        <section className="pos-voice-bar" data-state={voiceControl.status} ref={voiceBar} aria-label="Voice selling">
          <div className="pos-voice-heading"><strong><Mic size={19} /> Voice</strong><span>Speak to update the saved bill</span></div>
          <RealtimeChoice selected={useRealtime} onChange={setUseRealtime} busy={voiceControl.status !== 'idle'} />
          <VoicePanel key={`${store?._id}:${user?._id}`} billId={String(activeBill?._id || '')}
            externalFeedback products={products} consentKey={`pos-voice-consent:${store?._id}:${user?._id}`}
            scopeKey={`${store?._id}:${user?._id}`}
            disabled={draftLocked || (useRealtime && Boolean(cart.length && !activeBill))}
            onOperationResult={async (result) => {
              setCommandResult(result);
              if (result.status !== 'applied') return;
              try {
                await draftQueue.current;
                if (result.finalized) { handleNewSale(); setBillOrder(result.order); }
                else if (result.order) setBillOrder(result.order);
                if (result.order && result.downloadPdf) setVoicePdfOrderId(String(result.order._id));
                else if (result.bill) restoreBill(result.bill);
                const latest = await refetchBills();
                if (latest.data?.data?.bills) {
                  setAuthoritativeBills(latest.data.data.bills);
                  if (result.finalized || result.bill?.status === 'held' || result.bill?.status === 'void') {
                    const resumed = latest.data.data.bills.find((bill) => bill.active);
                    if (resumed) restoreBill(resumed);
                    else if (!result.order) handleNewSale();
                  }
                }
              } catch { setBillError('Voice saved, but bill refresh failed. Reload saved bills.'); }
            }}
            onControlState={setVoiceControl} />
          {commandResult && <div role={commandResult.status === 'error' || commandResult.status === 'clarify' ? 'alert' : 'status'} className="pos-command-feedback">
            <div className="pos-feedback-content">{commandResult.message || (commandResult.status === 'added' ? `${commandResult.count} item${commandResult.count === 1 ? '' : 's'} added to ${commandResult.bill?.displayName || 'Quick Sale'} draft.` :
              commandResult.status === 'held' ? 'Bill held.' : commandResult.status === 'resumed' ? 'Bill resumed.' : commandResult.status === 'lookup' ?
                `${commandResult.product} · ${commandResult.variant}: ₹${(commandResult.rateMinor / 100).toFixed(2)}, stock ${commandResult.stock}` : 'Review the bill.')}
            {commandResult.transcript && <p lang="hi">सुना: {commandResult.transcript}</p>}
            {commandResult.candidates?.length > 0 && <ul>{commandResult.candidates.map((candidate, index) =>
              <li key={`${candidate.variantId || candidate.variant}-${index}`}>{candidate.product} · {candidate.variant}</li>)}</ul>}</div>
            <button type="button" aria-label="Dismiss voice feedback" onClick={() => setCommandResult(null)}><X size={15} /></button>
          </div>}
        </section>
      </header>
      <Modal isOpen={heldOpen} onClose={() => setHeldOpen(false)} title="Customer bills & pending payments" size="lg"
        className="pos-live-held-modal" overlayClassName="pos-live-edit-overlay">
        <CustomerBillQueue bills={bills} activeBillId={activeBill?._id} hasLocalCart={Boolean(cart.length && !activeBill)}
          loading={billsLoading} error={billsError} busy={queueBusy}
          onSelect={switchBill} onNew={createNewBill} onQuick={createNewBill} onRetry={refetchBills} />
        {activeBill && <div className="pos-live-held-actions">
          <button type="button" className="btn-secondary" disabled={billBusy || retryPending}
            onClick={async () => { if (await holdCurrentBill()) setHeldOpen(false); }}>Hold current bill</button>
          <button type="button" className="btn-secondary" aria-pressed={paymentMethod === 'pending'} onClick={() => { setPaymentMethod('pending'); setHeldOpen(false); }}>Hand over · payment pending</button>
          <button type="button" className="btn-secondary" onClick={() => setCancelDraftOpen(true)}>{t('cancel')}</button>
        </div>}
        {recentOrders?.data?.filter((order) => order.counterBillId && order.settlement?.pending > 0).map((order) =>
          <section key={order._id} className="pos-live-settlement" aria-label="Pending counter settlement">
            <strong>{order.orderNumber}</strong><span>Payment pending ₹{Number(order.settlement.pending).toFixed(2)}</span>
            <input className="input" type="number" min="0.01" step="0.01" aria-label={`Received for ${order.orderNumber}`}
              value={settlementAmounts[order._id] ?? order.settlement.pending}
              onChange={(event) => setSettlementAmounts((current) => ({ ...current, [order._id]: event.target.value }))} />
            {['cash', 'upi'].map((method) => <button type="button" className="btn-secondary" key={method} onClick={async () => {
              const amount = Number(settlementAmounts[order._id] ?? order.settlement.pending);
              if (!Number.isFinite(amount) || amount <= 0 || amount > order.settlement.pending) { setBillError('Enter an amount within the pending balance.'); return; }
              try { const result = await settleCounterBill({ id: order.counterBillId, actionKey: crypto.randomUUID(), method, amount }).unwrap();
                if (billOrder?._id === order._id) setBillOrder(result.data.order);
                toast.success('Payment recorded');
              } catch (error) { setBillError(error?.data?.message || 'Could not record payment. Check the bill before retrying.'); }
            }}>Record {method.toUpperCase()}</button>)}
          </section>)}
      </Modal>
      <Modal isOpen={cancelDraftOpen} onClose={() => setCancelDraftOpen(false)} title="Cancel draft?" overlayClassName="pos-live-edit-overlay">
        <p>Reserved stock will be released when this draft is cancelled.</p><div className="pos-live-confirm-actions">
          <button type="button" className="btn-secondary" onClick={() => setCancelDraftOpen(false)}>Keep bill</button>
          <button type="button" className="btn-primary" disabled={billBusy} onClick={async () => {
            setBillBusy(true);
            try { await changeCounterBill({ id: activeBill._id, version: activeBill.version,
              actionKey: crypto.randomUUID(), status: 'void' }).unwrap(); handleNewSale(); setCancelDraftOpen(false); setHeldOpen(false); }
            catch (error) { setBillError(error?.data?.message || 'Could not cancel draft.'); }
            finally { setBillBusy(false); }
          }}>Cancel draft</button></div>
      </Modal>
      <Modal isOpen={clearBillOpen} onClose={() => setClearBillOpen(false)} title="Clear bill?" overlayClassName="pos-live-edit-overlay">
        <p>Remove every item from this bill?</p><div className="pos-live-confirm-actions">
          <button type="button" className="btn-secondary" onClick={() => setClearBillOpen(false)}>Keep items</button>
          <button type="button" className="btn-primary" onClick={() => { runDraftAction('clear_draft'); setClearBillOpen(false); }}>Clear bill</button>
        </div>
      </Modal>
      <Modal isOpen={Boolean(packEdit)} onClose={() => setPackEdit(null)} title={packEdit ? `Edit ${packEdit.name} · ${packEdit.variantName}` : 'Edit item'} overlayClassName="pos-live-edit-overlay">
        {packEdit && <form className="pos-live-pack-edit" onSubmit={(event) => {
          event.preventDefault();
          setQty(packEdit.id, packEdit.qty);
          setPackEdit(null);
        }}>
          <label>Quantity<input className="input" type="number" min="1" max={Math.min(packEdit.maxStock, 1000)} step="1" inputMode="numeric"
            value={packEdit.qty} onChange={(event) => setPackEdit((current) => ({ ...current, qty: event.target.value }))} /></label>
          <button type="submit" className="btn-primary">Save item</button>
        </form>}
      </Modal>
      <p className="sr-only" aria-live="polite">{announcement}</p>
      <div className="pos-layout grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,23rem)]">
      {/* Left: Search + results */}
      <fieldset className="pos-items flex flex-col gap-3 min-w-0" disabled={draftLocked} aria-label="Bill items">
        <section className="pos-catalog-section space-y-3" aria-label="Choose items">
          <div className="pos-search-row">
            <div className="pos-search-field">
              <button type="button" aria-label="Search products" onClick={() => { revealCatalog(); searchInput.current?.focus(); setShowFavorites(!showFavorites); }}><Search size={18} /></button>
              <input id="pos-product-search" ref={searchInput} type="search" value={search} aria-busy={Boolean(searchPending)}
                onFocus={() => setShowFavorites(true)}
                onChange={(e) => changeQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key !== 'Enter' || !search.trim()) return; e.preventDefault(); setPendingScan(search.trim()); }}
                placeholder={t('search')} title={t('searchHint')} aria-label="Search products" />
              {searchPending && <span role="status" aria-label="Searching products" className="pos-search-spinner" />}
              {search && <button type="button" aria-label="Show all items" onClick={() => {
                changeQuery(''); searchInput.current?.focus();
              }}><X size={16} /></button>}
            </div>
            <div className="pos-live-search-actions">
              <button type="button" title="Price check" aria-label="Price check" aria-expanded={showPriceCheck}
                onClick={() => { revealCatalog(); setShowPriceCheck((value) => !value); }}><BadgeIndianRupee size={20} /></button>
              <button type="button" aria-label="Scan barcode" onClick={() => searchInput.current?.focus()}><Barcode size={20} /></button>
            </div>
          </div>
          {showFavorites && !search && favorites.length > 0 && <section className="card p-3 space-y-2" aria-label="Saved item shortcuts">
          {[['Favorites', favorites]].map(([heading, entries]) => <div key={heading}>
            <h2 className="text-xs font-semibold text-slate-400">{heading}</h2>
            <div className="flex flex-wrap gap-2 mt-1">{entries.map((item) => <button type="button" className="btn-secondary text-xs" key={item.variantId} onClick={() => { changeQuery(item.search); searchInput.current?.focus(); }} title="Show current price and stock before adding">{item.label}</button>)}</div>
          </div>)}
        </section>}
          <div className="pos-live-filters" role="group" aria-label="Product filters">{[
            ['popular', 'Frequently sold'], ['loose', 'Loose products'], ['pack', 'Packaged products'], ['all', 'All products'],
          ].map(([value, label]) => <button type="button" key={value} aria-label={label} aria-pressed={catalogFilter === value}
            onClick={() => setCatalogFilter(value)}><span>{label}</span><span className="pos-filter-short" aria-hidden="true">
              {{ popular: 'Frequent', loose: 'Loose', pack: 'Packed', all: 'All' }[value]}</span></button>)}</div>
          {showPriceCheck && <div className="card p-3 text-sm" role="region" aria-label="Current price and stock"><p>Search a product or scan its barcode above. Current prices and available stock are shown below. No item is added until you tap its pack.</p></div>}
          {searchError && !activeQuery.currentData && <div className="workspace-feedback text-sm">
            <p role="alert">{searchError.data?.message || 'Could not load items. Check your connection and try again.'}</p>
            <button type="button" disabled={searchRetrySeconds > 0 || searching} onClick={retrySearch} className="workspace-link">
              {searchRetrySeconds > 0 ? 'Retry shortly' : 'Try again'}
            </button>
            {products.length > 0 && <p>Previously loaded items are shown below. Stock and prices are checked when saving.</p>}
          </div>}
          {!online && <p role="status" className="workspace-feedback text-sm">Offline. Saved items may be visible; checkout needs a connection and server confirmation.</p>}
          <CounterCatalog products={shownProducts} language={language} onAdd={addToCart} onPreset={(product, variant, mode, value) => addMeasuredLine({ product, variant }, mode, value, '', null)} quantities={quantities} favorites={favorites} onToggleFavorite={toggleFavorite} />
          {!searchPending && !searchError && !shownProducts.length && <p className="card p-5 text-sm text-slate-500" role="status">
            {products.length ? 'No items in this category on this page. Try All products.' :
              search.trim() ? 'No items found. Try a name or barcode.' : 'No items yet. Add your first item from Products.'}
          </p>}
          <Modal isOpen={Boolean(measuredChoice)} onClose={() => { setMeasuredChoice(null); setEditingLineId(null); }} title={measuredChoice ? `${measuredChoice.product.name} · ${measuredChoice.variant.name}` : 'Measured item'} className="pos-live-measured-modal" overlayClassName="pos-live-edit-overlay">
          {measuredChoice && <div className="card p-4 space-y-3" role="group" aria-label="Measured item">
            <h3 className="font-semibold">{measuredChoice.product.name} · {measuredChoice.variant.name}</h3>
            <p className="text-xs text-slate-400">Rate ₹{((measuredChoice.variant.measurement.rate.offerMinor ?? measuredChoice.variant.measurement.rate.retailMinor) / 100).toFixed(2)} per {measuredChoice.variant.measurement.dimension === 'mass' ? 'kg' : 'liter'}. Available {measuredChoice.variant.measurement.dimension === 'mass' ? `${measuredChoice.variant.stock / 1000} g` : `${measuredChoice.variant.stock} mL`}.</p>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary" aria-pressed={measuredMode === 'quantity'} onClick={() => { setMeasuredMode('quantity'); setMeasuredValue(''); setActualValue(''); }}>By quantity</button>
              <button type="button" className="btn-secondary" aria-pressed={measuredMode === 'amount'} onClick={() => { setMeasuredMode('amount'); setMeasuredValue(''); }}>By amount</button>
            </div>
             <Input label={measuredMode === 'amount' ? 'Exact sale amount (₹)' : `Quantity (${measuredChoice.variant.measurement.dimension === 'mass' ? 'grams' : 'mL'})`}
              type="number" min="0" step={measuredMode === 'amount' ? '0.01' : measuredChoice.variant.measurement.dimension === 'mass' ? '0.001' : '1'}
              value={measuredValue} onChange={(e) => setMeasuredValue(e.target.value)} />
             {measuredMode === 'amount' && <Input label={`Actual measured quantity (${measuredChoice.variant.measurement.dimension === 'mass' ? 'grams' : 'mL'}, optional)`}
              type="number" min="0" step={measuredChoice.variant.measurement.dimension === 'mass' ? '0.001' : '1'}
              value={actualValue} onChange={(e) => setActualValue(e.target.value)} />}
            {measuredError && <p role="alert" className="text-xs text-red-400">{measuredError}</p>}
             <div className="flex flex-wrap gap-2" aria-label="Measured presets">{(measuredMode === 'amount' ? ['5', '10', '20', '50'] : ['250', '500', '1000']).map((preset) => <button type="button" className="btn-secondary text-xs" key={preset} onClick={() => setMeasuredValue(preset)}>{measuredMode === 'amount' ? `₹${preset}` : `${preset} ${measuredChoice.variant.measurement.dimension === 'mass' ? 'g' : 'mL'}`}</button>)}</div>
             <div className="flex gap-2"><button type="button" className="btn-primary" onClick={() => addMeasuredLine()}>{editingLineId ? 'Save item' : 'Add measured item'}</button>
              <button type="button" className="btn-secondary" onClick={() => setMeasuredChoice(null)}>Cancel</button></div>
          </div>}
          </Modal>
          {cart.length >= 100 && <p role="status" className="text-sm text-amber-600">This bill has 100 different packs. Start another bill for additional items.</p>}
          {(catalogPage > 1 || (activeQuery.currentData?.meta?.totalPages ?? 1) > catalogPage) && <div className="flex items-center justify-between gap-2">
            <button type="button" className="btn-secondary" disabled={catalogPage <= 1 || searching} onClick={() => { revealCatalog(); setCatalogPage((page) => page - 1); }}>Previous items</button>
            <span className="text-sm">Page {catalogPage}</span>
            <button type="button" className="btn-secondary" disabled={searching || catalogPage >= (activeQuery.currentData?.meta?.totalPages ?? catalogPage)} onClick={() => { revealCatalog(); setCatalogPage((page) => page + 1); }}>More items</button>
          </div>}
          {search.trim() && (searchQuery.currentData?.meta?.total ?? 0) > 24 && <p className="text-sm text-slate-500">More items match. Enter a fuller name or barcode.</p>}
        </section>

      </fieldset>

      <aside className={cn('pos-summary', mobileSheet && 'pos-summary-open')} data-sheet={mobileSheet || undefined} aria-label="Bill and payment">
        <div className="pos-live-sheet-header">
          <div className="pos-live-sheet-tabs" role="group" aria-label="Bill sections">
            <button type="button" aria-pressed={mobileSheet === 'bill'} onClick={() => setMobileSheet('bill')}>Items ({cart.length})</button>
            <button type="button" aria-pressed={mobileSheet === 'payment'} onClick={() => setMobileSheet('payment')}>Payment</button>
          </div>
          <button type="button" className="pos-live-sheet-close" onClick={() => setMobileSheet('')}>Close</button>
        </div>
        <fieldset id="pos-bill" className="card pos-live-cart" disabled={draftLocked} tabIndex={-1} aria-label="Customer bill">
          <p className="pos-active-customer">{customerName.trim() || activeBill?.displayName || 'Quick Sale'}{activeBill && <small> · {activeBill.status === 'held' ? 'Held bill' : 'Saved bill'}</small>}</p>
          <h2><ShoppingCart size={19} /> {t('items')} ({cart.length})</h2>
          {cart.length ? <div className="pos-cart-list">{cart.map((item) =>
            <CartRow key={item.id} item={item} onQty={updateQty} onEdit={editLine} onRemove={removeItem}
              onDiscount={setItemDiscount} onSetQty={setQty} />)}</div>
            : <p className="pos-live-empty">Tap a product to start a bill.</p>}
          <div className="pos-live-cart-tools">
            <button type="button" disabled={!canUndo || draftLocked} onClick={() => runDraftAction('undo_last_action')}><Undo2 size={15} /> {t('undo')}</button>
            <button type="button" disabled={!cart.length || billBusy || retryPending} onClick={holdCurrentBill}><Clock3 size={15} /> {t('hold')}</button>
            <button type="button" disabled={!cart.length || draftLocked} onClick={() => setClearBillOpen(true)}><Trash2 size={15} /> Clear bill</button>
          </div>
          <button type="button" className="pos-live-discount-toggle" aria-expanded={showBillOptions} onClick={() => setShowBillOptions((value) => !value)}>Bill discount {showBillOptions ? '−' : '+'}</button>
          {showBillOptions && <label className="pos-live-discount">Discount ₹
            <input type="number" inputMode="decimal" aria-label="Bill discount" min="0" value={overallDiscount}
              onChange={(event) => setOverallDiscount(event.target.value)}
              onBlur={() => runDraftAction(overallDiscount ? 'apply_discount' : 'remove_discount',
                overallDiscount ? { amount: overallDiscount } : {})}
              placeholder="0" className="input" />
          </label>}
          <div className="pos-live-cart-total"><span>{t('total')}</span><strong>₹{grandTotal.toFixed(2)}</strong></div>
        </fieldset>
        {mobileSheet === 'bill' && <button type="button" className="pos-live-bill-next" disabled={!cart.length}
          onClick={() => setMobileSheet('payment')}>Continue to payment · ₹{grandTotal.toFixed(2)}</button>}
        <div className="pos-summary-scroll">
        <fieldset className="pos-summary-details" disabled={draftLocked} aria-label="Bill details">
          <section id="pos-payment" tabIndex={-1} className="card pos-summary-card pos-payment" aria-label="Payment options">
            <div className="pos-payment-controls">
            <div className="space-y-2 min-w-0">
             <h2 className="text-sm font-bold">{t('payment')}</h2>
            <div className="flex gap-2">
              {PAYMENT_OPTIONS.filter((opt) => ['counter', 'upi_id', 'credit', 'split'].includes(opt.value)).map((opt) => <button key={opt.value} type="button" aria-pressed={paymentMethod === opt.value}
                onClick={() => { setPaymentMethod(opt.value); setCustomerErrors({}); }}
                className={cn('pos-option flex-1 rounded-lg border text-sm font-semibold', paymentMethod === opt.value
                  ? 'border-gold-500/50 bg-gold-500/15 text-gold-400' : 'border-navy-600 text-slate-400')}>
                {opt.label}
              </button>)}
            </div>
            </div>
            {isSplit && <div className="space-y-3">
              <p className="text-xs text-slate-500">Enter what you receive now. The rest goes to Udhar.</p>
              <div className="grid grid-cols-2 gap-3">
                <Input name="cashAmount" label="Cash received (₹)" type="number" min="0" step="0.01" value={cashAmount} placeholder="0.00" onChange={(e) => setCashAmount(e.target.value)} />
                <Input name="upiAmount" label="UPI received (₹)" type="number" min="0" step="0.01" value={upiAmount} placeholder="0.00" onChange={(e) => setUpiAmount(e.target.value)} />
              </div>
              <div className="pos-udhar-total"><span>Remaining Udhar</span><strong>₹{pendingAmount.toFixed(2)}</strong></div>
              {paymentError && <p role="alert" className="text-xs text-red-400">{paymentError}</p>}
            </div>}
            {paymentMethod === 'counter' && <div className="pos-live-cash">
              <label>Amount received (₹)<input className="input" type="number" min="0" step="0.01" inputMode="decimal"
                value={receivedCash} placeholder={grandTotal.toFixed(2)} onChange={(event) => setReceivedCash(event.target.value)} /></label>
              <div className="pos-live-denominations">{[grandTotal, 50, 100, 200].filter((amount, index, all) => amount >= grandTotal && all.indexOf(amount) === index).map((amount) =>
                <button type="button" key={amount} onClick={() => setReceivedCash(String(amount))}>{amount === grandTotal ? 'Exact amount' : `₹${amount}`}</button>)}</div>
              <p>Change <strong>₹{cashChange.toFixed(2)}</strong></p>
            </div>}
            </div>
            <details className="pos-live-packing"><summary>Packing & handover</summary>
            <div className="space-y-2 min-w-0">
            <div className="flex gap-2">
              {[{ value: 'instant', label: 'Instant Sale' }, { value: 'parcha', label: 'Needs packing' }].map((opt) =>
                <button key={opt.value} type="button" disabled={opt.value === 'parcha' && cart.some((item) => item.measurement)} aria-pressed={saleType === opt.value} onClick={() => setSaleType(opt.value)}
                  className={cn('pos-option flex-1 rounded-lg border text-xs font-semibold', saleType === opt.value
                    ? 'border-gold-500/50 bg-gold-500/10 text-gold-400' : 'border-navy-600 text-slate-400')}>
                  {opt.label}
                </button>)}
            </div>
            </div>
            {isUdhar && <p className="text-xs text-slate-500">Select a customer account below for the remaining amount.</p>}
            {saleType === 'instant' ? <p className="text-xs text-slate-500">Items are ready and being handed over now. Your name and the handover time will be recorded.</p> : <div className="space-y-3">
              <p className="text-xs text-slate-500">Stock is reserved. This bill stays in Pack Orders until packing, verification and handover are complete.</p>
              {hasPermission(user, PERMISSIONS.ORDERS_ASSIGN) && hasPermission(user, PERMISSIONS.STAFF_VIEW)
                ? <WorkAssigneePicker kind="packing" current={packingAssigneeId === user?._id ? user : packingAssigneeId} onSave={setPackingAssigneeId} draft />
                : <label className="text-sm">Packing assignment<select className="input mt-2" value={packingAssigneeId || ''} onChange={(e) => setPackingAssigneeId(e.target.value || null)}><option value={user?._id}>I will pack</option><option value="">Assign later</option></select></label>}
            </div>}
            </details>
          </section>
           <section className="card pos-summary-card pos-customer" aria-label="Customer details">
             {isUdhar ? <h2 className="text-sm font-bold flex items-center gap-1.5"><User size={14} />{t('customer')}</h2> : <button type="button" className="workspace-link text-sm" aria-expanded={showCustomer} onClick={() => setShowCustomer((value) => !value)}><User size={14} />{t('customer')} (optional) {showCustomer ? '−' : '+'}</button>}
            {isUdhar ? <div className="space-y-3">
              <Input name="accountSearch" label="Search customer by name or phone" maxLength={80} value={accountSearch}
                placeholder="Name or mobile number" onChange={(e) => { setAccountSearch(e.target.value); setAccountPage(1); setCustomerErrors({}); }} />
              <label className="block text-sm" htmlFor="pos-udhar-account">Select Udhar account *</label>
              <select id="pos-udhar-account" className="input w-full" value={udharCustomer?._id || ''} required
                aria-invalid={Boolean(customerErrors.customerPhone)} aria-describedby={customerErrors.customerPhone ? 'pos-account-error' : undefined}
                onChange={(e) => { const customer = accountOptions.find((option) => option._id === e.target.value) || null; setSelectedCustomer(customer); setCustomerPhone(customer?.phone || ''); setCustomerErrors({}); }}>
                <option value="">Choose a customer</option>
                {udharCustomer && !accountOptions.some((option) => option._id === udharCustomer._id) && <option value={udharCustomer._id}>{udharCustomer.name} · {udharCustomer.phone}</option>}
                {accountOptions.map((customer) => <option key={customer._id} value={customer._id}>{customer.name} · {customer.phone}</option>)}
              </select>
              {findingUdhar && !udharData && <p role="status" className="text-xs text-slate-500">Finding accounts…</p>}
              {udharError && !udharData && <div role="alert" className="text-xs text-red-400">Could not load accounts. <button type="button" onClick={refetchAccounts} className="workspace-link">Try again</button></div>}
              {!findingUdhar && !udharError && !accountOptions.length && <p className="text-xs text-slate-500">No matching accounts. Try a name or mobile number.</p>}
              {udharData?.meta?.totalPages > 1 && <div className="flex justify-between items-center text-xs gap-2"><button type="button" disabled={accountPage === 1 || findingUdhar} className="workspace-link" onClick={() => setAccountPage((page) => page - 1)}>Previous</button><span>Page {accountPage}</span><button type="button" disabled={!udharData.meta.hasNextPage || findingUdhar} className="workspace-link" onClick={() => setAccountPage((page) => page + 1)}>More accounts</button></div>}
              {customerErrors.customerPhone && <p id="pos-account-error" role="alert" className="text-xs text-red-400">{customerErrors.customerPhone}</p>}
              {udharCustomer && <div className="pos-account-selected text-sm"><strong>{udharCustomer.name}</strong><p className="text-xs text-slate-500">{udharCustomer.phone} · Existing due ₹{Number(udharCustomer.balance || 0).toFixed(2)}</p><p className="text-xs mt-1">Due after this bill: ₹{(Number(udharCustomer.balance || 0) + pendingAmount).toFixed(2)}</p></div>}
             </div> : showCustomer ? <div className="grid gap-3 grid-cols-2">
              {!isUdhar && <Input name="customerName" label="Customer name" maxLength={80} value={customerName}
                onChange={(e) => { setCustomerName(e.target.value); setCustomerErrors((previous) => ({ ...previous, customerName: undefined })); }}
                error={customerErrors.customerName} />}
              <Input name="customerPhone" label="Phone number" type="tel" value={customerPhone}
                onChange={(e) => { setCustomerPhone(e.target.value); setCustomerErrors((previous) => ({ ...previous, customerPhone: undefined })); }}
                error={customerErrors.customerPhone} />
             </div> : null}
            {isUdhar && hasPermission(user, PERMISSIONS.ACCOUNTING_MANAGE) && !udharCustomer && <a href={'/store/udhar?new=1&phone=' + encodeURIComponent(/^[6-9]\d{9}$/.test(accountSearch.trim()) ? accountSearch.trim() : phone) + '&name=' + encodeURIComponent(/\D/.test(accountSearch.trim()) ? accountSearch.trim() : '')} target="_blank" rel="noopener noreferrer" className="workspace-link">Create an Udhar account</a>}
          </section>
        </fieldset>
        </div>
        <div className="pos-checkout">
          {isSplit && <div className="flex justify-between gap-2 text-sm"><span className="text-slate-500">Receiving now</span><strong>₹{((cashMinor + upiMinor) / 100).toFixed(2)}</strong></div>}
          <div className="flex justify-between gap-2 text-sm"><span className="text-slate-500">{paymentMethod === 'pending' ? 'Pending settlement' : `Amount to ${isUdhar ? 'add to Udhar' : 'collect'}`}</span><strong>₹{(isUdhar ? pendingAmount : grandTotal).toFixed(2)}</strong></div>
          {billError && <p className="workspace-feedback text-sm" role="alert">{billError}</p>}
          {conflictedBill && <button type="button" className="workspace-link" onClick={() => restoreBill(conflictedBill)}>
            Load saved bill
          </button>}
          {retryPending && <p role="status" className="text-xs text-amber-300">{retryAt ? 'Request limit reached. The bill draft is intact.' : 'Could not confirm the bill. Retry to retrieve or complete the original sale.'}</p>}
          <a href="#pos-payment" className="workspace-link pos-payment-link">Payment <span className="font-normal text-slate-400">{PAYMENT_OPTIONS.find((option) => option.value === paymentMethod).label}</span></a>
          <button disabled={billBusy || (!cart.length && !retryPending) || checkoutPreparing || submitting || retrySeconds > 0 || Boolean(conflictedBill)} onClick={handleSubmit} className="btn-primary w-full min-h-12 text-base tabular-nums">
            {submitting ? <div role="status" aria-label="Saving bill" className="w-5 h-5 border-2 border-navy-700/30 border-t-navy-700 rounded-full animate-spin" />
               : <><CheckCircle2 size={18} /><span>{retrySeconds > 0 ? `Retry bill in ${retrySeconds}s` : retryPending ? 'Retry original bill' : paymentMethod === 'pending' ? t('pending') : isUdhar ? 'Create Udhar Bill' : t('checkout')}{!retryPending && grandTotal > 0 && <span className="pos-checkout-button-total"> · ₹{grandTotal.toFixed(2)}</span>}</span></>}
          </button>
        </div>
      </aside>
      </div>
      </div>
      {mobileSheet && <button type="button" className="pos-live-overlay" aria-label="Close bill" onClick={() => setMobileSheet('')} />}
      <div className="pos-live-mobile-bar"><button type="button" aria-label={voiceControl.status === 'idle' ? 'Start voice billing' : voiceControl.status === 'error' ? 'Reset voice billing' : 'Stop voice billing'}
        aria-pressed={voiceControl.status !== 'idle'} disabled={!voiceControl.enabled} onClick={() => voiceBar.current?.querySelector('.pos-voice-toggle')?.click()}>
          {voiceControl.status === 'idle' ? <Mic size={21} /> : <Square size={17} fill="currentColor" />}</button>
        <button type="button" onClick={() => setMobileSheet('bill')}><ShoppingCart size={18} /><span>{customerName.trim() || activeBill?.displayName || 'Customer bill'}<small>{cart.length} {cart.length === 1 ? 'item' : 'items'} · ₹{grandTotal.toFixed(2)}</small></span></button>
        <button type="button" disabled={!cart.length} onClick={() => setMobileSheet('payment')}>Pay ₹{grandTotal.toFixed(2)}</button></div>

      {/* Bill modal */}
      {billOrder && (
        <BillReceipt
          order={billOrder}
          store={store}
          autoDownloadPdf={voicePdfOrderId === String(billOrder._id)}
          onClose={handleNewSale}
          onNewSale={handleNewSale}
        />
      )}
    </div>
  );
}

export default LivePOSPage;
