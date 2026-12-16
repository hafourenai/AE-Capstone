// Run against the local dev server:
// playwright-cli run-code --filename=apps/web/test/browser/customer-mobile.js
// API responses are isolated fixtures; no real orders or notifications are sent.
async page => {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const branches = [
    { id: 'utara', name: 'Cabang Utara', address: 'Jalan Merdeka No. 12, Jakarta', is_open: 1 },
    { id: 'selatan', name: 'Cabang Selatan', address: 'Jalan Selatan No. 100, Jakarta', is_open: 1 },
    { id: 'tutup', name: 'Cabang Tutup', address: 'Jalan Mawar', is_open: 0 },
  ];
  let currentBranches = branches;
  let branchFailure = false;
  let posted = null;
  await page.route('**/public/branches', route => route.fulfill({ status: branchFailure ? 503 : 200, json: branchFailure ? { message: 'offline' } : currentBranches }));
  await page.route('**/public/menu', route => route.fulfill({ json: [
    { id: 'ayam', name: 'Paket Ayam Bakar Sambal Joelid Spesial Keluarga', description: 'Ayam bakar, nasi hangat, sambal, dan lalapan segar.', category: 'Paket Ayam', price: 25000 },
    { id: 'teh', name: 'Es Teh Manis', category: 'Minuman', price: 5000 },
  ] }));
  await page.route('**/public/orders', async route => {
    posted = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { referenceNumber: 'SJ-TEST-001', totalAmount: 50000, trackingToken: 'test-token' } });
  });
  await page.route('**/public/complaints', route => route.fulfill({ status: 201, json: { referenceNumber: 'K-TEST-001' } }));
  const noOverflow = async label => {
    const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
    assert(size.scroll <= size.width, `${label}: horizontal overflow ${JSON.stringify(size)}`);
  };
  await page.goto('http://127.0.0.1:5174');
  await page.getByRole('button', { name: 'Pesan sekarang' }).waitFor();
  for (const width of [320, 360, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await noOverflow(`Home ${width}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Pesan sekarang' }).click();
  await page.getByRole('button', { name: /Cabang Utara Buka/ }).waitFor();
  assert(await page.locator('.customer-header-tag').count() === 0, 'Branch selection belongs in the order form, not the header');
  assert(await page.getByRole('button', { name: /Cabang Tutup Tutup sementara/ }).isDisabled(), 'Closed branch must be disabled');
  await page.getByRole('button', { name: /Cabang Utara Buka/ }).click();
  assert(await page.getByRole('button', { name: /Cabang Utara Buka/ }).getAttribute('aria-pressed') === 'true', 'Order form must retain branch selection');
  await page.getByRole('button', { name: 'Tambah Paket Ayam Bakar Sambal Joelid Spesial Keluarga', exact: true }).click();
  for (const width of [320, 360, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await noOverflow(`Order ${width}`);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole('button', { name: 'Lihat keranjang' }).click();
  await page.getByRole('dialog').waitFor();
  await noOverflow('Cart 320');
  await page.keyboard.press('Shift+Tab');
  assert(await page.getByRole('button', { name: 'Lanjut ke detail pesanan' }).evaluate(node => node === document.activeElement), 'Dialog must keep keyboard focus inside');
  await page.setViewportSize({ width: 320, height: 360 });
  const checkoutBounds = await page.getByRole('button', { name: 'Lanjut ke detail pesanan' }).boundingBox();
  assert(checkoutBounds.y >= 0 && checkoutBounds.y + checkoutBounds.height <= 360, 'Cart checkout must remain visible on a short screen');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole('dialog').getByRole('button', { name: 'Tambah Paket Ayam Bakar Sambal Joelid Spesial Keluarga' }).click();
  await page.getByRole('button', { name: 'Lanjut ke detail pesanan' }).click();
  await page.locator('#f-name').fill('Pelanggan Uji');
  await page.locator('#f-phone').fill('081234567890');
  await page.locator('[name=phoneConfirmed]').check();
  await page.locator('#f-address').fill('Jalan Pengujian No. 123, Jakarta Selatan');
  await page.locator('#cj-note-ayam').fill('Sambal dipisah');
  await page.locator('#f-phone').fill('1234');
  await page.getByRole('button', { name: 'Kirim pesanan' }).click();
  assert(posted === null, 'Invalid phone must not submit');
  assert(await page.locator('#f-phone').evaluate(node => !node.validity.valid), 'Invalid phone must be identified');
  await page.locator('#f-phone').fill('081234567890');
  // Admin closes the selected branch while the customer is checking out.
  currentBranches = branches.map(branch => branch.id === 'utara' ? { ...branch, is_open: 0 } : branch);
  await page.getByRole('button', { name: 'Kirim pesanan' }).click();
  await page.getByText('Cabang pilihan Anda sudah tidak menerima pesanan.', { exact: false }).waitFor();
  assert(posted === null, 'Closed branch must not submit an order');
  assert(await page.locator('#f-name').inputValue() === 'Pelanggan Uji', 'Recipient must survive branch closure');
  assert(await page.locator('[name=qty-ayam]').inputValue() === '2', 'Cart must survive branch closure');
  await page.getByRole('button', { name: /Cabang Selatan Buka/ }).click();
  await page.getByRole('button', { name: 'Kirim pesanan' }).click();
  await page.getByText('SJ-TEST-001', { exact: true }).waitFor();
  assert(posted.branchId === 'selatan', 'Order must use selected branch');
  assert(posted.items[0].quantity === 2, 'Order must preserve quantities');
  assert(posted.notes.includes('Sambal dipisah') && posted.notes.includes('Jalan Pengujian'), 'Order must include notes and delivery address');
  assert(await page.locator('.cart-sticky-bar').count() === 0, 'Successful order must clear cart');
  await noOverflow('Success 320');
  await page.getByRole('button', { name: 'Kembali ke awal' }).click();
  await page.getByRole('button', { name: 'Sampaikan keluhan', exact: false }).first().click();
  assert(await page.getByRole('button', { name: /Cabang Tutup Tutup sementara/ }).isEnabled(), 'Closed branches must accept complaints');
  await page.getByRole('button', { name: /Cabang Tutup Tutup sementara/ }).click();
  await page.locator('#f-desc').fill('Pesanan sebelumnya kurang lengkap, mohon diperiksa.');
  await page.getByRole('button', { name: 'Kirim keluhan' }).click();
  await page.getByText('K-TEST-001', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Kembali ke awal' }).click();
  currentBranches = branches.map(branch => ({ ...branch, is_open: 0 }));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: 'Pesan sekarang' }).click();
  await page.getByText('Semua cabang sedang tutup.', { exact: false }).waitFor();
  assert(await page.getByRole('button', { name: 'Kirim pesanan' }).isDisabled(), 'All closed must block checkout');
  branchFailure = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByText('Status cabang belum dapat diperbarui.', { exact: false }).waitFor();
  branchFailure = false;
  currentBranches = branches;
  await page.getByRole('button', { name: 'Coba lagi', exact: true }).click();
  await page.getByRole('button', { name: /Cabang Selatan Buka/ }).waitFor();
  currentBranches = [];
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByText('Belum ada cabang tersedia.', { exact: false }).waitFor();
  assert(await page.getByRole('button', { name: 'Kirim pesanan' }).isDisabled(), 'No available branches must block checkout');
  currentBranches = branches;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: /Cabang Selatan Buka/ }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: '.playwright-cli/customer-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Lacak Pesanan', exact: true }).click();
  await page.locator('#t-ref').waitFor();
  await page.setViewportSize({ width: 320, height: 640 });
  await noOverflow('Tracking 320');
  return { passed: true, viewports: [320, 360, 390, 430, 768, 1280], order: posted };
}
