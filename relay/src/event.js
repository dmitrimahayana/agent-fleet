// The fleet issue event: the one shape every intake adapter produces.
// Agents only ever see this shape, never the chat or tool it came from.
import { randomUUID } from 'node:crypto';

export const SOURCES = ['slack', 'discord', 'telegram', 'email', 'jira', 'github', 'monitoring'];
export const SEVERITIES = ['low', 'normal', 'high', 'critical'];

const MAX_TITLE = 200;
const MAX_BODY = 8000;

const clip = (text, max) => {
  const s = String(text ?? '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

export function makeEvent({ source, title, body = '', author = 'unknown', origin, severity = 'normal', fingerprint = null, link = null }) {
  if (!SOURCES.includes(source)) throw new Error(`unknown source: ${source}`);
  if (!SEVERITIES.includes(severity)) throw new Error(`unknown severity: ${severity}`);
  if (!origin || typeof origin.channel !== 'string') throw new Error('origin.channel is required');
  const cleanTitle = clip(title || body.split('\n')[0], MAX_TITLE);
  if (!cleanTitle) throw new Error('event needs a title or body');
  return {
    version: 1,
    id: randomUUID(),
    source,
    title: cleanTitle,
    body: clip(body, MAX_BODY),
    author: clip(author, 120),
    severity,
    fingerprint,
    link,
    origin,
    receivedAt: new Date().toISOString(),
  };
}
