import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, park } from '../src/decide.js';
import { resolvePolicy } from '../src/roles.js';

const policy = resolvePolicy({
  humans: { reviewers: ['owner'] },
  repos: [{ name: 'acme/web', description: 'web' }, { name: 'acme/deploy', description: 'deploy', protected: true }],
});
const origin = { channel: 'slack', channelId: 'C1', threadTs: '1.2' };
const base = { kind: 'issue', repo: 'acme/web', issue_number: 7, risk: 'low', attempt: 1, origin, ticket: { system: 'jira', key: 'OPS-1' } };
const types = (a) => a.map((x) => x.type + (x.role ? `:${x.role}` : '') + (x.then ? `>${x.then.role}` : ''));

test('triage routes to a work issue and chains the analyst', () => {
  const a = decide('triage', { status: 'routed', repo: 'acme/web', title: 'Fix paging', summary: 's', risk: 'low' },
    { event: { source: 'slack', title: 't' }, origin, ticket: base.ticket }, policy);
  assert.deepEqual(types(a), ['create-issue>analyst']);
  assert.equal(a[0].then.context.repo, 'acme/web');
  assert.deepEqual(a[0].meta.origin, origin);
});

test('protected repos are always high risk', () => {
  const a = decide('triage', { status: 'routed', repo: 'acme/deploy', title: 'x', summary: 's', risk: 'low' }, { event: {} }, policy);
  assert.equal(a[0].then.context.risk, 'high');
  assert.ok(a[0].labels.includes('risk-high'));
});

test('triage duplicate replies and comments on the original', () => {
  const a = decide('triage', { status: 'duplicate', repo: 'acme/web', duplicate_of: 3 }, { event: { title: 'dup' } }, policy);
  assert.deepEqual(types(a), ['reply', 'comment']);
});

test('analyst can raise risk but not lower it', () => {
  const up = decide('analyst', { status: 'ready', risk: 'high' }, base, policy);
  assert.deepEqual(types(up), ['label', 'dispatch:implementer']);
  assert.equal(up[1].context.risk, 'high');
  const down = decide('analyst', { status: 'ready', risk: 'low' }, { ...base, risk: 'medium' }, policy);
  assert.equal(down[0].context.risk, 'medium');
});

test('analyst needs-info asks on the origin', () => {
  const a = decide('analyst', { status: 'needs-info', question: 'Which page?' }, base, policy);
  assert.deepEqual(types(a), ['label', 'reply']);
  assert.match(a[1].text, /Which page\?/);
  assert.deepEqual(a[1].await, { role: 'analyst', repo: 'acme/web', issue_number: 7 });
});

test('the answer is not passed on to the implementer', () => {
  const a = decide('analyst', { status: 'ready', risk: 'low' }, { ...base, answer: { text: 'x' } }, policy);
  assert.equal(JSON.parse(JSON.stringify(a[0].context)).answer, undefined);
});

test('after a human review the fixed PR is verified again and the correction becomes a rule', () => {
  const ctx = { ...base, pr_number: 9, human_review: { author: 'owner', url: 'rv', text: 'Do not swallow errors' } };
  const a = decide('implementer', { status: 'pr-updated', pr_number: 9 }, ctx, policy);
  assert.deepEqual(types(a), ['dispatch:verifier', 'create-issue>rule-smith']);
  assert.equal(JSON.parse(JSON.stringify(a[0].context)).human_review, undefined);
  assert.match(a[1].body, /> Do not swallow errors/);
  assert.ok(a[1].labels.includes('fleet-correction'));
  const off = resolvePolicy({ humans: { reviewers: ['owner'] }, policy: { corrections_to_rules: false } });
  assert.deepEqual(types(decide('implementer', { status: 'pr-updated', pr_number: 9 }, ctx, off)), ['dispatch:verifier']);
  assert.deepEqual(types(decide('rule-smith', { status: 'pr-updated', pr_number: 9 }, { ...ctx, kind: 'rule' }, policy)), ['dispatch:verifier']);
});

