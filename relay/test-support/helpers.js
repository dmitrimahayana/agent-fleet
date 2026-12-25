import { loadConfig } from '../src/config.js';
import { Dedupe } from '../src/dedupe.js';
import { Pending } from '../src/pending.js';
import { createRelay } from '../src/relay.js';

export const env = {
  FLEET_RELAY_SECRET: 'relay-secret',
  FLEET_GH_TOKEN: 'gh-token',
  FLEET_CONTROL_REPO: 'acme/fleet-config',
  FLEET_TICKET_SYSTEM: 'jira',
  JIRA_BASE_URL: 'https://acme.atlassian.net',
  JIRA_EMAIL: 'bot@acme.test',
  JIRA_API_TOKEN: 'jira-token',
  JIRA_PROJECT_KEY: 'OPS',
  JIRA_WEBHOOK_SECRET: 'jira-secret',
  SLACK_SIGNING_SECRET: 'slack-secret',
  SLACK_BOT_TOKEN: 'xoxb-test',
  SLACK_ALLOWED_USERS: 'U9',
  TELEGRAM_BOT_TOKEN: 'tg-token',
  TELEGRAM_WEBHOOK_SECRET: 'tg-secret',
  TELEGRAM_ALLOWED_CHAT_IDS: '42',
  EMAIL_INBOUND_TOKEN: 'mail-token',
  EMAIL_ALLOWED_SENDERS: 'owner@acme.test',
  GITHUB_WEBHOOK_SECRET: 'gh-secret',
  GITHUB_APP_WEBHOOK_SECRET: 'app-secret',
  FLEET_MONITORING_TOKEN: 'mon-token',
};

// A fetch stand-in that records calls and answers like the real APIs.
export function fakeFetch() {
  const calls = [];
  const fn = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, body, headers: init.headers });
    let out = {};
    if (url.endsWith('/rest/api/3/issue')) out = { key: 'OPS-7' };
    if (url.endsWith('/issues')) out = { number: 12, html_url: 'https://github.com/acme/fleet-config/issues/12' };
    if (url.includes('slack.com')) out = { ok: true };
    return { ok: true, status: 200, text: async () => JSON.stringify(out) };
  };
  fn.calls = calls;
  return fn;
}

export function makeRelay(overrides = {}) {
  const config = loadConfig({ ...env, ...overrides });
  const fetch = fakeFetch();
  const pending = new Pending({ dir: null, days: 14 });
  const handle = createRelay({ config, fetch, dedupe: new Dedupe({ dir: null, hours: 6 }), pending, log: {} });
  return { handle, fetch, config, pending };
}

export const post = (path, body, headers = {}, query = '') => ({
  method: 'POST',
  path,
  query: new URLSearchParams(query),
  headers,
  rawBody: typeof body === 'string' ? body : JSON.stringify(body),
});
