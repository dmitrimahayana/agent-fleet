// Remembers monitoring fingerprints so a flapping alert updates one ticket
// instead of opening many. Persisted to a JSON file so restarts keep state.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export class Dedupe {
  constructor({ dir, hours, now = () => Date.now() }) {
    this.file = dir ? join(dir, 'dedupe.json') : null;
    this.windowMs = hours * 3600_000;
    this.now = now;
    this.map = {};
    if (this.file) {
      mkdirSync(dir, { recursive: true });
      try { this.map = JSON.parse(readFileSync(this.file, 'utf8')); } catch { this.map = {}; }
    }
  }

  find(fingerprint) {
    const hit = fingerprint ? this.map[fingerprint] : null;
    return hit && this.now() - hit.at < this.windowMs ? hit.ticket : null;
  }

  remember(fingerprint, ticket) {
    if (!fingerprint) return;
    const cutoff = this.now() - this.windowMs;
    for (const [k, v] of Object.entries(this.map)) if (v.at < cutoff) delete this.map[k];
    this.map[fingerprint] = { ticket, at: this.now() };
    if (this.file) writeFileSync(this.file, JSON.stringify(this.map));
  }
}
