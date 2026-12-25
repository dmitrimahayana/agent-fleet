# Security model

The fleet takes text from chat and alerts and gives it to agents that can push code. These are the walls around that.

## What agents can and cannot do

| Wall | Enforced by |
| --- | --- |
| No pushes to the default branch, no merges | Branch protection with required Code Owner review (the real wall), plus the guard hook |
| No workflow changes | The GitHub App has no Workflows permission; settings deny edits; guard hook |
| No production access | Agents never get the deploy SSH key. Deploys run only from the product repo's own workflow after a human merges |
| No secrets in context | Secrets live only in the control repo; the guard blocks `printenv`, `.env` reads and token variables |
| Narrow tokens | Each run's agent token covers the target repo and the control repo only, and expires within an hour |
| High risk stays manual | Protected repos and high-risk work are never auto-merged |
| Bounded loops | `max_attempts` per issue, `max_turns` per role, job timeouts |
| Bounded spend | `policy.concurrency` runs at once per login; usage-limit stops park instead of retrying in a loop |

## Intake

- Every webhook is verified: Slack signing secret, Discord Ed25519, Telegram secret header, GitHub HMAC (repo and App webhooks), Jira HMAC or token, monitoring token, email token.
- Only listed people start or steer work from chat: `SLACK_ALLOWED_USERS`, `DISCORD_ALLOWED_USERS`, `TELEGRAM_ALLOWED_CHAT_IDS`, `EMAIL_ALLOWED_SENDERS`. The relay will not start with Slack or Discord on and no allowlist. Anyone else in the workspace is ignored.
- Answers on GitHub tickets and human reviews on fleet PRs count only from collaborators (`OWNER`, `MEMBER`, `COLLABORATOR`), never from bots. Jira answers rely on Jira's own project access.
- The relay's own ticket comments carry a marker, so it never reads them back as an answer.
- Only the paths `/healthz`, `/v1/intake/*` and `/v1/reply` are exposed by Caddy.
- `/v1/reply` requires an HMAC of the body with `FLEET_RELAY_SECRET`.

## Prompt injection

Issue text is untrusted. A malicious message can try to steer an agent. The walls above mean the worst case is a bad PR that a human must still approve. Keep it that way: never give the fleet a token that can merge, never mark a repo with deploy secrets as unprotected, and read every PR before approving.

## Self-hosted runner

The optional runner mounts the Docker socket, which is root on that VM. Run it on the control-plane VM, never on production, and keep production secrets off that VM.
