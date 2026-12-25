import { extract } from './metadata.js';

// Restarts parked runs (open `fleet-paused` issues in the control repo), oldest first.
// Runs still inside their back-off are left alone. At most `max` per call, so a long
// queue drains at the speed of the slots instead of all at once.
export async function resumeParked({ gh, controlRepo, now, max, log = () => {} }) {
  const issues = await gh.listIssues(controlRepo, { labels: 'fleet-paused', state: 'open', sort: 'created', direction: 'asc', per_page: '100' });
  const resumed = [];
  for (const issue of issues ?? []) {
    if (resumed.length >= max) break;
    if (issue.pull_request) continue;
    const meta = extract(issue.body);
    if (!meta?.role || !meta.context) {
      await gh.comment(controlRepo, issue.number, 'No fleet context found in this issue, so it cannot be resumed.');
      await gh.closeIssue(controlRepo, issue.number);
      continue;
    }
    if ((meta.notBefore ?? 0) > now) continue;
    await gh.dispatch(controlRepo, 'fleet-role', { role: meta.role, context: meta.context });
    await gh.comment(controlRepo, issue.number, `Resumed: ${meta.role} dispatched again.`);
    await gh.closeIssue(controlRepo, issue.number);
    log(`resumed ${meta.role} from ${controlRepo}#${issue.number}`);
    resumed.push(issue.number);
  }
  return resumed;
}
