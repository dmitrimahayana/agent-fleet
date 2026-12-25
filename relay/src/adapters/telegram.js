// Telegram bot webhook: `/issue <text>` from an allowed chat.
import { safeEqual } from '../crypto.js';
import { makeEvent } from '../event.js';

export default {
  name: 'telegram',
  enabled: (config) => Boolean(config.telegram.webhookSecret && config.telegram.botToken),

  verify({ headers, config }) {
    return safeEqual(headers['x-telegram-bot-api-secret-token'], config.telegram.webhookSecret);
  },

  parse({ body, config }) {
    const msg = body.message;
    if (!msg?.text) return { ignore: 'no text message' };
    if (!config.telegram.allowedChatIds.includes(String(msg.chat.id))) return { ignore: 'chat not allowed' };
    const match = msg.text.match(/^\/issue(?:@\w+)?\s+([\s\S]+)/);
    if (!match) return { ignore: 'not an /issue command' };
    const text = match[1].trim();
    return {
      event: makeEvent({
        source: 'telegram',
        title: text.split('\n')[0],
        body: text,
        author: msg.from?.username ?? String(msg.from?.id ?? 'unknown'),
        origin: { channel: 'telegram', chatId: msg.chat.id, messageId: msg.message_id },
      }),
    };
  },
};
