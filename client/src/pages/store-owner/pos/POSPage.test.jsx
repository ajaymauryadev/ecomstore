import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import POSPage from './POSPage';

const { createOrder, getProducts, getAccounts, getBills, getBill, createBill, changeBill, commandBill, voiceOperation, downloadReceiptPdf } = vi.hoisted(() => ({
  createOrder: vi.fn(), getProducts: vi.fn(), getAccounts: vi.fn(), getBills: vi.fn(), getBill: vi.fn(), createBill: vi.fn(), changeBill: vi.fn(), commandBill: vi.fn(),
  downloadReceiptPdf: vi.fn().mockResolvedValue(undefined),
  voiceOperation: { fire: null },
}));
vi.mock('../../../components/pos/receiptPdf', () => ({ downloadReceiptPdf }));
vi.mock('../../../components/pos/VoicePOSPanel', async (importOriginal) => {
  const { default: Original } = await importOriginal();
  return { default: (props) => { voiceOperation.fire = props.onOperationResult; return <Original {...props} />; } };
});
vi.mock('../../../hooks/useNextPagePrefetch', () => ({ useNextPagePrefetch: vi.fn() }));
vi.mock('../../../offline/outbox', () => {
  const outboxMemory = new Map();
  return {
    outboxMemory, outboxKey: (account, scope) => JSON.stringify([account, scope]),
    saveIntent: async (record) => { outboxMemory.set(record.id, record); },
    removeIntent: async (id) => { outboxMemory.delete(id); },
  };
});

vi.mock('../../../hooks/useAuth', () => ({
  useAuth: () => ({ store: { _id: 'shop' }, user: { _id: 'cashier' } }),
}));
vi.mock('../../../features/auth/authApi', () => ({
  useUpdateProfileMutation: () => [vi.fn(), { isLoading: false }],
}));
vi.mock('../../../features/pos/posApi', () => ({
  useCreatePOSOrderMutation: () => [createOrder, {}],
  useGetPOSUdharCustomersQuery: getAccounts,
  useGetCounterBillsQuery: getBills,
  useLazyGetCounterBillQuery: () => [getBill],
  useCreateCounterBillMutation: () => [createBill],
  useChangeCounterBillMutation: () => [changeBill],
  useCommandCounterBillMutation: () => [commandBill],
  useGetPOSOrdersQuery: () => ({ data: { data: [] } }),
  useSettleCounterBillMutation: () => [vi.fn()],
  useRunPOSTextCommandMutation: () => [vi.fn(), { isLoading: false }],
  usePlanPOSCommandMutation: () => [vi.fn(), { isLoading: false }],
  useGetPOSVoiceStatusQuery: () => ({ data: { data: { ready: false, reason: 'Speech is unavailable.' } } }),
  useTranscribePOSVoiceMutation: () => [vi.fn()],
  useGetAssistantStatusQuery: () => ({ data: { data: { availability: { mode: 'server_disabled', freeReady: false } } } }),
}));
vi.mock('../../../features/products/productApi', () => ({
  useGetProductsQuery: getProducts,
}));

