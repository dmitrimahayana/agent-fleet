import { ROLES, PROVIDERS } from './roles.js';

// Light validation of fleet.yaml (after `yq -o=json`). schema/fleet.schema.json documents the same shape.
export function validateConfig(c) {
  const errors = [];
  if (!c || typeof c !== 'object') return ['fleet.yaml is empty or not a mapping'];
  if (!c.client?.name) errors.push('client.name is required');
  if (!Array.isArray(c.repos) || c.repos.length === 0) errors.push('repos must list at least one repository');
  for (const [i, r] of (c.repos ?? []).entries()) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(r?.name ?? '')) errors.push(`repos[${i}].name must look like owner/name`);
    if (!r?.description) errors.push(`repos[${i}].description is required (triage uses it to route work)`);
  }
  if (!Array.isArray(c.humans?.reviewers) || c.humans.reviewers.length === 0) errors.push('humans.reviewers must name at least one GitHub login');
  for (const [role, m] of Object.entries(c.models ?? {})) {
    if (!ROLES.includes(role)) errors.push(`models.${role}: unknown role`);
    if (m?.provider && !PROVIDERS.includes(m.provider)) errors.push(`models.${role}.provider must be one of ${PROVIDERS.join(', ')}`);
    if (m?.max_turns !== undefined && !(Number(m.max_turns) > 0)) errors.push(`models.${role}.max_turns must be a positive number`);
  }
  const ticket = c.intake?.ticket_system;
  if (ticket && !['jira', 'github'].includes(ticket)) errors.push('intake.ticket_system must be jira or github');
  const p = c.policy ?? {};
  if (p.max_attempts !== undefined && !(Number(p.max_attempts) >= 1)) errors.push('policy.max_attempts must be 1 or more');
  if (p.merge_method && !['squash', 'merge', 'rebase'].includes(p.merge_method)) errors.push('policy.merge_method must be squash, merge or rebase');
  for (const [provider, n] of Object.entries(p.concurrency ?? {})) {
    if (!PROVIDERS.includes(provider)) errors.push(`policy.concurrency.${provider}: unknown provider`);
    else if (!(Number.isInteger(Number(n)) && Number(n) >= 1)) errors.push(`policy.concurrency.${provider} must be a whole number, 1 or more`);
  }
  for (const k of ['slot_wait_minutes', 'quota_backoff_minutes', 'max_parks']) {
    if (p[k] !== undefined && !(Number(p[k]) >= 0)) errors.push(`policy.${k} must be 0 or more`);
  }
  return errors;
}
