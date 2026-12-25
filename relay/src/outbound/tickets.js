// Every issue becomes a ticket, so each agent run has one record.
import { request, githubHeaders, jiraHeaders } from './http.js';

// Comments the relay posts carry a marker, so the comment webhook does not
// mistake them for a human's answer (the relay may post as the human's own account).
export const JIRA_MARK = '— agent fleet';
export const GITHUB_MARK = '<!-- fleet-relay -->';

const adfDoc = (text) => ({
  type: 'doc',
  version: 1,
  content: String(text).split('\n\n').map((p) => ({ type: 'paragraph', content: p ? [{ type: 'text', text: p }] : [] })),
});

const describe = (event) => [
  event.body,
  event.link ? `Link: ${event.link}` : '',
  `Reported via ${event.source} by ${event.author}. Fleet event ${event.id}.`,
].filter(Boolean).join('\n\n');

export async function createTicket({ config, event, fetch }) {
  const labels = ['fleet', 'fleet-created', `source-${event.source}`, `severity-${event.severity}`];
  if (config.ticketSystem === 'jira') {
    const { jira } = config;
    const fields = {
      project: { key: jira.projectKey },
      issuetype: { name: jira.issueType },
      summary: event.title,
      description: adfDoc(describe(event)),
      labels,
    };
    if (jira.assigneeAccountId) fields.assignee = { accountId: jira.assigneeAccountId };
    const res = await request(fetch, `${jira.baseUrl}/rest/api/3/issue`, { headers: jiraHeaders(jira), json: { fields } });
    return { system: 'jira', key: res.key, url: `${jira.baseUrl}/browse/${res.key}` };
  }
  const { github } = config;
  const res = await request(fetch, `https://api.github.com/repos/${github.controlRepo}/issues`, {
    headers: githubHeaders(github.token),
    json: { title: event.title, body: describe(event), labels },
  });
  return { system: 'github', repo: github.controlRepo, number: res.number, url: res.html_url };
}

export async function commentOnTicket({ config, ticket, text, fetch }) {
  if (ticket.system === 'jira') {
    const { jira } = config;
    await request(fetch, `${jira.baseUrl}/rest/api/3/issue/${ticket.key}/comment`, { headers: jiraHeaders(jira), json: { body: adfDoc(`${text}\n\n${JIRA_MARK}`) } });
    return;
  }
  await request(fetch, `https://api.github.com/repos/${ticket.repo}/issues/${ticket.number}/comments`, {
    headers: githubHeaders(config.github.token),
    json: { body: `${text}\n\n${GITHUB_MARK}` },
  });
}
