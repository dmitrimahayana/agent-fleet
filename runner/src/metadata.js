// Work issues carry the fleet context in a hidden comment, so any later run (or a human
// re-running a role by hand) can rebuild it from the issue alone.
const MARK = /<!--\s*fleet:(\{.*?\})\s*-->/s;

export function embed(body, meta) {
  const clean = String(body ?? '').replace(MARK, '').trimEnd();
  return `${clean}\n\n<!-- fleet:${JSON.stringify(meta)} -->\n`;
}

export function extract(body) {
  const m = MARK.exec(String(body ?? ''));
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
