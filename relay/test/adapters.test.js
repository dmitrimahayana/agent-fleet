import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { adapters } from '../src/adapters/index.js';
import { adfToText } from '../src/adapters/jira.js';
import { loadConfig } from '../src/config.js';
import { hmacHex } from '../src/crypto.js';
import { env } from '../test-support/helpers.js';

const config = loadConfig(env);
const q = (s = '') => new URLSearchParams(s);

test('slack: verifies the v0 signature and rejects stale or forged requests', () => {
  const raw = '{"type":"event_callback"}';
  const ts = Math.floor(Date.now() / 1000);
  const good = { 'x-slack-request-timestamp': String(ts), 'x-slack-signature': `v0=${hmacHex('slack-secret', `v0:${ts}:${raw}`)}` };
  assert.equal(adapters.slack.verify({ headers: good, rawBody: raw, config }), true);
  assert.equal(adapters.slack.verify({ headers: { ...good, 'x-slack-signature': 'v0=bad' }, rawBody: raw, config }), false);
  assert.equal(adapters.slack.verify({ headers: good, rawBody: raw, config, now: (ts + 600) * 1000 }), false);
});

test('slack: answers url_verification and turns app_mention into an event', () => {
  assert.deepEqual(adapters.slack.parse({ body: { type: 'url_verification', challenge: 'abc' }, config }).respond.json, { challenge: 'abc' });
  const { event, answer } = adapters.slack.parse({ body: { type: 'event_callback', event: { type: 'app_mention', text: '<@U123> Login fails on Safari\nsteps…', user: 'U9', channel: 'C1', ts: '1.2' } }, config });
  assert.equal(answer, null);
  assert.equal(event.title, 'Login fails on Safari');
  assert.deepEqual(event.origin, { channel: 'slack', channelId: 'C1', threadTs: '1.2' });
  assert.ok(adapters.slack.parse({ body: { type: 'event_callback', event: { type: 'app_mention', bot_id: 'B1', text: 'x' } }, config }).ignore);
});

test('slack: only allowed users, no retries, thread replies become answers', () => {
  const mention = (user) => ({ type: 'event_callback', event: { type: 'app_mention', text: '<@UBOT> do it', user, channel: 'C1', ts: '1.2' } });
  assert.equal(adapters.slack.parse({ body: mention('U666'), config }).ignore, 'user not allowed');
  assert.equal(adapters.slack.parse({ body: mention('U9'), headers: { 'x-slack-retry-num': '1' }, config }).ignore, 'slack retry');
  const reply = { type: 'event_callback', authorizations: [{ user_id: 'UBOT' }], event: { type: 'message', text: 'The settings page', user: 'U9', channel: 'C1', ts: '1.5', thread_ts: '1.2' } };
  assert.deepEqual(adapters.slack.parse({ body: reply, config }).answer, { key: 'slack:C1:1.2', text: 'The settings page', author: 'U9', source: 'slack' });
  const withMention = { ...reply, event: { ...reply.event, text: '<@UBOT> the settings page' } };
  assert.equal(adapters.slack.parse({ body: withMention, config }).ignore, 'handled as app_mention');
  assert.ok(adapters.slack.parse({ body: { ...reply, event: { ...reply.event, thread_ts: undefined } }, config }).ignore);
  assert.ok(adapters.slack.parse({ body: { ...reply, event: { ...reply.event, subtype: 'message_changed' } }, config }).ignore);
});

test('discord: verifies Ed25519 signatures and parses /issue', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pubHex = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('hex');
  const cfg = loadConfig({ ...env, DISCORD_PUBLIC_KEY: pubHex, DISCORD_ALLOWED_USERS: '77' });
  const raw = JSON.stringify({ type: 2, channel_id: 'D1', data: { name: 'issue', options: [{ name: 'text', value: 'Checkout button broken' }] }, member: { user: { id: '77', username: 'dmitri' } } });
  const ts = '1700000000';
  const sig = sign(null, Buffer.from(ts + raw), privateKey).toString('hex');
  assert.equal(adapters.discord.verify({ headers: { 'x-signature-ed25519': sig, 'x-signature-timestamp': ts }, rawBody: raw, config: cfg }), true);
  assert.equal(adapters.discord.verify({ headers: { 'x-signature-ed25519': sig, 'x-signature-timestamp': '1' }, rawBody: raw, config: cfg }), false);
  const out = adapters.discord.parse({ body: JSON.parse(raw), config: cfg });
  assert.equal(out.event.title, 'Checkout button broken');
  assert.equal(out.respond.json.type, 4);
  assert.deepEqual(adapters.discord.parse({ body: { type: 1 }, config: cfg }).respond.json, { type: 1 });
  const stranger = adapters.discord.parse({ body: { ...JSON.parse(raw), member: { user: { id: '13' } } }, config: cfg });
  assert.equal(stranger.ignore, 'user not allowed');
  assert.equal(stranger.respond.json.data.flags, 64);
});

