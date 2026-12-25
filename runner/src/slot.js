// A fleet-wide limit on agent runs per login (claude, glm), so a burst of alerts cannot
// use up a plan's usage window. Every fleet run sets its run name to `fleet:<role> ...`;
// a run may start when it is among the oldest `limit` running runs of its provider.
// Every waiting run sees the same list, so two runs never both take the last slot.
export const roleOfRun = (run) => /^fleet:([\w-]+)/.exec(run?.display_title ?? '')?.[1] ?? null;

export function hasSlot(runs, runId, provider, providerOf, limit) {
  const ids = runs
    .filter((r) => { const role = roleOfRun(r); return role && providerOf(role) === provider; })
    .map((r) => Number(r.id));
  if (!ids.includes(runId)) ids.push(runId);
  ids.sort((a, b) => a - b);
  return ids.indexOf(runId) < limit;
}

export async function waitForSlot({ listRuns, runId, provider, providerOf, limit, waitMs, pollMs = 20_000, sleep, now = Date.now, log = () => {} }) {
  const end = now() + waitMs;
  for (;;) {
    if (hasSlot(await listRuns(), runId, provider, providerOf, limit)) return true;
    if (now() >= end) return false;
    log(`all ${limit} ${provider} slots busy, waiting`);
    await sleep(pollMs);
  }
}
