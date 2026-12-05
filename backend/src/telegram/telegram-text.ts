/** Telegram's limit for one message. */
const MAX = 4096;

/**
 * A reply's markdown as plain text for Telegram: bold, headings and code
 * marks dropped, links as "text (url)". Plain on purpose: Telegram's own
 * markup rejects a message over one stray character.
 */
export function plainText(markdown: string): string {
  return markdown
    .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/^(\s*)[*-]\s+/gm, '$1• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Split to fit Telegram's limit, at a paragraph or line where it can. */
export function chunks(text: string, max = MAX): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const cut =
      [
        rest.lastIndexOf('\n\n', max),
        rest.lastIndexOf('\n', max),
        rest.lastIndexOf(' ', max),
      ].find((i) => i > max / 2) ?? max;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}