test('telegram: needs the secret header, an allowed chat and the /issue command', () => {
  assert.equal(adapters.telegram.verify({ headers: { 'x-telegram-bot-api-secret-token': 'tg-secret' }, config }), true);
  assert.equal(adapters.telegram.verify({ headers: {}, config }), false);
  const msg = (chat, text) => ({ message: { chat: { id: chat }, text, message_id: 5, from: { username: 'd' } } });
  assert.equal(adapters.telegram.parse({ body: msg(42, '/issue API returns 500'), config }).event.title, 'API returns 500');
  assert.ok(adapters.telegram.parse({ body: msg(99, '/issue x'), config }).ignore);
  assert.ok(adapters.telegram.parse({ body: msg(42, 'hello'), config }).ignore);
});

test('email: only allowed senders become events', () => {
  const ok = adapters.email.parse({ body: { from: 'Owner <OWNER@acme.test>', subject: 'Invoice PDF is blank', text: 'details' }, config });
  assert.equal(ok.event.origin.to, 'owner@acme.test');
  assert.ok(adapters.email.parse({ body: { from: 'x@evil.test', subject: 's' }, config }).ignore);
});

test('jira: triggers on the agent label, skips relay-created tickets, reads ADF', () => {
  const raw = '{}';
  assert.equal(adapters.jira.verify({ headers: { 'x-hub-signature': `sha256=${hmacHex('jira-secret', raw)}` }, rawBody: raw, query: q(), config }), true);
  assert.equal(adapters.jira.verify({ headers: {}, rawBody: raw, query: q('token=jira-secret'), config }), true);
  const issue = (labels) => ({ webhookEvent: 'jira:issue_created', issue: { key: 'OPS-1', fields: { summary: 'Fix export', labels, description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'CSV is empty' }] }] } } } });
  const out = adapters.jira.parse({ body: issue(['agent']), config });
  assert.equal(out.event.body, 'CSV is empty');
  assert.deepEqual(out.ticket, { system: 'jira', key: 'OPS-1' });
  assert.ok(adapters.jira.parse({ body: issue(['agent', 'fleet-created']), config }).ignore);
  assert.ok(adapters.jira.parse({ body: issue([]), config }).ignore);
  const comment = (text) => ({ webhookEvent: 'comment_created', issue: { key: 'OPS-1' }, comment: { author: { displayName: 'Dmitri' }, body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } } });
  assert.deepEqual(adapters.jira.parse({ body: comment('Use the v2 API'), config }).answer, { key: 'jira:OPS-1', text: 'Use the v2 API', author: 'Dmitri', source: 'jira' });
  assert.equal(adapters.jira.parse({ body: comment('Triage has started.\n\n— agent fleet'), config }).ignore, 'comment posted by the relay');
  assert.equal(adfToText({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'b' }] }] }).trim(), 'a\n\nb');
});

test('github: issue opened with the agent label', () => {
  const body = { action: 'opened', issue: { number: 3, title: 'Add dark mode', body: '', labels: [{ name: 'agent' }], user: { login: 'd' }, html_url: 'u' }, repository: { full_name: 'acme/fleet-config' } };
  const out = adapters.github.parse({ body, headers: { 'x-github-event': 'issues' }, config });
  assert.deepEqual(out.ticket, { system: 'github', repo: 'acme/fleet-config', number: 3 });
  assert.ok(adapters.github.parse({ body: { ...body, issue: { ...body.issue, labels: [] } }, headers: { 'x-github-event': 'issues' }, config }).ignore);
});

