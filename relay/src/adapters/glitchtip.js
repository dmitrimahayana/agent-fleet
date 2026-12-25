// GlitchTip alert webhook. GlitchTip sends a Slack-style payload and cannot
// sign requests, so the shared token goes in the URL query (?token=...).
import { safeEqual } from '../crypto.js';
import { makeEvent } from '../event.js';

export default {
  name: 'glitchtip',
  enabled: (config) => Boolean(config.monitoring.token),

  verify({ query, config }) {
    return safeEqual(query.get('token'), config.monitoring.token);
  },

  parse({ body }) {
    const attachments = body.attachments ?? [];
    if (attachments.length === 0) return { ignore: 'no alert attachments' };
    const first = attachments[0];
    const fields = (first.fields ?? []).map((f) => `${f.title}: ${f.value}`).join('\n');
    return {
      event: makeEvent({
        source: 'monitoring',
        title: `[GlitchTip] ${first.title ?? body.text ?? 'Alert'}`,
        body: [body.text, first.text, fields, first.title_link].filter(Boolean).join('\n\n'),
        author: 'glitchtip',
        severity: 'high',
        fingerprint: first.title_link ?? first.title ?? null,
        link: first.title_link ?? null,
        origin: { channel: 'monitoring', tool: 'glitchtip' },
      }),
    };
  },
};
