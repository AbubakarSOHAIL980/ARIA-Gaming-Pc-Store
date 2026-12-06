import { readJson, send, toolAuthorized, toolSpecs } from '../../lib/http.js';
import { createOrder, createRequest, search } from '../../lib/store.js';

export default async function handler(req, res) {
  const origin = `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host || 'localhost'}`;
  if (req.method === 'GET') return send(res, 200, toolSpecs(origin));
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Use POST.' });
  const { raw, json } = await readJson(req);
  if (!json || typeof json !== 'object') return send(res, 400, { ok: false, error: 'Expected a JSON body.' });
  if (!toolAuthorized(req, raw)) return send(res, 401, { ok: false, error: 'Unauthorized tool call.' });
  const url = new URL(req.url || '/', 'http://localhost');
  const known = ['search_inventory', 'create_order', 'create_request'];
  const name = url.searchParams.get('fn') || (known.includes(json.name) ? json.name : '');
  const args = json.args && typeof json.args === 'object' ? json.args : json;
  const callId = json.call?.call_id || args.call_id || '';
  try {
    if (name === 'search_inventory') return send(res, 200, await search(args.query || args.product || ''));
    if (name === 'create_order') return send(res, 200, await createOrder(args, callId));
    if (name === 'create_request') return send(res, 200, await createRequest(args, callId));
    return send(res, 400, { ok: false, error: 'Unknown function. Use search_inventory, create_order, or create_request.' });
  } catch (err) {
    send(res, err.status || 500, { ok: false, saved: false, error: err.message, say: 'The shop system could not be reached. Ask the customer to try again.' });
  }
}