const rice = {
      _id: 'rice', name: 'Rice',
      variants: [{ _id: 'pack', name: '1 kg', unit: 'kg', barcode: '8901234', retailPrice: 100, stock: 10, isActive: true }],
};
beforeEach(() => {
  vi.clearAllMocks();
  getAccounts.mockReturnValue({ currentData: { data: [{ _id: 'account', name: 'Ajay', phone: '9876543210', balance: 20 }] } });
  getProducts.mockReturnValue({ currentData: { data: [rice] } });
  getBills.mockReturnValue({ data: { data: { bills: [] } }, isFetching: false,
    refetch: vi.fn().mockResolvedValue({ data: { data: { bills: [] } } }) });
  createOrder.mockReturnValue({ unwrap: async () => ({ data: { order: { orderNumber: 'ORD-001' } } }) });
  let bill = { _id: 'bill', version: 1, status: 'open', displayName: '', lines: [], discountMinor: 0 };
  const response = () => ({ data: { bill } });
  createBill.mockImplementation(() => ({ unwrap: async () => response() }));
  changeBill.mockImplementation(({ lines, displayName, status }) => ({ unwrap: async () => {
    bill = { ...bill, version: bill.version + 1, lines: lines ?? bill.lines,
      displayName: displayName ?? bill.displayName, status: status ?? bill.status };
    return response();
  } }));
  let undoLines = null;
  commandBill.mockImplementation(({ type, items, amount }) => ({ unwrap: async () => {
    if (type === 'replace_lines') undoLines = bill.lines;
    if (type === 'replace_lines') bill = { ...bill, lines: items.map((item) => ({ ...item,
      view: { name: item.productId === 'rice' ? 'Rice' : 'Sugar', variantName: item.variantId === 'pack' ? '1 kg' : 'Loose',
        basePrice: item.price, discountPercent: item.discountPercent || 0, lineMinor: item.amountMinor ||
          (item.qty ? Math.round(item.price * 100 * item.qty * (1 - (item.discountPercent || 0) / 100)) : 2700) } })) };
    if (type === 'clear_draft') bill = { ...bill, lines: [], discountMinor: 0 };
    if (type === 'apply_discount') bill = { ...bill, discountMinor: Math.round(Number(amount) * 100) };
    if (type === 'remove_discount') bill = { ...bill, discountMinor: 0 };
    if (type === 'undo_last_action') bill = { ...bill, lines: undoLines || [] };
    bill = { ...bill, version: bill.version + 1, canUndo: type !== 'undo_last_action' };
    return response();
  } }));
});

// These cases cover the database-backed checkout on the default POS route.
function renderLivePOS() {
  render(<POSPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Search products' }));
}

test('a committed voice result restores the authoritative bill without text or Apply controls', async () => {
  renderLivePOS();
  const saved = { _id: 'voice-bill', version: 2, canUndo: true, active: true, status: 'open', displayName: 'Ajay',
    discountMinor: 0, totals: { grandTotalMinor: 20000 }, lines: [{ lineId: 'voice-line',
      productId: 'rice', variantId: 'pack', qty: 2, price: 100,
      view: { name: 'Rice', variantName: '1 kg', basePrice: 100, lineMinor: 20000 } }] };
  await act(async () => voiceOperation.fire({ type: 'operation.result', status: 'applied',
    bill: saved, message: 'Jod diya.' }));
  expect(screen.getByRole('heading', { name: 'Bill Items (1)' })).toBeInTheDocument();
  expect(screen.getByRole('spinbutton', { name: 'Quantity of Rice 1 kg' })).toHaveValue(2);
  expect(screen.getByText('Jod diya.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Undo item' })).toBeEnabled();
  expect(commandBill).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /^Apply$/i })).not.toBeInTheDocument();
  expect(screen.queryByPlaceholderText(/command/i)).not.toBeInTheDocument();
});
test('shows the exact recognized words when voice cannot understand a command', async () => {
  renderLivePOS();
  await act(async () => voiceOperation.fire({ type: 'operation.result', status: 'clarify',
    message: 'शब्द सुने, लेकिन बिल का काम समझ नहीं आया।', transcript: 'बिस्रुके कि चीनी' }));
  expect(screen.getByText('सुना: बिस्रुके कि चीनी')).toBeInTheDocument();
});
test('a spoken PDF checkout downloads only the confirmed saved order', async () => {
  renderLivePOS();
  const order = { _id: 'voice-order', orderNumber: 'ORD-VOICE', createdAt: '2026-12-18T10:00:00Z',
    paymentStatus: 'paid', paymentMethod: 'counter', pricing: { subtotal: 20, grandTotal: 20 },
    items: [{ name: 'Rice', variantName: '1 kg', quantity: 1, price: 20, total: 20 }] };
  await act(async () => voiceOperation.fire({ type: 'operation.result', status: 'applied', finalized: true,
    downloadPdf: true, order, message: 'Bill saved.' }));
  await waitFor(() => expect(downloadReceiptPdf).toHaveBeenCalledTimes(1));
  expect(downloadReceiptPdf.mock.calls[0][1]).toBe('ORD-VOICE');
  expect(screen.getByRole('dialog', { name: 'Bill Generated' })).toBeInTheDocument();
});

