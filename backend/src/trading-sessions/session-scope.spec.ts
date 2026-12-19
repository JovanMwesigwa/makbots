import { ROLE_BRIEFS } from './session-book.js';
import { sessionNote, sessionTools } from './session-scope.js';

const SESSION = {
  mode: 'paper',
  budgetUsd: '500',
  endsAt: new Date('2026-12-20T06:00:00Z'),
  rules: {
    markets: ['BTC', 'ETH'],
    maxLeverage: 3,
    stopLossPercent: 15,
    maxOpenPositions: 2,
    maxTradePercent: 30,
    maxDrawdownPercent: 20,
  },
  roles: { k: 'analyst', b: 'risk', t: 'trader' },
  briefs: { t: 'Only trade with the trend; say why.' },
};
const MEMBERS = [
  { id: 'k', name: 'koko' },
  { id: 'b', name: 'boki' },
  { id: 't', name: 'tiko' },
  { id: 'm', name: 'mak' },
];

describe('session scope', () => {
  it("gives each agent its own job and every teammate's, in the user's words where given", () => {
    const note = sessionNote(SESSION, 't', MEMBERS);
    expect(note).toContain(
      "You're the trader. Your job, as the user put it: Only trade with the trend; say why.",
    );
    expect(note).toContain('propose it with session_propose_trade');
    expect(note).toContain(
      '- @tiko, trader (you): Only trade with the trend; say why.',
    );
    // A teammate with no words of the user's: its role's own description.
    expect(note).toContain(`- @boki, risk manager: ${ROLE_BRIEFS.risk}`);
    expect(note).toContain(`- @koko, analyst: ${ROLE_BRIEFS.analyst}`);
    // The user may steer it.
    expect(note).toContain(
      'if the user writes in the chat, their message comes first',
    );
    // Sitting out: not in the crew.
    expect(note).not.toContain('@mak,');

    const risk = sessionNote(SESSION, 'b', MEMBERS);
    expect(risk).toContain(`Your job, as the user put it: ${ROLE_BRIEFS.risk}`);
    expect(risk).toContain('- @tiko, trader: Only trade with the trend');

    expect(sessionNote(SESSION, 'm', MEMBERS)).toContain(
      'You have no role in it',
    );
  });

  it('has traders propose when the crew has a risk manager, and open themselves when not', () => {
    expect(sessionTools([], 'trader', true)).toContain('session_propose_trade');
    expect(sessionTools([], 'trader', true)).not.toContain(
      'session_open_position',
    );
    expect(sessionTools([], 'trader', false)).toContain(
      'session_open_position',
    );
    expect(sessionTools([], 'trader', false)).not.toContain(
      'session_propose_trade',
    );
    expect(sessionTools([], 'risk', true)).toContain('session_review_trade');
    expect(sessionTools([], 'analyst', true)).toEqual([
      'session_status',
      'session_scan',
      'session_candles',
      'session_watch',
    ]);
  });
});
