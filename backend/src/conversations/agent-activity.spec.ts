import { MessageStatus } from '../generated/prisma/enums.js';
import { activityOf, previewOf, workingOn } from './agent-activity.js';

const at = new Date('2026-12-03T10:00:00Z');
const reply = (status: MessageStatus, parts: unknown[] = []) => ({
  id: 'r1',
  status,
  parts,
  createdAt: at,
  error: null,
});

describe('agent activity', () => {
  it('puts what waits for the user first, then work, then the last reply', () => {
    const latest = {
      conversationId: 'c1',
      reply: reply(MessageStatus.DONE, [
        { type: 'text', text: 'All **done**.' },
      ]),
    };
    const pending = {
      title: 'Add to your calendar',
      conversationId: 'c2',
      createdAt: at,
    };
    const writing = {
      conversationId: 'c3',
      reply: reply(MessageStatus.STREAMING),
    };

    expect(activityOf('a', latest, pending, writing, 0)).toMatchObject({
      status: 'needs-you',
      detail: 'Add to your calendar',
      conversationId: 'c2',
    });
    expect(activityOf('a', latest, null, writing, 0)).toMatchObject({
      status: 'working',
      detail: 'Thinking',
      since: at.toISOString(),
      conversationId: 'c3',
    });
    expect(activityOf('a', latest, null, null, 1)).toMatchObject({
      status: 'done',
      detail: 'All done.',
      unread: 1,
    });
    // Answered, and the run is doing it (a payment going through): still working.
    expect(
      activityOf(
        'a',
        {
          conversationId: 'c1',
          reply: { ...reply(MessageStatus.DONE), acting: true },
        },
        null,
        null,
        0,
      ),
    ).toMatchObject({
      status: 'working',
      detail: 'Working on what you approved',
      conversationId: 'c1',
    });
    expect(activityOf('a', null, null, null, 0)).toMatchObject({
      status: 'ready',
      detail: null,
    });
    expect(
      activityOf(
        'a',
        { conversationId: 'c1', reply: reply(MessageStatus.FAILED) },
        null,
        null,
        0,
      ),
    ).toMatchObject({ status: 'ready', detail: "Couldn't finish a reply" });
    expect(
      activityOf(
        'a',
        { conversationId: 'c1', reply: reply(MessageStatus.STOPPED) },
        null,
        null,
        0,
      ),
    ).toMatchObject({ status: 'ready', detail: 'Stopped' });
  });

  it('says what a reply being written is doing', () => {
    expect(workingOn([])).toEqual({ tool: null, detail: 'Thinking' });
    expect(workingOn([{ type: 'text', text: 'Hi' }])).toEqual({
      tool: null,
      detail: 'Writing',
    });
    expect(
      workingOn([
        { type: 'text', text: 'Let me look.' },
        { type: 'tool-calendar_list_events', state: 'input-available' },
      ]),
    ).toEqual({ tool: 'calendar_list_events', detail: 'Using a tool' });
    expect(
      workingOn([
        { type: 'tool-calendar_list_events', state: 'output-available' },
      ]),
    ).toEqual({ tool: null, detail: 'Thinking' });
  });

  it('previews a reply as one line of plain words', () => {
    expect(
      previewOf([
        { type: 'text', text: '# Hi\n\n- **one** [link](https://x.y)' },
      ]),
    ).toBe('Hi - one link');
    expect(previewOf([{ type: 'text', text: 'x'.repeat(300) }])).toHaveLength(
      140,
    );
    expect(previewOf([])).toBeNull();
  });
});
