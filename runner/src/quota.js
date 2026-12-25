// Tells a usage-limit or rate-limit stop apart from a real failure, using the Claude Code
// execution file (a JSON list of messages; the last `result` message holds the outcome).
// Only consulted when the role wrote no result file.
const PATTERNS = [
  /usage limit/i,
  /limit (?:reached|exceeded|will reset)/i,
  /rate[ _-]?limit/i,
  /quota/i,
  /too many requests/i,
  /\b429\b/,
  /overloaded/i,
  /\b13(?:0[2-9]|1[0-3])\b/, // Z.ai rate and usage limit error codes
];

function outcomeText(raw) {
  try {
    const msgs = JSON.parse(raw);
    if (Array.isArray(msgs)) {
      const result = [...msgs].reverse().find((m) => m?.type === 'result');
      if (result) return result.is_error || result.subtype !== 'success' ? `${result.result ?? ''} ${JSON.stringify(result.errors ?? '')}` : '';
      return JSON.stringify(msgs.slice(-3));
    }
  } catch { /* not JSON: fall through to the raw tail */ }
  return String(raw).slice(-4000);
}

export function quotaHit(raw) {
  if (!raw) return null;
  const text = outcomeText(raw);
  const p = PATTERNS.find((re) => re.test(text));
  if (!p) return null;
  const line = text.split(/\\n|\n/).find((l) => p.test(l)) ?? text;
  return line.replace(/\s+/g, ' ').trim().slice(0, 200);
}
