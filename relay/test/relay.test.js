import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hmacHex } from '../src/crypto.js';
import { makeRelay, post } from '../test-support/helpers.js';

const tg = (text) => post('/v1/intake/telegram', { message: { chat: { id: 42 }, text, message_id: 5, from: { username: 'd' } } }, { 'x-telegram-bot-api-secret-token': 'tg-secret' });

test('chat intake creates a ticket, starts triage and acknowledges in the chat', async () => {
  const { handle, fetch } = makeRelay();
  const res = await handle(tg('/issue Search returns nothing'));
  assert.equal(res.status, 202);
  const urls = fetch.calls.map((c) => c.url);
  assert.equal(urls[0], 'https://acme.atlassian.net/rest/api/3/issue');
  assert.deepEqual(fetch.calls[0].body.fields.labels, ['fleet', 'fleet-created', 'source-telegram', 'severity-normal']);
  assert.equal(urls[1], 'https://api.github.com/repos/acme/fleet-config/dispatches');
  assert.equal(fetch.calls[1].body.event_type, 'fleet-intake');
  assert.equal(fetch.calls[1].body.client_payload.ticket.key, 'OPS-7');
  assert.match(urls[2], /api\.telegram\.org\/bottg-token\/sendMessage/);
  assert.match(fetch.calls[2].body.text, /OPS-7/);
});

test('bad signatures and disabled adapters are rejected before any call', async () => {
  const { handle, fetch } = makeRelay();
  assert.equal((await handle(post('/v1/intake/telegram', {}, { 'x-telegram-bot-api-secret-token': 'wrong' }))).status, 401);
  assert.equal((await handle(post('/v1/intake/discord', {}))).status, 404);
  assert.equal(fetch.calls.length, 0);
});

test('a Jira ticket with the agent label reuses the ticket and only starts triage', async () => {
  const { handle, fetch } = makeRelay();
  const body = { webhookEvent: 'jira:issue_created', issue: { key: 'OPS-3', fields: { summary: 'Slow dashboard', labels: ['agent'], description: null } } };
  const res = await handle(post('/v1/intake/jira', body, {}, 'token=jira-secret'));
  assert.equal(res.status, 202);
  assert.deepEqual(fetch.calls.map((c) => c.url), ['https://api.github.com/repos/acme/fleet-config/dispatches']);
});

test('a repeated monitoring alert comments on the first ticket instead of opening another', async () => {
  const { handle, fetch } = makeRelay();
  const alert = post('/v1/intake/glitchtip', { attachments: [{ title: 'DB timeout', title_link: 'https://gt/i/1' }] }, {}, 'token=mon-token');
  await handle(alert);
  const before = fetch.calls.length;
  const res = await handle(alert);
  assert.equal(res.json.accepted[0].deduped, true);
  const after = fetch.calls.slice(before).map((c) => c.url);
  assert.deepEqual(after, ['https://acme.atlassian.net/rest/api/3/issue/OPS-7/comment']);
});

test('signed agent replies go to the origin chat and the ticket', async () => {
  const { handle, fetch } = makeRelay();
  const raw = JSON.stringify({ origin: { channel: 'slack', channelId: 'C1', threadTs: '1.2' }, ticket: { system: 'jira', key: 'OPS-7' }, text: 'PR ready for your verification' });
  assert.equal((await handle(post('/v1/reply', raw, { 'x-fleet-signature': 'sha256=bad' }))).status, 401);
  const res = await handle(post('/v1/reply', raw, { 'x-fleet-signature': `sha256=${hmacHex('relay-secret', raw)}` }));
  assert.equal(res.status, 200);
  assert.deepEqual(fetch.calls.map((c) => c.url), ['https://slack.com/api/chat.postMessage', 'https://acme.atlassian.net/rest/api/3/issue/OPS-7/comment']);
  assert.equal(fetch.calls[0].body.thread_ts, '1.2');
});