test('a usage-limit stop parks the run, tells the human once, and escalates in the end', () => {
  const first = park('implementer', base, policy, { kind: 'quota', reason: 'usage limit reached', now: 1000 });
  assert.deepEqual(types(first), ['park:implementer', 'reply']);
  assert.equal(first[0].context.parks, 1);
  assert.equal(first[0].notBefore, 1000 + 60 * 60_000);
  assert.deepEqual(types(park('implementer', { ...base, parks: 1 }, policy, { kind: 'quota', reason: 'r', now: 0 })), ['park:implementer']);
  assert.deepEqual(types(park('implementer', { ...base, parks: 48 }, policy, { kind: 'quota', reason: 'r', now: 0 })), ['label', 'comment', 'reply']);
  const slot = park('verifier', base, policy, { kind: 'slot', reason: 'busy', now: 5 });
  assert.deepEqual(types(slot), ['park:verifier']);
  assert.equal(slot[0].notBefore, 5);
});

test('implementer PR goes to verifier with feedback cleared', () => {
  const a = decide('implementer', { status: 'pr-opened', pr_number: 9 }, { ...base, feedback: ['old'] }, policy);
  assert.deepEqual(types(a), ['dispatch:verifier']);
  assert.equal(a[0].context.pr_number, 9);
  assert.deepEqual(a[0].context.feedback, []);
});

test('verifier fail retries the implementer until max attempts, then escalates', () => {
  const ctx = { ...base, pr_number: 9 };
  const a = decide('verifier', { verdict: 'fail', failures: ['test x'] }, ctx, policy);
  assert.deepEqual(types(a), ['dispatch:implementer']);
  assert.equal(a[0].context.attempt, 2);
  assert.deepEqual(a[0].context.feedback, ['test x']);
  const stuck = decide('verifier', { verdict: 'fail', failures: ['y'] }, { ...ctx, attempt: 3 }, policy);
  assert.deepEqual(types(stuck), ['label', 'comment', 'reply']);
  assert.match(stuck[1].body, /@owner/);
});

test('reviewer approve marks ready, auto-merges low risk, and files rule proposals', () => {
  const ctx = { ...base, pr_number: 9 };
  const a = decide('reviewer', { verdict: 'approve', rule_proposals: [{ title: 'a', body: 'b' }, { title: 'c', body: 'd' }, { title: 'e', body: 'f' }] }, ctx, policy);
  assert.deepEqual(types(a), ['ready', 'reply', 'create-issue>rule-smith', 'create-issue>rule-smith']);
  assert.equal(a[0].autoMerge, true);
  assert.deepEqual(a[0].reviewers, ['owner']);
});

test('high risk is never auto-merged', () => {
  const a = decide('reviewer', { verdict: 'approve' }, { ...base, pr_number: 9, risk: 'high' }, policy);
  assert.equal(a[0].autoMerge, false);
  assert.match(a[1].text, /merge it yourself/);
});

test('rule PRs do not spawn more rules and retry the rule smith', () => {
  const ctx = { ...base, kind: 'rule', pr_number: 4 };
  assert.deepEqual(types(decide('reviewer', { verdict: 'approve', rule_proposals: [{ title: 'x', body: 'y' }] }, ctx, policy)), ['ready', 'reply']);
  assert.deepEqual(types(decide('reviewer', { verdict: 'request-changes', feedback: ['z'] }, ctx, policy)), ['dispatch:rule-smith']);
});

test('missing or blocked results escalate', () => {
  assert.deepEqual(types(decide('implementer', null, base, policy)), ['label', 'comment', 'reply']);
  assert.match(decide('implementer', { status: 'blocked', reason: 'plan wrong' }, base, policy).at(-1).text, /plan wrong/);
});

test('gardener with nothing to do is silent', () => {
  assert.deepEqual(decide('gardener', { status: 'nothing-to-do' }, { kind: 'garden', repo: 'acme/web' }, policy), []);
});
