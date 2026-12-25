// Grafana alerting webhook contact point. Configure the contact point with
// an Authorization header: "Bearer <FLEET_MONITORING_TOKEN>".
// One event per firing alert; resolved alerts are ignored.
import { safeEqual } from '../crypto.js';
import { makeEvent } from '../event.js';

const SEVERITY = { critical: 'critical', high: 'high', warning: 'normal', info: 'low' };

export default {
  name: 'grafana',
  enabled: (config) => Boolean(config.monitoring.token),

  verify({ headers, config }) {
    return safeEqual(headers.authorization, `Bearer ${config.monitoring.token}`);
  },

  parse({ body }) {
    const firing = (body.alerts ?? []).filter((a) => a.status === 'firing');
    if (firing.length === 0) return { ignore: 'no firing alerts' };
    return {
      events: firing.map((a) => {
        const name = a.labels?.alertname ?? body.title ?? 'Grafana alert';
        const summary = a.annotations?.summary ?? a.annotations?.description ?? '';
        const labels = Object.entries(a.labels ?? {}).map(([k, v]) => `${k}=${v}`).join(', ');
        return makeEvent({
          source: 'monitoring',
          title: `[Grafana] ${name}${summary ? `: ${summary}` : ''}`,
          body: [summary, a.annotations?.description, `Labels: ${labels}`, a.generatorURL].filter(Boolean).join('\n\n'),
          author: 'grafana',
          severity: SEVERITY[a.labels?.severity] ?? 'high',
          fingerprint: a.fingerprint ?? name,
          link: a.generatorURL ?? null,
          origin: { channel: 'monitoring', tool: 'grafana' },
        });
      }),
    };
  },
};
