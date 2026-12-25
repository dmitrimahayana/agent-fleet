import { embed } from './metadata.js';
import { sendReply } from './relay.js';

// Carries out decide()'s actions in order. `enableAutoMerge` is injected because it needs
// GraphQL (the CLI uses `gh pr merge --auto`), which keeps this module testable.
export async function execute(actions, { gh, controlRepo, ctx, relay, enableAutoMerge, log = console.log }) {
  const done = [];
  for (const a of actions) {
    switch (a.type) {
      case 'create-issue': {
        const issue = await gh.createIssue(a.repo, { title: a.title, body: embed(a.body, a.meta ?? {}), labels: a.labels });
        log(`created ${a.repo}#${issue.number}`);
        if (a.then) {
          await gh.dispatch(controlRepo, 'fleet-role', { role: a.then.role, context: { ...a.then.context, issue_number: issue.number } });
          log(`dispatched ${a.then.role} for ${a.repo}#${issue.number}`);
        }
        if (a.then?.role === 'analyst' && ctx.ticket) {
          await sendReply({ ...relay, origin: ctx.origin, ticket: ctx.ticket,
            text: `Triaged to ${a.repo}: https://github.com/${a.repo}/issues/${issue.number}\nThe analyst is looking at it now.` });
        }
        done.push({ ...a, number: issue.number });
        break;
      }
      case 'comment':
        await gh.comment(a.repo, a.number, a.body);
        done.push(a);
        break;
      case 'label':
        await gh.addLabels(a.repo, a.number, a.labels);
        done.push(a);
        break;
      case 'dispatch':
        await gh.dispatch(controlRepo, 'fleet-role', { role: a.role, context: a.context });
        log(`dispatched ${a.role}`);
        done.push(a);
        break;
      case 'ready':
        if (a.reviewers.length) await gh.requestReviewers(a.repo, a.pr, a.reviewers);
        await gh.addLabels(a.repo, a.pr, ['fleet-ready']);
        if (a.autoMerge) {
          // Auto-merge needs branch protection, which private repos on GitHub Free do not have.
          // Leave the PR ready for a manual merge instead of failing the run.
          try {
            await enableAutoMerge(a.repo, a.pr, a.mergeMethod);
          } catch (err) {
            log(`auto-merge not enabled on ${a.repo}#${a.pr}: ${err.message}`);
            await gh.comment(a.repo, a.pr, 'Auto-merge could not be turned on for this repo (it needs branch protection), so merge this PR by hand after your review.');
          }
        }
        done.push(a);
        break;
      case 'reply':
        await sendReply({ ...relay, origin: ctx.origin, ticket: ctx.ticket, text: a.text, await: a.await });
        done.push(a);
        break;
      case 'park': {
        const where = a.context.repo ? `${a.context.repo}${a.context.issue_number ? `#${a.context.issue_number}` : ''}` : String(a.context.event?.title ?? 'new issue').slice(0, 80);
        const body = `${a.reason}\n\nThe fleet-resume workflow restarts this run. Close this issue to drop it.`;
        const issue = await gh.createIssue(controlRepo, { title: `Paused: ${a.role} for ${where}`, body: embed(body, { role: a.role, context: a.context, notBefore: a.notBefore }), labels: ['fleet-paused'] });
        log(`parked ${a.role} as ${controlRepo}#${issue.number}`);
        done.push({ ...a, number: issue.number });
        break;
      }
      default:
        throw new Error(`unknown action ${a.type}`);
    }
  }
  return done;
}