test('keeps the cashier bill intact during a 429 countdown and retries the same bill once', async () => {
  vi.useFakeTimers();
  try {
    createOrder.mockReturnValueOnce({
      unwrap: async () => { throw { status: 429, data: { retryAt: Date.now() + 3000 } }; },
    }).mockReturnValueOnce({
      unwrap: async () => ({ data: { order: { orderNumber: 'ORD-001' } } }),
    });
    renderLivePOS();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Rice' } });
    await act(async () => vi.advanceTimersByTimeAsync(300));
    fireEvent.click(screen.getByRole('button', { name: /^Rice .* add/ }));
    fireEvent.click(screen.getByRole('button', { name: /Customer \(optional\)/ }));
    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'Test Buyer' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ }));
      for (let step = 0; step < 20; step += 1) await Promise.resolve(); });

    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('status')).toHaveTextContent('The bill draft is intact');
    expect(screen.getByText('Bill Items (1)')).toBeInTheDocument();
    expect(screen.getByLabelText('Customer name')).toHaveValue('Test Buyer');
    expect(screen.getByLabelText('Customer name')).toBeDisabled();
    const waiting = screen.getByRole('button', { name: 'Retry bill in 3s' });
    expect(waiting).toBeDisabled();
    fireEvent.click(waiting);
    expect(createOrder).toHaveBeenCalledTimes(1);

    await act(async () => vi.advanceTimersByTimeAsync(3000));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry original bill' })));
    expect(createOrder).toHaveBeenCalledTimes(2);
    expect(createOrder.mock.calls[1][0]).toEqual(createOrder.mock.calls[0][0]);
    expect(screen.getByRole('dialog', { name: 'Bill Generated' })).toHaveTextContent('ORD-001');
  } finally {
    vi.useRealTimers();
  }
});

test('refreshes an unchanged bill after a version conflict and submits with a new key', async () => {
  const stale = { status: 409, data: { message: 'Bill changed on another device. Reload it.' } };
  createOrder.mockReturnValueOnce({ unwrap: async () => { throw stale; } })
    .mockReturnValueOnce({ unwrap: async () => ({ data: { order: { orderNumber: 'ORD-NEW' } } }) });
  getBill.mockImplementation(() => ({ unwrap: async () => {
    const submitted = createOrder.mock.calls[0][0];
    return { data: { bill: { _id: 'bill', version: submitted.billVersion + 1, active: true,
      status: 'open', displayName: '', discountMinor: 0, totals: { grandTotalMinor: 10000 },
      lines: submitted.items.map((item) => ({ ...item, lineId: 'rice-line',
        view: { name: 'Rice', variantName: '1 kg', basePrice: 100, lineMinor: 10000 } })) } } };
  } }));
  renderLivePOS();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Rice' } });
  fireEvent.click(screen.getByRole('button', { name: /^Rice .* add/ }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ })));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Saved bill refreshed'));
  expect(screen.queryByRole('button', { name: 'Retry original bill' })).not.toBeInTheDocument();
  expect(screen.getByText('Bill Items (1)')).toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ })));
  expect(createOrder).toHaveBeenCalledTimes(2);
  expect(createOrder.mock.calls[1][0].billVersion).toBe(createOrder.mock.calls[0][0].billVersion + 1);
  expect(createOrder.mock.calls[1][0].idempotencyKey).not.toBe(createOrder.mock.calls[0][0].idempotencyKey);
  expect(screen.getByRole('dialog', { name: 'Bill Generated' })).toHaveTextContent('ORD-NEW');
});

