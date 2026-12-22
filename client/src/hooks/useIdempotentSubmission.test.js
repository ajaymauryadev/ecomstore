import { act, renderHook } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { useIdempotentSubmission } from './useIdempotentSubmission';

test('reuses the submitted key and details after a timeout, then gives an identical new sale a new key', async () => {
  const timeout = { status: 'TIMEOUT_ERROR' };
  const response = { data: { order: { _id: 'order-id' } } };
  const createOrder = vi.fn()
    .mockReturnValueOnce({ unwrap: () => Promise.reject(timeout) })
    .mockReturnValue({ unwrap: () => Promise.resolve(response) });
  const { result } = renderHook(() => useIdempotentSubmission(createOrder, 'store:cashier'));
  const payload = { items: [{ productId: 'product', variantId: 'variant', qty: 1 }] };

  await act(async () => {
    await expect(result.current.submit(payload)).rejects.toBe(timeout);
  });
  expect(result.current.retryPending).toBe(true);
  const submitted = createOrder.mock.calls[0][0];

  await act(async () => {
    await expect(result.current.submit()).resolves.toBe(response);
  });
  expect(createOrder.mock.calls[1][0]).toEqual(submitted);
  expect(result.current.retryPending).toBe(false);

  await act(async () => {
    await result.current.submit(payload);
  });
  expect(createOrder.mock.calls[2][0]).toMatchObject(payload);
  expect(createOrder.mock.calls[2][0].idempotencyKey).not.toBe(submitted.idempotencyKey);
});

test('releases a persisted draft after a confirmed validation rejection', async () => {
  const invalid = { status: 400, data: { message: 'Invalid phone' } };
  const createOrder = vi.fn()
    .mockReturnValueOnce({ unwrap: () => Promise.reject(invalid) })
    .mockReturnValue({ unwrap: () => Promise.resolve({ data: { order: { _id: 'corrected' } } }) });
  const { result } = renderHook(() => useIdempotentSubmission(createOrder, 'store:validated', { persist: true }));
  await act(async () => {
    await expect(result.current.submit({ customerPhone: '0000000000' })).rejects.toBe(invalid);
  });
  expect(result.current.retryPending).toBe(false);
  await act(async () => {
    await result.current.submit({ customerPhone: '9876543210' });
  });
  expect(createOrder.mock.calls[1][0].customerPhone).toBe('9876543210');
  expect(createOrder.mock.calls[1][0].idempotencyKey).not.toBe(createOrder.mock.calls[0][0].idempotencyKey);
});

test('releases a confirmed stale bill version instead of replaying the same doomed checkout', async () => {
  const conflict = { status: 409, data: { message: 'Bill changed on another device. Reload it.' } };
  const send = vi.fn().mockReturnValueOnce({ unwrap: () => Promise.reject(conflict) })
    .mockReturnValue({ unwrap: () => Promise.resolve({ confirmed: true }) });
  const { result } = renderHook(() => useIdempotentSubmission(send, 'store:stale-bill', { persist: true }));
  await act(async () => { await expect(result.current.submit({ billId: 'bill', billVersion: 2 })).rejects.toBe(conflict); });
  expect(result.current.retryPending).toBe(false);
  await act(async () => { await result.current.submit({ billId: 'bill', billVersion: 3 }); });
  expect(send.mock.calls[1][0]).toMatchObject({ billId: 'bill', billVersion: 3 });
  expect(send.mock.calls[1][0].idempotencyKey).not.toBe(send.mock.calls[0][0].idempotencyKey);
});

test.each([409, 429, 'TIMEOUT_ERROR'])('keeps the original persisted request after %s and ignores edited payload on manual retry', async status => {
  const failure = { status, data: { retryAt: 12345 } };
  const send = vi.fn().mockReturnValueOnce({ unwrap: () => Promise.reject(failure) })
    .mockReturnValue({ unwrap: () => Promise.resolve({ confirmed: true }) });
  const { result } = renderHook(() => useIdempotentSubmission(send, `phase10:${status}`, { persist: true }));
  await act(async () => { await expect(result.current.submit({ amount: 100 })).rejects.toBe(failure); });
  expect(result.current.retryPending).toBe(true);
  expect(result.current.pendingPayload).toEqual({ amount: 100 });
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => { await result.current.submit({ amount: 200 }); });
  expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
  expect(result.current.retryPending).toBe(false);
});

test('switching accounts in the same mounted form never sends another account’s pending payload or key', async () => {
  const { createElement } = await import('react');
  const { ReactReduxContext } = await import('react-redux');
  let auth = { user: { _id: 'phase10-A', role: 'store_owner', tenantId: 'tenant-A' } };
  const store = { getState: () => ({ auth }), dispatch: vi.fn() };
  const wrapper = ({ children }) => createElement(ReactReduxContext.Provider, { value: { store } }, children);
  const send = vi.fn().mockReturnValueOnce({ unwrap: () => Promise.reject({ status: 'TIMEOUT_ERROR' }) })
    .mockReturnValue({ unwrap: () => Promise.resolve({ confirmed: true }) });
  const { result, rerender } = renderHook(() => useIdempotentSubmission(send, 'phase10:account', { persist: true }), { wrapper });
  await act(async () => { await expect(result.current.submit({ amount: 100 })).rejects.toMatchObject({ status: 'TIMEOUT_ERROR' }); });
  const original = send.mock.calls[0][0];
  auth = { user: { _id: 'phase10-B', role: 'store_owner', tenantId: 'tenant-B' } };
  rerender();
  expect(result.current.retryPending).toBe(false);
  await act(async () => { await result.current.submit({ amount: 200 }); });
  expect(send.mock.calls[1][0].amount).toBe(200);
  expect(send.mock.calls[1][0].idempotencyKey).not.toBe(original.idempotencyKey);
  auth = { user: { _id: 'phase10-A', role: 'store_owner', tenantId: 'tenant-A' } };
  rerender();
  expect(result.current.pendingPayload).toEqual({ amount: 100 });
  await act(async () => { await result.current.submit(); });
  expect(send.mock.calls[2][0]).toEqual(original);
});

test('does not expose a retry while the first persisted submission is still awaiting confirmation', async () => {
  let confirm;
  const response = new Promise(resolve => { confirm = resolve; });
  const send = vi.fn(() => ({ unwrap: () => response }));
  const { result } = renderHook(() => useIdempotentSubmission(send, 'phase10:first-pending', { persist: true }));
  let pending;
  await act(async () => { pending = result.current.submit({ amount: 100 }); await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(send).toHaveBeenCalledTimes(1);
  expect(result.current.retryPending).toBe(false);
  await act(async () => { confirm({ confirmed: true }); await pending; });
  expect(result.current.retryPending).toBe(false);
});

test('a second click cannot resolve as success while the original request is unconfirmed', async () => {
  let confirm;
  const send = vi.fn(() => ({ unwrap: () => new Promise(resolve => { confirm = resolve; }) }));
  const { result } = renderHook(() => useIdempotentSubmission(send, 'phase10:double-click'));
  let pending;
  await act(async () => {
    pending = result.current.submit({ amount: 10 });
    await expect(result.current.submit({ amount: 20 })).rejects.toMatchObject({ status: 'SUBMISSION_PENDING' });
  });
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => { confirm({ confirmed: true }); await pending; });
});
