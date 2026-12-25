import { createHmac } from 'node:crypto';

// Signed reply to the origin through the relay's /v1/reply endpoint.
export async function sendReply({ relayUrl, secret, origin, ticket, text, await: wait, fetch = globalThis.fetch }) {
  if (!relayUrl || !secret || !origin) return { skipped: true };
  const body = JSON.stringify(wait ? { origin, ticket, text, await: wait } : { origin, ticket, text });
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  const res = await fetch(`${relayUrl.replace(/\/$/, '')}/v1/reply`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-fleet-signature': `sha256=${signature}` },
    body,
  });
  if (!res.ok) throw new Error(`relay reply -> ${res.status}`);
  return { ok: true };
}