test('requires an explicit load when the saved bill contents differ', async () => {
  createOrder.mockReturnValueOnce({ unwrap: async () => { throw {
    status: 409, data: { message: 'Bill changed on another device. Reload it.' },
  }; } }).mockReturnValueOnce({ unwrap: async () => ({ data: { order: { orderNumber: 'ORD-REVIEWED' } } }) });
  getBill.mockImplementation(() => ({ unwrap: async () => ({ data: { bill: {
    _id: 'bill', version: 8, active: true, status: 'open', displayName: '', discountMinor: 0,
    totals: { grandTotalMinor: 20000 }, lines: [{ lineId: 'saved-line', productId: 'rice', variantId: 'pack',
      qty: 2, price: 100, view: { name: 'Rice', variantName: '1 kg', basePrice: 100, lineMinor: 20000 } }],
  } } }) }));
  renderLivePOS();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Rice' } });
  fireEvent.click(screen.getByRole('button', { name: /^Rice .* add/ }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ })));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Load saved bill' })).toBeInTheDocument());
  expect(screen.getByRole('button', { name: /Collect Payment/ })).toBeDisabled();
  expect(screen.getByRole('spinbutton', { name: 'Quantity of Rice 1 kg' })).toHaveValue(1);
  fireEvent.click(screen.getByRole('button', { name: 'Load saved bill' }));
  expect(screen.getByRole('spinbutton', { name: 'Quantity of Rice 1 kg' })).toHaveValue(2);
  expect(screen.queryByRole('button', { name: 'Load saved bill' })).not.toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ })));
  expect(screen.getByRole('dialog', { name: 'Bill Generated' })).toHaveTextContent('ORD-REVIEWED');
});

test('adds packs directly, keeps search, and bills a cash customer without any form', async () => {
  renderLivePOS();
  expect(screen.queryByLabelText('Customer name')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Customer \(optional\)/ }));
  expect(screen.getByLabelText('Customer name')).toHaveValue('');
  expect(screen.getByLabelText('Phone number')).not.toBeRequired();
  expect(screen.getByRole('button', { name: 'Instant Sale' })).toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Rice' } });
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  expect(screen.getByRole('searchbox')).toHaveValue('Rice');
  expect(screen.getByLabelText(/^Quantity of Rice/)).toHaveValue(1);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ })));
  expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({
    items: [expect.objectContaining({ productId: 'rice', variantId: 'pack', qty: 1 })],
    paymentMethod: 'counter', saleType: 'instant',
  }));
  expect(createOrder.mock.calls[0][0]).not.toHaveProperty('customerName');
  expect(createOrder.mock.calls[0][0]).not.toHaveProperty('customerPhone');
});

test('shows the saved packet unit when a legacy default name still says piece', () => {
  getProducts.mockReturnValue({ currentData: { data: [{ _id: 'milk', name: 'Milk', variants: [{
    _id: 'packet', name: '1 piece', unit: 'packet', retailPrice: 30, stock: 5, isActive: true,
  }] }] } });
  renderLivePOS();
  expect(screen.getByText('1 packet')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Milk 1 packet .* add/ }));
  expect(screen.getByText(/1 packet · ₹30 each/)).toBeInTheDocument();
});

test('rapid repeated taps stay on one line and cannot exceed available stock', () => {
  renderLivePOS();
  const add = screen.getByRole('button', { name: /^Rice 1 kg .* add/ });
  act(() => { for (let i = 0; i < 15; i += 1) fireEvent.click(add); });
  expect(screen.getByText('Bill Items (1)')).toBeInTheDocument();
  expect(screen.getByLabelText(/^Quantity of Rice/)).toHaveValue(10);
  expect(screen.getByRole('button', { name: 'Increase quantity of Rice 1 kg' })).toBeDisabled();
});

