"use client"

import * as React from "react"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"

import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block"
import { mentionPattern } from "@/lib/mentions"

/**
 * An agent's answer, which is Markdown (GitHub flavour: tables, task lists,
 * strikethrough). No raw HTML: react-markdown leaves it out, so a reply can't
 * inject markup.
 */
const components: Components = {
  h1: (props) => <h3 className="t-heading text-g-1" {...omitNode(props)} />,
  h2: (props) => <h3 className="t-heading text-g-1" {...omitNode(props)} />,
  h3: (props) => <h4 className="t-body-strong text-g-1" {...omitNode(props)} />,
  h4: (props) => <h4 className="t-body-strong text-g-1" {...omitNode(props)} />,
  p: (props) => <p {...omitNode(props)} />,
  a: (props) => (
    <a target="_blank" rel="noreferrer" className="text-primary underline underline-offset-3" {...omitNode(props)} />
  ),
  ul: (props) => <ul className="flex list-disc flex-col gap-1 pl-5 marker:text-g-4" {...omitNode(props)} />,
  ol: (props) => <ol className="flex list-decimal flex-col gap-1 pl-5 marker:text-g-4" {...omitNode(props)} />,
  li: (props) => <li className="pl-1 [&>ol]:mt-1 [&>ul]:mt-1" {...omitNode(props)} />,
  blockquote: (props) => <blockquote className="border-l-2 border-border pl-3 text-g-3" {...omitNode(props)} />,
  hr: () => <hr className="border-border" />,
  // Inline code; inside a <pre> the block below styles it instead.
  code: ({ className, ...props }) => (
    <code
      className={
        className ??
        "rounded-[5px] bg-secondary px-1 py-0.5 font-mono text-[0.875em] [pre_&]:bg-transparent [pre_&]:p-0 [pre_&]:text-inherit"
      }
      {...omitNode(props)}
    />
  ),
  pre: ({ children }) => (
    <CodeBlock size="sm">
      <CodeBlockContent wrap className="max-h-96">
        {codeText(children)}
      </CodeBlockContent>
    </CodeBlock>
  ),
  table: (props) => (
    <div className="scrollbar-thin overflow-x-auto">
      <table className="w-full border-collapse t-body" {...omitNode(props)} />
    </div>
  ),
  th: (props) => <th className="border-b border-border px-2 py-1.5 text-left t-label text-g-2" {...omitNode(props)} />,
  td: (props) => <td className="border-b border-border/60 px-2 py-1.5 align-top" {...omitNode(props)} />,
}

/** react-markdown's props minus its syntax-tree node, which isn't a DOM attribute. */
function omitNode<T extends { node?: unknown }>(props: T): Omit<T, "node"> {
  const rest = { ...props }
  delete rest.node
  return rest
}

/** The text of a fenced block (<pre><code>…</code></pre>), without its last newline. */
function codeText(children: React.ReactNode): string {
  const code = React.Children.toArray(children)[0]
  const text = React.isValidElement<{ children?: React.ReactNode }>(code) ? code.props.children : children
  return String(Array.isArray(text) ? text.join("") : (text ?? "")).replace(/\n$/, "")
}

/** The bits of the Markdown tree the mentions plugin reads and writes. */
type MdNode = {
  type: string
  value?: string
  children?: MdNode[]
  data?: { hName?: string; hProperties?: Record<string, unknown> }
}

/** Where a mention isn't one: code, and a link's text. */
const NO_MENTIONS = new Set(["code", "inlineCode", "link", "linkReference"])

/** Colours each "@Name" of `names` in the text (a team chat's tags), as in the user's own messages. */
function remarkMentions(names: string[]) {
  const pattern = mentionPattern(names)
  const walk = (node: MdNode) => {
    if (!pattern || !node.children || NO_MENTIONS.has(node.type)) return
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type !== "text" || !child.value) {
        walk(child)
        return [child]
      }
      return child.value.split(pattern).flatMap((piece, i): MdNode[] =>
        !piece
          ? []
          : i % 2 === 1
            ? [
                {
                  type: "mention",
                  data: { hName: "span", hProperties: { className: ["font-medium", "text-primary"] } },
                  children: [{ type: "text", value: piece }],
                },
              ]
            : [{ type: "text", value: piece }],
      )
    })
  }
  return () => (tree: MdNode) => walk(tree)
}

/**
 * Figures in a reply: money ($44,493.50, -$10, €5.85, $1.2M), percentages
 * (+2.5%), leverage (5x), amounts of a token (500 USDC, 0.005 BTC) and
 * numbers grouped in thousands (44,493). Not inside a word, a time or a
 * version, nor times of day ("8 AM", "08:00 UTC").
 */
const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`
const FIGURE = new RegExp(
  String.raw`((?<![\w.,:/])(?:[+\-−])?(?:[$€£]\s?${NUM}(?:\s?[kKmMbB](?![A-Za-z]))?|${NUM}\s?%|\d+(?:\.\d+)?x(?![A-Za-z0-9])|${NUM}\s(?!(?:AM|PM|UTC|GMT)\b)[A-Z][A-Z0-9]{1,5}(?![A-Za-z])|\d{1,3}(?:,\d{3})+(?:\.\d+)?)(?![\w]))`,
)

/** Where figures stay as written: code, links. */
const NO_FIGURES = new Set(["code", "inlineCode", "link", "linkReference"])

/** Picks out figures so they stand out: bolder, coloured, and green or red when signed (a gain or a loss). */
function remarkFigures() {
  const walk = (node: MdNode) => {
    if (!node.children || NO_FIGURES.has(node.type)) return
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type !== "text" || !child.value) {
        walk(child)
        return [child]
      }
      return child.value.split(FIGURE).flatMap((piece, i): MdNode[] => {
        if (!piece) return []
        if (i % 2 === 0) return [{ type: "text", value: piece }]
        const tone = /^\+/.test(piece)
          ? "text-(--g-st-done-text)"
          : /^[-−]/.test(piece)
            ? "text-(--g-danger)"
            : "text-(--g-accent-text)"
        return [
          {
            type: "figure",
            data: { hName: "span", hProperties: { className: ["font-semibold", "tabular-nums", tone] } },
            children: [{ type: "text", value: piece }],
          },
        ]
      })
    })
  }
  return (tree: MdNode) => walk(tree)
}

export const Markdown = React.memo(function Markdown({ children, mentions }: { children: string; mentions?: string[] }) {
  const plugins = React.useMemo(
    () => (mentions?.length ? [remarkGfm, remarkFigures, remarkMentions(mentions)] : [remarkGfm, remarkFigures]),
    [mentions],
  )
  return (
    <ReactMarkdown remarkPlugins={plugins} components={components}>
      {children}
    </ReactMarkdown>
  )
})
