# Plug in a new client

About an hour for the first client, 20 minutes after that. Do it on `agent-fleet-sandbox` first.

## 1. GitHub App (once per GitHub owner)

Create a GitHub App under the owner of the client's repos (Settings → Developer settings → GitHub Apps → New).

- Name: e.g. `acme-fleet`. Webhook: off.
- Repository permissions: Contents read and write, Issues read and write, Pull requests read and write, Checks read, Commit statuses read, Actions read, Metadata read. Leave Workflows at no access.
- Install it on the control repo, the product repos and, while the engine repo is private, on `agent-fleet` too (runs check the engine out with the app token).
- Note the App ID and generate a private key.
- Once the relay is up (step 4), turn the app's webhook on: URL `https://<RELAY_DOMAIN>/v1/intake/githubapp`, a random secret (also the relay's `GITHUB_APP_WEBHOOK_SECRET`), and subscribe to **Pull request review**. This is how your "Request changes" review reaches the fleet.

## 2. Control repo

1. Create a private repo from `agent-fleet-client-template` (Use this template), e.g. `acme/fleet`.
2. Edit `fleet.yaml`: client name, product repos with a one-line description each, `protected: true` for deploy or infra repos, your GitHub login under `humans.reviewers`, and the models per role.
3. Add secrets (Settings → Secrets and variables → Actions):

| Secret | Where it comes from |
| --- | --- |
| `FLEET_APP_ID`, `FLEET_APP_PRIVATE_KEY` | Step 1 |
| `CLAUDE_CODE_OAUTH_TOKEN` | Run `claude setup-token` on your machine |
| `GLM_API_KEY` | Z.ai GLM Coding Plan key |
| `FLEET_RELAY_SECRET` | Same random value as the relay's `FLEET_RELAY_SECRET` |

4. Add the variable `RELAY_URL`, e.g. `https://relay.example.com`.
5. If the engine repo is private, open its Settings → Actions → General → Access and allow access from repositories owned by the same user or organization. A client under a different owner needs a public engine or a fork of it under that owner. If you fork, change `dmitrimahayana/agent-fleet` in the control repo's workflows.
6. Run the `fleet-validate` workflow. It checks `fleet.yaml` and that the secrets are set.

## 3. Each product repo

Copy the files from the control repo's `product-repo/` folder (or run `scripts/bootstrap.sh owner/repo`):

- `CLAUDE.md`: how to build, test and lint, and the patterns to copy or avoid. Short and true beats long.
- `.fleet/repo.yaml`: the exact check commands, and the preview commands if the verifier should run the app.
- `.github/CODEOWNERS`: `* @your-login`.

Then turn on branch protection for the default branch: require a pull request, 1 approval, review from Code Owners, the CI status checks, and allow auto-merge in the repo settings.

## 4. Relay and monitoring (once per client)

On a VM that is not production:

```
git clone https://github.com/dmitrimahayana/agent-fleet && cd agent-fleet/control-plane
cp .env.example .env    # fill it in
docker compose up -d                       # relay + HTTPS
docker compose --profile monitoring up -d  # + GlitchTip, if you want it
```

`FLEET_GH_TOKEN` for the relay: a fine-grained personal access token limited to the control repo, with Contents and Issues read and write. App installation tokens expire every hour, so the relay uses this instead.

## 5. Connect the intakes the client uses

All URLs are on `https://<RELAY_DOMAIN>`.

- **Slack**: create an app, add the bot scopes `app_mentions:read`, `chat:write` and `channels:history` (`groups:history` too for a private channel). Turn on Event Subscriptions with request URL `/v1/intake/slack` and subscribe to `app_mention` and `message.channels` (`message.groups` for a private channel); the message events carry your answers in a thread. Set `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN` and `SLACK_ALLOWED_USERS` (your member ID: profile → ⋮ → Copy member ID). The relay refuses to start without the allowlist. Invite the bot to the channel, then write `@fleet the export button does nothing`.
- **Discord**: create an application, set Interactions Endpoint URL to `/v1/intake/discord`, register a slash command `issue` with one string option `text`. Set `DISCORD_PUBLIC_KEY`, `DISCORD_BOT_TOKEN` and `DISCORD_ALLOWED_USERS` (your user ID). Answers to questions go on the ticket.
- **Telegram**: create a bot with BotFather, then call `https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<RELAY_DOMAIN>/v1/intake/telegram&secret_token=<TELEGRAM_WEBHOOK_SECRET>`. Set `TELEGRAM_ALLOWED_CHAT_IDS`. Use `/issue ...` in the chat.
- **Email**: point your provider's inbound webhook (or a small forwarder) at `/v1/intake/email` with header `x-fleet-token: <EMAIL_INBOUND_TOKEN>` and JSON `{ "from", "subject", "text", "messageId" }`. Only `EMAIL_ALLOWED_SENDERS` are accepted. Replies go out through Resend if `RESEND_API_KEY` is set.
- **Jira**: Settings → System → Webhooks, URL `/v1/intake/jira?token=<JIRA_WEBHOOK_SECRET>`, events Issue created, Issue updated and Comment created. Add the label `agent` to hand an issue to the fleet. A comment on the ticket answers a question the fleet asked.
- **GitHub Issues**: a webhook on the repo with URL `/v1/intake/github`, content type JSON, secret `GITHUB_WEBHOOK_SECRET`, events Issues and Issue comments. Label an issue `agent`. A comment on the ticket answers a question the fleet asked.
- **GlitchTip**: Project → Settings → Alerts → add a webhook to `/v1/intake/glitchtip?token=<FLEET_MONITORING_TOKEN>`.
- **Grafana Cloud**: Alerting → Contact points → Webhook, URL `/v1/intake/grafana`, authorization header `Bearer <FLEET_MONITORING_TOKEN>`.

Check `https://<RELAY_DOMAIN>/healthz`: it lists the intakes that are configured.

## 6. First run

Send a small, real issue from one intake. Within a minute you get "Ticket created. Triage has started." in the same thread, then a link to the work issue, then a PR to check. Watch the runs in the control repo's Actions tab; each run keeps its `.fleet-out` evidence as an artifact for 14 days.

## What you do day to day

- **Report**: mention the bot in Slack, or label a Jira ticket `agent`. Monitoring files its own tickets.
- **Answer**: if the analyst asks a question, reply in the same Slack thread or comment on the ticket. The analyst restarts by itself.
- **Check**: when "Pull request ready for your check" arrives, read the verification report and approve. To reject, submit a review with **Request changes**: the implementer fixes it, it is verified again, and your comment is filed as a rule proposal so the same mistake gets a check.
- **Stuck**: `fleet-stuck` means retries ran out or a role is blocked. Fix the cause, then re-run the role by hand (below).

## Limits and the paused queue

`policy.concurrency` in `fleet.yaml` caps agent runs at once per login (default: 2 on Claude, 3 on GLM). A run that finds no free slot within `slot_wait_minutes` parks itself as an open `fleet-paused` issue in the control repo. A run that stops at a usage limit parks too, with one reply on the origin, and waits `quota_backoff_minutes`. The `fleet-resume` workflow restarts parked runs every 30 minutes. Close a `fleet-paused` issue to drop that run.

## Running a role by hand

Control repo → Actions → `fleet-role` → Run workflow, with the role, target repo and issue (and PR for verifier or reviewer). The context is rebuilt from the work issue. Use this to re-run a stuck step.
