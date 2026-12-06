import { readJson, send } from '../../lib/http.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Use POST.' });
  const key = process.env.RETELL_API_KEY;
  const agentId = process.env.RETELL_AGENT_ID;
  if (!key || !agentId) {
    return send(res, 503, { ok: false, error: 'Retell is not configured. Add RETELL_API_KEY and RETELL_AGENT_ID on the server.' });
  }
  const { json } = await readJson(req);
  const body = json && typeof json === 'object' ? { ...json } : {};
  delete body.hooks;
  delete body.transcript;
  delete body.audio;
  body.agent_id = agentId;
  try {
    const upstream = await fetch('https://api.retellai.com/v3/create-web-call', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const text = await upstream.text();
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
    res.end(text);
  } catch (err) {
    send(res, 502, { ok: false, error: err.message });
  }
}