test('healthz lists the enabled adapters', async () => {
  const { handle } = makeRelay();
  const res = await handle({ method: 'GET', path: '/healthz', headers: {}, query: new URLSearchParams() });
  assert.deepEqual(res.json.adapters.sort(), ['email', 'github', 'githubapp', 'glitchtip', 'grafana', 'jira', 'slack', 'telegram']);
});

const signed = (obj) => { const raw = JSON.stringify(obj); return post('/v1/reply', raw, { 'x-fleet-signature': `sha256=${hmacHex('relay-secret', raw)}` }); };
const slackOrigin = { channel: 'slack', channelId: 'C1', threadTs: '1.2' };
const question = { origin: slackOrigin, ticket: { system: 'jira', key: 'OPS-7' }, text: 'Which page?', await: { role: 'analyst', repo: 'acme/web', issue_number: 12 } };

test('an answer in the Slack thread restarts the analyst with the answer', async () => {
  const { handle, fetch } = makeRelay();
  assert.equal((await handle(signed(question))).status, 200);
  const before = fetch.calls.length;
  const body = { type: 'event_callback', event: { type: 'message', text: 'The settings page', user: 'U9', channel: 'C1', ts: '1.5', thread_ts: '1.2' } };
  const raw = JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000);
  const res = await handle(post('/v1/intake/slack', raw, { 'x-slack-request-timestamp': String(ts), 'x-slack-signature': `v0=${hmacHex('slack-secret', `v0:${ts}:${raw}`)}` }));
  assert.equal(res.status, 202);
  const calls = fetch.calls.slice(before);
  assert.equal(calls[0].url, 'https://api.github.com/repos/acme/fleet-config/dispatches');
  assert.deepEqual(calls[0].body, { event_type: 'fleet-role', client_payload: { role: 'analyst', context: { repo: 'acme/web', issue_number: 12, answer: { text: 'The settings page', author: 'U9', source: 'slack' } } } });
  assert.match(calls[1].body.text, /picking up acme\/web#12/);
  // The question is used up: a second reply is just chat.
  const again = await handle(post('/v1/intake/slack', raw, { 'x-slack-request-timestamp': String(ts), 'x-slack-signature': `v0=${hmacHex('slack-secret', `v0:${ts}:${raw}`)}` }));
  assert.equal(again.json.ignored, 'no open question in this thread');
});

test('a comment on the Jira ticket also answers the question', async () => {
  const { handle, fetch } = makeRelay();
  await handle(signed(question));
  const before = fetch.calls.length;
  const body = { webhookEvent: 'comment_created', issue: { key: 'OPS-7' }, comment: { author: { displayName: 'Dmitri' }, body: 'The settings page' } };
  const res = await handle(post('/v1/intake/jira', body, {}, 'token=jira-secret'));
  assert.equal(res.status, 202);
  assert.equal(fetch.calls[before].body.client_payload.role, 'analyst');
});

test('a human changes-requested review dispatches the implementer', async () => {
  const { handle, fetch } = makeRelay();
  const body = { action: 'submitted', repository: { full_name: 'acme/web' }, pull_request: { number: 45, head: { ref: 'fleet/12-fix' } },
    review: { id: 1, state: 'changes_requested', body: 'Wrong layer', user: { login: 'owner', type: 'User' }, author_association: 'OWNER' } };
  const raw = JSON.stringify(body);
  const res = await handle(post('/v1/intake/githubapp', raw, { 'x-github-event': 'pull_request_review', 'x-hub-signature-256': `sha256=${hmacHex('app-secret', raw)}` }));
  assert.equal(res.status, 202);
  assert.equal(fetch.calls[0].body.client_payload.role, 'implementer');
  assert.equal(fetch.calls[0].body.client_payload.context.human_review.author, 'owner');
});

test('relay ticket comments carry the marker', async () => {
  const { handle, fetch } = makeRelay();
  await handle(signed({ origin: { channel: 'monitoring' }, ticket: { system: 'github', repo: 'acme/fleet-config', number: 3 }, text: 'hi' }));
  assert.match(fetch.calls[0].body.body, /<!-- fleet-relay -->$/);
});
