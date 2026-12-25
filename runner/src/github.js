// Minimal GitHub REST client on top of fetch.
export function github({ token, fetch = globalThis.fetch, api = 'https://api.github.com' }) {
  async function call(method, path, body) {
    const res = await fetch(`${api}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'agent-fleet-runner',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`GitHub ${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  }
  return {
    call,
    createIssue: (repo, data) => call('POST', `/repos/${repo}/issues`, data),
    getIssue: (repo, n) => call('GET', `/repos/${repo}/issues/${n}`),
    comment: (repo, n, body) => call('POST', `/repos/${repo}/issues/${n}/comments`, { body }),
    addLabels: (repo, n, labels) => call('POST', `/repos/${repo}/issues/${n}/labels`, { labels }),
    requestReviewers: (repo, n, reviewers) => call('POST', `/repos/${repo}/pulls/${n}/requested_reviewers`, { reviewers }),
    removeLabel: (repo, n, label) => call('DELETE', `/repos/${repo}/issues/${n}/labels/${encodeURIComponent(label)}`),
    closeIssue: (repo, n) => call('PATCH', `/repos/${repo}/issues/${n}`, { state: 'closed', state_reason: 'completed' }),
    listIssues: (repo, query) => call('GET', `/repos/${repo}/issues?${new URLSearchParams(query)}`),
    listRunningRuns: async (repo) => (await call('GET', `/repos/${repo}/actions/runs?status=in_progress&per_page=100`))?.workflow_runs ?? [],
    dispatch: (repo, event_type, client_payload) => call('POST', `/repos/${repo}/dispatches`, { event_type, client_payload }),
  };
}
