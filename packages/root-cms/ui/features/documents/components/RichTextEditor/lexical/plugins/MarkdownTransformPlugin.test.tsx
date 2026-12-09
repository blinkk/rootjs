import {AutoLinkNode, LinkNode} from '@lexical/link';
import {ListItemNode, ListNode} from '@lexical/list';
import {LexicalComposer} from '@lexical/react/LexicalComposer';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import {ContentEditable} from '@lexical/react/LexicalContentEditable';
import {LexicalErrorBoundary} from '@lexical/react/LexicalErrorBoundary';
import {HistoryPlugin} from '@lexical/react/LexicalHistoryPlugin';
import {LinkPlugin} from '@lexical/react/LexicalLinkPlugin';
import {ListPlugin} from '@lexical/react/LexicalListPlugin';
import {RichTextPlugin} from '@lexical/react/LexicalRichTextPlugin';
import {HeadingNode, QuoteNode} from '@lexical/rich-text';
import {cleanup, render} from '@testing-library/preact';
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  INSERT_PARAGRAPH_COMMAND,
  LexicalEditor,
  UNDO_COMMAND,
} from 'lexical';
import {afterEach, beforeAll, describe, expect, test} from 'vitest';
import {RichTextData} from '../../../../../../../shared/richtext.js';
import {AutoLinkPlugin} from './AutoLinkPlugin.js';
import {MarkdownTransformPlugin} from './MarkdownTransformPlugin.js';
import {OnChangePlugin} from './OnChangePlugin.js';

// jsdom omits Range#getBoundingClientRect, which Lexical calls when scrolling
// the caret into view after creating a new block.
beforeAll(() => {
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () => new DOMRect();
  }
});

afterEach(() => {
  cleanup();
});

function EditorRef(props: {onReady: (editor: LexicalEditor) => void}) {
  const [editor] = useLexicalComposerContext();
  props.onReady(editor);
  return null;
}

/** Yields so Lexical update listeners and controlled echoes settle. */
async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Simulates typing `text` one character at a time so markdown shortcuts fire. */
async function typeText(editor: LexicalEditor, text: string) {
  for (const ch of text) {
    editor.update(
      () => {
        const selection = $getSelection();
        if ($isRangeSelection(selection)) {
          selection.insertText(ch);
        } else {
          $getRoot().selectEnd();
          const nextSelection = $getSelection();
          if ($isRangeSelection(nextSelection)) {
            nextSelection.insertText(ch);
          }
        }
      },
      {discrete: true}
    );
    await Promise.resolve();
  }
  await flush();
}

function renderMarkdownEditor() {
  let editor!: LexicalEditor;
  let value: RichTextData | null = null;
  render(
    <LexicalComposer
      initialConfig={{
        namespace: 'markdown-test',
        nodes: [
          AutoLinkNode,
          HeadingNode,
          QuoteNode,
          LinkNode,
          ListNode,
          ListItemNode,
        ],
        onError: (err: Error) => {
          throw err;
        },
      }}
    >
      <HistoryPlugin />
      <RichTextPlugin
        contentEditable={<ContentEditable />}
        ErrorBoundary={LexicalErrorBoundary}
      />
      <LinkPlugin />
      <AutoLinkPlugin />
      <ListPlugin />
      <MarkdownTransformPlugin />
      <OnChangePlugin
        value={value}
        onChange={(next) => {
          value = next;
        }}
      />
      <EditorRef onReady={(e) => (editor = e)} />
    </LexicalComposer>
  );
  return {
    getEditor: () => editor,
    getValue: () => value,
  };
}

describe('MarkdownTransformPlugin', () => {
  test('auto-formats bullet lists, inline styles, and markdown links', async () => {
    const {getEditor, getValue} = renderMarkdownEditor();
    await flush();
    const editor = getEditor();
    editor.focus();
    await flush();

    await typeText(
      editor,
      '- lorem **bold** *italic* `code` [Root.js](https://rootjs.dev)'
    );
    editor.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined);
    await flush();
    await typeText(editor, 'second item');

    expect(getValue()?.blocks).toEqual([
      {
        type: 'unorderedList',
        data: {
          style: 'unordered',
          items: [
            {
              content:
                'lorem <b>bold</b> <i>italic</i> <code>code</code> <a href="https://rootjs.dev">Root.js</a>',
            },
            {content: 'second item'},
          ],
        },
      },
    ]);
  });

  test('auto-formats numbered lists and blockquotes', async () => {
    const {getEditor, getValue} = renderMarkdownEditor();
    await flush();
    const editor = getEditor();

    await typeText(editor, '1. first');
    expect(getValue()?.blocks).toEqual([
      {
        type: 'orderedList',
        data: {
          style: 'ordered',
          items: [{content: 'first'}],
        },
      },
    ]);

    // Exit the list (two Enters) and start a blockquote.
    editor.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined);
    await flush();
    editor.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined);
    await flush();
    await typeText(editor, '> note');
    expect(getValue()?.blocks).toEqual([
      {
        type: 'orderedList',
        data: {
          style: 'ordered',
          items: [{content: 'first'}],
        },
      },
      {
        type: 'quote',
        data: {text: 'note'},
      },
    ]);
  });

  test('undoes list auto-formatting back to literal markdown text', async () => {
    const {getEditor, getValue} = renderMarkdownEditor();
    await flush();
    const editor = getEditor();

    await typeText(editor, '- ');
    expect(getValue()?.blocks).toEqual([
      {
        type: 'unorderedList',
        data: {
          style: 'unordered',
          items: [{content: ''}],
        },
      },
    ]);

    editor.dispatchCommand(UNDO_COMMAND, undefined);
    await flush();
    expect(getValue()?.blocks).toEqual([
      {type: 'paragraph', data: {text: '- '}},
    ]);

    // Typing after undo stays plain text instead of re-converting to a list.
    await typeText(editor, 'lorem ipsum');
    expect(getValue()?.blocks).toEqual([
      {type: 'paragraph', data: {text: '- lorem ipsum'}},
    ]);
  });

  test('undoes markdown link auto-formatting back to literal text', async () => {
    const {getEditor, getValue} = renderMarkdownEditor();
    await flush();
    const editor = getEditor();

    await typeText(editor, '[Root.js](https://rootjs.dev)');
    expect(getValue()?.blocks).toEqual([
      {
        type: 'paragraph',
        data: {text: '<a href="https://rootjs.dev">Root.js</a>'},
      },
    ]);

    editor.dispatchCommand(UNDO_COMMAND, undefined);
    await flush();
    expect(getValue()?.blocks).toEqual([
      {type: 'paragraph', data: {text: '[Root.js](https://rootjs.dev)'}},
    ]);
  });
});
