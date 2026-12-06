import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toolAuthorized } from './http.js';
import { resolveProduct, searchInventory } from './match.js';

process.env.RETELL_TOOL_SECRET = 'shop-key';
const signed = { headers: { 'x-retell-signature': 'v=1,d=not-the-real-signature', 'x-aria-key': 'shop-key' } };
assert.equal(toolAuthorized(signed, '{}'), true);
assert.equal(toolAuthorized({ headers: { 'x-retell-signature': 'v=1,d=not-the-real-signature', 'x-aria-key': 'wrong' } }, '{}'), false);
assert.equal(toolAuthorized({ headers: { 'x-aria-key': 'shop-key' } }, '{}'), true);

const rows = [
  { sku: 'GPU-1', name: 'RTX 4060 8GB', category: 'NVIDIA GPUs', brand: 'NVIDIA', price: 98000, qty: 3, status: 'In Stock', condition: 'New', specs: '8GB' },
  { sku: 'GPU-2', name: 'RTX 4060 Ti 8GB', category: 'NVIDIA GPUs', brand: 'NVIDIA', price: 125000, qty: 1, status: 'Low Stock', condition: 'New', specs: '8GB' },
  { sku: 'CPU-A089', name: 'Ryzen 5 4600G', category: 'AMD CPUs', brand: 'AMD', price: 27000, qty: 2, status: 'In Stock', condition: 'New', specs: '6C/12T' },
  { sku: 'PRE-005', name: 'High-End Gaming PC', category: 'Prebuilt PCs', brand: 'Custom', price: 1050000, qty: 0, status: 'Out of Stock', condition: 'New', specs: '' },
  { sku: 'SERVICE-006', name: 'PC Diagnostic and Troubleshooting', category: 'Services', brand: 'Shop', price: 2000, qty: 0, status: 'Out of Stock', condition: 'Service', specs: '' }
];

assert.ok(searchInventory(rows, 'rtx 4060', 5).length >= 2);
assert.equal(resolveProduct(rows, { sku: 'CPU-A089' }).item.name, 'Ryzen 5 4600G');
assert.equal(resolveProduct(rows, { product: 'rtx 4060' }).uncertain, true);
assert.equal(resolveProduct(rows, { product: 'no such part' }).reason, 'not_found');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-'));
const header = 'SKU,Category,Product Name,Brand,Tier,Specifications,Estimated Price (PKR),Stock Qty,Reorder Level,Warranty,Condition,Total Value (PKR),Stock Status';
const lines = rows.map((r) => [r.sku, r.category, r.name, r.brand, 'Average', r.specs, r.price, r.qty, 1, '1 year', r.condition, r.price * r.qty, r.status].join(','));
process.env.ARIA_LOCAL_CSV = path.join(dir, 'inv.csv');
process.env.ARIA_LOCAL_STORE = path.join(dir, 'store.json');
delete process.env.SPREADSHEET_ID;
delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
fs.writeFileSync(process.env.ARIA_LOCAL_CSV, [header, ...lines].join('\n'));

const store = await import('./store.js');
const search = await store.search('Ryzen 5 4600G');
assert.equal(search.matches.length, 1);
assert.equal(search.matches[0].sku, 'CPU-A089');

const missing = await store.createOrder({ customer_name: 'Ayesha Khan', product: 'Ryzen 5 4600G', qty: 1 }, 'call-1');
assert.equal(missing.saved, false);

const order = await store.createOrder({ customer_name: 'Ayesha Khan', phone: '03001234567', product: 'Ryzen 5 4600G', qty: 1 }, 'call-1');
assert.equal(order.saved, true);
assert.equal(order.order.sku, 'CPU-A089');
const again = await store.createOrder({ customer_name: 'Ayesha Khan', phone: '03001234567', sku: 'CPU-A089', qty: 1 }, 'call-1');
assert.equal(again.duplicate, true);
const listed = await store.ordersOnly();
assert.equal(listed.orders.length, 1);

const fuzzy = await store.createOrder({ customer_name: 'Ayesha Khan', phone: '03001234567', product: 'rtx 4060', qty: 1 }, 'call-2');
assert.equal(fuzzy.saved, false);
assert.equal(fuzzy.reason, 'ambiguous');

const soldOut = await store.createOrder({ customer_name: 'Ayesha Khan', phone: '03001234567', sku: 'PRE-005', qty: 1 }, 'call-3');
assert.equal(soldOut.reason, 'out_of_stock');

const service = await store.createOrder({ customer_name: 'Ayesha Khan', phone: '03001234567', sku: 'SERVICE-006', qty: 1 }, 'call-4');
assert.equal(service.reason, 'service');

const repair = await store.createRequest({ customer_name: 'Bilal Ahmed', phone: '03007654321', type: 'repair', subject: 'No display', notes: 'PC turns on but the screen stays black.' }, 'call-5');
assert.equal(repair.saved, true);
assert.match(repair.say, /contact you shortly/);
const reqs = await store.requestsOnly();
assert.equal(reqs.requests.length, 1);

const dash = await store.dashboard();
assert.equal(dash.summary.total, rows.length);
assert.equal(dash.orders.length, 1);
console.log('match and order checks passed');
