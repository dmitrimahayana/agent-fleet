// Inbound email, posted as JSON by any inbound-mail service
// (Cloudflare Email Workers, Postmark, Mailgun routes, a small IMAP poller).
// Expected body: { from, subject, text, messageId }.
import { safeEqual } from '../crypto.js';
import { makeEvent } from '../event.js';

const addressOf = (from) => (String(from).match(/<([^>]+)>/)?.[1] ?? String(from)).trim().toLowerCase();

export default {
  name: 'email',
  enabled: (config) => Boolean(config.email.inboundToken),

  verify({ headers, config }) {
    return safeEqual(headers['x-fleet-token'], config.email.inboundToken);
  },

  parse({ body, config }) {
    const from = addressOf(body.from ?? '');
    if (!config.email.allowedSenders.includes(from)) return { ignore: 'sender not allowed' };
    return {
      event: makeEvent({
        source: 'email',
        title: body.subject,
        body: body.text ?? '',
        author: from,
        origin: { channel: 'email', to: from, subject: body.subject ?? '', messageId: body.messageId ?? null },
      }),
    };
  },
};
