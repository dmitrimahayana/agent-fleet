# Event contract

## Fleet event (relay → control repo)

Every intake becomes this shape. Agents never see the raw webhook.

```json
{
  "version": 1,
  "id": "uuid",
  "source": "slack | discord | telegram | email | jira | github | monitoring",
  "title": "max 200 chars",
  "body": "max 8000 chars",
  "author": "who reported it",
  "severity": "low | normal | high | critical",
  "fingerprint": "dedupe key for monitoring, else null",
  "link": "URL to the original message or alert, or null",
  "origin": { "channel": "slack", "channelId": "C123", "threadTs": "1700000000.1" },
  "receivedAt": "ISO time"
}
```

Origins by channel:

| channel | fields |
| --- | --- |
| slack | `channelId`, `threadTs` |
| discord | `channelId` |
| telegram | `chatId`, `messageId` |
| email | `to`, `subject`, `messageId` |
| jira | `issueKey` |
| github | `repo`, `number` |
| monitoring | `tool` (`glitchtip` or `grafana`) |

The relay sends it as `repository_dispatch` with `event_type: fleet-intake` and `client_payload: { event, ticket }`, where `ticket` is `{ system: "jira" | "github", key, url }`.

## Fleet context (between roles)

Sent as `repository_dispatch` with `event_type: fleet-role` and `client_payload: { role, context }`.

```json
{
  "kind": "issue | rule | garden",
  "repo": "owner/name",
  "issue_number": 12,
  "pr_number": 45,
  "risk": "low | medium | high",
  "attempt": 1,
  "feedback": ["findings from the last verifier or reviewer run"],
  "origin": { "channel": "slack", "...": "..." },
  "ticket": { "system": "jira", "key": "OPS-7", "url": "..." },
  "answer": { "text": "a human's answer to an earlier question", "author": "U9", "source": "slack | jira | github" },
  "human_review": { "author": "login", "url": "review URL", "text": "review summary" },
  "parks": 0
}
```

`answer` is set when the relay restarts a role after a human answered its question. `human_review` is set when a human requested changes on a fleet PR. `parks` counts usage-limit pauses of this run.

## Role result (`.fleet-out/result.json`)

Each role prompt in `roles/` defines its own result shape. Any role can return `{ "status": "blocked", "reason": "..." }`, which escalates to a human.

## Reply (control repo → relay)

`POST /v1/reply` with header `x-fleet-signature: sha256=<hex HMAC-SHA256 of the raw body with FLEET_RELAY_SECRET>` and body:

```json
{ "origin": { "channel": "slack", "...": "..." }, "ticket": { "system": "jira", "key": "OPS-7" }, "text": "message",
  "await": { "role": "analyst", "repo": "owner/name", "issue_number": 12 } }
```

The relay posts to the origin, then also comments on the ticket unless the origin is that same ticket. Comments it posts end with a marker (`— agent fleet` on Jira, `<!-- fleet-relay -->` on GitHub) so its own comments are never read as answers.

With `await`, the relay remembers the question (in `pending.json`, for `FLEET_PENDING_DAYS`). The next message from an allowed person in that Slack thread, or the next comment on that ticket, is the answer: the relay sends `fleet-role` with `{ role, context: { repo, issue_number, answer } }` and forgets the question.

## Human review (GitHub App webhook → relay)

A `pull_request_review` with state `changes_requested`, by a collaborator, on a branch named `fleet/<issue>-...` sends `fleet-role` with role `implementer` (or `rule-smith` for `fleet/rule-<issue>-...`) and context `{ repo, issue_number, pr_number, attempt: 1, feedback, human_review }`.

## Paused runs (control repo issues)

A parked run is an open issue labelled `fleet-paused` in the control repo whose hidden metadata is `{ role, context, notBefore }` (epoch milliseconds). `fleet-resume` dispatches it again once `notBefore` has passed and closes the issue.

## Run names

Every workflow that runs a role sets `run-name: fleet:<role> ...`. The slot check counts running runs per login by that prefix.

## Relay endpoints

| Method and path | Purpose |
| --- | --- |
| `GET /healthz` | Liveness, lists enabled adapters |
| `POST /v1/intake/slack` | Slack Events API (`app_mention`, and `message` replies in threads) from `SLACK_ALLOWED_USERS` |
| `POST /v1/intake/discord` | Discord interactions (`/issue text:...`) from `DISCORD_ALLOWED_USERS` |
| `POST /v1/intake/telegram` | Telegram bot webhook (`/issue ...`) |
| `POST /v1/intake/email` | Inbound email as JSON from your mail provider |
| `POST /v1/intake/jira` | Jira webhook: issues with the trigger label, and comments (answers) |
| `POST /v1/intake/github` | GitHub repo webhook: issues with the trigger label, and comments (answers) |
| `POST /v1/intake/githubapp` | Fleet GitHub App webhook: human reviews on fleet PRs |
| `POST /v1/intake/glitchtip?token=...` | GlitchTip alert webhook |
| `POST /v1/intake/grafana` | Grafana contact point, `Authorization: Bearer ...` |
| `POST /v1/reply` | Signed replies from agents |
