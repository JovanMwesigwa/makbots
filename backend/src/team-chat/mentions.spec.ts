import { mentionsIn, whoAnswersNext } from './mentions.js';

const team = [
  { id: 'mak', name: 'mak' },
  { id: 'koko', name: 'koko' },
  { id: 'ana', name: 'Ana' },
  { id: 'ana-lee', name: 'Ana Lee' },
];

describe('mentionsIn', () => {
  it('finds who a message names, in order, once each', () => {
    expect(
      mentionsIn('@Koko and @mak: can you two sync? @koko first.', team),
    ).toEqual(['koko', 'mak']);
  });

  it('matches whole names only, and the longest one', () => {
    expect(mentionsIn('ping @makbots and mail@koko.com', team)).toEqual([]);
    expect(mentionsIn('@Ana Lee, then @Ana.', team)).toEqual([
      'ana-lee',
      'ana',
    ]);
  });

  it('names no one without an @', () => {
    expect(mentionsIn('koko, are you there?', team)).toEqual([]);
  });

  it("names everyone with @all or @everyone, in the members' order", () => {
    expect(mentionsIn('@all what do you think?', team)).toEqual([
      'mak',
      'koko',
      'ana',
      'ana-lee',
    ]);
    // Someone named first keeps their place; the rest follow.
    expect(mentionsIn('@koko then @Everyone', team)).toEqual([
      'koko',
      'mak',
      'ana',
      'ana-lee',
    ]);
    expect(mentionsIn('mail@all.com, @allison', team)).toEqual([]);
  });

  it('lets a member called "all" keep their name', () => {
    expect(
      mentionsIn('@all hi', [...team, { id: 'all', name: 'all' }]),
    ).toEqual(['all']);
  });
});

describe('whoAnswersNext', () => {
  const said = (by: string, text = 'ok') => ({ by, text });

  it('goes through those named, in order', () => {
    expect(whoAnswersNext(['koko', 'mak'], [], team, 3)).toBe('koko');
    expect(whoAnswersNext(['koko', 'mak'], [said('koko')], team, 3)).toBe(
      'mak',
    );
    expect(
      whoAnswersNext(['koko', 'mak'], [said('koko'), said('mak')], team, 3),
    ).toBeNull();
  });

  it('brings in whoever a reply tags, after those already asked', () => {
    expect(
      whoAnswersNext(
        ['koko', 'mak'],
        [said('koko', '@Ana can you check?')],
        team,
        3,
      ),
    ).toBe('mak');
    expect(
      whoAnswersNext(
        ['koko', 'mak'],
        [said('koko', '@Ana can you check?'), said('mak')],
        team,
        3,
      ),
    ).toBe('ana');
    // The lead answered (no one named) and tagged everyone else.
    expect(whoAnswersNext([], [said('mak', '@all thoughts?')], team, 3)).toBe(
      'koko',
    );
  });

  it("stops agents tagging each other past the limit, and can't tag itself", () => {
    const pingPong = [
      said('mak', '@koko?'),
      said('koko', '@mak?'),
      said('mak', '@koko?'),
      said('koko', '@mak?'),
    ];
    expect(whoAnswersNext([], pingPong.slice(0, 3), team, 3)).toBe('koko');
    expect(whoAnswersNext([], pingPong, team, 3)).toBeNull();
    expect(
      whoAnswersNext([], [said('mak', 'I, @mak, will')], team, 3),
    ).toBeNull();
  });
});