test('keeps command entry off the POS and reports voice availability truthfully', () => {
  renderLivePOS();
  expect(screen.queryByLabelText('Text command')).toBeNull();
  expect(screen.queryByRole('button', { name: /Ask assistant to plan|Run text command|Apply command/ })).toBeNull();
  expect(screen.getByText('Voice unavailable')).toBeInTheDocument();
  expect(document.querySelector('.pos-voice-toggle')).toBeDisabled();
});

test('repeated loose preset taps increase one measured line within stock', () => {
  getProducts.mockReturnValue({ currentData: { data: [{ _id: 'sugar', name: 'Sugar', variants: [{
    _id: 'loose', name: 'Loose', isActive: true, retailPrice: 45, stock: 1_000_000,
    measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
      rate: { basisQuantityBase: 1_000_000, retailMinor: 4500 } },
  }] }] } });
  renderLivePOS();
  const preset = screen.getByRole('button', { name: 'Sugar Loose 250g' });
  fireEvent.click(preset);
  fireEvent.click(preset);
  expect(screen.getByText('Bill Items (1)')).toBeInTheDocument();
  expect(screen.getAllByText('₹22.50').length).toBeGreaterThan(0);
});

test('undo restores the previous manual item edit without submitting a sale', async () => {
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  expect(screen.getByText('Bill Items (1)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Rice' }));
  expect(screen.queryByText('Bill Items (1)')).not.toBeInTheDocument();
  const undo = screen.getByRole('button', { name: 'Undo item' });
  await act(async () => fireEvent.click(undo));
  expect(undo).toBeDisabled();
  expect(screen.getByText('Bill Items (1)')).toBeInTheDocument();
  expect(createOrder).not.toHaveBeenCalled();
});

test('immediate checkout attaches payments after the first draft finishes saving', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  createBill.mockReturnValueOnce({ unwrap: () => pending });
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ }));
  expect(createOrder).not.toHaveBeenCalled();
  await act(async () => finish({ data: { bill: { _id: 'bill', version: 1, status: 'open', lines: [] } } }));
  await waitFor(() => expect(createOrder).toHaveBeenCalledTimes(1));
  expect(createOrder.mock.calls[0][0]).toMatchObject({ billId: 'bill', payments: { cash: 100, upi: 0 } });
});

test('queued undo never reverts an earlier item if saving the requested edit fails', async () => {
  renderLivePOS();
  const add = screen.getByRole('button', { name: /^Rice 1 kg .* add/ });
  await act(async () => fireEvent.click(add));
  commandBill.mockImplementationOnce(() => ({ unwrap: async () => { throw new Error('offline'); } }));
  const undo = screen.getByRole('button', { name: 'Undo item' });
  await act(async () => {
    fireEvent.click(add);
    fireEvent.click(undo);
  });
  expect(undo).toBeDisabled();
  expect(commandBill.mock.calls.map(([command]) => command.type)).toEqual(['replace_lines', 'replace_lines']);
  expect(createOrder).not.toHaveBeenCalled();
});

test('favorite shortcuts remain available while the recent block is absent', () => {
  renderLivePOS();
  expect(screen.queryByLabelText('Customer name')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save Rice 1 kg to favorites' }));
  expect(screen.getByRole('region', { name: 'Saved item shortcuts' })).toHaveTextContent('Favorites');
  expect(createOrder).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  expect(screen.getByRole('region', { name: 'Saved item shortcuts' })).not.toHaveTextContent('Recent');
  fireEvent.click(screen.getByRole('button', { name: 'Remove Rice 1 kg from favorites' }));
  expect(screen.queryByRole('region', { name: 'Saved item shortcuts' })).toBeNull();
});

test('matches a saved product alias in the counter catalog', () => {
  getProducts.mockReturnValue({ currentData: { data: [{ ...rice, aliases: ['chawal'] }] } });
  renderLivePOS();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'chawal' } });
  expect(screen.getByRole('button', { name: /^Rice 1 kg .* add/ })).toBeInTheDocument();
});

