// All configuration comes from environment variables. An adapter is enabled
// only when its secret is set, so a client turns on exactly the chats it uses.
const list = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export function loadConfig(env = process.env) {
  return {
    port: Number(env.FLEET_PORT ?? 8080),
    dataDir: env.FLEET_DATA_DIR ?? './data',
    relaySecret: env.FLEET_RELAY_SECRET ?? '',
    dedupeHours: Number(env.FLEET_DEDUPE_HOURS ?? 6),
    pendingDays: Number(env.FLEET_PENDING_DAYS ?? 14),
    ticketSystem: env.FLEET_TICKET_SYSTEM ?? 'github',
    github: {
      token: env.FLEET_GH_TOKEN ?? '',
      controlRepo: env.FLEET_CONTROL_REPO ?? '',
      webhookSecret: env.GITHUB_WEBHOOK_SECRET ?? '',
      triggerLabel: env.GITHUB_TRIGGER_LABEL ?? 'agent',
      appWebhookSecret: env.GITHUB_APP_WEBHOOK_SECRET ?? '',
    },
    jira: {
      baseUrl: (env.JIRA_BASE_URL ?? '').replace(/\/$/, ''),
      email: env.JIRA_EMAIL ?? '',
      apiToken: env.JIRA_API_TOKEN ?? '',
      projectKey: env.JIRA_PROJECT_KEY ?? '',
      issueType: env.JIRA_ISSUE_TYPE ?? 'Task',
      assigneeAccountId: env.JIRA_ASSIGNEE_ACCOUNT_ID ?? '',
      webhookSecret: env.JIRA_WEBHOOK_SECRET ?? '',
      triggerLabel: env.JIRA_TRIGGER_LABEL ?? 'agent',
    },
    slack: { signingSecret: env.SLACK_SIGNING_SECRET ?? '', botToken: env.SLACK_BOT_TOKEN ?? '', allowedUsers: list(env.SLACK_ALLOWED_USERS) },
    discord: { publicKey: env.DISCORD_PUBLIC_KEY ?? '', botToken: env.DISCORD_BOT_TOKEN ?? '', allowedUsers: list(env.DISCORD_ALLOWED_USERS) },
    telegram: {
      botToken: env.TELEGRAM_BOT_TOKEN ?? '',
      webhookSecret: env.TELEGRAM_WEBHOOK_SECRET ?? '',
      allowedChatIds: list(env.TELEGRAM_ALLOWED_CHAT_IDS),
    },
    email: {
      inboundToken: env.EMAIL_INBOUND_TOKEN ?? '',
      allowedSenders: list(env.EMAIL_ALLOWED_SENDERS).map((s) => s.toLowerCase()),
      resendApiKey: env.RESEND_API_KEY ?? '',
      from: env.EMAIL_FROM ?? '',
    },
    monitoring: { token: env.FLEET_MONITORING_TOKEN ?? '' },
  };
}

export function checkConfig(config) {
  const problems = [];
  if (!config.relaySecret) problems.push('FLEET_RELAY_SECRET is required (signs agent replies)');
  if (!config.github.token || !config.github.controlRepo) problems.push('FLEET_GH_TOKEN and FLEET_CONTROL_REPO are required (start triage)');
  if (!['jira', 'github'].includes(config.ticketSystem)) problems.push('FLEET_TICKET_SYSTEM must be jira or github');
  if (config.ticketSystem === 'jira' && !(config.jira.baseUrl && config.jira.email && config.jira.apiToken && config.jira.projectKey)) {
    problems.push('JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN and JIRA_PROJECT_KEY are required when FLEET_TICKET_SYSTEM=jira');
  }
  // Chats are open to everyone in the workspace, so they only start work for listed people.
  if (config.slack.signingSecret && config.slack.allowedUsers.length === 0) problems.push('SLACK_ALLOWED_USERS is required when Slack is on (Slack member IDs, e.g. U012ABC)');
  if (config.discord.publicKey && config.discord.allowedUsers.length === 0) problems.push('DISCORD_ALLOWED_USERS is required when Discord is on (Discord user IDs)');
  return problems;
}
