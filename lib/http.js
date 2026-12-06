import crypto from 'crypto';

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export async function readJson(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return { raw: JSON.stringify(req.body), json: req.body };
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return { raw: '', json: {} };
  try { return { raw, json: JSON.parse(raw) }; }
  catch { return { raw, json: null }; }
}

export function verifyRetell(raw, signature) {
  const key = process.env.RETELL_API_KEY;
  if (!key || typeof signature !== 'string') return false;
  const match = /v=(\d+),d=(.*)/.exec(signature);
  if (!match) return false;
  const stamp = Number(match[1]);
  if (!Number.isFinite(stamp) || Math.abs(Date.now() - stamp) > 5 * 60 * 1000) return false;
  const expected = crypto.createHmac('sha256', key).update(raw + stamp).digest('hex');
  const left = Buffer.from(expected);
  const right = Buffer.from(match[2]);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function toolAuthorized(req, raw) {
  const signature = req.headers['x-retell-signature'];
  if (signature && verifyRetell(raw, signature)) return true;
  const secret = process.env.RETELL_TOOL_SECRET;
  if (!secret) return false;
  const header = req.headers['x-aria-key'] || '';
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const given = header || bearer;
  const a = Buffer.from(String(given));
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function toolSpecs(origin) {
  const url = origin.replace(/\/$/, '') + '/api/retell/tool';
  const header = { 'x-aria-key': 'RETELL_TOOL_SECRET value' };
  const fn = (name, description, properties, required) => ({
    name,
    description,
    method: 'POST',
    url: `${url}?fn=${name}`,
    headers: header,
    timeout_ms: 20000,
    parameters: { type: 'object', properties, required }
  });
  return {
    prompt: 'When the customer wants to buy a part or a PC, call search_inventory first and speak only those results. Call create_order only after you have one product, their name, their phone number, and a quantity, and the tool says saved is true. For a repair, a PC problem, a complaint, or a request to talk to a person, collect their name, phone, and what is wrong, then call create_request. After it is saved, say: I have got your info. Our person will contact you shortly. If a tool says uncertain, ask one question and do not say the order is placed.',
    functions: [
      fn('search_inventory', 'Look up gaming PC parts, prebuilt PCs, and shop services in the live inventory. Use this before quoting a price or stock level.', {
        query: { type: 'string', description: 'Product name, SKU, or what the customer asked for, such as RTX 4060 or Ryzen 5 5600G.' }
      }, ['query']),
      fn('create_order', 'Save a purchase only when one in-stock product is confirmed and the customer name, phone, and quantity are known.', {
        customer_name: { type: 'string', description: 'Customer full name.' },
        phone: { type: 'string', description: 'Customer phone number.' },
        product: { type: 'string', description: 'Exact product name from search_inventory.' },
        sku: { type: 'string', description: 'SKU from search_inventory, when the customer confirmed that item.' },
        qty: { type: 'integer', description: 'How many they want, from 1 to 10.' }
      }, ['customer_name', 'phone', 'product', 'qty']),
      fn('create_request', 'Save a repair, PC fix, complaint, service booking, or request for a person. Do not use this for a normal in-stock purchase.', {
        customer_name: { type: 'string', description: 'Customer full name.' },
        phone: { type: 'string', description: 'Customer phone number.' },
        type: { type: 'string', description: 'repair, human, or service.' },
        subject: { type: 'string', description: 'Short subject, such as the PC or the service.' },
        notes: { type: 'string', description: 'What is wrong or what they need, in their words.' }
      }, ['customer_name', 'phone', 'type', 'notes'])
    ]
  };
}
