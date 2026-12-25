// Pure routing: given a role's result, decide what the fleet does next.
// Returns a list of actions; execute.js carries them out in order.
//
// Action types:
//   create-issue  { repo, title, body, labels, meta, then?: { role, context } }  (then gets issue_number)
//   comment       { repo, number, body }
//   label         { repo, number, labels }
//   dispatch      { role, context }
//   ready         { repo, pr, reviewers, autoMerge, mergeMethod }
//   reply         { text, await? }   (to the origin chat/ticket through the relay; with
//                 await, the relay restarts that role when the human answers there)
//   park          { role, context, reason, notBefore }   (paused queue in the control repo)

const RISK_ORDER = ['low', 'medium', 'high'];
const maxRisk = (a, b) => RISK_ORDER[Math.max(RISK_ORDER.indexOf(a ?? 'low'), RISK_ORDER.indexOf(b ?? 'low'))];

const issueLink = (repo, n) => `https://github.com/${repo}/issues/${n}`;
const prLink = (repo, n) => `https://github.com/${repo}/pull/${n}`;

function escalate(ctx, policy, why) {
  const actions = [];
  const number = ctx.pr_number ?? ctx.issue_number;
  if (ctx.repo && number) {
    actions.push({ type: 'label', repo: ctx.repo, number, labels: ['fleet-stuck'] });
    const who = policy.reviewers.map((r) => `@${r}`).join(' ');
    actions.push({ type: 'comment', repo: ctx.repo, number, body: `Fleet stopped: ${why}${who ? `\n\n${who} this needs a human.` : ''}` });
  }
  const where = number ? ` (${ctx.pr_number ? prLink(ctx.repo, number) : issueLink(ctx.repo, number)})` : '';
  actions.push({ type: 'reply', text: `I got stuck and a human needs to look${where}: ${why}` });
  return actions;
}

const next = (role, ctx, patch = {}) => ({ type: 'dispatch', role, context: { ...ctx, ...patch } });

export function decide(role, result, ctx, policy) {
  if (!result || typeof result !== 'object') {
    return escalate(ctx, policy, `the ${role} role finished without writing .fleet-out/result.json.`);
  }
  if (result.status === 'blocked') {
    return escalate(ctx, policy, `${role} is blocked: ${result.reason ?? 'no reason given'}`);
  }

  switch (role) {
    case 'triage': {
      if (result.status === 'duplicate') {
        const link = issueLink(result.repo, result.duplicate_of);
        return [{ type: 'reply', text: `This looks like a duplicate of ${link}, so I added it there.` },
                { type: 'comment', repo: result.repo, number: result.duplicate_of,
                  body: `Another report of this came in:\n\n> ${String(ctx.event?.title ?? '').slice(0, 300)}\n\nTicket: ${ctx.ticket?.url ?? ctx.ticket?.key ?? 'n/a'}` }];
      }
      if (result.status !== 'routed' || !result.repo) return escalate(ctx, policy, 'triage did not pick a repository.');
      const risk = maxRisk(result.risk, policy.protected.has(result.repo) ? 'high' : 'low');
      const work = { kind: 'issue', repo: result.repo, risk, origin: ctx.origin, ticket: ctx.ticket, attempt: 1 };
      const body = [result.summary, '', `Ticket: ${ctx.ticket?.url ?? ctx.ticket?.key ?? 'none'}`, `Source: ${ctx.event?.source ?? 'unknown'}`, `Risk: ${risk}`].join('\n');
      return [
        { type: 'create-issue', repo: result.repo, title: result.title, body, labels: ['fleet', `risk-${risk}`],
          meta: { origin: ctx.origin, ticket: ctx.ticket, risk, kind: 'issue' },
          then: { role: 'analyst', context: work } },
      ];
    }

    case 'analyst': {
      const risk = maxRisk(ctx.risk, result.risk);
      if (result.status === 'needs-info') {
        return [
          { type: 'label', repo: ctx.repo, number: ctx.issue_number, labels: ['fleet-needs-info'] },
          { type: 'reply', text: `Before I start on ${issueLink(ctx.repo, ctx.issue_number)} I need one answer: ${result.question}\nReply here and I will carry on.`,
            await: { role: 'analyst', repo: ctx.repo, issue_number: ctx.issue_number } },
        ];
      }
      if (result.status !== 'ready') return escalate(ctx, policy, `analyst returned "${result.status}".`);
      const actions = [];
      if (risk !== ctx.risk) actions.push({ type: 'label', repo: ctx.repo, number: ctx.issue_number, labels: [`risk-${risk}`] });
      actions.push(next('implementer', ctx, { risk, answer: undefined }));
      return actions;
    }

    case 'implementer':
    case 'rule-smith':
    case 'gardener': {
      if (result.status === 'nothing-to-do') return [];
      if (!['pr-opened', 'pr-updated'].includes(result.status) || !result.pr_number) {
        return escalate(ctx, policy, `${role} did not open or update a pull request.`);
      }
      const actions = [next('verifier', ctx, { pr_number: result.pr_number, feedback: [], human_review: undefined })];
      // Learning loop for human corrections: the review becomes a rule proposal.
      if (ctx.human_review && ctx.kind === 'issue' && policy.corrections_to_rules) actions.push(correctionRule(ctx, result.pr_number));
      return actions;
    }

    case 'verifier': {
      if (result.verdict === 'pass') return [next('reviewer', ctx)];
      return retry(ctx, policy, 'verification', result.failures ?? []);
    }

    case 'reviewer': {
      if (result.verdict === 'request-changes') return retry(ctx, policy, 'review', result.feedback ?? []);
      const actions = [];
      const autoMerge = policy.auto_merge && ctx.risk !== 'high' && !policy.protected.has(ctx.repo);
      actions.push({ type: 'ready', repo: ctx.repo, pr: ctx.pr_number, reviewers: policy.reviewers, autoMerge, mergeMethod: policy.merge_method });
      const how = autoMerge ? 'Approve it and it merges and deploys on its own.' : 'This one is high risk, so approve and merge it yourself.';
      actions.push({ type: 'reply', text: `Pull request ready for your check: ${prLink(ctx.repo, ctx.pr_number)}\nIt passed verification and review. ${how}` });
      // Learning loop: only for ordinary work, so rule PRs do not spawn more rules.
      if (ctx.kind === 'issue') {
        for (const p of (result.rule_proposals ?? []).slice(0, policy.max_rule_proposals)) {
          actions.push({ type: 'create-issue', repo: ctx.repo, title: `Rule: ${p.title}`, body: `${p.body}\n\nProposed while reviewing ${prLink(ctx.repo, ctx.pr_number)}.`,
            labels: ['fleet', 'fleet-rule'], meta: { kind: 'rule', risk: 'medium' },
            then: { role: 'rule-smith', context: { kind: 'rule', repo: ctx.repo, risk: 'medium', attempt: 1 } } });
        }
      }
      return actions;
    }

    default:
      throw new Error(`unknown role "${role}"`);
  }
}

