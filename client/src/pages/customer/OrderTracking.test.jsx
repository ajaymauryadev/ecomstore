import { render, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import OrderTracking from './OrderTracking';
const api = vi.hoisted(() => ({ auth: {}, token: null, query: vi.fn() }));
vi.mock('react-redux', () => ({ useSelector: selector => selector({ auth: api.auth }) }));
vi.mock('../../utils/guestOrderAccess', () => ({ getGuestOrderToken: () => api.token }));
vi.mock('../../offline/useSavedViewState', () => ({ useSavedViewState: () => ['', vi.fn()] }));
vi.mock('../../hooks/useSocket', () => ({ useSocket: () => ({ on: () => () => {} }) }));
vi.mock('../../features/orders/orderApi', () => ({
  useGetOrderQuery: (...args) => { api.query(...args); return { isLoading: true }; },
  useCancelOrderMutation: () => [vi.fn(), {}],
  useSubmitPaymentProofMutation: () => [vi.fn(), {}],
}));
afterEach(cleanup);

test.each([
  [{ isInitialized: false, offlineSession: false }, null, true],
  [{ isInitialized: true, offlineSession: false }, null, false],
  [{ isInitialized: false, offlineSession: true }, null, false],
  [{ isInitialized: false, offlineSession: false }, 'guest-access-token', false],
])('order tracking preserves guest/offline access and waits for session initialization: %j', (auth, token, skip) => {
  api.auth = auth; api.token = token;
  render(<MemoryRouter initialEntries={['/s/test/orders/order-id']}><Routes>
    <Route path="/s/:storeSlug/orders/:orderId" element={<OrderTracking />} />
  </Routes></MemoryRouter>);
  expect(api.query).toHaveBeenLastCalledWith({ slug: 'test', orderId: 'order-id' }, { skip });
});
