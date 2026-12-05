import { chunks, plainText } from './telegram-text.js';

describe('telegram text', () => {
  it('drops markdown marks and keeps links readable', () => {
    expect(
      plainText(
        '## Today\n\n**3 meetings**, see [the calendar](https://cal.example/x).\n- `standup` at 9\n* lunch',
      ),
    ).toBe(
      'Today\n\n3 meetings, see the calendar (https://cal.example/x).\n• standup at 9\n• lunch',
    );
  });

  it('splits long text at paragraphs, under the limit', () => {
    const para = 'word '.repeat(30).trim();
    const parts = chunks([para, para, para].join('\n\n'), 200);
    expect(parts).toEqual([para, para, para]);
    expect(chunks('short', 200)).toEqual(['short']);
    expect(chunks('x'.repeat(250), 100).map((p) => p.length)).toEqual([
      100, 100, 50,
    ]);
  });
});
