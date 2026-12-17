import { toolsOf } from '../integrations/integration.js';
import { INTEGRATIONS } from '../integrations/registry.js';
import { HandoffTools } from './handoff.tools.js';
import { MemoryTools } from './memory.tools.js';
import { TaskTools } from './task.tools.js';

/**
 * Every agent has these. Each asks, and the user decides, except seeing,
 * pausing and resuming the user's own schedules, which they ask for in the
 * chat and can undo.
 */
const ALWAYS = [
  'find_integrations',
  'find_best_swap',
  'remember',
  'schedule_create',
  'schedule_list',
  'schedule_pause',
  'schedule_resume',
  'schedule_delete',
  'playbook_catalog',
  'playbook_start',
  'playbook_offer',
  'playbook_create',
  'playbook_update',
  'playbook_list',
  'playbook_pause',
  'playbook_resume',
];

/** The provider classes holding the built-in agent functions (integrations have their own modules). */
export const TOOL_PROVIDERS = [MemoryTools, HandoffTools, TaskTools];

/**
 * The functions an agent may call, and its tools it can't use yet. Apps'
 * functions (Google Calendar…) come only from what the user it's working
 * for has granted it, or may ask for (`granted`, GrantsService), whatever
 * its tool keys say. A key with none of them is listed as not connected, so
 * the agent says so instead of pretending.
 */
export function toolsFor(
  keys: readonly string[],
  granted: readonly string[] = [],
) {
  const names = new Set([...ALWAYS, ...granted]);
  const notConnected = keys.filter((key) => {
    const integration = INTEGRATIONS.find((i) => i.key === key);
    return (
      !integration || !toolsOf(integration).some((f) => granted.includes(f))
    );
  });
  return { names: [...names], notConnected };
}
