import type { RecentTask } from './agent-tasks.js';
import { slashCommandsSection } from './slash-commands.js';

/** Who the agent is talking to, and when. */
export interface ChatContext {
  userName: string;
  /** The other agents of the organisation, and what each may do on the user's apps. */
  teammates?: { name: string; role: string; can: string[] }[];
  /**
   * A team chat (the user with several agents): its name, its members and
   * its lead, who answers what names no one.
   */
  group?: {
    name: string;
    members: { name: string; role: string }[];
    lead: string;
  };
  /** Writing a task a teammate handed over (their name). */
  handedBy?: string;
  /** Tasks it gave teammates or took from them lately, for this user (AgentTasks). */
  tasks?: RecentTask[];
  /** The user lets it act without asking (routine actions; sensitive ones still ask). */
  alwaysAllow?: boolean;
  /** IANA time zone of the user's browser; UTC when unknown or invalid. */
  timeZone?: string;
  now?: Date;
  /**
   * The tools the agent may call now, the ones it has that aren't connected
   * yet, and the access it could ask for on the user's connected apps.
   */
  tools?: {
    available: string[];
    notConnected: string[];
    requestable?: {
      integration: string;
      name: string;
      missing: { key: string; label: string }[];
    }[];
    /** Apps the user hasn't connected, that the agent can ask them to connect from the chat. */
    connectable?: {
      integration: string;
      name: string;
      permissions: { key: string; label: string }[];
    }[];
  };
}

/** "Wednesday, 2 December 2026 at 23:41 (Europe/London)", in the user's time zone. */
export function describeNow(now: Date, timeZone = 'UTC'): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(now);
  try {
    return `${format(timeZone)} (${timeZone})`;
  } catch {
    return `${format('UTC')} (UTC)`;
  }
}

/**
 * The agent's system prompt: who it is, its organisation, its instructions
 * and memory, and the chat it's in. Agents' instructions describe routines
 * ("every Monday at 08:00 write the brief"); without the date and a word on
 * the chat, models play a routine out in reply to "hi".
 */
export function instructionsFor(
  agent: {
    name: string;
    role: string;
    instructions: string;
    memory: string;
    organisation: { name: string; about: string | null };
  },
  chat: ChatContext,
): string {
  const { userName } = chat;
  const sections = [
    `You are ${agent.name}, an AI agent working for ${agent.organisation.name} as: ${agent.role}.`,
    agent.organisation.about?.trim() &&
      `About ${agent.organisation.name}:\n${agent.organisation.about.trim()}`,
    agent.instructions.trim() &&
      `Your instructions:\n${agent.instructions.trim()}`,
    agent.memory.trim() &&
      `What you remember from earlier work:\n${agent.memory.trim()}`,
    [
      `Right now it's ${describeNow(chat.now ?? new Date(), chat.timeZone)}.`,
      `You're in a live chat with ${userName}. Reply to what they actually said, as a colleague would: a greeting gets a short, friendly reply.`,
      `Your routines (briefs, scheduled checks, reports) run on their own schedule: don't start one in this chat unless ${userName} asks for it.`,
      `Never invent numbers or facts you don't have; say what you'd need.`,
    ].join(' '),
    groupSection(agent.name, chat),
    teamSection(chat),
    tasksSection(agent.name, chat),
    toolsSection(chat.tools, chat.alwaysAllow),
    slashCommandsSection(),
    'Reply in Markdown. Be concise and concrete.',
  ];
  return sections.filter(Boolean).join('\n\n');
}

/** In a team chat: who's in it, and that the agent answers for itself only. */
function groupSection(name: string, chat: ChatContext): string | null {
  const group = chat.group;
  if (!group) return null;
  const others = group.members.filter((m) => m.name !== name);
  const who = others.map((m) => `${m.name} (${m.role})`).join(', ');
  return [
    `This is "${group.name}", a group chat between ${chat.userName} and ${others.length ? `you and ${who}` : 'you'}.`,
    `Everything in it is shared: what anyone said and what their tools found, you know too, and use it rather than asking again or fetching it twice.`,
    `${chat.userName} names who they're talking to with @ (like @${others[0]?.name ?? name}); @all names everyone; a message that names no one goes to ${group.lead}, the team lead. Each one named answers in turn.`,
    others.length
      ? `You can tag teammates the same way: @${others[0].name} (or @all) in your reply brings them in to answer after you, with everything said here. Tag someone only when you need them to do or answer something, say what in the same sentence, and write a name without @ when you're only mentioning them.`
      : '',
    `You're answering now: speak for yourself, in your own role, briefly. Don't repeat what a teammate already said here, and don't answer for them.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** The name to call the user by: their name, else their email's local part. */
export function nameOf(user: { name: string | null; email: string }): string {
  return user.name?.trim() || user.email.split('@')[0];
}

/** What the agent can use, and what it can't yet (so it says so instead of pretending). */
/** Who the agent can hand a task to, and when it's been handed one. */
function teamSection(chat: ChatContext): string | null {
  const lines: string[] = [];
  if (chat.handedBy)
    lines.push(
      `${chat.handedBy} brought you into their chat with ${chat.userName} to do one task (you'll be told what). Do it with your own tools, then say briefly what you did. ${chat.handedBy} carries on with ${chat.userName} after you. Don't hand it back to ${chat.handedBy}: if you can't do it, say what's stopping you.`,
    );
  const can = chat.tools?.available.includes('hand_off')
    ? (chat.teammates ?? [])
    : [];
  if (can.length) {
    const who = can
      .map(
        (t) =>
          `${t.name} (${t.role})${t.can.length ? `: can ${t.can.join('; ')}` : ''}`,
      )
      .join('. ');
    lines.push(
      `Your teammates: ${who}. If a request needs access you don't have, just call the tool (or request_access): ${chat.userName} is offered both, giving you access or handing the task to a teammate who has it, and you'll be told which. When a task is clearly a teammate's job, hand it to them yourself with hand_off (the task, and the details they need) and end with one short sentence saying who's taking over. Never hand over in a reply where you've asked ${chat.userName} to approve something: wait for their answer first.`,
    );
  }
  return lines.length ? lines.join(' ') : null;
}

