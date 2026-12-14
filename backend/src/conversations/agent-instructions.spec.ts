import { describeNow, instructionsFor, nameOf } from './agent-instructions.js';

const agent = {
  name: 'mak',
  role: 'Chief of staff',
  instructions: 'Every Monday at 08:00 write the brief.',
  memory: '',
  organisation: { name: 'Default', about: null },
};
const now = new Date('2026-12-02T23:30:00Z');

describe('instructionsFor', () => {
  it("tells the agent the user's date and time, and that it's a live chat", () => {
    const text = instructionsFor(agent, {
      userName: 'Jo',
      timeZone: 'Asia/Tokyo',
      now,
    });
    expect(text).toContain('Thursday, 3 December 2026 at 08:30 (Asia/Tokyo)');
    expect(text).toContain("You're in a live chat with Jo.");
    expect(text).toContain("don't start one in this chat unless Jo asks");
    expect(text).toContain('Every Monday at 08:00 write the brief.');
  });
  it('has the agent look apps up instead of listing them', () => {
    const text = instructionsFor(agent, {
      userName: 'Jo',
      now,
      tools: { available: ['find_integrations'], notConnected: [] },
    });
    expect(text).toContain(
      "Before saying you can't do something, or that a network, token or app isn't supported, call find_integrations",
    );
  });
});

describe('describeNow', () => {
  it('falls back to UTC for an unknown time zone', () => {
    expect(describeNow(now, 'Mars/Olympus')).toBe(
      'Wednesday, 2 December 2026 at 23:30 (UTC)',
    );
  });
});

describe('nameOf', () => {
  it("uses the name, else the email's local part", () => {
    expect(nameOf({ name: ' Jo ', email: 'x@y.z' })).toBe('Jo');
    expect(nameOf({ name: null, email: 'jovan@example.com' })).toBe('jovan');
  });

  it('says what the chat\'s "/" shortcuts mean', () => {
    const text = instructionsFor(agent, { userName: 'Jo' });
    expect(text).toContain('starts with "/" is a shortcut');
    expect(text).toContain(
      '- /deposit [network] [token]: show the deposit card',
    );
    expect(text).toContain('/limit <amount> <token> to <token> at <price>');
  });
});
