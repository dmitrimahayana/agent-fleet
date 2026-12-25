// GitHub Issues webhook on the client's control repo.
//   issue opened or labelled with the agent label  a new issue
//   issue comment created                         the answer to an open fleet question on that ticket
import { hmacHex, safeEqual } from '../crypto.js';
import { makeEvent } from '../event.js';
import { GITHUB_MARK } from '../outbound/tickets.js';

export const TRUSTED = ['OWNER', 'MEMBER', 'COLLABORATOR'];

export default {
  name: 'github',
  enabled: (config) => Boolean(config.github.webhookSecret),

  verify({ headers, rawBody, config }) {
    return safeEqual(headers['x-hub-signature-256'], `sha256=${hmacHex(config.github.webhookSecret, rawBody)}`);
  },

  parse({ body, headers, config }) {
    if (headers['x-github-event'] === 'issue_comment') {
      const c = body.comment ?? {};
      if (body.action !== 'created' || body.issue?.pull_request) return { ignore: 'not a new issue comment' };
      if (c.user?.type === 'Bot' || String(c.body ?? '').includes(GITHUB_MARK)) return { ignore: 'comment posted by the fleet' };
      if (!TRUSTED.includes(c.author_association)) return { ignore: 'commenter is not a collaborator' };
      return {
        answer: { key: `github:${body.repository.full_name}#${body.issue.number}`, text: String(c.body ?? '').trim(), author: c.user?.login ?? 'unknown', source: 'github' },
        ignoreIfNoQuestion: 'no open question on this issue',
      };
    }
    if (headers['x-github-event'] !== 'issues' || !['opened', 'labeled'].includes(body.action)) return { ignore: 'not an issue event' };
    const labels = (body.issue?.labels ?? []).map((l) => l.name);
    if (!labels.includes(config.github.triggerLabel)) return { ignore: 'no trigger label' };
    if (labels.includes('fleet-created')) return { ignore: 'issue created by the relay' };
    if (body.action === 'labeled' && body.label?.name !== config.github.triggerLabel) return { ignore: 'other label added' };
    const repo = body.repository.full_name;
    return {
      event: makeEvent({
        source: 'github',
        title: body.issue.title,
        body: body.issue.body ?? '',
        author: body.issue.user?.login ?? 'unknown',
        origin: { channel: 'github', repo, number: body.issue.number },
        link: body.issue.html_url,
      }),
      ticket: { system: 'github', repo, number: body.issue.number },
    };
  },
};
