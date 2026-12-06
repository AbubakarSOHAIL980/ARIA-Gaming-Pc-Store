import { send } from '../lib/http.js';
import { inventoryOnly } from '../lib/store.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Use GET.' });
  try {
    send(res, 200, await inventoryOnly());
  } catch (err) {
    send(res, err.status || 500, { ok: false, error: err.message });
  }
}
