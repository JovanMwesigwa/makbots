import { MessageRole, MessageStatus } from '../generated/prisma/enums.js';
import {
  fitHistory,
  titleFrom,
  withoutTextAfterAsking,
  type StoredMessage,
} from './chat-history.js';

const message = (
  role: MessageRole,
  tokenEstimate: number,
  id = `${role}-${tokenEstimate}`,
): StoredMessage => ({
  id,
  role,
  parts: [],
  metadata: null,
  tokenEstimate,
  status: MessageStatus.DONE,
  error: null,
  createdAt: new Date(0),
});

describe('fitHistory', () => {
  const { USER, ASSISTANT } = MessageRole;

  it('keeps the newest messages that fit, oldest first', () => {
    const newestFirst = [
      message(ASSISTANT, 10, 'a2'),
      message(USER, 10, 'u2'),
      message(ASSISTANT, 10, 'a1'),
      message(USER, 10, 'u1'),
    ];
    expect(fitHistory(newestFirst, 100).map((m) => m.id)).toEqual([
      'u1',
      'a1',
      'u2',
      'a2',
    ]);
    expect(fitHistory(newestFirst, 20).map((m) => m.id)).toEqual(['u2', 'a2']);
  });

  it('starts at a user message when the budget cuts a turn in half', () => {
    const newestFirst = [
      message(ASSISTANT, 10, 'a2'),
      message(USER, 10, 'u2'),
      message(ASSISTANT, 10, 'a1'),
      message(USER, 10, 'u1'),
    ];
    expect(fitHistory(newestFirst, 30).map((m) => m.id)).toEqual(['u2', 'a2']);
  });

  it('sends no history when not even one turn fits', () => {
    expect(fitHistory([message(ASSISTANT, 50), message(USER, 50)], 60)).toEqual(
      [],
    );
  });
});

describe('titleFrom', () => {
  it('uses the first line', () => {
    expect(titleFrom('  Draft the launch post\nfor Friday')).toBe(
      'Draft the launch post',
    );
  });

  it('cuts long text at a word', () => {
    const title = titleFrom('word '.repeat(40));
    expect(title.length).toBeLessThanOrEqual(81);
    expect(title).toMatch(/word…$/);
  });
});

describe('withoutTextAfterAsking', () => {
  const text = (t: string) => ({ type: 'text', text: t });
  const tool = (status: string) => ({
    type: 'tool-request_access',
    state: 'output-available',
    output: { approvalId: 'a1', status },
  });

  it('drops what the agent wrote under a card waiting for approval', () => {
    expect(
      withoutTextAfterAsking([
        text('Let me check.'),
        tool('pending'),
        text("Once you approve it, I'll check your balance right away!"),
        tool('pending'),
      ]),
    ).toEqual([text('Let me check.'), tool('pending'), tool('pending')]);
  });

  it('keeps it when nothing is waiting (done straight away, or no card)', () => {
    const parts = [tool('approved'), text('Done: saved.')];
    expect(withoutTextAfterAsking(parts)).toBe(parts);
    const plain = [text('Hi.')];
    expect(withoutTextAfterAsking(plain)).toBe(plain);
  });
});
