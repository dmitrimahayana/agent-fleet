import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { embed, extract } from '../src/metadata.js';
import { buildPrompt } from '../src/prompt.js';
import { resolveRole } from '../src/roles.js';
import { validateConfig } from '../src/validate.js';
import { execute } from '../src/execute.js';

const engineDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('metadata round-trips and replaces an old block', () => {
  const body = embed(embed('hello', { a: 1 }), { b: 2 });
  assert.deepEqual(extract(body), { b: 2 });
  assert.equal((body.match(/fleet:/g) ?? []).length, 1);
  assert.equal(extract('no meta'), null);
});

test('prompt contains shared rules, role, addendum and context', () => {
  const p = buildPrompt({ engineDir, role: 'verifier', context: { pr_number: 3 }, addendum: 'Use pnpm.' });
  assert.match(p, /Rules for every fleet role/);
  assert.match(p, /Role: verifier/);
  assert.match(p, /Use pnpm\./);
  assert.match(p, /"pr_number": 3/);
  assert.throws(() => buildPrompt({ engineDir, role: 'hacker', context: {} }));
});

test('every role has a prompt file', () => {
  for (const role of ['triage', 'analyst', 'implementer', 'verifier', 'reviewer', 'rule-smith', 'gardener']) {
    assert.ok(buildPrompt({ engineDir, role, context: {} }).includes('result.json'), role);
  }
});

test('resolveRole applies defaults and overrides', () => {
  assert.equal(resolveRole({}, 'implementer').provider, 'claude');
  assert.equal(resolveRole({}, 'verifier').provider, 'glm');
  const r = resolveRole({ models: { verifier: { provider: 'claude', model: 'sonnet', max_turns: '10' } } }, 'verifier');
  assert.deepEqual(r, { provider: 'claude', model: 'sonnet', max_turns: 10 });
  assert.throws(() => resolveRole({ models: { triage: { provider: 'openai' } } }, 'triage'));
});

test('validateConfig catches common mistakes', () => {
  const good = { client: { name: 'acme' }, repos: [{ name: 'acme/web', description: 'site' }], humans: { reviewers: ['me'] } };
  assert.deepEqual(validateConfig(good), []);
  const bad = validateConfig({ client: {}, repos: [{ name: 'web' }], humans: {}, models: { coder: {} }, policy: { merge_method: 'yolo' } });
  assert.equal(bad.length, 6);
});

test('execute creates the issue, dispatches with its number and replies signed', async () => {
  const calls = [];
  const gh = {
    createIssue: async (repo, d) => { calls.push(['issue', repo, d.labels]); return { number: 42 }; },
    dispatch: async (repo, type, payload) => calls.push(['dispatch', repo, type, payload.role, payload.context.issue_number]),
    comment: async () => {}, addLabels: async () => {}, requestReviewers: async () => {},
  };
  const sent = [];
  const fetch = async (url, init) => { sent.push({ url, init }); return { ok: true }; };
  const ctx = { origin: { channel: 'slack', channelId: 'C' }, ticket: { system: 'jira', key: 'OPS-1' } };
  await execute([{ type: 'create-issue', repo: 'a/b', title: 't', body: 'b', labels: ['fleet'], meta: {}, then: { role: 'analyst', context: {} } }],
    { gh, ctx, controlRepo: 'a/control', relay: { relayUrl: 'https://relay.example', secret: 's', fetch }, log: () => {} });
  assert.deepEqual(calls[1], ['dispatch', 'a/control', 'fleet-role', 'analyst', 42]);
  assert.equal(sent[0].url, 'https://relay.example/v1/reply');
  const expected = 'sha256=' + createHmac('sha256', 's').update(sent[0].init.body).digest('hex');
  assert.equal(sent[0].init.headers['x-fleet-signature'], expected);
});

test('execute ready requests review and enables auto-merge only when asked', async () => {
  const merged = [];
  const gh = { requestReviewers: async () => {}, addLabels: async () => {} };
  const opts = { gh, ctx: {}, enableAutoMerge: (r, p) => merged.push(p), relay: {}, log: () => {} };
  await execute([{ type: 'ready', repo: 'a/b', pr: 1, reviewers: ['me'], autoMerge: false }], opts);
  await execute([{ type: 'ready', repo: 'a/b', pr: 2, reviewers: ['me'], autoMerge: true, mergeMethod: 'squash' }], opts);
  assert.deepEqual(merged, [2]);
});

test('execute ready keeps going when auto-merge is not available', async () => {
  const comments = [];
  const gh = { requestReviewers: async () => {}, addLabels: async () => {}, comment: async (r, n, body) => comments.push(n) };
  const opts = { gh, ctx: {}, enableAutoMerge: () => { throw new Error('Auto merge is not allowed for this repository'); }, relay: {}, log: () => {} };
  const done = await execute([{ type: 'ready', repo: 'a/b', pr: 3, reviewers: ['me'], autoMerge: true, mergeMethod: 'squash' }], opts);
  assert.deepEqual(comments, [3]);
  assert.equal(done.length, 1);
});
