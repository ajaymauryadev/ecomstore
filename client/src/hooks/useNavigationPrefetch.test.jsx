import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useNavigationPrefetch } from './useNavigationPrefetch';
import { prefetchRoute } from '../app/routePrefetch';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import authReducer, { setCredentials } from '../features/auth/authSlice';
import { baseApi } from '../api/baseApi';

vi.mock('../app/routePrefetch', () => ({ prefetchRoute: vi.fn() }));
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });
function Navigation() {
  return <nav {...useNavigationPrefetch()}><a href="/store/products">Products</a><a href="https://example.com">External</a></nav>;
}
const wrapper = ({ children }) => <Provider store={configureStore({ reducer: () => ({ auth: { accessToken: null } }) })}>{children}</Provider>;

test('preloads after hover dwell, cancels flyovers and ignores external links', () => {
  vi.useFakeTimers();
  render(<Navigation />, { wrapper });
  const link = screen.getByText('Products');
  fireEvent.pointerOver(link);
  fireEvent.pointerOut(link);
  act(() => vi.advanceTimersByTime(150));
  expect(prefetchRoute).not.toHaveBeenCalled();
  fireEvent.pointerOver(link);
  act(() => vi.advanceTimersByTime(100));
  expect(prefetchRoute).toHaveBeenCalledWith('/store/products');
  fireEvent.pointerOver(screen.getByText('External'));
  act(() => vi.advanceTimersByTime(100));
  expect(prefetchRoute).toHaveBeenCalledTimes(1);
});

test('supports keyboard focus and clears scheduled work on unmount', () => {
  vi.useFakeTimers();
  const { unmount } = render(<Navigation />, { wrapper });
  fireEvent.focus(screen.getByText('Products'));
  act(() => vi.advanceTimersByTime(100));
  expect(prefetchRoute).toHaveBeenCalledOnce();
  fireEvent.focus(screen.getByText('Products'));
  unmount();
  act(() => vi.advanceTimersByTime(100));
  expect(prefetchRoute).toHaveBeenCalledTimes(1);
});

test('hover yields to pending foreground requests', () => {
  vi.useFakeTimers();
  const busy = ({ children }) => <Provider store={configureStore({ reducer: () => ({ auth: {}, api: {
    queries: { visible: { status: 'pending' } }, mutations: {},
  } }) })}>{children}</Provider>;
  render(<Navigation />, { wrapper: busy });
  fireEvent.pointerOver(screen.getByText('Products'));
  act(() => vi.advanceTimersByTime(100));
  expect(prefetchRoute).not.toHaveBeenCalled();
});

test('an old hover cannot start a speculative read under a different account or store', async () => {
  vi.useFakeTimers();
  const reads = [];
  baseApi.injectEndpoints({ endpoints: builder => ({
    getProducts: builder.query({ queryFn: args => { reads.push(args); return { data: { data: [] } }; } }),
  }), overrideExisting: true });
  const store = configureStore({ reducer: { auth: authReducer, api: baseApi.reducer }, middleware: m => m().concat(baseApi.middleware) });
  const credentials = id => ({ user: { _id: id, tenantId: id, role: 'store_owner' }, store: { _id: id }, accessToken: id });
  store.dispatch(setCredentials(credentials('tenant-a')));
  const view = render(<Provider store={store}><Navigation /></Provider>);
  try {
    fireEvent.pointerOver(screen.getByText('Products'));
    act(() => store.dispatch(setCredentials(credentials('tenant-b'))));
    await act(() => vi.advanceTimersByTimeAsync(100));
    console.log(JSON.stringify({ scenario: 'scope-changed-during-hover', speculativeReads: reads.length }));
    expect(reads).toHaveLength(0);
    expect(prefetchRoute).not.toHaveBeenCalled();
    fireEvent.focus(screen.getByText('Products'));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(reads).toHaveLength(1);
    expect(prefetchRoute).toHaveBeenCalledWith('/store/products');
  } finally { view.unmount(); store.dispatch(baseApi.util.resetApiState()); }
});

test('a changed link target invalidates its old hover intent', () => {
  vi.useFakeTimers();
  render(<Navigation />, { wrapper });
  const link = screen.getByText('Products');
  fireEvent.pointerOver(link);
  link.setAttribute('href', '/store/inventory');
  act(() => vi.advanceTimersByTime(100));
  expect(prefetchRoute).not.toHaveBeenCalled();
});
