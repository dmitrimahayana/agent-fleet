# Architecture

## Three repos per setup

| Repo | Who owns it | Purpose |
| --- | --- | --- |
| `agent-fleet` (this) | You, once | The engine: relay, roles, runner, reusable workflow. Versioned with tags. |
| A control repo per client, made from `agent-fleet-client-template` | You, per client | `fleet.yaml`, the client's secrets, and the workflows that call the engine. All agent runs happen here. |
| The client's product repos | The client | Normal code repos. They get `CLAUDE.md`, `.fleet/repo.yaml`, `CODEOWNERS` and branch protection. No fleet secrets live in them. |

Keeping every agent run in the control repo means product repos need no secrets and no fleet workflows, and one client's credentials never touch another client's repos.

## The flow

1. **Intake.** A person posts `@fleet ...` in Slack, `/issue ...` in Discord or Telegram, sends an email, labels a Jira issue or GitHub issue `agent`, or GlitchTip or Grafana fires an alert. The relay verifies the signature and turns it into one fleet event (see [event-contract.md](event-contract.md)).
2. **Ticket.** The relay creates a Jira issue or a GitHub issue in the control repo, unless the intake was already a ticket. Monitoring alerts are deduplicated by fingerprint for `FLEET_DEDUPE_HOURS`; a repeat becomes a comment on the open ticket.
3. **Triage** (control repo). Reads `fleet.yaml`, picks the product repo, sets the risk class, and opens a work issue in that repo. The fleet context is stored in a hidden comment in the work issue so any later run can rebuild it.
4. **Analyst.** Reproduces the problem, finds the root cause, and posts the plan with acceptance criteria and a verification plan on the work issue. No human approves the plan. If it cannot go on without an answer, it asks one question on the origin; the human's reply in that thread or on the ticket restarts it (the relay remembers open questions).
5. **Implementer.** Branch `fleet/<issue>-<slug>`, change plus tests, runs the repo's checks, opens a PR.
6. **Verifier.** Fresh session. Runs every check, optionally starts a preview stack, and checks each acceptance criterion with evidence. A failure goes back to the implementer with the findings, up to `policy.max_attempts`.
7. **Reviewer.** Reviews what tools cannot catch. Requests changes (back to the implementer) or approves. Findings a machine could catch become rule proposals.
8. **Human.** The PR is labelled `fleet-ready`, the human reviewers are requested, and auto-merge is enabled for low and medium risk. The human approves, the PR merges, and the product repo's own deploy workflow ships it. High-risk and protected repos are merged by hand. A "Request changes" review reaches the relay through the GitHub App webhook and sends the PR back to the implementer, through verifier and reviewer again.
9. **Learning loop.** Each rule proposal from the reviewer agent, and each human "Request changes" review (`policy.corrections_to_rules`), becomes an issue that the rule smith turns into a lint rule, type or API change, which goes through verifier and reviewer like any other PR.
10. **Gardener.** Weekly, one small cleanup PR per repo marked `gardener: true`.

If any role is blocked, or retries run out, the fleet labels the issue or PR `fleet-stuck`, mentions the human reviewers, and replies on the origin.

## Limits

Both logins are flat-rate plans with usage windows, so runs are capped per login (`policy.concurrency`). Each run checks the control repo's running runs (by their `fleet:<role>` run name) and starts only when it is among the oldest N for its login. A run that waits too long, or stops at a usage limit, parks itself as a `fleet-paused` issue in the control repo; `fleet-resume` restarts it every 30 minutes. A usage-limit stop is told apart from a real failure by the Claude Code execution file, so it never escalates as `fleet-stuck` unless it keeps happening (`policy.max_parks`).

## Why a GitHub App

Runs authenticate as a GitHub App you create per owner ("fleet"), not with `GITHUB_TOKEN`:

- PRs opened by the app trigger the product repo's CI. PRs opened with `GITHUB_TOKEN` do not.
- The human can approve the PR, because the human did not author it.
- Each run gets a short-lived token scoped to the target repo and the control repo only.
- The app has no `workflows` permission, so agents cannot change CI even if the guard hook failed.

## Where things run

- Agent runs: GitHub-hosted runners by default. Set the control repo variable `FLEET_RUNS_ON` to `self-hosted` to use the control-plane runner when the verifier needs Docker for preview stacks.
- Relay and GlitchTip: one small VM running `control-plane/docker-compose.yml`. Keep it separate from production.
- Grafana Cloud Free and Jira Cloud Free are hosted.
