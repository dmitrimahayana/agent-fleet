#!/usr/bin/env node
// fleet-runner <command> [--flag value ...]
//   config   --fleet-yaml-json f                       validate the client's fleet config
//   resolve  --role r --config f                       print provider/model/max_turns/claude_args as GITHUB_OUTPUT lines
//   context  --context f [--repo r --issue n --pr n]   fill missing context from the work issue's hidden metadata,
//                                                      and record a human's answer or review on the issue
//   slot     --role r --config f --context f           wait for a free slot for this role's login; park the run if none
//   prompt   --role r --config f --context f --out f   write the full prompt for a role
//   route    --role r --config f --context f --result f [--execution-file f]   decide and execute the next step
//   resume   --config f                                restart parked runs whose wait is over
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRole, resolvePolicy, providerOf } from './roles.js';
import { buildPrompt } from './prompt.js';
import { decide, park } from './decide.js';
import { execute } from './execute.js';
import { github } from './github.js';
import { extract } from './metadata.js';
import { validateConfig } from './validate.js';
import { waitForSlot } from './slot.js';
import { quotaHit } from './quota.js';
import { resumeParked } from './resume.js';

const engineDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [cmd, ...rest] = process.argv.slice(2);
const args = {};
for (let i = 0; i < rest.length; i += 2) args[rest[i].replace(/^--/, '')] = rest[i + 1];

const readJson = (f, fallback) => (f && existsSync(f) ? JSON.parse(readFileSync(f, 'utf8') || 'null') ?? fallback : fallback);
const readText = (f) => (f && existsSync(f) ? readFileSync(f, 'utf8') : '');
const output = (pairs) => {
  const lines = Object.entries(pairs).map(([k, v]) => (String(v).includes('\n') ? `${k}<<FLEET_EOF\n${v}\nFLEET_EOF` : `${k}=${v}`)).join('\n') + '\n';
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
  else process.stdout.write(lines);
};
const quote = (text) => String(text).split('\n').map((l) => `> ${l}`).join('\n');

const runtime = (ctx) => ({
  gh: github({ token: process.env.GH_TOKEN }),
  ctx,
  controlRepo: process.env.FLEET_CONTROL_REPO,
  relay: { relayUrl: process.env.RELAY_URL, secret: process.env.FLEET_RELAY_SECRET },
  enableAutoMerge: (repo, pr, method) =>
    execFileSync('gh', ['pr', 'merge', String(pr), '--repo', repo, '--auto', `--${method}`], { stdio: 'inherit' }),
});

async function main() {
  const config = readJson(args.config, {});
  switch (cmd) {
    case 'config': {
      const errors = validateConfig(readJson(args['fleet-yaml-json'] ?? args.config, null));
      if (errors.length) { console.error(errors.map((e) => `- ${e}`).join('\n')); process.exit(1); }
      console.log('fleet config ok');
      return;
    }
    case 'resolve': {
      const r = resolveRole(config, args.role);
      const claudeArgs = [r.model && r.model !== 'default' ? `--model ${r.model}` : '', `--max-turns ${r.max_turns}`].filter(Boolean).join(' ');
      output({ provider: r.provider, model: r.model, max_turns: r.max_turns, claude_args: claudeArgs });
      return;
    }
    case 'context': {
      const ctx = readJson(args.context, {});
      const repo = args.repo || ctx.repo;
      const issue = Number(args.issue || ctx.issue_number || 0);
      const gh = github({ token: process.env.GH_TOKEN });
      if (repo && issue && (!ctx.origin || !ctx.risk)) {
        const meta = extract((await gh.getIssue(repo, issue)).body) ?? {};
        Object.assign(ctx, { ...meta, ...ctx, repo, issue_number: issue });
      }
      ctx.origin ??= ctx.event?.origin;
      if (args.pr) ctx.pr_number = Number(args.pr);
      ctx.attempt ??= 1;
      ctx.kind ??= 'issue';
      // A human answered the analyst's question in chat or on the ticket: keep it on the work issue.
      if (ctx.answer && repo && issue && !ctx.answer.recorded) {
        await gh.comment(repo, issue, `**Answer from ${ctx.answer.author} (${ctx.answer.source}):**\n\n${quote(ctx.answer.text)}`);
        await gh.removeLabel(repo, issue, 'fleet-needs-info').catch(() => {});
        ctx.answer.recorded = true;
      }
      // A human requested changes: the PR is no longer ready for their check.
      if (ctx.human_review && repo && ctx.pr_number) await gh.removeLabel(repo, ctx.pr_number, 'fleet-ready').catch(() => {});
      writeFileSync(args.context, JSON.stringify(ctx));
      output({ repo: ctx.repo ?? '' });
      return;
    }
    case 'slot': {
      const ctx = readJson(args.context, {});
      const policy = resolvePolicy(config);
      const provider = providerOf(config, args.role);
      const rt = runtime(ctx);
      const free = await waitForSlot({
        listRuns: () => rt.gh.listRunningRuns(rt.controlRepo),
        runId: Number(process.env.GITHUB_RUN_ID),
        provider,
        providerOf: (role) => providerOf(config, role),
        limit: Number(policy.concurrency[provider] ?? 1),
        waitMs: policy.slot_wait_minutes * 60_000,
        sleep,
        log: console.log,
      });
      if (!free) {
        await execute(park(args.role, ctx, policy, { kind: 'slot', reason: `Every ${provider} slot stayed busy for ${policy.slot_wait_minutes} minutes.`, now: Date.now() }), rt);
      }
      output({ go: free });
      return;
    }
    case 'prompt': {
      const ctx = readJson(args.context, {});
      const addendum = config?.prompts?.[args.role] ?? '';
      writeFileSync(args.out, buildPrompt({ engineDir, role: args.role, context: ctx, addendum }));
      return;
    }
    case 'route': {
      const ctx = readJson(args.context, {});
      const result = readJson(args.result, null);
      const policy = resolvePolicy(config);
      const limit = result ? null : quotaHit(readText(args['execution-file']));
      const actions = limit
        ? park(args.role, ctx, policy, { kind: 'quota', reason: limit, now: Date.now() })
        : decide(args.role, result, ctx, policy);
      console.log(JSON.stringify(actions, null, 2));
      await execute(actions, runtime(ctx));
      return;
    }
    case 'resume': {
      const policy = resolvePolicy(config);
      const rt = runtime({});
      const max = Object.values(policy.concurrency).reduce((a, b) => a + Number(b), 0);
      const resumed = await resumeParked({ gh: rt.gh, controlRepo: rt.controlRepo, now: Date.now(), max, log: console.log });
      console.log(`resumed ${resumed.length} parked run(s)`);
      return;
    }
    default:
      console.error('usage: fleet-runner config|resolve|context|slot|prompt|route|resume ...');
      process.exit(2);
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