test('github: collaborator comments are answers, fleet comments are not', () => {
  const ev = { 'x-github-event': 'issue_comment' };
  const body = (c) => ({ action: 'created', issue: { number: 3 }, repository: { full_name: 'acme/fleet-config' }, comment: { body: 'Only on mobile', user: { login: 'd', type: 'User' }, author_association: 'OWNER', ...c } });
  assert.equal(adapters.github.parse({ body: body(), headers: ev, config }).answer.key, 'github:acme/fleet-config#3');
  assert.ok(adapters.github.parse({ body: body({ body: 'x\n\n<!-- fleet-relay -->' }), headers: ev, config }).ignore);
  assert.ok(adapters.github.parse({ body: body({ author_association: 'NONE' }), headers: ev, config }).ignore);
});

test('githubapp: a human changes-requested review on a fleet PR restarts the right role', () => {
  const raw = '{}';
  assert.equal(adapters.githubapp.verify({ headers: { 'x-hub-signature-256': `sha256=${hmacHex('app-secret', raw)}` }, rawBody: raw, config }), true);
  const ev = { 'x-github-event': 'pull_request_review' };
  const body = (ref, review = {}) => ({ action: 'submitted', repository: { full_name: 'acme/web' },
    pull_request: { number: 45, head: { ref }, html_url: 'pr' },
    review: { id: 9, state: 'changes_requested', body: 'Do not swallow the error', user: { login: 'owner', type: 'User' }, author_association: 'OWNER', html_url: 'rv', ...review } });
  const out = adapters.githubapp.parse({ body: body('fleet/12-fix-paging'), headers: ev });
  assert.equal(out.dispatch.role, 'implementer');
  assert.equal(out.dispatch.context.issue_number, 12);
  assert.equal(out.dispatch.context.pr_number, 45);
  assert.match(out.dispatch.context.feedback[0], /Do not swallow the error/);
  assert.match(out.dispatch.context.feedback[1], /reviews\/9\/comments/);
  assert.equal(adapters.githubapp.parse({ body: body('fleet/rule-30-ban-x'), headers: ev }).dispatch.role, 'rule-smith');
  assert.ok(adapters.githubapp.parse({ body: body('feature/x'), headers: ev }).ignore);
  assert.ok(adapters.githubapp.parse({ body: body('fleet/12-x', { state: 'approved' }), headers: ev }).ignore);
  assert.ok(adapters.githubapp.parse({ body: body('fleet/12-x', { user: { type: 'Bot' } }), headers: ev }).ignore);
  assert.ok(adapters.githubapp.parse({ body: {}, headers: { 'x-github-event': 'ping' } }).ignore);
});

test('config: Slack and Discord refuse to start without an allowlist', async () => {
  const { checkConfig } = await import('../src/config.js');
  assert.match(checkConfig(loadConfig({ ...env, SLACK_ALLOWED_USERS: '' })).join(), /SLACK_ALLOWED_USERS/);
  assert.match(checkConfig(loadConfig({ ...env, DISCORD_PUBLIC_KEY: 'ab' })).join(), /DISCORD_ALLOWED_USERS/);
  assert.deepEqual(checkConfig(config), []);
});

test('glitchtip and grafana: token auth, fingerprints and severities', () => {
  assert.equal(adapters.glitchtip.verify({ query: q('token=mon-token'), config }), true);
  assert.equal(adapters.glitchtip.verify({ query: q('token=nope'), config }), false);
  const gt = adapters.glitchtip.parse({ body: { text: 'New issue', attachments: [{ title: 'TypeError: x is undefined', title_link: 'https://gt/issues/9', fields: [{ title: 'Project', value: 'backend' }] }] } });
  assert.equal(gt.event.fingerprint, 'https://gt/issues/9');
  assert.equal(gt.event.severity, 'high');

  assert.equal(adapters.grafana.verify({ headers: { authorization: 'Bearer mon-token' }, config }), true);
  const gf = adapters.grafana.parse({ body: { alerts: [
    { status: 'firing', labels: { alertname: 'DiskFull', severity: 'critical' }, annotations: { summary: 'disk 95%' }, fingerprint: 'f1' },
    { status: 'resolved', labels: { alertname: 'CPU' }, fingerprint: 'f2' },
  ] } });
  assert.equal(gf.events.length, 1);
  assert.equal(gf.events[0].severity, 'critical');
  assert.equal(gf.events[0].title, '[Grafana] DiskFull: disk 95%');
});
