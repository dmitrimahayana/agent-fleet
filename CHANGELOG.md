# Changelog

## 0.1.0 (unreleased)

First version of the engine.

- Relay: intake from Slack, Discord, Telegram, email, Jira, GitHub Issues, GlitchTip and Grafana; ticket creation in Jira or GitHub; dedupe of monitoring alerts; signed replies back to the origin.
- Seven role prompts: triage, analyst, implementer, verifier, reviewer, rule smith, gardener.
- `run-role.yml` reusable workflow: Claude subscription or GLM Coding Plan per role, through the Claude Code GitHub Action.
- Runner: prompt builder, model resolver, router with retry limits, escalation and the rule-proposal learning loop.
- Guard hook that blocks ssh, force-push, pushes to the default branch, merges, secret reads and workflow edits.
- Control-plane compose: relay, Caddy, optional GlitchTip and self-hosted runner.
- Questions without the Actions tab: an analyst `needs-info` question is answered in the same Slack thread or on the Jira or GitHub ticket, and the relay restarts the analyst.
- Human corrections: a "Request changes" review on a fleet PR (GitHub App webhook, `/v1/intake/githubapp`) sends it back to the implementer and files a `fleet-correction` rule proposal (`policy.corrections_to_rules`).
- Sender allowlists for Slack (`SLACK_ALLOWED_USERS`) and Discord (`DISCORD_ALLOWED_USERS`); the relay will not start without them. Slack retries are ignored.
- Limits: `policy.concurrency` per login, a `slot` step in `run-role.yml`, and a paused queue (`fleet-paused` issues, `fleet-resume` workflow) for runs that find no slot or stop at a usage limit.
- `yq` pinned to v4.44.3 in `run-role.yml`.
- If auto-merge cannot be turned on (no branch protection, as on private repos with GitHub Free), the PR stays `fleet-ready` with a comment to merge by hand instead of failing the run. The template now defaults to `auto_merge: false`.
