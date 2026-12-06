import fs from 'fs';
import path from 'path';
import {
  availability, cleanName, cleanPhone, cleanQty, isService, parsePrice, publicItem, relevantMatches, resolveProduct, summarize
} from './match.js';
import {
  appendOrder, appendRequest, loadInventory, loadLocalInventory, loadOrders, loadRequests, sheetsConfigured
} from './sheets.js';

function localStorePath() {
  return process.env.ARIA_LOCAL_STORE || '';
}

function readLocal() {
  const file = localStorePath();
  if (!file || !fs.existsSync(file)) return { orders: [], requests: [] };
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeLocal(data) {
  const file = localStorePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

async function inventory() {
  if (sheetsConfigured()) return loadInventory();
  if (process.env.ARIA_LOCAL_CSV) return loadLocalInventory(process.env.ARIA_LOCAL_CSV);
  const err = new Error('Inventory is not connected. Set SPREADSHEET_ID and GOOGLE_SERVICE_ACCOUNT_JSON.');
  err.status = 503;
  throw err;
}

async function orders() {
  if (sheetsConfigured()) return loadOrders();
  if (localStorePath()) return readLocal().orders;
  return [];
}

async function requests() {
  if (sheetsConfigured()) return loadRequests();
  if (localStorePath()) return readLocal().requests;
  return [];
}

export async function dashboard() {
  const rows = await inventory();
  const [orderRows, requestRows] = await Promise.all([orders(), requests()]);
  return {
    ok: true,
    summary: summarize(rows),
    items: rows.map(publicItem),
    orders: orderRows,
    requests: requestRows
  };
}

export async function inventoryOnly() {
  const rows = await inventory();
  return { ok: true, summary: summarize(rows), items: rows.map(publicItem) };
}

export async function ordersOnly() {
  return { ok: true, orders: await orders() };
}

export async function requestsOnly() {
  return { ok: true, requests: await requests() };
}

function sayMatches(matches) {
  return matches.map(publicItem);
}

export async function search(query) {
  const rows = await inventory();
  const matches = relevantMatches(rows, query, 5).map((x) => publicItem(x.row));
  if (!matches.length) {
    return { ok: true, saved: false, uncertain: true, reason: 'not_found', matches: [], say: 'No matching product is in the shop inventory. Ask the customer to describe the part again. Do not invent a product or a price.' };
  }
  return {
    ok: true,
    saved: false,
    matches,
    say: matches.length > 1
      ? 'More than one product matches. Read the names and prices, then ask which one they want. Do not place an order yet.'
      : 'One product matches. Tell the customer the name, price in PKR, and whether it is in stock.'
  };
}

function requireStore() {
  if (sheetsConfigured() || localStorePath()) return;
  const err = new Error('Google Sheet is not connected, so this cannot be saved.');
  err.status = 503;
  throw err;
}

async function saveOrder(order) {
  requireStore();
  if (sheetsConfigured()) {
    await appendOrder(order);
    return;
  }
  const data = readLocal();
  data.orders.push(order);
  writeLocal(data);
}

async function saveRequest(item) {
  requireStore();
  if (sheetsConfigured()) {
    await appendRequest(item);
    return;
  }
  const data = readLocal();
  data.requests.push(item);
  writeLocal(data);
}

export async function createOrder(args, callId) {
  const customer = cleanName(args.customer_name || args.name);
  const phone = cleanPhone(args.phone);
  const qty = cleanQty(args.qty ?? args.quantity ?? 1);
  if (!customer || !phone || !qty) {
    return { ok: true, saved: false, uncertain: true, reason: 'missing_details', say: 'The name, phone number, or quantity is missing or unclear. Ask for them again. Do not save an order.' };
  }
  const rows = await inventory();
  const found = resolveProduct(rows, { sku: args.sku, product: args.product || args.query });
  if (found.uncertain) {
    return { ok: true, saved: false, uncertain: true, reason: found.reason, matches: sayMatches(found.matches || []), say: 'The product is not a single clear match. Ask which exact item they want. Do not save an order.' };
  }
  const item = found.item;
  if (isService(item)) {
    return { ok: true, saved: false, uncertain: true, reason: 'service', say: 'This is a shop service, not a stocked product. Collect the problem, then use create_request. Do not save an order.' };
  }
  const state = availability(item);
  if (state === 'out') {
    return { ok: true, saved: false, uncertain: true, reason: 'out_of_stock', matches: [publicItem(item)], say: 'That item is out of stock. Offer to take their details so someone can call them. Use create_request. Do not save an order.' };
  }
  if (qty > Number(item.qty)) {
    return { ok: true, saved: false, uncertain: true, reason: 'insufficient_stock', matches: [publicItem(item)], say: `Only ${item.qty} are in stock. Ask if they want that many, or take a request. Do not save an order for more than the stock.` };
  }
  const existing = (await orders()).find((o) => o.callId === callId && o.sku === item.sku && o.phone === phone);
  if (existing) return { ok: true, saved: true, duplicate: true, order: existing, say: 'This order is already saved. Confirm it to the customer. Do not create another one.' };
  const order = {
    time: new Date().toISOString(),
    customer,
    phone,
    sku: item.sku,
    product: item.name,
    qty,
    price: parsePrice(item.price),
    status: 'New',
    source: 'voice',
    callId: callId || ''
  };
  await saveOrder(order);
  return { ok: true, saved: true, order, say: `The order for ${item.name} is saved. Tell the customer it is placed and the shop will confirm on their phone.` };
}

export async function createRequest(args, callId) {
  const name = cleanName(args.customer_name || args.name);
  const phone = cleanPhone(args.phone);
  const notes = String(args.notes || args.problem || args.issue || '').replace(/\s+/g, ' ').trim();
  const subject = String(args.subject || args.product || args.service || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const type = ['repair', 'human', 'service'].includes(String(args.type || '').toLowerCase()) ? String(args.type).toLowerCase() : 'human';
  if (!name || !phone || notes.length < 3) {
    return { ok: true, saved: false, uncertain: true, reason: 'missing_details', say: 'Name, phone, or the problem is missing. Ask for what is missing. Do not save a request yet.' };
  }
  const existing = (await requests()).find((r) => r.callId === callId && r.phone === phone && r.notes === notes);
  if (existing) return { ok: true, saved: true, duplicate: true, request: existing, say: "I've got your info. Our person will contact you shortly." };
  const item = {
    time: new Date().toISOString(),
    name,
    phone,
    type,
    subject,
    notes: notes.slice(0, 500),
    status: 'Open',
    callId: callId || ''
  };
  await saveRequest(item);
  return { ok: true, saved: true, request: item, say: "I've got your info. Our person will contact you shortly." };
}
