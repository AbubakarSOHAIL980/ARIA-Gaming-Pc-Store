import { send } from '../lib/http.js';
import { ordersOnly } from '../lib/store.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Use GET.' });
  try {
    send(res, 200, await ordersOnly());
  } catch (err) {
    send(res, err.status || 500, { ok: false, error: err.message });
  }
}
