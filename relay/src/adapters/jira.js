// Jira Cloud webhook.
//   issue created or updated with the agent label  a new issue
//   comment created                                 the answer to an open fleet question on that ticket
// Tickets the relay created itself carry `fleet-created` and are skipped,
// so a monitoring alert never starts two runs.
import { hmacHex, safeEqual } from '../crypto.js';
import { makeEvent } from '../event.js';
import { JIRA_MARK } from '../outbound/tickets.js';

export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text ?? '';
  const inner = (node.content ?? []).map(adfToText).join(node.type === 'doc' ? '\n' : '');
  return ['paragraph', 'heading', 'listItem', 'codeBlock'].includes(node.type) ? `${inner}\n` : inner;
}

export default {
  name: 'jira',
  enabled: (config) => Boolean(config.jira.webhookSecret),

  verify({ headers, rawBody, query, config }) {
    const sig = headers['x-hub-signature'];
    if (sig) return safeEqual(sig, `sha256=${hmacHex(config.jira.webhookSecret, rawBody)}`);
    return safeEqual(query.get('token'), config.jira.webhookSecret);
  },

  parse({ body, config }) {
    if (body.webhookEvent === 'comment_created') {
      const text = typeof body.comment?.body === 'object' ? adfToText(body.comment.body).trim() : String(body.comment?.body ?? '').trim();
      if (!body.issue?.key || !text) return { ignore: 'empty comment' };
      if (text.endsWith(JIRA_MARK)) return { ignore: 'comment posted by the relay' };
      return {
        answer: { key: `jira:${body.issue.key}`, text, author: body.comment.author?.displayName ?? 'unknown', source: 'jira' },
        ignoreIfNoQuestion: 'no open question on this ticket',
      };
    }
    if (!['jira:issue_created', 'jira:issue_updated'].includes(body.webhookEvent)) return { ignore: 'not an issue event' };
    const issue = body.issue;
    const labels = issue?.fields?.labels ?? [];
    if (!labels.includes(config.jira.triggerLabel)) return { ignore: 'no trigger label' };
    if (labels.includes('fleet-created')) return { ignore: 'ticket created by the relay' };
    if (body.webhookEvent === 'jira:issue_updated' && !body.changelog?.items?.some((i) => i.field === 'labels')) {
      return { ignore: 'update without a label change' };
    }
    const description = issue.fields.description;
    return {
      event: makeEvent({
        source: 'jira',
        title: issue.fields.summary,
        body: typeof description === 'object' ? adfToText(description).trim() : description ?? '',
        author: body.user?.displayName ?? 'unknown',
        origin: { channel: 'jira', issueKey: issue.key },
        link: `${config.jira.baseUrl}/browse/${issue.key}`,
      }),
      ticket: { system: 'jira', key: issue.key },
    };
  },
};
