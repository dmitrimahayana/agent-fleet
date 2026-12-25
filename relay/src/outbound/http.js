export async function request(fetchImpl, url, { method = 'POST', headers = {}, json } = {}) {
  const res = await fetchImpl(url, {
    method,
    headers: { 'content-type': 'application/json', 'user-agent': 'agent-fleet-relay', ...headers },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} failed: ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

export const githubHeaders = (token) => ({ authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' });
export const jiraHeaders = (jira) => ({ authorization: `Basic ${Buffer.from(`${jira.email}:${jira.apiToken}`).toString('base64')}` });
