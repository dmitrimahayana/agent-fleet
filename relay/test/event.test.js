import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEvent } from '../src/event.js';

test('makeEvent fills defaults and clips long text', () => {
  const e = makeEvent({ source: 'slack', body: `first line\n${'x'.repeat(9000)}`, origin: { channel: 'slack' } });
  assert.equal(e.title, 'first line');
  assert.equal(e.body.length, 8000);
  assert.equal(e.severity, 'normal');
  assert.equal(e.version, 1);
});

test('makeEvent rejects unknown sources and missing origin', () => {
  assert.throws(() => makeEvent({ source: 'fax', title: 'x', origin: { channel: 'fax' } }), /unknown source/);
  assert.throws(() => makeEvent({ source: 'slack', title: 'x' }), /origin.channel/);
  assert.throws(() => makeEvent({ source: 'slack', title: '', body: '', origin: { channel: 'slack' } }), /title or body/);
});
