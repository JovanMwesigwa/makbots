import { describe, expect, it } from 'vitest';
import { readableText, slackText } from './slack-text.js';

describe('slackText', () => {
  it('turns Markdown into Slack markup', () => {
    expect(
      slackText(
        '## Release\n\n**Shipped** the *bridge* fix ~~late~~.\n- one\n- see [the PR](https://github.com/a/b/pull/1?x=1&y=2)',
      ),
    ).toBe(
      '*Release*\n\n*Shipped* the _bridge_ fix ~late~.\n• one\n• see <https://github.com/a/b/pull/1?x=1&amp;y=2|the PR>',
    );
  });

  it('leaves code alone and escapes what Slack needs', () => {
    expect(slackText('Use `a **b**` and 1 < 2 & 3\n```ts\nx && y\n```')).toBe(
      'Use `a **b**` and 1 &lt; 2 &amp; 3\n```\nx &amp;&amp; y\n```',
    );
  });
});

describe('readableText', () => {
  it('names people and channels, and undoes links', () => {
    const people = new Map([['U1', 'Ada']]);
    expect(
      readableText(
        '<@U1> <@U2> see <#C9|eng> <https://x.io|docs> &lt;ok&gt; <!here>',
        people,
      ),
    ).toBe('@Ada @someone see #eng docs (https://x.io) <ok> @here');
  });
});