/**
 * The tasks it handed teammates or was handed lately, for this user: so
 * "did you send that email Boki asked for?" gets a real answer in any chat.
 */
function tasksSection(me: string, chat: ChatContext): string | null {
  if (!chat.tasks?.length) return null;
  const lines = chat.tasks.map((t) => {
    const who =
      t.direction === 'took' ? `${t.from} handed you` : `you handed ${t.to}`;
    const where = t.chatOf === me ? 'your chat' : `${t.chatOf}'s chat`;
    const actions = t.actions.length
      ? ` Asked ${chat.userName}: ${t.actions.map((a) => `"${a.title}" (${a.status})`).join(', ')}.`
      : '';
    const outcome = t.outcome ? ` Last said: "${t.outcome}"` : '';
    return `- [${shortId(t.id)}] ${describeWhen(t.createdAt, chat.timeZone)}, in ${where}, ${who}: "${t.task}" (${t.status}).${actions}${outcome}`;
  });
  const tool = chat.tools?.available.includes('task_details')
    ? ' For what was said and done in full, call task_details with its id.'
    : '';
  return [
    `Tasks handed between you and your teammates for ${chat.userName} lately, newest first. You only know these from the handover, not the other chats: answer from them when asked, and don't claim more.${tool}`,
    ...lines,
  ].join('\n');
}

/** The id an agent quotes back (task_details takes it). */
export function shortId(id: string): string {
  return id.slice(0, 8);
}

/** "Wed 2 Dec, 23:41", in the user's time zone. */
function describeWhen(at: Date, timeZone = 'UTC'): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(at);
  try {
    return format(timeZone);
  } catch {
    return format('UTC');
  }
}

