import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROLES } from './roles.js';

// The prompt is the shared rules, the role prompt, any client addendum, then the context.
export function buildPrompt({ engineDir, role, context, addendum = '' }) {
  if (!ROLES.includes(role)) throw new Error(`unknown role "${role}"`);
  const shared = readFileSync(join(engineDir, 'roles', '_shared.md'), 'utf8');
  const rolePrompt = readFileSync(join(engineDir, 'roles', `${role}.md`), 'utf8');
  const parts = [shared.trim(), rolePrompt.trim()];
  if (addendum.trim()) parts.push(`# Client notes for this role\n\n${addendum.trim()}`);
  parts.push(`# FLEET_CONTEXT\n\n\`\`\`json\n${JSON.stringify(context, null, 2)}\n\`\`\``);
  return parts.join('\n\n---\n\n') + '\n';
}
