// GitHub alerts (`> [!NOTE]`), with the rules of Orca's markdown preview. Adapted from Orca
// (src/shared/github/markdown/github-callouts.ts), MIT License, Copyright (c) 2026 Lovecast Inc.
import type { Blockquote, Nodes, Root } from 'mdast'

export const CALLOUT_KINDS = ['note', 'tip', 'important', 'warning', 'caution'] as const
export type CalloutKind = (typeof CALLOUT_KINDS)[number]

export const CALLOUT_LABELS: Record<CalloutKind, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution'
}

// The marker must be alone on its line: `> [!NOTE] aside` stays a quote.
const MARKER = /^\[!([a-z]+)\](?:[ \t]*\r?\n|$)/i
// HTML comments before the marker do not stop it.
const COMMENTS_ONLY = /^\s*(?:<!--(?:(?!-->)[\s\S])*-->\s*)+$/

export function calloutKind(value: unknown): CalloutKind | null {
  return CALLOUT_KINDS.find((kind) => kind === value) ?? null
}

/** Removes the marker from a quote and returns its kind, or null when the quote has none. */
function takeMarker(quote: Blockquote): CalloutKind | null {
  const index = quote.children.findIndex(
    (child) => child.type !== 'html' || !COMMENTS_ONLY.test(child.value)
  )
  const paragraph = quote.children[index]
  if (paragraph?.type !== 'paragraph') return null
  const text = paragraph.children[0]
  if (text?.type !== 'text') return null
  const match = MARKER.exec(text.value)
  const kind = calloutKind(match?.[1]?.toLowerCase())
  if (!match || !kind) return null
  const rest = text.value.slice(match[0].length)
  const endsLine = match[0].endsWith('\n') || paragraph.children.length === 1
  if (rest) {
    text.value = rest
  } else if (endsLine || paragraph.children[1]?.type === 'break') {
    paragraph.children.splice(0, endsLine ? 1 : 2)
    if (paragraph.children.length === 0) quote.children.splice(index, 1)
  } else {
    // `[!NOTE]*aside*`: inline content on the marker line.
    return null
  }
  return kind
}

function mark(node: Nodes): void {
  if (node.type === 'blockquote') {
    const kind = takeMarker(node)
    if (kind) {
      const data = (node.data ??= {}) as { hProperties?: Record<string, unknown> }
      data.hProperties = { ...data.hProperties, dataCallout: kind }
    }
  } else if (node.type !== 'list' && 'children' in node) {
    // Markers inside lists stay literal, as on GitHub.
    for (const child of node.children) mark(child)
  }
}

/** Puts `data-callout` on each alert quote; the view draws it as a callout. */
export function remarkGitHubCallouts() {
  return (tree: Root) => mark(tree)
}
