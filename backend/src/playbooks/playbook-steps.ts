/**
 * What happens after each of a playbook's reports: a list of steps, each an
 * app of the user's and what to do with it ("Gmail: email it to my
 * accountant"). Any app works, none is built in:
 * - an app that can message the user directly (their paired Telegram or
 *   Slack bot, registered as a notifier) with no instruction just gets the
 *   report, without the AI;
 * - every other step is done by the agent, with that app's tools, asked in
 *   one message after the report (and asking first, as always).
 */
export interface PlaybookStep {
  /** The app's key: an integration's ("gmail") or a notifier's ("telegram"). */
  app: string;
  /** What to do with it; empty: just send me the report there. */
  instruction: string;
}

/** An app a step can use: one the user has connected, or paired. */
export interface StepApp {
  key: string;
  name: string;
  /** It can send the user the report itself, so it needs no instruction. */
  direct: boolean;
  /** The agent has tools for it, so it can be told what to do with it. */
  tools: boolean;
}

/** An app a step could use: set up for the user (ready), or still to set up in Apps. */
export type StepAppChoice = StepApp & { ready: boolean };

export const MAX_STEPS = 5;

/** As stored: tidied, in order. */
export function stepsOf(value: unknown): PlaybookStep[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (s): s is PlaybookStep =>
        !!s &&
        typeof (s as PlaybookStep).app === 'string' &&
        typeof (s as PlaybookStep).instruction === 'string',
    )
    .map((s) => ({ app: s.app, instruction: s.instruction.trim() }));
}

/** The steps the report is just sent on, with no AI. */
export const directSteps = (steps: PlaybookStep[]) =>
  steps.filter((s) => !s.instruction);

/**
 * The message the agent gets, as from the user, for the steps it does:
 * e.g. "1. With Gmail: email it to my accountant." Null if it has none.
 */
export function agentRequest(
  steps: PlaybookStep[],
  nameOf: (app: string) => string,
  playbookName: string,
  report: string,
): string | null {
  const asked = steps.filter((s) => s.instruction);
  if (!asked.length) return null;
  const list = asked.map(
    (s, i) => `${i + 1}. With ${nameOf(s.app)}: ${s.instruction}`,
  );
  return [
    `After its report, the playbook “${playbookName}” asks you to:`,
    ...list,
    '',
    `The report: ${report}`,
  ].join('\n');
}
