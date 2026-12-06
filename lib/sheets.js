import crypto from 'crypto';
import fs from 'fs';
import { parsePrice, parseQty } from './match.js';

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const ORDER_HEADERS = ['Time', 'Customer', 'Phone', 'SKU', 'Product', 'Qty', 'Unit price (PKR)', 'Status', 'Source', 'Call ID'];
const REQUEST_HEADERS = ['Time', 'Name', 'Phone', 'Type', 'Subject', 'Notes', 'Status', 'Call ID'];

let tokenCache = null;
let inventoryCache = null;
let tabsReady = false;

function serviceAccount() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  if (parsed.private_key) parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
  return parsed;
}

function b64url(value) {
  return Buffer.from(value).toString('base64url');
}

export function sheetsConfigured() {
  return Boolean(process.env.SPREADSHEET_ID && serviceAccount());
}

async function accessToken() {
  if (tokenCache && tokenCache.exp > Date.now() + 60000) return tokenCache.token;
  const sa = serviceAccount();
  if (!sa?.client_email || !sa?.private_key) throw new Error('Google service account is not configured.');
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const jwt = `${header}.${claim}.${signer.sign(sa.private_key, 'base64url')}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(data.error_description || 'Google authentication failed.');
  tokenCache = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return data.access_token;
}

async function api(path, options = {}) {
  const token = await accessToken();
  const res = await fetch(SHEETS + path, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const message = data.error?.message || res.statusText;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

function spreadsheetId() {
  const id = process.env.SPREADSHEET_ID;
  if (!id) throw new Error('SPREADSHEET_ID is not set.');
  return id;
}

export async function sheetTitles() {
  const data = await api(`/${spreadsheetId()}?fields=sheets.properties.title`);
  return (data.sheets || []).map((s) => s.properties.title);
}

async function addSheet(title) {
  try {
    await api(`/${spreadsheetId()}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title } } }] })
    });
  } catch (err) {
    if (!/already exists/i.test(err.message)) throw err;
  }
}

async function writeHeaders(title, headers) {
  const range = `${title}!A1:${column(headers.length)}1`;
  await api(`/${spreadsheetId()}/values/${encodeURIComponent(range)}?valueInputOption=RAW`, {
    method: 'PUT',
    body: JSON.stringify({ values: [headers] })
  });
}

function column(n) {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export async function ensureTabs() {
  if (tabsReady) return;
  const titles = await sheetTitles();
  if (!titles.includes('Orders')) {
    await addSheet('Orders');
    await writeHeaders('Orders', ORDER_HEADERS);
  }
  if (!titles.includes('Requests')) {
    await addSheet('Requests');
    await writeHeaders('Requests', REQUEST_HEADERS);
  }
  const orders = await readGrid('Orders');
  if (!orders.length || orders[0][0] !== 'Time') await writeHeaders('Orders', ORDER_HEADERS);
  const requests = await readGrid('Requests');
  if (!requests.length || requests[0][0] !== 'Time') await writeHeaders('Requests', REQUEST_HEADERS);
  tabsReady = true;
}

async function readGrid(title) {
  const data = await api(`/${spreadsheetId()}/values/${encodeURIComponent(title + '!A1:L2000')}`);
  return data.values || [];
}

function headerIndex(headers) {
  const map = {};
  headers.forEach((h, i) => { map[String(h || '').trim().toLowerCase()] = i; });
  return map;
}

function cell(row, map, names) {
  for (const name of names) {
    if (map[name] != null) return row[map[name]] ?? '';
  }
  return '';
}

export function rowsFromGrid(grid) {
  let headerAt = grid.findIndex((row) => String(row[0] || '').trim().toLowerCase() === 'sku');
  if (headerAt < 0) return [];
  const map = headerIndex(grid[headerAt]);
  return grid.slice(headerAt + 1).filter((row) => row.some((c) => String(c || '').trim())).map((row) => ({
    sku: String(cell(row, map, ['sku'])).trim(),
    category: String(cell(row, map, ['category'])).trim(),
    name: String(cell(row, map, ['product name', 'name'])).trim(),
    brand: String(cell(row, map, ['brand'])).trim(),
    tier: String(cell(row, map, ['tier'])).trim(),
    specs: String(cell(row, map, ['specifications', 'specs'])).trim(),
    price: parsePrice(cell(row, map, ['estimated price (pkr)', 'price'])),
    qty: parseQty(cell(row, map, ['stock qty', 'quantity', 'qty'])),
    reorder: parseQty(cell(row, map, ['reorder level'])),
    warranty: String(cell(row, map, ['warranty'])).trim(),
    condition: String(cell(row, map, ['condition'])).trim(),
    status: String(cell(row, map, ['stock status', 'status'])).trim()
  })).filter((row) => row.sku || row.name);
}

async function inventoryTitle() {
  if (process.env.INVENTORY_TAB) return process.env.INVENTORY_TAB;
  const titles = (await sheetTitles()).filter((t) => t !== 'Orders' && t !== 'Requests');
  for (const title of titles) {
    const grid = await readGrid(title);
    if (grid.some((row) => String(row[0] || '').trim().toLowerCase() === 'sku')) return title;
  }
  throw new Error('No inventory tab with a SKU header was found.');
}

export async function loadInventory() {
  if (inventoryCache && inventoryCache.exp > Date.now()) return inventoryCache.rows;
  const rows = rowsFromGrid(await readGrid(await inventoryTitle()));
  inventoryCache = { rows, exp: Date.now() + 30000 };
  return rows;
}

function objects(grid, fields) {
  if (!grid.length) return [];
  const map = headerIndex(grid[0]);
  return grid.slice(1).filter((row) => row.some((c) => String(c || '').trim())).map((row) => {
    const item = {};
    for (const [key, names] of Object.entries(fields)) item[key] = String(cell(row, map, names) ?? '').trim();
    return item;
  });
}

export async function loadOrders() {
  await ensureTabs();
  return objects(await readGrid('Orders'), {
    time: ['time'],
    customer: ['customer'],
    phone: ['phone'],
    sku: ['sku'],
    product: ['product'],
    qty: ['qty'],
    price: ['unit price (pkr)'],
    status: ['status'],
    source: ['source'],
    callId: ['call id']
  });
}

export async function loadRequests() {
  await ensureTabs();
  return objects(await readGrid('Requests'), {
    time: ['time'],
    name: ['name'],
    phone: ['phone'],
    type: ['type'],
    subject: ['subject'],
    notes: ['notes'],
    status: ['status'],
    callId: ['call id']
  });
}

async function append(title, row) {
  await api(`/${spreadsheetId()}/values/${encodeURIComponent(title + '!A1')}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, {
    method: 'POST',
    body: JSON.stringify({ values: [row] })
  });
}

export async function appendOrder(order) {
  await ensureTabs();
  await append('Orders', [order.time, order.customer, order.phone, order.sku, order.product, order.qty, order.price, order.status, order.source, order.callId]);
}

export async function appendRequest(item) {
  await ensureTabs();
  await append('Requests', [item.time, item.name, item.phone, item.type, item.subject, item.notes, item.status, item.callId]);
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function loadLocalInventory(file) {
  return rowsFromGrid(parseCsv(fs.readFileSync(file, 'utf8')));
}
