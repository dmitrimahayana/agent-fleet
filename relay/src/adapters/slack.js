// Slack Events API.
//   app_mention          a new issue (or, inside a thread with an open question, the answer)
//   message in a thread  the answer to a question the fleet asked in that thread
// Only people in SLACK_ALLOWED_USERS can start or steer work.
import { hmacHex, safeEqual } from '../crypto.js';
import { makeEvent } from '../event.js';
import { originKey } from '../pending.js';

const MAX_SKEW_SECONDS = 300;
const stripMentions = (text) => String(text ?? '').replace(/<@[A-Z0-9]+>/g, '').trim();

export default {
  name: 'slack',
  enabled: (config) => Boolean(config.slack.signingSecret),

  verify({ headers, rawBody, config, now = Date.now() }) {
    const ts = Number(headers['x-slack-request-timestamp']);
    if (!ts || Math.abs(now / 1000 - ts) > MAX_SKEW_SECONDS) return false;
    const expected = `v0=${hmacHex(config.slack.signingSecret, `v0:${ts}:${rawBody}`)}`;
    return safeEqual(expected, headers['x-slack-signature']);
  },

  parse({ body, headers = {}, config }) {
    if (body.type === 'url_verification') return { respond: { status: 200, json: { challenge: body.challenge } } };
    // Slack retries when we take over 3 s. The first delivery is still being handled.
    if (headers['x-slack-retry-num']) return { ignore: 'slack retry' };
    const ev = body.event;
    if (body.type !== 'event_callback' || !ev) return { ignore: 'not an event' };
    if (ev.bot_id || ev.subtype) return { ignore: 'bot message or edit' };
    if (!config.slack.allowedUsers.includes(ev.user)) return { ignore: 'user not allowed' };
    const text = stripMentions(ev.text);
    const answer = ev.thread_ts
      ? { key: originKey({ channel: 'slack', channelId: ev.channel, threadTs: ev.thread_ts }), text, author: ev.user, source: 'slack' }
      : null;

    if (ev.type === 'app_mention') {
      return {
        answer,
        event: makeEvent({
          source: 'slack',
          title: text.split('\n')[0],
          body: text,
          author: ev.user,
          origin: { channel: 'slack', channelId: ev.channel, threadTs: ev.thread_ts ?? ev.ts },
        }),
      };
    }
    if (ev.type === 'message' && answer) {
      // A mention of the bot also arrives as app_mention; handle it there only.
      const botId = body.authorizations?.[0]?.user_id;
      if (botId && String(ev.text ?? '').includes(`<@${botId}>`)) return { ignore: 'handled as app_mention' };
      return { answer, ignoreIfNoQuestion: 'no open question in this thread' };
    }
    return { ignore: 'not a mention or thread reply' };
  },
};
