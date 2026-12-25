# agent-fleet

A reusable engine for a fleet of coding agents that covers the software lifecycle: an issue comes in from chat, a ticket system or monitoring, and agents triage it, analyse it, implement it, verify it and review it. A human does one thing: the final check of the pull request. Approve it, and it merges and deploys through your normal CI.

It follows the ideas in Lauren Tan's talk "All Code Is Slop (Except Mine)": push quality down into tools (types, lint rules, tests) instead of prompt text, verify everything with a fresh agent, and turn every review finding into a rule so the same mistake cannot happen twice.

## How it fits together

```
Slack / Discord / Telegram / email ─┐
Jira / GitHub Issues ───────────────┼─► relay ──► ticket (Jira or GitHub) ──► repository_dispatch "fleet-intake"
GlitchTip / Grafana alerts ─────────┘                                               │
                                                                                     ▼
                                          client control repo (from agent-fleet-client-template)
                                          triage ─► analyst ─► implementer ─► verifier ─► reviewer ─► human approves PR
                                                                  ▲               │           │
                                                                  └── retry ◄─────┴───────────┘      rule proposals ─► rule smith
```

Every role is one run of `run-role.yml` in the client's control repo. The role writes `.fleet-out/result.json`, and the runner decides the next step and sends a `fleet-role` dispatch. Replies go back to the chat thread or ticket the issue came from, through the relay.

The human never needs the Actions tab:

- If the analyst asks a question, the answer in the same Slack thread or on the ticket restarts it.
- A "Request changes" review on the PR sends it back to the implementer and files the correction as a rule proposal.
- Runs are capped per login (`policy.concurrency`). Runs over the cap, and runs cut off by a usage limit, park in the control repo and resume by themselves.

## What is in this repo

| Path | What it is |
| --- | --- |
| `relay/` | Zero-dependency Node service. Intake webhooks for Slack, Discord, Telegram, email, Jira, GitHub, GlitchTip and Grafana; creates tickets; starts triage; sends replies; restarts a role when a human answers its question or reviews its PR. |
| `roles/` | The seven role prompts plus `_shared.md`, the rules every role follows. |
| `runner/` | Builds prompts, picks the model per role, routes each result to the next step (retries, escalation, learning loop), and enforces the per-login slot limit and the paused queue. |
| `.github/workflows/run-role.yml` | Reusable workflow that runs one role through the Claude Code GitHub Action. |
| `claude/` | Claude Code settings and the guard hook that blocks dangerous commands. |
| `schema/fleet.schema.json` | Shape of a client's `fleet.yaml`. |
| `control-plane/` | Docker Compose for the relay, HTTPS, GlitchTip and a self-hosted runner on one VM. |
| `docs/` | Architecture, event contract, onboarding and security notes. |

## Models

Each role runs Claude Code. Per role you pick the provider in `fleet.yaml`:

- `claude`: your Claude subscription, through `CLAUDE_CODE_OAUTH_TOKEN` (create it with `claude setup-token`).
- `glm`: the Z.ai GLM Coding Plan, through its Anthropic-compatible endpoint. Claude Code is one of the tools the Coding Plan officially supports.

Defaults: analyst, implementer and rule smith on Claude; triage, verifier, reviewer and gardener on GLM.

## Start here

1. Read [docs/onboarding.md](docs/onboarding.md) to plug in a client.
2. Try it end to end on [agent-fleet-sandbox](https://github.com/dmitrimahayana/agent-fleet-sandbox) before a real product repo.

## Development

```
cd relay && npm test
cd runner && npm test
bash claude/hooks/guard.test.sh
```

Node 22 or later. No npm dependencies.

Clients pin a released tag (`@v0.1.0`), so tag a release after changes: update `VERSION` and `CHANGELOG.md`, then `git tag v0.1.0 && git push --tags`.
