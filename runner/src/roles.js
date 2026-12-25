// Role defaults. A client's fleet.yaml can override provider, model and max_turns per role.
export const ROLES = ['triage', 'analyst', 'implementer', 'verifier', 'reviewer', 'rule-smith', 'gardener'];

export const ROLE_DEFAULTS = {
  triage:       { provider: 'glm',    model: 'default', max_turns: 15 },
  analyst:      { provider: 'claude', model: 'opus',    max_turns: 40 },
  implementer:  { provider: 'claude', model: 'sonnet',  max_turns: 80 },
  verifier:     { provider: 'glm',    model: 'default', max_turns: 50 },
  reviewer:     { provider: 'glm',    model: 'default', max_turns: 25 },
  'rule-smith': { provider: 'claude', model: 'sonnet',  max_turns: 60 },
  gardener:     { provider: 'glm',    model: 'default', max_turns: 50 },
};

export const PROVIDERS = ['claude', 'glm'];

export const POLICY_DEFAULTS = {
  max_attempts: 3,
  max_rule_proposals: 2,
  auto_merge: true,
  merge_method: 'squash',
  // A human's "Request changes" review also files a rule proposal for the rule smith.
  corrections_to_rules: true,
  // Agent runs at once per login. Both plans have usage windows shared with your own use.
  concurrency: { claude: 2, glm: 3 },
  // How long a run waits for a free slot before it parks itself in the paused queue.
  slot_wait_minutes: 5,
  // After a usage-limit hit, how long to wait before trying again, and how often.
  quota_backoff_minutes: 60,
  max_parks: 48,
};

export function resolveRole(config, role) {
  if (!ROLES.includes(role)) throw new Error(`unknown role "${role}"`);
  const override = config?.models?.[role] ?? {};
  const resolved = { ...ROLE_DEFAULTS[role], ...override };
  if (!PROVIDERS.includes(resolved.provider)) {
    throw new Error(`role ${role}: provider must be one of ${PROVIDERS.join(', ')}`);
  }
  resolved.max_turns = Number(resolved.max_turns);
  return resolved;
}

export function providerOf(config, role) {
  try { return resolveRole(config, role).provider; } catch { return null; }
}

export function resolvePolicy(config) {
  const p = { ...POLICY_DEFAULTS, ...(config?.policy ?? {}) };
  p.concurrency = { ...POLICY_DEFAULTS.concurrency, ...(config?.policy?.concurrency ?? {}) };
  p.reviewers = config?.humans?.reviewers ?? [];
  p.protected = new Set((config?.repos ?? []).filter((r) => r.protected).map((r) => r.name));
  return p;
}
