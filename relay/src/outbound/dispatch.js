// Starts agent runs in the client's control repo.
import { request, githubHeaders } from './http.js';

export async function startTriage({ config, event, ticket, fetch }) {
  await request(fetch, `https://api.github.com/repos/${config.github.controlRepo}/dispatches`, {
    headers: githubHeaders(config.github.token),
    json: { event_type: 'fleet-intake', client_payload: { event, ticket } },
  });
}

// Restarts one role (an answered question, or a human's review on a fleet PR).
export async function dispatchRole({ config, role, context, fetch }) {
  await request(fetch, `https://api.github.com/repos/${config.github.controlRepo}/dispatches`, {
    headers: githubHeaders(config.github.token),
    json: { event_type: 'fleet-role', client_payload: { role, context } },
  });
}
