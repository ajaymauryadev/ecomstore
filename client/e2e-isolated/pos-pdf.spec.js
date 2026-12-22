import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test.describe.configure({ timeout: 90000 });

for (const role of ['owner', 'staff']) {
  test(`${role} saves the server-confirmed POS receipt as a real PDF`, async ({ page, storefront }) => {
    const slug = `pdf-${role}-${Date.now()}`;
    const email = `${slug}@example.com`;
    const password = 'ReceiptPdf123!';
    const { store } = await storefront.seedStore(slug, { email, password });
    if (role === 'staff') await storefront.User.create({ name: 'Receipt Staff', email: `staff-${email}`,
      password, role: 'staff', tenantId: store._id });
    const login = await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, {
      data: { email: role === 'staff' ? `staff-${email}` : email, password } });
    expect(login.status()).toBe(200);
    await page.goto(`${storefront.origin}/${role === 'staff' ? 'staff' : 'store'}/pos`);
    await page.getByRole('button', { name: /^Pickup Test Rice 1 kg .* add/ }).click();
    await page.getByRole('button', { name: /Collect Payment/ }).click();
    const receipt = page.getByRole('dialog', { name: 'Bill Generated' });
    await expect(receipt).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'), receipt.getByRole('button', { name: 'Download PDF' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
    const bytes = await readFile(await download.path());
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(1000);
  });
}
