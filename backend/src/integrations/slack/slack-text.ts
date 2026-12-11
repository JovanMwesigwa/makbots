/** Slack's three characters that must be escaped in a message's text. */
const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A reply's Markdown in Slack's own markup (mrkdwn): *bold*, _italic_,
 * ~strike~, <url|links>, headings as bold lines, bullets as •. Code is
 * left as it is.
 */
export function slackText(markdown: string): string {
  return markdown
    .split(/(```[\s\S]*?```|`[^`\n]+`)/g)
    .map((part, i) => {
      // Odd parts are code: kept, only escaped.
      if (i % 2) return escape(part.replace(/^```[^\n]*\n/, '```\n'));
      return escape(part)
        .replace(
          /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
          (_, label: string, url: string) => `<${url}|${label}>`,
        )
        .replace(/^#{1,6}\s+(.+)$/gm, '\uE000$1\uE000')
        .replace(/^(\s*)[*-]\s+/gm, '$1• ')
        .replace(/(\*\*|__)(.+?)\1/g, '\uE000$2\uE000')
        .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1_$2_')
        .replace(/~~(.+?)~~/g, '~$1~')
        .replace(/\uE000/g, '*');
    })
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * A Slack message's text as people read it: <@U…> as @name, <#C…|name> as
 * #name, links as "label (url)", entities undone.
 */
export function readableText(
  text: string,
  people: ReadonlyMap<string, string>,
): string {
  return text
    .replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id: string) =>
      people.has(id) ? `@${people.get(id)}` : '@someone',
    )
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1')
    .replace(/<!(here|channel|everyone)>/g, '@$1')
    .replace(/<!subteam\^[A-Z0-9]+\|([^>]*)>/g, '$1')
    .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, '$2 ($1)')
    .replace(/<(https?:\/\/[^>]+)>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}
