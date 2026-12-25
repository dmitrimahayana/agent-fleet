// Webhook of the fleet GitHub App, which is installed on every product repo.
// A human's "Request changes" review on a fleet pull request sends the PR back to the
// implementer (or the rule smith for rule PRs) with the review as feedback. The runner
// also files the correction as a rule proposal, so the same mistake becomes a check.
import { hmacHex, safeEqual } from '../crypto.js';
import { TRUSTED } from './github.js';

// Branches the fleet creates: fleet/<issue>-<slug> and fleet/rule-<issue>-<slug>.
const FLEET_BRANCH = /^fleet\/(rule-)?(\d+)-/;

export default {
  name: 'githubapp',
  enabled: (config) => Boolean(config.github.appWebhookSecret),

  verify({ headers, rawBody, config }) {
    return safeEqual(headers['x-hub-signature-256'], `sha256=${hmacHex(config.github.appWebhookSecret, rawBody)}`);
  },

  parse({ body, headers }) {
    if (headers['x-github-event'] !== 'pull_request_review' || body.action !== 'submitted') return { ignore: 'not a submitted review' };
    const { review = {}, pull_request: pr = {} } = body;
    if (review.state !== 'changes_requested') return { ignore: `review state ${review.state}` };
    if (review.user?.type === 'Bot') return { ignore: 'review by a bot' };
    if (!TRUSTED.includes(review.author_association)) return { ignore: 'reviewer is not a collaborator' };
    const m = FLEET_BRANCH.exec(pr.head?.ref ?? '');
    if (!m) return { ignore: 'not a fleet pull request' };
    const repo = body.repository.full_name;
    const who = review.user?.login ?? 'reviewer';
    const feedback = [
      `Human review by @${who} requested changes: ${String(review.body ?? '').trim() || '(no summary, see the inline comments)'}`,
      `Read every inline comment of that review: gh api repos/${repo}/pulls/${pr.number}/reviews/${review.id}/comments`,
    ];
    return {
      dispatch: {
        role: m[1] ? 'rule-smith' : 'implementer',
        context: {
          repo,
          issue_number: Number(m[2]),
          pr_number: pr.number,
          attempt: 1,
          feedback,
          human_review: { author: who, url: review.html_url ?? pr.html_url ?? null, text: String(review.body ?? '').slice(0, 2000) },
        },
      },
    };
  },
};
