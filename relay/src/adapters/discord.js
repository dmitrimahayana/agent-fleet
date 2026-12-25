// Discord interactions endpoint: a `/issue text:<...>` slash command from DISCORD_ALLOWED_USERS.
import { verifyEd25519 } from '../crypto.js';
import { makeEvent } from '../event.js';

const PING = 1;
const APPLICATION_COMMAND = 2;
const EPHEMERAL = 64;

export default {
  name: 'discord',
  enabled: (config) => Boolean(config.discord.publicKey),

  verify({ headers, rawBody, config }) {
    const sig = headers['x-signature-ed25519'];
    const ts = headers['x-signature-timestamp'];
    return Boolean(sig && ts) && verifyEd25519(config.discord.publicKey, ts + rawBody, sig);
  },

  parse({ body, config }) {
    if (body.type === PING) return { respond: { status: 200, json: { type: 1 } } };
    if (body.type !== APPLICATION_COMMAND || body.data?.name !== 'issue') return { ignore: 'not the /issue command' };
    const user = body.member?.user ?? body.user ?? {};
    if (!config.discord.allowedUsers.includes(String(user.id))) {
      return { ignore: 'user not allowed', respond: { status: 200, json: { type: 4, data: { content: 'You are not allowed to start fleet work.', flags: EPHEMERAL } } } };
    }
    const text = String(body.data.options?.find((o) => o.name === 'text')?.value ?? '').trim();
    return {
      event: makeEvent({
        source: 'discord',
        title: text.split('\n')[0],
        body: text,
        author: user.username ?? user.id,
        origin: { channel: 'discord', channelId: body.channel_id },
      }),
      respond: { status: 200, json: { type: 4, data: { content: 'Got it. Creating a ticket and starting triage.' } } },
    };
  },
};