function correctionRule(ctx, pr) {
  const hr = ctx.human_review;
  const body = [
    `@${hr.author} corrected a fleet pull request (${prLink(ctx.repo, pr)}${hr.url ? `, review ${hr.url}` : ''}):`,
    '',
    ...String(hr.text || '(see the inline review comments)').split('\n').map((l) => `> ${l}`),
    '',
    'Make this mistake impossible next time: an API change, a type, a lint rule or a test.',
    'If no check can catch it, comment why and close this issue.',
  ].join('\n');
  return { type: 'create-issue', repo: ctx.repo, title: `Rule: correction from review of #${pr}`, body,
    labels: ['fleet', 'fleet-rule', 'fleet-correction'], meta: { kind: 'rule', risk: 'medium' },
    then: { role: 'rule-smith', context: { kind: 'rule', repo: ctx.repo, risk: 'medium', attempt: 1 } } };
}

// A run that could not start (no free slot) or was cut off by a usage limit is parked in
// the control repo and restarted by the fleet-resume workflow.
export function park(role, ctx, policy, { reason, kind, now }) {
  if (kind !== 'quota') return [{ type: 'park', role, context: ctx, reason, notBefore: now }];
  const parks = (ctx.parks ?? 0) + 1;
  if (parks > policy.max_parks) return escalate(ctx, policy, `${role} keeps hitting the model usage limit (${reason}).`);
  const actions = [{ type: 'park', role, context: { ...ctx, parks }, reason, notBefore: now + policy.quota_backoff_minutes * 60_000 }];
  if (parks === 1) {
    actions.push({ type: 'reply', text: `The ${role} hit the model usage limit (${reason}). It is paused and carries on by itself once the limit resets.` });
  }
  return actions;
}

function retry(ctx, policy, stage, feedback) {
  const attempt = (ctx.attempt ?? 1) + 1;
  if (attempt > policy.max_attempts) {
    return escalate(ctx, policy, `${stage} still fails after ${policy.max_attempts} attempts. Last findings:\n- ${feedback.join('\n- ') || 'none given'}`);
  }
  const fixer = ctx.kind === 'rule' ? 'rule-smith' : 'implementer';
  return [next(fixer, ctx, { attempt, feedback })];
}
