import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import ResponsivePOSDemo from './ResponsivePOSDemo';
import { demoProducts, quoteDemo } from './responsivePOSMock';

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { uiPreferences: { language: 'en' } } }) }));

beforeEach(() => vi.clearAllMocks());

test('amount, custom weight, correction and cash stay in one simulated bill', () => {
  render(<ResponsivePOSDemo onOpenLive={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Jeera ₹5' }));
  fireEvent.click(screen.getByRole('button', { name: 'Haldi ₹10' }));
  expect(within(screen.getByRole('complementary', { name: 'Customer bill' })).getByText('₹15.00')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Other amount / weight' })[2]);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Weight' }));
  for (const digit of ['6', '0', '0']) fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: digit }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add to bill' }));
  expect(within(screen.getByRole('complementary', { name: 'Customer bill' })).getByText('₹42.00')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Haldi' }));
  expect(within(screen.getByRole('complementary', { name: 'Customer bill' })).getByText('₹32.00')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(within(screen.getByRole('complementary', { name: 'Customer bill' })).getByText('₹42.00')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '₹50' }));
  expect(screen.getByText('₹8.00')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
  expect(screen.getByRole('status').textContent).toContain('Ready for the next customer');
  expect(within(screen.getByRole('complementary', { name: 'Customer bill' })).getByText('Tap a product to start a bill.')).toBeTruthy();
});

test('quotes the sample order exactly and rejects invalid amounts', () => {
  const jeera = quoteDemo(demoProducts[0], 'amount', 5);
  const haldi = quoteDemo(demoProducts[1], 'amount', 10);
  const sugar = quoteDemo(demoProducts[2], 'weight', 600);
  expect([jeera.price, haldi.price, sugar.price]).toEqual([500, 1000, 2700]);
  expect([jeera.grams, Number(haldi.grams.toFixed(2)), sugar.grams]).toEqual([12.5, 41.67, 600]);
  expect(quoteDemo(demoProducts[2], 'weight', -1)).toBeNull();
  expect(quoteDemo(demoProducts[2], 'weight', Infinity)).toBeNull();
});

test('holds and resumes a bill without overwriting the active customer', () => {
  render(<ResponsivePOSDemo onOpenLive={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Jeera ₹5' }));
  fireEvent.click(screen.getByRole('button', { name: 'Hold bill' }));
  fireEvent.click(screen.getByRole('button', { name: 'Haldi ₹10' }));
  fireEvent.click(screen.getByRole('button', { name: 'Held bills (1)' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Resume' }));
  expect(screen.getByRole('status').textContent).toContain('Hold or finish');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close dialog' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove Haldi' }));
  fireEvent.click(screen.getByRole('button', { name: 'Held bills (1)' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Resume' }));
  expect(screen.getByRole('complementary', { name: 'Customer bill' }).querySelector('.rpos-total strong').textContent).toBe('₹5.00');
});

test('voice failure keeps manual selling available and credit requires a customer', () => {
  render(<ResponsivePOSDemo onOpenLive={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /Voice Sell ₹5/ }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Voice unavailable/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Jeera ₹5' }));
  fireEvent.click(screen.getByRole('button', { name: 'Udhar' }));
  expect(screen.getByRole('button', { name: 'Complete sale' }).disabled).toBe(true);
  fireEvent.change(screen.getByRole('combobox', { name: 'Select customer' }), { target: { value: 'one' } });
  expect(screen.getByRole('button', { name: 'Complete sale' }).disabled).toBe(false);
});