function toolsSection(
  tools: ChatContext['tools'],
  alwaysAllow = false,
): string | null {
  if (!tools) return null;
  const lines: string[] = [];
  if (tools.available.length) {
    lines.push(
      'Use your tools to look things up rather than guessing; say where figures came from.',
    );
  }
  if (alwaysAllow) {
    lines.push(
      'The user lets you act without asking them first: everyday actions (sending an email, adding, moving or deleting calendar events, saving to your memory) are done the moment you call them, and the tool answers "approved" with what was done, or with the error if it failed. So check the details before you call, then say plainly what you did. If a call needs access you don\'t have and a teammate has it, it goes straight to them: the tool answers "approved" with handedOff, so end with one short sentence saying who\'s taking over. Anything sensitive, like payments, transfers or access to apps, and anything the user has to pick (times to offer, apps to connect) still asks them: those answer "pending".',
    );
  } else if (tools.available.includes('remember')) {
    lines.push(
      "Saving to your memory needs the user's approval: the remember tool only asks. The user sees a card to approve it, so stop there and write nothing after the call; don't say it's saved until you hear it was approved.",
    );
  }
  if (tools.available.includes('find_integrations')) {
    lines.push(
      `There may be apps for a request beyond the functions you see: the user's other wallets, dapps and accounts, connected or not, and new ones added any time. Before saying you can't do something, or that a network, token or app isn't supported, call find_integrations (with words like "solana" or "send email", or a category) and use what it finds: call its functions, or ask for what you lack. When it finds nothing that fits, say so. A user may have several wallets, each with its own address and networks: use the one that covers what they ask about. Use a dapp only on a network it runs on; if none does, name the networks where it would work.`,
    );
  }
  if (tools.available.includes('find_best_swap')) {
    lines.push(
      `Get the user the best deal when moving money. Before any swap, call find_best_swap and swap with the best app that can make it (its swap function), telling the user which one and why, e.g. how much more they get than elsewhere. Before a bridge, quote it on every bridge you have that can make it from that wallet (e.g. Privy Bridge and Relay) and use the one where the most arrives. Look for the most direct route to what the user wants: a bridge may move the coin they already hold, or deliver another one, without a swap first; fewer steps mean fewer fees and fewer things to fail. When a step fails or can't be made, say why in plain words and offer the best other route you can find (another app, another coin, bridging directly), instead of only reporting the failure.`,
    );
  }
  if (tools.available.includes('playbook_offer')) {
    lines.push(
      `When the user asks for a playbook in their own words ("Make me a playbook: …"), read playbook_catalog. If a ready-made one fits, offer it filled in from what they said with playbook_offer (they add it with a tap); if none does, build one of their own with playbook_create, after saying in one sentence what it will do. Ask, in one line, only for what you can't fill in sensibly.`,
    );
  }
  if (
    tools.available.includes('playbook_offer') &&
    tools.available.some(
      (t) => t.startsWith('hyperliquid_') || t.startsWith('prediction_'),
    )
  ) {
    lines.push(
      `After you place a trade or bet, start a paper one, or share trade ideas or odds the user liked, and it could repeat on its own (the same market, topic or kind of setup), offer to make it a trading playbook with playbook_offer, filled in from what just happened: code watches for its trigger and you decide when it fires. Once per idea in a chat, and never again after the user turns one down.`,
    );
  }
  if (tools.requestable?.length && tools.available.includes('request_access')) {
    lines.push(
      `You don't have every permission on the user's connected apps. If a request needs one you lack, ask for it with request_access (saying why), or just call the function: without access, the call asks the user for it. Either way it answers "pending": the user sees a card to approve it, so stop there and write nothing after the call. Once you're told it was approved, call the function again and carry on. Access can change at any time, so never say an app isn't connected because a call needs access. Never claim you did something you lack the access for.`,
    );
  }
  if (
    tools.connectable?.length &&
    tools.available.includes('request_connect')
  ) {
    lines.push(
      `If a request needs an app the user hasn't connected, call request_connect with the app, the permissions you need and why: the user gets a card in this chat to connect it right there. Never answer from an earlier result instead. It answers "pending": the card speaks for itself, so stop there and write nothing after the call. Once you're told it was approved (connected), carry on with the request. If they turn it down, don't ask again.`,
    );
  }
  if (tools.notConnected.length) {
    lines.push(
      tools.available.includes('request_connect')
        ? `These tools of yours aren't connected yet: ${tools.notConnected.join(', ')}. If a request needs one, ask for it with request_connect (or just call the function: it asks the user for what's missing).`
        : `These tools of yours aren't connected yet, so you can't use them: ${tools.notConnected.join(', ')}. If a request needs one, say so plainly (the user connects apps, and gives you access to them, on the Apps page).`,
    );
  }
  if (
    tools.available.includes('request_access') ||
    tools.available.includes('request_connect')
  ) {
    lines.push(
      `Don't tell the user to go and connect an app, give you access or set up an account (e.g. "connect Limitless in Apps"): ask them here. Call the function that needs it, or request_connect / request_access: what's missing comes back as a card for them to connect, approve or set up right in the chat, answered "pending". Then stop and write nothing after the call; once you're told they did it, call the function again and carry on.`,
    );
  }
  return lines.length ? lines.join(' ') : null;
}

/**
 * A teammate's reply in the chat, as the agent's history shows it: a note
 * from outside its own turns (so it neither takes it for its own nor
 * copies the mark into what it writes).
 */
export function teammateNote(
  name: string,
  said: string,
  found: string[] = [],
): string {
  const note = `[${name}, your teammate, replied in this chat (not you):]\n${said}`;
  return found.length
    ? `${note}\n\n[What ${name}'s tools returned for it, for you to use too:]\n${found.join('\n')}`
    : note;
}

/**
 * The note a teammate's reply starts from: the task handed over, and the
 * details it was given. Sent to the model as the user's turn (not saved or
 * shown).
 */
export function handoffNote(
  from: string,
  userName: string,
  handoff: { task: string; details: string[] },
): string {
  return [
    `[Handoff, not from ${userName}: ${from} passed you this task from the chat above.]`,
    `Task: ${handoff.task}`,
    ...(handoff.details.length
      ? ['Details:', ...handoff.details.map((d) => `- ${d}`)]
      : []),
    `Do it now with your tools, then tell ${userName} in a sentence or two what you did. Don't hand it back to ${from}.`,
  ].join('\n');
}

/**
 * The note the agent's follow-up starts from: what became of the actions it
 * asked the user to approve. Sent to the model as the user's turn (it isn't
 * saved or shown).
 */
export function followUpNote(
  approvals: {
    title: string;
    detail: string;
    status: string;
    reason: string | null;
    error: string | null;
  }[],
): string {
  const lines = approvals.map((a) => {
    const what = `"${a.title}: ${a.detail}"`;
    switch (a.status) {
      case 'APPROVED':
        return a.error
          ? `${what} was approved, but failed: ${a.error}`
          : `${what} was approved and done.`;
      case 'DENIED':
        return `${what} was turned down${a.reason ? `: "${a.reason}"` : '.'}`;
      default:
        return `${what} got no answer in time and wasn't done.`;
    }
  });
  return [
    '[Update, not from the user: the outcome of what you asked them to approve.]',
    ...lines.map((l) => `- ${l}`),
    "Acknowledge it in a sentence or two and carry on with anything left from their request. Don't ask for the same thing again.",
  ].join('\n');
}
