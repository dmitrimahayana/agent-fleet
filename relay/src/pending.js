// Questions an agent asked a human and is waiting on. When the answer arrives in the
// same Slack thread, Jira ticket or GitHub ticket, the relay restarts that role.
// Persisted to a JSON file so restarts keep state.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function originKey(origin) {
  switch (origin?.channel) {
    case 'slack': return origin.channelId && origin.threadTs ? `slack:${origin.channelId}:${origin.threadTs}` : null;
    case 'jira': return origin.issueKey ? `jira:${origin.issueKey}` : null;
    case 'github': return origin.repo && origin.number ? `github:${origin.repo}#${origin.number}` : null;
    default: return null;
  }
}

export function ticketKey(ticket) {
  if (ticket?.system === 'jira' && ticket.key) return `jira:${ticket.key}`;
  if (ticket?.system === 'github' && ticket.repo && ticket.number) return `github:${ticket.repo}#${ticket.number}`;
  return null;
}

export class Pending {
  constructor({ dir, days, now = () => Date.now() }) {
    this.file = dir ? join(dir, 'pending.json') : null;
    this.windowMs = days * 86400_000;
    this.now = now;
    this.map = {};
    if (this.file) {
      mkdirSync(dir, { recursive: true });
      try { this.map = JSON.parse(readFileSync(this.file, 'utf8')); } catch { this.map = {}; }
    }
  }

  // entry: { role, repo, issue_number, origin, ticket }. Returns the keys it answers to.
  add(entry) {
    const keys = [...new Set([originKey(entry.origin), ticketKey(entry.ticket)].filter(Boolean))];
    if (keys.length === 0) return [];
    for (const [id, e] of Object.entries(this.map)) {
      // A newer question on the same issue replaces the old one.
      if (e.repo === entry.repo && e.issue_number === entry.issue_number) delete this.map[id];
    }
    this.map[randomUUID()] = { ...entry, keys, at: this.now() };
    this.save();
    return keys;
  }

  take(key) {
    if (!key) return null;
    const cutoff = this.now() - this.windowMs;
    let found = null;
    for (const [id, e] of Object.entries(this.map)) {
      if (e.at < cutoff) delete this.map[id];
      else if (!found && e.keys.includes(key)) { found = e; delete this.map[id]; }
    }
    this.save();
    return found;
  }

  save() {
    if (this.file) writeFileSync(this.file, JSON.stringify(this.map));
  }
}
