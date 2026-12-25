#!/usr/bin/env bash
# Fleet guard: blocks tool calls an agent must never make. Exit 2 = block (reason on stderr).
set -euo pipefail
input="$(cat)"
tool="$(jq -r '.tool_name // ""' <<<"$input")"

block() { echo "fleet-guard: $1" >&2; exit 2; }

case "$tool" in
  Edit|Write|MultiEdit)
    path="$(jq -r '.tool_input.file_path // ""' <<<"$input")"
    case "$path" in
      *.github/workflows/*) block "workflow files are human-only. Explain the change you need in your result instead." ;;
      *.env|*.env.*|*.pem|*id_rsa*) block "secret files are off limits." ;;
      *CODEOWNERS) block "CODEOWNERS is human-only." ;;
    esac
    exit 0 ;;
  Bash) ;;
  *) exit 0 ;;
esac

cmd="$(jq -r '.tool_input.command // ""' <<<"$input")"
norm="$(tr -s '[:space:]' ' ' <<<"$cmd")"

deny() { grep -Eiq -- "$1" <<<"$norm" && block "$2" || true; }

deny '(^|[;&|( ]) *(ssh|scp|sftp|rsync) '                 "remote shells and copies are not allowed. Deploys run from CI after a human merges."
deny 'git push.*(--force|-f( |$)|--force-with-lease|\+)'  "force-push is not allowed."
deny 'git push.*( |:)(main|master)( |$)'                  "pushing to the default branch is not allowed. Push your fleet/ branch and open a PR."
deny 'gh pr merge|/merges?( |$|")|pulls/[0-9]+/merge'     "agents never merge. A human verifies and merges."
deny 'gh (secret|variable|auth token|ssh-key|gpg-key)'    "secrets and credentials are off limits."
deny 'gh (repo|release) delete|gh api .*-X *DELETE'       "deleting GitHub resources is not allowed."
deny 'rm -[a-z]*r[a-z]*f?[a-z]* +(/|~|\$HOME|\.\.?)( |$)' "recursive delete of a root, home or parent directory is not allowed."
deny 'docker (system|volume|image) prune|docker compose down -v' "destructive docker cleanup is not allowed."
deny '(^|[;&|( ]) *(printenv|env)( *$| *\|)|/proc/[^ ]*/environ' "dumping the environment is not allowed."
deny 'cat [^|;]*\.env( |$)|\$\{?(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_API_KEY|GH_TOKEN|GITHUB_TOKEN|FLEET_[A-Z_]*SECRET)' "reading secrets is not allowed."
deny '(curl|wget)[^|]*\| *(ba|z)?sh'                       "piping downloads into a shell is not allowed."
deny 'git (config --global|filter-branch|reset --hard origin)|git push --delete|git push origin :' "that git operation is not allowed."
exit 0
