// The relay core, free of HTTP details so it can be tested directly.
//   POST /v1/intake/<adapter>  chat, ticket or monitoring webhook -> ticket + triage,
//                              an answer to an open question -> that role again,
//                              a human review on a fleet PR -> implementer again
//   POST /v1/reply             signed message from an agent run -> origin + ticket
//                              (with `await`, remembers the question until it is answered)
//   GET  /healthz
import { adapters } from './adapters/index.js';
import { createTicket } from './outbound/tickets.js';
import { startTriage, dispatchRole } from './outbound/dispatch.js';
import { reply } from './outbound/replies.js';
import { hmacHex, safeEqual } from './crypto.js';

const json = (status, body) => ({ status, json: body });

export function createRelay({ config, fetch = globalThis.fetch, dedupe, pending, log = console }) {
  async function intakeOne({ event, ticket: existing }) {
    const known = existing ?? dedupe.find(event.fingerprint);
    if (known && !existing) {
      await reply({ config, origin: { channel: 'monitoring' }, ticket: known, text: `Alert fired again: ${event.title}\n\n${event.body}`, fetch });
      return { event: event.id, ticket: known, deduped: true };
    }
    const ticket = known ?? (await createTicket({ config, event, fetch }));
    dedupe.remember(event.fingerprint, ticket);
    await startTriage({ config, event, ticket, fetch });
    if (!['jira', 'github', 'monitoring'].includes(event.origin.channel)) {
      const where = ticket.url ? ` (${ticket.url})` : '';
      await reply({ config, origin: event.origin, ticket: null, text: `Ticket ${ticket.key ?? `#${ticket.number}`}${where} created. Triage has started.`, fetch });
    }
    return { event: event.id, ticket };
  }

  async function answerOne(answer) {
    const q = pending.take(answer.key);
    if (!q) return null;
    const context = { repo: q.repo, issue_number: q.issue_number, answer: { text: answer.text.slice(0, 4000), author: answer.author, source: answer.source } };
    await dispatchRole({ config, role: q.role, context, fetch });
    await reply({ config, origin: q.origin, ticket: q.ticket, text: `Thanks. The ${q.role} is picking up ${q.repo}#${q.issue_number} again.`, fetch });
    return { resumed: q.role, repo: q.repo, issue: q.issue_number };
  }

  async function intake(name, req) {
    const adapter = adapters[name];
    if (!adapter || !adapter.enabled(config)) return json(404, { error: 'unknown or disabled adapter' });
    if (!adapter.verify({ ...req, config })) return json(401, { error: 'bad signature' });
    let body;
    try { body = JSON.parse(req.rawBody); } catch { return json(400, { error: 'body must be JSON' }); }
    const parsed = adapter.parse({ body, headers: req.headers, config });
    if (parsed.ignore) return parsed.respond ?? json(200, { ignored: parsed.ignore });
    if (parsed.answer) {
      const resumed = await answerOne(parsed.answer);
      if (resumed) {
        log.info?.(`intake ${name}: ${JSON.stringify(resumed)}`);
        return parsed.respond ?? json(202, resumed);
      }
      if (parsed.ignoreIfNoQuestion) return json(200, { ignored: parsed.ignoreIfNoQuestion });
    }
    if (parsed.dispatch) {
      await dispatchRole({ config, ...parsed.dispatch, fetch });
      log.info?.(`intake ${name}: dispatched ${parsed.dispatch.role} for ${parsed.dispatch.context.repo}`);
      return json(202, { dispatched: parsed.dispatch.role });
    }
    const events = parsed.events ?? (parsed.event ? [parsed.event] : []);
    const results = [];
    for (const event of events) results.push(await intakeOne({ event, ticket: parsed.ticket }));
    log.info?.(`intake ${name}: ${JSON.stringify(results)}`);
    return parsed.respond ?? json(202, { accepted: results });
  }

  async function agentReply(req) {
    if (!safeEqual(req.headers['x-fleet-signature'], `sha256=${hmacHex(config.relaySecret, req.rawBody)}`)) return json(401, { error: 'bad signature' });
    const { origin, ticket, text, await: wait } = JSON.parse(req.rawBody);
    if (!origin?.channel || !text) return json(400, { error: 'origin and text are required' });
    const errors = await reply({ config, origin, ticket, text, fetch });
    if (wait?.role && wait.repo && wait.issue_number) {
      pending.add({ role: wait.role, repo: wait.repo, issue_number: wait.issue_number, origin, ticket });
    }
    return errors.length ? json(502, { errors }) : json(200, { sent: true });
  }

  return async function handle(req) {
    try {
      if (req.method === 'GET' && req.path === '/healthz') return json(200, { ok: true, adapters: Object.values(adapters).filter((a) => a.enabled(config)).map((a) => a.name) });
      const m = req.path.match(/^\/v1\/intake\/([a-z]+)$/);
      if (req.method === 'POST' && m) return await intake(m[1], req);
      if (req.method === 'POST' && req.path === '/v1/reply') return await agentReply(req);
      return json(404, { error: 'not found' });
    } catch (err) {
      log.error?.(err);
      return json(500, { error: err.message });
    }
  };
}
