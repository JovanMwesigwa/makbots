/** Name everyone in the chat ("@all, what do you think?"). */
export const EVERYONE = ['all', 'everyone'];

/**
 * The members a message names with @ ("@koko, can you…"), in the order
 * they're named, each once. Names match whole and in any case; a longer
 * name wins over one it starts with ("@Ana Lee" is Ana Lee, not Ana).
 * "@all" (or "@everyone") names every member there, in the order given,
 * unless a member is called that.
 */
export function mentionsIn(
  text: string,
  members: readonly { id: string; name: string }[],
): string[] {
  const found: { id: string; at: number }[] = [];
  const byLength = [...members].sort((a, b) => b.name.length - a.name.length);
  const taken = new Set<number>();
  for (const member of byLength) {
    const name = member.name.trim();
    if (!name) continue;
    const pattern = new RegExp(`(^|[^\\w@])@${escape(name)}(?![\\w-])`, 'giu');
    for (const match of text.matchAll(pattern)) {
      const at = match.index + match[1].length;
      if (taken.has(at)) continue;
      taken.add(at);
      found.push({ id: member.id, at });
    }
  }
  const everyone = new RegExp(
    `(^|[^\\w@])@(?:${EVERYONE.join('|')})(?![\\w-])`,
    'giu',
  );
  for (const match of text.matchAll(everyone)) {
    const at = match.index + match[1].length;
    if (taken.has(at)) continue;
    taken.add(at);
    // Each a fraction further along, so they keep the members' order.
    members.forEach((member, index) =>
      found.push({ id: member.id, at: at + index / (members.length + 1) }),
    );
  }
  const ordered = found.sort((a, b) => a.at - b.at).map((f) => f.id);
  return [...new Set(ordered)];
}

/**
 * Who answers next in a team chat, after a user's message: those it named
 * (`asked`), in order, then whoever the replies since tag (a member's own
 * tags of itself aside), each answering once per time they're tagged. Tags
 * between agents stop after `limit`, so two can't keep tagging each other.
 * Null: everyone asked has answered.
 */
export function whoAnswersNext(
  asked: readonly string[],
  replies: readonly { by: string; text: string }[],
  members: readonly { id: string; name: string }[],
  limit: number,
): string | null {
  const queue = asked.filter((id) => members.some((m) => m.id === id));
  let tagged = 0;
  for (const reply of replies) {
    const at = queue.indexOf(reply.by);
    if (at !== -1) queue.splice(at, 1);
    for (const id of mentionsIn(reply.text, members)) {
      if (id === reply.by || queue.includes(id) || tagged >= limit) continue;
      queue.push(id);
      tagged++;
    }
  }
  return queue[0] ?? null;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