test('grams keypad and preset send the corresponding canonical milligrams', async () => {
  getProducts.mockReturnValue({ currentData: { data: [{ _id: 'loose', name: 'Loose sugar', variants: [{
    _id: 'mass', name: 'Loose', unit: 'gram', stock: 1_000_000, isActive: true, retailPrice: 45,
    measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
      rate: { basisQuantityBase: 1_000_000, retailMinor: 4500 } },
  }] }] } });
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: /^Loose sugar Loose .* add/ }));
  fireEvent.click(screen.getByRole('button', { name: '500 g' }));
  expect(screen.getByLabelText('Quantity (grams)')).toHaveValue(500);
  fireEvent.change(screen.getByLabelText('Quantity (grams)'), { target: { value: '400' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add measured item' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ })));
  expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({
    items: [expect.objectContaining({ quantityBase: 400_000 })],
  }));
});

test('uses the real seeded kilogram rate for a 250g shortcut and renders a real product image', async () => {
  getProducts.mockReturnValue({ currentData: { data: [{ _id: 'sugar', name: 'Sugar', aliases: ['चीनी'], images: [{ url: '/uploads/sugar.png' }], variants: [{
    _id: 'loose', name: 'Loose', isActive: true, retailPrice: 45, stock: 100_000_000,
    measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
      rate: { basisQuantityBase: 1_000_000, retailMinor: 4500 } },
  }] }] } });
  renderLivePOS();
  expect(document.querySelector('.pos-catalog-grid img')).toHaveAttribute('src', expect.stringContaining('/uploads/sugar.png'));
  fireEvent.click(screen.getByRole('button', { name: 'Sugar Loose 250g' }));
  expect(screen.getAllByText('₹11.25').length).toBeGreaterThan(0);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ })));
  expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({
    items: [expect.objectContaining({ productId: 'sugar', variantId: 'loose', quantityBase: 250_000 })],
  }));
});

test('checks cash tender and computes change without changing the server bill amount', async () => {
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  fireEvent.change(screen.getByLabelText('Amount received (₹)'), { target: { value: '50' } });
  fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ }));
  expect(createOrder).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Amount received (₹)'), { target: { value: '120' } });
  expect(screen.getByText('₹20.00')).toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ })));
  expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ qty: 1 })] }));
});

test('waits for the new Quick Sale before accepting product taps', async () => {
  let resolve;
  const opening = new Promise(done => { resolve = done; });
  createBill.mockReturnValueOnce({ unwrap: () => opening });
  renderLivePOS();
  const quick = screen.getByRole('button', { name: '+ Quick Sale' });
  await waitFor(() => expect(quick).toBeEnabled());
  fireEvent.click(quick);
  expect(createBill).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /^Rice 1 kg .* add/ })).toBeDisabled();
  await act(async () => resolve({ data: { bill: { _id: 'quick', version: 1, lines: [], status: 'open' } } }));
  const pack = screen.getByRole('button', { name: /^Rice 1 kg .* add/ });
  expect(pack).toBeEnabled();
  await act(async () => fireEvent.click(pack));
  await waitFor(() => expect(commandBill).toHaveBeenCalledWith(expect.objectContaining({
    id: 'quick', type: 'replace_lines', items: [expect.objectContaining({ productId: 'rice', qty: 1 })],
  })));
});

