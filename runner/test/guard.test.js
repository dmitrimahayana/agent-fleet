import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasSlot, roleOfRun, waitForSlot } from '../src/slot.js';
import { quotaHit } from '../src/quota.js';
import { resumeParked } from '../src/resume.js';
import { execute } from '../src/execute.js';
import { embed, extract } from '../src/metadata.js';
import { resolvePolicy } from '../src/roles.js';
import { validateConfig } from '../src/validate.js';

const providers = { implementer: 'claude', analyst: 'claude', verifier: 'glm', reviewer: 'glm', triage: 'glm' };
const providerOf = (r) => providers[r] ?? null;
const run = (id, title) => ({ id, display_title: title });

test('run names carry the role', () => {
  assert.equal(roleOfRun(run(1, 'fleet:rule-smith acme/web#3')), 'rule-smith');
  assert.equal(roleOfRun(run(1, 'ci')), null);
});

test('only the oldest runs of a provider get a slot, other providers do not count', () => {
  const runs = [run(10, 'fleet:implementer a#1'), run(11, 'fleet:verifier a#2'), run(12, 'fleet:analyst a#3'), run(13, 'fleet:implementer a#4'), run(14, 'deploy')];
  assert.equal(hasSlot(runs, 12, 'claude', providerOf, 2), true);
  assert.equal(hasSlot(runs, 13, 'claude', providerOf, 2), false);
  assert.equal(hasSlot(runs, 11, 'glm', providerOf, 1), true);
  assert.equal(hasSlot([], 20, 'claude', providerOf, 1), true, 'a run missing from the list still counts itself');
});

test('waitForSlot polls until a slot frees up or time runs out', async () => {
  let t = 0;
  const lists = [[run(1, 'fleet:implementer x'), run(2, 'fleet:implementer y')], [run(2, 'fleet:implementer y')]];
  const ok = await waitForSlot({ listRuns: async () => lists.shift() ?? [], runId: 2, provider: 'claude', providerOf, limit: 1, waitMs: 60_000, pollMs: 20_000, sleep: async (ms) => { t += ms; }, now: () => t });
  assert.equal(ok, true);
  t = 0;
  const busy = await waitForSlot({ listRuns: async () => [run(1, 'fleet:implementer x')], runId: 2, provider: 'claude', providerOf, limit: 1, waitMs: 60_000, pollMs: 20_000, sleep: async (ms) => { t += ms; }, now: () => t });
  assert.equal(busy, false);
});

test('quotaHit spots usage limits in the execution file, not ordinary failures', () => {
  const exec = (result, extra = {}) => JSON.stringify([{ type: 'assistant' }, { type: 'result', subtype: 'error_during_execution', is_error: true, result, ...extra }]);
  assert.match(quotaHit(exec('Claude AI usage limit reached|1767225600')), /usage limit/);
  assert.match(quotaHit(exec('API Error: 429 {"error":{"code":"1308","message":"Usage limit reached for 5 hour"}}')), /429/);
  assert.equal(quotaHit(exec('Tests failed')), null);
  assert.equal(quotaHit(JSON.stringify([{ type: 'result', subtype: 'success', is_error: false, result: 'Added rate limit middleware' }])), null);
  assert.equal(quotaHit(''), null);
  assert.match(quotaHit('plain log ... Error: rate_limit_error'), /rate_limit/);
});

test('park stores the run in the control repo; resume restarts due runs only', async () => {
  const created = [];
  const gh = { createIssue: async (repo, d) => { created.push({ repo, ...d }); return { number: 5 }; } };
  await execute([{ type: 'park', role: 'implementer', context: { repo: 'a/web', issue_number: 7 }, reason: 'limit', notBefore: 99 }],
    { gh, controlRepo: 'a/control', ctx: {}, relay: {}, log: () => {} });
  assert.equal(created[0].repo, 'a/control');
  assert.equal(created[0].title, 'Paused: implementer for a/web#7');
  assert.deepEqual(created[0].labels, ['fleet-paused']);
  assert.deepEqual(extract(created[0].body), { role: 'implementer', context: { repo: 'a/web', issue_number: 7 }, notBefore: 99 });

  const calls = [];
  const issues = [
    { number: 1, body: embed('x', { role: 'verifier', context: { repo: 'a/web' }, notBefore: 0 }) },
    { number: 2, body: embed('x', { role: 'implementer', context: { repo: 'a/web' }, notBefore: 10_000 }) },
    { number: 3, body: 'no meta' },
    { number: 4, body: embed('x', { role: 'triage', context: { event: {} }, notBefore: 0 }) },
  ];
  const gh2 = {
    listIssues: async () => issues,
    dispatch: async (repo, type, p) => calls.push(['dispatch', p.role]),
    comment: async () => {},
    closeIssue: async (repo, n) => calls.push(['close', n]),
  };
  const resumed = await resumeParked({ gh: gh2, controlRepo: 'a/control', now: 5_000, max: 1 });
  assert.deepEqual(resumed, [1]);
  assert.deepEqual(calls, [['dispatch', 'verifier'], ['close', 1]]);
  calls.length = 0;
  await resumeParked({ gh: gh2, controlRepo: 'a/control', now: 5_000, max: 10 });
  assert.deepEqual(calls, [['dispatch', 'verifier'], ['close', 1], ['close', 3], ['dispatch', 'triage'], ['close', 4]]);
});

test('policy defaults and validation for the new limits', () => {
  const p = resolvePolicy({ policy: { concurrency: { glm: 5 } } });
  assert.deepEqual(p.concurrency, { claude: 2, glm: 5 });
  assert.equal(p.corrections_to_rules, true);
  const base = { client: { name: 'a' }, repos: [{ name: 'a/b', description: 'x' }], humans: { reviewers: ['me'] } };
  assert.deepEqual(validateConfig({ ...base, policy: { concurrency: { claude: 1 }, slot_wait_minutes: 0 } }), []);
  assert.equal(validateConfig({ ...base, policy: { concurrency: { openai: 1, glm: 0 } } }).length, 2);
});
