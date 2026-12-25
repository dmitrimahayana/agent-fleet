import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pending, originKey, ticketKey } from '../src/pending.js';

const q = { role: 'analyst', repo: 'acme/web', issue_number: 12, origin: { channel: 'slack', channelId: 'C1', threadTs: '1.2' }, ticket: { system: 'jira', key: 'OPS-7' } };

test('keys for each origin and ticket', () => {
  assert.equal(originKey(q.origin), 'slack:C1:1.2');
  assert.equal(originKey({ channel: 'telegram', chatId: 1 }), null);
  assert.equal(ticketKey({ system: 'github', repo: 'a/b', number: 3 }), 'github:a/b#3');
});

test('a question answers to its thread and its ticket, once', () => {
  const p = new Pending({ dir: null, days: 14 });
  assert.deepEqual(p.add(q), ['slack:C1:1.2', 'jira:OPS-7']);
  assert.equal(p.take('jira:OPS-7').issue_number, 12);
  assert.equal(p.take('slack:C1:1.2'), null);
});

test('a newer question on the same issue replaces the old one; old ones expire', () => {
  let now = 0;
  const p = new Pending({ dir: null, days: 1, now: () => now });
  p.add(q);
  p.add({ ...q, origin: { channel: 'slack', channelId: 'C1', threadTs: '9.9' } });
  assert.equal(p.take('slack:C1:1.2'), null);
  now = 2 * 86400_000;
  assert.equal(p.take('slack:C1:9.9'), null);
});

test('survives a restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pending-'));
  new Pending({ dir, days: 14 }).add(q);
  assert.equal(new Pending({ dir, days: 14 }).take('jira:OPS-7').role, 'analyst');
});