test('shows each pack without a modal and disables empty packs', () => {
  getProducts.mockReturnValue({ currentData: { data: [{ ...rice, variants: [
    ...rice.variants, { ...rice.variants[0], _id: 'empty', name: '5 kg', stock: 0 },
    { ...rice.variants[0], _id: 'large', name: '10 kg', stock: 3 },
  ] }] } });
  renderLivePOS();
  expect(screen.getByRole('button', { name: /^Rice 5 kg .* add/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 10 kg .* add/ }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByLabelText(/^Quantity of Rice/)).toHaveValue(1);
});

test('keeps sibling variants visible and allows another valid pack tap', () => {
  getProducts.mockReturnValue({ currentData: { data: [{ ...rice, variants: [
    rice.variants[0], { ...rice.variants[0], _id: 'five', name: '5 kg', retailPrice: 450, stock: 4 },
  ] }] } });
  renderLivePOS();
  const first = screen.getByRole('button', { name: /^Rice 1 kg .* add/ });
  const second = screen.getByRole('button', { name: /^Rice 5 kg .* add/ });
  fireEvent.click(first);
  expect(first).toBeEnabled();
  fireEvent.click(first);
  expect(screen.getByLabelText('Quantity of Rice 1 kg')).toHaveValue(2);
  expect(first.closest('.pos-catalog-variant')).toHaveAttribute('data-selected', 'true');
  expect(second).toBeEnabled();
  expect(second.closest('.pos-catalog-variant')).not.toHaveAttribute('data-selected');
  expect(screen.getByRole('heading', { name: 'Rice' })).toBeInTheDocument();
});

test('switching to a saved customer bill first persists an unsaved manual cart', async () => {
  const ajay = { _id: 'ajay-bill', displayName: 'Ajay', status: 'held', version: 2,
    lines: [{ lineId: 'ajay-line', productId: 'rice', variantId: 'pack', qty: 3, price: 100,
      view: { name: 'Rice', variantName: '1 kg', unit: 'kg', mrp: 100, maxStock: 10 } }] };
  getBills.mockReturnValue({ data: { data: { bills: [ajay] } }, isFetching: false,
    refetch: vi.fn().mockResolvedValue({ data: { data: { bills: [ajay] } } }) });
  getBill.mockReturnValue({ unwrap: async () => ({ data: { bill: ajay } }) });
  changeBill.mockImplementation(({ id, lines, displayName, status }) => ({ unwrap: async () =>
    ({ data: { bill: id === ajay._id ? { ...ajay, status: status || ajay.status, version: ajay.version + 1, active: true } :
      { _id: 'bill', version: 4, status: status || 'held', displayName: displayName || '', lines: lines || [] } } }) }));
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  expect(screen.queryByRole('button', { name: /Ajay.*1 item/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Bills 1 held' }));
  await waitFor(() => expect(screen.getByRole('button', { name: /Ajay.*1 item · held/ })).toBeEnabled());
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Ajay.*1 item · held/ })));
  expect(createBill).toHaveBeenCalledTimes(1);
  expect(commandBill).toHaveBeenCalledWith(expect.objectContaining({ id: 'bill', type: 'replace_lines',
    items: [expect.objectContaining({ productId: 'rice', variantId: 'pack', qty: 1 })] }));
  expect(changeBill).toHaveBeenCalledWith(expect.objectContaining({ id: 'bill', status: 'held' }));
  expect(getBill).toHaveBeenCalledWith('ajay-bill', false);
  expect(screen.getByLabelText('Quantity of Rice 1 kg')).toHaveValue(3);
});

