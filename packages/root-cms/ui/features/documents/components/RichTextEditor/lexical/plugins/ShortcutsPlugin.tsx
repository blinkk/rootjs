import {$isLinkNode, TOGGLE_LINK_COMMAND} from '@lexical/link';
import {$isListNode, ListNode} from '@lexical/list';
import {$isHeadingNode, HeadingTagType} from '@lexical/rich-text';
import {$findMatchingParent, $getNearestNodeOfType} from '@lexical/utils';
import {
  $getSelection,
  $isRangeSelection,
  $isRootOrShadowRoot,
  COMMAND_PRIORITY_NORMAL,
  FORMAT_TEXT_COMMAND,
  INDENT_CONTENT_COMMAND,
  isModifierMatch,
  KEY_DOWN_COMMAND,
  LexicalEditor,
  OUTDENT_CONTENT_COMMAND,
} from 'lexical';
import {Dispatch, useEffect} from 'preact/hooks';

import {TOOLBAR_BLOCK_LABELS, ToolbarBlockType} from '../hooks/useToolbar.js';
import {getSelectedNode} from '../utils/selection.js';
import {
  isClearFormatting,
  isFormatBulletList,
  isFormatHeading,
  isFormatNumberedList,
  isFormatParagraph,
  isIndent,
  isInsertLink,
  isOutdent,
  isStrikeThrough,
  isSubscript,
  isSuperscript,
} from '../utils/shortcuts.js';
import {
  clearFormatting,
  formatBulletList,
  formatHeading,
  formatNumberedList,
  formatParagraph,
} from '../utils/toolbar.js';

export interface ShortcutsPluginProps {
  editor: LexicalEditor;
  setIsLinkEditMode: Dispatch<boolean>;
}

/**
 * Reads the current block type and link state directly from the Lexical
 * selection so shortcuts work even when `ToolbarPlugin` is hidden.
 */
function $getSelectionFormattingState(): {
  blockType: ToolbarBlockType;
  isLink: boolean;
} {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return {blockType: 'paragraph', isLink: false};
  }

  const node = getSelectedNode(selection);
  const parent = node.getParent();
  const isLink = $isLinkNode(parent) || $isLinkNode(node);

  const anchorNode = selection.anchor.getNode();
  let element =
    anchorNode.getKey() === 'root'
      ? anchorNode
      : $findMatchingParent(anchorNode, (e) => {
          const p = e.getParent();
          return p !== null && $isRootOrShadowRoot(p);
        });
  if (element === null) {
    element = anchorNode.getTopLevelElementOrThrow();
  }

  let blockType: ToolbarBlockType = 'paragraph';
  if ($isListNode(element)) {
    const parentList = $getNearestNodeOfType<ListNode>(anchorNode, ListNode);
    const type = parentList ? parentList.getListType() : element.getListType();
    if (type in TOOLBAR_BLOCK_LABELS) {
      blockType = type as ToolbarBlockType;
    }
  } else if ($isHeadingNode(element)) {
    blockType = element.getTag() as ToolbarBlockType;
  } else if (element.getType() in TOOLBAR_BLOCK_LABELS) {
    blockType = element.getType() as ToolbarBlockType;
  }

  return {blockType, isLink};
}

export function ShortcutsPlugin(props: ShortcutsPluginProps): null {
  const {editor, setIsLinkEditMode} = props;

  useEffect(() => {
    const keyboardShortcutsHandler = (event: KeyboardEvent) => {
      // At least one modifier must be set.
      if (isModifierMatch(event, {})) {
        return false;
      }
      if (isFormatParagraph(event)) {
        formatParagraph(editor);
      } else if (isFormatHeading(event)) {
        const {code} = event;
        const headingSize = `h${code[code.length - 1]}` as HeadingTagType;
        const {blockType} = $getSelectionFormattingState();
        formatHeading(editor, blockType, headingSize);
      } else if (isFormatBulletList(event)) {
        const {blockType} = $getSelectionFormattingState();
        formatBulletList(editor, blockType);
      } else if (isFormatNumberedList(event)) {
        const {blockType} = $getSelectionFormattingState();
        formatNumberedList(editor, blockType);
      } else if (isStrikeThrough(event)) {
        editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'strikethrough');
      } else if (isIndent(event)) {
        editor.dispatchCommand(INDENT_CONTENT_COMMAND, undefined);
      } else if (isOutdent(event)) {
        editor.dispatchCommand(OUTDENT_CONTENT_COMMAND, undefined);
      } else if (isSubscript(event)) {
        editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'subscript');
      } else if (isSuperscript(event)) {
        editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'superscript');
      } else if (isClearFormatting(event)) {
        clearFormatting(editor);
      } else if (isInsertLink(event)) {
        const {isLink} = $getSelectionFormattingState();
        const url = isLink ? null : '';
        setIsLinkEditMode(!isLink);
        editor.dispatchCommand(TOGGLE_LINK_COMMAND, url);
      } else {
        // No match for any of the event handlers.
        return false;
      }
      event.preventDefault();
      return true;
    };

    return editor.registerCommand(
      KEY_DOWN_COMMAND,
      keyboardShortcutsHandler,
      COMMAND_PRIORITY_NORMAL
    );
  }, [editor, setIsLinkEditMode]);

  return null;
}
