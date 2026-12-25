// Sends a message back to wherever the issue came from.
import { request, githubHeaders } from './http.js';
import { commentOnTicket, GITHUB_MARK } from './tickets.js';

const senders = {
  async slack({ config, origin, text, fetch }) {
    const res = await request(fetch, 'https://slack.com/api/chat.postMessage', {
      headers: { authorization: `Bearer ${config.slack.botToken}` },
      json: { channel: origin.channelId, thread_ts: origin.threadTs, text },
    });
    if (res.ok === false) throw new Error(`slack: ${res.error}`);
  },
  async discord({ config, origin, text, fetch }) {
    await request(fetch, `https://discord.com/api/v10/channels/${origin.channelId}/messages`, {
      headers: { authorization: `Bot ${config.discord.botToken}` },
      json: { content: text.slice(0, 2000) },
    });
  },
  async telegram({ config, origin, text, fetch }) {
    await request(fetch, `https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`, {
      json: { chat_id: origin.chatId, text: text.slice(0, 4096), reply_to_message_id: origin.messageId },
    });
  },
  async email({ config, origin, text, fetch }) {
    if (!config.email.resendApiKey) return;
    await request(fetch, 'https://api.resend.com/emails', {
      headers: { authorization: `Bearer ${config.email.resendApiKey}` },
      json: { from: config.email.from, to: origin.to, subject: `Re: ${origin.subject}`, text, headers: origin.messageId ? { 'In-Reply-To': origin.messageId } : undefined },
    });
  },
  async github({ config, origin, text, fetch }) {
    await request(fetch, `https://api.github.com/repos/${origin.repo}/issues/${origin.number}/comments`, {
      headers: githubHeaders(config.github.token),
      json: { body: `${text}\n\n${GITHUB_MARK}` },
    });
  },
  // Jira and monitoring origins are answered on the ticket itself.
  async jira() {},
  async monitoring() {},
};

export async function reply({ config, origin, ticket, text, fetch }) {
  const errors = [];
  const send = senders[origin?.channel];
  if (send) await send({ config, origin, text, fetch }).catch((e) => errors.push(e.message));
  // A GitHub-issue origin that is also the ticket already got the comment above.
  const alreadyPosted = origin?.channel === 'github' && ticket?.system === 'github' && origin.repo === ticket.repo && origin.number === ticket.number;
  if (ticket && !alreadyPosted) await commentOnTicket({ config, ticket, text, fetch }).catch((e) => errors.push(e.message));
  return errors;
}