test('edits a bill item beside its delete action', () => {
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  expect(screen.getByRole('button', { name: 'Edit Rice 1 kg' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Remove Rice' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Edit Rice 1 kg' }));
  fireEvent.change(screen.getByRole('dialog').querySelector('input[type="number"]'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save item' }));
  expect(screen.getByLabelText('Quantity of Rice 1 kg')).toHaveValue(3);
});

test('edits a measured line using the same canonical units', () => {
  getProducts.mockReturnValue({ currentData: { data: [{ _id: 'sugar', name: 'Sugar', variants: [{
    _id: 'loose', name: 'Loose', isActive: true, retailPrice: 45, stock: 100_000_000,
    measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
      rate: { basisQuantityBase: 1_000_000, retailMinor: 4500 } },
  }] }] } });
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: 'Sugar Loose 250g' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit Sugar Loose' }));
  expect(screen.getByLabelText('Quantity (grams)')).toHaveValue(250);
  fireEvent.change(screen.getByLabelText('Quantity (grams)'), { target: { value: '500' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save item' }));
  expect(screen.getByRole('heading', { name: 'Bill Items (1)' })).toBeInTheDocument();
  expect(screen.getAllByText('₹22.50').length).toBeGreaterThan(0);
});

test('cached matches remain clickable during remote fetching and unrelated stale matches disappear', () => {
  getProducts.mockImplementation((params) => params.search !== undefined
    ? { isFetching: true } : { currentData: { data: [rice] } });
  renderLivePOS();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Rice' } });
  expect(screen.getByRole('searchbox')).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByRole('searchbox').parentElement).toContainElement(screen.getByRole('status', { name: 'Searching products' }));
  expect(screen.queryByText(/Loading products|Searching for items/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  expect(screen.getByLabelText(/^Quantity of Rice/)).toHaveValue(1);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Soap' } });
  expect(screen.queryByText(/Loading products|Searching for items|No items found|No products found/)).toBeNull();
  expect(screen.getByRole('status', { name: 'Searching products' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Rice 1 kg/ })).toBeNull();
});

test('queues scanner Enter until search settles and adds the exact barcode once', async () => {
  vi.useFakeTimers();
  try {
    renderLivePOS();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '8901234' } });
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    expect(screen.queryByLabelText(/^Quantity of Rice/)).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(screen.getByLabelText(/^Quantity of Rice/)).toHaveValue(1);
    expect(screen.getByRole('searchbox')).toHaveValue('');
  } finally { vi.useRealTimers(); }
});

test('direct quantity entry is clamped and Udhar offers customer selection', () => {
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  const qty = screen.getByLabelText(/^Quantity of Rice/);
  fireEvent.change(qty, { target: { value: '999' } });
  fireEvent.blur(qty);
  expect(screen.getByLabelText(/^Quantity of Rice/)).toHaveValue(10);
  fireEvent.click(screen.getByRole('button', { name: 'Udhar', exact: true }));
  expect(screen.getByLabelText(/Select Udhar account/)).toBeRequired();
  expect(screen.getByLabelText(/Search customer by name or phone/)).toBeInTheDocument();
  expect(screen.queryByLabelText('Customer name')).toBeNull();
});

test('saves cash and UPI portions against a selected account and adds only the remainder to Udhar', async () => {
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Udhar', exact: true }));
  fireEvent.change(screen.getByLabelText(/Cash received/), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText(/UPI received/), { target: { value: '30' } });
  fireEvent.change(screen.getByLabelText(/Select Udhar account/), { target: { value: 'account' } });
  expect(screen.getByText('Due after this bill: ₹70.00')).toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Create Udhar Bill/ })));
  expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({
    paymentMethod: 'credit', udharCustomerId: 'account', payments: { cash: 20, upi: 30 }, customerPhone: '9876543210',
  }));
});

test('requires an account for pending Udhar and blocks an overpaid bill', async () => {
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  expect(screen.queryByText('More payment options')).toBeNull();
  expect(screen.getByRole('button', { name: 'Split', exact: true })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Udhar', exact: true }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Create Udhar Bill/ })));
  expect(screen.getByRole('alert')).toHaveTextContent('Select a customer account');
  fireEvent.change(screen.getByLabelText(/Cash received/), { target: { value: '101' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Create Udhar Bill/ })));
  expect(createOrder).not.toHaveBeenCalled();
  expect(screen.getAllByRole('alert').some((element) => element.textContent.includes('cannot exceed'))).toBe(true);
});

test('offers Cash, UPI, Udhar and Split and bills UPI directly', async () => {
  renderLivePOS();
  fireEvent.click(screen.getByRole('button', { name: /^Rice 1 kg .* add/ }));
  expect(screen.queryByText('More payment options')).toBeNull();
  expect(screen.getByRole('button', { name: 'Split', exact: true })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'UPI', exact: true }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Collect Payment/ })));
  expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ paymentMethod: 'upi_id' }));
  expect(createOrder.mock.calls[0][0]).not.toHaveProperty('udharCustomerId');
});
