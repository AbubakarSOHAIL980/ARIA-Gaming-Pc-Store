export function norm(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function skuKey(s) {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function parsePrice(v) {
  const n = Number(String(v ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export function parseQty(v) {
  const n = Number(String(v ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export function isService(row) {
  const cat = norm(row.category);
  const cond = norm(row.condition);
  return cat === 'services' || cond === 'service';
}

export function availability(row) {
  if (isService(row)) return 'service';
  const status = norm(row.status);
  const qty = parseQty(row.qty);
  if (status.includes('out') || qty <= 0) return 'out';
  if (status.includes('low')) return 'low';
  return 'in';
}

export function cleanPhone(v) {
  const digits = String(v ?? '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return '';
  return digits;
}

export function cleanName(v) {
  const name = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 80) return '';
  if (!/[a-zA-Z\u0600-\u06FF]/.test(name)) return '';
  return name;
}

export function cleanQty(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 10) return 0;
  return n;
}

function tokens(q) {
  return norm(q).split(' ').filter((t) => t.length > 1);
}

export function searchInventory(rows, query, limit = 5) {
  const q = norm(query);
  const want = tokens(query);
  if (!q || !want.length) return [];
  const ranked = [];
  for (const row of rows) {
    const name = norm(row.name);
    const sku = skuKey(row.sku);
    const hay = norm([row.sku, row.name, row.brand, row.category, row.tier, row.specs].join(' '));
    let score = 0;
    if (sku && sku === skuKey(query)) score += 100;
    if (name === q) score += 80;
    if (name.includes(q)) score += 40;
    for (const t of want) {
      if (name.includes(t)) score += 8;
      else if (norm(row.brand + ' ' + row.category).includes(t)) score += 2;
      else if (hay.includes(t)) score += 1;
    }
    if (score > 0) ranked.push({ row, score });
  }
  ranked.sort((a, b) => b.score - a.score || String(a.row.name).localeCompare(String(b.row.name)));
  return ranked.slice(0, limit);
}

export function relevantMatches(rows, query, limit = 5) {
  const strong = tokens(query).filter((t) => t.length >= 3);
  const ranked = searchInventory(rows, query, 12);
  const kept = strong.length
    ? ranked.filter((x) => strong.every((t) => norm([x.row.name, x.row.sku, x.row.brand, x.row.category].join(' ')).includes(t)))
    : ranked.filter((x) => x.score >= 16);
  return kept.slice(0, limit);
}

export function resolveProduct(rows, { sku, product } = {}) {
  const code = skuKey(sku);
  if (code) {
    const exact = rows.filter((r) => skuKey(r.sku) === code);
    if (exact.length === 1) return { item: exact[0] };
    if (exact.length > 1) return { uncertain: true, reason: 'ambiguous', matches: exact.slice(0, 5) };
  }
  const query = product || sku || '';
  const ranked = relevantMatches(rows, query, 5);
  if (!ranked.length) return { uncertain: true, reason: 'not_found', matches: [] };
  const [best, second] = ranked;
  const q = norm(query);
  const exactName = rows.filter((r) => norm(r.name) === q);
  if (exactName.length === 1) return { item: exactName[0] };
  const want = tokens(query);
  const covers = (row) => want.every((t) => norm(row.name + ' ' + row.sku).includes(t));
  const clear = covers(best.row) && best.score >= 24 && (!second || best.score >= second.score + 12);
  if (clear) return { item: best.row };
  return { uncertain: true, reason: 'ambiguous', matches: ranked.map((x) => x.row) };
}

export function publicItem(row) {
  const state = availability(row);
  return {
    sku: row.sku,
    name: row.name,
    category: row.category,
    brand: row.brand,
    price_pkr: parsePrice(row.price),
    qty: parseQty(row.qty),
    status: row.status || state,
    availability: state,
    sellable: state === 'in' || state === 'low',
    warranty: row.warranty || '',
    specs: row.specs || ''
  };
}

export function summarize(rows) {
  const s = { total: rows.length, inStock: 0, low: 0, out: 0, services: 0 };
  for (const row of rows) {
    if (isService(row)) s.services += 1;
    const status = norm(row.status);
    if (status.includes('out')) s.out += 1;
    else if (status.includes('low')) s.low += 1;
    else if (status.includes('in')) s.inStock += 1;
  }
  return s;
}
