import { createServer } from 'node:http';
import { loadConfig, checkConfig } from './config.js';
import { createRelay } from './relay.js';
import { Dedupe } from './dedupe.js';
import { Pending } from './pending.js';

const MAX_BODY_BYTES = 1_000_000;

const config = loadConfig();
const problems = checkConfig(config);
if (problems.length) {
  for (const p of problems) console.error(`config: ${p}`);
  process.exit(1);
}

const handle = createRelay({
  config,
  dedupe: new Dedupe({ dir: config.dataDir, hours: config.dedupeHours }),
  pending: new Pending({ dir: config.dataDir, days: config.pendingDays }),
});

createServer((req, res) => {
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_BODY_BYTES) req.destroy();
    else chunks.push(c);
  });
  req.on('end', async () => {
    const url = new URL(req.url, 'http://relay');
    const result = await handle({ method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, rawBody: Buffer.concat(chunks).toString('utf8') });
    res.writeHead(result.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(result.json));
  });
}).listen(config.port, () => console.log(`agent-fleet relay listening on :${config.port}`));
