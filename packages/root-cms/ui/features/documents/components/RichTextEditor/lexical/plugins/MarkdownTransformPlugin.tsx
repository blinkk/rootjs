import {
  BOLD_ITALIC_STAR,
  BOLD_ITALIC_UNDERSCORE,
  BOLD_STAR,
  BOLD_UNDERSCORE,
  HEADING,
  INLINE_CODE,
  ITALIC_STAR,
  ITALIC_UNDERSCORE,
  LINK,
  ORDERED_LIST,
  QUOTE,
  STRIKETHROUGH,
  UNORDERED_LIST,
} from '@lexical/markdown';
import {MarkdownShortcutPlugin} from '@lexical/react/LexicalMarkdownShortcutPlugin';

/**
 * Markdown shortcuts supported by the editor. Inline code comes first so
 * delimiters inside code spans aren't transformed, and longer delimiters come
 * before shorter ones (e.g. `**` before `*`).
 */
const MARKDOWN_TRANSFORMERS = [
  HEADING,
  QUOTE,
  UNORDERED_LIST,
  ORDERED_LIST,
  INLINE_CODE,
  BOLD_ITALIC_STAR,
  BOLD_ITALIC_UNDERSCORE,
  BOLD_STAR,
  BOLD_UNDERSCORE,
  ITALIC_STAR,
  ITALIC_UNDERSCORE,
  STRIKETHROUGH,
  LINK,
];

/**
 * Automatically converts markdown syntax typed in the editor (lists, quotes,
 * headings, bold/italic/strikethrough/code, and `[label](url)` links) into rich
 * text. Each conversion pushes a history entry so Cmd/Ctrl+Z restores the raw
 * markdown text.
 */
export function MarkdownTransformPlugin() {
  return <MarkdownShortcutPlugin transformers={MARKDOWN_TRANSFORMERS} />;
}
